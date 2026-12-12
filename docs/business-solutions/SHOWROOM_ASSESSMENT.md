# CodeRx Business Solutions — Production Audit, Customer Journey Review & 3D Showroom Technical Assessment

**Repository** `g2code33/CODE_RX` · **Branch** `arena/fb22fdab-code-rx` · **Commit** `76d7fe0`
**Date** 2026-11-17 · **Status** Audit and assessment only. No implementation. No deploy, push, tag or PR.

---

## 0. What I could and could not verify

Stated first, because every conclusion below depends on it.

| Claim | Verified? | How |
|---|---|---|
| Current `main` commit and deployment | **Yes** | `git ls-remote`; `gh run view 48888098103` |
| Deployment actually reached production | **Yes** | Deploy job green including *Resolve deployment credentials*, *Deploy to Cloudflare Pages (Production)*, *Production self-test* |
| The build, the bundle size, the budgets | **Yes** | `npx vite build`, `gzip -9`, byte counts |
| Every suite still passes | **Yes** | 20 suites re-run on this commit |
| Routes, APIs, schema, catalogue records | **Yes** | Live worker on `:9100`, D1 queried directly |
| Customer journeys (render, states, flows) | **Partly** | Real bundle + real worker in jsdom. **No layout engine** — responsive behaviour, tap targets and visual design are *not* verified |
| `https://coderxsociety.pages.dev/business` opened and visually inspected | **NO — could not** | Host is outside this sandbox's network allowlist (`000` on connect; `api.github.com` returns 200 as a control). I audited a local server running the **same commit** instead |
| **The reference video** | **NO — it was not supplied** | No `.mp4/.webm/.mov/.gif` exists in the uploads. `/tmp/arena-coding-uploads/` holds 20 PNGs (mostly the Connect Card page) and `coderx-embed.html`. Phase D is therefore built from your **written** description, not from the video |
| 3D performance on real integrated graphics / mobile | **NO** | No device available. No prototype was built (correctly — it is not approved) |

**Two of your phases cannot be delivered as literally written.** Phase B says "do not claim a page was visually inspected unless it was opened"; I have not opened them. Phase D says "use the supplied video as the specification"; there is no video. I have not pretended otherwise, and I have not invented frames to describe.

---

## 1. Current production status (Phase A)

| Item | Value |
|---|---|
| `main` = `arena/fb22fdab-code-rx` | `76d7fe0` |
| CI run on that commit | **success**, 9m13s |
| Deployed to Cloudflare Pages | **Yes** — deploy job green, self-test passed |
| Frontend typecheck | 0 errors |
| Functions typecheck | 191 known errors (pre-existing baseline, unchanged) |
| Build | succeeds, 71 s |
| Single file, raw | **2,301,068 B** |
| Whole-file gzip -9 | **562,297 B** |
| JS gzip (documented metric) | ~551,000 B — **60 % of the 61,440 B ceiling used** |
| CSS gzip | ~38,000 B — **22 % of the 15,360 B ceiling used** |
| External script tags | **0** (single-file contract intact) |

**Suites re-run on this commit — all green, counts preserved:**

| Suite | Result |
|---|---|
| client-portal | 1622 |
| client-portal-ui | 698 |
| cgm | 1186 |
| cgm-ui | 552 |
| founders | 97 |
| founders-ui | 115 |
| sampling | 157 |
| sampling-ui | 111 |
| login-schema | 16 |
| schema-resilience | 20 |
| raw-delivery | pass |
| business-catalogue | 78 |
| business-centre-dom | 29 |
| business-module | 93 |
| business-ops | 113 |
| business-finance | 161 |
| business-public-audit | 33 |
| business-security-audit | 65 |
| console-door | 8 |
| BS pure (8 suites) | 946 assertions, 0 failed |

### Routes (all confirmed by real HTTP status)

