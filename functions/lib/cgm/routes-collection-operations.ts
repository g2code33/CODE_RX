import type { Hono } from 'hono';
import { collectionSourceClassIds } from './collections';
import { ensureSharedActivitySchema, resolveCollectionParticipants, requireHistoricalActivityPermission } from './sharedActivities';
import { auditCgm, bad, memberFromRequest, notifyStudent, readBody, requireClassPermission, studentFromRequest } from './service';

type CgmApp = Hono<any>;
type AudienceKind = 'collection' | 'classes' | 'groups' | 'participants';
const positiveIds = (value: unknown, max = 2000): number[] | null => {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) return null;
  const ids = value.map(Number);
  if (ids.some((id) => !Number.isSafeInteger(id) || id < 1)) return null;
  return [...new Set(ids)];
};
const historicalClassIds = async (db: D1Database, collectionId: number) => {
  const rows = await db.prepare(
    `SELECT class_id AS id FROM cgm_collection_classes WHERE collection_id = ?
     UNION SELECT source_class_id AS id FROM cgm_collection_groups WHERE collection_id = ?`
  ).bind(collectionId, collectionId).all<{ id: number }>();
  return [...new Set((rows.results || []).map((row) => Number(row.id)))];
};
const requireCollectionPermissions = async (c: any, member: any, collectionId: number, permissions: string[], allowHistorical = false) => {
  const collection = await c.env.DB.prepare('SELECT id, kind, status FROM cgm_collections WHERE id = ?').bind(collectionId).first<any>();
  if (!collection) return { error: bad(c, 'Collection not found.', 404) };
  if (!allowHistorical && collection.status !== 'active') return { error: bad(c, 'Collection must be active for this operation.', 409) };
  const classIds = allowHistorical
    ? await historicalClassIds(c.env.DB, collectionId)
    : await collectionSourceClassIds(c.env.DB, collectionId);
  if (!classIds.length) return { error: bad(c, 'No authorised source classes are available.', 409) };
  if (!member.isPhantom) {
    for (const permission of [...new Set(permissions)]) {
      for (const classId of classIds) {
        const guard = await requireClassPermission(c, member, classId, permission as any);
        if (!guard.ok) return { error: guard.response };
      }
    }
  }
  return { collection, classIds };
};
const collectionAudit = async (db: D1Database, member: any, collectionId: number, action: string, entityId: number, context: unknown) => {
  await db.prepare(
    `INSERT INTO cgm_collection_audit
       (collection_id, actor_type, actor_profile_id, actor_label, action, entity_type, entity_id, context_json)
     VALUES (?, ?, ?, ?, ?, 'shared_operation', ?, ?)`
  ).bind(collectionId, member.isPhantom ? 'phantom' : 'organizer', member.profileId || null, member.name,
    action, String(entityId), JSON.stringify(context || {})).run();
};

