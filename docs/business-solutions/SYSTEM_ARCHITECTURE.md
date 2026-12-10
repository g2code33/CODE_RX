# Code Rx Society — Business Solutions
## Phase 1 · Document 3 of 5 — System Architecture

**Purpose:** the technical shape of the platform — data model, API surface, module boundaries, permission enforcement, security model and isolation — designed to slot into the repository audited in `REPOSITORY_AUDIT.md` without replacing any part of it.

Read the audit's §1 and §5 before reading this. Two constraints from it are load-bearing here: **(a)** the build is a single file with `inlineDynamicImports = true`, and **(b)** all tables are created by one idempotent `ensureSchema` that splits a schema string on `;`. Every design choice below respects both.

---

## 1. Architectural principles

1. **Additive only.** New `functions/lib/business/` module, new `registerBusinessRoutes(app)` call, new `business_*` tables appended to the existing schema constant, new scoped CSS token block, new route branch in `App.tsx`. No existing handler, guard, table or component is rewritten.
2. **Server decides, client renders.** Price visibility, compatibility state, permission and lifecycle are decided in the API. The client never receives data it must not show.
3. **One permission model.** Business capabilities ride on the existing `client-permissions.ts`-style capability keys and the existing `Actor`/`audit` machinery. No fourth auth system.
4. **Prefix everything.** `business_` for tables, `/api/business/` for routes, `business.*` for capabilities, `crx.business.*` for client storage keys, `.biz-` for CSS classes.
5. **Money is integer minor units, with currency, everywhere.** No floats, no formatted strings in storage.
6. **Deterministic, explainable compatibility.** Every state is traceable to a stored rule; absence of a rule is a state, not a default.
7. **Degrade by design.** Every screen works with images missing, 3D missing, JS-heavy features unavailable, and motion disabled.

---

## 2. Module layout

Mirrors the two established precedents (`functions/lib/cgm/`, `functions/lib/sampling/`), which both keep their schema and routes inside a feature directory.

```
functions/lib/business/
  schema.ts          BUSINESS_SCHEMA + BUSINESS_INDEXES (single string, no ';' inside literals)
  routes-public.ts   catalogue, product, compatibility, request submit, quotation-by-token
  routes-admin.ts    Business Centre: catalogue CRUD, triage, quotations, orders, invoices, payments
  pricing.ts         price visibility rule, formatting, minor-unit arithmetic
  compatibility.ts   rule resolution + the three-state evaluator (pure, unit-testable)
  quotes.ts          numbering sequences, quotation/order/invoice state machines
  media.ts           R2 keys, mime allow-list, size caps, signed-serve
  isolate.ts         unit scoping + capability checks shared by every handler
  audit-business.ts  thin wrappers over vault.audit for business actions

functions/business-routes.ts    the register call target, mounted once from [[path]].ts
```

`functions/[[path]].ts` gains exactly two lines:

```ts
import { registerBusinessRoutes } from './business-routes';
registerBusinessRoutes(app);      // alongside the four existing registrations
```

`schema.ts` gains one import and one template insertion:

```ts
import { BUSINESS_INDEXES, BUSINESS_SCHEMA } from './business/schema';
const SCHEMA = `${CGM_SCHEMA}${SAMPLING_SCHEMA}${BUSINESS_SCHEMA} ...`;
```

**Hazard, restated because it is the most likely catastrophic mistake:** `ensureSchema` strips whole-line `--` comments then splits on `;`. A `;` inside a string literal (a default value, a seed INSERT, a trigger body) produces a truncated statement and an orphan, and breaks schema boot for **the entire API on every cold start**. The existing comment at `schema.ts` L1951 records that this already happened once. `BUSINESS_SCHEMA` must contain no semicolons outside statement terminators, and the schema-resilience test must be extended to assert it.

---

## 3. Data model

~45 tables. Named, grouped, with the reasoning that constrains them. Column lists are indicative of the essentials, not exhaustive DDL — the DDL is Phase 2 work, but it must not contradict this.

### 3.1 Units and people

```
business_units           id, slug, name, status, settings_json, created_at
business_staff_grants    user_id, unit_id, capability, granted_by, granted_at, revoked_at
business_organisations   id, name, kind, notes, client_id NULL  -- link, never duplicate
business_contacts        id, organisation_id, name, email, phone, role, is_primary
business_requests        id, public_id, unit_id, reference, status, customer_*, 
                         configuration_json, notes, consent_at, created_at, ...
```

