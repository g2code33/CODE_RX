# Phase 10 — Financial Management, Accounting Records, Profit and Loss, and PHANTOM Consolidated Reporting

**Status:** complete. **Branch:** `arena/fb22fdab-code-rx`. **Nothing pushed, tagged, released or deployed.**

Phase 9 gave each module the records that produce money: stock movements, purchase orders, customers, orders and fulfilment. Phase 10 gives those records a financial meaning — invoices, payments, expenses, outstanding balances, a profit and loss statement — without ever letting the platform claim a figure it cannot derive from a recorded transaction.

The design question this phase answers is not "where do we store the revenue". It is: **what is this platform willing to refuse to say?**

A quotation is not revenue. An accepted quotation is not revenue either — it is a promise. An invoice is not a payment. A purchase order is not an expense. An outstanding balance is not a column. And profit is not a column at all: it is a query over records that must all exist before the number may be shown. Every one of those refusals is enforced in the schema, in a guarded write, or in the shape of a response — not in the wording of a screen.

---

## 1. What was built

| Layer | File | Purpose |
|---|---|---|
| Pure rules | `shared/business/finance.ts` | Money arithmetic, currency assertion, tax validation, invoice computation, invoice position, revenue recognition, cost coverage, profit and loss, period maths, consolidation and de-duplication, expense vocabulary, payment identity. No database, no I/O. |
| Numbering | `shared/business/numbering.ts` | `ReferenceKind` extended with `payment` and `expense`; prefixes `PMT` and `EXP`. |
| Storage | `functions/lib/business/finance.ts` | The D1 layer: invoices, lines, payments, reversal, expenses, categories, outstanding, reports, exports, consolidation. |
| Schema | `functions/lib/business/schema.ts` | 5 new tables and 9 indexes appended to `BUSINESS_SCHEMA`. |
| Routes | `functions/business-routes.ts` | 21 endpoints under `/api/business/admin/modules/:moduleId/…` plus one PHANTOM-only consolidated endpoint, each gated by `requireModuleCapability`. |
| Authorisation | `shared/business/administration.ts`, `functions/lib/business/isolate.ts` | 6 new capability keys and the role assignments that make the split real. |
| Client | `src/lib/business/finance-api.ts` | Typed client whose types have **no field that could hold a profit figure** and no method that could take a card. |
| Panels | `src/components/Business/Admin/FinancePanels.tsx` | Six panels: overview, invoices, payments, expenses, profit and loss, consolidated. |
| Tests | `scripts/business-finance-tests.mjs` (216), `scripts/business-finance-check.mjs` (161–164 live) | Pure rules and the live financial journey. |

The financial centre is reached inside each module: the `financials` section of the module centre is now five sub-tabs (overview, invoices, payments, expenses, profit and loss) rather than a "not built yet" notice. The rail is unchanged at ten sections — the tabs are inside the section, not new rail entries.

---

## 2. The seven concepts, kept apart

The brief names seven things that an ordinary business system tends to blur together. Each is a distinct record with a distinct lifecycle, and each transition is a distinct event:

| # | Concept | Table | What it is **not** |
|---|---|---|---|
| 1 | Enquiry | `business_requests` | Not a sale. Has no amount column at all. |
| 2 | Quotation | `business_quotations` | Not revenue, and not even when accepted. Has no `paid_minor`, no `paid_at`. |
| 3 | Confirmed sale | `business_orders` (fulfilled) | Not a payment. Has no margin column. |
| 4 | Invoice | `business_invoices` | Not money received. Stores no balance. |
| 5 | Payment collected | `business_payments` | Not an invoice. Never edited. |
| 6 | Outstanding balance | **derived, never stored** | Not a column anywhere in the schema. |
| 7 | Expense | `business_expenses` | Not a purchase order. |

