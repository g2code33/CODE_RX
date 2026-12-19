#!/usr/bin/env node
/**
 * CodeRx Business Solutions — Phase 6 foundations: money, numbering, status, snapshot,
 * verification.
 *
 * Why these five modules get their own suite
 * ------------------------------------------
 * Every other phase's risk was "does the screen look right". This phase's risk is
 * that a number is wrong: a total off by a pesewa, two customers sharing a reference,
 * a historical request silently repriced, a status moved by someone who should not
 * have moved it, an OTP guessed. None of those are visible in a screenshot, and all of
 * them are permanent once a document has been sent to a customer.
 *
 * So the authoritative arithmetic and the security policy are pure modules, and this
 * suite tests them directly — a table of cases, no database, no browser, under a
 * second.
 *
 *   node scripts/business-quotation-tests.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0;
const failures = [];
const check = (name, condition, detail) => {
  if (condition) { passed += 1; return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};
const eq = (name, actual, expected) =>
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
const throws = (name, fn, matcher) => {
  try {
    fn();
    failures.push(`${name} — expected a refusal, nothing was refused`);
  } catch (error) {
    if (matcher && !matcher.test(String(error.message))) {
      failures.push(`${name} — refused with the wrong reason: ${error.message}`);
    } else passed += 1;
  }
};

const work = mkdtempSync(path.join(tmpdir(), 'crx-p6-'));

const load = async (relativePath) => {
  const source = readFileSync(path.join(process.cwd(), relativePath), 'utf8');
  const result = await esbuild.build({
    stdin: { contents: source, loader: 'ts', resolveDir: path.join(process.cwd(), path.dirname(relativePath)) },
    bundle: true, format: 'esm', write: false, platform: 'neutral',
  });
  const outfile = path.join(work, `${relativePath.replace(/[\/.]/g, '_')}.mjs`);
  writeFileSync(outfile, result.outputFiles[0].text, 'utf8');
  return import(`file://${outfile}`);
};

const money = await load('shared/business/money.ts');
const numbering = await load('shared/business/numbering.ts');
const statusModule = await load('shared/business/request-status.ts');
const snapshotModule = await load('shared/business/request-snapshot.ts');
const verification = await load('shared/business/verification.ts');

const {
  lineTotal, applyBasisPoints, computeQuotation, formatMoney, formatBasisPoints,
  invoiceBalance, assertNoClientTotals, assertMinor, MoneyError,
} = money;

// ===========================================================================
// 1. MONEY — integer arithmetic, no drift, defined rounding
// ===========================================================================

check('money starts as integer minor units', assertMinor(210000) === 210000);
throws('a fractional amount is refused, not rounded', () => assertMinor(2100.5), /whole minor units/);
throws('a float artefact is refused', () => assertMinor(0.1 + 0.2), /whole minor units/);
throws('NaN is refused', () => assertMinor(Number.NaN), /finite/);
throws('Infinity is refused', () => assertMinor(Number.POSITIVE_INFINITY), /finite/);

// The classic float failure, demonstrated to be absent.
eq('0.1 + 0.2 style drift cannot occur: 10 + 20 pesewas', lineTotal(10, 1) + lineTotal(20, 1), 30);
eq('unit price × quantity is exact', lineTotal(210000, 3), 630000);
eq('a large line stays exact', lineTotal(99999999, 100), 9999999900);
throws('a fractional quantity is refused', () => lineTotal(100, 2.5), /whole/);
throws('a negative quantity is refused', () => lineTotal(100, -1), /non-negative/);

// Rounding is defined, and defined once.
eq('7.5% of GH₵1.00 rounds to 8 pesewas, half away from zero', applyBasisPoints(100, 750), 8);
eq('12.5% of GH₵10.00 is 125 pesewas', applyBasisPoints(1000, 1250), 125);
eq('0 basis points is zero', applyBasisPoints(12345, 0), 0);
eq('100% is the whole amount', applyBasisPoints(12345, 10000), 12345);
throws('a rate above 100% is refused', () => applyBasisPoints(100, 10001), /cannot exceed/);
throws('a negative rate is refused', () => applyBasisPoints(100, -1), /cannot be negative/);

// ---- the quotation calculation -------------------------------------------
const THREE_LINES = [
  { description: 'Start Up Business A', quantity: 1, unitPriceMinor: 210000 },
  { description: 'POS terminal', quantity: 2, unitPriceMinor: 145000 },
  { description: 'Receipt printer', quantity: 1, unitPriceMinor: 89000 },
];

const plain = computeQuotation({ lines: THREE_LINES, currency: 'GHS' });
eq('subtotal is the sum of line totals', plain.subtotalMinor, 210000 + 290000 + 89000);
eq('line totals are reported per line', plain.lineTotals, [210000, 290000, 89000]);
eq('with no adjustments the total equals the subtotal', plain.totalMinor, plain.subtotalMinor);
eq('with no tax configured there is no tax line', plain.taxMinor, 0);
check('with no tax configured the label is null, not "VAT 0%"', plain.taxLabel === null);
check('with no tax configured the mode is null', plain.taxMode === null);

// The central prohibition: a tax rate is never assumed.
const noTaxRate = computeQuotation({
  lines: THREE_LINES,
  adjustments: { tax: { label: 'VAT', rateBasisPoints: 0, mode: 'exclusive' } },
  currency: 'GHS',
});
eq('a 0% configured rate produces no tax', noTaxRate.taxMinor, 0);
check('…and no tax label, because 0% is not a tax line', noTaxRate.taxLabel === null);

const exclusive = computeQuotation({
  lines: THREE_LINES,
  adjustments: { tax: { label: 'VAT', rateBasisPoints: 1500, mode: 'exclusive' } },
  currency: 'GHS',
});
eq('exclusive tax is 15% of the subtotal', exclusive.taxMinor, Math.round(589000 * 0.15));
eq('exclusive tax is added to the total', exclusive.totalMinor, 589000 + exclusive.taxMinor);
eq('the label is what was configured', exclusive.taxLabel, 'VAT');
eq('the mode is reported for the document', exclusive.taxMode, 'exclusive');

// Inclusive is extracted, not added — the classic double-charge bug.
const inclusive = computeQuotation({
  lines: [{ description: 'Item', quantity: 1, unitPriceMinor: 115000 }],
  adjustments: { tax: { label: 'VAT', rateBasisPoints: 1500, mode: 'inclusive' } },
  currency: 'GHS',
});
eq('inclusive tax is extracted from the price', inclusive.taxMinor, 15000);
eq('inclusive total equals the stated price, not price + tax', inclusive.totalMinor, 115000);
eq('inclusive tax plus net equals the total',
  inclusive.taxMinor + (inclusive.totalMinor - inclusive.taxMinor), inclusive.totalMinor);

// Discounts.
const percentDiscount = computeQuotation({
  lines: THREE_LINES,
  adjustments: { discountBasisPoints: 1000 },
  currency: 'GHS',
});
eq('a 10% discount is 10% of the goods', percentDiscount.discountMinor, 58900);
eq('the net is subtotal minus discount', percentDiscount.netMinor, 589000 - 58900);
eq('the total follows the net', percentDiscount.totalMinor, 530100);

const fixedDiscount = computeQuotation({
  lines: THREE_LINES,
  adjustments: { discountMinor: 50000 },
  currency: 'GHS',
});
eq('a fixed discount is applied as given', fixedDiscount.discountMinor, 50000);

throws('two kinds of discount at once are refused as ambiguous',
  () => computeQuotation({ lines: THREE_LINES, adjustments: { discountMinor: 100, discountBasisPoints: 500 } }),
  /not both/);
throws('a discount larger than the goods is refused',
  () => computeQuotation({ lines: THREE_LINES, adjustments: { discountMinor: 99999999 } }),
  /cannot exceed/);
throws('a negative discount is refused',
  () => computeQuotation({ lines: THREE_LINES, adjustments: { discountMinor: -100 } }),
  /cannot be negative/);

// Charges.
const charged = computeQuotation({
  lines: THREE_LINES,
  adjustments: { deliveryMinor: 15000, installationMinor: 40000 },
  currency: 'GHS',
});
eq('delivery and installation appear in the total',
  charged.totalMinor, 589000 + 15000 + 40000);
eq('they are reported separately for the document',
  [charged.deliveryMinor, charged.installationMinor], [15000, 40000]);

// Order of operations, pinned. Discount applies to goods, then charges, then tax.
const combined = computeQuotation({
  lines: THREE_LINES,
  adjustments: {
    discountBasisPoints: 1000,
    deliveryMinor: 15000,
    installationMinor: 40000,
    tax: { label: 'VAT', rateBasisPoints: 1500, mode: 'exclusive' },
  },
  currency: 'GHS',
});
const expectedTaxable = 589000 - 58900 + 15000 + 40000;
eq('tax is charged on the discounted net plus charges', combined.taxMinor, Math.round(expectedTaxable * 0.15));
eq('the total is taxable plus tax', combined.totalMinor, expectedTaxable + combined.taxMinor);
check('every reported figure is an integer',
  [combined.subtotalMinor, combined.discountMinor, combined.netMinor, combined.taxMinor,
   combined.deliveryMinor, combined.installationMinor, combined.totalMinor].every(Number.isInteger));

// An empty quotation is legal and is honestly zero.
const empty = computeQuotation({ lines: [], currency: 'GHS' });
eq('an empty quotation has a zero subtotal', empty.subtotalMinor, 0);
eq('…and a zero total', empty.totalMinor, 0);

// ---- formatting -----------------------------------------------------------
eq('cedis format with the cedi sign and two decimals', formatMoney(210000), '₵2,100.00');
eq('minor units are always two digits', formatMoney(210005), '₵2,100.05');
eq('zero formats as zero', formatMoney(0), '₵0.00');
eq('a negative amount keeps its sign outside the symbol', formatMoney(-1500), '-₵15.00');
eq('another currency is named, not treated as cedis', formatMoney(1500, 'USD'), '15.00 USD');
eq('a rate formats without trailing noise', formatBasisPoints(1250), '12.5%');
eq('a whole rate formats whole', formatBasisPoints(1500), '15%');

// ---- invoice balance ------------------------------------------------------
eq('an unpaid invoice owes its total', invoiceBalance(100000, []), 100000);
eq('a part payment reduces the balance', invoiceBalance(100000, [40000]), 60000);
eq('many payments sum', invoiceBalance(100000, [40000, 35000]), 25000);
eq('an overpayment is negative, not clamped', invoiceBalance(100000, [120000]), -20000);

// ---- the client-total guard ----------------------------------------------
throws('a payload carrying a total is refused outright',
  () => assertNoClientTotals({ lines: [], totalMinor: 1 }), /must not include/);
throws('a payload carrying a subtotal is refused',
  () => assertNoClientTotals({ subtotal: 1 }), /must not include/);
throws('a line carrying its own line total is refused',
  () => assertNoClientTotals({ lines: [{ description: 'x', lineTotal: 5 }] }), /lines\[0\]/);
check('a clean payload passes', (() => {
  try { assertNoClientTotals({ lines: [{ description: 'x', quantity: 1, unitPriceMinor: 5 }] }); return true; }
  catch { return false; }
})());

// The input/result boundary. A rate is configuration the client must send; an amount
// is a result the server must compute. Conflating them made every taxed quotation
// unsubmittable, so both sides are pinned.
const passesGuard = (payload) => {
  try { assertNoClientTotals(payload); return true; } catch { return false; }
};
check('a tax RATE is allowed, because it is configuration not a total',
  passesGuard({ tax: { label: 'VAT', rateBasisPoints: 1500, mode: 'exclusive' } }));
check('a delivery charge is allowed, because it is a free-standing input',
  passesGuard({ deliveryMinor: 15000, installationMinor: 40000 }));
check('a discount rate is allowed', passesGuard({ discountBasisPoints: 1000 }));
check('a FIXED discount is allowed, because it is an input the server cannot derive',
  passesGuard({ discountMinor: 25000 }));
check('a line unit price is allowed, because it is the source of the line total',
  passesGuard({ lines: [{ description: 'x', qty: 2, unitPriceMinor: 210000 }] }));
check('a tax AMOUNT is still refused, because the server computes it',
  !passesGuard({ tax: { label: 'VAT', rateBasisPoints: 1500, amountMinor: 89250 } }));
check('a net is refused', !passesGuard({ netMinor: 1 }));
check('a nested taxMinor is refused', !passesGuard({ tax: { label: 'VAT', taxMinor: 1 } }));

// ===========================================================================
// 2. NUMBERING — formatted, parseable, and unique under concurrency
// ===========================================================================

const { formatReference, parseReference, normalizeReferenceInput, allocateReference } = numbering;

eq('a request reference is short and memorable', formatReference('request', 'business', 2026, 1), 'REQ-BIZ-26-0001');
eq('a quotation reference is distinct', formatReference('quote', 'business', 2026, 1), 'QT-BIZ-26-0001');
eq('the unit segment is compact', formatReference('request', 'pharmacy', 2026, 7), 'REQ-PHA-26-0007');
eq('padding is a minimum, not a truncation', formatReference('request', 'business', 2026, 10000), 'REQ-BIZ-26-10000');
throws('a sequence of zero is refused', () => formatReference('request', 'business', 2026, 0), /positive integer/);
throws('a missing unit is refused', () => formatReference('request', '', 2026, 1), /unit segment/);

const parsed = parseReference('QT-BUSINESS-2026-0042');
eq('a legacy reference still parses back into its parts',
  [parsed?.kind, parsed?.unit, parsed?.year, parsed?.sequence], ['quote', 'BUSINESS', 2026, 42]);
const compactParsed = parseReference('REQ-BIZ-26-0007');
eq('a compact reference is easy to retype and still parses',
  [compactParsed?.kind, compactParsed?.unit, compactParsed?.year, compactParsed?.sequence], ['request', 'BIZ', 2026, 7]);
eq('a spaced compact reference normalises', normalizeReferenceInput(' req biz 26 0007 '), 'REQ-BIZ-26-0007');
check('a reference of unknown kind does not parse', parseReference('XXX-BUSINESS-2026-0001') === null);
// `parseReference` uppercases before matching, so a reference retyped in lowercase
// still resolves. That is the lenient behaviour we want for a customer, and
// `normalizeReferenceInput` adds the whitespace/underscore repair on top of it.
check('a lowercase reference still parses', parseReference('req-business-2026-0001')?.kind === 'request');
check('a lowercased reference normalises to the canonical form',
  normalizeReferenceInput('req-business-2026-0001') === 'REQ-BUSINESS-2026-0001');
check('prose does not parse', parseReference('my reference') === null);
check('a number does not parse', parseReference(12345) === null);

eq('a retyped reference is normalised', normalizeReferenceInput('  req business 2026 0007 '), 'REQ-BUSINESS-2026-0007');
eq('an already-correct reference survives normalisation', normalizeReferenceInput('REQ-BUSINESS-2026-0007'), 'REQ-BUSINESS-2026-0007');
check('a malformed reference is rejected, not repaired', normalizeReferenceInput('REQ-BUSINESS-0007') === null);

// ---- the atomic allocator, against a real in-memory database --------------
//
// Not a mock. `node:sqlite` executes the actual SQL, including ON CONFLICT and
// RETURNING, so the statement the Worker runs is the statement tested.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE business_sequences (
  unit_id TEXT NOT NULL, kind TEXT NOT NULL, year INTEGER NOT NULL,
  next_value INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (unit_id, kind, year)
)`);

/** A D1-shaped adapter over node:sqlite, so the allocator runs unmodified. */
const d1 = {
  prepare(query) {
    let bound = [];
    const statement = {
      bind(...values) { bound = values; return statement; },
      async all() {
        const prepared = db.prepare(query);
        const rows = prepared.all(...bound);
        return { results: rows };
      },
      async run() {
        const prepared = db.prepare(query);
        prepared.run(...bound);
        return { success: true };
      },
    };
    return statement;
  },
};

