# CodeRx Virtual Technology Showroom — Final Integration, Quality and Production-Readiness Report

**Date:** 2026-11-17 · **Branch:** `arena/fb22fdab-code-rx` (from `57e5385`)
**Scope:** Phases 1–11 (earlier rounds) plus Phase 12–13 (this round).
**Status:** local work only. Nothing pushed, tagged, released or deployed. No pull request opened.

> **Measurement correction — 2026-12-18:** The measurements below describe the build produced for this report, not the current checkout. The current showroom build splits its runtime across the entry and imported chunks; the earlier asset-only measurement counted the entry file but omitted its dependencies. The current build's complete reachable runtime is **209,432 bytes (204.5 KiB gzip)** plus **5,553 bytes (5.4 KiB gzip)** of CSS, or **209.9 KiB total**. `scripts/showroom-performance.mjs` now follows the room entry's imports, verifies those chunks were fetched, and enforces a **220 KiB** budget on the full runtime. This correction supersedes the historical bundle and payload figures below; the other results remain historical to the report date.

---

## 1. Summary

The showroom is complete against the brief and wired to the real quotation workflow. A guest can
walk the room, inspect a product, configure and build a setup, add services, review a selection and
send a quotation request — and the request lands in the existing private PHANTOM workflow, not in a
second system.

Two defects found this round were genuine and are fixed; four were in the test harnesses and are
also fixed (details in §7). The headline numbers:

| | Result |
|---|---|
| Showroom suites | **488 assertions, 0 failed** across 12 suites |
| Business suites | **1,006 assertions, 0 failed** across 12 suites |
| Whole platform (`client-portal-tests`) | **1,622 / 1,622** |
| Bundle — engine | **167.7 kB on the wire** (budget 180 kB) |
| Payload added to the site | **172.5 kB** for engine + stylesheet |
| Downloaded before entering the showroom | **0 bytes** |

---

## 2. Reference experience (TALUS) — comparison

Every item in the reference list is implemented and now asserted by `scripts/showroom-reference.mjs`
(34 checks). "Measured" means a number read from the running build, not an impression.

| Reference requirement | State | Evidence |
|---|---|---|
| Realistic white showroom | Present | Room renders on a light ground; canvas background measured non-black |
| Physical product displays | Present | 19 procedural fixtures across 6 zones; 31,588 triangles |
| Department-based navigation | Present | 8 entries in one bar, one active at a time |
| Bottom-centred rounded category bar | Present | Centre offset **0 px**; radius **999 px**; **17 px** above the room's bottom edge |
| Dark active category state | Present | Active pill inverts to dark; asserted |
| Smooth transitions between departments | Present | Camera eases between zone framings; suppressed under reduced motion |
| Focused product inspection | Present | Selecting a chip opens the panel on that record |
| Background products remain visible | Present | Panel occupies **33 %** of the room width; the room is not unmounted |
| Previous / next product navigation | Present | 1/6 → next → "Customer Display" → previous → back; department unchanged |
| Right-side floating information panel | Present | Absolutely positioned, centre right of the viewport |
| Quantity controls | Present | `−` / `1` / `+`, value updates before adding |
| Add to Selection | Present | Writes `{publicId, quantity, kind:'product'}` to `crx.business.draft.v1` |
| Persistent selection indicator | Present | Site trigger badge survives leaving and re-entering the showroom |
| Return to the wider showroom without losing context | Present | Back keeps the department, its chips and the selection |

CodeRx branding and business technology replace the reference's subject matter; the interaction
logic is preserved.

---

## 3. Customer journey — tested end to end

`scripts/showroom-journey.mjs` (52 checks) drives the **real UI** against the live backend:
showroom bench → services department → `/business/quotations` → fill → consent → submit → receipt →
tracking. It asserts, among others:

- the bench selection lands in `crx.business.draft.v1`, and the request page lists the same 4 lines
  and quantities;
- the receipt reference matches `^REQ-BUSINESS-\d{4}-\d{4}$` and the draft is cleared afterwards;
- the submission appears in `GET /api/business/admin/requests` with `status:"submitted"`;
- the stored snapshot carries all lines, exact quantities, the service filed as `kind:"service"`,
  the note, and **`priceStatus:"on_request"` on every line** — with **no** revenue, cost or total
  field anywhere;
- **no invoice is created** for the request, and `business_requests` has **no** payment, revenue or
  amount column;
- the four finance `basis` statements still say a quotation is not revenue and not a sale;
- `/lookup` masks the contact number (`••••••9911`) and answers an unknown reference identically;
- `/track` is **401** without a verified token;
- a refused submission (bad WhatsApp) shows a field error, renders **no** receipt, and keeps both the
  form and the selection.

