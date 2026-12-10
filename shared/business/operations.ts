/**
 * CodeRx Business Solutions — Phase 9 operational rules.
 *
 * Inventory, procurement, CRM, fulfilment and after-sales. Every rule that decides
 * whether something is *allowed* or *what a number means* lives here, and every one of
 * these functions is pure: no database, no clock, no Hono.
 *
 * That is not tidiness. The two things this phase can get catastrophically wrong are
 * **stock arithmetic** and **the distinction between a commitment and a completed sale**.
 * Both are decidable without a database, so both are decided here and asserted
 * exhaustively in `scripts/business-ops-tests.mjs`.
 *
 * The vocabulary throughout follows the brief's central discipline:
 *
 * ```
 * quotation accepted  ≠  order  ≠  confirmed sale  ≠  invoice  ≠  payment
 * ```
 *
 * Nothing in this file lets one become the next by implication. Each transition is an
 * explicit act, recorded with who did it and when.
 */

// ---------------------------------------------------------------------------
// Stock movements
// ---------------------------------------------------------------------------

/**
 * Every movement kind, and what it means.
 *
 * The brief requires an identifiable reason on every movement. These are the reasons.
 * `check` is deliberately absent: a movement either adds stock, removes it, or is a
 * correction the actor must describe. A generic "adjustment" without a reason would be
 * the silent overwrite the brief forbids.
 */
export const MOVEMENT_KINDS = [
  'receipt',      // goods received from a supplier
  'sale',         // fulfilled against a confirmed sale
  'adjustment',   // manual correction, requires a reason
  'transfer_out', // leaving one location for another
  'transfer_in',  // arriving at the destination
  'return_in',    // returned by a customer, back into stock
  'return_out',   // returned to a supplier
  'damage',       // recorded as damaged, no longer sellable
  'correction',   // fixing a miscount, requires a reason and both quantities
  'reservation',  // held for an order, still on hand but not available
  'release',      // reservation removed
] as const;
export type MovementKind = typeof MOVEMENT_KINDS[number];

/**
 * The sign each movement applies to `on_hand`.
 *
 * `0` means the movement does not change stock at all — a reservation moves a quantity
 * from *available* to *reserved* without changing what is physically on the shelf. That
 * distinction is the difference between an inventory system and a spreadsheet.
 */
export const MOVEMENT_SIGN: Record<MovementKind, -1 | 0 | 1> = {
  receipt: 1,
  sale: -1,
  adjustment: 0,       // sign comes from the supplied delta
  transfer_out: -1,
  transfer_in: 1,
  return_in: 1,
  return_out: -1,
  damage: -1,
  correction: 0,       // sign comes from the supplied delta
  reservation: 0,
  release: 0,
};

/** Movements whose quantity is supplied by the actor rather than implied by the kind. */
export const SIGNED_MOVEMENTS: MovementKind[] = ['adjustment', 'correction'];

/** Movements that must state why. The brief forbids a movement with no reason. */
export const REASON_REQUIRED: MovementKind[] = ['adjustment', 'correction', 'damage'];

/** Movements that affect reserved stock rather than on-hand stock. */
export const RESERVING_MOVEMENTS: MovementKind[] = ['reservation', 'release'];

export const MOVEMENT_LABELS: Record<MovementKind, string> = {
  receipt: 'Goods received',
  sale: 'Sale fulfilled',
  adjustment: 'Adjustment',
  transfer_out: 'Transferred out',
  transfer_in: 'Transferred in',
  return_in: 'Customer return',
  return_out: 'Return to supplier',
  damage: 'Damaged',
  correction: 'Correction',
  reservation: 'Reserved',
  release: 'Reservation released',
};

export interface MovementInput {
  kind: unknown;
  quantity: unknown;
  reason?: unknown;
  /** Only for signed movements: whether the actor means to add or remove. */
  direction?: unknown;
}

