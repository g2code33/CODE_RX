# Phase 7 — PHANTOM Business Centre, Central Administration and Quotation Management

**Status:** implemented and verified. Not deployed.
**Branch:** `arena/fb22fdab-code-rx`.
**Depends on:** Phases 1–6 (schema, catalogue, media, selection studio, quotation engine).

---

## 1. What Phase 7 is

Phases 4–6 built a public business site and the machinery behind it: a catalogue, a
selection studio, and a quotation engine. All of that could only be operated by hand,
against the database, or through routes written for the public journey.

Phase 7 adds the **operational layer**: the place where a person actually runs the
division. It is not a second website. It is a section inside the PHANTOM Control Center,
which already exists, already authenticates, and already has an audit ledger. A member of
staff signs in exactly as they always have, and finds Business Solutions among the PHANTOM
sections.

The central design decision follows from the brief's hardest rule — *do not introduce a
fourth authentication system*. PHANTOM is the authority. The Business Centre borrows its
identity, its sessions, its actor model and its audit log, and contributes one thing of its
own: a **capability vocabulary** that decides what a business role may do.

---

## 2. Where it lives

| Concern | File |
| --- | --- |
| PHANTOM integration point | `src/components/PhantomControlCenter.tsx` — `['business', 'Business Solutions', …]` tab |
| Admin shell and sections | `src/components/Business/Admin/BusinessCentre.tsx` |
| Section panels | `src/components/Business/Admin/*.tsx` |
| Typed admin client | `src/lib/business/admin-api.ts` |
| Admin routes | `functions/business-routes.ts` |
| Capabilities and roles | `shared/business/administration.ts` |
| Grant storage and audit | `functions/lib/business/grants.ts` |
| Media sniffing and storage | `functions/lib/business/media.ts` |
| Phase 7 DDL | `functions/lib/business/schema.ts` |
| API acceptance suite | `scripts/business-centre-check.mjs` |
| Rendered-DOM suite | `scripts/business-centre-dom-check.mjs` |

The Business Centre is compiled into the **same bundle** as PHANTOM. There is no second
entry point, no second login form, and no second session. The DOM suite asserts this by
extracting the single application module from `dist/index.html` and driving it.

---

## 3. Administrative interfaces

The brief lists twelve destinations. Several of them are the same screen seen from
different angles — *products* and *pricing* are both the catalogue, *quotation requests*
and *formal quotations* are both the pipeline. Collapsing them avoids a rail with twelve
items where three of them open the same table. The brief's twelve become **nine sections**:

| Section | Anchor | What it does | Brief's destinations covered |
| --- | --- | --- | --- |
| **Overview** | `#phantom-business-overview` | Operational counts, catalogue publication state, alerts, the money boundary | business dashboard, business overview |
| **Requests** | `#phantom-business-requests` | Enquiry triage: list, filters, detail, status, assignment, internal notes | quotation requests, customers (as seen through their enquiries) |
| **Quotations** | `#phantom-business-quotations` | Formal quotations: prepare, version, issue, review acceptance | formal quotations |
| **Catalogue** | `#phantom-business-catalogue` | Products: table, detail drawer, editing, publication checklist, media | products, services, packages, publication state |
| **Categories** | `#phantom-business-categories` | Category structure and copy | categories |
| **Pricing** | `#phantom-business-pricing` | Price governance: set, confirm, history, reasons | pricing, price visibility |
| **Product media** | `#phantom-business-media` | R2-backed image upload and metadata | product media |
| **Staff & permissions** | `#phantom-business-permissions` | Roles, grants, revocation | staff and permissions, business settings |
| **Audit history** | `#phantom-business-audit` | Actions and field-level changes | audit history |

Compatibility rules are edited inside the Catalogue section, beside the product they
govern, because a compatibility rule with no product in front of you is a guess.

### 3.1 Navigation and orientation

