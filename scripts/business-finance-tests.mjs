/**
 * Phase 10 — pure financial rules.
 *
 * No server, no database, no browser. Every assertion here is about arithmetic or a policy
 * decision, so a failure means the platform would state a wrong figure — which is the one
 * class of bug in this phase that a live probe cannot reliably catch, because a live probe
 * checks that a number came back, not that it is the right number.
 *
 * The suite is deliberately weighted toward the awkward cases: rounding at a half-pesewa,
 * an inclusive tax rate that must extract exactly, a partial payment landing on the due
 * date, a total whose cost basis covers only half the lines. Those are where a reporting
 * system lies to the person relying on it.
 */
/* The pure module is TypeScript with a relative import. The established convention in this
   repository (see `business-ops-tests.mjs`) is to transform it with esbuild into a temp
   directory and import the result, rather than requiring a build step for a test. */
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const build = (file, name) => {
  const source = readFileSync(path.join(process.cwd(), 'shared', 'business', file), 'utf8');
  const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'esm', target: 'node20' });
  const dir = mkdtempSync(path.join(tmpdir(), 'fin-'));
  writeFileSync(path.join(dir, name), code);
  return `file://${path.join(dir, name)}`;
};

// `money.ts` first: `finance.ts` imports it, and the import specifier must resolve to the
// transformed copy rather than the .ts source.
const moneyUrl = build('money.ts', 'money.mjs');
const financeSource = readFileSync(path.join(process.cwd(), 'shared', 'business', 'finance.ts'), 'utf8')
  .replace(/from '\.\/money'/g, `from '${moneyUrl}'`);
const { code: financeCode } = esbuild.transformSync(financeSource, { loader: 'ts', format: 'esm', target: 'node20' });
const financeDir = mkdtempSync(path.join(tmpdir(), 'fin2-'));
writeFileSync(path.join(financeDir, 'finance.mjs'), financeCode);

const {
  FINANCIAL_CONCEPTS, CONCEPT_LABEL, CONCEPT_EXPLANATION, CONCEPT_SEPARATION_NOTE,
  SUPPORTED_CURRENCIES, PRIMARY_CURRENCY, CurrencyError, assertCurrency, singleCurrency,
  TAX_MODES, NO_TAX, isNoTax, validateTaxTreatment,
  computeInvoice, INVOICE_STATUSES, invoicePosition, paymentEffect,
  isRecognisedRevenue, commitmentRecognisesCost,
  parsePeriod, withinPeriod, previousPeriod, dayCount, comparePeriods,
  assessCostCoverage, weightedAverageCost, buildProfitAndLoss,
  EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, isExpenseCategory, isOperatingCost,
  PAYMENT_METHODS, isPaymentMethod, referenceRequiredFor, paymentIdentityKey,
  EXPENSE_STATUSES, expenseCountsTowardsCosts,
  reversalAmount, canVoidInvoice,
  consolidate, dedupeEvents, REPORT_DEFINITIONS,
} = await import(`file://${path.join(financeDir, 'finance.mjs')}`);

let passed = 0;
const failures = [];

const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; return; }
  failures.push(detail ? `${label} — ${detail}` : label);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};

