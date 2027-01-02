# SAMPLING — Phase 2 (M0 + M1 + M2) Implementation Report

**Branch:** `arena/a839a485-code-rx` (from `main` @ `2193a6c`)
**Scope approved for this session:** M0 discovery, M1 lifecycle/foundation, M2 consignment engine,
with per-number visibility (hidden default) plus a bulk "set all" control.
**Deployment:** none. This branch is not deployed; nothing was published.

The report is deliberately split into *what is proven*, *what is decided*, and *what is not done*.

---

## 1. Milestones delivered

| Milestone | Delivered | Evidence |
| --- | --- | --- |
| **M0** Repository discovery + architecture/migration proposal | `docs/sampling/M0-DISCOVERY-AND-ARCHITECTURE.md` | documents the real code, the gaps, the additive design, migration and rollback |
| **M1** Lifecycle & foundation | derived lifecycle, publication gate, archive, game settings, `game_mode` validation | backend §12 + UI §10 |
| **M2** Consignment engine | categories, manual assignment, bulk preview → apply, mixed manual+bulk, per-number mixed visibility, set-all, publication lock, audit | backend §12, UI §10, browser §9 |

---

## 2. What was actually built

### 2.1 Lifecycle (M1)

`sampling_games.status` keeps its shipped meaning and its live `CHECK` constraint. The
specification's lifecycle is **derived** from additive timestamps, so no existing route, screen or
assertion had to relearn anything, and no table was rebuilt:

```
draft → ready (published) → active ↔ paused → completed → archived
             ↘ cancelled (ended) ↗
```

Enforced in the service (`LIFECYCLE_TRANSITIONS`, `canTransition`), not in the browser:

- `POST /publish` validates coverage and stamps `published_at` (idempotent).
- `POST /start` auto-publishes through the same gate.
- `POST /archive` accepts only `completed`/`cancelled`, is idempotent, and keeps results + history.
- `endGame` now refuses an archived game and goes through the transition map.
- `PATCH /settings` stores `require_consignments`, `default_consignment_visibility`, `game_mode`
  (only `competitive` and `fair_selection` are accepted today; the rest arrive with M5).

### 2.2 Consignment engine (M2)

New pure module `functions/lib/sampling/consignments.ts` (no clock, no network, no database):

- 13 default categories (cash, gift, airtime/data, points, bonus points, question, challenge, task,
  penalty, privilege, mystery reward, group assignment, custom + custom label).
- `parseConsignment` — every refusal names the field (`Title`, `Points`, `Image: …`).
- `parseBulkRequest` — definitions, quantities, mode, optional explicit numbers, replace flag.
- `allocateConsignments` — Fisher–Yates over the free numbers using the existing rejection-sampling
  CSPRNG (`uniformIndex`); controlled mode keeps numeric order. `Math.random()` is absent from
  `functions/`.
- `coverageReport` — assigned / missing / complete / required / blocking.
- `mayReveal` + `projectForViewer` — the single visibility authority.

Three new tables, all additive:

| Table | Purpose |
| --- | --- |
| `sampling_consignments` | one consignment **instance** per assignment (content, reward, claim policy, expiry, notes) |
| `sampling_number_consignments` | the binding: `UNIQUE(game_id, number)`, per-number `visibility`, `reveal_audience`, `assignment_method`, `batch_id` |
| `sampling_bulk_plans` | the previewed allocation + seed + status, so the preview and the application cannot disagree |

Five additive columns on `sampling_games` (`published_at`, `archived_at`, `require_consignments`,
`default_consignment_visibility`, `game_mode`), added **both** to `CREATE TABLE` and to
`SAFE_MIGRATIONS` with a `VAULT_SCHEMA_VERSION` bump — the discipline that file documents.

### 2.3 Mixed visibility, enforced server-side

One resolver decides every payload:

| visibility | audience | before draw | after draw |
| --- | --- | --- | --- |
| `public` | any | visible to everyone | visible to everyone |
| `hidden` | `everyone` | absent | visible to everyone |
| `hidden` | `team` | absent | only the drawing team |
| `hidden` | `organizer` | absent | absent for teams |
| `organizer` | any | absent | absent for teams |

The query narrows to public bindings plus bindings whose number already has a draw row; anything
else never leaves D1. `organizer_notes` never enters a team payload at any visibility.

Proof is in the tests: the team JSON and the organizer's "participant preview" are searched for the
hidden title, the hidden reward and the organizer note, and must not contain them — the browser
suite checks the rendered preview panel the same way.

### 2.4 Bulk workflow

`POST …/bulk/preview` stores a plan (spec + seed + allocation) and returns the numbered table;
`POST …/bulk/apply` writes exactly that table in one `db.batch()` and marks the plan applied.
A superseded plan is refused, a plan cannot be applied twice, a board that moved since the preview
is refused with "Preview the distribution again", and quantities that do not fit are refused with
the shortfall named (`need 90 numbers but only 2 are free`).

### 2.5 The lock (spec §13.1)

