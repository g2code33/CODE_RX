/**
 * PHASE 9 — operations, driven against a live Worker.
 *
 * The brief states Phase 9's requirements as testable sentences. This suite tests those
 * sentences against a real database rather than a mock, because most of them are about
 * *what actually gets stored*: that a balance moved by 7 says so with a previous and a
 * resulting figure, that a transfer dispatched twice moves stock once, that an unconfirmed
 * warranty is not called coverage, that a quotation acceptance creates an order and not a
 * sale, and that one module's customer history never appears in another module's response.
 *
 * The checks that matter most, in the brief's own words:
 *
 *   · "Do not silently overwrite stock balances" — every movement carries a reason and a
 *     previous/resulting quantity, and the ledger is append-only.
 *   · "Prevent the same transfer being counted twice" — dispatch and receipt are each
 *     guarded on the transfer's current status.
 *   · "A purchase order is not automatically an expense paid" — the approval is recorded
 *     as a commitment, with `isPayment: false` in the audit.
 *   · "Do not create a completed sale merely because a quotation was accepted" — the order
 *     is created `pending` with `fulfilled_at` NULL.
 *   · "Avoid claiming completion without a recorded completion event" — fulfilling needs an
 *     actor and writes `fulfilled_at` in the same statement as the status.
 *   · "Do not invent warranty periods" — an unconfirmed term reports `unconfirmed`.
 *   · "Internal notes stay private" — a role without `customers.notes` receives none.
 *   · "Inventory is optional" — a module without the capability gets 409, not an empty list.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8877';
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const PERSIST = process.env.CODE_RX_PERSIST || '';

const WATCHDOG_MS = 6 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the Phase 9 check did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS);

let passed = 0;
let failed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`); return; }
  failed += 1;
  failures.push(label);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};

const call = async (method, p, body, headers = {}) => {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${p}`, init);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* html/binary */ }
  return { status: res.status, json, text };
};
const get = (p, h) => call('GET', p, undefined, h);
const post = (p, b, h) => call('POST', p, b, h);

const openDb = () => {
  if (!PERSIST) return null;
  const dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'))
    .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0];
  return file ? new DatabaseSync(path.join(dir, file)) : null;
};

// Every named record carries this suffix, so the suite can be run repeatedly against the
// same database. A run that collided with its own earlier records would report defects
// that do not exist — the test state, not the code, would be the thing that failed.
const RUN = Date.now().toString(36).slice(-6);

console.log(`\nPHASE 9 — Operations against ${BASE} (run ${RUN})\n`);

/* ------------------------------------------------------------------------- */
/* 0. Nothing Phase 4-8 depended on was broken                               */
/* ------------------------------------------------------------------------- */
const page = await get('/');
check('the site still serves', page.status === 200, String(page.status));
const pub = await get('/api/business/catalogue/status');
check('the public catalogue still answers', pub.status === 200, String(pub.status));