The rail is persistent and keyboard reachable. Selecting a section writes
`#phantom-business-<section>` to the address bar, so a screen can be linked to and the
Back button returns to the previous section rather than leaving the application.

### 3.2 Deliberate restraint

The brief asks for a professional administration surface and warns against overcrowded
dashboards and decorative animation. There is no animated flourish anywhere in the
Business Centre. Motion is limited to colour transitions on hover and focus rings. The
Overview shows counts and alerts; it does not show charts, because a chart of data that
does not yet exist would have to be invented.

### 3.3 Restriction is visible, not silent

The frontend does not hide sections based on a guessed permission. It asks the server,
and when the server answers 404 the panel says **"Not available to you"** with the
reason. A hidden button is not a security control — the brief says so explicitly — but a
silently missing screen is a bad experience that also teaches nobody why.

---

## 4. Roles and capabilities

### 4.1 Eight system roles

Defined in `shared/business/administration.ts` and seeded idempotently into
`business_roles`, so the vocabulary cannot drift between the Worker and the browser.

| Role | Description | Capabilities |
| --- | --- | --- |
| **Business Administrator** | Runs the division: catalogue, pricing, quotations, staff and settings. | requests.view, requests.triage, quotes.create, quotes.view, quotes.issue, quotes.void, catalogue.view, catalogue.edit, catalogue.publish, compat.view, compat.edit, reports.view, grants.manage |
| **Sales Manager** | Owns the enquiry pipeline and the quotations that come out of it. | requests.view, requests.triage, quotes.create, quotes.view, quotes.issue, quotes.void, catalogue.view, compat.view, compat.edit, reports.view |
| **Sales Staff** | Answers enquiries and prepares draft quotations for review. | requests.view, requests.triage, quotes.create, quotes.view, catalogue.view, compat.view |
| **Catalogue Manager** | Maintains products, specifications and media. Publishes to the site. | catalogue.view, catalogue.edit, catalogue.publish, compat.view, compat.edit, requests.view |
| **Inventory Officer** | Reads the catalogue and confirms fulfilment availability. | catalogue.view, requests.view, orders.confirm |
| **Accountant** | Reads the money side and records payments. Cannot edit the catalogue. | requests.view, quotes.view, invoices.create, payments.record, reports.view |
| **Technical Support** | Answers compatibility questions and reads what was sold. | requests.view, catalogue.view, compat.view, quotes.view |
| **Procurement Officer** | Sees supplier cost so goods can be bought at a margin. | catalogue.view, catalogue.edit, costs.view, reports.view |

**PHANTOM is not a role.** PHANTOM is the actor — the founder account — and holds every
capability by identity rather than by grant. This matters for tests: a suite that runs
only as PHANTOM proves the features work but proves nothing about restriction, because a
broken gate and a working gate look identical to a superuser. Section 9 therefore records
the separate restricted-actor verification.

### 4.2 Capabilities

```
business.requests.view      business.requests.triage
business.quotes.create      business.quotes.view     business.quotes.issue   business.quotes.void
business.catalogue.view     business.catalogue.edit  business.catalogue.publish
business.compat.view        business.compat.edit
business.orders.confirm     business.invoices.create business.payments.record
business.costs.view         business.reports.view    business.grants.manage
```

Custom authorized roles are supported by the same mechanism: create a row in
`business_roles` with any subset of the vocabulary. Nothing in the code special-cases the
eight system roles at request time.

### 4.3 How authority is decided

`business_staff_grants` is the **only** request-time authority. A role is a template that
*writes* grants; it is never consulted directly when a request arrives. Consequences:

- Revoking a capability takes effect on the **next request**, because nothing is baked
  into the JWT.
- A role can be edited without silently re-opening access granted earlier.
- Revocation is a `revoked_at` timestamp, never a delete, so the history of who held what
  survives.

### 4.4 The gate

Every admin route opens with `requireAuth` → `actorFromContext` → `hasBusinessCapability`
→ `audit`, through one helper, `requireBusinessStaff`, written once rather than pasted
thirty times:

- **No actor** → `401`.
- **Actor without the capability** → **`404`, never `403`.**

The 404 is deliberate. A 403 confirms that the thing exists and is merely off-limits,
which tells an attacker exactly where to aim next. A 404 says "there is nothing here for
you", which is true and unhelpful.

### 4.5 Server-side, not button-side

The brief requires that sensitive permissions be enforced server-side and that hidden
frontend buttons not be treated as security. The suites prove this by calling the routes
directly with a valid token belonging to an actor who should not have the capability, and
asserting the 404. The frontend's own hiding is a convenience layered on top, never the
control.

---

## 5. API operations

All paths are under `/api/business/admin/`. Every one requires a bearer token.

### 5.1 Overview and governance

| Method | Path | Capability | Purpose |
| --- | --- | --- | --- |
| GET | `/dashboard` | requests.view | Counts, catalogue state, alerts, money boundary |
| GET | `/permissions` | grants.manage | Role vocabulary and current grants |
| POST | `/permissions/grant` | grants.manage | Grant one capability to one user |
| POST | `/permissions/revoke` | grants.manage | Revoke one capability (`revoked_at`) |
| POST | `/permissions/role` | grants.manage | Apply a role's capability set to a user |
| GET | `/audit` | reports.view | The action ledger |
| GET | `/costs` | costs.view | Supplier cost, for procurement only |

### 5.2 Enquiries and quotations

| Method | Path | Capability | Purpose |
| --- | --- | --- | --- |
| GET | `/requests` | requests.view | Enquiry list, filtered |
| GET | `/requests/:publicId` | requests.view | Detail, with selected products and configuration snapshot |
| POST | `/requests/:publicId/status` | requests.triage | Move the request through its lifecycle |
| GET | `/requests/:publicId/notes` | requests.view | Internal notes (staff only) |
| POST | `/requests/:publicId/notes` | requests.triage | Add an internal note |
| POST | `/requests/:publicId/assign` | requests.triage | Assign a responsible member of staff |
| GET | `/quotations/:publicId` | quotes.view | A formal quotation |
| POST | `/quotations` | quotes.create | Prepare a quotation from a request |
| POST | `/quotations/:publicId/issue` | quotes.issue | Issue it to the customer |
| POST | `/quotations/:publicId/revise` | quotes.create | Create a new version — never overwrite |
| POST | `/quotations/:publicId/void` | quotes.void | Void without destroying history |

### 5.3 Catalogue, pricing and media

| Method | Path | Capability | Purpose |
| --- | --- | --- | --- |
| GET | `/catalogue/products` | catalogue.view | Every product whatever its status |
| GET | `/catalogue/products/:publicId` | catalogue.view | Detail, with media and specs |
| PUT | `/catalogue/products/:publicId` | catalogue.edit | Edit copy, specifications, features |
| POST | `/catalogue/products/:publicId/status` | catalogue.publish | Publish, unpublish, archive |
| POST | `/catalogue/products/:publicId/price` | **catalogue.publish** | Set, confirm or clear a public price |
| GET | `/catalogue/products/:publicId/price-history` | catalogue.view | Every price change ever made |
| GET | `/catalogue/categories` | catalogue.view | Category list |
| PUT | `/catalogue/categories/:id` | catalogue.edit | Category copy |
| POST | `/catalogue/media` | catalogue.edit | Upload and register an image |
| PUT | `/catalogue/media/:id` | catalogue.edit | Media metadata, archive |
| GET | `/catalogue/media/:id/file` | *published: public; otherwise catalogue.view* | The bytes |

**Setting a price is gated on `catalogue.publish`, not `catalogue.edit`.** A price is a
public commercial statement; it carries the same authority as putting the product on the
site. An editor may write a description without being able to quote a figure to the world.

### 5.4 The review table