`shared/business/finance.ts` exports `FINANCIAL_CONCEPTS`, `CONCEPT_EXPLANATION` and `CONCEPT_SEPARATION_NOTE`, and `src/lib/business/finance-api.ts` re-exports `CONCEPT_SEPARATION` so the UI states the same distinctions the database enforces. There is one vocabulary, not two.

The structural proofs are asserted, not assumed: the Phase 7 and Phase 8 suites now check that the request table has no amount column, the quotation table has no paid column, the invoice table has no balance column, and the order table has no margin column. Those assertions were **inverted, not deleted** — they used to assert that the finance tables did not exist yet, which Phase 10 makes false by design.

### 2.1 Acceptance is an event, not revenue

`scripts/business-quotation-check.mjs` proves the Phase 6 boundary still holds after Phase 10 built everything an acceptance *could* write to. Accepting a quotation:

- creates **no invoice**,
- creates **no payment**,
- creates an order with `fulfilled_at IS NULL`,
- and no longer has "no finance tables to write to" to hide behind — the tables exist, and nothing was written to them.

That is the difference between a rule enforced by absence and a rule enforced by design.

---

## 3. Invoices

### 3.1 An issued invoice is a document, not a row

`business_invoices` carries `status ∈ ('draft', 'issued', 'void')`. There is no "paid" status, because payment is a separate fact recorded in a separate table.

Two CHECK constraints make the states mean something:

```sql
-- A taxed invoice must carry its rate; an untaxed one must not.
CHECK (
  (tax_mode = 'none' AND tax_rate_basis_points IS NULL AND tax_label IS NULL)
  OR (tax_mode IN ('exclusive', 'inclusive') AND tax_rate_basis_points > 0 AND tax_label IS NOT NULL)
),
-- An issued invoice has an issue date. A draft has none.
CHECK (status = 'draft' OR issue_date IS NOT NULL)
```

So a document cannot simultaneously claim to be taxed and to have no rate, and cannot claim to be issued and to have never been issued.

### 3.2 History is preserved, never silently overwritten

There is no `PUT /invoices/:id`. An issued invoice is never edited. The two available operations are:

- **void** — a guarded `UPDATE … WHERE status = 'issued'`, recording `voided_at`, `voided_by` and a required `void_reason`. The row stays.
- **issue a new invoice** — a correction is a second document that references the first, not a mutation of it.

`canVoidInvoice()` in the pure layer refuses to void an invoice that already has payments against it: you reverse the payments first, because a voided invoice with live receipts is a contradiction. Preserve the money trail, then void.

### 3.3 Tax is frozen onto the document

`tax_mode`, `tax_label`, `tax_rate_basis_points` and `tax_minor` are written when the invoice is created and never re-read from configuration. An invoice issued at 12.5 % must still read 12.5 % after the configured rate changes — it is a document a customer has already seen, and `docs/…/PHASE_10` exists partly to say so.

`validateTaxTreatment()` in the pure layer:

- refuses a zero rate (`mode: 'none'` is used instead of a null rate, so "untaxed" and "taxed at 0 %" are not confusable),
- refuses a rate with no label,
- refuses a label with no rate,
- computes exclusive tax on top of the net and inclusive tax out of it, in integer minor units, with the rounding rule stated and tested.

The platform **never invents a rate**. There is no default tax rate anywhere in the codebase.

---

## 4. Money

Every amount is an **integer in minor units**. There is no `REAL` column in any financial table, and `CHECK (currency IN ('GHS'))` on invoices, payments and expenses means no record can be stored in a currency the reporting layer cannot reason about. GHS is primary; `assertCurrency()` in the pure layer refuses a mismatch rather than converting.

Rounding is tested at the boundaries where it actually bites: exclusive tax on an odd quantity, inclusive tax extraction, percentage discounts that do not divide evenly, and the weighted-average cost round. The rule is round-half-up to the nearest minor unit, applied once at the end of a computation rather than at each step, so a hundred lines do not accumulate a hundred roundings.

---

## 5. Payments

