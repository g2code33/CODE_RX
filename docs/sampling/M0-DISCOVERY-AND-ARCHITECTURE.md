# SAMPLING — M0 Discovery & Architecture Proposal

**Status:** Discovery complete. Architecture proposed. M1/M2 approved for implementation by the
product owner in this session ("M0 + M1 + M2", per-number visibility with a hidden default and a
bulk "set all" control). **M3** (two-beat reveal, participant claims, per-link expiry) was approved
and shipped separately; see `docs/sampling/M3-CLAIMS-AND-EXPIRY.md`.

**Addendum of 2027-01-02:** the product owner's authoritative addendum on member ownership, guest
participation and portal integration is recorded in §11. It does not change M0–M3; it fixes the
architecture the later milestones must build to.

**Base commit:** `2193a6c` (`main`), branch `arena/a839a485-code-rx`.

This document is deliberately written *before* any code change. It records what actually exists in
the repository, what the specification asks for, and the smallest additive architecture that closes
the gap without touching anything outside SAMPLING.

---

## 1. What actually exists today

### 1.1 Runtime & hosting

| Layer | Reality |
| --- | --- |
| Frontend | React 19 + Vite 7 + Tailwind 4, single-file bundle, hash routing inside `src/App.tsx` |
| API | Cloudflare Pages Functions, Hono, entry `functions/[[path]].ts` |
| Data | Cloudflare D1 (SQLite). One idempotent `ensureSchema` runs on cold start |
| Auth | One member session (`codeRx_token`), resolved by `memberFromRequest` in `functions/lib/cgm/service` |

There is **no** second auth system and **no** separate database. SAMPLING reuses both.

### 1.2 Files that make up SAMPLING today

```
functions/lib/sampling/core.ts       207 lines — pure rules: config validation, team names,
                                                turn arithmetic, CSPRNG uniform pick, pool math
functions/lib/sampling/tokens.ts     167 lines — 32-byte CSPRNG tokens, SHA-256 lookup hash,
                                                AES-GCM sealed copy
functions/lib/sampling/service.ts    836 lines — rows, audit, ownership, snapshots, create,
                                                atomic drawNumber, start/pause/resume/skip/end,
                                                link regenerate/revoke/restore, CSV
functions/lib/sampling/routes.ts     426 lines — /api/sampling/* (organizer) and
                                                /api/sampling/team/<token>* (team)
functions/lib/sampling/schema.ts      96 lines — 4 tables, 9 indexes, all additive
src/lib/sampling.ts                  359 lines — routes, types, API, copy/share/export helpers
src/components/Sampling/SamplingWorkspace.tsx  796 lines — home, link desk, monitor, results
src/components/Sampling/SamplingSetup.tsx      293 lines — create a game
src/components/Sampling/SamplingTeam.tsx       524 lines — the team stage
scripts/sampling-tests.mjs           730 lines — 157 backend assertions over real HTTP
scripts/sampling-ui-tests.mjs        341 lines — 111 source/architecture assertions
scripts/sampling-browser-check.mjs   455 lines — 46 assertions over the shipped bundle
```

### 1.3 Routes

| Address | Surface | Credential |
| --- | --- | --- |
| `#sampling` | organizer home (active / previous games) | member session |
| `#sampling/game/<id>` | setup result → link desk → monitor → results | member session + ownership |
| `#sampling/team/<token>` | one team's stage | the link itself |

### 1.4 Data

`sampling_games`, `sampling_teams`, `sampling_draws`, `sampling_events`.

The fairness guarantees are **constraints**, not code paths:

- `UNIQUE(game_id, number)` — a number cannot be drawn twice.
- `UNIQUE(game_id, turn_index)` — one draw per turn.
- `UNIQUE(game_id, idempotency_key) WHERE idempotency_key IS NOT NULL` — a retry returns the
  original draw.
- The draw is one `db.batch()` (one transaction) whose `INSERT … SELECT` re-checks the turn, the
  turn's emptiness and the number's availability inside SQL.

### 1.5 What the game state machine actually is

`sampling_games.status` is `draft | active | paused | completed | ended`, enforced by a `CHECK`
constraint written into the table by the shipped schema. **That `CHECK` cannot be extended in place
on a live database** — SQLite would require a 12-step table rebuild, which is exactly the kind of
destructive migration this repository forbids.

---

## 2. Gap against the specification

