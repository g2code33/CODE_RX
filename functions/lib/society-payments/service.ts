import type { Context } from 'hono';
import type { Env } from '../../env';
import {
  memberFromRequest,
  studentFromRequest,
  STUDENT_SESSION_HEADER,
} from '../cgm/service';
import {
  SOCIETY_PAYMENT_REQUIRED_INDEXES,
  SOCIETY_PAYMENT_REQUIRED_TABLES,
  SOCIETY_PAYMENT_SCHEMA_VERSION,
} from './schema';
import {
  normalizeSqliteTriggerDefinition,
  SOCIETY_PAYMENT_REQUIRED_TRIGGERS,
  SOCIETY_PAYMENT_TRIGGER_DEFINITIONS,
} from './triggers';
import {
  assertValidScopeDescriptor,
  canApproveRefund,
  canReviewDirectSubmission,
  PaymentDomainError,
  payerIdentity,
  type PaymentActor,
  type SocietyScopeDescriptor,
} from '../../../shared/society-payments/domain';

export type PaymentPermissionKey =
  | 'payments.request.create'
  | 'payments.scope.collections.view'
  | 'payments.direct.review'
  | 'payments.receiving_account.select'
  | 'payments.receiving_account.manage'
  | 'payments.reports.view'
  | 'payments.refund.request'
  | 'payments.refund.approve'
  | 'payments.records.own.view'
  | 'payments.receipt.evidence.view';

export type GrantablePaymentPermission = Extract<PaymentPermissionKey,
  | 'payments.request.create'
  | 'payments.scope.collections.view'
  | 'payments.direct.review'
  | 'payments.receiving_account.select'
  | 'payments.reports.view'
  | 'payments.refund.request'
  | 'payments.receipt.evidence.view'>;

export type ResolvedPaymentActor =
  | {
      kind: 'member';
      memberProfileId: number;
      userId: number;
      displayName: string;
      isPhantom: boolean;
      active: true;
    }
  | {
      kind: 'cgm_student';
      studentId: number;
      displayName: string;
      isPhantom: false;
      active: true;
    };

export interface PaymentScopeRow {
  id: number;
  scope_kind: SocietyScopeDescriptor['kind'];
  class_id: number | null;
  activity_id: number | null;
  group_id: number | null;
  source_class_id: number | null;
  scope_entity_id: number | null;
  status: 'active' | 'suspended' | 'archived';
}

export class PaymentSchemaNotReadyError extends Error {
  readonly code = 'PAYMENT_SCHEMA_NOT_READY';

  constructor(message = 'Society payment services are temporarily unavailable.') {
    super(message);
    this.name = 'PaymentSchemaNotReadyError';
  }
}

export class PaymentAuthorizationError extends Error {
  readonly code = 'PAYMENT_FORBIDDEN';

  constructor(message = 'You are not authorized for this Society payment operation.') {
    super(message);
    this.name = 'PaymentAuthorizationError';
  }
}

export class PaymentIdempotencyConflictError extends Error {
  readonly code = 'PAYMENT_IDEMPOTENCY_CONFLICT';

  constructor(message = 'This idempotency key was already used for a different request.') {
    super(message);
    this.name = 'PaymentIdempotencyConflictError';
  }
}

const asRows = async <T>(statement: D1PreparedStatement): Promise<T[]> => {
  const result = await statement.all<T>();
  return result.results || [];
};

const asId = (value: unknown, label: string): number => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new PaymentDomainError('INVALID_ID', `${label} must be a positive integer.`);
  return id;
};

const hasAll = (actual: Set<string>, required: readonly string[]) => required.every((name) => actual.has(name));

/**
 * Payment-specific readiness is stricter than the generic platform schema boot:
 * a partial/missing payment schema is an error for payment paths, never a reason
 * to fall through and guess that a table, index, or invariant exists.
 */
export const assertSocietyPaymentSchemaReady = async (db: D1Database): Promise<void> => {
  try {
    const tables = await asRows<{ name: string }>(db.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${SOCIETY_PAYMENT_REQUIRED_TABLES.map(() => '?').join(',')})`,
    ).bind(...SOCIETY_PAYMENT_REQUIRED_TABLES));
    const indexes = await asRows<{ name: string }>(db.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (${SOCIETY_PAYMENT_REQUIRED_INDEXES.map(() => '?').join(',')})`,
    ).bind(...SOCIETY_PAYMENT_REQUIRED_INDEXES));
    const triggers = await asRows<{ name: string; sql: string | null }>(db.prepare(
      `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (${SOCIETY_PAYMENT_REQUIRED_TRIGGERS.map(() => '?').join(',')})`,
    ).bind(...SOCIETY_PAYMENT_REQUIRED_TRIGGERS));
    const installedTriggerDefinitions = new Map(triggers.map((trigger) => [trigger.name, trigger.sql]));
    const triggerDefinitionsAreCurrent = SOCIETY_PAYMENT_REQUIRED_TRIGGERS.every((name) => {
      const expected = SOCIETY_PAYMENT_TRIGGER_DEFINITIONS.get(name);
      return Boolean(expected) && normalizeSqliteTriggerDefinition(installedTriggerDefinitions.get(name))
        === normalizeSqliteTriggerDefinition(expected);
    });
    const version = await db.prepare(
      'SELECT version FROM society_payment_schema_version WHERE id = 1',
    ).first<{ version: number }>();
    if (!hasAll(new Set(tables.map((row) => row.name)), SOCIETY_PAYMENT_REQUIRED_TABLES)
      || !hasAll(new Set(indexes.map((row) => row.name)), SOCIETY_PAYMENT_REQUIRED_INDEXES)
      || !hasAll(new Set(triggers.map((row) => row.name)), SOCIETY_PAYMENT_REQUIRED_TRIGGERS)
      || !triggerDefinitionsAreCurrent
      || Number(version?.version) !== SOCIETY_PAYMENT_SCHEMA_VERSION) {
      throw new PaymentSchemaNotReadyError();
    }
  } catch (error) {
    if (error instanceof PaymentSchemaNotReadyError) throw error;
    throw new PaymentSchemaNotReadyError();
  }
};