`business_payments` records `amount_minor > 0`, method (a closed vocabulary of seven, none of which is a card-not-present gateway), `paid_on`, `external_reference`, `recorded_by` and notes.

### 5.1 No online collection

There is no checkout, no payment processor, no card field, and no client method that could initiate a charge. `finance-api.ts` exports `NO_ONLINE_PAYMENT_NOTE`, and the payments panel states it. This is a record-management system: it records that money arrived, by whatever means, and from whom. It does not move money.

### 5.2 Partial and multiple payments

An invoice may be paid by any number of payments, each for any amount. The position is computed:

```
invoicePosition(invoice, signedPayments) → { state, outstandingMinor, paidMinor }
```

where `state ∈ ('unpaid', 'partial', 'paid', 'overpaid', 'void')`. A void invoice has outstanding `0` regardless of payments, because nothing is owed on a document that was cancelled.

### 5.3 Duplicate prevention

`paymentIdentityKey()` builds a key **only when an external reference exists**:

```
{unit}:{invoice}:{amount}:{paidOn}:{externalReference}
```

`business_payments.identity_key` has a **UNIQUE partial index**. Two cash payments of ₵500 on the same day for the same invoice are both real, both recorded, and both NULL-keyed — SQLite permits many NULLs in a unique index, which is exactly the behaviour required. Two records claiming the same bank transaction number are refused, because one of them is a mistake.

**Cash never keys.** A cash payment has no reliable external identifier, so inventing one would mean either merging two genuine receipts or accepting duplicates.

### 5.4 Reversal, never deletion

A payment is never edited and never deleted. A mistaken payment is reversed by **inserting a linked row** with `reverses_payment_id` set; the pair sums to zero and the history explains itself.

**A real defect found by cross-report agreement.** A reversal row is stored with a **positive** `amount_minor`, so a naive `SUM(amount_minor)` counted a ₵10 receipt reversed to ₵0 as **₵20 received**. The sign must come from the presence of `reverses_payment_id`, not from the stored amount. That sign now lives in exactly one place:

- `SIGNED_PAYMENT_AMOUNT` — a SQL `CASE` expression,
- `signedPaymentAmount()` — its JavaScript twin,

and *every* payment total in the storage layer routes through one of them, including the `_paid_minor` sub-selects, the outstanding query, the income report and the P&L. The bug was possible because the sign rule was written four times; it is now written once.

---

## 6. Outstanding balances

**There is no `balance_minor` column, no `paid_minor` column, and no `is_paid` flag anywhere in the schema.** The outstanding figure is computed on every read from issued, non-void invoices and non-reversed payments:

```
outstanding = netOfIssuedInvoices − sumOfSignedPayments
```

Handled states: **partial**, **fully paid**, **overdue** (due date passed and outstanding > 0), **overpaid**, and **authorised credit adjustments** (a reversal of a payment increases what is owed again, correctly). Because the figure is derived, there is no way for it to drift, and nothing to "fix" by hand: to change the outstanding balance you must record a payment, reverse one, or void an invoice.

The `payment_count` used by the invoice list and the void guard excludes reversal rows (`reverses_payment_id IS NOT NULL`), so a reversed payment does not make an invoice look paid and does not block a legitimate void.

---

## 7. Expenditure

