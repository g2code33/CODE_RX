# M15 follow-up — Student authentication and Student Portal → SAMPLING integration

Status: **implemented and tested on this branch**, **not deployed**. No migration has
been applied to production.

Companion document: `docs/sampling/M15-UNIFIED-MEMBER-EXPERIENCE-AND-PORTAL-REDESIGN.md`.
Its §11 limitation 1 ("No student↔member link exists") is the gap this follow-up closes —
and that document is deliberately left unedited so the original limitation stays on the
record exactly as it was written.

---

## 1. The requirement, restated

A signed-in Class & Group Management student opens **Student Portal → SAMPLING** and is
already authenticated. No second sign-in, no Society member account, no member-portal
detour, no passkey re-entry, no parallel authentication system, and no conversion of a
student into a member.

A student *screen* was never the deliverable; the deliverable is that the backend treats a
verified student as a real actor with its own identity and its own ownership column.

## 2. Stage 0 audit — what existed before any code changed

Read from the repository at `190057c` (M15 merged):

| Question | Answer found in the code |
| --- | --- |
| How is a caller identified? | `samplingOrganizer()` in `functions/lib/sampling/service.ts` called `memberFromRequest()` and returned `null` unless the member was `active` or PHANTOM. Every SAMPLING route began with it. |
| What could own a game? | `sampling_games.owner_user_id` / `owner_profile_id` (both nullable `INTEGER`, no FK). `createGame()` **refused** a null owner, so "Society-owned" was unreachable in practice. |
| Who may manage a game? | `canManage(game, actor) = actor.isPhantom || Number(game.owner_user_id) === Number(actor.userId)`. |
| Could a student participate? | Only as a guest: `sampling_participants.kind` has a hard `CHECK (kind IN ('member','guest'))`, and `joinGame()` keyed member rows on `user_id`. |
| How does a student authenticate? | A CGM session (`cgm_student_sessions`), verified on every request by `studentFromRequest()` — SQL enforces `revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP` and a live, `active` student. Sent as `X-Code-Rx-Student-Session`. Never a bearer token. |
| What is additive-only? | `ADDITIVE_COLUMNS` in `functions/lib/schema.ts` (`{table, column, sql}` entries) plus a `VAULT_SCHEMA_VERSION` bump. |

Three findings shaped the design:

1. **A student cannot be expressed in the existing ownership columns.** Writing a student
   id into `owner_user_id` would forge a member identity — explicitly forbidden.
2. **`sampling_participants.kind` cannot be widened additively.** SQLite/D1 has no
   `ALTER … CHECK`; adding `'student'` means create-copy-drop-rename of a live table. That
   is a destructive migration, so it was **not** done.
3. **`sampling_events.actor_type` has the same kind of CHECK**
   (`IN ('organizer','team','phantom','system')`). A student's own action therefore cannot
   invent a new actor_type value either.

## 3. Actor model (server-enforced)

`functions/lib/sampling/service.ts`:

```ts
export type SamplingActorKind = 'member' | 'student';

export interface SamplingOrganizer {
  kind: SamplingActorKind;
  userId: number | null;      // member only
  profileId: number | null;   // member only
  studentId: number | null;   // student only
  name: string;
  email: string;
  isPhantom: boolean;         // never true for a student
}
```

`samplingOrganizer()` resolves, in this order:

1. **Member session** (`memberFromRequest`) → `kind: 'member'` when the member is `active`
   or PHANTOM. Unchanged behaviour for members.
2. **CGM student session** (`studentFromRequest`) → `kind: 'student'`, `userId: null`,
   `profileId: null`, `studentId`, `isPhantom: false`. The existing CGM verification is
   the only student authentication in the platform; **no new provider, password, passkey
   or session store was introduced**.
3. Otherwise `null` → the route answers `401`.

A member JWT wins when both credentials are present, so a person who is both a member and a
student acts as the member they already are.

### Explicit, non-interchangeable actor types

| Actor | Credential | Ownership column | Can be PHANTOM | Can act as another kind |
| --- | --- | --- | --- | --- |
| Society member | member JWT (`Authorization: Bearer`) | `owner_user_id` | yes | no |
| Class student | CGM session (`X-Code-Rx-Student-Session`) | `owner_student_id` | **no** | no |
| Guest | link credential only | never an owner | no | no |
| Society organiser | member JWT with organiser scope | `owner_user_id` | no | no |
| PHANTOM | member JWT with PHANTOM role | n/a (oversight only) | yes | n/a |

