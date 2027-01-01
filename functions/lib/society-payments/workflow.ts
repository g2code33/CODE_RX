import type { Env } from '../../env';
import { createNotification } from '../notifications';
import { PaymentDomainError, assertCurrency, assertMinorAmount } from '../../../shared/society-payments/domain';
import { openReceivingAccountIdentifier, sealReceivingAccountIdentifier, accountIdentifierLastFour } from './account-crypto';
import { canonicalSqliteUtcTimestampSql, isCanonicalSqliteUtcTimestamp } from './timestamps';
import {
  assertPayerOwnsObligation,
  assertPhantom,
  assertSocietyPaymentSchemaReady,
  authorizePaymentScope,
  authorizeReceivingAccountManagement,
  canReviewerVerifyDirectSubmission,
  paymentActorIdentity,
  paymentAuditStatement,
  resolvePaymentActor,
  writePaymentAudit,
  type PaymentAuditInput,
  type ResolvedPaymentActor,
} from './service';

export type DirectChannel = 'bank_transfer' | 'mobile_money';
export type RequestPaymentChannel = DirectChannel | 'gateway';
export type PaymentPurpose = 'membership_fee' | 'class_fee' | 'group_contribution' | 'event_competition' | 'donation' | 'sponsorship' | 'society_service' | 'other';
export type EligiblePayer = { kind: 'member'; id: number } | { kind: 'cgm_student'; id: number };

const MAX_ELIGIBLE_PAYERS = 5000;
const asId = (value: unknown, label: string): number => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new PaymentDomainError('INVALID_ID', `${label} must be a positive integer.`);
  return id;
};
const text = (value: unknown, label: string, max: number, required = false): string => {
  const result = String(value ?? '').trim();
  if ((required && !result) || result.length > max) throw new PaymentDomainError('INVALID_FIELD', `${label} is required and must be no longer than ${max} characters.`);
  return result;
};
const rows = async <T>(statement: D1PreparedStatement): Promise<T[]> => (await statement.all<T>()).results || [];
const randomRef = (prefix: string): string => `${prefix}-${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`;
const normalizeReference = (value: unknown): string => String(value ?? '').normalize('NFKC').trim().replace(/[^A-Z0-9]/gi, '').toUpperCase();
const jsonArray = (value: unknown, label: string): string[] => {
  let parsed: unknown;
  try { parsed = JSON.parse(String(value)); } catch { throw new PaymentDomainError('INVALID_STORED_POLICY', `${label} is unavailable.`); }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== 'string')) throw new PaymentDomainError('INVALID_STORED_POLICY', `${label} is unavailable.`);
  return parsed as string[];
};
const normalizeDueAt = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) throw new PaymentDomainError('INVALID_DUE_DATE', 'Due date must be a valid ISO date or timestamp.');
  return parsed.toISOString();
};