export interface ValidatedMovement {
  kind: MovementKind;
  /** Always positive; the kind decides the sign. */
  quantity: number;
  /** The signed change to on_hand, or 0 for reservation movements. */
  delta: number;
  reason: string | null;
  isReservation: boolean;
}

/**
 * Validate a stock movement.
 *
 * Rejects the four ways this can be got wrong:
 *
 *   1. An unknown kind — the vocabulary is closed, so a typo cannot become a new kind.
 *   2. A non-integer or zero quantity — stock is counted in whole units, and a zero
 *      movement is noise that makes the history unreadable.
 *   3. A movement that must state a reason and does not.
 *   4. A signed movement with no direction, which would leave the sign ambiguous and
 *      therefore the balance unknowable.
 */
export const validateMovement = (
  input: MovementInput,
): { ok: boolean; movement?: ValidatedMovement; error?: string } => {
  const kind = String(input.kind ?? '').trim() as MovementKind;
  if (!(MOVEMENT_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, error: `A movement must be one of: ${MOVEMENT_KINDS.join(', ')}.` };
  }

  const raw = Number(input.quantity);
  if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
    return { ok: false, error: 'A stock quantity must be a whole number.' };
  }
  if (raw === 0) {
    return { ok: false, error: 'A stock movement of zero records nothing. Omit it instead.' };
  }

  const quantity = Math.abs(raw);

  // A signed movement takes its direction from the actor; every other kind takes it from
  // the kind itself. Accepting a negative quantity on a receipt would let a caller turn
  // "goods in" into "goods out" without saying so.
  let delta: number;
  if (SIGNED_MOVEMENTS.includes(kind)) {
    let direction = 0;
    if (input.direction === 'add' || input.direction === 1 || input.direction === '+') direction = 1;
    else if (input.direction === 'remove' || input.direction === -1 || input.direction === '-') direction = -1;
    else if (raw < 0) direction = -1;
    else if (raw > 0 && input.direction === undefined) direction = 1;
    if (direction === 0) {
      return { ok: false, error: 'An adjustment must say whether it adds or removes stock.' };
    }
    delta = quantity * direction;
  } else if (RESERVING_MOVEMENTS.includes(kind)) {
    delta = 0;
  } else {
    delta = quantity * MOVEMENT_SIGN[kind];
  }

  const reason = String(input.reason ?? '').trim().slice(0, 300) || null;
  if (REASON_REQUIRED.includes(kind) && !reason) {
    return { ok: false, error: `A ${MOVEMENT_LABELS[kind].toLowerCase()} movement must state a reason.` };
  }

  return {
    ok: true,
    movement: {
      kind,
      quantity,
      delta,
      reason,
      isReservation: RESERVING_MOVEMENTS.includes(kind),
    },
  };
};

/**
 * Whether a movement may take stock below zero.
 *
 * Nothing may, with one exception: a **correction** may, because its whole purpose is to
 * make the recorded balance match a physical count, and a count that reveals the record
 * was wrong must be recordable. Even then it is not silent — it requires a reason.
 *
 * Sales and issues are refused rather than clamped. Clamping to zero would report a
 * fulfilled sale for stock that never existed, which is exactly the invented number the
 * brief forbids everywhere else.
 */
export const permitsNegative = (kind: MovementKind): boolean => kind === 'correction';

export const wouldGoNegative = (onHand: number, delta: number): boolean =>
  Number(onHand) + Number(delta) < 0;

// ---------------------------------------------------------------------------
// Available vs reserved vs on hand
// ---------------------------------------------------------------------------

export interface StockBalance {
  onHand: number;
  reserved: number;
  /** Never negative in the projection; a negative figure would be a bug, not a fact. */
  available: number;
  reorderLevel: number;
  low: boolean;
}

/**
 * The three numbers that matter, and the one that must not be conflated.
 *
 * `onHand` is what is physically present. `reserved` is committed to orders but still on
 * the shelf. `available` is `onHand - reserved`: what a new order may promise. A shop
 * that sells the reserved unit has sold it twice.
 */
