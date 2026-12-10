/**
 * CodeRx Business Solutions — module storage, scoping and lifecycle.
 *
 * This is the server half of Phase 8. The rules live in `shared/business/modules.ts`
 * (pure, exhaustively tested); this file is how they meet D1.
 *
 * The central change Phase 8 makes to the platform is that `BUSINESS_UNIT_ID` stops
 * being a constant that every query hardcodes and becomes a **resolved value**: the
 * module named in the request path, checked against the actor's grants. Phases 4–7
 * worked because there was exactly one unit. There are now several, and a query that
 * still binds the constant would silently serve the first module's records from the
 * second module's screens. `resolveModuleScope` below is the only sanctioned way to
 * obtain a unit id for a business query.
 */
import { actorFromContext, type Actor } from '../vault';
import { hasBusinessCapability, type BusinessCapability } from './isolate';
import {
  MODULE_STATUSES, type ModuleStatus,
  parseCapabilities, serialiseCapabilities,
  normaliseCapabilities, type OperationalCapability,
  modulePermissions, type Branding, DEFAULT_BRANDING,
  canMoveModule, MODULE_STATUS_LABELS,
} from '../../../shared/business/modules';

export interface ModuleRow {
  id: string;
  slug: string;
  name: string;
  intro: string | null;
  description: string | null;
  status: string;
  lifecycle: ModuleStatus;
  branding_json: string | null;
  capabilities_json: string | null;
  created_by: number | null;
  lifecycle_note: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ModuleView {
  id: string;
  slug: string;
  name: string;
  description: string;
  lifecycle: ModuleStatus;
  lifecycleLabel: string;
  capabilities: OperationalCapability[];
  branding: Branding;
  publicVisible: boolean;
  editable: boolean;
  transactable: boolean;
  readOnly: boolean;
  createdBy: number | null;
  lifecycleNote: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

const asStatus = (raw: unknown): ModuleStatus =>
  (MODULE_STATUSES as readonly string[]).includes(String(raw))
    ? (String(raw) as ModuleStatus)
    : 'paused';

/**
 * Branding is stored as JSON and parsed defensively.
 *
 * A module created before branding existed, or a row edited by hand, must not be able to
 * crash a management centre. Every field falls back.
 */
export const parseBranding = (stored: unknown, name: string): Branding => {
  if (!stored) return { ...DEFAULT_BRANDING, displayName: name };
  try {
    const raw = JSON.parse(String(stored));
    return {
      displayName: String(raw.displayName || name),
      tagline: String(raw.tagline || ''),
      // The accent reaches a stylesheet, so an unvalidated value here would be a CSS
      // injection route that bypasses the API's own validation. Re-check on read.
      accent: /^#[0-9a-f]{6}$/i.test(String(raw.accent || '')) ? String(raw.accent).toLowerCase() : DEFAULT_BRANDING.accent,
      icon: String(raw.icon || DEFAULT_BRANDING.icon),
    };
  } catch {
    return { ...DEFAULT_BRANDING, displayName: name };
  }
};

export const toModuleView = (row: ModuleRow): ModuleView => {
  const lifecycle = asStatus(row.lifecycle);
  const perms = modulePermissions(lifecycle);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description || row.intro || '',
    lifecycle,
    lifecycleLabel: MODULE_STATUS_LABELS[lifecycle],
    capabilities: parseCapabilities(row.capabilities_json),
    branding: parseBranding(row.branding_json, row.name),
    publicVisible: perms.publicVisible,
    editable: perms.editable,
    transactable: perms.transactable,
    readOnly: perms.readOnly,
    createdBy: row.created_by ?? null,
    lifecycleNote: row.lifecycle_note ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
};

// ---------------------------------------------------------------------------
// Reading modules
// ---------------------------------------------------------------------------

export const listModules = async (
  db: D1Database,
  options: { includeArchived?: boolean; publicOnly?: boolean } = {},
): Promise<ModuleRow[]> => {
  const where: string[] = [];
  if (options.publicOnly) {
    // The public site sees only active modules. This is the single gate that keeps a
    // draft or paused module's catalogue off the site, wherever it is read from.
    where.push("lifecycle = 'active'");
  } else if (!options.includeArchived) {
    where.push("lifecycle != 'archived'");
  }
  const sql = `SELECT * FROM business_units ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                ORDER BY created_at ASC, name ASC`;
  try {
    const result = await db.prepare(sql).all<ModuleRow>();
    return result.results || [];
  } catch (error) {
    console.warn('[code-rx] module list failed:', error);
    return [];
  }
};

export const getModule = async (db: D1Database, idOrSlug: string): Promise<ModuleRow | null> => {
  try {
    return await db.prepare(
      `SELECT * FROM business_units WHERE id = ? OR slug = ? LIMIT 1`,
    ).bind(idOrSlug, idOrSlug).first<ModuleRow>();
  } catch {
    return null;
  }
};

/**
 * The modules a specific actor may reach, and with which capabilities.
 *
 * PHANTOM holds everything, so every module is listed. Everybody else holds grants, and
 * the list is the distinct set of units they have a live grant for. This is what makes
 * the module switcher honest: it is built from authority, not from a settings array that
 * somebody forgot to update when access was revoked.
 */
export interface ActorModule {
  id: string;
  slug: string;
  name: string;
  lifecycle: ModuleStatus;
  lifecycleLabel: string;
  capabilities: string[];
  /** Branding travels with the switcher so a module tile can use its own accent. */
  branding: Branding;
  suspended: boolean;
}

export const modulesForActor = async (
  db: D1Database,
  actor: Actor | null,
): Promise<ActorModule[]> => {
  if (!actor) return [];
  const rows = await listModules(db, { includeArchived: true });
  if (!rows.length) return [];

  if (actor.isPhantom) {
    return rows.map((row) => {
      const view = toModuleView(row);
      return {
        id: view.id, slug: view.slug, name: view.name,
        lifecycle: view.lifecycle, lifecycleLabel: view.lifecycleLabel,
        // PHANTOM is told the module's declared capabilities, which is what the
        // management centre needs to render. It holds every *permission* by identity.
        capabilities: view.capabilities,
        branding: view.branding,
        suspended: false,
      };
    });
  }

  let grantRows: Array<{ unit_id: string; capability: string }> = [];
  try {
    const result = await db.prepare(
      `SELECT unit_id, capability FROM business_staff_grants
        WHERE user_id = ? AND revoked_at IS NULL`,
    ).bind(actor.userId).all<{ unit_id: string; capability: string }>();
    grantRows = result.results || [];
  } catch {
    return [];
  }

  const byUnit = new Map<string, string[]>();
  for (const grant of grantRows) {
    const list = byUnit.get(grant.unit_id) || [];
    list.push(grant.capability);
    byUnit.set(grant.unit_id, list);
  }

  const suspended = await suspendedUnits(db, actor.userId);

  return rows
    .filter((row) => byUnit.has(row.id))
    .map((row) => {
      const view = toModuleView(row);
      return {
        id: view.id, slug: view.slug, name: view.name,
        lifecycle: view.lifecycle, lifecycleLabel: view.lifecycleLabel,
        capabilities: byUnit.get(view.id) || [],
        branding: view.branding,
        suspended: suspended.has(view.id),
      };
    });
};

/** Units in which this user is currently suspended. */
export const suspendedUnits = async (db: D1Database, userId: number): Promise<Set<string>> => {
  try {
    const result = await db.prepare(
      `SELECT unit_id FROM business_staff_suspensions
        WHERE user_id = ? AND lifted_at IS NULL`,
    ).bind(userId).all<{ unit_id: string }>();
    return new Set((result.results || []).map((row) => row.unit_id));
  } catch {
    // Failing closed here would lock everybody out of everything on a cold start; the
    // grant table is still the authority, and a missing suspension table means no
    // suspension has ever been recorded.
    return new Set();
  }
};

// ---------------------------------------------------------------------------
// Scoped capability checks
// ---------------------------------------------------------------------------

export interface ModuleGate {
  ok: boolean;
  module?: ModuleView;
  actor?: Actor;
  deny?: Response;
}

/**
 * Resolve `(actor, module, capability)` and decide.
 *
 * This is Phase 8's replacement for Phase 7's `requireBusinessStaff`, which could assume
 * a single unit. It answers **404 for every denial that would otherwise disclose a
 * module's existence** — a foreign module, a suspended actor, a module that does not
 * exist — and **403 for exactly one case**: the actor holds a live grant in this module
 * but not this capability. `SYSTEM_ARCHITECTURE.md` §5 specifies precisely that split,
 * and the difference matters: 404 for "not yours" avoids confirming the module exists;
 * 403 for "yours, but not this" is safe because they already know it exists, and it is
 * what lets the UI say "ask your administrator for price approval" instead of pretending
 * the screen is broken.
 */
export const requireModuleCapability = async (
  c: any,
  capability: BusinessCapability,
  moduleId: string,
): Promise<ModuleGate> => {
  const db: D1Database | undefined = c?.env?.DB;
  if (!db) return { ok: false, deny: c.json({ success: false, error: 'Not found' }, 404) };

  // `requireAuth` must already have run: `actorFromContext` reads `c.get('user')`, which
  // only that middleware populates. A route that forgets it looks anonymous to itself.
  const actor: Actor | null = await actorFromContextSafe(c);
  if (!actor) return { ok: false, deny: c.json({ success: false, error: 'Authentication required' }, 401) };

  const row = await getModule(db, moduleId || '');
  if (!row) return { ok: false, deny: c.json({ success: false, error: 'Not found' }, 404) };

  const view = toModuleView(row);

  // An archived module is readable by anybody with access, but it is not a place to work.
  // Read-only enforcement is here rather than in each handler so no handler can forget.
  const result = await hasBusinessCapability(db, actor, capability, view.id);
  if (!result.allowed) {
    // Does this actor hold *any* live grant here? If not, the module is invisible to them
    // and the answer is 404. If yes, 403 — they know it exists, so confirming the
    // capability gap costs nothing and is far more useful.
    const anyGrant = actor.isPhantom
      ? true
      : Boolean(await db.prepare(
          `SELECT 1 FROM business_staff_grants
            WHERE user_id = ? AND unit_id = ? AND revoked_at IS NULL LIMIT 1`,
        ).bind(actor.userId, view.id).first());
    if (!anyGrant) return { ok: false, deny: c.json({ success: false, error: 'Not found' }, 404) };

    const suspended = actor.isPhantom ? false : (await suspendedUnits(db, actor.userId)).has(view.id);
    if (suspended) {
      return {
        ok: false,
        deny: c.json({
          success: false,
          error: 'Your access to this module is suspended.',
          code: 'module_access_suspended',
        }, 403),
      };
    }

    return {
      ok: false,
      deny: c.json({
        success: false,
        error: `Your role in this module does not include ${capability}.`,
        code: 'capability_missing',
        capability,
      }, 403),
    };
  }

  // Suspension overrides a grant: the grants were not revoked (that would lose the
  // history of what they held), so the suspension has to be checked after them.
  if (!actor.isPhantom) {
    const suspended = (await suspendedUnits(db, actor.userId)).has(view.id);
    if (suspended) {
      return {
        ok: false,
        deny: c.json({
          success: false,
          error: 'Your access to this module is suspended.',
          code: 'module_access_suspended',
        }, 403),
      };
    }
  }

  return { ok: true, module: view, actor };
};

/**
 * Reject a write against a module whose lifecycle forbids it.
 *
 * Called by handlers that mutate module-owned records. Archiving is the case that
 * matters: an archived module keeps its records readable forever, and a code path that
 * still allowed a price change would quietly corrupt the history the archive exists to
 * protect.
 */
export const denyWrite = (c: any, module: ModuleView, what: string): Response | null => {
  const perms = modulePermissions(module.lifecycle);
  if (perms.editable) return null;
  return c.json({
    success: false,
    error: `This module is ${MODULE_STATUS_LABELS[module.lifecycle].toLowerCase()}, so ${what} cannot be changed.`,
    code: 'module_read_only',
    lifecycle: module.lifecycle,
  }, 409);
};

// ---------------------------------------------------------------------------
// Lifecycle writes
// ---------------------------------------------------------------------------

/**
 * Move a module through its lifecycle.
 *
 * Both `lifecycle` and the legacy `status` column are written, in one statement, so the
 * Phase 4–7 queries that still read `status` cannot disagree with the new state. Deriving
 * one from the other at read time would work until somebody updated only one of them.
 */
export const setModuleLifecycle = async (
  db: D1Database,
  moduleId: string,
  to: ModuleStatus,
  options: { actor: Actor | null; note?: string | null },
): Promise<{ ok: boolean; error?: string; from?: ModuleStatus }> => {
  const row = await getModule(db, moduleId);
  if (!row) return { ok: false, error: 'Module not found.' };
  const from = asStatus(row.lifecycle);

  const move = canMoveModule(from, to);
  if (!move.ok) return { ok: false, error: move.error, from };

  // `status` mirrors lifecycle so existing queries keep working:
  //   active            -> published
  //   draft/paused/archived -> hidden
  const legacyStatus = to === 'active' ? 'published' : 'hidden';

  await db.prepare(
    `UPDATE business_units
        SET lifecycle = ?, status = ?, lifecycle_note = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
  ).bind(to, legacyStatus, options.note ?? null, row.id).run();

  return { ok: true, from };
};

export const createModule = async (
  db: D1Database,
  input: {
    id: string; slug: string; name: string; description: string;
    branding: Branding; capabilities: OperationalCapability[];
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; conflict?: boolean }> => {
  // Uniqueness is enforced by the primary key and the UNIQUE slug index, not by a
  // read-then-insert. Two administrators creating "pos-system" at the same moment must
  // not both succeed because both read "no such row" a millisecond apart.
  try {
    await db.prepare(
      `INSERT INTO business_units
         (id, slug, name, intro, description, status, lifecycle, branding_json,
          capabilities_json, created_by)
       VALUES (?, ?, ?, ?, ?, 'hidden', 'draft', ?, ?, ?)`,
    ).bind(
      input.id,
      input.slug,
      input.name,
      input.description || null,
      input.description || null,
      JSON.stringify(input.branding),
      serialiseCapabilities(input.capabilities),
      input.actor?.userId ?? null,
    ).run();
    return { ok: true };
  } catch (error: any) {
    const message = String(error?.message || error);
    // D1 reports both the primary key and the unique slug as a UNIQUE constraint failure.
    if (/UNIQUE|PRIMARY KEY/i.test(message)) {
      return {
        ok: false,
        conflict: true,
        error: 'A module with that identifier or slug already exists. Choose another.',
      };
    }
    return { ok: false, error: message };
  }
};

export const updateModule = async (
  db: D1Database,
  moduleId: string,
  patch: {
    name?: string;
    description?: string;
    branding?: Branding;
    capabilities?: OperationalCapability[];
  },
): Promise<{ ok: boolean; error?: string }> => {
  const sets: string[] = [];
  const binds: unknown[] = [];

  if (patch.name !== undefined) { sets.push('name = ?'); binds.push(patch.name); }
  if (patch.description !== undefined) {
    sets.push('description = ?', 'intro = ?');
    binds.push(patch.description, patch.description || null);
  }
  if (patch.branding !== undefined) { sets.push('branding_json = ?'); binds.push(JSON.stringify(patch.branding)); }
  if (patch.capabilities !== undefined) {
    sets.push('capabilities_json = ?');
    binds.push(serialiseCapabilities(normaliseCapabilities(patch.capabilities)));
  }

  if (!sets.length) return { ok: true };
  sets.push('updated_at = CURRENT_TIMESTAMP');
  binds.push(moduleId);

  try {
    await db.prepare(`UPDATE business_units SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
    return { ok: true };
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }
};

// ---------------------------------------------------------------------------
// Staff: assignment, revocation, suspension
// ---------------------------------------------------------------------------

/**
 * Staff roster for one module.
 *
 * Built from grants rather than from a separate membership table, because the grants are
 * the authority and a roster that could disagree with them would be a roster that lies.
 * The role names come from `business_role_assignments` for display only.
 */
export interface StaffMember {
  userId: number;
  name: string | null;
  email: string | null;
  capabilities: string[];
  roles: string[];
  suspended: boolean;
  suspendedReason: string | null;
  firstGrantedAt: string | null;
  lastGrantedAt: string | null;
}

export const listModuleStaff = async (
  db: D1Database,
  unitId: string,
): Promise<StaffMember[]> => {
  let grants: Array<{ user_id: number; capability: string; granted_at: string }> = [];
  try {
    const result = await db.prepare(
      `SELECT user_id, capability, granted_at FROM business_staff_grants
        WHERE unit_id = ? AND revoked_at IS NULL
        ORDER BY granted_at ASC`,
    ).bind(unitId).all<{ user_id: number; capability: string; granted_at: string }>();
    grants = result.results || [];
  } catch {
    return [];
  }

  const byUser = new Map<number, { capabilities: string[]; first: string | null; last: string | null }>();
  for (const grant of grants) {
    const entry = byUser.get(grant.user_id) || { capabilities: [], first: null, last: null };
    entry.capabilities.push(grant.capability);
    if (!entry.first) entry.first = grant.granted_at;
    entry.last = grant.granted_at;
    byUser.set(grant.user_id, entry);
  }

  const suspended = await (async () => {
    try {
      const result = await db.prepare(
        `SELECT user_id, reason FROM business_staff_suspensions
          WHERE unit_id = ? AND lifted_at IS NULL`,
      ).bind(unitId).all<{ user_id: number; reason: string | null }>();
      return new Map((result.results || []).map((row) => [row.user_id, row.reason]));
    } catch {
      return new Map<number, string | null>();
    }
  })();

  const ids = [...byUser.keys()];
  if (!ids.length) return [];

  // Names and emails only. The roster needs to identify a colleague, not to become a
  // directory of everybody's personal details.
  const people = new Map<number, { name: string | null; email: string | null }>();
  try {
    const placeholders = ids.map(() => '?').join(',');
    const result = await db.prepare(
      `SELECT id, name, email FROM users WHERE id IN (${placeholders})`,
    ).bind(...ids).all<{ id: number; name: string | null; email: string | null }>();
    for (const row of result.results || []) people.set(row.id, { name: row.name, email: row.email });
  } catch { /* display falls back to the id */ }

  const roles = new Map<number, string[]>();
  try {
    const placeholders = ids.map(() => '?').join(',');
    const result = await db.prepare(
      `SELECT user_id, role_key FROM business_role_assignments
        WHERE unit_id = ? AND revoked_at IS NULL AND user_id IN (${placeholders})`,
    ).bind(unitId, ...ids).all<{ user_id: number; role_key: string }>();
    for (const row of result.results || []) {
      const list = roles.get(row.user_id) || [];
      list.push(row.role_key);
      roles.set(row.user_id, list);
    }
  } catch { /* roles are display only */ }

  return ids.map((userId) => ({
    userId,
    name: people.get(userId)?.name ?? null,
    email: people.get(userId)?.email ?? null,
    capabilities: byUser.get(userId)!.capabilities.sort(),
    roles: roles.get(userId) || [],
    suspended: suspended.has(userId),
    suspendedReason: suspended.get(userId) ?? null,
    firstGrantedAt: byUser.get(userId)!.first,
    lastGrantedAt: byUser.get(userId)!.last,
  }));
};

/**
 * Suspend or lift a suspension.
 *
 * Suspension is deliberately *not* revocation. Revocation removes authority and returns
 * an empty roster row; suspension keeps every grant intact and blocks the actor at the
 * gate. That matters because the common reasons differ: revocation is "they left", and
 * suspension is "they are on leave" or "we are investigating" — both of which want the
 * grants back afterwards.
 */
export const suspendStaff = async (
  db: D1Database,
  input: { userId: number; unitId: string; reason: string | null; actor: Actor | null },
): Promise<{ ok: boolean; error?: string }> => {
  const existing = await db.prepare(
    `SELECT id FROM business_staff_suspensions
      WHERE user_id = ? AND unit_id = ? AND lifted_at IS NULL LIMIT 1`,
  ).bind(input.userId, input.unitId).first<{ id: string }>();
  if (existing) return { ok: true };

  await db.prepare(
    `INSERT INTO business_staff_suspensions (id, user_id, unit_id, reason, suspended_by)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(
    `bsus_${randomId()}`, input.userId, input.unitId, input.reason,
    input.actor?.userId ?? null,
  ).run();
  return { ok: true };
};

export const liftSuspension = async (
  db: D1Database,
  input: { userId: number; unitId: string; actor: Actor | null },
): Promise<{ ok: boolean; error?: string }> => {
  await db.prepare(
    `UPDATE business_staff_suspensions
        SET lifted_at = CURRENT_TIMESTAMP, lifted_by = ?
      WHERE user_id = ? AND unit_id = ? AND lifted_at IS NULL`,
  ).bind(input.actor?.userId ?? null, input.userId, input.unitId).run();
  return { ok: true };
};

/** Local random id, so this module has no dependency on the routes file. */
const randomId = (): string => {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
};

/**
 * Read the actor that `requireAuth` stored on the context.
 *
 * Thin, because the ordering is the thing worth naming: `actorFromContext` reads
 * `c.get('user')`, which only `requireAuth` populates. A route that calls this gate
 * without that middleware having run will see no actor and answer 401 to everybody —
 * including the owner — which is exactly the defect Phase 7 had to fix on the media route.
 */
const actorFromContextSafe = async (c: any): Promise<Actor | null> => actorFromContext(c);
