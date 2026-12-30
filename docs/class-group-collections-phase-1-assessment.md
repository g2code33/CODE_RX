# CODE Rx Society — Collections & Shared Workspaces
## Phase 1: repository inspection and implementation proposal

**Status:** Inspection and design only. No CGM runtime, schema, API, UI, or migration code was changed. Phase 2 implementation is waiting for approval.

**Repository state inspected:** `arena/b3cd58be-code-rx` at `3e9ade5` (the branch contains the already-merged setup-pricing commit and earlier CGM implementation). The sandbox had to be restored from the pushed branch before inspection; the restored checkout is clean.

---

## 1. Existing architecture assessment

CGM is an additive subsystem inside the existing Cloudflare Pages Functions/Hono API and React application. It is not a standalone service and has no separate migration directory. Its schema is defined in `functions/lib/cgm/schema.ts`, concatenated into the platform schema by `functions/lib/schema.ts`, and created through the shared `ensureSchema` boot path. The module's routes are registered from `functions/class-group-routes.ts` by `functions/[[path]].ts`.

The main backend surfaces are already separated by actor type:

- Student/session routes: `functions/lib/cgm/routes-student.ts`.
- Society-member organizer routes: `functions/lib/cgm/routes-organizer.ts`.
- Activities, groups, elections, announcements, attendance, and reports: `functions/lib/cgm/routes-activities.ts`.
- Group-leader capability routes: `functions/lib/cgm/routes-leader.ts`.
- Passkey workflows: `functions/lib/cgm/routes-passkeys.ts`.
- Shared request authentication, class permission checks, audit and notification helpers: `functions/lib/cgm/service.ts`.

The frontend surfaces are `src/components/ClassGroups/ClassGroupsWorkspace.tsx` (organizer) and `src/components/ClassGroups/StudentPortal.tsx` (student), with API wrappers in `src/lib/cgm.ts`. The organizer workspace is explicitly built around one selected class at a time; the student portal lists the student's original classes and opens one class dashboard at a time.

The current design already separates student identity from class membership. A single `cgm_students.id` can have membership rows in multiple classes. This is the correct basis for collections: use existing identities and relationship records; do not clone students or write synthetic memberships into the source tables.

## 2. Verified database relationships and current usage

### Required tables

| Table | Actual shape and role | Collection implication |
|---|---|---|
| `cgm_students` | Permanent identity and authentication record: integer `id`; name and normalized index/institution identity keys; optional university ID, phone/email, gender/profile fields; passkey sequence/verifier and account status. A unique index covers `(institution_key, index_number_key)`. | Reuse the existing `student_id` in every collection query. Do not copy an identity or passkey. |
| `cgm_class_members` | `(class_id, student_id)` relationship with `active`, `removed`, or `suspended` status and join/removal metadata. FKs point to classes and students; a unique index covers `(class_id, student_id)`, so a prior removed membership is reactivated rather than duplicated. | Class-collection access should be derived from an active membership to an included, active source class. Never insert collection membership here. |
| `cgm_class_organizers` | Class-scoped member-profile grant with role `primary`, `co_organizer`, or `assistant`, JSON permissions, active/revoked status and grant/revocation metadata. A partial unique index prevents two active rows for the same class/profile. | Permission must be evaluated separately against every source class, on every write. A grant for one source class is not authority over another. |
| `cgm_activities` | Activity has a required `class_id` FK, name/config/status and creator/lifecycle metadata. | **Important compatibility boundary:** one activity is currently owned by exactly one class. There is no existing collection/activity relation. |
| `cgm_activity_eligible` | `(activity_id, student_id)` primary key, explicit activity eligibility list. | Can represent a selected eligibility set but has no source-class column and no FK proving that the student is in an included source class. It cannot by itself enforce or report collection provenance. |
| `cgm_groups` | Group belongs to an `activity_id`, with position/name/topic/agenda/capacity/status. It has no `class_id`; class provenance is obtained through its activity. | A “group” is activity-specific, not a reusable class-level team entity. A group collection must reference these existing group IDs and derive source class through `cgm_groups → cgm_activities → cgm_classes`. |
| `cgm_group_assignments` | Activity/group/student relationship with active/removed status, assignment method and history fields. FKs independently reference activity, group, and student. A partial unique index allows only one active assignment per student per activity. | Group-collection access can be derived from an active assignment to an included source group, but should additionally require the student's source-class membership to remain active. Never overwrite these assignments when forming new cross-class groups. |

