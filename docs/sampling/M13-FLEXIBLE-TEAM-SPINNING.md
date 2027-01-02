# M13 — Flexible team spinning

**Verdict: PASS.** Branch `arena/41faeed6-code-rx`, cut from `main` @ `2bf6652`.
No production deployment, no production migration, no data changes.

---

## 1. Feature overview

Flexible team spinning is a **rules layer on the existing draw engine**, not a second engine.
An organiser may now decide:

1. whether any eligible team may spin at any time (**spin-anytime**),
2. whether each team has a **maximum number of spins**,
3. what must be true **before a team spins again** (a set of conditions, evaluated ALL or ANY),
4. nothing at all about completion — **the game still ends only when the organiser ends it**.

With every setting at its default the game behaves exactly as it did before this milestone:
turn order A → B → C, no limit, no conditions.

## 2. Architecture inspected before any edit

| Question | Finding |
| --- | --- |
| Where is the spin decided? | `drawNumber()` in `functions/lib/sampling/service.ts` — one function, one `db.batch()` |
| What protects a spin? | `UNIQUE(game_id, number)`, `UNIQUE(game_id, turn_index)`, the turn guard `g.current_team_id = ?` and the idempotency key |
| Where does turn state live? | `sampling_games.current_turn` / `current_team_id` — server-side only |
| What blocks a spin today? | status ≠ active, not your turn, no numbers left, revoked link, duplicate request |
| Where do outcomes live? | `sampling_draws` (the canonical spin record), `sampling_claims` (one per draw), `sampling_events` (audit) |
| What config exists? | `sampling_games` columns + `guest_identity_policy` JSON (M10) — a JSON document validated in `participants.ts` is the established precedent |
| Who may change a game? | `withManagedGame()` → `canManage()` → `owner_user_id` (M9), PHANTOM for Society games |
| Any task/question engine? | **None.** So `previous_task_completed` and `answer_correct` cannot be evaluated and are not implemented |

Because of that last row, two condition types named in the brief are **deliberately absent**, and the
API refuses them by name rather than accepting a condition it could never check.

## 3. Configuration schema

Stored on the game row as `spin_policy` (JSON, versioned):

```json
{
  "version": 1,
  "anytime": false,
  "maxSpins": null,
  "conditionMode": "all",
  "conditions": []
}
```

| Field | Meaning | Validation |
| --- | --- | --- |
| `anytime` | `true` = any eligible team may spin without waiting for its turn | must be a real boolean |
| `maxSpins` | `null` = no configured maximum; otherwise a positive integer | `0`, negatives, fractions, text, `> 500` and `> total numbers` are refused — never read as "unlimited" |
| `conditionMode` | `all` \| `any` | anything else is refused |
| `conditions` | 0–8 entries, no duplicates | unknown types refused; unsupported types refused by name |

**Backward compatibility.** The column ships with
`DEFAULT '{"version":1,"anytime":false,"maxSpins":null,"conditionMode":"all","conditions":[]}'`.
Every existing row therefore reads as the shipped behaviour without being rewritten, and a corrupt or
unknown stored document falls back to that same default (`parseStoredSpinPolicy`) — never to something
more permissive.

## 4. Condition types actually implemented

| Type | Decided from | Reason code |
| --- | --- | --- |
| `previous_outcome_resolved` | counts this team's claims on its **previous draw** still in `pending`/`disputed` | `PREVIOUS_OUTCOME_PENDING` |
| `organiser_approval` | a live row in `sampling_spin_approvals` for that team **and that spin** | `ORGANISER_APPROVAL_REQUIRED` |
| `another_team_spun` | another team's `turn_index` greater than this team's last | `ANOTHER_TEAM_SPIN_REQUIRED` |
| `min_wait_seconds` | server `CURRENT_TIMESTAMP` on the team's last draw vs server now | `WAITING_PERIOD_NOT_ELAPSED` |

**Not implemented, on purpose:** `previous_task_completed`, `answer_correct`. SAMPLING has no task or
question engine; a condition satisfied by the browser would be a security hole dressed as a feature.

**Semantics that matter:**

