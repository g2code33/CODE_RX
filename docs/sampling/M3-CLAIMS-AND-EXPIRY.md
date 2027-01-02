# Sampling — M3: participant claims, the two-beat reveal, and links that expire

Status: **shipped** on `arena/a839a485-code-rx` (commit `576c9de`).
Builds on M1 (game engine) and M2 (consignments, mixed visibility, publication gate).

---

## 1. The product rule this milestone encodes

> A successful draw must never mean that a physical reward has been delivered.

Everything in M3 follows from that one sentence:

- A draw records **what a team won**. It never records that a team has collected it.
- So a draw creates **exactly one claim**, in the **same transaction** as the draw,
  owned by the team that validly drew the number, starting at `pending`.
- The participant path is deliberately tiny: `pending → claimed`, only by the
  owning team, only when the reward does not demand organizer verification.
- `claimed → fulfilled`, disputes, cancellation and expiry sweeps are **M4**
  (the claims workspace). They are refused here rather than half-implemented —
  no screen promises a state the API cannot reach.

## 2. Rules module — `functions/lib/sampling/claims.ts`

Pure functions only (no database, no clock, no network), so the same rules can be
unit-tested and reused by the API:

| Export | Purpose |
| --- | --- |
| `ClaimStatus`, `CLAIM_STATUSES` | `pending, claimed, fulfilled, expired, disputed, cancelled` |
| `CLAIM_STATUS_LABEL` / `_SHORT` / `_TONE` | the single vocabulary the UI renders |
| `CLAIM_TRANSITIONS` | the authority: `pending → ['claimed']`, everything else empty |
| `participantCanClaim()` | owner + status + verification policy + expiry |
| `parseAccessExpiry()` | `YYYY-MM-DD` (23:59:59Z) or a full ISO stamp; `''` clears |
| `isExpired(value, now?)` | injectable clock, so expiry is testable |
| `participantClaimView()` / `OrganizerClaimView` | the two projections |

## 3. Schema

- `sampling_claims` — one row per draw, FK to game / draw / team / consignment,
  `status` CHECK over the six values, `verification_required`, and the four
  timestamps (`awarded_at`, `claimed_at`, `fulfilled_at`, `expires_at`) plus
  `fulfilment_method`, `evidence`, `organizer_notes`.
- `UNIQUE INDEX idx_sampling_claim_draw ON sampling_claims(draw_id)` — the
  database, not application code, guarantees one claim per draw (idempotent
  replays are therefore safe by construction).
- `sampling_teams.access_expires_at DATETIME` (NULL = no expiry), with a
  `SAFE_MIGRATIONS` entry so live databases gain the column.
- `VAULT_SCHEMA_VERSION` → `2027-01-03-sampling-participant-claims-v1`.
  Sampling tables 7 → 8, sampling indexes 14 → 18.

## 4. API surface

| Method & path | Who | Notes |
| --- | --- | --- |
| `GET /api/sampling/games/:id/claims?status=` | organizer / manager | `{claims, summary, note}` |
| `PATCH /api/sampling/games/:id/teams/:teamId/access` | organizer | `{expiresAt}`; `''` clears; 400 on an unreadable date |
| `POST /api/sampling/team/:token/claims/:claimId/claim` | owning team | `{claim, replayed, bundle}` |
| `GET /api/sampling/team/:token` | team | **410** expired, **403** revoked |
| `POST /api/sampling/team/:token/spin` | team | same 410/403 block, before any draw |

Ownership is enforced by the query (`AND team_id = ?`), so another team's claim
id — or another game's — returns **404**, not 403: existence is never confirmed.
Claiming twice is idempotent (`replayed: true`), not an error. A claim whose
reward the team may not see is returned **sealed**: the status and the number,
never the content.

## 5. Participant screen (`SamplingTeam.tsx`)

- **Two-beat reveal.** The number lands and settles; after `OUTCOME_DELAY_MS`
  (900 ms) the consignment fades up as a *transition*, not a second screen.
  Skipped entirely for `prefers-reduced-motion` and by the existing
  *Skip animation* control; the second beat is cancelled by its own timer, so a
  fast re-spin can never show the previous outcome.
- **Claim chip** on the reveal and in the dashboard: `Pending`, `Claimed`,
  `Fulfilled`, `Muted`, `Disputed` — the server's short labels, never invented
  client-side.
- **Dashboard** — *Your claims* (open count, claimed count, the reward, when it
  lapses, and a Claim action only when `canClaim`) and *Your draws* (turn,
  number, outcome, current claim state). The copy states plainly that a drawn
  number is not a delivered prize and that collection is confirmed by the
  organizer.
- **Link expiry** is stated up front (“This link is valid until …”), so a team is
  never surprised by a 410.

## 6. Organizer screen (`SamplingWorkspace.tsx`)

- **Claims board** on the game monitor: totals, counts per status (only statuses
  that occur), and the latest claims with team, number, reward, state and
  “collect by”. It reports state and says where fulfilment lives.
- **Per-team link expiry**: a date field, *Save expiry* and *Clear* on every team
  row, with the row stating *Link never expires* / *Link expires …* /
  *Link expired …*. Disabled for revoked links and archived games.
- The consignment studio's claim-policy hint now tells the truth: the claim opens
  with the draw, fulfilment is recorded in the claims workspace.

## 7. Verification

| Suite | Result |
| --- | --- |
| `npm run test:sampling` | **282 passed, 0 failed** (§13 added) |
| `npm run test:sampling-ui` | **186 passed, 0 failed** (§11 added) |
| `npm run test:sampling-browser` | **101 passed, 0 failed** (§10 added, live jsdom + wrangler + D1) |
| `npm run test:cgm` / `test:cgm-ui` | 1256 / 576 passed |
| `npm run test:client-portal` / `-ui` | 1622 / 702 passed |
| `npm run test:founders` / `-ui` | 97 / 115 passed |
| `npm run test:schema` / `test:login-schema` | 20 / 16 passed |
| `npm run typecheck`, `npm run build` | clean |

The browser journey plays a real game: seven rewards are consigned, a team draws,
the claim is asserted to be exactly one and pending, the owning team claims it
through the rendered button, a reload proves it was stored, a second team gets
404, a replay returns `replayed: true`, the monitor counts it, a future expiry is
set and stored, a past expiry produces a 410 and an honest team screen, and
clearing the expiry restores the link.

## 8. Deliberately not in M3

Scoring, the remaining game modes, templates, report exports beyond the draws CSV,
the M7 audit pass, and the **claims workspace** (fulfil, dispute, cancel, expire
sweeps, evidence capture) — M4. Nothing in M3 pretends otherwise.
