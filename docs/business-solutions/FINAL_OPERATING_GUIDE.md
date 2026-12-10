# FINAL OPERATING GUIDE — CodeRx Business Solutions

**For authorised CodeRx personnel.** Every procedure below describes functionality that **exists and has been tested** in this build. Nothing here is a plan.

Where a procedure is blocked by missing business information, it says so at the step, because a guide that pretends otherwise wastes the operator's afternoon.

**Signing in.** One account, one password, one system. The Business Centre is reached from PHANTOM's own navigation; there is no separate business login and no second admin. Your capabilities decide which sections appear — and, because the server re-checks every request, which ones actually work.

---

## 1. The one rule that governs everything else

**The platform will not invent a number.** Not a price, not a cost, not a margin, not a stock level, not a profit. If a figure needs information nobody has supplied, the screen says so instead of showing a plausible approximation.

This is not a limitation to work around. When a report withholds a gross profit, it is telling you the cost basis is incomplete — that is a finding, and the fix is to record the missing cost, not to divide by what you assume it was.

---

## 2. Managing products

**PHANTOM → Business Solutions → [module] → Catalogue**

1. **Create** a product: name, tagline, summary, description, category, audience, features, outcomes.
2. **Set its status** — `draft` (invisible to the public), `published`, `unpublished`, `archived`.
3. **Write its specifications** — free-form key and value pairs; the platform supplies readable labels (`display` → "Display"). Use the vocabulary that fits the product: printers and software need different fields.
4. **Set warranty and lead time** — both optional, both currently empty on every product. Fill them with what is *actually* offered.
5. **Attach media** — see §4.

A product appears on the public site only when `published`. A draft is invisible, and its media is not fetchable by guessing the URL.

---

## 3. Managing public prices

**This is the step that controls whether a price is visible anywhere.**

1. Open the product → **set price** — enter the amount in GHS and a reason.
2. The price is **recorded but not published**.
3. Open the **price history** → **confirm** the price.

Until step 3, the price exists internally and is **absent from the public API** — not null, not zero, absent. The product shows "Price on request" and sends customers to the enquiry path.

Two consequences worth knowing:

- A price change is a **new history entry**, never an overwrite. The previous price remains visible in history with who changed it and why.
- Confirming a price is what publishes it. There is no separate publish step, so a price cannot be published by accident.

**If you do not yet have a confirmed price, do nothing.** The product stays on "Price on request", which is honest, and the enquiry route still works.

---

## 4. Managing media

**Catalogue → product → media**

- Accepted: PNG, JPEG, WebP, AVIF. Maximum 8 MB.
- **The file's contents are checked, not its name.** A PDF renamed `photo.png` is refused and told what it actually is. So is an SVG, because SVGs can carry scripts and a product photograph does not need to.
- Every image needs **alt text** — write what the image shows, for someone who cannot see it.
- Images are `draft` until published. A draft image is not publicly fetchable.
- Removing an image archives it; the file is not deleted.

**There is no product photography in the catalogue yet.** Until it is supplied, the product page shows a drawn placeholder that says so, and explicitly does not substitute a stock photograph.

---

## 5. Managing categories

**Catalogue → Categories**

Rename, re-describe and reorder the seven categories. A category's slug is stable — links and products refer to it — so renaming changes the display name, not the address.

---

## 6. Business packages

Packages are products in the `business-packages` category. To make one real you need its **contents** (which items, what quantities) and a **confirmed price**.

The booklet's packages are marked as *proposed*. Do not publish one as a confirmed offer until its contents and price are agreed — a package that lists four items and ships three is a complaint, not a product.

---

## 7. Reviewing quotation requests

**Business Solutions → [module] → Requests**

Every enquiry arrives with a unique reference, the customer's details, and the lines they selected.

1. **Read it.** The request shows what was asked for, not a price.
2. **Triage** — move it through the statuses as you work it. Status changes are recorded in the audit ledger.
3. **Add internal notes** if you need to record context. Notes are private; they never reach the customer.
4. **Assign** it to a colleague if it is not yours.

An enquiry is **not** a sale, and the screen will not pretend otherwise. Nothing has been reserved, nothing has been charged.

---

## 8. Preparing a formal quotation

**Requests → open → prepare quotation**

1. **Add lines** — product, description, quantity, unit price. A quotation line price is your commercial decision; it is not required to match the listing.
2. **Add terms and validity.**
3. **Issue** the quotation. Issuing assigns a version and produces the customer document.