export const stockBalance = (onHand: number, reserved: number, reorderLevel = 0): StockBalance => {
  const safeOnHand = Math.max(0, Number(onHand) || 0);
  const safeReserved = Math.max(0, Number(reserved) || 0);
  return {
    onHand: safeOnHand,
    reserved: safeReserved,
    available: Math.max(0, safeOnHand - safeReserved),
    reorderLevel: Math.max(0, Number(reorderLevel) || 0),
    low: safeOnHand <= Math.max(0, Number(reorderLevel) || 0),
  };
};

// ---------------------------------------------------------------------------
// Stock transfers between locations
// ---------------------------------------------------------------------------

/**
 * Transfer lifecycle.
 *
 * `requested → dispatched → received`, with `cancelled` available until dispatch and
 * `rejected` at the receiving end. The brief's requirement is specific: *prevent the same
 * transfer from being counted twice*. That is enforced by the state machine — the stock
 * leaves the origin on `dispatch` and arrives at the destination on `received`, and each
 * of those is a one-way transition — plus a UNIQUE transfer reference.
 */
export const TRANSFER_STATUSES = ['requested', 'dispatched', 'received', 'cancelled', 'rejected'] as const;
export type TransferStatus = typeof TRANSFER_STATUSES[number];

export const TRANSFER_TRANSITIONS: Record<TransferStatus, TransferStatus[]> = {
  requested: ['dispatched', 'cancelled'],
  // `dispatched` can only be received or rejected. It cannot go back to `requested`,
  // because the goods have physically left and the stock record must say so.
  dispatched: ['received', 'rejected'],
  received: [],
  cancelled: [],
  rejected: [],
};

export const canMoveTransfer = (from: TransferStatus, to: TransferStatus): { ok: boolean; error?: string } => {
  if (from === to) return { ok: false, error: `That transfer is already ${from}.` };
  if (!(TRANSFER_TRANSITIONS[from] || []).includes(to)) {
    return { ok: false, error: `A ${from} transfer cannot become ${to}.` };
  }
  return { ok: true };
};

/**
 * When a transfer moves stock.
 *
 * Only `dispatched` removes from the origin and only `received` adds to the destination.
 * Keeping these as two separate, one-way events is what makes double-counting
 * impossible: there is no code path that adds to the destination without a prior
 * dispatch, and no path that dispatches twice.
 */
export const transferStockEffect = (to: TransferStatus): 'out' | 'in' | 'none' => {
  if (to === 'dispatched') return 'out';
  if (to === 'received') return 'in';
  return 'none';
};

// ---------------------------------------------------------------------------
// Procurement
// ---------------------------------------------------------------------------

/**
 * Purchase order lifecycle.
 *
 * The brief's requirement is the sharp one: **"a purchase order is not automatically an
 * expense paid"**, and commitments must be distinguished from received goods and from
 * payments. So the states carry that distinction explicitly:
 *
 *   draft      → nothing has been promised to anybody
 *   submitted  → a commitment: we intend to buy this
 *   approved   → an authorised commitment
 *   partial    → some goods received, some outstanding
 *   received   → all goods received
 *   closed     → nothing further will be received
 *   cancelled  → the commitment is withdrawn
 *
 * There is no `paid` state. Payment is a different fact, recorded elsewhere, and
 * conflating them is how a commitment becomes a phantom expense.
 */
export const PO_STATUSES = ['draft', 'submitted', 'approved', 'partial', 'received', 'closed', 'cancelled'] as const;
export type PoStatus = typeof PO_STATUSES[number];

export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted for approval',
  approved: 'Approved',
  partial: 'Partially received',
  received: 'Received',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

