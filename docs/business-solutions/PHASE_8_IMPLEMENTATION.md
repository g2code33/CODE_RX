# Phase 8 — Dynamic Business Modules, Independent Management and Role-Based Access

**Status:** implemented and verified. Not deployed, not pushed, no pull request opened.
**Branch:** `arena/fb22fdab-code-rx`.
**Depends on:** Phases 1–7.

---

## 1. What Phase 8 changes

Phases 4–7 built one business: a catalogue, a quotation engine and an administration
centre, all of it implicitly about a single unit called `business`. That worked because
there was exactly one. It would not survive a second.

Phase 8 turns that single business into a **module platform**. A business module is an
operational business unit inside Business Solutions — something that can be sold, staffed,
reported on and retired independently. "POS System" is a module. "Point of Sale Terminals"
is a category *inside* that module. The distinction matters, because the brief's whole
point is that the next module must not require this codebase to be rewritten.

The single most consequential change is small to describe and large in effect:

> `BUSINESS_UNIT_ID` stopped being a constant that queries hardcode, and became a value
> **resolved from the request path and checked against the actor's grants**.

With one module, a query that bound the constant was correct. With several, it would
serve the first module's records on the second module's screens — silently, and with no
error to notice. `requireModuleCapability` in `functions/lib/business/modules.ts` is now
the only sanctioned way to obtain a unit id for a business request.

---

## 2. Architecture

### 2.1 Where it lives

| Concern | File |
| --- | --- |
| Lifecycle, capability switches, identity validation (pure) | `shared/business/modules.ts` |
| Module storage, scoping, staff, lifecycle writes | `functions/lib/business/modules.ts` |
| Module routes | `functions/business-routes.ts` (Phase 8 block) |
| Module schema and column upgrades | `functions/lib/business/schema.ts` |
| First module seed | `functions/lib/business/seed.ts` (`SEED_MODULE`) |
| Module switcher, builder, per-module centre | `src/components/Business/Admin/ModulesPanel.tsx` |
| Module client | `src/lib/business/admin-api.ts` (`moduleApi`) |
| Pure lifecycle tests | `scripts/business-module-tests.mjs` |
| API + isolation tests | `scripts/business-module-check.mjs` |

The rules live in `shared/business/modules.ts` with **no database, no Hono and no clock**.
That is deliberate: lifecycle transitions and configuration validation are the parts most
likely to be got wrong, and a pure function can be asserted exhaustively — every one of
the 16 lifecycle state pairs, not a sample — without a Worker, a D1 binding or a network.

### 2.2 The first module

`SEED_MODULE` names the existing `business` unit as **POS System**. It does not create a
second, empty module beside it, because that would orphan 45 products and leave the live
site pointing at a division with nothing in it. The unit id stays `business` because every
Phase 4–7 row already carries it as `unit_id`; the *name* and *slug* are what people see.

It is seeded **active**, because Phases 4–7 shipped it publicly and its catalogue is live.
That is not a loophole in the lifecycle: the tests pause it through the API, verify the
public catalogue empties and that all 45 products still exist, then reactivate it. The
state machine is exercised for real rather than asserted about a seed value.

### 2.3 No POS assumptions in the platform

A module declares which **operational capability switches** it uses, and the management
centre renders only those sections:

```
catalogue   inventory   quotations   sales   customers   financials   reports   compatibility
```

A module that sells training courses switches inventory off and the platform needs no new
branch. The keys are business-shaped, not POS-shaped. There is no `if (slug === 'pos')`
anywhere — and a test asserts it, after stripping comments so the file's own prose about
that rule cannot trigger a false positive.

Dependency rules are enforced so a configuration cannot produce a module that has to
invent data to fill its own screens:

- **`catalogue` is required** — a module with no catalogue sells nothing.
- **`financials` requires `sales`** — a financial panel with no records behind it could only
  fabricate figures, which the brief forbids. This is the guard that keeps that
  configuration from being saved.

### 2.4 No plugin execution

The brief forbids an unrestricted plugin system or administrator-supplied code. Nothing in
this phase executes anything a business user supplies. A module is **data** — a row with a
name, branding, a capability list and a lifecycle — never code. The nearest thing to
extensibility is the fixed capability vocabulary, which is a compile-time list in the
repository, and `MODULE_ICONS`, which is a fixed key set: the client sends a key, never a
URL, so a module's icon cannot be pointed at another origin.

