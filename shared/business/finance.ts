/**
 * CodeRx Business Solutions — Phase 10 financial rules.
 *
 * Pure. No database, no DOM, no clock, no dependency except the money arithmetic in
 * `./money`. Everything here is a function of its arguments, which is what makes the
 * accounting measurable rather than assertable-by-inspection.
 *
 * ---------------------------------------------------------------------------
 * The problem this file exists to solve
 * ---------------------------------------------------------------------------
 *
 * `MASTER_BLUEPRINT.md` §8.3 lists seven concepts that must never be merged, and the last
 * of them says plainly: **"Profit is never a column, because a stored profit becomes a lie
 * the moment a cost changes. It is a query."**
 *
 * The brief for this phase repeats the constraint from the other direction: *"Do not
 * display a profit figure if required underlying costs or records are missing. Identify
 * incomplete financial data rather than inventing values."*
 *
 * Those two sentences are in tension with every reporting tool ever built, because a
 * reporting tool wants a number and the honest answer is sometimes "we cannot know". This
 * module resolves it the only way that survives contact with a real business: **every
 * figure carries its own confidence**. A total is not a number; it is a number plus a
 * statement of what it was computed from and what was missing.
 *
 * ---------------------------------------------------------------------------
 * The accounting policy this file adopts, stated once
 * ---------------------------------------------------------------------------
 *
 * The brief forbids inventing accounting policy, and no policy document for this platform
 * defines revenue recognition. So this file does **not** choose one. Instead it defines the
 * *only* event that is unambiguous under every policy worth the name:
 *
 *   Revenue is recognised when an order is fulfilled **and** an invoice has been issued
 *   **and** the invoice's service period has been reached — and the date it is recognised
 *   on is the invoice's **issue date**, because that is the document a customer can see
 *   and an auditor can trace.
 *
 * Anything short of that is **not** revenue and is reported in its own bucket:
 *
 *   · an enquiry                     → intent.  Never money.
 *   · an issued quotation            → a proposal. Never money.
 *   · an accepted quotation          → a commitment. Never money received.
 *   · a fulfilled order, no invoice  → work done, **not yet billed**. Not revenue.
 *   · a voided invoice               → never revenue, at any date.
 *
 * This is the conservative reading, and it is the one that cannot overstate. If the
 * platform later adopts cash-basis recognition, the change is `isRecognisedRevenue` and the
 * `recognisedOn` document date in `financialEventOf` — two small functions — and every
 * report follows automatically because every report calls them.
 *
 * ---------------------------------------------------------------------------
 * Why cost of goods sold is often unavailable, and why that is reported
 * ---------------------------------------------------------------------------
 *
 * `business_products` has a `price_minor` and **no cost column**. Phase 9 said so
 * explicitly: *"a valuation needs a cost basis for every product, and inventing one would
 * be the fabrication this phase refuses."*
 *
 * The only cost basis this platform can honestly derive is what was actually paid to a
 * supplier for that product, read from approved purchase order lines. That gives a real
 * weighted average — but only for products that have been bought. A product priced from a
 * supplier catalogue with no purchase order has no cost, and the P&L must say so rather
 * than treat it as a 100 % margin.
 *
 * So cost is **optional and partial**, `cogsStatus` reports `complete` / `partial` /
 * `unavailable`, and `buildProfitAndLoss` **refuses to state gross profit** when it is not
 * complete. It still reports net operating result, because expenses are recorded
 * independently of product cost, and a business with no COGS can still know its net.
 */

import {
  assertMinor,
  assertBasisPoints,
  applyBasisPoints,
  lineTotal,
  type Currency,
} from './money';

/* ------------------------------------------------------------------------- */
/* The seven concepts                                                         */
/* ------------------------------------------------------------------------- */

/**
 * The seven concepts from `MASTER_BLUEPRINT.md` §8.3, plus the two Phase 10 records that
 * make the last three measurable.
 *
 * The names are the blueprint's. `payment` is money received; `expense` is money we spent
 * on running the business. They are separate because they answer different questions: a
 * payment settles what a customer owes us, an expense is a cost we incurred.
 */
export const FINANCIAL_CONCEPTS = [
  'enquiry',
  'quotation',
  'sale',
  'invoice',
  'payment',
  'outstanding',
  'expense',
] as const;

export type FinancialConcept = typeof FINANCIAL_CONCEPTS[number];

export const CONCEPT_LABEL: Record<FinancialConcept, string> = {
  enquiry: 'Enquiry',
  quotation: 'Quotation',
  sale: 'Confirmed sale',
  invoice: 'Invoice',
  payment: 'Payment collected',
  outstanding: 'Outstanding balance',
  expense: 'Expense',
};

/** One line of plain language per concept, reused by every panel that displays one. */
export const CONCEPT_EXPLANATION: Record<FinancialConcept, string> = {
  enquiry: 'A customer asking. Not money, not a commitment, never counted as income.',
  quotation: 'A priced offer. It may become a sale, and it is not revenue while it is an offer.',
  sale: 'Work completed for a customer. A confirmed sale, but not necessarily billed or paid.',
  invoice: 'A demand for payment. Issuing one does not mean the money arrived.',
  payment: 'Money actually received and recorded. Many payments may settle one invoice.',
  outstanding: 'What is still owed. Always derived from invoices and payments, never stored.',
  expense: 'Money the business spent on running itself. Separate from what it spent on goods for resale.',
};

/**
 * The sentence that goes at the foot of every financial screen.
 *
 * A dashboard that shows four figures side by side invites the reader to add them up. This
 * string is the refusal to let that happen silently, and it is asserted in the tests so it
 * cannot quietly disappear from a refactor.
 */
export const CONCEPT_SEPARATION_NOTE =
  'These are seven different things. An enquiry is not a sale, a quotation is not revenue, '
  + 'accepting a quotation does not mean payment was received, and an invoice is not a '
  + 'collected payment. Outstanding balances are calculated from invoices and recorded '
  + 'payments, never stored.';

/* ------------------------------------------------------------------------- */
/* Currency                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * The currencies this platform will record.
 *
 * `money.ts` defaults everything to GHS, which is the approved primary currency. The brief
 * says not to mix currencies silently, so this list exists to make "silently" impossible:
 * every financial row carries a currency, and `assertCurrency` refuses anything not listed
 * rather than accepting an unknown code and rendering a figure with no unit.
 *
 * Adding a currency here is a deliberate act with a documented conversion policy behind it,
 * which is why multi-currency conversion is **not** implemented — see `CHECK` on the tables
 * and `singleCurrency` below.
 */
export const SUPPORTED_CURRENCIES = ['GHS'] as const;
export type SupportedCurrency = typeof SUPPORTED_CURRENCIES[number];

export const PRIMARY_CURRENCY: Currency = 'GHS';

export class CurrencyError extends Error {}

