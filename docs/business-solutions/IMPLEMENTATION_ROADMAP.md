# Code Rx Society — Business Solutions
## Phase 1 · Document 5 of 5 — Implementation Roadmap

**Purpose:** the exact sequence in which this gets built, what "done" means at each step, and how each step is undone if it goes wrong. Every phase is independently shippable and independently revertible.

**Ground rule for all phases:** additive only. No rewrite of a working component, no auth change, no destructive schema change, no new dependency without a stated reason and a size.

---

## 0. Standing gates (apply to every phase)

| Gate | Requirement |
|---|---|
| `npm run typecheck` | **clean** (0 errors) |
| `npx tsc -p tsconfig.functions.json --noEmit` | ≤ **191** pre-existing errors (baseline measured at `be978e3`) |
| `npm run build` | succeeds; report the new `dist/index.html` size and gzip size |
| Existing suites | all still pass at their current counts: client-portal 1,622 · cgm 1,186 · cgm-ui 552 · cgm-browser 274 · founders 97 · founders-browser 142 · founders-ui 115 · sampling 157 / 111 · login-schema 16 · schema 14 · **login-journey 66** |
| Browser sweep | `/business` routes plus the eight existing public hashes, at **364 px** and **1280 px** |
| Member Portal door | still opens the login page on **every** page, including every new `/business` page |
| Bundle delta | JS ≤ +60 KB gzip, CSS ≤ +15 KB gzip against the phase's baseline |
| No new secrets | `wrangler.toml` unchanged in `[vars]`; no secret added |
| No payment surface | grep for `stripe|paystack|flutterwave|card ?number|cvv` in `src/components/Business/` returns nothing |
| Diff scope | only the files the phase names |

**Rollback convention (all phases):** revert the commit → redeploy. Because every schema change is `CREATE TABLE IF NOT EXISTS` and every route is a separate registration, reverting the code simply stops the new surface from being reachable. **Do not drop tables during a rollback.** They are inert without their routes, and the data may be needed to recover a customer's quotation. Dropping is a deliberate, separate, backed-up operation.

Service worker: bump `CACHE` (`code-rx-v17` → `v18`) on the first release that ships `/business`, and on any later release that changes the shell's caching behaviour.

---

## Phase 1 — Audit and blueprint ✅ *(this deliverable)*

**Delivered:** `docs/business-solutions/` — five documents. No code, no schema, no config, no dependency, no deploy.

**Acceptance:** documents cite real file paths and line numbers from `be978e3`; every unverifiable claim is marked as such; `git status` shows only the new `docs/` files; the repository is otherwise byte-identical.

**Rollback:** delete the directory. Nothing else changed.

**Open decisions surfaced for the user (block Phase 2):**
1. ~~Palette resolution — booklet forest/gold/cream vs live light slate vs Connect Card lime.~~ **RESOLVED, and then OVERRULED.** The booklet palette was adopted in Phase 2 and then replaced by an explicit direction change: the division now uses the Society website's own white/light identity (design doc §2.2b, blueprint §0). The booklet is the content reference only.
2. Sub-brand wordmark lockup; and `CodeRx` vs `Code Rx` spelling.
3. Supply of the Business Booklet (not in the repository).
4. Catalogue content: categories, products, real prices, which prices are publishable.
5. Currency and whether tax/delivery/installation are quoted separately.
6. Confirmation that "no account required" includes the quotation *accept* step (this document assumes yes — tokenised link).

---

## Phase 2 — Foundation: shell, schema, three public pages