`/business`, `/business/businesses`, `/business/solutions`, `/business/products`, `/business/setup`, `/business/services`, `/business/quotations`, `/business/about`, `/business/contact` — all `200`, all render.

> **Defect D1 — unknown business routes return 200, not 404.** `/business/nonexistent-page` returns the SPA shell with byte-identical body to `/business/about`. A crawler, a mistyped link or a deleted product URL gets a soft 200. Severity: low for users, moderate for SEO and link hygiene.

### Stale documentation — four claims that are no longer true

| Document | Claim | Reality |
|---|---|---|
| `FINAL_PLATFORM_AUDIT.md:30` | build is 2,266,480 B | **2,301,068 B** |
| `FINAL_PLATFORM_AUDIT.md:206` | JS gzip 515,121 B | ~551,000 B (the four post-audit commits added ~200 KB raw) |
| `FINAL_PLATFORM_AUDIT.md:12` | "Twenty-eight suites pass" | **42** suite scripts exist |
| `FINAL_PLATFORM_AUDIT.md` | describes the platform as final | predates four commits that changed behaviour |
| `CINEMATIC_DESIGN_SYSTEM.md:366-368` | 1,994,410 B raw / 496,538 B gzip | now 2,301,068 / 562,297 |
| `PHASE_7_IMPLEMENTATION.md:33` | `BusinessCentre.tsx` is "the admin shell" | it was **orphaned** until `ca10cc5`; its panels were unreachable |

`CINEMATIC_DESIGN_SYSTEM.md` §7 is **materially accurate on the one point that matters** and I re-verified it from source (§5). Its *numbers* are stale; its *engineering conclusion* survives.

---

## 2. Customer journey audit (Phase B)

Driven against the real bundle and a real worker. **Layout, responsiveness and visual quality are not verified** — jsdom has no layout engine.

| Area | Result | Evidence |
|---|---|---|
| Division home | renders | 1,129 words · "Every piece of technology a business runs on." |
| Businesses | renders | 237 words |
| Solutions | renders | 300 words |
| Products | renders | 1,128 words · "What we supply." |
| Build Your Setup | renders | 377 words · "What kind of business is this for?" |
| Services | renders | 203 words |
| My Quotations | renders | 119 words · **"Quotation tracking is coming."** |
| About | renders | 187 words |
| Contact | renders | 140 words |
| Search | works | field present |
| Sorting | works | 3 options |
| Filters | works | category + type chips |
| Empty state | honest | impossible query yields an honest empty, not "0 products" |
| Selection | **works and persists** | writes `crx.business.draft.v1`, 1 line, shape `publicId,kind,name,quantity,choices,note,addedAt` |
| Selection panel | renders | "Your selection" panel present |
| Studio reads a saved draft | works | seeded draft accepted |
| WebGL today | none | 0 `<canvas>` elements; page renders fully without it |
| APIs | mostly good | `/products` 200 (45), `/categories` 200 (7), `/catalogue/status` 200 |

**Defects found:**

| # | Defect | Evidence | Severity |
|---|---|---|---|
| **D2** | **A customer cannot submit a quotation request.** The studio's final step offers a "Request a quotation" button that links to `/business/quotations`, whose own heading is *"Quotation tracking is coming."* The studio then prints: *"The quotation request form arrives with the next phase."* `businessApi` exposes **no submit method**; there is **no `<form>` element anywhere in the division**. | code + rendered text | **High** |
| **D3** | `/api/business/solutions` → **404**. Solutions content is component-local; there is no solutions API. | direct call | Low (by design, but undocumented) |
| **D4** | `/api/business/modules` → **401 unauthenticated**. Correct per permissions, but means a guest cannot enumerate modules. | direct call | None (expected) |
| **D5** | `/business/contact` has **no form** — only `mailto:`, `tel:` and WhatsApp links. Not a defect if intentional, but it is the *only* real, working way to reach the business today. | rendered DOM | Note |
| **D1** | unknown routes return 200 (above) | | Low |

