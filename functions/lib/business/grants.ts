/**
 * Phase 7 — staff grants, roles and the audit trail.
 *
 * The single rule this module exists to hold: **`business_staff_grants` is the only
 * authority.** Roles are a convenience that writes grants; they are never consulted
 * at request time. `hasBusinessCapability` in `isolate.ts` reads grants, and it is the
 * only thing that does. So:
 *
 *   · granting a role writes grant rows, and records which role produced them
 *   · revoking a role revokes the grants it produced, in the same operation
 *   · a grant made by hand is indistinguishable from one a role produced — because
 *     they are the same row — which is exactly what makes one source of truth possible
 *
 * Revocation is a timestamp, never a DELETE. The repository already works this way
 * (`revoked_at`, `revoked_by`), and it matters: "she could edit prices between March
 * and June" is a question that needs the rows to still be there.
 */
import { audit } from '../vault';
import type { Actor } from '../vault';
import {
  SYSTEM_ROLES,
  findRole,
  sanitiseCapabilities,
  type BusinessCapability,
  type RoleDefinition,
} from '../../../shared/business/administration';
import { BUSINESS_UNIT_ID, BUSINESS_CAPABILITIES } from './isolate';

const newId = (prefix: string) =>
  `${prefix}_${Array.from({ length: 20 }, () => Math.floor(Math.random() * 36).toString(36)).join('')}`;

/** A grant as the admin UI needs it. */
export interface GrantRow {
  userId: number;
  unitId: string;
  capability: BusinessCapability;
  grantedAt: string;
  grantedBy: number | null;
  revokedAt: string | null;
}

/** Every grant that applies to a set of users, including revoked history. */
export const listGrants = async (
  db: D1Database,
  options: { userId?: number; unitId?: string } = {},
): Promise<GrantRow[]> => {
  const unitId = options.unitId || BUSINESS_UNIT_ID;
  const rows = options.userId === undefined
    ? await db.prepare(
      `SELECT user_id, unit_id, capability, granted_at, granted_by, revoked_at
         FROM business_staff_grants WHERE unit_id = ? ORDER BY user_id, capability`,
    ).bind(unitId).all<any>()
    : await db.prepare(
      `SELECT user_id, unit_id, capability, granted_at, granted_by, revoked_at
         FROM business_staff_grants WHERE unit_id = ? AND user_id = ? ORDER BY capability`,
    ).bind(unitId, options.userId).all<any>();

  return (rows.results || []).map((row: any) => ({
    userId: Number(row.user_id),
    unitId: row.unit_id,
    capability: row.capability as BusinessCapability,
    grantedAt: row.granted_at,
    grantedBy: row.granted_by === null ? null : Number(row.granted_by),
    revokedAt: row.revoked_at,
  }));
};

/**
 * Grant one capability.
 *
 * Idempotent by design: granting something already held reactivates the existing row
 * rather than inserting a duplicate, and re-granting a revoked capability clears the
 * revocation instead of adding a second row. A table with two live rows for one
 * (user, capability) would make "is this person allowed?" depend on row order.
 */
