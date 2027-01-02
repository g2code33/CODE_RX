# M15 — Unified Member Experience, Authentication & Portal Navigation Redesign

Status: **in progress** (Stage 0 audit complete; implementation follows in this document).
Branch: `arena/9558dca8-code-rx`, branched from `main` at `2fcccb9` (M14 merge, PR #42).
Nothing in this document claims production readiness. Every claim is tied to a command, a
file or a test that ran in this repository.

---

## 1. Initial repository state (Stage 0)

| Fact | Evidence |
| --- | --- |
| `main` = `2fcccb9df3e5a5b2888e3129b38aa9ca4b076ae9` (M14 merge) | `git log --oneline -1 origin/main` |
| M15 branch `arena/9558dca8-code-rx` started clean and identical to `main` | `git diff --stat origin/main HEAD` → empty |
| M13 merged (PR #40 → `45e2491`), Student-Portal Sampling fix merged (PR #41 → `5f099e9`), M14 merged (PR #42 → `2fcccb9`) | `git log --oneline main` |
| Previous suites all green at `2fcccb9` | M14 closeout run (sampling 454/0, sampling-ui 292/0, cgm 1256/0, …) |
| `node_modules` is not part of the snapshot | `npm ci --no-audit --no-fund` is required before any build/test |

No milestone document was edited. No unrelated working-tree change existed at Stage 0.

---

## 2. The two identity systems that already exist (and how they differ)

This is the crux of Requirement A, so it is recorded before any code change.

### 2.1 Member identity — the CodeRx member account (used by SAMPLING today)

* Login: `POST /api/auth/login` → a signed JWT (`JWT_SECRET`), stored by the SPA in
  `localStorage`/`sessionStorage` under `codeRx_token` (`src/lib/cloudflare.ts:7,55`).
* Verification: `functions/lib/auth.ts` `requireAuth` → `verifyToken(c.env.JWT_SECRET)`
  → `AuthUser` backed by `users` / `members` / `member_profiles`.
* SAMPLING already consumes exactly this identity:
  * `src/lib/sampling.ts:742` `memberToken()` → `getToken()` from `src/lib/cloudflare.ts`
    (the same token the member portal uses — there is no SAMPLING-specific credential).
  * `src/lib/sampling.ts:747` `memberRequest()` attaches it as `Authorization: Bearer …`.
  * Server side `functions/lib/cgm/service.ts:656` `memberFromRequest(c)` resolves the
    member (or its profile) for `/api/sampling/*`; `organizerContextFor(c)` decides
    ownership and `canCreate`.
* Consequence: **a signed-in CodeRx member is already recognised by SAMPLING with no
  second login.** M12 built that. M15 does not need a new token, cookie or provider —
  it needs to stop the UI from implying otherwise, and to handle expiry explicitly.

### 2.2 Student identity — the Class & Groups student session (Student Portal)

* Table `cgm_students` (`functions/lib/cgm/schema.ts`) + session table
  `cgm_student_sessions` with a hash-only token; the browser holds the raw token and
  sends it in `STUDENT_SESSION_HEADER`.
* `functions/lib/cgm/service.ts:598` `studentFromRequest`, `:617` `requireStudent`,
  `:502` `studentSessionHash`, session create/revoke at 510–570.
* `GET /api/cgm/student/me` (`functions/lib/cgm/routes-student.ts:486`) is the student
  "who am I" endpoint.
* **`cgm_students` has no `user_id` / member link column.** `email` exists but is optional
  and unverified (roster data). There is therefore no existing, trustworthy relationship
  between a student session and a member account.

### 2.3 What this means for Requirement A

* Member portal → SAMPLING: **already one identity** (2.1). Nothing to invent.
* Student Portal → SAMPLING: the tab currently reads the *member* token
  (`StudentPortal.tsx:1525` `StudentSampling` → `getMemberToken()`); when it is absent it
  renders a sign-in card (`data-mode="sign-in"`). It cannot silently become the member
  identity, because no link exists (2.2).
* Decision: do **not** invent an account link. Inferring a link from an unverified roster
  e-mail would let a roster typo (or a deliberately edited roster row) hand one person
  another person's games. That is exactly the "improvise a weaker design" outcome the
  milestone forbids. Instead:
  * the member portal is the canonical member entry point and needs no sign-in step;
  * the Student Portal tab renders the **full redesigned SAMPLING experience** whenever a
    member session exists, and otherwise offers the *same* member sign-in inline (one
    form, same `/api/auth/login`, no second SAMPLING account, no separate portal-first
    step) rather than a dead-end prompt;
  * a verified student↔member link is written up as future work (§11).

---

## 3. What already exists in SAMPLING (must be reused, not rebuilt)

### 3.1 Member-facing endpoints (all bearer/member identity)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/sampling/me` (`routes.ts:1182`) | the member's own participations + `canCreate` |
| `GET /api/sampling/discover` | games open to discovery + the member's participations |
| `GET /api/sampling/games` | the member's workspace (`myGames`, `active`, `previous`, `joined`, `canCreate`) |
| `POST /api/sampling/games` | create (draft) |
| `GET /api/sampling/games/:id` | organiser bundle (owner only) |
| `POST /api/sampling/games/:id/join` | member join (server-side capacity/approval/rules) |
| `GET/POST/DELETE /api/sampling/games/:id/invitations[/:iid]` | organiser invitation links |
| `GET /api/sampling/games/:id/history` | organiser event log |
| `GET /api/sampling/games/:id/export` | organiser CSV |

Guest/credential-in-URL surfaces (unchanged by M15): `/api/sampling/share/:token`,
`/api/sampling/participant/:token`, `/api/sampling/team/:token`.

### 3.2 Client helpers (`src/lib/sampling.ts`)

`sampling.workspace()`, `sampling.discover()`, `sampling.me()`, `sampling.joinGame()`,
`sampling.create()`, `sampling.game()`, invitation CRUD, plus `goToSampling()` which sets
the hash routes (`#sampling/game/:id`, `#sampling/home`, …) consumed by the standalone
workspace in `src/App.tsx`.

### 3.3 Game attributes that exist (so filters can be honest)

`sampling_games` has: `title`, `instructions`, `status`
(`draft|active|paused|completed|ended`), `game_mode` (`competitive|fair_selection`),
`team_count`, `total_numbers`, `drawn_count`, `registration_mode`
(`closed|invitation|open|discovery`), `requires_approval`, `max_participants`,
`registration_closes_at`, `published_at`, `archived_at`, `created_at`, `organizer_label`.

There is **no** educational / quiz / mission / challenge category column. Discover
therefore filters on real attributes (game mode, access rules, places, closing date,
already-joined) and the educational/quiz/mission taxonomy is recorded as future work
(§11) rather than faked with client-side tagging. Drafts do exist (status `draft`), so a
Drafts filter is honest.

### 3.4 Invitations are link-shaped, not member-addressed

`sampling_invitations` stores `token_hash`, `kind`, `audience`
(`anyone|members|guests`), `max_uses`, `uses`, `requires_approval`, `expires_at`,
`revoked_at` — there is **no recipient column**. A member therefore cannot be shown an
"invitations sent to me" inbox that the database could actually support. M15 shows the
truthful experience (open/paste an invitation link, audience explained, organiser view of
the links they issued, all failure states surfaced) and records a recipient-addressed
inbox as future work (§11).

---

## 4. UI surfaces being redesigned (Stage 0 inventory)

| File | Lines | Role |
| --- | --- | --- |
| `src/components/Sampling/SamplingPortal.tsx` | 238 | the thin portal page being replaced by the dashboard |
| `src/components/Dashboard.tsx` | 114 | member portal shell: `useState<View>` (incl. `sampling`), sidebar nav (`Dices`), mobile drawer, nested-ternary content. **No URL sync** — a refresh loses the view |
| `src/components/ClassGroups/StudentPortal.tsx` | 3193 | student portal; `SECTIONS` sidebar (`student-nav-*`, `cgm-side-link`), `StudentSampling` at 1525 |
| `src/index.css` | — | `cgm-sidenav` / `cgm-side-link` / `.is-active` rules at 2350–2500; `prefers-reduced-motion` blocks already exist app-wide |

Other SAMPLING screens that must keep working untouched in behaviour:
`SamplingWorkspace`, `SamplingSetup`, `SamplingSharing`, `SamplingJoin`,
`SamplingParticipant`, `SamplingTeam`, `SamplingConsignments`, `SplashStudio/*`.

---

## 5. Risks identified in Stage 0

1. **Hash routing is owned by `src/App.tsx`.** `adminLocationFromHash` maps any unknown
   hash to the console, and `settleAfterLogin` follows only known hashes. Inventing
   `#member/sampling` would have to be taught to all of those. Decision: the portal view
   is carried in the **query string** (`?view=sampling`), which `App.tsx` already
   preserves verbatim (`replaceState` calls keep `location.search`), so a refresh and a
   deep link both work without touching the hash router.
2. **Student Portal has no member identity** (§2.2/2.3) — handled by inline member
   sign-in + documented future work; not by implicit linking.
3. **Session expiry is currently silent.** `request()` in `src/lib/sampling.ts` throws on
   non-2xx; a 401 must become an explicit, recoverable "your member session ended"
   state with a retry/sign-in action, never a raw error string.
4. **Test pins.** `scripts/sampling-ui-tests.mjs` asserts source-level pins on
   `SamplingPortal` (6 `sampling-portal*` references) and on the student tab
   (`data-mode="sign-in"`, `student-sampling-open`, `student-sampling-links` at 844–845).
   The redesign must keep those guarantees honest — either keep the identifiers or
   update the assertions to the new user-visible outcome, never delete the coverage.
5. **Two entry points must stay in sync**: anything a member creates from the dashboard
   must be the same record the standalone workspace (`#sampling/…`) shows, so navigation
   keeps using `goToSampling()` for game screens rather than a parallel in-portal router.

---

## 6. Implementation decision

Three decisions carry the whole milestone:

1. **No new identity.** SAMPLING keeps using the member JWT it already used
   (§2.1). The dashboard reads `getToken()` → `memberRequest()` →
   `Authorization: Bearer` → `memberFromRequest` on the server. Nothing is added
   to the browser: no member id in `localStorage`, no SAMPLING token, no cookie,
   no token exchange, no second login form for people who are already members.
   The only sign-in the screen can show is the **member** sign-in, for a session
   that ended (`401`) or was never there — it calls the same `/api/auth/login`
   and stores the same token the rest of the portal uses.
2. **No new engine and almost no new API.** The dashboard composes the endpoints
   that already existed (`/api/sampling/games`, `/discover`, `/me`,
   `POST /games/:id/join`, invitation CRUD, `/share/:token`) and reaches game
   screens through `goToSampling()` — so a game created in the portal *is* the
   game the standalone workspace shows. Two additive server changes were needed
   and are described in §8.
3. **Routes live in the query string.** The site owns `location.hash` and treats
   an unknown hash as a console address, so the portal view travels as
   `?view=sampling` and the SAMPLING section as `?sampling=games`. Both survive a
   reload and neither can fight the hash router (`replaceState` does not fire
   `hashchange`). The student portal does the same with `?student=sampling`.

## 7. Member identity flow (implemented)

```
member signs in once  →  POST /api/auth/login  →  JWT in codeRx_token
       │
       ├─ member portal (?view=sampling)  → SamplingPortal → MemberSamplingDashboard
       │        getToken() → Authorization: Bearer … → memberFromRequest(c)
       │
       ├─ student portal tab             → the same SamplingPortal
       │        (a student session is NOT a member session: §2.2 — with no member
       │         token the dashboard shows the member sign-in form in place,
       │         and the moment it succeeds the dashboard renders)
       │
       └─ 401 anywhere                   → data-state="expired" + SamplingSignIn
```

* **Nothing is trusted from the browser.** The client never sends a member id,
  owner id or permission flag. Ownership stays `owner_user_id`/`owner_profile_id`
  on the server, `canManage` stays server-side, and every protected call is a
  member-authenticated route.
* **Expiry and revocation are visible states.** A `401` becomes
  `data-state="expired"` with the member sign-in, not a toast or a raw error. A
  token that has been revoked or tampered with produces exactly the same state —
  verified in the browser check §8 (`tampering with stored identity grants
  nothing`).
* **Signing out of the member account ends SAMPLING access**, because SAMPLING
  never had a credential of its own: the token is removed and the next call is
  `401`.
* **No reauthentication loops.** One workspace call and one discovery call load
  the whole dashboard (`Promise.allSettled`); sections reuse that state and only
  refresh on an explicit action.

## 8. Backend changes (additive, two)

| Change | File | Why it was necessary |
| --- | --- | --- |
| `GET /api/sampling/games` now returns `code` (the game's existing `public_id`) and `participants` (a real seated count from `sampling_participants`) per game | `functions/lib/sampling/routes.ts` | The dashboard must show participant counts and let an organiser share a game code. Both come from one grouped `COUNT(*)` query for the page — no per-game round trip. These fields are only attached to games the caller owns (or PHANTOM oversight, which already sees everything). |
| `GET /api/sampling/codes/:code` (member-authenticated) | `functions/lib/sampling/routes.ts` | "Join with a code" needed one place that turns a code (or numeric id) into a game. It refuses anything that is not open to discovery, and answers with the sentence the member sees: unknown code (404), invitation-only (403), not accepting (409), not open yet / ended (409), full (409), already joined (200 + their own status). Knowing a code can never turn a private game public. Joining still goes through `POST /api/sampling/games/:id/join`, which re-checks the window, capacity, approval and identity policy. |

**No table, column, index or migration was added.** No existing column changed
meaning. `sampling_*` schema text is byte-identical to `2fcccb9`.

## 9. Dashboard architecture

```
src/components/Sampling/SamplingPortal.tsx      thin wrapper (both doors mount it)
src/components/Sampling/portal/
  MemberSamplingDashboard.tsx                   session states, hero, stats, sections, create panel
  SamplingSections.tsx                          My games · Discover · Join · Invitations · Activity
  SamplingSignIn.tsx                            the member sign-in (ended session only)
  PortalKit.tsx                                 status pills, cards, empty states, chips, buttons
src/lib/queryParam.ts                           hash-safe ?view= / ?sampling= helper
```

* **Landing** — SAMPLING wordmark, one-line description, `Signed in as …`, primary
  Create a game, secondary Discover games, quick actions (Create, Join with code,
  My games, Invitations), four real statistics, recently played, open to join,
  finished games, and a link to the full workspace.
* **Statistics are real or absent**: games created (`myGames.length`), games
  joined (`joined.length` minus games you also own), active games, awaiting
  approval (`participant.status === 'pending'`). No invented numbers, no
  placeholder activity: an empty member gets an empty state that explains the
  next step.
* **My games** — filters (All, Created by me, Participating, Active, Completed,
  Drafts) with live counts, and rows showing title, status, mode, organiser,
  participants, drawn progress and last activity. Owner rows carry
  Open/Continue setup/Manage game/View results and a copyable game code.
  Participant rows carry only "Your record" — no manage, no invite, no code.
* **Discover** — server-supplied list only, with search and honest filters
  (mode: Competitive / Fair selection — the two values `game_mode` actually
  stores; access: join instantly / needs approval). Join calls the server and
  then shows the member's own team and their private participant link, which is
  shown once.
* **Join a game** — a game code (server-resolved) and an invitation link (opened
  on the invitation screen so members and guests share one code path), with the
  member's failure cases spelled out.
* **Invitations** — the truthful mechanism: links an organiser gives you, what
  each audience means, and the games you organise with their codes and
  "Invite & share" entry. The page states plainly that there is no inbox,
  because the database stores no recipient.
* **Activity & results** — derived from the member's own game and participant
  records (created, joined, finished, drawn progress). No achievement or points
  system was added.

## 10. Navigation and visual changes

* Member portal: the `Sampling` entry still exists in the same sidebar; it now
  writes `?view=sampling`, the nav button carries `aria-current="page"` and a
  `portal-nav-*` test id, and a `popstate` listener keeps back/forward honest.
* Student portal: the SAMPLING tab is a first-class item inside "My CODE Rx" with
  a dice identity and a one-line hint. It keeps the column's geometry (same
  radius, padding, icon size), gains `cgm-side-link--feature` (soft mint field,
  emerald rule, gradient active state), `aria-current`, a 44px minimum height, a
  dedicated `:focus-visible` ring, colour-only transitions, and
  `prefers-reduced-motion: reduce` turns even those off. The rest of the sidebar
  is untouched, and the section is remembered in `?student=`.
* Section navigation inside the dashboard is a real `nav` with `aria-current`,
  arrow-free horizontal overflow on phones, and reduced-motion-safe transitions.

## 11. Known limitations and future work

1. **No student↔member link exists**, so a student-portal user without a member
   account signs the member account in once, in place. Implicit linking through
   `cgm_students.email` was deliberately **not** implemented: that column is
   optional and unverified, so a roster typo could hand one person another
   person's games. A verified link (a claim flow that proves control of both
   identities) is future work.
2. **No member-addressed invitation inbox.** `sampling_invitations` stores a token
   hash, kind, audience and limits — never a recipient. A recipient column plus
   an inbox endpoint is future work; the UI says so instead of inventing one.
3. **No educational/quiz/mission categories.** Those attributes do not exist on a
   game, so Discover filters on the attributes that do (`game_mode`, approval,
   places, closing date). Category taxonomy is future work.
4. **Guests keep link credentials.** A participant link is still shown once at
   join time; members have no "resume my participant link" endpoint (rotation
   would invalidate the link they already hold). Documented rather than papered
   over with a new credential.
5. **Dark mode is not offered**, because the site has no dark theme; inventing one
   here would be a promise the rest of the platform does not keep.
6. **jsdom is not a layout engine.** Responsive behaviour is verified by booting
   the shipped bundle at 1024px and 390px and by source assertions on the
   responsive classes; no pixel-level overflow measurement is claimed.

## 12. Testing and browser verification (executed in this branch)

| Suite | Command | Result |
| --- | --- | --- |
| SAMPLING API (incl. new §23 M15 codes/counts) | `npm run test:sampling` | **471 passed, 0 failed** (was 454) |
| SAMPLING UI (incl. new §18 M15 rules) | `npm run test:sampling-ui` | **321 passed, 0 failed** (was 292) |
| CGM API | `npm run test:cgm` | **1256 passed, 0 failed** |
| CGM UI | `npm run test:cgm-ui` | **576 passed, 0 failed** |
| Client portal API / UI | `npm run test:client-portal` / `-ui` | **1623 / 702 passed, 0 failed** |
| Founders API / UI | `npm run test:founders` / `-ui` | **97 / 115 passed, 0 failed** |
| Schema / login schema / raw delivery | `npm run test:schema` / `test:login-schema` / `test:raw-delivery` | **20 / 16 / all passed** |
| M14 storage + splash (API / UI) | `npm run test:storage` / `test:storage-ui` | **141 / 113 passed, 0 failed** |
| Typecheck | `npm run typecheck` | clean |
| Production build | `npm run build` | success |
| Browser journey | `npm run test:m15-browser` | **62 passed, 0 failed** (two consecutive runs) |

`test:m15-browser` boots the shipped bundle in jsdom against
`wrangler pages dev` with a scratch D1 and R2. It creates its member account
through the product's own journey (JOIN application → PHANTOM approval →
one-time activation link → password), so the account under test is an ordinary
member with no special powers. Sections: one sign-in at the member portal · the
SAMPLING tab with no second sign-in · real statistics matched against the API ·
a created game appearing in My games · discovery, mode filtering and joining ·
a code resolved by the server · unknown code feedback · invitations, activity,
and a reload that keeps the route and section · an expired session that is
recoverable and tamper-proof · a guest joining by invitation with no account and
no organiser controls · a 390px window using the drawer · and the student portal
address still resolving to the one SAMPLING screen.

