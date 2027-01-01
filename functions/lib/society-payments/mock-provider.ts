import { PaymentDomainError } from '../../../shared/society-payments/domain';
import type { ResolvedProviderSecret } from './secret-bindings';
import type {
  ProviderInitializeInput,
  ProviderInitializeResult,
  ProviderProfileContext,
  ProviderReconciliationInput,
  ProviderReconciliationResult,
  ProviderRefundInput,
  ProviderRefundResult,
  ProviderTransactionResult,
  ProviderWebhookEvent,
  SocietyPaymentProviderAdapter,
} from './provider';
import { assertProviderOperationAllowed, type ProviderOperation } from './provider-policy';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const toHex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const fromHex = (value: string): Uint8Array => {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return new Uint8Array();
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
};
const hmac = async (body: Uint8Array, secret: string): Promise<Uint8Array> => {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const copy = new Uint8Array(body.byteLength);
  copy.set(body);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, copy));
};
const constantTimeEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) difference |= (left[index] || 0) ^ (right[index] || 0);
  return difference === 0;
};
const requireCredentials = (context: ProviderProfileContext, credentials: ResolvedProviderSecret): void => {
  if (credentials.mode !== context.mode || credentials.secretBindingRef !== context.secretBindingRef
    || (context.secretBindingVersion && credentials.bindingVersion !== context.secretBindingVersion)
    || (context.providerAccountIdentity && credentials.accountIdentity !== context.providerAccountIdentity)
    || !credentials.secret) {
    throw new PaymentDomainError('PROVIDER_CREDENTIAL_CONTEXT_MISMATCH', 'Provider credentials do not match the immutable profile configuration.');
  }
};

/** Test-only deterministic adapter. It never opens sockets or calls a remote provider. */
class MockSocietyPaymentProvider implements SocietyPaymentProviderAdapter {
  readonly providerKey = 'mock';
  readonly supportedModes = ['test'] as const;
  lookupEnabled = true;
  private readonly transactions = new Map<string, ProviderTransactionResult>();
  private readonly lookupResults = new Map<string, ProviderTransactionResult>();
  private readonly lookupResultQueues = new Map<string, ProviderTransactionResult[]>();
  private readonly refunds = new Map<string, ProviderRefundResult>();
  private readonly failures = new Map<string, number>();
  private loseInitializeResponseCount = 0;
  private failAfterInitializeBeginCount = 0;
  private initializationInvocations = 0;
  private initializationLookupInvocations = 0;
  private lookupGate: { started: () => void; startedPromise: Promise<void>; releasedPromise: Promise<void>; release: () => void } | null = null;

  holdNextInitializationLookup(): { started: Promise<void>; release: () => void } {
    let markStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const releasedPromise = new Promise<void>((resolve) => { release = resolve; });
    this.lookupGate = { started: markStarted, startedPromise: started, releasedPromise, release };
    return { started, release };
  }

  get initializeInvocationCount(): number { return this.initializationInvocations; }
  get lookupInvocationCount(): number { return this.initializationLookupInvocations; }

  /** Simulates a process interruption after entry but before synthetic acceptance. */
  crashNextInitializeAfterBegin(count = 1): void {
    this.failAfterInitializeBeginCount = Math.max(0, Math.floor(count));
  }

  /** Simulates provider-side acceptance followed by a lost response; never uses a network. */
  loseNextInitializeResponse(count = 1): void {
    this.loseInitializeResponseCount = Math.max(0, Math.floor(count));
  }

  failNext(operation: 'initialize' | 'lookup' | 'verify' | 'webhook' | 'refund' | 'refund_verify' | 'reconcile', count = 1): void {
    this.failures.set(operation, Math.max(0, Math.floor(count)));
  }

  setTransaction(reference: string, result: Partial<ProviderTransactionResult> & Pick<ProviderTransactionResult, 'status'>): void {
    this.transactions.set(reference, {
      ...result,
      providerTransactionReference: result.providerTransactionReference || reference,
      providerTransactionId: result.providerTransactionId || `mock-txn:${reference}`,
      originalAttemptReference: result.originalAttemptReference || reference,
      status: result.status,
      amountMinor: result.amountMinor ?? null,
      currency: result.currency ?? null,
      evidenceSource: result.evidenceSource || 'synthetic_mock',
      verifiedAt: result.verifiedAt || new Date().toISOString(),
    });
  }

  setInitializationLookupResult(reference: string, result: ProviderTransactionResult): void {
    this.lookupResults.set(reference, { ...result, evidenceNonce: result.evidenceNonce || crypto.randomUUID() });
  }

  queueInitializationLookupResults(reference: string, results: ProviderTransactionResult[]): void {
    this.lookupResultQueues.set(reference, results.map((result) => ({ ...result, evidenceNonce: result.evidenceNonce || crypto.randomUUID() })));
  }