**D2 is the single most important finding in this audit.** Every showroom interaction in your brief ends in "request a quotation". That path does not exist yet. Building the showroom first would deliver an immersive journey into a dead end.

---

## 3. Product content readiness (Phase C)

**45 published products across 7 categories.** The structural data is good; the commercial data is absent.

| Dimension | Count | Share |
|---|---|---|
| Published | 45/45 | 100 % |
| **Confirmed public price** | **0/45** | 0 % |
| **Verified specification** | **0/45** | 0 % |
| **Approved photograph** (`primaryMediaId`) | **0/45** | 0 % |
| Warranty stated | 0/45 | 0 % |
| Lead time stated | 0/45 | 0 % |
| Outcomes written | 45/45 | 100 % |
| Features written | 45/45 | 100 % |
| `mediaKind` | all `gallery` | placeholder, not real media |

**Compatibility is real and is the best asset available for the showroom:**

| Rule | Pairing | State | Basis |
|---|---|---|---|
| till→receipt printer | POS Terminal → Receipt Printer | recommended | booklet p.5 |
| till→scanner | POS Terminal → Scanner | recommended | booklet p.5 |
| till→cash drawer | POS Terminal → Cash Drawer | recommended | booklet p.5 |
| till→customer display | POS Terminal → Customer Display | recommended | booklet p.5 |
| receipt printer→thermal rolls | Receipt Printer → Thermal Rolls | recommended | booklet p.6 |
| software→till | Master Business → POS Terminal | recommended | booklet p.4-5 |

All six carry a caveat ("confirmed with your quotation") and a source reference. Unknown pairs correctly return `needs_verification` / `no_rule` — never a guessed "yes".

### Full readiness table

Every one of the 45 rows is the same shape, so it is stated once rather than as 45 identical lines:

| Field | Value for all 45 |
|---|---|
| Published | yes |
| Confirmed price | **no** |
| Verified spec | **no** |
| Approved photo | **no** |
| Verified compatibility | only the 6 pairs above |
| Warranty | **no** |
| Lead time / availability | **no** |
| Missing | price, specs, photo, warranty, lead time |
| Recommended action | see decisions below |

**By category:** Business Software 5 · POS Devices 6 · Computers & Hardware 9 · Printers & Printing 4 · Accessories & Networking 12 · Business Packages 3 · Professional Services 6.

### Decisions only you can make

1. **Prices** for up to 45 products — or a deliberate decision to stay "price on request" for all. The platform already refuses to show a number without confirmation, which is correct and must not be relaxed.
2. **Specifications** — which fields are contractual (model, capacity, ports) versus descriptive.
3. **Photography** for 45 products. This is the **hard blocker for the showroom**: a showroom of unphotographed products is a showroom of empty plinths.
4. **Warranty and lead time** — currently nothing, anywhere.
5. **3D models.** None exist and no product references a model file. Even the photo pipeline accepts only PNG/JPEG/WebP/AVIF — no `.glb`/`.gltf`.
6. **Package contents** for the 3 packages — the booklet lists editions; the platform does not yet state what is in each box.

I have not filled any of these. Doing so would be fabrication.

---

## 4. Reference video (Phase D) — cannot be executed as written

**No video was supplied.** Rather than invent a description, here is what the written brief specifies, mapped to what the platform already has:

| Brief requirement | Platform support today |
|---|---|
| Realistic 3D retail environment | none (0 canvases) |
| Category selection changes displayed products | **exists** — category cards + filter state |
| Products on shelves / walls / rails | data exists (category, product); no spatial model |
| Selection → focused inspection | **exists** — product detail route |
| Product info beside the selected object | **exists** — detail panel |
| Quantity controls + Add to Selection | **exists** — `addLine` / `setQuantity` |
| Return without losing browsing context | **exists** — draft persists in `localStorage` |
| Complete business setups | **exists** — Setup Studio, 6 steps |
| Request a quotation | **DOES NOT EXIST (D2)** |

