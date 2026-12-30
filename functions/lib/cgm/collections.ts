/**
 * CGM collection engine.
 *
 * Collections are relationship records over existing classes/groups. Effective
 * student membership is resolved from active source memberships and assignments
 * at read time; this module never inserts or changes original membership,
 * identity, assignment, activity, or leadership rows.
 */
import type { MemberIdentity } from './service';
import { organizerContextFor } from './service';

export type CollectionKind = 'classes' | 'groups';
export type CollectionStatus = 'draft' | 'pending' | 'active' | 'rejected' | 'suspended' | 'archived';

export interface CgmCollection {
  id: number;
  public_id: string;
  name: string;
  description: string;
  kind: CollectionKind;
  status: CollectionStatus;
  created_by_profile_id: number | null;
  created_by_label: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface CollectionSourceStudent {
  studentId: number;
  fullName: string;
  sources: Array<{ classId: number; groupId: number | null }>;
}

export class CollectionError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) {
    super(message);
    this.name = 'CollectionError';
  }
}

const rows = async <T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> => {
  const result = await db.prepare(sql).bind(...params).all<T>();
  return result.results || [];
};

const collectionRow = async (db: D1Database, id: number): Promise<CgmCollection | null> =>
  db.prepare('SELECT * FROM cgm_collections WHERE id = ?').bind(id).first<CgmCollection>();

const uniquePositiveIds = (input: unknown, field: string): number[] => {
  if (!Array.isArray(input) || input.length < 1 || input.length > 50) {
    throw new CollectionError(`Provide between 1 and 50 ${field}.`);
  }
  const values = input.map((entry) => {
    if (typeof entry === 'number') return entry;
    if (typeof entry === 'string' && /^\d+$/.test(entry.trim())) return Number(entry.trim());
    return Number.NaN;
  });
  if (values.some((value) => !Number.isSafeInteger(value) || value < 1)) {
    throw new CollectionError(`Every ${field.replace(/s$/, '')} must be a positive integer.`);
  }
  if (new Set(values).size !== values.length) {
    throw new CollectionError(`Duplicate ${field} are not allowed.`);
  }
  return values;
};

const sourceClassIds = async (db: D1Database, collectionId: number): Promise<number[]> => {
  const sourceRows = await rows<{ class_id: number }>(db,
    `SELECT class_id FROM cgm_collection_classes WHERE collection_id = ? AND status = 'active'
     UNION
     SELECT cg.source_class_id AS class_id FROM cgm_collection_groups cg
     JOIN cgm_groups g ON g.id = cg.group_id
     JOIN cgm_activities a ON a.id = g.activity_id AND a.class_id = cg.source_class_id
     WHERE cg.collection_id = ? AND cg.status = 'active'`, collectionId, collectionId);
  return [...new Set(sourceRows.map((row) => Number(row.class_id)))].sort((a, b) => a - b);
};

/** Every source class must independently grant collection-management authority. */
export const assertCollectionAuthority = async (
  db: D1Database,
  member: MemberIdentity,
  classIds: number[],
): Promise<void> => {
  if (member.isPhantom) return;
  if (!classIds.length || !member.profileId) throw new CollectionError('Collection source authority is required.', 403);
  for (const classId of [...new Set(classIds)]) {
    const context = await organizerContextFor(db, member, classId);
    if (!context.role || !context.permissions.has('manage_collections')) {
      throw new CollectionError('You need collection permission for every source class.', 403);
    }
  }
};

const assertCollection = async (db: D1Database, id: number): Promise<CgmCollection> => {
  if (!Number.isSafeInteger(id) || id < 1) throw new CollectionError('Collection not found.', 404);
  const collection = await collectionRow(db, id);
  if (!collection) throw new CollectionError('Collection not found.', 404);
  return collection;
};

const assertEditable = (collection: CgmCollection) => {
  if (collection.status === 'archived') throw new CollectionError('Restore this collection before changing it.', 409);
  if (collection.status === 'suspended') throw new CollectionError('PHANTOM has suspended this collection.', 409);
};

const invalidateApproval = (collection: CgmCollection): CollectionStatus =>
  collection.status === 'active' || collection.status === 'pending' || collection.status === 'rejected'
    ? 'draft'
    : collection.status;