`ROUTE_CAPABILITIES` in `functions/lib/business/isolate.ts` lists every admin route beside
its required capability, so the whole surface can be reviewed in one place. A review table
that has drifted from the code is worse than no table: it tells a reviewer that a route
needs `catalogue.edit` while the route actually asks for `costs.view`. The suite therefore
compares the declaration against the route registrations **both ways** and fails if:

- the table declares a route the code does not register (invented),
- a declared capability differs from the one the handler enforces (drifted),
- a registered admin route is missing from the table (hidden), or
- a route is registered with no capability gate at all (ungated).

It currently reports 28 declared, 28 registered, no discrepancies in either direction.

---

## 6. Price governance

Prices are integer minor units everywhere. No floating-point arithmetic touches an
authoritative figure.

### 6.1 Lifecycle

A product price moves through explicit states:

- **No price** — legitimate. The product is published with price on request.
- **Set, unconfirmed** — recorded, audited, and **not public**.
- **Confirmed** — public, because a human put their name to it.
- **Cleared / expired** — returns to price on request; history keeps the prior value.

### 6.2 What a change records

Every change to the price table writes to `business_price_history` with:

- the **previous** value,
- the **new** value,
- the **actor** who made the change,
- the **timestamp**,
- the **reason**, required for a genuine change.

A confirmation is recorded honestly. When a price is confirmed without the figure moving,
`previous_minor` is `null`, not a copy of `new_minor` — writing the new value into both
columns would make the history read as a change that never happened. The route compares
the stored value against the new one to decide whether a confirmation survived a change.

### 6.3 The public boundary

`isPubliclyPriceable` is exactly:

```
status === 'published'  AND  price_minor > 0  AND  price_confirmed_at IS NOT NULL
```

An unconfirmed price is **omitted from public API responses** — not returned as `null`,
not returned with a flag. It is absent, so no component can accidentally render it. The
suite proves the intermediate state: set a price, confirm it is absent from the public
endpoint, then confirm it and watch it appear.

### 6.4 Validation

- A fractional price is rejected (`422`).
- A price change without a reason is rejected (`422`).
- A no-op `set` says the price is already that value *and tells you whether it is public*,
  pointing at "Confirm it instead" when the value matches but confirmation is missing.
- A `confirm` with no price in the payload resolves to the stored value, or refuses with
  "no price to confirm yet" if there is none.

---

## 7. Catalogue and publication

### 7.1 Product states

`draft` → `published` → `unpublished` → `archived`. There is **no delete path for a
product**. A product that has appeared on a quotation must remain readable forever, so
archiving is the terminal state and it leaves every historical reference intact.

Archiving and unpublishing require confirmation, through the repository's own hosted
dialog (`appDialog`), not a browser-native `confirm`. Both take a product off the site, so
both ask first and explain what changes and what does not.

### 7.2 The publication checklist

Publishing runs a set of named checks and refuses with `422` and **the blockers, named**,
so an administrator knows what to fix rather than that something is wrong. The checks
include:

- the product has a description,
- specifications carry a `sourceReference`,
- required media is present,
- the category exists,
- the slug is unique.

The verdict lists at least six checks and names every failing one.

### 7.3 Specifications must be sourced

A specification without a `sourceReference` is refused at `422`. The brief forbids
letting administrators publish fabricated or unverified specifications without
appropriate review; the cheapest reliable enforcement is to require that every claim
points at where it came from. A spec that cannot cite a source cannot go public.

### 7.4 Archives, not erasures

Anywhere historical records matter — products, media assets, roles — the operation is an
archive or a deactivation. Nothing that a customer was ever shown is deleted.

---

## 8. Media management

### 8.1 Storage

Media lives in the **existing Cloudflare R2 bucket** (`BUCKET`), with metadata in
`business_media_assets`. Object keys are random and assigned by the server; a key is never
derived from a filename.

### 8.2 Upload validation order

1. **Size** — a floor of 8 bytes (below that is not a real file) and a ceiling that
   returns `413`.