---

## 3. Lifecycle

### 3.1 States

| State | Public | Editable | Can transact | Accepts enquiries | Read-only |
| --- | --- | --- | --- | --- | --- |
| **draft** | no | yes | no | no | no |
| **active** | yes | yes | yes | yes | no |
| **paused** | no | yes | no | no | no |
| **archived** | no | no | no | no | yes |

There is deliberately **no `deleted`**. A module customers have bought through holds
quotations, and later invoices and payments. Archive is the terminal state, and it is
reversible — which is also why `archived` only ever returns to `paused`: restoring a module
straight to `active` would put a stale catalogue back on the public site the moment
somebody clicked restore, without review.

Paused keeps `editable: true` on purpose. A division that is off the site for a stocktake is
exactly when its catalogue needs fixing.

### 3.2 Transitions

```
draft    → active, archived
active   → paused, archived
paused   → active, archived, draft
archived → paused
```

Eight permitted moves out of sixteen possible pairs. `business-module-tests.mjs` asserts
**all sixteen**, including the four self-pairs, which must all be refused. Every permitted
move carries a human-readable consequence, and a test asserts that no move is missing one.

### 3.3 Consequences enforced server-side

- **Activation requires `confirm: true`.** Without it the API answers `409` with
  `needsConfirmation` and the sentence explaining what will happen.
- **An empty module cannot be activated.** A module with no published products would put a
  category-less division on the public site; the API refuses with `422` and says why.
- **Archiving requires confirmation**, and its copy states that records become read-only
  and that nothing is deleted.
- **A write against a read-only module is refused** by `denyWrite`, called by handlers that
  mutate module-owned records, so no handler can forget.

### 3.4 `status` and `lifecycle` cannot disagree

Phase 4–7 queries read `business_units.status` (`'published'` / `'hidden'`); Phase 8 reads
`lifecycle`. `setModuleLifecycle` writes **both in one statement** rather than deriving one
from the other at read time, because a derived value works right up until somebody updates
only one column. The seeder does the same, so a freshly booted database does not start with
the two disagreeing.

---

## 4. Data isolation

### 4.1 The ownership model

Every module-owned record carries an explicit `business_units` scope:

- **Direct `unit_id`** — `business_products`, `business_categories`, `business_requests`,
  `business_quotations`, `business_media_assets`, `business_staff_grants`,
  `business_staff_suspensions`, `business_stock_items`, `business_stock_movements`,
  `business_sequences`, and the rest of the Phase 4–7 operational tables. 27 `unit_id`
  columns in total.
- **Inherited through a parent** — child records such as `business_quotation_lines` (via
  `quotation_id`), `business_media` (via `product_id`) and `business_request_notes` (via
  `request_id`). These are not reachable except through a parent that is itself scoped, and
  every route that reads them goes through the parent first.

That split is a deliberate choice, stated here so it can be audited rather than guessed.
Phase 8's new operational tables take `unit_id` **directly**, because the brief requires
explicit scope and stock does not have a product-row parent that is itself unit-scoped in a
way a reader can verify at a glance.

### 4.2 Isolation at the server layer

`requireModuleCapability(c, capability, moduleId)` resolves `(actor, module, capability)`
and answers:

| Situation | Answer |
| --- | --- |
| No actor | `401` |
| No such module | `404` |
| Actor holds no live grant in this module | `404` |
| Actor is suspended from this module | `403` with `code: 'module_access_suspended'` |
| Actor holds a grant but not this capability | `403` with `code: 'capability_missing'` |
| Module archived and the operation writes | `409` with `code: 'module_read_only'` |

The `404` / `403` split follows `SYSTEM_ARCHITECTURE.md` §5 exactly, and the distinction is
worth stating because it is easy to collapse into "always 404":

- **404 for a foreign module** — a `403` would confirm the module exists and that somebody
  else works in it, which is itself a disclosure.
- **403 for a capability gap inside a module you already hold** — they know it exists, so
  confirming the gap costs nothing and is far more useful. It is what lets the UI say
  "ask your administrator for price approval" instead of pretending the screen is broken.

### 4.3 Isolation at the database-access layer