Definitions and indexes are in `functions/lib/cgm/schema.ts` around lines 21–47, 96–162, 264–320 and 961–986. The foreign keys do not express all cross-row invariants: for example, the schema does not itself ensure a group's `activity_id` matches the activity ID on an assignment. Existing routes maintain that relationship; collection routes must validate source relationships explicitly as well.

### Related systems checked

- **Authentication and registration:** `/api/cgm/student/register` and `/api/cgm/student/login` live in `routes-student.ts`. Registration resolves a roster entry and can link the resulting identity to class membership; login verifies the existing identifier plus permanent passkey and creates the existing D1-backed student session. The client stores and sends that same session through `X-Code-Rx-Student-Session` (`service.ts`, `src/lib/cgm.ts`). No new account or authentication mechanism is needed.
- **Class and group eligibility:** `cgm_activity_eligible` is used when an activity's eligibility mode is `selected`; otherwise several activity routes read active members from the activity's single `class_id`. Assignment logic writes `cgm_group_assignments` and its event/history rows. The common student activity context in `routes-student.ts` currently rejects a student unless they are an active member of that one activity class.
- **Leadership:** `cgm_leadership_appointments` points at activity, group, and student; it stores role, independent status/method, and a separate JSON permission set (`schema.ts` around lines 524–540). Elections are also group/activity-scoped. A new collection activity's newly created groups should receive no appointments by default. Existing appointments remain attached to original groups and are not copied or transferred.
- **Announcements and notifications:** `cgm_announcements` requires `class_id` and optionally has `activity_id`/`group_id`; student class dashboards select class-wide and assigned-group announcements from that class. `cgm_announcement_reads` tracks reads per student and announcement. `cgm_student_notifications` is a student-owned inbox; push subscriptions are also student-owned. Collection posts need a collection scope and collection-aware recipient selection rather than changing the meaning of an existing class/group post.
- **Attendance:** `cgm_attendance_sessions` references an activity and optional group; records reference session and student. Organizer routes authorize by the activity's single class and calculate attendees from that activity/group's active assignments. Student attendance is read by student identity, with class labels derived through the activity. Collection attendance is feasible as a later extension, but its session and permission scopes must include source context.
- **Reports/exports:** `routes-activities.ts` defines class-scoped reports (roster, assignments, movements, leadership, elections, turnout, attendance, pending requests, organizer actions); organizer download formats include CSV/XLSX/PDF. Sensitive roster fields are suppressed without `view_sensitive_profiles`. Student export is explicitly limited to the requesting student's own records. Collection reports must be new scoped reports; widening class report queries would risk cross-class disclosure.

## 3. PHANTOM governance, permissions, audit

The existing class permission catalogue is in `functions/lib/cgm/core.ts` (`CLASS_PERMISSIONS`). It includes activity/group, announcement, attendance and report permissions, but **no collection-specific permission**. `organizerContextFor` re-reads the active class grant each request; primary organizers receive the full current catalogue, while co-organizer/assistant capabilities are permission-set based (`service.ts` around lines 680–761). PHANTOM is re-checked via `requireCgmPhantom`; the module has policy endpoints and class approval histories. `cgm_class_approvals` is class-specific, so it cannot be repurposed to record collection review without misrepresenting the entity.

`cgm_audit` supports actor type/profile/student, action, entity type/id, optional class/activity IDs and context JSON (`schema.ts` around lines 934–947). `auditCgm` avoids credentials/tokens, but currently catches and logs insert failures instead of failing the underlying operation (`service.ts` around lines 37–60). For the requirement not to weaken auditability, collection create/source-link/review/activation/revocation and cross-class activity/assignment actions must all be auditable. Phase 2 should decide explicitly whether collection mutations fail closed when their audit write fails; silently making a new collection action successful without a trail would be a governance gap.