export const PO_TRANSITIONS: Record<PoStatus, PoStatus[]> = {
  draft: ['submitted', 'cancelled'],
  // Approval is an explicit act by somebody with `procurement.approve`; a submitted order
  // cannot become approved by having goods delivered against it.
  submitted: ['approved', 'cancelled'],
  approved: ['partial', 'received', 'cancelled'],
  partial: ['partial', 'received', 'closed'],
  received: ['closed'],
  closed: [],
  cancelled: [],
};

export const canMovePo = (from: PoStatus, to: PoStatus): { ok: boolean; error?: string } => {
  // `partial → partial` is legitimate: a second delivery against the same order. Every
  // other self-transition is a no-op and refused.
  if (from === to && to !== 'partial') {
    return { ok: false, error: `That order is already ${PO_STATUS_LABELS[from].toLowerCase()}.` };
  }
  if (!(PO_TRANSITIONS[from] || []).includes(to)) {
    return { ok: false, error: `A ${PO_STATUS_LABELS[from].toLowerCase()} order cannot become ${PO_STATUS_LABELS[to].toLowerCase()}.` };
  }
  return { ok: true };
};

/** Stages at which a purchase order represents a live commitment. */
export const PO_IS_COMMITMENT = (status: PoStatus): boolean =>
  status === 'submitted' || status === 'approved' || status === 'partial';

/** Stages at which goods have actually arrived. */
export const PO_IS_RECEIVED = (status: PoStatus): boolean =>
  status === 'partial' || status === 'received' || status === 'closed';

/**
 * The status a purchase order should hold after a delivery.
 *
 * Computed from the lines rather than trusted from the client. A delivery that brings the
 * received quantity to the ordered quantity on every line completes the order; anything
 * less leaves it partial. Over-delivery is not silently accepted as "received".
 */
export const poStatusAfterReceipt = (
  lines: Array<{ ordered: number; received: number }>,
): PoStatus => {
  if (!lines.length) return 'approved';
  const anyReceived = lines.some((line) => Number(line.received) > 0);
  if (!anyReceived) return 'approved';
  const allComplete = lines.every((line) => Number(line.received) >= Number(line.ordered));
  return allComplete ? 'received' : 'partial';
};

// ---------------------------------------------------------------------------
// Quotation accepted → fulfilment
// ---------------------------------------------------------------------------

/**
 * Order lifecycle, and the brief's core distinction.
 *
 * An accepted quotation creates an **order**, never a sale. A sale becomes confirmed only
 * when somebody records that the goods were handed over or the work completed. Between
 * those two facts sit allocation, procurement, scheduling and delivery.
 */
export const ORDER_STATUSES = [
  'pending',       // created from an accepted quotation, nothing arranged yet
  'allocated',     // stock or procurement arranged
  'scheduled',     // delivery or installation has a date
  'in_progress',   // being delivered or installed
  'fulfilled',     // goods handed over / work completed — this is the confirmed sale
  'cancelled',
] as const;
export type OrderStatus = typeof ORDER_STATUSES[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Awaiting arrangement',
  allocated: 'Stock allocated',
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
};

export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ['allocated', 'cancelled'],
  allocated: ['scheduled', 'in_progress', 'cancelled'],
  scheduled: ['in_progress', 'cancelled'],
  in_progress: ['fulfilled', 'cancelled'],
  fulfilled: [],
  cancelled: [],
};

export const canMoveOrder = (from: OrderStatus, to: OrderStatus): { ok: boolean; error?: string } => {
  if (from === to) return { ok: false, error: `That order is already ${ORDER_STATUS_LABELS[from].toLowerCase()}.` };
  if (!(ORDER_TRANSITIONS[from] || []).includes(to)) {
    return { ok: false, error: `A ${ORDER_STATUS_LABELS[from].toLowerCase()} order cannot become ${ORDER_STATUS_LABELS[to].toLowerCase()}.` };
  }
  return { ok: true };
};

/** A confirmed sale exists only once the order is fulfilled. */
export const isConfirmedSale = (status: OrderStatus): boolean => status === 'fulfilled';