**CI note (honest):** the first run of *Test suites & production build* on PR #43
failed in the *Browser-level CGM journeys* step — a step this milestone does not
change — after that step's own automatic retry. The same step passed on a clean
re-run of the workflow (8m15s), and the identical journey passed locally against
the same built bundle (`scripts/cgm-browser-check.mjs` 275 passed, 0 failed). No test was
edited, skipped or weakened in response; the flake is recorded rather than
explained away.

Reproduce:

```
npm ci --no-audit --no-fund
npm run build
ADMIN_PASSWORD=DevPreviewPassword1 npx --no-install wrangler pages dev dist --port 8789 \
  --ip 0.0.0.0 --d1 DB --persist-to /tmp/wrangler-persist-m15 \
  --binding ADMIN_PASSWORD=DevPreviewPassword1 --binding JWT_SECRET=dev-preview-secret \
  --binding PHANTOM_EMAIL=coderxsociety@gmail.com
mkdir -p /tmp/browser && (cd /tmp/browser && npm i jsdom)
M15_DB_PERSIST=/tmp/wrangler-persist-m15 NODE_PATH=/tmp/browser/node_modules \
  CODE_RX_PREVIEW=http://127.0.0.1:8789 npm run test:m15-browser
```

## 13. Files changed

Server: `functions/lib/sampling/routes.ts`.
Client: `src/components/Sampling/SamplingPortal.tsx`,
`src/components/Sampling/portal/{MemberSamplingDashboard,SamplingSections,SamplingSignIn,PortalKit}.tsx`,
`src/lib/queryParam.ts`, `src/lib/sampling.ts`, `src/components/Dashboard.tsx`,
`src/components/ClassGroups/StudentPortal.tsx`, `src/App.tsx`, `src/index.css`.
Tests: `scripts/sampling-tests.mjs`, `scripts/sampling-ui-tests.mjs`,
`scripts/m15-browser-check.mjs`, `package.json` (`test:m15-browser`).
Docs: this file.
**No database object, migration, secret, PHANTOM file or storage policy changed.**

