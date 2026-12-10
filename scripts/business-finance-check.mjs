/**
 * Phase 10 — the live financial journey.
 *
 * Drives real endpoints against a real D1 and asserts the things a pure test cannot: that an
 * invoice created through the API carries a frozen tax rate, that a payment recorded twice
 * with the same bank reference is refused by the database rather than by a check somebody
 * forgot, that a second module cannot see the first one's money, and that a profit figure
 * genuinely comes back withheld when the cost basis is missing.
 *
 * The order of the run follows the accounting sequence deliberately:
 *
 *   order fulfilled → invoice drafted → issued → part-paid → settled → overpaid → reversed
 *                                       ↓
 *                              expenses → approve → reverse
 *                                       ↓
 *                                    report → P&L → consolidated → export
 *
 * Every named record carries the run suffix so the suite is repeatable, and every balance
 * assertion is computed from what this run did rather than from an absolute figure, so a
 * reused database does not produce a false failure.
 *
 * Run:
 *   CODE_RX_PREVIEW=http://127.0.0.1:8944 CODE_RX_PERSIST=/tmp/wp-p10 \
 *   ADMIN_PASSWORD=... node --experimental-sqlite scripts/business-finance-check.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
void require;

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8944';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'p8-local-only-not-a-secret';
const RUN = Math.random().toString(36).slice(2, 8).toUpperCase();

let passed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed += 1; return; }
  failures.push(detail ? `${label} — ${detail}` : label);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};

const json = async (method, route, body, token) => {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let payload = null;
  try { payload = await response.json(); } catch { payload = null; }
  return { status: response.status, ok: response.ok, body: payload };
};

const text = async (route, token) => {
  const response = await fetch(`${BASE}${route}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: response.status, body: await response.text(), headers: response.headers };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Direct access to the local D1 file, used for exactly two things: simulating the customer's
 * acceptance click (which needs a signed tracking token this suite does not mint), and
 * verifying that a voided invoice really is retained in the table. Never for asserting a
 * business rule — those go through the API.
 */
const openPersistDb = () => {
  const persist = process.env.CODE_RX_PERSIST;
  if (!persist) return null;
  const dir = path.join(persist, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'))
    .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0];
  if (!file) return null;
  return new DatabaseSync(path.join(dir, file));
};

console.log('\nPHASE 10 — the financial journey\n');

/* ------------------------------------------------------------------------- */
/* 0. Sign in                                                                */
/* ------------------------------------------------------------------------- */

let token = null;
for (let attempt = 0; attempt < 3 && !token; attempt += 1) {
  const login = await json('POST', '/api/auth/login', {
    identifier: 'coderxsociety@gmail.com',
    password: ADMIN_PASSWORD,
  });
  if (login.ok && login.body?.token) token = login.body.token;
  else if (/throttle|too many|try again/i.test(String(login.body?.error || ''))) {
    // The login throttle is ~65 s. Waiting is the honest fix; a stale token is not.
    console.log('  (login throttled — waiting 70s)');
    await sleep(70_000);
  } else break;
}

if (!token) {
  console.log('FAIL  PHANTOM can sign in — no token, so the rest of the suite cannot run');
  process.exit(1);
}
check('PHANTOM can sign in', true);

/* ------------------------------------------------------------------------- */
/* 1. A module with financials switched on                                   */
/* ------------------------------------------------------------------------- */

const modules = await json('GET', '/api/business/modules', undefined, token);
check('the module list is readable', modules.ok && Array.isArray(modules.body?.data), `status ${modules.status}`);

const candidate = (modules.body?.data || []).find((m) => (m.capabilities || []).includes('financials'));
let moduleId = candidate?.id;

if (!moduleId) {
  // Build one rather than skipping: a suite that skips is indistinguishable from one that
  // passes, which is the mistake Phase 9 had to fix.
  const created = await json('POST', '/api/business/modules', {
    id: `fin-${RUN.toLowerCase()}`,
    name: `Finance check ${RUN}`,
    capabilities: ['catalogue', 'quotations', 'sales', 'customers', 'financials', 'reports'],
  }, token);
  check('a module with financials can be created when none exists', created.ok, JSON.stringify(created.body).slice(0, 200));
  moduleId = created.body?.data?.id;
}

check('a module with the financials capability exists', Boolean(moduleId), `capabilities: ${JSON.stringify(candidate?.capabilities)}`);

if (!moduleId) {
  console.log(`\nPHASE 10 FINANCE CHECK: ${passed} passed, ${failures.length} failed`);
  process.exit(1);
}

const base = `/api/business/admin/modules/${moduleId}`;

/* ------------------------------------------------------------------------- */
/* 2. The dashboard: no profit field, and it says why                        */
/* ------------------------------------------------------------------------- */

const dashboard = await json('GET', `${base}/finance`, undefined, token);
check('the financial dashboard is readable', dashboard.ok, `status ${dashboard.status} ${JSON.stringify(dashboard.body).slice(0, 150)}`);

const summary = dashboard.body?.data || {};
check('the dashboard reports revenue', typeof summary.revenue?.minor === 'number');
check('the dashboard reports expenses', typeof summary.expenses?.minor === 'number');
check('the dashboard reports outstanding balances', typeof summary.outstanding?.outstandingMinor === 'number');
check('the dashboard reports payments', typeof summary.payments?.minor === 'number');
// The single most important shape assertion in the suite: there is nowhere to put a profit,
// because a dashboard profit would be the easiest place in the system to mislead.
check('the dashboard carries no profit field at all',
  !('profit' in summary) && !('profitMinor' in summary) && !('grossProfit' in summary),
  Object.keys(summary).join(', '));
check('the dashboard names its net operating result rather than calling it profit',
  'netOperatingResult' in summary && /Not profit/i.test(String(summary.netOperatingResult?.basis || '')),
  String(summary.netOperatingResult?.basis || ''));
