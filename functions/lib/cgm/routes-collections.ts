/** Collection-engine HTTP integration for the existing organizer workspace. */
import type { Hono } from 'hono';
import {
  addCollectionClass,
  addCollectionGroup,
  collectionSourceClassIds,
  archiveCollection,
  CollectionError,
  createCollection,
  getCollection,
  getStudentCollection,
  listCollectionAudit,
  listCollectionSourceOptions,
  listCollectionSources,
  listCollectionsForOrganizer,
  listPendingCollections,
  listStudentCollections,
  parseCollectionSourceIds,
  removeCollectionClass,
  removeCollectionGroup,
  previewCollectionSources,
  restoreCollection,
  reviewCollection,
  resolveCollectionStudents,
  submitCollection,
  updateCollection,
} from './collections';
import { bad, memberFromRequest, organizerContextFor, readBody, requireCgmPhantom, requireModuleEnabled, studentFromRequest } from './service';
import { ensureSharedActivitySchema } from './sharedActivities';

type CgmApp = Hono<any>;
const respondError = (c: any, error: unknown) => {
  if (error instanceof CollectionError) return bad(c, error.message, error.status);
  console.error('[code-rx] collection route failed:', error);
  return bad(c, 'The collection request could not be completed.', 500);
};
const integerParam = (raw: string) => /^\d+$/.test(raw) ? Number(raw) : NaN;

