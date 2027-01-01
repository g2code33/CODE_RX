import type { ProviderMode, ResolvedProviderSecret } from './secret-bindings';
import { PaymentDomainError } from '../../../shared/society-payments/domain';
import { assertProviderOperationAllowed, type ProviderOperation } from './provider-policy';
import { createMockSocietyPaymentProvider } from './mock-provider';

export type ProviderTransactionStatus = 'pending' | 'succeeded' | 'failed' | 'not_found';
export type ProviderRefundStatus = 'pending' | 'succeeded' | 'failed' | 'not_found';

export interface ProviderProfileContext {
  profileId: number;
  profileRef: string;
  providerKey: string;
  mode: ProviderMode;
  configId: number;
  configVersion: number;
  applicationIdentity: string;
  secretBindingRef: string;
  secretBindingVersion?: string;
  providerAccountIdentity?: string;
}
export interface ProviderInitializeInput extends ProviderProfileContext {
  paymentReference: string;
  amountMinor: number;
  currency: string;
  channels: string[];
}
export interface ProviderInitializeResult {
  providerTransactionReference: string;
  checkoutUrl: string | null;
  status: 'pending';
}
export interface ProviderTransactionResult {
  providerTransactionReference: string;
  /** Opaque canonical decimal/string ID; never coerce through Number. */
  providerTransactionId?: string | null;
  providerAccountIdentity?: string | null;
  mode?: ProviderMode | null;
  originalAttemptReference?: string | null;
  evidenceSource?: 'api_verification' | 'synthetic_mock' | null;
  evidenceNonce?: string | null;
  verifiedAt?: string | null;
  status: ProviderTransactionStatus;
  amountMinor: number | null;
  currency: string | null;
}
export interface ProviderWebhookEvent {
  eventId: string;
  eventType: string;
  transactionReference?: string;
  refundReference?: string;
}
export interface ProviderRefundInput extends ProviderProfileContext {
  providerTransactionReference: string;
  refundReference: string;
  amountMinor: number;
  currency: string;
}
export interface ProviderRefundResult {
  providerRefundReference: string;
  providerRefundId?: string | null;
  providerTransactionId?: string | null;
  providerAccountIdentity?: string | null;
  mode?: ProviderMode | null;
  status: ProviderRefundStatus;
  amountMinor: number | null;
  currency: string | null;
}
export interface ProviderReconciliationInput extends ProviderProfileContext {
  sourceReference: string;
  expectedAmountMinor: number;
  currency: string;
}
export interface ProviderReconciliationResult {
  sourceReference: string;
  matched: boolean;
  actualAmountMinor: number | null;
  currency: string | null;
  providerTransactionReference: string | null;
}