`business_staff_grants` is `(user, unit, capability)` — the atomic unit of authority. It is checked by `isolate.ts` on every admin handler. `granted_at`/`revoked_at` make it append-only in spirit: revoke, never delete.

`business_requests` is the **enquiry**. It is not a quotation, holds no money, and its `configuration_json` is a frozen snapshot of what the customer chose (so that later catalogue edits do not rewrite history).

### 3.2 Catalogue

```
business_categories      id, unit_id, slug, name, intro, sort_order, status
business_products        id, public_id, unit_id, category_id, slug, sku, name, tagline,
                         summary, description, outcomes_json, audience_json,
                         status, media_kind, primary_media_id, sort_order,
                         spec_origin CHECK(spec_origin='admin_authored'),
                         warranty_text, lead_time_text, source_reference,
                         price_minor NULL, currency, price_confirmed_at NULL, price_confirmed_by,
                         published_at, retired_at, created_by, updated_by, updated_at
business_variants        id, product_id, sku, name, attributes_json, price_minor NULL,
                         currency, price_confirmed_at, status, sort_order
business_options         id, unit_id, product_id NULL, name, kind ('option'|'accessory'|'consumable'),
                         price_minor NULL, currency, price_confirmed_at, status
business_product_options product_id, option_id, is_default, min_qty, max_qty
business_configuration_steps  id, product_id, key, label, help_text, 
                              selection ('single'|'multi'), required, min_select, max_select, sort_order
business_step_options    step_id, option_id, sort_order
business_media           id, product_id, kind ('image'|'model_still'|'video'|'doc'),
                         r2_key, alt_text, width, height, sort_order, is_primary
business_media_frames    media_id, frame_index, r2_key      -- drag-to-rotate sequences
```

Design notes that matter:

- `spec_origin CHECK(spec_origin='admin_authored')` is a **database-level guarantee** that no specification is machine-generated. A constraint, not a comment.
- Price triple (`price_minor`, `currency`, `price_confirmed_at`) appears on products *and* variants *and* options, because a variant can be the thing that actually has a price.
- `media_kind` on the product drives renderer selection (§4 of the blueprint); `business_media_frames` is what makes a photo-sequence 3D successor possible without WebGL.
- Configuration steps are rows, so a new flow is data.

### 3.3 Compatibility

```
business_compatibility_rules
  id, public_id, unit_id,
  subject_type ('product'|'variant'|'option'),
  subject_id,
  target_type ('product'|'variant'|'option'),
  target_id,
  state ('confirmed'|'recommended'|'needs_verification'),
  caveat_text,
  basis ('manufacturer_document'|'supplier_statement'|'internal_test'|'observed'),
  source_reference, reviewed_by, reviewed_at, expires_at,
  created_at, updated_at
  CHECK (subject_type <> target_type OR subject_id <> target_id)   -- no self-pairing
```

Unique index on `(subject_type, subject_id, target_type, target_id)` — one rule per pair, so resolution is deterministic. Expiry is evaluated **on read**, not by a cron job, so a stale confirmation can never be served between jobs.

### 3.4 Commercial documents

```
business_quotations       id, public_id, unit_id, reference, request_id,
                          organisation_id NULL, contact_id NULL,
                          status ('draft'|'issued'|'accepted'|'declined'|'expired'|'void'),
                          currency, subtotal_minor, adjustments_json, total_minor,
                          terms_text, valid_until, issued_at, issued_by,
                          accepted_at, accepted_name, declined_at, decline_reason,
                          created_at, updated_at
business_quotation_lines  id, quotation_id, product_id, variant_id,
                          description_snapshot, qty, unit_price_minor, line_total_minor,
                          compatibility_state_snapshot, notes
business_orders           id, public_id, unit_id, reference, quotation_id,
                          status ('confirmed'|'procuring'|'ready'|'delivering'|'installed'|'closed'|'cancelled'),
                          total_minor, currency, frozen_at, confirmed_at
business_order_lines      id, order_id, product_id, variant_id, qty, unit_price_minor, line_total_minor
business_invoices         id, public_id, unit_id, reference, order_id, status,
                          total_minor, currency, issued_at, due_at, voided_at
business_payments         id, invoice_id, amount_minor, currency, method,
                          received_at, reference, recorded_by
business_purchase_orders  id, unit_id, supplier_id, reference, status, currency, total_minor, expected_at
business_purchase_order_lines  id, purchase_order_id, product_id, qty, unit_cost_minor
business_sequences        unit_id, kind, year, next_value    -- atomic reference numbering
business_stock_movements  id, unit_id, product_id, kind ('receipt'|'issue'|'adjustment'),
                          qty, reason, actor_user_id, created_at
business_activities       id, organisation_id, contact_id, kind, summary, actor_user_id, created_at
```

