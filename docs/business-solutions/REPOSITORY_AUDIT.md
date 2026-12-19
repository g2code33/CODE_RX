# Code Rx Society — Business Solutions
## Phase 1 · Document 1 of 5 — Repository Audit

**Status:** read-only investigation. No source file, schema, config, dependency or secret was changed to produce this document.
**Branch:** `arena/fb22fdab-code-rx` · **HEAD:** `be978e3` · tree identical to `origin/main` (`1460a69`, tree `15016b8`) · working tree clean · 252 tracked files.
**Date of audit:** 2026-11-17.

Every claim below was read out of the repository at that commit. Where a fact could not be established from the repository, it is marked **UNVERIFIED** rather than filled in from expectation. That distinction is the point of this document: Phase 2 must build on what is actually here, not on what a previous report said was here.

---

## 1. The one thing to understand first

`vite.config.ts` applies `viteSingleFile()`. That plugin does not merely "inline" the output — it sets, in `node_modules/vite-plugin-singlefile/dist/esm/index.js`:

```js
config.build.assetsInlineLimit = () => true;   // inline every asset, no size cap
config.build.cssCodeSplit = false;             // one CSS file
out.inlineDynamicImports = true;               // <-- no dynamic imports, ever
```

`inlineDynamicImports = true` means Rollup is **forbidden** from emitting a second chunk. Consequences, all of which shape the whole blueprint:

- `React.lazy()`, `import()` and `Suspense`-based code splitting **cannot produce a smaller initial download** in this configuration. There is no second file to defer to. Code splitting is therefore a build-configuration decision, not a component-authoring decision.
- Every byte of every screen is in the first and only transfer.
- The current evidence: `dist/index.html` is **1,994,410 bytes** raw, **496,538 bytes gzip** (`gzip -c dist/index.html | wc -c`). That is one request, uncompressed-on-wire ~497 KB.

This single fact decides the 3D question (see `CINEMATIC_DESIGN_SYSTEM.md` §7): adding Three.js to the eager graph is not a "nice extra page weight" change, it is a **+50–80 % increase to the payload of every visitor on every page of the existing site**, because the existing site and any future `/business` route ship together.

There is a second consequence worth stating plainly: `/api/*` is served by the Pages Function, but `_redirects` deliberately contains **no catch-all rewrite**, and the SPA fallback lives in `functions/[[path]].ts` (non-`/api` HTML requests that miss a static file get `index.html`). So `/business` will resolve correctly as a deep link **without touching `_redirects`** — the existing fallback already handles it. Routing itself is hash-based (`#section`), which is why deep links always load `/` anyway.

---

## 2. Verified technology stack

From `package.json` (read directly, no assumption):

**Runtime dependencies**

| Package | Version | Role today |
|---|---|---|
| `react` / `react-dom` | `19.2.6` | UI |
| `framer-motion` | `^12.43.0` | all animation in `src/` |
| `hono` | `^4.12.33` | the entire API (`functions/`) |
| `lucide-react` | `^1.28.0` | icons |
| `clsx` + `tailwind-merge` | `^2.1.1` / `^3.4.0` | class composition |
| `xlsx` | `^0.18.5` | server-side only (`functions/lib/cgm/parse.ts`, `routes-activities.ts`) |
| `@emailjs/browser` | `^4.4.1` | client-side email |
| `cloudflare` | `^7.0.0` | Cloudflare SDK |

**Dev dependencies:** `vite ^7.3.6`, `@vitejs/plugin-react 5.1.1`, `tailwindcss 4.1.17` + `@tailwindcss/vite 4.1.17`, `typescript 5.9.3`, `vite-plugin-singlefile 2.3.0`, `wrangler ^4.118.0`, `@cloudflare/workers-types ^5`.

**Not present:** `three`, `@react-three/fiber`, `@react-three/drei`, `gsap`, `lottie-web`, `react-router`, any i18n library, any test runner. Animation is framer-motion plus hand-written CSS keyframes. Routing is hand-rolled.

**Node:** `v22.22.3` locally; CI pins Node 22.

---