| Spec | Requirement | Today | Milestone |
| --- | --- | --- | --- |
| §2.1 | Manual consignment assignment | **absent** | M2 |
| §2.1 | Bulk assignment, random + controlled, quantities, preview, regenerate | **absent** | M2 |
| §2.2 | Mixed per-number visibility, hidden default, server-enforced | **absent** | M2 |
| §2.3 | Claim lifecycle | absent (schema-shaped only) | M4 |
| §3 | Five game modes | single implicit "competitive" | M5 |
| §4.1–4.4 | Consignment model, categories, templates | **absent** | M2 (templates → M6) |
| §5.1–5.3 | Number config, draw validation, turns | **present and tested** | M1 (hardening only) |
| §6 | Participant experience, reveal, links | **present** (two-beat reveal, claims, link expiry) | M3 — shipped |
| §7 | Claim workspace | absent | M4 |
| §8 | Scoring | absent | M4 |
| §9–11 | Dashboard, live control, reports | monitor + CSV present; dedicated dashboard/report set partial | M6 |
| §13.1 | Consignment integrity, publication lock | **absent** | M1/M2 |
| §15 | Lifecycle Draft → Published → Ready → Active → Paused → Completed → Archived | only play states | M1 |
| §16 | Acceptance tests for engines | number engine covered; consignment/claim not | every milestone |

**Conclusion:** the number/turn engine is real and already adversarial-tested. The missing core is
the **consignment engine** and the **publication lifecycle** that protects it. Those are M1 and M2.

---

## 3. Architectural decisions

### 3.1 Additive only — no table rebuilds

- New tables are new `CREATE TABLE IF NOT EXISTS` statements appended to `SAMPLING_SCHEMA`.
- New columns on `sampling_games` are added **both** to the `CREATE TABLE` (so a fresh database has
  them) **and** to `SAFE_MIGRATIONS` in `functions/lib/schema.ts` (so a live database gains them),
  with a `VAULT_SCHEMA_VERSION` bump in the same commit — the discipline that file documents.
- No existing column, index, row or `CHECK` constraint is altered or dropped.
- Migration is re-runnable and the version stamp is only written when every column is present.

### 3.2 Lifecycle: derived, not re-created

The shipped `status` column keeps its exact meaning (`draft/active/paused/completed/ended`), so
every existing route, screen and assertion keeps working. The specification's lifecycle is then
**derived** from additive timestamps:

| Derived lifecycle | Condition | Spec state |
| --- | --- | --- |
| `draft` | `status='draft'`, `published_at IS NULL` | Draft |
| `ready` | `status='draft'`, `published_at` set | Published / Ready |
| `active` | `status='active'` | Active |
| `paused` | `status='paused'` | Paused |
| `completed` | `status='completed'` | Completed |
| `cancelled` | `status='ended'` | Cancelled |
| `archived` | `archived_at` set | Archived |

Valid transitions are enforced in the service, not the browser:

```
draft → ready            publish  (validates coverage when require_consignments = 1)
draft|ready → active     start    (auto-publishes; same validation)
active ↔ paused          pause / resume
active|paused|ready|draft → cancelled   end (confirmed)
completed|cancelled → archived          archive (confirmed)
archived → *             refused
```

`ended` keeps its shipped label "Ended early"; the derived lifecycle calls it *cancelled*, which is
the specification's word for the same terminal state.

### 3.3 Consignment model: one instance per number, tagged by batch

The specification wants "create a list with quantities" *and* "edit selected numbers individually".
Those two pull in opposite directions if a definition is shared by several numbers: editing one
number would edit all of them.

Chosen model:

- `sampling_consignments` holds one **consignment instance** per assignment (title, category,
  description, instructions, reward, claim policy, notes, status).
- `sampling_number_consignments` is the **binding**: `UNIQUE(game_id, number)`, holding the number's
  own `visibility`, `reveal_audience`, `assignment_method` (`manual | bulk_random | bulk_controlled`)
  and the `batch_id` of the bulk run that created it.
- Bulk generation therefore creates *N instances*, one per number, all sharing a `batch_id`. Editing
  a number afterwards edits only that instance; regenerating a batch deletes and recreates only that
  batch.

This makes "at most one active consignment per number" a database constraint rather than a
convention (spec §13.1), and it keeps manual and bulk editing from fighting each other.

### 3.4 Bulk distribution is planned before it is applied