export const grantCapability = async (
  db: D1Database,
  options: {
    userId: number;
    capability: BusinessCapability;
    actor: Actor | null;
    unitId?: string;
  },
): Promise<{ granted: boolean; capability: BusinessCapability }> => {
  const unitId = options.unitId || BUSINESS_UNIT_ID;
  const existing = await db.prepare(
    `SELECT id, revoked_at FROM business_staff_grants
      WHERE user_id = ? AND unit_id = ? AND capability = ? LIMIT 1`,
  ).bind(options.userId, unitId, options.capability).first<any>();

  if (existing) {
    if (existing.revoked_at === null) return { granted: false, capability: options.capability };
    await db.prepare(
      `UPDATE business_staff_grants SET revoked_at = NULL, revoked_by = NULL, granted_by = ?, granted_at = ?
        WHERE id = ?`,
    ).bind(options.actor?.userId ?? null, new Date().toISOString(), existing.id).run();
    return { granted: true, capability: options.capability };
  }

  await db.prepare(
    `INSERT INTO business_staff_grants (id, user_id, unit_id, capability, granted_by, granted_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(
    newId('bsg'), options.userId, unitId, options.capability,
    options.actor?.userId ?? null, new Date().toISOString(),
  ).run();
  return { granted: true, capability: options.capability };
};

/** Revoke one capability. A timestamp, never a delete. */
export const revokeCapability = async (
  db: D1Database,
  options: {
    userId: number;
    capability: BusinessCapability;
    actor: Actor | null;
    unitId?: string;
    reason?: string | null;
  },
): Promise<{ revoked: boolean }> => {
  const unitId = options.unitId || BUSINESS_UNIT_ID;
  const result = await db.prepare(
    `UPDATE business_staff_grants
        SET revoked_at = ?, revoked_by = ?
      WHERE user_id = ? AND unit_id = ? AND capability = ? AND revoked_at IS NULL`,
  ).bind(
    new Date().toISOString(), options.actor?.userId ?? null,
    options.userId, unitId, options.capability,
  ).run();

  const revoked = Number(result?.meta?.changes || 0) > 0;
  if (revoked) {
    await audit(db, options.actor, 'business.grant.revoke', 'business_staff_grant', options.userId, {
      capability: options.capability,
      unitId,
      reason: options.reason || null,
    });
  }
  return { revoked };
};

/**
 * Replace a user's capability set with a role's.
 *
 * Used when a role is (re)applied. It grants what the role names and revokes nothing
 * else — a person may hold a role and a single extra grant, and re-applying the role
 * must not silently take the extra away.
 */
export const applyRole = async (
  db: D1Database,
  options: { userId: number; roleKey: string; actor: Actor | null; unitId?: string },
): Promise<{ applied: BusinessCapability[]; role: RoleDefinition | null }> => {
  const role = findRole(options.roleKey);
  if (!role) return { applied: [], role: null };
  const unitId = options.unitId || BUSINESS_UNIT_ID;

  const applied: BusinessCapability[] = [];
  for (const capability of role.capabilities) {
    const result = await grantCapability(db, { userId: options.userId, capability, actor: options.actor, unitId });
    if (result.granted) applied.push(capability);
  }

  const existing = await db.prepare(
    `SELECT id, revoked_at FROM business_role_assignments
      WHERE user_id = ? AND unit_id = ? AND role_key = ? LIMIT 1`,
  ).bind(options.userId, unitId, role.key).first<any>();

  if (existing) {
    await db.prepare(
      `UPDATE business_role_assignments
          SET revoked_at = NULL, assigned_by_user_id = ?, assigned_at = ?
        WHERE id = ?`,
    ).bind(options.actor?.userId ?? null, new Date().toISOString(), existing.id).run();
  } else {
    await db.prepare(
      `INSERT INTO business_role_assignments (id, user_id, unit_id, role_key, assigned_by_user_id, assigned_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      newId('bra'), options.userId, unitId, role.key,
      options.actor?.userId ?? null, new Date().toISOString(),
    ).run();
  }

  await audit(db, options.actor, 'business.role.apply', 'business_role_assignment', options.userId, {
    roleKey: role.key, roleName: role.name, capabilityCount: role.capabilities.length, unitId,
  });
  return { applied, role };
};

/**
 * Remove a role and the grants it produced.
 *
 * The revoke list is the role's current capability bundle intersected with what the
 * user actually holds. A capability the user also holds *outside* the role is still
 * revoked, which is deliberate: "revoke Sales Manager" should leave the person without
 * Sales Manager's powers, and the UI says so before it happens.
 */