2. **Content sniffing** — the actual type is determined from the bytes, not the name.
3. **Checksum** — computed with `crypto.subtle.digest` over a `Uint8Array`.
4. **Random key** — assigned after the bytes are known to be what they claim.

The brief says not to trust filename extensions alone, and this is the literal
implementation: a PDF renamed `.png`, an HTML document renamed `.png`, and an SVG are all
refused with `415`, and the error **names the real type** it found.

### 8.3 Serving

Private and draft assets are served only to a session holding `catalogue.view`. Published
assets are public, because `<img>` tags carry no `Authorization` header — so the route
takes `requireAuth` *inside* the private branch rather than as middleware. Applying it
unconditionally would make every public product image a `401`.

Responses carry `X-Content-Type-Options: nosniff` and
`Content-Security-Policy: default-src 'none'; sandbox`.

### 8.4 Draft assets stay private

An archived asset never deletes its R2 object; it stops being served. A guest requesting a
draft asset receives the same `404` as a guest requesting a missing one, so the existence
of an unannounced upload is not disclosed.

---

## 9. Privacy and the money boundary

### 9.1 Internal notes are internal

Internal notes live in `business_request_notes` and are reachable only through
`requests.triage`/`requests.view`. The suite asserts that a note's body never appears in:

- the request detail returned to a caller without the capability,
- the **public** quotation tracking lookup,
- any customer-visible response.

### 9.2 The money boundary

The dashboard is shaped so that **a revenue figure is impossible to render from it**:

- there is no `revenue` field and no `profit` field;
- `financials.available` is `false`, with a reason explaining that financial reporting
  arrives with invoicing and payments and will be calculated from invoices and recorded
  payments — never from requests;
- accepted quotation value is returned as `acceptedValue` with `isRevenue: false` and a
  note saying no payment has been taken.

Enquiries and accepted quotations are **counted separately** and never summed into
anything that reads as income.

### 9.3 The value itself is restricted

The pipeline *counts* are an enquiry-triage concern, covered by `requests.view`. The
*value* of accepted quotations is a commercial concern, and `requests.view` is held by
roles with no business seeing it — an inventory officer confirms fulfilment, a catalogue
manager writes specifications. So the dashboard requires `quotes.view` **as well** before
it returns the figure. Without it, `acceptedValue.withheld` is `true`, `minor` is `null`,
and the note says why — rather than a zero, which would read as "nothing has been
accepted".

This was found during Phase 7 verification, not designed in advance: the dashboard
originally gated only on `requests.view` and happily served a five-figure sum to a
catalogue manager. It is now covered by a regression assertion driven by a real
restricted actor.

### 9.4 No invoicing yet

There is no invoice table and no payment table in Phase 7. The suite asserts this
directly by querying `sqlite_master`: nothing can count as revenue because nothing exists
that could hold one. Invoicing and payments are Phase 10.

---

## 10. Audit behaviour

### 10.1 Two ledgers, two jobs

| Ledger | Answers |
| --- | --- |
| `audit_logs` (platform, pre-existing) | **What happened** — actor, capability, entity, action, timestamp |
| `business_change_log` (Phase 7) | **What changed** — before and after state, field level (`price.set`, `price.confirm`, `update`, `status.unpublished`) |

The second exists because a platform row saying "price set" does not tell you that the
price moved from GHS 4,200 to GHS 5,000, or which fields an edit touched. Both are
written; neither replaces the other.

### 10.2 What is recorded

Sensitive operations write a change row carrying the actor, the capability that authorised
it, the entity and its label, the action, and the before/after state where a field
changed. The actions recorded for Phase 7's surface are, verbatim from the ledger:

```
business.price.set          business.price.confirm       business.catalogue.update
business.media.upload       business.request.note        business.request.assign
business.request.status     business.product.unpublish    business.quotation.create
business.quotation.issue    business.quotation.revise    business.quotation.token
business.grant.create       business.grant.revoke        business.role.apply
```

