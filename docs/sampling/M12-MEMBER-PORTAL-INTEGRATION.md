# M12 — Member portal integration

**Verdict: COMPLETE.**

## 1. Objective
SAMPLING becomes a first-class member service: discover, join, participate, create and manage games
from the member portal, using the same engine as the standalone workspace.

## 2. Architecture inspected
The portal is `src/components/Dashboard.tsx`: a `View` union, a navigation array and one component per
view. That is the correct seam — an entry point, not a second application.

## 3. Design decisions
- Added a `sampling` view + navigation entry and a `SamplingPortal` component that **composes** the
  existing `SamplingSetup` and the shared API. No engine, no ownership model, no lifecycle in the portal.
- Discovery is filtered server-side (`registration_mode = 'discovery'`, not closed, not archived, inside
  the window, seats remaining). Invitation-only games never appear.
- Joining from the portal calls the same join service with the member's server identity.
- The standalone workspace stays one click away and unchanged.

## 4. Files changed
`src/components/Sampling/SamplingPortal.tsx` (new), `src/components/Dashboard.tsx`,
`src/lib/sampling.ts` (`discover`, `joinGame`, `me`), `functions/lib/sampling/routes.ts`
(`/api/sampling/discover`, `/api/sampling/games/:id/join`, `/api/sampling/me`),
`functions/lib/sampling/join.ts` (`discoverableGames`, `memberParticipations`).

## 5. Database migrations
None beyond M10/M11 (`idx_sampling_game_registration` serves the discovery scan).

## 6. API/service changes
`GET /api/sampling/discover` (member), `POST /api/sampling/games/:id/join` (member),
`GET /api/sampling/me` (member). The workspace additionally returns `joined`.

## 7. UI changes
Portal overview with My games, Games you can join, Games you are in, create-a-game inline setup, and a
link to the full workspace. Empty states everywhere; emerald/white with gold accents; no new palette.

## 8. Security controls
Discovery requires an authenticated member; the filter is a server query; joining uses the session
identity and the single join service; joining twice is a replay, not a duplicate row; from either
entry point the same participation row is used.

## 9. Tests executed
`test:sampling` §17, `test:sampling-ui` §15, plus the portal-independent full regression.

## 10. Actual results
`361 passed, 0 failed` · `236 passed, 0 failed` · `122 passed, 0 failed`
· `client-portal 1622/0`, `client-portal-ui 702/0`.

## 11. Known limitations
The portal journey is covered at API and source level plus the guest/ownership browser journey; a
dedicated portal browser journey for an ordinary member needs a seeded non-admin member in the preview
harness, which the current browser suite does not create.

## 12. Rollback/recovery
Presentation-only additions plus three read/join endpoints; removing the nav item restores the previous
portal without data consequences.

## 13. Acceptance criteria
Met: access from the portal without privilege, My Games, server-filtered discovery, joining,
participation history, creation through the shared setup, standalone preserved, no duplicate records
across entry points.

## 14. Completion verdict
**COMPLETE.**

---

## Follow-up (2027-01-02) — the student portal entry point

**Why.** M12 put Sampling in the *member* portal and the *Class & Groups organiser console*. The **student
portal** (`#class-groups/student`, `StudentPortal.tsx`) — the surface a CGM student actually lands on — had
no Sampling entry at all: its navigation is a hardcoded 12-section list. So the capability was open to every
member while being undiscoverable from one of the three member-facing shells. That was a gap in this
milestone's integration, not a permission decision, and it is now closed.

**What changed.**

- A `Sampling` section in the student sidebar under **My CODE Rx** — rendered for **every** student. No
  leader seat, class role or passkey gates it (the only conditional nav item remains *My group (leader)*).
- It renders the **same** `SamplingPortal` component the member portal renders. No second portal, no second
  engine, no second API: `StudentPortal.tsx` imports one component and calls nothing itself (asserted).
- **The honest part:** a student session carries a CGM student token, not a CodeRx member JWT, and the
  organiser API only answers a member JWT. So the section is a gate, not a fake screen:
  - member session present in this browser → the real portal renders inline (`data-mode="member"`);
  - no member session → an explanation that Sampling is open to every member, a button to the member
    portal sign-in, and the two routes that genuinely work without an account: **team links**
    (`#sampling/team/…`) and **invitation links** (`#sampling/join/…`).

**Invariant, restated.** The earlier assertion "the Student Portal source is untouched by Sampling" is
replaced by its sharper form: the portal may *open* Sampling, but it may not *contain* any of it — no
`/api/sampling/` call, no CSPRNG, no draw/eligibility code, no ownership logic. That is asserted in the
suite (§17).

**Tests.** `test:sampling-ui` §17 (10 checks): the section exists and is ungated, the single-portal reuse,
the absence of engine/API code, and both gate modes. `test:cgm-ui` (576) and every other suite are unchanged
and green.

**Not browser-tested.** Reaching the student portal needs a seeded CGM student session; the existing browser
harness signs in as PHANTOM. The gate is covered at source level only — see "Manual verification still
required" in the M13 report for the phone check.
