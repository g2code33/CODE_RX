# Development setup — `npm run dev` was not opening

**Reported:** "dev is not opening."

**Diagnosis: two separate faults, both in the development setup, neither in the
application code.** The page returned HTTP 200 the whole time, which is why it
looked like nothing was wrong.

---

## Fault 1 — `/api/*` answered with HTML

The client talks to the API **same-origin**: `API_BASE` in `src/lib/cloudflare`
is `''`, so every call is `/api/...`. In production that is correct —
`functions/[[path]].ts` serves the API and the page from one host.

`vite` alone does **not** run Cloudflare Functions. So in dev:

```
GET /api/health      → 200, Content-Type: text/html, body = <!doctype html>…
GET /api/site-content → 200, Content-Type: text/html, body = <!doctype html>…
```

Vite's SPA fallback answered every API call with `index.html`. The app could not
parse site content, so it fell to its boot-failure panel — the page "did not
open", while the server answered 200.

**Fixed:** `vite.config.ts` now proxies `/api/*` to the Worker, so dev behaves
like production for the client with no code change and no second origin.

> One footgun found while fixing it: a plain `"/api"` proxy prefix **also matches
> `/business`** (`/api` + `ness`), which sent the division's own home page to the
> API and made *it* hang. The key is `"^/api/"`.

## Fault 2 — the first request took 27 seconds

Even with the proxy, the first page load needed a cold dependency optimise. Vite
crawled the entry graph and pre-bundled dependencies before answering anything;
on this app that measured **27 s**. Every request after it was **9 ms**.

The dep cache in the sandbox was also **six days stale**, so the crawl happened on
every start.

**Fixed:** `optimizeDeps.holdUntilCrawlEnd: false` — answer the page immediately
and discover dependencies as the browser asks for them.

## Fault 3 — the database was not ready when the browser arrived

`ensureSchema` runs lazily on the first request that touches the database. On a
database that has never been created that call builds 140 tables and runs every
seeder; the browser hits it as a stalled `/api/site-content` and sits on the boot
splash.

**Fixed:** `scripts/dev-all.mjs` starts the API, waits for a real JSON
`/api/health`, **warms `/api/site-content`**, and only then starts Vite.

## Fault 4 — orphaned wrangler processes

A `wrangler pages dev` from an earlier session held port 8788 and respawned
`workerd` every time it was killed, so `npm run dev` could not bind. If a port is
still held: `pkill -f workerd && pkill -f wrangler`, or set `DEV_API_PORT`.

---

## What to run

```bash
npm run dev:all      # API on :8788 + Vite on :5173, warmed and in order
```

Then open **http://localhost:5173**.

`npm run dev` on its own still starts only Vite: the site loads (previously it
did not) but `/api` calls have nothing to answer them. The config prints a
warning saying exactly that.

### First run on a clean checkout

```bash
cp .dev.vars.example .dev.vars   # local-only values; already gitignored
npm run dev:all
```

`ADMIN_PASSWORD` in `.dev.vars` seeds the PHANTOM administrator into a **fresh**
local database. That seeding is behind the schema-version gate, so it happens
once, on the first boot that creates the database — if `.dev.vars` was missing
then, the account is not created later. To start over: `rm -rf .wrangler/state`.

### Measured, after the fix

Fully cold — dependency cache and local D1 both wiped:

| Request | Before | After |
| --- | --- | --- |
| `/` first load | 27,041 ms | 56 ms |
| `/business` | timeout | 236 ms |
| `/business/solutions` | timeout | 253 ms |
| `/api/site-content` (first) | text/html (wrong) | application/json, ≤ 40 s → then 12 ms |
| `/api/site-content` (steady) | text/html (wrong) | application/json, 9–14 ms |
| `/api/health` (steady) | text/html (wrong) | application/json, 5–9 ms |

---

## Why this is not an application bug

- `git diff` on `functions/` is **empty**: the backend is untouched.
- No application source changed to make dev work. The fixes are in
  `vite.config.ts`, `package.json`, `scripts/dev-all.mjs`, `.dev-assets/` and
  `.dev.vars.example` — all development-only.
- The production path was never broken: `npm run build` produces a single file
  that `wrangler pages dev dist` serves correctly, which is how Phase 2 was
  verified.