/**
 * A currency this platform can record.
 *
 * GHS only, today. An unknown code is refused at the write path, so a record can never
 * exist whose amount has no meaningful unit.
 */
export const assertCurrency = (value: unknown): Currency => {
  const code = String(value ?? '').trim().toUpperCase();
  if (!code) return PRIMARY_CURRENCY;
  if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(code)) {
    throw new CurrencyError(
      `This platform records ${SUPPORTED_CURRENCIES.join(', ')} only. "${code}" was refused rather than `
      + 'stored without a conversion rule, because an amount in an unconvertible currency is not a figure.',
    );
  }
  return code;
};

/**
 * Whether a set of amounts can be added together.
 *
 * This is the guard behind every aggregate in this phase. `SUM(total_minor)` across two
 * currencies produces a number that looks like money and is not, and no amount of formatting
 * makes it correct. So sums are done per currency, and a mixed set reports `false` here.
 */
export const singleCurrency = (currencies: Array<unknown>): { ok: boolean; currency: Currency; mixed: string[] } => {
  const seen = new Set<string>();
  for (const value of currencies) {
    const code = assertCurrency(value);
    seen.add(code);
  }
  if (seen.size === 0) return { ok: true, currency: PRIMARY_CURRENCY, mixed: [] };
  if (seen.size === 1) return { ok: true, currency: [...seen][0], mixed: [] };
  return { ok: false, currency: PRIMARY_CURRENCY, mixed: [...seen].sort() };
};

/* ------------------------------------------------------------------------- */
/* Tax                                                                        */
/* ------------------------------------------------------------------------- */

/**
 * Tax treatment, preserved on the document.
 *
 * The brief is exact: *"Preserve the applied tax information on issued records so future
 * configuration changes do not rewrite historical financial documents."*
 *
 * That means the **rate** is copied onto the invoice at issue time, not looked up from
 * configuration at report time. An invoice issued in March at 12.5 % must still read 12.5 %
 * in December after the rate changed, because it is a document that was sent to a customer
 * and possibly filed with a tax authority.
 *
 * Three modes, and the difference is not cosmetic:
 *
 *   · `none`      — no tax was applied. The record says so explicitly rather than leaving
 *                   a NULL that could be read as "we forgot".
 *   · `exclusive` — tax is added on top of the net amount.
 *   · `inclusive` — tax is already inside the stated prices.
 */
export const TAX_MODES = ['none', 'exclusive', 'inclusive'] as const;
export type TaxMode = typeof TAX_MODES[number];

export interface TaxTreatment {
  mode: TaxMode;
  /** Human label as it appeared on the document, e.g. "VAT". Null when mode is `none`. */
  label: string | null;
  /** Basis points. Null when mode is `none` — never a guessed 0. */
  rateBasisPoints: number | null;
}

/** No tax applied, stated rather than implied. */
export const NO_TAX: TaxTreatment = { mode: 'none', label: null, rateBasisPoints: null };

export const isNoTax = (tax: TaxTreatment | null | undefined): boolean =>
  !tax || tax.mode === 'none' || tax.rateBasisPoints === null;

/**
 * Check a tax treatment before it is stored.
 *
 * A rate must be present exactly when a mode requires one, and a label must accompany a
 * rate. "12.5 % of something unnamed" is not a tax treatment a customer can query, so it is
 * refused at the boundary rather than stored and puzzled over later.
 */
export const validateTaxTreatment = (input: {
  mode?: unknown;
  label?: unknown;
  rateBasisPoints?: unknown;
}): { ok: boolean; tax: TaxTreatment; error?: string } => {
  const mode = String(input?.mode ?? 'none').trim().toLowerCase() as TaxMode;
  if (!TAX_MODES.includes(mode)) {
    return { ok: false, tax: NO_TAX, error: `Tax mode must be one of ${TAX_MODES.join(', ')}.` };
  }
  if (mode === 'none') {
    // A rate supplied with mode `none` is a contradiction: either tax was applied or it was
    // not, and a record that says both is a record nobody can audit.
    if (input?.rateBasisPoints !== undefined && input?.rateBasisPoints !== null && input.rateBasisPoints !== '') {
      return { ok: false, tax: NO_TAX, error: 'A tax rate was supplied but the mode is "none". Choose exclusive, inclusive, or supply no rate.' };
    }
    return { ok: true, tax: NO_TAX };
  }

  const label = String(input?.label ?? '').trim();
  if (!label) {
    return { ok: false, tax: NO_TAX, error: 'A taxed record needs a tax label, so the rate on the document can be identified.' };
  }

  let rate: number;
  try {
    rate = assertBasisPoints(input?.rateBasisPoints, 'tax rate');
  } catch (error: any) {
    return { ok: false, tax: NO_TAX, error: String(error?.message || error) };
  }
  if (rate === 0) {
    // 0 % is a decision, and it is expressed as `none`. A "0 % VAT" line implies a
    // registration that is not being charged, which is a different claim.
    return { ok: false, tax: NO_TAX, error: 'A tax rate of zero is recorded as mode "none", not as a zero-rated tax line.' };
  }

  return { ok: true, tax: { mode, label, rateBasisPoints: rate } };
};

/* ------------------------------------------------------------------------- */
/* Invoice arithmetic                                                         */
/* ------------------------------------------------------------------------- */

export interface InvoiceLineInput {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  /** A per-line discount in minor units. Optional; must not exceed the line total. */
  discountMinor?: number;
}

export interface InvoiceAdjustments {
  /** A discount across the whole invoice, in minor units. */
  discountMinor?: number;
  tax?: TaxTreatment;
}

export interface ComputedInvoice {
  currency: Currency;
  /** Σ line totals before any discount. */
  subtotalMinor: number;
  lineDiscountsMinor: number;
  invoiceDiscountMinor: number;
  discountMinor: number;
  /** What tax is applied to. Lines after discount. */
  netMinor: number;
  taxMinor: number;
  taxLabel: string | null;
  taxRateBasisPoints: number | null;
  taxMode: TaxMode;
  /** What the customer owes. */
  totalMinor: number;
  lineTotals: number[];
  lineDiscounts: number[];
  lineNet: number[];
}

/**
 * The one authoritative invoice calculation.
 *
 * Same discipline as `computeQuotation` in `money.ts`, and for the same reason: a total
 * computed on the client and a total computed on the server will eventually disagree, and
 * the disagreement surfaces as a customer dispute rather than a bug report.
 *
 * Order of operations, fixed so a document is reproducible:
 *
 *   1. line total   = unit × qty
 *   2. line net     = line total − line discount
 *   3. subtotal     = Σ line net
 *   4. discount     = invoice-level discount
 *   5. net          = subtotal − discount          ← tax base
 *   6. tax          = net × rate   (exclusive)  ── or extracted from net (inclusive)
 *   7. total        = net + tax    (exclusive)  ── or net            (inclusive)
 *
 * Under `inclusive`, the tax is **contained in** the net figure and is reported for
 * information: it does not change what the customer pays. Extracting it uses the same
 * half-away-from-zero rounding as `applyBasisPoints`, so an inclusive invoice and an
 * exclusive one on the same prices differ by exactly the tax, never by a pesewa of drift.
 */