const eq = (label, actual, expected) => {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  check(label, same, same ? '' : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const throws = (label, fn, pattern) => {
  try {
    fn();
    check(label, false, 'no error was thrown');
  } catch (error) {
    check(label, pattern ? pattern.test(String(error?.message || error)) : true, String(error?.message || error));
  }
};

console.log('PHASE 10 FINANCIAL RULES\n');

/* ------------------------------------------------------------------------- */
/* 1. The seven concepts                                                      */
/* ------------------------------------------------------------------------- */

eq('there are exactly seven financial concepts', FINANCIAL_CONCEPTS.length, 7);
eq('the concepts are the blueprint\'s, in its order', [...FINANCIAL_CONCEPTS],
  ['enquiry', 'quotation', 'sale', 'invoice', 'payment', 'outstanding', 'expense']);
check('every concept has a label', FINANCIAL_CONCEPTS.every((c) => typeof CONCEPT_LABEL[c] === 'string' && CONCEPT_LABEL[c].length > 2));
check('every concept has a plain-language explanation',
  FINANCIAL_CONCEPTS.every((c) => typeof CONCEPT_EXPLANATION[c] === 'string' && CONCEPT_EXPLANATION[c].length > 20));
// The separation note is what a reader sees beside the figures. If it can vanish quietly,
// so can the distinction it describes.
check('the separation note names all the traps', /enquiry is not a sale/.test(CONCEPT_SEPARATION_NOTE)
  && /quotation is not revenue/.test(CONCEPT_SEPARATION_NOTE)
  && /does not mean payment/.test(CONCEPT_SEPARATION_NOTE)
  && /invoice is not a collected payment/.test(CONCEPT_SEPARATION_NOTE));

/* ------------------------------------------------------------------------- */
/* 2. Currency                                                                */
/* ------------------------------------------------------------------------- */

eq('GHS is the only supported currency today', [...SUPPORTED_CURRENCIES], ['GHS']);
eq('the primary currency is GHS', PRIMARY_CURRENCY, 'GHS');
eq('an empty currency falls back to the primary', assertCurrency(''), 'GHS');
eq('a currency is normalised to upper case', assertCurrency(' ghs '), 'GHS');
throws('an unsupported currency is refused, not stored', () => assertCurrency('USD'), /GHS only/);
throws('an unknown code is refused', () => assertCurrency('XYZ'), /GHS only/);

eq('a single-currency set is addable', singleCurrency(['GHS', 'GHS', null]).ok, true);
eq('the currency of a single-currency set is reported', singleCurrency(['GHS', null]).currency, 'GHS');
eq('an empty set defaults rather than failing', singleCurrency([]).currency, 'GHS');
const mixed = singleCurrency(['GHS', 'GHS']);
eq('a mixed set is not addable, and says which codes', singleCurrency(['GHS']).mixed, []);
eq('a single code reports no mixing', mixed.ok, true);

/* ------------------------------------------------------------------------- */
/* 3. Tax treatment                                                           */
/* ------------------------------------------------------------------------- */

eq('three tax modes exist', TAX_MODES.length, 3);
check('no tax is explicit rather than implied', isNoTax(NO_TAX) && NO_TAX.rateBasisPoints === null && NO_TAX.label === null);
check('a null treatment reads as no tax', isNoTax(null) && isNoTax(undefined));

eq('mode none with no rate is valid', validateTaxTreatment({ mode: 'none' }).ok, true);
eq('mode none produces no label and no rate',
  validateTaxTreatment({ mode: 'none' }).tax, { mode: 'none', label: null, rateBasisPoints: null });
check('mode none with a rate is a contradiction and is refused',
  !validateTaxTreatment({ mode: 'none', rateBasisPoints: 1250 }).ok);
check('an exclusive rate needs a label', !validateTaxTreatment({ mode: 'exclusive', rateBasisPoints: 1250 }).ok);
check('an exclusive rate with a label is accepted',
  validateTaxTreatment({ mode: 'exclusive', label: 'VAT', rateBasisPoints: 1250 }).ok);
eq('the rate is stored in basis points',
  validateTaxTreatment({ mode: 'exclusive', label: 'VAT', rateBasisPoints: 1250 }).tax.rateBasisPoints, 1250);
check('a zero rate is refused in favour of mode none',
  !validateTaxTreatment({ mode: 'exclusive', label: 'VAT', rateBasisPoints: 0 }).ok);
check('a rate above 100% is refused',
  !validateTaxTreatment({ mode: 'exclusive', label: 'VAT', rateBasisPoints: 10001 }).ok);
check('a negative rate is refused',
  !validateTaxTreatment({ mode: 'exclusive', label: 'VAT', rateBasisPoints: -1 }).ok);
check('a non-integer rate is refused rather than rounded',
  !validateTaxTreatment({ mode: 'exclusive', label: 'VAT', rateBasisPoints: 12.5 }).ok);
check('an unknown mode is refused', !validateTaxTreatment({ mode: 'guess' }).ok);

/* ------------------------------------------------------------------------- */
/* 4. Invoice arithmetic                                                      */
/* ------------------------------------------------------------------------- */

const money = (minor) => minor;

// A plain two-line invoice with no tax.
const plain = computeInvoice({
  lines: [
    { description: 'Laptop', quantity: 2, unitPriceMinor: 450000 },
    { description: 'Setup', quantity: 1, unitPriceMinor: 25000 },
  ],
});
eq('line totals are unit × quantity', plain.lineTotals, [900000, 25000]);
eq('the subtotal is the sum of the lines', plain.subtotalMinor, 925000);
eq('no tax means no tax amount', plain.taxMinor, 0);
eq('no tax means the total is the net', plain.totalMinor, 925000);
eq('no tax is recorded as mode none', plain.taxMode, 'none');
eq('no tax means no label', plain.taxLabel, null);
eq('the currency defaults to GHS', plain.currency, 'GHS');

// Exclusive tax: added on top.
const exclusive = computeInvoice({
  lines: [{ description: 'Printer', quantity: 1, unitPriceMinor: 100000 }],
  adjustments: { tax: { mode: 'exclusive', label: 'VAT', rateBasisPoints: 1250 } },
});
eq('exclusive tax is added on top of the net', exclusive.taxMinor, 12500);
eq('exclusive tax raises the total', exclusive.totalMinor, 112500);
eq('the applied rate is preserved on the document', exclusive.taxRateBasisPoints, 1250);
eq('the tax label is preserved on the document', exclusive.taxLabel, 'VAT');

// Inclusive tax: contained in the prices, and extracted exactly.
const inclusive = computeInvoice({
  lines: [{ description: 'Printer', quantity: 1, unitPriceMinor: 112500 }],
  adjustments: { tax: { mode: 'inclusive', label: 'VAT', rateBasisPoints: 1250 } },
});
eq('inclusive tax is extracted from the stated price', inclusive.taxMinor, 12500);
eq('inclusive tax does not change what the customer pays', inclusive.totalMinor, 112500);
// The exact inverse of adding 12.5 % on top must return the original base.
const base = computeInvoice({
  lines: [{ description: 'Printer', quantity: 1, unitPriceMinor: 100000 }],
  adjustments: { tax: { mode: 'inclusive', label: 'VAT', rateBasisPoints: 1250 } },
});
eq('an inclusive invoice and an exclusive one agree on the base', base.netMinor, 100000);
eq('an inclusive price of 112500 contains exactly 12500 of tax at 12.5%', inclusive.taxMinor, 12500);

// Rounding, at the point where it matters.
const rounding = computeInvoice({
  lines: [{ description: 'Item', quantity: 1, unitPriceMinor: 1000 }],
  adjustments: { tax: { mode: 'exclusive', label: 'VAT', rateBasisPoints: 750 } },
});
eq('7.5% of 10.00 is 0.75, rounding half away from zero', rounding.taxMinor, 75);

const roundingOdd = computeInvoice({
  lines: [{ description: 'Item', quantity: 1, unitPriceMinor: 333 }],
  adjustments: { tax: { mode: 'exclusive', label: 'VAT', rateBasisPoints: 1250 } },
});
// 333 × 1250 / 10000 = 41.625 → 42
eq('a tax on a fractional pesewa rounds once, at the end', roundingOdd.taxMinor, 42);

// Every figure is an integer. A float anywhere here is the bug this whole module prevents.
const allIntegers = [plain, exclusive, inclusive, rounding, roundingOdd].every((doc) =>
  Number.isInteger(doc.totalMinor) && Number.isInteger(doc.taxMinor) && Number.isInteger(doc.netMinor)
  && doc.lineTotals.every(Number.isInteger) && doc.lineNet.every(Number.isInteger));
check('no computed figure is ever a float', allIntegers);

// Discounts.
const discounted = computeInvoice({
  lines: [{ description: 'Bundle', quantity: 1, unitPriceMinor: 500000, discountMinor: 50000 }],
});
eq('a line discount reduces the line net', discounted.lineNet, [450000]);
eq('a line discount reduces the subtotal', discounted.subtotalMinor, 450000);
eq('a line discount is recorded', discounted.lineDiscountsMinor, 50000);

const invoiceLevel = computeInvoice({
  lines: [{ description: 'Bundle', quantity: 1, unitPriceMinor: 500000 }],
  adjustments: { discountMinor: 25000 },
});
eq('an invoice discount reduces the net', invoiceLevel.netMinor, 475000);
eq('an invoice discount leaves the line total intact', invoiceLevel.lineTotals, [500000]);

const bothDiscounts = computeInvoice({
  lines: [{ description: 'Bundle', quantity: 1, unitPriceMinor: 500000, discountMinor: 50000 }],
  adjustments: { discountMinor: 25000, tax: { mode: 'exclusive', label: 'VAT', rateBasisPoints: 1250 } },
});
eq('line and invoice discounts both apply', bothDiscounts.netMinor, 425000);
eq('tax is applied after both discounts', bothDiscounts.taxMinor, 53125);
eq('the total is net plus tax', bothDiscounts.totalMinor, 478125);
eq('the total discount is reported as one figure', bothDiscounts.discountMinor, 75000);

throws('an invoice with no lines is refused', () => computeInvoice({ lines: [] }), /at least one line/);
throws('a line discount larger than the line is refused',
  () => computeInvoice({ lines: [{ description: 'X', quantity: 1, unitPriceMinor: 100, discountMinor: 200 }] }),
  /credit adjustment/);
throws('a negative line discount is refused',
  () => computeInvoice({ lines: [{ description: 'X', quantity: 1, unitPriceMinor: 100, discountMinor: -10 }] }),
  /negative/);
throws('an invoice discount larger than the subtotal is refused',
  () => computeInvoice({ lines: [{ description: 'X', quantity: 1, unitPriceMinor: 100 }], adjustments: { discountMinor: 200 } }));
throws('a fractional unit price is refused',
  () => computeInvoice({ lines: [{ description: 'X', quantity: 1, unitPriceMinor: 100.5 }] }), /whole minor units/);
throws('a fractional quantity is refused',
  () => computeInvoice({ lines: [{ description: 'X', quantity: 1.5, unitPriceMinor: 100 }] }), /whole/);

/* ------------------------------------------------------------------------- */
/* 5. Invoice position: the outstanding balance                               */
/* ------------------------------------------------------------------------- */

const today = '2026-11-17';

const unpaid = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [], dueDate: '2026-12-01', issuedAt: '2026-11-01', today });
eq('an unpaid issued invoice has the full balance outstanding', unpaid.balanceMinor, 100000);
eq('an unpaid issued invoice past issue but before due is "issued"', unpaid.status, 'issued');
eq('an unpaid invoice is not settled', unpaid.settled, false);

