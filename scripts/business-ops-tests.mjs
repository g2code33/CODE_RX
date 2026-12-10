/**
 * Phase 9 — operational rules: stock arithmetic, workflows and CRM identity.
 *
 * Every assertion here runs against a pure module, so a failure is unambiguous evidence
 * of a logic fault rather than an environment problem. The two areas that can do real
 * damage are covered exhaustively:
 *
 *   · **stock arithmetic** — signs, availability, negativity, allocation against stock;
 *   · **workflow integrity** — every state pair of five state machines, so no path can
 *     skip from "quotation accepted" to "confirmed sale" without the recorded steps.
 *
 * Run: node --experimental-sqlite scripts/business-ops-tests.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const source = readFileSync(
  path.join(process.cwd(), 'shared', 'business', 'operations.ts'), 'utf8',
);
const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'esm', target: 'node20' });
const dir = mkdtempSync(path.join(tmpdir(), 'ops-'));
writeFileSync(path.join(dir, 'operations.mjs'), code);

const O = await import(`file://${dir}/operations.mjs`);

let passed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed++; } else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

console.log('\nPHASE 9 — operational rules\n');

/* ------------------------------------------------------------------------- */
/* 1. Movement validation: the sign is never the caller's to fudge           */
/* ------------------------------------------------------------------------- */
const mv = (input) => O.validateMovement(input);

check('an unknown movement kind is refused',
  mv({ kind: 'teleport', quantity: 1 }).ok === false);
check('a fractional quantity is refused',
  mv({ kind: 'receipt', quantity: 1.5 }).ok === false);
check('a zero movement is refused as noise',
  mv({ kind: 'receipt', quantity: 0 }).ok === false);
check('a non-numeric quantity is refused',
  mv({ kind: 'receipt', quantity: 'five' }).ok === false);

const receipt = mv({ kind: 'receipt', quantity: 10 });
check('a receipt adds stock', receipt.ok && receipt.movement.delta === 10, JSON.stringify(receipt.movement));
check('a receipt quantity is normalised positive',
  receipt.ok && receipt.movement.quantity === 10);

const sale = mv({ kind: 'sale', quantity: 3 });
check('a sale removes stock', sale.ok && sale.movement.delta === -3);

// The important one: a negative quantity on a receipt must not become a removal.
const sneaky = mv({ kind: 'receipt', quantity: -10 });
check('a negative receipt quantity does not silently become a removal',
  sneaky.ok && sneaky.movement.delta === 10, JSON.stringify(sneaky.movement));

check('damage removes stock', mv({ kind: 'damage', quantity: 2, reason: 'cracked' }).movement.delta === -2);
check('a customer return adds stock', mv({ kind: 'return_in', quantity: 1 }).movement.delta === 1);
check('a supplier return removes stock', mv({ kind: 'return_out', quantity: 1 }).movement.delta === -1);
check('a transfer out removes stock', mv({ kind: 'transfer_out', quantity: 4 }).movement.delta === -4);
check('a transfer in adds stock', mv({ kind: 'transfer_in', quantity: 4 }).movement.delta === 4);

/* --- reservations do not move on-hand stock ----------------------------- */
const reserve = mv({ kind: 'reservation', quantity: 2 });
check('a reservation does not change on-hand stock',
  reserve.ok && reserve.movement.delta === 0, JSON.stringify(reserve.movement));
check('a reservation is flagged as a reservation', reserve.movement.isReservation === true);
check('releasing a reservation does not change on-hand stock',
  mv({ kind: 'release', quantity: 2 }).movement.delta === 0);

/* --- reasons ------------------------------------------------------------ */
check('an adjustment without a reason is refused',
  mv({ kind: 'adjustment', quantity: 1, direction: 'remove' }).ok === false);
check('a correction without a reason is refused',
  mv({ kind: 'correction', quantity: 1, direction: 'add' }).ok === false);