Non-obvious decisions:

- **`description_snapshot` and `unit_price_minor` live on the line, not the product.** A quotation must remain readable after a product is renamed or repriced. This is not denormalisation for speed; it is the document's integrity.
- **`compatibility_state_snapshot` on the line** records what was believed when the quotation was issued. If a rule later expires, the historical document is still explicable.
- **Orders freeze their totals** (`frozen_at`, `total_minor` copied from the accepted quotation). An accepted quotation's later edits cannot move a sold order's value.
- **Invoices are independent of orders.** One order may be invoiced in stages; invoices may differ from the order total (delivery, tax). A payment references an invoice, never an order.
- **`business_purchase_orders` is the only place cost exists.** No cost column appears on any customer-facing table.
- **Profit has no table.** It is a query over accepted orders, invoices, payments, purchase order costs and fulfilment costs. Storing it guarantees it will be wrong.
- **Stock is derived from an append-only movement ledger**, never a mutable `quantity`.

### 3.5 Tokenised guest access

```
business_quote_tokens
  id, quotation_id, token_hash UNIQUE, mode ('direct'|'passkey'),
  allow_view, allow_download_pdf, max_uses, use_count,
  status ('active'|'revoked'|'expired'), expires_at, last_used_at, created_at,
  created_by_user_id
```

Directly modelled on `client_links` (audited in `REPOSITORY_AUDIT.md` §5): hash at rest, hint-free, expiring, usage-limited, revocable. The raw token exists only in the email sent to the customer.

### 3.6 Request numbering

`business_sequences` is one row per `(unit, kind, year)`. Allocation is a single atomic statement:

```sql
UPDATE business_sequences
   SET next_value = next_value + 1
 WHERE unit_id = ? AND kind = ? AND year = ?
RETURNING next_value;
```

Then formatted (`QT-UNI-2026-0001`). No `COUNT(*)`, no read-then-write. D1 has no long transactions, so the sequence must be correct by construction.

---

## 4. API surface

Prefix `/api/business/`. Public routes carry **no auth middleware**; admin routes carry capability middleware.

### 4.1 Public (guest-capable, rate-limited)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/business/units` | public unit metadata (name, slug, intro) |
| `GET` | `/api/business/categories` | published categories |
| `GET` | `/api/business/products` | list, filter by category, paginated |
| `GET` | `/api/business/products/:publicId` | detail + variants + options + steps + media (price stripped when unconfirmed) |
| `POST` | `/api/business/compatibility/check` | body: array of `{type, publicId}` pairs → states + rule basis |
| `POST` | `/api/business/requests` | submit a quotation request (guest) |
| `GET` | `/api/business/requests/:publicId` | status lookup by opaque id (no personal data beyond a masked email) |
| `GET` | `/api/business/quotes/:token` | quotation by token; increments `use_count`; validates expiry/revocation |
| `POST` | `/api/business/quotes/:token/accept` | typed name + consent → `accepted` |
| `POST` | `/api/business/quotes/:token/decline` | reason → `declined` |

Rate limits: `checkRateLimit` on every `POST`, with tighter windows on `requests` and `accept`. `compatibility/check` gets a generous read limit because it is a funnel tool.

Validation: every body field passes `cleanStr`/`cleanEmail`/`cleanOptionalStr`. `remarks` fields are length-capped and stored as text (never rendered as HTML).

### 4.2 Authenticated buyer (only for people who chose an account)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/business/me/requests` | my requests |
| `GET` | `/api/business/me/quotes` | my quotations |
| `POST` | `/api/business/me/drafts` | optional server-side draft (for cross-device) |

### 4.3 Business Centre (capability-gated)