const notifyMembers = async (db: D1Database, profileIds: number[], title: string, message: string): Promise<void> => {
  const uniqueIds = [...new Set(profileIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!uniqueIds.length) return;
  try {
    await createNotification(db, { title, message, audience: 'selected', audienceLabel: 'Society payments', recipientProfileIds: uniqueIds });
  } catch (error) {
    console.warn('[code-rx] Society payment member notification skipped:', error instanceof Error ? error.message : error);
  }
};

const notifyStudents = async (db: D1Database, studentIds: number[], title: string, body: string, link: string): Promise<void> => {
  const uniqueIds = [...new Set(studentIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!uniqueIds.length) return;
  try {
    const statements = uniqueIds.map((studentId) => db.prepare(
      `INSERT INTO cgm_student_notifications (student_id, category, title, body, link)
       VALUES (?, 'society_payment', ?, ?, ?)`,
    ).bind(studentId, title.slice(0, 180), body.slice(0, 2000), link.slice(0, 500)));
    for (let index = 0; index < statements.length; index += 50) await db.batch(statements.slice(index, index + 50));
  } catch (error) {
    console.warn('[code-rx] Society payment student notification skipped:', error instanceof Error ? error.message : error);
  }
};

const paymentReviewers = async (db: D1Database, scopeId: number): Promise<number[]> => {
  const result = await rows<{ id: number }>(db.prepare(
    `SELECT DISTINCT mp.id
     FROM member_profiles mp
     LEFT JOIN roles r ON r.id = mp.primary_role_id
     LEFT JOIN users u ON u.id = mp.user_id
     WHERE mp.status = 'active' AND (r.code = 'phantom' OR u.role = 'phantom' OR EXISTS (
       SELECT 1 FROM society_payment_permissions p
       WHERE p.member_profile_id = mp.id AND p.scope_id = ?
         AND p.permission_key = 'payments.direct.review' AND p.status = 'active'
     )) ORDER BY mp.id`,
  ).bind(scopeId));
  return result.map((row) => Number(row.id));
};

const notifyPayer = async (db: D1Database, payer: EligiblePayer, title: string, message: string, link: string): Promise<void> => {
  if (payer.kind === 'member') await notifyMembers(db, [payer.id], title, message);
  else await notifyStudents(db, [payer.id], title, message, link);
};

const requireScopeMembership = async (db: D1Database, scope: any, payer: EligiblePayer): Promise<void> => {
  if (payer.kind === 'member') {
    const profile = await db.prepare("SELECT id FROM member_profiles WHERE id = ? AND status = 'active' LIMIT 1").bind(payer.id).first<{ id: number }>();
    if (!profile) throw new PaymentDomainError('INELIGIBLE_PAYER', 'An eligible member identity is inactive or unavailable.');
    if (scope.scope_kind === 'class' || scope.scope_kind === 'group' || scope.scope_kind === 'activity_group') {
      throw new PaymentDomainError('INELIGIBLE_PAYER', 'Class and group payment requests must target canonical CGM students.');
    }
    if (scope.scope_kind === 'event' || scope.scope_kind === 'society_service') {
      const registration = await db.prepare(`SELECT id FROM society_payment_scope_participants
        WHERE scope_entity_id = ? AND participant_kind = 'member' AND member_profile_id = ? AND status = 'active' LIMIT 1`)
        .bind(scope.scope_entity_id, payer.id).first<{ id: number }>();
      if (!registration) throw new PaymentDomainError('INELIGIBLE_PAYER', 'The member is not actively registered with this exact event or service owner.');
    }
    return;
  }
  const student = await db.prepare("SELECT id FROM cgm_students WHERE id = ? AND status = 'active' LIMIT 1").bind(payer.id).first<{ id: number }>();
  if (!student) throw new PaymentDomainError('INELIGIBLE_PAYER', 'An eligible CGM student is inactive or unavailable.');
  if (scope.scope_kind === 'class') {
    const enrolled = await db.prepare("SELECT id FROM cgm_class_members WHERE class_id = ? AND student_id = ? AND status = 'active' LIMIT 1")
      .bind(scope.class_id, payer.id).first<{ id: number }>();
    if (!enrolled) throw new PaymentDomainError('INELIGIBLE_PAYER', 'The student is not an active member of the selected class.');
  } else if (scope.scope_kind === 'group' || scope.scope_kind === 'activity_group') {
    const assigned = await db.prepare("SELECT id FROM cgm_group_assignments WHERE group_id = ? AND student_id = ? AND status = 'active' LIMIT 1")
      .bind(scope.group_id, payer.id).first<{ id: number }>();
    if (!assigned) throw new PaymentDomainError('INELIGIBLE_PAYER', 'The student is not currently assigned to the selected group.');
  } else if (scope.scope_kind === 'event' || scope.scope_kind === 'society_service') {
    const registration = await db.prepare(`SELECT id FROM society_payment_scope_participants
      WHERE scope_entity_id = ? AND participant_kind = 'cgm_student' AND student_id = ? AND status = 'active' LIMIT 1`)
      .bind(scope.scope_entity_id, payer.id).first<{ id: number }>();
    if (!registration) throw new PaymentDomainError('INELIGIBLE_PAYER', 'The student is not actively registered with this exact event or service owner.');
  }
};

const normalizeEligiblePayers = async (db: D1Database, scope: any, input: unknown): Promise<Array<EligiblePayer & { obligationRef: string }>> => {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_ELIGIBLE_PAYERS) {
    throw new PaymentDomainError('INVALID_ELIGIBLE_PAYERS', `Select between 1 and ${MAX_ELIGIBLE_PAYERS} eligible payers.`);
  }
  const unique = new Set<string>();
  const payers: Array<EligiblePayer & { obligationRef: string }> = [];
  for (const entry of input) {
    if (!entry || typeof entry !== 'object' || !['member', 'cgm_student'].includes(String((entry as any).kind))) {
      throw new PaymentDomainError('INVALID_ELIGIBLE_PAYER', 'Each eligible payer needs a member or cgm_student kind and an id.');
    }
    const payer = { kind: (entry as any).kind, id: asId((entry as any).id, 'Payer ID') } as EligiblePayer;
    const key = `${payer.kind}:${payer.id}`;
    if (unique.has(key)) throw new PaymentDomainError('DUPLICATE_ELIGIBLE_PAYER', 'Eligible payer identities must be unique.');
    unique.add(key);
    await requireScopeMembership(db, scope, payer);
    payers.push({ ...payer, obligationRef: randomRef('OBL') });
  }
  return payers;
};

const validatePurposeScope = (purpose: PaymentPurpose, scopeKind: string): void => {
  const expected: Partial<Record<PaymentPurpose, string[]>> = {
    membership_fee: ['society'],
    class_fee: ['class'],
    group_contribution: ['group', 'activity_group'],
    event_competition: ['event'],
    society_service: ['society_service'],
    donation: ['society', 'event', 'society_service'],
    sponsorship: ['society', 'event', 'society_service'],
    other: ['society', 'class', 'group', 'activity_group', 'event', 'society_service'],
  };
  if (!expected[purpose]?.includes(scopeKind)) throw new PaymentDomainError('PURPOSE_SCOPE_MISMATCH', 'Payment purpose does not match the selected financial scope.');
};

export interface CreatePaymentRequestInput {
  scopeId: unknown;
  title: unknown;
  description?: unknown;
  purposeKey: unknown;
  purposeDescription?: unknown;
  amountMinor: unknown;
  currency: unknown;
  dueAt?: unknown;
  feeTreatment?: unknown;
  approvedChannels: unknown;
  eligiblePayers: unknown;
}

export const createPaymentRequest = async (
  env: Env,
  actor: ResolvedPaymentActor,
  input: CreatePaymentRequestInput,
): Promise<{ id: number; publicRef: string; status: 'published'; obligationCount: number }> => {
  const db = env.DB;
  await assertSocietyPaymentSchemaReady(db);
  const scopeId = asId(input.scopeId, 'Scope ID');
  const scope = await authorizePaymentScope(db, actor, scopeId, 'payments.request.create');
  if (actor.kind !== 'member') throw new PaymentDomainError('PAYMENT_FORBIDDEN', 'Only an authenticated Society member can create a payment request.');
  if (scope.status !== 'active') throw new PaymentDomainError('SCOPE_NOT_ACTIVE', 'New payment requests require an active financial scope.');
  const title = text(input.title, 'Title', 180, true);
  const description = text(input.description, 'Description', 4000);
  const purposeKey = text(input.purposeKey, 'Payment purpose', 40, true) as PaymentPurpose;
  if (!['membership_fee','class_fee','group_contribution','event_competition','donation','sponsorship','society_service','other'].includes(purposeKey)) {
    throw new PaymentDomainError('INVALID_PURPOSE', 'Select an approved payment purpose.');
  }
  validatePurposeScope(purposeKey, scope.scope_kind);
  const purposeDescription = text(input.purposeDescription, 'Purpose description', 500);
  const amountMinor = assertMinorAmount(input.amountMinor, 'Request amount');
  const currency = assertCurrency(input.currency);
  const dueAt = normalizeDueAt(input.dueAt);
  if (dueAt && Date.parse(dueAt) <= Date.now()) throw new PaymentDomainError('INVALID_DUE_DATE', 'A published payment request must have a future due date.');
  if (input.feeTreatment !== undefined && input.feeTreatment !== 'society_absorbs') {
    throw new PaymentDomainError('UNSUPPORTED_FEE_TREATMENT', 'Direct bank and Mobile Money requests currently require the Society to absorb fees; payer fees remain disabled until a verified schedule is approved.');
  }
  if (!Array.isArray(input.approvedChannels) || input.approvedChannels.length < 1 || input.approvedChannels.length > 3) {
    throw new PaymentDomainError('INVALID_PAYMENT_METHODS', 'Choose at least one approved payment channel.');
  }
  const channels = input.approvedChannels.map((value) => String(value)) as RequestPaymentChannel[];
  if (new Set(channels).size !== channels.length) throw new PaymentDomainError('DUPLICATE_PAYMENT_CHANNEL', 'Approved payment channels must be unique.');
  if (channels.some((channel) => channel !== 'bank_transfer' && channel !== 'mobile_money' && channel !== 'gateway')) {
    throw new PaymentDomainError('INVALID_PAYMENT_METHODS', 'Choose only explicitly supported payment methods.');
  }
  if (channels.includes('gateway')) {
    throw new PaymentDomainError('GATEWAY_SETTLEMENT_UNAVAILABLE', 'Gateway payment requests are disabled until an isolated settlement authority and independent provider evidence are implemented.');
  }
  for (const channel of channels) {
    if (channel === 'gateway') {
      const assigned = await db.prepare(`SELECT 1 FROM society_payment_profile_assignments a
        JOIN society_payment_profiles p ON p.id = a.profile_id
        WHERE a.scope_id = ? AND a.purpose_key = ? AND a.status = 'active' AND p.status = 'active' LIMIT 1`)
        .bind(scopeId, purposeKey).first<{ 1: number }>();
      if (!assigned) throw new PaymentDomainError('NO_ASSIGNED_MERCHANT_PROFILE', 'No active PHANTOM-assigned merchant profile is available for this scope and payment purpose.');
      continue;
    }
    const account = await db.prepare(
      `SELECT 1 FROM society_scope_receiving_accounts sa
       JOIN society_receiving_accounts ra ON ra.id = sa.receiving_account_id
       WHERE sa.scope_id = ? AND sa.status = 'active' AND ra.status = 'active'
         AND ra.channel = ? AND ra.currency = ? LIMIT 1`,
    ).bind(scopeId, channel, currency).first<{ 1: number }>();
    if (!account) throw new PaymentDomainError('NO_APPROVED_DESTINATION', `No active PHANTOM-approved ${channel} destination is assigned to this scope and currency.`);
  }
  const snapshotAccounts = await rows<any>(db.prepare(`SELECT DISTINCT ra.account_identifier_ciphertext, ra.account_identifier_last4
    FROM society_scope_receiving_accounts assignment
    JOIN society_receiving_accounts ra ON ra.id = assignment.receiving_account_id
    JOIN json_each(?) channel ON channel.value = ra.channel
    WHERE assignment.scope_id = ? AND assignment.status = 'active'
      AND ra.status = 'active' AND ra.currency = ? AND ra.channel IN ('bank_transfer','mobile_money')`)
    .bind(JSON.stringify(channels), scopeId, currency));
  for (const account of snapshotAccounts) {
    const plaintext = await openReceivingAccountIdentifier(env, String(account.account_identifier_ciphertext));
    if (accountIdentifierLastFour(plaintext) !== account.account_identifier_last4) {
      throw new PaymentDomainError('DESTINATION_SNAPSHOT_UNAVAILABLE', 'An approved receiving account failed cryptographic validation; no obligation was created.');
    }
  }
  const eligiblePayers = await normalizeEligiblePayers(db, scope, input.eligiblePayers);
  const publicRef = randomRef('REQ');
  const eligibleJson = JSON.stringify(eligiblePayers);
  const channelsJson = JSON.stringify(channels);
  const statements = [
    db.prepare(
      `INSERT INTO society_payment_requests
       (public_ref, scope_id, title, description, currency, default_amount_minor, fee_treatment, status,
        version, due_at, created_by_profile_id)
       VALUES (?, ?, ?, ?, ?, ?, 'society_absorbs', 'draft', 1, ?, ?)`
    ).bind(publicRef, scopeId, title, description, currency, amountMinor, dueAt, actor.memberProfileId ?? null),
    db.prepare(
      `INSERT INTO society_payment_request_policies (request_id, purpose_key, purpose_description, approved_channels_json, eligible_payers_json)
       SELECT id, ?, ?, ?, ? FROM society_payment_requests WHERE public_ref = ?`
    ).bind(purposeKey, purposeDescription, channelsJson, eligibleJson, publicRef),
    db.prepare(
      `INSERT INTO society_payment_obligations
       (public_ref, request_id, scope_id, amount_minor, currency, due_at, destination_snapshot_json)
       SELECT json_extract(j.value, '$.obligationRef'), r.id, r.scope_id, r.default_amount_minor, r.currency, r.due_at,
         json_object(
           'version', 1,
           'status', CASE WHEN EXISTS (
             SELECT 1 FROM json_each(pol.approved_channels_json) ch WHERE ch.value IN ('bank_transfer','mobile_money')
           ) THEN 'captured' ELSE 'not_applicable' END,
           'requiresPhantomReview', false,
           'destinations', json(COALESCE((
             SELECT json_group_array(json_object(
               'receivingAccountId', ra.id, 'receivingAccountPublicRef', ra.public_ref,
               'assignmentId', sa.id, 'assignmentAssignedAt', sa.assigned_at,
               'destinationVersion', ra.public_ref || ':' || sa.id,
               'displayName', ra.display_name, 'accountName', ra.display_name, 'providerName', ra.provider_name,
               'accountIdentifierCiphertext', ra.account_identifier_ciphertext,
               'accountIdentifierLast4', ra.account_identifier_last4, 'encryptionKeyVersion', ra.encryption_key_version,
               'channel', ra.channel, 'currency', ra.currency, 'instructions', COALESCE(i.safe_instructions, '')
             ))
             FROM society_scope_receiving_accounts sa
             JOIN society_receiving_accounts ra ON ra.id = sa.receiving_account_id
             LEFT JOIN society_receiving_account_instructions i ON i.receiving_account_id = ra.id
             WHERE sa.scope_id = r.scope_id AND sa.status = 'active' AND ra.status = 'active'
               AND ra.currency = r.currency
               AND EXISTS (SELECT 1 FROM json_each(pol.approved_channels_json) ch WHERE ch.value = ra.channel)
           ), '[]'))
         )
       FROM society_payment_requests r
       JOIN society_payment_request_policies pol ON pol.request_id = r.id
       CROSS JOIN json_each(?) j
       WHERE r.public_ref = ?`
    ).bind(eligibleJson, publicRef),
    db.prepare(
      `INSERT INTO society_payment_obligation_payers (obligation_id, payer_kind, member_profile_id, student_id)
       SELECT o.id, json_extract(j.value, '$.kind'),
         CASE WHEN json_extract(j.value, '$.kind') = 'member' THEN json_extract(j.value, '$.id') ELSE NULL END,
         CASE WHEN json_extract(j.value, '$.kind') = 'cgm_student' THEN json_extract(j.value, '$.id') ELSE NULL END
       FROM society_payment_obligations o, json_each(?) j
       WHERE o.public_ref = json_extract(j.value, '$.obligationRef')`
    ).bind(eligibleJson),
    db.prepare("UPDATE society_payment_requests SET status = 'published', published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE public_ref = ? AND status = 'draft'")
      .bind(publicRef),
    paymentAuditStatement(db, {
      actor, action: 'payment.request.published', scopeId, recordType: 'payment_request', recordId: publicRef,
      outcome: 'succeeded', after: { purposeKey, currency, amountMinor, channels, eligibleCount: eligiblePayers.length },
    }),
  ];
  await db.batch(statements);
  const request = await db.prepare('SELECT id FROM society_payment_requests WHERE public_ref = ? LIMIT 1').bind(publicRef).first<{ id: number }>();
  if (!request) throw new PaymentDomainError('REQUEST_CREATE_FAILED', 'The payment request was not persisted.');
  const id = Number(request.id);
  const memberIds = eligiblePayers.filter((payer) => payer.kind === 'member').map((payer) => payer.id);
  const studentIds = eligiblePayers.filter((payer) => payer.kind === 'cgm_student').map((payer) => payer.id);
  const notice = `${title}: ${amountMinor} ${currency} is due${dueAt ? ` by ${dueAt.slice(0, 10)}` : ''}. Open your payment obligation to view approved payment destinations.`;
  await Promise.all([
    notifyMembers(db, memberIds, 'New Society payment obligation', notice),
    notifyStudents(db, studentIds, 'New Society payment obligation', notice, `/api/society-payments/obligations`),
  ]);
  return { id, publicRef, status: 'published', obligationCount: eligiblePayers.length };
};

export const listMyPaymentObligations = async (db: D1Database, actor: ResolvedPaymentActor, limit = 100) => {
  await assertSocietyPaymentSchemaReady(db);
  const identity = paymentActorIdentity(actor);
  const identityId = identity.kind === 'member' ? identity.memberProfileId : identity.studentId;
  const sql = identity.kind === 'member'
    ? `SELECT o.id, o.public_ref, o.request_id, o.scope_id, o.amount_minor, o.currency, o.status, o.due_at,
        r.title, r.description, r.fee_treatment, p.purpose_key, p.purpose_description, p.approved_channels_json,
        COALESCE(SUM(a.amount_minor),0) AS allocated_minor
       FROM society_payment_obligation_payers op JOIN society_payment_obligations o ON o.id=op.obligation_id
       JOIN society_payment_requests r ON r.id=o.request_id JOIN society_payment_request_policies p ON p.request_id=r.id
       LEFT JOIN society_payment_allocations a ON a.obligation_id=o.id AND a.currency=o.currency
       WHERE op.payer_kind='member' AND op.member_profile_id=?
       GROUP BY o.id ORDER BY o.created_at DESC LIMIT ?`
    : `SELECT o.id, o.public_ref, o.request_id, o.scope_id, o.amount_minor, o.currency, o.status, o.due_at,
        r.title, r.description, r.fee_treatment, p.purpose_key, p.purpose_description, p.approved_channels_json,
        COALESCE(SUM(a.amount_minor),0) AS allocated_minor
       FROM society_payment_obligation_payers op JOIN society_payment_obligations o ON o.id=op.obligation_id
       JOIN society_payment_requests r ON r.id=o.request_id JOIN society_payment_request_policies p ON p.request_id=r.id
       LEFT JOIN society_payment_allocations a ON a.obligation_id=o.id AND a.currency=o.currency
       WHERE op.payer_kind='cgm_student' AND op.student_id=?
       GROUP BY o.id ORDER BY o.created_at DESC LIMIT ?`;
  const result = await rows<any>(db.prepare(sql).bind(identityId, Math.max(1, Math.min(200, Math.floor(limit)))));
  return result.map((row) => ({ ...row, approvedChannels: jsonArray(row.approved_channels_json, 'Approved payment methods'), balanceMinor: Math.max(0, Number(row.amount_minor) - Number(row.allocated_minor)) }));
};

export const getPayerObligation = async (db: D1Database, actor: ResolvedPaymentActor, obligationIdValue: unknown) => {
  const payerLinkId = await assertPayerOwnsObligation(db, actor, obligationIdValue);
  const row = await db.prepare(
    `SELECT o.id, o.public_ref, o.request_id, o.scope_id, o.amount_minor, o.currency, o.status AS obligation_status,
       o.due_at, r.title, r.description, r.fee_treatment, r.status AS request_status,
       p.purpose_key, p.purpose_description, p.approved_channels_json, s.status AS scope_status,
       COALESCE((SELECT SUM(a.amount_minor) FROM society_payment_allocations a WHERE a.obligation_id=o.id AND a.currency=o.currency),0) AS allocated_minor
     FROM society_payment_obligations o JOIN society_payment_requests r ON r.id=o.request_id
     JOIN society_payment_request_policies p ON p.request_id=r.id JOIN society_payment_scopes s ON s.id=o.scope_id
     WHERE o.id=? LIMIT 1`,
  ).bind(Number(obligationIdValue)).first<any>();
  if (!row) throw new PaymentDomainError('OBLIGATION_NOT_FOUND', 'Payment obligation is unavailable.');
  return { ...row, payerLinkId, approvedChannels: jsonArray(row.approved_channels_json, 'Approved payment methods'), balanceMinor: Math.max(0, Number(row.amount_minor) - Number(row.allocated_minor)) };
};

type ObligationDestinationSnapshotEntry = {
  receivingAccountId: number;
  receivingAccountPublicRef: string;
  assignmentId: number;
  assignmentAssignedAt: string;
  destinationVersion: string;
  displayName: string;
  accountName: string;
  providerName: string;
  accountIdentifierCiphertext: string;
  accountIdentifierLast4: string;
  encryptionKeyVersion: string;
  channel: DirectChannel;
  currency: string;
  instructions: string;
};

const readObligationDestinationSnapshot = async (db: D1Database, obligationId: number): Promise<ObligationDestinationSnapshotEntry[]> => {
  const row = await db.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id = ? LIMIT 1')
    .bind(obligationId).first<{ destination_snapshot_json: string }>();
  if (!row) throw new PaymentDomainError('OBLIGATION_NOT_FOUND', 'Payment obligation is unavailable.');
  let snapshot: any;
  try { snapshot = JSON.parse(row.destination_snapshot_json); } catch {
    throw new PaymentDomainError('DESTINATION_SNAPSHOT_UNAVAILABLE', 'The obligation destination snapshot is unreadable; PHANTOM intervention is required.');
  }
  if (snapshot?.status === 'legacy_unavailable' && snapshot?.requiresPhantomReview === true) {
    throw new PaymentDomainError('LEGACY_DESTINATION_UNAVAILABLE', 'This legacy obligation has no reliably recorded destination. PHANTOM intervention is required; no current account was substituted.');
  }
  if (snapshot?.version !== 1 || snapshot?.status !== 'captured' || !Array.isArray(snapshot.destinations)) {
    throw new PaymentDomainError('DESTINATION_SNAPSHOT_UNAVAILABLE', 'No captured direct-payment destination is available for this obligation.');
  }
  return snapshot.destinations as ObligationDestinationSnapshotEntry[];
};

export const listLegacyObligations = async (db: D1Database, actor: ResolvedPaymentActor) => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  return rows<any>(db.prepare(`SELECT obligation.id, obligation.public_ref, obligation.request_id, obligation.scope_id,
      obligation.amount_minor, obligation.currency, obligation.created_at,
      (SELECT decision FROM society_payment_legacy_destination_resolutions resolution
       WHERE resolution.obligation_id = obligation.id ORDER BY resolution.resolution_version DESC LIMIT 1) AS latest_decision,
      (SELECT reason FROM society_payment_legacy_destination_resolutions resolution
       WHERE resolution.obligation_id = obligation.id ORDER BY resolution.resolution_version DESC LIMIT 1) AS latest_reason,
      (SELECT COUNT(*) FROM society_payment_legacy_destination_resolutions resolution WHERE resolution.obligation_id = obligation.id) AS resolution_count,
      (SELECT COUNT(*) FROM society_direct_payment_submissions submission
       JOIN society_direct_payment_reviews review ON review.submission_id = submission.id AND review.outcome = 'verified'
       JOIN society_payment_obligation_payers payer ON payer.id = submission.payer_link_id AND payer.obligation_id = obligation.id
       WHERE submission.obligation_id = obligation.id AND submission.status = 'verified') AS verified_historical_evidence_count
    FROM society_payment_obligations obligation
    WHERE json_extract(obligation.destination_snapshot_json, '$.status') = 'legacy_unavailable'
    ORDER BY obligation.created_at, obligation.id LIMIT 500`));
};