**Governance proposal:** collection creation and source-set changes should begin in a non-active state and require a PHANTOM review before student access, following the existing class approval pattern. Record lifecycle and reviewer decisions in a new collection approval history table; do not write fake class approval rows. Keep collection permission grants source-class-scoped. This is a conservative recommendation, not an existing CGM capability or an already-approved workflow detail.

## 4. Architectural conflict to resolve (not a blocker to design)

A naive implementation that creates a normal activity under one “anchor” source class and fills `cgm_activity_eligible` with students from other classes will **not work safely** with current routes:

1. `cgm_activities.class_id` is mandatory and drives activity ownership, organizer checks, student calendar, announcements, attendance, reports and activity listing.
2. The student activity resolver requires active membership in that one class (`routes-student.ts`, approximately lines 678–688). Students from the other included classes will be rejected.
3. Organizer activity routes routinely call `requireClassPermission` using that one `class_id`; authorizing only the anchor class would let an organizer affect students from other source classes without authority there.
4. Several assignment/roster queries use the anchor class's `cgm_class_members` when eligibility is “all”. Merely inserting eligibility rows does not change those semantics.
5. Existing assignments and leadership are activity/group-scoped, with a one-active-assignment-per-student-per-activity index. New cross-class group assignments must be in a distinct new activity and must preserve the source assignment history; they cannot be implemented by moving source assignments.

Therefore, cross-class activities need a collection-aware activity source/participant relationship and a shared eligibility/permission resolver used across relevant organizer and student operations. Avoid making `class_id` nullable or changing ordinary class activity behavior. A collection-owned activity can retain a valid anchor class for legacy display/foreign-key compatibility while a new relation declares its collection and source classes; all authorization and eligibility must use the collection relation, not trust the anchor. This is a targeted extension, but it touches multiple route families and should be isolated in a later milestone with dedicated regression coverage.

## 5. Proposed collection data model

All records below are additive. Existing class, roster, identity, membership, assignment and leadership rows remain authoritative and untouched.

### Foundation

1. **`cgm_collections`** — one row per shared workspace: `id`, public identifier if needed, `name`, `description`, `kind` (`classes` or `groups`), lifecycle status (`draft`, `pending`, `active`, `rejected`, `suspended`, `archived`), creator profile/label, timestamps and safe settings JSON. Do not store student secrets or passkeys here.
2. **`cgm_collection_classes`** — `collection_id`, `class_id`, source-link status and actor/timestamp metadata. Unique `(collection_id, class_id)`. This references classes and never copies class data.
3. **`cgm_collection_groups`** — `collection_id`, `group_id`, source-link status and actor/timestamp metadata. Unique `(collection_id, group_id)`. Resolve and validate group → activity → source class at link time and at each later permission check. Prefer reversible unlink/status history, not deleting the source group.
4. **`cgm_collection_approvals`** — append-only decisions for collection submission, approval, rejection, suspension/reinstatement and source-set changes, with actor type/profile/label, reason and timestamp. Do not overload `cgm_class_approvals`.

### Effective membership and access

Do not persist a copied roster or insert synthetic rows in `cgm_class_members` / `cgm_group_assignments`. Effective class-collection membership is derived as the union of active student memberships in included, active source classes. Effective group-collection membership is derived from current active assignment in an included group **and** active membership in that group's source class. Require an active student identity and an active collection. This dynamic intersection means a source membership suspension/removal, class suspension or source unlink stops access without a stale copied membership. Keep source IDs in all API responses/report rows so organizers and students can distinguish provenance.

This is a distinct collection relationship and access scope; it does not change any original class or group membership. If later product policy needs an explicit collection opt-in/deny list, add a separate collection-member override relation with its own lifecycle and audit; do not mutate source membership to simulate it.

### Collection activity extension (later milestone)

