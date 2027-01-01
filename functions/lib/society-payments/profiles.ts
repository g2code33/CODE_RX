import { PaymentDomainError, assertCurrency } from '../../../shared/society-payments/domain';
import {
  assertPhantom,
  assertSocietyPaymentSchemaReady,
  paymentAuditStatement,
  type ResolvedPaymentActor,
} from './service';

const asId = (value: unknown, label: string): number => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new PaymentDomainError('INVALID_ID', `${label} must be a positive integer.`);
  return id;
};
const cleanText = (value: unknown, label: string, max: number): string => {
  const result = String(value ?? '').trim();
  if (!result || result.length > max) throw new PaymentDomainError('INVALID_PROFILE_FIELD', `${label} is required and must be no longer than ${max} characters.`);
  return result;
};
const parseStringList = (value: unknown, label: string, maxItems = 32): string[] => {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxItems) throw new PaymentDomainError('INVALID_PROFILE_CONFIG', `${label} must contain between 1 and ${maxItems} entries.`);
  const values = value.map((entry) => String(entry).trim());
  if (values.some((entry) => !entry || entry.length > 80) || new Set(values).size !== values.length) {
    throw new PaymentDomainError('INVALID_PROFILE_CONFIG', `${label} entries must be unique non-empty strings of at most 80 characters.`);
  }
  return values;
};
const normalizeCapabilities = (value: unknown): Record<string, boolean> => {
  const allowed = ['initialize', 'verify', 'webhooks', 'refunds', 'reconciliation'];
  if (value === undefined || value === null) return Object.fromEntries(allowed.map((key) => [key, false]));
  if (typeof value !== 'object' || Array.isArray(value)) throw new PaymentDomainError('INVALID_PROFILE_CONFIG', 'Capabilities must be an object of supported boolean flags.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !allowed.includes(key)) || Object.values(input).some((item) => typeof item !== 'boolean')) {
    throw new PaymentDomainError('INVALID_PROFILE_CONFIG', 'Capabilities may contain only initialize, verify, webhooks, refunds and reconciliation boolean flags.');
  }
  return Object.fromEntries(allowed.map((key) => [key, Boolean(input[key])]));
};
const json = (value: unknown, label: string): unknown => {
  try { return JSON.parse(String(value)); } catch { throw new PaymentDomainError('PROFILE_DATA_UNAVAILABLE', `${label} is unavailable.`); }
};
const bindingRef = (value: unknown): string => {
  const ref = cleanText(value, 'Secret binding reference', 80);
  if (!/^[a-z][a-z0-9._:-]{0,79}$/.test(ref)) throw new PaymentDomainError('INVALID_SECRET_BINDING_REF', 'Secret binding reference must be a lowercase allowlist key, not a secret value.');
  return ref;
};

export interface CreateMerchantProfileInput {
  providerKey: unknown;
  displayName: unknown;
}
export interface AppendProfileConfigInput {
  mode: unknown;
  secretBindingRef: unknown;
  secretBindingVersion?: unknown;
  applicationIdentity: unknown;
  currencies: unknown;
  channels: unknown;
  capabilities?: unknown;
}

const requirePhantom = async (db: D1Database, actor: ResolvedPaymentActor): Promise<void> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
};

/** Create an inert draft. No provider account is activated or configured implicitly. */
export const createMerchantProfile = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  input: CreateMerchantProfileInput,
): Promise<{ id: number; publicRef: string; status: 'draft' }> => {
  await requirePhantom(db, actor);
  assertPhantom(actor);
  const providerKey = cleanText(input.providerKey, 'Provider key', 64).toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(providerKey)) throw new PaymentDomainError('INVALID_PROVIDER_KEY', 'Provider key must be a lowercase identifier.');
  const displayName = cleanText(input.displayName, 'Profile display name', 120);
  const publicRef = `MP-${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`;
  await db.batch([
    db.prepare(`INSERT INTO society_payment_profiles (public_ref, provider_key, display_name, status, created_by_profile_id, updated_by_profile_id)
      VALUES (?, ?, ?, 'draft', ?, ?)`)
      .bind(publicRef, providerKey, displayName, actor.memberProfileId, actor.memberProfileId),
    paymentAuditStatement(db, {
      actor, action: 'payment.merchant_profile.created', recordType: 'merchant_profile', recordId: publicRef,
      outcome: 'succeeded', after: { publicRef, providerKey, displayName, status: 'draft' },
    }),
  ]);
  const row = await db.prepare('SELECT id FROM society_payment_profiles WHERE public_ref = ? LIMIT 1').bind(publicRef).first<{ id: number }>();
  if (!row) throw new PaymentDomainError('PROFILE_CREATE_FAILED', 'Merchant profile could not be created.');
  return { id: Number(row.id), publicRef, status: 'draft' };
};