check('the first allocation in a year is a compact REQ code',
  (await allocateReference(d1, 'request', 'business', 2026)) === 'REQ-BIZ-26-0001');
check('the second increments',
  (await allocateReference(d1, 'request', 'business', 2026)) === 'REQ-BIZ-26-0002');

// The real test the roadmap demands: N parallel submits, N distinct references.
// "A real parallel test, not a reasoning claim."
const CONCURRENT = 200;
const parallel = await Promise.all(
  Array.from({ length: CONCURRENT }, () => allocateReference(d1, 'request', 'business', 2026)),
);
eq(`${CONCURRENT} concurrent allocations produce ${CONCURRENT} distinct references`,
  new Set(parallel).size, CONCURRENT);
check('none of the concurrent references is a duplicate of an earlier one',
  !parallel.includes('REQ-BIZ-26-0001') && !parallel.includes('REQ-BIZ-26-0002'));
check('the concurrent run is contiguous with no gaps',
  parallel.map((reference) => parseReference(reference).sequence).sort((a, b) => a - b)[0] === 3,
  'the first of the concurrent batch should be 3');

// Kinds and years are independent sequences.
check('a different kind has its own sequence',
  (await allocateReference(d1, 'quote', 'business', 2026)) === 'QT-BIZ-26-0001');