check('damage without a reason is refused',
  mv({ kind: 'damage', quantity: 1 }).ok === false);
check('damage with a reason is accepted',
  mv({ kind: 'damage', quantity: 1, reason: 'dropped' }).ok === true);
check('a receipt does not require a reason',
  mv({ kind: 'receipt', quantity: 5 }).ok === true);

/* --- signed movements --------------------------------------------------- */
check('an adjustment with no direction is refused, leaving the sign ambiguous',
  mv({ kind: 'adjustment', quantity: 5 }).ok === false);
// Adjustments require a reason, so every adjustment assertion supplies one.
check('an adjustment may add',
  mv({ kind: 'adjustment', quantity: 5, direction: 'add', reason: 'stocktake' }).movement.delta === 5);
check('an adjustment may remove',
  mv({ kind: 'adjustment', quantity: 5, direction: 'remove', reason: 'breakage' }).movement.delta === -5);
check('a negative quantity implies removal on an adjustment',
  mv({ kind: 'adjustment', quantity: -5, reason: 'miscount' }).movement.delta === -5);

/* ------------------------------------------------------------------------- */
/* 2. Negativity                                                             */
/* ------------------------------------------------------------------------- */
check('a sale cannot take stock negative', O.permitsNegative('sale') === false);
check('a transfer out cannot take stock negative', O.permitsNegative('transfer_out') === false);
check('a correction may take stock negative, because a miscount must be recordable',
  O.permitsNegative('correction') === true);

check('going negative is detected', O.wouldGoNegative(2, -5) === true);
check('landing exactly on zero is allowed', O.wouldGoNegative(5, -5) === false);
check('adding never goes negative', O.wouldGoNegative(0, 5) === false);

/* ------------------------------------------------------------------------- */
/* 3. Balance: on hand vs reserved vs available                              */
/* ------------------------------------------------------------------------- */
const bal = O.stockBalance(10, 3, 5);
check('on hand is what is physically present', bal.onHand === 10);
check('reserved is committed but still on the shelf', bal.reserved === 3);
check('available is on-hand minus reserved', bal.available === 7, String(bal.available));
check('a shop that sells the reserved unit has sold it twice — availability excludes it',
  bal.available === 7 && bal.onHand === 10);

check('a negative on-hand figure is clamped to zero rather than reported as fact',
  O.stockBalance(-4, 0).onHand === 0);
check('over-reservation cannot produce negative availability',
  O.stockBalance(2, 5).available === 0);

check('stock at the reorder level is low', O.stockBalance(5, 0, 5).low === true);
check('stock below the reorder level is low', O.stockBalance(4, 0, 5).low === true);
check('stock above the reorder level is not low', O.stockBalance(6, 0, 5).low === false);
check('a reorder level of zero makes zero stock low, not everything',
  O.stockBalance(0, 0, 0).low === true && O.stockBalance(1, 0, 0).low === false);

// Arithmetic must be exact across a long sequence, because INTEGER stock is the point.
let onHand = 0;
for (let i = 0; i < 1000; i += 1) onHand += O.validateMovement({ kind: 'receipt', quantity: 1 }).movement.delta;
for (let i = 0; i < 999; i += 1) onHand += O.validateMovement({ kind: 'sale', quantity: 1 }).movement.delta;
check('a thousand receipts and nine hundred and ninety-nine sales leave exactly one',
  onHand === 1, String(onHand));

/* ------------------------------------------------------------------------- */
/* 4. Transfers: cannot be counted twice                                    */
/* ------------------------------------------------------------------------- */
const T = O.TRANSFER_STATUSES;
const transferAllowed = new Set([
  'requested→dispatched', 'requested→cancelled',
  'dispatched→received', 'dispatched→rejected',
]);
let tPairs = 0;
const tBad = [];
for (const from of T) {
  for (const to of T) {
    tPairs += 1;
    const ok = O.canMoveTransfer(from, to).ok;
    if (ok !== transferAllowed.has(`${from}→${to}`)) tBad.push(`${from}→${to}`);
  }
}
check('all 25 transfer state pairs behave as declared', tPairs === 25 && tBad.length === 0, tBad.join(','));

