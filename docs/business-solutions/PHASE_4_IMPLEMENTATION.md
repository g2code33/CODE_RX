# PHASE 4 — Expanded product catalogue, product detail and verified product information

**Status: complete, awaiting approval. Nothing pushed, tagged, released or deployed.**

Branch `arena/fb22fdab-code-rx`. `main` is still `1460a69`; deployed build still
`2026-11-17-portal-door`.

---

## 0. Phase 3 was verified before anything here was written

Verified against the actual source and the running build, not from the report:

| Phase 3 claim | How it was checked | Result |
|---|---|---|
| Seven bands, alternating ground | `biz-section--*` classes in the built DOM | 7, `L W L W L W L`, no neighbours alike |
| The ecosystem renders twelve objects | `login-journey-check` + built DOM | 12 objects, 12 buttons, `aria-hidden` composition |
| No WebGL / Three.js | `grep` for `three`, `webgl`, `canvas` in `src/` | none |
| `:root` untouched | byte compare against `HEAD:src/index.css` | identical |
| Suite counts | all eleven run | at or above recorded counts |
| Bundle | measured from `dist` | 514,136 B gzip, within budget |

Phase 3's own suite (`phase3-home-check`, 56 checks) and the eleven standing suites
were green before Phase 4 began.

---

## 1. What this phase actually built

The brief asks for a catalogue that is **database-ready, expandable, and never
fabricated**. Those three pull against each other, and the resolution is the
interesting part of this phase:

- **Database-ready** → real tables, real API, real seeding. Not a TypeScript array
  pretending to be a catalogue.
- **Expandable** → adding a product or a price is a row change, not a deploy.
- **Never fabricated** → the thing that makes it expandable (data an admin can
  write) is also the thing that could hold invented specs. So the *schema* refuses
  them: `spec_origin CHECK(spec_origin='admin_authored')`, and a price is only
  public once `price_confirmed_at` is stamped.

### 1.1 The catalogue, as shipped

| | Count |
|---|---|
| Categories (published) | **7** — the booklet's six offerings plus Business Packages |
| Products (published) | **45** |
| Products with a confirmed public price | **0** |
| Products with a verified specification | **0** |
| Compatibility rules | **6** |
| Product photographs | **0** — documented, with drawn placeholders |

The 45 products are the booklet's own list, in its own words: 5 software editions,
6 POS devices, 9 computers & hardware, 4 printing, 12 accessories & networking,
3 proposed packages, 6 professional services.

**Every one of them has `price_minor = NULL` and `specs = {}`.** That is not an
oversight or a placeholder state; it is the correct state. The booklet states no
price for any item and no specification for any item, and this phase does not
invent either.

### 1.2 New files

**Backend**
- `functions/lib/business/schema.ts` — the DDL from `SYSTEM_ARCHITECTURE.md` §3.2–3.3,
  transcribed with its constraints intact, plus the per-product-type spec vocabulary.
- `functions/lib/business/compatibility.ts` — the pure three-state evaluator.
- `functions/lib/business/seed.ts` — 7 categories, 45 products, 6 rules, all sourced.
- `functions/lib/business/catalogue.ts` — loading, idempotent seeding, and
  `toPublicProduct`, the single public serialiser.
- `functions/business-routes.ts` — the public API.

**Frontend**
- `src/lib/business/api.ts` — typed client over the existing `API_BASE`; no fork of
  the request helper.
- `src/components/Business/BusinessCatalogue.tsx` — category landing, search,
  filters, sort, empty states.
- `src/components/Business/BusinessProductDetail.tsx` — the detail page.

**Suites**
- `scripts/business-compat-tests.mjs` — 63 checks, pure, ~200 ms.
- `scripts/business-price-gate-tests.mjs` — 17 checks, the price boundary.
- `scripts/business-catalogue-check.mjs` — 77 checks, the shipped bundle.

**Modified**
- `functions/[[path]].ts` — one import, one registration.
- `src/components/Business/BusinessShell.tsx` — `/business/products/:publicId` route.
- `src/lib/business/routes.ts` — `products` is no longer a placeholder page.
- `src/index.css` — catalogue and detail styles, all inside `.biz`.

---

## 2. Catalogue data structures

The schema is the documented one. Where the document specifies a constraint it is
in the SQL, because a guarantee written as a comment is not a guarantee:

```sql
spec_origin TEXT NOT NULL DEFAULT 'admin_authored'
  CHECK (spec_origin = 'admin_authored')
```