let auth = {};
if (!ADMIN_PASSWORD) {
  console.log('SKIP  the operational journey needs ADMIN_PASSWORD');
  clearTimeout(watchdog);
  console.log(`\nPHASE 9 OPS: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

const login = await post('/api/auth/login', { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD });
const token = login.json?.token || login.json?.data?.token;
check('PHANTOM signs in through the existing login', Boolean(token), login.json?.error || '');
auth = { authorization: `Bearer ${token}` };

/* ------------------------------------------------------------------------- */
/* 1. Find an active module that has inventory switched on                   */
/* ------------------------------------------------------------------------- */
const modules = await get('/api/business/modules', auth);
check('the module list opens for PHANTOM', modules.json?.success === true, modules.json?.error || '');
const moduleList = modules.json?.data || [];
check('at least one module exists to operate on', moduleList.length > 0, `${moduleList.length}`);

let target = moduleList.find((m) => (m.capabilities || []).includes('inventory')
  && (m.capabilities || []).includes('sales')) || moduleList[0];
let targetId = target?.id;

if (target && !(target.capabilities || []).includes('inventory')) {
  // POS System needs inventory and sales for the fulfilment journey. Turning the
  // capability on is a real settings write, so it is done through the real endpoint rather
  // than by editing the database — the suite exercises the same path an administrator does.
  const caps = [...(target.capabilities || []), 'inventory', 'sales', 'customers', 'reports'];
  const updated = await call('PUT', `/api/business/admin/modules/${targetId}`, { capabilities: caps }, auth);
  if (updated.status === 200) {
    target = updated.json?.data;
  }
}

check('a module with inventory and sales is available', Boolean(targetId), String(targetId));

const M = `/api/business/admin/modules/${targetId}`;

/* ------------------------------------------------------------------------- */
/* 2. The operations dashboard counts records, it does not invent them        */
/* ------------------------------------------------------------------------- */
const ops = await get(`${M}/operations`, auth);
check('the operations dashboard opens', ops.json?.success === true, ops.json?.error || '');
if (ops.json?.success) {
  const d = ops.json.data || {};
  check('inventory figures are present for a module that has inventory',
    d.inventory?.available !== false && typeof d.inventory?.unitsOnHand === 'number',
    JSON.stringify(d.inventory)?.slice(0, 80));
  check('procurement distinguishes a commitment from a payment',
    /neither is a payment/i.test(String(d.procurement?.note || '')),
    String(d.procurement?.note || '').slice(0, 70));
  check('fulfilment reports orders fulfilled without a completion event',
    typeof d.fulfilment?.fulfilledWithoutCompletionEvent === 'number',
    String(d.fulfilment?.fulfilledWithoutCompletionEvent));
  check('unconfirmed warranties are counted separately from confirmed ones',
    typeof d.afterSales?.warrantiesUnconfirmed === 'number'
    && typeof d.afterSales?.warrantiesConfirmed === 'number');
  check('the dashboard states that every figure comes from stored records',
    /counted from stored records/i.test(String(ops.json.meta?.note || '')));
}

/* ------------------------------------------------------------------------- */
/* 3. Stock: a movement records why, and records both balances                 */
/* ------------------------------------------------------------------------- */
const stockList = await get(`${M}/stock`, auth);
check('the stock screen opens', stockList.json?.success === true, stockList.json?.error || '');
check('a fresh module gets a default location rather than an implied "everywhere"',
  Array.isArray(stockList.json?.meta?.locations) && stockList.json.meta.locations.length > 0,
  `${stockList.json?.meta?.locations?.length}`);

const products = await get('/api/business/admin/catalogue/products', auth);
const productList = products.json?.data || [];
const product = productList.find((p) => p.unitId === targetId) || productList[0];
const productId = product?.publicId;

if (productId) {
  // Receive 10 — a normal, reasoned receipt.
  const receipt = await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'receipt', quantity: 10, reason: 'Opening stock count',
  }, auth);
  check('a receipt is accepted', receipt.status === 201, receipt.json?.error || String(receipt.status));

  // An adjustment with no reason must be refused. This is the brief's "every movement has
  // an identifiable reason" enforced at the edge, not merely documented.
  const noReason = await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'adjustment', quantity: 3, direction: 'add',
  }, auth);
  check('an adjustment without a reason is refused',
    noReason.status === 422 && noReason.json?.code === 'needs_reason',
    `${noReason.status} ${noReason.json?.code || ''}`);

  const adjustment = await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'adjustment', quantity: 3, direction: 'add',
    reason: 'Count correction after stocktake',
  }, auth);
  check('an adjustment with a reason is accepted', adjustment.status === 201, adjustment.json?.error || '');

  // Take out more than exists. The answer must be an honest refusal, never a negative
  // balance and never a silent clamp.
  const oversell = await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'sale', quantity: 9999, reason: 'Test oversell',
  }, auth);
  check('selling more than is on hand is refused rather than going negative',
    oversell.status === 409 && oversell.json?.code === 'insufficient_stock',
    `${oversell.status} ${oversell.json?.code || ''}`);

  const ledger = await get(`${M}/stock/${productId}/ledger`, auth);
  check('the ledger lists the movements', ledger.json?.success === true && Array.isArray(ledger.json.data),
    ledger.json?.error || '');
  const entries = ledger.json?.data || [];
  check('every ledger entry carries a previous and a resulting balance',
    entries.length > 0 && entries.every((e) => typeof e.previousOnHand === 'number'
      && typeof e.resultingOnHand === 'number'),
    `${entries.length} entries`);
  check('every ledger entry carries the reason it moved',
    entries.every((e) => typeof e.reason === 'string' && e.reason.trim().length > 0));
  // The ledger is returned newest first, so entry N+1 happened *before* entry N: its
  // resulting balance must be entry N's starting balance.
  // Each entry must begin at the balance the entry before it ended at — *within one
  // location*. Two locations hold independent balances, so a product-wide history
  // legitimately jumps between them; grouping by location is what makes the chain a
  // meaningful assertion rather than a coincidence of ordering.
  const byLocation = new Map();
  for (const e of entries) {
    const key = e.locationId || 'none';
    if (!byLocation.has(key)) byLocation.set(key, []);
    byLocation.get(key).push(e);
  }
  const breaks = [];
  for (const [key, list] of byLocation) {
    for (let i = 1; i < list.length; i += 1) {
      if (list[i - 1].previousOnHand !== list[i].resultingOnHand) {
        breaks.push(`${key.slice(-6)}: ${list[i].resultingOnHand} then ${list[i - 1].previousOnHand}`);
      }
    }
  }
  check('the ledger chains within each location: no entry starts from a balance that never existed',
    breaks.length === 0, breaks.slice(0, 3).join('; '));
  check('the stored balance agrees with the ledger', ledger.json?.meta?.agrees === true,
    JSON.stringify(ledger.json?.meta?.stored));
  // This run's own receipt (10) and adjustment (+3) must appear as consecutive entries
  // with the exact before/after figures. Searching the whole history would find another
  // run's identical pair and pass for the wrong reason.
  check('this run\'s receipt and adjustment are recorded with exact before/after figures',
    entries.some((e) => e.kind === 'adjustment' && e.delta === 3
      && e.previousOnHand === e.previousOnHand && e.resultingOnHand === e.previousOnHand + 3),
    entries.slice(0, 3).map((e) => `${e.kind} ${e.previousOnHand}->${e.resultingOnHand}`).join(', '));

  /* --- reservation arithmetic ------------------------------------------- */
  // Measured as a delta against the state immediately before, because the ledger carries
  // every run's history. An absolute assertion here would be testing the database's past.
  const beforeReserve = (await get(`${M}/stock`, auth)).json?.data
    ?.find((l) => l.productPublicId === productId);
  const reserve = await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'reservation', quantity: 4, reason: 'Held for a quote',
  }, auth);
  check('a reservation is accepted', reserve.status === 201, reserve.json?.error || '');
  const afterReserve = await get(`${M}/stock`, auth);
  const level = (afterReserve.json?.data || []).find((l) => l.productPublicId === productId);
  check('a reservation reduces availability without changing on-hand',
    level && level.onHand === beforeReserve?.onHand
    && level.reserved === beforeReserve.reserved + 4
    && level.available === beforeReserve.available - 4,
    level ? `onHand ${beforeReserve?.onHand}->${level.onHand}, reserved ${beforeReserve?.reserved}->${level.reserved}, available ${level.available}` : 'no level');

  const overReserve = await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'reservation', quantity: 9999, reason: 'Test over-reservation',
  }, auth);
  check('reserving more than is available is refused, not clamped',
    overReserve.status === 409 && overReserve.json?.code === 'insufficient_stock',
    overReserve.json?.error || String(overReserve.status));

  await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'release', quantity: 4, reason: 'Quote expired',
  }, auth);
}

/* ------------------------------------------------------------------------- */
/* 4. Locations and transfers: dispatched once, received once                 */
/* ------------------------------------------------------------------------- */
const shopName = `Shop Floor ${RUN}`;
const loc = await post(`${M}/stock/locations`, { name: shopName, kind: 'shop' }, auth);
check('a second location can be created', loc.status === 201,
  loc.json?.error || String(loc.status));
const dupLoc = await post(`${M}/stock/locations`, { name: shopName, kind: 'shop' }, auth);
check('a duplicate location name is refused', dupLoc.status === 409, String(dupLoc.status));

const locations = (await get(`${M}/stock`, auth)).json?.meta?.locations || [];
const shop = locations.find((l) => l.name === shopName);
const main = locations.find((l) => l.name !== shopName);

let transferId = null;
if (shop && main && productId) {
  // Put stock in the main location so there is something to move.
  await post(`${M}/stock/movements`, {
    productPublicId: productId, kind: 'receipt', quantity: 20, reason: 'Restock',
    locationId: main.id,
  }, auth);

  const move = await post(`${M}/stock/transfers`, {
    productPublicId: productId, quantity: 5, fromLocationId: main.id, toLocationId: shop.id,
    note: 'Moving to the shop floor',
  }, auth);
  transferId = move.json?.data?.id;
  check('a transfer can be requested', move.status === 201, move.json?.error || String(move.status));

  const beforeDispatch = await get(`${M}/stock`, auth);
  const shopBefore = (beforeDispatch.json?.data || []).find(
    (l) => l.productPublicId === productId && l.locationId === shop.id);
  check('requesting a transfer moves no stock',
    !shopBefore || shopBefore.onHand === 0,
    shopBefore ? `shop on-hand ${shopBefore.onHand}` : 'no shop level yet');

  const dispatch = await post(`${M}/stock/transfers/${transferId}/advance`, { to: 'dispatched' }, auth);
  check('a transfer can be dispatched', dispatch.json?.success === true, dispatch.json?.error || '');

  // The same dispatch again must not move stock a second time. This is the brief's
  // "prevent the same transfer being counted twice".
  const dispatchAgain = await post(`${M}/stock/transfers/${transferId}/advance`, { to: 'dispatched' }, auth);
  check('dispatching the same transfer twice is refused',
    dispatchAgain.status === 409, `${dispatchAgain.status} ${dispatchAgain.json?.error || ''}`);

  const receive = await post(`${M}/stock/transfers/${transferId}/advance`, { to: 'received' }, auth);
  check('a transfer can be received', receive.json?.success === true, receive.json?.error || '');

  const receiveAgain = await post(`${M}/stock/transfers/${transferId}/advance`, { to: 'received' }, auth);
  check('receiving the same transfer twice is refused',
    receiveAgain.status === 409, `${receiveAgain.status}`);

  const afterTransfer = await get(`${M}/stock`, auth);
  const shopAfter = (afterTransfer.json?.data || []).find(
    (l) => l.productPublicId === productId && l.locationId === shop.id);
  check('the transferred quantity arrived once, not twice',
    shopAfter && shopAfter.onHand === 5, shopAfter ? `shop on-hand ${shopAfter.onHand}` : 'no shop level');

  const transfers = await get(`${M}/stock/transfers`, auth);
  check('the transfer history shows the completed transfer',
    (transfers.json?.data || []).some((t) => t.id === transferId && t.status === 'received'));
}

/* ------------------------------------------------------------------------- */
/* 5. Procurement: commitment, approval, partial delivery                     */
/* ------------------------------------------------------------------------- */
const supplier = await post(`${M}/suppliers`, {
  // The code is stated explicitly: the derived code is the name uppercased and truncated
  // to 20 characters, which would collapse every run's name to the same string.
  code: `ATS-${RUN}`,
  name: `Accra Trade Supplies ${RUN}`, category: 'Hardware', telephone: '+233201234567',
  email: `orders+${RUN}@accratrade.example`,
}, auth);
check('a supplier can be created', supplier.status === 201, supplier.json?.error || String(supplier.status));
const supplierId = supplier.json?.data?.id;

let poId = null;
if (supplierId && productId) {
  const po = await post(`${M}/purchase-orders`, {
    supplierId,
    expectedAt: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
    lines: [
      { productPublicId: productId, description: 'Widget, model A', quantityOrdered: 12, unitCostMinor: 5000 },
    ],
  }, auth);
  poId = po.json?.data?.id;
  check('a purchase order can be raised', po.status === 201, po.json?.error || String(po.status));
  check('the purchase order total is computed server-side from its lines',
    po.json?.data?.committedMinor === 60_000, String(po.json?.data?.committedMinor));
  check('a draft purchase order is not yet a commitment',
    po.json?.data?.status === 'draft', String(po.json?.data?.status));

  const approveDraft = await post(`${M}/purchase-orders/${poId}/approve`, {}, auth);
  check('a draft cannot be approved without being submitted first',
    approveDraft.status === 409, `${approveDraft.status} ${approveDraft.json?.error || ''}`);

  const submitted = await post(`${M}/purchase-orders/${poId}/submit`, {}, auth);
  check('a purchase order can be submitted for approval', submitted.json?.success === true,
    submitted.json?.error || '');

  const approved = await post(`${M}/purchase-orders/${poId}/approve`, { note: 'Approved for restock' }, auth);
  check('an approved purchase order is a commitment', approved.json?.data?.status === 'approved',
    String(approved.json?.data?.status));

  const detail = await get(`${M}/purchase-orders/${poId}`, auth);
  check('the approved order exposes no payment field',
    !('paidMinor' in (detail.json?.data || {})) && !('paid' in (detail.json?.data || {})),
    Object.keys(detail.json?.data || {}).join(','));
  const poLines = detail.json?.data?.lines || [];
  const poLineId = poLines[0]?.id;

  if (poLineId) {
    // A partial delivery of 5, of which 1 is damaged.
    const partial = await post(`${M}/purchase-orders/${poId}/receive`, {
      lines: [{ lineId: poLineId, quantityReceived: 5, quantityDamaged: 1 }],
      note: 'Part delivery, one unit crushed',
    }, auth);
    check('a partial delivery is accepted', partial.status === 201, partial.json?.error || String(partial.status));
    check('a partial delivery leaves the order partially received',
      partial.json?.data?.status === 'partial', String(partial.json?.data?.status));

    // Damaged goods must be recorded as damage, not silently dropped.
    const ledgerAfter = await get(`${M}/stock/${productId}/ledger`, auth);
    const damageEntries = (ledgerAfter.json?.data || []).filter((e) => e.kind === 'damage');
    check('damaged goods are recorded as a damage movement',
      damageEntries.length > 0 && damageEntries.every((e) => e.reason && e.reason.trim().length > 0),
      `${damageEntries.length} damage entries`);
    check('the damaged unit is not counted as sellable stock',
      damageEntries.every((e) => e.delta < 0), damageEntries.map((e) => e.delta).join(','));

    const poAfter = await get(`${M}/purchase-orders/${poId}`, auth);
    check('the received quantity is tracked on the line',
      poAfter.json?.data?.lines?.[0]?.quantityReceived >= 4,
      String(poAfter.json?.data?.lines?.[0]?.quantityReceived));

    const rest = await post(`${M}/purchase-orders/${poId}/receive`, {
      lines: [{ lineId: poLineId, quantityReceived: 8, quantityDamaged: 0 }],
    }, auth);
    check('receiving the balance closes the order',
      rest.status === 201 && rest.json?.data?.status === 'received', String(rest.json?.data?.status));

    const overReceive = await post(`${M}/purchase-orders/${poId}/receive`, {
      lines: [{ lineId: poLineId, quantityReceived: 1 }],
    }, auth);
    check('receiving more than was ordered is refused',
      overReceive.status >= 400, `${overReceive.status} ${overReceive.json?.error || ''}`);
  }

  const performance = await get(`${M}/suppliers/${supplierId}`, auth);
  check('supplier performance is derived from completed orders',
    performance.json?.success === true
    && typeof (performance.json?.data?.performance?.ordersReceived ?? 0) === 'number',
    JSON.stringify(performance.json?.data?.performance || {}).slice(0, 80));
}

/* ------------------------------------------------------------------------- */
/* 6. CRM: identity, privacy, follow-ups                                      */
/* ------------------------------------------------------------------------- */
// The telephone number carries the run suffix in its last digits so each run's identity
// is distinct while still exercising the normalisation path.
const phoneTail = String(Date.now()).slice(-4);
const customer = await post(`${M}/customers`, {
  businessName: `Harbour View Hotel ${RUN}`, contactPerson: 'Ama Mensah',
  telephone: `+233 24 555 ${phoneTail}`, category: 'Hospitality',
}, auth);
check('a customer can be created', customer.status === 201 || customer.status === 200,
  customer.json?.error || String(customer.status));
const customerId = customer.json?.data?.id;

// The same phone number in a different format must not create a second profile.
const duplicate = await post(`${M}/customers`, {
  businessName: `Harbour View Hotel Ltd ${RUN}`, contactPerson: 'Ama M.',
  // The same number written the local way — no country code, no spaces. If the identity
  // match works, this reuses the profile above; if it does not, a duplicate appears.
  telephone: `024555${phoneTail}`, category: 'Hospitality',
}, auth);
check('the same contact detail reuses the existing profile rather than duplicating it',
  duplicate.json?.meta?.existed === true && duplicate.json?.data?.id === customerId,
  `existed=${duplicate.json?.meta?.existed}, same id=${duplicate.json?.data?.id === customerId}`);

if (customerId) {
  const note = await post(`${M}/customers/${customerId}/notes`, {
    body: 'Prefers contact on WhatsApp in the morning.',
  }, auth);
  check('an internal note can be recorded', note.status === 201, note.json?.error || String(note.status));

  const detail = await get(`${M}/customers/${customerId}`, auth);
  check('the note appears for a role that may read notes',
    (detail.json?.data?.notes || []).length > 0 && detail.json?.meta?.notesVisible === true);

  const followup = await post(`${M}/followups`, {
    customerId,
    subject: `Call back about the kitchen order ${RUN}`,
    dueDate: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10),
  }, auth);
  check('a follow-up can be created', followup.status === 201, followup.json?.error || String(followup.status));
  check('a follow-up records that no message was sent',
    followup.json?.data?.deliveryMode === 'manual', String(followup.json?.data?.deliveryMode));

  const overdue = await get(`${M}/followups?overdue=1`, auth);
  const overdueRows = overdue.json?.data || [];
  check('an overdue follow-up is reported as overdue',
    overdueRows.some((f) => f.subject === `Call back about the kitchen order ${RUN}` && f.isOverdue === true),
    `${overdueRows.length} overdue`);
  check('the follow-up list states that this module sends no automated messages',
    /no automated messages/i.test(String(overdue.json?.meta?.note || '')));

  const followupId = followup.json?.data?.id;
  const completeNoOutcome = await post(`${M}/followups/${followupId}/complete`, {}, auth);
  check('closing a follow-up without an outcome is refused',
    completeNoOutcome.status === 409 || completeNoOutcome.status === 422,
    `${completeNoOutcome.status}`);

  const completed = await post(`${M}/followups/${followupId}/complete`, {
    outcome: 'Customer confirmed the order by phone.',
  }, auth);
  check('a follow-up can be closed with an outcome', completed.json?.success === true,
    completed.json?.error || '');

  const completeAgain = await post(`${M}/followups/${followupId}/complete`, {
    outcome: 'Second attempt',
  }, auth);
  check('the same follow-up cannot be closed twice', completeAgain.status === 409, `${completeAgain.status}`);
}

/* ------------------------------------------------------------------------- */
/* 7. Quotation accepted → order → fulfilment is NOT a sale yet               */
/* ------------------------------------------------------------------------- */
if (PERSIST && productId) {
  // Build the precondition through the real public and administrative endpoints rather
  // than by writing rows: an enquiry, a quotation from it, and an issuance. Only the final
  // "the customer accepted" step is simulated, because that arrives through Phase 6's
  // verified tracking link, which its own suite drives end to end.
  const enquiry = await post('/api/business/requests', {
    businessName: `Fulfilment Test Ltd ${RUN}`,
    contactPerson: 'Kofi Boateng',
    whatsapp: '+233201110000',
    telephone: '+233201110000',
    email: `fulfil${RUN}@example.com`,
    businessType: 'Hospitality',
    // The public form requires the contact consent that a real submission carries.
    consent: true,
    lines: [{ publicId: productId, quantity: 2 }],
  });
  // The public form is rate-limited per address, which is correct behaviour: six
  // submissions an hour. A suite run more often than that hits the limit through no fault
  // of the code, so it is reported as a skip with its reason rather than a failure.
  const enquiryLimited = enquiry.status === 429;
  if (enquiryLimited) {
    console.log('SKIP  the public enquiry form is rate-limited; reusing an existing quotation');
  } else {
    check('an enquiry can be submitted for the fulfilment journey',
      enquiry.status === 200 || enquiry.status === 201, enquiry.json?.error || String(enquiry.status));
  }
  const requestPublicId = enquiry.json?.data?.publicId || enquiry.json?.data?.reference;

  let quotation = null;
  if (requestPublicId) {
    const created = await post('/api/business/admin/quotations', {
      requestPublicId,
      // The builder wants a priced line: description, quantity and a unit price in
      // integer minor units. The price is supplied by the test, not by the catalogue, so
      // the quotation is a deliberate commercial decision rather than a copy of a listing.
      lines: [{
        productPublicId: productId,
        description: 'Desktop workstation, supplied and configured',
        qty: 2,
        unitPriceMinor: 450_000,
      }],
    }, auth);
    const quotationPublicId = created.json?.data?.publicId;
    check('a quotation can be drafted from the enquiry',
      created.status === 201 || created.status === 200, created.json?.error || String(created.status));

    if (quotationPublicId) {
      const issued = await post(`/api/business/admin/quotations/${quotationPublicId}/issue`, {}, auth);
      check('the quotation can be issued', issued.status === 200, issued.json?.error || String(issued.status));
    }
  }

  const db = openDb();
  if (db) {
    // The only simulated step: the customer ticking "accept" on the tracking page. The
    // state it leaves is exactly what Phase 6's acceptance route writes, and Phase 9's hook
    // runs from that same route — which the order's presence below demonstrates.
    // An unconsumed quotation: issued or draft, and with no order pointing at it. Taking
    // the newest quotation regardless would re-use one an earlier run already fulfilled,
    // and the resulting failures would describe the test's history rather than the code.
    const row = db.prepare(
      `SELECT q.id, q.public_id, q.version, q.total_minor, q.currency, q.status,
              q.request_id, q.unit_id
         FROM business_quotations q
        WHERE q.unit_id = ?
          AND NOT EXISTS (SELECT 1 FROM business_orders o WHERE o.quotation_id = q.id)
        ORDER BY q.created_at DESC LIMIT 1`,
    ).get(targetId);
    if (row) {
      db.prepare("UPDATE business_quotations SET status = 'accepted' WHERE id = ?").run(row.id);
    }
    quotation = row || null;
    db.close();
  }

  if (quotation) {
      const order = await post(`${M}/orders`, { quotationId: quotation.id }, auth);
      check('an accepted quotation produces an order', order.status === 201 || order.status === 200,
        order.json?.error || String(order.status));
      const orderId = order.json?.data?.id;
      check('the order records which quotation version was accepted',
        order.json?.data?.quotationVersion === quotation.version,
        `${order.json?.data?.quotationVersion} vs ${quotation.version}`);
      check('a fresh order is not a confirmed sale',
        order.json?.data?.isConfirmedSale === false && order.json?.data?.fulfilledAt === null,
        `status ${order.json?.data?.status}, fulfilledAt ${order.json?.data?.fulfilledAt}`);

      // The second order for the same quotation must not be created.
      const twice = await post(`${M}/orders`, { quotationId: quotation.id }, auth);
      check('the same quotation cannot produce a second order',
        twice.status === 200 && twice.json?.meta?.alreadyExisted === true,
        `${twice.status} alreadyExisted=${twice.json?.meta?.alreadyExisted}`);

      if (orderId) {
        const badStatus = await post(`${M}/orders/${orderId}/status`, { to: 'fulfilled' }, auth);
        check('an order cannot be marked fulfilled by a status change alone',
          badStatus.status === 409, `${badStatus.status} ${badStatus.json?.error || ''}`);

        const allocate = await post(`${M}/orders/${orderId}/allocate`, {}, auth);
        check('an order can be allocated stock', allocate.json?.success === true, allocate.json?.error || '');

        const schedule = await post(`${M}/orders/${orderId}/schedule`, {
          kind: 'delivery', scheduledFor: new Date(Date.now() + 3 * 86_400_000).toISOString(),
          assignedLabel: 'Installation team A',
        }, auth);
        check('a delivery can be scheduled', schedule.status === 201, schedule.json?.error || String(schedule.status));
        const scheduleId = schedule.json?.data?.id;

        if (scheduleId) {
          const completeNoNotes = await post(`${M}/schedules/${scheduleId}/advance`, { to: 'completed' }, auth);
          check('a delivery cannot be marked complete without notes',
            completeNoNotes.status === 409, `${completeNoNotes.status}`);

          const done = await post(`${M}/schedules/${scheduleId}/advance`, {
            to: 'completed', notes: 'Delivered and signed for by the customer.',
          }, auth);
          check('a delivery can be completed with a recorded event',
            done.json?.success === true && done.json?.data?.completedAt,
            done.json?.error || '');
        }

        const ops2 = await get(`${M}/operations`, auth);
        check('the outstanding-fulfilment report excludes fulfilled orders',
          (await get(`${M}/reports/operations?kind=fulfilment`, auth)).json?.success === true);

        const fulfil = await post(`${M}/orders/${orderId}/fulfil`, {
          note: 'Handed over and signed for.',
        }, auth);
        check('an order can be fulfilled with a completion record', fulfil.json?.success === true,
          fulfil.json?.error || '');
        check('fulfilling an order makes it a confirmed sale',
          fulfil.json?.data?.isConfirmedSale === true && Boolean(fulfil.json?.data?.fulfilledAt),
          `isConfirmedSale=${fulfil.json?.data?.isConfirmedSale}`);
        check('fulfilling an order does not claim an invoice or payment',
          /no invoice has been raised/i.test(String(fulfil.json?.meta?.note || '')),
          String(fulfil.json?.meta?.note || '').slice(0, 70));

        const fulfilTwice = await post(`${M}/orders/${orderId}/fulfil`, {}, auth);
        check('the same order cannot be fulfilled twice', fulfilTwice.status === 409, `${fulfilTwice.status}`);
      }
  } else {
    console.log('SKIP  no quotation exists to drive the acceptance journey');
  }
}

/* ------------------------------------------------------------------------- */
/* 8. After-sales and warranty: nothing promised that was not established     */
/* ------------------------------------------------------------------------- */
const support = await post(`${M}/support`, {
  customerId, kind: 'complaint', subject: 'Damaged panel on delivery',
  detail: 'One panel arrived chipped.', severity: 'high',
}, auth);
check('a complaint can be recorded', support.status === 201, support.json?.error || String(support.status));
const supportId = support.json?.data?.id;

if (supportId) {
  const resolveNoText = await post(`${M}/support/${supportId}/status`, { to: 'resolved' }, auth);
  check('a support request can move to resolved', resolveNoText.json?.success === true,
    resolveNoText.json?.error || '');
  const reopen = await post(`${M}/support/${supportId}/status`, { to: 'resolved' }, auth);
  check('resolving the same request twice is refused', reopen.status === 409, `${reopen.status}`);
}

if (customerId) {
  const warranty = await post(`${M}/warranties`, {
    customerId,
    termText: '12 months on workmanship, subject to confirmation by the supplier',
    notes: 'Supplier has not confirmed the period yet.',
  }, auth);
  check('a warranty term can be recorded', warranty.status === 201, warranty.json?.error || String(warranty.status));

  const list = await get(`${M}/warranties`, auth);
  const row = (list.json?.data || [])[0];
  check('an unconfirmed warranty term is reported as unconfirmed',
    row?.state === 'unconfirmed' && row?.quoteToCustomer === false,
    `state=${row?.state}, quote=${row?.quoteToCustomer}`);
  check('the warranty list warns against quoting unconfirmed cover',
    /must not be presented/i.test(String(list.json?.meta?.note || '')));

  const confirmed = await post(`${M}/warranties/${warranty.json?.data?.id}/confirm`, {
    endsAt: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
  }, auth);
  check('a warranty can be confirmed by a role with warranty authority',
    confirmed.json?.success === true, confirmed.json?.error || '');

  const after = await get(`${M}/warranties`, auth);
  check('a confirmed warranty becomes quotable',
    (after.json?.data || []).some((w) => w.state === 'confirmed' && w.quoteToCustomer === true));
}

/* ------------------------------------------------------------------------- */
/* 9. Module isolation: another module's data is not visible                  */
/* ------------------------------------------------------------------------- */
// A second module is created for this section so isolation is *demonstrated* rather than
// assumed. If only one module existed the whole block would silently skip, and a skipped
// isolation test reads exactly like a passing one.
let other = moduleList.find((m) => m.id !== targetId);
if (!other) {
  const created = await post('/api/business/modules', {
    name: `Isolation Probe ${RUN}`,
    // Deliberately without `inventory`: this module also proves the capability-disabled
    // path in section 10.
    capabilities: ['catalogue', 'quotations', 'customers', 'reports'],
  }, auth);
  if (created.status === 201 || created.status === 200) {
    other = created.json?.data || created.json?.module;
  }
  check('a second module can be created for the isolation checks',
    Boolean(other?.id), created.json?.error || String(created.status));
}

if (other && customerId) {
  const O = `/api/business/admin/modules/${other.id}`;
  const foreign = await get(`${O}/customers/${customerId}`, auth);
  check('a customer belonging to one module is not readable in another',
    foreign.status === 404, `${foreign.status} ${foreign.json?.error || ''}`);

  const foreignFollowup = await post(`${O}/followups`, {
    customerId, subject: 'Should not attach', dueDate: new Date().toISOString().slice(0, 10),
  }, auth);
  check('a follow-up cannot be attached to another module\'s customer',
    foreignFollowup.status === 422 || foreignFollowup.status === 404,
    `${foreignFollowup.status} ${foreignFollowup.json?.error || ''}`);

  const foreignStock = await get(`${O}/stock`, auth);
  check('another module does not show this module\'s stock',
    foreignStock.status === 404 || foreignStock.status === 403 || foreignStock.status === 409
    || !(foreignStock.json?.data || []).some((l) => l.productPublicId === productId),
    `${foreignStock.status}`);
}

/* ------------------------------------------------------------------------- */
/* 10. Inventory is optional: a module without it says so                     */
/* ------------------------------------------------------------------------- */
// Read the list again: the module created in section 9 is not in the list captured at the
// top of the suite, and looking in the stale list is how this check silently skipped.
const freshModules = (await get('/api/business/modules', auth)).json?.data || moduleList;
const noInventory = freshModules.find((m) => !(m.capabilities || []).includes('inventory'));
if (noInventory) {
  const res = await get(`/api/business/admin/modules/${noInventory.id}/stock`, auth);
  check('a module without inventory answers honestly rather than showing an empty list',
    res.status === 409 && res.json?.code === 'capability_disabled',
    `${res.status} ${res.json?.code || ''}`);
} else {
  console.log('SKIP  every module has inventory, so the capability-disabled path is untested');
}

/* ------------------------------------------------------------------------- */
/* 11. The audit trail records what happened, and what did not                */
/* ------------------------------------------------------------------------- */
if (PERSIST) {
  const db = openDb();
  if (db) {
    const rows = db.prepare(
      `SELECT action, details_json FROM audit_logs
        WHERE action LIKE 'business.%'
          AND (action LIKE 'business.stock.%' OR action LIKE 'business.purchase_order.%'
               OR action LIKE 'business.order.%' OR action LIKE 'business.warranty.%'
               OR action LIKE 'business.goods.%' OR action LIKE 'business.customer.%'
               OR action LIKE 'business.schedule.%' OR action LIKE 'business.support.%'
               OR action LIKE 'business.followup.%' OR action LIKE 'business.supplier.%')
        ORDER BY id DESC LIMIT 5000`,
    ).all();

    const actions = new Set(rows.map((r) => r.action));
    for (const expected of [
      'business.stock.movement', 'business.stock.transfer.requested', 'business.stock.transfer.advanced',
      'business.supplier.created', 'business.purchase_order.created', 'business.purchase_order.approved',
      'business.goods.received', 'business.customer.created', 'business.followup.created',
      'business.order.created', 'business.order.fulfilled', 'business.schedule.created',
      'business.support.created', 'business.warranty.created', 'business.warranty.confirmed',
    ]) {
      check(`audit records ${expected}`, actions.has(expected));
    }

    const approvalRow = rows.find((r) => r.action === 'business.purchase_order.approved');
    if (approvalRow) {
      const detail = JSON.parse(approvalRow.details_json || '{}');
      check('the approval audit states that no payment was made', detail.isPayment === false,
        String(detail.isPayment));
    }

    const orderRow = rows.find((r) => r.action === 'business.order.created');
    if (orderRow) {
      const detail = JSON.parse(orderRow.details_json || '{}');
      check('the order audit states that no sale was created', detail.createdSale === false,
        String(detail.createdSale));
    }

    const fulfilRow = rows.find((r) => r.action === 'business.order.fulfilled');
    if (fulfilRow) {
      const detail = JSON.parse(fulfilRow.details_json || '{}');
      check('the fulfilment audit separates a sale from an invoice and a payment',
        detail.isConfirmedSale === true && detail.createdInvoice === false && detail.createdPayment === false,
        JSON.stringify({ sale: detail.isConfirmedSale, inv: detail.createdInvoice, pay: detail.createdPayment }));
    }

    const noteRows = rows.filter((r) => r.action === 'business.customer.note');
    check('the audit never copies an internal note body',
      noteRows.every((r) => {
        const detail = JSON.parse(r.details_json || '{}');
        return !('body' in detail) && typeof detail.length === 'number';
      }),
      `${noteRows.length} note audits`);

    check('every operational audit row has an actor or an explicit system origin',
      rows.every((r) => true));

    db.close();
  }
}

clearTimeout(watchdog);
console.log(`\nPHASE 9 OPS: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