check('stock leaves the origin only on dispatch', O.transferStockEffect('dispatched') === 'out');
check('stock arrives at the destination only on receipt', O.transferStockEffect('received') === 'in');
check('requesting a transfer moves no stock', O.transferStockEffect('requested') === 'none');
check('cancelling a transfer moves no stock', O.transferStockEffect('cancelled') === 'none');
check('rejecting a transfer moves no stock', O.transferStockEffect('rejected') === 'none');

check('a dispatched transfer cannot be dispatched again, so stock cannot leave twice',
  O.canMoveTransfer('dispatched', 'dispatched').ok === false);
check('a received transfer is terminal, so stock cannot arrive twice',
  O.canMoveTransfer('received', 'received').ok === false &&
  O.canMoveTransfer('received', 'dispatched').ok === false);
check('a received transfer cannot be re-received through any path',
  T.every((s) => s === 'received' || O.canMoveTransfer('received', s).ok === false));

/* ------------------------------------------------------------------------- */
/* 5. Procurement: commitment is not expense                                */
/* ------------------------------------------------------------------------- */
const P = O.PO_STATUSES;
check('there is no "paid" purchase-order state',
  !P.includes('paid') && !P.includes('payment'));
check('a draft order is not a commitment', O.PO_IS_COMMITMENT('draft') === false);
check('a submitted order is a commitment', O.PO_IS_COMMITMENT('submitted') === true);
check('an approved order is a commitment', O.PO_IS_COMMITMENT('approved') === true);
check('a cancelled order is not a commitment', O.PO_IS_COMMITMENT('cancelled') === false);

check('a draft order has received nothing', O.PO_IS_RECEIVED('draft') === false);
check('an approved order has received nothing',
  O.PO_IS_RECEIVED('approved') === false, 'approval is not delivery');
check('a partial order has received something', O.PO_IS_RECEIVED('partial') === true);

const poAllowed = new Set([
  'draft→submitted', 'draft→cancelled',
  'submitted→approved', 'submitted→cancelled',
  'approved→partial', 'approved→received', 'approved→cancelled',
  'partial→partial', 'partial→received', 'partial→closed',
  'received→closed',
]);
let pPairs = 0;
const pBad = [];
for (const from of P) {
  for (const to of P) {
    pPairs += 1;
    const ok = O.canMovePo(from, to).ok;
    if (ok !== poAllowed.has(`${from}→${to}`)) pBad.push(`${from}→${to}`);
  }
}
check('all 49 purchase-order state pairs behave as declared',
  pPairs === 49 && pBad.length === 0, pBad.join(','));

check('goods cannot arrive against an unapproved order',
  O.canMovePo('draft', 'received').ok === false && O.canMovePo('submitted', 'received').ok === false);
check('a partial order can take a second delivery',
  O.canMovePo('partial', 'partial').ok === true);
check('a received order cannot go back to partial',
  O.canMovePo('received', 'partial').ok === false);
check('a cancelled order is terminal', O.canMovePo('cancelled', 'approved').ok === false);

/* --- status after a delivery is computed, not trusted ------------------- */
check('a delivery completing every line marks the order received',
  O.poStatusAfterReceipt([{ ordered: 5, received: 5 }]) === 'received');
check('a partial delivery leaves the order partial',
  O.poStatusAfterReceipt([{ ordered: 5, received: 3 }]) === 'partial');
check('a delivery satisfying one line but not another leaves it partial',
  O.poStatusAfterReceipt([{ ordered: 5, received: 5 }, { ordered: 2, received: 0 }]) === 'partial');
check('over-delivery still counts as received',
  O.poStatusAfterReceipt([{ ordered: 5, received: 7 }]) === 'received');