const auditStatement = (
  db: D1Database,
  input: {
    collectionId: number;
    actorType: 'phantom' | 'organizer' | 'system';
    actorProfileId?: number | null;
    actorLabel: string;
    action: string;
    entityType?: string;
    entityId?: string | number | null;
    sourceClassId?: number | null;
    sourceGroupId?: number | null;
    context?: Record<string, unknown>;
  },
) => db.prepare(
  `INSERT INTO cgm_collection_audit
   (collection_id, actor_type, actor_profile_id, actor_label, action, entity_type, entity_id,
    source_class_id, source_group_id, context_json)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
).bind(
  input.collectionId,
  input.actorType,
  input.actorProfileId ?? null,
  String(input.actorLabel || '').slice(0, 160),
  input.action.slice(0, 120),
  String(input.entityType || 'collection').slice(0, 80),
  input.entityId === null || input.entityId === undefined ? String(input.collectionId) : String(input.entityId).slice(0, 120),
  input.sourceClassId ?? null,
  input.sourceGroupId ?? null,
  JSON.stringify(input.context || {}).slice(0, 20_000),
);

const sourceClassIdsForClasses = async (db: D1Database, ids: number[]): Promise<number[]> => {
  const valid = await rows<{ id: number }>(db,
    `SELECT id FROM cgm_classes WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'active'`, ...ids);
  if (valid.length !== ids.length) throw new CollectionError('One or more source classes are missing or inactive.', 404);
  return ids;
};

interface ValidGroup { id: number; class_id: number }
const sourceClassIdsForGroups = async (db: D1Database, ids: number[]): Promise<number[]> => {
  const valid = await rows<ValidGroup>(db,
    `SELECT g.id, a.class_id
     FROM cgm_groups g
     JOIN cgm_activities a ON a.id = g.activity_id
     JOIN cgm_classes cl ON cl.id = a.class_id
     WHERE g.id IN (${ids.map(() => '?').join(',')})
       AND g.status = 'active'
       AND a.status IN ('open','published','active','completed')
       AND cl.status = 'active'`, ...ids);
  if (valid.length !== ids.length) throw new CollectionError('One or more source groups are missing or inactive.', 404);
  return [...new Set(valid.map((row) => Number(row.class_id)))];
};

const assertValidActiveSources = async (db: D1Database, collection: CgmCollection): Promise<number[]> => {
  if (collection.kind === 'classes') {
    const sources = await rows<{ class_id: number }>(db,
      `SELECT class_id FROM cgm_collection_classes WHERE collection_id = ? AND status = 'active' ORDER BY id`, collection.id);
    if (!sources.length) throw new CollectionError('A collection needs at least one active source.', 409);
    return sourceClassIdsForClasses(db, sources.map((source) => Number(source.class_id)));
  }
  const sources = await rows<{ group_id: number; source_class_id: number }>(db,
    `SELECT group_id, source_class_id FROM cgm_collection_groups WHERE collection_id = ? AND status = 'active' ORDER BY id`, collection.id);
  if (!sources.length) throw new CollectionError('A collection needs at least one active source.', 409);
  const groupIds = sources.map((source) => Number(source.group_id));
  const classIds = await sourceClassIdsForGroups(db, groupIds);
  const current = await rows<{ id: number; class_id: number }>(db,
    `SELECT g.id, a.class_id FROM cgm_groups g JOIN cgm_activities a ON a.id = g.activity_id
     JOIN cgm_classes cl ON cl.id = a.class_id
     WHERE g.id IN (${groupIds.map(() => '?').join(',')}) AND g.status = 'active'
       AND a.status IN ('open','published','active','completed') AND cl.status = 'active'`, ...groupIds);
  const classByGroup = new Map(current.map((row) => [Number(row.id), Number(row.class_id)]));
  if (current.length !== sources.length || sources.some((source) => classByGroup.get(Number(source.group_id)) !== Number(source.source_class_id))) {
    throw new CollectionError('A source group no longer matches its recorded source class.', 409);
  }
  return classIds;
};

const ensureNoActiveDuplicate = async (db: D1Database, table: 'cgm_collection_classes' | 'cgm_collection_groups', collectionId: number, sourceId: number) => {
  const key = table === 'cgm_collection_classes' ? 'class_id' : 'group_id';
  const exists = await db.prepare(
    `SELECT id FROM ${table} WHERE collection_id = ? AND ${key} = ? AND status = 'active' LIMIT 1`
  ).bind(collectionId, sourceId).first<{ id: number }>();
  if (exists) throw new CollectionError('That source is already included in this collection.', 409);
};

export const listCollectionSourceOptions = async (
  db: D1Database,
  member: MemberIdentity,
  kind: CollectionKind,
) => {
  if (kind === 'classes') {
    const candidates = await rows<any>(db,
      `SELECT cl.id, cl.code, cl.name, cl.institution, cl.status,
              COUNT(DISTINCT s.id) AS student_count
       FROM cgm_classes cl
       LEFT JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.status = 'active'
       LEFT JOIN cgm_students s ON s.id = cm.student_id AND s.status = 'active'
       WHERE cl.status = 'active'
       GROUP BY cl.id ORDER BY cl.institution, cl.name, cl.id`);
    const visible = [];
    for (const source of candidates) {
      try {
        await assertCollectionAuthority(db, member, [Number(source.id)]);
        visible.push({
          kind: 'class', id: Number(source.id), code: source.code, name: source.name,
          institution: source.institution, status: source.status, studentCount: Number(source.student_count || 0),
        });
      } catch { /* No source metadata or membership count crosses this permission boundary. */ }
    }
    return visible;
  }
  if (kind !== 'groups') throw new CollectionError('Choose class or group sources.');
  const candidates = await rows<any>(db,
    `SELECT g.id, g.name, g.position, g.status, a.id AS activity_id, a.name AS activity_name,
            a.status AS activity_status, cl.id AS class_id, cl.code AS class_code,
            cl.name AS class_name, cl.institution,
            COUNT(DISTINCT s.id) AS student_count
     FROM cgm_groups g
     JOIN cgm_activities a ON a.id = g.activity_id
     JOIN cgm_classes cl ON cl.id = a.class_id
     LEFT JOIN cgm_group_assignments ga ON ga.group_id = g.id AND ga.activity_id = a.id AND ga.status = 'active'
     LEFT JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ga.student_id AND cm.status = 'active'
     LEFT JOIN cgm_students s ON s.id = cm.student_id AND s.status = 'active'
     WHERE g.status = 'active' AND cl.status = 'active'
       AND a.status IN ('open','published','active','completed')
     GROUP BY g.id ORDER BY cl.institution, cl.name, a.name, g.position, g.id`);
  const visible = [];
  for (const source of candidates) {
    try {
      await assertCollectionAuthority(db, member, [Number(source.class_id)]);
      visible.push({
        kind: 'group', id: Number(source.id), name: source.name || `Group ${source.position}`,
        position: Number(source.position), status: source.status,
        activityId: Number(source.activity_id), activityName: source.activity_name,
        activityStatus: source.activity_status, classId: Number(source.class_id),
        classCode: source.class_code, className: source.class_name, institution: source.institution,
        studentCount: Number(source.student_count || 0),
      });
    } catch { /* Group names/counts remain private to authorized source organizers. */ }
  }
  return visible;
};

export const previewCollectionSources = async (
  db: D1Database,
  member: MemberIdentity,
  kind: CollectionKind,
  inputIds: unknown,
) => {
  const ids = uniquePositiveIds(inputIds, kind === 'classes' ? 'classes' : 'groups');
  const sourceClasses = kind === 'classes'
    ? await sourceClassIdsForClasses(db, ids)
    : kind === 'groups'
      ? await sourceClassIdsForGroups(db, ids)
      : (() => { throw new CollectionError('Choose class or group sources.'); })();
  await assertCollectionAuthority(db, member, sourceClasses);
  const available = await listCollectionSourceOptions(db, member, kind);
  const byId = new Map(available.map((source: any) => [Number(source.id), source]));
  if (ids.some((id) => !byId.has(id))) throw new CollectionError('One or more sources are unavailable to this organizer.', 403);
  const combined = kind === 'classes'
    ? await db.prepare(
      `SELECT COUNT(DISTINCT s.id) AS count
       FROM cgm_classes cl
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.status = 'active'
       JOIN cgm_students s ON s.id = cm.student_id AND s.status = 'active'
       WHERE cl.id IN (${ids.map(() => '?').join(',')}) AND cl.status = 'active'`
    ).bind(...ids).first<{ count: number }>()
    : await db.prepare(
      `SELECT COUNT(DISTINCT s.id) AS count
       FROM cgm_group_assignments ga
       JOIN cgm_groups g ON g.id = ga.group_id AND g.status = 'active'
       JOIN cgm_activities a ON a.id = ga.activity_id AND a.id = g.activity_id
       JOIN cgm_classes cl ON cl.id = a.class_id AND cl.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ga.student_id AND cm.status = 'active'
       JOIN cgm_students s ON s.id = ga.student_id AND s.status = 'active'
       WHERE ga.group_id IN (${ids.map(() => '?').join(',')}) AND ga.status = 'active'
         AND a.status IN ('open','published','active','completed')`
    ).bind(...ids).first<{ count: number }>();
  return {
    kind,
    studentCount: Number(combined?.count || 0),
    sources: ids.map((id) => byId.get(id)),
  };
};

export const getCollection = async (
  db: D1Database,
  id: number,
  member?: MemberIdentity,
): Promise<CgmCollection> => {
  const collection = await assertCollection(db, id);
  if (member) await assertCollectionAuthority(db, member, await sourceClassIds(db, id));
  return collection;
};

export const listCollectionSources = async (db: D1Database, collectionId: number, includeRemoved = true) => {
  const collection = await assertCollection(db, collectionId);
  const [classes, groups] = await Promise.all([
    rows<any>(db,
      `SELECT cc.id AS relationship_id, cc.class_id, cc.status, cc.added_at, cc.added_by_profile_id,
              cc.removed_at, cc.removed_by_profile_id, cl.name, cl.code, cl.institution, cl.status AS source_status
       FROM cgm_collection_classes cc JOIN cgm_classes cl ON cl.id = cc.class_id
       WHERE cc.collection_id = ? AND (? = 1 OR cc.status = 'active') ORDER BY cc.id`, collectionId, includeRemoved ? 1 : 0),
    rows<any>(db,
      `SELECT cg.id AS relationship_id, cg.group_id, cg.source_class_id AS class_id, cg.status,
              cg.added_at, cg.added_by_profile_id, cg.removed_at, cg.removed_by_profile_id,
              g.name AS group_name, g.position, a.name AS activity_name, cl.name AS class_name,
              cl.code AS class_code, cl.status AS source_status
       FROM cgm_collection_groups cg
       JOIN cgm_groups g ON g.id = cg.group_id
       JOIN cgm_activities a ON a.id = g.activity_id AND a.class_id = cg.source_class_id
       JOIN cgm_classes cl ON cl.id = cg.source_class_id
       WHERE cg.collection_id = ? AND (? = 1 OR cg.status = 'active') ORDER BY cg.id`, collectionId, includeRemoved ? 1 : 0),
  ]);
  return { kind: collection.kind, classes, groups };
};

export const listCollectionsForOrganizer = async (db: D1Database, member: MemberIdentity, includeArchived = false) => {
  const candidates = await rows<CgmCollection>(db,
    `SELECT * FROM cgm_collections WHERE (? = 1 OR status <> 'archived') ORDER BY updated_at DESC, id DESC LIMIT 200`,
    includeArchived ? 1 : 0);
  const visible: Array<CgmCollection & { studentCount: number | null }> = [];
  for (const collection of candidates) {
    try {
      await assertCollectionAuthority(db, member, await sourceClassIds(db, Number(collection.id)));
      visible.push({
        ...collection,
        studentCount: collection.status === 'active' ? await countCollectionStudents(db, Number(collection.id)) : null,
      });
    } catch { /* Never enumerate a collection outside all of this actor's source grants. */ }
  }
  return visible;
};

export const createCollection = async (
  db: D1Database,
  member: MemberIdentity,
  input: { kind: CollectionKind; name: string; description?: string; sourceIds: unknown },
): Promise<CgmCollection> => {
  if (input.kind !== 'classes' && input.kind !== 'groups') throw new CollectionError('Choose a class or group collection.');
  const name = String(input.name || '').trim().slice(0, 120);
  const description = String(input.description || '').trim().slice(0, 2000);
  if (!name) throw new CollectionError('Name the collection.');
  const ids = uniquePositiveIds(input.sourceIds, input.kind === 'classes' ? 'classes' : 'groups');
  const classes = input.kind === 'classes'
    ? await sourceClassIdsForClasses(db, ids)
    : await sourceClassIdsForGroups(db, ids);
  await assertCollectionAuthority(db, member, classes);
  const publicId = crypto.randomUUID();
  // Resolve the new row by a random unique public id inside one D1 batch;
  // this avoids MAX(id) races and keeps source rows and audit atomic.
  const statements: D1PreparedStatement[] = [db.prepare(
    `INSERT INTO cgm_collections (public_id, name, description, kind, status, created_by_profile_id, created_by_label)
     VALUES (?, ?, ?, ?, 'draft', ?, ?)`
  ).bind(publicId, name, description, input.kind, member.profileId, member.name)];
  statements.push(db.prepare(
    `INSERT INTO cgm_collection_audit
     (collection_id, actor_type, actor_profile_id, actor_label, action, entity_type, entity_id, context_json)
     SELECT id, 'organizer', ?, ?, 'cgm.collection.created', 'collection', CAST(id AS TEXT), ?
     FROM cgm_collections WHERE public_id = ?`
  ).bind(member.profileId, member.name, JSON.stringify({ kind: input.kind, name }), publicId));
  for (const id of ids) {
    statements.push(input.kind === 'classes'
      ? db.prepare(
        `INSERT INTO cgm_collection_classes (collection_id, class_id, added_by_profile_id)
         SELECT id, ?, ? FROM cgm_collections WHERE public_id = ?`
      ).bind(id, member.profileId, publicId)
      : db.prepare(
        `INSERT INTO cgm_collection_groups (collection_id, group_id, source_activity_id, source_class_id, added_by_profile_id)
         SELECT c.id, g.id, a.id, a.class_id, ? FROM cgm_collections c
         JOIN cgm_groups g ON g.id = ? JOIN cgm_activities a ON a.id = g.activity_id
         WHERE c.public_id = ?`
      ).bind(member.profileId, id, publicId));
  }
  await db.batch(statements);
  const created = await db.prepare('SELECT * FROM cgm_collections WHERE public_id = ?').bind(publicId).first<CgmCollection>();
  if (!created) throw new CollectionError('The collection could not be created.', 409);
  return created;
};

export const updateCollection = async (
  db: D1Database,
  member: MemberIdentity,
  id: number,
  input: { name?: unknown; description?: unknown },
): Promise<CgmCollection> => {
  const collection = await assertCollection(db, id);
  assertEditable(collection);
  await assertCollectionAuthority(db, member, await sourceClassIds(db, id));
  const name = input.name === undefined ? collection.name : String(input.name || '').trim().slice(0, 120);
  const description = input.description === undefined ? collection.description : String(input.description || '').trim().slice(0, 2000);
  if (!name) throw new CollectionError('Name the collection.');
  const changed: string[] = [];
  if (name !== collection.name) changed.push('name');
  if (description !== collection.description) changed.push('description');
  if (!changed.length) return collection;
  const nextStatus = invalidateApproval(collection);
  await db.batch([
    db.prepare(`UPDATE cgm_collections SET name = ?, description = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .bind(name, description, nextStatus, id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.updated', context: { fields: changed, previousStatus: collection.status, nextStatus },
    }),
  ]);
  return (await assertCollection(db, id));
};