The suite confirms rows exist for `business.price.set`, `business.media.upload`,
`business.request.note` and `business.request.assign`, each with an actor and a timestamp.

### 10.3 Audit cannot be altered by business users

`recordChange` never rolls back a business operation: an audit failure is logged to the
console and the operation stands. Losing the ledger entry would be bad; losing the
customer's quotation because the ledger write failed would be worse.

There is no route that updates or deletes a change-log row, and no capability that would
allow one. The Audit section is read-only by construction.

### 10.4 Reading the audit

`GET /audit` requires `reports.view`. `AuditPanel` presents two tabs — **Actions** (what
was done) and **Changes** (what the data was before and after) — because they answer
different questions and merging them produces a list nobody can read.

---

## 11. Schema

Nine tables were added in Phase 7:

```
business_request_notes        business_request_assignments   business_price_history
business_change_log           business_roles                 business_role_assignments
business_media_assets         business_settings              business_publications
```

The full schema is **69 statements** — 34 `CREATE TABLE IF NOT EXISTS` and 33
`CREATE INDEX IF NOT EXISTS` — all idempotent, verified by replaying the DDL twice. The live
database reports **33 `business%` tables and 36 `idx_business%` indexes**; the extra index
objects come from indexes declared alongside their tables rather than in the index block. There are no
backticks inside the `BUSINESS_SCHEMA` template literal — an embedded backtick would
terminate the literal and corrupt every statement after it.

---

## 12. Testing

### 12.1 Suites

| Suite | Result |
| --- | --- |
| `business-centre-check.mjs` (new, Phase 7 API) | **115 passed, 0 failed** on a pristine database (113 / 0 on an immediate repeat) |
| `business-centre-dom-check.mjs` (new, rendered DOM) | **29 passed, 0 failed** |
| `business-catalogue-check.mjs` (Phase 4) | all 78 checks |
| `business-selection-check.mjs` (Phase 5) | all 87 checks |
| `business-quotation-check.mjs` (Phase 6) | 99 passed, 0 failed |
| `login-journey-check.mjs` | 133 passed, 0 failed |
| `business-selection-tests` | 106 / 0 |
| `business-studio-tests` | 128 / 0 |
| `business-compat-tests` | 63 / 0 |
| `business-price-gate-tests` | 17 / 0 |
| `business-quotation-tests` | 202 / 0 |
| `cgm-tests` / `cgm-ui-tests` | 1186 / 0 · 552 / 0 |
| `client-portal-tests` / `client-portal-ui-tests` | 1622 / 0 · 698 / 0 |
| `founders-tests` / `founders-ui-tests` | 97 / 0 · 115 / 0 |
| `sampling-tests` / `sampling-ui-tests` | 157 / 0 · 111 / 0 |
| `schema-resilience-tests` | 14 / 0 |
| `login-schema-repair-tests` | 16 / 0 |
| `raw-delivery-tests` | pass |
| `tsc -p tsconfig.json` | **0 errors** |
| `tsc -p tsconfig.functions.json` | **191 errors** (pre-existing baseline, unchanged) |
| `npm run build` | succeeds, 2235.32 kB / gzip 554.38 kB |

The API suite's count is **not** a fixed number. Two assertions are conditional on prior
state: once a price is already confirmed, there is nothing left to prove about the
intermediate state on a repeat run. The gate is **0 failed**, and a second consecutive run
reports 113 / 0.

### 12.2 Ordering matters

The Phase 4 catalogue suite asserts a pristine seeded catalogue: 45 products, none with a
confirmed public price. The Phase 7 suite changes prices. Running Phase 7 first therefore
makes Phase 4 fail — correctly, because its preconditions no longer hold, and not because
of a regression. The suites are run in phase order against a fresh `--persist-to`
directory, which is the supported sequence.

### 12.3 The restricted actor