export const registerCgmCollectionOperationRoutes = (app: CgmApp) => {
  app.get('/api/cgm/collections/:id/announcements', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const collectionId = Number(c.req.param('id'));
    const access = await requireCollectionPermissions(c, member, collectionId, ['view_roster', 'manage_announcements'], true);
    if (access.error) return access.error;
    const rows = await c.env.DB.prepare(
      `SELECT a.id, a.collection_id, a.title, a.body, a.audience_kind, a.audience_json,
              a.created_by_label, a.created_at,
              (SELECT COUNT(*) FROM cgm_collection_announcement_recipients r WHERE r.announcement_id = a.id) AS recipient_count
       FROM cgm_collection_announcements a WHERE a.collection_id = ? ORDER BY a.id DESC LIMIT 100`
    ).bind(collectionId).all<any>();
    return c.json({ success: true, data: (rows.results || []).map((row: any) => ({
      id: Number(row.id), title: row.title, body: row.body, audienceKind: row.audience_kind,
      audience: JSON.parse(row.audience_json || '{}'), createdBy: row.created_by_label,
      createdAt: row.created_at, recipientCount: Number(row.recipient_count || 0),
    })) });
  });

  app.post('/api/cgm/collections/:id/announcements', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const collectionId = Number(c.req.param('id'));
    const access = await requireCollectionPermissions(c, member, collectionId, ['view_roster', 'manage_announcements']);
    if (access.error) return access.error;
    const body = await readBody(c);
    const title = String(body.title || '').trim().slice(0, 180);
    const message = String(body.body || '').trim().slice(0, 2000);
    const audience = body.audience && typeof body.audience === 'object' ? body.audience : {};
    const kind = String(audience.kind || 'collection') as AudienceKind;
    if (!title || !message) return bad(c, 'Add an announcement title and message.');
    if (!['collection', 'classes', 'groups', 'participants'].includes(kind)) return bad(c, 'Choose a valid audience.');
    const participants = await resolveCollectionParticipants(c.env.DB, collectionId);
    if (!participants.length) return bad(c, 'This collection currently has no eligible participants.', 409);
    let targetIds: number[] = [];
    if (kind === 'classes') {
      const ids = positiveIds(audience.classIds, 50);
      if (!ids) return bad(c, 'Choose one or more source classes.');
      const valid = new Set(access.classIds.map(Number));
      if (ids.some((id) => !valid.has(id))) return bad(c, 'One or more classes are not active sources in this collection.', 403);
      targetIds = ids;
    } else if (kind === 'groups') {
      const ids = positiveIds(audience.groupIds, 50);
      if (!ids) return bad(c, 'Choose one or more source groups.');
      const links = await c.env.DB.prepare(
        `SELECT group_id FROM cgm_collection_groups WHERE collection_id = ? AND status = 'active'`
      ).bind(collectionId).all<{ group_id: number }>();
      const valid = new Set((links.results || []).map((row) => Number(row.group_id)));
      if (ids.some((id) => !valid.has(id))) return bad(c, 'One or more groups are not active sources in this collection.', 403);
      targetIds = ids;
    } else if (kind === 'participants') {
      const ids = positiveIds(audience.participantIds);
      if (!ids) return bad(c, 'Choose one or more eligible participants.');
      const valid = new Set(participants.map((participant) => participant.studentId));
      if (ids.some((id) => !valid.has(id))) return bad(c, 'One or more participants are no longer eligible.', 403);
      targetIds = ids;
    }
    const validRecipients = participants.map((participant) => {
      const paths = kind === 'collection' ? participant.sources
        : kind === 'classes' ? participant.sources.filter((source) => targetIds.includes(source.classId))
        : kind === 'groups' ? participant.sources.filter((source) => source.kind === 'group' && targetIds.includes(source.id))
        : targetIds.includes(participant.studentId) ? participant.sources : [];
      return { participant, paths };
    }).filter((entry) => entry.paths.length);
    if (!validRecipients.length) return bad(c, 'The selected audience has no eligible participants.', 409);
    const audienceJson = JSON.stringify({ kind, classIds: kind === 'classes' ? targetIds : [], groupIds: kind === 'groups' ? targetIds : [], participantIds: kind === 'participants' ? targetIds : [] });
    const created = await c.env.DB.prepare(
      `INSERT INTO cgm_collection_announcements
         (collection_id, title, body, audience_kind, audience_json, created_by_profile_id, created_by_label)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(collectionId, title, message, kind, audienceJson, member.profileId || null, member.name).run();
    const announcementId = Number(created.meta.last_row_id || 0);
    if (!announcementId) return bad(c, 'The announcement could not be created.', 500);
    try {
      for (const entry of validRecipients) {
        const sourcePaths = entry.paths.map((source) => ({ kind: source.kind, sourceId: source.id, classId: source.classId, groupId: source.groupId }));
        await c.env.DB.prepare(
          `INSERT OR IGNORE INTO cgm_collection_announcement_recipients (announcement_id, student_id, source_paths_json)
           VALUES (?, ?, ?)`
        ).bind(announcementId, entry.participant.studentId, JSON.stringify(sourcePaths)).run();
      }
    } catch (error) {
      await c.env.DB.prepare('DELETE FROM cgm_collection_announcement_recipients WHERE announcement_id = ?').bind(announcementId).run();
      await c.env.DB.prepare('DELETE FROM cgm_collection_announcements WHERE id = ?').bind(announcementId).run();
      console.error('[code-rx] shared announcement recipient snapshot rolled back:', error);
      return bad(c, 'The announcement could not be saved.', 500);
    }
    // Keep the collection post as the authoritative notice. Push/in-app alerts
    // are best-effort and deduplicated; a mail/push failure must not expose a
    // dangling notification or delete the already-visible announcement.
    for (const entry of validRecipients) {
      try {
        await notifyStudent(c.env.DB, entry.participant.studentId, 'general', title,
          `${message}\n\nShared in a CODE Rx collection workspace.`, `/api/cgm/student/collections/${collectionId}/announcements`,
          `cgm.collection.announcement.${announcementId}`, c.env);
      } catch (error) {
        console.error('[code-rx] collection announcement notification failed:', announcementId, entry.participant.studentId, error);
      }
    }
    await collectionAudit(c.env.DB, member, collectionId, 'cgm.collection.announcement.created', announcementId,
      { audienceKind: kind, targetCount: targetIds.length, uniqueRecipientCount: validRecipients.length });
    await auditCgm(c.env.DB, {
      actorType: member.isPhantom ? 'phantom' : 'organizer', actorLabel: member.name, actorProfileId: member.profileId || null,
      action: 'cgm.collection.announcement.created', entityType: 'collection_announcement', entityId: announcementId,
      classId: access.classIds[0], context: { collectionId, audienceKind: kind, uniqueRecipientCount: validRecipients.length },
    });
    return c.json({ success: true, data: { announcementId, collectionId, audienceKind: kind, recipientCount: validRecipients.length } }, 201);
  });

  app.get('/api/cgm/collections/:id/reports', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const collectionId = Number(c.req.param('id'));
    const collection = await c.env.DB.prepare('SELECT id, status FROM cgm_collections WHERE id = ?').bind(collectionId).first<any>();
    if (!collection) return bad(c, 'Collection not found.', 404);
    const activityId = c.req.query('activityId') ? Number(c.req.query('activityId')) : null;
    const activity = activityId ? await c.env.DB.prepare(
      `SELECT id, class_id, collection_id, scope_kind, name, status FROM cgm_activities WHERE id = ? AND collection_id = ? AND scope_kind = 'collection'`
    ).bind(activityId, collectionId).first<any>() : null;
    if (activityId && !activity) return bad(c, 'Shared activity not found.', 404);
    const access = activity
      ? await requireHistoricalActivityPermission(c, member, activity, 'generate_reports')
      : await requireCollectionPermissions(c, member, collectionId, ['generate_reports'], true).then((result: any) => result.error ? { ok: false, response: result.error } : { ok: true });
    if (access && 'error' in access) return access.error;
    if (access && 'response' in access) return access.response;
    let eligibleIds: number[];
    if (collection.status === 'active') {
      const live = await resolveCollectionParticipants(c.env.DB, collectionId);
      if (activityId) {
        const activityEligible = await c.env.DB.prepare('SELECT student_id FROM cgm_activity_eligible WHERE activity_id = ?').bind(activityId).all<any>();
        const selected = new Set((activityEligible.results || []).map((row: any) => Number(row.student_id)));
        eligibleIds = live.map((row) => row.studentId).filter((id) => selected.has(id));
      } else eligibleIds = live.map((row) => row.studentId);
    } else {
      const rows = await c.env.DB.prepare(
        `SELECT DISTINCT e.student_id FROM cgm_activity_eligible e JOIN cgm_activities a ON a.id = e.activity_id
         WHERE a.collection_id = ? ${activityId ? 'AND a.id = ?' : ''}`
      ).bind(...(activityId ? [collectionId, activityId] : [collectionId])).all<any>();
      eligibleIds = (rows.results || []).map((row: any) => Number(row.student_id));
    }
    const activityWhere = activityId ? 'AND a.id = ?' : '';
    const assignmentParams = activityId ? [collectionId, activityId] : [collectionId];
    const assignedRows = await c.env.DB.prepare(
      `SELECT DISTINCT ga.student_id, ga.activity_id FROM cgm_group_assignments ga
       JOIN cgm_activities a ON a.id = ga.activity_id
       WHERE a.collection_id = ? ${activityWhere} AND ga.status = 'active'`
    ).bind(...assignmentParams).all<any>();
    const attendanceRows = await c.env.DB.prepare(
      `SELECT DISTINCT r.student_id, r.session_id, sess.activity_id, r.status
       FROM cgm_attendance_records r JOIN cgm_attendance_sessions sess ON sess.id = r.session_id
       JOIN cgm_activities a ON a.id = sess.activity_id
       WHERE a.collection_id = ? ${activityWhere}`
    ).bind(...assignmentParams).all<any>();
    const participating = new Set<number>([
      ...(assignedRows.results || []).map((row: any) => Number(row.student_id)),
      ...(attendanceRows.results || []).map((row: any) => Number(row.student_id)),
    ]);
    const rosterRows = await c.env.DB.prepare(
      `SELECT s.attendance_session_id, s.student_id, s.source_class_id, s.source_group_id, cl.name AS class_name,
              r.status AS attendance_status, sess.activity_id, sess.group_id
       FROM cgm_collection_attendance_sources s
       JOIN cgm_attendance_sessions sess ON sess.id = s.attendance_session_id
       JOIN cgm_activities a ON a.id = sess.activity_id
       JOIN cgm_classes cl ON cl.id = s.source_class_id
       LEFT JOIN cgm_attendance_records r ON r.session_id = sess.id AND r.student_id = s.student_id
       WHERE a.collection_id = ? ${activityWhere}`
    ).bind(...assignmentParams).all<any>();
    const sessions = await c.env.DB.prepare(
      `SELECT sess.id, sess.title, sess.session_date, sess.status, a.id AS activity_id, a.name AS activity_name
       FROM cgm_attendance_sessions sess JOIN cgm_activities a ON a.id = sess.activity_id
       WHERE a.collection_id = ? ${activityWhere} ORDER BY sess.session_date DESC, sess.id DESC`
    ).bind(...assignmentParams).all<any>();
    const activityRows = await c.env.DB.prepare(
      `SELECT a.id, a.name, a.status, a.type, a.created_at, a.completed_at,
              COUNT(DISTINCT ga.student_id) AS assigned_students
       FROM cgm_activities a LEFT JOIN cgm_group_assignments ga ON ga.activity_id = a.id AND ga.status = 'active'
       WHERE a.collection_id = ? ${activityWhere}
       GROUP BY a.id ORDER BY a.created_at DESC, a.id DESC`
    ).bind(...assignmentParams).all<any>();
    const statusCounts = new Map<string, number>();
    const classMap = new Map<number, any>();
    const groupMap = new Map<string, any>();
    for (const row of rosterRows.results || []) {
      const status = String(row.attendance_status || 'unrecorded');
      statusCounts.set(status, (statusCounts.get(status) || 0) + 1);
      const classId = Number(row.source_class_id);
      let classEntry = classMap.get(classId);
      if (!classEntry) {
        classEntry = { classId, className: row.class_name, eligibleStudentIds: new Set<number>(), rosterSlots: 0, recorded: 0, present: 0, late: 0, absent: 0, excused: 0 };
        classMap.set(classId, classEntry);
      }
      classEntry.eligibleStudentIds.add(Number(row.student_id));
      classEntry.rosterSlots += 1;
      if (row.attendance_status) {
        classEntry.recorded += 1;
        if (row.attendance_status === 'present') classEntry.present += 1;
        if (row.attendance_status === 'late') classEntry.late += 1;
        if (row.attendance_status === 'absent') classEntry.absent += 1;
        if (row.attendance_status === 'excused') classEntry.excused += 1;
      }
      if (row.source_group_id) {
        const groupId = Number(row.source_group_id);
        const key = `${classId}:${groupId}`;
        let groupEntry = groupMap.get(key);
        if (!groupEntry) {
          groupEntry = { classId, groupId, studentIds: new Set<number>(), attendanceSlots: 0, recorded: 0, present: 0, late: 0, absent: 0, excused: 0 };
          groupMap.set(key, groupEntry);
        }
        groupEntry.studentIds.add(Number(row.student_id));
        groupEntry.attendanceSlots += 1;
        if (row.attendance_status) {
          groupEntry.recorded += 1;
          if (row.attendance_status === 'present') groupEntry.present += 1;
          if (row.attendance_status === 'late') groupEntry.late += 1;
          if (row.attendance_status === 'absent') groupEntry.absent += 1;
          if (row.attendance_status === 'excused') groupEntry.excused += 1;
        }
      }
    }
    const uniqueAttendanceSlots = [...new Map((rosterRows.results || []).map((row: any) => [
      `${row.attendance_session_id}:${row.student_id}`, row,
    ])).values()];
    statusCounts.clear();
    for (const row of uniqueAttendanceSlots) {
      const status = String(row.attendance_status || 'unrecorded');
      statusCounts.set(status, (statusCounts.get(status) || 0) + 1);
    }
    const assignedPairs = (assignedRows.results || []).length;
    const rosterSlots = uniqueAttendanceSlots.length;
    const attended = uniqueAttendanceSlots.filter((row: any) => ['present', 'late'].includes(String(row.attendance_status))).length;
    return c.json({ success: true, data: {
      scope: 'collection', collectionId, collectionStatus: collection.status,
      activity: activity ? { id: Number(activity.id), name: activity.name, status: activity.status } : null,
      eligibleStudents: eligibleIds.length,
      participatingStudents: participating.size,
      attendance: { eligibleSlots: rosterSlots, recordedSlots: [...(rosterRows.results || [])].filter((row: any) => row.attendance_status).length,
        present: statusCounts.get('present') || 0, late: statusCounts.get('late') || 0,
        absent: statusCounts.get('absent') || 0, excused: statusCounts.get('excused') || 0,
        unrecorded: statusCounts.get('unrecorded') || 0,
        attendanceRate: rosterSlots ? Number((attended / rosterSlots * 100).toFixed(1)) : null,
        rateDefinition: 'present plus late records divided by collection attendance roster slots; excused is reported separately' },
      activities: { total: (activityRows.results || []).length,
        completed: (activityRows.results || []).filter((row: any) => row.status === 'completed').length,
        items: activityRows.results || [] },
      groupParticipation: { assignedActivityStudentPairs: assignedPairs, groups: (await c.env.DB.prepare(
        `SELECT a.id AS activity_id, a.name AS activity_name, g.id AS group_id, g.name AS group_name,
                COUNT(DISTINCT ga.student_id) AS student_count
         FROM cgm_groups g JOIN cgm_activities a ON a.id = g.activity_id
         LEFT JOIN cgm_group_assignments ga ON ga.group_id = g.id AND ga.status = 'active'
         WHERE a.collection_id = ? ${activityWhere} AND g.status = 'active'
         GROUP BY a.id, g.id ORDER BY a.id, g.position`
      ).bind(...assignmentParams).all<any>()).results || [] },
      bySourceClass: [...classMap.values()].map((entry) => ({ ...entry, eligibleStudents: entry.eligibleStudentIds.size, eligibleStudentIds: undefined })),
      bySourceGroup: [...groupMap.values()].map((entry) => ({ ...entry, students: entry.studentIds.size, studentIds: undefined })),
      sessions: sessions.results || [],
      distinctCountNote: 'Collection totals count each existing student identity once. Per-class/per-source-group rows show source attribution and may overlap; do not sum them to derive collection totals.',
    } });
  });

  app.post('/api/cgm/activities/:id/collection-attendance-sessions', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    await ensureSharedActivitySchema(c.env.DB);
    const activityId = Number(c.req.param('id'));
    const activity = await c.env.DB.prepare(
      `SELECT id, class_id, collection_id, scope_kind, status, config_json, name FROM cgm_activities WHERE id = ?`
    ).bind(activityId).first<any>();
    if (!activity || activity.scope_kind !== 'collection' || !activity.collection_id) return bad(c, 'Shared activity not found.', 404);
    if (!['open', 'published', 'active'].includes(activity.status)) return bad(c, 'Attendance can only be opened for a live shared activity.', 409);
    const permission = await requireHistoricalActivityPermission(c, member, activity, 'manage_attendance');
    if (!permission.ok) return permission.response;
    let config: any = {};
    try { config = JSON.parse(activity.config_json || '{}'); } catch { config = {}; }
    if (!config.attendanceEnabled) return bad(c, 'Attendance is disabled for this activity.', 409);
    const body = await readBody(c);
    const title = String(body.title || '').trim().slice(0, 160);
    const sessionDate = String(body.sessionDate || '').trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(sessionDate) || Number.isNaN(Date.parse(`${sessionDate}T00:00:00Z`))) return bad(c, 'Give the session a title and a date (YYYY-MM-DD).');
    const eligible = await c.env.DB.prepare('SELECT student_id FROM cgm_activity_eligible WHERE activity_id = ?').bind(activityId).all<any>();
    const studentIds = [...new Set((eligible.results || []).map((row: any) => Number(row.student_id)).filter((id: number) => Number.isSafeInteger(id) && id > 0))];
    if (!studentIds.length) return bad(c, 'This activity has no eligible participants.', 409);
    const sources = await c.env.DB.prepare('SELECT student_id, source_kind, source_id, source_class_id, source_group_id FROM cgm_activity_participant_sources WHERE activity_id = ?').bind(activityId).all<any>();
    const result = await c.env.DB.prepare(
      `INSERT INTO cgm_attendance_sessions (activity_id, group_id, title, session_date, created_by_label) VALUES (?, NULL, ?, ?, ?)`
    ).bind(activityId, title, sessionDate, member.name).run();
    const sessionId = Number(result.meta.last_row_id || 0);
    if (!sessionId) return bad(c, 'Attendance session could not be created.', 500);
    try {
      const sourceRows = sources.results || [];
      for (const studentId of studentIds) {
        const studentSources = sourceRows.filter((row: any) => Number(row.student_id) === studentId);
        for (const source of studentSources) await c.env.DB.prepare(
          `INSERT OR IGNORE INTO cgm_collection_attendance_sources
            (attendance_session_id, student_id, source_kind, source_id, source_class_id, source_group_id)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(sessionId, studentId, source.source_kind, source.source_id, source.source_class_id, source.source_group_id || null).run();
        if (!studentSources.length) {
          await c.env.DB.prepare(
            `INSERT INTO cgm_collection_attendance_sources
              (attendance_session_id, student_id, source_kind, source_id, source_class_id, source_group_id)
             VALUES (?, ?, 'class', ?, ?, NULL)`
          ).bind(sessionId, studentId, Number(activity.class_id), Number(activity.class_id)).run();
        }
      }
    } catch (error) {
      await c.env.DB.prepare('DELETE FROM cgm_collection_attendance_sources WHERE attendance_session_id = ?').bind(sessionId).run();
      await c.env.DB.prepare('DELETE FROM cgm_attendance_sessions WHERE id = ?').bind(sessionId).run();
      console.error('[code-rx] collection attendance roster rollback:', error);
      return bad(c, 'Attendance session could not be created.', 500);
    }
    await collectionAudit(c.env.DB, member, Number(activity.collection_id), 'cgm.collection.attendance_session.created', sessionId,
      { activityId, eligibleStudentCount: studentIds.length, sourcePathCount: (sources.results || []).length });
    return c.json({ success: true, data: { sessionId, eligibleStudents: studentIds.length } }, 201);
  });

  app.get('/api/cgm/attendance-sessions/:id/collection', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const sessionId = Number(c.req.param('id'));
    const session = await c.env.DB.prepare(
      `SELECT sess.*, a.class_id, a.collection_id, a.scope_kind, a.name AS activity_name
       FROM cgm_attendance_sessions sess JOIN cgm_activities a ON a.id = sess.activity_id WHERE sess.id = ?`
    ).bind(sessionId).first<any>();
    if (!session || session.scope_kind !== 'collection' || !session.collection_id) return bad(c, 'Attendance session not found.', 404);
    const access = await requireHistoricalActivityPermission(c, member, session, 'manage_attendance');
    if (!access.ok) return access.response;
    const rows = await c.env.DB.prepare(
      `SELECT src.student_id, s.full_name, r.id AS record_id, r.status, r.note, r.recorded_at,
              r.original_status, r.corrected_at, r.correction_reason
       FROM cgm_collection_attendance_sources src JOIN cgm_students s ON s.id = src.student_id
       LEFT JOIN cgm_attendance_records r ON r.session_id = src.attendance_session_id AND r.student_id = src.student_id
       WHERE src.attendance_session_id = ? GROUP BY src.student_id ORDER BY s.full_name`
    ).bind(sessionId).all<any>();
    const sourceRows = await c.env.DB.prepare(
      `SELECT student_id, source_kind, source_id, source_class_id, source_group_id FROM cgm_collection_attendance_sources WHERE attendance_session_id = ?`
    ).bind(sessionId).all<any>();
    const history = await c.env.DB.prepare(
      `SELECT id, student_id, action, old_status, new_status, reason, actor_label, occurred_at, source_paths_json
       FROM cgm_collection_attendance_events WHERE attendance_session_id = ? ORDER BY id DESC LIMIT 2000`
    ).bind(sessionId).all<any>();
    return c.json({ success: true, data: { session: { id: sessionId, title: session.title, sessionDate: session.session_date, status: session.status, activityId: Number(session.activity_id), activityName: session.activity_name }, students: (rows.results || []).map((row: any) => ({
      studentId: Number(row.student_id), recordId: row.record_id ? Number(row.record_id) : null, fullName: row.full_name, status: row.status || null, note: row.note || null,
      recordedAt: row.recorded_at || null, corrected: Boolean(row.corrected_at), originalStatus: row.original_status || null,
      sources: (sourceRows.results || []).filter((source: any) => Number(source.student_id) === Number(row.student_id)).map((source: any) => ({ kind: source.source_kind, id: Number(source.source_id), classId: Number(source.source_class_id), groupId: source.source_group_id ? Number(source.source_group_id) : null })),
    })), history: (history.results || []).map((event: any) => ({
      id: Number(event.id), studentId: Number(event.student_id), action: event.action,
      oldStatus: event.old_status || null, newStatus: event.new_status, reason: event.reason || null,
      actor: event.actor_label, occurredAt: event.occurred_at, sources: JSON.parse(event.source_paths_json || '[]'),
    })) } });
  });

  app.post('/api/cgm/attendance-sessions/:id/collection-records', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const sessionId = Number(c.req.param('id'));
    const session = await c.env.DB.prepare(
      `SELECT sess.*, a.class_id, a.collection_id, a.scope_kind FROM cgm_attendance_sessions sess
       JOIN cgm_activities a ON a.id = sess.activity_id WHERE sess.id = ?`
    ).bind(sessionId).first<any>();
    if (!session || session.scope_kind !== 'collection' || !session.collection_id) return bad(c, 'Attendance session not found.', 404);
    const access = await requireHistoricalActivityPermission(c, member, session, 'manage_attendance');
    if (!access.ok) return access.response;
    if (session.status !== 'open') return bad(c, 'This session is closed.', 409);
    const body = await readBody(c);
    const records = Array.isArray(body.records) ? body.records.slice(0, 1000) : [];
    let saved = 0;
    for (const item of records) {
      const studentId = Number(item.studentId), status = String(item.status || '');
      if (!Number.isSafeInteger(studentId) || !['present', 'absent', 'late', 'excused'].includes(status)) continue;
      const eligible = await c.env.DB.prepare(
        'SELECT 1 FROM cgm_collection_attendance_sources WHERE attendance_session_id = ? AND student_id = ? LIMIT 1'
      ).bind(sessionId, studentId).first();
      if (!eligible) continue;
      const existing = await c.env.DB.prepare('SELECT status FROM cgm_attendance_records WHERE session_id = ? AND student_id = ?').bind(sessionId, studentId).first<any>();
      if (existing) continue;
      const sourceRows = await c.env.DB.prepare(
        `SELECT source_kind, source_id, source_class_id, source_group_id FROM cgm_collection_attendance_sources
         WHERE attendance_session_id = ? AND student_id = ?`
      ).bind(sessionId, studentId).all<any>();
      const sourcePaths = (sourceRows.results || []).map((row: any) => ({ kind: row.source_kind, sourceId: Number(row.source_id), classId: Number(row.source_class_id), groupId: row.source_group_id ? Number(row.source_group_id) : null }));
      const inserted = await c.env.DB.prepare(
        `INSERT OR IGNORE INTO cgm_attendance_records (session_id, student_id, status, note, recorded_by_label)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(sessionId, studentId, status, String(item.note || '').trim().slice(0, 300) || null, member.name).run();
      if (!Number(inserted.meta.changes || 0)) continue;
      await c.env.DB.prepare(
        `INSERT INTO cgm_collection_attendance_events (attendance_session_id, student_id, source_paths_json, action, new_status, actor_profile_id, actor_label)
         VALUES (?, ?, ?, 'recorded', ?, ?, ?)`
      ).bind(sessionId, studentId, JSON.stringify(sourcePaths), status, member.profileId || null, member.name).run();
      saved++;
    }
    await collectionAudit(c.env.DB, member, Number(session.collection_id), 'cgm.collection.attendance.recorded', sessionId, { saved });
    return c.json({ success: true, data: { saved, skipped: Math.max(0, records.length - saved) } });
  });

  app.post('/api/cgm/attendance/records/:id/collection-correct', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const recordId = Number(c.req.param('id'));
    const record = await c.env.DB.prepare(
      `SELECT r.*, sess.id AS attendance_session_id, sess.activity_id, a.class_id, a.collection_id, a.scope_kind
       FROM cgm_attendance_records r JOIN cgm_attendance_sessions sess ON sess.id = r.session_id
       JOIN cgm_activities a ON a.id = sess.activity_id WHERE r.id = ?`
    ).bind(recordId).first<any>();
    if (!record || record.scope_kind !== 'collection' || !record.collection_id) return bad(c, 'Attendance record not found.', 404);
    const access = await requireHistoricalActivityPermission(c, member, record, 'manage_attendance');
    if (!access.ok) return access.response;
    const body = await readBody(c), status = String(body.status || ''), reason = String(body.reason || '').trim().slice(0, 500);
    if (!['present', 'absent', 'late', 'excused'].includes(status)) return bad(c, 'Choose a valid attendance status.');
    if (!reason) return bad(c, 'Record the reason for the correction.');
    const sources = await c.env.DB.prepare('SELECT source_kind, source_id, source_class_id, source_group_id FROM cgm_collection_attendance_sources WHERE attendance_session_id = ? AND student_id = ?').bind(Number(record.attendance_session_id), Number(record.student_id)).all<any>();
    const paths = (sources.results || []).map((row: any) => ({ kind: row.source_kind, sourceId: Number(row.source_id), classId: Number(row.source_class_id), groupId: row.source_group_id ? Number(row.source_group_id) : null }));
    await c.env.DB.prepare(
      `UPDATE cgm_attendance_records SET original_status = COALESCE(original_status, status), status = ?, corrected_by_label = ?, corrected_at = CURRENT_TIMESTAMP, correction_reason = ? WHERE id = ?`
    ).bind(status, member.name, reason, recordId).run();
    await c.env.DB.prepare(
      `INSERT INTO cgm_collection_attendance_events (attendance_session_id, student_id, source_paths_json, action, old_status, new_status, reason, actor_profile_id, actor_label)
       VALUES (?, ?, ?, 'corrected', ?, ?, ?, ?, ?)`
    ).bind(Number(record.attendance_session_id), Number(record.student_id), JSON.stringify(paths), record.status, status, reason, member.profileId || null, member.name).run();
    await collectionAudit(c.env.DB, member, Number(record.collection_id), 'cgm.collection.attendance.corrected', recordId, { from: record.status, to: status, reason });
    return c.json({ success: true });
  });

  app.post('/api/cgm/attendance-sessions/:id/collection-close', async (c: any) => {
    const member = await memberFromRequest(c);
    if (!member) return c.json({ success: false, error: 'Sign in first.' }, 401);
    const sessionId = Number(c.req.param('id'));
    const session = await c.env.DB.prepare(`SELECT sess.*, a.class_id, a.collection_id, a.scope_kind FROM cgm_attendance_sessions sess JOIN cgm_activities a ON a.id = sess.activity_id WHERE sess.id = ?`).bind(sessionId).first<any>();
    if (!session || session.scope_kind !== 'collection' || !session.collection_id) return bad(c, 'Attendance session not found.', 404);
    const access = await requireHistoricalActivityPermission(c, member, session, 'manage_attendance');
    if (!access.ok) return access.response;
    await c.env.DB.prepare(`UPDATE cgm_attendance_sessions SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'`).bind(sessionId).run();
    await collectionAudit(c.env.DB, member, Number(session.collection_id), 'cgm.collection.attendance_session.closed', sessionId, {});
    return c.json({ success: true });
  });

  app.get('/api/cgm/student/collections/:id/announcements', async (c: any) => {
    const student = await studentFromRequest(c);
    if (!student) return c.json({ success: false, error: 'Student session required.' }, 401);
    const collectionId = Number(c.req.param('id'));
    const access = await c.env.DB.prepare(
      `SELECT 1 FROM cgm_collections co WHERE co.id = ? AND co.status = 'active'
       AND EXISTS (SELECT 1 FROM cgm_collection_announcement_recipients r
         JOIN cgm_collection_announcements a ON a.id = r.announcement_id AND a.collection_id = co.id
         WHERE r.student_id = ? AND r.announcement_id = a.id)`
    ).bind(collectionId, Number(student.id)).first();
    if (!access) return bad(c, 'Collection not found.', 404);
    const liveParticipants = await resolveCollectionParticipants(c.env.DB, collectionId);
    if (!liveParticipants.some((participant) => participant.studentId === Number(student.id))) return bad(c, 'Collection not found.', 404);
    const rows = await c.env.DB.prepare(
      `SELECT a.id, a.title, a.body, a.audience_kind, a.created_at, a.created_by_label
       FROM cgm_collection_announcements a JOIN cgm_collection_announcement_recipients r ON r.announcement_id = a.id
       WHERE a.collection_id = ? AND r.student_id = ? ORDER BY a.id DESC LIMIT 100`
    ).bind(collectionId, Number(student.id)).all<any>();
    return c.json({ success: true, data: (rows.results || []).map((row: any) => ({
      id: Number(row.id), title: row.title, body: row.body, audienceKind: row.audience_kind,
      createdAt: row.created_at, createdBy: row.created_by_label, sourceLabel: 'Shared collection announcement',
    })) });
  });
};