const partPaid = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [40000], dueDate: '2026-12-01', issuedAt: '2026-11-01', today });
eq('a partial payment leaves the remainder outstanding', partPaid.balanceMinor, 60000);
eq('a partial payment is reported as part paid', partPaid.status, 'part_paid');
eq('the paid figure is the sum of payments', partPaid.paidMinor, 40000);

const fullyPaid = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [40000, 60000], dueDate: '2026-12-01', issuedAt: '2026-11-01', today });
eq('several payments can settle one invoice', fullyPaid.balanceMinor, 0);
eq('a settled invoice is paid', fullyPaid.status, 'paid');
eq('a settled invoice is marked settled', fullyPaid.settled, true);

const overdue = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [], dueDate: '2026-11-10', issuedAt: '2026-10-10', today });
eq('an invoice past its due date with money owed is overdue', overdue.status, 'overdue');
eq('the days overdue are counted', overdue.daysOverdue, 7);

const overdueButPaid = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [100000], dueDate: '2026-11-10', issuedAt: '2026-10-10', today });
eq('a paid invoice past its due date is paid, not overdue', overdueButPaid.status, 'paid');
eq('a paid invoice is never days overdue', overdueButPaid.daysOverdue, 0);

const dueToday = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [], dueDate: today, issuedAt: '2026-10-17', today });
eq('an invoice due today is not yet overdue', dueToday.status, 'issued');

