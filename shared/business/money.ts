/**
 * CodeRx Business Solutions — money arithmetic.
 *
 * One rule, and everything else in this file follows from it:
 *
 *   **Money is integer minor units (pesewas) plus a currency code. Never a float,
 *   never a formatted string, never a percentage of an amount unless that
 *   percentage is itself an integer.**
 *
 * `MASTER_BLUEPRINT.md` §8.3 and `SYSTEM_ARCHITECTURE.md` §1.5 both say it, and the
 * reason is not pedantry: `0.1 + 0.2 !== 0.3` in binary floating point, so a
 * quotation built by accumulating floats can be wrong by a pesewa in a way nobody
 * notices until a customer disputes a total. A quotation is a legal-ish document;
 * drift in money is a dispute.
 *
 * This module is pure: no database, no DOM, no dependency. That is deliberate — it
 * is the single most valuable unit-test target in the phase, because a wrong
 * rounding rule here silently misprices every document in the system.
 *
 * What is deliberately NOT here:
 *   · no tax rate. A rate is configuration, and an invented default is a lie.
 *     `applyTax` takes a rate and does nothing when the rate is absent.
 *   · no formatting for display inside the arithmetic. `formatMoney` exists, but
 *     it returns a string and is only ever used at the boundary.
 */

/** Minor units per major unit. GHS has 100 pesewas per cedi. */
export const MINOR_UNITS_PER_UNIT = 100;

/**
 * Basis points (1/100 of a percent). Using basis points means a 12.5% rate is the
 * integer 1250 rather than the float 0.125, so a rate can be stored in an integer
 * column and compared exactly.
 */
export const BASIS_POINTS_PER_PERCENT = 100;

export type Currency = string;

export interface Money {
  /** Integer minor units. Negative only where an adjustment is genuinely negative. */
  minor: number;
  currency: Currency;
}

export class MoneyError extends Error {}

/* ------------------------------------------------------------------------- */
/* Guards                                                                     */
/* ------------------------------------------------------------------------- */

/**
 * Every amount that enters an authoritative calculation passes through here.
 *
 * `Number.isInteger` is the real check: `Number.isFinite(1.5)` is true, and a
 * half-pesewa is exactly the bug this module exists to prevent. Anything
 * non-integer is rejected rather than rounded, because rounding a value that was
 * *already* wrong hides the mistake at its source.
 */
export const assertMinor = (value: unknown, label = 'amount'): number => {
  const amount = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new MoneyError(`${label} must be a finite number of minor units`);
  }
  if (!Number.isInteger(amount)) {
    throw new MoneyError(`${label} must be whole minor units, received ${amount}`);
  }
  if (!Number.isSafeInteger(amount)) {
    throw new MoneyError(`${label} is outside the safe integer range`);
  }
  return amount;
};

/** A quantity on a line. Whole and non-negative: half a printer is not a thing. */
export const assertQuantity = (value: unknown, label = 'quantity'): number => {
  const quantity = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 0) {
    throw new MoneyError(`${label} must be a whole, non-negative number`);
  }
  if (quantity > 100_000) {
    throw new MoneyError(`${label} is implausibly large`);
  }
  return quantity;
};

/** Basis points: integer, 0…10000 (0 %…100 %). */
export const assertBasisPoints = (value: unknown, label = 'rate'): number => {
  const rate = assertMinor(value, label);
  if (rate < 0) throw new MoneyError(`${label} cannot be negative`);
  if (rate > 10_000) throw new MoneyError(`${label} cannot exceed 100%`);
  return rate;
};

/* ------------------------------------------------------------------------- */
/* Arithmetic                                                                 */
/* ------------------------------------------------------------------------- */

/**
 * A line total: unit price × quantity, in integers.
 *
 * Multiplication of two integers is exact in JavaScript up to 2^53, and
 * `assertMinor`/`assertQuantity` have already bounded both operands, so this cannot
 * drift. It still checks the result, because a future caller could pass a larger
 * bound and the failure mode (a silently rounded total) is unacceptable.
 */
export const lineTotal = (unitPriceMinor: unknown, quantity: unknown): number => {
  const unit = assertMinor(unitPriceMinor, 'unit price');
  const qty = assertQuantity(quantity, 'quantity');
  const total = unit * qty;
  if (!Number.isSafeInteger(total)) throw new MoneyError('line total is outside the safe integer range');
  return total;
};