Because PHANTOM holds every capability, a suite that only runs as PHANTOM cannot prove
restriction. `business-centre-check.mjs` therefore creates a **real non-PHANTOM member**
through `/api/phantom/members`, grants them Catalogue Manager through the normal route,
activates them through the real activation journey, signs them in through the ordinary
login, and then asserts both halves of the boundary:

**Allowed** — the catalogue, categories and enquiries all answer `200`.

**Forbidden** — the cost ledger, permissions matrix, audit ledger and quotations workspace
all answer `404`, not `403`. The actor cannot grant themselves `costs.view` (`404`), and
cannot assign enquiries (`404`).

**Withheld money** — the dashboard opens (they hold `requests.view`), but
`acceptedValue.withheld` is `true`, `minor` is `null`, the note explains why, and the
enquiry counts remain visible so triage still works.

**Revocation is live** — revoking `catalogue.view` makes the very next request `404`,
proving authority is read per request and not carried in the token.

### 12.4 What the DOM suite proves

`business-centre-dom-check.mjs` extracts the application module from `dist/index.html`,
imports it against a prepared DOM, and drives it: PHANTOM navigation → Business Solutions
→ each of the nine sections → section switching → the money-boundary copy. It works with
and without a live session; with `ADMIN_PASSWORD` set it signs in first, so the panels
render real data rather than their error state. It asserts that **every rendered button
has an accessible name**.

---

## 13. Defects found and fixed during verification

Recorded because they are the substance of the phase: each was a real fault that the
suites now cover.

1. **`confirm` demanded a price in the payload**, making confirmation impossible. It now
   resolves to the stored value, or refuses with "no price to confirm yet".
2. **A no-op `set` said "already the price"** whether or not the price was public. It now
   branches on `confirmedAt` and points at "Confirm it instead".
3. **`previous_minor` on a confirmation equalled `new_minor`**, reading as a change that
   never happened. It is now `null`.
4. **The media file route called `requireBusinessStaff` without `requireAuth` having run**,
   so `c.env.user` was never parsed and the owner got `401` on their own draft. `requireAuth`
   is now invoked explicitly and its returned `401` inspected — it *returns*, it does not
   throw.
5. **A 32-byte upload floor refused a real 20-byte PDF as "empty"**. The floor is now 8.
6. **Two PHANTOM icon-only buttons had no accessible name** at narrow widths. Both gained
   `aria-label`, with `aria-hidden` on their icons.
7. **A native `window.confirm` in the catalogue**, which the repository had replaced with a
   hosted dialog everywhere else. It is now `appDialog.confirm`, restoring the rule that
   there are no browser-chrome dialogs.
8. **The dashboard served accepted-quotation value to any role with `requests.view`.**
   Now requires `quotes.view` additionally, with an explicit withheld state.
9. **`ROUTE_CAPABILITIES` was incomplete and partly invented** — it declared routes that
   did not exist and missed routes that did. It now matches the code exactly, and the suite
   fails if it ever stops matching.

---

## 14. Remaining limitations

Stated plainly, because a phase document that claims completeness it does not have is
worse than one that lists its gaps.

- **No invoices and no payments.** Phase 10. Until it exists there is no revenue figure
  anywhere, by design, and the dashboard says so rather than approximating one.
- **No revenue analytics or financial reporting.** Same reason. The dashboard shows
  operational counts; it does not compute profit, margin, outstanding balances or trends.
- **No inventory.** Stock levels, allocation and availability are not modelled. The
  Inventory Officer role exists and holds `orders.confirm`, but there is nothing yet for it
  to confirm against.
- **No dedicated customers section.** Customers appear through their enquiries and
  quotations, which is where their data actually lives. A standalone customer record with
  its own editing surface and its own privacy questions is deferred rather than
  half-built.
- **No versioning UI beyond Phase 6.** `revise` creates a new quotation version and the
  API can compare them; the admin UI shows the current version and its history but does
  not offer a side-by-side diff.