/** Append a mode-specific immutable configuration; the binding reference is never a credential. */
export const appendMerchantProfileConfig = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  profileIdValue: unknown,
  input: AppendProfileConfigInput,
): Promise<{ id: number; profileId: number; mode: 'test' | 'live'; configVersion: number }> => {
  await requirePhantom(db, actor);
  assertPhantom(actor);
  const profileId = asId(profileIdValue, 'Merchant profile ID');
  const mode = String(input.mode || '') as 'test' | 'live';
  if (mode !== 'test' && mode !== 'live') throw new PaymentDomainError('INVALID_PROVIDER_MODE', 'Provider mode must be test or live.');
  const ref = bindingRef(input.secretBindingRef);
  const secretBindingVersion = String(input.secretBindingVersion || 'v1').trim();
  if (!/^v[1-9][0-9]{0,7}$/.test(secretBindingVersion)) throw new PaymentDomainError('INVALID_SECRET_BINDING_VERSION', 'Credential binding version must be an immutable version such as v1.');
  const appIdentity = cleanText(input.applicationIdentity, 'Application identity', 120);
  const currencies = parseStringList(input.currencies, 'Currencies').map((value) => assertCurrency(value));
  const channels = parseStringList(input.channels, 'Channels');
  if (channels.some((channel) => !/^[a-z][a-z0-9_-]{0,63}$/.test(channel))) throw new PaymentDomainError('INVALID_PROFILE_CONFIG', 'Channels must be lowercase provider channel identifiers.');
  const capabilities = normalizeCapabilities(input.capabilities);
  const profile = await db.prepare('SELECT id, public_ref, provider_key, status FROM society_payment_profiles WHERE id = ? LIMIT 1')
    .bind(profileId).first<{ id: number; public_ref: string; provider_key: string; status: string }>();
  if (!profile || profile.status === 'deactivated') throw new PaymentDomainError('PROFILE_NOT_AVAILABLE', 'Merchant profile is unavailable or deactivated.');
  const versionRow = await db.prepare('SELECT COALESCE(MAX(config_version), 0) AS version FROM society_payment_profile_configs WHERE profile_id = ? AND mode = ?')
    .bind(profileId, mode).first<{ version: number }>();
  const configVersion = Number(versionRow?.version || 0) + 1;
  const insert = await db.prepare(`INSERT INTO society_payment_profile_configs
    (profile_id, config_version, mode, secret_binding_ref, secret_binding_version, application_identity, currencies_json, channels_json, capabilities_json, created_by_profile_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(profileId, configVersion, mode, ref, secretBindingVersion, appIdentity, JSON.stringify(currencies), JSON.stringify(channels), JSON.stringify(capabilities), actor.memberProfileId);
  await db.batch([
    insert,
    paymentAuditStatement(db, {
      actor, action: 'payment.merchant_profile.config_appended', recordType: 'merchant_profile_config',
      recordId: `${profile.public_ref}:${mode}:v${configVersion}`, outcome: 'succeeded',
      after: { profileId, providerKey: profile.provider_key, mode, configVersion, bindingRef: ref, applicationIdentity: appIdentity, currencies, channels, capabilities },
    }),
  ]);
  const row = await db.prepare('SELECT id FROM society_payment_profile_configs WHERE profile_id = ? AND mode = ? AND config_version = ? LIMIT 1')
    .bind(profileId, mode, configVersion).first<{ id: number }>();
  if (!row) throw new PaymentDomainError('PROFILE_CONFIG_CREATE_FAILED', 'Merchant profile configuration could not be created.');
  return { id: Number(row.id), profileId, mode, configVersion };
};

export const setMerchantProfileStatus = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  profileIdValue: unknown,
  targetValue: unknown,
): Promise<boolean> => {
  await requirePhantom(db, actor);
  assertPhantom(actor);
  const profileId = asId(profileIdValue, 'Merchant profile ID');
  const target = String(targetValue || '');
  if (!['active', 'suspended', 'deactivated'].includes(target)) throw new PaymentDomainError('INVALID_PROFILE_STATUS', 'Profile status must be active, suspended or deactivated.');
  const profile = await db.prepare('SELECT id, public_ref, provider_key, status FROM society_payment_profiles WHERE id = ? LIMIT 1')
    .bind(profileId).first<{ id: number; public_ref: string; provider_key: string; status: string }>();
  if (!profile) throw new PaymentDomainError('PROFILE_NOT_FOUND', 'Merchant profile was not found.');
  if (profile.status === target) return false;
  const transitions: Record<string, string[]> = {
    draft: ['active', 'deactivated'], active: ['suspended', 'deactivated'], suspended: ['active', 'deactivated'], deactivated: [],
  };
  if (!transitions[profile.status]?.includes(target)) throw new PaymentDomainError('INVALID_PROFILE_TRANSITION', 'Merchant profile cannot move through that lifecycle transition.');
  if (target === 'active') {
    const testConfig = await db.prepare("SELECT id FROM society_payment_profile_configs WHERE profile_id = ? AND mode = 'test' LIMIT 1")
      .bind(profileId).first<{ id: number }>();
    if (!testConfig) throw new PaymentDomainError('TEST_CONFIG_REQUIRED', 'A test-mode configuration must exist before a profile can be activated.');
  }
  await db.batch([
    db.prepare(`UPDATE society_payment_profiles SET status = ?, updated_by_profile_id = ?, updated_at = CURRENT_TIMESTAMP,
      deactivated_at = CASE WHEN ? = 'deactivated' THEN CURRENT_TIMESTAMP ELSE deactivated_at END
      WHERE id = ? AND status = ?`).bind(target, actor.memberProfileId, target, profileId, profile.status),
    paymentAuditStatement(db, {
      actor, action: 'payment.merchant_profile.status_changed', recordType: 'merchant_profile', recordId: profile.public_ref,
      outcome: 'succeeded', before: { status: profile.status }, after: { status: target, note: 'Existing attempts keep their immutable profile snapshot.' },
    }),
  ]);
  return true;
};

export const assignMerchantProfileToScope = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  input: { profileId: unknown; scopeId: unknown; purposeKey: unknown; reason?: unknown },
): Promise<{ id: number; created: boolean }> => {
  await requirePhantom(db, actor);
  assertPhantom(actor);
  const profileId = asId(input.profileId, 'Merchant profile ID');
  const scopeId = asId(input.scopeId, 'Scope ID');
  const purpose = String(input.purposeKey || '');
  const purposes = ['membership_fee', 'class_fee', 'group_contribution', 'event_competition', 'donation', 'sponsorship', 'society_service', 'other'];
  if (!purposes.includes(purpose)) throw new PaymentDomainError('INVALID_PROFILE_PURPOSE', 'Payment purpose is not supported for a profile assignment.');
  const reason = String(input.reason || '').trim().slice(0, 1000) || null;
  const profile = await db.prepare("SELECT id, public_ref FROM society_payment_profiles WHERE id = ? AND status = 'active' LIMIT 1")
    .bind(profileId).first<{ id: number; public_ref: string }>();
  const scope = await db.prepare("SELECT id, scope_kind FROM society_payment_scopes WHERE id = ? AND status = 'active' LIMIT 1")
    .bind(scopeId).first<{ id: number; scope_kind: string }>();
  if (!profile || !scope) throw new PaymentDomainError('PROFILE_ASSIGNMENT_TARGET_INACTIVE', 'An active profile and financial scope are required.');
  const result = await db.prepare(`INSERT OR IGNORE INTO society_payment_profile_assignments
    (profile_id, scope_id, purpose_key, assigned_by_profile_id, reason)
    VALUES (?, ?, ?, ?, ?)`)
    .bind(profileId, scopeId, purpose, actor.memberProfileId, reason).run();
  const row = await db.prepare(`SELECT id FROM society_payment_profile_assignments
    WHERE profile_id = ? AND scope_id = ? AND purpose_key = ? AND status = 'active' LIMIT 1`)
    .bind(profileId, scopeId, purpose).first<{ id: number }>();
  if (!row) throw new PaymentDomainError('PROFILE_ASSIGNMENT_FAILED', 'Merchant profile assignment could not be recorded.');
  const created = Number(result.meta?.changes || 0) > 0;
  if (created) {
    try {
      await db.prepare(`INSERT INTO society_payment_audit
        (actor_kind, actor_member_profile_id, action, scope_id, record_type, record_id, outcome, after_json)
        VALUES ('member', ?, 'payment.merchant_profile.assigned', ?, 'merchant_profile_assignment', ?, 'succeeded', ?)`)
        .bind(actor.memberProfileId, scopeId, String(row.id), JSON.stringify({ profileId, purposeKey: purpose, reason })).run();
    } catch (error) {
      await db.prepare(`UPDATE society_payment_profile_assignments SET status = 'revoked', revoked_by_profile_id = ?, revoked_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'active'`).bind(actor.memberProfileId, row.id).run();
      throw error;
    }
  }
  return { id: Number(row.id), created };
};

export const revokeMerchantProfileAssignment = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  assignmentIdValue: unknown,
  reasonValue: unknown,
): Promise<boolean> => {
  await requirePhantom(db, actor);
  assertPhantom(actor);
  const assignmentId = asId(assignmentIdValue, 'Profile assignment ID');
  const reason = String(reasonValue || '').trim().slice(0, 1000) || null;
  const before = await db.prepare(`SELECT a.id, a.profile_id, a.scope_id, a.purpose_key, p.public_ref
    FROM society_payment_profile_assignments a JOIN society_payment_profiles p ON p.id = a.profile_id
    WHERE a.id = ? AND a.status = 'active' LIMIT 1`).bind(assignmentId)
    .first<{ id: number; profile_id: number; scope_id: number; purpose_key: string; public_ref: string }>();
  if (!before) return false;
  await db.batch([
    db.prepare(`UPDATE society_payment_profile_assignments SET status = 'revoked', revoked_by_profile_id = ?, revoked_at = CURRENT_TIMESTAMP, reason = COALESCE(?, reason)
      WHERE id = ? AND status = 'active'`).bind(actor.memberProfileId, reason, assignmentId),
    paymentAuditStatement(db, {
      actor, action: 'payment.merchant_profile.assignment_revoked', scopeId: Number(before.scope_id),
      recordType: 'merchant_profile_assignment', recordId: String(assignmentId), outcome: 'succeeded',
      before: { profileRef: before.public_ref, purposeKey: before.purpose_key }, after: { status: 'revoked', reason },
    }),
  ]);
  return true;
};

export const listMerchantProfiles = async (db: D1Database, actor: ResolvedPaymentActor) => {
  await requirePhantom(db, actor);
  const result = await db.prepare(`SELECT p.id, p.public_ref, p.provider_key, p.display_name, p.status,
    p.created_at, p.updated_at, p.deactivated_at,
    COALESCE((SELECT json_group_array(json_object('id', c.id, 'version', c.config_version, 'mode', c.mode,
      'applicationIdentity', c.application_identity, 'secretBindingRef', c.secret_binding_ref,
      'currencies', json(c.currencies_json), 'channels', json(c.channels_json), 'capabilities', json(c.capabilities_json)))
      FROM society_payment_profile_configs c WHERE c.profile_id = p.id), '[]') AS configs,
    COALESCE((SELECT COUNT(*) FROM society_payment_profile_assignments a WHERE a.profile_id = p.id AND a.status = 'active'), 0) AS assignment_count
    FROM society_payment_profiles p ORDER BY p.created_at, p.id`).all<any>();
  return (result.results || []).map((row) => {
    const { assignment_count, ...profile } = row;
    return {
      ...profile,
      configs: json(row.configs, 'Profile configuration summaries'),
      assignmentCount: Number(assignment_count),
    };
  });
};

export const listMerchantProfileAssignments = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  profileIdValue: unknown,
) => {
  await requirePhantom(db, actor);
  const profileId = asId(profileIdValue, 'Merchant profile ID');
  return (await db.prepare(`SELECT a.id, a.profile_id, a.scope_id, s.scope_kind, a.purpose_key, a.status,
    a.assigned_by_profile_id, a.assigned_at, a.revoked_by_profile_id, a.revoked_at, a.reason
    FROM society_payment_profile_assignments a JOIN society_payment_scopes s ON s.id = a.scope_id
    WHERE a.profile_id = ? ORDER BY a.assigned_at, a.id`).bind(profileId).all()).results || [];
};

/** Resolves only a profile's latest exact-mode config; never falls back across modes. */
export const getMerchantProfileRuntimeConfig = async (
  db: D1Database,
  profileIdValue: unknown,
  modeValue: unknown,
) => {
  const profileId = asId(profileIdValue, 'Merchant profile ID');
  const mode = String(modeValue || '');
  if (mode !== 'test' && mode !== 'live') throw new PaymentDomainError('INVALID_PROVIDER_MODE', 'Provider mode must be test or live.');
  const row = await db.prepare(`SELECT p.id AS profile_id, p.public_ref, p.provider_key, p.display_name, p.status AS profile_status,
    c.id AS config_id, c.config_version, c.mode, c.secret_binding_ref, c.secret_binding_version, c.application_identity,
    c.currencies_json, c.channels_json, c.capabilities_json
    FROM society_payment_profiles p JOIN society_payment_profile_configs c ON c.profile_id = p.id
    WHERE p.id = ? AND c.mode = ? ORDER BY c.config_version DESC LIMIT 1`).bind(profileId, mode).first<any>();
  if (!row) throw new PaymentDomainError('PROFILE_CONFIG_NOT_FOUND', 'No configuration exists for this exact merchant profile mode.');
  return {
    profileId: Number(row.profile_id), publicRef: row.public_ref, providerKey: row.provider_key,
    displayName: row.display_name, profileStatus: row.profile_status, configId: Number(row.config_id),
    configVersion: Number(row.config_version), mode: row.mode as 'test' | 'live',
    secretBindingRef: row.secret_binding_ref, secretBindingVersion: row.secret_binding_version || 'v1', applicationIdentity: row.application_identity,
    currencies: json(row.currencies_json, 'Profile currencies') as string[],
    channels: json(row.channels_json, 'Profile channels') as string[],
    capabilities: json(row.capabilities_json, 'Profile capabilities') as Record<string, boolean>,
  };
};

export const resolveAssignedMerchantProfile = async (
  db: D1Database,
  input: { profileId: unknown; scopeId: unknown; purposeKey: unknown; mode: unknown },
) => {
  const config = await getMerchantProfileRuntimeConfig(db, input.profileId, input.mode);
  if (config.profileStatus !== 'active') throw new PaymentDomainError('PROFILE_NOT_ACTIVE', 'Merchant profile is not active for new payment attempts.');
  const assignment = await db.prepare(`SELECT id FROM society_payment_profile_assignments
    WHERE profile_id = ? AND scope_id = ? AND purpose_key = ? AND status = 'active' LIMIT 1`)
    .bind(config.profileId, asId(input.scopeId, 'Scope ID'), String(input.purposeKey || '')).first<{ id: number }>();
  if (!assignment) throw new PaymentDomainError('PROFILE_SCOPE_NOT_ASSIGNED', 'Merchant profile is not assigned to this exact financial scope and payment purpose.');
  return config;
};