Queries bind the resolved module id, never the constant. The two public readers were
changed to respect module lifecycle as well as product status:

```sql
unit_id = ? AND status = 'published'
  AND EXISTS (SELECT 1 FROM business_units u
               WHERE u.id = business_products.unit_id AND u.lifecycle = 'active')
```

Written as a subquery rather than a join so the row shape does not change. Without it,
pausing a module would hide nothing: product status alone does not know about the module.

### 4.4 Cross-module write refusal

Stock is the clearest example, because it is where a guessed identifier would pay off:

```
POST /api/business/admin/modules/{B}/inventory  { productPublicId: <a product in A> }
  → 404  "That product is not in this module."
```

The product must belong to the module in the path. Without that check, an actor with
inventory rights in one module could adjust another module's stock by guessing an id.

---

## 5. Capability grants

### 5.1 The model

`(user, unit, capability)` — unchanged from Phase 1, and unchanged in implementation:
`business_staff_grants` remains the only request-time authority. A role is a template that
*writes* grants; it is never consulted when a request arrives. Consequences:

- Revocation takes effect on the **next request**, because nothing is baked into the JWT.
- Suspension is a separate table, so a grant can be paused without being destroyed.
- A user who legitimately needs two modules is **one user with two sets of grants** — never
  a duplicate identity. `POST .../staff` takes an existing user id and never creates an
  account.

### 5.2 The vocabulary — 29 capabilities

The Phase 7 seventeen, plus twelve Phase 8 additions the brief names as distinct
permissions:

```
requests.view        requests.triage
quotes.create        quotes.view       quotes.issue     quotes.void     quotes.approve
catalogue.view       catalogue.edit    catalogue.publish
compat.view          compat.edit
orders.confirm       invoices.create   payments.record
costs.view           reports.view      grants.manage
module.view          module.settings   module.publish    staff.manage
customers.view       customers.edit    pricing.change    inventory.manage
expenses.record      financials.view   financials.export
```

Several are deliberately separate even though they look adjacent, because the brief
requires granularity precisely so broadening one does not silently broaden another:

- **`pricing.change` ≠ `catalogue.publish`** — a price is a public commercial statement.
- **`financials.export` ≠ `financials.view`** — an export leaves the building.
- **`quotes.approve` ≠ `quotes.create`** — preparing a quotation is not authorising it.
- **`customers.view` ≠ `customers.edit`.**
- **`staff.manage` ≠ `grants.manage`** — running a module's roster is not administering the
  platform's permission model.

The vocabulary is defined twice — `BUSINESS_CAPABILITIES` in the Worker and
`KNOWN_CAPABILITIES` in `shared/` — because `shared/` must stay free of Worker imports. A
test compares the two lists and fails on drift, and a second check confirms all 29 are
granted by at least one system role.

### 5.3 Eight system roles, seeded per module

| Role | Capabilities | Notes |
| --- | --- | --- |
| Business Administrator | 23 | Runs the division. `financials.view` but **not** `financials.export`. |
| Sales Manager | 15 | Approves quotations, changes prices within their modules. |
| Sales Staff | 8 | The minimum: answer enquiries, draft quotations for review. |
| Catalogue Manager | 8 | Products and prices. No customers, no financials. |
| Inventory Officer | 5 | Stock and fulfilment. No prices, no quotations. |
| Accountant | 9 | Views **and exports** financial data, records expenses. Cannot edit the catalogue. |
| Technical Support | 4 | Reads what was sold. No customer editing, no prices. |
| Procurement Officer | 4 | Holds supplier cost and records expenses. |

**Roles are scoped per unit.** This was a real defect found in verification: the seeder only
wrote roles for `BUSINESS_UNIT_ID`, so every module created after the first boot had an
**empty role list** and staff assignment failed with *"no role named `sales_staff` in this
module"*. `seedSystemRoles` now takes a unit id (defaulted, so every Phase 4–7 caller is
unchanged) and module creation seeds its own eight roles. Verified: three modules in the
test database, eight roles each.

### 5.4 Defaults are the minimum

`POST .../staff` with neither `roleKey` nor `capabilities` grants `business.module.view`
alone. The brief requires new users default to the minimum, and the common case — somebody
adding a colleague before deciding their role — is exactly where a broad default would do
the most damage.