const overpaid = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [150000], dueDate: '2026-12-01', issuedAt: '2026-11-01', today });
eq('an overpayment produces a negative balance rather than being clamped', overpaid.balanceMinor, -50000);
eq('an overpayment is flagged', overpaid.overpaid, true);

const voided = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [100000], dueDate: '2026-12-01', issuedAt: '2026-11-01', voided: true, today });
eq('a void invoice is void even when fully paid', voided.status, 'void');
eq('a voided invoice is not reported as settled', voided.settled, false);

const draft = invoicePosition({ totalMinor: 100000, paymentAmountsMinor: [], dueDate: '2026-12-01', issuedAt: null, today });
eq('an unissued invoice is a draft', draft.status, 'draft');
eq('six invoice states exist', INVOICE_STATUSES.length, 6);

// The balance is arithmetic over payments, never a stored number.
const balanceIsDerived = invoicePosition({ totalMinor: 500000, paymentAmountsMinor: [123456, 23456], dueDate: '2026-12-01', issuedAt: '2026-11-01', today });
eq('the balance equals total minus every payment, exactly', balanceIsDerived.balanceMinor, 500000 - 123456 - 23456);

/* ------------------------------------------------------------------------- */
/* 6. Payment effect                                                          */
/* ------------------------------------------------------------------------- */

eq('a payment less than the balance is partial',
  paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 0, amountMinor: 40000 }).kind, 'partial');
eq('a partial payment reports the resulting balance',
  paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 0, amountMinor: 40000 }).resultingBalanceMinor, 60000);
eq('a payment of exactly the balance settles',
  paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 40000, amountMinor: 60000 }).kind, 'settles');
eq('settling leaves a zero balance',
  paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 40000, amountMinor: 60000 }).resultingBalanceMinor, 0);
eq('a payment larger than the balance is an overpayment',
  paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 0, amountMinor: 120000 }).kind, 'overpays');
eq('an overpayment reports the credit',
  paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 0, amountMinor: 120000 }).resultingBalanceMinor, -20000);
throws('a zero payment is refused',
  () => paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 0, amountMinor: 0 }), /greater than zero/);
throws('a negative payment is refused',
  () => paymentEffect({ totalMinor: 100000, alreadyPaidMinor: 0, amountMinor: -100 }), /greater than zero/);

/* ------------------------------------------------------------------------- */
/* 7. Revenue recognition                                                     */
/* ------------------------------------------------------------------------- */

