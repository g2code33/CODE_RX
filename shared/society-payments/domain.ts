export type SocietyPaymentCurrency = string & { readonly __societyPaymentCurrency: unique symbol };
export type FeeTreatment = 'society_absorbs' | 'payer_pays';
export type PaymentScopeKind = 'society' | 'class' | 'group' | 'activity_group' | 'event' | 'society_service';
export type PaymentPayerKind = 'member' | 'cgm_student';
export type DirectSubmissionStatus = 'pending_review' | 'verified' | 'rejected' | 'withdrawn';
export type RefundStatus = 'pending_phantom_approval' | 'approved_pending_execution' | 'submitted' | 'confirmed' | 'rejected' | 'failed';

export interface PaymentMoney {
  amountMinor: number;
  currency: SocietyPaymentCurrency;
}

export interface PaymentActor {
  kind: PaymentPayerKind;
  memberProfileId?: number;
  studentId?: number;
}

export interface SocietyScopeDescriptor {
  kind: PaymentScopeKind;
  classId?: number;
  activityId?: number;
  groupId?: number;
  sourceClassId?: number;
  scopeEntityId?: number;
}

export type ObligationPosition = 'unpaid' | 'partially_paid' | 'settled' | 'overallocated';

export class PaymentDomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PaymentDomainError';
    this.code = code;
  }
}

export const assertCurrency = (value: unknown): SocietyPaymentCurrency => {
  const currency = String(value ?? '');
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new PaymentDomainError('INVALID_CURRENCY', 'Currency must be an explicit three-letter uppercase code.');
  }
  return currency as SocietyPaymentCurrency;
};

export const assertMinorAmount = (value: unknown, label = 'amount', allowZero = false): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || (allowZero ? value < 0 : value <= 0)) {
    throw new PaymentDomainError('INVALID_AMOUNT', `${label} must be a ${allowZero ? 'non-negative' : 'positive'} safe integer in minor units.`);
  }
  return value;
};

export const addMinor = (left: unknown, right: unknown, label = 'amount'): number => {
  const a = assertMinorAmount(left, `${label} left operand`, true);
  const b = assertMinorAmount(right, `${label} right operand`, true);
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new PaymentDomainError('AMOUNT_OVERFLOW', `${label} exceeds the safe integer range.`);
  return sum;
};

/**
 * Amount still owed, derived only from confirmed allocations. The caller must
 * not pass pending submissions or attempts. Negative balances are surfaced as
 * `overallocated`; this function deliberately does not decide whether to refund,
 * credit, or reject an overpayment.
 */
export const deriveObligationPosition = (
  obligationAmountMinor: unknown,
  confirmedAllocationsMinor: unknown[],
): { obligationMinor: number; confirmedMinor: number; outstandingMinor: number; position: ObligationPosition } => {
  const obligationMinor = assertMinorAmount(obligationAmountMinor, 'obligation amount');
  const confirmedMinor = confirmedAllocationsMinor.reduce<number>(
    (sum, amount) => addMinor(sum, assertMinorAmount(amount, 'confirmed allocation', true), 'confirmed allocations'),
    0,
  );
  const outstandingMinor = obligationMinor - confirmedMinor;
  const position: ObligationPosition = outstandingMinor < 0
    ? 'overallocated'
    : outstandingMinor === 0
      ? 'settled'
      : confirmedMinor > 0 ? 'partially_paid' : 'unpaid';
  return { obligationMinor, confirmedMinor, outstandingMinor, position };
};

export interface VerifiedFeeQuote {
  amountMinor: number;
  source: string;
  version: string;
  quotedAt: string;
  verified: true;
}

export interface FeeDisclosure {
  base: PaymentMoney;
  treatment: FeeTreatment;
  fee: PaymentMoney;
  payerTotal: PaymentMoney;
  quoteSource: string;
  quoteVersion: string;
  quoteAt: string;
}

/**
 * Applies a supplied, already-verified fee quote. This is a disclosure helper,
 * not a provider fee calculator; it contains no provider percentage or channel
 * pricing assumption.
 */
export const buildFeeDisclosure = (
  baseAmountMinor: unknown,
  currencyValue: unknown,
  treatment: FeeTreatment,
  quote: VerifiedFeeQuote,
): FeeDisclosure => {
  const currency = assertCurrency(currencyValue);
  const baseAmount = assertMinorAmount(baseAmountMinor, 'base amount');
  const feeAmount = assertMinorAmount(quote?.amountMinor, 'quoted fee', true);
  if (quote?.verified !== true || !String(quote.source || '').trim() || !String(quote.version || '').trim() || !String(quote.quotedAt || '').trim()) {
    throw new PaymentDomainError('UNVERIFIED_FEE_QUOTE', 'A verified fee quote with source, version, and timestamp is required before gateway disclosure.');
  }
  if (treatment !== 'society_absorbs' && treatment !== 'payer_pays') {
    throw new PaymentDomainError('INVALID_FEE_TREATMENT', 'Unsupported payment fee treatment.');
  }
  const payerTotalMinor = treatment === 'payer_pays' ? addMinor(baseAmount, feeAmount, 'payer total') : baseAmount;
  return {
    base: { amountMinor: baseAmount, currency },
    treatment,
    fee: { amountMinor: feeAmount, currency },
    payerTotal: { amountMinor: payerTotalMinor, currency },
    quoteSource: String(quote.source),
    quoteVersion: String(quote.version),
    quoteAt: String(quote.quotedAt),
  };
};

