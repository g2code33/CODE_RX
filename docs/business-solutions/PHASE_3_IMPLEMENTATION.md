# PHASE 3 — Cinematic homepage, floating technology ecosystem, advanced motion

**Status: complete, awaiting approval. Nothing pushed, tagged, released or deployed.**

Branch `arena/fb22fdab-code-rx`, from `57e5385`. Build `2026-11-17-portal-door` remains
the deployed build; local `main` is still `1460a69` and this work is not on it.

---

## 0. The palette decision, recorded where it is binding

The Phase 3 brief's **BRAND DIRECTION** paragraph restates "dark forest green, gold,
cream". That paragraph is overridden by the standing correction recorded in
`DESIGN_DIRECTION_CORRECTION.md`, and this phase was built on it:

> CodeRx Business Solutions uses the existing CodeRx Society website's white/light
> visual identity. The printed booklet remains the content and offering reference, but
> its green-and-gold print palette is not the website's primary visual theme.

So: **light page, one dark surface.** The dark surface is the hero ecosystem, and it
uses the Society's own stage ground (`#040704`) and stage inks — the same values the
Society hero already ships for its brand panel. Nothing was sampled from the booklet.

One consequence worth stating plainly: the phase asks for a *cinematic* hero, and on a
white page the cinematic weight has to come from **contrast and composition**, not from
a dark theme across the whole page. That is why there is exactly one dark surface and
it is the centrepiece.

---

## 1. What was built

Seven bands, in the brief's order. Every claim below is asserted by
`scripts/phase3-home-check.mjs` (56 checks) or by the eleven gated suites.

| # | Section | Anchor | Ground | Built from |
|---|---------|--------|--------|------------|
| 1 | Hero + floating ecosystem | — | white, washed | `BusinessEcosystem.tsx` |
| A | Discover by business type | `#businesses` | light | ten segments, each with `need` + verified category links |
| B | Solutions ecosystem | `#solutions` | light | six offerings, each anchored for segment chips |
| C | Featured products | `#featured-products` | white | six devices, drawn plates, no prices |
| D | Build your business setup | `#setup` | light | Setup Studio introduction, status "In development" |
| E | Professional services | `#services` | white | six services + Section F four steps |
| F | How CodeRx works | `#how-it-works` | (within E) | Tell us · Choose · Quotation · Get equipped |
| G | Closing | `#closing` | light | "Let's get your business ready for more." |

Bands alternate **L W L W L W L** — seven bands, no two neighbours share a ground
(asserted). Reaching seven forced a re-tone of three bands from Phase 2; that is a
deliberate change, not a regression, and the assertion that guarded it was updated in
place rather than deleted.

### Hero copy

- Eyebrow: `CodeRx Business Solutions · Start smart and simple.` — the booklet's own
  cover line, kept as content.
- **H1: "Every piece of technology a business runs on."** The h1 now states the scope of
  the division. The booklet slogan moved to the eyebrow. No profitability, productivity
  or success claim anywhere.
- Lead: software, tills, computers, printing, and the network that carries them —
  supplied, installed and supported as one working setup; quotes in writing first.
- **Explore solutions** (primary) → `/business/solutions`.
  **Build your setup** (secondary) → `/business/setup`.
- "No account needed to browse or to ask for a quotation. Nothing on this site is
  purchased online." — the two rules that matter, in the hero.

---

## 2. The floating technology ecosystem

**It is layered visual inspection, not 3D, and the page never calls it 3D.** No WebGL,
no Three.js, no canvas, no camera, no projection. The depth is *stamped*: each object
carries a fixed blur, opacity and scale by band, plus a slow phase-offset float. There
is no perspective solve, so there is nothing that can be described as a 3D model — by
construction, not by disclaimer. (A check asserts the string "3D" never reaches the
page.)

### The twelve objects

All twelve are the devices a complete counter is made of. Data lives in
`src/data/business.ts` as `BUSINESS_ECOSYSTEM`; each object has `id`, `label`, `role`
(the one-line job it does), `glyph`, `x`, `y`, `scale`, `depth`, `phase`, and `asset`.

| Object | Depth | Scale | Float phase |
|--------|-------|-------|-------------|
| Touch POS Terminal | mid | 1.00 | 0 |
| Desktop & Monitor | far | 0.86 | 1.2 |
| Laptop | mid | 0.90 | 2.1 |
| Receipt Printer | mid | 0.82 | 0.7 |
| Barcode Scanner | near | 0.74 | 2.8 |
| Cash Drawer | near | 0.72 | 1.6 |
| Customer Display | far | 0.70 | 3.2 |
| Tablet | far | 0.66 | 0.4 |
| Hand POS Device | far | 0.62 | 2.4 |
| Router | far | 0.60 | 1.9 |
| Network Switch | far | 0.56 | 3.6 |
| UPS Backup | near | 0.68 | 5.0 |