- Conditions describe what happens **between** spins. The **first** spin is never blocked
  (`conditions firstSpin` returns every condition as satisfied with *"First spin — this applies after
  your next number"*).
- An empty condition list imposes no blocker.
- `ALL` requires every condition; `ANY` requires one. When `ANY` has several unmet conditions, it reports
  the soonest waiting period so the UI can count down honestly.
- "Outcome resolved" means the **team** settled it (claimed). What the organiser does afterwards belongs
  to the claims engine (M3/M4) and would otherwise make the condition permanently unsatisfiable.

## 5. Eligibility evaluation

One function, three callers:

```
spinEligibility(db, game, team)      functions/lib/sampling/service.ts
   ├── teamBundle()          → the team screen
   ├── organizerBundle()     → who can still spin (per team + summary)
   └── POST /team/:token/spin → the decision, before and after the write
```

Order of checks and their codes:

| Check | Code | HTTP |
| --- | --- | --- |
| team revoked | `TEAM_NOT_ELIGIBLE` | 403 |
| game not active | `GAME_NOT_ACTIVE` | 423 (410 when finished) |
| not this team's turn **and** turn order on | `WAITING_FOR_TURN` | 409 |
| team's spins used | `SPIN_LIMIT_REACHED` | 409 |
| pool empty | `NO_NUMBERS_AVAILABLE` | 410 |
| unmet conditions | the four condition codes | 409 |

The response keeps the shipped `code` (`not_your_turn`, `limit`, …) **and** adds `reason` (the M13 code),
`retryAfterSeconds` and the full `eligibility` block, so old clients keep working and new screens can
explain exactly what is missing. No organiser note ever enters this payload.

## 6. Counter and transaction behaviour

- **A spin count is the draw history**: `COUNT(sampling_draws WHERE team_id = ?)` is the authority;
  `sampling_teams.draw_count` is kept in step inside the same batch but is never the decision.
- **The limit is enforced inside the INSERT**, not by a prior read:
  `AND (? IS NULL OR (SELECT COUNT(*) FROM sampling_draws sd WHERE sd.game_id = g.id AND sd.team_id = ?) < ?)`.
  Two simultaneous requests therefore cannot both take the last allowed spin.
- **Nothing increments before the write**: the game counter, the team counter and the event are all
  guarded by `EXISTS (SELECT 1 FROM sampling_draws … turn_index = ?)`.
- **Idempotency**: a retry with the same `requestId` is answered **before** eligibility is evaluated —
  otherwise a spin that succeeded would be reported as refused simply because the turn (or the limit)
  moved on.
- **Anytime concurrency**: the turn guard drops away, but `current_turn` still advances and
  `UNIQUE(game_id, turn_index)` still admits exactly one draw per sequence position; the loser retries
  with a fresh turn.
- **Approvals are spent in the same batch** as the draw they authorised.
- **Game closure racing a spin**: every statement requires `g.status = 'active'`, so a game ended
  mid-request simply refuses and the batch changes nothing.

## 7. API changes

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/sampling/games` | accepts optional `spinPolicy`; validated **before** the game is created |
| PATCH | `/api/sampling/games/:id/spin-policy` | save rules (organiser); audited; refused once finished/archived |
| POST | `/api/sampling/games/:id/teams/:teamId/spin-approval` | approve that team's **next** spin |
| POST | `/api/sampling/games/:id/teams/:teamId/spin-approval/revoke` | withdraw an unused approval |
| POST | `/api/sampling/team/:token/spin` | unchanged contract, plus `reason` / `eligibility` on refusal |
| GET | `/api/sampling/games/:id` | adds `spinning.policy` and `spinning.summary`, `teams[].spin` |
| GET | `/api/sampling/team/:token` | adds `spin` (counters, blockers, conditions, countdown) |

No team-reachable route can change rules, counters or approvals; the team surface is `GET` + `spin` +
`claim` only, exactly as before.

## 8. Database migrations

Additive only, one version bump (`2027-01-05-sampling-flexible-spinning-v1`):

- `sampling_games.spin_policy TEXT NOT NULL DEFAULT '{…defaults…}'` (SAFE_MIGRATIONS entry).
- `sampling_spin_approvals` (new table): `game_id`, `team_id`, `granted_after_turn`, `granted_by_user_id`,
  `granted_by_label`, `granted_at`, `consumed_draw_id`, `consumed_at`, `revoked_at`.
- `idx_sampling_spin_approval_team (game_id, team_id, granted_after_turn, id DESC)`.

Sampling tables 10 → 11, indexes 23 → 24. No column is altered, no row rewritten, nothing dropped.
**Rollback:** reverting the code leaves the column and table in place, unused; existing games read the
default policy and play as before. There is nothing to un-migrate, and no historical draw is touched.

## 9. Organiser workflow

1. **Create** → *Flexible team spinning*: spin-anytime toggle, limit toggle + value, condition picker,
   ALL/ANY, live plain-language summary, then *Create*.
2. **Monitor → Flexible team spinning**: the same editor pre-loaded with the saved rules, Save / Undo,
   and beside it *Who can still spin* — each team's count (`2 of 3`), state chip (*Can spin*,
   *Out of spins*, *Needs your approval*, *Waiting period*, *Unclaimed reward*, *Needs another team*),
   the blocker sentence, and Approve / Withdraw when approval is configured.
3. The page states the honest consequence: *"Every team has used its spins. The game stays open — end it
   yourself when you are ready."* Completion remains the existing Start/Pause/End controls.

Rules can change until the game finishes; every change is a new `spin_policy_updated` event with the
policy and a summary, and never rewrites a historical draw or event.

## 10. Participant/team workflow

- **Your spins**: `2 of 3` (or `3 so far · no limit`), plus `1 spin left` / `All spins used — the
  organiser still runs the game.`
- **Waiting for all/one of these**: each unmet condition with its own sentence
  (*"Another team has to spin before you can go again."*, *"Ask the organiser to approve your next spin."*).
- **Approval pending** and a **live countdown** for a waiting period; when it reaches zero the screen
  simply re-reads the server — the countdown is never the authority.
- In spin-anytime mode the turn banner says *"You can spin now — any team may spin"*; it never says
  "wait for your turn".
- The SPIN button appears only when the server says eligible, and the animation cannot start otherwise.
- Turn-order mode keeps the shipped banners and behaviour untouched.

## 11. Security considerations

| Attack | Result |
| --- | --- |
| Member edits another member's rules | 403 (ownership via `withManagedGame`) |
| Team link calls the rules or approval route | 401/404 — those routes do not exist on the team surface |
| Signed-out visitor edits rules | 401 |
| Crafted spin body (`drawCount`, `maxSpins`, `anytime`, `teamId`) | ignored: counters are derived, the team is the token's team |
| Team submits a spin as another team | impossible — the team comes from the credential, not the body |
| Team approves its own spin | no route; approval requires `withManagedGame` and is recorded with the organiser's id |
| Reusing an old approval | impossible — approvals are keyed to `granted_after_turn` and consumed by `consumed_draw_id` |
| Stale approval drifting forward | the next spin needs a new approval for the new position |
| Guessing a team/turn state from errors | refusals name only this team's own state; another team's data never appears |
| Spin-count forgery through concurrency | the limit is a SQL predicate in the INSERT |
| Ending a game by exhausting limits | no code path from a limit to `status`; tests assert the game stays `active` |

Least privilege, safe errors and audit are unchanged from M0–M12: every rule change and every approval is
in `sampling_events`, and rule changes additionally go through `auditOrganizer`.

## 12. Test evidence (executed on this branch)

| Command | Result |
| --- | --- |
| `npm run test:sampling` | **454 passed, 0 failed** (3 consecutive runs) — 361 before this milestone, +93 |
| `npm run test:sampling-ui` | **282 passed, 0 failed** (+46) |
| `npm run test:sampling-browser` | **148 passed, 0 failed** (+26), real jsdom against `wrangler pages dev` |
| `npm run test:cgm` | 1256 passed, 0 failed |
| `npm run test:cgm-ui` | 576 passed, 0 failed |
| `npm run test:client-portal` | 1622 passed, 0 failed |
| `npm run test:client-portal-ui` | 702 passed, 0 failed |
| `npm run test:founders` / `-ui` | 97 / 115 passed, 0 failed |
| `npm run test:schema` | 20 passed, 0 failed (migration path on an existing database) |
| `npm run test:login-schema` | 16 passed, 0 failed |
| `npm run test:raw-delivery` | all passed |
| `npm run typecheck` | clean |
| `npm run build` | clean |

New backend sections: **§18** configuration and backward compatibility, **§19** spin-anytime,
**§20** counters, limits and concurrency, **§21** conditions (approval, another team, waiting period,
ALL/ANY, outcome resolution, empty list, history), **§22** security and completion.

The browser journey (§12) is a real DOM: a team spins **out of turn**, its counter moves `0 of 1` →
`1 of 1`, the button disappears, the monitor shows *Out of spins* for it and *Can spin* for another,
the organiser turns on approval in the UI and saves, the team is then blocked with
*"Waiting for the organiser to approve your next spin"*, the organiser approves, and the team can spin
again.

## 13. Known limitations

- **No task or question conditions.** `previous_task_completed` and `answer_correct` are refused with a
  clear message because the engine has nothing to evaluate them against.
- **Organiser approval is per spin, not per condition instance.** One approval authorises exactly one
  spin; an organiser running a long game approves each time. This is deliberate (it is what prevents
  stale approvals) but it is manual.
- **Waiting periods are whole seconds**, 5–3600.
- **Maximum spins is capped at 500** and at the number pool; the draw engine's own pool is the real wall.
- **Mid-game rule changes are allowed** until the game finishes. They affect only future spins and are
  audited, but there is no approval step for changing them.
- **`draw_count` on `sampling_teams`** remains a denormalised convenience; the draw history is the
  authority everywhere a decision is made.

## 14. Backward compatibility

- Existing games: `spin_policy` defaults to turn order, no limit, no conditions — verified by a test
  asserting every stored policy reads that way.
- Turn-order games: unchanged code path when `anytime` is false (`(? = 1 OR g.current_team_id = ?)` with
  `0`); the shipped `code` values stay; `skip turn` still works (and is refused only when turn order is
  off, with an explanation).
- Historical draws, claims, consignments and events: never read differently, never rewritten.
- M9–M12 surfaces (ownership, guests, invitations, portal): untouched; their suites pass.
- Society-owned and member-owned games behave identically — the feature is orthogonal to ownership.

## 15. Manual UI verification still required

Automated coverage is source-level (UI suite) plus a real-DOM jsdom journey. A human should still:

1. create a game on a **phone**, switch spin-anytime on, and confirm the summary reads naturally;
2. run a live 4-team game with a limit of 2 and watch the counters move on both screens;
3. set a 60-second waiting period and watch the countdown expire on a real device clock;
4. use the approval flow with two people (organiser taps Approve, team taps SPIN);
5. confirm tablet/desktop layout of the monitor panel with 40 teams (the chip list is long);
6. confirm the organiser's End game still feels like the same workflow it always was.

## 16. Acceptance criteria

| # | Criterion | Status |
| --- | --- | --- |
| 1 | Organiser can enable/disable spin-anytime | ✅ |
| 2 | Existing turn-taking intact when disabled | ✅ |
| 3 | Optional maximum spins per team | ✅ |
| 4 | Accurate independent counters | ✅ |
| 5 | Configurable supported conditions | ✅ |
| 6 | ALL / ANY selection | ✅ |
| 7 | First spin not blocked by conditions | ✅ |
| 8 | Server enforces every rule | ✅ |
| 9 | Concurrency cannot bypass limits or duplicate | ✅ |
| 10 | UI explains eligibility and blockers | ✅ |
| 11 | Exhausted limits never end the game | ✅ |
| 12 | Organiser retains completion control | ✅ |
| 13 | Existing games compatible | ✅ |
| 14 | Security, regression and UI tests pass | ✅ |
| 15 | Documentation reflects the implementation | ✅ |

## 17. Verdict

**PASS.** Flexible team spinning is a native capability of the existing SAMPLING engine, enforced
server-side, invisible to games that do not use it, and does not take completion away from the organiser.
