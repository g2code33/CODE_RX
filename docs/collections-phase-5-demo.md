# Phase 5 · Shared activities demonstration

This walkthrough uses synthetic names and records. It does not create identities or connect to a production account. The actual backend demonstration is reproducible in the CGM integration suite (`npm run test:cgm`), which boots the worker against SQLite fixtures and exercises the authenticated endpoints.

## Visual walkthrough

- `collections-phase-5-demo.html` is a small, local, interactive visual walkthrough. Use its Organizer / Student portal query views:
  - `?view=organizer` (default): inspect the collection activity list, explicit strategies, roster preview, original source paths and permission boundary. The create button displays the post-create state.
  - `?view=student`: open the shared activity card to reveal the independent activity assignment.
- Screenshots in `collections-phase-5-screenshots/` are captures of the implemented React organizer and StudentPortal screens with synthetic API fixture data:
  - `01-organizer-roster-preview.png`
  - `02-student-shared-activity.png`

The visual walkthrough and screenshots use synthetic names/data and do not connect to a live account. The backend integration suite below exercises the real route and database behavior.

## Backend demonstration coverage

The Phase 5 block in `scripts/cgm-tests.mjs` creates a class collection containing two source classes, where an existing student identity appears in both. It then verifies:

1. Preview returns that identity once with both live source paths; an organizer without source permissions cannot preview or create.
2. The collection activity keeps `class_id` populated as a compatibility host while storing collection scope and the selected strategy separately.
3. Balanced assignment distributes a 10-person fixture across three activity groups with sizes differing by at most one.
4. Manual mode does not silently assign; randomized mode uses its own randomized planner; equal-probability mode uses the independent secure draw route. The student draw selects uniformly among eligible activity groups with at least one unreserved open seat, not among seat slots, so unequal-capacity open groups have equal group-level odds; full, reserved-out, ineligible and gender-incompatible groups are excluded.
5. Two concurrent draw requests persist at most one active assignment for that student in that activity.
6. The same student can hold assignments in multiple collection activities while original group assignments remain intact.
7. Existing student sessions see only eligible collection activities, and losing the final active source membership revokes activity access immediately.
8. Lifecycle completion remains available through CGM, without including shared activities in original class reports or enabling shared attendance.

## Run it

```sh
npm run test:cgm
npm run test:cgm-ui
npm run typecheck
```

Phase 5 intentionally excludes combined attendance/reporting and deployment. Phase 6 remains pending approval.