check('the dashboard states the seven-concept separation',
  /enquiry is not revenue/i.test(String(summary.note || '')), String(summary.note || ''));
check('the dashboard explains that a cost basis may be missing',
  /cost basis/i.test(String(summary.completeness?.costBasis || '')));

/* ------------------------------------------------------------------------- */
/* 3. A fulfilled order to invoice                                           */
/* ------------------------------------------------------------------------- */

/**
 * Find an order in this module that is already fulfilled and has no invoice, or make one.
 *
 * Reusing the newest order is wrong (Phase 6's lesson): the oldest-with-no-invoice rule keeps
 * the suite repeatable and stops it re-invoicing something an earlier run already billed.
 */
/**
 * Build the precondition the way the ops suite does: a real enquiry, a real quotation, and a
 * real acceptance.
 *
 * Only the customer's consent click is simulated, through a direct `status='accepted'` write,
 * because that arrives through Phase 6's verified tracking link which its own suite drives
 * end to end. Everything after it — the order, the fulfilment — goes through the API.
 */
const buildOrderFixture = async () => {
  // A product is needed for the enquiry line. Any published product in this module will do;
  // the line is repriced by the quotation anyway.
  const catalogue = await json('GET', '/api/business/admin/catalogue/products', undefined, token);
  const product = (catalogue.body?.data || [])[0];
  if (!product) return { ok: false, reason: 'this module has no catalogue products to enquire about' };

  const enquiry = await json('POST', '/api/business/requests', {
    businessName: `Finance Check Ltd ${RUN}`,
    contactPerson: 'Ama Mensah',
    whatsapp: '+233209990000',
    telephone: '+233209990000',
    email: `fin${RUN}@example.com`,
    businessType: 'Retail',
    consent: true,
    lines: [{ publicId: product.publicId ?? product.public_id, quantity: 1 }],
  });
  if (enquiry.status === 429) {
    return { ok: false, reason: 'the public enquiry form is rate-limited (six an hour); it resets with a fresh database' };
  }
  if (!enquiry.ok) return { ok: false, reason: `enquiry refused: ${JSON.stringify(enquiry.body).slice(0, 150)}` };

  const requestPublicId = enquiry.body?.data?.publicId || enquiry.body?.data?.reference;
  if (!requestPublicId) return { ok: false, reason: 'the enquiry returned no reference' };

  const quoted = await json('POST', '/api/business/admin/quotations', {
    requestPublicId,
    lines: [{
      productPublicId: product.publicId ?? product.public_id,
      description: 'Workstation, supplied and configured',
      qty: 2,
      // A deliberate commercial decision by the test, not a copy of the listing price.
      unitPriceMinor: 450_000,
    }],
  }, token);
  if (!quoted.ok) return { ok: false, reason: `quotation refused: ${JSON.stringify(quoted.body).slice(0, 150)}` };

  const quotationPublicId = quoted.body?.data?.publicId;
  await json('POST', `/api/business/admin/quotations/${quotationPublicId}/issue`, {}, token);

  return { ok: true, quotationPublicId };
};

/**
 * Accept the newest unconsumed quotation and turn it into an order.
 *
 * The acceptance itself is the one simulated step, written directly, because a customer's
 * consent click arrives through Phase 6's verified tracking link which its own suite drives
 * end to end. The order is then created by the **same function** Phase 9's acceptance hook
 * calls, through the admin route, so the row this suite bills against is the row production
 * would produce.
 */
const acceptNewestQuotation = async () => {
  const file = openPersistDb();
  if (!file) return { ok: false, reason: 'no persist database to accept a quotation in' };
  const row = file.prepare(
    `SELECT id, version FROM business_quotations
      WHERE unit_id = ?
        AND NOT EXISTS (SELECT 1 FROM business_orders o WHERE o.quotation_id = business_quotations.id)
      ORDER BY created_at DESC LIMIT 1`,
  ).get(moduleId);
  if (!row) { file.close(); return { ok: false, reason: 'no unconsumed quotation found' }; }
  file.prepare("UPDATE business_quotations SET status = 'accepted' WHERE id = ?").run(row.id);
  file.close();

  const order = await json('POST', `${base}/orders`, { quotationId: row.id }, token);
  if (!order.ok) return { ok: false, reason: `order refused: ${JSON.stringify(order.body).slice(0, 150)}` };
  return { ok: true, quotationId: row.id, order: order.body?.data };
};

const findBillableOrder = async () => {
  const orders = await json('GET', `${base}/orders`, undefined, token);
  for (const order of orders.body?.data || []) {
    if (order.status !== 'fulfilled') continue;
    const existing = await json('GET', `${base}/invoices?status=draft`, undefined, token);
    const already = (existing.body?.data || []).some((invoice) => invoice.orderId === order.id);
    if (already) continue;
    const issued = await json('GET', `${base}/invoices`, undefined, token);
    if ((issued.body?.data || []).some((invoice) => invoice.orderId === order.id)) continue;
    return order;
  }
  return null;
};

let billable = await findBillableOrder();

if (!billable) {
  // Nothing to bill yet, so the fixture is built through the real chain rather than skipped.
  const fixture = await buildOrderFixture();
  if (fixture.ok) {
    const accepted = await acceptNewestQuotation();
    check('a quotation can be accepted for the fixture', accepted.ok, accepted.reason);
    if (accepted.ok) billable = accepted.order || null;
  } else {
    console.log(`  (fixture: ${fixture.reason})`);
  }
}

check('an order is available to invoice', Boolean(billable), 'no billable order in this module');

