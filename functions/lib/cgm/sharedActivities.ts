import type { ClassPermission } from './core';
import type { MemberIdentity } from './service';
import { collectionSourceClassIds } from './collections';
import { asRows, bad, requireClassPermission } from './service';

let schemaReady = false;

/** Additive, idempotent compatibility migration. `class_id` remains the
 * original host/source class for every legacy query and foreign key; collection
 * activities add scope metadata without rewriting existing activity rows. */
export const ensureSharedActivitySchema = async (db: D1Database) => {
  if (schemaReady) return;
  let complete = true;
  const columns = [
    { name: 'scope_kind', sql: "ALTER TABLE cgm_activities ADD COLUMN scope_kind TEXT NOT NULL DEFAULT 'class' CHECK (scope_kind IN ('class','collection'))" },
    { name: 'collection_id', sql: 'ALTER TABLE cgm_activities ADD COLUMN collection_id INTEGER REFERENCES cgm_collections(id)' },
    { name: 'assignment_strategy', sql: "ALTER TABLE cgm_activities ADD COLUMN assignment_strategy TEXT NOT NULL DEFAULT 'balanced' CHECK (assignment_strategy IN ('manual','balanced','randomized','equal_probability'))" },
  ];
  for (const column of columns) {
    try {
      const info = await db.prepare('PRAGMA table_info(cgm_activities)').all<{ name?: string }>();
      if ((info.results || []).some((row) => row.name === column.name)) continue;
      await db.prepare(column.sql).run();
    } catch (error: any) {
      if (!/duplicate column/i.test(String(error?.message || error))) complete = false;
    }
  }
  try {
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS cgm_activity_participant_sources (
        activity_id INTEGER NOT NULL,
        student_id INTEGER NOT NULL,
        source_kind TEXT NOT NULL CHECK (source_kind IN ('class','group')),
        source_id INTEGER NOT NULL,
        source_class_id INTEGER NOT NULL,
        source_group_id INTEGER,
        PRIMARY KEY(activity_id, student_id, source_kind, source_id),
        FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
        FOREIGN KEY(student_id) REFERENCES cgm_students(id),
        FOREIGN KEY(source_class_id) REFERENCES cgm_classes(id),
        FOREIGN KEY(source_group_id) REFERENCES cgm_groups(id)
      )`),
      db.prepare('CREATE INDEX IF NOT EXISTS idx_cgm_activities_collection ON cgm_activities(collection_id, status)'),
      db.prepare('CREATE INDEX IF NOT EXISTS idx_cgm_participant_sources_student ON cgm_activity_participant_sources(student_id, activity_id)'),
      db.prepare('CREATE INDEX IF NOT EXISTS idx_cgm_participant_sources_path ON cgm_activity_participant_sources(activity_id, source_kind, source_id)'),
    ]);
  } catch { complete = false; }
  if (complete) schemaReady = true;
};

export interface CollectionActivityParticipant {
  studentId: number;
  fullName: string;
  gender: string;
  sources: Array<{
    kind: 'class' | 'group';
    id: number;
    classId: number;
    groupId: number | null;
    className: string;
    classCode: string;
    institution: string;
    groupName: string | null;
    activityName: string | null;
  }>;
}

/** Returns one identity once and retains every currently-live source path. */
export const resolveCollectionParticipants = async (db: D1Database, collectionId: number): Promise<CollectionActivityParticipant[]> => {
  await ensureSharedActivitySchema(db);
  const collection = await db.prepare('SELECT id, kind, status FROM cgm_collections WHERE id = ?').bind(collectionId)
    .first<{ id: number; kind: 'classes' | 'groups'; status: string }>();
  if (!collection || collection.status !== 'active') return [];
  const sourceRows = collection.kind === 'classes'
    ? await asRows<any>(db.prepare(
      `SELECT DISTINCT s.id AS student_id, s.full_name, s.gender,
              cl.id AS class_id, cl.name AS class_name, cl.code AS class_code, cl.institution
       FROM cgm_collection_classes cc
       JOIN cgm_classes cl ON cl.id = cc.class_id AND cl.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.status = 'active'
       JOIN cgm_students s ON s.id = cm.student_id AND s.status = 'active'
       WHERE cc.collection_id = ? AND cc.status = 'active'
       ORDER BY s.full_name, cl.name`
    ).bind(collectionId))
    : await asRows<any>(db.prepare(
      `SELECT DISTINCT s.id AS student_id, s.full_name, s.gender,
              cl.id AS class_id, cl.name AS class_name, cl.code AS class_code, cl.institution,
              g.id AS group_id, g.name AS group_name, g.position, srca.name AS source_activity_name
       FROM cgm_collection_groups cg
       JOIN cgm_groups g ON g.id = cg.group_id AND g.status = 'active'
       JOIN cgm_activities srca ON srca.id = cg.source_activity_id AND srca.id = g.activity_id
         AND srca.status IN ('open','published','active','completed')
       JOIN cgm_classes cl ON cl.id = cg.source_class_id AND cl.id = srca.class_id AND cl.status = 'active'
       JOIN cgm_group_assignments ga ON ga.group_id = g.id AND ga.activity_id = srca.id AND ga.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ga.student_id AND cm.status = 'active'
       JOIN cgm_students s ON s.id = ga.student_id AND s.status = 'active'
       WHERE cg.collection_id = ? AND cg.status = 'active'
       ORDER BY s.full_name, cl.name, g.position`
    ).bind(collectionId));
  const byStudent = new Map<number, CollectionActivityParticipant>();
  for (const row of sourceRows) {
    const studentId = Number(row.student_id);
    let participant = byStudent.get(studentId);
    if (!participant) {
      participant = { studentId, fullName: String(row.full_name || ''), gender: String(row.gender || 'unknown'), sources: [] };
      byStudent.set(studentId, participant);
    }
    const groupId = row.group_id === null || row.group_id === undefined ? null : Number(row.group_id);
    const source = {
      kind: collection.kind === 'classes' ? 'class' as const : 'group' as const,
      id: groupId === null ? Number(row.class_id) : groupId,
      classId: Number(row.class_id), groupId,
      className: String(row.class_name || ''), classCode: String(row.class_code || ''), institution: String(row.institution || ''),
      groupName: groupId === null ? null : String(row.group_name || `Group ${row.position}`),
      activityName: groupId === null ? null : String(row.source_activity_name || ''),
    };
    if (!participant.sources.some((entry) => entry.kind === source.kind && entry.id === source.id)) participant.sources.push(source);
  }
  return [...byStudent.values()].sort((a, b) => a.fullName.localeCompare(b.fullName) || a.studentId - b.studentId);
};

/** Existing class_id permission remains authoritative for class activities;
 * collection activities require the requested permission on every source. */
export const requireActivityPermission = async (
  c: any,
  member: MemberIdentity,
  activity: { class_id: number; collection_id?: number | null },
  permission: ClassPermission,
) => {
  await ensureSharedActivitySchema(c.env.DB);
  if (!activity.collection_id) return requireClassPermission(c, member, Number(activity.class_id), permission);
  const collection = await c.env.DB.prepare('SELECT status FROM cgm_collections WHERE id = ?').bind(Number(activity.collection_id)).first<{ status: string }>();
  if (!collection) return { ok: false as const, response: bad(c, 'Collection not found.', 404) };
  if (collection.status !== 'active') return { ok: false as const, response: bad(c, 'This collection must be active before its activities can be managed.', 409) };
  const classIds = await collectionSourceClassIds(c.env.DB, Number(activity.collection_id));
  if (!classIds.length) return { ok: false as const, response: bad(c, 'This collection has no active source classes.', 409) };
  let finalGuard: any = null;
  for (const classId of [...new Set(classIds.map(Number))]) {
    const guard = await requireClassPermission(c, member, classId, permission);
    if (!guard.ok) return guard;
    finalGuard = guard;
  }
  return finalGuard;
};

/** Historical operation access survives source removal/archive, but only when
 * the organizer still holds the requested permission for every source that
 * ever contributed to that collection activity. */
export const requireHistoricalActivityPermission = async (
  c: any,
  member: MemberIdentity,
  activity: { id: number; activity_id?: number; class_id: number; collection_id?: number | null },
  permission: ClassPermission,
) => {
  await ensureSharedActivitySchema(c.env.DB);
  if (!activity.collection_id) return requireClassPermission(c, member, Number(activity.class_id), permission);
  const rows = await asRows<{ class_id: number }>(c.env.DB.prepare(
    `SELECT class_id FROM cgm_collection_classes WHERE collection_id = ?
     UNION SELECT source_class_id AS class_id FROM cgm_collection_groups WHERE collection_id = ?
     UNION SELECT source_class_id AS class_id FROM cgm_activity_participant_sources WHERE activity_id = ?
     UNION SELECT ? AS class_id`
  ).bind(Number(activity.collection_id), Number(activity.collection_id), Number(activity.activity_id || activity.id), Number(activity.class_id)));
  const classIds = [...new Set(rows.map((row) => Number(row.class_id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
  for (const classId of classIds) {
    const guard = await requireClassPermission(c, member, classId, permission);
    if (!guard.ok) return guard;
  }
  return { ok: true as const, context: null };
};