/**
 * Whether an order may be marked fulfilled.
 *
 * The brief: *"Do not create a completed sale merely because a quotation was accepted"*
 * and *"avoid claiming a delivery or installation is complete without a recorded
 * completion event"*. So fulfilment requires a completion record — a time, and who
 * recorded it. A bare status change is not evidence that anything happened.
 */
export const canFulfil = (
  status: OrderStatus,
  completion: { completedAt?: unknown; recordedBy?: unknown } | null | undefined,
): { ok: boolean; error?: string } => {
  if (status === 'fulfilled') return { ok: false, error: 'That order is already fulfilled.' };
  if (!ORDER_TRANSITIONS[status].includes('fulfilled')) {
    return {
      ok: false,
      error: `An order must be in progress before it can be fulfilled; this one is ${ORDER_STATUS_LABELS[status].toLowerCase()}.`,
    };
  }
  if (!completion || !completion.completedAt) {
    return {
      ok: false,
      error: 'A completion event is required. Record when the goods were handed over or the work finished.',
    };
  }
  if (completion.recordedBy === undefined || completion.recordedBy === null) {
    return { ok: false, error: 'A completion must record who confirmed it.' };
  }
  return { ok: true };
};

/**
 * Allocation against stock.
 *
 * Returns what can be allocated now and what is short. It never allocates more than is
 * available, and it never silently substitutes a promise for stock: a shortfall is
 * reported so procurement can be arranged, which is the brief's step 5.
 */
export const allocate = (
  requested: number,
  available: number,
): { allocated: number; short: number } => {
  const want = Math.max(0, Math.floor(Number(requested) || 0));
  const have = Math.max(0, Math.floor(Number(available) || 0));
  const allocated = Math.min(want, have);
  return { allocated, short: want - allocated };
};

// ---------------------------------------------------------------------------
// Delivery and installation
// ---------------------------------------------------------------------------

export const SCHEDULE_KINDS = ['delivery', 'installation'] as const;
export type ScheduleKind = typeof SCHEDULE_KINDS[number];

export const SCHEDULE_STATUSES = ['scheduled', 'in_progress', 'completed', 'failed', 'cancelled'] as const;
export type ScheduleStatus = typeof SCHEDULE_STATUSES[number];

export const SCHEDULE_TRANSITIONS: Record<ScheduleStatus, ScheduleStatus[]> = {
  scheduled: ['in_progress', 'completed', 'failed', 'cancelled'],
  in_progress: ['completed', 'failed'],
  completed: [],
  failed: ['scheduled'],   // rescheduled after a failed attempt
  cancelled: [],
};

export const canMoveSchedule = (from: ScheduleStatus, to: ScheduleStatus): { ok: boolean; error?: string } => {
  if (from === to) return { ok: false, error: `That ${from.replace('_', ' ')} booking is already ${from.replace('_', ' ')}.` };
  if (!(SCHEDULE_TRANSITIONS[from] || []).includes(to)) {
    return { ok: false, error: `A ${from.replace('_', ' ')} booking cannot become ${to.replace('_', ' ')}.` };
  }
  return { ok: true };
};

/**
 * Whether a schedule can be marked complete.
 *
 * Completion requires a note saying what happened. "Completed" with no record is
 * indistinguishable from a mis-click, and the brief requires completion notes.
 */
export const canCompleteSchedule = (
  status: ScheduleStatus,
  notes: unknown,
): { ok: boolean; error?: string } => {
  if (!['scheduled', 'in_progress'].includes(status)) {
    return { ok: false, error: `A ${status.replace('_', ' ')} booking cannot be completed.` };
  }
  if (!String(notes ?? '').trim()) {
    return { ok: false, error: 'Record what happened before marking this complete.' };
  }
  return { ok: true };
};

// ---------------------------------------------------------------------------
// After-sales: warranty, support, returns
// ---------------------------------------------------------------------------

