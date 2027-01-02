# M16 — editing teams that already exist

Status: **implemented and tested on this branch**; CI green; merged after review. No
migration and no production deploy were needed for this change.

Related: `docs/sampling/M15-UNIFIED-MEMBER-EXPERIENCE-AND-PORTAL-REDESIGN.md` (§3.1 endpoints),
`docs/sampling/M15-STUDENT-AUTHENTICATION-AND-PORTAL-INTEGRATION.md` (actor model reused here).

---

## 1. The request

The game monitor showed every team's progress, its link and its expiry — but once a game was
created its team names were frozen for ever. A typo ("Team Alfa") meant a new game. The ask:
**edit teams that already exist — their names and the rest — both individually and for the
whole list.**

## 2. What a rename is, and what it is not

A rename is a **label change**. It writes `sampling_teams.name` and nothing else:

* the team's `id`, `position`, `token_hash`, `token_enc`, `token_hint` and `status` do not move;
* its link keeps working, and the team's own screen shows the new name;
* its draws, claims, participations and spin counters are untouched;
* the game's `current_turn` / `current_team_id` cursor is untouched — so a rename is safe
  **while the game is in play**, which is exactly when a typo is noticed.

"The rest" that can be edited in the same save is the link's access expiry
(`sampling_teams.access_expires_at`), which until now had its own separate control.

## 3. The rules (identical to creation)

`updateTeams()` in `functions/lib/sampling/service.ts` validates with the same constants
`parseGameConfig` uses at creation (`SAMPLING_LIMITS.maxTeamName`, collapsed whitespace):

| Input | Result |
| --- | --- |
| `"  Team   Bravo  "` | stored as `"Team Bravo"` |
| empty / whitespace-only | `400` — *Give the team a name.* |
| > 40 characters | `400` — *Team names must be 40 characters or fewer.* |
| a name another team in the game already has, ignoring case | `409` — *Two teams are both called “X”. Give each team its own name.* |
| the same name the team already has | `200`, `changed: []` (a no-op, not an error) |
| a team id from another game | `404` |
| an archived game | `409` — *This game is archived. Its teams are part of the record.* |

Uniqueness is checked over the **final state of the game**, not just the rows being edited: a
bulk save that renames team B to "Twin Team" and team C to "twin team" is refused whole, and so
is renaming B onto the name team A still holds.

## 4. Two routes, one engine

| Route | Use |
| --- | --- |
| `PATCH /api/sampling/games/:id/teams/:teamId` | edit one team: `{ name?, accessExpiresAt? }` |
| `PATCH /api/sampling/games/:id/teams` | edit the whole list: `{ teams: [{ id, name?, accessExpiresAt? }] }` |

Both:

* pass through `withManagedGame` — the same ownership gate as every other organiser action,
  so members manage member-owned games, students manage their own student-owned games, PHANTOM
  oversees all, and nobody reaches another actor's game;
* are rate limited;
* validate **everything** first and then write with a single `db.batch(...)`, so a bulk save is
  all-or-nothing — it can never leave two teams sharing a name or apply half a change;
* write every change to **both** trails: the game's own history (`team_renamed`,
  `team_access_expiry_set/cleared`, with `previousName`) and the platform audit PHANTOM reads
  (`sampling.team_renamed`). A student's edit carries `actorKind: "student"` and no member id;
* return `{ changed, bundle }` so the organiser's screen updates from the server's own answer.

No new table, no new column, no migration, no schema-version change.

## 5. Interface

**Whole list.** The Team progress section opens with an *Edit teams* card. "Edit all teams"
reveals one row per team — name and link expiry — with *Save N changes* and *Reset*. Only
changed rows are sent; unchanged teams are never rewritten.

**One team.** Every team card carries *Edit team*, which opens its own small form (name +
link expiry) and saves just that team. The toast names what happened: *Team renamed to “X”.*

Both are disabled on an archived game and (for the expiry field) on a revoked team, matching
the rules the server enforces.

Test hooks: `sampling-teams-editor`, `sampling-teams-edit-toggle`, `sampling-bulk-name-<id>`,
`sampling-bulk-expiry-<id>`, `sampling-teams-save`, `sampling-teams-reset`,
`sampling-team-edit-<id>`, `sampling-team-name-<id>`, `sampling-team-expiry-<id>`,
`sampling-team-save-<id>`, `sampling-team-cancel-<id>`, `sampling-team-error-<id>`,
`sampling-teams-error`.

## 6. Test evidence (executed on this branch)

| Suite | Before | After |
| --- | --- | --- |
| `npm run test:sampling` | 504 / 0 | **542 / 0** (+38, new §25) |
| `npm run test:sampling-ui` | 339 / 0 | **354 / 0** (+15, new §21) |
| `npm run test:cgm` / `-ui` | 1256 / 0 · 579 / 0 | **1256 / 0 · 579 / 0** |
| `npm run test:client-portal` / `-ui` | 1623 / 0 · 702 / 0 | **1623 / 0 · 702 / 0** |
| `npm run test:founders` / `-ui` | 97 / 0 · 115 / 0 | **97 / 0 · 115 / 0** |
| `npm run test:storage` / `-ui` | 141 / 0 · 113 / 0 | **141 / 0 · 113 / 0** |
| `npm run test:schema` / `test:login-schema` / `test:raw-delivery` | 20 / 0 · 16 / 0 · pass | **20 / 0 · 16 / 0 · pass** |
| `npm run test:m15-browser` (jsdom vs the shipped bundle + `wrangler pages dev`) | 93 / 0 | **105 / 0** (+12, new §17) |
| `npm run typecheck` / `npm run build` | clean / ✓ | **clean / ✓** |

### Server cases proven (`test:sampling` §25)

rename lands and is echoed back · only the name moves (id, position, link hash, status
unchanged) · whitespace collapsed · empty refused · over-length refused · case-insensitive
duplicate refused and nothing changed · same-name save is a no-op · unknown team 404 ·
another organiser 403 · signed-out 401 · rename mid-game keeps the turn cursor, the drawn
number and the working team link · expiry set in the same save · bulk rename of several teams ·
bulk duplicate refused whole · bulk cannot reach another game's team · empty bulk refused ·
bulk by a stranger 403 · every rename in the game history with the previous name · every rename
in `audit_logs` · archived game 409 · a member cannot rename a student-owned game's team · the
student can rename their own, recorded as a student action.

### Browser cases proven (`m15-browser-check` §17)

The organiser opens the monitor for a real game, opens the whole-list editor, renames a team,
sees the *updated* message, and the server confirms the new name while the untouched team keeps
its own. Then the per-team form renames the second team; both renames appear on the game's
history. Everything runs against the shipped bundle in jsdom with real events and real `fetch`.

Honest limitation, unchanged from the previous milestone: jsdom is not a layout engine, so no
pixel-level claim is made, and the production deployment was not exercised.