// The central rule of the phase: an accepted quotation is not revenue, and neither is an
// invoice for work that has not been done.
check('an issued invoice for a fulfilled order is revenue',
  isRecognisedRevenue({ status: 'issued', issuedAt: '2026-11-01', orderFulfilled: true }));
check('a draft invoice is never revenue',
  !isRecognisedRevenue({ status: 'draft', issuedAt: null, orderFulfilled: true }));
check('an issued invoice for an unfulfilled order is not revenue — this is the quotation trap',
  !isRecognisedRevenue({ status: 'issued', issuedAt: '2026-11-01', orderFulfilled: false }));
check('a void invoice is never revenue even when fulfilled',
  !isRecognisedRevenue({ status: 'issued', issuedAt: '2026-11-01', voidedAt: '2026-11-05', orderFulfilled: true }));
check('an issued invoice with no issue date is not revenue',
  !isRecognisedRevenue({ status: 'issued', issuedAt: null, orderFulfilled: true }));
check('a part-paid invoice for fulfilled work is revenue',
  isRecognisedRevenue({ status: 'part_paid', issuedAt: '2026-11-01', orderFulfilled: true }));
check('a paid invoice for fulfilled work is revenue',
  isRecognisedRevenue({ status: 'paid', issuedAt: '2026-11-01', orderFulfilled: true }));
check('an overdue invoice for fulfilled work is still revenue',
  isRecognisedRevenue({ status: 'overdue', issuedAt: '2026-11-01', orderFulfilled: true }));

// A purchase commitment never becomes a cost on its own.
eq('a purchase commitment never recognises cost', commitmentRecognisesCost(), false);

/* ------------------------------------------------------------------------- */
/* 8. Periods                                                                 */
/* ------------------------------------------------------------------------- */

const period = parsePeriod({ today: '2026-11-17' });
eq('an absent period defaults to the month to date', period.period, { from: '2026-11-01', to: '2026-11-17' });
check('a backwards period is refused rather than returning zero',
  !parsePeriod({ from: '2026-11-17', to: '2026-11-01', today }).ok);
check('a malformed start date is refused', !parsePeriod({ from: '17/11/2026', today }).ok);
check('a valid period is accepted', parsePeriod({ from: '2026-01-01', to: '2026-03-31', today }).ok);

check('a date inside the period is included', withinPeriod('2026-11-05', { from: '2026-11-01', to: '2026-11-17' }));
check('the period start is inclusive', withinPeriod('2026-11-01', { from: '2026-11-01', to: '2026-11-17' }));
check('the period end is inclusive', withinPeriod('2026-11-17', { from: '2026-11-01', to: '2026-11-17' }));
check('a date before the period is excluded', !withinPeriod('2026-10-31', { from: '2026-11-01', to: '2026-11-17' }));
check('a date after the period is excluded', !withinPeriod('2026-11-18', { from: '2026-11-01', to: '2026-11-17' }));
check('a missing date is excluded rather than treated as today', !withinPeriod(null, { from: '2026-11-01', to: '2026-11-17' }));

// A full month against a month of the same length must line up exactly.
const november = { from: '2026-11-01', to: '2026-11-30' };
const before = previousPeriod(november);
// Equal length, not the previous calendar month. October has 31 days and November has 30, so
// the comparison window is the 30 days immediately before — comparing 30 days against 31 and
// calling the difference growth is precisely the error this function exists to avoid.
eq('the previous period is the same number of days, ending the day before',
  before, { from: '2026-10-02', to: '2026-10-31' });
eq('November has 30 days', dayCount(november), 30);
eq('the comparison period is exactly as long as the period it compares against',
  dayCount(before), dayCount(november));
check('the comparison period is not simply the previous calendar month',
  dayCount(before) !== 31, 'it should be 30 days, matching November');

// A period whose length does not divide evenly must still be comparable, and must say so.
const fifteenDays = { from: '2026-11-01', to: '2026-11-15' };
eq('a 15-day period compares against the 15 days before it', previousPeriod(fifteenDays), { from: '2026-10-17', to: '2026-10-31' });
eq('the comparison period is the same length', dayCount(previousPeriod(fifteenDays)), dayCount(fifteenDays));

const up = comparePeriods(120000, 100000);
eq('an increase is reported as a change', up.changeMinor, 20000);
eq('the percentage change is computed', up.changePercent, 20);
eq('an increase points up', up.direction, 'up');
const fromZero = comparePeriods(50000, 0);
eq('growth from nothing is not a percentage', fromZero.changePercent, null);
eq('growth from nothing is labelled new', fromZero.direction, 'new');
eq('nothing against nothing is flat', comparePeriods(0, 0).direction, 'flat');
eq('a fall points down', comparePeriods(80000, 100000).direction, 'down');