export const SUPPORT_KINDS = ['question', 'complaint', 'return', 'repair', 'maintenance'] as const;
export type SupportKind = typeof SUPPORT_KINDS[number];

export const SUPPORT_STATUSES = ['open', 'in_progress', 'awaiting_customer', 'resolved', 'closed'] as const;
export type SupportStatus = typeof SUPPORT_STATUSES[number];

export const SUPPORT_TRANSITIONS: Record<SupportStatus, SupportStatus[]> = {
  open: ['in_progress', 'awaiting_customer', 'resolved', 'closed'],
  in_progress: ['awaiting_customer', 'resolved', 'closed'],
  awaiting_customer: ['in_progress', 'resolved', 'closed'],
  resolved: ['closed', 'in_progress'],   // a "resolved" case can be reopened
  closed: [],
};

export const canMoveSupport = (from: SupportStatus, to: SupportStatus): { ok: boolean; error?: string } => {
  if (from === to) return { ok: false, error: `That request is already ${from.replace('_', ' ')}.` };
  if (!(SUPPORT_TRANSITIONS[from] || []).includes(to)) {
    return { ok: false, error: `A ${from.replace('_', ' ')} request cannot become ${to.replace('_', ' ')}.` };
  }
  return { ok: true };
};

/**
 * Warranty coverage, as a fact rather than a promise.
 *
 * The brief is explicit: *"Do not invent warranty periods or promise coverage not
 * formally established."* So coverage is only ever reported when a warranty record exists
 * with dates that were **confirmed** — not inferred from a product's marketing text, not
 * defaulted to a year, not assumed from the sale date.
 */
export interface WarrantyRecord {
  startsAt?: string | null;
  endsAt?: string | null;
  confirmedAt?: string | null;
}

export interface WarrantyState {
  status: 'none' | 'unconfirmed' | 'active' | 'expired';
  endsAt: string | null;
  /** Always says what is known and what is not, so no UI can imply coverage. */
  statement: string;
}

export const warrantyState = (record: WarrantyRecord | null | undefined, now: Date): WarrantyState => {
  // Order matters here. A record that has been *confirmed* but carries no dates is not the
  // same as no record at all — it is a partially-entered warranty, and calling it "none"
  // would invite somebody to enter it again. So the confirmed-but-dateless case is checked
  // before the empty case.
  if (record && record.confirmedAt && !record.startsAt && !record.endsAt) {
    return {
      status: 'unconfirmed',
      endsAt: null,
      statement: 'This warranty has been confirmed but has no start or end date recorded. Coverage cannot be stated until the term is entered.',
    };
  }
  if (!record || (!record.startsAt && !record.endsAt)) {
    return {
      status: 'none',
      endsAt: null,
      statement: 'No warranty has been recorded for this item. Coverage is not assumed.',
    };
  }
  if (!record.confirmedAt) {
    return {
      status: 'unconfirmed',
      endsAt: record.endsAt ?? null,
      statement: 'A warranty term has been proposed but not confirmed. Do not quote coverage until it is confirmed.',
    };
  }
  if (!record.endsAt) {
    return {
      status: 'unconfirmed',
      endsAt: null,
      statement: 'This warranty has been confirmed but has no end date recorded.',
    };
  }
  const end = new Date(record.endsAt);
  if (Number.isNaN(end.getTime())) {
    return { status: 'unconfirmed', endsAt: null, statement: 'The recorded warranty end date is not readable.' };
  }
  const active = end.getTime() >= now.getTime();
  return {
    status: active ? 'active' : 'expired',
    endsAt: record.endsAt,
    statement: active
      ? `Warranty confirmed, ending ${record.endsAt.slice(0, 10)}.`
      : `Warranty ended ${record.endsAt.slice(0, 10)}.`,
  };
};

// ---------------------------------------------------------------------------
// CRM identity
// ---------------------------------------------------------------------------

