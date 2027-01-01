import type { Env } from '../../env';
import { PaymentDomainError, assertCurrency, assertMinorAmount } from '../../../shared/society-payments/domain';
import {
  assertPayerOwnsObligation,
  assertPhantom,
  assertSocietyPaymentSchemaReady,
  authorizePaymentScope,
  authorizeRefundApproval,
  paymentActorIdentity,
  paymentAuditStatement,
  writePaymentAudit,
  type ResolvedPaymentActor,
} from './service';
import { getMerchantProfileRuntimeConfig, resolveAssignedMerchantProfile } from './profiles';
import { resolveProviderSecretBinding } from './secret-bindings';
import { assertProviderOperationAllowed, type ProviderOperation } from './provider-policy';
import {
  isTrustedSocietyPaymentProviderRegistry,
  type ProviderProfileContext,
  type ProviderTransactionResult,
  type SocietyPaymentProviderAdapter,
  type SocietyPaymentProviderRegistry,
} from './provider';

const asId = (value: unknown, label: string): number => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new PaymentDomainError('INVALID_ID', `${label} must be a positive integer.`);
  return id;
};
const randomRef = (prefix: string): string => `${prefix}-${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`;
const sha256 = async (value: string | Uint8Array): Promise<string> => {
  const input = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const bytes = new Uint8Array(input.byteLength);
  bytes.set(input);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.buffer));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};
const rows = async <T>(statement: D1PreparedStatement): Promise<T[]> => (await statement.all<T>()).results || [];
const parseJsonArray = (value: unknown, label: string): string[] => {
  let result: unknown;
  try { result = JSON.parse(String(value)); } catch { throw new PaymentDomainError('STORED_PAYMENT_POLICY_INVALID', `${label} is unavailable.`); }
  if (!Array.isArray(result) || result.some((entry) => typeof entry !== 'string')) throw new PaymentDomainError('STORED_PAYMENT_POLICY_INVALID', `${label} is unavailable.`);
  return result;
};
const providerContext = (config: {
  profileId: number; publicRef: string; providerKey: string; mode: 'test' | 'live'; configId: number;
  configVersion: number; applicationIdentity: string; secretBindingRef: string;
  secretBindingVersion?: string; providerAccountIdentity?: string;
}): ProviderProfileContext => ({
  profileId: config.profileId, profileRef: config.publicRef, providerKey: config.providerKey,
  mode: config.mode, configId: config.configId, configVersion: config.configVersion,
  applicationIdentity: config.applicationIdentity, secretBindingRef: config.secretBindingRef,
  secretBindingVersion: config.secretBindingVersion, providerAccountIdentity: config.providerAccountIdentity,
});
const getAdapter = (registry: SocietyPaymentProviderRegistry, providerKey: string, mode: 'test' | 'live', operation: ProviderOperation): SocietyPaymentProviderAdapter => {
  assertProviderOperationAllowed(mode, operation);
  if (!isTrustedSocietyPaymentProviderRegistry(registry)) {
    throw new PaymentDomainError('PROVIDER_REGISTRY_UNTRUSTED', 'Provider operations require a registry created by the private synthetic-test factory.');
  }
  const adapter = registry.get(providerKey);
  if (!adapter) throw new PaymentDomainError('PROVIDER_ADAPTER_UNAVAILABLE', 'No local adapter is registered for this provider. Live provider adapters are not enabled in this milestone.');
  return adapter;
};

export const assertGatewayRestoreClearance = async (_env: Env): Promise<void> => {
  // No production independent verifier, snapshot binding, or authoritative
  // reconciliation service exists. Synthetic callbacks and local barrier rows
  // are deliberately not accepted as clearance evidence.
  throw new PaymentDomainError(
    'GATEWAY_SETTLEMENT_UNAVAILABLE',
    'Gateway initialization is blocked until independent restore verification and isolated settlement authority are implemented and reviewed.',
  );
};
const requireProfileCapability = async (db: D1Database, configId: number, capability: string): Promise<void> => {
  const row = await db.prepare('SELECT capabilities_json FROM society_payment_profile_configs WHERE id = ? LIMIT 1')
    .bind(configId).first<{ capabilities_json: string }>();
  let capabilities: Record<string, boolean> = {};
  try { capabilities = JSON.parse(String(row?.capabilities_json || '{}')); } catch { /* fail closed below */ }
  if (!capabilities[capability]) throw new PaymentDomainError('PROFILE_CAPABILITY_DISABLED', `Profile configuration does not permit ${capability}.`);
};