Positions are hand-placed as a **composition**, not scattered: the till at the centre,
the things that plug into it ringing it, the network gear at the top edge, the UPS and
the devices that sit on the counter at the bottom. Rendered size is `3.4 * scale` rem,
so the till is visibly the anchor.

### The motion techniques, precisely

1. **Assembly reveal.** Objects arrive in **depth order** — far first, then mid, then
   near — staggered by `BIZ_ECOSYSTEM_STAGGER` (0.055 s). Depth order is what makes it
   read as a space resolving rather than items popping.
2. **Phase-offset float.** A sine drift per object, ±5 / ±8 / ±11 px by band
   (`BIZ_FLOAT_AMPLITUDE`), 7.5 s duration (`BIZ_FLOAT_DURATION`), each object offset by
   its own `phase` so no two bob in step. A coordinated group that floats in unison
   reads as a single shaking image; desynchronised drift reads as separate objects.
3. **Stamped depth.** `BIZ_DEPTH_BLUR` 1.6 / 0.5 / 0 px and `BIZ_DEPTH_OPACITY`
   .62 / .85 / 1 by band. Static — depth does not animate, so the composition never
   appears to breathe in and out of focus at random.
4. **Scroll-linked recession.** `useScroll` with `BIZ_RECEDE_OFFSET`
   (`['start start','end start']`) drives the whole cluster outward
   (`BIZ_RECEDE_SPREAD` 1.22) and dims it (`BIZ_RECEDE_OPACITY` .55) as the hero leaves.
   The write path is a **MotionValue**, so it moves on the compositor — React does not
   re-render per scroll frame.
5. **Drag to inspect.** `drag` with `dragConstraints` ±14 px and `dragMomentum: false`.
   A drag over 6 px counts as an inspection and does not fire the click, so pulling an
   object aside to look at it never accidentally selects it.
6. **Hotspot selection.** Every object is a real `<button>` with an `aria-label`. Click
   selects it; the object lifts and brightens, a marker dot appears (shape as well as
   colour), and the inspector panel below names it and its job.
7. **Explicit reset.** A "Return to the whole setup" control clears the selection. The
   reset is a visible button, not a hidden gesture.

Every one of those is `transform` / `opacity` only. Nothing animates a layout property,
so the hero cannot cause a reflow or a layout shift.

### Accessibility

- The composition layer is `aria-hidden="true"` — it is a picture of an arrangement.
- Beside it there is a **real, always-present `<ul>`** of the same twelve objects as
  buttons (`aria-pressed`), which is the keyboard and small-screen route. It is visible,
  not `sr-only`: hiding it would make the composition mouse-only.
- Labels appear on hover/focus/selection rather than permanently; twelve permanent
  labels would be a legend, not a hero.

### Reduced motion

`src/lib/useScrollLinkedMotion.ts` gates scroll-linked motion on `prefers-reduced-motion`,
`pointer: coarse` and `saveData`, and returns **false on first render** so motion never
runs before the answer is known. Under reduced motion the objects settle — they are all
still rendered, still labelled, still selectable, and the reset still works. The Phase 3
suite boots a second time with the reduced-motion media query answering true and asserts
all of that: **respecting reduced motion loses the float, never the content.**

---

## 3. Honesty: what is deliberately *not* there

These are the constraints this phase is accountable for, and each has a check:

| Rule | How it is honoured |
|------|--------------------|
| No invented prices | Every product card says **"Price on request"**. No `GHS n` string exists anywhere in the division (asserted on all six routes). |
| No invented specs | Cards carry the category and a drawn placeholder that says "Image pending" and "Model to confirm". No spec table, no model number. |
| **No "Add to selection"** | The brief allows it *only when the selection system exists*. It does not — that is Phase 5. A check asserts the phrase is absent. |
| No invented packages per sector | Section A gives each sector its **operational reality** and links to the *categories* it draws on. No sector has a named bundle. |
| No invented guarantees, fees or SLAs | Section E is intent-only. A check asserts no SLA / uptime / response-time language exists. |
| Enquiry ≠ purchase | Section F states it directly under the four steps: *"Choosing is an enquiry, not a purchase. Nothing is ordered, reserved or charged by selecting it."* `BUSINESS_ENQUIRY_NOTICE` also sits in the closing band. |
| No online payment | No cart, no pay-now, no online-payment language anywhere. (The word "checkout" appears once, meaning the physical shop counter — the right word for it, and the Phase 3 check asserts the *payment* prohibition rather than the word.) |
| No configuration engine | Section D introduces the Studio and labels it **"In development"**. No fake configurator. |
| No scroll hijacking | No `preventDefault` on wheel/touch, no scroll-locking library, no snap. The page scrolls at the browser's own speed throughout. |
| No waiting for animation | Content reveals are `once: true` and short; nothing gates reading. The static text is in the DOM before any animation runs. |