> ### ✅ COMPLETE — see [`PHASE_2_IMPLEMENTATION.md`](./PHASE_2_IMPLEMENTATION.md)
>
> Shipped as **routing + brand system + responsive shell + content + motion
> foundation**, which is the scope the Phase 2 brief actually specified.
>
> **Delivered:** `/business` and eight division addresses as real paths (direct
> entry, refresh, back-navigation all verified); a `.biz` design system built on
> the **Society website's own white/light tokens** (14 values referenced, never
> redefined, contrast measured, 0 of 79 selectors leaking outside `.biz`) —
> see the correction note below; the shell, its ten primitives, and one
> single source for navigation; the six-band landing page and five real inner
> pages; three honest "planned" pages; the motion foundation with reduced motion
> handled at both the CSS and JS layers; `login-journey-check` **66 → 128**.
> Bundle **+12,503 B gzip (+2.5 %)**, inside the +60 KB / +15 KB ceiling.
>
> **Deliberately deferred to later phases, with the reason:**
>
> - **`BUSINESS_SCHEMA`, the business API, and product/catalogue data** — the
>   brief forbids speculative endpoints, invented tables and a fake catalogue.
>   Building a schema before one confirmed product exists would design a database
>   around guesses. It moves to the phase that populates it.
> - **`/business/systems` and `/business/systems/<slug>`** — superseded. The
>   booklet's own structure (packages, software editions, POS devices, computers,
>   printers, network) is what the navigation now follows, so the invented
>   "systems" hierarchy was dropped rather than carried forward.
> - **The four media states and image derivatives** — there are no products to
>   photograph. The reserved hero plate is the type-led state; derivatives arrive
>   with the first upload.
> - **Product detail page** — Phase 4, with the catalogue.
>
> **⚠️ Palette correction (applied).** Phase 2 originally shipped a
> forest-green / gold / cream theme taken from the printed booklet. That was
> overruled: the division is a section of the *website*, and the website is the
> visual authority. Every `.biz` rule was rebuilt on the parent's own tokens —
> `:root` unchanged, no `--brand-*` redefined, the parent stylesheet's 3,421
> lines byte-identical (0 removed). The booklet keeps its role as the content and
> offering reference. Authority: blueprint §0, design doc §2.2b.
>
> **Not verified this round:** no browser binary exists in the build sandbox, so
> the responsive and visual acceptance criteria were checked statically, not by
> screenshot. This is the first thing to run in Phase 3.

**Goal:** `/business` exists, is reachable, is deep-linkable, adds no auth requirement, and breaks nothing.

**Build**
- `functions/lib/business/schema.ts` — `BUSINESS_SCHEMA` for: units, categories, products, variants, options, configuration steps, media, compatibility rules, sequences, requests, quote tokens.
- `functions/lib/business/isolate.ts`, `audit-business.ts`, `pricing.ts`, `media.ts`.
- `functions/business-routes.ts` — `registerBusinessRoutes(app)`; mounted with two lines in `[[path]].ts`.
- Public API: `units`, `categories`, `products`, `products/:id`, `compatibility/check`, request submit (stub).
- `App.tsx` — `/business` path branch with a `BusinessShell` that mounts **its own `<AuthModal>` and `<AppDialogHost>`**.
- `BusinessHome.tsx`, `Catalogue.tsx`, `ProductDetail.tsx` (all four media states).
- `.biz` token block in `index.css` (scoped — **`:root` untouched**).
- `business-*` test suites: backend (`node:sqlite`), schema-resilience extension, UI markup.

**Acceptance criteria** — as re-scoped to the delivered foundation:

- [x] `/business` and its eight addresses resolve as deep links **directly**
  (cold load and refresh both return the app; verified per address).
- [x] None of them renders inside the admin/dashboard shell.
- [x] **Member Portal door works on all seven navigation addresses** —
  `login-journey-check` extended from 66 to **128**, count only went up.
- [x] ~~Schema boots on a fresh empty D1~~ — **closed by Phase 4.**
  `functions/lib/business/schema.ts` boots 13 tables idempotently and seeds 7
  categories + 45 products + 6 compatibility rules. Verified against a fresh D1.
- [x] ~~A product with no confirmed price returns no price field~~ — **closed by
  Phase 4**, and proven in both directions: `business-price-gate-tests.mjs` (17
  checks) asserts an unconfirmed price is absent from the JSON entirely — neither
  the minor units nor a formatted string appears — while a confirmed one serialises
  as `GHS 1,250.00`. Live API: 45 products, 0 with a `price` key.
- [x] ~~All four media states at 364 px~~ — **closed by Phase 4** as far as it can
  be: the gallery renders the state it is actually in (currently "none", captioned),
  and zoom/sequence controls are offered only when the media exists. The 364 px
  visual sweep remains unmeasured — see the Phase 4 note on jsdom having no layout
  engine.
- [x] Bundle delta within budget (**+12,503 B gzip**); all eleven gated suites
  green; typecheck clean.
- [x] No auth or schema change to any existing table (`git diff HEAD -- functions/`
  is empty).
- [ ] **Responsive/visual criteria — NOT verified by screenshot.** No browser
  binary in the sandbox. Checked statically instead; a device sweep is owed.

**Risks** — `App.tsx` early return omitting the auth door (highest); schema semicolon; `PUBLIC_SITE_HASHES` mistake.
**Rollback:** revert commit. Tables remain, inert. `CACHE` bump if shipped.

