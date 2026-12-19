/**
 * CodeRx Business Solutions — the quotation-request status machine.
 *
 * The brief lists eight statuses. This file is the single definition of what each
 * one means, which transitions are legal, and who may make them. It is pure, so the
 * whole workflow is testable as a table rather than inferred from what a route
 * happens to allow.
 *
 * The eight, and why each is separate
 * -----------------------------------
 * ```
 *  submitted ──► under_review ──► preparing_quotation ──► quotation_sent
 *                                                              │
 *                                                              ▼
 *                                              awaiting_customer_response
 *                                                      │            │
 *                                                      ▼            ▼
 *                                                  accepted      declined
 *                                                      │
 *                                                      ▼
 *                                                  completed
 * ```
 *
 *   · **submitted → under_review** is a deliberate human step. A request that
 *     jumped straight to "preparing" would claim we had read it.
 *   · **quotation_sent ≠ awaiting_customer_response.** Sending a document and
 *     waiting for a reply are two different facts with two different timestamps.
 *     Collapsing them loses the one that matters when a customer says "I never got
 *     it".
 *   · **accepted ≠ completed.** Acceptance is the customer's decision; completion is
 *     the operational fact that the work was delivered. An accepted request is not
 *     revenue (see `FINANCIAL_CONCEPTS` below).
 *   · **declined is reachable from both `quotation_sent` and
 *     `awaiting_customer_response`**, because a customer can decline from the
 *     document itself (before the "awaiting" step is recorded) or later.
 *
 * Illegal transitions are refused rather than silently applied: the brief forbids
 * "arbitrary status manipulation", and the surest way to honour that is to make the
 * legal set finite and enumerated.
 */

export const REQUEST_STATUSES = [
  'submitted',
  'under_review',
  'preparing_quotation',
  'quotation_sent',
  'awaiting_customer_response',
  'accepted',
  'declined',
  'completed',
] as const;

export type RequestStatus = typeof REQUEST_STATUSES[number];

/** Customer-facing wording. The internal key and the label are deliberately equal. */
export const STATUS_LABEL: Record<RequestStatus, string> = {
  submitted: 'Submitted',
  under_review: 'Under review',
  preparing_quotation: 'Preparing price offer',
  quotation_sent: 'Price offer sent',
  awaiting_customer_response: 'Awaiting your response',
  accepted: 'Accepted',
  declined: 'Declined',
  completed: 'Completed',
};

/**
 * A short, honest sentence for the customer's tracking page.
 *
 * Written for the person waiting, not for the staff member working. Nothing here
 * promises a date, because we do not know one — and a promised date that slips is
 * worse than no date at all.
 */
export const STATUS_DESCRIPTION: Record<RequestStatus, string> = {
  submitted: 'We have your request. Nobody has read it yet.',
  under_review: 'We are reading the request and checking what it needs.',
  preparing_quotation: 'A person is pricing your request and writing your price offer.',
  quotation_sent: 'Your price offer has been sent. Check your WhatsApp or email.',
  awaiting_customer_response: 'Your price offer is with you, and we are waiting to hear back.',
  accepted: 'You accepted the price offer. We will be in touch about what happens next.',
  declined: 'You declined the price offer. Nothing further will be supplied on it.',
  completed: 'The work on this request is complete.',
};

/** When each transition happened, and which status it produced — see the history table. */
export const isRequestStatus = (value: unknown): value is RequestStatus =>
  typeof value === 'string' && (REQUEST_STATUSES as readonly string[]).includes(value);

/**
 * The legal transition graph.
 *
 * Every key maps to the statuses reachable from it in one step. A status absent
 * from its own list is terminal for that path.
 */
export const ALLOWED_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  submitted: ['under_review', 'declined'],
  under_review: ['preparing_quotation', 'declined'],
  preparing_quotation: ['quotation_sent', 'declined'],
  quotation_sent: ['awaiting_customer_response', 'accepted', 'declined'],
  awaiting_customer_response: ['accepted', 'declined'],
  accepted: ['completed'],
  declined: ['under_review'],
  completed: [],
};