---

## 4. Missing assets — documented, not faked

**There is no approved product photography for this division.** The booklet's own image
notes call its photographs representative and not permission-checked; the Drive folder
(`pictures pos system`) belongs to an unapproved draft and its licensing is unverified.
Per the brief: *do not invent missing assets; design a graceful placeholder and document
it.*

**Missing: 12 of 12 ecosystem objects and 6 of 6 featured products.**
`ECOSYSTEM_ASSET_COUNT` is `0`, `ECOSYSTEM_TOTAL` is `12`.

What ships instead:

- **Hero:** vector glyphs on a drawn plate — an engineering drawing of an arrangement.
  Deliberately not a stock picture of something we do not sell.
- **Products:** a hairline grid with the device glyph and a caption reading
  **"Image pending"**, plus "Model to confirm" on the card.

The acceptance criteria for the future photographs are kept **in the data**, next to the
objects (`ART_DIRECTION` in `src/data/business.ts`), so whoever shoots them has the
contract in front of them: isolated on a plain/alpha background, one shared light from
the front-left at ~30°, one camera elevation across the set, correct relative
proportions, no third-party branding without permission, no features the product does
not have, exported at 2× the largest rendered size in WebP/AVIF with alpha.

`BusinessEcosystem.tsx` reads `object.asset`; when a real image is supplied, the plate
swaps for the photograph per object with no component change. That is the whole point of
the `asset: null` field existing.

---

## 5. Performance

Measured on the production build (`dist/index.html`, single file, `gzip -9`).

| Metric | Phase 1 baseline | Phase 2 | **Phase 3** |
|--------|------------------|---------|-------------|
| Raw | 1,994,410 B | 2,047,971 B | **2,074,596 B** |
| Gzip | 496,538 B | 509,041 B | **514,136 B** |

**This phase: +26,625 B raw, +5,095 B gzip.** Against the documented budget — **JS ≤ +60 KB
gzip, CSS ≤ +15 KB gzip, measured separately** (a whole-file figure does not separate
them):

| | Allowance | This phase | Used |
|---|---|---|---|
| CSS | 15,360 B gzip | **2,988 B gzip** (measured on the new source, `gzip -9`) | 19 % |
| JS | 61,440 B gzip | **≤ 5,095 B gzip** | 8 % |

Both well inside. The JS figure is a bound, not a separate instrumented measurement: the
whole-file step is 5,095 B and CSS is at most 2,988 B of it, so JS is at most 5,095 B and
at least 1,974 B. Stating it as a bound is the honest reading of the instrumentation
available.

Cumulative against the original baseline: **+17,598 B gzip (17.2 KB, +3.5 %)** across
Phases 2 and 3 — because the alternative, Three.js, was ~500–600 KB for every visitor on
every page.

### Why it stayed that small

- No new dependency. No WebGL, no Three.js, no animation library — Framer Motion was
  already in the payload for the Society site.
- No product imagery is loaded at all, so the homepage preloads none of the catalogue.
  The rule was "do not preload the entire catalogue's media"; the current answer is
  stronger — there is no catalogue media to preload.
- No `lazy()` routes: `viteSingleFile` sets `inlineDynamicImports`, so code splitting
  would not reduce the payload and would only add a waterfall.
- Twelve objects, one `<ul>`, seven bands. Deliberately small DOM — no per-object
  wrappers stacked three deep.

---

## 6. Files

**New**
- `src/components/Business/BusinessEcosystem.tsx` — the ecosystem, inspector, list.
- `src/components/Business/BusinessProducts.tsx` — Section C, drawn plates.
- `src/lib/useScrollLinkedMotion.ts` — the motion gate.
- `scripts/phase3-home-check.mjs` — 56 checks (new suite, not a gate replacement).
- `docs/business-solutions/PHASE_3_IMPLEMENTATION.md` — this file.

**Modified**
- `src/components/Business/BusinessHome.tsx` — hero copy, ecosystem mounted, Section A
  expanded, Section B anchored, Section C/F/G wired, band tones re-balanced to L-W-L-W-L-W-L.
- `src/components/Business/BizPrimitives.tsx` — `BizCard` accepts `id` (anchor target).
- `src/data/business.ts` — `need` + `categories` on all ten segments; `BUSINESS_ECOSYSTEM`,
  `ART_DIRECTION`, `ECOSYSTEM_ASSET_COUNT`, `ECOSYSTEM_TOTAL`; closing headline is now
  page 12's own line; `ctaTertiary` added.