/** Resolve the existing session; reject ambiguous dual-auth requests. */
export const resolvePaymentActor = async (
  c: Context<{ Bindings: Env }>,
): Promise<ResolvedPaymentActor | null> => {
  const authorizationHeader = String(c.req.header('Authorization') || '').trim();
  const hasStudentSession = Boolean(String(c.req.header(STUDENT_SESSION_HEADER) || '').trim());
  if (authorizationHeader && hasStudentSession) return null;

  if (authorizationHeader) {
    if (!/^Bearer\s+\S+$/i.test(authorizationHeader)) return null;
    const member = await memberFromRequest(c);
    if (!member || member.memberStatus !== 'active' || !Number.isSafeInteger(member.profileId) || Number(member.profileId) <= 0) return null;
    return {
      kind: 'member',
      memberProfileId: Number(member.profileId),
      userId: Number(member.userId),
      displayName: String(member.name || 'Member'),
      isPhantom: Boolean(member.isPhantom),
      active: true,
    };
  }

  if (!hasStudentSession) return null;
  const student = await studentFromRequest(c);
  if (!student || student.status !== 'active') return null;
  return {
    kind: 'cgm_student',
    studentId: Number(student.id),
    displayName: String(student.full_name || 'CGM student'),
    isPhantom: false,
    active: true,
  };
};

export const paymentActorIdentity = (actor: ResolvedPaymentActor): PaymentActor => actor.kind === 'member'
  ? { kind: 'member', memberProfileId: actor.memberProfileId }
  : { kind: 'cgm_student', studentId: actor.studentId };

export function assertPhantom(actor: ResolvedPaymentActor): asserts actor is Extract<ResolvedPaymentActor, { kind: 'member' }> {
  if (actor.kind !== 'member' || !actor.active || !actor.isPhantom) throw new PaymentAuthorizationError('PHANTOM authority is required.');
}

export const authorizeReceivingAccountManagement = async (db: D1Database, actor: ResolvedPaymentActor): Promise<void> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
};
export const authorizeRefundApproval = async (db: D1Database, actor: ResolvedPaymentActor): Promise<void> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
};

export const getPaymentScope = async (db: D1Database, scopeIdValue: unknown): Promise<PaymentScopeRow | null> => {
  const scopeId = asId(scopeIdValue, 'Scope ID');
  const rows = await asRows<PaymentScopeRow>(db.prepare(
    `SELECT id, scope_kind, class_id, activity_id, group_id, source_class_id, scope_entity_id, status
     FROM society_payment_scopes WHERE id = ? LIMIT 1`,
  ).bind(scopeId));
  return rows[0] || null;
};

const isGrantablePermission = (permission: PaymentPermissionKey): permission is GrantablePaymentPermission =>
  permission !== 'payments.receiving_account.manage'
  && permission !== 'payments.refund.approve'
  && permission !== 'payments.records.own.view';