export const computeInvoice = (input: {
  lines: InvoiceLineInput[];
  adjustments?: InvoiceAdjustments;
  currency?: Currency;
}): ComputedInvoice => {
  const currency = assertCurrency(input.currency ?? PRIMARY_CURRENCY);
  const adjustments = input.adjustments || {};
  const tax = adjustments.tax ?? NO_TAX;

  const lines = input.lines || [];
  if (lines.length === 0) {
    // An invoice with no lines is not a small invoice; it is a document that demands money
    // for nothing. Refused rather than issued.
    throw new Error('An invoice needs at least one line.');
  }

  const lineTotals: number[] = [];
  const lineDiscounts: number[] = [];
  const lineNet: number[] = [];

  lines.forEach((line, index) => {
    const total = lineTotal(line.unitPriceMinor, line.quantity);
    const discount = line.discountMinor === undefined || line.discountMinor === null
      ? 0
      : assertMinor(line.discountMinor, `line ${index + 1} discount`);
    if (discount < 0) throw new Error(`Line ${index + 1}: a discount cannot be negative.`);
    if (discount > total) {
      // A line discount larger than the line is a credit note, not an invoice line. Saying
      // so is better than issuing a negative line that nobody can reconcile.
      throw new Error(`Line ${index + 1}: a discount cannot exceed the line total. Use a credit adjustment instead.`);
    }
    lineTotals.push(total);
    lineDiscounts.push(discount);
    lineNet.push(total - discount);
  });

  const subtotalMinor = lineNet.reduce((sum, value) => sum + value, 0);
  const lineDiscountsMinor = lineDiscounts.reduce((sum, value) => sum + value, 0);

  const invoiceDiscountMinor = adjustments.discountMinor === undefined || adjustments.discountMinor === null
    ? 0
    : assertMinor(adjustments.discountMinor, 'invoice discount');
  if (invoiceDiscountMinor < 0) throw new Error('An invoice discount cannot be negative.');
  if (invoiceDiscountMinor > subtotalMinor) {
    throw new Error('An invoice discount cannot exceed the invoice subtotal.');
  }

  const netMinor = subtotalMinor - invoiceDiscountMinor;

  // ---- tax ---------------------------------------------------------------
  let taxMinor = 0;
  let totalMinor = netMinor;

  if (tax.mode === 'exclusive' && tax.rateBasisPoints !== null) {
    taxMinor = applyBasisPoints(netMinor, tax.rateBasisPoints);
    totalMinor = netMinor + taxMinor;
  } else if (tax.mode === 'inclusive' && tax.rateBasisPoints !== null) {
    // The tax is inside `netMinor`. Extract it: net × rate / (10000 + rate), which is the
    // exact inverse of adding tax on top, and rounds the same way.
    taxMinor = Math.round((netMinor * tax.rateBasisPoints) / (10_000 + tax.rateBasisPoints));
    totalMinor = netMinor;
  }

  if (!Number.isSafeInteger(totalMinor)) throw new Error('Invoice total is outside the safe integer range.');

  return {
    currency,
    subtotalMinor,
    lineDiscountsMinor,
    invoiceDiscountMinor,
    discountMinor: lineDiscountsMinor + invoiceDiscountMinor,
    netMinor,
    taxMinor,
    taxLabel: tax.mode === 'none' ? null : tax.label,
    taxRateBasisPoints: tax.mode === 'none' ? null : tax.rateBasisPoints,
    taxMode: tax.mode,
    totalMinor,
    lineTotals,
    lineDiscounts,
    lineNet,
  };
};

/* ------------------------------------------------------------------------- */
/* Invoice status, derived from payments                                      */
/* ------------------------------------------------------------------------- */

/**
 * The status of an invoice, from its total and the payments recorded against it.
 *
 * **Derived, never stored as a payable amount.** The brief: *"Do not store an independently
 * editable outstanding amount that can drift away from actual transactions."* So there is
 * no `balance_minor` column anywhere in this phase — `paidMinor` and `balanceMinor` below
 * are computed from the payment rows every time they are needed, and `invoiceStatusFrom`
 * is the single place that decides what those figures mean.
 *
 * `void` and `draft` are document states that no amount of payment can change, so they are
 * passed in rather than inferred: a voided invoice with payments against it is a data
 * problem to be surfaced, not a paid invoice.
 */
export const INVOICE_STATUSES = ['draft', 'issued', 'part_paid', 'paid', 'overdue', 'void'] as const;
export type InvoiceStatus = typeof INVOICE_STATUSES[number];

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  part_paid: 'Partly paid',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
};

export interface InvoicePosition {
  totalMinor: number;
  paidMinor: number;
  /** Positive means owed. Negative means the customer has overpaid. */
  balanceMinor: number;
  status: InvoiceStatus;
  /** Days past the due date, zero when not overdue. */
  daysOverdue: number;
  settled: boolean;
  overpaid: boolean;
}

/**
 * Where an invoice stands.
 *
 * `overpaid` is a real state and is reported rather than clamped: a customer who paid twice
 * has a credit, and hiding it in a zero balance means the refund is never made. The brief
 * asks for credit adjustments where authorised, so an overpayment has to be visible to be
 * correctable.
 *
 * `overdue` is only reachable when money is still owed. A fully paid invoice whose due date
 * has passed is `paid`, because the date is a fact about the past and the payment settles it.
 *
 * `paymentAmountsMinor` takes **signed** amounts: a correction is a negative entry. Rows are
 * stored positive because a negative "payment" is indistinguishable from a refund in any
 * report that sums the column, so the sign is applied by the caller from what the row is —
 * see `SIGNED_PAYMENT_AMOUNT` in `functions/lib/business/finance.ts`.
 */