check('a different year has its own sequence',
  (await allocateReference(d1, 'request', 'business', 2027)) === 'REQ-BIZ-27-0001');
check('a different unit has its own sequence',
  (await allocateReference(d1, 'request', 'pharmacy', 2026)) === 'REQ-PHA-26-0001');
check('the original sequence is unaffected by the others',
  (await allocateReference(d1, 'request', 'business', 2026)) === `REQ-BIZ-26-${String(CONCURRENT + 3).padStart(4, '0')}`);

// ===========================================================================
// 3. STATUS WORKFLOW — eight statuses, finite legal transitions
// ===========================================================================

const {
  REQUEST_STATUSES, ALLOWED_TRANSITIONS, canTransition, STATUS_LABEL,
  isAnswerable, isTerminal, isRevenue, FINANCIAL_CONCEPTS,
  ACCEPTANCE_CREATES, ACCEPTANCE_DOES_NOT_CREATE,
} = statusModule;

eq('there are exactly eight statuses, as the brief lists', REQUEST_STATUSES.length, 8);
eq('every status has a customer-facing label',
  REQUEST_STATUSES.filter((status) => !STATUS_LABEL[status]), []);
check('every status appears in the transition graph',
  REQUEST_STATUSES.every((status) => Array.isArray(ALLOWED_TRANSITIONS[status])));