/** The canonical resource resolver is PHANTOM-only; grants are created only against validated scopes. */
export const ensurePaymentScope = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  descriptor: SocietyScopeDescriptor,
): Promise<number> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  assertValidScopeDescriptor(descriptor);

  let values: Array<number | string | null>;
  let lookupSql: string;
  let lookupValues: Array<number | string>;
  switch (descriptor.kind) {
    case 'society':
      values = ['society', null, null, null, null, null, actor.memberProfileId];
      lookupSql = "scope_kind = 'society'";
      lookupValues = [];
      break;
    case 'class': {
      const classId = asId(descriptor.classId, 'Class ID');
      const owner = await db.prepare('SELECT id FROM cgm_classes WHERE id = ? AND status = \'active\' LIMIT 1').bind(classId).first<{ id: number }>();
      if (!owner) throw new PaymentDomainError('SCOPE_OWNER_NOT_ACTIVE', 'The class is not an active canonical payment owner.');
      values = ['class', classId, null, null, null, null, actor.memberProfileId];
      lookupSql = "scope_kind = 'class' AND class_id = ?";
      lookupValues = [classId];
      break;
    }
    case 'group':
    case 'activity_group': {
      const groupId = asId(descriptor.groupId, 'Group ID');
      const owner = await db.prepare(
        `SELECT g.id AS group_id, g.activity_id, a.class_id, g.status AS group_status, a.status AS activity_status, c.status AS class_status
         FROM cgm_groups g JOIN cgm_activities a ON a.id = g.activity_id JOIN cgm_classes c ON c.id = a.class_id
         WHERE g.id = ? LIMIT 1`,
      ).bind(groupId).first<{ group_id: number; activity_id: number; class_id: number; group_status: string; activity_status: string; class_status: string }>();
      if (!owner || owner.group_status !== 'active' || owner.activity_status === 'archived' || owner.class_status !== 'active') {
        throw new PaymentDomainError('SCOPE_OWNER_NOT_ACTIVE', 'The group, parent activity, or source class is unavailable as a new financial scope.');
      }
      if ((descriptor.activityId !== undefined && Number(descriptor.activityId) !== Number(owner.activity_id))
        || (descriptor.sourceClassId !== undefined && Number(descriptor.sourceClassId) !== Number(owner.class_id))) {
        throw new PaymentDomainError('SCOPE_RELATION_MISMATCH', 'The supplied group, activity, and source class do not match canonical CGM records.');
      }
      const kind = descriptor.kind;
      values = [kind, null, Number(owner.activity_id), groupId, Number(owner.class_id), null, actor.memberProfileId];
      lookupSql = 'scope_kind = ? AND activity_id = ? AND group_id = ? AND source_class_id = ?';
      lookupValues = [kind, Number(owner.activity_id), groupId, Number(owner.class_id)];
      break;
    }
    case 'event':
    case 'society_service': {
      const entityId = asId(descriptor.scopeEntityId, 'Scope entity ID');
      const entity = await db.prepare(
        'SELECT id FROM society_payment_scope_entities WHERE id = ? AND entity_kind = ? AND status = \'active\' LIMIT 1',
      ).bind(entityId, descriptor.kind).first<{ id: number }>();
      if (!entity) throw new PaymentDomainError('SCOPE_OWNER_NOT_ACTIVE', 'The PHANTOM-approved event/service owner is unavailable.');
      values = [descriptor.kind, null, null, null, null, entityId, actor.memberProfileId];
      lookupSql = 'scope_kind = ? AND scope_entity_id = ?';
      lookupValues = [descriptor.kind, entityId];
      break;
    }
  }

  const existing = await db.prepare(
    `SELECT id FROM society_payment_scopes WHERE ${lookupSql} LIMIT 1`,
  ).bind(...lookupValues).first<{ id: number }>();
  if (existing) return Number(existing.id);

  const inserted = await db.prepare(
    `INSERT OR IGNORE INTO society_payment_scopes
     (scope_kind, class_id, activity_id, group_id, source_class_id, scope_entity_id, created_by_profile_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(...values).run();
  const row = await db.prepare(
    `SELECT id FROM society_payment_scopes WHERE ${lookupSql} LIMIT 1`,
  ).bind(...lookupValues).first<{ id: number }>();
  if (!row) throw new PaymentDomainError('SCOPE_CREATE_FAILED', 'The canonical payment scope could not be created.');
  if (Number(inserted.meta?.changes || 0) > 0) {
    try {
      await writePaymentAudit(db, {
        actor,
        action: 'payment.scope.created',
        scopeId: Number(row.id),
        recordType: 'payment_scope',
        recordId: String(row.id),
        outcome: 'succeeded',
        after: { kind: descriptor.kind },
      });
    } catch (error) {
      await db.prepare("UPDATE society_payment_scopes SET status = 'suspended', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'")
        .bind(Number(row.id)).run();
      throw error;
    }
  }
  return Number(row.id);
};

export const createPaymentScopeEntity = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  input: { kind: 'event' | 'society_service'; publicRef: string; name: string },
): Promise<number> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  const publicRef = String(input.publicRef || '').trim();
  const name = String(input.name || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/.test(publicRef) || !name || name.length > 180) {
    throw new PaymentDomainError('INVALID_SCOPE_ENTITY', 'Scope entity reference or name is invalid.');
  }
  const result = await db.prepare(
    `INSERT INTO society_payment_scope_entities (entity_kind, public_ref, name, created_by_profile_id)
     VALUES (?, ?, ?, ?)`,
  ).bind(input.kind, publicRef, name, actor.memberProfileId).run();
  const id = Number(result.meta?.last_row_id);
  try {
    await writePaymentAudit(db, {
      actor,
      action: 'payment.scope_entity.created',
      recordType: input.kind,
      recordId: String(id),
      outcome: 'succeeded',
      after: { publicRef, name },
    });
  } catch (error) {
    await db.prepare("UPDATE society_payment_scope_entities SET status = 'archived', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'")
      .bind(id).run();
    throw error;
  }
  return id;
};

export const registerPaymentScopeParticipant = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  input: { scopeEntityId: unknown; kind: unknown; participantId: unknown; basis: unknown },
): Promise<{ id: number }> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  const entityId = asId(input.scopeEntityId, 'Scope entity ID');
  const participantId = asId(input.participantId, 'Participant ID');
  const kind = String(input.kind || '');
  if (kind !== 'member' && kind !== 'cgm_student') throw new PaymentDomainError('INVALID_PARTICIPANT_KIND', 'Participant kind must be member or cgm_student.');
  const basis = String(input.basis || '').trim();
  if (basis.length < 5 || basis.length > 1000) throw new PaymentDomainError('INVALID_REGISTRATION_BASIS', 'Provide a registration or eligibility basis between 5 and 1000 characters.');
  const ownerScope = await db.prepare(`SELECT scope.id FROM society_payment_scope_entities entity
    JOIN society_payment_scopes scope ON scope.scope_entity_id = entity.id AND scope.scope_kind = entity.entity_kind
    WHERE entity.id = ? AND entity.status = 'active' AND scope.status = 'active' LIMIT 1`)
    .bind(entityId).first<{ id: number }>();
  if (!ownerScope) throw new PaymentDomainError('SCOPE_OWNER_NOT_ACTIVE', 'An active event/service payment scope is required before registering participants.');
  const registrationRef = `SPR-${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`;
  // The AFTER INSERT trigger writes the central audit row in this same SQLite
  // transaction, including for trusted application paths that issue direct SQL.
  await db.batch([db.prepare(`INSERT INTO society_payment_scope_participants
    (registration_ref, scope_entity_id, participant_kind, member_profile_id, student_id, registration_basis, added_by_profile_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(registrationRef, entityId, kind, kind === 'member' ? participantId : null,
      kind === 'cgm_student' ? participantId : null, basis, actor.memberProfileId)]);
  const row = await db.prepare('SELECT id FROM society_payment_scope_participants WHERE registration_ref = ? LIMIT 1')
    .bind(registrationRef).first<{ id: number }>();
  if (!row) throw new PaymentDomainError('PARTICIPANT_REGISTRATION_FAILED', 'Participant registration was not persisted.');
  return { id: Number(row.id) };
};