  setRefund(reference: string, result: Partial<ProviderRefundResult> & Pick<ProviderRefundResult, 'status'>): void {
    this.refunds.set(reference, {
      providerRefundReference: reference,
      status: result.status,
      amountMinor: result.amountMinor ?? null,
      currency: result.currency ?? null,
    });
  }

  private enforcePolicy(mode: string, operation: ProviderOperation): void {
    if (mode !== 'test' && mode !== 'live') throw new PaymentDomainError('PROVIDER_MODE_REQUIRED', 'Provider adapter operation requires an explicit mode.');
    assertProviderOperationAllowed(mode, operation);
  }

  private maybeFail(operation: string): void {
    const remaining = this.failures.get(operation) || 0;
    if (!remaining) return;
    if (remaining <= 1) this.failures.delete(operation);
    else this.failures.set(operation, remaining - 1);
    throw new PaymentDomainError('MOCK_PROVIDER_TRANSIENT_FAILURE', `Mock provider ${operation} failure.`);
  }

  async initialize(input: ProviderInitializeInput, credentials: ResolvedProviderSecret): Promise<ProviderInitializeResult> {
    this.enforcePolicy(input.mode, 'initialize');
    this.initializationInvocations += 1;
    requireCredentials(input, credentials);
    if (this.failAfterInitializeBeginCount > 0) {
      this.failAfterInitializeBeginCount -= 1;
      throw new PaymentDomainError('MOCK_INITIALIZE_CRASH_AFTER_BEGIN', 'Synthetic process interruption immediately after initialization invocation began.');
    }
    this.maybeFail('initialize');
    this.transactions.set(input.paymentReference, {
      providerTransactionReference: input.paymentReference,
      status: 'pending', amountMinor: input.amountMinor, currency: input.currency,
    });
    if (this.loseInitializeResponseCount > 0) {
      this.loseInitializeResponseCount -= 1;
      throw new PaymentDomainError('MOCK_PROVIDER_RESPONSE_LOST', 'Synthetic provider accepted initialization but its response was lost.');
    }
    return {
      providerTransactionReference: input.paymentReference,
      checkoutUrl: `https://mock-provider.invalid/checkout/${encodeURIComponent(input.paymentReference)}`,
      status: 'pending',
    };
  }