// The happy path, step by step.
const happyPath = ['submitted', 'under_review', 'preparing_quotation', 'quotation_sent', 'awaiting_customer_response'];
for (let index = 0; index < happyPath.length - 1; index += 1) {
  const from = happyPath[index];
  const to = happyPath[index + 1];
  check(`staff may move ${from} → ${to}`, canTransition(from, to, 'staff').ok);
}
check('the customer may accept from awaiting_customer_response',
  canTransition('awaiting_customer_response', 'accepted', 'customer').ok);
check('…and may accept straight from quotation_sent',
  canTransition('quotation_sent', 'accepted', 'customer').ok);
check('the customer may decline', canTransition('quotation_sent', 'declined', 'customer').ok);
check('staff may complete an accepted request',
  canTransition('accepted', 'completed', 'staff').ok);

// The prohibitions — "Prevent arbitrary status manipulation."
check('a request cannot jump from submitted to accepted',
  !canTransition('submitted', 'accepted', 'staff').ok);
check('a request cannot jump from submitted to completed',
  !canTransition('submitted', 'completed', 'staff').ok);
check('a declined request cannot be completed without requote',
  !canTransition('declined', 'completed', 'staff').ok);
check('an accepted request cannot be declined',
  !canTransition('accepted', 'declined', 'staff').ok);