export const deactivatePaymentScopeParticipant = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  participantRowIdValue: unknown,
  reasonValue: unknown,
): Promise<boolean> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  const participantRowId = asId(participantRowIdValue, 'Participant registration ID');
  const reason = String(reasonValue || '').trim();
  if (reason.length < 5 || reason.length > 1000) throw new PaymentDomainError('INVALID_REASON', 'Provide a removal reason between 5 and 1000 characters.');
  const before = await db.prepare(`SELECT participant.registration_ref, participant.scope_entity_id,
      participant.participant_kind, participant.member_profile_id, participant.student_id,
      participant.registration_basis, scope.id AS scope_id
    FROM society_payment_scope_participants participant
    LEFT JOIN society_payment_scopes scope ON scope.scope_entity_id = participant.scope_entity_id
    WHERE participant.id = ? AND participant.status = 'active' LIMIT 1`).bind(participantRowId).first<any>();
  if (!before) return false;
  // The AFTER UPDATE trigger records deactivation in society_payment_audit;
  // trigger failure aborts the row transition in this same transaction.
  await db.batch([db.prepare(`UPDATE society_payment_scope_participants SET status = 'inactive', removed_by_profile_id = ?,
    removed_at = CURRENT_TIMESTAMP, removal_reason = ? WHERE id = ?`)
    .bind(actor.memberProfileId, reason, participantRowId)]);
  return true;
};

export const authorizePaymentScope = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  scopeIdValue: unknown,
  permission: PaymentPermissionKey,
): Promise<PaymentScopeRow> => {
  await assertSocietyPaymentSchemaReady(db);
  if (!actor.active) throw new PaymentAuthorizationError('An active authenticated identity is required.');
  const scope = await getPaymentScope(db, scopeIdValue);
  if (!scope) throw new PaymentAuthorizationError('The financial scope is unavailable.');
  if (actor.kind === 'member' && actor.isPhantom) return scope;
  if (scope.status !== 'active') throw new PaymentAuthorizationError('The financial scope is unavailable.');
  if (actor.kind !== 'member' || !isGrantablePermission(permission)
    || !['class', 'group', 'activity_group'].includes(scope.scope_kind)) {
    throw new PaymentAuthorizationError();
  }
  const grant = await db.prepare(
    `SELECT id FROM society_payment_permissions
     WHERE member_profile_id = ? AND scope_id = ? AND permission_key = ? AND status = 'active'
     LIMIT 1`,
  ).bind(actor.memberProfileId, scope.id, permission).first<{ id: number }>();
  if (!grant) throw new PaymentAuthorizationError();
  return scope;
};