/**
 * `amount × rate` in basis points, rounded half away from zero.
 *
 * Rounding must be defined, not incidental. `Math.round` is the widely expected
 * convention (and `.5` rounds up for positive amounts), so a discount of 7.5 % on
 * GH₵ 1.00 gives 8 pesewas rather than 7 — one rule, applied identically on client
 * and server, so the two can never disagree.
 */
export const applyBasisPoints = (amountMinor: unknown, basisPoints: unknown): number => {
  const amount = assertMinor(amountMinor, 'amount');
  const rate = assertBasisPoints(basisPoints);
  return Math.round((amount * rate) / 10_000);
};

/* ------------------------------------------------------------------------- */
/* The quotation calculation                                                  */
/* ------------------------------------------------------------------------- */

export interface QuotationLineInput {
  /** Free-text description as it will appear on the document. */
  description: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface QuotationAdjustments {
  /** A discount on the lines subtotal. Rate is basis points of the subtotal. */
  discountBasisPoints?: number;
  /** A fixed discount in minor units. */
  discountMinor?: number;
  deliveryMinor?: number;
  installationMinor?: number;
  /**
   * Tax treatment. `rateBasisPoints` is configuration — there is no default, and
   * an absent rate means no tax line at all rather than a guessed 0 % or a guessed
   * 15 %.
   */
  tax?: {
    label: string;
    rateBasisPoints: number;
    /** `exclusive`: added on top. `inclusive`: already inside the prices. */
    mode: 'exclusive' | 'inclusive';
  };
}

export interface ComputedQuotation {
  currency: Currency;
  /** Sum of line totals. */
  subtotalMinor: number;
  discountMinor: number;
  /** Subtotal after discount. The base tax is applied to. */
  netMinor: number;
  deliveryMinor: number;
  installationMinor: number;
  /** Zero when no tax is configured. */
  taxMinor: number;
  taxLabel: string | null;
  taxRateBasisPoints: number | null;
  taxMode: 'exclusive' | 'inclusive' | null;
  /** What the customer pays. */
  totalMinor: number;
  lineTotals: number[];
}

/**
 * The one authoritative quotation calculation.
 *
 * The server calls this to produce every total it stores or displays. The client
 * never computes a total at all — it renders what it was given — so this function
 * is the only place a total is decided.
 *
 * Order of operations, fixed so a document is reproducible:
 *
 *   1. subtotal   = Σ (unit × qty)
 *   2. discount   = fixed, or a rate of the subtotal (both, if both given — a
 *                   fixed discount then a rate is ambiguous, so it is refused)
 *   3. net        = subtotal − discount
 *   4. taxable    = net + delivery + installation
 *   5. tax        = taxable × rate  (exclusive)  ── or extracted from it (inclusive)
 *   6. total      = taxable + tax  (exclusive)   ── or taxable (inclusive)
 *
 * Delivery and installation are taxable because they are part of what we supply.
 * That is a policy decision, and it is stated here rather than buried: if it is
 * ever wrong, this is the line to change.
 */
export const computeQuotation = (input: {
  lines: QuotationLineInput[];
  adjustments?: QuotationAdjustments;
  currency: Currency;
}): ComputedQuotation => {
  const adjustments = input.adjustments || {};
  const currency = input.currency || 'GHS';

  const lineTotals = (input.lines || []).map((line) => lineTotal(line.unitPriceMinor, line.quantity));
  const subtotalMinor = lineTotals.reduce((sum, total) => sum + total, 0);
  if (!Number.isSafeInteger(subtotalMinor)) throw new MoneyError('subtotal is outside the safe integer range');

  // ---- discount -----------------------------------------------------------
  const hasRate = adjustments.discountBasisPoints !== undefined && adjustments.discountBasisPoints !== null;
  const hasFixed = adjustments.discountMinor !== undefined && adjustments.discountMinor !== null;
  if (hasRate && hasFixed) {
    // Two discounts that could both apply is an ambiguity in the document, and a
    // document with two readings is a dispute waiting to happen.
    throw new MoneyError('A quotation takes either a percentage discount or a fixed discount, not both');
  }

  let discountMinor = 0;
  if (hasRate) {
    discountMinor = applyBasisPoints(subtotalMinor, adjustments.discountBasisPoints);
  } else if (hasFixed) {
    discountMinor = assertMinor(adjustments.discountMinor, 'discount');
    if (discountMinor < 0) throw new MoneyError('A discount cannot be negative');
  }
  if (discountMinor > subtotalMinor) {
    // A discount larger than the goods is not a discount; it is a purchase we are
    // making from the customer. Refused so a typo cannot invert the document.
    throw new MoneyError('A discount cannot exceed the goods subtotal');
  }

  const netMinor = subtotalMinor - discountMinor;

  // ---- charges ------------------------------------------------------------
  const deliveryMinor = adjustments.deliveryMinor === undefined || adjustments.deliveryMinor === null
    ? 0
    : assertMinor(adjustments.deliveryMinor, 'delivery charge');
  const installationMinor = adjustments.installationMinor === undefined || adjustments.installationMinor === null
    ? 0
    : assertMinor(adjustments.installationMinor, 'installation charge');
  if (deliveryMinor < 0) throw new MoneyError('A delivery charge cannot be negative');
  if (installationMinor < 0) throw new MoneyError('An installation charge cannot be negative');

  const taxableBaseMinor = netMinor + deliveryMinor + installationMinor;

  // ---- tax ----------------------------------------------------------------
  // Absent configuration means NO tax, and the document says nothing about tax.
  // It never means "assume a rate", and it never means "prices exclude tax".
  let taxMinor = 0;
  let taxLabel: string | null = null;
  let taxRateBasisPoints: number | null = null;
  let taxMode: 'exclusive' | 'inclusive' | null = null;

  if (adjustments.tax && adjustments.tax.label) {
    const rate = assertBasisPoints(adjustments.tax.rateBasisPoints, 'tax rate');
    if (rate > 0) {
      taxLabel = adjustments.tax.label;
      taxRateBasisPoints = rate;
      taxMode = adjustments.tax.mode === 'inclusive' ? 'inclusive' : 'exclusive';
      taxMinor = taxMode === 'inclusive'
        // Extracted, not added: the prices already contain the tax, so the document
        // shows the portion inside them. Rounded once, from the base.
        ? Math.round((taxableBaseMinor * rate) / (10_000 + rate))
        : applyBasisPoints(taxableBaseMinor, rate);
    }
  }

  const totalMinor = taxMode === 'inclusive' ? taxableBaseMinor : taxableBaseMinor + taxMinor;
  if (!Number.isSafeInteger(totalMinor)) throw new MoneyError('total is outside the safe integer range');

  return {
    currency,
    subtotalMinor,
    discountMinor,
    netMinor,
    deliveryMinor,
    installationMinor,
    taxMinor,
    taxLabel,
    taxRateBasisPoints,
    taxMode,
    totalMinor,
    lineTotals,
  };
};

/**
 * What is still owed on an invoice. A query, never a stored column.
 *
 * `MASTER_BLUEPRINT.md` §8.3: "invoice is never edited to match a payment; a
 * payment is recorded against an invoice." Part-payments are normal, so the balance
 * is the difference and it can be negative (an overpayment), which is a fact worth
 * surfacing rather than clamping to zero.
 */
export const invoiceBalance = (totalMinor: unknown, paymentAmounts: unknown[]): number => {
  const total = assertMinor(totalMinor, 'invoice total');
  const paid = (paymentAmounts || []).reduce<number>((sum, amount) => sum + assertMinor(amount, 'payment'), 0);
  return total - paid;
};

/* ------------------------------------------------------------------------- */
/* Formatting — the boundary only                                             */
/* ------------------------------------------------------------------------- */

/**
 * Render minor units for display.
 *
 * This is the only function that turns money into a string, and its output is
 * never parsed. The division formats in cedis; any other currency is rendered with
 * its own code rather than being silently treated as cedis.
 *
 * `en-GH` gives the grouping a Ghanaian reader expects. The cedi sign is U+20B5.
 */
export const formatMoney = (minorUnits: unknown, currency: Currency = 'GHS'): string => {
  const amount = assertMinor(minorUnits, 'amount');
  const negative = amount < 0;
  const absolute = Math.abs(amount);
  const whole = Math.trunc(absolute / MINOR_UNITS_PER_UNIT);
  const minor = absolute % MINOR_UNITS_PER_UNIT;
  const grouped = whole.toLocaleString('en-GH');
  const decimals = String(minor).padStart(2, '0');
  const symbol = currency === 'GHS' ? '\u20B5' : '';
  return `${negative ? '-' : ''}${symbol}${grouped}.${decimals}${symbol ? '' : ` ${currency}`}`.trim();
};

/** A rate for display: `1250 → "12.5%"`. */
export const formatBasisPoints = (basisPoints: unknown): string => {
  const rate = assertBasisPoints(basisPoints);
  const percent = rate / BASIS_POINTS_PER_PERCENT;
  const text = Number.isInteger(percent) ? String(percent) : percent.toFixed(2).replace(/0$/, '');
  return `${text}%`;
};

/* ------------------------------------------------------------------------- */
/* The client-total guard                                                     */
/* ------------------------------------------------------------------------- */

/**
 * Refuse a payload that carries its own totals.
 *
 * The brief: "Never trust client-supplied totals. Recalculate authoritative
 * amounts on the server." The strongest form of that is not to *ignore* a
 * client total but to **reject** it: a request that arrives with `totalMinor` means
 * some client believes it is authoritative, and that belief is the bug. Rejecting
 * makes it visible in development instead of silent in production.
 */
/**
 * The guard that stops a client asserting an amount.
 *
 * The distinction it draws, and the two mistakes made getting here, because the line
 * is genuinely subtle:
 *
 *   · **Results** are amounts the server can derive from other fields: `totalMinor`,
 *     `subtotalMinor`, `netMinor`, `taxMinor`, a line's `lineTotalMinor`. A client
 *     that sends one is either stale or trying to set the price, and either way it
 *     must be refused rather than silently ignored — an ignored total is a client
 *     that believes it is authoritative.
 *
 *   · **Inputs** are free-standing values a staff member typed into a form: a
 *     `unitPriceMinor`, a `deliveryMinor`, an `installationMinor`, a
 *     `discountMinor`, a `tax.rateBasisPoints`. The server cannot derive these from
 *     anything else — they *are* the source. Refusing them makes the builder
 *     unusable.
 *
 * Two earlier versions of this function got it wrong in opposite directions: the
 * first refused `tax` (killing every taxed quotation), the second refused
 * `discountMinor` (killing every discounted one). Both were caught by the end-to-end
 * probe, not by inspection, which is the argument for probing the whole flow.
 */
const RESULT_KEYS = [
  'total', 'totalMinor', 'total_minor',
  'subtotal', 'subtotalMinor', 'subtotal_minor',
  'taxMinor', 'tax_minor', 'taxAmount', 'tax_amount',
  'net', 'netMinor', 'net_minor',
  'lineTotal', 'lineTotalMinor', 'line_total_minor',
];

export const assertNoClientTotals = (payload: unknown, where = 'payload'): void => {
  if (!payload || typeof payload !== 'object') return;
  for (const key of RESULT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(payload, key)) {
      throw new MoneyError(`${where} must not include a client-supplied ${key}; totals are computed by the server`);
    }
  }
  const lines = (payload as { lines?: unknown }).lines;
  if (Array.isArray(lines)) {
    lines.forEach((line, index) => assertNoClientTotals(line, `${where}.lines[${index}]`));
  }
  // A tax *rate* is an input and is allowed; a tax *amount* nested inside the tax
  // object is still a result, and still refused. This is the one nested case that
  // matters, so it is checked explicitly rather than by recursion (which would
  // reject the legitimate `label` / `rateBasisPoints` / `mode`).
  const tax = (payload as { tax?: unknown }).tax;
  if (tax && typeof tax === 'object') {
    for (const key of ['amount', 'amountMinor', 'amount_minor', 'minor',
                       'taxMinor', 'tax_minor', 'totalMinor', 'total_minor']) {
      if (Object.prototype.hasOwnProperty.call(tax, key)) {
        throw new MoneyError(`${where}.tax must not include a client-supplied ${key}; the tax amount is computed by the server`);
      }
    }
  }
};