| Method | Path | Capability |
|---|---|---|
| `GET` | `/api/business/admin/cockpit` | `business.requests.view` |
| `GET` | `/api/business/admin/requests` | `business.requests.view` |
| `GET` | `/api/business/admin/requests/:id` | `business.requests.view` |
| `POST` | `/api/business/admin/requests/:id/triage` | `business.requests.triage` |
| `GET/POST/PATCH` | `/api/business/admin/products…` | `business.catalogue.*` |
| `POST` | `/api/business/admin/products/:id/confirm-price` | `business.catalogue.publish` |
| `POST` | `/api/business/admin/products/:id/publish` | `business.catalogue.publish` |
| `GET/PUT` | `/api/business/admin/compatibility…` | `business.compat.*` |
| `POST` | `/api/business/admin/quotations` | `business.quotes.create` |
| `POST` | `/api/business/admin/quotations/:id/issue` | `business.quotes.issue` |
| `POST` | `/api/business/admin/quotations/:id/void` | `business.quotes.void` |
| `POST` | `/api/business/admin/orders/:id/confirm` | `business.orders.confirm` |
| `POST` | `/api/business/admin/invoices` | `business.invoices.create` |
| `POST` | `/api/business/admin/payments` | `business.payments.record` |
| `GET` | `/api/business/admin/reports/*` | `business.reports.view` |
| `GET` | `/api/business/admin/costs/*` | `business.costs.view` |

Every handler begins with unit resolution + capability assertion via `isolate.ts`, and ends with an `audit(...)` call on any write. Uniform envelope, matching the rest of the codebase: `{ success: boolean, ... }`, with `c.json({ success: false, error }, status)`.

### 4.4 Response shaping — the price rule at the boundary

```ts
const shapeProduct = (row, ctx) => ({
  ...publicFields(row),
  // Absent, not null: a client cannot leak a field it never received.
  ...(row.price_confirmed_at ? {
        price: { minor: row.price_minor, currency: row.currency,
                 formatted: formatMoney(row.price_minor, row.currency) }
      } : { price: null, priceMode: 'request' }),
  mediaKind: row.media_kind,
  specs: row.specs_json,           // admin-authored only, enforced by CHECK
  warranty: row.warranty_text,     // verbatim or absent
});
```

`priceMode: 'request'` is explicit so the client renders "Request Price" as a first-class state rather than inferring it from a missing value.

---

## 5. Permission enforcement

```
Request
  → requireAuth / or none (guest routes)
  → actorFromContext(c)                     [existing vault.ts]
  → resolve unit from path                  [business/isolate.ts]
  → hasBusinessCapability(actor, unit, key) [NEW, mirrors hasVaultPermission]
      PHANTOM                      → allow (and audit)
      revoked / expired grant       → deny 404
      no grant for this unit        → deny 404 (not 403 — do not confirm another unit's existence)
      grant without the capability  → deny 403
  → handler
  → audit(db, actor, action, subjectType, subjectId, details)
```

`hasBusinessCapability` resolves over `business_staff_grants`, with revocation respected (`revoked_at IS NULL`), and short-circuits for PHANTOM **while still auditing**. The audit-on-PHANTOM detail matters: the founder is the most powerful actor, so their actions are the most important to record.

**No business action bypasses this chain.** In particular, `business.costs.view` is checked separately from `business.catalogue.*` so that editing the catalogue does not silently expose supplier cost.

---

## 6. Compatibility engine (pure and testable)

`functions/lib/business/compatibility.ts` exports a pure function with no database dependency:

```ts
type Rule = { subjectType, subjectId, targetType, targetId,
              state, caveatText, basis, expiresAt, ruleId };

evaluatePair(a, b, rules, now) → {
  state: 'confirmed' | 'recommended' | 'needs_verification',
  caveat?: string,
  basis?: string,
  ruleId?: string,
  reason: 'exact_rule' | 'descended_rule' | 'expired_rule' | 'no_rule'
}
```

Resolution: exact pair → descend to `product↔option` → `product↔product` → `needs_verification`. An expired rule yields `needs_verification` with `reason: 'expired_rule'`, which the UI can explain honestly ("we previously confirmed this; the confirmation has lapsed"). **No union of rules, no transitive inference, no negative-evidence inference** (the absence of a rule never produces "incompatible" either — the third state exists precisely to avoid a false binary).

This is the single most valuable unit-test target in the platform: a table of ~40 (pair, rules, now) → expected state cases, runnable in the existing `node` harness style, fast, and independent of D1.