Rules that the system enforces:

- An issued quotation is a **document**. To change it you issue a **new version**; the previous one stays, because the customer may have seen it.
- A revision supersedes rather than deletes.
- **Accepting a quotation is not a payment.** When a customer accepts, the system creates an **order with no invoice and no payment**. Money is recorded later, separately, deliberately.
- Issuing a quotation does **not** recognise revenue.

**Delivering it:** download the document and send it through the approved channel. Automated sending is not enabled — the platform records that you sent it; it does not send it.

---

## 9. Managing customers

**Business Solutions → [module] → Customers**

- Customers are created from enquiries and quotations, and de-duplicated on normalised identity, so the same person does not become three records.
- **Contact details are masked** unless you hold the edit capability.
- **Notes are private** and a separate capability governs them.
- Follow-ups have due dates and an overdue state.

A customer belongs to the module that created them. The same person dealing with two divisions is two records by design — merging across modules is not implemented.

---

## 10. Creating business modules

**PHANTOM → Business Solutions → New module** *(PHANTOM only)*

1. Name and slug.
2. Choose a **template** — the template decides which capabilities the module starts with (a POS System gets inventory; a service division does not).
3. Set branding: display name, tagline, accent, icon.

A module is **fully isolated**. Its products, customers, orders, stock and money are its own, and a user granted access to one module sees nothing of another — the API answers `404`, not `403`, so the existence of a module is not disclosed.

---

## 11. Assigning staff

**Module → Staff & permissions**

1. **Grant a role** to an existing member — no new account is created, because there is one identity system.
2. Roles bundle capabilities. To give one extra capability, grant it individually.
3. **Suspend** rather than revoke when someone is away: suspension overrides grants without destroying the record of what they held.
4. **Revoke** when someone leaves.

The financial capabilities are deliberately separate:

| Capability | Grants |
|---|---|
| `financials.view` | Reading money — invoices, payments, expenses, outstanding, P&L |
| `invoices.create` | Creating and issuing invoices |
| `payments.record` | Recording a payment |
| `expenses.record` | Recording an expense |
| `financials.export` | Extracting a report to file |
| `costs.view` | Seeing cost and margin |

A person can read revenue without seeing margin. **Export is separate from view** on purpose — reading a report and taking the whole ledger away are different acts.

---

## 12. Inventory

**Module → Inventory** *(only where the module declares inventory)*

- Stock movements are **append-only**. Every movement records the balance before and after.
- The current balance is a **cache**; the ledger is the truth. When they disagree, the screen shows both and says which is authoritative.
- Adjustment, correction and damage require a **reason**.
- Transfers go dispatch → receipt, and a shortage is **reported, not clamped**.

If a module does not declare inventory, the section returns a clear refusal rather than an empty screen.

---

## 13. Procurement

**Module → Procurement**

1. **Supplier** — create or select.
2. **Purchase order** — lines, quantities, unit costs. Submit, then approve.
3. **Receive** — record what actually arrived, by line. Damaged units are recorded separately.

**A purchase order is not an expense.** Creating one commits nothing financially. A cost enters the accounts when it is **received** (as stock at a cost) and becomes cost of sales when the goods are **sold**. The platform will not let a commitment appear as expenditure.

---

## 14. Fulfilment

**Module → Orders & fulfilment**

1. **Order** — created from an accepted quotation.
2. **Allocate** stock. Allocation fails loudly if there is not enough; nothing is silently short-shipped.
3. **Schedule** delivery or installation, and advance it as work happens.
4. **Fulfil** — this is the event that makes the order a **confirmed sale**.

An order is not a sale until it is fulfilled. Fulfilment requires an actor and a timestamp recorded in one statement.

---

## 15. Recording financial transactions

**Module → Financial management ▸ Invoices / Payments / Expenses**

### Invoices
1. **Create** from a fulfilled order — lines, quantities, unit prices, discounts where authorised, tax treatment.
2. Review the computed totals.
3. **Issue.** Issuing freezes the tax treatment onto the document and records who issued it and when.

**An issued invoice is never edited.** To correct it you **void** it (with a required reason) and issue a new one. A voided invoice stays in the record.

You cannot void an invoice that already has payments against it — reverse the payments first, so the money trail explains itself.

### Payments
1. **Record** — amount, date, method, related invoice, and the external reference where one exists (bank transaction number, MoMo id, cheque number).
2. The invoice position updates automatically: unpaid → partial → paid.