---

## 6. Staff management

| Operation | Route | Effect |
| --- | --- | --- |
| List the roster | `GET .../staff` | Distinct users with live grants, their capabilities and roles |
| Add | `POST .../staff` | Grants an existing user a role's capabilities or an explicit list |
| Remove | `DELETE .../staff/:userId` | Stamps `revoked_at` on every grant |
| Suspend | `POST .../staff/:userId/suspension` | Blocks at the gate; grants untouched |
| Restore | same, `suspended: false` | Lifts the suspension |

**Suspension is not revocation.** Revocation is "they left"; suspension is "they are on
leave" or "we are investigating". Both want the grants back afterwards, so suspension keeps
every grant and blocks the actor at the gate instead. Verified: after suspension the user
still holds live grant rows, and lifting the suspension restores access on the next request.

**Revocation is never a delete.** `revoked_at` is stamped, so the record of who held what —
and when — survives. A roster row that vanished would leave audit entries pointing at a
grant that no longer exists.

**Removing from one module does not touch another.** Grants are keyed by unit, so this falls
out of the model rather than needing a rule. Verified: a user removed from module B who still
held module A kept module A.

**PHANTOM cannot be removed.** PHANTOM holds every module by identity rather than by grant,
so there is nothing to revoke — but a route that silently no-ops would look like it worked.
It answers `409` and says so.

That check also produced the phase's most instructive bug: my first version queried
`users.is_phantom`, a column that **does not exist**. The route threw a D1 error and returned
`500`, which cascaded into fifteen unrelated test failures. The fix was not to guess the
column name but to ask the platform's own accessor, `getActor`, which resolves PHANTOM from
the member record — because the seed sets `users.role = 'admin'`, so any hand-written guess
would have protected the wrong account even had it not crashed.

---

## 7. Independent management centres

Each module opens its own centre. The sections come from the module's capability switches:

| Section | Always? | Source |
| --- | --- | --- |
| Dashboard | yes | Module-scoped counts |
| Staff & permissions | yes | Grants for this unit |
| Settings & branding | yes | Name, description, tagline, accent, switches |
| Catalogue | if `catalogue` | Phase 4–7 |
| Inventory | if `inventory` | Phase 8 |
| Quotations / Sales / Customers / Financials / Reports | if declared | Phase 9 |

`sectionsFor` is a pure function with a test asserting a module without `inventory` never
gets an inventory section, and that every module gets dashboard, staff and settings
regardless of switches.

### 7.1 PHANTOM's consolidated view

`GET /api/business/modules` returns only the modules the caller can reach — derived from
their own live grants, not from a settings array somebody forgot to update on revocation.
PHANTOM sees everything; a staff member sees exactly the modules they hold grants in and no
others. Verified both ways: a user assigned to one module sees one, and a user revoked from
everything sees none.

### 7.2 Module dashboards derive from real records

Every count is bound to the resolved module id. Verified: the second module reports
`publishedProducts: 0` and `inventory: null` while the first reports its own 45 products —
and neither leaks into the other.

`financials.available` is `false` with the reason. There is no chart, no placeholder and no
revenue field, for the same reason as Phase 7: an analytic with no records behind it could
only be invented. Consolidated cross-module reporting belongs to PHANTOM and is Phase 9/10.

### 7.3 Inventory

`business_stock_items` (direct `unit_id`) and `business_stock_movements` (an append-only
log of receipts, issues and adjustments). The movement is the record of truth; `on_hand` is
a cached total updated **in the same SQL statement**:

```sql
UPDATE business_stock_items SET on_hand = on_hand + ? WHERE id = ?
```

Read-modify-write would lose one of two simultaneous receipts. Requesting inventory for a
module that does not declare it returns `409 capability_disabled` rather than an empty list,
because an empty list reads as "we have no stock".

---

## 8. Audit

Module-sensitive operations write to the platform `audit_logs` through the existing
`audit()`:

```
business.module.create      business.module.update       business.module.lifecycle
business.module.activate    business.module.archive
business.staff.assign       business.staff.revoke        business.staff.suspend
business.staff.restore      business.inventory.movement
```