export const assertSameCurrency = (left: unknown, right: unknown): SocietyPaymentCurrency => {
  const a = assertCurrency(left);
  const b = assertCurrency(right);
  if (a !== b) throw new PaymentDomainError('CURRENCY_MISMATCH', 'Amounts in different currencies cannot be combined.');
  return a;
};

export const assertValidScopeDescriptor = (scope: SocietyScopeDescriptor): void => {
  const isId = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
  const none = (...values: unknown[]) => values.every((value) => value === undefined || value === null);
  const valid = scope.kind === 'society'
    ? none(scope.classId, scope.activityId, scope.groupId, scope.sourceClassId, scope.scopeEntityId)
    : scope.kind === 'class'
      ? isId(scope.classId) && none(scope.activityId, scope.groupId, scope.sourceClassId, scope.scopeEntityId)
      : scope.kind === 'group'
        ? isId(scope.groupId) && none(scope.classId, scope.activityId, scope.sourceClassId, scope.scopeEntityId)
        : scope.kind === 'activity_group'
          ? isId(scope.activityId) && isId(scope.groupId) && isId(scope.sourceClassId) && none(scope.classId, scope.scopeEntityId)
          : (scope.kind === 'event' || scope.kind === 'society_service')
            ? isId(scope.scopeEntityId) && none(scope.classId, scope.activityId, scope.groupId, scope.sourceClassId)
            : false;
  if (!valid) throw new PaymentDomainError('INVALID_SCOPE_DESCRIPTOR', 'Scope owner fields do not match the declared financial scope kind.');
};

export const payerIdentity = (actor: PaymentActor): { kind: PaymentPayerKind; id: number } => {
  if (actor.kind === 'member' && Number.isSafeInteger(actor.memberProfileId) && Number(actor.memberProfileId) > 0 && actor.studentId === undefined) {
    return { kind: 'member', id: Number(actor.memberProfileId) };
  }
  if (actor.kind === 'cgm_student' && Number.isSafeInteger(actor.studentId) && Number(actor.studentId) > 0 && actor.memberProfileId === undefined) {
    return { kind: 'cgm_student', id: Number(actor.studentId) };
  }
  throw new PaymentDomainError('INVALID_PAYER_IDENTITY', 'Payer identity must resolve to exactly one authenticated Society member or CGM student.');
};

export const canReviewDirectSubmission = (input: {
  reviewer: PaymentActor;
  payer: PaymentActor;
  reviewerIsActive: boolean;
  reviewerIsPhantom: boolean;
  hasScopeReviewPermission: boolean;
  submissionStatus: DirectSubmissionStatus;
}): boolean => {
  if (!input.reviewerIsActive || input.submissionStatus !== 'pending_review') return false;
  const reviewerIdentity = payerIdentity(input.reviewer);
  const payer = payerIdentity(input.payer);
  if (reviewerIdentity.kind === payer.kind && reviewerIdentity.id === payer.id) return false;
  return input.reviewerIsPhantom || (input.reviewer.kind === 'member' && input.hasScopeReviewPermission);
};

export const canApproveRefund = (input: {
  approver: PaymentActor;
  approverIsActive: boolean;
  approverIsPhantom: boolean;
  refundStatus: RefundStatus;
}): boolean => input.approver.kind === 'member'
  && input.approverIsActive
  && input.approverIsPhantom
  && input.refundStatus === 'pending_phantom_approval';

export const isLegalDirectSubmissionTransition = (from: DirectSubmissionStatus, to: DirectSubmissionStatus): boolean =>
  from === 'pending_review' && (to === 'verified' || to === 'rejected' || to === 'withdrawn');

export const isLegalRefundTransition = (from: RefundStatus, to: RefundStatus, actorIsPhantom: boolean): boolean => {
  if (from === 'pending_phantom_approval') return actorIsPhantom && (to === 'approved_pending_execution' || to === 'rejected');
  if (from === 'approved_pending_execution') return to === 'submitted' || to === 'failed';
  if (from === 'submitted') return to === 'confirmed' || to === 'failed';
  return false;
};