export const invoicePosition = (input: {
  totalMinor: unknown;
  paymentAmountsMinor: unknown[];
  dueDate?: string | null;
  issuedAt?: string | null;
  voided?: boolean;
  today: string;
}): InvoicePosition => {
  const total = assertMinor(input.totalMinor, 'invoice total');
  const payments = (input.paymentAmountsMinor || []).map((amount) => assertMinor(amount, 'payment'));
  const paid = payments.reduce((sum, amount) => sum + amount, 0);
  const balance = total - paid;
  const today = String(input.today || '').slice(0, 10);

  let status: InvoiceStatus;
  let days = 0;

  if (input.voided) {
    // A void invoice is never paid, whatever the payments say. Reporting it as settled would
    // hide money received against a document that was cancelled, which is exactly the case
    // somebody needs to investigate.
    status = 'void';
  } else if (!input.issuedAt) {
    status = 'draft';
  } else if (balance <= 0 && paid > 0) {
    status = 'paid';
  } else {
    const due = String(input.dueDate ?? '').slice(0, 10);
    const isLate = /^\d{4}-\d{2}-\d{2}$/.test(due) && /^\d{4}-\d{2}-\d{2}$/.test(today) && due < today;
    if (isLate) {
      status = 'overdue';
      const delta = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`);
      days = Number.isNaN(delta) ? 0 : Math.max(0, Math.round(delta / 86_400_000));
    } else {
      status = paid > 0 ? 'part_paid' : 'issued';
    }
  }

  return {
    totalMinor: total,
    paidMinor: paid,
    balanceMinor: balance,
    status,
    daysOverdue: days,
    settled: status === 'paid' && balance <= 0,
    overpaid: balance < 0,
  };
};

/**
 * Whether a payment would settle an invoice exactly, be partial, or exceed it.
 *
 * Used to warn before recording rather than to refuse: an overpayment is legitimate (a
 * customer rounding up, a bank transfer with a different fee), so it is recorded and
 * flagged rather than blocked. Refusing it would leave real money unaccounted for, which is
 * worse than a credit balance that somebody has to look at.
 */
export const paymentEffect = (input: {
  totalMinor: unknown;
  alreadyPaidMinor: unknown;
  amountMinor: unknown;
}): { kind: 'partial' | 'settles' | 'overpays'; resultingBalanceMinor: number } => {
  const total = assertMinor(input.totalMinor, 'invoice total');
  const paid = assertMinor(input.alreadyPaidMinor, 'payments to date');
  const amount = assertMinor(input.amountMinor, 'payment');
  if (amount <= 0) throw new Error('A payment must be greater than zero.');
  const resulting = total - paid - amount;
  if (resulting === 0) return { kind: 'settles', resultingBalanceMinor: 0 };
  if (resulting > 0) return { kind: 'partial', resultingBalanceMinor: resulting };
  return { kind: 'overpays', resultingBalanceMinor: resulting };
};

/* ------------------------------------------------------------------------- */
/* Revenue recognition                                                        */
/* ------------------------------------------------------------------------- */

/**
 * The event a recognisable financial fact is derived from.
 *
 * Every monetary figure in this phase traces back to one of these. `sale` requires a
 * fulfilled order; `invoice` requires an issued document; `payment` requires a recorded
 * receipt. There is no `enquiry` or `quotation` member, and that absence is the type system
 * refusing to let an enquiry be summed into income.
 */
export type FinancialEventKind = 'sale' | 'invoice' | 'payment' | 'expense' | 'purchase_commitment';

export interface FinancialEvent {
  kind: FinancialEventKind;
  unitId: string;
  reference: string;
  amountMinor: number;
  currency: Currency;
  /** The date the fact is dated to, `YYYY-MM-DD`. */
  occurredOn: string;
  /** True when this event may be counted as revenue. */
  recognisedRevenue: boolean;
  /** True when this event may be counted as a cost of sales. */
  recognisedCost: boolean;
  note: string;
}

/**
 * Is this invoice recognisable as revenue?
 *
 * The narrowest defensible rule, and the reason this function exists rather than an inline
 * condition: one place decides, so a report cannot be more generous than the rule.
 *
 * Conditions, all required:
 *
 *   · the invoice has been **issued** (a draft demands nothing from anybody);
 *   · it has **not been voided** (a cancelled document is not a sale);
 *   · the invoice is **linked to a fulfilled order** (an invoice for work not done is a
 *     deposit, and a deposit is a liability, not revenue).
 *
 * The third condition is the one that makes this conservative, and it is the one that
 * prevents the classic error the brief names: invoicing on acceptance and calling it
 * income. An accepted quotation produces an order that is `pending`; a `pending` order
 * produces no revenue no matter how many invoices are raised against it.
 */
export const isRecognisedRevenue = (input: {
  status: string;
  issuedAt?: string | null;
  voidedAt?: string | null;
  orderFulfilled: boolean;
}): boolean => {
  if (input.voidedAt) return false;
  if (String(input.status) !== 'issued' && String(input.status) !== 'part_paid' && String(input.status) !== 'paid' && String(input.status) !== 'overdue') {
    return false;
  }
  if (!input.issuedAt) return false;
  return input.orderFulfilled === true;
};

/**
 * A purchase commitment is not an expense, and this says so once.
 *
 * The brief: *"Do not automatically count a purchase order as an expense merely because it
 * was created."* A draft or submitted PO has committed nothing; an approved one has
 * committed money **we owe**, which is a liability rather than a cost incurred; only a
 * received delivery has actually happened.
 *
 * Even then it is not automatically an expense, because goods received into stock are an
 * asset until they are sold. So `purchase_commitment` events carry
 * `recognisedCost: false` always — the cost enters the P&L through cost of goods sold on
 * the sale, not through the purchase.
 */
export const commitmentRecognisesCost = (): false => false;

/* ------------------------------------------------------------------------- */
/* The period                                                                 */
/* ------------------------------------------------------------------------- */

export interface Period {
  /** Inclusive start, `YYYY-MM-DD`. */
  from: string;
  /** Inclusive end, `YYYY-MM-DD`. */
  to: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A validated reporting period.
 *
 * Defaults to the current month to date, which is the period a business owner asks about
 * first. Dates are calendar dates and compared as strings, so a period is unambiguous
 * without a timezone — the same decision Phase 9 made for follow-up due dates, for the same
 * reason.
 */
export const parsePeriod = (input: {
  from?: unknown;
  to?: unknown;
  today: string;
}): { ok: boolean; period: Period; error?: string } => {
  const today = String(input.today || '').slice(0, 10);
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const from = String(input.from ?? '').trim() || firstOfMonth;
  const to = String(input.to ?? '').trim() || today;

  if (!DATE_PATTERN.test(from)) return { ok: false, period: { from, to }, error: 'The start date must be in YYYY-MM-DD form.' };
  if (!DATE_PATTERN.test(to)) return { ok: false, period: { from, to }, error: 'The end date must be in YYYY-MM-DD form.' };
  if (from > to) {
    // A backwards period silently returns zero and reads as "nothing happened", which is a
    // much worse answer than an error.
    return { ok: false, period: { from, to }, error: 'The start date is after the end date, so the period contains no days.' };
  }
  return { ok: true, period: { from, to } };
};

export const withinPeriod = (date: unknown, period: Period): boolean => {
  const value = String(date ?? '').slice(0, 10);
  if (!DATE_PATTERN.test(value)) return false;
  return value >= period.from && value <= period.to;
};

/* ------------------------------------------------------------------------- */
/* Cost of goods sold                                                         */
/* ------------------------------------------------------------------------- */

/**
 * How complete the cost data behind a report is.
 *
 * The brief's most important sentence for this phase: *"Do not display a profit figure if
 * required underlying costs or records are missing. Identify incomplete financial data
 * rather than inventing values."*
 *
 *   · `complete`     — every sold line had a cost basis. Gross profit is stated.
 *   · `partial`      — some lines did. Gross profit is **not** stated; the covered portion
 *                      is reported so the gap is quantified rather than hidden.
 *   · `unavailable`  — no line had one. No gross profit at all.
 */
export type CostDataStatus = 'complete' | 'partial' | 'unavailable';

export interface CostCoverage {
  status: CostDataStatus;
  /** Lines with a known cost basis. */
  coveredLines: number;
  /** Lines sold in the period. */
  totalLines: number;
  /** Revenue attached to covered lines only, so a partial margin cannot overstate. */
  coveredRevenueMinor: number;
  /** Cost of those covered lines. */
  coveredCostMinor: number;
  /** Revenue with no cost basis — the figure that makes the gap visible. */
  uncoveredRevenueMinor: number;
  explanation: string;
}

/**
 * Assess how much of the sold revenue has a cost basis.
 *
 * The subtlety worth stating: when coverage is `partial`, the covered revenue figure is
 * **not** the period's revenue. It is only the part of it whose margin can be computed. A
 * report that divided cost by total revenue would produce a margin that is wrong in the
 * optimistic direction — the uncovered lines would appear infinitely profitable — so this
 * function keeps them apart and `buildProfitAndLoss` refuses to use the ratio.
 */
export const assessCostCoverage = (input: {
  lines: Array<{ revenueMinor: number; costMinor: number | null }>;
}): CostCoverage => {
  const lines = input.lines || [];
  let coveredLines = 0;
  let coveredRevenue = 0;
  let coveredCost = 0;
  let uncoveredRevenue = 0;

  for (const line of lines) {
    const revenue = assertMinor(line.revenueMinor, 'line revenue');
    if (line.costMinor === null || line.costMinor === undefined) {
      uncoveredRevenue += revenue;
      continue;
    }
    coveredLines += 1;
    coveredRevenue += revenue;
    coveredCost += assertMinor(line.costMinor, 'line cost');
  }

  const totalLines = lines.length;
  let status: CostDataStatus;
  if (totalLines === 0 || coveredLines === 0) status = 'unavailable';
  else if (coveredLines === totalLines) status = 'complete';
  else status = 'partial';

  const explanation = status === 'complete'
    ? 'Every sold line has a recorded cost basis, so gross profit can be stated.'
    : status === 'partial'
      ? `${coveredLines} of ${totalLines} sold lines have a recorded cost basis. Gross profit is not stated, `
        + 'because a margin computed over the covered lines only would make the uncovered ones look '
        + 'infinitely profitable. The uncovered revenue is shown separately so it can be completed.'
      : 'No sold line has a recorded cost basis. This platform derives cost from what was actually paid '
        + 'to a supplier on approved purchase orders, and none of these products has been bought. No '
        + 'gross profit is stated, because the only available figure would be 100 % margin, which is false.';

  return {
    status,
    coveredLines,
    totalLines,
    coveredRevenueMinor: coveredRevenue,
    coveredCostMinor: coveredCost,
    uncoveredRevenueMinor: uncoveredRevenue,
    explanation,
  };
};

/**
 * The weighted average cost of a product, from what was actually paid.
 *
 * Weighted by **quantity received**, not by order value: three units at 100 and one at 200
 * average to 125, not to 150. Getting this backwards is a common and quiet error, so the
 * arithmetic is here with its reason rather than inline in a SQL string.
 *
 * Returns `null` when nothing has ever been received, which is the honest answer and
 * propagates into `assessCostCoverage` as an uncovered line.
 */
export const weightedAverageCost = (receipts: Array<{ quantity: number; unitCostMinor: number }>): number | null => {
  let quantity = 0;
  let value = 0;
  for (const receipt of receipts || []) {
    const qty = assertMinor(receipt.quantity, 'received quantity');
    const cost = assertMinor(receipt.unitCostMinor, 'unit cost');
    if (qty <= 0) continue;
    quantity += qty;
    value += qty * cost;
  }
  if (quantity === 0) return null;
  return Math.round(value / quantity);
};

/* ------------------------------------------------------------------------- */
/* Profit and loss                                                            */
/* ------------------------------------------------------------------------- */

export type MarginState = 'stated' | 'withheld';

export interface RevenueBlock {
  minor: number;
  currency: Currency;
  /** The count of invoices behind the figure, so a total can be traced to documents. */
  invoiceCount: number;
  basis: string;
}

export interface CostOfSalesBlock {
  state: MarginState;
  /** Null when withheld — never zero, which would read as "these goods were free". */
  minor: number | null;
  currency: Currency;
  coverage: CostCoverage;
}

export interface ExpensesBlock {
  minor: number;
  currency: Currency;
  entryCount: number;
  byCategory: Array<{ category: string; label: string; minor: number; count: number }>;
  basis: string;
}

export interface ProfitAndLoss {
  period: Period;
  currency: Currency;
  revenue: RevenueBlock;
  costOfSales: CostOfSalesBlock;
  /** Null when cost of sales is withheld. */
  grossProfit: { state: MarginState; minor: number | null; basis: string };
  operatingExpenses: ExpensesBlock;
  /**
   * Revenue − operating expenses. Stated whenever revenue exists, because it needs no cost
   * basis: it is what was billed minus what the business spent running itself. It is **not**
   * net profit, and it is never called that.
   */
  netOperatingResult: { minor: number; basis: string };
  /** Convenience for the UI: the whole figure set is only trustworthy when this is true. */
  complete: boolean;
  warnings: string[];
  /** Every figure above, with the rule that produced it. */
  definitions: string[];
}

/**
 * Build a profit and loss statement from records, or refuse to.
 *
 * The signature is the policy: revenue and expenses are **passed in already aggregated**,
 * because this function's job is the accounting judgement, not the querying. Each caller
 * supplies figures it derived from its own tables and the rules below decide what may be
 * stated.
 *
 * Three refusals, each with its own sentence in `warnings`:
 *
 *   1. **No revenue in the period.** Gross profit is not stated even if cost coverage is
 *      complete, because "0 revenue, some cost" is a data problem rather than a loss.
 *   2. **Incomplete cost data.** Gross profit is withheld; the coverage report says what is
 *      missing and how much revenue it affects.
 *   3. **Mixed currencies.** Nothing is summed. The blocks report the primary currency and
 *      the warning names the codes, because a converted figure with no rate is a fiction.
 */
export const buildProfitAndLoss = (input: {
  period: Period;
  currency?: Currency;
  revenueMinor: number;
  revenueInvoiceCount: number;
  lines: Array<{ revenueMinor: number; costMinor: number | null }>;
  expensesMinor: number;
  expenses: Array<{ category: string; label: string; minor: number }>;
  mixedCurrencies?: string[];
}): ProfitAndLoss => {
  const currency = assertCurrency(input.currency ?? PRIMARY_CURRENCY);
  const warnings: string[] = [];

  const revenueMinor = assertMinor(input.revenueMinor, 'revenue');
  const expensesMinor = assertMinor(input.expensesMinor, 'expenses');

  const coverage = assessCostCoverage({ lines: input.lines || [] });

  // ---- cost of sales -----------------------------------------------------
  let costOfSalesMinor: number | null = null;
  let grossProfitMinor: number | null = null;
  let grossState: MarginState = 'withheld';

  if (coverage.status === 'complete') {
    costOfSalesMinor = coverage.coveredCostMinor;
    grossProfitMinor = revenueMinor - coverage.coveredCostMinor;
    grossState = 'stated';
  } else {
    warnings.push(coverage.explanation);
  }

  // A gross figure over zero revenue is arithmetically fine and analytically useless: it
  // reads as a total loss of the cost figure, when the real explanation is that nothing was
  // billed in this period. Withheld, and said out loud.
  //
  // This is checked independently of the coverage status rather than folded into the branch
  // above. The first version only explained it when cost data happened to be complete, which
  // meant the most common shape of a quiet month — no revenue, one expense, no purchases —
  // produced a cost-coverage warning and never said the obvious thing.
  if (revenueMinor === 0) {
    if (grossState === 'stated') {
      grossState = 'withheld';
      grossProfitMinor = null;
      costOfSalesMinor = null;
    }
    warnings.push('No revenue was recorded in this period, so no gross profit is stated. A cost against zero revenue is a reporting gap, not a loss.');
  }

  // ---- expenses ----------------------------------------------------------
  const grouped = new Map<string, { category: string; label: string; minor: number; count: number }>();
  for (const entry of input.expenses || []) {
    const key = entry.category;
    const existing = grouped.get(key);
    const amount = assertMinor(entry.minor, 'expense');
    if (existing) { existing.minor += amount; existing.count += 1; }
    else grouped.set(key, { category: key, label: entry.label, minor: amount, count: 1 });
  }
  const byCategory = [...grouped.values()].sort((a, b) => b.minor - a.minor);

  // ---- net operating result ---------------------------------------------
  const netOperatingMinor = revenueMinor - expensesMinor;

  if (input.mixedCurrencies && input.mixedCurrencies.length > 1) {
    warnings.push(
      `Records exist in more than one currency (${input.mixedCurrencies.join(', ')}). Nothing has been `
      + 'converted or added together, because this platform defines no exchange rate. The figures shown '
      + `are in ${currency} records only.`,
    );
  }

  const definitions = [
    `Revenue: the total of issued invoices dated within ${input.period.from} to ${input.period.to}, whose `
    + 'orders were fulfilled and which were not voided. Draft and void invoices are excluded, and a '
    + 'fulfilled order with no invoice is not revenue because nothing was billed.',
    'Cost of sales: the weighted-average supplier cost of the goods on those same sold lines, from '
    + 'approved purchase orders. Derived from purchases, never from a stored margin.',
    'Gross profit: revenue − cost of sales. Stated only when every sold line has a cost basis.',
    'Operating expenses: recorded expense entries dated within the period. A purchase commitment is '
    + 'not an expense, and goods received into stock are an asset until sold.',
    'Net operating result: revenue − operating expenses. This is not net profit: it ignores cost of '
    + 'sales, tax and any cost that was never recorded.',
  ];

  return {
    period: input.period,
    currency,
    revenue: {
      minor: revenueMinor,
      currency,
      invoiceCount: Math.max(0, Math.trunc(Number(input.revenueInvoiceCount) || 0)),
      basis: 'Issued, non-void invoices for fulfilled orders, dated in the period.',
    },
    costOfSales: {
      state: grossState,
      minor: costOfSalesMinor,
      currency,
      coverage,
    },
    grossProfit: {
      state: grossState,
      minor: grossProfitMinor,
      basis: 'Revenue minus cost of sales, when cost data is complete.',
    },
    operatingExpenses: {
      minor: expensesMinor,
      currency,
      entryCount: (input.expenses || []).length,
      byCategory,
      basis: 'Recorded expense entries dated in the period.',
    },
    netOperatingResult: {
      minor: netOperatingMinor,
      basis: 'Revenue minus operating expenses. Not net profit.',
    },
    complete: grossState === 'stated' && warnings.length === 0,
    warnings,
    definitions,
  };
};

/* ------------------------------------------------------------------------- */
/* Expense categories                                                         */
/* ------------------------------------------------------------------------- */

/**
 * The categories an expense can be filed under.
 *
 * These are a **reporting grouping**, not an accounting chart of accounts, and they are
 * deliberately the obvious ones a small business uses rather than a taxonomy imported from
 * somewhere. Nothing here is a tax treatment: filing rent under `rent` says nothing about
 * whether it is deductible, and this platform makes no claim about that.
 *
 * `other` exists because refusing an expense that does not fit is how expense records stop
 * being kept. It requires a note at the write path.
 */
export const EXPENSE_CATEGORIES = [
  'rent',
  'utilities',
  'salaries',
  'transport',
  'marketing',
  'professional_fees',
  'maintenance',
  'bank_charges',
  'government_fees',
  'other',
] as const;

export type ExpenseCategory = typeof EXPENSE_CATEGORIES[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  rent: 'Rent',
  utilities: 'Utilities',
  salaries: 'Salaries and wages',
  transport: 'Transport and fuel',
  marketing: 'Marketing',
  professional_fees: 'Professional fees',
  maintenance: 'Repairs and maintenance',
  bank_charges: 'Bank charges',
  government_fees: 'Government and regulatory fees',
  other: 'Other',
};

export const isExpenseCategory = (value: unknown): value is ExpenseCategory =>
  (EXPENSE_CATEGORIES as readonly string[]).includes(String(value ?? ''));

/**
 * Which categories count toward gross operating costs in the summary.
 *
 * All of them. There is no allocation of expense between cost of sales and overhead,
 * because this platform has no basis for such an allocation: nobody has recorded how much of
 * the electricity bill went into the workshop versus the office. Inventing a split would put
 * an unverifiable number into a margin. So every expense is operating cost, and gross profit
 * comes from supplier cost alone.
 */
export const isOperatingCost = (_category: ExpenseCategory): true => true;

/* ------------------------------------------------------------------------- */
/* Payment methods                                                            */
/* ------------------------------------------------------------------------- */

/**
 * How money arrived.
 *
 * This is a **record** of something that already happened, not a payment mechanism. There is
 * no gateway, no card field and no integration behind any of these — `mobile_money` means
 * "the customer sent MoMo and an officer recorded it", which is exactly how most of these
 * transactions will really occur.
 */
export const PAYMENT_METHODS = [
  'cash',
  'bank_transfer',
  'mobile_money',
  'cheque',
  'card_terminal',
  'credit_note',
  'other',
] as const;

export type PaymentMethod = typeof PAYMENT_METHODS[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_money: 'Mobile money',
  cheque: 'Cheque',
  card_terminal: 'Card terminal',
  credit_note: 'Credit note applied',
  other: 'Other',
};

export const isPaymentMethod = (value: unknown): value is PaymentMethod =>
  (PAYMENT_METHODS as readonly string[]).includes(String(value ?? ''));

export const PAYMENT_METHOD_NOTE =
  'These record how money was received. This platform does not collect payments online: there is no '
  + 'gateway, no card form and no checkout. Every figure here was entered by a person who saw the money arrive.';

/* ------------------------------------------------------------------------- */
/* Duplicate payment prevention                                               */
/* ------------------------------------------------------------------------- */

/**
 * The identity of a payment, for detecting a double entry.
 *
 * The brief: *"Prevent duplicate payment recording where reliable references exist."* The
 * qualifier matters — where no reliable reference exists, a duplicate check would reject a
 * genuine second cash payment that happened to be the same amount on the same day.
 *
 * So the key is built only from a **stated external reference**: a bank transaction number,
 * a MoMo transaction id, a cheque number. Those are the identifiers a duplicate shares. With
 * no reference there is no key, and the same amount twice is simply two payments — which is
 * common and correct (a customer paying two invoices in cash).
 *
 * `cash_gHS_500` is deliberately **not** a key: two 500-cedi cash payments on one day are
 * ordinary, and refusing the second one loses money from the books.
 */
export const paymentIdentityKey = (input: {
  unitId: string;
  method: PaymentMethod;
  reference: string;
}): string | null => {
  const reference = String(input.reference ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (reference.length < 4) return null;
  const unit = String(input.unitId ?? '').trim().toLowerCase();
  if (!unit) return null;
  return `pay:${unit}:${input.method}:${reference}`;
};

/**
 * Whether a payment needs a reference before it can be recorded.
 *
 * Not required for cash — a cash payment rarely has one, and demanding a made-up reference
 * teaches people to type garbage. Required for the methods where a real identifier exists
 * and its absence means the record cannot be reconciled: a bank transfer without a
 * transaction reference is a figure nobody can trace to a statement.
 */
export const referenceRequiredFor = (method: PaymentMethod): boolean =>
  method === 'bank_transfer' || method === 'cheque' || method === 'mobile_money' || method === 'card_terminal';

export const REFERENCE_REQUIRED_NOTE =
  'A bank transfer, cheque, mobile-money or card payment needs its own reference, because that is what '
  + 'makes the record traceable to a statement. Cash needs none, so it is not asked for.';

/* ------------------------------------------------------------------------- */
/* Expense approval                                                           */
/* ------------------------------------------------------------------------- */

export const EXPENSE_STATUSES = ['recorded', 'approved', 'rejected', 'reversed'] as const;
export type ExpenseStatus = typeof EXPENSE_STATUSES[number];

/**
 * Whether an expense counts toward reported costs.
 *
 * Only `recorded` and `approved`. A rejected expense is not a cost, and a reversed one was
 * a correction — both remain in the table, because the brief requires corrections by
 * reversal rather than deletion, and both are excluded from the totals so the report is not
 * polluted by a mistake somebody already fixed.
 *
 * Note that `recorded` **does** count. Requiring approval before a cost appears would mean
 * the P&L silently understates spending whenever an approver is on leave, and an
 * understated loss is the most dangerous kind of financial report.
 */
export const expenseCountsTowardsCosts = (status: ExpenseStatus): boolean =>
  status === 'recorded' || status === 'approved';

/* ------------------------------------------------------------------------- */
/* Reversal                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Why records are reversed rather than deleted.
 *
 * The brief: *"Use reversal or correction workflows rather than silently deleting historical
 * financial records."* A deleted invoice leaves a gap in a sequence that a customer's records
 * still reference; a reversal leaves both the original and the correction, so the history
 * explains itself.
 *
 * This returns the amount that reverses a given record, which is the only arithmetic a
 * reversal needs: the exact negative of what was recorded, so the pair sums to zero and no
 * rounding can leave a remainder.
 */
export const reversalAmount = (originalMinor: unknown): number => {
  const amount = assertMinor(originalMinor, 'amount to reverse');
  if (amount === 0) throw new Error('There is nothing to reverse on a zero amount.');
  return -amount;
};

/**
 * Whether a record may still be voided.
 *
 * A void is for a document issued in error; a reversal is for a transaction that happened and
 * must be undone. An invoice that has received payments cannot simply be voided, because the
 * money is real — it has to be credited and the payment separately handled. This is the rule
 * that stops a "void" button from erasing a traceable payment.
 */
export const canVoidInvoice = (input: { status: string; paymentCount: number }): { ok: boolean; reason?: string } => {
  if (input.status === 'void') return { ok: false, reason: 'This invoice is already void.' };
  if (input.status === 'draft') {
    // A draft was never issued, so there is no document in the world to contradict.
    return { ok: true };
  }
  if (Number(input.paymentCount) > 0) {
    return {
      ok: false,
      reason: 'This invoice has payments recorded against it. Voiding it would erase the trace of money that '
        + 'actually arrived. Issue a credit adjustment instead, and handle the payment separately.',
    };
  }
  return { ok: true };
};

/* ------------------------------------------------------------------------- */
/* Consolidated reporting                                                     */
/* ------------------------------------------------------------------------- */

/**
 * A consolidated figure from several modules, with its provenance intact.
 *
 * The brief: *"Prevent duplicate counting when the same operational event appears in related
 * records. Maintain the original module identity of every financial entry."*
 *
 * Both requirements are the same requirement, seen from two sides: a total is only safe if
 * it is a sum of **distinct** events, and a total is only auditable if you can see which
 * module each part came from. So a consolidated figure is never a bare number — it is this
 * shape, with `byUnit` always present and always summing exactly to `minor`.
 */
export interface ConsolidatedFigure {
  minor: number;
  currency: Currency;
  /** One entry per module that contributed. Always sums to `minor`. */
  byUnit: Array<{ unitId: string; name: string; minor: number }>;
  /** How many records contributed, across all modules. */
  records: number;
  basis: string;
}

export const consolidate = (input: {
  currency?: Currency;
  entries: Array<{ unitId: string; name: string; minor: number; records?: number }>;
  basis: string;
}): ConsolidatedFigure => {
  const currency = assertCurrency(input.currency ?? PRIMARY_CURRENCY);
  const merged = new Map<string, { unitId: string; name: string; minor: number; records: number }>();

  for (const entry of input.entries || []) {
    const amount = assertMinor(entry.minor, 'consolidated amount');
    const existing = merged.get(entry.unitId);
    if (existing) {
      existing.minor += amount;
      existing.records += Math.max(0, Math.trunc(Number(entry.records) || 0));
    } else {
      merged.set(entry.unitId, {
        unitId: entry.unitId,
        name: entry.name,
        minor: amount,
        records: Math.max(0, Math.trunc(Number(entry.records) || 0)),
      });
    }
  }

  const byUnit = [...merged.values()].sort((a, b) => b.minor - a.minor);
  const minor = byUnit.reduce((sum, entry) => sum + entry.minor, 0);
  const records = byUnit.reduce((sum, entry) => sum + entry.records, 0);

  return {
    minor,
    currency,
    byUnit: byUnit.map((entry) => ({ unitId: entry.unitId, name: entry.name, minor: entry.minor })),
    records,
    basis: input.basis,
  };
};

/**
 * The duplicate-counting guard.
 *
 * Two records are the same financial event if they point at the same source document. In
 * this platform that means: one invoice can produce revenue once, no matter how many modules
 * can see it, and one payment counts once even if it is displayed in both the module that
 * took it and the consolidated view.
 *
 * Consolidation therefore groups by `sourceKey` and **keeps the first occurrence per key**,
 * rather than summing rows. When a duplicate is found it is reported rather than dropped
 * silently, because a genuine double-entry bug is something somebody needs to fix.
 */
export const dedupeEvents = <T extends { sourceKey: string; unitId: string; amountMinor: number }>(
  events: T[],
): { unique: T[]; duplicates: Array<{ sourceKey: string; keptUnitId: string; droppedUnitIds: string[] }> } => {
  const seen = new Map<string, T>();
  const duplicateMap = new Map<string, { sourceKey: string; keptUnitId: string; droppedUnitIds: string[] }>();

  for (const event of events || []) {
    const key = String(event.sourceKey ?? '');
    if (!key) continue;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, event);
      continue;
    }
    const record = duplicateMap.get(key) || {
      sourceKey: key,
      keptUnitId: existing.unitId,
      droppedUnitIds: [],
    };
    if (event.unitId !== record.keptUnitId) record.droppedUnitIds.push(event.unitId);
    duplicateMap.set(key, record);
  }

  return { unique: [...seen.values()], duplicates: [...duplicateMap.values()] };
};

/* ------------------------------------------------------------------------- */
/* Period comparison                                                          */
/* ------------------------------------------------------------------------- */

/**
 * The previous period of the same length, for a like-for-like comparison.
 *
 * Comparing a 31-day month against a 28-day month without saying so is how a business
 * concludes it is growing when it is not. This returns an explicit `dayCount` for both
 * periods so the reader can see the difference, and the comparison is labelled with it.
 */
export const previousPeriod = (period: Period): Period => {
  const start = Date.parse(`${period.from}T00:00:00Z`);
  const end = Date.parse(`${period.to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) {
    return { from: period.from, to: period.to };
  }
  const days = Math.round((end - start) / 86_400_000) + 1;
  const previousEnd = start - 86_400_000;
  const previousStart = previousEnd - (days - 1) * 86_400_000;
  const iso = (value: number): string => new Date(value).toISOString().slice(0, 10);
  return { from: iso(previousStart), to: iso(previousEnd) };
};

export const dayCount = (period: Period): number => {
  const start = Date.parse(`${period.from}T00:00:00Z`);
  const end = Date.parse(`${period.to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
};

/**
 * A period-on-period change.
 *
 * `changePercent` is `null` when the earlier figure is zero, because "up 100 % from nothing"
 * is not a percentage change — it is a new line of business, or a first month, and the two
 * need different sentences. Reporting infinity as a number is worse than reporting null with
 * a reason.
 */
export const comparePeriods = (current: number, previous: number): {
  current: number;
  previous: number;
  changeMinor: number;
  changePercent: number | null;
  direction: 'up' | 'down' | 'flat' | 'new';
} => {
  const now = assertMinor(current, 'current figure');
  const before = assertMinor(previous, 'previous figure');
  const change = now - before;
  let direction: 'up' | 'down' | 'flat' | 'new';
  if (before === 0 && now === 0) direction = 'flat';
  else if (before === 0) direction = 'new';
  else if (change > 0) direction = 'up';
  else if (change < 0) direction = 'down';
  else direction = 'flat';
  const changePercent = before === 0 ? null : Math.round((change / before) * 10_000) / 100;
  return { current: now, previous: before, changeMinor: change, changePercent, direction };
};

/* ------------------------------------------------------------------------- */
/* The definitions every report must carry                                    */
/* ------------------------------------------------------------------------- */

/**
 * What each financial report is computed from.
 *
 * The brief: *"Define and document the calculation used by each report."* These strings are
 * returned by the API alongside the figures rather than living only in this document, so a
 * report cannot be displayed without its basis and a reader never has to trust a number
 * whose origin they cannot see.
 */
export const REPORT_DEFINITIONS: Record<string, { title: string; basis: string }> = {
  income: {
    title: 'Income',
    basis: 'Issued, non-void invoices for fulfilled orders, dated by invoice issue date. Excludes drafts, '
      + 'voids, enquiries and every quotation that was not fulfilled.',
  },
  expenses: {
    title: 'Expenses',
    basis: 'Recorded and approved expense entries, dated by expense date. Rejected and reversed entries are '
      + 'excluded but remain in the record.',
  },
  sales: {
    title: 'Sales',
    basis: 'Fulfilled orders, valued at the total frozen from the accepted quotation. A fulfilled order with '
      + 'no invoice is a sale but not revenue.',
  },
  outstanding: {
    title: 'Outstanding balances',
    basis: 'For each issued, non-void invoice: total minus the payments recorded against it. Calculated at read '
      + 'time; no balance is stored anywhere.',
  },
  payments: {
    title: 'Payments',
    basis: 'Recorded payment rows, dated by payment date. These are money received, and they are the only '
      + 'source of a collected figure.',
  },
  profit_and_loss: {
    title: 'Profit and loss',
    basis: 'Revenue from invoices, cost of sales from weighted-average supplier cost on the same sold lines, '
      + 'operating expenses from recorded entries. Gross profit is withheld unless every sold line has a cost basis.',
  },
  product_performance: {
    title: 'Product performance',
    basis: 'Per product: quantity and revenue from invoiced lines, cost where a supplier cost exists. Products '
      + 'with no cost basis are reported as such rather than at a 100 % margin.',
  },
  cost_trends: {
    title: 'Operating cost trends',
    basis: 'Monthly totals of recorded expenses by category. No forecast, no projection and no smoothing: each '
      + 'month is only what was recorded in it.',
  },
  period_comparison: {
    title: 'Period comparison',
    basis: 'Two adjacent periods of equal length, with the day count of each stated. A percentage change is '
      + 'omitted when the earlier period is zero.',
  },
};