All ten were observed in a live ledger during verification, not merely intended: a single
run produced `module.create` ×2, `module.update`, `module.activate`, `module.archive`,
`module.lifecycle` ×2, and one each of `staff.assign`, `staff.revoke`, `staff.suspend` and
`staff.restore`.

Each row carries the actor, the action, the module as subject, and details. The suite
verifies that creation, settings edits, lifecycle changes, staff assignment, revocation and
suspension all produce rows, and that module rows name the actor who did it.

Audit remains unalterable by business users: there is no route that updates or deletes an
audit row and no capability that would allow one. `recordChange` never rolls back a business
operation — losing a ledger entry is bad, but losing the customer's quotation because the
ledger write failed is worse.

---

## 9. The review table

`ROUTE_CAPABILITIES` in `functions/lib/business/isolate.ts` now lists **39** admin routes
beside the capability each requires, so the whole surface is auditable in one place. The
Phase 7 suite compares the declaration against the code **both ways** and fails if the table
invents a route, drifts from the code, omits a route, or leaves one ungated.

That check found two real problems this phase:

1. My first attempt at the table **invented four routes** that do not exist (`PUT
   /quotations/:id`, `/void`, `/resend`, `GET /quotations`) and **missed** the notes, assign
   and inventory routes. A review table that lies is worse than none: it tells a reviewer a
   route needs `catalogue.edit` while the route actually asks for `costs.view`.
2. The "no ungated route" scan looked only for `requireBusinessStaff`, so it reported all
   eleven Phase 8 routes as ungated when they are gated by `requireModuleCapability`. The
   scan now knows both gates and records `requirePhantom` routes as identity-gated rather
   than ungated.

It reports **39 declared, 39 registered, no discrepancy in either direction**.

---

## 10. Schema

Phase 8 adds three tables and upgrades one:

```
business_staff_suspensions     suspended / lifted, per user per unit
business_stock_items           direct unit_id, one row per product per location
business_stock_movements       append-only receipts, issues, adjustments
```

Plus three indexes, and six columns on `business_units`: `lifecycle`, `description`,
`branding_json`, `capabilities_json`, `created_by`, `lifecycle_note`.

### 10.1 The upgrade problem, and how it is handled

`CREATE TABLE IF NOT EXISTS` does nothing to a table that already exists, so a database
created in Phase 7 would keep a `business_units` with no `lifecycle` column and every Phase
8 query would fail. SQLite has no `ADD COLUMN IF NOT EXISTS`, so `BUSINESS_COLUMN_UPGRADES`
issues each `ALTER` in a try/catch: the first run adds the column, every later run gets
"duplicate column name" and continues silently.

The backfill derives `lifecycle` from the legacy `status` — `'published'` becomes `active`,
anything else becomes `paused` — and only touches rows whose lifecycle is unset, so an
administrator's later choice is never overwritten. Guessing `active` for a hidden unit would
put it on the public site.

Totals: **89 statements → 36 tables, 36 `CREATE INDEX` statements → 42 live index objects**
(the extras are unique indexes declared inline in their tables).

---

## 11. Testing

### 11.1 Results

| Suite | Result |
| --- | --- |
| `business-module-tests.mjs` (new, pure) | **72 passed, 0 failed** |
| `business-module-check.mjs` (new, API + isolation) | **92 passed, 0 failed** |
| `business-catalogue-check` (Phase 4) | all 78 checks |
| `business-selection-check` (Phase 5) | all 87 checks |
| `business-quotation-check` (Phase 6) | 99 / 0 |
| `business-centre-check` (Phase 7) | 115 / 0 |
| `business-centre-dom-check` (Phase 7 DOM, rewritten) | 23 / 0 |
| `login-journey-check` | 133 / 0 |
| 14 standing suites (selection, studio, compat, price-gate, quotation-foundations, cgm, cgm-ui, client-portal, client-portal-ui, founders, founders-ui, sampling, sampling-ui, schema-resilience, schema-repair, raw-delivery) | 0 failed |
| `tsc -p tsconfig.json` | **0 errors** |
| `tsc -p tsconfig.functions.json` | **191** (pre-existing baseline, unchanged) |
| `npm run build` | succeeds — 2197.27 kB / gzip 546.24 kB |

### 11.2 What the isolation suite proves