`sampling_bulk_plans` stores a preview: the normalised request, the CSPRNG seed, and the resulting
allocation. Applying a plan writes it; regenerating creates a *new* plan and supersedes the old one.
Consequences:

- the allocation the organizer previewed is exactly the allocation that is applied;
- the browser never decides the distribution (spec §13.2);
- the plan, its seed and its application are auditable;
- applying is refused if the game moved on (started, or the target numbers became occupied).

### 3.5 Visibility is a server-side projection, never a CSS treatment

Every payload is built by one resolver in `consignments.ts`:

| visibility | reveal_audience | before draw | after draw |
| --- | --- | --- | --- |
| `public` | any | visible to everyone | visible to everyone |
| `hidden` | `everyone` | hidden | visible to everyone |
| `hidden` | `team` | hidden | visible only to the team that drew it |
| `hidden` | `organizer` | hidden | hidden to teams |
| `organizer` | any | hidden | hidden to teams (organizer always sees it) |

`organizer` notes never enter a team payload, at any visibility, ever.

### 3.6 Where the organizer sees it

The full consignment studio is a fourth address, `#sampling/game/<id>/consignments`, reached from the
game screen. The game screen itself only carries a cheap coverage summary so its 4 s poll stays
cheap on a 2 000-number game.

---

## 4. Proposed schema (M2)

```sql
sampling_consignments            one instance per assignment (content + claim policy)
sampling_number_consignments      number ↔ instance, UNIQUE(game_id, number), visibility
sampling_bulk_plans               previewed allocation + seed + status
```

plus additive columns on `sampling_games`:

```sql
published_at DATETIME
archived_at DATETIME
require_consignments INTEGER NOT NULL DEFAULT 0
default_consignment_visibility TEXT NOT NULL DEFAULT 'hidden'
game_mode TEXT NOT NULL DEFAULT 'competitive'
```

Indexes: `UNIQUE(game_id, number)` on the binding, `(game_id, batch_id)` on instances,
`(consignment_id)` on the binding, `(game_id, status)` on plans.

**Why `game_mode` now:** M1 is "game engine foundation". A validated, defaulted `game_mode` column
lets M5 add modes as configuration rather than a migration race. Only `competitive` and
`fair_selection` are accepted in M1/M2; the rest are refused until their engine ships, which is
honest rather than shipping dead values.

---

## 5. Migration & rollback

**Forward (automatic, on cold start):**

1. `SCHEMA` statements run first, so the three new tables exist.
2. `SAFE_MIGRATIONS` adds the five columns to an older `sampling_games`.
3. The version stamp is written only if every column is present.
4. Indexes run after migrations, as `ensureSchema` already orders them.

**Backward compatible:** every new column has a default; every new table is unreferenced by phase-1
code paths. A phase-1 build running against a migrated database behaves exactly as before.

**Rollback:** redeploy the previous build. New tables and columns are ignored; no down-migration is
required because nothing existing was rewritten. The only irreversible act is *data*, not shape:
once an organizer publishes a game and it is played, its draws remain.

---

## 6. Access-control matrix (M2)

| Operation | Who | Rule |
| --- | --- | --- |
| Read/write consignments of a game | owner organizer, PHANTOM | `canManage(game, organizer)` |
| Read organizer-only consignment | organizer only | never serialised into a team payload |
| Read hidden consignment before draw | nobody on the team surface | resolver returns nothing |
| Reveal hidden consignment | after the draw row exists | by `reveal_audience` |
| Mutate consignments | organizer | refused once the game is not a draft or a draw exists |
| Apply a bulk plan | owner | refused if the plan belongs to another game or was already applied |
| Preview as a team | owner | the same resolver the team API uses |

---

## 7. Randomisation (M2 additions)

- Bulk distribution order: Fisher–Yates over the target numbers, driven by the existing
  `uniformIndex` rejection-sampling CSPRNG. `Math.random()` remains forbidden in `functions/`.
- The plan's seed is stored for audit. It is **not** a numbering seed and cannot influence any
  draw: the draw pool is read at draw time from `sampling_draws`.
- Regeneration after play begins is refused, so a published allocation cannot be re-rolled.

---

## 8. Test strategy (M2)