export const revokeRole = async (
  db: D1Database,
  options: { userId: number; roleKey: string; actor: Actor | null; unitId?: string },
): Promise<{ revoked: BusinessCapability[] }> => {
  const role = findRole(options.roleKey);
  if (!role) return { revoked: [] };
  const unitId = options.unitId || BUSINESS_UNIT_ID;

  const revoked: BusinessCapability[] = [];
  for (const capability of role.capabilities) {
    const result = await revokeCapability(db, {
      userId: options.userId, capability, actor: options.actor, unitId,
      reason: `Role ${role.key} removed`,
    });
    if (result.revoked) revoked.push(capability);
  }

  await db.prepare(
    `UPDATE business_role_assignments SET revoked_at = ?
      WHERE user_id = ? AND unit_id = ? AND role_key = ? AND revoked_at IS NULL`,
  ).bind(new Date().toISOString(), options.userId, unitId, role.key).run();

  await audit(db, options.actor, 'business.role.revoke', 'business_role_assignment', options.userId, {
    roleKey: role.key, revokedCapabilities: revoked, unitId,
  });
  return { revoked };
};

/** The roles a user currently holds, for the admin UI. */
export const listRoleAssignments = async (
  db: D1Database,
  unitId = BUSINESS_UNIT_ID,
): Promise<Array<{ userId: number; roleKey: string; assignedAt: string; revokedAt: string | null }>> => {
  const rows = await db.prepare(
    `SELECT user_id, role_key, assigned_at, revoked_at FROM business_role_assignments
      WHERE unit_id = ? ORDER BY user_id, role_key`,
  ).bind(unitId).all<any>();
  return (rows.results || []).map((row: any) => ({
    userId: Number(row.user_id),
    roleKey: row.role_key,
    assignedAt: row.assigned_at,
    revokedAt: row.revoked_at,
  }));
};

/**
 * Seed the system roles into `business_roles`.
 *
 * Idempotent, and it updates the description and capability bundle of an existing row
 * rather than skipping it — otherwise a corrected role definition would never reach a
 * database that had already been seeded once.
 *
 * A custom role (`is_system = 0`) is never touched here.
 */