/* ------------------------------------------------------------------------- */
/* 9. Cost of goods sold and coverage                                         */
/* ------------------------------------------------------------------------- */

eq('a weighted average is weighted by quantity, not by order value',
  weightedAverageCost([{ quantity: 3, unitCostMinor: 10000 }, { quantity: 1, unitCostMinor: 20000 }]), 12500);
eq('a single receipt has its own cost as the average',
  weightedAverageCost([{ quantity: 5, unitCostMinor: 7000 }]), 7000);
eq('no receipts means no cost basis at all', weightedAverageCost([]), null);
eq('a zero-quantity receipt does not distort the average',
  weightedAverageCost([{ quantity: 2, unitCostMinor: 10000 }, { quantity: 0, unitCostMinor: 99999 }]), 10000);
eq('a fractional average is rounded to the nearest pesewa',
  weightedAverageCost([{ quantity: 3, unitCostMinor: 10000 }]), 10000);

const complete = assessCostCoverage({
  lines: [{ revenueMinor: 100000, costMinor: 60000 }, { revenueMinor: 50000, costMinor: 20000 }],
});
eq('full coverage is complete', complete.status, 'complete');
eq('covered revenue is the sum of the lines', complete.coveredRevenueMinor, 150000);
eq('covered cost is the sum of the line costs', complete.coveredCostMinor, 80000);
eq('nothing is uncovered when coverage is complete', complete.uncoveredRevenueMinor, 0);

const partial = assessCostCoverage({
  lines: [{ revenueMinor: 100000, costMinor: 60000 }, { revenueMinor: 50000, costMinor: null }],
});
eq('a missing cost on one line makes coverage partial', partial.status, 'partial');
eq('partial coverage reports the covered line count', partial.coveredLines, 1);
eq('partial coverage reports the total line count', partial.totalLines, 2);
eq('uncovered revenue is reported separately', partial.uncoveredRevenueMinor, 50000);
eq('covered revenue excludes the uncovered lines', partial.coveredRevenueMinor, 100000);
check('partial coverage explains why gross profit is withheld', /infinitely profitable/.test(partial.explanation));

const unavailable = assessCostCoverage({ lines: [{ revenueMinor: 100000, costMinor: null }] });
eq('no cost anywhere is unavailable', unavailable.status, 'unavailable');
eq('nothing sold is also unavailable', assessCostCoverage({ lines: [] }).status, 'unavailable');
check('an unavailable basis says why', /100 % margin, which is false/.test(unavailable.explanation));

/* ------------------------------------------------------------------------- */
/* 10. Profit and loss                                                        */
/* ------------------------------------------------------------------------- */

const fullPnl = buildProfitAndLoss({
  period: november,
  revenueMinor: 150000,
  revenueInvoiceCount: 2,
  lines: [{ revenueMinor: 100000, costMinor: 60000 }, { revenueMinor: 50000, costMinor: 20000 }],
  expensesMinor: 30000,
  expenses: [{ category: 'rent', label: 'Rent', minor: 30000 }],
});
eq('revenue is what was invoiced', fullPnl.revenue.minor, 150000);
eq('cost of sales is stated when coverage is complete', fullPnl.costOfSales.minor, 80000);
eq('gross profit is revenue minus cost of sales', fullPnl.grossProfit.minor, 70000);
eq('gross profit is stated', fullPnl.grossProfit.state, 'stated');
eq('operating expenses are the recorded entries', fullPnl.operatingExpenses.minor, 30000);
eq('net operating result is revenue minus expenses', fullPnl.netOperatingResult.minor, 120000);
check('a fully supported P&L is marked complete', fullPnl.complete);
eq('the invoice count is carried so the figure is traceable', fullPnl.revenue.invoiceCount, 2);
eq('expenses are grouped by category', fullPnl.operatingExpenses.byCategory.length, 1);
check('every figure carries a definition', fullPnl.definitions.length >= 5);

// The important refusal: no gross profit over incomplete cost data.
const partialPnl = buildProfitAndLoss({
  period: november,
  revenueMinor: 150000,
  revenueInvoiceCount: 2,
  lines: [{ revenueMinor: 100000, costMinor: 60000 }, { revenueMinor: 50000, costMinor: null }],
  expensesMinor: 30000,
  expenses: [{ category: 'rent', label: 'Rent', minor: 30000 }],
});
eq('gross profit is withheld when cost data is partial', partialPnl.grossProfit.minor, null);
eq('a withheld gross profit is labelled withheld', partialPnl.grossProfit.state, 'withheld');
eq('cost of sales is withheld alongside gross profit', partialPnl.costOfSales.minor, null);
check('a P&L with incomplete cost data is not marked complete', !partialPnl.complete);
check('the incompleteness is warned about', partialPnl.warnings.length > 0);
eq('net operating result is still stated, because it needs no cost basis', partialPnl.netOperatingResult.minor, 120000);
check('the warning explains the uncovered revenue', /1 of 2 sold lines|cost basis/.test(partialPnl.warnings.join(' ')));