`consignmentLockReason` is one rule for every write path (manual assign, remove, bulk preview, bulk
apply, visibility, settings): after a game is not a draft **or** a number has been drawn, all of them
return `409` with an explanation, and the studio renders that explanation instead of dead buttons.

### 2.6 Organizer & participant surfaces

- `#sampling/game/<id>/consignments` — the consignment studio: coverage meter, board rules, set-all
  visibility, number grid (60 per page), per-number editor, bulk workbook with preview/apply, and a
  participant preview built by the *same* server resolver the team API uses.
- The game monitor gains a cheap coverage summary and a door into the studio (its 4 s poll stays
  cheap on a 2 000-number game), plus an Archive action once finished.
- The team stage reveals the consignment of the number it drew, keeps a "what you have won or taken
  on" list, shows public board entries, and states plainly that fulfilment is the organizer's
  confirmation.
- No claim is created and nothing says one is: the editor stores the claim policy and says the
  claims workspace arrives in a later milestone.

---

## 3. Evidence

All commands were run on this branch, after the changes, on Node 22.22.3.

| Suite | Command | Result |
| --- | --- | --- |
| Sampling backend (real HTTP against the bundled Worker, in-memory D1) | `npm run test:sampling` | **239 passed, 0 failed** (run 5× consecutively: identical) |
| Sampling UI & architecture (source-level) | `npm run test:sampling-ui` | **153 passed, 0 failed** |
| Sampling browser journey (shipped bundle in jsdom, real Worker + local D1) | `npm run test:sampling-browser` | **71 passed, 0 failed** |
| Class & Groups | `npm run test:cgm` · `test:cgm-ui` | 1256 · 576 passed, 0 failed |
| Client Portal | `npm run test:client-portal` · `test:client-portal-ui` | 1622 · 702 passed, 0 failed |
| Raw delivery | `npm run test:raw-delivery` | all passed |
| Schema resilience / login schema repair | `npm run test:schema` · `test:login-schema` | 20 · 16 passed |
| Founders | `npm run test:founders` · `test:founders-ui` | 97 · 115 passed |
| Business modules | `node --experimental-sqlite scripts/business-module-tests.mjs` | 72 passed |
| App typecheck | `npm run typecheck` | clean |
| Production build | `npm run build` | clean single-file bundle |

The browser journey was run against a real local instance:
`wrangler pages dev dist --port 8789 --d1 DB --persist-to /tmp/wrangler-persist` with
`NODE_PATH=/tmp/browser/node_modules` (jsdom is intentionally not an application dependency).

### 3.1 What the new assertions actually prove

Backend (`scripts/sampling-tests.mjs` §12, 66 new assertions):

- schema: the three new tables, the `UNIQUE(game_id, number)` binding index, the unique plan token,
  and the five new columns;
- manual assignment, editing, removal, validation (blank title, out-of-range number, non-http link,
  zero/negative points) and that a refused write changes nothing;
- projection: public visible, hidden absent, organiser-only absent, organiser notes absent, and the
  participant preview equal to the team projection;
- bulk: preview writes nothing, only free numbers are used, quantities produce the right counts,
  a fresh preview supersedes, a stale plan is refused, apply writes it, the applied board equals the
  previewed board, every binding points at a real consignment, re-apply is refused, overflow and zero
  quantity are refused;
- mixed: editing a bulk number afterwards changes that number only (and is proven by choosing a
  number that carries the repeated consignment, so the assertion is not luck);
- replace-existing: a manual number is left out of the replacement plan, a manually edited
  consignment survives the re-roll untouched, and an already-applied plan cannot be resurrected;
- set-all visibility, then a single-number override;
- publication gate: refused at 8/10 with the shortfall named, allowed at 10/10, idempotent;
- lock: allowed before play (published, unstarted), refused for assign / bulk / remove / visibility
  once started;
- reveal: the drawing team sees its consignment with the owning team's name; an audience of `team`
  stays with that team; an audience of `everyone` reaches the other team;
- archive: cancelled → archived, idempotent, confirmation required, an active game cannot be
  archived, the archived game keeps its draw and its history;
- audit: every consignment action appears in the game history and in `audit_logs`
  (`sampling.*`, `subject_type = 'sampling_game'`).

Browser (`scripts/sampling-browser-check.mjs` §9, 23 new assertions in a real DOM): the studio opens
as its own screen, coverage starts at 0/6, selecting a number opens the editor, saving writes through
the API and updates coverage and the grid, the new consignment defaults to hidden, the participant
preview panel genuinely lacks the hidden title/reward and the organiser note, the lock appears after
the game starts with the editor disabled, the monitor shows the summary and the lock, the team page
reveals the drawn consignment (or honestly shows nothing when the drawn number had none) and never
offers editing or organizer notes.

Cross-module pins updated in the same commit because the shared schema version moved and SAMPLING
gained tables/indexes: `scripts/cgm-tests.mjs`, `scripts/cgm-ui-tests.mjs`,
`scripts/client-portal-tests.mjs`. Each keeps its guardrail (current version, exact table and index
counts) rather than deleting the assertion.

---

## 4. Decisions recorded honestly