export const createGatewayAttempt = async (
  env: Env,
  actor: ResolvedPaymentActor,
  input: { obligationId: unknown; profileId: unknown; mode: unknown; idempotencyKey: unknown },
  providers: SocietyPaymentProviderRegistry,
): Promise<{ attemptId: number; publicRef: string; status: string; checkoutUrl: string | null; replayed: boolean }> => {
  assertProviderOperationAllowed('test', 'initialize');
  const db = env.DB;
  await assertSocietyPaymentSchemaReady(db);
  await assertGatewayRestoreClearance(env);
  const obligationId = asId(input.obligationId, 'Obligation ID');
  const payerLinkId = await assertPayerOwnsObligation(db, actor, obligationId);
  const key = String(input.idempotencyKey || '').trim();
  if (key.length < 16 || key.length > 200) throw new PaymentDomainError('INVALID_IDEMPOTENCY_KEY', 'A 16–200 character idempotency key is required.');
  const mode = String(input.mode || '') as 'test' | 'live';
  if (mode !== 'test' && mode !== 'live') throw new PaymentDomainError('INVALID_PROVIDER_MODE', 'Provider mode must be test or live.');
  assertProviderOperationAllowed(mode, 'initialize');
  const obligation = await db.prepare(`SELECT o.id, o.public_ref, o.scope_id, o.amount_minor, o.currency, o.status,
    r.id AS request_id, r.status AS request_status, r.fee_treatment, pol.purpose_key, pol.approved_channels_json,
    o.amount_minor - COALESCE((SELECT SUM(a.amount_minor) FROM society_payment_allocations a
      WHERE a.obligation_id = o.id AND a.currency = o.currency), 0) AS outstanding_minor
    FROM society_payment_obligations o JOIN society_payment_requests r ON r.id = o.request_id
    JOIN society_payment_request_policies pol ON pol.request_id = r.id WHERE o.id = ? LIMIT 1`)
    .bind(obligationId).first<any>();
  if (!obligation || obligation.status !== 'open' || obligation.request_status !== 'published') {
    throw new PaymentDomainError('OBLIGATION_NOT_PAYABLE', 'Only an open obligation on a published request may start a gateway attempt.');
  }
  if (!parseJsonArray(obligation.approved_channels_json, 'Approved channels').includes('gateway')) {
    throw new PaymentDomainError('GATEWAY_NOT_APPROVED', 'This request does not allow provider checkout.');
  }
  if (obligation.fee_treatment !== 'society_absorbs') {
    throw new PaymentDomainError('UNSUPPORTED_FEE_TREATMENT', 'Gateway checkout remains unavailable until a verified fee schedule is approved.');
  }
  const amountMinor = assertMinorAmount(Number(obligation.outstanding_minor), 'Outstanding amount');
  const currency = assertCurrency(obligation.currency);
  const config = await resolveAssignedMerchantProfile(db, {
    profileId: input.profileId, scopeId: Number(obligation.scope_id), purposeKey: obligation.purpose_key, mode,
  });
  if (!config.capabilities.initialize || !config.capabilities.verify) throw new PaymentDomainError('PROFILE_CAPABILITY_DISABLED', 'This profile configuration does not permit initialization and transaction verification.');
  if (!config.currencies.includes(currency)) throw new PaymentDomainError('PROFILE_CURRENCY_NOT_ALLOWED', 'Payment currency is not enabled in the selected profile configuration.');
  if (!config.channels.length) throw new PaymentDomainError('PROFILE_CHANNELS_EMPTY', 'Profile configuration has no allowed provider channels.');
  const adapter = getAdapter(providers, config.providerKey, mode, 'initialize');
  const credential = resolveProviderSecretBinding(env, { mode, secretBindingRef: config.secretBindingRef,
    bindingVersion: config.secretBindingVersion, expectedMode: mode, expectedProviderKey: config.providerKey, purpose: 'api' });
  const actorIdentity = paymentActorIdentity(actor);
  const idempotencyHash = await sha256(`${actorIdentity.kind}:${actorIdentity.kind === 'member' ? actorIdentity.memberProfileId : actorIdentity.studentId}:${key}`);
  const requestHash = await sha256(JSON.stringify({ obligationId, profileId: config.profileId, configId: config.configId, mode, amountMinor, currency }));
  const previous = await db.prepare(`SELECT id, public_ref, status, request_hash, initialization_state FROM society_payment_attempts
    WHERE payer_link_id = ? AND idempotency_key_hash = ? LIMIT 1`).bind(payerLinkId, idempotencyHash).first<any>();
  if (previous) {
    if (previous.request_hash !== requestHash) throw new PaymentDomainError('IDEMPOTENCY_CONFLICT', 'This idempotency key was used for a different payment profile or request.');
    if (previous.initialization_state === 'prepared' || previous.initialization_state === 'submitting_claimed'
      || previous.initialization_state === 'outcome_unknown' || previous.initialization_state === 'manual_review') {
      throw new PaymentDomainError('INITIALIZATION_OUTCOME_UNKNOWN', 'Provider initialization may have reached the provider. This attempt remains reserved for manual investigation; automatic resend is disabled.');
    }
    if (previous.status === 'pending' && previous.initialization_state === 'pending_provider') return { attemptId: Number(previous.id), publicRef: previous.public_ref, status: previous.status, checkoutUrl: null, replayed: true };
    if (previous.status === 'failed' || previous.status === 'expired' || previous.status === 'cancelled') {
      throw new PaymentDomainError('ATTEMPT_TERMINAL', 'This attempt is terminal. Start a new attempt with a new idempotency key.');
    }
  }
  const publicRef = previous?.public_ref || randomRef('ATT');
  let attemptId = Number(previous?.id || 0);
  if (!previous) {
    const reservation = await db.prepare(`SELECT attempt_public_ref, state FROM society_payment_obligation_reservations
      WHERE obligation_id = ? LIMIT 1`).bind(obligationId).first<any>();
    if (reservation && reservation.state !== 'released') {
      await writePaymentAudit(db, { actor, action: 'payment.gateway_attempt.reservation_denied',
        scopeId: Number(obligation.scope_id), recordType: 'payment_attempt', recordId: publicRef,
        outcome: 'denied', reasonCode: 'OBLIGATION_RESERVED',
        after: { existingAttemptRef: reservation.attempt_public_ref, providerInvocation: false } });
      throw new PaymentDomainError('OBLIGATION_RESERVED', 'This obligation already has an active or unresolved provider attempt; do not create another attempt until it is manually resolved.');
    }
    try {
      await db.batch([
      db.prepare(`INSERT INTO society_payment_attempts
        (public_ref, obligation_id, payer_link_id, channel, status, amount_minor, currency, fee_minor, fee_treatment,
         idempotency_key_hash, request_hash, provider_name, provider_account_ref, destination_snapshot_json,
         merchant_profile_id, profile_config_id, provider_key_snapshot, provider_mode_snapshot,
         profile_config_version_snapshot, application_identity_snapshot, secret_binding_ref_snapshot,
         secret_binding_version_snapshot, provider_account_identity_snapshot, initialization_state, initialization_recovery_code)
        VALUES (?, ?, ?, 'gateway', 'created', ?, ?, NULL, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', NULL)`)
        .bind(publicRef, obligationId, payerLinkId, amountMinor, currency, obligation.fee_treatment,
          idempotencyHash, requestHash,
          JSON.stringify({ profileRef: config.publicRef, configVersion: config.configVersion, mode, applicationIdentity: config.applicationIdentity }),
          config.profileId, config.configId, config.providerKey, mode, config.configVersion, config.applicationIdentity,
          config.secretBindingRef, credential.bindingVersion, credential.accountIdentity),
      db.prepare(`INSERT INTO society_payment_obligation_reservations
        (obligation_id, attempt_public_ref, state, amount_minor, currency) VALUES (?, ?, 'reserved', ?, ?)
        ON CONFLICT(obligation_id) DO UPDATE SET attempt_public_ref = excluded.attempt_public_ref,
          state = 'reserved', amount_minor = excluded.amount_minor, currency = excluded.currency, updated_at = CURRENT_TIMESTAMP
        WHERE society_payment_obligation_reservations.state = 'released'`)
        .bind(obligationId, publicRef, amountMinor, currency),
      ]);
    } catch (error) {
      const activeReservation = await db.prepare(`SELECT attempt_public_ref, state FROM society_payment_obligation_reservations
        WHERE obligation_id = ? LIMIT 1`).bind(obligationId).first<any>();
      if (activeReservation && activeReservation.attempt_public_ref !== publicRef && activeReservation.state !== 'released') {
        await writePaymentAudit(db, { actor, action: 'payment.gateway_attempt.reservation_denied',
          scopeId: Number(obligation.scope_id), recordType: 'payment_attempt', recordId: publicRef,
          outcome: 'denied', reasonCode: 'OBLIGATION_RESERVED',
          after: { existingAttemptRef: activeReservation.attempt_public_ref, providerInvocation: false } });
        throw new PaymentDomainError('OBLIGATION_RESERVED', 'Another attempt already owns this obligation; this attempt was not submitted.');
      }
      throw error;
    }
    const inserted = await db.prepare('SELECT id FROM society_payment_attempts WHERE public_ref = ? LIMIT 1').bind(publicRef).first<{ id: number }>();
    if (!inserted) throw new PaymentDomainError('ATTEMPT_CREATE_FAILED', 'Gateway payment attempt could not be persisted.');
    attemptId = Number(inserted.id);
    const acquired = await db.prepare(`SELECT attempt_public_ref FROM society_payment_obligation_reservations
      WHERE obligation_id = ? LIMIT 1`).bind(obligationId).first<{ attempt_public_ref: string }>();
    if (acquired?.attempt_public_ref !== publicRef) {
      await db.prepare(`UPDATE society_payment_attempts SET initialization_state = 'manual_review',
        initialization_recovery_code = 'RESERVATION_ACQUISITION_LOST' WHERE id = ? AND initialization_state = 'prepared'`).bind(attemptId).run();
      throw new PaymentDomainError('OBLIGATION_RESERVED', 'Another attempt owns this obligation reservation; this attempt was not submitted.');
    }
    await writePaymentAudit(db, {
      actor, action: 'payment.gateway_attempt.created', scopeId: Number(obligation.scope_id),
      recordType: 'payment_attempt', recordId: publicRef, outcome: 'succeeded',
      after: { merchantProfileId: config.profileId, providerKey: config.providerKey, mode, configVersion: config.configVersion, applicationIdentity: config.applicationIdentity, amountMinor, currency },
    });
  }
  const submissionClaim = await db.prepare(`UPDATE society_payment_attempts SET initialization_state = 'submitting_claimed'
    WHERE id = ? AND initialization_state = 'prepared'`).bind(attemptId).run();
  if (Number(submissionClaim.meta?.changes || 0) !== 1) {
    throw new PaymentDomainError('INITIALIZATION_CLAIM_FAILED', 'Initialization intent was not claimed; no provider call was made.');
  }
  let responseReceived = false;
  try {
    const initialized = await adapter.initialize({
      ...providerContext({ ...config, secretBindingVersion: credential.bindingVersion, providerAccountIdentity: credential.accountIdentity }),
      paymentReference: publicRef, amountMinor, currency, channels: config.channels,
    }, credential);
    const providerReference = String(initialized.providerTransactionReference || '').trim();
    if (!providerReference || providerReference.length > 180 || initialized.status !== 'pending') {
      throw new PaymentDomainError('INVALID_PROVIDER_INITIALIZE_RESULT', 'Provider adapter returned an invalid initialization result.');
    }
    responseReceived = true;
    await db.prepare(`UPDATE society_payment_attempts SET initialization_recovery_code = 'PROVIDER_RESPONSE_RECEIVED'
      WHERE id = ? AND status = 'created' AND initialization_state = 'submitting_claimed'`).bind(attemptId).run();
    const persisted = await db.prepare(`UPDATE society_payment_attempts SET status = 'pending', initialization_state = 'pending_provider',
      initialization_recovery_code = NULL, provider_name = ?, provider_account_ref = ?, provider_transaction_ref = ?
      WHERE id = ? AND status = 'created' AND initialization_state = 'submitting_claimed'
        AND initialization_recovery_code = 'PROVIDER_RESPONSE_RECEIVED'`)
      .bind(config.providerKey, config.publicRef, providerReference, attemptId).run();
    if (Number(persisted.meta?.changes || 0) !== 1) {
      throw new PaymentDomainError('INITIALIZATION_RESPONSE_PERSISTENCE_FAILED', 'Provider response was received but could not be durably stored; recovery will use read-only lookup.');
    }
    await writePaymentAudit(db, {
      actor, action: 'payment.gateway_attempt.initialized', scopeId: Number(obligation.scope_id),
      recordType: 'payment_attempt', recordId: publicRef, outcome: 'succeeded',
      after: { providerTransactionReference: providerReference, merchantProfileId: config.profileId, mode },
    });
    return { attemptId, publicRef, status: 'pending', checkoutUrl: initialized.checkoutUrl, replayed: Boolean(previous) };
  } catch (error) {
    if (!previous) {
      const recoveryCode = responseReceived ? 'PROVIDER_RESPONSE_PERSISTENCE_FAILED' : 'PROVIDER_INITIALIZATION_OUTCOME_UNKNOWN';
      await db.batch([
        db.prepare(`UPDATE society_payment_attempts SET initialization_state = 'outcome_unknown', initialization_recovery_code = ?
          WHERE id = ? AND initialization_state = 'submitting_claimed'`).bind(recoveryCode, attemptId),
        db.prepare(`UPDATE society_payment_obligation_reservations SET state = 'blocked_unknown', updated_at = CURRENT_TIMESTAMP
          WHERE obligation_id = ? AND attempt_public_ref = ? AND state = 'reserved'
            AND EXISTS (SELECT 1 FROM society_payment_attempts a WHERE a.id = ? AND a.initialization_state = 'outcome_unknown')`)
          .bind(obligationId, publicRef, attemptId),
      ]).catch(() => undefined);
      await writePaymentAudit(db, {
        actor, action: 'payment.gateway_attempt.initialize_outcome_unknown', scopeId: Number(obligation.scope_id),
        recordType: 'payment_attempt', recordId: publicRef, outcome: 'failed',
        reasonCode: String((error as any)?.code || recoveryCode),
      }).catch(() => undefined);
    }
    throw error;
  }
};