**Duplicates are prevented on the external reference.** Two records claiming the same bank transaction are refused. Two genuine cash payments of the same amount on the same day are both accepted, because cash has no reliable reference and inventing one would merge real receipts.

**A payment is never edited or deleted.** To correct a mistake, **reverse** it — this writes a linked reversing entry, and the pair sums to zero with the history intact.

**Partial payments are normal.** Record each one as it arrives.

### Expenses
1. **Record** — category, description, amount, the date the cost was **incurred** (not today's date), supplier if known, and a supporting document if you have one.
2. **Approve** or **reject** with a reason.

A missing receipt does not block recording. Refusing an expense for want of paperwork means expenses stop being recorded, which is worse.

**A rejected or reversed expense stays in the table.** Nothing is deleted.

### The one figure the platform refuses to store
**Outstanding balance is never stored and cannot be edited.** It is calculated from issued invoices minus recorded payments, every time it is read. To change what a customer owes you, record a payment, reverse one, or void an invoice. There is no field to override.

---

## 16. Generating reports

**Module → Financial management ▸ Profit and loss**, or **Reports**

Available: income · expenses · sales · outstanding · payments · profit and loss · product performance · operating cost trends · period comparison.

Every report takes a **period filter** and names the table it reads.

**How the profit and loss is calculated** — this is stated on the report itself, and the detail matters when you read it:

| Line | Derived from |
|---|---|
| Revenue | Issued, non-void invoices on **fulfilled** orders, dated by **issue date**, **net of tax** |
| Cost of sales | The cost recorded on each invoice line at the moment of sale |
| **Gross profit** | Revenue − cost of sales — **only when every line has a cost** |
| Operating expenses | Approved and recorded expenses, by the date incurred |
| Net operating result | Revenue − operating expenses — **always shown**, and **not** net profit |

**When gross profit says "Not stated",** it means at least one product sold has no cost basis — nobody has recorded what was paid for it. The report names how many lines are uncovered. Record the purchase cost and the figure resolves. It will not estimate.

**Exports** require the `financials.export` capability and are written to the audit ledger with who exported what and for which period.

---

## 17. PHANTOM consolidated reporting

**PHANTOM → Business Solutions → Consolidated** *(PHANTOM only)*

Every module's income, expenses, sales, outstanding and result, with a period filter.

- Every figure keeps its **module of origin**, and the per-module breakdown is shown beside the total so the arithmetic reconciles in front of you.
- **Transactions are de-duplicated** before summing — one invoice cannot be counted twice.
- **Consolidated gross profit is refused** when any module's cost basis is incomplete, and the report names which modules are responsible. Summing a stated figure from one module with a withheld figure from another would produce a number that looks authoritative and is not.

---

## 18. Audit

**PHANTOM → Audit** *(PHANTOM only)*

Records creation, changes, voids, corrections, payments, expense approval, invoice issue and export activity, with the actor and the timestamp.

**Nothing financial is ever silently deleted.** Invoices are voided, payments are reversed, expenses are reversed. The original row and its amount remain, and the correction explains itself.

---

## 19. What to do when something looks wrong

| Symptom | Meaning | Action |
|---|---|---|
| Gross profit "Not stated" | A sold product has no recorded cost | Record the supplier cost via procurement/receipt |
| A product shows no price | It is not confirmed, or "Price on request" was chosen | Confirm the price, or leave it — the enquiry path works |
| "That file is a PDF, not an image" | The bytes did not match the name | Export a real PNG/JPEG/WebP |
| Payment refused as duplicate | The external reference is already recorded | Find the existing payment; if it was wrong, reverse it rather than adding a second |
| Cannot void an invoice | It has payments against it | Reverse the payments, then void |
| Report total is zero | Check the period filter and that invoices are **issued** — drafts are not revenue | Issue the invoice |
| Cannot see the Finance section | Your role lacks `financials.view` | Ask an administrator |
| `404` on a module you expect | You hold no grant in it | Ask for a grant |

---

## 20. What this platform does not do

Stated plainly so nobody promises it:

- **It does not take payments.** No card processing, no online checkout. It records money that arrived.
- **It does not send messages.** Quotation delivery and customer contact are manual; the platform records that you did it.
- **It does not produce statutory accounts.** No balance sheet, no depreciation, no accruals, no tax filing. It reports an operating result from recorded transactions.
- **It does not estimate.** No estimated costs, no assumed prices, no placeholder specifications.
- **It does not merge customers across modules.**
