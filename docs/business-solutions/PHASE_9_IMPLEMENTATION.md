# Phase 9 — Inventory, Procurement, Suppliers, CRM, Order Management and Fulfilment

**Status:** complete. **Branch:** `arena/fb22fdab-code-rx`. **Nothing pushed, tagged, released or deployed.**

Phase 8 gave each module an independent operational identity: its own catalogue, staff, grants and lifecycle. Phase 9 gives those modules something to *operate* — stock, suppliers, purchase orders, deliveries, customers, follow-ups, orders, installation and after-sales — while keeping every one of those records inside the module that owns it and leaving PHANTOM with authorised oversight across all of them.

The design question this phase answers is not "how do we store a stock figure". It is: **what does the platform refuse to claim?** An order is not a sale. A purchase order is not a payment. A delivered consignment is not a completed installation. A warranty term on file is not coverage. Every one of those distinctions is enforced in the schema, in the guarded write, or in the response — not just in the wording of a screen.

---

## 1. What was built

| Layer | File | Purpose |
|---|---|---|
| Pure rules | `shared/business/operations.ts` | Movement vocabulary and signs, balance maths, transfer/PO/order/schedule/support state machines, allocation, warranty state, CRM identity normalisation, follow-up overdue logic. No database, no I/O. |
| Storage | `functions/lib/business/operations.ts` | The D1 layer: guarded stock writes, ledger, transfers, procurement, receipts, CRM, orders, fulfilment, scheduling, after-sales. |
| Schema | `functions/lib/business/schema.ts` | 22 new tables and ~30 indexes, appended to the existing `BUSINESS_SCHEMA`. |
| Routes | `functions/business-routes.ts` | 40 endpoints under `/api/business/admin/modules/:moduleId/…`, each gated by `requireModuleCapability`. |
| Authorisation | `shared/business/administration.ts`, `functions/lib/business/isolate.ts` | 10 new capability keys and the role assignments that make the separation real. |
| Client | `src/lib/business/operations-api.ts` | Typed client with no field that could hold an invented figure. |
| Panels | `src/components/Business/Admin/OperationsPanels.tsx` | Seven panels: overview, stock, procurement, fulfilment, after-sales, CRM, reports. |
| Tests | `scripts/business-ops-tests.mjs` (132), `scripts/business-ops-check.mjs` (113 live) | Pure rules and the live operational journey. |

---

## 2. Stock integrity

This is the part of the phase where being wrong has immediate consequences: a stock figure that is 3 units too high sells something that is not on the shelf.

### 2.1 The balance is a cache; the ledger is the truth

`business_stock_ledger` is append-only. Every row records the movement kind, the signed delta, **the balance before**, **the balance after**, the reservation before and after, the reason, the actor and the related record. `business_stock_levels.on_hand` is a cache derived from it.

That inverts the usual trust. The cached figure is the fast thing; the ledger is the thing that is right. `rebuildBalance` can reconstruct any balance from the ledger, and the ledger endpoint reports both figures side by side plus an `agrees` flag rather than quietly correcting one:

```
stored:    { onHand: 13, reserved: 0 }
fromLedger: { onHand: 13, reserved: 0, ledgerRows: 3 }
agrees:    true
```

When they disagree the response says which is authoritative, and the panel prints it. A reconciliation nobody can see is not a reconciliation.

### 2.2 No read-modify-write

`SYSTEM_ARCHITECTURE.md` §3.6 states the constraint: *"D1 has no long transactions, so the sequence must be correct by construction."* A `SELECT on_hand` → add → `UPDATE` sequence loses a write under concurrency, and stock is precisely the figure two people change at the same moment.

So the arithmetic happens **inside** the statement that reads it:

```sql
UPDATE business_stock_levels
   SET on_hand = on_hand + ?, updated_by = ?, updated_at = ?
 WHERE id = ? AND on_hand + ? >= 0
RETURNING on_hand
```