There is one legal value. Writing anything else fails the insert. This is the
Phase 1 guarantee, and it is now enforced by the database rather than by
convention.

```sql
CHECK (subject_type <> target_type OR subject_id <> target_id)   -- no self-pairing
CREATE UNIQUE INDEX idx_business_compat_pair ON business_compatibility_rules
  (subject_type, subject_id, target_type, target_id);            -- one rule per pair
```

Every statement is `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`.
Applying it twice is a no-op, and reverting the code leaves the tables inert —
nothing is dropped, so no customer data is lost on a rollback.

### 2.1 Product fields

**Public shape** (`toPublicProduct`, built field by field):

`publicId, categoryId, slug, sku, name, tagline, summary, description, outcomes[],
audience[], mediaKind, primaryMediaId, specs{}, features[], price?, warranty,
leadTime, sourceReference, status, updatedAt`

**Not in the public shape, by construction:** `id` (internal), `created_by`,
`updated_by`, `price_confirmed_by`, `retired_at`, `spec_origin`, any supplier cost.
The shape is assigned field by field rather than spread, so a column added to the
table in future is *invisible* here until someone deliberately adds it. A spread
would have leaked it automatically.

### 2.2 Product-type-specific specifications

The brief: *do not force software, printers, computers and accessories into the same
specification structure.* Eight kinds, each with its own allow-list
(`SPEC_KINDS` in `schema.ts`):

| Kind | Fields |
|---|---|
| `software` | edition, modules, deployment, devicesIncluded, usersIncluded, supportIncluded |
| `pos_device` | screenSize, connectivity, interfaces, power, inBox |
| `computer` | processor, memory, storage, display, operatingSystem, interfaces, power |
| `printer` | printMethod, printWidth, paperType, speed, interfaces, power |
| `consumable` | paperType, width, length, gsm, packSize, compatibilityText |
| `network` | ports, speed, standards, wireless, power |
| `accessory` | capacity, length, interfaces, power, inBox |
| `service` | includes, engagement, prerequisites |

`isValidSpecField(kind, key)` is the write-path validator, so a typo becomes an
error rather than a spec nobody can source. The list is also exposed at
`GET /api/business/spec-kinds`, so the customer page and any future admin form
share one vocabulary instead of drifting.

A spec field that is absent is **absent** — never `null`, never "TBC" rendered as a
value.

---

## 3. Price controls

This is the part the brief is most specific about, so it is worth stating exactly:

> Do not hide an unconfirmed price with CSS while leaving it in the page source or
> API response. The server must omit prices that are not authorized for public
> display.

**The gate:**

```
public  ⟺  price_minor IS NOT NULL  AND  price_confirmed_at IS NOT NULL
```

In `catalogue.ts`:

```ts
if (isPriceConfirmed(row)) {
  product.price = { minor, currency, formatted };   // the key is ADDED
}
// otherwise the key does not exist — not null, not 0
```

`isPriceConfirmed` additionally requires a finite, non-negative number and a
non-blank timestamp. A blank string is not a confirmation; a negative number is not
a price.

**Measured on the live API:**

```
GET /api/business/products        → 45 products, 0 with a `price` key
raw grep for "price[A-Za-z_]*"    → only `price` (in meta.priced: 0)
GET /api/business/products/biz-pos-terminal → 'price' in data === false
```

**Proven in both directions** by `business-price-gate-tests.mjs` (17 checks): an
unconfirmed price is absent from the JSON entirely — neither `125000` nor `1,250.00`
appears anywhere in the serialised output — and a confirmed one appears formatted as
`GHS 1,250.00` with the pesewa preserved.

**Why not test through a route?** A test-only endpoint that writes prices would be a
hole in the deployed worker even if labelled "tests only". Testing the serialiser
directly tests the actual boundary and leaves no such endpoint behind.

**Formatting:** `GHS 1,250.00` — integer minor units in, string out, one function
(`formatGhs`) used by both server and client so a total cannot drift.

---

## 4. Compatibility

The three states, implemented exactly as `SYSTEM_ARCHITECTURE.md` §6 specifies.

**Resolution order** — narrowest first, first match wins:
1. exact pair, matched in **both directions** (compatibility is symmetric as a fact;
   storing it once is what keeps the unique index one-rule-per-pair)
2. descended: a rule naming an option/variant answers for its parent product, using
   an injected `ownerOf` lookup — never guessed
3. otherwise `needs_verification` with reason `no_rule`

**What it refuses to do, each with a test:**