export const grantPaymentPermission = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  input: { memberProfileId: number; scopeId: number; permission: GrantablePaymentPermission; reason?: string },
): Promise<{ id: number; created: boolean }> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  const memberProfileId = asId(input.memberProfileId, 'Member profile ID');
  const scopeId = asId(input.scopeId, 'Scope ID');
  const permission = input.permission;
  if (!isGrantablePermission(permission)) throw new PaymentDomainError('PERMISSION_NOT_GRANTABLE', 'This permission is PHANTOM-only or payer-owned and cannot be delegated.');
  const target = await db.prepare("SELECT id FROM member_profiles WHERE id = ? AND status = 'active' LIMIT 1").bind(memberProfileId).first<{ id: number }>();
  const scope = await db.prepare("SELECT id, scope_kind FROM society_payment_scopes WHERE id = ? AND status = 'active' LIMIT 1").bind(scopeId).first<{ id: number; scope_kind: SocietyScopeDescriptor['kind'] }>();
  if (!target || !scope) throw new PaymentDomainError('PERMISSION_TARGET_INACTIVE', 'The target member or scope is unavailable.');
  if (!['class', 'group', 'activity_group'].includes(scope.scope_kind)) {
    throw new PaymentDomainError('PERMISSION_SCOPE_NOT_DELEGABLE', 'Delegated financial permissions are limited to explicit class/group scopes.');
  }

  const result = await db.prepare(
    `INSERT OR IGNORE INTO society_payment_permissions
     (member_profile_id, scope_id, permission_key, granted_by_profile_id, reason)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(memberProfileId, scopeId, permission, actor.memberProfileId, String(input.reason || '').slice(0, 1000) || null).run();
  const grant = await db.prepare(
    `SELECT id FROM society_payment_permissions
     WHERE member_profile_id = ? AND scope_id = ? AND permission_key = ? AND status = 'active' LIMIT 1`,
  ).bind(memberProfileId, scopeId, permission).first<{ id: number }>();
  if (!grant) throw new PaymentDomainError('PERMISSION_GRANT_FAILED', 'The financial permission grant could not be recorded.');
  const created = Number(result.meta?.changes || 0) > 0;
  if (created) {
    try {
      await writePaymentAudit(db, {
        actor,
        action: 'payment.permission.granted',
        scopeId,
        recordType: 'payment_permission',
        recordId: String(grant.id),
        outcome: 'succeeded',
        after: { memberProfileId, permission },
      });
    } catch (error) {
      await db.prepare("UPDATE society_payment_permissions SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP, revoked_by_profile_id = ? WHERE id = ? AND status = 'active'")
        .bind(actor.memberProfileId, grant.id).run();
      throw error;
    }
  }
  return { id: Number(grant.id), created };
};

export const revokePaymentPermission = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  grantIdValue: unknown,
  reason = '',
): Promise<boolean> => {
  await assertSocietyPaymentSchemaReady(db);
  assertPhantom(actor);
  const grantId = asId(grantIdValue, 'Permission ID');
  const before = await db.prepare(
    "SELECT id, member_profile_id, scope_id, permission_key FROM society_payment_permissions WHERE id = ? AND status = 'active' LIMIT 1",
  ).bind(grantId).first<{ id: number; member_profile_id: number; scope_id: number; permission_key: GrantablePaymentPermission }>();
  if (!before) return false;
  const result = await db.prepare(
    `UPDATE society_payment_permissions SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP,
       revoked_by_profile_id = ?, reason = COALESCE(?, reason)
     WHERE id = ? AND status = 'active'`,
  ).bind(actor.memberProfileId, String(reason || '').slice(0, 1000) || null, grantId).run();
  if (Number(result.meta?.changes || 0) === 0) return false;
  try {
    await writePaymentAudit(db, {
      actor,
      action: 'payment.permission.revoked',
      scopeId: Number(before.scope_id),
      recordType: 'payment_permission',
      recordId: String(grantId),
      outcome: 'succeeded',
      before: { memberProfileId: Number(before.member_profile_id), permission: before.permission_key },
      after: { status: 'revoked', reason: String(reason || '').slice(0, 1000) },
    });
  } catch (error) {
    await db.prepare("UPDATE society_payment_permissions SET status = 'active', revoked_at = NULL, revoked_by_profile_id = NULL WHERE id = ? AND status = 'revoked'")
      .bind(grantId).run();
    throw error;
  }
  return true;
};

export const assertPayerOwnsObligation = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  obligationIdValue: unknown,
): Promise<number> => {
  await assertSocietyPaymentSchemaReady(db);
  const obligationId = asId(obligationIdValue, 'Obligation ID');
  const identity = payerIdentity(paymentActorIdentity(actor));
  const row = identity.kind === 'member'
    ? await db.prepare(
      `SELECT p.id FROM society_payment_obligation_payers p
       JOIN society_payment_obligations o ON o.id = p.obligation_id
       WHERE p.obligation_id = ? AND p.payer_kind = 'member' AND p.member_profile_id = ? LIMIT 1`,
    ).bind(obligationId, identity.id).first<{ id: number }>()
    : await db.prepare(
      `SELECT p.id FROM society_payment_obligation_payers p
       JOIN society_payment_obligations o ON o.id = p.obligation_id
       WHERE p.obligation_id = ? AND p.payer_kind = 'cgm_student' AND p.student_id = ? LIMIT 1`,
    ).bind(obligationId, identity.id).first<{ id: number }>();
  if (!row) throw new PaymentAuthorizationError('This obligation does not belong to the authenticated payer.');
  return Number(row.id);
};

export const hasAssignedReceivingAccount = async (
  db: D1Database,
  input: { scopeId: number; receivingAccountId: number; channel: 'mobile_money' | 'bank_transfer'; currency: string },
): Promise<boolean> => {
  await assertSocietyPaymentSchemaReady(db);
  const currency = String(input.currency || '');
  const row = await db.prepare(
    `SELECT 1 AS allowed
     FROM society_scope_receiving_accounts sa
     JOIN society_receiving_accounts ra ON ra.id = sa.receiving_account_id
     JOIN society_payment_scopes s ON s.id = sa.scope_id
     WHERE sa.scope_id = ? AND sa.receiving_account_id = ?
       AND sa.status = 'active' AND ra.status = 'active' AND s.status = 'active'
       AND ra.channel = ? AND ra.currency = ? LIMIT 1`,
  ).bind(asId(input.scopeId, 'Scope ID'), asId(input.receivingAccountId, 'Receiving account ID'), input.channel, currency).first<{ allowed: number }>();
  return Boolean(row);
};

export const assignReceivingAccountToScope = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  input: { scopeId: number; receivingAccountId: number },
): Promise<{ id: number; created: boolean }> => {
  await authorizeReceivingAccountManagement(db, actor);
  assertPhantom(actor);
  const scopeId = asId(input.scopeId, 'Scope ID');
  const accountId = asId(input.receivingAccountId, 'Receiving account ID');
  const scope = await db.prepare("SELECT id FROM society_payment_scopes WHERE id = ? AND status = 'active' LIMIT 1")
    .bind(scopeId).first<{ id: number }>();
  const account = await db.prepare("SELECT id FROM society_receiving_accounts WHERE id = ? AND status = 'active' LIMIT 1")
    .bind(accountId).first<{ id: number }>();
  if (!scope || !account) throw new PaymentDomainError('ACCOUNT_ASSIGNMENT_TARGET_INACTIVE', 'The scope or official receiving account is unavailable.');
  const existing = await db.prepare(
    "SELECT id FROM society_scope_receiving_accounts WHERE scope_id = ? AND receiving_account_id = ? AND status = 'active' LIMIT 1",
  ).bind(scopeId, accountId).first<{ id: number }>();
  if (existing) return { id: Number(existing.id), created: false };
  const assignmentRef = `SRA-${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`;
  // Assignment audit is emitted by an AFTER INSERT trigger in the same
  // SQLite transaction, including for direct SQL writes through the trusted DB.
  await db.batch([db.prepare(`INSERT INTO society_scope_receiving_accounts
    (assignment_ref, scope_id, receiving_account_id, assigned_by_profile_id)
    VALUES (?, ?, ?, ?)`)
    .bind(assignmentRef, scopeId, accountId, actor.memberProfileId)]);
  const row = await db.prepare(
    'SELECT id FROM society_scope_receiving_accounts WHERE assignment_ref = ? LIMIT 1',
  ).bind(assignmentRef).first<{ id: number }>();
  if (!row) throw new PaymentDomainError('ACCOUNT_ASSIGNMENT_FAILED', 'The receiving account could not be assigned to the scope.');
  return { id: Number(row.id), created: true };
};

export const revokeReceivingAccountFromScope = async (
  db: D1Database,
  actor: ResolvedPaymentActor,
  assignmentIdValue: unknown,
  reason = '',
): Promise<boolean> => {
  await authorizeReceivingAccountManagement(db, actor);
  assertPhantom(actor);
  const assignmentId = asId(assignmentIdValue, 'Assignment ID');
  const before = await db.prepare(
    "SELECT id, assignment_ref, scope_id, receiving_account_id FROM society_scope_receiving_accounts WHERE id = ? AND status = 'active' LIMIT 1",
  ).bind(assignmentId).first<{ id: number; assignment_ref: string | null; scope_id: number; receiving_account_id: number }>();
  if (!before) return false;
  // The AFTER UPDATE trigger records the revocation atomically with this
  // state transition. The application-provided reason is retained on the API
  // surface, while the DB audit captures the durable transition identity.
  const revocationReason = String(reason || '').trim().slice(0, 1000);
  await db.batch([db.prepare(`UPDATE society_scope_receiving_accounts SET status = 'revoked', revoked_by_profile_id = ?,
    revoked_at = CURRENT_TIMESTAMP, revocation_reason = ? WHERE id = ?`)
    .bind(actor.memberProfileId, revocationReason, assignmentId)]);
  return true;
};

export const canReviewerVerifyDirectSubmission = (input: {
  reviewer: ResolvedPaymentActor;
  payer: PaymentActor;
  hasScopeReviewPermission: boolean;
  status: 'pending_review' | 'verified' | 'rejected' | 'withdrawn';
}): boolean => canReviewDirectSubmission({
  reviewer: paymentActorIdentity(input.reviewer),
  payer: input.payer,
  reviewerIsActive: input.reviewer.active,
  reviewerIsPhantom: input.reviewer.kind === 'member' && input.reviewer.isPhantom,
  hasScopeReviewPermission: input.hasScopeReviewPermission,
  submissionStatus: input.status,
});

export const canActorApproveRefund = (actor: ResolvedPaymentActor, status: 'pending_phantom_approval' | 'approved_pending_execution' | 'submitted' | 'confirmed' | 'rejected' | 'failed') =>
  canApproveRefund({
    approver: paymentActorIdentity(actor),
    approverIsActive: actor.active,
    approverIsPhantom: actor.kind === 'member' && actor.isPhantom,
    refundStatus: status,
  });

export interface PaymentAuditInput {
  actor: ResolvedPaymentActor | null;
  action: string;
  scopeId?: number | null;
  recordType: string;
  recordId?: string | null;
  outcome: 'allowed' | 'denied' | 'succeeded' | 'failed';
  reasonCode?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  correlationId?: string | null;
  recoveryClaimToken?: string | null;
  recoveryClaimGeneration?: number | null;
}

const redactAuditValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.slice(0, 100).map(redactAuditValue);
  if (!value || typeof value !== 'object') return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    if (/(secret|token|password|credential|authorization|ciphertext|evidence|receipt|payload|raw|account.?number|account.?identifier)/i.test(key)) continue;
    output[key] = redactAuditValue(child);
  }
  return output;
};

const safeAuditJson = (value: Record<string, unknown> | null | undefined): string | null => {
  if (!value) return null;
  const text = JSON.stringify(redactAuditValue(value));
  if (text.length > 20_000) throw new PaymentDomainError('AUDIT_CONTEXT_TOO_LARGE', 'Financial audit context exceeds the allowed size.');
  return text;
};

export const paymentAuditStatement = (db: D1Database, input: PaymentAuditInput): D1PreparedStatement => {
  const actor = input.actor;
  const actorKind = actor?.kind || 'system';
  const memberProfileId = actor?.kind === 'member' ? actor.memberProfileId : null;
  const studentId = actor?.kind === 'cgm_student' ? actor.studentId : null;
  return db.prepare(
    `INSERT INTO society_payment_audit
     (actor_kind, actor_member_profile_id, actor_student_id, action, scope_id, record_type, record_id, outcome, reason_code, before_json, after_json, correlation_id, recovery_claim_token, recovery_claim_generation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    actorKind,
    memberProfileId,
    studentId,
    String(input.action).slice(0, 120),
    input.scopeId ?? null,
    String(input.recordType).slice(0, 80),
    input.recordId === null || input.recordId === undefined ? null : String(input.recordId).slice(0, 120),
    input.outcome,
    String(input.reasonCode || '').slice(0, 120) || null,
    safeAuditJson(input.before),
    safeAuditJson(input.after),
    String(input.correlationId || '').slice(0, 160) || null,
    input.recoveryClaimToken ?? null,
    input.recoveryClaimGeneration ?? null,
  );
};

/** Audit writes intentionally propagate errors so callers cannot claim success without the audit row. */
export const writePaymentAudit = async (db: D1Database, input: PaymentAuditInput): Promise<void> => {
  await paymentAuditStatement(db, input).run();
};

const canonicalize = (value: unknown, seen = new Set<object>()): unknown => {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value as object)) throw new PaymentDomainError('INVALID_IDEMPOTENCY_BODY', 'Idempotent request data must be acyclic JSON.');
  seen.add(value as object);
  let result: unknown;
  if (Array.isArray(value)) result = value.map((item) => canonicalize(item, seen));
  else {
    result = Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, canonicalize((value as Record<string, unknown>)[key], seen)]));
  }
  seen.delete(value as object);
  return result;
};