check('a completed request is terminal — nothing follows',
  isTerminal('completed') && !canTransition('completed', 'under_review', 'staff').ok);
check('no status may transition to itself',
  REQUEST_STATUSES.every((status) => !canTransition(status, status, 'staff').ok));

// Actor rules — the customer cannot do staff work.
check('a customer cannot mark a request under review',
  !canTransition('submitted', 'under_review', 'customer').ok);
check('a customer cannot mark it completed',
  !canTransition('accepted', 'completed', 'customer').ok);
check('staff cannot accept on the customer behalf',
  !canTransition('quotation_sent', 'accepted', 'staff').ok);
check('the refusal for a customer attempting staff work does not expose internals',
  /our team/.test(canTransition('submitted', 'under_review', 'customer').error || ''));

check('a junk status is refused, not coerced',
  !canTransition('banana', 'accepted', 'staff').ok);
check('a null status is refused', !canTransition(null, 'accepted', 'staff').ok);

eq('a request is answerable while its quotation is live',
  ['quotation_sent', 'awaiting_customer_response'].filter(isAnswerable),
  ['quotation_sent', 'awaiting_customer_response']);
check('a submitted request is not answerable', !isAnswerable('submitted'));

// ---- financial separation -------------------------------------------------
eq('the seven financial concepts are kept apart', FINANCIAL_CONCEPTS.length, 7);
eq('only a payment is revenue', FINANCIAL_CONCEPTS.filter(isRevenue), ['payment']);
check('an accepted quotation is not revenue', !isRevenue('sale'));
check('an enquiry is not revenue', !isRevenue('enquiry'));
check('a quotation is not revenue', !isRevenue('quotation'));
check('acceptance creates a sale record and an operational queue',
  ACCEPTANCE_CREATES.includes('sale') && ACCEPTANCE_CREATES.includes('operational_queue'));