type AttemptSnapshot = {
  id: number; public_ref: string; public_profile_ref: string; obligation_id: number; payer_link_id: number; amount_minor: number; currency: string;
  channel: string; status: string; provider_name: string; provider_account_ref: string; provider_transaction_ref: string | null;
  merchant_profile_id: number; profile_config_id: number; provider_key_snapshot: string; provider_mode_snapshot: 'test' | 'live';
  profile_config_version_snapshot: number; application_identity_snapshot: string; secret_binding_ref_snapshot: string;
  secret_binding_version_snapshot: string | null; provider_account_identity_snapshot: string | null;
  initialization_state: string; initialization_recovery_code: string | null;
  recovery_claim_token: string | null; recovery_claim_expires_at: string | null;
  recovery_claim_generation: number; recovery_evidence_id: number | null;
  scope_id: number; fee_treatment: string;
};
const attemptSnapshot = async (db: D1Database, attemptId: number): Promise<AttemptSnapshot | null> =>
  db.prepare(`SELECT a.id, a.public_ref, p.public_ref AS public_profile_ref, a.obligation_id, a.payer_link_id, a.amount_minor, a.currency, a.channel, a.status,
    a.provider_name, a.provider_account_ref, a.provider_transaction_ref, a.merchant_profile_id, a.profile_config_id,
    a.provider_key_snapshot, a.provider_mode_snapshot, a.profile_config_version_snapshot,
    a.application_identity_snapshot, a.secret_binding_ref_snapshot, a.secret_binding_version_snapshot,
    a.provider_account_identity_snapshot, a.initialization_state, a.initialization_recovery_code,
    a.recovery_claim_token, a.recovery_claim_expires_at, a.recovery_claim_generation, a.recovery_evidence_id, o.scope_id, a.fee_treatment
    FROM society_payment_attempts a JOIN society_payment_obligations o ON o.id = a.obligation_id
    JOIN society_payment_profiles p ON p.id = a.merchant_profile_id
    WHERE a.id = ? LIMIT 1`).bind(attemptId).first<AttemptSnapshot>();

const configFromAttempt = async (db: D1Database, attempt: AttemptSnapshot) => {
  const config = await db.prepare(`SELECT p.public_ref, p.provider_key, c.config_version, c.mode,
    c.application_identity, c.secret_binding_ref, c.secret_binding_version, c.capabilities_json
    FROM society_payment_profiles p JOIN society_payment_profile_configs c ON c.profile_id = p.id
    WHERE p.id = ? AND c.id = ? LIMIT 1`).bind(attempt.merchant_profile_id, attempt.profile_config_id).first<any>();
  if (!config || config.provider_key !== attempt.provider_key_snapshot || config.mode !== attempt.provider_mode_snapshot
    || Number(config.config_version) !== Number(attempt.profile_config_version_snapshot)
    || config.application_identity !== attempt.application_identity_snapshot
    || config.secret_binding_ref !== attempt.secret_binding_ref_snapshot
    || (attempt.secret_binding_version_snapshot && config.secret_binding_version !== attempt.secret_binding_version_snapshot)) {
    throw new PaymentDomainError('PROFILE_SNAPSHOT_MISMATCH', 'Stored payment attempt no longer matches its immutable provider configuration.');
  }
  let capabilities: Record<string, boolean>;
  try { capabilities = JSON.parse(config.capabilities_json); } catch { capabilities = {}; }
  return { ...attempt, public_profile_ref: config.public_ref, capabilities };
};