**Conclusion:** the showroom's *interaction* skeleton is already implemented. What is missing is the spatial rendering layer — and the enquiry path that the whole thing is supposed to lead to.

If the video matters to the design (materials, camera, shelf layout), please attach it and I will extract a shot-by-shot specification before any implementation is approved.

---

## 5. 3D technical architecture (Phase E)

### 5.1 The constraint, verified at source — not assumed

`vite.config.ts` uses `viteSingleFile()`. In `node_modules/vite-plugin-singlefile/dist/esm/index.js`:

```js
const updateOutputOptions = (out) => {
    out.inlineDynamicImports = true;   // L44, unconditional
};
```

**I proved the consequence empirically.** A throwaway project with `import('./heavy.js')` in a click handler and the shipped plugin config produced:

- `dist/index.html` only — **one file**
- the "lazy" module **inlined into that file**
- `grep` for the module's marker inside `index.html`: **found**

So `React.lazy(() => import('three'))` would **not defer a single byte**. Every visitor on every page would pay for the engine. The `CINEMATIC_DESIGN_SYSTEM.md` warning is correct, and I have now confirmed it by execution rather than citation.

### 5.2 What deferral actually costs — measured, including the failure modes

| Config | Result | Verdict |
|---|---|---|
| Default plugin | 1 file, engine inlined | **no deferral** |
| `useRecommendedBuildConfig:false` + `inlineDynamicImports:false` | plugin **inlined and deleted** the chunk but emitted `import("./heavy-*.js")` → **dangling reference, 404** | **broken build** |
| same + `deleteInlinedFiles:false` | **works**: chunk emitted, lazily fetched — but `dist/` is now **4 files** | **works; abandons single-file** |

So the real choice is not "Three vs R3F". It is: **keep the single-file artifact and accept no deferral, or abandon it for the business surface.**

### 5.3 Engine sizes — measured by bundling, not quoted

Built with esbuild `--minify`, gzipped `-9`, against today's 562,297 B page:

| Bundle | Raw | **Gzip** | Added to today's page |
|---|---|---|---|
| Three.js (scene+camera+renderer+box) | 534,048 B | **132,341 B** | **+24 %** |
| R3F + drei (Canvas+OrbitControls+Environment) | 1,213,510 B | **335,288 B** | **+60 %** |
| Babylon core (engine+scene+camera+light+box) | 7,610,045 B | **1,686,932 B** | **+300 %** |

These are floors: real scenes add models, textures, an HDRI, Draco/KTX2 decoders.

### 5.4 Comparison

| Criterion | Three.js | React Three Fiber | Babylon.js | **Separate lazy app** |
|---|---|---|---|---|
| Initial download | +132 KB gz | +335 KB gz | +1,687 KB gz | **0 B** |
| Showroom download | same (inlined) | same | same | one chunk, on demand |
| WebGL support | excellent | via Three | excellent | inherits choice |
| Integrated graphics | fine | fine | heavier | fine |
| Mobile | fine | fine | poor | fine, and gated |
| Asset loading/caching | manual | drei helps | built-in | **separate HTTP cache** |
| Accessibility | manual | manual | manual | **full HTML fallback unaffected** |
| Reduced motion | manual | manual | manual | **fallback is the normal site** |
| React/API integration | good | **best** | via wrappers | good (props/data) |
| Maintenance | moderate | moderate | high | **lowest for main bundle** |

### 5.5 Recommendation

**A separate, lazily loaded showroom entry — not a new engine in the main bundle.** Concretely: a second Vite build target producing its own chunk set, served from the same origin, mounted only on `/business/showroom`, loaded via a dynamic import **from a different file** so the single-file constraint cannot inline it.

Why this and not R3F, given R3F has the nicer React integration:

1. **It is the only option that keeps the main page at 562 KB.** R3F in the bundle is +60 % for every visitor, including everyone who never opens the showroom.
2. **It preserves the single-file artifact for the Society site.** That artifact is a deliberate property of this repository (0 external scripts, pinned by tests). The division gets its own artifact; the rest is untouched.
3. **The fallback is free.** If the chunk fails, is blocked, or the device has no GPU, the customer simply stays on the existing, fully working catalogue. No degraded mode to build or to test.
4. **Engine choice stays reversible.** Inside a private chunk, Three.js is the right start (132 KB vs 335 KB for R3F) because the showroom is a scene graph, not a React UI. If the team later wants declarative scene composition, R3F can replace it without touching the main bundle.

**Engine: Three.js** inside that chunk. Not because it is popular — because it is **2.5× smaller gzipped than R3F+drei** and Babylon is 12× larger, and the scene is imperative by nature.

**Hard gate:** the chunk must be ≤ 300 KB gzip for a first category, and the showroom must never run on `saveData` or `effectiveType` `2g`/`slow-2g`.

---

## 6. Showroom interaction blueprint (Phase F)

All of this reuses `src/lib/business/selection.ts`. Nothing new is invented for state.

| Step | Route | State | Reuses |
|---|---|---|---|
| Enter showroom | `/business/showroom` | none | shell, nav, tokens |
| Choose category | `#cat-pos` | `categoryId` | existing category data |
| Explore display zone | hash | `categoryId` | — |
| Select product | hash | `focusedPublicId` | `PublicProduct` |
| Focused inspection | — | camera state | product detail data |
| Info panel | — | — | `summary`, `outcomes`, `features`, caveats |
| Configuration | — | `line.choices` | `setLineChoice` |
| Compatibility | — | — | **live** `/api/business/compatibility/check` (6 rules) |
| Quantity | — | `line.quantity` | `setQuantity` |
| Add / remove | — | `lines[]` | `addLine` / `removeLine` |
| Return to showroom | back | **preserved** | draft untouched |
| Complete setup | `/business/setup` | `StudioAnswers` | Studio, 6 steps |
| **Request quotation** | — | — | **BLOCKED by D2** |
| Resume session | any | `crx.business.draft.v1` | `parseSelection` |

**Invariant that must be tested:** moving between zones never mutates `crx.business.draft.v1` except through the selection API. The selection store is the single source of truth; the 3D scene holds only view state.

---

## 7. Visual direction (Phase G) — already satisfied

Measured today: **19 `light` + 20 `white` sections, 0 dark-stage sections.** The division is already 100 % light, using `--biz-page: #ffffff`, `--brand-green #15803d` as accent and `#16a34a` fill-only. No forest/gold/cream palette is in use.

So Phase G is a **constraint on new work**, not a correction: the showroom must not introduce the dark stage. Materials, light and shadow live inside the canvas; the surrounding UI stays white.

**Word counts** (the noise measure): Products 1,128 · Home 1,129. The six category essays were removed in `76d7fe0`. Remaining bulk is product-card text (`summary`, `outcomes`, `features` × 45), which is decision-useful and should stay.

---

## 8. Performance budget (Phase H)

| Metric | Now | Showroom target | Rule |
|---|---|---|---|
| Main page JS gzip | ~551 KB (60 % of ceiling) | **unchanged** | +0 B from 3D |
| Main page CSS gzip | ~38 KB (22 %) | unchanged | |
| Single file raw | 2,301,068 B | unchanged | |
| Showroom chunk gzip | 0 B (does not exist) | **≤ 300 KB** first category | hard gate |
| Showroom assets | — | ≤ 180 KB per product | design budget |
| LCP mobile | not device-measured | ≤ 2.5 s | inherits |
| WebGL fallback | n/a | **always available** | hard gate |

I cannot measure LCP or frame rate here — no browser with a GPU. That must be done on your devices, and I will not report a number I did not take.

---

## 9. Implementation phases and dependencies