---

## Phase 3 — Cinematic layer and the motion system

**Goal:** the business surface looks and feels unmistakably its own, on every device, without slowing anything down.

**Build**
- Motion tokens, the five permitted motions, the global reduced-motion policy + `useBizMotion()`.
- Hero reveal (once per page), section rise/stagger, cross-fade media, mobile sheet.
- Product card, compatibility chip, price display, specs table, provenance line.
- The four media states finished to production quality, including the type-led "none" state.
- Image derivatives at upload (3 widths), `srcset`/`sizes`, explicit dimensions.
- `saveData`/`effectiveType` degradation path.

**Acceptance criteria**
- [ ] Every animation is one of the five permitted motions; a grep finds no `back`/`elastic` easing, no infinite `box-shadow`/glow animation, no `animation-iteration-count: infinite` in `.biz` except a genuine in-flight loader.
- [ ] `prefers-reduced-motion: reduce` removes animation **and** loses no information (verified by rendering with the media query forced).
- [ ] LCP ≤ 2.5 s on throttled mobile; CLS < 0.05; INP < 200 ms.
- [x] Bundle delta within budget after the motion layer — **+5,095 B gzip whole-file;
  CSS 2,988 B of a 15,360 B allowance, JS ≤ 5,095 B of a 61,440 B allowance** (measured
  separately, per this document's own budget definition).
- [ ] 200 % zoom, full keyboard operation, and the axe-able basics (labels, roles, focus ring) all pass.
- [ ] Product detail is indistinguishable in *quality* across the four media states — reviewed side by side.

**Rollback:** revert. The motion layer is additive CSS + variants; removing it restores Phase 2 exactly.

---

## Phase 4 — Expanded catalogue and product detail ✅ *(delivered)*

> **Delivered.** 7 categories, 45 products, 6 compatibility rules, and a public API
> over 13 tables — all from the documented schema, none invented.
>
> - `business-compat-tests` **63/0** (pure, ~200 ms): no default-positive, no
>   category inference, no transitivity, no union, no negative inference, expiry on
>   read.
> - `business-price-gate-tests` **17/0**: the price boundary, both directions.
> - `business-catalogue-check` **77/0**: the shipped bundle, driven as a customer.
> - Bundle **+6,407 B JS / +1,102 B CSS gzip** — 10.4 % and 7.2 % of budget.
> - Functions typecheck held at its **191** baseline (verified by diffing error
>   sets, not assumed: the new registration was shifting a pre-existing error).
>
> **Still not verified:** responsive layout and horizontal overflow. jsdom has no
> layout engine, so these are printed as `SKIP` rather than passed. No product
> photography exists; the gallery states that instead of substituting stock images.
> The Setup Studio's schema (steps, step options, requests) is created and inert,
> ready for the next phase.

---

## Phase 5 — Setup Studio and guest selection

**Goal:** a customer can configure a system, leave, come back, and lose nothing.

**Build**
- Four-pane studio (mobile: one column + sticky summary), driven by `business_configuration_steps` data.
- Live compatibility evaluation; blocked options disabled **with reason**.
- `src/lib/business/draft.ts` — autosave (debounced 400 ms, versioned key), resume bar, merge rules.
- Readiness strip: ready / ready-with-questions / incomplete, with counts.
- Pure test suite for draft + merge.

**Acceptance criteria**
- [ ] A full configuration survives: reload, tab close, browser restart, and a cleared session — draft restored with **no** prices carried in it.
- [ ] Merge never loses a line: quantities combine by `max`, notes concatenate, conflicts are surfaced for the customer to resolve. No last-write-wins anywhere in the code (assert by test).
- [ ] An incompatible pairing is disabled **with its reason inline**, and never silently removed.
- [ ] Readiness copy names the exact missing steps ("2 required steps: Power, Connectivity"), never "please fill all fields".
- [ ] Studio fully keyboard-operable; sticky summary reachable one-handed at 364 px.
- [ ] Draft schema version mismatch discards cleanly (no crash on an old shape).

**Rollback:** revert. Drafts live in `localStorage` only; no server state to unwind.

---

## Phase 6 — Quotation request and the formal quotation

**Goal:** the commercial loop works end to end, with no payment surface, ever.

**Build**
- Multi-step request form (guest-first), server-side validation, `checkRateLimit`, duplicate-submit protection via idempotency key.
- `business_sequences` atomic numbering (`REQ-…`, `QT-<UNIT>-YYYY-NNNN`).
- Business Centre: request triage, quotation editor, issue/void.
- Tokenised `/business/q/<token>` — hashed at rest, expiring, usage-limited, revocable; accept (typed name + consent) and decline-with-reason.
- Email acknowledgement + quotation delivery (reuse existing notification/email helpers).
- Audit on every write.

**Acceptance criteria**
- [ ] A guest can go from `/business` to a submitted request **without creating an account** — verified in a real browser at 364 px.
- [ ] References are unique under concurrency: N parallel submits → N distinct references (a real parallel test, not a reasoning claim).
- [ ] An unconfirmed price **cannot** reach the client: tested against the raw API response.
- [ ] Accepting a quotation takes **no payment details**, creates no invoice, and moves status to `accepted` with an audit row.
- [ ] An expired or revoked token returns a clear, non-alarming explanation — never a stack trace, never a generic 404.
- [ ] `grep` for payment SDKs / card fields / "checkout" / "buy now" in the business surface returns nothing.
- [ ] Quotation total is recomputed server-side; a tampered client total is ignored.

**Rollback:** revert. Existing quotations in `business_*` remain readable in the database; no existing table touched. **No data deletion.**

---

## Phase 7 — PHANTOM Business Centre (full)

**Goal:** the founder can run the business from one surface: catalogue, compatibility, quotations, orders, invoices, payments, reports.

**Build**
- Capability grants UI (`business_staff_grants`), revoke-not-delete.
- Cockpit, catalogue manager, compatibility matrix **with the unknown-coverage count**, quotation/order/invoice/payment screens, reports.
- `business.costs.view` isolated; consolidated cross-unit view gated to PHANTOM only.
- Audit view.

**Acceptance criteria**
- [ ] PHANTOM is the **same** actor and the **same** `audit_logs` — no parallel identity, no second admin system.
- [ ] A user holding `business.catalogue.edit` **cannot** see supplier cost (test asserts a 403 on the costs endpoint).
- [ ] A request naming a unit the actor has no grant in returns **404, not 403**.
- [ ] Every money-adjacent write produces an `audit_logs` row with actor + timestamp (assert per endpoint).
- [ ] The compatibility matrix reports a truthful unknown count — and that number is visible, not hidden.
- [ ] Confirming a price is a distinct, audited action with its own permission, not an implicit side-effect of editing a product.

**Rollback:** revert the routes; grants and data remain. No schema change to existing tables.

---

## Phase 8 — Orders, invoices, payments

**Goal:** the money side, correctly separated.

**Build**
- Order creation **only** from an accepted quotation; totals frozen at acceptance (`frozen_at`).
- Invoice issuance (may differ from order total), part-payments, balance = total − Σ payments.
- Void-never-delete throughout.
- Reports: pipeline (confirmed prices only), conversion, margin (gated), explicit unpriced-line count.

**Acceptance criteria**
- [ ] An order's total cannot be changed by later editing the quotation (frozen copy verified).
- [ ] An invoice is never edited to match a payment; payments reference invoices, and a part-payment leaves a correct positive balance.
- [ ] No float anywhere in money paths — integer minor units verified by a test that sums 100 random line items and compares to an integer expectation.
- [ ] "Profit" exists only as a query, with no `profit` column in any table (assert on schema).
- [ ] No customer-facing endpoint returns cost or margin (assert on response shapes).
- [ ] Voiding an invoice/quotation is reversible in audit terms and destructive in neither.

**Rollback:** revert routes. Financial rows remain intact and readable — **never** drop a table containing money records.

---

## Phase 9 — Inventory and procurement

**Goal:** know what is sellable and what it costs us.

**Build**
- Append-only `business_stock_movements`; derived `on_hand`, `reserved`, `incoming`, `sellable`.
- Purchase orders with supplier costs; link a PO to the customer order that motivated it.
- Low-stock and expected-delivery surfacing in the cockpit.

**Acceptance criteria**
- [ ] Stock is derived only from the movement ledger; no mutable quantity column exists.
- [ ] `sellable = on_hand − reserved` and never goes negative in the UI without an explicit, explained state.
- [ ] Cost is confined to purchase orders and the `business.costs.view`-gated endpoints.
- [ ] Adjustments require a reason and an actor; the ledger is never edited or deleted.

**Rollback:** revert. The ledger is append-only and safe to leave in place.

---

## Phase 10 — Fulfilment and CRM

**Goal:** deliver, install, hand over, and remember the relationship.

**Build**
- Order lifecycle `confirmed → procuring → ready → delivering → installed → closed`, each transition timestamped with an actor.
- `business_organisations` / `business_contacts` / `business_activities`, linked to `clients` **by id**, never duplicating a person.
- Delivery/installation notes and handover confirmation.

**Acceptance criteria**
- [ ] Every transition is timestamped with an actor and audited.
- [ ] A business organisation that becomes a Client Portal client is **linked** (`client_id`), not copied — no duplicate person records.
- [ ] Closing an order requires the handover step to be recorded.
- [ ] No transition can skip backwards without an explicit, audited correction.

**Rollback:** revert routes; lifecycle rows remain consistent because every transition was already timestamped.

---

## Phase 11 — Multi-business modules

**Goal:** a second commercial line can be opened by configuration, not migration.

**Build**
- Unit switcher in the Business Centre (PHANTOM only), unit-scoped routes and sequences.
- Per-unit grants, per-unit catalogue, per-unit reports.
- Consolidated PHANTOM-only view, clearly labelled.

**Acceptance criteria**
- [ ] A second unit can be created and populated **with zero schema changes**.
- [ ] Every admin query is unit-scoped — a grep-based CI check finds no `business_*` query in the admin routes without a `unit_id` condition.
- [ ] Cross-unit requests return 404, never 403.
- [ ] Consolidated reporting is unreachable without PHANTOM, and is labelled "Consolidated".
- [ ] Sequences are unique per unit.

**Rollback:** revert UI; data is already unit-scoped, so reverting to one unit is a visibility change, not a data change.

---

## Phase 12 — Hardening, performance, and the 3D decision review

**Goal:** prove it holds, then decide about 3D with measurements instead of opinions.

**Build**
- Full-suite extension; browser sweep across every business route at 364/1280 px; a11y pass; load and throttled-network pass.
- Reconciled final palette once the booklet is supplied; final wordmark.
- **3D review:** only if the build has first been split (see design doc §7.4). Measure the actual gzip delta before writing any WebGL code.

**Acceptance criteria**
- [ ] All standing gates green, including every pre-existing suite at its recorded count.
- [ ] LCP ≤ 2.5 s, CLS < 0.05, INP < 200 ms on throttled mobile, measured — not estimated.
- [ ] `GET /api/diagnostics` healthy in production, build tag visible, self-test green.
- [ ] A written go/no-go on 3D with real bundle numbers; **no** unconditional adoption.
- [ ] Rollback rehearsed once, end to end, on a preview deployment.

**Rollback:** standard revert. This phase changes no data model.

---

## 1. Sequencing rationale

- **2 before 3:** the shell must be proven first, and the bundle budget known before adding CSS.
- **3 before 4:** never style what is not yet reachable — and the motion and component system must be finished before a catalogue is built on it, or the catalogue invents its own.
- **4 before 5:** the catalogue must exist before a studio can select from it. A
  configurator over an empty catalogue selects nothing.
- **5 before 6:** a quotation request is only as good as the configuration it carries. Building the form first produces a form nobody can fill in.
- **6 before 7:** the customer loop must work before the operator console is optimised. The console serves a working loop.
- **8 after 7:** money screens need the capability and audit scaffolding from Phase 7.
- **8/9 after 7:** stock and fulfilment descriptions depend on orders existing.
- **11 last:** multi-unit is configuration over a proven single-unit model. Building it earlier is speculative.
- **12:** measurement cannot be honest until there is something to measure.

## 2. What is explicitly deferred

- WebGL 3D (gated behind a build split, and only ever for products with a real model).
- Multi-language quotations.
- Customer self-service ordering without a human-issued quotation — **permanently out of scope**.
- Any payment integration — **permanently out of scope** under the current requirement.
- Public customer reviews, ratings, or social proof derived from nothing.
- A public API for third parties.

## 3. Definition of done for the programme

A pharmacist on a 364 px phone, on a slow connection, in Accra, can:
discover a system → configure it correctly with the platform telling them honestly what is confirmed and what is not → send a quotation request without an account → receive a numbered, priced, expiring quotation → accept it without paying anything online.

And the founder can: price it, issue it, record what it cost, deliver it, invoice it, record what was paid, and see the margin — with every one of those actions attributable to a person and a timestamp.

If any of those is untrue, the programme is not done.