## 14. Acceptance map (M15-01 … M15-17)

| ID | Where it is held |
| --- | --- |
| M15-01 one identity, no second login | §7; browser §1–§2; UI §18 (session token, no storage of identity) |
| M15-02 server-derived identity | `memberFromRequest` unchanged; UI §18 "identity comes from the session" |
| M15-03 expiry/revocation handled | browser §8; `SamplingSignIn`; `isAuthFailure` |
| M15-04 logout ends SAMPLING access | token-only credential; browser §8 tamper check |
| M15-05 no client-trusted identity | UI §18 (no `localStorage` identity, no `memberId` in the dashboard) |
| M15-06 guests still work | browser §9; M10–M12 suites unchanged |
| M15-07 guest permissions stay separate | guest routes untouched; browser §9 "no organiser controls" |
| M15-08 dashboard redesigned | §9; browser §2–§7; UI §15/§18 |
| M15-09 My games + filters + actions | §9; UI §18 owner/participant separation |
| M15-10 Discover with real filtering | §9; browser §5; UI §18 "no invented categories" |
| M15-11 Join with codes/links and clear feedback | §8; browser §6; server §23 |
| M15-12 Invitations truthful | §9; browser §7 |
| M15-13 Activity/results from existing records | §9; browser §7 |
| M15-14 portal navigation redesign | §10; UI §17/§18 |
| M15-15 visual/responsive/accessibility | §10; UI §18; browser §10 |
| M15-16 engine and standalone surface preserved | M12/M13 suites; browser §7 (workspace link) |
| M15-17 tests and browser evidence, nothing weakened | §12 (counts only increased) |

## 15. Remaining work

* A verified student↔member link (§11.1).
* Recipient-addressed invitations (§11.2).
* Game categories for discovery (§11.3).
* A member-side "resume my participant link" story (§11.4).
* Production deployment and any production migration: **not done and not claimed**.