Journey steps 12–18 (guest persistence, re-entry, tracking) verified separately: selection survives
leaving for the catalogue, a full page load, and re-entry into the showroom.

**Registered-user synchronisation** is limited by design: the selection draft is local to the browser
until a request is submitted, at which point it is bound to the account/contact on the server. There
is no server-side cart to synchronise, because there is no cart — the division quotes.

---

## 4. Visual, responsive and accessibility audit

`scripts/showroom-responsive.mjs` (61 checks) measures five viewports: desktop 1920×1080, laptop
1366×768, tablet 820×1180, phone portrait 390×844, phone landscape 844×390. Per viewport it checks
canvas size, horizontal overflow, every chrome control being inside the viewport, **no control being
covered by the canvas** (hit-testing `elementFromPoint` at the control's centre), touch-target size
on `pointer: coarse`, bar centring, smallest rendered type, keyboard focusability and a visible focus
ring.

Two real defects were found and fixed:

1. **Station triggers sat on top of the department bar** on narrow screens. At 390×844 and 820×1180
   the "Showroom" pill was unpressable underneath "Build a setup" (`z-index` overlap). The triggers
   are now positioned against `--showroom-controls-h`, the height the bar actually occupies, and
   keep their own order instead of swapping.
2. **The site's selection trigger covered the last department** on a landscape phone. At 844×390 the
   fixed bottom-right trigger covered "Services". On that surface only, and only on a short screen,
   it moves to the room's top-right.

Also corrected: touch sizing was keyed to `max-width: 700px`, which is a guess about the device — an
820 px tablet is a finger. It now keys on `pointer: coarse` with a 44 px floor; measured, all eight
departments were 31 px tall before and 44 px after.

Reduced motion: honoured; chrome transitions collapse to 0.01 ms and the room still composes and
still accepts a selection.

---

## 5. Performance — measured

All figures from `scripts/showroom-performance.mjs` (24 checks) on the built bundle in this sandbox.

| Measurement | Result |
|---|---|
| Showroom engine | **167.7 kB** on the wire (gzip), inside the 180 kB budget |
| Showroom stylesheet | **4.9 kB** on the wire |
| Total payload added | **172.5 kB** |
| Main site document | **574.1 kB** gzip (unchanged in kind; it is the site's own chunk) |
| Model / texture downloads | **none** — every fixture is geometry; `0 tex` reported by the engine |
| Requests to render the showroom | 8 |
| Part of the showroom downloaded before entry | **0 bytes** — verified on the catalogue page |
| Mount point in the DOM | 389–2,299 ms (varies with the service-worker reload) |
| First contentful paint | 136–400 ms |
| Draw calls | 248 at the balanced tier |
| Scene | 31,588 triangles · 6 zones · 19 models |
| JS heap over 4 inspection cycles | +0.3 to +2.4 MB (fluctuates, no growth trend) |
| Canvases after cycling | 1 — no duplicate render loop or context |
| Live DOM nodes after 4 cycles | 264 — flat |

**Frame rate: not meaningfully measurable here.** The sandbox rasterises WebGL through SwiftShader
(software), which reports ~1 fps for this scene. That number describes the sandbox, not a phone or a
laptop with a GPU, and it is deliberately not presented as a performance result. Draw calls,
triangle count, texture count and memory are hardware-independent and are the figures to rely on.

**Memory behaviour.** `document.querySelectorAll('*')` stays flat at 264 through six cycles, but
CDP's node count climbs ~200 per cycle and drops back when a department re-renders. The replaced
panel content is retained until collected — real churn, bounded, and not visible to the customer. It
is recorded as a limitation rather than dressed up as a pass.

---

## 6. Security and data integrity — verified by request, not by reading code

| Check | Result |
|---|---|
| Admin request list, no token | **401** |
| Admin request list, forged token | **401** |
| Price write, no token | **401** |
| `/track` with no token | **401** |
| `/track` with a forged token | **401** |
| Client-supplied price in a request body | **201**, and the price is **not** returned or stored |
| Unknown `publicId` in a request | **409**, "One of the items you selected is no longer available" |
| Missing consent | **422** |
| Public catalogue exposes a price | **none** |
| Revenue recognised from a quotation | **never** — `isRecognisedRevenue` needs issued + not void + fulfilled order |
| Invoice created from a request | **none** — `business_invoices` has no `request_id` at all |

Guest selection safety: the draft is per-browser `localStorage`, it is never trusted server-side
(prices in the body are ignored, unknown products are refused), and it is cleared after a successful
submission.

---

## 7. Defects found and fixed this round

**Product defects (2):**

1. **The setup bench and services station could both be open.** The services station closed the
   bench when it opened; the reverse was not implemented, so on a laptop the two panels overlapped
   and on a phone they covered each other. Fixed in `showroom/src/main.ts`.
2. **A failed price lookup was reported as "nothing has a confirmed price."** When the catalogue API
   was unreachable, the quotation page stated as fact that no item had a confirmed price. That is a
   statement about the connection, not about pricing. Three states now: checking / unavailable /
   genuinely unpriced (`useCataloguePrices.unavailable`, new).

**Copy defects (3):**

3. **Live frame statistics were rendered to customers** — "0.8 fps · 248 calls · 31,588 tris" sat in
   the corner of the room. Now hidden unless `?metrics=1`; the suites still read it.
4. **"3D showroom — prototype"** in the header was a build label in front of a customer. Replaced.
5. A **"0"** selection badge was displayed before anything was chosen.

**Test-harness defects (4) — these were damaging the fixture, not the product:**

6. `business-centre-check.mjs` **unpublished a product to exercise the publication gate and never
   restored it**, because the restore went back through the same gate that had just (correctly)
   refused it. Every run removed one product: the seeded 45 became 44 and three catalogue checks
   began failing for a reason unrelated to any code change. The restore now happens through a
   narrow, audited fixture-restore route (`POST /api/business/admin/catalogue/fixtures/:publicId/restore`,
   gated on `business.catalogue.publish`) that can only restore a **seeded** product to **published**
   and refuses any other target. The publication gate itself is unchanged.
7. The same suite **left a confirmed price behind**, breaking the catalogue's "no public price"
   invariant on every subsequent run. It now clears the price and asserts the catalogue is
   unchanged.
8. `business-centre-check.mjs` submitted its own enquiry from one fixed IP and **hit the 6-per-hour
   limiter on the seventh run**. The limiter is correct; the fixture now uses a distinct address per
   run.
9. `business-centre-dom-check.mjs` counted "no session token" as a failure while also printing SKIP
   for everything else that needs one. It now reports SKIP when there is no session, and the
   assertion is unchanged wherever a session exists.

Also fixed: five browser suites used "the element exists" as their readiness signal, which the build
reloads out from under (see §9). They now share `scripts/lib/settle-page.mjs`.

---

## 8. Test results

All suites were run against the rebuilt `dist/` on a local `wrangler pages dev` preview.

### Showroom — 488 assertions, 0 failed across 12 suites

| Suite | Result |
|---|---|
| `showroom-setup` | 47 / 47 |
| `showroom-inspection` | 56 / 56 |
| `showroom-progressive` | 14 / 14 |
| `showroom-site-check` | 15 / 15 |
| `showroom-visual` | 34 / 34 |
| `showroom-departments` | 84 / 84 |
| `showroom-services` *(new)* | 36 / 36 |
| `showroom-reference` *(new)* | 34 / 34 |
| `showroom-responsive` *(new)* | 61 / 61 |
| `showroom-performance` *(new)* | 24 / 24 |
| `showroom-content-audit` *(new)* | 31 / 31 |
| `showroom-journey` *(new)* | 52 / 52 |

*(238 of these assertions are new this round: services 36, reference 34, responsive 61, performance
24, content audit 31, journey 52. Every suite above was run to completion on the final build.)*

### Business — 1,006 assertions, 0 failed across 12 suites

| Suite | Result |
|---|---|
| `business-quotation-tests` | 202 / 202 |
| `business-selection-tests` | 112 / 112 |
| `business-compat-tests` | 63 / 63 |
| `business-module-tests` | 72 / 72 |
| `business-studio-tests` | 128 / 128 |
| `business-price-gate-tests` | 17 / 17 |
| `business-catalogue-check` | 78 / 78 |
| `business-selection-check` | 87 / 87 |
| `business-centre-check` | 108 / 108 |
| `business-centre-dom-check` | 29 / 29 (14 + 15 skipped without a session) |
| `business-public-audit` | 33 / 33 |
| `business-module-check` | 77 / 77 |

### Whole platform

`client-portal-tests.mjs`: **1,622 / 1,622 (100 %)** — Member Portal, PHANTOM, Client Portal, auth and
the business routes all still pass.

`npx tsc --noEmit`: clean. `npm run build`: clean.

No existing test was removed or weakened. Where a count moved, it moved up: `business-centre-check`
reports 8 without a session and 108 with one, because most of its body only runs against a real
session — it now also *restores the fixture it borrows* (§7). `business-centre-dom-check` reports 14
without a session and 29 with one, for the same reason.

---

## 9. Known limitations and production risks

1. **Frame rate is unmeasured on real hardware.** The sandbox has no GPU. Before launch, read the
   readout (`?metrics=1`) on a mid-range Android phone and on integrated graphics; the budget to
   hold is 60 fps at the balanced tier. This is the one acceptance criterion that cannot be closed
   from here.
2. **The production build reloads once** when a new service worker takes over — about five seconds
   after first paint. It is correct behaviour and the suites wait for it, but it does mean the
   showroom's first seconds are paid for twice on a cold visit with an updated worker.
3. **Deferred node churn** in the inspection panel (§5). Bounded; it does not affect what the
   customer sees, but it is a real pattern to tidy.
4. **The mobile landscape layout is tight.** At 844×390 the room is ~250 px tall. Everything fits and
   nothing is covered, but it is the weakest of the five viewports.
5. **Nine seeded products have no specification fields and no image**, so the publication gate would
   refuse them if they were ever unpublished. This is how the seed was written; it is what made
   defect #6 possible.
6. **`wrangler pages dev` is unstable in this sandbox** — it died three times this round with an
   esbuild watcher panic or an empty `✘ [ERROR]`. Restarting is the workaround; it is a local
   tooling issue, not a product one, but it cost real time and will catch anyone re-running the
   suites here.
7. **Quotation rate limits are real and user-visible**: 6 requests/hour per address, one tracking
   code per reference per minute. A suite or a demo that submits repeatedly will be refused by its
   own limiter.

---

## 10. Content audit

`scripts/showroom-content-audit.mjs` (31 checks) walks the room, a department, an inspection, the
bench, the services station and the quotation page, and fails on: developer notes and build labels;
filler ("world-class", "seamless", "unlock your potential", "we are passionate"); unsupported claims
(guarantees, warranties, superlatives, same-day promises, 24/7, invented turnaround times); and any
checkout or payment vocabulary.

Three copy defects were found and fixed (§7, items 3–5). The audit now holds that line.

What was deliberately **kept**: the "Price on request" label, "Confirmed by the team with your
quotation", the compatibility caveat ("The specific pairing is confirmed with your quotation"), the
conversation guidance, and every purchased product description. These are pricing conditions and
warnings, not filler.

**Remaining product-content gaps** (not invented here, because inventing them is forbidden):
specifications for most seeded products, images for most seeded products, prices for all of them, and
warranty/lead-time text. These are the business's to supply.

---

## 11. Files changed

**New — showroom engine**
`showroom/src/inspection-data.ts` · `inspection-panel.ts` · `services-station.ts` · `setup-bench.ts` ·
`setup-data.ts`

**New — site**
`src/components/Business/BusinessQuotations.tsx` (725 lines: request form, receipt, tracking)

**New — suites**
`scripts/lib/settle-page.mjs` · `showroom-journey.mjs` · `showroom-setup.mjs` · `showroom-inspection.mjs` ·
`showroom-services.mjs` · `showroom-reference.mjs` · `showroom-responsive.mjs` · `showroom-performance.mjs` ·
`showroom-content-audit.mjs` · `showroom-dev-check.mjs`

**Modified — engine**
`showroom/src/main.ts` (+840) · `stage.ts` (+494) · `showroom.css` (+1510) · `camera.ts` (+175) ·
`catalogue.ts` · `focus.ts`

**Modified — site**
`src/index.css` (+320) · `BusinessShowroom.tsx` (+195) · `src/lib/business/api.ts` (+160) ·
`BusinessShell.tsx` · `BizNav.tsx` · `routes.ts` · `useCataloguePrices.ts` · `BusinessProductDetail.tsx` ·
`BusinessSetupStudio.tsx` · `src/lib/business/selection.ts` · `useSelection.tsx` · `vite.config.ts`

**Modified — backend**
`functions/business-routes.ts` (+75: the audited fixture-restore route) · `functions/lib/business/isolate.ts` (+6)

**Modified — harness**
`scripts/business-centre-check.mjs` · `business-centre-dom-check.mjs` · `business-selection-tests.mjs` ·
`showroom-visual.mjs` · `login-journey-check.mjs`

---

## 12. Deployment readiness

**Ready, with one caveat.** The customer journey, the quotation integration, the privacy rules and the
financial boundaries all hold under test, the bundle is inside budget, nothing loads before entry,
and the whole platform still passes 1,622 assertions.

The caveat is **frame rate on real hardware** (§9.1): it cannot be measured in this environment, and
someone must look at it on a phone before this is called done. The other risks in §9 are known and
bounded.

Nothing is committed, pushed, tagged, released or deployed — as instructed. Awaiting approval.