| Suite | What is added |
| --- | --- |
| `scripts/sampling-tests.mjs` | schema/index presence; manual assign/edit/remove; per-number visibility; bulk preview → apply → regenerate; quantity overflow; mixed bulk + manual; set-all visibility; publication gate; consignment lock after start; hidden/public/organizer payload projection before and after a draw; audit events; regression of the phase-1 draw suite |
| `scripts/sampling-ui-tests.mjs` | studio route, test ids, lock banner, no client-side visibility decision, bulk workflow shape, accessibility labels |
| `scripts/sampling-browser-check.mjs` | unchanged journey must still pass |
| Existing suites | `test:cgm`, `test:client-portal`, `test:raw-delivery` must stay green |

---

## 9. Risks and honest open questions

1. **`CHECK` constraints are frozen.** New status values cannot be added to `sampling_games.status`
   without a table rebuild; hence the derived lifecycle. Accepted.
2. **Bulk instances inflate rows.** A 2 000-number game with full coverage stores 2 000 consignment
   rows and 2 000 bindings. Acceptable at the platform's scale; the studio paginates the grid.
3. **Team payload growth.** Public consignments on a huge board would bloat every 2.5 s poll. The
   payload caps the pre-draw public list and sends only *drawn* reveals.
4. **Claims were out of scope for M2.** `claim_policy`, `fulfilment_requirements` and `expires_at`
   were stored so M4 would add behaviour, not columns. *Superseded:* M3 creates one claim per draw
   in the draw transaction and lets the owning team move it `pending → claimed`; fulfilment,
   disputes, cancellation and expiry sweeps remain M4.
5. **Templates (spec §4.4) are M6.** The instance model already supports exporting one game's
   consignments as a template; the storage is not added yet, to avoid unused tables.
6. **"Participant" granularity does not exist yet.** Phase 1 models teams, not individual
   participants inside a team. `reveal_audience = team` is therefore the finest audience that can be
   enforced today; `participant` is deliberately not offered until the participant model exists.

---

## 10. Milestone plan beyond this session

| Milestone | Content | State after this session |
| --- | --- | --- |
| M0 | This document | **done** |
| M1 | Lifecycle, publication gate, archive, settings, foundation | **implemented & tested** |
| M2 | Consignment engine: manual, bulk, visibility, lock, audit | **implemented & tested** |
| M3 | Animated reveal, participant dashboard, claim creation, link expiry | **implemented & tested** |
| M4 | Claims, scoring, challenges, questions | not started |
| M5 | Game modes | `game_mode` column + validation; engines not started |
| M6 | Dashboard, templates, reports | coverage + existing monitor/CSV only |
| M7 | Security audit, concurrency, performance | number engine already adversarial-tested |
| M8 | Final acceptance | not started |

---

## 11. Addendum (2027-01-02): member ownership, guest participation, portal integration

This section records the authoritative addendum so the later milestones are built against one
architecture rather than three drifting ones. Nothing here is implemented yet; nothing here changes
M0–M3. It is the contract the next milestones must satisfy.

### 11.1 The acceptance sentence

> A member can create a game, share a link with external friends who have no CODE Rx accounts, have
> those friends participate securely, and later retrieve the complete game and participation history
> through the creator's account.

Every decision below exists to make that sentence true, and every later milestone is judged by it.

### 11.2 Ownership model — two game classes, one engine

| Class | Owner column | Who may create | Who may manage |
| --- | --- | --- | --- |
| Society-owned | `owner_user_id IS NULL` (society scope) | authorised society organisers | PHANTOM / society admins, per their permissions |
| Member-owned | `owner_user_id = <authenticated member>` | **any authenticated member** | that member; society admins only through the audit-gated administrative path |

`sampling_games.owner_user_id` already exists and is already the authority in `canManage()`; the
addendum therefore needs **no new ownership column**, only the removal of the organiser allow-list
from the *create* path and a visible "my games" surface. Ownership is always derived from the
authenticated server-side identity — never from a body field, a query string or a link.

Sharing a game never transfers ownership. Transfer, if it is ever added, must be an explicit,
audited action available only to the current owner.

### 11.3 Three access channels, one central engine

1. **Standalone SAMPLING** — the existing workspace (`#sampling`), unchanged in behaviour.
2. **Member portal** — the same workspace embedded where members already are, gated by the same
   session. This is a *route and navigation* addition, not a second implementation.
3. **External guest** — a tokenised participant surface that needs no account.