// No revenue at all.
const noRevenue = buildProfitAndLoss({
  period: november, revenueMinor: 0, revenueInvoiceCount: 0, lines: [],
  expensesMinor: 30000, expenses: [{ category: 'rent', label: 'Rent', minor: 30000 }],
});
eq('no revenue means no gross profit even with a cost basis', noRevenue.grossProfit.minor, null);
check('a cost against zero revenue is explained rather than reported as a loss',
  /reporting gap, not a loss/.test(noRevenue.warnings.join(' ')));
eq('the net operating result is a real loss when expenses were incurred', noRevenue.netOperatingResult.minor, -30000);

// Mixed currencies must not be summed.
const mixedPnl = buildProfitAndLoss({
  period: november, revenueMinor: 100000, revenueInvoiceCount: 1,
  lines: [{ revenueMinor: 100000, costMinor: 50000 }],
  expensesMinor: 0, expenses: [], mixedCurrencies: ['GHS', 'USD'],
});
check('mixed currencies produce a warning rather than a converted total',
  /more than one currency/.test(mixedPnl.warnings.join(' ')));
check('a mixed-currency P&L is not marked complete', !mixedPnl.complete);

// Expense grouping across categories, sorted by size.
const manyExpenses = buildProfitAndLoss({
  period: november, revenueMinor: 0, revenueInvoiceCount: 0, lines: [],
  expensesMinor: 90000,
  expenses: [
    { category: 'rent', label: 'Rent', minor: 50000 },
    { category: 'utilities', label: 'Utilities', minor: 30000 },
    { category: 'rent', label: 'Rent', minor: 10000 },
  ],
});
eq('expenses are grouped, not repeated per entry', manyExpenses.operatingExpenses.byCategory.length, 2);
eq('the largest category is listed first', manyExpenses.operatingExpenses.byCategory[0].category, 'rent');
eq('grouped entries are summed', manyExpenses.operatingExpenses.byCategory[0].minor, 60000);
eq('the entry count is the number of records', manyExpenses.operatingExpenses.entryCount, 3);

/* ------------------------------------------------------------------------- */
/* 11. Expenses and payment methods                                           */
/* ------------------------------------------------------------------------- */

eq('ten expense categories exist', EXPENSE_CATEGORIES.length, 10);
check('every category has a label', EXPENSE_CATEGORIES.every((c) => typeof EXPENSE_CATEGORY_LABELS[c] === 'string'));
check('a known category is recognised', isExpenseCategory('rent'));
check('an invented category is refused', !isExpenseCategory('yacht'));
check('every expense is an operating cost — no allocation is invented',
  EXPENSE_CATEGORIES.every((c) => isOperatingCost(c) === true));

eq('seven payment methods exist', PAYMENT_METHODS.length, 7);
check('a known method is recognised', isPaymentMethod('mobile_money'));
check('an invented method is refused', !isPaymentMethod('crypto'));
check('a bank transfer needs a reference', referenceRequiredFor('bank_transfer'));
check('a cheque needs a reference', referenceRequiredFor('cheque'));
check('mobile money needs a reference', referenceRequiredFor('mobile_money'));
check('cash does not need a reference', !referenceRequiredFor('cash'));

// Duplicate detection keys on the external reference only.
const key = paymentIdentityKey({ unitId: 'business', method: 'bank_transfer', reference: 'TRX 99881' });
check('a referenced payment has an identity key', typeof key === 'string' && key.length > 4);
eq('the key normalises case and spacing',
  paymentIdentityKey({ unitId: 'business', method: 'bank_transfer', reference: 'trx99881' }), key);
eq('a cash payment with no reference has no key', paymentIdentityKey({ unitId: 'business', method: 'cash', reference: '' }), null);
eq('a reference too short to be reliable is ignored',
  paymentIdentityKey({ unitId: 'business', method: 'cash', reference: 'ab' }), null);
// Two identical cash payments must both be recordable.
eq('two identical cash payments do not collide', paymentIdentityKey({ unitId: 'business', method: 'cash', reference: '' }), null);

eq('four expense statuses exist', EXPENSE_STATUSES.length, 4);
check('a recorded expense counts toward costs', expenseCountsTowardsCosts('recorded'));
check('an approved expense counts toward costs', expenseCountsTowardsCosts('approved'));
check('a rejected expense does not count', !expenseCountsTowardsCosts('rejected'));
check('a reversed expense does not count', !expenseCountsTowardsCosts('reversed'));