| Forbidden | Test |
|---|---|
| default-positive | no rule → `needs_verification`, 4 checks |
| category inference | two products in one category are not auto-compatible |
| transitive inference | A↔B and B↔C leave A↔C `needs_verification` |
| union across pairs | three pairwise-working items make no fourth claim |
| negative inference | no rule never yields "incompatible" — that state does not exist |
| silent expiry downgrade | a lapsed `confirmed` becomes `needs_verification`, **not** `recommended` |

**Expiry on read.** `evaluatePair(a, b, rules, now)` takes `now`; a lapsed rule
returns `needs_verification` + `reason: 'expired_rule'` + `lapsed: true` and keeps
its caveat, so the UI can say the honest thing: *we confirmed this once; the
confirmation has lapsed.* A rule that expires exactly now counts as expired.

**Basis is shown, not just the state.** `manufacturer_document` renders as
"Confirmed against the manufacturer's documentation". The internal enum never
reaches a customer, because "confirmed" without a basis is a colour, not a claim.

**The six seeded rules** are deliberately few. They state only what the booklet's
structure supports — a receipt printer is part of a POS counter, a thermal roll is
what a receipt printer consumes — and every one is `recommended`, not `confirmed`,
with a caveat. The absent pairs are the honest `needs_verification`, and no attempt
was made to fill a matrix.

**Live proof:**

```
till ↔ receipt-printer → recommended, basis "Confirmed by our supplier",
                         caveat "…confirmed with your quotation", reason exact_rule
laptop ↔ router        → needs_verification, reason no_rule
```

---

## 5. Media handling

**No product photography exists.** This is unchanged from Phase 3 and is stated
rather than papered over.

The four media states from `SYSTEM_ARCHITECTURE.md` §7 are modelled
(`business_media`, `business_media_frames`) and the gallery renders the state it is
actually in:

| State | Shipped? | What the page shows |
|---|---|---|
| photograph | no | — |
| image sequence (drag-to-rotate) | no | — |
| model still | no | — |
| **none** | **yes** | a drawn plate captioned "Image pending", plus a line saying no stock picture stands in for it |

Zoom is offered **only** when `primaryMediaId` exists — a zoom control on a
placeholder would be an affordance that does nothing.

**Loading discipline.** There is no catalogue media, so the homepage preloads none
(the Phase 4 suite asserts `main img` = 0 and `link[rel=preload][as=image]` = 0 on
`/business`). When frames do arrive they load on the product page only, after the
hero, and not on `saveData` — the same gate `useScrollLinkedMotion` already uses.

---

## 6. Content classification

Brief §11 requires every piece of added content to be classified. Each seeded
product carries `sourceReference` naming its booklet page, and the categories carry
`content_class = 'verified_coderx'`:

- **Verified CodeRx information** — the booklet's categories, product names and
  one-line summaries. Every one of the 45 products has a `sourceReference`.
- **Verified manufacturer information** — none. No manufacturer documentation was
  supplied, so no spec claims it.
- **Labelled general educational guidance** — the "Before buying" lists on each
  category, which the UI captions *"General guidance, not a specification or a
  promise."*
- **Unconfirmed** — not seeded at all, and the schema has no place for it to
  become a fact.

The three packages keep `content_class = 'verified_coderx'` for their *existence*
and state in their own copy that their **contents are proposed** and installation,
delivery and warranty are unfilled — which is what the booklet prints.

---

## 7. Test results

Typecheck: `tsc --noEmit` **clean**. Functions check: **191 errors, exactly the
documented baseline** (see §7.1).

| Suite | Recorded | Result |
|---|---|---|
| login-journey-check | 133 | **133 / 0** |
| founders-browser-check | 142 | **142 / 0** |
| founders-tests | 97 | **97 / 0** |
| founders-ui-tests | 115 | **115 / 0** |
| cgm-tests | 1186 | **1186 / 0** |
| cgm-ui-tests | 552 | **552 / 0** |
| cgm-browser-check | 274 | **274 / 0** |
| client-portal-tests | 1622 | **1622 / 0** |
| client-portal-ui-tests | 698 | **698 / 0** |
| sampling-tests / ui / browser | 157 / 111 / 46 | **157 / 111 / 46, all 0 failed** |
| login-schema-repair-tests | 16 | **16 / 0** |
| schema-resilience-tests | 14 | **14 / 0** |
| raw-delivery-tests | pass | **all passed** |
| phase3-home-check | 56 | **56 / 0** |
| **business-compat-tests** (new) | — | **63 / 0** |
| **business-price-gate-tests** (new) | — | **17 / 0** |
| **business-catalogue-check** (new) | — | **77 / 0** |