export const resolveLegacyObligationDestination = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  obligationIdValue: unknown,
  input: { decision: unknown; reason: unknown; submissionId?: unknown },
): Promise<{ decision: 'resolved' | 'unresolved'; version: number }> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  const obligationId = asId(obligationIdValue, 'Obligation ID');
  const decision = String(input.decision || '');
  if (decision !== 'resolved' && decision !== 'unresolved') throw new PaymentDomainError('INVALID_DECISION', 'Choose resolved or unresolved explicitly.');
  const reason = text(input.reason, 'Resolution rationale', 2000, true);
  if (reason.length < 20) throw new PaymentDomainError('INVALID_REASON', 'Provide an evidence-based rationale of at least 20 characters.');
  const obligation = await db.prepare(`SELECT id, scope_id, currency, created_at
    FROM society_payment_obligations WHERE id = ? LIMIT 1`).bind(obligationId)
    .first<{ id: number; scope_id: number; currency: string; created_at: string }>();
  if (!obligation) throw new PaymentDomainError('OBLIGATION_NOT_FOUND', 'The payment obligation was not found.');
  let destinationSnapshot: string | null = null;
  let evidenceRefs: string[] = [];
  if (decision === 'resolved') {
    const submissionId = asId(input.submissionId, 'Historical payment submission ID');
    const evidenceMatches = await rows<any>(db.prepare(`SELECT s.id AS submission_id, s.submitted_at,
        review.reviewed_at, assignment.id AS assignment_id, assignment.assigned_at, assignment.revoked_at,
        account.id AS account_id, account.public_ref, account.channel, account.currency,
        account.display_name, account.provider_name, account.account_identifier_ciphertext,
        account.account_identifier_last4, account.encryption_key_version,
        COALESCE(instructions.safe_instructions, '') AS instructions
      FROM society_direct_payment_submissions s
      JOIN society_payment_obligations obligation ON obligation.id = s.obligation_id
      JOIN society_payment_obligation_payers payer ON payer.id = s.payer_link_id AND payer.obligation_id = s.obligation_id
      JOIN society_direct_payment_reviews review ON review.submission_id = s.id AND review.outcome = 'verified'
        AND review.reviewer_profile_id = s.reviewed_by_profile_id
        AND review.actual_amount_minor = s.amount_claimed_minor
        AND review.currency = s.currency AND review.normalized_reference = s.normalized_reference
      JOIN society_scope_receiving_accounts assignment ON assignment.scope_id = s.scope_id
        AND assignment.receiving_account_id = s.receiving_account_id
      JOIN society_receiving_accounts account ON account.id = assignment.receiving_account_id
      LEFT JOIN society_receiving_account_instructions instructions ON instructions.receiving_account_id = account.id
      WHERE s.id = ? AND s.obligation_id = ? AND s.status = 'verified' AND s.receiving_account_id = account.id
        AND s.scope_id = ? AND account.currency = ? AND s.currency = ? AND s.channel = account.channel
        AND CASE WHEN ${canonicalSqliteUtcTimestampSql('obligation.created_at')}
            AND ${canonicalSqliteUtcTimestampSql('s.submitted_at')}
            AND ${canonicalSqliteUtcTimestampSql('review.reviewed_at')}
            AND ${canonicalSqliteUtcTimestampSql('assignment.assigned_at')}
            AND (assignment.revoked_at IS NULL OR ${canonicalSqliteUtcTimestampSql('assignment.revoked_at')})
          THEN assignment.assigned_at <= obligation.created_at
            AND assignment.assigned_at <= s.submitted_at
            AND review.reviewed_at >= s.submitted_at
            AND ((assignment.status = 'active' AND assignment.revoked_at IS NULL)
              OR (assignment.status = 'revoked' AND assignment.revoked_at >= s.submitted_at))
          ELSE 0 END`)
      .bind(submissionId, obligationId, obligation.scope_id, obligation.currency, obligation.currency));
    if (evidenceMatches.length !== 1) throw new PaymentDomainError(
      evidenceMatches.length ? 'LEGACY_EVIDENCE_AMBIGUOUS' : 'LEGACY_EVIDENCE_NOT_FOUND',
      evidenceMatches.length
        ? 'Historical records match multiple assignment identities; the destination remains unresolved until independent reconciliation.'
        : 'No historical submission proves a destination that was assigned before this obligation and available when the payer submitted.',
    );
    const evidence = evidenceMatches[0];
    const timestamps = [obligation.created_at, evidence.submitted_at, evidence.reviewed_at, evidence.assigned_at];
    if (evidence.revoked_at !== null && evidence.revoked_at !== undefined) timestamps.push(evidence.revoked_at);
    if (timestamps.some((timestamp) => !isCanonicalSqliteUtcTimestamp(timestamp))) {
      throw new PaymentDomainError('LEGACY_EVIDENCE_INVALID_TIMESTAMP', 'Historical evidence contains a noncanonical or invalid UTC timestamp.');
    }
    if (evidence.assigned_at > obligation.created_at || evidence.assigned_at > evidence.submitted_at
      || evidence.reviewed_at < evidence.submitted_at
      || (evidence.revoked_at && evidence.revoked_at < evidence.submitted_at)) {
      throw new PaymentDomainError('LEGACY_EVIDENCE_INVALID_INTERVAL', 'Historical assignment, submission, review, or revocation timestamps do not form a valid interval.');
    }
    const destination = {
      receivingAccountId: Number(evidence.account_id), receivingAccountPublicRef: evidence.public_ref,
      assignmentId: Number(evidence.assignment_id), assignmentAssignedAt: evidence.assigned_at,
      destinationVersion: `${evidence.public_ref}:${evidence.assignment_id}`,
      displayName: evidence.display_name, accountName: evidence.display_name, providerName: evidence.provider_name,
      accountIdentifierCiphertext: evidence.account_identifier_ciphertext,
      accountIdentifierLast4: evidence.account_identifier_last4, encryptionKeyVersion: evidence.encryption_key_version,
      channel: evidence.channel, currency: evidence.currency, instructions: evidence.instructions,
    };
    destinationSnapshot = JSON.stringify({ version: 1, status: 'captured', requiresPhantomReview: false, destinations: [destination] });
    evidenceRefs = [JSON.stringify({ type: 'direct_submission', submissionId, assignmentId: Number(evidence.assignment_id) })];
  }
  const evidenceJson = JSON.stringify(evidenceRefs.map((entry) => JSON.parse(entry)));
  const resolutionInsert = db.prepare(`INSERT INTO society_payment_legacy_destination_resolutions
    (public_ref, obligation_id, resolution_version, decision, reason, destination_snapshot_json, evidence_refs_json, resolved_by_profile_id)
    SELECT ?, ?, COALESCE(MAX(resolution_version), 0) + 1, ?, ?, ?, ?, ?
    FROM society_payment_legacy_destination_resolutions WHERE obligation_id = ?`)
    .bind(randomRef('LDR'), obligationId, decision, reason, destinationSnapshot, evidenceJson, actor.memberProfileId, obligationId);
  // The AFTER INSERT database trigger is the sole audit writer and also updates
  // a resolved obligation snapshot. Both effects are atomic with this insert.
  await db.batch([resolutionInsert]);
  const latest = await db.prepare(`SELECT resolution_version FROM society_payment_legacy_destination_resolutions
    WHERE obligation_id = ? ORDER BY resolution_version DESC LIMIT 1`).bind(obligationId).first<{ resolution_version: number }>();
  return { decision, version: Number(latest?.resolution_version || 0) };
};

