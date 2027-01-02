# M10 — External guest identity and participation

**Verdict: COMPLETE** (for the capability described below; live guest data collection requires M11
policy sign-off and is not deployed).

## 1. Objective
A person without a CodeRx account joins an authorised game, participates, receives permitted
outcomes, returns later and retrieves their own history — without creating an account.

## 2. Architecture inspected
There was **no individual participant model**: a "participant" was a team, and a team was a link.
Guest identity therefore needed a genuine new responsibility, not a bolt-on.

## 3. Design decisions
- `sampling_participants` is game-scoped: one row per person per game, `kind = 'member' | 'guest'`,
  optional `user_id`, `team_id` (a team is a slot a participant occupies).
- Identity policy per game (`guest_identity_policy` JSON): display name always required; phone and
  email `hidden | optional | required`. Validated in `participants.ts` and enforced by the join
  service; a field the policy does not ask for is **refused**, not ignored.
- The policy in force is snapshotted onto the participation (`policy_snapshot`), so a later policy
  change cannot invalidate a valid join.
- Two credentials with different purposes: an **invitation** token (may this person join?) and a
  **participant** token (is this the same person returning?). Both are 32 random bytes, stored only as
  domain-separated SHA-256 hashes, and neither validates against the other's endpoint.
- Return access is the participant credential alone: `#sampling/me/<token>` → one participant's record.
- Identity removal is **pseudonymisation**: `display_name = 'Participant <id>'`, contact fields nulled,
  credential cleared, `erased_at` set. Team, draws and claims stay on the game record.

## 4. Files changed
`functions/lib/sampling/participants.ts` (new), `functions/lib/sampling/join.ts` (new),
`functions/lib/sampling/schema.ts`, `functions/lib/sampling/routes.ts`,
`src/lib/sampling.ts`, `src/components/Sampling/SamplingJoin.tsx` (new),
`src/components/Sampling/SamplingParticipant.tsx` (new), `src/App.tsx`, `src/index.css`.

## 5. Database migrations
- New table `sampling_participants` (FK game/team, status CHECK, `credential_hash TEXT UNIQUE`,
  `policy_snapshot`, `erased_at`).
- Indexes: `idx_sampling_participant_game`, `idx_sampling_participant_team`, and the partial unique
  index `idx_sampling_participant_member … WHERE user_id IS NOT NULL` (one participation per member
  per game).
- `VAULT_SCHEMA_VERSION` → `2027-01-04-sampling-participants-invitations-v1`.

## 6. API/service changes
`GET /api/sampling/share/:token`, `POST /api/sampling/share/:token/join`,
`GET /api/sampling/participant/:token`, `GET|POST /api/sampling/games/:id/participants…` (approve,
reject, remove, erase, rotate credential). Rate limited per IP and per bucket.

## 7. UI changes
A join page that asks only what the policy asks for; a participant page showing identity, team, draws,
claims and status with no organiser control; the organiser panel showing the roster with
Guest/Member distinction and the policy they chose.

## 8. Security controls
Server-side policy validation; hash-only credentials; domain separation; participant endpoints read
one participant; guest sessions cannot reach any organiser route (401); invitations and participant
credentials are not interchangeable; pseudonymisation never deletes the game.

## 9. Tests executed
`test:sampling` §15, `test:sampling-ui` §13, `test:sampling-browser` §11 (real jsdom guest journey).

## 10. Actual results
`361 passed, 0 failed` · `236 passed, 0 failed` · `122 passed, 0 failed`.

## 11. Known limitations
No guest "recover my link" flow (that needs an out-of-band channel and a governance decision); a lost
participant link can only be reissued by the organiser. Guest contact details are optional by design.

## 12. Rollback/recovery
Additive only. Reverting the code leaves the tables in place; no existing row is modified. Erasure is
irreversible by design (it destroys the credential hash), so it is audited.

## 13. Acceptance criteria
Met: join without an account, enforced identity policy, snapshot, secure credential, return, own
history, no cross-participant read, no organiser access, no global membership, erasure preserving the
game record.

## 14. Completion verdict
**COMPLETE.**