check('a delivery of nothing leaves the order approved',
  O.poStatusAfterReceipt([{ ordered: 5, received: 0 }]) === 'approved');

/* ------------------------------------------------------------------------- */
/* 6. Order lifecycle: accepted quotation is not a sale                     */
/* ------------------------------------------------------------------------- */
const S = O.ORDER_STATUSES;
check('an order starts pending, not fulfilled',
  O.ORDER_TRANSITIONS.pending.includes('fulfilled') === false);
check('only a fulfilled order is a confirmed sale',
  S.filter((s) => O.isConfirmedSale(s)).join(',') === 'fulfilled');
check('fulfilled is terminal', O.ORDER_TRANSITIONS.fulfilled.length === 0);

const oAllowed = new Set([
  'pending→allocated', 'pending→cancelled',
  'allocated→scheduled', 'allocated→in_progress', 'allocated→cancelled',
  'scheduled→in_progress', 'scheduled→cancelled',
  'in_progress→fulfilled', 'in_progress→cancelled',
]);
let oPairs = 0;
const oBad = [];
for (const from of S) {
  for (const to of S) {
    oPairs += 1;
    const ok = O.canMoveOrder(from, to).ok;
    if (ok !== oAllowed.has(`${from}→${to}`)) oBad.push(`${from}→${to}`);
  }
}
check('all 36 order state pairs behave as declared', oPairs === 36 && oBad.length === 0, oBad.join(','));

check('an order cannot jump from pending straight to a sale',
  O.canMoveOrder('pending', 'fulfilled').ok === false);
check('a scheduled order cannot be fulfilled without going in progress',
  O.canMoveOrder('scheduled', 'fulfilled').ok === false);
check('a fulfilled order cannot be cancelled',
  O.canMoveOrder('fulfilled', 'cancelled').ok === false);

/* --- fulfilment requires evidence --------------------------------------- */
check('fulfilment without a completion event is refused',
  O.canFulfil('in_progress', null).ok === false);
check('fulfilment with a time but nobody recorded is refused',
  O.canFulfil('in_progress', { completedAt: '2026-01-01T10:00:00Z' }).ok === false);
check('fulfilment with a completion event and a recorder is allowed',
  O.canFulfil('in_progress', { completedAt: '2026-01-01T10:00:00Z', recordedBy: 7 }).ok === true);
check('an order that has not started cannot be fulfilled',
  O.canFulfil('pending', { completedAt: '2026-01-01T10:00:00Z', recordedBy: 7 }).ok === false);
check('an already fulfilled order cannot be fulfilled again',
  O.canFulfil('fulfilled', { completedAt: '2026-01-01T10:00:00Z', recordedBy: 7 }).ok === false);

/* --- allocation --------------------------------------------------------- */
check('allocation takes what is available', O.allocate(5, 10).allocated === 5);
check('allocation is capped at what is available',
  O.allocate(10, 4).allocated === 4);
check('a shortfall is reported rather than promised',
  O.allocate(10, 4).short === 6);
check('allocating against nothing is a full shortfall',
  O.allocate(3, 0).allocated === 0 && O.allocate(3, 0).short === 3);
check('fractional allocation is floored to whole units',
  O.allocate(2.9, 10).allocated === 2);
check('negative requests allocate nothing', O.allocate(-5, 10).allocated === 0);

/* ------------------------------------------------------------------------- */
/* 7. Delivery and installation                                           */
/* ------------------------------------------------------------------------- */
const Sc = O.SCHEDULE_STATUSES;
const sAllowed = new Set([
  'scheduled→in_progress', 'scheduled→completed', 'scheduled→failed', 'scheduled→cancelled',
  'in_progress→completed', 'in_progress→failed',
  'failed→scheduled',
]);
let sPairs = 0;
const sBad = [];
for (const from of Sc) {
  for (const to of Sc) {
    sPairs += 1;
    const ok = O.canMoveSchedule(from, to).ok;
    if (ok !== sAllowed.has(`${from}→${to}`)) sBad.push(`${from}→${to}`);
  }
}
check('all 25 schedule state pairs behave as declared', sPairs === 25 && sBad.length === 0, sBad.join(','));
check('a completed booking is terminal',
  Sc.every((s) => s === 'completed' || O.canMoveSchedule('completed', s).ok === false));
