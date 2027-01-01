import type { Env } from '../../env';
import { PaymentDomainError } from '../../../shared/society-payments/domain';

export type ProviderMode = 'test' | 'live';
export interface ProviderSecretBindingRequest {
  mode: ProviderMode;
  secretBindingRef: string;
  bindingVersion?: string;
  expectedMode?: ProviderMode;
  expectedProviderKey?: string;
  expectedAccountIdentity?: string;
  purpose?: 'api' | 'webhook_signer';
}
export interface ResolvedProviderSecret {
  mode: ProviderMode;
  secretBindingRef: string;
  bindingVersion: string;
  providerKey: string;
  accountIdentity: string;
  purpose: 'api' | 'webhook_signer';
  secret: string;
}

const REF_PATTERN = /^[a-z][a-z0-9._:-]{0,79}$/;
type VersionedSecret = { secret: string; status?: 'active' | 'revoked'; providerKey?: string; accountIdentity?: string; purpose?: 'api' | 'webhook_signer' };
type BindingEntry = string | { activeVersion?: string; versions: Record<string, VersionedSecret> };
const VERSION_PATTERN = /^v[1-9][0-9]{0,7}$/;

const bindingMap = (source: string | undefined, mode: ProviderMode): Record<string, BindingEntry> => {
  let parsed: unknown;
  try { parsed = JSON.parse(String(source || '')); } catch {
    throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_UNAVAILABLE', `Society payment ${mode}-mode secret bindings are unavailable.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_UNAVAILABLE', `Society payment ${mode}-mode secret bindings are unavailable.`);
  }
  const raw = parsed as Record<string, unknown>;
  const map: Record<string, BindingEntry> = {};
  for (const [ref, value] of Object.entries(raw)) {
    if (!REF_PATTERN.test(ref)) throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_INVALID', `Society payment ${mode}-mode secret binding configuration is invalid.`);
    if (typeof value === 'string' && value.length) {
      // Compatibility for existing synthetic fixtures only. Legacy strings pin to v1.
      map[ref] = value;
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_INVALID', `Society payment ${mode}-mode secret binding configuration is invalid.`);
    }
    const candidate = value as { activeVersion?: unknown; versions?: unknown };
    if (!candidate.versions || typeof candidate.versions !== 'object' || Array.isArray(candidate.versions)) {
      throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_INVALID', `Society payment ${mode}-mode secret binding versions are invalid.`);
    }
    const versions = candidate.versions as Record<string, unknown>;
    for (const [version, versionValue] of Object.entries(versions)) {
      if (!VERSION_PATTERN.test(version) || !versionValue || typeof versionValue !== 'object' || Array.isArray(versionValue)) {
        throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_INVALID', `Society payment ${mode}-mode secret binding version is invalid.`);
      }
      const item = versionValue as Record<string, unknown>;
      if (typeof item.secret !== 'string' || !item.secret.length
        || (item.status !== undefined && item.status !== 'active' && item.status !== 'revoked')
        || (item.purpose !== undefined && item.purpose !== 'api' && item.purpose !== 'webhook_signer')
        || (item.providerKey !== undefined && (typeof item.providerKey !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(item.providerKey)))
        || (item.accountIdentity !== undefined && (typeof item.accountIdentity !== 'string' || !item.accountIdentity.trim() || item.accountIdentity.length > 180))) {
        throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_INVALID', `Society payment ${mode}-mode secret binding version metadata is invalid.`);
      }
    }
    if (candidate.activeVersion !== undefined && (typeof candidate.activeVersion !== 'string' || !VERSION_PATTERN.test(candidate.activeVersion) || !versions[candidate.activeVersion])) {
      throw new PaymentDomainError('PROVIDER_SECRET_BINDINGS_INVALID', `Society payment ${mode}-mode active secret binding version is invalid.`);
    }
    map[ref] = value as BindingEntry;
  }
  return map;
};

/**
 * Resolve one exact reference and version from only its matching mode's map.
 * A versioned entry is never resolved through its mutable activeVersion alias.
 * Legacy string entries remain a v1-only compatibility path for synthetic fixtures.
 */
