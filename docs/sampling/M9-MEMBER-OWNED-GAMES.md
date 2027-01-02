# M9 — Member-owned games

**Verdict: COMPLETE.** Branch `arena/429f21f1-code-rx`, base `main` @ `8a20923`.

## 1. Objective
Any authenticated CodeRx member can create, own and manage personal games with no executive,
administrator, class-leader or allow-list privilege — through the same engine Society games use.

## 2. Architecture inspected (what was already true)
`sampling_games.owner_user_id` already existed (`idx_sampling_game_owner`), `samplingOrganizer()`
already accepted any active member, `createGame()` already bound the owner from the session, and
`canManage()` + `withManagedGame()` already enforced object-level ownership on every managed route.
M9 therefore *hardened and surfaced* ownership rather than rebuilding it.

## 3. Design decisions
- One ownership column, two classes: `owner_user_id IS NULL` = Society-owned, `NOT NULL` = member-owned.
- Ownership is **never** read from a request body; `parseGameConfig` ignores unknown fields and the
  route passes the session identity.
- A game cannot be created without a resolved owner: `createGame()` throws
  `A game needs an authenticated owner.` if `owner.userId` is not a positive integer. Without this, a
  session that ever yielded `null` would have silently produced a Society-owned game.
- Ownership is classified per response (`ownership`, `isMine`) and never serialises another member's
  identity.
- No Society-administrator policy was invented: Society-owned games remain PHANTOM-administered,
  documented as a governance gap.

## 4. Files changed
- `functions/lib/sampling/service.ts` — owner assertion in `createGame`; optional registration columns on `GameRow`.
- `functions/lib/sampling/routes.ts` — workspace returns `myGames`, `joined`, `canCreate`, and per-game
  `ownership` / `isMine`.
- `src/lib/sampling.ts` — `OwnedGameSummary`, `MyParticipation`, workspace shape.
- `src/components/Sampling/SamplingWorkspace.tsx` — **My games** section, ownership badges, helpful empty
  state, **Games you are in**.
- `src/index.css` — `.sampling-ownership` for both classes.

## 5. Database migrations
None required for M9. (`GameRow` gained optional typings for M10/M11 columns only.)

## 6. API/service changes
`GET /api/sampling/games` now separates `myGames` from `joined` and labels every game
`ownership: 'society' | 'member'` with `isMine`. Nothing else changed; every existing managed route
keeps its 403 path.

## 7. UI changes
My games list with *My game* / *Member game* / *Society game* badges, a real empty state that says any
member can create a game, and a separate *Games you are in* section with the member's own participant
record.

## 8. Security controls
Server-derived owner; owner immutability across publish/start/pause/resume/end/archive/consignments/
claims; 18-operation cross-member isolation matrix returning 403; unknown ids return 404 so games
cannot be probed; participants and guests can never reach a managed route.

## 9. Tests executed
`test:sampling` §14, `test:sampling-ui` §12, `test:sampling-browser` §11.

## 10. Actual results
`SAMPLING TESTS: 361 passed, 0 failed` (3 consecutive runs) · `SAMPLING UI TESTS: 236 passed, 0 failed`
· `SAMPLING BROWSER CHECKS: 122 passed, 0 failed`.

## 11. Known limitations
Society-owned games (`owner_user_id IS NULL`) can only be administered by PHANTOM; there is no
society-admin role in the current model, so none was invented. Ownership transfer is out of scope.

## 12. Rollback/recovery
M9 is code-only; reverting the commits restores the previous behaviour. No data migration to undo.

## 13. Acceptance criteria
Met — see §13.1–13.7 of the assignment, each covered by a named check in §14 of the sampling suite.

## 14. Completion verdict
**COMPLETE.**