### 7.1 The 191 baseline, verified rather than assumed

The roadmap's standing gate is "≤ 191 pre-existing errors (baseline measured at
`be978e3`)". Adding a route module initially produced **192**. Rather than assume
which error was mine, I diffed the two error sets:

```
with registration     192
without registration  191
present only with registration:
  functions/[[path]].ts(1187,24): TS2345: 'Hono<AppEnv…>' not assignable to 'Hono<{Bindings: Env}…>'
```

The registration line had *shifted* one pre-existing error (`registerFounderRoutes`
carries the identical complaint at 1186) onto its own line number. My module was
typed `Hono<{ Bindings: Env }>`, which is narrower than the caller's `Hono<AppEnv>`;
`registerClassGroupRoutes` uses `Hono<any>` to avoid exactly this. Matching that
established signature returned the count to **191**, and all four new backend
modules also typecheck clean under `--strict` in isolation.

### 7.2 What could not be verified here

- **No real browser.** jsdom has no layout engine (`offsetWidth` is always 0), so
  **responsive layout at 390 px and horizontal overflow are printed as `SKIP`** with
  that reason, not passed silently.
- **No image sequence** exists, so drag-to-rotate is `SKIP` and stated as the
  static-gallery state.
- **No administrator interface.** Brief §10 allows this — implement the customer
  catalogue against the approved contracts, and do not build a second admin system.
  Prices and specs are therefore written by SQL until PHANTOM's Business Centre
  exists; the schema and the serialiser are ready for it, and the write path is
  validated by `isValidSpecField`.

A real-device pass (phone 390 px, tablet) is the remaining gap before "verified" in
the sense meant: open `/business/products`, check no sideways scroll, that the filter
panel is usable with a thumb, and that the detail page's spec table does not overflow.

---

## 8. Performance

Measured from the production build, single file, `gzip -9`:

| | Phase 3 | **Phase 4** | Δ this phase |
|---|---|---|---|
| Whole file raw | 2,074,596 B | **2,108,876 B** | +34,280 B |
| Whole file gzip | 514,136 B | **521,606 B** | **+7,470 B** |
| JS gzip | 478,182 B | **484,589 B** | **+6,407 B** |
| CSS gzip | 34,359 B | **35,461 B** | **+1,102 B** |

Against the roadmap budget, measured separately as that document defines it:

| | Allowance | Used | |
|---|---|---|---|
| JS | 61,440 B gzip | **6,407 B** | 10.4 % |
| CSS | 15,360 B gzip | **1,102 B** | 7.2 % |

Cumulative across Phases 2–4: **+25,068 B gzip (+5.0 %)** on the original 496,538 B
baseline — still under half of what Three.js alone would have cost, for a
database-backed catalogue with a compatibility engine.

**Why it stayed small:** no new dependency; no product imagery to load; the 45
products ship as SQL seed rows executed server-side, not as client-side data; the
catalogue and detail code is ordinary React with Framer Motion already in the
payload.

---

## 9. Deliberate omissions, and why

| Not built | Reason |
|---|---|
| "Add to selection" behaviour | The button exists, **disabled**, with `aria-describedby` naming the Setup Studio. A control that silently does nothing is worse than one that says why. Phase 5. |
| Price filter / spec filter | Would be permanently empty (0 priced, 0 specified). The page says so in one line instead of offering a dead filter. |
| A second admin interface | Brief §10 forbids it. The schema, contracts and validators are ready for PHANTOM's. |
| Image sequences | No approved asset exists. The gallery states which of the four media states it is in. |
| Checkout, cart, payment | Never. Model is enquiry → quotation → confirm → fulfil. |
| Public API for anything with personal data | This phase's routes expose catalogue data only. No request submission, no quotation tokens — those are Phase 5/6. |

---

## 10. What is left for the next phase

- **Phase 5 — Setup Studio and guest selection.** The schema it needs
  (`business_configuration_steps`, `business_step_options`, `business_requests`) is
  already created and inert.
- **PHANTOM Business Centre** — the write side, so prices and specs are authored
  through an interface instead of SQL.
- **Product photography** — 45 items, against the `ART_DIRECTION` contract already
  in `src/data/business.ts`.
- **Real-device visual pass.**

**Phase 4 stops here. Awaiting approval before Phase 5.**