For cross-class activities, add a collection-to-activity relation (recommended: `cgm_collection_activities`) and a participant/provenance relation (recommended: `cgm_collection_activity_members`, unique per activity/student with `source_class_id`, optional `source_group_id`, and enrollment snapshot metadata). Keep `cgm_activities.class_id` non-null as a legacy anchor; the new relation, not the anchor, establishes collection ownership. Reuse `cgm_groups`, `cgm_group_assignments`, `cgm_assignment_events`, and the existing assignment planner for **new** activity groups. Build groups from a frozen, eligible collection-member snapshot so later class joins/removals have explicit and auditable behavior; revocation must still remove access immediately. Never rewrite original activity assignments.

## 6. Proposed API design

All endpoints use the existing Hono registration and actor namespaces. Each handler must call `requireModuleEnabled` and authenticate at the server. IDs in path/body are not proof of access.

### Organizer / collection management

- `GET /api/cgm/collections` — collections where the organizer has the required access across every linked source; return only safe metadata, linked source IDs/labels, status and permission summary.
- `POST /api/cgm/collections` — create draft with kind/name/description and initial source IDs. Validate every source and permission before writing.
- `GET /api/cgm/collections/:id` — organizer detail after checking authority over all current sources.
- `PATCH /api/cgm/collections/:id` — change metadata only; source changes should use explicit, audited link/unlink endpoints.
- `POST /api/cgm/collections/:id/classes` and `POST /api/cgm/collections/:id/groups` — add source relation; require collection management authority over all existing sources and the newly added source, then re-submit for PHANTOM review.
- `DELETE /api/cgm/collections/:id/classes/:classId` and `DELETE /api/cgm/collections/:id/groups/:groupId` — soft-unlink/revoke source relation and record reason/audit. Confirm source-authority policy for removing a source when permissions have been revoked; PHANTOM should retain an override path.
- `POST /api/cgm/collections/:id/submit` — submit to PHANTOM review.
- `GET /api/cgm/phantom/collections` and `POST /api/cgm/phantom/collections/:id/review` — PHANTOM-only queue and explicit approve/reject/suspend/reinstate decisions, each rechecked with `requireCgmPhantom`.

### Student access

- `GET /api/cgm/student/collections` — existing student session; return only collections for which the effective membership query succeeds.
- `GET /api/cgm/student/collections/:id` — re-evaluate current membership and source status on every call; return only collection-safe workspace data and source-class labels. Deny indistinguishably (404/403 per existing convention) when not entitled.

### Later shared-content endpoints

- `GET/POST /api/cgm/collections/:id/announcements` and `GET /api/cgm/student/collections/:id/announcements` — separate collection-scoped posts/read tracking; notification recipients are the current effective membership set.
- `GET/POST /api/cgm/collections/:id/activities`, followed by collection-aware activity detail, eligibility, group generation/assignment and student access routes. Organizer operations re-check the necessary permission on every linked source class; an operation must not succeed based only on an anchor class.
- Collection attendance and reports should be additive collection endpoints in later milestones, with source class retained on each report row and current sensitive-field rules applied.

## 7. Permission and access-control model

1. **Student authentication stays unchanged.** Use `requireStudent` and the existing session header; no new login or passkey type.
2. **Collection visibility:** require active collection and at least one currently valid source-membership path, per collection kind. Avoid public/global listing. Do not infer collection access from knowing an ID or URL.
3. **Source validation:** a class collection only links active/approved classes; a group collection only links valid group IDs whose parent activity/class are valid. Revalidate on every endpoint.
4. **Organizer writes:** require active Society member identity and a collection-specific grant on every source class. Recommended new `manage_collections` class permission, added to `CLASS_PERMISSIONS` and labels; primary organizer inherits it through existing catalogue expansion. Do not silently grant it to existing co-organizer/assistant rows. PHANTOM override is explicit and audited.
5. **Operation-specific permissions:** create/author collection activities, manage attendance, and export sensitive reports must additionally require their corresponding permissions (`manage_activities`, `generate_groups`, `manage_attendance`, `generate_reports`, `view_sensitive_profiles`) on every source class whose students/data are affected. Collection administration alone should not imply access to sensitive student fields.
6. **Leadership:** source group appointments and permissions remain scoped to the original group. Collection workspace does not create shared leader roles automatically. New collection activity group leadership exists only after a separate explicit collection-activity appointment/election process, with no inherited permissions.
7. **Suspension and revocation:** dynamically intersect source collection links with active class/group/member status. Recheck the live grants each request so organizer revocation is immediate. Handle suspended source classes conservatively (no new participation/data exposure from that source); PHANTOM can suspend a whole collection.
8. **Auditing:** record collection ID, all affected source IDs, actor, action, reason, activity ID where relevant, and source provenance. Never record passkeys, raw tokens, full private contact data, or credentials. Review the existing best-effort audit-write behavior before defining success semantics for governed collection mutations.