The assertions that matter most create a **second, genuinely independent module** and then
try to reach across. Single-module testing — which is how Phases 4–7 were tested — cannot
catch any of these:

- A staff member assigned to module B sees **only** B, and gets `404` on A's dashboard.
- They cannot write into A's inventory (`404`).
- A product from A cannot be stocked through B (`404`).
- Sales staff cannot change B's lifecycle (`403`, no `module.publish`) or read its roster
  (`403`, no `staff.manage`).
- A business user cannot create a module (`403`).
- Revoking their grants makes the very next request `404`, and their module list empty.
- Suspension blocks at the gate with `code: module_access_suspended` while leaving every
  grant row intact; lifting it restores access immediately.
- PHANTOM's dashboard for A still reports its own 45 products while B reports zero.

### 11.3 What the pure suite proves

- All **16** lifecycle pairs behave exactly as declared, including all four self-pairs being
  refused.
- Only `active` is publicly visible, and only `active` can transact.
- `inventory` is optional; `catalogue` is required.
- `financials` without `sales` is refused, so no financial panel can invent figures.
- Unknown capability keys — including `__proto__` — are dropped rather than stored; a string
  payload cannot be smuggled in where an array is expected.
- All eight derived-id fault classes are refused: spaces, underscores, leading/trailing
  hyphens, leading digits, too short, too long, empty, reserved.
- CSS cannot be smuggled through the accent colour (`red; background:url(...)` is refused),
  and an icon URL from the client is refused in favour of a known key.
- A name with punctuation and accents (`Café & Bar — POS!`) still derives a safe id.
- Corrupt stored capabilities degrade to `["catalogue"]` rather than throwing.

### 11.4 Two test faults found and corrected

Worth recording, because both were tests that looked like they were checking something and
were not:

1. **The duplicate-identifier test used the reserved id `business`**, so it asserted the
   reserved-word rule and never reached the database uniqueness constraint it meant to test.
   It now creates a genuinely free id twice, and separately asserts that a duplicate *slug*
   under a different id is refused too.
2. **The reserved-id test used the name "API Console"**, which derives `api-console` — not
   reserved. It now uses "Admin", which derives exactly `admin`.

### 11.5 The Phase 7 DOM suite was rewritten

Phase 8 replaces the single Business Centre with a module switchboard. Keeping the old
nine-section-rail assertions would have been asserting a screen that deliberately no longer
exists, so the suite now drives the real journey — PHANTOM → Business Solutions → module
list → one module → that module's centre → section switching — and checks the rail is driven
by the module's capabilities rather than a fixed list.

---

## 12. Defects found and fixed during verification

Each was a real fault, and each is now covered:

1. **`users.is_phantom` does not exist.** The remove-staff route queried it, threw a D1
   error and returned `500`, cascading into fifteen unrelated failures. Fixed by asking
   `getActor` instead of guessing a column — which also corrected the *logic*, since the
   seed sets `users.role = 'admin'` and the phantom identity lives in the member record.
2. **Roles were only seeded for the first unit.** Every module created later had an empty
   role list, so nobody could be added to it. `seedSystemRoles` is now per-unit and module
   creation seeds its own eight.
3. **`modulesForActor` dropped branding**, so the switcher could not render a module's
   accent. The tile would have been a grey box for every module ever created.
4. **The seeder inserted `status='published'` beside `lifecycle='draft'`**, leaving the two
   columns disagreeing from first boot — the public catalogue would have read as available
   while the module gate said otherwise. Both columns are now written from the same value.
5. **The public product readers ignored module lifecycle.** Product status alone does not
   know a module is paused, so pausing a module would have hidden nothing. Both readers now
   require an active module.
6. **`ROUTE_CAPABILITIES` invented four routes and omitted thirteen** (see §9).
7. **The ungated-route scan did not know the Phase 8 gate** (see §9).
8. **`business-price-gate-tests` broke** on the new `schema.ts` exports — a stubbing gap,
   fixed by extending the stub.

---

## 13. Remaining limitations

- **Phase 9 sections are wired but empty.** Quotations, sales records, customer history,
  financials and reports render an honest notice explaining that the section is enabled and
  its permissions are enforced, but the screens arrive next. Nothing is shown rather than a
  placeholder figure.