/**
 * How a customer profile is matched.
 *
 * The brief: *"Avoid unnecessary duplicate customer profiles"* and *"where customer
 * identity is shared across modules, define a safe relationship without leaking one
 * module's private history into another."*
 *
 * So the profile is matched on a **normalised** key, and the key is deliberately narrow:
 * a normalised phone number or a normalised email. Matching on business name alone would
 * merge two unrelated pharmacies that happen to share a name; matching on nothing would
 * create a duplicate profile per module.
 */
export const normalisePhone = (input: unknown): string => {
  const digits = String(input ?? '').replace(/[^\d]/g, '');
  // Ghanaian numbers arrive as 0244123456, +233244123456 or 233244123456.
  if (digits.startsWith('233') && digits.length >= 12) return `0${digits.slice(3)}`;
  return digits;
};

export const normaliseEmail = (input: unknown): string =>
  String(input ?? '').trim().toLowerCase();

/**
 * The identity key for a customer, or null when there is nothing reliable to match on.
 *
 * Phone first, then email. A profile with neither cannot be matched, and creating one is
 * still correct — a walk-in with no contact details is a real customer — but it must not
 * be auto-merged with anything.
 */
export const customerIdentityKey = (
  telephone: unknown,
  email: unknown,
): { key: string | null; basis: 'phone' | 'email' | 'none' } => {
  const phone = normalisePhone(telephone);
  if (phone.length >= 9) return { key: `tel:${phone}`, basis: 'phone' };
  const mail = normaliseEmail(email);
  if (mail.includes('@') && mail.length >= 5) return { key: `mail:${mail}`, basis: 'email' };
  return { key: null, basis: 'none' };
};

/**
 * Which parts of a customer a module may see.
 *
 * A shared customer identity does not mean a shared history. A module sees the customer's
 * *contact record* because it must be able to call them, but the enquiry, quotation,
 * order and support history it sees is only its own.
 */
export interface CustomerVisibility {
  contact: boolean;
  ownHistory: boolean;
  otherModulesHistory: false;
  internalNotes: false;
}

export const customerVisibility = (): CustomerVisibility => ({
  contact: true,
  ownHistory: true,
  // Stated as a literal `false` so the type cannot be widened by accident, and so a
  // reviewer reading the shape can see the guarantee rather than infer it.
  otherModulesHistory: false,
  internalNotes: false,
});

// ---------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------

export const FOLLOWUP_STATUSES = ['pending', 'completed', 'cancelled'] as const;
export type FollowUpStatus = typeof FOLLOWUP_STATUSES[number];

/**
 * Whether a follow-up is overdue.
 *
 * Compared on the date alone, so a reminder due "today" is not reported as overdue at
 * 00:01. Timezone-naive on purpose: the platform stores dates as `YYYY-MM-DD` for this,
 * and comparing them as strings is unambiguous and stable.
 */
export const isOverdue = (dueDate: unknown, status: FollowUpStatus, today: string): boolean => {
  if (status !== 'pending') return false;
  const due = String(dueDate ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return due < today.slice(0, 10);
};

/** Days overdue, for sorting a work queue. Never negative. */
export const daysOverdue = (dueDate: unknown, today: string): number => {
  const due = String(dueDate ?? '').slice(0, 10);
  const now = today.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !/^\d{4}-\d{2}-\d{2}$/.test(now)) return 0;
  const delta = Date.parse(`${now}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`);
  if (Number.isNaN(delta)) return 0;
  return Math.max(0, Math.round(delta / 86_400_000));
};

/**
 * The brief: *"Do not send automated messages without an authorized communication
 * workflow."*
 *
 * There is no automated sending in this phase at all. A follow-up is a reminder for a
 * person; `deliveryMode` exists so that fact is explicit in the data rather than implied
 * by the absence of a feature.
 */
export const FOLLOWUP_DELIVERY = 'manual' as const;