## 8. Student and organizer experience changes

### Student Portal

Add a “Shared Workspaces” section in `StudentPortal.tsx`, backed by new `cgmStudent.collections`/`collection` wrappers in `src/lib/cgm.ts`. Show only API-authorized active collections; show the source class/group labels and distinguish collection content from original class dashboards. Preserve existing classes/groups/leader/elections/attendance/history screens and current credentials. Do not merge those lists or replace a student's class identity context.

### Organizer Workspace

Add a Collections area in `ClassGroupsWorkspace.tsx` and a focused component (recommended new `src/components/ClassGroups/CollectionsArea.tsx`). The organizer chooses class or group collection, selects existing sources, sees exactly which sources they control and the required permissions, reviews source provenance, submits for approval and sees status/audit history. Existing selected-class tabs remain unchanged. Do not put multi-class behavior into the current class selector as if classes were merged.

### PHANTOM

Add a distinct collection review/oversight queue to the existing PHANTOM CGM experience and retain immutable approval history. Do not alter the class approval queue semantics or gate existing classes/activities differently.

## 9. Activity, cross-class grouping, attendance, reporting compatibility

- Existing assignment planner (`functions/lib/cgm/assignment.ts`) can be reused for the *new activity's* roster and groups once a collection-aware participant resolver provides the allowed students and capacity/config. Do not reuse source activity groups for the new activity.
- Existing activity detail/assignment routes currently assume one class. Add shared helpers to resolve activity scope and source classes, then update organizer authorization, student access, eligibility, roster/list queries, calendar, notifications and reports. Avoid implementing cross-class by filling `cgm_activity_eligible` alone.
- Keep `cgm_activity_eligible` semantics for existing class activities. New collection activity membership should store source class/group provenance separately and should be snapshot/frozen at publication (recommended) with explicit handling for later source membership revocation.
- Existing attendance tables can represent attendance for a new collection activity/group, but current creation, attendee listing, authorization and summary/export all resolve one class through activity. Add collection-aware checks and preserve `source_class_id` in summaries before enabling combined attendance.
- Existing reports are class-scoped and enforce permission and sensitive-field filtering. Add a collection report scope that revalidates permissions across sources, labels source class/group, and applies the most restrictive relevant privacy settings. Do not widen class exports by removing their `class_id` filter.
- Existing class/group announcements and student notifications are likewise source-scoped. Introduce separate collection announcements/read tracking or an explicit scope column through additive migration; never reinterpret a null `group_id` announcement as collection-wide.

## 10. Migration and backward-compatibility strategy

There are no CGM-specific numbered SQL migration files. `functions/lib/schema.ts` concatenates `CGM_SCHEMA`, and `ensureSchema` runs `CREATE TABLE IF NOT EXISTS` statements before the version gate. `CGM_INDEXES` are included in the schema string but index statements are run in the version-gated pass. `SAFE_MIGRATIONS` adds columns and is run only when the `vault_schema_version` changes; the current literal is `2026-11-05-code-rx29-phantom-attention` (`functions/lib/schema.ts` around lines 1230–1341, 1987–2052).