## 3. Repository shape

```
252 tracked files
├── functions/            55 × .ts   — Cloudflare Pages Function (Hono API)
├── src/                  77 × .tsx, 30 × .ts — React client
├── scripts/              26 × .mjs  — the entire test suite (hand-rolled, no framework)
├── docs/sampling-phase-1/            — 9 PNGs (precedent for a docs dir)
├── google_drive/                     — gitignored; Connect Card source + zip
├── *.md                  ~30 files at root — historical phase reports
└── public/, index.html, vite.config.ts, wrangler.toml, tsconfig*.json
```

`src/components/` holds **75 `.tsx`** files (59 top-level + 16 nested in `ClassGroups/` and `Sampling/`). `src/lib/` holds **20 `.ts`** modules. `src/data/` holds **5** modules.

---

## 4. Backend: how the API is actually assembled

```
functions/[[path]].ts   6,446 lines   ← the Hono app: ~469 route registrations live or are imported here
functions/client-routes.ts      4,249   ← Client Project Portal (public client API + PHANTOM mgmt)
functions/class-group-routes.ts    41   ← thin mount: calls registerSamplingRoutes
functions/founder-routes.ts       257   ← founding seats
functions/diagnostic-routes.ts    273   ← GET /api/diagnostics (the production self-test)
functions/lib/sampling/routes.ts  426
functions/lib/cgm/routes-*.ts            ← 4 modules (activities, leader, organizer, student, passkeys)
```

**Route count:** 469 `app.get|post|put|patch|delete('/api/...')` registrations across `functions/`.

**Mounting.** Every route module exports `register<Name>Routes(app: Hono<{ Bindings: Env }>)` and is called once near the top of `[[path]].ts` (`registerClientRoutes` at L1182, `registerClassGroupRoutes` L1184, `registerFounderRoutes` L1185, `registerDiagnosticRoutes` L1188). This is the established, additive extension pattern: a new module needs exactly one import line and one call, and touches no existing handler.

**Bindings** (`wrangler.toml`): D1 database `DB` → `code-rx-db`; R2 bucket `BUCKET` → `code-rx-storage`; `[vars]` hold ADMIN/PHANTOM email addresses. `JWT_SECRET` and `ADMIN_PASSWORD` are **secrets, not in the repo** — verified absent from `wrangler.toml`.

**R2 precedent** already exists for file upload/serve: `BUCKET.put(key, …, { httpMetadata: { contentType } })` and `BUCKET.get(...)` at `[[path]].ts` L4720, L6300, L6358. A Business Solutions media pipeline therefore has a proven pattern to copy, not invent.

---

## 5. Database: 138 tables, and how they are bootstrapped

Counts read from the source:

| Schema file | `CREATE TABLE IF NOT EXISTS` |
|---|---|
| `functions/lib/schema.ts` | **79** |
| `functions/lib/cgm/schema.ts` | **55** |
| `functions/lib/sampling/schema.ts` | **4** |
| **Total** | **138** |

**Bootstrap mechanism (important, and easy to get wrong).** `functions/lib/schema.ts` composes the whole schema as one string:

```ts
const SCHEMA = `${CGM_SCHEMA}${SAMPLING_SCHEMA} ... `;
```

and `ensureSchema(env)` (L1943) splits it on `;`, filters out whole-line `--` comments *before* splitting, separates `CREATE … INDEX` statements from table statements, then runs the table statements as one `db.batch`. It is memoised per isolate (`g.__codeRxSchemaReady`). It is invoked by `app.use('/api/*', …)` at `[[path]].ts` L1172, wrapped so that **a missing D1 binding is a hard 500 but any other schema failure is logged and the request is allowed through** — a deliberate hardening from an earlier round.

Two consequences for Business Solutions:

1. Adding tables means appending to `SCHEMA` (via a `BUSINESS_SCHEMA` const composed the same way as `CGM_SCHEMA`/`SAMPLING_SCHEMA`). No migration runner, no migration files exist. Column additions go in `SAFE_MIGRATIONS` (`ALTER TABLE … ADD COLUMN`, guarded by a `PRAGMA table_info` check and stamped by `system_settings.vault_schema_version`).
2. The schema string is split on `;`. **A semicolon inside a string literal or a trigger body in a new schema block would corrupt every cold start.** Any `BUSINESS_SCHEMA` must avoid embedded semicolons — this is a real, documented hazard, not a theoretical one (the comment at `schema.ts` L1951 records that it already broke every cold start once).
3. Because everything is `CREATE TABLE IF NOT EXISTS` plus idempotent seeds, adding tables is additive and reversible in the sense that dropping the new tables returns the database to its current state — but the schema constant must be edited to stop re-creating them. That is the rollback story in `IMPLEMENTATION_ROADMAP.md`.

**Existing tables that a quotation workflow must not be confused with.** There is **no** `quotation`, `quote`, `invoice`, `order`, `payment` or `product` table, and no such string anywhere in `functions/` or `src/` (grep returned nothing). The nearest existing concepts, which are *different things* and must stay different:

- `client_projects` — an engagement that already exists, with `status active|suspended|archived`, `is_archived`, `archived_at`, `reference_code`. A **sale/job** is the right analogue for this, not a quotation.
- `client_documents` — the deliverable/document layer.
- `client_links` — signed, expiring, *usage-limited* guest links: `token_hash`, `mode passkey|direct`, `allow_view`, `allow_download`, `max_uses`, `use_count`, `status active|revoked|expired`. **This is the proven pattern for a guest quotation link** (`/business/q/<token>`), and it should be reused conceptually rather than re-invented.
- `client_access_keys` — hashed access key + `key_hint` (last four only, never the full credential). Same lesson: store a hash, show a hint.
- `client_sessions`, `client_auth_throttle`, `client_messages`, `client_reference_sequences` (human-readable reference numbers).

The isolation lesson is already encoded in the repo: CGM, Sampling and Client Portal all use **prefixed** table names (`cgm_*`, `sampling_*`, `client_*`). Business Solutions must follow it (`business_*`) — that, plus distinct route prefixes and distinct capability keys, is what "multi-business isolation" will mean concretely.

---

## 6. Authentication & authorisation

`functions/lib/auth.ts` — dependencies-free Web Crypto:
- PBKDF2-SHA256, 100,000 iterations, stored as `pbkdf2$<iters>$<salt>$<hash>`.
- HMAC-SHA256 JWT, constant-time compare (`timingSafeEqual`).
- `requireAuth` (valid JWT → `c.set('user', payload)`), `requireAdmin` (`role === 'admin' | 'phantom'`).

`functions/lib/vault.ts` — the permission system:
- `Actor` resolved by `getActor` / `actorFromContext`.
- `requirePhantom` — PHANTOM only.
- `hasVaultPermission(db, actor, section, action)` — action ∈ `view|create|edit|delete|manage` mapped to `can_view|can_create|can_edit|can_delete|can_manage`. Resolution order: PHANTOM = always true → per-member override (`member_permission_overrides`) → role grant (`role_permissions`). Requires `memberStatus === 'active'`.
- `requireWebsitePermission(permission)` — separate, finer-grained key space (`website_admins` + `website_admin_permissions`), with a documented legacy path where a `role === 'admin'` user with no `websiteAdminId` still passes.
- `audit(db, actor, action, subjectType, subjectId, details)` → `audit_logs` (`actor_user_id`, `actor_member_profile_id`, `action`, `subject_type`, `subject_id`, `details_json`). Failures are swallowed, never break the request.
- `VAULT_ACTIONS` vocabulary.

`functions/lib/client-permissions.ts` — a third, capability-based system for the Client Portal: `CLIENT_CAPABILITIES`, `effectiveClientCapabilities`, `hasClientCapability`, `requireClientCapability`, `requireAnyClientCapability`, `diffPermissionSets`, `auditPermissionChange`.

`functions/lib/validate.ts` — `EMAIL_RE`, `isEmail`, `cleanStr(v,min,max)`, `cleanEmail`, `cleanOptionalStr`.
`functions/lib/rate-limit.ts` — one function, `checkRateLimit(c, limit, windowSec)`, backed by `client_auth_throttle`.
`functions/lib/share-token.ts` — `encryptVaultShareToken` / `decryptVaultShareToken`.