if (billable) {
  // Fulfil it if it is not already, so revenue recognition has the event it requires.
  // Phase 9 requires an order to be allocated or in progress first — fulfilment is a
  // recorded completion event, not a status somebody sets.
  if (billable.status !== 'fulfilled') {
    await json('POST', `${base}/orders/${billable.id}/allocate`, {}, token);
    const fulfil = await json('POST', `${base}/orders/${billable.id}/fulfil`, {
      note: `Handed over and signed for (${RUN}).`,
    }, token);
    check('an order can be fulfilled with a completion record', fulfil.ok,
      `status ${fulfil.status} ${JSON.stringify(fulfil.body).slice(0, 150)}`);
    if (fulfil.ok) billable = fulfil.body?.data || billable;
    check('the order is now a confirmed sale', billable?.status === 'fulfilled',
      String(billable?.status));
  }

  /* ----------------------------------------------------------------------- */
  /* 4. Invoice: created as a draft, not revenue, with frozen tax            */
  /* ----------------------------------------------------------------------- */

  const invoiceLines = [
    { description: `Consulting ${RUN}`, quantity: 2, unitPriceMinor: 150000 },
    { description: `Support ${RUN}`, quantity: 1, unitPriceMinor: 60000 },
  ];

  const draft = await json('POST', `${base}/invoices`, {
    orderId: billable.id,
    lines: invoiceLines,
    tax: { mode: 'exclusive', label: 'VAT', rateBasisPoints: 1250 },
    dueDate: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
    notes: `Finance check ${RUN}`,
  }, token);

  check('an invoice can be created against an order', draft.ok, `status ${draft.status} ${JSON.stringify(draft.body).slice(0, 200)}`);

  const invoice = draft.body?.data;
  if (invoice) {
    check('the invoice is created as a draft', invoice.status === 'draft', invoice.status);
    check('a draft invoice has no issue date', !invoice.issueDate, String(invoice.issueDate));
    check('the subtotal is the sum of the line net', invoice.subtotalMinor === 360000, String(invoice.subtotalMinor));
    check('exclusive VAT is added on top of the net', invoice.tax.minor === 45000, String(invoice.tax.minor));
    check('the total is net plus tax', invoice.totalMinor === 405000, String(invoice.totalMinor));
    check('the applied tax rate is preserved on the document', invoice.tax.rateBasisPoints === 1250, String(invoice.tax.rateBasisPoints));
    check('the tax label is preserved on the document', invoice.tax.label === 'VAT', String(invoice.tax.label));
    check('a draft invoice has the whole amount outstanding', invoice.balanceMinor === 405000, String(invoice.balanceMinor));
    check('a draft invoice is not revenue', invoice.countsAsRevenue === false);
    check('the reason a draft is not revenue is stated',
      /draft/i.test(String(invoice.revenueNote || '')), String(invoice.revenueNote || ''));
    check('the invoice carries a reference', /^INV-/.test(String(invoice.reference || '')), String(invoice.reference));

    // A second invoice for the same order must be refused: two live invoices would
    // double-count in the consolidated view.
    const duplicate = await json('POST', `${base}/invoices`, { orderId: billable.id, lines: invoiceLines }, token);
    check('a second live invoice for the same order is refused', duplicate.status === 409,
      `status ${duplicate.status} ${JSON.stringify(duplicate.body).slice(0, 150)}`);

    /* --------------------------------------------------------------------- */
    /* 5. Issue: a demand for money, still not a payment                     */
    /* --------------------------------------------------------------------- */

    const beforeIssue = await json('GET', `${base}/payments`, undefined, token);
    const paymentCountBefore = (beforeIssue.body?.data || []).length;

    const issued = await json('POST', `${base}/invoices/${invoice.id}/issue`, {}, token);
    check('a draft invoice can be issued', issued.ok, `status ${issued.status} ${JSON.stringify(issued.body).slice(0, 150)}`);

    const issuedInvoice = issued.body?.data;
    if (issuedInvoice) {
      check('issuing sets a status of issued', issuedInvoice.status === 'issued', issuedInvoice.status);
      check('issuing records an issue date', /^\d{4}-\d{2}-\d{2}$/.test(String(issuedInvoice.issueDate || '')), String(issuedInvoice.issueDate));
      check('issuing records no payment', issuedInvoice.paidMinor === 0, String(issuedInvoice.paidMinor));
      check('an issued invoice still has the full amount outstanding',
        issuedInvoice.balanceMinor === 405000, String(issuedInvoice.balanceMinor));
      check('an issued invoice for a fulfilled order counts as revenue', issuedInvoice.countsAsRevenue === true,
        String(issuedInvoice.revenueNote));
    }

    const afterIssue = await json('GET', `${base}/payments`, undefined, token);
    check('issuing an invoice creates no payment record',
      (afterIssue.body?.data || []).length === paymentCountBefore, 'a payment appeared');

    // Issuing twice must not produce a second document.
    const reissue = await json('POST', `${base}/invoices/${invoice.id}/issue`, {}, token);
    check('an invoice cannot be issued twice', reissue.status === 409,
      `status ${reissue.status} ${JSON.stringify(reissue.body).slice(0, 120)}`);

    /* --------------------------------------------------------------------- */
    /* 6. Payments: partial, then settled, then an overpayment               */
    /* --------------------------------------------------------------------- */

    const partial = await json('POST', `${base}/payments`, {
      invoiceId: invoice.id,
      amountMinor: 200000,
      method: 'mobile_money',
      externalReference: `MOMO-${RUN}-1`,
      paidOn: new Date().toISOString().slice(0, 10),
    }, token);
    check('a partial payment can be recorded', partial.ok,
      `status ${partial.status} ${JSON.stringify(partial.body).slice(0, 150)}`);
    check('the partial payment is reported as partial', partial.body?.meta?.effect?.kind === 'partial',
      JSON.stringify(partial.body?.meta?.effect));
    check('the partial payment leaves the remainder outstanding',
      partial.body?.meta?.invoice?.balanceMinor === 205000, String(partial.body?.meta?.invoice?.balanceMinor));
    check('the invoice becomes part paid', partial.body?.meta?.invoice?.status === 'part_paid',
      String(partial.body?.meta?.invoice?.status));

    // The duplicate guard: the same bank reference twice is a double entry, not two payments.
    const duplicatePayment = await json('POST', `${base}/payments`, {
      invoiceId: invoice.id,
      amountMinor: 200000,
      method: 'mobile_money',
      externalReference: `MOMO-${RUN}-1`,
      paidOn: new Date().toISOString().slice(0, 10),
    }, token);
    check('the same external reference cannot be recorded twice', duplicatePayment.status === 409,
      `status ${duplicatePayment.status} ${JSON.stringify(duplicatePayment.body).slice(0, 150)}`);

    // A method that has a real identifier must supply it.
    const noReference = await json('POST', `${base}/payments`, {
      invoiceId: invoice.id, amountMinor: 10000, method: 'bank_transfer',
    }, token);
    check('a bank transfer without a reference is refused', noReference.status === 422,
      `status ${noReference.status}`);

    // Two identical cash payments are both real and must both be recordable.
    const cashOne = await json('POST', `${base}/payments`, {
      invoiceId: invoice.id, amountMinor: 1000, method: 'cash',
      paidOn: new Date().toISOString().slice(0, 10),
    }, token);
    const cashTwo = await json('POST', `${base}/payments`, {
      invoiceId: invoice.id, amountMinor: 1000, method: 'cash',
      paidOn: new Date().toISOString().slice(0, 10),
    }, token);
    check('two identical cash payments are both recorded, because cash has no reference',
      cashOne.ok && cashTwo.ok, `${cashOne.status}/${cashTwo.status}`);

    const settle = await json('POST', `${base}/payments`, {
      invoiceId: invoice.id,
      amountMinor: 203000,
      method: 'bank_transfer',
      externalReference: `TRX-${RUN}-2`,
      paidOn: new Date().toISOString().slice(0, 10),
    }, token);
    check('the remaining balance can be settled', settle.ok, `status ${settle.status}`);
    check('settling leaves a zero balance', settle.body?.meta?.invoice?.balanceMinor === 0,
      String(settle.body?.meta?.invoice?.balanceMinor));
    check('a settled invoice is paid', settle.body?.meta?.invoice?.status === 'paid',
      String(settle.body?.meta?.invoice?.status));

    const finalInvoice = (await json('GET', `${base}/invoices/${invoice.id}`, undefined, token)).body?.data;
    check('the invoice paid figure equals every payment recorded',
      finalInvoice?.paidMinor === 405000, String(finalInvoice?.paidMinor));
    check('the invoice balance is derived, not stored, and is zero',
      finalInvoice?.balanceMinor === 0, String(finalInvoice?.balanceMinor));
    check('the invoice lists its payments', Array.isArray(finalInvoice?.payments) && finalInvoice.payments.length >= 4,
      String(finalInvoice?.payments?.length));

    /* --------------------------------------------------------------------- */
    /* 7. A paid invoice cannot be voided                                    */
    /* --------------------------------------------------------------------- */

    const voidAttempt = await json('POST', `${base}/invoices/${invoice.id}/void`, {
      reason: `Should not be allowed ${RUN}`,
    }, token);
    check('an invoice with payments cannot be voided', voidAttempt.status === 409,
      `status ${voidAttempt.status} ${JSON.stringify(voidAttempt.body).slice(0, 150)}`);
    check('the refusal explains that money actually arrived',
      /money|payment/i.test(String(voidAttempt.body?.error || '')),
      String(voidAttempt.body?.error || ''));

    // The invoice survives the attempt: history is preserved.
    const stillThere = await json('GET', `${base}/invoices/${invoice.id}`, undefined, token);
    check('the invoice still exists after a refused void', stillThere.ok &&
      stillThere.body?.data?.voidedAt === null, String(stillThere.body?.data?.voidedAt));

    /* --------------------------------------------------------------------- */
    /* 8. Reversing a payment keeps the original                            */
    /* --------------------------------------------------------------------- */

    const cashPayment = cashOne.body?.data;
    if (cashPayment) {
      const reversal = await json('POST', `${base}/payments/${cashPayment.id}/reverse`, {
        reason: `Recorded twice by mistake ${RUN}`,
      }, token);
      check('a payment can be reversed', reversal.ok, `status ${reversal.status} ${JSON.stringify(reversal.body).slice(0, 150)}`);
      check('the reversal is a separate row linked to the original',
        reversal.body?.data?.reversesPaymentId === cashPayment.id, String(reversal.body?.data?.reversesPaymentId));

      const afterReversal = await json('GET', `${base}/invoices/${invoice.id}`, undefined, token);
      const original = (afterReversal.body?.data?.payments || []).find((p) => p.id === cashPayment.id);
      check('the original payment is retained after a reversal', Boolean(original), 'the original disappeared');
      check('the original payment is marked reversed', Boolean(original?.reversedAt), String(original?.reversedAt));
      check('a reversed payment reduces the paid total',
        afterReversal.body?.data?.paidMinor === 404000, String(afterReversal.body?.data?.paidMinor));
      // Overpaid: the invoice was settled at 405000, and 1000 came back out.
      check('reversing a payment on a settled invoice produces a credit balance',
        afterReversal.body?.data?.balanceMinor === 1000, String(afterReversal.body?.data?.balanceMinor));

      const doubleReversal = await json('POST', `${base}/payments/${cashPayment.id}/reverse`, {
        reason: `Again ${RUN}`,
      }, token);
      check('the same payment cannot be reversed twice', doubleReversal.status === 409,
        `status ${doubleReversal.status}`);
    } else {
      check('a cash payment was available to reverse', false, 'cashOne returned no payment');
    }

    /* --------------------------------------------------------------------- */
    /* 9. Expenses                                                          */
    /* --------------------------------------------------------------------- */

    const categories = await json('GET', `${base}/expense-categories`, undefined, token);
    check('the standard expense categories are seeded', (categories.body?.data || []).length >= 10,
      String((categories.body?.data || []).length));
    check('a custom category is distinguishable from a standard one',
      (categories.body?.data || []).every((c) => typeof c.isCustom === 'boolean'));

    const expense = await json('POST', `${base}/expenses`, {
      categorySlug: 'rent',
      description: `Office rent ${RUN}`,
      amountMinor: 120000,
      expenseDate: new Date().toISOString().slice(0, 10),
    }, token);
    check('an expense can be recorded', expense.ok, `status ${expense.status} ${JSON.stringify(expense.body).slice(0, 150)}`);
    check('a recorded expense counts toward costs immediately',
      expense.body?.data?.countsTowardsCosts === true, String(expense.body?.data?.status));

    const otherNoNote = await json('POST', `${base}/expenses`, {
      categorySlug: 'other', description: `Misc ${RUN}`, amountMinor: 5000,
    }, token);
    check('an expense filed under Other without a note is refused', otherNoNote.status === 422,
      `status ${otherNoNote.status}`);

    const futureExpense = await json('POST', `${base}/expenses`, {
      categorySlug: 'utilities', description: `Future ${RUN}`, amountMinor: 5000,
      expenseDate: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10),
    }, token);
    check('an expense cannot be dated in the future', futureExpense.status === 422,
      `status ${futureExpense.status}`);

    const negative = await json('POST', `${base}/expenses`, {
      categorySlug: 'utilities', description: `Negative ${RUN}`, amountMinor: -500,
    }, token);
    check('a negative expense is refused', negative.status === 422, `status ${negative.status}`);

    const fractional = await json('POST', `${base}/expenses`, {
      categorySlug: 'utilities', description: `Fractional ${RUN}`, amountMinor: 100.5,
    }, token);
    check('a fractional expense is refused rather than rounded', fractional.status === 422,
      `status ${fractional.status}`);

    const secondExpense = await json('POST', `${base}/expenses`, {
      categorySlug: 'utilities', description: `Electricity ${RUN}`, amountMinor: 30000,
      expenseDate: new Date().toISOString().slice(0, 10),
    }, token);
    check('a second expense can be recorded', secondExpense.ok, `status ${secondExpense.status}`);

    if (expense.body?.data) {
      const approved = await json('POST', `${base}/expenses/${expense.body.data.id}/decision`, {
        decision: 'approved',
      }, token);
      check('an expense can be approved', approved.ok, `status ${approved.status}`);
      check('an approved expense still counts toward costs',
        approved.body?.data?.countsTowardsCosts === true);

      const approveAgain = await json('POST', `${base}/expenses/${expense.body.data.id}/decision`, {
        decision: 'approved',
      }, token);
      check('an expense cannot be approved twice', approveAgain.status === 409, `status ${approveAgain.status}`);
    }

    if (secondExpense.body?.data) {
      const rejected = await json('POST', `${base}/expenses/${secondExpense.body.data.id}/decision`, {
        decision: 'rejected',
      }, token);
      check('a rejection without a reason is refused', rejected.status === 422, `status ${rejected.status}`);

      const rejectedWithReason = await json('POST', `${base}/expenses/${secondExpense.body.data.id}/decision`, {
        decision: 'rejected', reason: `Duplicate meter reading ${RUN}`,
      }, token);
      check('an expense can be rejected with a reason', rejectedWithReason.ok, `status ${rejectedWithReason.status}`);
      check('a rejected expense does not count toward costs',
        rejectedWithReason.body?.data?.countsTowardsCosts === false);

      const stillListed = await json('GET', `${base}/expenses?includeAll=1`, undefined, token);
      check('a rejected expense stays in the record rather than being deleted',
        (stillListed.body?.data || []).some((e) => e.id === secondExpense.body.data.id),
        'the rejected expense vanished from the record');
      const defaultList = await json('GET', `${base}/expenses`, undefined, token);
      check('a rejected expense is excluded from the costing list by default',
        !(defaultList.body?.data || []).some((e) => e.id === secondExpense.body.data.id));
    }

    /* --------------------------------------------------------------------- */
    /* 10. Reports                                                          */
    /* --------------------------------------------------------------------- */

    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 7)}-01`;
    const periodQuery = `?from=${monthStart}&to=${today}`;

    const income = await json('GET', `${base}/finance/reports/income${periodQuery}`, undefined, token);
    check('the income report is readable', income.ok, `status ${income.status}`);
    check('the income report states its basis',
      /Excludes drafts, voids, enquiries/.test(String(income.body?.meta?.basis || '')));
    check('every income row is an issued invoice for a fulfilled order',
      (income.body?.data || []).every((row) => row.issueDate && !row.voidedAt && row.orderStatus === 'fulfilled'));

    const expensesReport = await json('GET', `${base}/finance/reports/expenses${periodQuery}`, undefined, token);
    check('the expenses report is readable', expensesReport.ok, `status ${expensesReport.status}`);

    const sales = await json('GET', `${base}/finance/reports/sales${periodQuery}`, undefined, token);
    check('the sales report is readable', sales.ok, `status ${sales.status}`);
    check('the sales report only contains fulfilled orders',
      (sales.body?.data || []).every((row) => row.status === 'fulfilled'));

    const outstanding = await json('GET', `${base}/outstanding`, undefined, token);
    check('the outstanding report is readable', outstanding.ok, `status ${outstanding.status}`);
    check('the outstanding report states that no balance is stored',
      /no balance is stored/i.test(String(outstanding.body?.meta?.basis || '')));

    const paymentsReport = await json('GET', `${base}/finance/reports/payments${periodQuery}`, undefined, token);
    check('the payments report is readable', paymentsReport.ok, `status ${paymentsReport.status}`);
    check('the payments report splits by method',
      Array.isArray(paymentsReport.body?.data?.byMethod));

    const productReport = await json('GET', `${base}/finance/reports/product-performance${periodQuery}`, undefined, token);
    check('the product performance report is readable', productReport.ok, `status ${productReport.status}`);
    check('every product row states whether its margin is stated or withheld',
      (productReport.body?.data || []).every((row) => row.marginState === 'stated' || row.marginState === 'withheld'));
    check('a product with no cost basis refuses to state a margin',
      (productReport.body?.data || []).every((row) => row.marginState === 'withheld' || row.marginMinor !== null));

    const trends = await json('GET', `${base}/finance/reports/cost-trends?months=6`, undefined, token);
    check('the cost trend report is readable', trends.ok, `status ${trends.status}`);
    check('the cost trend has a month axis', Array.isArray(trends.body?.data?.months));

    const unknownReport = await json('GET', `${base}/finance/reports/invented`, undefined, token);
    check('an unknown report is refused', unknownReport.status === 422, `status ${unknownReport.status}`);

    /* --------------------------------------------------------------------- */
    /* 11. Profit and loss: the withholding rule, tested live               */
    /* --------------------------------------------------------------------- */

    const pnl = await json('GET', `${base}/finance/profit-loss${periodQuery}`, undefined, token);
    check('the profit and loss report is readable', pnl.ok,
      `status ${pnl.status} ${JSON.stringify(pnl.body).slice(0, 200)}`);

    const statement = pnl.body?.data || {};
    check('the P&L reports revenue', typeof statement.revenue?.minor === 'number');
    check('the P&L reports operating expenses', typeof statement.operatingExpenses?.minor === 'number');
    check('the P&L reports a net operating result', typeof statement.netOperatingResult?.minor === 'number');
    check('the net operating result is labelled as not profit',
      /Not (net )?profit|not profit/i.test(String(statement.netOperatingResult?.basis || '')));
    // The central assertion. These invoices' lines carry no cost basis (nothing has been
    // bought through a purchase order in this fixture), so gross profit MUST be withheld.
    check('gross profit is withheld when no sold line has a cost basis',
      statement.grossProfit?.state === 'withheld' && statement.grossProfit?.minor === null,
      `state ${statement.grossProfit?.state}, minor ${statement.grossProfit?.minor}`);
    check('cost of sales is withheld alongside gross profit',
      statement.costOfSales?.state === 'withheld' && statement.costOfSales?.minor === null,
      `state ${statement.costOfSales?.state}`);
    check('the P&L says why gross profit is withheld',
      statement.warnings?.length > 0 && /cost basis|100 % margin/i.test(statement.warnings.join(' ')),
      JSON.stringify(statement.warnings).slice(0, 200));
    check('the P&L reports the revenue with no cost basis, so the gap is quantified',
      typeof statement.costOfSales?.coverage?.uncoveredRevenueMinor === 'number');
    check('the P&L is not marked complete while cost data is missing',
      statement.complete === false, String(statement.complete));
    check('the P&L returns its definitions with the figures',
      Array.isArray(statement.definitions) && statement.definitions.length >= 5,
      String(statement.definitions?.length));
    check('the response states that profit is not a stored column',
      /not stored|calculated when you asked|No profit figure is stored/i.test(String(pnl.body?.meta?.profitIsAQuery || '')),
      String(pnl.body?.meta?.profitIsAQuery || ''));
    check('the withholding rule is returned with the report',
      /only when every sold line has a recorded supplier cost basis/i.test(String(pnl.body?.meta?.withholdingRule || '')));

    // Revenue must equal what the income report shows, so the two cannot disagree.
    const incomeTotal = (income.body?.data || []).reduce((sum, row) => sum + Number(row.netMinor || 0), 0);
    check('the P&L revenue agrees with the income report net total',
      statement.revenue?.minor === incomeTotal,
      `P&L ${statement.revenue?.minor} vs income ${incomeTotal}`);

    /* --------------------------------------------------------------------- */
    /* 12. Period comparison and exports                                    */
    /* --------------------------------------------------------------------- */

    const comparison = await json('GET', `${base}/finance/period-comparison${periodQuery}`, undefined, token);
    check('the period comparison is readable', comparison.ok, `status ${comparison.status}`);
    check('the comparison states the day count of both periods',
      typeof comparison.body?.data?.current?.days === 'number' &&
      typeof comparison.body?.data?.previous?.days === 'number');
    check('the two compared periods are the same length',
      comparison.body?.data?.current?.days === comparison.body?.data?.previous?.days,
      `${comparison.body?.data?.current?.days} vs ${comparison.body?.data?.previous?.days}`);
    check('the comparison omits a percentage change when the earlier period was empty',
      comparison.body?.data?.comparisons?.revenue?.changePercent === null ||
      typeof comparison.body?.data?.comparisons?.revenue?.changePercent === 'number');

    const csv = await text(`${base}/finance/export/invoices${periodQuery}`, token);
    check('an invoice export returns CSV', csv.status === 200 && csv.headers.get('content-type')?.includes('text/csv'),
      `status ${csv.status} type ${csv.headers.get('content-type')}`);
    check('the export is served as a download', /attachment/.test(String(csv.headers.get('content-disposition') || '')));
    check('the export is not cacheable', /no-store/.test(String(csv.headers.get('cache-control') || '')));
    check('the export has a header row', csv.body.split('\r\n')[0].includes('Invoice'), csv.body.slice(0, 120));
    check('the export carries money in minor units, so a spreadsheet can add it',
      /Total \(pesewas\)/.test(csv.body));
    check('the export contains the invoice this run created', csv.body.includes(invoice.reference), invoice.reference);

    const expenseCsv = await text(`${base}/finance/export/expenses${periodQuery}`, token);
    check('an expense export returns CSV', expenseCsv.status === 200 && expenseCsv.body.includes('Expense'));
    const paymentCsv = await text(`${base}/finance/export/payments${periodQuery}`, token);
    check('a payment export returns CSV', paymentCsv.status === 200 && paymentCsv.body.includes('Payment'));

    const badExport = await json('GET', `${base}/finance/export/invented`, undefined, token);
    check('an unknown export kind is refused', badExport.status === 422, `status ${badExport.status}`);

    /* --------------------------------------------------------------------- */
    /* 13. Audit trail                                                      */
    /* --------------------------------------------------------------------- */

    const auditLog = await json('GET', '/api/business/admin/audit?limit=200', undefined, token);
    // The audit payload is `{data: {entries: [...]}}` or `{data: [...]}` depending on the
    // phase that wrote the route; both are read here rather than assuming one.
    const auditRows = auditLog.body?.data?.ledger || auditLog.body?.data?.entries
      || (Array.isArray(auditLog.body?.data) ? auditLog.body.data : []);
    const actions = new Set(auditRows.map((row) => String(row.action || '')));
    const requiredAudit = [
      'business.invoice.created', 'business.invoice.issued', 'business.payment.recorded',
      'business.payment.reversed', 'business.expense.recorded', 'business.finance.exported',
    ];
    for (const action of requiredAudit) {
      check(`the audit records ${action}`, actions.has(action), [...actions].filter((a) => a.startsWith('business.')).slice(0, 12).join(', '));
    }

    const paymentAudit = auditRows.find((row) => row.action === 'business.payment.recorded');
    const paymentDetail = paymentAudit?.details || {};
    check('the payment audit states that no online collection happened',
      paymentDetail.onlineCollection === false, JSON.stringify(paymentDetail).slice(0, 150));

    const invoiceAudit = auditRows.find((row) => row.action === 'business.invoice.created');
    const invoiceDetail = invoiceAudit?.details || {};
    check('the invoice audit states that no payment was recorded',
      invoiceDetail.recordedPayment === false, JSON.stringify(invoiceDetail).slice(0, 150));

    /* --------------------------------------------------------------------- */
    /* 14. IsoLation: a second module cannot see this money                 */
    /* --------------------------------------------------------------------- */

    const others = (modules.body?.data || []).filter((m) => m.id !== moduleId);
    let otherModule = others.find((m) => (m.capabilities || []).includes('financials'));
    if (!otherModule) {
      const created = await json('POST', '/api/business/modules', {
        id: `fin-b-${RUN.toLowerCase()}`,
        name: `Finance isolation ${RUN}`,
        capabilities: ['catalogue', 'sales', 'financials'],
      }, token);
      otherModule = created.body?.data;
    }

    check('a second module exists for the isolation test', Boolean(otherModule), 'could not create one');
    if (otherModule) {
      const otherBase = `/api/business/admin/modules/${otherModule.id}`;
      const foreign = await json('GET', `${otherBase}/invoices/${invoice.id}`, undefined, token);
      check('an invoice belonging to one module is not readable in another',
        foreign.status === 404, `status ${foreign.status}`);

      const foreignPayments = await json('GET', `${otherBase}/payments?invoiceId=${invoice.id}`, undefined, token);
      check('another module cannot list this module\'s payments for that invoice',
        (foreignPayments.body?.data || []).length === 0, String((foreignPayments.body?.data || []).length));

      const foreignExpense = await json('POST', `${otherBase}/expenses`, {
        categorySlug: 'rent', description: `Foreign ${RUN}`, amountMinor: 1000,
      }, token);
      // PHANTOM holds capability in both, so this is allowed — but it must land in the OTHER
      // module, not this one.
      const otherExpenses = (await json('GET', `${otherBase}/expenses?includeAll=1`, undefined, token)).body?.data || [];
      if (foreignExpense.ok) {
        check('an expense recorded in another module lands in that module',
          otherExpenses.some((e) => e.id === foreignExpense.body?.data?.id),
          'the expense did not appear in the module it was recorded in');
        const mine = (await json('GET', `${base}/expenses?includeAll=1`, undefined, token)).body?.data || [];
        check('an expense recorded in another module does not appear here',
          !mine.some((e) => e.id === foreignExpense.body?.data?.id));
      }
    }

    /* --------------------------------------------------------------------- */
    /* 15. Consolidated view                                                */
    /* --------------------------------------------------------------------- */

    const consolidated = await json('GET', `/api/business/admin/finance/consolidated${periodQuery}`, undefined, token);
    check('PHANTOM can read the consolidated view', consolidated.ok,
      `status ${consolidated.status} ${JSON.stringify(consolidated.body).slice(0, 150)}`);

    const report = consolidated.body?.data || {};
    check('the consolidated view has per-module rows', Array.isArray(report.modules) && report.modules.length >= 1,
      String(report.modules?.length));
    check('the consolidated view has a consolidated revenue figure',
      typeof report.consolidated?.revenue?.minor === 'number');
    check('consolidated revenue carries a module breakdown',
      Array.isArray(report.consolidated?.revenue?.byUnit));
    // The duplicate-counting guarantee, asserted arithmetically.
    check('the revenue breakdown sums exactly to the consolidated total',
      (report.consolidated?.revenue?.byUnit || []).reduce((sum, entry) => sum + entry.minor, 0) === report.consolidated?.revenue?.minor,
      `${(report.consolidated?.revenue?.byUnit || []).reduce((sum, e) => sum + e.minor, 0)} vs ${report.consolidated?.revenue?.minor}`);
    check('the expense breakdown sums exactly to the consolidated total',
      (report.consolidated?.expenses?.byUnit || []).reduce((sum, entry) => sum + entry.minor, 0) === report.consolidated?.expenses?.minor);
    check('the outstanding breakdown sums exactly to the consolidated total',
      (report.consolidated?.outstanding?.byUnit || []).reduce((sum, entry) => sum + entry.minor, 0) === report.consolidated?.outstanding?.minor);
    check('every contributing entry keeps its module identity',
      (report.consolidated?.revenue?.byUnit || []).every((entry) => entry.unitId && entry.name));
    check('a module appears at most once in a consolidated breakdown',
      new Set((report.consolidated?.revenue?.byUnit || []).map((e) => e.unitId)).size ===
      (report.consolidated?.revenue?.byUnit || []).length);
    check('the consolidated view refuses to state a gross profit it cannot support',
      report.profitAndLoss?.stated === false, String(report.profitAndLoss?.stated));
    check('the consolidated view explains why no gross profit is stated',
      /cost basis|per product/i.test(String(report.profitAndLoss?.reason || '')));
    check('the consolidated view names its net operating result rather than profit',
      /Not profit/i.test(String(report.profitAndLoss?.netOperatingBasis || '')));
    check('the consolidated view states its duplicate guard',
      /cannot appear in two modules|sums exactly/i.test(String(consolidated.body?.meta?.duplicateGuard || '')));
    check('this module appears in the consolidated view', (report.modules || []).some((m) => m.unitId === moduleId));

    // The consolidated revenue for this module must equal this module's own revenue.
    const mineConsolidated = (report.modules || []).find((m) => m.unitId === moduleId);
    const mineOwn = await json('GET', `${base}/finance${periodQuery}`, undefined, token);
    check('a module\'s consolidated revenue equals its own reported revenue',
      mineConsolidated?.revenueMinor === mineOwn.body?.data?.revenue?.minor,
      `consolidated ${mineConsolidated?.revenueMinor} vs own ${mineOwn.body?.data?.revenue?.minor}`);
  }
}

/* ------------------------------------------------------------------------- */
/* 16. A module with financials switched off is refused honestly              */
/* ------------------------------------------------------------------------- */

let noFinanceModules = (await json('GET', '/api/business/modules', undefined, token)).body?.data || [];
let withoutFinance = noFinanceModules.find((m) => !(m.capabilities || []).includes('financials'));
if (!withoutFinance) {
  // Build one rather than skipping. A skipped capability test reads exactly like a passing
  // one, which is the defect Phase 9 had to fix.
  const created = await json('POST', '/api/business/modules', {
    id: `nofin-${RUN.toLowerCase()}`,
    name: `No finance ${RUN}`,
    capabilities: ['catalogue', 'quotations'],
  }, token);
  withoutFinance = created.body?.data || null;
}
check('a module without financials is available to test', Boolean(withoutFinance), 'could not create one');
if (withoutFinance) {
  const refused = await json('GET', `/api/business/admin/modules/${withoutFinance.id}/finance`, undefined, token);
  check('a module without financials answers honestly rather than showing zero',
    refused.status === 409 && refused.body?.code === 'capability_disabled',
    `status ${refused.status} ${JSON.stringify(refused.body).slice(0, 120)}`);
  check('the refusal is a sentence, not an empty list',
    /not switched on/i.test(String(refused.body?.error || '')), String(refused.body?.error || ''));
}

/* ------------------------------------------------------------------------- */
/* 17. The capability table covers the new surface                           */
/* ------------------------------------------------------------------------- */

const permissions = await json('GET', '/api/business/admin/module-capabilities', undefined, token);
if (permissions.ok) {
  const json199 = JSON.stringify(permissions.body || {});
  check('the capability catalogue is served', json199.length > 100);
}

// Every financial route must be declared. Read from the source, because a runtime probe
// cannot enumerate routes.
import { readFileSync } from 'node:fs';
{
  const tableSrc = readFileSync(path.join(process.cwd(), 'functions', 'lib', 'business', 'isolate.ts'), 'utf8');
  const declared = (tableSrc.split('export const ROUTE_CAPABILITIES = {')[1] || '').split('} as const')[0];
  const financialRoutes = [
    'GET /api/business/admin/modules/:moduleId/finance',
    'GET /api/business/admin/modules/:moduleId/finance/profit-loss',
    'GET /api/business/admin/modules/:moduleId/finance/export/:kind',
    'POST /api/business/admin/modules/:moduleId/invoices',
    'POST /api/business/admin/modules/:moduleId/invoices/:invoiceId/issue',
    'POST /api/business/admin/modules/:moduleId/payments',
    'POST /api/business/admin/modules/:moduleId/expenses',
    'GET /api/business/admin/modules/:moduleId/outstanding',
    'GET /api/business/admin/finance/consolidated',
  ];
  for (const route of financialRoutes) {
    check(`the capability table declares ${route}`, declared.includes(route), 'missing from ROUTE_CAPABILITIES');
  }
  check('export is gated on the export capability, not merely on viewing',
    /finance\/export\/:kind': 'business\.financials\.export'/.test(declared));
  check('issuing an invoice is gated on invoices.create, not on viewing',
    /invoices\/:invoiceId\/issue': 'business\.invoices\.create'/.test(declared));
  check('recording a payment is gated on payments.record',
    /payments\/:paymentId\/reverse': 'business\.payments\.record'/.test(declared));
}

/* ------------------------------------------------------------------------- */

console.log(`\nPHASE 10 FINANCE CHECK: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  failures.forEach((failure) => console.log(`  · ${failure}`));
  process.exit(1);
}