export const getObligationDestinations = async (
  env: Env,
  actor: ResolvedPaymentActor,
  obligationIdValue: unknown,
  channelValue: unknown,
) => {
  const db = env.DB;
  const obligation = await getPayerObligation(db, actor, obligationIdValue);
  const channel = String(channelValue || '') as DirectChannel;
  if (!['bank_transfer','mobile_money'].includes(channel) || !obligation.approvedChannels.includes(channel)) {
    throw new PaymentDomainError('METHOD_NOT_APPROVED', 'This direct payment method is not approved for the obligation.');
  }
  if (obligation.scope_status !== 'active' || obligation.obligation_status !== 'open' || obligation.request_status !== 'published' || obligation.balanceMinor !== Number(obligation.amount_minor)) {
    throw new PaymentDomainError('OBLIGATION_NOT_PAYABLE', 'This obligation is no longer open for a new full-balance payment.');
  }
  const snapshot = await readObligationDestinationSnapshot(db, Number(obligation.id));
  const accounts = snapshot.filter((entry) => entry.channel === channel && entry.currency === obligation.currency);
  if (!accounts.length) throw new PaymentDomainError('DESTINATION_SNAPSHOT_UNAVAILABLE', 'This obligation has no captured destination for the selected channel; PHANTOM intervention is required.');
  const destinations = [];
  for (const account of accounts) {
    const fullIdentifier = await openReceivingAccountIdentifier(env, String(account.accountIdentifierCiphertext));
    const maskedIdentifier = accountIdentifierLastFour(fullIdentifier);
    if (maskedIdentifier !== account.accountIdentifierLast4) throw new PaymentDomainError('DESTINATION_SNAPSHOT_UNAVAILABLE', 'The captured destination could not be verified; PHANTOM intervention is required.');
    destinations.push({
      id: Number(account.receivingAccountId), publicRef: account.receivingAccountPublicRef,
      assignmentId: Number(account.assignmentId), assignmentAssignedAt: account.assignmentAssignedAt,
      destinationVersion: account.destinationVersion, channel: account.channel, currency: account.currency,
      displayName: account.displayName, accountName: account.accountName, providerName: account.providerName,
      accountIdentifier: fullIdentifier, maskedIdentifier, instructions: account.instructions,
    });
  }
  return destinations;
};