check('acceptance creates no invoice', !ACCEPTANCE_CREATES.includes('invoice'));
check('acceptance creates no payment', !ACCEPTANCE_CREATES.includes('payment'));
check('acceptance creates no revenue', !ACCEPTANCE_CREATES.includes('revenue'));

// ===========================================================================
// 4. SNAPSHOT — what the customer submitted, frozen
// ===========================================================================

const { buildSnapshot, parseSnapshot, SNAPSHOT_VERSION, SnapshotError } = snapshotModule;

const facts = new Map([
  ['sw-a', { publicId: 'sw-a', name: 'Start Up Business A', categoryId: 'software', price: { minor: 210000, currency: 'GHS' } }],
  ['pos-a', { publicId: 'pos-a', name: 'POS Terminal', categoryId: 'pos', price: null }],
  ['svc-a', { publicId: 'svc-a', name: 'Installation & Support', categoryId: 'services' }],
]);

const snapshot = buildSnapshot({
  lines: [
    { publicId: 'sw-a', quantity: 1, choices: { edition: 'a' }, note: 'For the shop' },
    { publicId: 'pos-a', quantity: 2 },
    { publicId: 'svc-a', quantity: 1 },
  ],
  facts,
  businessType: 'retail',
  requirements: { counters: '2' },
  note: 'Two counters',
  now: new Date('2026-11-17T10:00:00.000Z'),
  sourceHint: 'studio',
});

eq('every submitted line is captured', snapshot.lines.length, 3);
eq('the snapshot is versioned', snapshot.version, SNAPSHOT_VERSION);
eq('the name is captured as submitted', snapshot.lines[0].name, 'Start Up Business A');
eq('the quantity is captured', snapshot.lines[1].quantity, 2);
eq('the configuration choice is frozen', snapshot.lines[0].choices, [{ key: 'edition', value: 'a' }]);
eq('the per-line note is frozen', snapshot.lines[0].note, 'For the shop');
eq('the overall note is frozen', snapshot.note, 'Two counters');
eq('the business type is frozen', snapshot.businessType, 'retail');
eq('the requirements are frozen', snapshot.requirements, { counters: '2' });
eq('the capture time is recorded', snapshot.capturedAt, '2026-11-17T10:00:00.000Z');
eq('the source is recorded', snapshot.source, 'studio');

// Prices: captured when confirmed, absent when not — never zero.
eq('a confirmed price is captured', snapshot.lines[0].unitPriceMinor, 210000);
eq('…with its currency', snapshot.lines[0].currency, 'GHS');
eq('…and marked confirmed', snapshot.lines[0].priceStatus, 'confirmed');
check('an unpriced line has no price key at all',
  snapshot.lines[1].unitPriceMinor === undefined && snapshot.lines[1].currency === undefined);
