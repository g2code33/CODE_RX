# CODE Rx Society — Collections & Shared Workspaces, Phase 2

**Scope:** additive D1 foundation, reusable CGM collection engine, and backend-only HTTP integration. No frontend workspace, cross-class activity model, or production deployment is included.

## Data model and migration

Collections are relationship records over existing CGM classes or activity-specific groups. They do not own, clone, or rewrite student identities, class memberships, group assignments, classes, groups, or activities.

| Table | Purpose | Important constraints |
| --- | --- | --- |
| `cgm_collections` | Collection public ID, name/description, `classes` or `groups` kind, lifecycle status, creator, and timestamps | Unique `public_id`; kind and lifecycle `CHECK`s |
| `cgm_collection_classes` | Collection-to-class source relationships, including retained removals and actor/timestamp | FKs to collection and class; `active`/`removed` status check |
| `cgm_collection_groups` | Collection-to-group relationships with the source activity and class captured for provenance | FKs to collection/group/class plus composite FKs that enforce the group → activity → class chain; `active`/`removed` status check |
| `cgm_collection_audit` | Append-only collection actions, actor, entity, optional class/group source, and JSON context | FKs to collection and source records; actor type check |

The schema is declared additively in `functions/lib/cgm/schema.ts` and assembled by the existing `ensureSchema` boot path. The schema stamp is bumped to `2026-12-16-cgm-collections-v1` in `functions/lib/schema.ts`. Fresh-table DDL is idempotent. Collection indexes are part of `CGM_INDEXES` and are applied after safe migrations, once all tables exist:

- Collection lifecycle and creator lookup.
- Partial unique active class/group source relationships; a source can be re-added after removal without erasing its old relationship row.
- Reverse lookup by source class/group, including group source class.
- Collection audit history by collection and action.

Foreign keys, `CHECK`s, partial unique indexes, service-level validation, and D1 batches protect source integrity and write consistency. There is no standalone Wrangler SQL migration because this repository's CGM schema is managed through the existing version-gated, additive `ensureSchema` convention.

## Engine and behavior

`functions/lib/cgm/collections.ts` provides collection retrieval/listing, creation/update, class/group source add/remove/list, submit/review, archive/restore, audit listing, and student collection lookup. Batched mutations include their audit rows, so a failed collection mutation does not intentionally leave a successful-looking audit trail or a half-written source set. Audit write errors propagate; unlike the legacy best-effort `auditCgm`, collection audits are required for the operation.

- Organizers require `manage_collections` in **every** affected source class. PHANTOM may administer all sources.
- Source classes must be active. Group sources must be active and resolve through their activity to the recorded active source class; their activities must be open, published, active, or completed.
- Duplicate IDs, invalid IDs, wrong collection/source kinds, already-active sources, and removing the last active source are rejected.
- Source edits and metadata edits invalidate active/pending/rejected approval by returning the collection to `draft`. Submission validates all active sources and moves to `pending`; PHANTOM approves, rejects, suspends, or reinstates.
- Archiving changes only the collection. It retains source relationships and audit history and never archives source classes or groups. Effective membership is empty unless the collection is active. Restoration is permission-checked, validates live sources, and returns to `pending` rather than bypassing PHANTOM review.
- Class membership is resolved from active source classes, active `cgm_class_members`, and active students. Group membership is resolved from active source groups and activities, active assignments, active source-class membership, and active students. Results deduplicate student IDs and include every current class/group provenance path. No membership or assignment rows are materialized or copied.

The organizer permission catalogue now includes `manage_collections` in `functions/lib/cgm/core.ts`.

## HTTP integration points

Routes are registered from `functions/class-group-routes.ts` via `functions/lib/cgm/routes-collections.ts`. Existing auth/session models are reused; no frontend changes are included.

- `GET/POST /api/cgm/collections`
- `GET/PATCH /api/cgm/collections/:id`
- `POST /api/cgm/collections/:id/sources` with `{kind: "class"|"group", sourceId}`
- `DELETE /api/cgm/collections/:id/sources/:kind/:sourceId`
- `POST /api/cgm/collections/:id/submit`
- `POST /api/cgm/collections/:id/archive` and `/restore`
- `GET /api/cgm/student/collections` and `/api/cgm/student/collections/:id`
- `GET /api/cgm/phantom/collections?status=pending`
- `POST /api/cgm/phantom/collections/:id/review` with `approve`, `reject`, `suspend`, or `reinstate`

## Validation performed

- `npm run typecheck` — passed.
- `npm run test:schema` — passed: 20 checks. The resilience harness emits expected diagnostics for intentionally refusing DDL in its failure scenarios; it does not access a production database.
- `npm run test:cgm` — passed: 1,213 checks, including new collection creation/retrieval, all-source authorization, class/group sources, invalid and duplicate sources, source changes and retained history, overlapping membership deduplication and provenance, student visibility, approval lifecycle, archive/restore, audit, CHECK/FK/composite-FK/unique constraints, and the existing CGM regression suite.

`npm ci --ignore-scripts` was run to install the repository's locked dependencies for validation. It reported 10 dependency audit findings (2 moderate, 7 high, 1 critical); no dependency versions were changed in this work.

## Remaining work / out of scope

- Phase 3 approval is required before frontend integration or broader collection UX work.
- Cross-class activities remain out of scope; existing activities remain attached to one class.
- No production deployment, production D1 migration, new student membership, or source record mutation was performed.
- Operationally verify collection approval policy and access expectations with PHANTOM before exposing the frontend.