export const listReceivingAccounts = async (db: D1Database, actor: ResolvedPaymentActor) => {
  await authorizeReceivingAccountManagement(db, actor);
  return rows<any>(db.prepare(
    `SELECT ra.id, ra.public_ref, ra.channel, ra.currency, ra.display_name, ra.provider_name,
       ra.account_identifier_last4, ra.status, ra.created_at, ra.updated_at, ra.deactivated_at,
       COALESCE(i.safe_instructions,'') AS safe_instructions
     FROM society_receiving_accounts ra LEFT JOIN society_receiving_account_instructions i ON i.receiving_account_id=ra.id
     ORDER BY ra.id DESC LIMIT 200`,
  ));
};

export const createReceivingAccount = async (
  env: Env,
  actor: ResolvedPaymentActor,
  input: { channel: unknown; currency: unknown; displayName: unknown; providerName: unknown; accountIdentifier: unknown; instructions?: unknown },
): Promise<{ id: number; publicRef: string; status: 'inactive' }> => {
  const db = env.DB;
  await authorizeReceivingAccountManagement(db, actor);
  assertPhantom(actor);
  const channel = String(input.channel || '') as DirectChannel;
  if (channel !== 'bank_transfer' && channel !== 'mobile_money') throw new PaymentDomainError('INVALID_ACCOUNT_CHANNEL', 'Account channel must be bank transfer or Mobile Money.');
  const currency = assertCurrency(input.currency);
  const displayName = text(input.displayName, 'Display name', 120, true);
  const providerName = text(input.providerName, 'Provider name', 120, true);
  const accountIdentifier = text(input.accountIdentifier, 'Account identifier', 120, true).replace(/\s+/g, ' ');
  const instructions = text(input.instructions, 'Safe payment instructions', 1000);
  if (accountIdentifier.length < 5) throw new PaymentDomainError('INVALID_ACCOUNT_IDENTIFIER', 'Account identifier must contain at least five characters.');
  const sealed = await sealReceivingAccountIdentifier(env, accountIdentifier);
  const publicRef = randomRef('RAC');
  const insert = db.prepare(
    `INSERT INTO society_receiving_accounts
     (public_ref, channel, currency, display_name, provider_name, account_identifier_ciphertext,
      account_identifier_last4, encryption_key_version, status, created_by_profile_id, updated_by_profile_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'inactive', ?, ?)`,
  ).bind(publicRef, channel, currency, displayName, providerName, sealed.ciphertext, accountIdentifierLastFour(accountIdentifier), sealed.keyVersion, actor.memberProfileId, actor.memberProfileId);
  const instructionsInsert = db.prepare(
    `INSERT INTO society_receiving_account_instructions (receiving_account_id, safe_instructions, updated_by_profile_id)
     SELECT id, ?, ? FROM society_receiving_accounts WHERE public_ref=?`,
  ).bind(instructions, actor.memberProfileId, publicRef);
  await db.batch([
    insert,
    instructionsInsert,
    paymentAuditStatement(db, { actor, action: 'payment.receiving_account.created', recordType: 'receiving_account', recordId: publicRef, outcome: 'succeeded', after: { channel, currency, displayName, providerName, status: 'inactive' } }),
  ]);
  const row = await db.prepare('SELECT id FROM society_receiving_accounts WHERE public_ref=?').bind(publicRef).first<{ id: number }>();
  if (!row) throw new PaymentDomainError('ACCOUNT_CREATE_FAILED', 'Official receiving account was not persisted.');
  return { id: Number(row.id), publicRef, status: 'inactive' };
};

export const setReceivingAccountStatus = async (
  env: Env,
  actor: ResolvedPaymentActor,
  accountIdValue: unknown,
  targetStatus: unknown,
): Promise<boolean> => {
  const db = env.DB;
  await authorizeReceivingAccountManagement(db, actor);
  assertPhantom(actor);
  const accountId = asId(accountIdValue, 'Receiving account ID');
  const status = String(targetStatus || '');
  if (status !== 'active' && status !== 'deactivated') throw new PaymentDomainError('INVALID_ACCOUNT_STATUS', 'An account can only be activated or retired.');
  const before = await db.prepare('SELECT id, status, account_identifier_ciphertext, display_name FROM society_receiving_accounts WHERE id=? LIMIT 1')
    .bind(accountId).first<any>();
  if (!before) throw new PaymentDomainError('ACCOUNT_NOT_FOUND', 'Official receiving account was not found.');
  if (before.status === status) return false;
  if (before.status === 'deactivated') throw new PaymentDomainError('ACCOUNT_RETIRED', 'Retired receiving accounts cannot be reactivated. Create a replacement account.');
  if (status === 'active') await openReceivingAccountIdentifier(env, String(before.account_identifier_ciphertext));
  const result = await db.prepare(
    `UPDATE society_receiving_accounts SET status=?, updated_by_profile_id=?, updated_at=CURRENT_TIMESTAMP,
       deactivated_at=CASE WHEN ?='deactivated' THEN CURRENT_TIMESTAMP ELSE NULL END
     WHERE id=? AND status=?`,
  ).bind(status, actor.memberProfileId, status, accountId, before.status).run();
  if (Number(result.meta?.changes || 0) !== 1) throw new PaymentDomainError('ACCOUNT_STATUS_CONFLICT', 'The receiving account changed during this operation.');
  try {
    await writePaymentAudit(db, { actor, action: status === 'active' ? 'payment.receiving_account.activated' : 'payment.receiving_account.retired', recordType: 'receiving_account', recordId: String(accountId), outcome: 'succeeded', before: { status: before.status }, after: { status } });
  } catch (error) {
    await db.prepare('UPDATE society_receiving_accounts SET status=?, deactivated_at=NULL, updated_by_profile_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status=?')
      .bind(before.status, actor.memberProfileId, accountId, status).run();
    throw error;
  }
  return true;
};