- `src/lib/business/motion.ts` — `BIZ_ECOSYSTEM_*` / `BIZ_DEPTH_*` / `BIZ_RECEDE_*` tokens.
- `src/index.css` — `.biz-ecosystem*`, `.biz-eco-*`, `.biz-segment-chip`,
  `.biz-product-plate*`, `.biz-enquiry-note`; `--biz-stage-ink-lime` token.
  **`:root` untouched; the parent's first 3,421 lines untouched.**
- `scripts/login-journey-check.mjs` — four assertions updated in place to the Phase 3
  truth (plate → ecosystem; six bands → seven; h1 scope; anchors stripped before the
  page check). **Count held at 133.**
- `scripts/client-portal-ui-tests.mjs` — the lime-text assertion now expresses the real
  rule (*no lime text on a light surface*), plus a new one that every stage lime comes
  through the token. **697 → 698.**

**Not changed:** the parent Society stylesheet, `:root`, the PHANTOM administration
interface, routing, authentication, and every other division file.

### One correction made *because* a suite caught it

Appending `.biz` rules hardcoded `#b8ff3d` nine times. The client-portal suite caught it
on the first run — not as a cosmetic complaint, but as a real regression of a rule that
phase established: **lime is a fill and stage-ink, never light-surface text.** The fix
was not to weaken the assertion but to introduce `--biz-stage-ink-lime` (declared once)
and reference it, so the hex exists in exactly one place. That is the correct resolution
and it made the CSS smaller.

---

## 7. Test results

Typecheck `tsc --noEmit`: **clean**.

| Suite | Recorded | Result |
|-------|----------|--------|
| login-journey-check | 133 | **133 / 0** |
| founders-browser-check | 142 | **142 / 0** |
| founders-tests | 97 | **97 / 0** |
| founders-ui-tests | 115 | **115 / 0** |
| cgm-tests | 1186 | **1186 / 0** |
| cgm-ui-tests | 552 | **552 / 0** |
| cgm-browser-check | 274 | **274 / 0** |
| client-portal-tests | 1622 | **1622 / 0** |
| client-portal-ui-tests | 697 | **698 / 0** (one added) |
| sampling-tests / ui / browser | 157 / 111 / 46 | **157 / 111 / 46, all 0 failed** |
| login-schema-repair-tests | 16 | **16 / 0** |
| schema-resilience-tests | 14 | **14 / 0** |
| raw-delivery-tests | pass | **all passed** |
| **phase3-home-check** (new) | — | **56 / 0** |

Notes on two runs, recorded rather than hidden:

- **cgm-browser-check reported 270/4 on its first run** and 274/0 on a clean re-run. The
  four failures were class/group workspace state left over from the earlier
  founders-browser run against the same preview D1; this phase touches none of that code.
  Re-run clean.
- `sampling-browser-check` needs `NODE_PATH=/tmp/browser/node_modules` like the other
  browser suites; without it, it fails on `Cannot find module 'jsdom'`. Environmental.

### What the test environment cannot prove

Stated plainly, because "verified" should mean something checkable:

- **No real browser exists in this environment** (no Chromium; downloads blocked). jsdom
  has no layout engine, so `offsetWidth` is always 0. **Horizontal overflow at 390 px and
  cumulative layout shift cannot be measured here** — `phase3-home-check.mjs` prints them
  as `SKIP` with that reason rather than passing them silently. The structural proxies
  that *can* be checked are checked: the composition plate declares its clipping, and no
  object uses a fixed width that could escape its stage.
- `client-panel-dom-check` at 56/62 is **pre-existing** and unrelated to this phase; it is
  not claimed as fixed.

**A real-device pass on a phone is the remaining gap, and I am not going to claim it is
covered by jsdom.** What is needed: open `/business` on a phone, confirm the hero
composition is legible at 390 px, that the chip list is usable with a thumb, that there
is no sideways scroll, and that the page scrolls normally with reduced motion on. That is
the one thing standing between this and "verified in the way you mean".

---

## 8. What is deliberately left for later

- **Phase 4 — catalogue.** `/business/products` still renders the honest "not yet open"
  screen. The featured cards route there and to the quotation enquiry, which are the two
  destinations that exist.
- **Phase 5 — Setup Studio.** Section D is an introduction and says so. The selection
  system that would license an "Add to selection" button is Phase 5's.
- **Product photography.** Twelve + six assets to commission against `ART_DIRECTION`.
- **Real-device visual pass** on a phone and a tablet.

**Phase 3 stops here. Awaiting approval before Phase 4.**