**Honest audit finding — the "permissions" model is now three models.** Vault sections/roles, website admin permission keys, and client capabilities coexist. That is manageable today because each module stays inside its own lane, but it is a genuine complexity cost. Business Solutions must **pick one and stay in it**. Recommendation: `client-permissions.ts`-style capability keys (it is the newest and already has diffing + change auditing, which a business module needs for its own admin), gated additionally by `requirePhantom`/`requireAdmin` for the Business Centre. Adding a fourth parallel model would be the worst available outcome.

**Second honest finding — PHANTOM is a superuser by construction.** `hasVaultPermission` and `hasWebsitePermission` both short-circuit `if (actor.isPhantom) return true`. That is the correct design for one trusted operator, and it is also why "PHANTOM Business Centre" must not be built as a second admin system with its own identity: it must be the *same* PHANTOM actor, with an extra capability scope, so that the audit trail has one actor identity throughout. Anything else would create a second place where "who can see all businesses" is decided.

**No price, product, quotation or compatibility logic exists anywhere to reuse.** Verified by grep. This is new ground, and the blueprint treats it as such.

---

## 7. Front end: routing, shell and the auth-door hazard

`src/App.tsx` — 1,072 lines, 107 `return` statements, `const shell = (` at L1040.
- Routing is `tabFromHash()` over `SECTION_MAP` in `src/data/mockData.ts`: `{ id, label, tab }`. `tab` is the parent page that must render for the section to exist; when `tab === id` the section is the page.
- `PUBLIC_SITE_HASHES` (L35) is the allow-list of destinations that render outside the admin/dashboard shell: `leadership, about, founders, team, home, values, news, what-we-do, extras, learn, projects, challenges, community, resources, terms, join`, plus `founders/<seat>`.
- `NAV_LINKS` (in `mockData.ts`) drives the navbar: Home, About, Learn, Projects, Challenges, Community, Resources, Terms.

**Why this matters for `/business`.** Anything not in `PUBLIC_SITE_HASHES` is treated as private and renders the dashboard/console shell. A Business Solutions route must be added to the public allow-list deliberately, or the public catalogue will render inside the admin shell. And — a hazard this repo has already been bitten by twice — **every early `return` above `const shell` renders its own shell and needs its own `<AuthModal>` and `<AppDialogHost>`**. A `/business` branch added as an early return introduces a third place that must mount the Member Portal login door, or the round-9 requirement ("clicking Member Portal anywhere brings the login page") silently regresses on the new pages. This is the single highest-risk front-end change in the whole programme and is called out again in `IMPLEMENTATION_ROADMAP.md` Phase 2 acceptance criteria.

`src/lib/cloudflare.ts` (1,132 lines) is the entire client API surface: `API_BASE`, `ApiError`, token storage + `remember` handling, `db` (a large namespaced object, L151), `uploadFile(file, folder)`, `auth`, `healthCheck`, `clientPortalSession`, `CLIENT_SESSION_HEADER`.

`src/components/` of interest: `Navbar.tsx` (188, renders `NAV_LINKS` twice — desktop L76, mobile sheet L149 — and owns `nav-console-door`), `Footer.tsx` (75), `Hero.tsx`, `AuthModal.tsx`, `AppDialog.tsx`, `ErrorBoundary.tsx`, `PhantomControlCenter.tsx` (893), `AdminPanel.tsx` (1,280), `ClientAccessCenter.tsx` (3,233), `CommunityHub.tsx`, `ConnectCardPage.tsx`, `ConnectCardAnimation.tsx`.

---

## 8. Design tokens as they exist today

`src/index.css` `:root` defines a **light** slate/green theme, not the booklet's forest/cream:

```
--brand-ink:#ffffff  --brand-deep:#f8fafc  --brand-panel:#ffffff
--brand-panel-strong:#f1f5f9  --brand-line:#e2e8f0
--brand-lime:#16a34a  --brand-green:#15803d  --brand-mint:#4ade80
--brand-muted:#64748b  --brand-white:#0f172a  --brand-text:#0f172a
--brand-text-secondary:#475569  --brand-footer:#e2e8f0
```

`--brand-white` is a **dark ink** value (#0f172a) — a naming trap already present in the codebase; new work must not assume the name.

The Connect Card (`google_drive/Code Rx Society — Connect Card.html`, the only brand asset in the repo) uses a different, **dark** palette as CSS variables: `--g:#7cff1a` (electric lime-green), `--gold:#e8c45a`, `--bg:#040704`, `--ink:#eaffd8`, plus `#2c4a14`, `#1f5210`, `#0a1c06`, and the deeper golds `#b8902c`, `#f6dd8a`. The currently-shipped `ConnectCardAnimation.tsx` preserves it: four scenes (`Neon → Stack → Flip → Hero`) at `SCENE_MS = 5500`, with CSS keyframes for pan/glow/pulse/rise/spin/shimmer/breathe.

**So there are three palettes in play** — the light live site, the lime/gold Connect Card, and (from the brief) the forest-green/gold/cream booklet. Reconciling them is a design decision the user must make; the blueprint proposes a resolution in `CINEMATIC_DESIGN_SYSTEM.md` §2 and flags it as needing sign-off rather than silently picking one.

**The slogan "START SMART AND SIMPLE" does not exist anywhere in the repository** (grep across `.ts/.tsx/.md/.json/.html` returned nothing). It is new copy and enters as supplied copy, not as something re-derived.

**The Business Booklet itself is not in the repository.** `google_drive/` contains only the Connect Card (`.html`, `.md`, `.zip`, `.patch`) and is gitignored. There is no PDF, no booklet, no brand sheet, and no palette file to read. This is a real gap: the brief says the booklet is the identity reference, and the audit cannot read it. The design system below therefore uses the brief's four named colours, with contrast values computed from them, and states plainly where the booklet must be supplied.

---

## 9. Performance & motion today

- **Payload:** 1,994,410 B raw / 496,538 B gzip, one file, no splitting possible (see §1).
- **framer-motion is used in 8 files** (`Hero`, `Projects`, `Terms`, `ContactForm`, `AuthModal`, `ActivateAccount`, `ResetPassword`, `SiteFlow`) with **45** `motion.*`/`AnimatePresence`/`useScroll`/`useTransform`/`useSpring`/`useInView` call sites total. So: the library is already in the bundle, and adding tasteful motion has **no marginal download cost**.
- **`prefers-reduced-motion` is honoured in only 2 of 75 components** (`ClassGroups/RandomGroupReveal.tsx`, `Sampling/SamplingTeam.tsx`; 7 occurrences across `src/`). framer-motion's own `useReducedMotion` is **not used anywhere**. Any new motion system must define a global policy, because the current one is per-component and incomplete.
- **Service worker** `public/sw.js`, cache name `code-rx-v17`: precaches a core shell at install (never blocking install on a miss), **never caches `/api/*`**, network-first for navigations with cache fallback to `/`. Bumping `CACHE` on every release is the documented convention.
- **Boot:** The blocking `#boot-splash` overlay has been removed. `index.html` mounts the app directly, while `src/main.tsx` retains the readable runtime boot-failure panel. The page no longer waits on a branded splash or a post-render dismissal timer.

**Implication for a catalogue with photography.** Product images are the real weight problem, not JavaScript. Inlining images is set to `() => true`, which means a large photo imported through the bundler would be base64-embedded into the single HTML file. Media must therefore be served from **R2 / `public/` at runtime**, never imported into the module graph.

---

## 10. Tests, CI and deployment

26 `node` scripts in `scripts/`, no framework, hand-rolled `check(label, condition)` counters. Notable: `client-portal-tests.mjs` (1,622 checks), `cgm-tests.mjs` (1,186), `cgm-ui-tests.mjs` (552), `cgm-browser-check.mjs` (274), `founders-ui-tests.mjs` (115), `founders-browser-check.mjs` (142), `sampling-tests.mjs` (157) / `sampling-ui-tests.mjs` (111), `login-schema-repair-tests.mjs` (16), `schema-resilience-tests.mjs` (14), `login-journey-check.mjs` (66).

`npm run typecheck` = `tsc --noEmit` — **clean** at this commit (this is the gate that matters).
`npx tsc -p tsconfig.functions.json --noEmit` = **191 pre-existing errors** — a known, tolerated baseline. The rule is: do not increase it.
`npm run build` = `vite build` → single-file `dist/`.

`.github/workflows/deploy.yml` has a **test job** (typecheck → CGM backend → CGM UI → schema boot resilience → sign-in schema repair → founders → founders UI → client portal → raw delivery → production build → browser journeys for CGM, founding pages and sign-in) and a **deploy job** (wrangler Pages deploy, then a production self-test). Browser suites run jsdom against `wrangler pages dev`. `GET /api/diagnostics` is the live self-test.

**Note for Phase 2:** these "browser" suites are jsdom, not real browsers, and jsdom needs `IntersectionObserver`/`ResizeObserver` defined on the **global**, not only on `window`. That exact miss once threw a `ReferenceError` and produced a false "boot crash" report. Any new jsdom suite for Business Solutions must define them globally from the start.

---

## 11. Reusability matrix

| Asset | Reuse as-is | Modify | Risk | Verdict |
|---|---|---|---|---|
| `functions/lib/auth.ts` | ✅ PBKDF2 + JWT | none | none | **Use unchanged.** Guest quotation links use token hashing (like `client_links`), not passwords. |
| `functions/lib/vault.ts` (`requirePhantom`, `requireAdmin`, `audit`) | ✅ | none | low | **Use unchanged.** Business Centre = PHANTOM actor + capability scope. Never a second identity. |
| `functions/lib/client-permissions.ts` | ✅ pattern | add `business.*` capability keys | low | **Reuse the model**; do not add a fourth permission system. |
| `functions/lib/rate-limit.ts` | ✅ | none | none | Use on public guest endpoints (enquiry, quotation submit, compatibility lookups). |
| `functions/lib/validate.ts` | ✅ | none | none | Every guest-submitted field passes through `cleanStr`/`cleanEmail`. |
| `client_links` token pattern | ✅ conceptually | new `business_*` table | low | Guest quotation access = hashed, expiring, usage-limited token. |
| R2 `BUCKET` upload/serve | ✅ | new prefix `business/…` | low | All product media lives here, never in the bundle. |
| `[[path]].ts` route mounting | ✅ | +1 import, +1 call | low | The established additive pattern. |
| `schema.ts` `SCHEMA` constant | ✅ | +`BUSINESS_SCHEMA` | **medium** — split-on-`;`, no semicolons, no migration files | Additive tables only; column changes via `SAFE_MIGRATIONS`. |
| D1 as the only datastore | ✅ | — | medium | D1 has no long transactions; quotation numbering must not rely on a read-then-write race. Reuse `client_reference_sequences` pattern. |
| `src/App.tsx` hash routing | ⚠️ | add `business` to `PUBLIC_SITE_HASHES` + a branch | **high** — early `return` needs its own `<AuthModal>`/`<AppDialogHost>` | Phase 2 must prove the Member Portal door still works on every new page. |
| `Navbar.tsx` | ⚠️ | add one link (appears twice: L76, L149) | medium | Mobile sheet must be checked at 364 px. |
| `src/index.css` tokens | ⚠️ | **do not overwrite** — add a scoped `.business` token block | medium | Overwriting `:root` would restyle the entire live site. |
| framer-motion | ✅ already bundled | new variants | none (no new bytes) | Confirmed present in the eager graph already. |
| `dist` single-file build | ⛔ | — | **blocking for 3D** | See §1 and `CINEMATIC_DESIGN_SYSTEM.md` §7. |
| Three.js / R3F | ⛔ not installed | would need install **and** a build-config change | **very high** | Rejected for Phase 2–3. Revisit only behind a real code-split build. |
| `xlsx` | ✅ server-side | none | none | Only if a catalogue import is ever needed; already proven in `cgm/parse.ts`. |
| 30 root `*.md` phase reports | — | — | none | Historical. Not authoritative. Do not treat as current state. |

---

## 12. Contradictions between the brief and the repository

Listed explicitly because the user's instruction was to trust the repository, not the brief, when they disagree.

1. **The Business Booklet is absent.** The brief names it as the identity reference. It is not in the repo, and `google_drive/` holds only the Connect Card. The forest-green/gold/cream palette therefore **cannot be verified against the booklet** — it is taken from the brief's wording and contrast-checked mathematically.
2. **The live site is not forest green.** It is a light slate theme with a mid-green accent. A cinematic forest/gold business section will read as a different brand unless deliberately bridged. Proposed resolution in the design document; needs a decision.
3. **`CodeRx` vs `Code Rx`.** The brief and the session refer to "CodeRx Society"; the repository consistently ships **`Code Rx Society`** (3 occurrences in the components I read; `index.html` `<title>` is `CODE Rx SOCIETY | Coding the Future of Pharmacy`; `og:site_name` is `CODE Rx SOCIETY`). Both spellings exist in the wider conversation, so the choice is a brand decision, not something the audit can settle. **This document uses "Code Rx Society" for the parent and "Code Rx Business Solutions" for the new line**, and flags the inconsistency.
4. **No product, price, quotation or compatibility concept exists.** Zero matches. The blueprint designs these from scratch; nothing is being extended, and nothing should be described as "the existing quoting engine".
5. **"PHANTOM Business Centre" has no existing analogue to copy.** `PhantomControlCenter.tsx` (893 lines) is the closest *pattern* (a PHANTOM-only console), but it governs website/membership, not commerce. The Business Centre must be a new surface reusing the same actor and audit trail.

---

## 13. Risks, ranked

| # | Risk | Impact | Mitigation (owned by a phase) |
|---|---|---|---|
| 1 | A `/business` early-return branch in `App.tsx` without its own `<AuthModal>` | Member Portal login dies on new pages — a **regression of shipped round 9** | Phase 2 acceptance: run `login-journey-check` extended with the new hashes |
| 2 | Three.js added to the eager bundle | +50–80 % payload for every visitor on every page | Phase 3 gate: 3D rejected unless build is split first |
| 3 | A semicolon inside `BUSINESS_SCHEMA` | Breaks `ensureSchema` for the **whole API** on cold start | Lint rule + schema-resilience test extension in Phase 2 |
| 4 | Overwriting `:root` design tokens | Restyles the entire live site | Scoped token block; visual diff check |
| 5 | Money as `REAL` | Floating-point price drift in a quotation | Integer minor units + explicit currency column, from Phase 5 |
| 6 | Compatibility shown as fact when it was inferred | Wrong equipment sold; violates "never invent" | Three-state model with "Needs verification" as the default and no path to "Confirmed" without a stored admin record |
| 7 | Guest autosave merge overwriting in-progress work | Silent data loss for a customer | Merge = additive union of line items with conflict surfacing, never last-write-wins |
| 8 | Quotation numbers generated read-then-write | Duplicate quotations under concurrency | Sequence row updated in a single statement, as `client_reference_sequences` does |
| 9 | 138 tables + ~150 more | Schema-boot time and comprehension cost | One `BUSINESS_SCHEMA` block, indexed, prefixed; table count budget per phase |
| 10 | New jsdom suites missing global `IntersectionObserver` | False "crash" reports | Define both observers globally in every new harness |

---

## 14. Bottom line

The repository is in good shape to carry a quotation-first Business Solutions platform: it has a real API framework with an additive mount pattern, real auth with three working permission systems, real audit logging, real R2 media handling, real rate limiting, real validation, and a genuinely tested release pipeline. It has **no** commerce concepts at all, **no** booklet, and a **single-file build that forbids code splitting** — three facts that determine almost every design decision in the remaining four documents.

Nothing was changed to produce this audit. `git status` is clean; the only new files in the repository are the five documents in `docs/business-solutions/`.