export const submitDirectPayment = async (
  env: Env,
  actor: ResolvedPaymentActor,
  input: { obligationId: unknown; channel: unknown; receivingAccountId: unknown; transactionReference: unknown; amountClaimedMinor: unknown; previousSubmissionId?: unknown },
): Promise<{ id: number; publicRef: string; status: 'pending_review' }> => {
  const db = env.DB;
  const obligation = await getPayerObligation(db, actor, input.obligationId);
  const channel = String(input.channel || '') as DirectChannel;
  const receivingAccountId = asId(input.receivingAccountId, 'Receiving account ID');
  if (!['bank_transfer','mobile_money'].includes(channel) || !obligation.approvedChannels.includes(channel)) throw new PaymentDomainError('METHOD_NOT_APPROVED', 'This payment method is not approved for the obligation.');
  if (obligation.scope_status !== 'active' || obligation.obligation_status !== 'open' || obligation.request_status !== 'published') throw new PaymentDomainError('OBLIGATION_NOT_OPEN', 'This payment obligation is not open in an active financial scope.');
  if (Number(input.amountClaimedMinor) !== Number(obligation.balanceMinor) || Number(obligation.balanceMinor) !== Number(obligation.amount_minor)) {
    throw new PaymentDomainError('INSTALLMENTS_DISABLED', 'A direct submission must cover the full unpaid obligation; partial payments and overpayments are not enabled.');
  }
  const amountClaimedMinor = assertMinorAmount(input.amountClaimedMinor, 'Claimed amount');
  const transactionReference = text(input.transactionReference, 'Transaction reference', 120, true);
  const normalizedReference = normalizeReference(transactionReference);
  if (normalizedReference.length < 3) throw new PaymentDomainError('INVALID_TRANSACTION_REFERENCE', 'Transaction reference must contain at least three non-space characters.');
  const destinationEntries = await readObligationDestinationSnapshot(db, Number(obligation.id));
  const assigned = destinationEntries.find((entry) => Number(entry.receivingAccountId) === receivingAccountId
    && entry.channel === channel && entry.currency === obligation.currency);
  if (!assigned) throw new PaymentDomainError('WRONG_RECEIVING_ACCOUNT', 'This account is not in the immutable destination snapshot for the payer obligation.');
  const destinationIdentifier = await openReceivingAccountIdentifier(env, assigned.accountIdentifierCiphertext);
  if (accountIdentifierLastFour(destinationIdentifier) !== assigned.accountIdentifierLast4) {
    throw new PaymentDomainError('DESTINATION_SNAPSHOT_UNAVAILABLE', 'The captured destination could not be verified; PHANTOM intervention is required.');
  }
  const previousId = input.previousSubmissionId === undefined || input.previousSubmissionId === null || input.previousSubmissionId === ''
    ? null : asId(input.previousSubmissionId, 'Previous submission ID');
  if (previousId) {
    const previous = await db.prepare(
      `SELECT id FROM society_direct_payment_submissions WHERE id=? AND obligation_id=? AND payer_link_id=? AND status='rejected' LIMIT 1`,
    ).bind(previousId, obligation.id, obligation.payerLinkId).first<{ id: number }>();
    if (!previous) throw new PaymentDomainError('INVALID_RESUBMISSION', 'Resubmission must link a rejected submission for the same payer and obligation.');
  }
  const duplicate = await db.prepare(
    `SELECT id FROM society_direct_payment_submissions WHERE receiving_account_id=? AND normalized_reference=? LIMIT 1`,
  ).bind(receivingAccountId, normalizedReference).first<{ id: number }>();
  if (duplicate) throw new PaymentDomainError('DUPLICATE_TRANSACTION_REFERENCE', 'This transaction reference has already been submitted for this scope and receiving account.');

  const snapshot = JSON.stringify({
    receivingAccountId: assigned.receivingAccountId,
    receivingAccountPublicRef: assigned.receivingAccountPublicRef,
    assignmentId: assigned.assignmentId, assignmentAssignedAt: assigned.assignmentAssignedAt,
    destinationVersion: assigned.destinationVersion, channel, currency: assigned.currency,
    displayName: assigned.displayName, accountName: assigned.accountName, providerName: assigned.providerName,
    accountIdentifierCiphertext: assigned.accountIdentifierCiphertext,
    accountIdentifierLast4: assigned.accountIdentifierLast4,
    encryptionKeyVersion: assigned.encryptionKeyVersion,
    instructions: assigned.instructions,
  });
  const publicRef = randomRef('DIR');
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO society_direct_payment_submissions
       (public_ref, obligation_id, payer_link_id, scope_id, receiving_account_id, destination_snapshot_json,
        amount_claimed_minor, currency, channel, transaction_reference, normalized_reference, status, submitted_at)
       SELECT ?, o.id, ?, o.scope_id, ?, ?, ?, o.currency, ?, ?, ?, 'pending_review', CURRENT_TIMESTAMP
       FROM society_payment_obligations o WHERE o.id=? AND o.status='open'`,
    ).bind(publicRef, obligation.payerLinkId, receivingAccountId, snapshot, amountClaimedMinor, channel, transactionReference, normalizedReference, obligation.id),
  ];
  if (previousId) statements.push(db.prepare(
    `INSERT INTO society_direct_payment_resubmissions (submission_id, previous_submission_id)
     SELECT id, ? FROM society_direct_payment_submissions WHERE public_ref=?`,
  ).bind(previousId, publicRef));
  statements.push(paymentAuditStatement(db, {
    actor, action: 'payment.direct_submission.created', scopeId: Number(obligation.scope_id),
    recordType: 'direct_payment_submission', recordId: publicRef, outcome: 'succeeded',
    after: { amountMinor: amountClaimedMinor, currency: obligation.currency, channel, receivingAccountId, resubmission: Boolean(previousId) },
  }));
  await db.batch(statements);
  const submission = await db.prepare('SELECT id FROM society_direct_payment_submissions WHERE public_ref=? LIMIT 1').bind(publicRef).first<{ id: number }>();
  if (!submission) throw new PaymentDomainError('SUBMISSION_CREATE_FAILED', 'Direct payment submission was not persisted.');
  const reviewers = await paymentReviewers(db, Number(obligation.scope_id));
  await notifyMembers(db, reviewers, 'Direct payment needs verification', `A member submitted ${amountClaimedMinor} ${obligation.currency} for ${obligation.title}. Verify the actual receiving-account record before approving.`,);
  return { id: Number(submission.id), publicRef, status: 'pending_review' };
};

export const getDirectSubmission = async (db: D1Database, actor: ResolvedPaymentActor, submissionIdValue: unknown) => {
  await assertSocietyPaymentSchemaReady(db);
  const submissionId = asId(submissionIdValue, 'Submission ID');
  const row = await db.prepare(
    `SELECT d.id, d.public_ref, d.obligation_id, d.payer_link_id, d.scope_id, d.receiving_account_id,
       d.amount_claimed_minor, d.currency, d.channel, d.transaction_reference, d.status, d.submitted_at,
       d.reviewed_by_profile_id, d.reviewed_at, d.review_reason,
       (d.evidence_object_key IS NOT NULL) AS evidence_attached, o.public_ref AS obligation_ref, r.title, r.fee_treatment
     FROM society_direct_payment_submissions d JOIN society_payment_obligations o ON o.id=d.obligation_id
     JOIN society_payment_requests r ON r.id=o.request_id WHERE d.id=? LIMIT 1`,
  ).bind(submissionId).first<any>();
  if (!row) throw new PaymentDomainError('SUBMISSION_NOT_FOUND', 'Direct payment submission was not found.');
  let isPayer = false;
  try { isPayer = await assertPayerOwnsObligation(db, actor, row.obligation_id) === Number(row.payer_link_id); } catch { isPayer = false; }
  if (!isPayer) await authorizePaymentScope(db, actor, Number(row.scope_id), 'payments.direct.review');
  const review = await db.prepare(
    `SELECT reviewer_profile_id, outcome, actual_amount_minor, currency, actual_transaction_reference, review_source, reason, reviewed_at
     FROM society_direct_payment_reviews WHERE submission_id=? LIMIT 1`,
  ).bind(submissionId).first<any>();
  return { ...row, review: review || null, evidenceAttached: Boolean(row.evidence_attached) };
};

export const listDirectPaymentReviewQueue = async (db: D1Database, actor: ResolvedPaymentActor, scopeIdValue: unknown) => {
  const scopeId = asId(scopeIdValue, 'Scope ID');
  await authorizePaymentScope(db, actor, scopeId, 'payments.direct.review');
  return rows<any>(db.prepare(
    `SELECT d.id, d.public_ref, d.obligation_id, d.payer_link_id, d.scope_id, d.receiving_account_id,
       d.amount_claimed_minor, d.currency, d.channel, d.transaction_reference, d.status, d.submitted_at,
       d.evidence_object_key IS NOT NULL AS evidence_attached, o.public_ref AS obligation_ref, r.title
     FROM society_direct_payment_submissions d JOIN society_payment_obligations o ON o.id=d.obligation_id
     JOIN society_payment_requests r ON r.id=o.request_id
     WHERE d.scope_id=? AND d.status='pending_review' ORDER BY d.submitted_at, d.id LIMIT 200`,
  ).bind(scopeId));
};

export interface ReviewDirectSubmissionInput {
  decision: unknown;
  reason?: unknown;
  actualAmountMinor?: unknown;
  actualCurrency?: unknown;
  actualTransactionReference?: unknown;
  reviewSource?: unknown;
}

export const reviewDirectSubmission = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  submissionIdValue: unknown,
  input: ReviewDirectSubmissionInput,
): Promise<{ status: 'verified' | 'rejected'; paymentId?: number }> => {
  await assertSocietyPaymentSchemaReady(db);
  const submissionId = asId(submissionIdValue, 'Submission ID');
  const decision = String(input.decision || '');
  if (decision !== 'approve' && decision !== 'reject') throw new PaymentDomainError('INVALID_REVIEW_DECISION', 'Decision must be approve or reject.');
  const reason = text(input.reason, 'Review reason', 1000, decision === 'reject');
  const submission = await db.prepare(
    `SELECT d.*, o.amount_minor AS obligation_amount_minor, o.currency AS obligation_currency,
       o.status AS obligation_status, r.status AS request_status, r.title, r.fee_treatment
     FROM society_direct_payment_submissions d JOIN society_payment_obligations o ON o.id=d.obligation_id
     JOIN society_payment_requests r ON r.id=o.request_id WHERE d.id=? LIMIT 1`,
  ).bind(submissionId).first<any>();
  if (!submission || submission.status !== 'pending_review') throw new PaymentDomainError('SUBMISSION_NOT_PENDING', 'Only a pending direct submission can be reviewed.');
  const scope = await authorizePaymentScope(db, actor, Number(submission.scope_id), 'payments.direct.review');
  const payer = await db.prepare("SELECT payer_kind, member_profile_id, student_id FROM society_payment_obligation_payers WHERE id=? LIMIT 1")
    .bind(submission.payer_link_id).first<any>();
  if (!payer) throw new PaymentDomainError('PAYER_LINK_MISSING', 'The payment submission has no valid payer identity.');
  const payerIdentityValue = payer.payer_kind === 'member'
    ? { kind: 'member' as const, memberProfileId: Number(payer.member_profile_id) }
    : { kind: 'cgm_student' as const, studentId: Number(payer.student_id) };
  if (!canReviewerVerifyDirectSubmission({ reviewer: actor, payer: payerIdentityValue, hasScopeReviewPermission: true, status: submission.status })) {
    throw new PaymentDomainError('SELF_APPROVAL_FORBIDDEN', 'A payer cannot review or approve their own direct payment submission.');
  }
  if (actor.kind !== 'member') throw new PaymentDomainError('PAYMENT_FORBIDDEN', 'Only an authorized Society member can review a direct payment submission.');
  const payerId = payer.payer_kind === 'member' ? Number(payer.member_profile_id) : Number(payer.student_id);
  const payerKind = payer.payer_kind as 'member' | 'cgm_student';
  let actualAmount: number | null = null;
  let actualReference: string | null = null;
  let actualNormalized: string | null = null;
  let actualCurrency: string | null = null;
  let reviewSource: string;
  if (decision === 'approve') {
    actualAmount = assertMinorAmount(input.actualAmountMinor, 'Verified actual amount');
    actualReference = text(input.actualTransactionReference, 'Actual transaction reference', 120, true);
    actualNormalized = normalizeReference(actualReference);
    actualCurrency = assertCurrency(input.actualCurrency);
    const submissionCurrency = assertCurrency(submission.currency);
    const obligationCurrency = assertCurrency(submission.obligation_currency);
    if (actualCurrency !== submissionCurrency || actualCurrency !== obligationCurrency) {
      throw new PaymentDomainError('CURRENCY_MISMATCH', 'Independently verified currency must match both the submission and its obligation.');
    }
    reviewSource = String(input.reviewSource || '');
    const allowedSources = submission.channel === 'bank_transfer'
      ? ['bank_statement','banking_app'] : ['mobile_money_statement','banking_app'];
    if (!allowedSources.includes(reviewSource)) throw new PaymentDomainError('INVALID_REVIEW_SOURCE', 'Select the actual bank or Mobile Money record used to verify this receipt.');
    if (actualAmount !== Number(submission.amount_claimed_minor) || actualAmount !== Number(submission.obligation_amount_minor)
      || actualCurrency !== submission.obligation_currency || actualNormalized !== submission.normalized_reference) {
      throw new PaymentDomainError('VERIFICATION_MISMATCH', 'The actual receiving-account amount and transaction reference must exactly match the full obligation and submitted reference; reject the submission if they do not.');
    }
    if (submission.obligation_status !== 'open' || submission.request_status === 'cancelled' || submission.fee_treatment !== 'society_absorbs') {
      throw new PaymentDomainError('OBLIGATION_NOT_CONFIRMABLE', 'The request or obligation is not eligible for direct-payment confirmation.');
    }
  } else {
    reviewSource = 'not_verified';
    if (input.actualAmountMinor !== undefined && input.actualAmountMinor !== null && input.actualAmountMinor !== '') actualAmount = assertMinorAmount(input.actualAmountMinor, 'Observed amount');
    if (input.actualTransactionReference) {
      actualReference = text(input.actualTransactionReference, 'Observed transaction reference', 120, true);
      actualNormalized = normalizeReference(actualReference);
      actualCurrency = submission.currency;
    }
  }

  const reviewInsert = db.prepare(
    `INSERT INTO society_direct_payment_reviews
     (submission_id, reviewer_profile_id, outcome, actual_amount_minor, currency, actual_transaction_reference,
      normalized_reference, review_source, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(submissionId, actor.memberProfileId, decision === 'approve' ? 'verified' : 'rejected', actualAmount, actualCurrency, actualReference, actualNormalized, reviewSource, reason);
  const auditBase: PaymentAuditInput = {
    actor, action: decision === 'approve' ? 'payment.direct_submission.verified' : 'payment.direct_submission.rejected',
    scopeId: Number(submission.scope_id), recordType: 'direct_payment_submission', recordId: String(submissionId),
    outcome: 'succeeded', after: { decision, reason, actualAmountMinor: actualAmount, actualCurrency, reviewSource },
  };
  const statements: D1PreparedStatement[] = [reviewInsert];
  let paymentRef: string | null = null;
  if (decision === 'approve') {
    paymentRef = randomRef('PAY');
    statements.push(db.prepare(
      `INSERT INTO society_payment_records
       (public_ref, obligation_id, payer_link_id, scope_id, direct_submission_id, amount_minor, currency,
        fee_treatment, channel, receiving_account_id, destination_snapshot_json, confirmation_source,
        confirmed_by_profile_id, status, confirmed_at)
       SELECT ?, d.obligation_id, d.payer_link_id, d.scope_id, d.id, d.amount_claimed_minor, o.currency,
        r.fee_treatment, d.channel, d.receiving_account_id, d.destination_snapshot_json, 'direct_verified',
        ?, 'pending_confirmation', NULL
       FROM society_direct_payment_submissions d JOIN society_payment_obligations o ON o.id=d.obligation_id
       JOIN society_payment_requests r ON r.id=o.request_id
       WHERE d.id=? AND d.status='pending_review' AND d.amount_claimed_minor=o.amount_minor`,
    ).bind(paymentRef, actor.memberProfileId, submissionId));
  }
  statements.push(db.prepare(
    `UPDATE society_direct_payment_submissions
     SET status=?, reviewed_by_profile_id=?, reviewed_at=CURRENT_TIMESTAMP, review_reason=?
     WHERE id=? AND status='pending_review'`,
  ).bind(decision === 'approve' ? 'verified' : 'rejected', actor.memberProfileId, reason || null, submissionId));
  if (decision === 'approve') {
    statements.push(db.prepare("UPDATE society_payment_records SET status='confirmed', confirmed_at=CURRENT_TIMESTAMP WHERE public_ref=? AND status='pending_confirmation'").bind(paymentRef));
    statements.push(db.prepare(
      `INSERT INTO society_payment_allocations (payment_id, obligation_id, amount_minor, currency, created_by_profile_id)
       SELECT p.id, p.obligation_id, p.amount_minor, p.currency, ? FROM society_payment_records p WHERE p.public_ref=? AND p.status='confirmed'`,
    ).bind(actor.memberProfileId, paymentRef));
  }
  statements.push(paymentAuditStatement(db, { ...auditBase, recordId: String(submissionId) }));
  await db.batch(statements);
  const payerLink = { kind: payerKind, id: payerId } as EligiblePayer;
  if (decision === 'approve') {
    const payment = await db.prepare('SELECT id FROM society_payment_records WHERE public_ref=? LIMIT 1').bind(paymentRef).first<{ id: number }>();
    if (!payment) throw new PaymentDomainError('PAYMENT_CONFIRMATION_FAILED', 'The canonical confirmed payment record was not created.');
    await notifyPayer(db, payerLink, 'Society payment confirmed', `${submission.amount_claimed_minor} ${submission.currency} was verified for ${submission.title}. Your receipt is available from your payment record.`, `/api/society-payments/payments/${payment.id}/receipt`);
    return { status: 'verified', paymentId: Number(payment.id) };
  }
  await notifyPayer(db, payerLink, 'Society payment needs a new submission', `Your payment submission for ${submission.title} was not verified: ${reason}. You may submit a corrected payment reference and link it to the rejected submission.`, `/api/society-payments/obligations/${submission.obligation_id}`);
  return { status: 'rejected' };
};

export const getOrCreatePayerReceipt = async (db: D1Database, actor: ResolvedPaymentActor, paymentIdValue: unknown) => {
  await assertSocietyPaymentSchemaReady(db);
  const paymentId = asId(paymentIdValue, 'Payment ID');
  const payment = await db.prepare(
    `SELECT p.id, p.public_ref, p.obligation_id, p.payer_link_id, p.scope_id, p.amount_minor, p.currency,
       p.fee_minor, p.fee_treatment, p.channel, p.receiving_account_id, p.destination_snapshot_json,
       p.status, p.confirmed_at, o.public_ref AS obligation_ref, r.title, r.description, pol.purpose_key,
       payer.payer_kind, payer.member_profile_id, payer.student_id
     FROM society_payment_records p JOIN society_payment_obligations o ON o.id=p.obligation_id
     JOIN society_payment_requests r ON r.id=o.request_id JOIN society_payment_request_policies pol ON pol.request_id=r.id
     JOIN society_payment_obligation_payers payer ON payer.id=p.payer_link_id
     WHERE p.id=? AND p.status='confirmed' LIMIT 1`,
  ).bind(paymentId).first<any>();
  if (!payment) throw new PaymentDomainError('PAYMENT_NOT_CONFIRMED', 'Receipt is available only for a confirmed canonical payment.');
  const identity = paymentActorIdentity(actor);
  const identityId = identity.kind === 'member' ? identity.memberProfileId : identity.studentId;
  const owns = payment.payer_kind === identity.kind && Number(payment.payer_kind === 'member' ? payment.member_profile_id : payment.student_id) === identityId;
  if (!owns) throw new PaymentDomainError('PAYMENT_FORBIDDEN', 'Only the payer linked to this confirmed payment may retrieve its receipt.');
  let snapshot: Record<string, unknown>;
  try { snapshot = JSON.parse(payment.destination_snapshot_json); } catch { snapshot = {}; }
  const destination = {
    channel: snapshot.channel || payment.channel,
    providerName: snapshot.providerName || null,
    displayName: snapshot.displayName || null,
    accountIdentifierLast4: snapshot.accountIdentifierLast4 || null,
  };
  const receiptSnapshot = {
    paymentRef: payment.public_ref,
    obligationRef: payment.obligation_ref,
    requestTitle: payment.title,
    purpose: payment.purpose_key,
    amountMinor: Number(payment.amount_minor),
    currency: payment.currency,
    feeMinor: payment.fee_minor === null ? null : Number(payment.fee_minor),
    feeTreatment: payment.fee_treatment,
    channel: payment.channel,
    confirmedAt: payment.confirmed_at,
    destination,
  };
  let receipt = await db.prepare('SELECT id, public_ref, snapshot_json, generated_at FROM society_payment_receipts WHERE payment_id=? LIMIT 1').bind(paymentId).first<any>();
  if (!receipt) {
    const publicRef = randomRef('RCPT');
    await db.prepare(
      `INSERT OR IGNORE INTO society_payment_receipts
       (payment_id, public_ref, snapshot_json, generated_by_kind, generated_by_member_profile_id, generated_by_student_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(paymentId, publicRef, JSON.stringify(receiptSnapshot), identity.kind, identity.kind === 'member' ? identityId : null, identity.kind === 'cgm_student' ? identityId : null).run();
    receipt = await db.prepare('SELECT id, public_ref, snapshot_json, generated_at FROM society_payment_receipts WHERE payment_id=? LIMIT 1').bind(paymentId).first<any>();
  }
  if (!receipt) throw new PaymentDomainError('RECEIPT_GENERATION_FAILED', 'Receipt could not be generated.');
  await writePaymentAudit(db, { actor, action: 'payment.receipt.viewed', scopeId: Number(payment.scope_id), recordType: 'payment_receipt', recordId: receipt.public_ref, outcome: 'succeeded' });
  let storedSnapshot: unknown;
  try { storedSnapshot = JSON.parse(receipt.snapshot_json); } catch { storedSnapshot = receiptSnapshot; }
  return { id: Number(receipt.id), publicRef: receipt.public_ref, generatedAt: receipt.generated_at, snapshot: storedSnapshot };
};

export const setPaymentRequestStatus = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  requestIdValue: unknown,
  targetStatus: unknown,
): Promise<boolean> => {
  await assertSocietyPaymentSchemaReady(db);
  const requestId = asId(requestIdValue, 'Request ID');
  const status = String(targetStatus || '');
  if (!['paused','published','closed','cancelled'].includes(status)) throw new PaymentDomainError('INVALID_REQUEST_STATUS', 'Request status must be paused, published, closed, or cancelled.');
  const request = await db.prepare('SELECT id, scope_id, status FROM society_payment_requests WHERE id=? LIMIT 1').bind(requestId).first<any>();
  if (!request) throw new PaymentDomainError('REQUEST_NOT_FOUND', 'Payment request was not found.');
  await authorizePaymentScope(db, actor, Number(request.scope_id), 'payments.request.create');
  const allowed: Record<string, string[]> = {
    draft: ['cancelled'], published: ['paused','closed','cancelled'], paused: ['published','closed','cancelled'],
  };
  if (request.status === status) return false;
  if (!allowed[request.status]?.includes(status)) throw new PaymentDomainError('INVALID_REQUEST_TRANSITION', 'Payment request status cannot move through that transition.');
  if (status === 'cancelled') {
    const pending = await db.prepare("SELECT COUNT(*) AS count FROM society_direct_payment_submissions d JOIN society_payment_obligations o ON o.id=d.obligation_id WHERE o.request_id=? AND d.status='pending_review'")
      .bind(requestId).first<{ count: number }>();
    if (Number(pending?.count || 0) > 0) throw new PaymentDomainError('REQUEST_HAS_PENDING_SUBMISSIONS', 'A request with pending external-payment submissions cannot be cancelled.');
  }
  const statements = [
    db.prepare("UPDATE society_payment_requests SET status=?, closed_at=CASE WHEN ? IN ('closed','cancelled') THEN CURRENT_TIMESTAMP ELSE closed_at END, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status=?")
      .bind(status, status, requestId, request.status),
    ...(status === 'closed' || status === 'cancelled'
      ? [db.prepare(`UPDATE society_payment_obligations SET status='closed', updated_at=CURRENT_TIMESTAMP
          WHERE request_id=? AND status='open' AND NOT EXISTS (
            SELECT 1 FROM society_direct_payment_submissions d WHERE d.obligation_id=society_payment_obligations.id AND d.status='pending_review'
          )`).bind(requestId)] : []),
    paymentAuditStatement(db, { actor, action: 'payment.request.status_changed', scopeId: Number(request.scope_id), recordType: 'payment_request', recordId: String(requestId), outcome: 'succeeded', before: { status: request.status }, after: { status } }),
  ];
  await db.batch(statements);
  return true;
};

export const assertRequestScopeAccess = async (db: D1Database, actor: ResolvedPaymentActor, requestIdValue: unknown, permission: 'payments.request.create' | 'payments.scope.collections.view') => {
  const requestId = asId(requestIdValue, 'Request ID');
  const row = await db.prepare('SELECT id, scope_id FROM society_payment_requests WHERE id=? LIMIT 1').bind(requestId).first<{ id: number; scope_id: number }>();
  if (!row) throw new PaymentDomainError('REQUEST_NOT_FOUND', 'Payment request was not found.');
  const scope = await authorizePaymentScope(db, actor, Number(row.scope_id), permission);
  return { requestId: Number(row.id), scope };
};

export const listScopePaymentRequests = async (db: D1Database, actor: ResolvedPaymentActor, scopeIdValue: unknown) => {
  const scopeId = asId(scopeIdValue, 'Scope ID');
  await authorizePaymentScope(db, actor, scopeId, 'payments.scope.collections.view');
  return rows<any>(db.prepare(
    `SELECT r.id,r.public_ref,r.scope_id,r.title,r.description,r.currency,r.default_amount_minor,
       r.fee_treatment,r.status,r.due_at,r.created_at,p.purpose_key,p.purpose_description,
       p.approved_channels_json,(SELECT COUNT(*) FROM society_payment_obligations o WHERE o.request_id=r.id) AS obligation_count
     FROM society_payment_requests r JOIN society_payment_request_policies p ON p.request_id=r.id
     WHERE r.scope_id=? ORDER BY r.created_at DESC LIMIT 100`,
  ).bind(scopeId));
};

export const listScopeDirectSubmissions = async (db: D1Database, actor: ResolvedPaymentActor, scopeIdValue: unknown) => {
  const scopeId = asId(scopeIdValue, 'Scope ID');
  await authorizePaymentScope(db, actor, scopeId, 'payments.direct.review');
  return rows<any>(db.prepare(
    `SELECT d.id,d.public_ref,d.obligation_id,d.scope_id,d.amount_claimed_minor,d.currency,d.channel,
       d.transaction_reference,d.status,d.submitted_at,d.reviewed_at,d.review_reason,
       d.evidence_object_key IS NOT NULL AS evidence_attached,o.public_ref AS obligation_ref,r.title
     FROM society_direct_payment_submissions d JOIN society_payment_obligations o ON o.id=d.obligation_id
     JOIN society_payment_requests r ON r.id=o.request_id WHERE d.scope_id=?
     ORDER BY d.submitted_at DESC LIMIT 200`,
  ).bind(scopeId));
};
