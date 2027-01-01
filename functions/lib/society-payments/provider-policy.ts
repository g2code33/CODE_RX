import { PaymentDomainError } from '../../../shared/society-payments/domain';
import type { ProviderMode } from './secret-bindings';

/**
 * Gateway/provider execution is intentionally disabled in R3.4B.2. A test
 * adapter or synthetic value is not a production authorization capability.
 */
export const SOCIETY_PAYMENT_PROVIDER_POLICY = Object.freeze({
  allowedModes: Object.freeze([] as const),
  liveEnabled: false as const,
  gatewayEnabled: false as const,
});

export type ProviderOperation =
  | 'initialize'
  | 'verify'
  | 'webhook'
  | 'reconcile'
  | 'refund_request'
  | 'refund_approve'
  | 'refund_execute'
  | 'refund_verify'
  | 'background'
  | 'initialization_lookup';

export const assertProviderOperationAllowed = (
  mode: ProviderMode,
  operation: ProviderOperation,
): void => {
  void mode;
  throw new PaymentDomainError(
    'PROVIDER_OPERATION_UNAVAILABLE',
    `Society payment ${operation} is blocked until an isolated settlement authority and independent provider evidence are implemented.`,
  );
};