The `WHERE` re-checks the invariant against the *current* row. If another movement landed in between, this one **fails and reports a shortage** rather than overwriting the other's result. The returned `on_hand` — not a locally computed guess — is what gets written to the ledger, so the two can never drift.

Reservations are guarded the same way. A reservation moves a quantity from *available* to *reserved* without touching what is physically on the shelf, and the guard checks both invariants at once:

```sql
UPDATE business_stock_levels
   SET reserved = reserved + ?
 WHERE id = ?
   AND reserved + ? >= 0
   AND on_hand - reserved - ? >= 0
RETURNING reserved, on_hand
```

Reserving more than is available is **refused, not clamped**. A silent clamp would let a caller believe it had allocated stock it had not.

### 2.3 Every movement states why

The vocabulary is eleven kinds with fixed signs: `receipt`, `sale`, `adjustment`, `transfer_out`, `transfer_in`, `return_in`, `return_out`, `damage`, `correction`, `reservation`, `release`. `adjustment`, `correction` and `damage` **require a reason** — a stock figure that moved for no recorded reason is exactly the silent overwrite the brief forbids. An adjustment must also state a direction, so "goods in" cannot be turned into "goods out" by sending a negative quantity.

Only `correction` may drive a balance negative, because a correction exists to fix a miscount and the miscount may be below zero. Everything else refuses.

**Concurrency, tested live.** Two requests that both try to oversell: the first succeeds, the second receives `409 insufficient_stock` with the current figure. The assertion in the live suite is:

```
PASS  selling more than is on hand is refused rather than going negative — 409 insufficient_stock
PASS  reserving more than is available is refused, not clamped
PASS  the ledger chains within each location: no entry starts from a balance that never existed
PASS  the stored balance agrees with the ledger
```

The chain assertion is scoped **per location** on purpose. Two locations hold independent balances, so a product-wide history legitimately jumps between them; grouping by location is what makes the chain a real assertion rather than a coincidence of ordering. This distinction was found by the test failing, and the test was corrected — not the rule.

---

## 3. Multi-location and transfers

Locations are first-class rows (`business_stock_locations`) with a slug unique per module and a `kind` constrained to the schema's own CHECK list (`store`, `warehouse`, `van`, `supplier`, `damaged`, `quarantine`). A module needs no setup: `ensureDefaultLocation` creates `Main store` lazily on first use.

A transfer moves stock at exactly two moments, each guarded on the transfer's current status:

| Transition | Effect |
|---|---|
| `requested` → `approved` | none |
| → `dispatched` | `transfer_out` from the origin; guarded `WHERE status = 'approved'` |
| → `received` | `transfer_in` at the destination; guarded `WHERE status = 'dispatched'` |
| → `cancelled` / `rejected` | none |

This is the brief's **"prevent the same transfer being counted twice"**, and it is enforced by the `WHERE` clause rather than by a prior read. A retried request — a double click, a replayed call — matches no row and is refused. Both effects roll back if the stock write fails, so a transfer cannot be marked dispatched without the goods having left.

```
PASS  requesting a transfer moves no stock
PASS  a transfer can be dispatched
PASS  dispatching the same transfer twice is refused — 409
PASS  a transfer can be received
PASS  receiving the same transfer twice is refused — 409
PASS  the transferred quantity arrived once, not twice — shop on-hand 5
```

---

## 4. Procurement: commitment, receipt and payment are three different things

### 4.1 The status machine

`draft → submitted → approved → partial → received → closed`, plus `cancelled`. There is **no `paid` state**, because a purchase order has nothing to do with whether money moved. A draft cannot be approved; only a submitted order can. Approval is what commits the company.

`committed_minor` is computed server-side from the lines — the client sends quantities and unit costs, and there is no field in which it could send a total.

### 4.2 Four-eyes approval, enforced by the permission model

Raising a purchase request and approving one are **separate grants**:

| Role | `procurement.request` | `procurement.approve` |
|---|---|---|
| Business Administrator | yes | yes |
| Procurement Officer | yes | **no** |
| Inventory Officer | no | no |
| Sales Manager | no | no |