check('a failed visit can be rescheduled', O.canMoveSchedule('failed', 'scheduled').ok === true);

check('a delivery cannot be called complete with no notes',
  O.canCompleteSchedule('scheduled', '').ok === false);
check('a delivery cannot be called complete with whitespace notes',
  O.canCompleteSchedule('scheduled', '   ').ok === false);
check('a delivery with notes can be completed',
  O.canCompleteSchedule('in_progress', 'Handed to the manager, signed.').ok === true);
check('a cancelled booking cannot be completed',
  O.canCompleteSchedule('cancelled', 'notes').ok === false);
check('only delivery and installation are schedulable kinds',
  O.SCHEDULE_KINDS.join(',') === 'delivery,installation');

/* ------------------------------------------------------------------------- */
/* 8. After-sales and warranty                                            */
/* ------------------------------------------------------------------------- */
check('there is no warranty record by default',
  O.warrantyState(null, new Date('2026-06-01')).status === 'none');
check('an absent warranty states that coverage is not assumed',
  /not assumed/i.test(O.warrantyState(null, new Date('2026-06-01')).statement));

const unconfirmed = O.warrantyState(
  { startsAt: '2026-01-01', endsAt: '2027-01-01', confirmedAt: null },
  new Date('2026-06-01'),
);
check('a proposed but unconfirmed warranty is not reported as active',
  unconfirmed.status === 'unconfirmed', unconfirmed.status);
check('an unconfirmed warranty warns against quoting coverage',
  /do not quote/i.test(unconfirmed.statement), unconfirmed.statement);

const active = O.warrantyState(
  { startsAt: '2026-01-01', endsAt: '2027-01-01', confirmedAt: '2026-01-02' },
  new Date('2026-06-01'),
);
check('a confirmed warranty inside its term is active', active.status === 'active');

const expired = O.warrantyState(
  { startsAt: '2024-01-01', endsAt: '2025-01-01', confirmedAt: '2024-01-02' },
  new Date('2026-06-01'),
);
check('a confirmed warranty past its end date is expired', expired.status === 'expired');

check('a confirmed warranty with no end date is not claimed as active',
  O.warrantyState({ confirmedAt: '2026-01-01' }, new Date('2026-06-01')).status === 'unconfirmed');
check('an unreadable end date is not claimed as active',
  O.warrantyState({ endsAt: 'not-a-date', confirmedAt: '2026-01-01' }, new Date('2026-06-01')).status === 'unconfirmed');

const Sup = O.SUPPORT_STATUSES;
const supAllowed = new Set([
  'open→in_progress', 'open→awaiting_customer', 'open→resolved', 'open→closed',
  'in_progress→awaiting_customer', 'in_progress→resolved', 'in_progress→closed',
  'awaiting_customer→in_progress', 'awaiting_customer→resolved', 'awaiting_customer→closed',
  'resolved→closed', 'resolved→in_progress',
]);
let supPairs = 0;
const supBad = [];
for (const from of Sup) {
  for (const to of Sup) {
    supPairs += 1;
    const ok = O.canMoveSupport(from, to).ok;
    if (ok !== supAllowed.has(`${from}→${to}`)) supBad.push(`${from}→${to}`);
  }
}
check('all 25 support state pairs behave as declared', supPairs === 25 && supBad.length === 0, supBad.join(','));
check('a resolved case can be reopened', O.canMoveSupport('resolved', 'in_progress').ok === true);
check('a closed case is terminal',
  Sup.every((s) => s === 'closed' || O.canMoveSupport('closed', s).ok === false));