eq('…and is marked on_request rather than zero', snapshot.lines[1].priceStatus, 'on_request');

// The snapshot must never contain a total: a request is an enquiry, not money.
const serialisedSnapshot = JSON.stringify(snapshot);
for (const forbidden of ['total', 'subtotal', 'tax', 'discount', 'cost', 'margin']) {
  check(`the snapshot carries no "${forbidden}"`,
    !serialisedSnapshot.includes(`"${forbidden}"`),
    'an enquiry holds no money');
}

// The price comes from the server's facts, never from the submitted body.
const spoofed = buildSnapshot({
  lines: [{ publicId: 'pos-a', quantity: 1, unitPriceMinor: 1 }],
  facts,
  now: new Date('2026-11-17T10:00:00.000Z'),
});
check('a client-supplied price is ignored entirely',
  spoofed.lines[0].unitPriceMinor === undefined && spoofed.lines[0].priceStatus === 'on_request');

// Refusals.
throws('an unknown product is refused, not silently dropped',
  () => buildSnapshot({ lines: [{ publicId: 'ghost', quantity: 1 }], facts }),
  /no longer available/);
throws('a zero quantity is refused',
  () => buildSnapshot({ lines: [{ publicId: 'sw-a', quantity: 0 }], facts }),
  /invalid quantity/);
throws('a fractional quantity is refused',
  () => buildSnapshot({ lines: [{ publicId: 'sw-a', quantity: 1.5 }], facts }),
  /invalid quantity/);
throws('a duplicate line is refused',
  () => buildSnapshot({ lines: [{ publicId: 'sw-a', quantity: 1 }, { publicId: 'sw-a', quantity: 2 }], facts }),
  /appears twice/);
throws('an empty selection is refused',
  () => buildSnapshot({ lines: [], facts }), /at least one item/);

// ---- round trip, and forward compatibility -------------------------------
const roundTripped = parseSnapshot(JSON.stringify(snapshot));
eq('a snapshot round-trips its lines', roundTripped.lines.length, 3);
eq('a round-trip preserves the confirmed price', roundTripped.lines[0].unitPriceMinor, 210000);
eq('a round-trip preserves the on_request state', roundTripped.lines[1].priceStatus, 'on_request');
check('a snapshot from a future version is refused, not half-read',
  parseSnapshot(JSON.stringify({ ...snapshot, version: SNAPSHOT_VERSION + 1 })) === null);
check('corrupt JSON is refused', parseSnapshot('{not json') === null);
check('a snapshot with no lines array is refused', parseSnapshot(JSON.stringify({ version: 1 })) === null);

// A tampered snapshot cannot smuggle a price onto an unpriced line.
const tampered = parseSnapshot(JSON.stringify({
  ...snapshot,
  lines: [{ publicId: 'pos-a', name: 'POS', quantity: 1, priceStatus: 'confirmed', unitPriceMinor: 'lots' }],
}));
eq('a malformed confirmed price is demoted to on_request', tampered.lines[0].priceStatus, 'on_request');
check('…and carries no amount',
  tampered.lines[0].unitPriceMinor === undefined);

// ===========================================================================
// 5. VERIFICATION — the security rules, as a decision table
// ===========================================================================

const {
  CODE_LENGTH, MAX_CODE_ATTEMPTS, generateCode, normalizeCodeInput, timingSafeEqual,
  maskContact, deliveryChannels, decideAttempt, NEUTRAL_LOOKUP_MESSAGE,
  isVerificationTokenShaped, UNVERIFIED_FIELDS,
} = verification;

eq('a code is six digits', CODE_LENGTH, 6);
check('a generated code is six digits', /^\d{6}$/.test(generateCode()));
check('codes are not constant across calls',
  new Set(Array.from({ length: 50 }, generateCode)).size > 40,
  'a generator returning the same code would be catastrophic');
check('a thousand codes all have the right shape',
  Array.from({ length: 1000 }, generateCode).every((code) => /^\d{6}$/.test(code)));