export const resolveProviderSecretBinding = (
  env: Pick<Env, 'SOCIETY_PAYMENT_TEST_SECRET_BINDINGS' | 'SOCIETY_PAYMENT_LIVE_SECRET_BINDINGS'>,
  request: ProviderSecretBindingRequest,
): ResolvedProviderSecret => {
  if (request.mode !== 'test' && request.mode !== 'live') {
    throw new PaymentDomainError('INVALID_PROVIDER_MODE', 'Provider mode must be test or live.');
  }
  if (request.expectedMode !== undefined && request.expectedMode !== request.mode) {
    throw new PaymentDomainError('PROVIDER_MODE_MISMATCH', 'Provider secret mode does not match the immutable payment snapshot.');
  }
  if (!REF_PATTERN.test(String(request.secretBindingRef || ''))) {
    throw new PaymentDomainError('INVALID_SECRET_BINDING_REF', 'Provider secret binding reference is not an allowlisted key.');
  }
  const bindings = request.mode === 'test'
    ? bindingMap(env.SOCIETY_PAYMENT_TEST_SECRET_BINDINGS, 'test')
    : bindingMap(env.SOCIETY_PAYMENT_LIVE_SECRET_BINDINGS, 'live');
  if (!Object.prototype.hasOwnProperty.call(bindings, request.secretBindingRef)) {
    throw new PaymentDomainError('PROVIDER_SECRET_BINDING_NOT_ALLOWLISTED', `Provider secret binding is not configured for ${request.mode} mode.`);
  }
  const entry = bindings[request.secretBindingRef];
  const version = request.bindingVersion || (typeof entry === 'string' ? 'v1' : '');
  if (!VERSION_PATTERN.test(version)) {
    throw new PaymentDomainError('PROVIDER_SECRET_BINDING_VERSION_REQUIRED', 'An exact immutable provider credential version is required.');
  }
  let material: VersionedSecret;
  if (typeof entry === 'string') {
    if (version !== 'v1') throw new PaymentDomainError('PROVIDER_SECRET_BINDING_VERSION_UNAVAILABLE', 'The requested immutable credential version is unavailable.');
    material = { secret: entry, status: 'active', providerKey: request.expectedProviderKey || 'mock', accountIdentity: `synthetic:${request.secretBindingRef}`, purpose: 'api' };
  } else {
    const candidate = entry.versions[version];
    if (!candidate || candidate.status === 'revoked') {
      throw new PaymentDomainError('PROVIDER_SECRET_BINDING_VERSION_UNAVAILABLE', 'The requested immutable credential version is unavailable or revoked.');
    }
    material = candidate;
  }
  const providerKey = material.providerKey || request.expectedProviderKey || 'mock';
  const accountIdentity = String(material.accountIdentity || `synthetic:${request.secretBindingRef}`).trim();
  const purpose = material.purpose || request.purpose || 'api';
  if (request.purpose && purpose !== request.purpose) throw new PaymentDomainError('PROVIDER_SECRET_PURPOSE_MISMATCH', 'Provider credential purpose does not match this operation.');
  if (request.expectedProviderKey && providerKey !== request.expectedProviderKey) throw new PaymentDomainError('PROVIDER_ACCOUNT_BINDING_MISMATCH', 'Provider credential binding does not match the expected provider.');
  if (request.expectedAccountIdentity && accountIdentity !== request.expectedAccountIdentity) throw new PaymentDomainError('PROVIDER_ACCOUNT_BINDING_MISMATCH', 'Provider credential binding does not match the pinned merchant account.');
  if (typeof material.secret !== 'string' || !material.secret.length) {
    throw new PaymentDomainError('PROVIDER_SECRET_BINDING_EMPTY', `Society payment ${request.mode}-mode credential is unavailable.`);
  }
  return { mode: request.mode, secretBindingRef: request.secretBindingRef, bindingVersion: version,
    providerKey, accountIdentity, purpose, secret: material.secret };
};