- **Business settings is a table, not a screen.** `business_settings` exists and is read;
  there is no section for editing it. It was folded into "Staff & permissions" as
  vocabulary rather than built as a form, because there is nothing yet that needs
  configuring per-tenant.
- **Compatibility rules are edited in the Catalogue section**, not standalone. Adequate
  for one product at a time; a bulk rule editor would be needed at scale.
- **Media has no library view.** Images are uploaded and managed in the context of the
  product that uses them. There is no global asset browser, no search across assets, and
  no orphan reporting.
- **No batch operations.** Products are published, archived and repriced one at a time.
- **`tsconfig.functions.json` carries 191 pre-existing type errors.** They are unchanged by
  Phase 7 and are outside its scope; the frontend project is at zero.

---

## 15. Standing constraints, and how each is held

| Constraint | How it is enforced |
| --- | --- |
| Integrate into PHANTOM, do not build a second site | Same bundle, same session, same Actor; DOM suite extracts the one module |
| No fourth authentication system | Reuses `/api/auth/*` and `audit_logs`; only capabilities are new |
| No fabricated financial analytics | Dashboard has no revenue field; `financials.available === false` with a reason |
| Do not count enquiries or unaccepted quotations as revenue | Counts returned separately; `acceptedValue.isRevenue === false`; no invoice or payment table exists |
| Keep internal notes private | Notes reachable only through capability-gated routes; asserted absent from detail and public lookup |
| Do not publish unverified specifications | A spec without `sourceReference` is refused `422` |
| Unconfirmed prices omitted from public responses | `isPubliclyPriceable` requires confirmation; the value is absent, not null |
| Do not trust filename extensions | Bytes are sniffed; PDF-as-PNG, HTML-as-PNG and SVG all refused `415` |
| Do not expose private or draft assets | Private branch requires a session with `catalogue.view`; guests get the same 404 as a missing row |
| Enforce permissions server-side | Every route gated by `requireBusinessStaff`; proven with a real restricted actor |
| Audit cannot be altered by business users | Read-only surface; no update or delete path exists |
| Prefer archive over deletion | No delete path for products; archives retain the R2 object and all references |
| Confirm sensitive deletion and state change | `appDialog` confirmations on archive and unpublish; API returns `needsConfirmation` |
| No push, tag, release or deployment | Nothing pushed; branch `arena/fb22fdab-code-rx` holds the work |

---

## 16. How to run it locally

```bash
npm run build
npx --no-install wrangler pages dev dist --port 8855 --d1 DB --persist-to /tmp/wp-p7 \
  --inspector-port 9362 \
  --binding ADMIN_PASSWORD=<local-only> --binding JWT_SECRET=<local-only>
```

```bash
# the API suite (0 failed is the gate; the count varies with prior state)
CODE_RX_PREVIEW=http://127.0.0.1:8855 \
CODE_RX_PERSIST=/tmp/wp-p7 ADMIN_PASSWORD=<local-only> \
  node --experimental-sqlite scripts/business-centre-check.mjs

# the rendered-DOM suite
CODE_RX_PREVIEW=http://127.0.0.1:8855 NODE_PATH=/tmp/browser/node_modules \
ADMIN_PASSWORD=<local-only> node scripts/business-centre-dom-check.mjs
```

Run the business suites in phase order — catalogue, selection, quotation, centre — against
a fresh `--persist-to` directory.

**Before a verification run, confirm which server is actually on the port.** A stale
`workerd` left behind by an earlier session keeps port 8855 bound, so a newly started
server binds elsewhere and the suites silently test the *old* database — which looks like a
wave of unrelated failures in the quotation, login and DOM suites. `ss -ltn | grep 8855`
should show exactly one listener, and its pid should be the server you just started.
Killing `wrangler` alone is not enough; `workerd` is the child that holds the socket.

---

**Phase 7 is complete and awaiting approval. Nothing has been pushed, tagged, released or
deployed.**