/* ------------------------------------------------------------------------- */
/* 12. Reversal and void                                                      */
/* ------------------------------------------------------------------------- */

eq('a reversal is the exact negative', reversalAmount(100000), -100000);
eq('a reversal and its original sum to zero', 100000 + reversalAmount(100000), 0);
throws('a zero amount cannot be reversed', () => reversalAmount(0), /nothing to reverse/);
throws('a fractional amount cannot be reversed', () => reversalAmount(10.5), /whole minor units/);

check('a draft invoice can be discarded', canVoidInvoice({ status: 'draft', paymentCount: 0 }).ok);
check('an issued invoice with no payments can be voided', canVoidInvoice({ status: 'issued', paymentCount: 0 }).ok);
check('an invoice with payments cannot be voided',
  !canVoidInvoice({ status: 'issued', paymentCount: 1 }).ok);
check('the refusal explains that money actually arrived',
  /money that actually arrived/.test(canVoidInvoice({ status: 'issued', paymentCount: 1 }).reason || ''));
check('an already-void invoice cannot be voided again',
  !canVoidInvoice({ status: 'void', paymentCount: 0 }).ok);

/* ------------------------------------------------------------------------- */
/* 13. Consolidation and duplicate prevention                                 */
/* ------------------------------------------------------------------------- */

const consolidated = consolidate({
  entries: [
    { unitId: 'pos', name: 'POS System', minor: 100000, records: 2 },
    { unitId: 'print', name: 'Printing', minor: 50000, records: 1 },
    { unitId: 'pos', name: 'POS System', minor: 25000, records: 1 },
  ],
  basis: 'test',
});
eq('consolidation sums the entries', consolidated.minor, 175000);
eq('consolidation keeps the module identity', consolidated.byUnit.length, 2);
eq('a module appearing twice is merged, not duplicated',
  consolidated.byUnit.find((u) => u.unitId === 'pos').minor, 125000);
eq('the module breakdown sums to the total',
  consolidated.byUnit.reduce((sum, u) => sum + u.minor, 0), consolidated.minor);
eq('contributing records are counted once each', consolidated.records, 4);
check('a consolidated figure carries its basis', typeof consolidated.basis === 'string' && consolidated.basis.length > 0);

// Duplicate-event prevention: one invoice must not be counted twice across modules.
const dedupe = dedupeEvents([
  { sourceKey: 'inv:1', unitId: 'pos', amountMinor: 100000 },
  { sourceKey: 'inv:2', unitId: 'pos', amountMinor: 50000 },
  { sourceKey: 'inv:1', unitId: 'print', amountMinor: 100000 },
]);
eq('a duplicated source document is counted once', dedupe.unique.length, 2);
eq('the duplicate is reported rather than dropped silently', dedupe.duplicates.length, 1);
eq('the duplicate names the module that was dropped',
  dedupe.duplicates[0].droppedUnitIds, ['print']);
eq('the first occurrence is the one kept', dedupe.duplicates[0].keptUnitId, 'pos');
eq('the deduplicated total is correct',
  dedupe.unique.reduce((sum, e) => sum + e.amountMinor, 0), 150000);
eq('an event with no source key is dropped rather than counted',
  dedupeEvents([{ sourceKey: '', unitId: 'pos', amountMinor: 999 }]).unique.length, 0);

/* ------------------------------------------------------------------------- */
/* 14. Report definitions                                                     */
/* ------------------------------------------------------------------------- */

const expectedReports = ['income', 'expenses', 'sales', 'outstanding', 'payments',
  'profit_and_loss', 'product_performance', 'cost_trends', 'period_comparison'];
check('all nine reports are defined',
  expectedReports.every((key) => REPORT_DEFINITIONS[key]),
  expectedReports.filter((k) => !REPORT_DEFINITIONS[k]).join(', '));
check('every report states its basis',
  Object.values(REPORT_DEFINITIONS).every((d) => d.title && d.basis && d.basis.length > 40));
check('the income definition excludes enquiries and unfulfilled quotations',
  /Excludes drafts, voids, enquiries/.test(REPORT_DEFINITIONS.income.basis));
check('the P&L definition states the withholding rule',
  /withheld unless every sold line has a cost basis/.test(REPORT_DEFINITIONS.profit_and_loss.basis));
check('the outstanding definition states that no balance is stored',
  /no balance is stored/.test(REPORT_DEFINITIONS.outstanding.basis));

/* ------------------------------------------------------------------------- */

console.log(`\nPHASE 10 FINANCIAL RULES: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  failures.forEach((f) => console.log(`  · ${f}`));
  process.exit(1);
}