`business_expenses` records an amount, a category, an `expense_date` (**the date the cost was incurred, not the date the row was created** — September's rent invoiced in October belongs in September), an optional supplier, an optional supporting document, the recording user and notes.

The supporting document is a **storage key**, never a client-supplied URL, and it is **never required**: refusing an expense for want of a receipt means expense records stop being kept, which is worse than an expense with no document attached.

Categories are configurable per module (`business_expense_categories`, `UNIQUE (unit_id, slug)`), seeded from `EXPENSE_CATEGORIES` in the pure layer and extensible with `is_custom`.

### 7.1 A purchase order is not an expense

This is stated in the code, not only in the documentation:

```ts
export const commitmentRecognisesCost = (): false => false;
```

`costs` in the P&L come from `business_expenses` only. A purchase order, however large and however approved, contributes nothing. A purchase order becomes a cost when it is recorded as an expense — and a received delivery is stock at a cost, which becomes cost of sales only when the goods are sold.

### 7.2 Approval, rejection, reversal

`status ∈ ('recorded', 'approved', 'rejected', 'reversed')`. Only **approved** (or directly recorded) expenses count towards costs: `expenseCountsTowardsCosts()`. A rejected expense stays in the table with its `rejection_reason`. A reversed expense stays with `reverses_expense_id` set. Nothing is deleted, because a deleted expense is a cost that vanishes from history.

---

## 8. Profit and loss

### 8.1 "Profit is a query, never a stored column"

There is no `profit_minor` column. `buildProfitAndLoss()` in the pure layer composes the statement from four independent queries and is the only thing that produces a profit figure. The same function serves the module P&L and, per module, the consolidated view — so the consolidated number cannot disagree with the module number, because it is the same arithmetic.

### 8.2 The calculation, stated

| Line | How it is derived |
|---|---|
| **Revenue** | Issued, non-void invoices on **fulfilled** orders, dated by **issue date**, **net of tax** |
| **Cost of sales** | `unit_cost_minor` snapshotted on each invoice line at issue, summed by quantity |
| **Gross profit** | Revenue − cost of sales, **only if cost coverage is complete** |
| **Operating expenses** | Approved or recorded expenses, dated by `expense_date`, excluding rejected and reversed |
| **Net operating result** | Revenue − operating expenses, **always stated** |

### 8.3 Revenue recognition

```ts
isRecognisedRevenue(invoice, order) →
  invoice.status === 'issued'
  && invoice.voidedAt === null
  && order.fulfilledAt !== null
```

Three conditions, each of which has to be true and each of which can be false on its own:
- a **draft** invoice is not revenue (nobody has been billed),
- a **void** invoice is not revenue (the document was cancelled),
- an invoice on an **unfulfilled** order is not revenue (the work has not been done — billing ahead of delivery is a receivable, not a sale).

An issued invoice for goods not yet delivered therefore does not inflate the P&L. That is a deliberate, conservative choice, and it is the choice that keeps the platform from claiming revenue it has not earned.

### 8.4 Cost coverage, and refusing to state a profit

`unit_cost_minor` on an invoice line is **nullable, and the null is load-bearing**. It is the weighted average of what was actually paid to a supplier, from goods receipts, by quantity received. If a product has never been received, there is no cost basis — and the platform says so rather than assuming zero.

```ts
assessCostCoverage(lines) → { complete: boolean, covered: number, uncovered: number, uncoveredRevenueMinor }
```

`buildProfitAndLoss()` withholds **gross profit** entirely when:
- cost coverage is not complete, **or**
- revenue is zero.

It returns `grossProfit: null` alongside the reason and the counts, and the panel renders **"Not stated"** with an amber warning naming how many line items have no cost basis. It does not render a number with an asterisk. A profit figure that a reader skims is a claim; the reason has to be as prominent as the number would have been.

A zero cost would claim the goods were free. `null` claims only what is true: that the cost is unknown.

**Net operating result is always stated**, and is explicitly labelled as *not* net profit — it excludes cost of sales by definition, and calling it profit would be the kind of quiet overstatement this phase exists to prevent.

### 8.5 Fees, overheads and what is not modelled

There is no depreciation, no accrual accounting, no amortisation, no tax provision and no owner's drawings. The platform records cash-basis income and expenditure and reports an operating result. It does not present itself as a statutory P&L, and no report labels itself one.

---

## 9. Reports and exports

Ten report definitions live in `REPORT_DEFINITIONS`, each naming the table it reads:

income · expenses · sales · outstanding · payments · profit and loss · product performance · operating cost trends · period comparison · consolidated.

`comparePeriods()` and `previousPeriod()` in the pure layer give every report a period filter of the same shape, and `dayCount()` normalises a period to days so a comparison between a 30-day and a 31-day month is not silently misleading.

**Exports respect permissions.** `GET …/finance/export/:kind` is gated by `financials.export`, which is a **separate grant** from `financials.view`. A user who may read a report need not be able to extract the whole ledger; export activity is written to the audit ledger with the actor, the report kind and the period. The client's `exportUrl()` returns a **URL**, not a blob, so the request carries the session's authorisation rather than a token minted in the browser.

**Product performance** withholds margin per product on the same coverage rule as the P&L, so a product whose cost basis is unknown shows revenue and units and no margin.

---

## 10. PHANTOM consolidated reporting

`GET /api/business/admin/finance/consolidated` is **PHANTOM-only** (`requirePhantom`), because a figure that spans every module is a PHANTOM figure by definition.

`consolidate()` in the pure layer:

- sums income, expenses, sales and outstanding **per module** and then across modules,
- preserves each entry's `unitId` and module name — **every figure can be traced back to the module that produced it**, and the response carries `byUnit` alongside the total,
- **de-duplicates events** before summing, via `dedupeEvents()`, keyed on the underlying record identity. The same invoice cannot be counted twice because two query paths reached it; the same payment cannot be counted twice because it appears in two reports. This is the specific failure mode of consolidated reporting, and it is prevented at the identity level rather than by hoping the queries are disjoint.

**Consolidated gross profit is refused**, with a written reason:

```
grossProfit: null,
reason: "Cost basis is incomplete in 2 of 3 modules …"
```

Summing a stated gross profit from module A with a withheld one from module B would produce a number that looks authoritative and is not. The consolidated view shows the withheld state and names which modules are incomplete. Net operating result consolidates, because it is always computable.

The panel renders a visible **"modules sum to the total"** check, so a reader can see the arithmetic reconcile rather than trusting the headline.

---

## 11. Audit and permissions

Every financial mutation writes to the audit ledger: invoice creation, issue, void; payment recording and reversal; expense recording, approval, rejection, reversal; every export. Rows carry the actor, the timestamp and the amount movement.

**Reversal and correction, never silent deletion.** Invoice → void (guarded, with a reason). Payment → linked reversing row. Expense → `status = 'reversed'` with `reverses_expense_id`. In all three cases the original row remains, its amount remains, and the pair explains itself.

The permission split is deliberately finer than a single "finance" toggle:

| Capability | What it allows |
|---|---|
| `business.financials.view` | Read money: invoices, payments, expenses, outstanding, P&L, reports |
| `business.invoices.create` | Create and issue an invoice |
| `business.payments.record` | Record a payment |
| `business.expenses.record` | Record an expense |
| `business.financials.export` | Extract a report to file |
| `business.costs.view` | See cost and margin figures |

`business.costs.view` is held by PHANTOM only. A user with `financials.view` but not `costs.view` sees revenue and expenses and a **withheld** gross profit — the `WithheldFigure` type carries `minor: number | null`, so a withheld figure is representable in the response and cannot be silently rendered as `0`.

---

## 12. The module dashboard is a pointer, not a summary

Before Phase 10, the module dashboard and the cross-module dashboard both said financial reporting did not exist yet. That was honest then and became a lie the moment the financial centre shipped, so both changed shape:

```ts
financials: {
  available: true,
  source: 'finance',
  note: 'Revenue, expenses, outstanding balances and the profit and loss report are in each '
      + 'module's Financial management section. Every figure there is derived from issued '
      + 'invoices, recorded payments and expenses — never from enquiries or unaccepted '
      + 'quotations — and no profit figure is stored anywhere. No amount is summarised on '
      + 'this page, because reading it does not require the financial capability.',
}
```

`available` widened from `false` to `boolean`, and the type still has **no `minor` field** for a figure to occupy. This matters: these dashboards are readable by roles that do **not** hold `financials.view`. Summarising money into the dashboard response would have widened what `business.requests.view` reaches — a permission leak dressed as a convenience.

The Phase 7 and Phase 8 suites each asserted "financials are unavailable" and were updated to assert the new invariant instead: **available, sourced from `finance`, and carrying no amount of any kind.** The checks were rewritten rather than removed, because deleting them would quietly retire the rule they were protecting. The DOM suite adds three further assertions on the same response — the pointer names where figures live, states that no profit figure is stored, and states that no amount is summarised on the page.

---

## 13. Problems found and fixed during the phase

Each of these was a real defect, and two were found only because two independent reports were required to agree:

| Problem | Cause | Fix |
|---|---|---|
| **A reversed payment inflated takings** — a ₵10 receipt reversed to ₵0 read as ₵20 received | The sign of a reversal was derived from `amount_minor` in four separate places | One `SIGNED_PAYMENT_AMOUNT` SQL expression and one JS twin; every total routes through them |
| **Income report silently showed zero** while the P&L showed ₵3,600 | `listInvoices` did not select `net_minor`; `undefined` became `0` | `subtotal_minor`, `discount_minor` and `net_minor` selected and mapped; both reports now agree |
| **A dormant invalid view broke migrations** — `ALTER TABLE members DROP COLUMN` failed with `error in view business_product_cost_basis: no such column: gr.created_at` | The Phase 10 cost view named `created_at`; `business_goods_receipts` has `received_at`. SQLite never validates a view until the schema is re-parsed, and nothing queried the view, so no functional test could see it | View removed. The weighted average is computed in JavaScript via `weightedAverageCost`, and an issued invoice **snapshots** `unit_cost_minor` per line — the view was a second, drifting source of truth for a number that is already computed |
| Six suites asserted the finance layer did not exist | Phase 6–8 boundaries were written before Phase 10 | Inverted to structural assertions (tables exist *and* nothing was written; pointer present *and* carries no amount), never deleted |
| `financials` typed as `{ available: false; reason: string }` | A literal type that Phase 10 falsifies | Widened at both call sites; `WithheldFigure.minor` typed `number \| null` so a withheld figure cannot render as `0` |

The third one is worth dwelling on. The bug was invisible in every functional test because nothing read the view; it surfaced only when an unrelated `ALTER TABLE` re-parsed the schema. A schema that fails on its first future migration is a worse defect than one that fails now, and it was found by the *schema-resilience* suite from an earlier phase rather than by anything written for Phase 10. **A regression guard was added** (`scripts/schema-resilience-tests.mjs`, section 6) that builds a real database from the shipped DDL, forces every view to resolve via `SELECT * … LIMIT 0`, and proves an unrelated `ALTER TABLE` still succeeds. It was verified by re-injecting the original broken view and confirming it fails with the exact production error, then removing it again.

---

## 14. Test results

**Live suites — fresh database, final build:**

| Suite | Result |
|---|---|
| catalogue | 78 / 0 |
| selection | 87 / 0 |
| quotation (Phase 6) | 102 / 0 |
| centre (Phase 7) | 122 / 0 |
| centre DOM (Phase 7) | 29 / 0 |
| module (Phase 8) | 93 / 0 |
| operations (Phase 9) | 113 / 0 |
| **finance (Phase 10)** | **161 / 0** |
| login journey | 133 / 0 |

**Pure suites — 19 of 19 green:**

module-tests 72 · **finance-rules 216** · ops-rules 132 · selection-tests 106 · studio-tests 128 · compat 63 · price-gate 17 · quotation-foundations 202 · cgm 1186 · cgm-ui 552 · client-portal 1622 · client-portal-ui 698 · founders 97 · founders-ui 115 · sampling 157 · sampling-ui 111 · schema-resilience 20 · login-schema-repair 16 · raw-delivery pass.

**Typecheck:** frontend **0**, functions **191** (the pre-existing baseline, unchanged).
**Build:** `dist/index.html` 2,266.48 kB / gzip 559.51 kB.

A note on the live finance count: it reads 161 or 164 depending on prior database state, because a number of its checks are conditional on a record existing (`if (invoice)`, `if (cashPayment)`, `if (otherModule)`). The invariant is **0 failures**, and every run reached that.

---

## 15. Constraints honoured

| Constraint | How |
|---|---|
| Integer minor units only, no floats | Every amount column is `INTEGER`; no `REAL` in any financial table; rounding applied once |
| No silent currency mixing | `CHECK (currency IN ('GHS'))` on invoices, payments and expenses; `assertCurrency()` refuses a mismatch rather than converting |
| Preserve applied tax on issued records | Tax mode, label, rate and amount written at creation and never re-read from configuration |
| Do not invent tax rates | No default rate exists anywhere; `mode: 'none'` is used instead of a nullable rate |
| No online payment collection | No processor, no card field, no client method that could charge; `NO_ONLINE_PAYMENT_NOTE` states it |
| Partial and multiple payments | Any number of payments per invoice; `invoicePosition()` computes the position |
| Prevent duplicate payments | `paymentIdentityKey()` + UNIQUE partial index on external references only; cash never keys |
| Outstanding never stored, never editable | No `balance_minor`, `paid_minor` or `is_paid` anywhere; computed on read |
| A purchase order is not an expense | `commitmentRecognisesCost() === false`; costs come from `business_expenses` only |
| Profit is a query, never a stored column | No `profit_minor`; `buildProfitAndLoss()` is the only producer |
| Do not display a profit figure when costs are missing | Gross profit withheld with a stated reason and uncovered line count; net operating result always stated and labelled as not net profit |
| Preserve historical records | No invoice edit path; void with reason; payment reversal as a linked positive row; expense `status = 'reversed'` |
| Audit financial activity | Creation, issue, void, payment, reversal, expense decision, export — all in the ledger |
| Restrict financial permissions | Six distinct capabilities; `costs.view` PHANTOM-only; export separate from view |
| Exports respect permissions | `financials.export` gate; export writes an audit row; client gets a URL, not a minted token |
| Module isolation | Every query binds `unit_id`; a foreign record is 404 |
| Prevent duplicate counting in consolidation | `dedupeEvents()` on record identity; `byUnit` preserves module provenance |
| Do not merge the seven concepts | Distinct tables, distinct lifecycles, structural assertions in three suites |
| No push, tag, release or deployment | Nothing pushed; branch local at `be978e3` |

---

## 16. What this phase does not do

Stated so the boundary is explicit rather than discovered later:

- **No statutory accounts.** No depreciation, no accruals, no amortisation, no tax provision, no balance sheet, no cash-flow statement. The platform reports an operating result from recorded transactions and does not present itself as a general ledger.
- **No cost basis where none exists.** A product never received from a supplier has no cost, so its margin is withheld rather than estimated. There is no manual "set the cost" override — a cost that was not paid is not a cost.
- **No multi-currency.** GHS only, enforced by CHECK. A second currency needs an exchange-rate policy and a rate source, and inventing either would be the fabrication this phase refuses.
- **No automated tax filing or returns.** Tax is captured on documents; nothing is submitted anywhere.
- **No supplier returns or credit notes as first-class documents.** A reversal covers the accounting need; a dedicated credit-note document is future work.
- **No customer statements or dunning.** Outstanding balances are reported; no message is sent, because Phase 9 established that authorised communication comes first.
- **No cross-module customer merge.** Deferred from Phase 9 and still deferred.

---

## 17. Phase status

Phase 10 is complete on `arena/fb22fdab-code-rx`, locally at `be978e3`. Nothing has been pushed, tagged, released or deployed.

**Awaiting approval before any further phase.**
