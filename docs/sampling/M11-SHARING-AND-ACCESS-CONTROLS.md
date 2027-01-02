# M11 — Game sharing and access controls

**Verdict: COMPLETE.**

## 1. Objective
The owner controls who can join, when, and under what conditions — for members and guests alike.

## 2. Architecture inspected
No registration settings, no invitations, no capacity control existed. Sharing was "copy the team
link", which is a *play* credential, not a *join* credential.

## 3. Design decisions
- One join service (`joinGame` in `join.ts`) for every channel: member portal, member invitation,
  open link, guest link. Registration window, invitation state, audience, approval, capacity,
  duplicate prevention and identity policy are decided once, there.
- Invitations: `private` (one use), `restricted` (limited uses, expiry), `open` (anyone with the
  link). Audience: anyone / members only / guests only. Optional per-invitation approval.
- Registration settings on the game: mode (`closed | invitation | open | discovery`), opens/closes,
  `max_participants`, `requires_approval`, `registration_closed`.
- Capacity is enforced **inside the INSERT** (`INSERT … SELECT … WHERE (SELECT COUNT(*) …) < ?`), so
  simultaneous joins cannot both take the last seat. The invitation use counter is incremented only
  after a seat was really taken, so a full game never burns an invitation.
- Revocation stops the future and preserves the past: revoked invitations never delete participants.
- Participant removal/erasure is separate from invitation revocation, as the specification requires.

## 4. Files changed
`functions/lib/sampling/participants.ts`, `join.ts`, `routes.ts`, `schema.ts`,
`functions/lib/schema.ts`, `src/lib/sampling.ts`,
`src/components/Sampling/SamplingSharing.tsx` (new), `SamplingWorkspace.tsx`.

## 5. Database migrations
New table `sampling_invitations` (hash UNIQUE, kind/audience CHECK, `max_uses`, `uses`,
`requires_approval`, `expires_at`, `revoked_at`); game columns `guest_identity_policy`,
`registration_mode`, `registration_opens_at`, `registration_closes_at`, `max_participants`,
`requires_approval`, `registration_closed` with SAFE_MIGRATIONS entries; indexes
`idx_sampling_invitation_game`, `idx_sampling_game_registration`. Sampling indexes 18 → 23.

## 6. API/service changes
`GET|PATCH /api/sampling/games/:id/registration`, `GET|POST /api/sampling/games/:id/invitations`,
`POST …/invitations/:id/revoke`, participant status/erase/credential routes.

## 7. UI changes
A sharing panel inside the game monitor: joining mode, dates, capacity, approval, registration
closure, per-field identity policy, invitation creation with kind/audience/limit/expiry/approval,
one-time link display, revocation, and a roster with approve/reject/remove/erase/new-link.

## 8. Security controls
Server-side window and closure checks; hashed invitation tokens; revocation checked per attempt;
capacity atomicity proven with three simultaneous joins; cross-game invitation and participant ids
return 404; a members-only invitation refuses a guest and a guests-only invitation refuses a member;
rate limits on creation and redemption.

## 9. Tests executed
`test:sampling` §16, `test:sampling-ui` §14, `test:sampling-browser` §11.

## 10. Actual results
`361 passed, 0 failed` (including "simultaneous joins cannot exceed the participant limit") ·
`236 passed, 0 failed` · `122 passed, 0 failed`.

## 11. Known limitations
Discovery audiences beyond "every member" (classes, groups, hand-picked members) are not implemented —
the model establishes one audience per invitation, and class/group scoping needs the source-permission
rules from the portal model. Documented rather than guessed.

## 12. Rollback/recovery
Additive; reverting code leaves tables and columns in place. Invitation use counters are monotonic, so
a rollback does not resurrect spent links.

## 13. Acceptance criteria
Met: private/restricted/open links, revocation, expiry, start/end windows, capacity with atomicity,
approval, closure, participant removal, and distinct invitation vs participant credentials.

## 14. Completion verdict
**COMPLETE.**