/** Provider-neutral interface. A real adapter is intentionally not registered in 4A/4B. */
export interface SocietyPaymentProviderAdapter {
  readonly providerKey: string;
  readonly supportedModes?: readonly ProviderMode[];
  initialize(input: ProviderInitializeInput, credentials: ResolvedProviderSecret): Promise<ProviderInitializeResult>;
  verifyTransaction(reference: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<ProviderTransactionResult>;
  /** Optional read-only lookup, supported only when an adapter explicitly implements it. */
  lookupInitialization?(paymentReference: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<ProviderTransactionResult>;
  verifyWebhook(rawBody: Uint8Array, signature: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<boolean>;
  parseWebhook(rawBody: Uint8Array): ProviderWebhookEvent;
  initiateRefund(input: ProviderRefundInput, credentials: ResolvedProviderSecret): Promise<ProviderRefundResult>;
  verifyRefund(reference: string, context: ProviderProfileContext, credentials: ResolvedProviderSecret): Promise<ProviderRefundResult>;
  reconcile(input: ProviderReconciliationInput, credentials: ResolvedProviderSecret): Promise<ProviderReconciliationResult>;
}


const registryConstructionKey = Symbol('private-synthetic-registry-construction');
const registryInstances = new WeakSet<object>();

export class SocietyPaymentProviderRegistry {
  readonly #adapters = new Map<string, SocietyPaymentProviderAdapter>();

  constructor(key?: symbol, mock?: ReturnType<typeof createMockSocietyPaymentProvider>) {
    if (key !== undefined || mock !== undefined) {
      if (key !== registryConstructionKey || !mock) {
        throw new PaymentDomainError('PROVIDER_ADAPTER_NOT_SYNTHETIC', 'Provider registries can only be populated by the private synthetic-test factory.');
      }
      const operationByMethod: Record<string, ProviderOperation> = {
        initialize: 'initialize', verifyTransaction: 'verify', lookupInitialization: 'initialization_lookup', verifyWebhook: 'webhook',
        initiateRefund: 'refund_execute', verifyRefund: 'refund_verify', reconcile: 'reconcile',
      };
      const operationMethods = new Map(Object.keys(operationByMethod).map((name) => [name, (mock as any)[name].bind(mock)]));
      const guarded = new Proxy(mock, {
        get(target, property, receiver) {
          const operation = typeof property === 'string' ? operationByMethod[property] : undefined;
          if (!operation || typeof property !== 'string') return Reflect.get(target, property, receiver) as unknown;
          if (property === 'lookupInitialization' && !target.lookupEnabled) return undefined;
          const operationMethod = operationMethods.get(property)!;
          return (...args: unknown[]) => {
            const modeContextIndex: Record<string, number> = { initialize: 0, verifyTransaction: 1, lookupInitialization: 1, verifyWebhook: 2, initiateRefund: 0, verifyRefund: 1, reconcile: 0 };
            const credentialsIndex: Record<string, number> = { initialize: 1, verifyTransaction: 2, lookupInitialization: 2, verifyWebhook: 3, initiateRefund: 1, verifyRefund: 2, reconcile: 1 };
            const modeContext = args[modeContextIndex[property]] as { mode?: ProviderMode } | undefined;
            const credentials = args[credentialsIndex[property]] as { mode?: ProviderMode } | undefined;
            const mode = modeContext?.mode;
            if (mode !== 'test' && mode !== 'live') throw new Error('Provider adapter operation requires an explicit test-only mode.');
            assertProviderOperationAllowed(mode, operation);
            if (credentials?.mode && credentials.mode !== mode) {
              throw new Error('Provider credentials do not match the operation mode.');
            }
            return Reflect.apply(operationMethod, target, args);
          };
        },
        set(target, property, value, receiver) {
          if (typeof property === 'string' && Object.hasOwn(operationByMethod, property)) return false;
          return Reflect.set(target, property, value, receiver);
        },
        defineProperty(target, property, descriptor) {
          if (typeof property === 'string' && Object.hasOwn(operationByMethod, property)) return false;
          return Reflect.defineProperty(target, property, descriptor);
        },
        setPrototypeOf() { return false; },
      });
      this.#adapters.set('mock', guarded);
    }
    registryInstances.add(this);
    Object.freeze(this);
  }

  get(providerKey: string): SocietyPaymentProviderAdapter | null {
    return this.#adapters.get(String(providerKey || '')) || null;
  }
}

// Registry instances are exposed to tests; freeze the prototype as well as each instance
// so neither an instance override nor a shared prototype patch can replace lookup policy.
Object.freeze(SocietyPaymentProviderRegistry.prototype);

/** Reject duck-typed and proxied registries at exported workflow boundaries. */
export const isTrustedSocietyPaymentProviderRegistry = (value: unknown): value is SocietyPaymentProviderRegistry =>
  typeof value === 'object' && value !== null && registryInstances.has(value)
  && Object.getPrototypeOf(value) === SocietyPaymentProviderRegistry.prototype;

/** Tests obtain a fresh in-module mock and registry; callers cannot supply an adapter. */
export const createSyntheticTestProvider = (): { adapter: ReturnType<typeof createMockSocietyPaymentProvider>; registry: SocietyPaymentProviderRegistry } => {
  const mock = createMockSocietyPaymentProvider();
  const registry = new SocietyPaymentProviderRegistry(registryConstructionKey, mock);
  return { adapter: registry.get('mock') as ReturnType<typeof createMockSocietyPaymentProvider>, registry };
};

export const createSyntheticTestProviderRegistry = (): SocietyPaymentProviderRegistry => createSyntheticTestProvider().registry;