---

## 7. Media pipeline

- **Storage:** R2 `BUCKET`, keys `business/<unit>/<productPublicId>/<sha8>-<name>.<ext>`.
- **Validation:** mime allow-list (`image/jpeg`, `image/png`, `image/webp`, `image/avif`, `application/pdf`), hard size cap, magic-byte check rather than trusting `Content-Type`.
- **Serving:** through the Function with long cache headers and an ETag; never a public bucket path that bypasses validation.
- **Derivatives:** generate 2–3 widths at upload (thumb, card, hero) and store them as separate keys. Serving a 2 MB phone photo into a 400 px card is the most common cause of a "slow catalogue".
- **3D successor (gated):** `business_media_frames` holds ordered stills for drag-to-rotate. 12–24 frames at ~30 KB each = 360–720 KB, loaded **only** on a product page, only after the hero renders, and never on a metered/slow connection (`navigator.connection.saveData` / `effectiveType`).
- **No bundler imports.** `assetsInlineLimit = () => true` would base64-embed any imported image into the 1.99 MB single file.

---

## 8. Front-end architecture

### 8.1 Routing

`/business` needs a **path-based** branch, and `functions/[[path]].ts` already SPA-falls-back to `index.html` for non-`/api` HTML navigations, so deep links work with no `_redirects` change. In `App.tsx`:

```
if (pathname starts with '/business')  → render <BusinessApp /> and return
```

Two hard rules for that branch:

1. It must be added to the public allow-list logic (or bypass the dashboard shell entirely) so `/business` never renders inside the admin shell.
2. It is an **early return above `const shell`**, which means it renders its own shell and therefore needs its **own `<AuthModal>` and `<AppDialogHost>`** if it offers a Member Portal door. This has bitten the codebase twice (audited in `REPOSITORY_AUDIT.md` §7). The round-9 requirement — "clicking Member Portal anywhere brings the login page" — extends to every `/business` page that shows a navbar.

### 8.2 Component tree

```
src/components/Business/
  BusinessShell.tsx        path router, nav, footer band, own AuthModal + dialog host
  BusinessHome.tsx         the "why", three entry paths, trust strip
  Catalogue.tsx            category grid + list, filters
  ProductDetail.tsx        four media states, specs, compat chip, CTA
  SetupStudio.tsx          4 panes, mobile sticky summary
  CompatibilityCheck.tsx   standalone guest tool
  QuoteRequest.tsx         multi-step form, autosave, submit
  QuoteView.tsx            tokenised quotation, accept/decline
  BuyerArea.tsx            signed-in requests/quotes
  Centre/*                 PHANTOM Business Centre screens
  media/                   MediaFrame, PhotoGallery  (no WebGL)
src/lib/business/
  api.ts        typed client over src/lib/cloudflare.ts's request helper
  draft.ts      localStorage autosave + merge (pure, tested)
  pricing.ts    formatting only — never computes a price the server did not send
  compatibility.ts  presentation of the three states + copy
```

### 8.3 Reuse, don't fork

`src/lib/cloudflare.ts` already provides the request helper, token storage, `ApiError` and `uploadFile`. `business/api.ts` wraps it; it does not reimplement it. `AuthModal` and `AppDialog` are mounted, not copied. `Navbar` gains a link (remember: it renders links twice — desktop and mobile sheet — and the mobile sheet layer already needed `element.evaluate(el => el.click())` in tests).

### 8.4 Client state

- Catalogue/product data: fetched per route, cached in memory for the session.
- Configuration draft: `localStorage` under `crx.business.draft.v1`, debounced 400 ms, schema-versioned (a version mismatch discards rather than crashing on an old shape).
- No global store is introduced. The app has no Redux/Zustand today and does not need one for this.

---

## 9. Security model