const settleVerifiedAttempt = async (
  env: Env,
  attemptId: number,
  result: ProviderTransactionResult,
  actor: ResolvedPaymentActor | null,
): Promise<{ paymentId: number; status: 'confirmed' }> => {
  const db = env.DB;
  const attempt = await attemptSnapshot(db, attemptId);
  if (!attempt) throw new PaymentDomainError('ATTEMPT_NOT_FOUND', 'Payment attempt was not found.');
  const existing = await db.prepare('SELECT id, status FROM society_payment_records WHERE payment_attempt_id = ? LIMIT 1').bind(attemptId).first<any>();
  if (existing?.status === 'confirmed') return { paymentId: Number(existing.id), status: 'confirmed' };
  if (result.status !== 'succeeded' || result.providerTransactionReference !== attempt.provider_transaction_ref
    || result.amountMinor !== Number(attempt.amount_minor) || result.currency !== attempt.currency
    || (result.mode !== undefined && result.mode !== attempt.provider_mode_snapshot)
    || (result.providerAccountIdentity !== undefined && result.providerAccountIdentity !== attempt.provider_account_identity_snapshot)
    || (result.originalAttemptReference !== undefined && result.originalAttemptReference !== attempt.public_ref)) {
    throw new PaymentDomainError('PROVIDER_PAYMENT_MISMATCH', 'Verified provider reference, amount or currency does not match the immutable attempt.');
  }
  if (!['created', 'pending'].includes(attempt.status)) throw new PaymentDomainError('ATTEMPT_NOT_CONFIRMABLE', 'Payment attempt is not in a confirmable state.');
  const publicRef = randomRef('PAY');
  const destinationSnapshot = JSON.stringify({
    profileRef: attempt.public_profile_ref, providerKey: attempt.provider_key_snapshot,
    mode: attempt.provider_mode_snapshot, configVersion: Number(attempt.profile_config_version_snapshot),
    applicationIdentity: attempt.application_identity_snapshot,
  });
  try {
    await db.batch([
      db.prepare(`INSERT INTO society_payment_records
        (public_ref, obligation_id, payer_link_id, scope_id, payment_attempt_id, amount_minor, currency,
         fee_treatment, channel, provider_name, provider_account_ref, provider_transaction_ref,
         destination_snapshot_json, confirmation_source, status, confirmed_at, merchant_profile_id,
         profile_config_id, provider_key_snapshot, provider_mode_snapshot, profile_config_version_snapshot,
         application_identity_snapshot, secret_binding_ref_snapshot, secret_binding_version_snapshot,
         provider_account_identity_snapshot)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'gateway', ?, ?, ?, ?, 'provider_reconciled', 'pending_confirmation', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(publicRef, attempt.obligation_id, attempt.payer_link_id, attempt.scope_id, attempt.id,
          attempt.amount_minor, attempt.currency, attempt.fee_treatment, attempt.provider_name,
          attempt.provider_account_ref, attempt.provider_transaction_ref, destinationSnapshot,
          attempt.merchant_profile_id, attempt.profile_config_id, attempt.provider_key_snapshot,
          attempt.provider_mode_snapshot, attempt.profile_config_version_snapshot,
          attempt.application_identity_snapshot, attempt.secret_binding_ref_snapshot,
          attempt.secret_binding_version_snapshot, attempt.provider_account_identity_snapshot),
      db.prepare(`UPDATE society_payment_attempts SET status = 'reconciled', initialization_state = 'verified'
        WHERE id = ? AND status IN ('created','pending')
          AND initialization_state IN ('prepared','submitting_claimed','pending_provider','outcome_unknown','manual_review')`).bind(attempt.id),
      db.prepare(`UPDATE society_payment_records SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP
        WHERE public_ref = ? AND status = 'pending_confirmation'`).bind(publicRef),
      db.prepare(`INSERT INTO society_payment_allocations (payment_id, obligation_id, amount_minor, currency)
        SELECT id, obligation_id, amount_minor, currency FROM society_payment_records WHERE public_ref = ? AND status = 'confirmed'`).bind(publicRef),
      paymentAuditStatement(db, {
        actor, action: 'payment.gateway_attempt.verified', scopeId: Number(attempt.scope_id),
        recordType: 'payment_attempt', recordId: attempt.public_ref, outcome: 'succeeded',
        after: { paymentRef: publicRef, merchantProfileId: attempt.merchant_profile_id,
          providerKey: attempt.provider_key_snapshot, mode: attempt.provider_mode_snapshot,
          amountMinor: attempt.amount_minor, currency: attempt.currency },
      }),
    ]);
  } catch (error) {
    const raced = await db.prepare('SELECT id, status FROM society_payment_records WHERE payment_attempt_id = ? LIMIT 1').bind(attemptId).first<any>();
    if (raced?.status === 'confirmed') return { paymentId: Number(raced.id), status: 'confirmed' };
    throw error;
  }
  const payment = await db.prepare('SELECT id FROM society_payment_records WHERE payment_attempt_id = ? LIMIT 1').bind(attemptId).first<{ id: number }>();
  if (!payment) throw new PaymentDomainError('PAYMENT_CONFIRMATION_FAILED', 'The verified provider payment record could not be created.');
  return { paymentId: Number(payment.id), status: 'confirmed' };
};

const verifyAttemptWithAdapter = async (
  env: Env,
  attempt: AttemptSnapshot,
  providers: SocietyPaymentProviderRegistry,
  actor: ResolvedPaymentActor | null,
): Promise<{ status: string; paymentId?: number }> => {
  assertProviderOperationAllowed(attempt.provider_mode_snapshot, 'verify');
  if (!attempt.provider_transaction_ref) throw new PaymentDomainError('PROVIDER_REFERENCE_MISSING', 'Payment attempt has no provider transaction reference.');
  if (!['created', 'pending'].includes(attempt.status)) {
    const payment = await env.DB.prepare('SELECT id FROM society_payment_records WHERE payment_attempt_id = ? AND status = \'confirmed\' LIMIT 1')
      .bind(attempt.id).first<{ id: number }>();
    return payment ? { status: 'confirmed', paymentId: Number(payment.id) } : { status: attempt.status };
  }
  const config = await configFromAttempt(env.DB, attempt);
  if (!config.capabilities.verify) throw new PaymentDomainError('PROFILE_CAPABILITY_DISABLED', 'Verification is disabled for the attempt profile configuration.');
  const context = providerContext({
    profileId: attempt.merchant_profile_id, publicRef: config.public_profile_ref,
    providerKey: attempt.provider_key_snapshot, mode: attempt.provider_mode_snapshot,
    configId: attempt.profile_config_id, configVersion: attempt.profile_config_version_snapshot,
    applicationIdentity: attempt.application_identity_snapshot, secretBindingRef: attempt.secret_binding_ref_snapshot,
    secretBindingVersion: attempt.secret_binding_version_snapshot || 'v1',
    providerAccountIdentity: attempt.provider_account_identity_snapshot || undefined,
  });
  const credentials = resolveProviderSecretBinding(env, {
    mode: attempt.provider_mode_snapshot, expectedMode: attempt.provider_mode_snapshot,
    secretBindingRef: attempt.secret_binding_ref_snapshot,
    bindingVersion: attempt.secret_binding_version_snapshot || 'v1',
    expectedProviderKey: attempt.provider_key_snapshot,
    expectedAccountIdentity: attempt.provider_account_identity_snapshot || undefined, purpose: 'api',
  });
  const adapter = getAdapter(providers, attempt.provider_key_snapshot, attempt.provider_mode_snapshot, 'verify');
  const result = await adapter.verifyTransaction(attempt.provider_transaction_ref, context, credentials);
  if (result.status === 'pending' || result.status === 'not_found') return { status: result.status };
  if (result.status === 'failed') {
    await env.DB.batch([
      env.DB.prepare("UPDATE society_payment_attempts SET status = 'failed' WHERE id = ? AND status IN ('created','pending')").bind(attempt.id),
      paymentAuditStatement(env.DB, {
        actor, action: 'payment.gateway_attempt.provider_failed', scopeId: Number(attempt.scope_id),
        recordType: 'payment_attempt', recordId: attempt.public_ref, outcome: 'failed', reasonCode: 'PROVIDER_DECLINED',
      }),
    ]);
    return { status: 'failed' };
  }
  return settleVerifiedAttempt(env, attempt.id, result, actor);
};

export const verifyGatewayAttempt = async (
  env: Env,
  actor: ResolvedPaymentActor,
  attemptIdValue: unknown,
  providers: SocietyPaymentProviderRegistry,
): Promise<{ status: string; paymentId?: number }> => {
  assertProviderOperationAllowed('test', 'verify');
  await assertSocietyPaymentSchemaReady(env.DB);
  const attemptId = asId(attemptIdValue, 'Payment attempt ID');
  const attempt = await attemptSnapshot(env.DB, attemptId);
  if (!attempt) throw new PaymentDomainError('ATTEMPT_NOT_FOUND', 'Payment attempt was not found.');
  const owned = await env.DB.prepare(`SELECT id FROM society_payment_attempts WHERE id = ? AND payer_link_id IN (
    SELECT id FROM society_payment_obligation_payers WHERE obligation_id = ? AND
      ((payer_kind = 'member' AND member_profile_id = ?) OR (payer_kind = 'cgm_student' AND student_id = ?))
  ) LIMIT 1`).bind(attemptId, attempt.obligation_id,
    actor.kind === 'member' ? actor.memberProfileId : null,
    actor.kind === 'cgm_student' ? actor.studentId : null).first<{ id: number }>();
  if (!owned) throw new PaymentDomainError('PAYMENT_FORBIDDEN', 'Only the payer linked to this payment attempt may verify its status.');
  return verifyAttemptWithAdapter(env, attempt, providers, actor);
};

export const recoverGatewayInitialization = async (
  env: Env,
  actor: ResolvedPaymentActor,
  attemptIdValue: unknown,
  providers: SocietyPaymentProviderRegistry,
): Promise<{ status: string; recovered: boolean; paymentCreated: false }> => {
  assertProviderOperationAllowed('test', 'initialization_lookup');
  const db = env.DB;
  await assertSocietyPaymentSchemaReady(db);
  await authorizeRefundApproval(db, actor);
  assertPhantom(actor);
  const attemptId = asId(attemptIdValue, 'Payment attempt ID');
  const attempt = await attemptSnapshot(db, attemptId);
  if (!attempt || attempt.channel !== 'gateway') throw new PaymentDomainError('ATTEMPT_NOT_FOUND', 'Gateway payment attempt was not found.');
  if (attempt.initialization_state === 'pending_provider') return { status: 'pending_provider', recovered: false, paymentCreated: false };
  if (attempt.initialization_state === 'verified') return { status: 'verified', recovered: false, paymentCreated: false };
  if (attempt.initialization_state === 'failed_terminal') return { status: 'failed_terminal', recovered: false, paymentCreated: false };
  if (!['prepared','submitting_claimed','outcome_unknown','manual_review'].includes(attempt.initialization_state)) {
    throw new PaymentDomainError('ATTEMPT_NOT_RECOVERABLE', 'Attempt initialization is not in a recoverable uncertainty state.');
  }
  const reservation = await db.prepare(`SELECT attempt_public_ref, state FROM society_payment_obligation_reservations
    WHERE obligation_id = ? LIMIT 1`).bind(attempt.obligation_id).first<any>();
  if (!reservation || reservation.attempt_public_ref !== attempt.public_ref || reservation.state === 'released') {
    throw new PaymentDomainError('RESERVATION_MISMATCH', 'Initialization recovery requires the exact active obligation reservation.');
  }

  const claimToken = randomRef('RCV');
  const claimed = await db.prepare(`UPDATE society_payment_attempts
    SET recovery_claim_token = ?, recovery_claim_generation = recovery_claim_generation + 1,
      recovery_claim_expires_at = datetime('now', '+45 seconds')
    WHERE id = ? AND initialization_state IN ('prepared','submitting_claimed','outcome_unknown','manual_review')
      AND (recovery_claim_token IS NULL OR recovery_claim_expires_at IS NULL OR recovery_claim_expires_at <= CURRENT_TIMESTAMP)`)
    .bind(claimToken, attemptId).run();
  if (Number(claimed.meta?.changes || 0) !== 1) {
    return { status: 'recovery_in_progress', recovered: false, paymentCreated: false };
  }
  const claim = await db.prepare(`SELECT recovery_claim_generation, recovery_claim_expires_at FROM society_payment_attempts
    WHERE id = ? AND recovery_claim_token = ? LIMIT 1`).bind(attemptId, claimToken)
    .first<{ recovery_claim_generation: number; recovery_claim_expires_at: string }>();
  if (!claim || Date.parse(claim.recovery_claim_expires_at) <= Date.now()) {
    throw new PaymentDomainError('RECOVERY_CLAIM_LOST', 'Recovery claim expired before lookup began.');
  }
  const claimGeneration = Number(claim.recovery_claim_generation);
  const checkBatch = (results: any[], expectedChanges: number[], label: string): void => {
    if (results.length !== expectedChanges.length || results.some((result, index) => Number(result?.meta?.changes || 0) !== expectedChanges[index])) {
      throw new PaymentDomainError('RECOVERY_CLAIM_LOST', `${label} did not commit under the current recovery generation.`);
    }
  };

  const markManualReview = async (code: string, evidenceId: number | null = null): Promise<{ status: string; recovered: false; paymentCreated: false }> => {
    const results = await db.batch([
      db.prepare(`UPDATE society_payment_attempts SET initialization_state = 'manual_review', initialization_recovery_code = ?,
        recovery_evidence_id = COALESCE(?, recovery_evidence_id)
        WHERE id = ? AND status = 'created' AND initialization_state IN ('prepared','submitting_claimed','outcome_unknown','manual_review')
          AND recovery_claim_token = ? AND recovery_claim_generation = ? AND recovery_claim_expires_at > CURRENT_TIMESTAMP`)
        .bind(code, evidenceId, attemptId, claimToken, claimGeneration),
      db.prepare(`UPDATE society_payment_obligation_reservations SET state = 'blocked_unknown', recovery_claim_token = ?,
        recovery_claim_generation = ?, updated_at = CURRENT_TIMESTAMP
        WHERE obligation_id = ? AND attempt_public_ref = ? AND state IN ('reserved','blocked_unknown')
          AND EXISTS (SELECT 1 FROM society_payment_attempts a WHERE a.id = ? AND a.initialization_state = 'manual_review'
            AND a.recovery_claim_token = ? AND a.recovery_claim_generation = ? AND a.recovery_claim_expires_at > CURRENT_TIMESTAMP)`)
        .bind(claimToken, claimGeneration, attempt.obligation_id, attempt.public_ref, attemptId, claimToken, claimGeneration),
      paymentAuditStatement(db, { actor, action: 'payment.gateway_attempt.recovery_manual_review', scopeId: Number(attempt.scope_id),
        recordType: 'payment_attempt', recordId: attempt.public_ref, outcome: 'failed', reasonCode: code,
        after: { initializationState: 'manual_review', reservationRetained: true, recoveryClaimGeneration: claimGeneration },
        recoveryClaimToken: claimToken, recoveryClaimGeneration: claimGeneration }),
    ]);
    checkBatch(results, [1, 1, 1], 'Manual-review transition');
    return { status: 'manual_review', recovered: false, paymentCreated: false };
  };

  try {
    const config = await configFromAttempt(db, attempt);
    assertProviderOperationAllowed(attempt.provider_mode_snapshot, 'initialization_lookup');
    const adapter = getAdapter(providers, attempt.provider_key_snapshot, attempt.provider_mode_snapshot, 'initialization_lookup');
    if (typeof adapter.lookupInitialization !== 'function') return await markManualReview('INITIALIZATION_LOOKUP_UNAVAILABLE');
    const credentials = resolveProviderSecretBinding(env, {
      mode: attempt.provider_mode_snapshot, expectedMode: attempt.provider_mode_snapshot,
      secretBindingRef: attempt.secret_binding_ref_snapshot,
      bindingVersion: attempt.secret_binding_version_snapshot || 'v1',
      expectedProviderKey: attempt.provider_key_snapshot,
      expectedAccountIdentity: attempt.provider_account_identity_snapshot || undefined,
      purpose: 'api',
    });
    const context = providerContext({
      profileId: attempt.merchant_profile_id, publicRef: config.public_profile_ref,
      providerKey: attempt.provider_key_snapshot, mode: attempt.provider_mode_snapshot,
      configId: attempt.profile_config_id, configVersion: attempt.profile_config_version_snapshot,
      applicationIdentity: attempt.application_identity_snapshot, secretBindingRef: attempt.secret_binding_ref_snapshot,
      secretBindingVersion: attempt.secret_binding_version_snapshot || 'v1',
      providerAccountIdentity: attempt.provider_account_identity_snapshot || undefined,
    });
    const result = await adapter.lookupInitialization(attempt.public_ref, context, credentials);
    const providerRef = typeof result.providerTransactionReference === 'string' ? result.providerTransactionReference.trim() : '';
    const providerId = typeof result.providerTransactionId === 'string' ? result.providerTransactionId.trim() : '';
    const nonce = typeof result.evidenceNonce === 'string' ? result.evidenceNonce.trim() : '';
    const verifiedAt = typeof result.verifiedAt === 'string' ? Date.parse(result.verifiedAt) : Number.NaN;
    const evidenceNow = Date.now();
    const evidenceValid = Boolean(providerRef && providerRef === attempt.public_ref && providerRef.length <= 180
      && providerId && providerId.length <= 180 && /^[A-Fa-f0-9-]{16,80}$/.test(nonce)
      && result.originalAttemptReference === attempt.public_ref
      && result.mode === attempt.provider_mode_snapshot
      && result.providerAccountIdentity === attempt.provider_account_identity_snapshot
      && result.amountMinor === Number(attempt.amount_minor) && result.currency === attempt.currency
      && result.evidenceSource === 'synthetic_mock' && Number.isFinite(verifiedAt)
      && verifiedAt >= evidenceNow - 5 * 60_000 && verifiedAt <= evidenceNow + 60_000);
    if (!evidenceValid || (result.status !== 'pending' && result.status !== 'succeeded' && result.status !== 'failed')) {
      const code = result.status === 'not_found' ? 'INITIALIZATION_LOOKUP_NOT_FOUND_INCONCLUSIVE'
        : 'INITIALIZATION_LOOKUP_EVIDENCE_MISMATCH';
      return await markManualReview(code);
    }

    const evidenceCanonical = JSON.stringify({
      version: 1, attemptId, attemptReference: attempt.public_ref,
      originalAttemptReference: result.originalAttemptReference,
      providerTransactionReference: providerRef, providerTransactionId: providerId,
      providerAccountIdentity: result.providerAccountIdentity, mode: result.mode,
      amountMinor: result.amountMinor, currency: result.currency, status: result.status,
      source: result.evidenceSource, nonce, verifiedAt: result.verifiedAt,
    });
    const evidenceDigest = await sha256(evidenceCanonical);
    const evidenceInsert = await db.prepare(`INSERT INTO society_payment_initialization_evidence
      (attempt_id, attempt_public_ref, original_attempt_reference, provider_transaction_reference,
       provider_transaction_id, provider_account_identity, provider_mode, amount_minor, currency,
       provider_status, evidence_source, evidence_nonce, evidence_digest, verified_at,
       recovery_claim_token, recovery_claim_generation)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synthetic_mock', ?, ?, ?, ?, ?)`)
      .bind(attemptId, attempt.public_ref, result.originalAttemptReference, providerRef, providerId,
        result.providerAccountIdentity, result.mode, result.amountMinor, result.currency, result.status,
        nonce, evidenceDigest, result.verifiedAt, claimToken, claimGeneration).run();
    if (Number(evidenceInsert.meta?.changes || 0) !== 1) throw new PaymentDomainError('RECOVERY_EVIDENCE_PERSISTENCE_FAILED', 'Synthetic lookup evidence could not be stored.');
    const evidenceId = Number(evidenceInsert.meta.last_row_id);

    if (result.status === 'failed') {
      // F1 safety boundary: D1/SQLite triggers cannot authenticate a caller-supplied
      // provider proof. Store the validated mock observation, but keep the attempt
      // blocked for PHANTOM/external restore-manifest review; terminal release is disabled.
      return await markManualReview('SYNTHETIC_TERMINAL_NONPAYMENT_REQUIRES_EXTERNAL_AUTHORIZATION', evidenceId);
    }

    const results = await db.batch([
      db.prepare(`UPDATE society_payment_attempts SET status = 'pending', initialization_state = 'pending_provider',
        initialization_recovery_code = 'SYNTHETIC_LOOKUP_EVIDENCE_RECORDED', recovery_evidence_id = ?,
        provider_name = ?, provider_account_ref = ?, provider_transaction_ref = ?
        WHERE id = ? AND status = 'created'
          AND initialization_state IN ('prepared','submitting_claimed','outcome_unknown','manual_review')
          AND recovery_claim_token = ? AND recovery_claim_generation = ? AND recovery_claim_expires_at > CURRENT_TIMESTAMP`)
        .bind(evidenceId, attempt.provider_key_snapshot, attempt.public_profile_ref, providerRef, attemptId, claimToken, claimGeneration),
      db.prepare(`UPDATE society_payment_initialization_evidence SET consumed_at = CURRENT_TIMESTAMP,
        consumed_generation = ? WHERE id = ? AND attempt_id = ? AND consumed_at IS NULL
          AND recovery_claim_token = ? AND recovery_claim_generation = ?`)
        .bind(claimGeneration, evidenceId, attemptId, claimToken, claimGeneration),
      db.prepare(`UPDATE society_payment_obligation_reservations SET state = 'reserved', recovery_claim_token = ?,
        recovery_claim_generation = ?, updated_at = CURRENT_TIMESTAMP
        WHERE obligation_id = ? AND attempt_public_ref = ? AND state IN ('reserved','blocked_unknown')
          AND EXISTS (SELECT 1 FROM society_payment_attempts a WHERE a.id = ? AND a.initialization_state = 'pending_provider'
            AND a.recovery_evidence_id = ? AND a.recovery_claim_token = ?
            AND a.recovery_claim_generation = ? AND a.recovery_claim_expires_at > CURRENT_TIMESTAMP)`)
        .bind(claimToken, claimGeneration, attempt.obligation_id, attempt.public_ref, attemptId, evidenceId, claimToken, claimGeneration),
      paymentAuditStatement(db, { actor, action: 'payment.gateway_attempt.recovery_lookup_recorded', scopeId: Number(attempt.scope_id),
        recordType: 'payment_attempt', recordId: attempt.public_ref, outcome: 'succeeded',
        after: { initializationState: 'pending_provider', paymentCreated: false, providerLookupStatus: result.status,
          recoveryClaimGeneration: claimGeneration, evidenceDigest },
        recoveryClaimToken: claimToken, recoveryClaimGeneration: claimGeneration }),
    ]);
    checkBatch(results, [1, 1, 1, 1], 'Recovery settlement');
    return { status: 'pending_provider', recovered: true, paymentCreated: false };
  } catch (error) {
    const code = String((error as any)?.code || 'INITIALIZATION_RECOVERY_LOOKUP_FAILED').slice(0, 100);
    return await markManualReview(code);
  }
};

export const handleProviderWebhook = async (
  env: Env,
  input: { profileRef: unknown; mode: unknown; configVersion: unknown; rawBody: Uint8Array; signature: unknown },
  providers: SocietyPaymentProviderRegistry,
): Promise<{ accepted: boolean; duplicate: boolean; eventId?: string; status?: string }> => {
  assertProviderOperationAllowed('test', 'webhook');
  const db = env.DB;
  await assertSocietyPaymentSchemaReady(db);
  const profileRef = String(input.profileRef || '');
  const mode = String(input.mode || '') as 'test' | 'live';
  const configVersion = asId(input.configVersion, 'Profile config version');
  if (!/^MP-[A-F0-9]{32}$/.test(profileRef) || (mode !== 'test' && mode !== 'live')) {
    throw new PaymentDomainError('INVALID_WEBHOOK_PROFILE', 'Webhook profile or mode is invalid.');
  }
  assertProviderOperationAllowed(mode, 'webhook');
  const config = await db.prepare(`SELECT p.id AS profile_id, p.public_ref, p.provider_key, p.status AS profile_status,
    c.id AS config_id, c.config_version, c.mode, c.secret_binding_ref, c.secret_binding_version, c.application_identity,
    c.capabilities_json FROM society_payment_profiles p JOIN society_payment_profile_configs c ON c.profile_id = p.id
    WHERE p.public_ref = ? AND c.mode = ? AND c.config_version = ? LIMIT 1`)
    .bind(profileRef, mode, configVersion).first<any>();
  if (!config || config.profile_status === 'draft') throw new PaymentDomainError('PROFILE_CONFIG_NOT_FOUND', 'Webhook profile configuration is unavailable.');
  let capabilities: Record<string, boolean>;
  try { capabilities = JSON.parse(config.capabilities_json); } catch { capabilities = {}; }
  if (!capabilities.webhooks) throw new PaymentDomainError('PROFILE_CAPABILITY_DISABLED', 'Webhooks are disabled for this profile configuration.');
  const credentials = resolveProviderSecretBinding(env, { mode, expectedMode: mode,
    secretBindingRef: config.secret_binding_ref, bindingVersion: config.secret_binding_version || 'v1',
    expectedProviderKey: config.provider_key, purpose: 'api' });
  const context = providerContext({
    profileId: Number(config.profile_id), publicRef: config.public_ref, providerKey: config.provider_key,
    mode: config.mode, configId: Number(config.config_id), configVersion: Number(config.config_version),
    applicationIdentity: config.application_identity, secretBindingRef: config.secret_binding_ref,
    secretBindingVersion: credentials.bindingVersion, providerAccountIdentity: credentials.accountIdentity,
  });
  const adapter = getAdapter(providers, config.provider_key, mode, 'webhook');
  const rawBody = input.rawBody;
  if (rawBody.byteLength > 64 * 1024) throw new PaymentDomainError('WEBHOOK_BODY_TOO_LARGE', 'Provider webhook exceeds the allowed size.');
  const signatureValid = await adapter.verifyWebhook(rawBody, String(input.signature || ''), context, credentials);
  if (!signatureValid) throw new PaymentDomainError('WEBHOOK_SIGNATURE_INVALID', 'Provider webhook signature is invalid.');
  const event = adapter.parseWebhook(rawBody);
  if (!event.eventId || !event.eventType) throw new PaymentDomainError('INVALID_PROVIDER_EVENT', 'Provider webhook event identity is invalid.');
  const payloadSha256 = await sha256(rawBody);
  const insert = await db.prepare(`INSERT OR IGNORE INTO society_payment_webhook_events
    (provider_name, provider_account_ref, provider_event_id, event_type, payload_sha256, signature_verified,
     processing_status, merchant_profile_id, profile_config_id, provider_key_snapshot, provider_mode_snapshot,
     profile_config_version_snapshot, application_identity_snapshot, secret_binding_ref_snapshot,
     secret_binding_version_snapshot, provider_account_identity_snapshot)
    VALUES (?, ?, ?, ?, ?, 1, 'received', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(config.provider_key, config.public_ref, event.eventId, event.eventType, payloadSha256,
      config.profile_id, config.config_id, config.provider_key, config.mode, config.config_version,
      config.application_identity, config.secret_binding_ref, credentials.bindingVersion, credentials.accountIdentity).run();
  const eventRow = await db.prepare(`SELECT id, processing_status, payload_sha256 FROM society_payment_webhook_events
    WHERE merchant_profile_id = ? AND provider_event_id = ? LIMIT 1`)
    .bind(config.profile_id, event.eventId).first<{ id: number; processing_status: string; payload_sha256: string }>();
  if (!eventRow) throw new PaymentDomainError('WEBHOOK_EVENT_PERSISTENCE_FAILED', 'Provider webhook event could not be recorded.');
  if (Number(insert.meta?.changes || 0) === 0 && eventRow.payload_sha256 !== payloadSha256) {
    throw new PaymentDomainError('WEBHOOK_EVENT_ID_REUSE', 'A provider event ID was reused with a different signed payload.');
  }
  if (Number(insert.meta?.changes || 0) === 0 && eventRow.processing_status !== 'failed') {
    return { accepted: true, duplicate: true, eventId: event.eventId, status: eventRow.processing_status };
  }
  await db.prepare(`UPDATE society_payment_webhook_events SET processing_status = 'processing', failure_code = NULL
    WHERE id = ? AND processing_status IN ('received','failed')`).bind(eventRow.id).run();
  try {
    let status = 'ignored';
    if (event.eventType === 'transaction.succeeded' || event.eventType === 'transaction.updated') {
      if (!event.transactionReference) throw new PaymentDomainError('PROVIDER_EVENT_REFERENCE_MISSING', 'Transaction webhook event has no reference.');
      const attemptRow = await db.prepare(`SELECT id FROM society_payment_attempts
        WHERE merchant_profile_id = ? AND provider_transaction_ref = ? LIMIT 1`)
        .bind(config.profile_id, event.transactionReference).first<{ id: number }>();
      if (attemptRow) {
        const attempt = await attemptSnapshot(db, Number(attemptRow.id));
        if (!attempt) throw new PaymentDomainError('ATTEMPT_NOT_FOUND', 'Webhook payment attempt is unavailable.');
        const result = await adapter.verifyTransaction(event.transactionReference, context, credentials);
        if (result.status === 'succeeded') {
          await settleVerifiedAttempt(env, attempt.id, result, null);
          status = 'confirmed';
        } else if (result.status === 'failed') {
          await db.prepare("UPDATE society_payment_attempts SET status = 'failed' WHERE id = ? AND status IN ('created','pending')").bind(attempt.id).run();
          status = 'failed';
        } else status = result.status;
      } else status = 'unmatched';
    }
    await db.prepare(`UPDATE society_payment_webhook_events SET processing_status = ?, processed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND processing_status = 'processing'`).bind(status === 'ignored' || status === 'unmatched' ? 'ignored' : 'processed', eventRow.id).run();
    return { accepted: true, duplicate: false, eventId: event.eventId, status };
  } catch (error) {
    const safeCode = String((error as any)?.code || 'WEBHOOK_PROCESSING_FAILED').slice(0, 120);
    await db.prepare(`UPDATE society_payment_webhook_events SET processing_status = 'failed', failure_code = ?
      WHERE id = ? AND processing_status = 'processing'`).bind(safeCode, eventRow.id).run().catch(() => undefined);
    throw error;
  }
};

export const requestProviderRefund = async (
  env: Env,
  actor: ResolvedPaymentActor,
  input: { paymentId: unknown; amountMinor: unknown; reason: unknown },
): Promise<{ id: number; publicRef: string; status: 'pending_phantom_approval' }> => {
  const db = env.DB;
  await assertSocietyPaymentSchemaReady(db);
  const paymentId = asId(input.paymentId, 'Payment ID');
  const payment = await db.prepare(`SELECT p.id, p.public_ref, p.scope_id, p.amount_minor, p.currency, p.status,
    p.merchant_profile_id, p.profile_config_id, p.provider_key_snapshot, p.provider_mode_snapshot,
    p.profile_config_version_snapshot, p.application_identity_snapshot, p.secret_binding_ref_snapshot,
    p.secret_binding_version_snapshot, p.provider_account_identity_snapshot
    FROM society_payment_records p WHERE p.id = ? AND p.status = 'confirmed' LIMIT 1`)
    .bind(paymentId).first<any>();
  if (!payment) throw new PaymentDomainError('PAYMENT_NOT_CONFIRMED', 'A refund request requires a confirmed Society payment.');
  if (payment.provider_mode_snapshot) assertProviderOperationAllowed(payment.provider_mode_snapshot, 'refund_request');
  await authorizePaymentScope(db, actor, Number(payment.scope_id), 'payments.refund.request');
  if (actor.kind !== 'member') throw new PaymentDomainError('PAYMENT_FORBIDDEN', 'Only an authorized Society member can request a refund.');
  const amountMinor = assertMinorAmount(Number(input.amountMinor), 'Refund amount');
  const reason = String(input.reason || '').trim().slice(0, 1000);
  if (!reason) throw new PaymentDomainError('REFUND_REASON_REQUIRED', 'A refund reason is required.');
  const publicRef = randomRef('RFD');
  const result = await db.prepare(`INSERT INTO society_payment_refunds
    (public_ref, payment_id, amount_minor, currency, requested_by_profile_id, reason,
     merchant_profile_id, profile_config_id, provider_key_snapshot, provider_mode_snapshot,
     profile_config_version_snapshot, application_identity_snapshot, secret_binding_ref_snapshot,
     secret_binding_version_snapshot, provider_account_identity_snapshot)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(publicRef, paymentId, amountMinor, payment.currency, actor.memberProfileId,
      reason, payment.merchant_profile_id, payment.profile_config_id, payment.provider_key_snapshot,
      payment.provider_mode_snapshot, payment.profile_config_version_snapshot,
      payment.application_identity_snapshot, payment.secret_binding_ref_snapshot,
      payment.secret_binding_version_snapshot, payment.provider_account_identity_snapshot).run();
  const id = Number(result.meta?.last_row_id || 0);
  await writePaymentAudit(db, { actor, action: 'payment.refund.requested', scopeId: Number(payment.scope_id), recordType: 'payment_refund', recordId: publicRef, outcome: 'succeeded', after: { amountMinor, currency: payment.currency, merchantProfileId: payment.merchant_profile_id } });
  return { id, publicRef, status: 'pending_phantom_approval' };
};

export const approveProviderRefund = async (
  env: Env,
  actor: ResolvedPaymentActor,
  refundIdValue: unknown,
): Promise<boolean> => {
  const db = env.DB;
  await authorizeRefundApproval(db, actor);
  assertPhantom(actor);
  const refundId = asId(refundIdValue, 'Refund ID');
  const refund = await db.prepare(`SELECT r.id, r.public_ref, r.status, p.scope_id, r.provider_mode_snapshot
    FROM society_payment_refunds r JOIN society_payment_records p ON p.id = r.payment_id WHERE r.id = ? LIMIT 1`)
    .bind(refundId).first<any>();
  if (!refund) throw new PaymentDomainError('REFUND_NOT_FOUND', 'Refund was not found.');
  if (refund.provider_mode_snapshot) assertProviderOperationAllowed(refund.provider_mode_snapshot, 'refund_approve');
  if (refund.status !== 'pending_phantom_approval') throw new PaymentDomainError('REFUND_NOT_PENDING', 'Only a pending refund can be approved.');
  await db.batch([
    db.prepare(`UPDATE society_payment_refunds SET status = 'approved_pending_execution', approved_by_profile_id = ?, approved_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_phantom_approval'`).bind(actor.memberProfileId, refundId),
    paymentAuditStatement(db, { actor, action: 'payment.refund.approved', scopeId: Number(refund.scope_id), recordType: 'payment_refund', recordId: refund.public_ref, outcome: 'succeeded', before: { status: refund.status }, after: { status: 'approved_pending_execution' } }),
  ]);
  return true;
};

const refundContext = async (env: Env, refundId: number) => env.DB.prepare(`SELECT r.id, r.public_ref, r.payment_id, r.amount_minor, r.currency, r.status,
  r.provider_refund_ref, r.merchant_profile_id, r.profile_config_id, r.provider_key_snapshot, r.provider_mode_snapshot,
  r.profile_config_version_snapshot, r.application_identity_snapshot, r.secret_binding_ref_snapshot,
  r.secret_binding_version_snapshot, r.provider_account_identity_snapshot, p.provider_transaction_ref, p.scope_id
  FROM society_payment_refunds r JOIN society_payment_records p ON p.id = r.payment_id WHERE r.id = ? LIMIT 1`)
  .bind(refundId).first<any>();

const refundProfileContext = async (env: Env, refund: any) => {
  const config = await env.DB.prepare(`SELECT p.public_ref, p.provider_key, c.config_version, c.mode,
    c.application_identity, c.secret_binding_ref, c.secret_binding_version, c.capabilities_json
    FROM society_payment_profiles p JOIN society_payment_profile_configs c ON c.profile_id = p.id
    WHERE p.id = ? AND c.id = ? LIMIT 1`).bind(refund.merchant_profile_id, refund.profile_config_id).first<any>();
  if (!config || config.provider_key !== refund.provider_key_snapshot || config.mode !== refund.provider_mode_snapshot
    || Number(config.config_version) !== Number(refund.profile_config_version_snapshot)
    || config.application_identity !== refund.application_identity_snapshot
    || config.secret_binding_ref !== refund.secret_binding_ref_snapshot
    || (refund.secret_binding_version_snapshot && config.secret_binding_version !== refund.secret_binding_version_snapshot)) {
    throw new PaymentDomainError('PROFILE_SNAPSHOT_MISMATCH', 'Refund does not match its original immutable provider profile.');
  }
  return providerContext({
    profileId: Number(refund.merchant_profile_id), publicRef: config.public_ref,
    providerKey: refund.provider_key_snapshot, mode: refund.provider_mode_snapshot,
    configId: Number(refund.profile_config_id), configVersion: Number(refund.profile_config_version_snapshot),
    applicationIdentity: refund.application_identity_snapshot, secretBindingRef: refund.secret_binding_ref_snapshot,
    secretBindingVersion: refund.secret_binding_version_snapshot || 'v1',
    providerAccountIdentity: refund.provider_account_identity_snapshot || undefined,
  });
};

export const executeApprovedProviderRefund = async (
  env: Env,
  actor: ResolvedPaymentActor,
  refundIdValue: unknown,
  providers: SocietyPaymentProviderRegistry,
): Promise<{ status: string; providerRefundReference?: string }> => {
  await authorizeRefundApproval(env.DB, actor);
  assertPhantom(actor);
  const refundId = asId(refundIdValue, 'Refund ID');
  const refund = await refundContext(env, refundId);
  if (!refund || refund.status !== 'approved_pending_execution') throw new PaymentDomainError('REFUND_NOT_EXECUTABLE', 'Only a PHANTOM-approved pending refund can be executed.');
  if (!refund.merchant_profile_id || !refund.provider_transaction_ref) throw new PaymentDomainError('REFUND_PROVIDER_UNAVAILABLE', 'This payment has no immutable provider profile; use the separately governed manual refund process.');
  const context = await refundProfileContext(env, refund);
  await requireProfileCapability(env.DB, context.configId, 'refunds');
  const adapter = getAdapter(providers, context.providerKey, context.mode, 'refund_execute');
  const credentials = resolveProviderSecretBinding(env, { mode: context.mode, expectedMode: context.mode, secretBindingRef: context.secretBindingRef,
    bindingVersion: context.secretBindingVersion, expectedProviderKey: context.providerKey,
    expectedAccountIdentity: context.providerAccountIdentity, purpose: 'api' });
  const result = await adapter.initiateRefund({
    ...context, providerTransactionReference: refund.provider_transaction_ref,
    refundReference: refund.public_ref, amountMinor: Number(refund.amount_minor), currency: refund.currency,
  }, credentials);
  if (result.providerRefundReference !== refund.public_ref || result.amountMinor !== Number(refund.amount_minor) || result.currency !== refund.currency) {
    throw new PaymentDomainError('PROVIDER_REFUND_MISMATCH', 'Provider refund reference, amount or currency differs from the approved refund.');
  }
  if (result.status === 'failed' || result.status === 'not_found') {
    await env.DB.prepare(`UPDATE society_payment_refunds SET status = 'failed', provider_refund_ref = ?, executed_by_profile_id = ?, executed_at = CURRENT_TIMESTAMP,
      outcome_note = 'Provider reported refund failure', updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'approved_pending_execution'`).bind(result.providerRefundReference, actor.memberProfileId, refundId).run();
    return { status: 'failed', providerRefundReference: result.providerRefundReference };
  }
  await env.DB.batch([
    env.DB.prepare(`UPDATE society_payment_refunds SET status = 'submitted', provider_refund_ref = ?, executed_by_profile_id = ?, executed_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'approved_pending_execution'`).bind(result.providerRefundReference, actor.memberProfileId, refundId),
    paymentAuditStatement(env.DB, { actor, action: 'payment.refund.provider_submitted', scopeId: Number(refund.scope_id), recordType: 'payment_refund', recordId: refund.public_ref, outcome: 'succeeded', after: { merchantProfileId: refund.merchant_profile_id, providerRefundReference: result.providerRefundReference } }),
  ]);
  if (result.status === 'succeeded') await confirmProviderRefund(env, refundId, actor, providers);
  return { status: result.status === 'succeeded' ? 'confirmed' : 'submitted', providerRefundReference: result.providerRefundReference };
};

const confirmProviderRefund = async (
  env: Env,
  refundId: number,
  actor: ResolvedPaymentActor | null,
  providers: SocietyPaymentProviderRegistry,
): Promise<'confirmed' | 'submitted' | 'failed'> => {
  const refund = await refundContext(env, refundId);
  if (!refund || refund.status !== 'submitted' || !refund.provider_refund_ref) throw new PaymentDomainError('REFUND_NOT_SUBMITTED', 'Refund is not awaiting provider confirmation.');
  assertProviderOperationAllowed(refund.provider_mode_snapshot, 'refund_verify');
  const context = await refundProfileContext(env, refund);
  await requireProfileCapability(env.DB, context.configId, 'refunds');
  const adapter = getAdapter(providers, context.providerKey, context.mode, 'refund_verify');
  const credentials = resolveProviderSecretBinding(env, { mode: context.mode, expectedMode: context.mode, secretBindingRef: context.secretBindingRef,
    bindingVersion: context.secretBindingVersion, expectedProviderKey: context.providerKey,
    expectedAccountIdentity: context.providerAccountIdentity, purpose: 'api' });
  const result = await adapter.verifyRefund(refund.provider_refund_ref, context, credentials);
  if (result.amountMinor !== null && result.amountMinor !== Number(refund.amount_minor) || result.currency !== null && result.currency !== refund.currency) {
    throw new PaymentDomainError('PROVIDER_REFUND_MISMATCH', 'Verified refund amount or currency does not match the approved refund.');
  }
  if (result.status === 'succeeded') {
    await env.DB.batch([
      env.DB.prepare(`UPDATE society_payment_refunds SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'submitted'`).bind(refundId),
      paymentAuditStatement(env.DB, { actor, action: 'payment.refund.provider_confirmed', scopeId: Number(refund.scope_id), recordType: 'payment_refund', recordId: refund.public_ref, outcome: 'succeeded', after: { providerRefundReference: refund.provider_refund_ref } }),
    ]);
    return 'confirmed';
  }
  if (result.status === 'failed' || result.status === 'not_found') {
    await env.DB.prepare(`UPDATE society_payment_refunds SET status = 'failed', outcome_note = 'Provider verification reported failure', updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'submitted'`).bind(refundId).run();
    return 'failed';
  }
  return 'submitted';
};

export const verifyProviderRefund = async (
  env: Env,
  actor: ResolvedPaymentActor,
  refundIdValue: unknown,
  providers: SocietyPaymentProviderRegistry,
): Promise<{ status: string }> => {
  await assertSocietyPaymentSchemaReady(env.DB);
  const refundId = asId(refundIdValue, 'Refund ID');
  const refund = await refundContext(env, refundId);
  if (!refund) throw new PaymentDomainError('REFUND_NOT_FOUND', 'Refund was not found.');
  await authorizePaymentScope(env.DB, actor, Number(refund.scope_id), 'payments.refund.request');
  if (refund.status !== 'submitted' || !refund.provider_refund_ref) return { status: refund.status };
  return { status: await confirmProviderRefund(env, refundId, actor, providers) };
};

export const reconcileProviderAttempt = async (
  env: Env,
  actor: ResolvedPaymentActor,
  attemptIdValue: unknown,
  providers: SocietyPaymentProviderRegistry,
): Promise<{ id: number; status: string; matched: boolean }> => {
  assertProviderOperationAllowed('test', 'reconcile');
  await assertSocietyPaymentSchemaReady(env.DB);
  await authorizeRefundApproval(env.DB, actor);
  assertPhantom(actor);
  const attemptId = asId(attemptIdValue, 'Payment attempt ID');
  const attempt = await attemptSnapshot(env.DB, attemptId);
  if (!attempt || !attempt.provider_transaction_ref) throw new PaymentDomainError('ATTEMPT_NOT_FOUND', 'Provider payment attempt was not found.');
  assertProviderOperationAllowed(attempt.provider_mode_snapshot, 'reconcile');
  const config = await configFromAttempt(env.DB, attempt);
  if (!config.capabilities.reconciliation) throw new PaymentDomainError('PROFILE_CAPABILITY_DISABLED', 'Reconciliation is disabled for the attempt profile configuration.');
  const context = providerContext({
    profileId: attempt.merchant_profile_id, publicRef: config.public_profile_ref,
    providerKey: attempt.provider_key_snapshot, mode: attempt.provider_mode_snapshot,
    configId: attempt.profile_config_id, configVersion: attempt.profile_config_version_snapshot,
    applicationIdentity: attempt.application_identity_snapshot, secretBindingRef: attempt.secret_binding_ref_snapshot,
    secretBindingVersion: attempt.secret_binding_version_snapshot || 'v1',
    providerAccountIdentity: attempt.provider_account_identity_snapshot || undefined,
  });
  const adapter = getAdapter(providers, context.providerKey, context.mode, 'reconcile');
  const credentials = resolveProviderSecretBinding(env, { mode: context.mode, expectedMode: context.mode, secretBindingRef: context.secretBindingRef,
    bindingVersion: context.secretBindingVersion, expectedProviderKey: context.providerKey,
    expectedAccountIdentity: context.providerAccountIdentity, purpose: 'api' });
  const result = await adapter.reconcile({
    ...context, sourceReference: attempt.provider_transaction_ref,
    expectedAmountMinor: Number(attempt.amount_minor), currency: attempt.currency,
  }, credentials);
  const matched = result.matched && result.actualAmountMinor === Number(attempt.amount_minor)
    && result.currency === attempt.currency && result.providerTransactionReference === attempt.provider_transaction_ref;
  const ref = randomRef('REC');
  const inserted = await env.DB.prepare(`INSERT INTO society_payment_reconciliations
    (public_ref, scope_id, source_kind, source_ref, source_sha256, expected_amount_minor, actual_amount_minor,
     currency, status, discrepancy_code, opened_by_profile_id, merchant_profile_id, profile_config_id,
     provider_key_snapshot, provider_mode_snapshot, profile_config_version_snapshot,
     application_identity_snapshot, secret_binding_ref_snapshot, secret_binding_version_snapshot,
     provider_account_identity_snapshot)
    VALUES (?, ?, 'provider_settlement', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(ref, attempt.scope_id, attempt.provider_transaction_ref, await sha256(attempt.provider_transaction_ref),
      attempt.amount_minor, result.actualAmountMinor, result.currency, matched ? 'matched' : 'discrepancy',
      matched ? null : 'PROVIDER_AMOUNT_CURRENCY_OR_REFERENCE_MISMATCH', actor.memberProfileId,
      attempt.merchant_profile_id, attempt.profile_config_id, attempt.provider_key_snapshot,
      attempt.provider_mode_snapshot, attempt.profile_config_version_snapshot,
      attempt.application_identity_snapshot, attempt.secret_binding_ref_snapshot,
      attempt.secret_binding_version_snapshot, attempt.provider_account_identity_snapshot).run();
  const reconciliationId = Number(inserted.meta?.last_row_id || 0);
  await writePaymentAudit(env.DB, { actor, action: 'payment.provider.reconciled', scopeId: Number(attempt.scope_id), recordType: 'payment_reconciliation', recordId: ref, outcome: matched ? 'succeeded' : 'failed', reasonCode: matched ? null : 'PROVIDER_RECONCILIATION_MISMATCH', after: { merchantProfileId: attempt.merchant_profile_id, matched } });
  return { id: reconciliationId, status: matched ? 'matched' : 'discrepancy', matched };
};