## 4. Ownership model (discriminated, additive)

### 4.1 Schema

Two nullable columns and two indexes, added through the existing additive mechanism:

```ts
// functions/lib/schema.ts — ADDITIVE_COLUMNS
{ table: 'sampling_games', column: 'owner_student_id', sql: 'ALTER TABLE sampling_games ADD COLUMN owner_student_id INTEGER' },
{ table: 'sampling_participants', column: 'student_id', sql: 'ALTER TABLE sampling_participants ADD COLUMN student_id INTEGER' },
```

plus, in `functions/lib/sampling/schema.ts`:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_participant_student
  ON sampling_participants(game_id, student_id) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sampling_game_owner_student
  ON sampling_games(owner_student_id, id DESC);
```

`VAULT_SCHEMA_VERSION` moves to `2027-01-07-sampling-student-actors-v1`.

### 4.2 Invariants

* **Exactly one owner.** `createGame()` computes `memberOwner` and `studentOwner` and
  refuses unless exactly one is true (`A game needs exactly one authenticated owner.`). A
  student-owned row writes `owner_user_id = NULL, owner_profile_id = NULL`; a member-owned
  row writes `owner_student_id = NULL`.
* **No cross-kind access.** `isOwnGame()` requires the actor's kind to match the populated
  column *and* the other column to be empty. `canManage = isPhantom || isOwnGame`.
* **Existing rows untouched.** No `UPDATE`, no `DROP`, no table rebuild, no `NOT NULL`
  backfill. Every member-owned and Society-owned game keeps its owner and its behaviour.
* **Rollback.** The two columns and two indexes are additive; if the feature were withdrawn
  the code that reads them can be reverted and the columns left in place harmlessly (the
  schema stamp would then be ahead of the code, which the additive runner tolerates —
  it only ever adds). A true rollback of the columns would require a table rebuild and is
  therefore **not** part of this change.

### 4.3 Participation rows

A student cannot be stored as `kind = 'member'` (that would be a forged member), and `kind`
cannot be widened. The storage decision is therefore:

* a student's row is stored as the shipped `kind = 'guest'` **plus** `student_id`;
* every read projection derives the actor with
  `participantActorKind(row) = row.student_id ? 'student' : row.kind`
  (`functions/lib/sampling/participants.ts`), so organisers and students see `kind:
  "student"` and never a guest label;
* `unique (game_id, student_id) WHERE student_id IS NOT NULL` guarantees one place per
  student per game, matching the existing member index;
* the join INSERT keeps capacity, member-duplicate and student-duplicate checks inside a
  single `INSERT … SELECT … WHERE …` statement, so two racing seats still cannot both win.

Documented consequence: a raw SQL reader of `sampling_participants.kind` sees `guest` for a
student. It is never presented that way by any API response.

## 5. Permission matrix (what a student may and may not do)

| Capability | Member | Student | Guest |
| --- | --- | --- | --- |
| Open the SAMPLING dashboard | yes | **yes, from the existing session** | no |
| Discover publicly discoverable games | yes | yes | no |
| Join an `open` / `discovery` game | yes | yes | via invitation |
| Join an `anyone` invitation | yes | yes | yes |
| Join a `members` invitation | yes | **no** (explicit refusal) | no |
| Join a `guests` invitation | no | **no** (explicit refusal) | yes |
| Create and own a game | yes (`owner_user_id`) | **yes (`owner_student_id`)** | no |
| Manage own game | yes | yes | no |
| Manage another member's game | no | no | no |
| Manage another student's game | no | no | no |
| Any Society-wide organiser function | per role | **no** | no |
| PHANTOM oversight | PHANTOM only | **no** | no |
| Class/group-scoped game audiences | — | **not implemented** (see §10) | — |

Refusing students on `guests` invitations is deliberate: a `guests` invitation means
"people without an account", and a student has one. The refusal message tells them to ask
the organiser for an open invitation rather than silently admitting them as a guest.

## 6. Session lifecycle

| Situation | Behaviour |
| --- | --- |
| Valid session | Dashboard state `ready`; every call carries the CGM token in `X-Code-Rx-Student-Session`. |
| Expired (`expires_at` in the past) | `studentFromRequest` returns null → `401`. Client shows the ended-session state. |
| Revoked (`revoked_at` set) | Same `401`; enforced in SQL on every request, so revocation is immediate. |
| Student suspended/locked | Same `401` (the row's `status` is checked per request). |
| Remember Me | Unchanged — this feature neither reads nor writes the remember flag; it reuses whatever session the student already has. |
| Refresh / back / forward | The session lives where the CGM sign-in put it; a refresh re-reads it. Verified in the browser harness. |
| Sign out of Student Portal | The existing sign-out revokes the session server-side and clears storage; SAMPLING then answers `401`. Verified in the browser harness. |
| Another student's session | Every lookup is by the verified student's own id; sessions are hashed tokens, so one student's token cannot be replayed as another's identity. |
| Extra long-lived SAMPLING credential | None exists. No SAMPLING token is minted or stored. |

Client-side storage audit: the only keys written are the CGM session keys the Student Portal
already owned (`codeRx_cgmStudentSession`, the account-remember helpers). Nothing named
`sampling` is written.

## 7. API changes

All SAMPLING routes keep their paths — no duplicate API was created.

| File | Change |
| --- | --- |
| `service.ts` | `SamplingActorKind`, extended `SamplingOrganizer`, student branch in `samplingOrganizer()`, `isOwnGame()`, `canManage()`, `ownershipOf()`, `createGame()` writes exactly one owner column, `recordEvent()` carries `actorKind: 'student'` in the detail. |
| `routes.ts` | Actor-neutral `401` wording (`Sign in to open Sampling.`); workspace list query branches on actor kind; `ownership` now `'society' | 'member' | 'student'`; `/discover`, `/games/:id/join`, `/share/:token`, `/share/:token/join`, `/codes/:code`, `/me` are actor-aware; the share viewer reports `kind: 'member' | 'student' | 'guest'`. |
| `join.ts` | `JoinRequest.student`, `joinActorKind()`, student replay path, explicit `members`/`guests` audience refusals for students, `student_id` in the guarded INSERT, `discoverableGames(env, actor)`, `actorParticipations()`. |
| `participants.ts` | `ParticipantRowLike.student_id`, `participantActorKind()`, both projections report `student`. |
| `schema.ts` (sampling + platform) | Two nullable columns, two indexes, version bump. |

`POST /api/sampling/games`, `PATCH …/registration`, invitations, teams, draws, consignments,
claims, spin policy and results are shared by both actor kinds: **one engine, one record set,
one lifecycle**. Differences are enforced at the server boundary only.

## 8. Frontend changes

| File | Change |
| --- | --- |
| `src/lib/sampling.ts` | When no member token is present, requests carry the existing CGM session header. `import { STUDENT_SESSION_HEADER, studentSession } from './cgm'`. |
| `src/components/Sampling/portal/MemberSamplingDashboard.tsx` | New props `actor`, `studentName`, `onSessionExpired`; session detection per door; student hero copy and `Class student · <name>` badge (`data-actor`), explicit ended-session panel with **Return to sign in**; still never renders `SamplingSignIn` for a student. |
| `src/components/Sampling/SamplingPortal.tsx` | Passes the new props through; still a thin wrapper. |
| `src/components/ClassGroups/StudentPortal.tsx` | The Sampling tab passes `actor="student"`, the verified `full_name`, and an `onSessionExpired` that clears only the CGM session. A `401` from the portal itself now sets a one-sentence notice (`cgm-session-ended`) above the sign-in form. |

The member door is untouched in behaviour: `getToken()` → bearer, same endpoints, same
member sign-in fallback, same expired state.

## 9. Navigation

* The **Sampling** tab is unchanged in position (under *My CODE Rx*), still marked
  `aria-current="page"` when active, still `cgm-side-link--feature`.
* Opening it mounts the dashboard directly — no intermediate screen, no flash of a sign-in
  card (the first render is the dashboard skeleton, then `ready`).
* The chosen tab survives a refresh through `?student=sampling`, verified in the browser
  harness at desktop width; the drawer path is unchanged and still reaches the same element.
* Expiry shows the session-ended notice and the student sign-in — never a member login,
  never an automatic guest view.

## 10. Deliberately not implemented (and why)

1. **Class/group-scoped game audiences.** SAMPLING has no column linking a game to a CGM
   class or group, and inventing one without a membership resolver would fake a boundary.
   Documented as future work rather than approximated.
2. **Widening `sampling_participants.kind` to include `'student'`.** Requires a destructive
   table rebuild; the `student_id` discriminator achieves the same guarantee additively.
3. **A separate `student` value in `sampling_events.actor_type`.** Same CHECK problem; the
   event carries `actorKind: 'student'` and `actorStudentId` in its detail instead.
4. **Student↔member identity linking.** Still not done — and still not inferred from
   `cgm_students.email`.
5. **Invitation inbox.** Unchanged from M15: invitations are link-shaped.

## 11. Security / abuse matrix (§14)

### Student identity (9 cases)

| Case | Result | Evidence |
| --- | --- | --- |
| Valid student session reaches SAMPLING | 200, `actorKind: student` | `test:sampling` §24, browser §12 |
| Expired session | 401 | `test:sampling` §24 (expired row) |
| Revoked session | 401 | `test:sampling` §24 (revoked_at) |
| Suspended student with live session | 401 | `test:sampling` §24 (status `locked`) |
| Unknown token | 401 | `test:sampling` §24 |
| No credential | 401 | `test:sampling` §24 |
| Student token as `Authorization: Bearer` | 401 | `test:sampling` §24, browser §16 |
| Student token unlocks PHANTOM surfaces | 401 | `test:sampling` §24 (`/api/phantom/applications`) |
| Browser-supplied identity (index/telephone/class/owner flags) | ignored; identity only from the session | `test:sampling` §24 joins use only the session; `grep` for `body.owner` in routes is pinned by `test:sampling-ui` |

### Ownership (7 cases)

| Case | Result | Evidence |
| --- | --- | --- |
| Student creates a game | `owner_student_id` set, member columns `NULL` | `test:sampling` §24 |
| Student owns only their own games | list query keyed on `owner_student_id` | `test:sampling` §24 |
| Another student cannot open it | 403 | `test:sampling` §24 |
| A member cannot open it | 403 | `test:sampling` §24 |
| Student cannot open a member game | 403 | `test:sampling` §24 |
| PHANTOM still sees everything | 200 | `test:sampling` §24 |
| Never both owner kinds on one row | `COUNT(*) = 0` assertion + create guard | `test:sampling` §24 |

### Participation (8 cases)

| Case | Result | Evidence |
| --- | --- | --- |
| Student joins a discovery game | 200, `student_id` row | `test:sampling` §24 |
| Row is not a member row | `user_id`/`profile_id` NULL | `test:sampling` §24 |
| Student sees their own participation | `/discover` + `/me`, `kind: "student"` | `test:sampling` §24 |
| Organiser sees `kind: "student"` | participants list | `test:sampling` §24 |
| Duplicate join | replayed, one row | `test:sampling` §24 |
| Second student joins separately | two rows | `test:sampling` §24 |
| `members`-only invitation | 403 with a sentence | `test:sampling` §24 |
| Capacity | unchanged in-INSERT guard | `test:sampling` §15/§16 (existing) |

### Session lifecycle (5 cases)

Valid / expired / revoked / logout / cross-student — all covered by the rows above plus
browser §14 (refresh) and §15 (logout ends access, server-confirmed).

## 12. Test evidence (executed on this branch)

Server and source-level suites were run with `npm run …` in this workspace. The browser
suite was run against a real `wrangler pages dev` preview with a local D1.

| Suite | Before (M15) | After |
| --- | --- | --- |
| `npm run test:sampling` | 471 / 0 | **504 / 0** (+33, new §24) |
| `npm run test:sampling-ui` | 321 / 0 | **339 / 0** (+18, new §19, 6 updated pins) |
| `npm run test:cgm` | 1256 / 0 | **1256 / 0** (version pin updated) |
| `npm run test:cgm-ui` | 576 / 0 | **579 / 0** (+3) |
| `npm run test:client-portal` | 1623 / 0 | **1623 / 0** (version + index pins updated) |
| `npm run test:client-portal-ui` | 702 / 0 | **702 / 0** |
| `npm run test:founders` | 97 / 0 | **97 / 0** |
| `npm run test:founders-ui` | 115 / 0 | **115 / 0** |
| `npm run test:storage` | 141 / 0 | **141 / 0** |
| `npm run test:storage-ui` | 113 / 0 | **113 / 0** (version pin updated) |
| `npm run test:schema` | 20 / 0 | **20 / 0** |
| `npm run test:login-schema` | 16 / 0 | **16 / 0** |
| `npm run test:raw-delivery` | pass | **pass** |
| `npm run test:m15-browser` (jsdom against the shipped bundle) | 62 / 0 | **93 / 0** (+31, sections 12–16) |
| `npm run typecheck` | clean | **clean** |
| `npm run build` | ✓ | **✓** |

What is **real browser testing** here: `scripts/m15-browser-check.mjs` boots the shipped
production bundle in jsdom (a real DOM with real events and real `fetch`) against a running
`wrangler pages dev` with a local D1, and performs the journeys below. jsdom has no layout
engine, so **no pixel-level layout claim is made** — responsive behaviour is asserted at
960px/1024px and 390px by which navigation the app renders.

Browser journeys executed:

1. Member: signed in once at the member portal, SAMPLING opens with no second sign-in (M15).
2. Member: statistics, sections, create, discover, join, code join, refresh, expired state.
3. Guest: invitation link joins and plays without an account.
4. Mobile column: drawer reaches the same dashboard.
5. **Student (§12):** index number + permanent passkey → Student Portal → Sampling tab →
   dashboard `ready`, actor badge `Class student`, real name, no member sign-in, no raw
   token in the DOM.
6. **Student (§13):** creates a real game through the API; the server reports
   `ownership: "student"`, `isMine: true`; the game appears in *My games* after a refresh.
7. **Student (§14):** full page reload lands back in SAMPLING with the same session — no
   passkey, no member login, no member token in storage.
8. **Student (§15):** Sign out clears the session, returns to the student sign-in, and the
   old token is refused by the server (`401`).
9. **Student (§16):** a client-valid but server-ended session is named ("Your session
   ended…"), offers the student sign-in, shows no SAMPLING data, and is never a member login
   or a guest downgrade. A student token used as a bearer token is refused.

Honest limitation: this is jsdom, not a pixel-rendering browser, and the production
deployment was not exercised. Nothing in this document claims production readiness.

## 13. Acceptance map (S15-01 … S15-22)

| ID | Requirement | Result |
| --- | --- | --- |
| S15-01 | Student signs in once in CGM and reaches SAMPLING without another login | PASS |
| S15-02 | No member account required | PASS |
| S15-03 | No member-portal redirect | PASS |
| S15-04 | No passkey re-entry | PASS |
| S15-05 | No duplicated auth system (reuses `studentFromRequest`) | PASS |
| S15-06 | Identity only from the verified session; browser input ignored | PASS |
| S15-07 | Student never becomes a member (no bearer token, no member columns) | PASS |
| S15-08 | Distinct actor types, never interchangeable | PASS |
| S15-09 | Students may discover and join where permitted | PASS |
| S15-10 | Students see their own participation and results | PASS |
| S15-11 | Students may create/own games through an explicit student owner column | PASS |
| S15-12 | Students manage only their own games; no access to member/other/PANTOM games | PASS |
| S15-13 | Migrations additive, no rows lost, constraints + indexes | PASS |
| S15-14 | Migration documented and **not** applied to production | PASS |
| S15-15 | One shared engine, records and lifecycle | PASS |
| S15-16 | Dashboard shows real backend data only | PASS |
| S15-17 | Sampling tab opens directly, correct active state, survives refresh | PASS |
| S15-18 | Expiry → clear message + return to student sign-in; never member login / guest downgrade | PASS |
| S15-19 | Session lifecycle: valid/expired/revoked/logout/cross-student | PASS |
| S15-20 | Member and guest experiences unchanged | PASS (member 1–10, guest 9 in the browser suite) |
| S15-21 | PHANTOM boundaries untouched; students never PHANTOM | PASS |
| S15-22 | Real backend and browser verification recorded, gaps not concealed | PASS |

Conditional items, stated plainly:

* **CONDITIONAL — class/group-scoped audiences.** Not implemented; no backend model exists.
* **CONDITIONAL — `kind` column.** A student row is stored as `guest` + `student_id`; every
  API reports `student`, but a raw SQL reader sees `guest`.
* **CONDITIONAL — browser evidence.** jsdom, not a pixel browser; no production smoke test.

## 14. Files changed

Server: `functions/lib/sampling/{service,routes,join,participants,schema}.ts`,
`functions/lib/schema.ts`.

Client: `src/lib/sampling.ts`,
`src/components/Sampling/SamplingPortal.tsx`,
`src/components/Sampling/portal/MemberSamplingDashboard.tsx`,
`src/components/ClassGroups/StudentPortal.tsx`.

Tests: `scripts/sampling-tests.mjs`, `scripts/sampling-ui-tests.mjs`,
`scripts/cgm-tests.mjs`, `scripts/cgm-ui-tests.mjs`, `scripts/client-portal-tests.mjs`,
`scripts/m14-ui-tests.mjs`, `scripts/m15-browser-check.mjs`.

Docs: this file.