| Threat | Control |
|---|---|
| Price leakage for unconfirmed items | Server omits the field; client has no fallback price |
| Guest token guessing | 256-bit random token, hashed at rest (`token_hash`), expiry, max uses, revocable |
| Enumeration of quotations | Opaque `public_id` / token only; sequential ids never exposed |
| Cross-unit data access | Unit-scoped queries + 404 (not 403) on foreign units |
| Privilege creep in admin | Per-capability grants, `business.costs.view` separated, revoke-not-delete |
| Unauthenticated spam on request form | `checkRateLimit` + honeypot/timing check; **never** an account wall |
| XSS via customer notes | Stored as text, escaped at render, no `dangerouslySetInnerHTML` on business data |
| Upload abuse | Mime allow-list, size cap, magic bytes, key prefixing, no user-controlled path segments |
| Money tampering | Totals recomputed server-side from line items; client-submitted totals ignored |
| Audit gaps | `audit()` on every write; PHANTOM actions audited too |
| Schema-boot outage | No `;` inside `BUSINESS_SCHEMA` literals; extend schema-resilience test |
| Accidental payment surface | No payment SDK in the dependency graph; a CI grep asserts the string `stripe|paystack|card number` never enters `src/components/Business/` |

The last row is a cheap, high-value test. The requirement "no checkout, no payment" is best enforced mechanically rather than by memory.

---

## 10. Multi-business isolation mechanics

`isolate.ts` exposes:

```ts
resolveUnit(c, slugOrId)                 → unit row, or 404
requireBusinessCapability(unitId, key)   → middleware
scopedWhere(unitId)                      → 'AND unit_id = ?' fragment for hand-written SQL
```

Every admin query composes `scopedWhere`. Every public query filters `unit_id` from the resolved unit and `status`/`published_at` eligibility. A single unscoped `SELECT` in an admin handler is a data-leak bug, so a grep-based CI check asserts that `business_[a-z_]+` tables are never queried in `routes-admin.ts` without a `unit_id` condition in the same statement — crude, but it catches the mistake that matters.

Consolidated cross-unit reporting exists **only** under `requirePhantom` and is labelled "Consolidated" in the UI.

---

## 11. Testing strategy

Continuing the repository's hand-rolled `node` harness convention (no new framework, no new dependency):

| Suite | Style | What it proves |
|---|---|---|
| `business-tests.mjs` | `node:sqlite` + real worker | schema boot, request submit, numbering concurrency, price stripping, capability denial |
| `business-compat-tests.mjs` | pure | ~40 evaluator cases: exact, descended, expired, absent, no-union, no-transitive |
| `business-draft-tests.mjs` | pure | autosave shape, version mismatch, merge rules (max qty, notes concat, conflict list) |
| `business-money-tests.mjs` | pure | minor-unit arithmetic, formatting, invoice balance, no float drift |
| `business-ui-tests.mjs` | source/markup | four media states render, "Request Price" path, no payment strings, no `dangerouslySetInnerHTML` |
| `business-browser-check.mjs` | jsdom vs `wrangler pages dev` | `/business` deep link, mobile 364 px, **Member Portal door on every business page** |
| extend `login-journey-check.mjs` | existing | the round-9 requirement still holds on the new pages |

Critical: jsdom harnesses in this repo must define `IntersectionObserver` **and** `ResizeObserver` on the **global**, not only on `window`. Skipping that produced a false "boot crash" report once already.

Typecheck gates: `npm run typecheck` must stay **clean**; `npx tsc -p tsconfig.functions.json` must not exceed the **191** pre-existing errors.

---

## 12. Deployment and rollback shape

- **No new secrets.** D1 `DB`, R2 `BUCKET`, `JWT_SECRET` are all already bound.
- **Additive schema.** New tables appear via `CREATE TABLE IF NOT EXISTS` on the next cold start. Nothing existing is dropped or altered.
- **Rollback** = revert the commit; on the next deploy the Function simply stops querying `business_*`. The tables remain harmlessly (and must not be dropped in a panic — see the roadmap's rollback section).
- **Service worker:** bump `CACHE` (`code-rx-v17` → `v18`) on the release that first ships `/business`; the shell is network-first, so a stale shell cannot pin an old business bundle for long.

---

## 13. Deliberate non-goals

- No payment gateway, no card handling, no orders without a human-issued quotation.
- No WebGL in Phases 2–5 (see the design document §7 for the full evaluation and the gating conditions).
- No new auth system, no new permission paradigm, no fourth source of truth for "who may do what".
- No rewrite of `App.tsx`, `Navbar`, `cloudflare.ts`, `auth.ts` or `schema.ts` — additive edits only.
- No new framework, no state library, no test runner, no UI kit.
- No multi-unit UI before a second unit exists (data model yes, UI no).
- No invented catalogue content of any kind.