Hard rule (addendum §H): one engine, one API, one projection layer. The participant bundle is
already produced by a single resolver (`teamConsignmentBoard` / `teamClaimViews`); the guest
channel must consume exactly that, so a policy enforced for members is enforced for guests by
construction.

### 11.4 Participation methods — both, deliberately

- **Discovery + join:** a member sees eligible *open* games (society-owned published games and
  member-owned games the creator opened to discovery) and joins one, subject to its registration
  policy, limits, approval flag and closing date.
- **Invitation:** a private invitation (named recipient) or a restricted / open link, with expiry,
  revocation and registration closure.

Both paths converge on the same join service, so limits, approval and closure are enforced once.

### 11.5 Guest identity policy — per game, server-enforced

Each game carries its own `guest_identity_policy`: which fields are `hidden` / `optional` /
`required`, with **display name as the minimum default**. Phone and email are optional or required
according to the organiser's choice; nothing else is collected by default (addendum §C).

- Validation happens in the service layer, not the browser. A guest payload that omits a required
  field is refused with a specific, non-leaky message.
- The policy is snapshotted onto the participant row at join time, so changing the policy later
  cannot retroactively invalidate participation that was valid when it happened.
- Data minimisation is a product rule, not a preference: no date of birth, no address, no
  government identifiers, and no field that is not needed to run the game.

### 11.6 Persistent guest records and credential scopes

Guest participation is a first-class record, not a session: identity, team membership,
participation, draws, results, scores, challenges, consignment allocations and claims all hang off
the game and the guest row (addendum §D).

Two **separate** credential scopes, never one token doing both jobs:

| Credential | Scope | Properties |
| --- | --- | --- |
| Invitation / join link | *may join this game* | unguessable, revocable, expirable, shareable, may carry a registration limit |
| Participant credential | *is this one participant in this game* | unguessable, per-participant, returnable, never revocable by revoking an invitation |

Revoking an invitation stops *future* joins; it must never erase or invalidate the historical
participation of people who already joined (addendum §F). Guest return access is the participant
credential alone — no account, no email round-trip required.

### 11.7 Secure sharing controls

Private invitations, restricted links and open links; registration limits; optional approval; start
and end dates; expiry; revocation; registration closure. Every one of these is a server-side check
on the join path, and every one produces an audit record. Closed is closed: a revoked or expired
link returns a specific refusal, never a generic failure and never a silent join.

### 11.8 Permissions, retention and privacy

- Guests may read only their own participation; ownership and membership are resolved from the
  credential, never from a client-supplied id (the M3 claim path is the model: the query's `WHERE`
  is the authorisation).
- Owners can manage their own games and see their own history; society admins act only within their
  permissions and leave an audit trail.
- Archival preserves records. Retention, deletion, backup and privacy controls are a *delivery*
  requirement, not a later tidy-up: a guest's right to have their identity removed must be
  satisfiable without destroying the organiser's game history (pseudonymise the participant,
  preserve the draw), and that is decided before guest data is collected, not after.

### 11.9 Milestone proposal (requires separate approval, per addendum §I)

| Milestone | Content | Why in this order |
| --- | --- | --- |
| **M4** | Claims workspace: fulfil, dispute, cancel, expire sweeps, evidence — plus scoring | finishes the reward loop M3 opened |
| **M5** | Game modes (all five) | engine work, no identity surface |
| **M6** | Dashboard, templates, reports | reads what already exists |
| **M9** | Member ownership: open creation for every member, "my games", discovery and join | **implemented & tested** — `docs/sampling/M9-MEMBER-OWNED-GAMES.md` |
| **M10** | Guest identity policies, persistent guest records, participant credentials, return access | **implemented & tested** — `docs/sampling/M10-GUEST-IDENTITY-AND-PARTICIPATION.md` |
| **M11** | Invitations, restricted/open links, limits, approval, dates, revocation, closure | **implemented & tested** — `docs/sampling/M11-SHARING-AND-ACCESS-CONTROLS.md` |
| **M12** | Member portal integration of SAMPLING (same engine, same APIs) | **implemented & tested** — `docs/sampling/M12-MEMBER-PORTAL-INTEGRATION.md` |
| **M7/M8** | Security audit, concurrency, performance; final acceptance | re-run over the new identity surface |

M7/M8 keep their numbers so the existing plan is not renumbered; the addendum's work lands as
M9–M12 and is pulled into the M7 audit before final acceptance.
