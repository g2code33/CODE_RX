import type { Hono } from 'hono';
import { assertCollectionAuthority, collectionSourceClassIds, getCollection } from './collections';
import { auditCgm, bad, memberFromRequest, readBody, requireClassPermission } from './service';
import { defaultActivityConfig, groupLabel, sanitizeActivityConfig } from './core';
import { ensureSharedActivitySchema, resolveCollectionParticipants } from './sharedActivities';

type CgmApp = Hono<any>;
type Strategy = 'manual' | 'balanced' | 'randomized' | 'equal_probability';

const sourceCaption = (source: any) => source.kind === 'class'
  ? `${source.className} · ${source.classCode}`
  : `${source.groupName || 'Original group'} · ${source.activityName} · ${source.className}`;

export const registerCgmCollectionActivityRoutes = (app: CgmApp) => {
  const authorizeCollection = async (c: any, member: any, collectionId: number, permissions: Array<'view_roster' | 'manage_activities' | 'generate_groups' | 'move_students'>) => {
    await ensureSharedActivitySchema(c.env.DB);
    const collection = await getCollection(c.env.DB, collectionId);
    if (collection.status !== 'active') return { error: bad(c, 'Only an active approved collection can host activities.', 409) };
    const classIds = await collectionSourceClassIds(c.env.DB, collectionId);
    if (!classIds.length) return { error: bad(c, 'This collection has no active source classes.', 409) };
    if (!member.isPhantom && permissions.includes('manage_collections')) {
      try { await assertCollectionAuthority(c.env.DB, member, classIds); }
      catch (error: any) { return { error: bad(c, String(error?.message || 'Collection source authority is required.'), Number(error?.status || 403) as any) }; }
    }
    if (!member.isPhantom) {
      for (const permission of [...new Set(permissions)]) {
        for (const classId of [...new Set(classIds.map(Number))]) {
          const guard = await requireClassPermission(c, member, classId, permission);
          if (!guard.ok) return { error: guard.response };
        }
      }
    }
    return { collection, classIds: [...new Set(classIds.map(Number))] };
  };

  app.get('/api/cgm/collections/:id/activities', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const collectionId = Number(c.req.param('id'));
    const authorized = await authorizeCollection(c, member, collectionId, ['view_roster']);
    if (authorized.error) return authorized.error;
    const rows = await c.env.DB.prepare(
      `SELECT a.id, a.collection_id, a.class_id, a.name, a.type, a.description, a.status,
              a.assignment_strategy, a.config_json, a.created_by_label, a.created_at,
              a.published_at, a.completed_at,
              (SELECT COUNT(*) FROM cgm_activity_eligible e WHERE e.activity_id = a.id) AS eligible_count,
              (SELECT COUNT(*) FROM cgm_groups g WHERE g.activity_id = a.id AND g.status = 'active') AS group_count,
              (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.activity_id = a.id AND ga.status = 'active') AS assigned_count
       FROM cgm_activities a WHERE a.scope_kind = 'collection' AND a.collection_id = ?
       ORDER BY a.created_at DESC, a.id DESC LIMIT 100`
    ).bind(collectionId).all<any>();
    return c.json({ success: true, data: (rows.results || []).map((row: any) => ({
      id: Number(row.id), collectionId: Number(row.collection_id), hostClassId: Number(row.class_id),
      name: row.name, type: row.type, description: row.description, status: row.status,
      assignmentStrategy: row.assignment_strategy, createdBy: row.created_by_label || 'Organizer', createdAt: row.created_at,
      publishedAt: row.published_at, completedAt: row.completed_at,
      eligibleCount: Number(row.eligible_count || 0), groupCount: Number(row.group_count || 0), assignedCount: Number(row.assigned_count || 0),
      config: sanitizeActivityConfig(JSON.parse(row.config_json || '{}')),
    })) });
  });

  app.post('/api/cgm/collections/:id/participants/preview', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const collectionId = Number(c.req.param('id'));
    const authorized = await authorizeCollection(c, member, collectionId, ['view_roster']);
    if (authorized.error) return authorized.error;
    const participants = await resolveCollectionParticipants(c.env.DB, collectionId);
    return c.json({ success: true, data: {
      collectionId, kind: authorized.collection.kind, total: participants.length,
      students: participants.map((participant) => ({
        studentId: participant.studentId,
        fullName: participant.fullName,
        sources: participant.sources.map((source) => ({ ...source, label: sourceCaption(source) })),
      })),
    } });
  });

  app.post('/api/cgm/collections/:id/activities', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const collectionId = Number(c.req.param('id'));
    const authorized = await authorizeCollection(c, member, collectionId, ['view_roster', 'manage_activities', 'manage_collections']);
    if (authorized.error) return authorized.error;
    const body = await readBody(c);
    const name = String(body.name || '').trim().slice(0, 160);
    if (!name) return bad(c, 'Name the shared activity.');
    const strategy = String(body.strategy || '') as Strategy;
    if (!['manual', 'balanced', 'randomized', 'equal_probability'].includes(strategy)) return bad(c, 'Choose a supported grouping mode.');
    const groupCount = Math.floor(Number(body.groupCount));
    if (!Number.isInteger(groupCount) || groupCount < 2 || groupCount > 50) return bad(c, 'Choose between 2 and 50 activity groups.');
    const participants = await resolveCollectionParticipants(c.env.DB, collectionId);
    const eligibleById = new Map(participants.map((participant) => [participant.studentId, participant]));
    const rawIds = Array.isArray(body.participantIds) ? body.participantIds : [];
    const participantIds = [...new Set(rawIds.map((value: unknown) => Number(value)).filter((id: number) => Number.isSafeInteger(id) && id > 0))];
    if (!participantIds.length) return bad(c, 'Select at least one eligible participant.');
    if (participantIds.some((id) => !eligibleById.has(id))) return bad(c, 'One or more participants are no longer eligible for this collection.', 403);
    if (participantIds.length > 2000) return bad(c, 'A shared activity can include at most 2,000 participants.');

    const hostClassId = authorized.classIds[0];
    const base = defaultActivityConfig();
    const config = sanitizeActivityConfig({
      ...base,
      ...(body.config && typeof body.config === 'object' ? body.config : {}),
      method: strategy === 'equal_probability' ? 'random' : 'automatic',
      groupCount,
      targetGroupSize: null,
      eligibility: 'selected',
      // Collection attendance is independent and activity-scoped. Other
      // class/group governance features remain outside the shared workspace.
      attendanceEnabled: body.attendanceEnabled === true,
      whatsappEnabled: false,
      leaderPermissions: [],
      assistantsAllowed: false,
    });
    const activityResult = await c.env.DB.prepare(
      `INSERT INTO cgm_activities
        (class_id, scope_kind, collection_id, assignment_strategy, name, type, description, config_json,
         created_by_profile_id, created_by_label)
       VALUES (?, 'collection', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      hostClassId, collectionId, strategy, name,
      String(body.type || 'shared-learning').trim().slice(0, 30) || 'shared-learning',
      String(body.description || '').trim().slice(0, 2000), JSON.stringify(config), member.profileId, member.name,
    ).run();
    const activityId = Number(activityResult.meta.last_row_id || 0);
    if (!activityId) return bad(c, 'The shared activity could not be created.', 500);
    const statements = [] as D1PreparedStatement[];
    try {
      for (const studentId of participantIds) {
        statements.push(c.env.DB.prepare('INSERT OR IGNORE INTO cgm_activity_eligible (activity_id, student_id) VALUES (?, ?)').bind(activityId, studentId));
        const participant = eligibleById.get(studentId)!;
        for (const source of participant.sources) {
          statements.push(c.env.DB.prepare(
            `INSERT OR IGNORE INTO cgm_activity_participant_sources
              (activity_id, student_id, source_kind, source_id, source_class_id, source_group_id)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).bind(activityId, studentId, source.kind, source.id, source.classId, source.groupId));
          if (statements.length >= 80) await c.env.DB.batch(statements.splice(0));
        }
        if (statements.length >= 80) await c.env.DB.batch(statements.splice(0));
      }
      if (statements.length) await c.env.DB.batch(statements.splice(0));
    } catch (error) {
      await c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM cgm_activity_participant_sources WHERE activity_id = ?').bind(activityId),
        c.env.DB.prepare('DELETE FROM cgm_activity_eligible WHERE activity_id = ?').bind(activityId),
        c.env.DB.prepare('DELETE FROM cgm_activities WHERE id = ?').bind(activityId),
      ]);
      console.error('[code-rx] collection activity creation rolled back:', error);
      return bad(c, 'The shared activity could not be saved completely. No activity was kept.', 500);
    }
    await auditCgm(c.env.DB, {
      actorType: 'organizer', actorLabel: member.name, actorProfileId: member.profileId,
      action: 'cgm.collection_activity.created', entityType: 'activity', entityId: activityId,
      classId: hostClassId, activityId,
      context: { collectionId, strategy, eligibleCount: participantIds.length, groupCount, hostClassId },
    });
    return c.json({ success: true, data: { activityId, collectionId, hostClassId, scopeKind: 'collection', strategy, eligibleCount: participantIds.length } }, 201);
  });
};