For the foundation tables, add `CREATE TABLE IF NOT EXISTS` statements to `functions/lib/cgm/schema.ts` and indexes to `CGM_INDEXES`; bump `VAULT_SCHEMA_VERSION` in the same commit so production receives those indexes. No existing table needs to be dropped, renamed, copied, or reset. For later activity integration, prefer relation tables (`cgm_collection_activities`, participant provenance) over altering the meaning of existing `class_id`; if a nullable relationship column is ultimately necessary, add it with a new `SAFE_MIGRATIONS` entry plus a version bump. Do not make `cgm_activities.class_id` nullable.

Keep all existing class rows, identity rows, membership status, assignments, activity histories and leadership rows as-is. Verify upgrade on a populated prior-version database and an empty database. Since `scripts/cgm-tests.mjs` pins the CGM table count at 55, update that intentional assertion and assert every new table/index by name.

## 11. Security and data-integrity risks

1. **Anchor-class privilege escalation:** the biggest risk; a route checking only `activity.class_id` can expose or alter cross-class students without authority from their source classes.
2. **IDOR and stale access:** collection IDs/source IDs are attacker-controlled input. Recheck active collection and source membership in every read/write, including attachments, downloads, notifications, push recipients and reports.
3. **Stale copied roster:** copying membership into class or group tables would contaminate source data; cached collection membership could remain after removal. Derive access from active source relationships at request time; freeze only activity eligibility/provenance intentionally and continue checking revocation.
4. **Source integrity:** enforce that selected `group_id` belongs to a valid activity and source class, and that assignment activity/group IDs agree. Existing FKs alone do not enforce the complete composite relation.
5. **Overlapping source membership:** one student may belong to more than one included class/group. Avoid duplicate assignment in one collection activity; define a canonical source class or retain all source affiliations while producing one participant/assignment record.
6. **Privacy aggregation:** class settings can differ on visible fields; use the strictest applicable visibility for shared roster/contact output. Never leak index number/passkey identifiers just because members are grouped together.
7. **Leadership leakage:** source leaders' group permissions cannot be allowed to operate on a collection workspace through group ID reuse or copied appointments.
8. **Lifecycle races:** source link removal, class suspension, member removal and an activity write may race. Use conditional SQL predicates/D1 batches for final writes and revoke access without deleting provenance.
9. **Audit failure:** current `auditCgm` is best-effort; decide if review/activation/link changes require transactional or fail-closed logging.
10. **Notification fan-out and exports:** large cross-class audiences need bounded pagination, dedupe by student, rate limits and audit summaries; downloads need source columns and least-privilege filtering.
11. **Governance ambiguity:** CGM has class review but no collection approval policy or collection approval history. Decide whether PHANTOM approval is mandatory for creation and every source-set change before exposing collections to students.

## 12. Implementation milestones (not started)

1. **Phase 2 — foundation and class collections:** additive schema, source-link relations, permission checks, collection audit/review lifecycle, organizer collection management, student list/detail with derived access. No shared activity assignment yet.
2. **Phase 3 — group collections:** selected group linking with activity/class provenance; active-assignment access resolver; mixed-class source validation; source-aware student/group workspace and unlink behavior.
3. **Phase 4 — collection activities and cross-class grouping:** add collection-activity and participant-source relations; shared authorization/eligibility resolver; collection activity creation, new activity groups, random/manual assignment and student participation. Explicit tests that source assignments and leadership are unchanged.
4. **Phase 5 — announcements and notification fan-out:** scoped collection announcements, reads, push/in-app delivery, moderation/reporting, source-aware recipient filtering.
5. **Phase 6 — attendance and reports:** combined attendance sessions and source-aware attendance, class/collection exports, privacy and permission intersection, audit trail views.
6. **Phase 7 — hardening and rollout:** populated-database migration tests, role/revocation/suspension test matrix, IDOR checks, load/pagination checks, accessibility review, PHANTOM runbook and controlled feature-flag rollout. No deploy is part of this Phase 1 proposal.

Each milestone should remain separately testable and deployable; do not implement all phases in one change.

## 13. Relevant existing test suites

