# CODE Rx Collections — Phase 6 operations

Phase 6 extends the existing Collections feature in the existing CGM and Student Portal. It does not create a parallel app, copy class rosters, or broadcast into original class announcements.

## Scope and lifecycle

- Announcements are owned by a collection and target its current unique participants, one or more linked source classes, linked source groups, or a selected subset of currently eligible student IDs. The server intersects every audience with the live collection roster; overlapping class/group paths yield one recipient. Source paths are snapshotted for audit. Notification rows use the existing student notification store with a stable `cgm.collection.announcement.<announcementId>` dedupe key. Delivery alerts are best-effort; the collection post is authoritative.
- Student retrieval requires an existing student session, an announcement recipient row, an active collection, and current eligibility. A removed/archived source cannot leak an announcement to a nonmember. Collection announcements never call the original class announcement routes.
- Collection attendance can be enabled when a shared activity is created, has its own session and source-snapshot tables, and reuses the established attendance session/record IDs and status vocabulary. Eligibility is frozen to the shared activity's eligible IDs when the session is opened. A unique `(session, student)` constraint prevents duplicate records; records store timestamps, while a separate immutable event trail records record/correction actions, reason, actor and source paths.
- Collection reports are consolidated reads over collection activity, assignment and collection-attendance data. Distinct student totals are deduplicated; per-source rows can overlap and are explicitly labeled. Attendance rates use present + late / distinct session-student roster slots; excused counts separately.
- Pending collection submissions now appear in a dedicated PHANTOM Collection approvals queue, with linked original sources and live pending/unseen counts. Approve/reject actions use the existing PHANTOM review endpoint and remain audited.
- Source membership remains live for new activity, announcement and attendance eligibility. Existing attendance sessions, source attribution, records, announcements and audit history are retained when links are removed or collections archived. Archived collections cannot create new operational records. Existing historical records remain accessible only to users who still pass source-class permissions. Restoring a collection continues through pending PHANTOM review.

## API

Organizer/member endpoints (Bearer member session):

- `GET /api/cgm/collections/:id/announcements`
- `POST /api/cgm/collections/:id/announcements` — `{title, body, audience:{kind:'collection'|'classes'|'groups'|'participants', classIds?, groupIds?, participantIds?}}`
- `GET /api/cgm/collections/:id/reports[?activityId=:activityId]`
- `POST /api/cgm/activities/:id/collection-attendance-sessions` — `{title, sessionDate:'YYYY-MM-DD'}`
- `GET /api/cgm/attendance-sessions/:id/collection`
- `POST /api/cgm/attendance-sessions/:id/collection-records` — `{records:[{studentId,status,note?}]}`
- `POST /api/cgm/attendance/records/:id/collection-correct` — `{status,reason}`
- `POST /api/cgm/attendance-sessions/:id/collection-close`

Student session endpoint:

- `GET /api/cgm/student/collections/:id/announcements`

Operations require all currently active source-class permissions for creation. Historical read/correction is checked against classes historically linked to the collection and recorded source paths. PHANTOM uses the established CGM oversight permission guard; it does not impersonate an organizer.

## Data and migration

The CGM schema adds `cgm_collection_announcements`, `cgm_collection_announcement_recipients`, `cgm_collection_attendance_sources`, and `cgm_collection_attendance_events`, plus lookup indexes. Schema initialization uses `CREATE TABLE/INDEX IF NOT EXISTS`; no existing student, class, group, assignment or leadership rows are rewritten. Existing activity/session/record tables remain the source of truth for the shared activity and attendance record IDs. Run the repository's normal schema initialization/deploy process; do not run destructive DDL.

## Deployment and rollback

1. Back up the D1 database and export current schema/data using the team's normal Cloudflare procedure.
2. Deploy the Worker/API and site together so the new routes and schema initialization are available. Verify PHANTOM review, source permissions, a synthetic announcement, collection attendance, report totals, archive/restore and student membership revocation in staging first.
3. Production deployment is not authorized by this change; obtain explicit approval separately.
4. Roll back by redeploying the previous Worker/site. The new tables are additive and can remain unused. Do not drop them as part of rollback; rows form audit/history and older code ignores them.

## Review notes and current limitations

- The existing Organizer Workspace now exposes collection-wide/source-specific announcement authoring, eligible attendance rosters, correction reasons/history, and consolidated summary counts. The existing Student Portal shows notices targeted to that student. Selecting a hand-picked participant-ID audience remains available through the authorized API; the organizer UI currently offers collection, class, or group audiences.
- Notification delivery is the existing in-app notification path, not guaranteed email/push delivery. A failed alert does not erase a saved announcement.
- Historical audience/source snapshots retain IDs and source labels, not a frozen copy of personal contact data.
- No production migration or deployment has been run.