export const addCollectionClass = async (db: D1Database, member: MemberIdentity, id: number, classId: number) => {
  [classId] = uniquePositiveIds([classId], 'class');
  const collection = await assertCollection(db, id);
  if (collection.kind !== 'classes') throw new CollectionError('This collection accepts groups, not classes.', 409);
  assertEditable(collection);
  const currentSources = await sourceClassIds(db, id);
  const addedClassIds = await sourceClassIdsForClasses(db, [classId]);
  await assertCollectionAuthority(db, member, [...currentSources, ...addedClassIds]);
  await ensureNoActiveDuplicate(db, 'cgm_collection_classes', id, classId);
  const nextStatus = invalidateApproval(collection);
  await db.batch([
    db.prepare(
      `INSERT INTO cgm_collection_classes (collection_id, class_id, added_by_profile_id)
       VALUES (?, ?, ?)`
    ).bind(id, classId, member.profileId),
    db.prepare(`UPDATE cgm_collections SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(nextStatus, id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.class_added', sourceClassId: classId,
    }),
  ]);
  return listCollectionSources(db, id);
};

export const removeCollectionClass = async (db: D1Database, member: MemberIdentity, id: number, classId: number) => {
  const collection = await assertCollection(db, id);
  if (collection.kind !== 'classes') throw new CollectionError('This collection does not contain class sources.', 409);
  assertEditable(collection);
  await assertCollectionAuthority(db, member, await sourceClassIds(db, id));
  const source = await db.prepare(
    `SELECT id FROM cgm_collection_classes WHERE collection_id = ? AND class_id = ? AND status = 'active'`
  ).bind(id, classId).first<{ id: number }>();
  if (!source) throw new CollectionError('That source class is not in this collection.', 404);
  const count = await db.prepare(
    `SELECT COUNT(*) AS count FROM cgm_collection_classes WHERE collection_id = ? AND status = 'active'`
  ).bind(id).first<{ count: number }>();
  if (Number(count?.count || 0) <= 1) throw new CollectionError('A collection must retain at least one source.', 409);
  await db.batch([
    db.prepare(
      `UPDATE cgm_collection_classes SET status = 'removed', removed_at = CURRENT_TIMESTAMP, removed_by_profile_id = ?
       WHERE collection_id = ? AND class_id = ? AND status = 'active'`
    ).bind(member.profileId, id, classId),
    db.prepare(`UPDATE cgm_collections SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(invalidateApproval(collection), id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.class_removed', sourceClassId: classId,
    }),
  ]);
  return listCollectionSources(db, id);
};