- `npm run test:cgm` → `scripts/cgm-tests.mjs`: API/data lifecycle, existing identity/membership/assignment/leadership/attendance/audit flows; update pinned `cgm_%` table count and add collection authorization and non-destructive assertions.
- `npm run test:cgm-ui` → `scripts/cgm-ui-tests.mjs`: organizer/student/PHANTOM component structure, role gates, navigation and forbidden UI patterns.
- `npm run test:cgm-browser` → `scripts/cgm-browser-check.mjs`: jsdom journey against a running Pages Worker/D1; add create/review/member-access/student-workspace journeys.
- `npm run test:schema` → `scripts/schema-resilience-tests.mjs`: cold schema boot and migration resilience; add previous-version and current-version tests.
- `npm run test:login-journey` → `scripts/login-journey-check.mjs`: shared login and public route regression; ensure existing student/session paths remain intact.
- `npm run typecheck`; production `npm run build` (or focused `npm run build:site` during UI work).

For Phase 2, acceptance should include: one student with legitimate memberships in two classes can access the approved collection once; an unrelated student cannot; a source membership removal/suspension removes that access immediately; organizer without permission to any one source cannot create/link/review data for the collection; original class membership, assignments, passkey/session and leadership row counts/IDs remain unchanged; PHANTOM lifecycle decisions and source changes are auditable.

## 14. Exact Phase 2 files/migrations proposed

Phase 2 is limited to the foundation described in milestone 1. Proposed files:

1. `functions/lib/cgm/schema.ts` — add only new collection tables and their indexes; no existing table rename/drop/rebuild.
2. `functions/lib/schema.ts` — bump `VAULT_SCHEMA_VERSION` in the same commit to install new indexes. Add a `SAFE_MIGRATIONS` column only if the final schema design truly needs an existing-table extension; the recommended foundation does not.
3. `functions/lib/cgm/core.ts` — add a least-privilege `manage_collections` permission and label; primary organizers inherit through existing logic. Keep existing persisted co-organizer/assistant permissions unchanged until explicitly granted.
4. `functions/lib/cgm/service.ts` — add collection source resolution/authorization helpers that re-read every source grant and membership; avoid changing student/member authentication.
5. **New** `functions/lib/cgm/routes-collections.ts` — organizer CRUD/source links, student effective-access reads, PHANTOM review; audit all lifecycle changes.
6. `functions/class-group-routes.ts` — register the new route module without replacing existing route registrars.
7. `src/lib/cgm.ts` — add organizer/student collection API wrappers using existing member/student request functions.
8. `src/components/ClassGroups/ClassGroupsWorkspace.tsx` plus **new** `src/components/ClassGroups/CollectionsArea.tsx` — organizer navigation and class-collection create/source/review-status UI.
9. `src/components/ClassGroups/StudentPortal.tsx` plus (if useful) **new** `src/components/ClassGroups/StudentCollectionsArea.tsx` — list/open only server-authorized shared workspaces.
10. `scripts/cgm-tests.mjs`, `scripts/cgm-ui-tests.mjs`, `scripts/cgm-browser-check.mjs`, `scripts/schema-resilience-tests.mjs` — API/security, UI, journey and migration coverage; adjust table count assertion.

**Migration plan for Phase 2:** additive `CREATE TABLE IF NOT EXISTS` for `cgm_collections`, `cgm_collection_classes`, `cgm_collection_groups`, `cgm_collection_approvals`; `CREATE INDEX IF NOT EXISTS` for collection status/creator and both source relation directions; one `VAULT_SCHEMA_VERSION` bump. No destructive migration and no changes to authentication or original class/group records. Cross-class activity tables and announcement/attendance extensions belong to their later milestones, not Phase 2.

---

## Approval gate

The repository confirms the identity/membership separation needed for collections, but also confirms the single-class activity/authorization assumption described above. The safe proposal is to begin with collection relationships and permissioned access, then add cross-class activity behavior through a collection-aware resolver and separate provenance relations. **No Phase 2 feature code has been implemented. I will wait for approval before starting Phase 2.**