export const seedSystemRoles = async (
  db: D1Database,
  /**
   * Which module to seed.
   *
   * Phase 8 added this parameter because roles are scoped per unit, and a module created
   * after the first boot would otherwise have **no roles at all** — staff assignment would
   * fail with "no role named sales_staff in this module" on every new module. The default
   * keeps every Phase 4-7 caller working unchanged.
   */
  unitId: string = BUSINESS_UNIT_ID,
): Promise<number> => {
  let written = 0;
  for (const role of SYSTEM_ROLES) {
    const existing = await db.prepare(
      `SELECT id FROM business_roles WHERE unit_id = ? AND key = ? LIMIT 1`,
    ).bind(unitId, role.key).first<{ id: string }>();

    if (existing) {
      await db.prepare(
        `UPDATE business_roles
            SET name = ?, description = ?, capabilities_json = ?, is_system = 1,
                sort_order = ?, updated_at = ?
          WHERE id = ?`,
      ).bind(
        role.name, role.description, JSON.stringify(role.capabilities),
        role.sortOrder, new Date().toISOString(), existing.id,
      ).run();
    } else {
      await db.prepare(
        `INSERT INTO business_roles
           (id, unit_id, key, name, description, capabilities_json, is_system, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      ).bind(
        newId('brol'), unitId, role.key, role.name, role.description,
        JSON.stringify(role.capabilities), role.sortOrder,
      ).run();
    }
    written += 1;
  }
  return written;
};

/**
 * The roles list for the admin UI: the seeded system roles merged with any custom
 * roles an administrator has created.
 */
export const listRoles = async (
  db: D1Database,
  unitId: string = BUSINESS_UNIT_ID,
): Promise<Array<RoleDefinition & { custom: boolean }>> => {
  const rows = await db.prepare(
    `SELECT key, name, description, capabilities_json, is_system, sort_order
       FROM business_roles WHERE unit_id = ? ORDER BY sort_order, name`,
  ).bind(unitId).all<any>();

  const stored = (rows.results || []).map((row: any) => {
    const { accepted } = sanitiseCapabilities(
      (() => { try { return JSON.parse(row.capabilities_json || '[]'); } catch { return []; } })(),
    );
    return {
      key: row.key as string,
      name: row.name as string,
      description: (row.description || '') as string,
      capabilities: accepted,
      isSystem: Number(row.is_system) === 1,
      sortOrder: Number(row.sort_order ?? 100),
      custom: Number(row.is_system) !== 1,
    };
  });

  // The stored rows are authoritative, but a system role added to the code after this
  // database was seeded would be missing. Merge so a deploy can introduce a role.
  const missing = SYSTEM_ROLES
    .filter((role) => !stored.some((row) => row.key === role.key))
    .map((role) => ({ ...role, custom: false }));

  return [...stored, ...missing].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
};

/* ------------------------------------------------------------------------- */
/* Change log                                                                 */
/* ------------------------------------------------------------------------- */

/**
 * Record a before/after pair.
 *
 * Separate from `audit()` on purpose: `audit_logs` is the platform-wide ledger and
 * must stay a short, uniform list of "who did what to which thing". A diff is a
 * different shape and belongs beside the entity, where the detail panel can read it
 * without loading the whole audit history.
 *
 * Never throws: a failure to record a diff must not roll back the change it describes,
 * which would turn an observability problem into an outage. The failure is logged.
 */
export const recordChange = async (
  db: D1Database,
  options: {
    entityType: string;
    entityId: string;
    entityLabel?: string | null;
    action: string;
    before?: unknown;
    after?: unknown;
    actor: Actor | null;
    capability?: string | null;
  },
): Promise<void> => {
  try {
    await db.prepare(
      `INSERT INTO business_change_log
         (id, entity_type, entity_id, entity_label, action, before_json, after_json,
          actor_user_id, actor_label, capability)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      newId('bcl'), options.entityType, options.entityId, options.entityLabel ?? null,
      options.action,
      options.before === undefined ? null : JSON.stringify(options.before),
      options.after === undefined ? null : JSON.stringify(options.after),
      options.actor?.userId ?? null,
      options.actor?.name || options.actor?.email || null,
      options.capability ?? null,
    ).run();
  } catch (error: any) {
    console.error('[code-rx] business change log write failed:', error?.message || error);
  }
};

/**
 * Read the change log for one entity, newest first.
 *
 * Internal notes and staff comments are not in here, and neither are customer contact
 * details — a diff of a product's price does not need to carry anybody's data with it.
 */
export const readChangeLog = async (
  db: D1Database,
  options: { entityType?: string; entityId?: string; limit?: number } = {},
): Promise<any[]> => {
  const limit = Math.min(200, Math.max(1, Number(options.limit || 50)));
  const where: string[] = [];
  const binds: unknown[] = [];
  if (options.entityType) { where.push('entity_type = ?'); binds.push(options.entityType); }
  if (options.entityId) { where.push('entity_id = ?'); binds.push(options.entityId); }

  const rows = await db.prepare(
    `SELECT entity_type, entity_id, entity_label, action, before_json, after_json,
            actor_label, capability, created_at
       FROM business_change_log
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY created_at DESC LIMIT ?`,
  ).bind(...binds, limit).all<any>();

  return (rows.results || []).map((row: any) => ({
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityLabel: row.entity_label,
    action: row.action,
    before: (() => { try { return row.before_json ? JSON.parse(row.before_json) : null; } catch { return null; } })(),
    after: (() => { try { return row.after_json ? JSON.parse(row.after_json) : null; } catch { return null; } })(),
    actorLabel: row.actor_label,
    capability: row.capability,
    createdAt: row.created_at,
  }));
};

/**
 * Guard: the vocabulary in `shared/` and the one the server enforces must be the same
 * list. Exported as a value so a test can assert it rather than a reviewer noticing.
 */
export const CAPABILITY_DRIFT = (): { shared: string[]; server: string[]; drifted: string[] } => {
  const shared = [...SYSTEM_ROLES.flatMap((role) => role.capabilities)].sort();
  const sharedUnique = [...new Set(shared)];
  const server = [...BUSINESS_CAPABILITIES].sort();
  const drifted = [
    ...sharedUnique.filter((c) => !server.includes(c as BusinessCapability)),
    ...server.filter((c) => !sharedUnique.includes(c)),
  ];
  return { shared: sharedUnique, server, drifted };
};