export const addCollectionGroup = async (db: D1Database, member: MemberIdentity, id: number, groupId: number) => {
  [groupId] = uniquePositiveIds([groupId], 'group');
  const collection = await assertCollection(db, id);
  if (collection.kind !== 'groups') throw new CollectionError('This collection accepts classes, not groups.', 409);
  assertEditable(collection);
  const currentSources = await sourceClassIds(db, id);
  const addedClassIds = await sourceClassIdsForGroups(db, [groupId]);
  await assertCollectionAuthority(db, member, [...currentSources, ...addedClassIds]);
  await ensureNoActiveDuplicate(db, 'cgm_collection_groups', id, groupId);
  const nextStatus = invalidateApproval(collection);
  await db.batch([
    db.prepare(
      `INSERT INTO cgm_collection_groups (collection_id, group_id, source_activity_id, source_class_id, added_by_profile_id)
       SELECT ?, g.id, a.id, a.class_id, ? FROM cgm_groups g JOIN cgm_activities a ON a.id = g.activity_id
       WHERE g.id = ? AND g.status = 'active'`
    ).bind(id, member.profileId, groupId),
    db.prepare(`UPDATE cgm_collections SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(nextStatus, id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.group_added', sourceClassId: addedClassIds[0], sourceGroupId: groupId,
    }),
  ]);
  return listCollectionSources(db, id);
};

export const removeCollectionGroup = async (db: D1Database, member: MemberIdentity, id: number, groupId: number) => {
  const collection = await assertCollection(db, id);
  if (collection.kind !== 'groups') throw new CollectionError('This collection does not contain group sources.', 409);
  assertEditable(collection);
  await assertCollectionAuthority(db, member, await sourceClassIds(db, id));
  const source = await db.prepare(
    `SELECT source_class_id FROM cgm_collection_groups WHERE collection_id = ? AND group_id = ? AND status = 'active'`
  ).bind(id, groupId).first<{ source_class_id: number }>();
  if (!source) throw new CollectionError('That source group is not in this collection.', 404);
  const count = await db.prepare(
    `SELECT COUNT(*) AS count FROM cgm_collection_groups WHERE collection_id = ? AND status = 'active'`
  ).bind(id).first<{ count: number }>();
  if (Number(count?.count || 0) <= 1) throw new CollectionError('A collection must retain at least one source.', 409);
  await db.batch([
    db.prepare(
      `UPDATE cgm_collection_groups SET status = 'removed', removed_at = CURRENT_TIMESTAMP, removed_by_profile_id = ?
       WHERE collection_id = ? AND group_id = ? AND status = 'active'`
    ).bind(member.profileId, id, groupId),
    db.prepare(`UPDATE cgm_collections SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(invalidateApproval(collection), id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.group_removed', sourceClassId: Number(source.source_class_id), sourceGroupId: groupId,
    }),
  ]);
  return listCollectionSources(db, id);
};