- **No UI for adding staff to a module.** The endpoints are complete, permission-checked and
  tested, but the roster panel currently lists and manages existing members; adding one
  requires the API. This is the most visible gap and should close first.
- **No custom-role editor.** Custom roles work — `business_roles` accepts any `is_system = 0`
  row with any subset of the vocabulary, and nothing special-cases the eight system roles at
  request time — but there is no screen for composing one.
- **No cross-module consolidated reporting.** PHANTOM can enumerate modules and each
  dashboard is module-scoped; a single PHANTOM view summing across modules is Phase 9/10, and
  it must not sum enquiries into revenue when it arrives.
- **Module deletion does not exist**, by design. An empty draft module created by mistake has
  to be archived.
- **No module-level theming beyond accent and icon.** A module does not yet get its own
  public landing page design.
- **`tsconfig.functions.json` still carries 191 pre-existing type errors**, unchanged by this
  phase and outside its scope.

---

## 14. Standing constraints, and how each is held

| Constraint | How it is held |
| --- | --- |
| Modules are operational units, not product categories | Lifecycle, capabilities, staff and dashboard are per module; categories live inside |
| No full application rewrite per module | A module is a row plus a capability list; no POS assumption in the platform layer, asserted by test |
| No duplicate identifiers or unsafe configurations | Id/slug validated, reserved list, DB uniqueness (not read-then-insert), capability dependency rules |
| Define operations allowed per state | `modulePermissions` table, consulted by `denyWrite` and the API |
| Do not destroy data when paused or archived | No delete path; verified 45 products survive a pause cycle |
| Capabilities configurable by business type | Eight switches; sections derived; inventory genuinely optional |
| Explicit module scope; no cross-module leakage | Resolved unit id in every query; `requireModuleCapability`; cross-write refusal verified |
| PHANTOM accesses all; administrators only theirs | PHANTOM short-circuits by identity; others derive from live grants |
| No fourth identity system | Reuses `/api/auth/*`, `Actor`, `audit_logs`; only grants are new |
| Multiple modules per user | `(user, unit, capability)`; one identity, two grant sets |
| Granular permissions; no accidental breadth | 29 capabilities with the sensitive pairs kept separate; defaults to `module.view` |
| Minimum default access | Adding staff with no role grants `module.view` only |
| No duplicate user identities | `POST .../staff` takes an existing user id and never creates an account |
| Audit module creation, config, publishing, archiving, staff, permissions | All write rows to `audit_logs`, verified |
| Enforce server-side; hiding nav is not protection | Every route gated; proven by calling routes directly with a restricted actor |
| No unrestricted plugin execution | A module is data, never code; icons are keys, not URLs |
| Do not push, tag, release or deploy | Nothing pushed; **no pull request opened**; branch `arena/fb22fdab-code-rx` holds the work |

---

## 15. Running it locally

```bash
npm run build
npx --no-install wrangler pages dev dist --port 8877 --d1 DB --persist-to /tmp/wp-p8 \
  --inspector-port 9378 \
  --binding ADMIN_PASSWORD=<local-only> --binding JWT_SECRET=<local-only>
```

```bash
# the pure lifecycle suite — no server needed
node --experimental-sqlite scripts/business-module-tests.mjs

# the isolation suite (0 failed is the gate)
CODE_RX_PREVIEW=<base> CODE_RX_PERSIST=<persist-dir> ADMIN_PASSWORD=<local-only> \
  node --experimental-sqlite scripts/business-module-check.mjs
```

**Two environment traps that cost real time this phase, both worth knowing:**

1. **A stale `workerd` keeps the port bound.** A newly started server binds elsewhere and
   the suites silently test the *old* database — which looks like a wave of unrelated
   failures. `pgrep workerd` and kill by PID; killing `wrangler` alone is not enough, and a
   supervised process can respawn its child. Using a fresh port is faster than fighting it.
2. **The login rate limit is per-database and easy to trip** by running several suites in
   quick succession. A `429` reads as "invalid or expired token" in the suites and produces a
   wall of authentication failures that look like a regression. Wait a minute, or start a
   fresh `--persist-to`.

---

**Phase 8 is complete and awaiting approval.**

Nothing has been pushed, tagged, released or deployed. **No pull request has been opened** —
as instructed, twice. The dev preview is the local Worker described above.