The Procurement Officer — the role whose job is buying — cannot authorise its own commitment. That is the approval workflow the brief asks for, enforced by the permission table rather than by good intentions. `procurement.approve` is also on `SENSITIVE_CAPABILITIES`, so granting it requires a deliberate confirmation rather than arriving in a bundle.

### 4.3 Goods received: partial, damaged, and computed

A delivery may be partial and may include damaged units. `receiveGoods`:

- records a `business_goods_receipts` header and one line per line received;
- posts a `receipt` movement for what arrived;
- posts a **`damage` movement** for the damaged share, with a reason.

Damaged units are not silently dropped: the supplier delivered them, they arrived, and they are not sellable. Dropping them would make the receipt disagree with the delivery note.

The order status afterwards is **computed** by `poStatusAfterReceipt` from the lines and their receipts, never taken from the request. Receiving more than was ordered is refused; receiving against a closed order is refused.

### 4.4 The audit says what did not happen

Every procurement audit row carries `isPayment: false`. Every order-creation row carries `createdSale: false`. Every fulfilment row carries `createdInvoice: false, createdPayment: false`. The trail states the negative explicitly, so it cannot later be read as evidence of money that never moved.

```
PASS  the approval audit states that no payment was made — false
PASS  the order audit states that no sale was created — false
PASS  the fulfilment audit separates a sale from an invoice and a payment
PASS  the approved order exposes no payment field
```

---

## 5. CRM: shared identity, private history

### 5.1 One profile, many modules

`business_customers` holds identity; `business_customer_modules` records which modules know that customer. Two mechanisms prevent duplicates:

- **Normalised identity key.** `tel:<normalised phone>` if a phone exists, else `mail:<lowercased>`; enforced by `UNIQUE INDEX … WHERE identity_key IS NOT NULL`. A customer with no phone and no email gets no key and is never auto-merged.
- **Find-or-create at the data layer.** Every entry point — the public enquiry form, the acceptance hook, the admin route — goes through `findOrCreateCustomer`, so no route can bypass the check.

Verified live with the same number written two ways:

```
POST /customers { telephone: "+233 24 555 1234" }  → 201 created
POST /customers { telephone: "0245551234" }        → 200 existed=true, same id
PASS  the same contact detail reuses the existing profile rather than duplicating it
```

### 5.2 Isolation is 404, not 403

Every history query binds `unit_id`. A customer belonging to another module is indistinguishable from one that does not exist:

```
PASS  a customer belonging to one module is not readable in another — 404 Not found
PASS  a follow-up cannot be attached to another module's customer
      — 422 That customer is not in this module.
PASS  another module does not show this module's stock — 409
```

This section no longer skips when only one module exists: the suite creates a second module so isolation is *demonstrated* rather than assumed. A skipped isolation test reads exactly like a passing one, which is why the skip was treated as a defect.

### 5.3 Internal notes stay private

`business.customers.notes` is a capability distinct from `customers.view` and `customers.edit`. A Sales Staff member can see who the customer is and cannot read colleagues' commentary on them. The panel receives `notes: []` with `notesVisible: false` and says so.

Two further protections:

- **The note body is never copied into the audit log.** The audit records `noteId` and `length`. An audit log is readable by more roles than the note itself, so copying the text there would undo the restriction.
- **Contact details are masked** without `customers.edit`. `+233 24 555 1234` renders as `********1234` — enough for a human to recognise a number they already know, useless to anyone harvesting.

---

## 6. Follow-ups: a task, never a message

The brief forbids automated messaging without an authorised communication workflow, so there is no such workflow and therefore no such message.

- `delivery_mode` is a column, defaults to `'manual'`, and is returned in every response.
- The API client has **no send method** — there is no function a panel could call to contact a customer.
- Every follow-up audit row carries `sentMessage: false`.
- The list states in words: *"Reminders are tasks for a person. This module sends no automated messages."*