const sha256Hex = async (value: string): Promise<string> => {
  const bytes = new TextEncoder().encode(value);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

export type IdempotencyState =
  | { state: 'new'; id: number }
  | { state: 'pending'; id: number }
  | { state: 'completed' | 'failed'; id: number; response: unknown };

export const beginPaymentIdempotency = async (db: D1Database, input: {
  actor: ResolvedPaymentActor;
  operation: string;
  idempotencyKey: string;
  request: unknown;
  scopeId?: number | null;
}): Promise<IdempotencyState> => {
  await assertSocietyPaymentSchemaReady(db);
  const key = String(input.idempotencyKey || '');
  const operation = String(input.operation || '').trim();
  if (key.length < 16 || key.length > 200 || !operation || operation.length > 120) {
    throw new PaymentDomainError('INVALID_IDEMPOTENCY_KEY', 'A 16–200 character idempotency key and a valid operation are required.');
  }
  const identity = payerIdentity(paymentActorIdentity(input.actor));
  const keyHash = await sha256Hex(`${identity.kind}:${identity.id}:${operation}:${key}`);
  const canonicalRequest = canonicalize({ scopeId: input.scopeId ?? null, request: input.request });
  const requestJson = JSON.stringify(canonicalRequest);
  if (typeof requestJson !== 'string') throw new PaymentDomainError('INVALID_IDEMPOTENCY_BODY', 'Idempotent request data must be JSON serializable.');
  const requestHash = await sha256Hex(requestJson);
  const memberId = identity.kind === 'member' ? identity.id : null;
  const studentId = identity.kind === 'cgm_student' ? identity.id : null;
  const inserted = await db.prepare(
    `INSERT OR IGNORE INTO society_payment_idempotency
     (actor_kind, actor_member_profile_id, actor_student_id, operation, scope_id, idempotency_key_hash, request_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(identity.kind, memberId, studentId, operation, input.scopeId ?? null, keyHash, requestHash).run();
  const row = identity.kind === 'member'
    ? await db.prepare(
      `SELECT id, request_hash, status, response_json FROM society_payment_idempotency
       WHERE actor_kind = 'member' AND actor_member_profile_id = ? AND operation = ? AND idempotency_key_hash = ? LIMIT 1`,
    ).bind(identity.id, operation, keyHash).first<{ id: number; request_hash: string; status: 'pending' | 'completed' | 'failed'; response_json: string | null }>()
    : await db.prepare(
      `SELECT id, request_hash, status, response_json FROM society_payment_idempotency
       WHERE actor_kind = 'cgm_student' AND actor_student_id = ? AND operation = ? AND idempotency_key_hash = ? LIMIT 1`,
    ).bind(identity.id, operation, keyHash).first<{ id: number; request_hash: string; status: 'pending' | 'completed' | 'failed'; response_json: string | null }>();
  if (!row) throw new PaymentDomainError('IDEMPOTENCY_PERSISTENCE_FAILED', 'The idempotency record could not be persisted.');
  if (row.request_hash !== requestHash) throw new PaymentIdempotencyConflictError();
  if (row.status === 'pending') {
    // Exactly the invocation that inserted the row owns execution. Retries
    // seeing the pending row must not repeat the financial effect. A stranded
    // pending key is an explicit reconciliation case, not permission to retry.
    return Number(inserted.meta?.changes || 0) > 0
      ? { state: 'new', id: Number(row.id) }
      : { state: 'pending', id: Number(row.id) };
  }
  let response: unknown = null;
  try { response = row.response_json ? JSON.parse(row.response_json) : null; } catch { response = null; }
  return { state: row.status, id: Number(row.id), response };
};

const serializeStoredResponse = (response: unknown): string => {
  const json = JSON.stringify(redactAuditValue(response));
  if (typeof json !== 'string' || json.length > 10_000) throw new PaymentDomainError('IDEMPOTENCY_RESPONSE_TOO_LARGE', 'The stored idempotency response must be JSON serializable and within the allowed size.');
  return json;
};

export const completePaymentIdempotency = async (
  db: D1Database,
  idValue: unknown,
  response: unknown,
): Promise<void> => {
  await assertSocietyPaymentSchemaReady(db);
  const id = asId(idValue, 'Idempotency record ID');
  const json = serializeStoredResponse(response);
  const result = await db.prepare(
    `UPDATE society_payment_idempotency SET status = 'completed', response_json = ?, completed_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status = 'pending'`,
  ).bind(json, id).run();
  if (Number(result.meta?.changes || 0) === 0) {
    const row = await db.prepare('SELECT status, response_json FROM society_payment_idempotency WHERE id = ? LIMIT 1')
      .bind(id).first<{ status: string; response_json: string | null }>();
    if (row?.status !== 'completed' || row.response_json !== json) {
      throw new PaymentDomainError('IDEMPOTENCY_TRANSITION_CONFLICT', 'The idempotency record is no longer pending.');
    }
  }
};

export const failPaymentIdempotency = async (
  db: D1Database,
  idValue: unknown,
  safeFailure: unknown,
): Promise<void> => {
  await assertSocietyPaymentSchemaReady(db);
  const id = asId(idValue, 'Idempotency record ID');
  const json = serializeStoredResponse(safeFailure);
  const result = await db.prepare(
    `UPDATE society_payment_idempotency SET status = 'failed', response_json = ?, completed_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status = 'pending'`,
  ).bind(json, id).run();
  if (Number(result.meta?.changes || 0) === 0) {
    const row = await db.prepare('SELECT status, response_json FROM society_payment_idempotency WHERE id = ? LIMIT 1')
      .bind(id).first<{ status: string; response_json: string | null }>();
    if (row?.status !== 'failed' || row.response_json !== json) {
      throw new PaymentDomainError('IDEMPOTENCY_TRANSITION_CONFLICT', 'The idempotency record is no longer pending.');
    }
  }
};