1. **No table rebuild for the lifecycle.** The shipped `status` CHECK is live in production; adding
   values would require the 12-step rebuild this repository forbids. The lifecycle is derived. This
   is a deliberate deviation from the literal enum in §15, with identical observable behaviour.
2. **One consignment instance per number.** Bulk creates N instances tagged with a `batch_id`,
   rather than sharing one definition across numbers. It is what makes "generate in bulk, then edit
   one number" true, and it makes "one active consignment per number" a database rule.
3. **A bulk re-roll never overwrites a manual edit.** "Replace existing" skips numbers the organizer
   assigned by hand (and numbers assigned by hand are never in its plan), so a re-roll can never
   quietly undo an individual decision.
4. **`participant` audience is not offered.** Phase 1 models teams, not individuals inside a team;
   `team` is the finest audience that can actually be enforced today. Offering `participant` would
   be a promise the data cannot keep.
5. **Bulk distribution is planned, not applied in place.** The preview is stored and applied, so the
   browser never decides a distribution and the preview cannot differ from the result.
6. **Screenshots were not produced.** This environment has no browser screenshot capability; the
   browser suite asserts on the real rendered DOM instead. I did not fabricate images.
7. **`functions/` typecheck.** `npx tsc -p tsconfig.functions.json` was already failing before this
   work in `functions/[[path]].ts` and `functions/lib/sampling/tokens.ts`. My new code adds no errors
   there (in fact it fixed the `fail()`/`withManagedGame` narrowing errors in `routes.ts`). I did not
   touch the pre-existing ones, to keep this change scoped.

---

## 5. Not done (and not claimed)

| Spec | State |
| --- | --- |
| §2.3 claim lifecycle, §7 claims workspace | **not started.** The schema stores `claim_policy`, `fulfilment_requirements` and `expires_at`; no claim row is created and the UI says so. |
| §3 game modes (educational, challenge, custom) | **not started.** `game_mode` accepts `competitive` / `fair_selection` only. |
| §6 animated consignment reveal, participant dashboard | partial: server projection + a quiet reveal card. The full dramatic reveal is M3. |
| §8 scoring / winner engine | not started. |
| §9 dedicated dashboard, §10 live-control extras (rounds, reopen) | not started; existing monitor retained. |
| §4.4 templates | not started (M6). |
| §11 reports beyond the existing CSV | not started; the CSV still exports draws only, not consignments. |
| §16 full acceptance matrix, §17 M7 security/performance audit | not started. |
| §12 visual polish of the studio | functional and on the existing design system; not yet design-reviewed against the premium bar. |

---

## 6. Files touched

```
functions/lib/sampling/consignments.ts   NEW  pure consignment rules, allocation, projection
functions/lib/sampling/schema.ts         +3 tables, +5 indexes, +5 columns
functions/lib/sampling/service.ts        lifecycle, coverage gate, consignment CRUD, bulk plans,
                                              projection in teamBundle, coverage in organizerBundle
functions/lib/sampling/routes.ts         +10 organizer endpoints (studio, bulk, visibility,
                                              publish, archive, settings, participant preview)
functions/lib/schema.ts                  SAFE_MIGRATIONS entries + version bump
src/lib/sampling.ts                      route sub-view, types, API methods
src/components/Sampling/SamplingConsignments.tsx   NEW  the consignment studio
src/components/Sampling/SamplingWorkspace.tsx      studio route, coverage summary, archive
src/components/Sampling/SamplingTeam.tsx           consignment reveal + outcomes
src/index.css                            studio + stage-outcome styles
docs/sampling/M0-DISCOVERY-AND-ARCHITECTURE.md     NEW  the M0 deliverable
scripts/sampling-tests.mjs               +66 backend assertions
scripts/sampling-ui-tests.mjs            +38 architecture assertions
scripts/sampling-browser-check.mjs       +23 real-DOM assertions
scripts/cgm-tests.mjs, scripts/cgm-ui-tests.mjs, scripts/client-portal-tests.mjs
                                              version / table / index pins maintained
```

---

## 7. Migration & rollback

**Forward:** `ensureSchema` creates the three tables (fresh and existing databases alike), runs the
five `ALTER TABLE` entries through `SAFE_MIGRATIONS` on an older database, creates the new indexes,
and stamps `vault_schema_version = '2027-01-02-sampling-consignments-v1'` only when every column is
present. Every step is idempotent.

**Backward:** every new column has a default and no phase-1 code path reads the new tables, so the
previous build still runs correctly against a migrated database.

**Rollback:** redeploy the previous build. Nothing existing was altered or dropped; no down-migration
is required. Consignment rows written by this build simply become inert.

**Data caution:** applying a bulk plan is one transaction; a failed apply leaves the previous board
untouched. A successful apply is *not* reversible through the UI once the game has started — that is
the intended record-keeping property, not an oversight.

---

## 8. Recommended next step

M3 (participant experience) is the natural continuation: the server-side projection, the reveal
payload and the claim-ownership boundary are already in place, so M3 is animation, participant
dashboard and claim *creation* — the last of which is the first thing that writes `sampling_claims`.