Overdue logic lives in the pure rules (`isOverdue`, `daysOverdue`) so "overdue" means the same thing in the SQL filter, the API response and the report. Closing a follow-up requires an outcome, and the `WHERE status = 'pending'` guard makes closing twice impossible.

---

## 7. Acceptance → fulfilment: the chain that must not shortcut

Acceptance does not mean anything downstream either, so the sequence is built as a chain of small, separately-guarded steps, none of which implies the next.

### 7.1 The hook

Phase 6's verified acceptance route sets the quotation to `accepted`. Phase 9 adds a hook immediately after the acceptance is durable:

1. `createOrderFromQuotation` reads the quotation and **refuses anything not `accepted`** — an issued quotation is a proposal, and turning a proposal into work is the implication the brief forbids.
2. `UNIQUE (unit_id, quotation_id)` makes a second order for the same quotation impossible. The `INSERT` is attempted and the `UNIQUE` violation is caught and treated as "already existed", so a retried acceptance returns the existing order rather than failing.
3. The order is created `pending` with `fulfilled_at` **NULL** — a work item, not revenue.
4. Lines are copied from the quotation's **frozen snapshot** (`description_snapshot`, `qty`, `unit_price_minor`), not from the current catalogue, so what gets fulfilled is what the customer agreed to.
5. The customer is resolved through `findOrCreateCustomer`, so the order attaches to the profile the enquiry created.
6. A failure is **recorded, not thrown**: the acceptance is the legal record and is already durable, so an order failure is logged and surfaced for a human to retry from the admin surface.

The request event and the response both state `createdSale: false` alongside the new `orderReference`.

### 7.2 Allocation rarely has enough stock, and says so

`allocateOrder` reserves what exists and reports the shortfall per line. It does not promise more than is available, and it does not clamp silently:

```
PASS  an order can be allocated stock
meta: shortfall → "Some lines could not be fully allocated. Raise a purchase order for
                  the shortfall; nothing has been promised to the customer."
```

A shortfall is the trigger for step 5 of the brief's sequence (arrange procurement). Reporting it is the honest version of that step.

### 7.3 Fulfilment requires a completion event

`advanceOrder` **cannot reach `fulfilled`** at all. That transition belongs only to `fulfilOrder`, which requires an actor and writes the status and `fulfilled_at` in one guarded statement:

```sql
UPDATE business_orders
   SET status = 'fulfilled', fulfilled_at = ?, fulfilled_by = ?
 WHERE unit_id = ? AND id = ? AND status IN ('allocated','scheduled','in_progress')
```

There is therefore no window in which an order is a sale without a timestamp, and no second fulfilment. `isConfirmedSale` is derived from `status === 'fulfilled'`, so the response cannot claim it otherwise.

The overview reports `fulfilledWithoutCompletionEvent` as a **number on the dashboard**, with the note *"Should be zero. Shown so it can never hide."* If a row were ever changed outside the app, that figure would go non-zero and someone would see it.

### 7.4 Delivery and installation

`business_schedules` carries kind, time, assignee, location note, completion notes and completion actor. Advancing to `completed` **requires notes** — the brief's *"avoid claiming a delivery or installation is complete without a recorded completion event"* — and the guard is in the `WHERE`, so a cancelled booking cannot be completed by a race.

```
PASS  a delivery cannot be marked complete without notes — 409
PASS  a delivery can be completed with a recorded event
PASS  an order cannot be marked fulfilled by a status change alone — 409
PASS  an order can be fulfilled with a completion record
PASS  fulfilling an order does not claim an invoice or payment
PASS  the same order cannot be fulfilled twice — 409
```

### 7.5 The five nouns, kept apart

| Noun | What it is | Where it lives |
|---|---|---|
| Quotation | a proposal, versioned | `business_quotations` |
| Order | work outstanding | `business_orders`, `fulfilled_at` NULL |
| Confirmed sale | work completed | `business_orders`, `fulfilled_at` set |
| Invoice | a demand for money | **not built** — Phase 10 |
| Payment | money received | **not built** — Phase 10 |