  async verifyTransaction(reference: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<ProviderTransactionResult> {
    this.enforcePolicy(context.mode, 'verify');
    requireCredentials(context, credentials);
    this.maybeFail('verify');
    const found = this.transactions.get(reference);
    return {
      providerTransactionReference: reference,
      providerTransactionId: found?.providerTransactionId || `mock-txn:${reference}`,
      providerAccountIdentity: found?.providerAccountIdentity || context.providerAccountIdentity || `synthetic:${context.secretBindingRef}`,
      mode: found?.mode || context.mode,
      originalAttemptReference: found?.originalAttemptReference || reference,
      evidenceSource: 'synthetic_mock',
      verifiedAt: new Date().toISOString(),
      status: found?.status || 'not_found', amountMinor: found?.amountMinor ?? null, currency: found?.currency ?? null,
    };
  }

  async lookupInitialization(paymentReference: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<ProviderTransactionResult> {
    this.enforcePolicy(context.mode, 'initialization_lookup');
    this.initializationLookupInvocations += 1;
    requireCredentials(context, credentials);
    const gate = this.lookupGate;
    if (gate) {
      this.lookupGate = null;
      gate.started();
      await gate.releasedPromise;
    }
    this.maybeFail('lookup');
    const queued = this.lookupResultQueues.get(paymentReference);
    if (queued?.length) {
      const next = queued.shift()!;
      if (!queued.length) this.lookupResultQueues.delete(paymentReference);
      return { ...next };
    }
    const custom = this.lookupResults.get(paymentReference);
    if (custom) return { ...custom };
    const found = this.transactions.get(paymentReference);
    if (!found) return {
      providerTransactionReference: '', status: 'not_found', amountMinor: null, currency: null,
      mode: context.mode, providerAccountIdentity: context.providerAccountIdentity || null,
      originalAttemptReference: paymentReference, evidenceSource: 'synthetic_mock', evidenceNonce: crypto.randomUUID(), verifiedAt: new Date().toISOString(),
    };
    return {
      ...found,
      providerTransactionReference: found.providerTransactionReference || paymentReference,
      providerTransactionId: found.providerTransactionId || `mock-txn:${paymentReference}`,
      providerAccountIdentity: found.providerAccountIdentity || context.providerAccountIdentity || null,
      mode: found.mode || context.mode,
      originalAttemptReference: found.originalAttemptReference || paymentReference,
      evidenceSource: found.evidenceSource || 'synthetic_mock',
      evidenceNonce: crypto.randomUUID(),
      verifiedAt: found.verifiedAt || new Date().toISOString(),
    };
  }

  async verifyWebhook(rawBody: Uint8Array, signature: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<boolean> {
    this.enforcePolicy(context.mode, 'webhook');
    requireCredentials(context, credentials);
    this.maybeFail('webhook');
    const match = /^hmac-sha256=([0-9a-f]{64})$/i.exec(String(signature || ''));
    if (!match) return false;
    const expected = await hmac(rawBody, credentials.secret);
    const provided = fromHex(match[1]);
    return constantTimeEqual(expected, provided);
  }

  parseWebhook(rawBody: Uint8Array): ProviderWebhookEvent {
    let event: any;
    try { event = JSON.parse(decoder.decode(rawBody)); } catch {
      throw new PaymentDomainError('INVALID_PROVIDER_EVENT', 'Provider event payload is invalid.');
    }
    if (!event || typeof event !== 'object' || Array.isArray(event)
      || typeof event.eventId !== 'string' || !event.eventId.trim()
      || typeof event.eventType !== 'string' || !event.eventType.trim()) {
      throw new PaymentDomainError('INVALID_PROVIDER_EVENT', 'Provider event identity is invalid.');
    }
    return {
      eventId: event.eventId.trim().slice(0, 180),
      eventType: event.eventType.trim().slice(0, 120),
      ...(typeof event.transactionReference === 'string' ? { transactionReference: event.transactionReference.slice(0, 180) } : {}),
      ...(typeof event.refundReference === 'string' ? { refundReference: event.refundReference.slice(0, 180) } : {}),
    };
  }

  async initiateRefund(input: ProviderRefundInput, credentials: ResolvedProviderSecret): Promise<ProviderRefundResult> {
    this.enforcePolicy(input.mode, 'refund_execute');
    requireCredentials(input, credentials);
    this.maybeFail('refund');
    const result: ProviderRefundResult = {
      providerRefundReference: input.refundReference, status: 'pending',
      amountMinor: input.amountMinor, currency: input.currency,
    };
    this.refunds.set(input.refundReference, result);
    return result;
  }

  async verifyRefund(reference: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<ProviderRefundResult> {
    this.enforcePolicy(context.mode, 'refund_verify');
    requireCredentials(context, credentials);
    this.maybeFail('refund_verify');
    return this.refunds.get(reference) || {
      providerRefundReference: reference, status: 'not_found', amountMinor: null, currency: null,
    };
  }

  async reconcile(input: ProviderReconciliationInput, credentials: ResolvedProviderSecret): Promise<ProviderReconciliationResult> {
    this.enforcePolicy(input.mode, 'reconcile');
    requireCredentials(input, credentials);
    this.maybeFail('reconcile');
    const transaction = this.transactions.get(input.sourceReference);
    const matched = Boolean(transaction && transaction.status === 'succeeded'
      && transaction.amountMinor === input.expectedAmountMinor && transaction.currency === input.currency);
    return {
      sourceReference: input.sourceReference, matched,
      actualAmountMinor: transaction?.amountMinor ?? null,
      currency: transaction?.currency ?? null,
      providerTransactionReference: transaction?.providerTransactionReference ?? null,
    };
  }
}

const MOCK_DISPATCH_METHODS = new Set([
  'initialize', 'verifyTransaction', 'lookupInitialization', 'verifyWebhook', 'parseWebhook',
  'initiateRefund', 'verifyRefund', 'reconcile', 'enforcePolicy',
]);
Object.freeze(MockSocietyPaymentProvider.prototype);

/**
 * Internal synthetic fixture factory. Even direct imports receive a hardened façade:
 * dispatch methods are bound to the private instance and cannot be replaced, while
 * fixture-control methods remain available to tests.
 */
export const createMockSocietyPaymentProvider = () => {
  const target = new MockSocietyPaymentProvider();
  const boundMethods = new Map<PropertyKey, Function>();
  return new Proxy(target, {
    get(instance, property, receiver) {
      const value = Reflect.get(instance, property, instance) as unknown;
      if (typeof value !== 'function') return value;
      let bound = boundMethods.get(property);
      if (!bound) {
        bound = value.bind(instance);
        boundMethods.set(property, bound);
      }
      return bound;
    },
    set(instance, property, value, receiver) {
      if (typeof property === 'string' && MOCK_DISPATCH_METHODS.has(property)) return false;
      return Reflect.set(instance, property, value, instance);
    },
    defineProperty(instance, property, descriptor) {
      if (typeof property === 'string' && MOCK_DISPATCH_METHODS.has(property)) return false;
      return Reflect.defineProperty(instance, property, descriptor);
    },
    setPrototypeOf() { return false; },
  });
};

export const signMockProviderWebhook = async (body: Uint8Array, secret: string): Promise<string> =>
  `hmac-sha256=${toHex(await hmac(body, secret))}`;