export const submitCollection = async (db: D1Database, member: MemberIdentity, id: number) => {
  const collection = await assertCollection(db, id);
  if (!['draft', 'rejected'].includes(collection.status)) throw new CollectionError('Only a draft or rejected collection can be submitted.', 409);
  const sourceClasses = await assertValidActiveSources(db, collection);
  await assertCollectionAuthority(db, member, sourceClasses);
  await db.batch([
    db.prepare(`UPDATE cgm_collections SET status = 'pending', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.submitted',
    }),
  ]);
  return assertCollection(db, id);
};

export const archiveCollection = async (db: D1Database, member: MemberIdentity, id: number) => {
  const collection = await assertCollection(db, id);
  if (collection.status === 'archived') throw new CollectionError('This collection is already archived.', 409);
  await assertCollectionAuthority(db, member, await sourceClassIds(db, id));
  await db.batch([
    db.prepare(`UPDATE cgm_collections SET status = 'archived', archived_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.archived', context: { previousStatus: collection.status },
    }),
  ]);
  return assertCollection(db, id);
};

export const restoreCollection = async (db: D1Database, member: MemberIdentity, id: number) => {
  const collection = await assertCollection(db, id);
  if (collection.status !== 'archived') throw new CollectionError('Only an archived collection can be restored.', 409);
  const sourceClasses = await assertValidActiveSources(db, collection);
  await assertCollectionAuthority(db, member, sourceClasses);
  await db.batch([
    db.prepare(`UPDATE cgm_collections SET status = 'pending', archived_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(id),
    auditStatement(db, {
      collectionId: id, actorType: 'organizer', actorProfileId: member.profileId, actorLabel: member.name,
      action: 'cgm.collection.restored', context: { nextStatus: 'pending' },
    }),
  ]);
  return assertCollection(db, id);
};

export const reviewCollection = async (
  db: D1Database,
  id: number,
  actor: { profileId: number | null; name: string },
  decision: 'approve' | 'reject' | 'suspend' | 'reinstate',
  reason?: string,
) => {
  const collection = await assertCollection(db, id);
  const next: CollectionStatus = decision === 'approve' ? 'active'
    : decision === 'reject' ? 'rejected'
      : decision === 'suspend' ? 'suspended'
        : 'active';
  const allowed = decision === 'approve' ? ['pending']
    : decision === 'reject' ? ['pending']
      : decision === 'suspend' ? ['active', 'pending']
        : ['suspended'];
  if (!allowed.includes(collection.status)) throw new CollectionError(`Cannot ${decision} a ${collection.status} collection.`, 409);
  if (decision === 'approve' || decision === 'reinstate') {
    await assertValidActiveSources(db, collection);
  }
  await db.batch([
    db.prepare(`UPDATE cgm_collections SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(next, id),
    auditStatement(db, {
      collectionId: id, actorType: 'phantom', actorProfileId: actor.profileId, actorLabel: actor.name,
      action: `cgm.collection.${decision === 'reinstate' ? 'reinstated' : decision === 'reject' ? 'rejected' : `${decision}d`}`,
      context: { reason: String(reason || '').trim().slice(0, 1000) || null, previousStatus: collection.status, nextStatus: next },
    }),
  ]);
  return assertCollection(db, id);
};

/**
 * Resolve one row per student while retaining every current source path. This
 * deliberately does not return index numbers, contact details or credentials.
 */
export const resolveCollectionStudents = async (db: D1Database, collectionId: number): Promise<CollectionSourceStudent[]> => {
  const collection = await assertCollection(db, collectionId);
  if (collection.status !== 'active') return [];
  const sourceRows = collection.kind === 'classes'
    ? await rows<any>(db,
      `SELECT s.id AS student_id, s.full_name, cc.class_id AS source_class_id, NULL AS source_group_id
       FROM cgm_collection_classes cc
       JOIN cgm_classes cl ON cl.id = cc.class_id AND cl.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cc.class_id AND cm.status = 'active'
       JOIN cgm_students s ON s.id = cm.student_id AND s.status = 'active'
       WHERE cc.collection_id = ? AND cc.status = 'active'
       ORDER BY s.id, cc.class_id`, collectionId)
    : await rows<any>(db,
      `SELECT s.id AS student_id, s.full_name, cg.source_class_id, cg.group_id AS source_group_id
       FROM cgm_collection_groups cg
       JOIN cgm_groups g ON g.id = cg.group_id AND g.status = 'active'
       JOIN cgm_activities a ON a.id = g.activity_id
       JOIN cgm_classes cl ON cl.id = cg.source_class_id AND cl.id = a.class_id AND cl.status = 'active'
       JOIN cgm_group_assignments ga ON ga.group_id = g.id AND ga.activity_id = a.id AND ga.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cg.source_class_id AND cm.student_id = ga.student_id AND cm.status = 'active'
       JOIN cgm_students s ON s.id = ga.student_id AND s.status = 'active'
       WHERE cg.collection_id = ? AND cg.status = 'active'
         AND a.status IN ('open','published','active','completed')
       ORDER BY s.id, cg.source_class_id, cg.group_id`, collectionId);
  const byStudent = new Map<number, CollectionSourceStudent>();
  for (const row of sourceRows) {
    const id = Number(row.student_id);
    let item = byStudent.get(id);
    if (!item) {
      item = { studentId: id, fullName: String(row.full_name || ''), sources: [] };
      byStudent.set(id, item);
    }
    const source = {
      classId: Number(row.source_class_id),
      groupId: row.source_group_id === null ? null : Number(row.source_group_id),
    };
    if (!item.sources.some((entry) => entry.classId === source.classId && entry.groupId === source.groupId)) item.sources.push(source);
  }
  return [...byStudent.values()].sort((a, b) => a.fullName.localeCompare(b.fullName) || a.studentId - b.studentId);
};

export const countCollectionStudents = async (db: D1Database, collectionId: number): Promise<number> =>
  (await resolveCollectionStudents(db, collectionId)).length;

const studentVisibleSources = async (db: D1Database, collectionId: number) => {
  const sources = await listCollectionSources(db, collectionId, false);
  return {
    kind: sources.kind,
    classes: sources.classes.map(({ class_id, name, code, institution }: any) => ({
      kind: 'class', class_id, classId: Number(class_id), name, className: name, code, classCode: code, institution,
    })),
    groups: sources.groups.map(({ group_id, class_id, group_name, position, activity_name, class_name, class_code }: any) => ({
      kind: 'group', group_id, groupId: Number(group_id), class_id, classId: Number(class_id),
      group_name, groupName: group_name, position, activity_name, activityName: activity_name,
      class_name, className: class_name, class_code, classCode: class_code,
    })),
  };
};

const studentCollectionContent = async (db: D1Database, collection: CgmCollection, studentId: number) => {
  const collectionId = Number(collection.id);
  const activities = collection.kind === 'classes'
    ? await rows<any>(db,
      `SELECT DISTINCT a.id, a.name, a.type, a.description, a.status, a.opened_at, a.published_at, a.completed_at,
              cl.id AS class_id, cl.name AS class_name, cl.code AS class_code, cl.institution,
              NULL AS group_id, NULL AS group_name, NULL AS activity_source_name
       FROM cgm_collection_classes cc
       JOIN cgm_classes cl ON cl.id = cc.class_id AND cl.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ? AND cm.status = 'active'
       JOIN cgm_activities a ON a.class_id = cl.id AND a.status IN ('open','published','active','completed')
       WHERE cc.collection_id = ? AND cc.status = 'active'
       ORDER BY a.created_at DESC, a.id DESC LIMIT 100`, studentId, collectionId)
    : await rows<any>(db,
      `SELECT DISTINCT a.id, a.name, a.type, a.description, a.status, a.opened_at, a.published_at, a.completed_at,
              cl.id AS class_id, cl.name AS class_name, cl.code AS class_code, cl.institution,
              g.id AS group_id, g.name AS group_name, a.name AS activity_source_name
       FROM cgm_collection_groups cg
       JOIN cgm_groups g ON g.id = cg.group_id AND g.status = 'active'
       JOIN cgm_activities a ON a.id = g.activity_id AND a.status IN ('open','published','active','completed')
       JOIN cgm_classes cl ON cl.id = cg.source_class_id AND cl.id = a.class_id AND cl.status = 'active'
       JOIN cgm_group_assignments ga ON ga.group_id = g.id AND ga.activity_id = a.id AND ga.student_id = ? AND ga.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ga.student_id AND cm.status = 'active'
       WHERE cg.collection_id = ? AND cg.status = 'active'
       ORDER BY a.created_at DESC, a.id DESC LIMIT 100`, studentId, collectionId);

  const announcements = collection.kind === 'classes'
    ? await rows<any>(db,
      `SELECT DISTINCT a.id, a.title, a.body, a.author_label, a.pinned, a.created_at, a.activity_id,
              a.group_id, a.attachment_name, a.attachment_size,
              cl.id AS class_id, cl.name AS class_name, cl.code AS class_code,
              g.name AS group_name, act.name AS activity_name
       FROM cgm_collection_classes cc
       JOIN cgm_classes cl ON cl.id = cc.class_id AND cl.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ? AND cm.status = 'active'
       JOIN cgm_announcements a ON a.class_id = cl.id AND a.status = 'published'
       LEFT JOIN cgm_activities act ON act.id = a.activity_id
       LEFT JOIN cgm_groups g ON g.id = a.group_id
       WHERE cc.collection_id = ? AND cc.status = 'active'
         AND (a.group_id IS NULL OR EXISTS (
           SELECT 1 FROM cgm_group_assignments ga
           JOIN cgm_class_members gm ON gm.class_id = cl.id AND gm.student_id = ga.student_id AND gm.status = 'active'
           WHERE ga.student_id = ? AND ga.group_id = a.group_id AND ga.activity_id = a.activity_id AND ga.status = 'active'
         ))
       ORDER BY a.pinned DESC, a.created_at DESC LIMIT 100`, studentId, collectionId, studentId)
    : await rows<any>(db,
      `SELECT DISTINCT a.id, a.title, a.body, a.author_label, a.pinned, a.created_at, a.activity_id,
              a.group_id, a.attachment_name, a.attachment_size,
              cl.id AS class_id, cl.name AS class_name, cl.code AS class_code,
              g.name AS group_name, act.name AS activity_name
       FROM cgm_collection_groups cg
       JOIN cgm_groups g ON g.id = cg.group_id AND g.status = 'active'
       JOIN cgm_activities act ON act.id = g.activity_id
       JOIN cgm_classes cl ON cl.id = cg.source_class_id AND cl.id = act.class_id AND cl.status = 'active'
       JOIN cgm_group_assignments ga ON ga.group_id = g.id AND ga.activity_id = act.id AND ga.student_id = ? AND ga.status = 'active'
       JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ga.student_id AND cm.status = 'active'
       JOIN cgm_announcements a ON a.class_id = cl.id AND a.status = 'published'
         AND (a.group_id IS NULL OR a.group_id = g.id)
       WHERE cg.collection_id = ? AND cg.status = 'active'
       ORDER BY a.pinned DESC, a.created_at DESC LIMIT 100`, studentId, collectionId);

  if (announcements.length) {
    await db.batch(announcements.map((row: any) => db.prepare(
      'INSERT OR IGNORE INTO cgm_announcement_reads (announcement_id, student_id) VALUES (?, ?)'
    ).bind(Number(row.id), studentId)));
  }
  return {
    activities: activities.map((row: any) => ({
      id: Number(row.id), name: row.name, type: row.type, description: row.description, status: row.status,
      openedAt: row.opened_at, publishedAt: row.published_at, completedAt: row.completed_at,
      classId: Number(row.class_id), className: row.class_name, classCode: row.class_code, institution: row.institution,
      groupId: row.group_id === null ? null : Number(row.group_id), groupName: row.group_name,
      sourceLabel: collection.kind === 'groups' ? `${row.group_name || 'Original group'} · ${row.class_name}` : `${row.class_name} · ${row.class_code}`,
    })),
    announcements: announcements.map((row: any) => ({
      id: Number(row.id), title: row.title, body: row.body, authorLabel: row.author_label,
      pinned: Number(row.pinned) === 1, createdAt: row.created_at, activityId: row.activity_id ? Number(row.activity_id) : null,
      classId: Number(row.class_id), className: row.class_name, classCode: row.class_code,
      groupId: row.group_id === null ? null : Number(row.group_id), groupName: row.group_name,
      activityName: row.activity_name,
      sourceLabel: row.group_name ? `${row.group_name} · ${row.class_name}` : `${row.class_name} · class announcement`,
      attachmentName: row.attachment_name || null,
      attachmentSize: row.attachment_size === null || row.attachment_size === undefined ? null : Number(row.attachment_size),
      attachmentUrl: row.attachment_name ? `/api/cgm/announcements/${Number(row.id)}/attachment` : null,
    })),
  };
};

export const listStudentCollections = async (db: D1Database, studentId: number) => {
  const candidates = await rows<CgmCollection>(db,
    `SELECT * FROM cgm_collections WHERE status = 'active' ORDER BY name, id`);
  const result: Array<CgmCollection & { studentCount: number; sources: Awaited<ReturnType<typeof studentVisibleSources>>; accessSources: any[] }> = [];
  for (const collection of candidates) {
    const students = await resolveCollectionStudents(db, Number(collection.id));
    const current = students.find((student) => student.studentId === studentId);
    if (!current) continue;
    const sources = await studentVisibleSources(db, Number(collection.id));
    const accessSources = current.sources.map((source) => source.groupId === null
      ? sources.classes.find((item: any) => Number(item.class_id) === source.classId)
      : sources.groups.find((item: any) => Number(item.group_id) === source.groupId))
      .filter(Boolean);
    result.push({ ...collection, studentCount: students.length, sources, accessSources });
  }
  return result;
};

export const getStudentCollection = async (db: D1Database, studentId: number, collectionId: number) => {
  const collection = await assertCollection(db, collectionId);
  if (collection.status !== 'active') throw new CollectionError('Collection not found.', 404);
  const students = await resolveCollectionStudents(db, collectionId);
  const current = students.find((student) => student.studentId === studentId);
  if (!current) throw new CollectionError('Collection not found.', 404);
  const sources = await studentVisibleSources(db, collectionId);
  const sourceByKey = new Map<string, any>([
    ...sources.classes.map((source: any) => [`class:${Number(source.class_id)}`, { kind: 'class', classId: Number(source.class_id), className: source.name, classCode: source.code, institution: source.institution }]),
    ...sources.groups.map((source: any) => [`group:${Number(source.group_id)}`, { kind: 'group', groupId: Number(source.group_id), groupName: source.group_name, position: Number(source.position), activityName: source.activity_name, classId: Number(source.class_id), className: source.class_name, classCode: source.class_code }]),
  ]);
  const directory = students.map((student) => ({
    studentId: student.studentId,
    fullName: student.fullName,
    originalSources: student.sources.map((source) => sourceByKey.get(`${source.groupId === null ? 'class' : 'group'}:${source.groupId === null ? source.classId : source.groupId}`)).filter(Boolean),
  }));
  const accessSources = current.sources.map((source) => sourceByKey.get(`${source.groupId === null ? 'class' : 'group'}:${source.groupId === null ? source.classId : source.groupId}`)).filter(Boolean);
  const content = await studentCollectionContent(db, collection, studentId);
  return { ...collection, studentCount: students.length, sources, accessSources, students: directory, ...content };
};

export const listPendingCollections = async (db: D1Database, status = 'pending') =>
  rows<CgmCollection>(db,
    `SELECT * FROM cgm_collections WHERE status = ? ORDER BY created_at, id LIMIT 200`, status);

export const listCollectionAudit = async (db: D1Database, collectionId: number) => {
  await assertCollection(db, collectionId);
  return rows<any>(db,
    `SELECT id, actor_type, actor_profile_id, actor_label, action, entity_type, entity_id,
            source_class_id, source_group_id, context_json, created_at
     FROM cgm_collection_audit WHERE collection_id = ? ORDER BY id DESC LIMIT 200`, collectionId);
};

export const collectionForId = assertCollection;
export const collectionSourceClassIds = sourceClassIds;
export const parseCollectionSourceIds = uniquePositiveIds;
export const validateCollectionSourceClasses = sourceClassIdsForClasses;
export const validateCollectionSourceGroups = sourceClassIdsForGroups;