Nothing in Phase 9 can create an invoice or a payment, and every relevant response says so.

---

## 8. After-sales, and not inventing warranty

Recorded: support requests with `question`, `complaint`, `return`, `repair`, `maintenance` kinds; a status machine with an append-only `business_support_events` trail; warranty records.

Warranty is where the brief is most specific: *"Do not invent warranty periods or promise coverage not formally established."* So a term and its confirmation are two separate facts:

- `createWarranty` can record `term_text` — often *"12 months on workmanship, subject to confirmation by the supplier"* — with `confirmed_at` NULL.
- `warrantyState` (pure, tested) reports `'unconfirmed'`, and the endpoint returns `quoteToCustomer: false`.
- The list states: *"An unconfirmed warranty term must not be presented to a customer as coverage."*
- Only `confirmWarranty`, gated on `business.warranty.manage`, sets `confirmed_at`. **Technical Support does not hold that grant**, because promising cover is a commercial commitment rather than a technical observation.

```
PASS  an unconfirmed warranty term is reported as unconfirmed — state=unconfirmed, quote=false
PASS  the warranty list warns against quoting unconfirmed cover
PASS  a confirmed warranty becomes quotable
```

---

## 9. Authorisation

### 9.1 Ten new capabilities

```
business.suppliers.view        business.suppliers.manage
business.procurement.request   business.procurement.approve   ← separated on purpose
business.orders.fulfil         business.stock.transfer
business.aftersales.manage     business.warranty.manage
business.customers.notes       business.customers.export
```

Three are added to `SENSITIVE_CAPABILITIES`: `procurement.approve` (commits company money), `customers.export` (takes contact data out of the building), `warranty.manage` (promises a customer something).

### 9.2 Every route gated server-side, and the table proves it

40 new routes, all under `requireModuleCapability`, which resolves the module from the path. The whole surface is declared in `ROUTE_CAPABILITIES` and the centre check compares that table against the route registrations **in both directions**, so neither an invented entry nor an ungated route can hide.

Holding `stock.transfer` in POS System confers nothing in another module. A module action is denied **404 when the module is not yours** (which avoids confirming it exists) and **403 only when you hold a live grant here but not this capability**.

### 9.3 Inventory remains optional

A module without the `inventory` capability gets `409 capability_disabled` and a sentence, not an empty list that reads as "we have no stock". The panels are derived from declared capabilities, so a module that holds no stock never renders a stock screen.

```
PASS  a module without inventory answers honestly rather than showing an empty list
      — 409 capability_disabled
```

### 9.4 Audit coverage

Fifteen operational actions are asserted present in a live `audit_logs` table. Where a fact is a non-event it is recorded as such (`isPayment: false`, `createdSale: false`, `sentMessage: false`, `recordedPayment: false`), and the note body is deliberately omitted.

---

## 10. Operational reports

Nine reports, each a `SELECT` over a real table with its `source` named in the response: stock status, stock movements, low stock, procurement, supplier history, outstanding fulfilment, delivery and installation, follow-ups, support requests.

There is no projection, no estimate and no inferred figure anywhere in this phase. Where a number cannot be computed honestly it is absent with an explanation — the operations dashboard has no revenue or profit field at all, and states that financial reporting arrives in Phase 10 from invoices and recorded payments.

---

## 11. UI

Seven panels in `OperationsPanels.tsx`, mounted into the existing module centre:

| Rail section | Panel(s) |
|---|---|
| Dashboard | existing module dashboard **+** operations overview |
| Inventory | **Stock** and **Procurement** (sub-tabs) |
| Orders & fulfilment | **Orders & fulfilment** and **After-sales & warranty** (sub-tabs) |
| Customers | CRM and follow-ups |
| Reports | the nine reports |

Two deliberate UI decisions:

- **The rail stayed at eight entries.** The first attempt added `procurement` and `aftersales` as rail items and pushed it to twelve; the DOM suite caught both the count regression and the fact that it had been passing its money-boundary check for the *wrong reason*. Both were fixed at the source: sub-tabs inside existing sections, and a money-boundary assertion rewritten to test the API response (`no revenue field`, `financials.available === false`) instead of whatever incidental text happened to be on screen.
- **No native browser dialogs.** Every prompt goes through `appDialog.prompt`, which is stylable, announced properly, and enforces required fields. The `client-portal-ui-tests` scanner caught seven `window.prompt` calls in the first draft; all seven were converted.

The panels render a server refusal rather than pre-empting it. Nothing is hidden client-side as a security measure — hiding a nav item is not security, and the server is what decides.

---

## 12. Testing

### 12.1 Pure rules — `scripts/business-ops-tests.mjs` — **132 passed, 0 failed**

Every state pair in every machine is asserted, not sampled: 25 transfer transitions, 49 PO transitions, 36 order transitions, 25 schedule transitions, 25 support transitions. Plus sign coverage for all eleven movement kinds, balance maths, allocation, warranty state ordering, phone/email normalisation and identity keys, and overdue logic.

Two real defects were found by this suite and fixed in the rules rather than worked around: a confirmed-but-dateless warranty returning `'none'` instead of `'unconfirmed'` (branch order), and an adjustment test that omitted the required reason (the test was wrong, the rule was right).

### 12.2 Live journey — `scripts/business-ops-check.mjs` — **113 passed, 0 failed on a fresh database**

Drives the full chain through real endpoints on a fresh D1:

```
enquiry → quotation → issue → acceptance → order → allocate → schedule → complete → fulfil
supplier → PO → submit → approve → partial receipt (1 damaged) → balance receipt → received
stock receipt → adjustment → oversell refusal → reservation → transfer → dispatch ×2 → receive ×2
customer (×2 same identity) → note → follow-up → overdue → close ×2
complaint → resolve ×2 → warranty (unconfirmed) → confirm → quotable
isolation: second module, foreign customer 404, foreign follow-up 422, foreign stock 409
audit: 15 operational actions, and the negative claims
```

It is **repeatable** against the same database (every named record carries a run suffix) and **free of order dependence** (delta assertions rather than absolute figures, and the quotation chosen is one with no order). Where the public enquiry form's per-address rate limit is reached, the suite reuses an existing quotation and says so rather than reporting a defect.

### 12.3 Full verification, on one fresh database (`/tmp/wp-p9e`, port 8944)

| Suite | Result |
|---|---|
| catalogue (Phase 4) | 78 ✓ |
| selection (Phase 5) | 87 ✓ |
| quotation journey (Phase 6) | 99 / 0 |
| centre (Phase 7) | 115 / 0 |
| module check (Phase 8) | 92 / 0 |
| centre DOM (Phase 7/9) | 25 / 0 |
| **ops journey (Phase 9)** | **113 / 0** |
| login journey | 133 / 0 |

Standing suites: module-tests 72 · **ops-rules 132** · selection-tests 106 · studio-tests 128 · compat 63 · price-gate 17 · quotation-foundations 202 · cgm 1186 · cgm-ui 552 · client-portal 1622 · client-portal-ui 698 · founders 97 · founders-ui 115 · sampling 157 · sampling-ui 111 · schema-resilience 14 · login-schema-repair 16 · raw-delivery pass.

**Typecheck:** frontend **0**, functions **191** (the pre-existing baseline, unchanged). **Build:** `dist/index.html` 2,228.25 kB / gzip 552.41 kB.

---

## 13. Problems found and fixed during the phase

Recorded because each was a real defect, not a typo:

| Problem | Cause | Fix |
|---|---|---|
| `no such column: archived_at` on 6 routes | Routes guessed `archived_at`; the tables use `status = 'active'` | Read the column list off the CREATE statements instead of guessing |
| Locations could not be created, reported as "name already taken" | Kind `'shop'` violated the schema CHECK; a catch-all mapped all errors to a duplicate-name message | Used the schema's own kind list and distinguished `UNIQUE` from other errors |
| `no such column: description` creating an order | Quotation lines use `description_snapshot` / `qty` / `unit_price_minor` | Query the snapshot columns, and carry the frozen configuration into the order line |
| Reservation path was read-then-write | Written before the guard pattern was applied consistently | Guarded `UPDATE … RETURNING` with both invariants in the `WHERE` |
| Rail grew to 12 sections | Derived sections added as rail entries | Sub-tabs inside existing sections; rail unchanged |
| Money-boundary DOM check passing for the wrong reason | Asserted on incidental "not available to you" text | Rewritten to assert the API response shape |
| 7 × `window.prompt` | Native dialogs are banned in this codebase | `appDialog.prompt`, with required-field enforcement |
| Isolation + capability tests silently skipping | Single module in the fixture; stale module list | Suite creates a second module; re-reads the list |
| Live suite not repeatable | Names collided with its own earlier records; absolute balance assertions | Run suffix + delta assertions |
| Ledger "chain" assertion failing across locations | Test compared a product-wide history | Scoped per location — the rule was right, the test was wrong |

Several of these were caught by suites from *earlier* phases. That is the suites doing their job, and it is why every one of them was re-run rather than assumed.

---

## 14. Constraints honoured

| Constraint | How |
|---|---|
| Do not silently overwrite stock balances | Append-only ledger; before/after on every row; reason required for adjustment/correction/damage; balance is a cache with `rebuildBalance` |
| Concurrent updates must not produce wrong stock | Arithmetic inside the guarded `UPDATE … RETURNING`; shortage reported, never clamped |
| Prevent the same transfer being counted twice | Dispatch and receipt each guarded `WHERE status = ?`; rollback on stock failure |
| A purchase order is not an expense paid | No `paid` state; `isPayment: false` in every audit; committed ≠ received ≠ paid |
| Do not create a completed sale on acceptance | Order created `pending` with `fulfilled_at` NULL; `UNIQUE (unit_id, quotation_id)`; `isConfirmedSale` derived |
| No completion claim without a recorded event | `fulfilOrder` requires actor + timestamp in one guarded statement; schedule completion requires notes |
| Do not invent warranty periods | `confirmed_at` gates coverage; `quoteToCustomer: false` until confirmed; Technical Support cannot confirm |
| No automated messages | `delivery_mode = 'manual'`; no send method in the client; `sentMessage: false` in audit |
| Internal notes private | Separate `customers.notes` capability; body never in audit; `notes: []` for others |
| No duplicate profiles | Normalised identity key + unique index + find-or-create at the data layer |
| No leaking one module's history | Every query binds `unit_id`; foreign records are 404 |
| Inventory optional | `409 capability_disabled` with a sentence; panels derived from capabilities |
| No fabricated reports | Nine reports, each over a real table with `source` named; no revenue/profit field exists |
| Protect contact information | Masked without `customers.edit`; `customers.export` is a separate sensitive grant |
| No push, tag, release or deployment | Nothing pushed; branch local at `be978e3` |

---

## 15. What this phase does not do

Stated so the boundary is explicit rather than discovered later:

- **No invoicing and no payments.** Phase 10. The distinction is maintained everywhere, and there is no code path in Phase 9 that could create either.
- **No supplier returns workflow.** Damaged goods are recorded as `damage` movements, and `return_out` exists in the movement vocabulary, but there is no dedicated supplier-return document yet.
- **No stock valuation.** Units and thresholds are counted; a valuation needs a cost basis for every product, and inventing one would be the fabrication this phase refuses. `business.costs.view` exists for Phase 10 to use.
- **No automated reminders.** Deliberate: the brief requires an authorised communication workflow first, and there is not one.
- **No cross-module customer merge UI.** The identity key prevents duplicates automatically; a deliberate merge tool for profiles created before the key existed is Phase 10 work.