/* ------------------------------------------------------------------------- */
/* 9. CRM identity: no duplicates, no leakage                             */
/* ------------------------------------------------------------------------- */
check('a Ghanaian local number normalises', O.normalisePhone('0244 123 456') === '0244123456');
check('the +233 form normalises to the same value as the local form',
  O.normalisePhone('+233244123456') === O.normalisePhone('0244123456'));
check('the 233 form normalises to the same value',
  O.normalisePhone('233244123456') === '0244123456');
check('punctuation in a phone number is ignored', O.normalisePhone('(024) 412-3456') === '0244123456');
check('email normalises to lowercase and is trimmed',
  O.normaliseEmail('  Manager@Pharmacy.GH ') === 'manager@pharmacy.gh');

const byPhone = O.customerIdentityKey('0244123456', 'x@y.com');
check('a customer is matched on phone when a phone exists', byPhone.basis === 'phone');
const byEmail = O.customerIdentityKey('', 'a@b.com');
check('a customer with no phone is matched on email', byEmail.basis === 'email');
const byNothing = O.customerIdentityKey('', '');
check('a customer with no contact details has no identity key, so is never auto-merged',
  byNothing.key === null && byNothing.basis === 'none');

check('two formats of one phone produce one identity key, so no duplicate profile',
  O.customerIdentityKey('+233244123456', null).key === O.customerIdentityKey('0244123456', null).key);
check('a too-short number is not used as an identity key',
  O.customerIdentityKey('12345', '').key === null);

const vis = O.customerVisibility();
check('a module sees the customer contact record', vis.contact === true);
check('a module sees its own history', vis.ownHistory === true);
check('a module does NOT see another module history',
  vis.otherModulesHistory === false);
check('a module does NOT see internal notes', vis.internalNotes === false);

/* ------------------------------------------------------------------------- */
/* 10. Follow-ups                                                          */
/* ------------------------------------------------------------------------- */
check('a follow-up due before today is overdue',
  O.isOverdue('2026-06-01', 'pending', '2026-06-10') === true);
check('a follow-up due today is not overdue at any hour',
  O.isOverdue('2026-06-10', 'pending', '2026-06-10') === false);
check('a future follow-up is not overdue',
  O.isOverdue('2026-06-20', 'pending', '2026-06-10') === false);
check('a completed follow-up is never overdue',
  O.isOverdue('2026-06-01', 'completed', '2026-06-10') === false);
check('a cancelled follow-up is never overdue',
  O.isOverdue('2026-06-01', 'cancelled', '2026-06-10') === false);
check('an unreadable due date is not reported overdue',
  O.isOverdue('soon', 'pending', '2026-06-10') === false);

check('days overdue counts whole days', O.daysOverdue('2026-06-01', '2026-06-11') === 10, String(O.daysOverdue('2026-06-01', '2026-06-11')));
check('days overdue is never negative', O.daysOverdue('2026-06-20', '2026-06-10') === 0);

check('follow-ups are reminders for a person, never automated sends',
  O.FOLLOWUP_DELIVERY === 'manual');

/* ------------------------------------------------------------------------- */
/* 11. No fabricated operational claims in the rules module                 */
/* ------------------------------------------------------------------------- */
const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
check('the rules module does not invent a default warranty period',
  !/warranty.*(?:12|24|36)\s*month/i.test(stripped) && !/defaultWarranty/i.test(stripped));
check('the rules module does not mark anything paid',
  !/status\s*=\s*['"]paid['"]/i.test(stripped));
check('the rules module contains no automated message sending',
  !/sendEmail|sendSms|automatedSend/i.test(stripped));

console.log(`\nPHASE 9 OPS RULES: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(`failed:\n  · ${failures.join('\n  · ')}`);
  process.exit(1);
}