/**
 * Who may move a request into each status.
 *
 * `staff` is any authenticated actor holding a quotation capability. `customer` is
 * an unauthenticated holder of a valid quote token — the person the quotation was
 * sent to. The split matters: a customer may accept or decline, and may do nothing
 * else. They cannot mark their own request `completed`, and they cannot move it back
 * to `under_review` to escape a decision.
 */
export const TRANSITION_ACTOR: Record<RequestStatus, 'staff' | 'customer' | 'either'> = {
  submitted: 'staff',            // only ever the initial create; not a transition target
  under_review: 'staff',
  preparing_quotation: 'staff',
  quotation_sent: 'staff',
  awaiting_customer_response: 'staff',
  accepted: 'customer',
  declined: 'either',            // the customer declines, or staff declines a dead request
  completed: 'staff',
};

export interface TransitionCheck {
  ok: boolean;
  /** Customer-facing reason when refused. Never a stack trace, never an internal key. */
  error?: string;
}

/**
 * Validate one transition.
 *
 * `actor` is `'staff'` or `'customer'`. A customer answering a quotation is the only
 * customer-side transition in the platform, and it is checked twice: here, by status,
 * and again by the route, by token possession.
 */
export const canTransition = (
  from: unknown,
  to: unknown,
  actor: 'staff' | 'customer',
): TransitionCheck => {
  if (!isRequestStatus(from) || !isRequestStatus(to)) {
    return { ok: false, error: 'That is not a valid status.' };
  }
  if (from === to) {
    return { ok: false, error: `This request is already ${STATUS_LABEL[to].toLowerCase()}.` };
  }
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      error: `A request cannot move from ${STATUS_LABEL[from].toLowerCase()} to ${STATUS_LABEL[to].toLowerCase()}.`,
    };
  }
  const required = TRANSITION_ACTOR[to];
  if (required !== 'either' && required !== actor) {
    return {
      ok: false,
      error: actor === 'customer'
        ? 'That change is made by our team, not from this page.'
        : 'That change is made by the customer.',
    };
  }
  return { ok: true };
};

/** True when the request has a quotation the customer is being asked to answer. */
export const isAnswerable = (status: RequestStatus): boolean =>
  status === 'quotation_sent' || status === 'awaiting_customer_response';

/** True when no further transition is possible at all. */
export const isTerminal = (status: RequestStatus): boolean =>
  ALLOWED_TRANSITIONS[status].length === 0;

/**
 * The seven financial concepts, kept apart.
 *
 * `MASTER_BLUEPRINT.md` §8.3 and brief §11 both require this and neither is
 * satisfied by a comment, so the concept list is exported and the test suite asserts
 * that no enquiry or unaccepted quotation contributes to any revenue figure.
 *
 * The important property, stated once: **only `payment` is money received.** Not an
 * enquiry, not a quotation, not an acceptance. `isRevenue` below is the guard.
 */
export const FINANCIAL_CONCEPTS = [
  'enquiry',
  'quotation',
  'sale',
  'invoice',
  'payment',
  'balance',
  'expense',
] as const;

export type FinancialConcept = typeof FINANCIAL_CONCEPTS[number];

/** Only a collected payment counts as money in. Everything else is a promise. */
export const isRevenue = (concept: FinancialConcept): boolean => concept === 'payment';

/**
 * What an accepted quotation does and does not create.
 *
 * The brief: "Acceptance must trigger the next authorized operational workflow, not
 * a fictional completed sale." So acceptance produces a *sale record* queued for
 * fulfilment — it does not produce revenue, an invoice, or a payment, and no code in
 * this phase writes to `business_payments`.
 */
export const ACCEPTANCE_CREATES = ['sale', 'operational_queue'] as const;
export const ACCEPTANCE_DOES_NOT_CREATE = ['invoice', 'payment', 'revenue', 'expense'] as const;