| # | Phase | Depends on | Blocks |
|---|---|---|---|
| 0 | **Fix D2 — quotation request form** | your approval | everything customer-facing |
| 1 | Product photography (45) | you supplying images | any showroom |
| 2 | Build split: second entry, measured | Phase 0 shipped | 3D |
| 3 | One category, one product, prototype | Phases 1–2 | — |
| 4 | Showroom shell + selection wiring | Phase 3 measured | — |
| 5 | All 7 categories | Phase 4 | — |
| 6 | Setup Studio ↔ showroom | Phase 5 | — |
| 7 | Device testing on real hardware | Phase 6 | sign-off |

**Phase 0 is not optional and is not 3D.** Without it the showroom is a beautiful dead end.

---

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Building showroom before D2 | high — journey ends nowhere | Phase 0 first |
| No photography | high — empty showroom | photography gate |
| Single-file break | high — violates a pinned property | separate artifact; existing tests stay |
| Low-end Android GPU | medium | `saveData` gate, chunk ≤ 300 KB, fallback |
| 3D model authoring never funded | high | design for photo-first; models additive |
| Bundle creep on main page | medium | CI budget assertion |
| Soft-200 routes mask dead links | low | add 404 |

---

## 11. Files and components that would be affected

| File | Lines | Change |
|---|---|---|
| `vite.config.ts` | 105 | second build target — **highest risk** |
| `package.json` | 58 | `three`, a new build script |
| `src/lib/business/routes.ts` | 154 | `showroom` page id |
| `src/components/Business/BusinessShell.tsx` | 262 | mount point |
| `src/components/Business/BusinessSelectionPanel.tsx` | 482 | shared with showroom |
| `src/lib/business/selection.ts` | 494 | **no change** — must not fork |
| `src/lib/business/api.ts` | 228 | **add submit method (D2)** |
| `src/components/Business/BusinessSetupStudio.tsx` | 751 | real request step |
| `src/components/Business/BusinessPages.tsx` | 512 | quotations page (D2) |
| `src/index.css` | 5,552 | **no `:root` change** |
| `src/components/Business/BusinessCatalogue.tsx` | 577 | link to showroom |
| `src/components/Business/BusinessProductDetail.tsx` | 537 | link to focus view |

`src/index.css` and `:root` are **not** to be modified, per your rules.

---

## 12. Prototype plan (one category, one product, existing selection)

**Scope:** POS Devices (6 products), `biz-pos-terminal` as the hero.

1. Second build target emits `showroom-*.js` + assets. Main `index.html` unchanged — proved by comparing byte count and the 0-external-script test.
2. `/business/showroom` renders inside the **existing** shell. No new nav.
3. Scene: one shelf wall, six plinths, `biz-pos-terminal` on the hero plinth. Neutral studio light, one shadow. White UI around it.
4. Clicking `biz-pos-terminal` fetches `/api/business/products/biz-pos-terminal` (already carries `summary`, `outcomes`, `features`) and `/api/business/compatibility/check` against the **6 seeded rules**, showing "Requires verification" where no rule exists.
5. "Add to selection" calls the existing `addLine` → writes `crx.business.draft.v1`. Asserted: draft shape identical to the 2D catalogue's.
6. **Acceptance:** draft survives a showroom→catalogue→studio round trip; main page gzip unchanged; showroom chunk ≤ 300 KB; with WebGL disabled the customer lands on today's catalogue with their selection intact.

**Not in the prototype:** all other categories, models, camera choreography, quotation submission (that is Phase 0).

---

## 13. What I recommend you approve, in order

1. **Fix D2** — make "Request a quotation" actually submit. Small, high value, unblocks everything.
2. **Decide prices/specs/warranty/lead time** (or explicitly keep "price on request").
3. **Supply photography** — the gate for any showroom.
4. **Approve the separate-artifact architecture** (Phase E §5.5) as a *measured* change.
5. **Then** authorise the one-category prototype.

**Stopping here for your approval, as instructed.** No implementation, no commits, no push, no deploy, no PR.