eq('a typed code with spaces is normalised', normalizeCodeInput(' 1 2 3 4 5 6 '), '123456');
eq('a five-digit code is refused, not padded', normalizeCodeInput('12345'), null);
eq('a seven-digit code is refused', normalizeCodeInput('1234567'), null);
eq('letters are refused', normalizeCodeInput('abcdef'), null);
eq('a code from a number field works', normalizeCodeInput(123456), '123456');

check('identical codes compare equal', timingSafeEqual('123456', '123456'));
check('different codes do not', !timingSafeEqual('123456', '123457'));
check('a shorter guess does not throw', !timingSafeEqual('12345', '123456'));
check('non-strings are refused', !timingSafeEqual(null, '123456'));

// Privacy: what an unverified response may reveal.
eq('a phone number is masked to its last four digits', maskContact('0537345524', 'whatsapp'), '••••••5524');
eq('an email is masked to its first letter and domain', maskContact('kwame@example.com', 'email'), 'k••••@example.com');
check('a mask never returns the full number',
  !maskContact('0537345524', 'whatsapp').includes('0537345'));
eq('an absent contact masks to nothing', maskContact('', 'whatsapp'), '');
eq('unverified tracking exposes only non-private fields',
  [...UNVERIFIED_FIELDS].sort(), ['reference', 'status', 'statusLabel', 'updatedAt']);

eq('WhatsApp is the first delivery channel when present',
  deliveryChannels({ whatsapp: '0537345524', email: 'a@b.com' })[0], 'whatsapp');
eq('email is used when it is the only channel',
  deliveryChannels({ email: 'a@b.com' }), ['email']);
eq('with no contact there is no channel',
  deliveryChannels({}), []);

// The attempt policy.
check('a fresh code may be attempted', decideAttempt({ attemptsUsed: 0 }).allowed);
check('the fifth attempt may still be made', decideAttempt({ attemptsUsed: MAX_CODE_ATTEMPTS - 1 }).allowed);
check('once exhausted the code is refused',
  !decideAttempt({ attemptsUsed: MAX_CODE_ATTEMPTS }).allowed);
check('a locked code is refused even with attempts remaining',
  !decideAttempt({ attemptsUsed: 1, lockedUntilSeconds: Math.floor(Date.now() / 1000) + 60 }).allowed);
check('a lock reports how long to wait',
  decideAttempt({ attemptsUsed: 1, lockedUntilSeconds: Math.floor(Date.now() / 1000) + 60 }).retryAfterSeconds > 0);
check('an expired lock no longer blocks',
  decideAttempt({ attemptsUsed: 1, lockedUntilSeconds: Math.floor(Date.now() / 1000) - 1 }).allowed);

check('a verification token must be 64 hex characters',
  isVerificationTokenShaped('a'.repeat(64)) && !isVerificationTokenShaped('a'.repeat(63)));
check('a reference is not shaped like a token',
  !isVerificationTokenShaped('REQ-BUSINESS-2026-0001'));

// The enumeration defence: one message for every failure.
check('the neutral message does not confirm existence',
  /^If that reference exists/.test(NEUTRAL_LOOKUP_MESSAGE));

// ===========================================================================
// 6. The modules stay portable (no Node, no Cloudflare, no DOM globals)
// ===========================================================================

for (const file of ['money.ts', 'numbering.ts', 'request-status.ts', 'request-snapshot.ts', 'verification.ts']) {
  const source = readFileSync(path.join(process.cwd(), 'shared', 'business', file), 'utf8');
  check(`${file} imports nothing (so both the Worker and the browser can use it)`,
    !/^import\s/m.test(source), 'shared modules must be dependency-free');
  // Strip comments before scanning: "the document" appears in the prose, and a
  // substring match on that word says nothing about a DOM dependency.
  const logic = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  check(`${file} has no database or DOM dependency in its logic`,
    !/document\.|window\.|localStorage/.test(logic));
}

rmSync(work, { recursive: true, force: true });

console.log(`\nPHASE 6 FOUNDATIONS: ${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const failure of failures) console.log(`  FAIL  ${failure}`);
  console.log('');
  process.exit(1);
}