export const registerCgmCollectionRoutes = (app: CgmApp) => {
  app.get('/api/cgm/collections', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try {
      const includeArchived = String(c.req.query('includeArchived') || '') === '1';
      return c.json({ success: true, data: await listCollectionsForOrganizer(c.env.DB, member, includeArchived) });
    }
    catch (error) { return respondError(c, error); }
  });

  app.post('/api/cgm/collections', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try {
      const data = await createCollection(c.env.DB, member, await readBody(c));
      return c.json({ success: true, data }, 201);
    } catch (error) { return respondError(c, error); }
  });

  app.get('/api/cgm/collections/sources', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const kind = String(c.req.query('kind') || '');
    if (kind !== 'classes' && kind !== 'groups') return bad(c, 'Choose class or group sources.');
    try { return c.json({ success: true, data: await listCollectionSourceOptions(c.env.DB, member, kind) }); }
    catch (error) { return respondError(c, error); }
  });

  app.post('/api/cgm/collections/preview', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try {
      const body = await readBody(c);
      if (body.kind !== 'classes' && body.kind !== 'groups') return bad(c, 'Choose class or group sources.');
      return c.json({ success: true, data: await previewCollectionSources(c.env.DB, member, body.kind, body.sourceIds) });
    } catch (error) { return respondError(c, error); }
  });

  app.get('/api/cgm/collections/:id', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const id = integerParam(c.req.param('id'));
    try {
      const data = await getCollection(c.env.DB, id, member);
      const [sources, students, audit] = await Promise.all([
        listCollectionSources(c.env.DB, id), resolveCollectionStudents(c.env.DB, id), listCollectionAudit(c.env.DB, id),
      ]);
      const sourceBreakdown = [
        ...sources.classes.map((source: any) => ({
          kind: 'class', sourceId: Number(source.class_id), sourceName: source.name,
          sourceCode: source.code, status: source.status,
          studentCount: new Set(students.filter((student) => student.sources.some((entry) => entry.classId === Number(source.class_id))).map((student) => student.studentId)).size,
        })),
        ...sources.groups.map((source: any) => ({
          kind: 'group', sourceId: Number(source.group_id), sourceName: source.group_name || `Group ${source.position}`,
          sourceCode: source.class_code, classId: Number(source.class_id), className: source.class_name,
          activityName: source.activity_name, status: source.status,
          studentCount: new Set(students.filter((student) => student.sources.some((entry) => entry.groupId === Number(source.group_id))).map((student) => student.studentId)).size,
        })),
      ];
      let mayViewStudentNames = member.isPhantom;
      if (!mayViewStudentNames) {
        const classIds = await collectionSourceClassIds(c.env.DB, id);
        mayViewStudentNames = Boolean(classIds.length && member.profileId);
        for (const classId of classIds) {
          const context = await organizerContextFor(c.env.DB, member, classId);
          if (!context.permissions.has('view_roster')) mayViewStudentNames = false;
        }
      }
      return c.json({ success: true, data: {
        ...data,
        sources,
        studentCount: students.length,
        sourceBreakdown,
        ...(mayViewStudentNames ? { students } : {}),
        audit,
      } });
    } catch (error) { return respondError(c, error); }
  });

  app.patch('/api/cgm/collections/:id', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try { return c.json({ success: true, data: await updateCollection(c.env.DB, member, integerParam(c.req.param('id')), await readBody(c)) }); }
    catch (error) { return respondError(c, error); }
  });

  app.post('/api/cgm/collections/:id/sources', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try {
      const body = await readBody(c);
      const [sourceId] = parseCollectionSourceIds([body.sourceId], 'sources');
      const result = body.kind === 'class'
        ? await addCollectionClass(c.env.DB, member, integerParam(c.req.param('id')), sourceId)
        : body.kind === 'group'
          ? await addCollectionGroup(c.env.DB, member, integerParam(c.req.param('id')), sourceId)
          : null;
      if (!result) return bad(c, 'Specify source kind as class or group.');
      return c.json({ success: true, data: result }, 201);
    } catch (error) { return respondError(c, error); }
  });

  app.delete('/api/cgm/collections/:id/sources/:kind/:sourceId', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const id = integerParam(c.req.param('id'));
    const sourceId = integerParam(c.req.param('sourceId'));
    try {
      const kind = c.req.param('kind');
      if (kind === 'class') return c.json({ success: true, data: await removeCollectionClass(c.env.DB, member, id, sourceId) });
      if (kind === 'group') return c.json({ success: true, data: await removeCollectionGroup(c.env.DB, member, id, sourceId) });
      return bad(c, 'Source kind must be class or group.');
    } catch (error) { return respondError(c, error); }
  });

  app.post('/api/cgm/collections/:id/submit', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try { return c.json({ success: true, data: await submitCollection(c.env.DB, member, integerParam(c.req.param('id'))) }); }
    catch (error) { return respondError(c, error); }
  });

  app.post('/api/cgm/collections/:id/archive', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try { return c.json({ success: true, data: await archiveCollection(c.env.DB, member, integerParam(c.req.param('id'))) }); }
    catch (error) { return respondError(c, error); }
  });

  app.post('/api/cgm/collections/:id/restore', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    try { return c.json({ success: true, data: await restoreCollection(c.env.DB, member, integerParam(c.req.param('id'))) }); }
    catch (error) { return respondError(c, error); }
  });

  app.get('/api/cgm/student/collections', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const student = await studentFromRequest(c);
    if (!student) return c.json({ success: false, error: 'Sign in as a student first.' }, 401);
    try { return c.json({ success: true, data: await listStudentCollections(c.env.DB, Number(student.id)) }); }
    catch (error) { return respondError(c, error); }
  });

  app.get('/api/cgm/student/collections/:id', async (c: any) => {
    const blocked = await requireModuleEnabled(c);
    if (blocked) return blocked;
    const student = await studentFromRequest(c);
    if (!student) return c.json({ success: false, error: 'Sign in as a student first.' }, 401);
    try {
      const collectionId = integerParam(c.req.param('id'));
      const data = await getStudentCollection(c.env.DB, Number(student.id), collectionId);
      await ensureSharedActivitySchema(c.env.DB);
      const activities = await c.env.DB.prepare(
        `SELECT a.id, a.name, a.type, a.description, a.status, a.assignment_strategy,
                (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.activity_id = a.id AND ga.student_id = ? AND ga.status = 'active') AS assigned
         FROM cgm_activities a
         WHERE a.scope_kind = 'collection' AND a.collection_id = ? AND a.status IN ('open','published','active','completed')
           AND EXISTS (SELECT 1 FROM cgm_activity_eligible e WHERE e.activity_id = a.id AND e.student_id = ?)
           AND EXISTS (SELECT 1 FROM cgm_activity_participant_sources ps
             JOIN cgm_classes cl ON cl.id = ps.source_class_id AND cl.status = 'active'
             JOIN cgm_class_members cm ON cm.class_id = ps.source_class_id AND cm.student_id = ps.student_id AND cm.status = 'active'
             WHERE ps.activity_id = a.id AND ps.student_id = ? AND (
               (ps.source_kind = 'class' AND EXISTS (SELECT 1 FROM cgm_collection_classes cc WHERE cc.collection_id = a.collection_id AND cc.class_id = ps.source_class_id AND cc.status = 'active'))
               OR (ps.source_kind = 'group' AND EXISTS (
                 SELECT 1 FROM cgm_collection_groups cg
                 JOIN cgm_groups source_group ON source_group.id = cg.group_id AND source_group.status = 'active'
                 JOIN cgm_activities source_activity ON source_activity.id = cg.source_activity_id AND source_activity.status IN ('open','published','active','completed')
                 JOIN cgm_group_assignments source_assignment ON source_assignment.group_id = cg.group_id AND source_assignment.activity_id = cg.source_activity_id AND source_assignment.student_id = ps.student_id AND source_assignment.status = 'active'
                 WHERE cg.collection_id = a.collection_id AND cg.group_id = ps.source_group_id AND cg.source_class_id = ps.source_class_id AND cg.status = 'active'
               ))
             ))
         ORDER BY a.created_at DESC, a.id DESC`
      ).bind(Number(student.id), collectionId, Number(student.id), Number(student.id)).all<any>();
      return c.json({ success: true, data: { ...data, sharedActivities: (activities.results || []).map((row: any) => ({
        id: Number(row.id), name: row.name, type: row.type, description: row.description,
        status: row.status, strategy: row.assignment_strategy, assigned: Boolean(row.assigned),
      })) } });
    } catch (error) { return respondError(c, error); }
  });

  app.get('/api/cgm/phantom/collections', async (c: any) => {
    const check = await requireCgmPhantom(c);
    if (check.error) return check.error;
    const status = String(c.req.query('status') || 'pending');
    if (!['pending', 'active', 'rejected', 'suspended', 'archived'].includes(status)) return bad(c, 'Unsupported collection status.');
    try {
      const pending = await listPendingCollections(c.env.DB, status);
      const data = await Promise.all(pending.map(async (collection: any) => ({
        ...collection,
        sources: await listCollectionSources(c.env.DB, Number(collection.id), false),
      })));
      return c.json({ success: true, data });
    } catch (error) { return respondError(c, error); }
  });

  app.post('/api/cgm/phantom/collections/:id/review', async (c: any) => {
    const check = await requireCgmPhantom(c);
    if (check.error) return check.error;
    try {
      const body = await readBody(c);
      const decision = String(body.decision || '');
      if (!['approve', 'reject', 'suspend', 'reinstate'].includes(decision)) return bad(c, 'Unsupported review decision.');
      const data = await reviewCollection(c.env.DB, integerParam(c.req.param('id')), check.member, decision as 'approve' | 'reject' | 'suspend' | 'reinstate', String(body.reason || ''));
      return c.json({ success: true, data });
    } catch (error) { return respondError(c, error); }
  });
};
