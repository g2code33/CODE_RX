# ADR-001 — CodeRx Virtual Technology Showroom: engine and architecture

**Status** Proposed — awaiting approval. **No dependency added, no build or deployment configuration changed.**
**Repository** `g2code33/CODE_RX` · **Branch** `arena/fb22fdab-code-rx` · **Decision date** 2026-11-17

> **On the reference:** you state the TALUS specification from Prompt 1 is authoritative and that the video is not available. No such written TALUS specification exists anywhere in this workspace — I searched the repository and the uploads. This ADR therefore describes the *interaction* model you enumerated (departments, display fixtures, inspection, selection, setup area) and deliberately does **not** invent TALUS-specific camera framing, materials or fixture design. Those need the specification text.

---

## 1. Context — the constraint that decides everything

The public site is a **single-file** build: `viteSingleFile()` sets `out.inlineDynamicImports = true`, so every dynamic import is inlined into `dist/index.html` (2,301,068 B raw / 562,297 B gzip, 0 external scripts).

I verified the consequence by execution rather than citation, and found the failure modes too:

| Build config | Result |
|---|---|
| Default plugin | 1 file; the "lazy" module is **inlined** — no deferral |
| `useRecommendedBuildConfig:false` + `inlineDynamicImports:false` | plugin **inlines and deletes** the chunk but still emits `import("./chunk.js")` → **dangling 404** |
| same + `deleteInlinedFiles:false` | **works**: chunk emitted and fetched on demand — `dist/` becomes **4 files** |

Measured engine cost (esbuild minify, gzip −9), against today's 562,297 B page:

| Bundle | gzip | on today's page |
|---|---|---|
| Three.js (scene+camera+renderer+box) | **132,341 B** | +24 % |
| R3F + drei (Canvas+OrbitControls+Environment) | **335,288 B** | +60 % |
| Babylon core | **1,686,932 B** | +300 % |

**So the real decision is not "which engine". It is: keep the single-file artifact for the showroom, or do not.** In the primary bundle, whichever engine is chosen is paid by every visitor on every page — including everyone who never opens a showroom.

### Constraints from the existing platform

| Constraint | Evidence |
|---|---|
| Content Security Policy | `script-src 'self' 'unsafe-inline'`; `connect-src 'self'` (`functions/[[path]].ts:6447`) |
| SPA fallback | fires only on **404 + `Accept: text/html`** — a JS chunk request is never swallowed (`:6494`) |
| Anonymous asset fetch | `GET /api/business/admin/catalogue/media/:id/file` serves *published* assets to `<img>` with no Authorization header |
| Server-side media validation | PNG/JPEG/WebP/AVIF only — **no `.glb`/`.gltf`** |
| Existing state | `src/lib/business/selection.ts` is the single source of truth; draft in `crx.business.draft.v1` |
| Existing motion | framer-motion, `prefers-reduced-motion` already honoured |
| Existing visual identity | 39 sections, all `white`/`light`, zero dark stage |

---

## 2. Engine evaluation

| Criterion | Three.js | React Three Fiber | Babylon.js | **Separate lazy app** |
|---|---|---|---|---|
| Rendering quality | excellent | = Three | excellent | **inherits choice** |
| Realistic materials/lighting | PBR + IBL, best ecosystem | = Three, via drei | PBR, PBR-first | inherits |
| Product model support | glTF/GLB, Draco, KTX2 | = Three | GLB, own format | inherits |
| Camera controls | manual/`OrbitControls` | **drei primitives** | built-in | manual |
| Interaction / raycasting | `Raycaster` | R3F events, **nicest** | `scene.pick` | manual |
| Asset loading | `LoadingManager` | `useLoader`, suspense | built-in | own loader |
| Mobile performance | good, tunable | good | **heavy** | good, gated |
| Integrated graphics | good | good | demands more | good |
| Accessibility | canvas is opaque — fallback required | same | same | **site itself is the fallback** |
| Reduced motion | manual | manual | manual | fallback is the normal site |
| React integration | imperative bridge | **best** | wrappers | props/hooks |
| Build size | **132 KB** | 335 KB | 1,687 KB | 0 in main |
| Maintenance | moderate | moderate | **high** | lowest for the main app |

### Decision

**A separately built, lazily loaded showroom chunk, with Three.js inside it.**

Justification against this repository specifically:

1. **It is the only option that leaves the main page at 562 KB.** R3F in-bundle is +60 % for every visitor including those who never enter.
2. **It keeps the single-file property where it is load-bearing.** The Society site keeps 0 external scripts (a property tests pin). The showroom gets its own artifact; nothing else changes shape.
3. **The fallback is free.** No WebGL, slow network, blocked script → the customer stays on today's catalogue with their selection intact. There is no degraded mode to build or test.
4. **Three over R3F inside that chunk** — not popularity: 132 KB vs 335 KB, and a showroom is a scene graph, not a React UI. R3F's advantage (declarative composition) is worth less than 200 KB here.
5. **Babylon is rejected outright** at 12× Three's gzip for a first frame, on an audience that is largely mobile in Ghana where data cost is real.
6. **The engine choice stays reversible**, because it lives behind a chunk boundary.

---

## 3. Bundle isolation

```
dist/                         ← today's artifact, unchanged
  index.html                  ← 0 external scripts, single file
  showroom/
    showroom.<hash>.js        ← Three.js + scene, fetched ONLY on entering
    assets/*.ktx2, *.glb      ← models & textures, immutable, cached
```

- **Trigger:** `/business/showroom` renders a static shell, then `import('/showroom/showroom.<hash>.js')`. The import specifier lives in a **separate file**, so the single-file plugin cannot inline it.
- **Exit:** `renderer.dispose()`, `scene.dispose()`, free geometries/materials/textures, drop the canvas. The chunk stays in the HTTP cache; the GPU memory does not.
- **Caching:** hashed filenames → `Cache-Control: public, max-age=31536000, immutable`. The entry shell stays `no-cache`.
- **Server prerequisite:** a route serving `/showroom/*` with the correct MIME type. The existing SPA fallback does not interfere (404 + `text/html` only). **Deployment changes require your approval; nothing here is applied.**
- **What does *not* change:** `index.html`, the single-file property, the `sw.js` cache strategy, the API surface.

---

## 4. Scene architecture — one environment, four camera states

A single connected hall. No separate scenes that feel like different sites.

| State | Camera | Movement in | Movement out |
|---|---|---|---|
| `entrance` | wide, eye height, slow dolly | — | walk forward / click a department |
| `department` | fixed per-zone, gentle parallax | 900 ms ease | back / select product (→ `inspect`) |
| `inspect` | orbit around one object, 35° elevation | **700 ms**, target-locked | back (→ `department`), restores exact prior camera |
| `setupArea` | 45° over a mock counter | 900 ms | back to `entrance` |

- **One `perspectiveCamera`**, positions lerped — never camera cuts, never separate scenes.
- **Reduced motion:** transitions become instant (0 ms) and the idle dolly is disabled. Same graph, shorter edges.
- **Return-to-showroom always restores the prior camera state** — stored as `{department, position, target}` in React, never in the 3D layer, so it survives a WebGL context loss.

Department zones map 1:1 to the seven real categories (software, pos, computers, printers, networking, packages, services). The **setup area** is the only non-retail zone: a counter mock-up where the six real compatibility rules drive what can be placed together.

---

## 5. Data architecture

**The 3D model is never the source of truth.** Price, stock, specification and compatibility come from the API on every render, exactly as the 2D catalogue does today.

| Concern | Design |
|---|---|
| Product → asset | `product.publicId` → `showroom/manifest.json` → `{ model, scale, rotation, anchors }`. Absent = fallback |
| Product → zone | `product.categoryId` (7 real categories) |
| Variants | `product.slug` family; **data absent today** (no variant field exists) → one model per product for now |
| Display ordering | `sortOrder` from the API; the showroom never invents order |
| Category navigation | identical ids to `BUSINESS_PAGES` / categories API |
| Compatibility | **live** `POST /api/business/compatibility/check` — 6 seeded rules; unknown = "Requires verification" |
| Asset availability | manifest entry + HTTP `200`; failure → photographic placeholder |
| Missing model | **always** degrade to the existing product card. Never a grey cube, never an invented shape |
| Loading state | skeleton plinth + honest "loading N of M" |
| Error state | "The showroom could not load — the catalogue is below" with a real link |

**Hard rule:** if the manifest and the API disagree about a product, **the API wins and the product does not render in 3D**.

---

## 6. Performance budget

| Metric | Budget | Gate |
|---|---|---|
| Main page JS gzip | **unchanged** (≈551 KB) | CI: byte-for-byte comparison of `index.html` |
| External scripts in `index.html` | **0** | existing pinned test |
| Showroom chunk gzip | **≤ 300 KB** | CI on the second build target |
| Per-model | ≤ 300 KB GLB, ≤ 1 MB textures (KTX2) | asset pipeline |
| First showroom frame | ≤ 2.5 s on 4G mid-range Android | device test |
| Frame rate | ≥ 30 fps integrated; ≥ 24 fps low-end mobile | device test |
| Texture memory | ≤ 128 MB | `renderer.info` |
| Draw calls | ≤ 150 | `renderer.info` |

**Capability detection, in this order:** `saveData` → skip; `effectiveType` `slow-2g`/`2g` → skip; `WebGL2` then `WebGL1` failure → skip; renderer blacklist for known-bad integrated drivers → skip. **Skip is not an error state** — the page shows the normal catalogue with a one-line explanation.

I cannot measure frame rate or memory here: no GPU and no device. Those budgets are **targets to be verified on your hardware**, and I will not report a number I did not take.

---

## 7. Directory structure (proposed)

```
showroom/                        ← new, own build target
  index.html
  src/main.ts
  src/scene/{hall,zones,fixtures,camera,lighting}.ts
  src/loader/{manifest,gltf,ktx2}.ts
  src/bridge/{selection,compatibility}.ts   ← calls the existing API only
  src/capability.ts
  vite.config.ts                 ← output → dist/showroom
```

Untouched: `src/`, `functions/`, `public/`, `index.html`, deployment config.

---

## 8. Dependencies (proposed — **not installed**)

| Package | Purpose | Approx gzip |
|---|---|---|
| `three` | renderer | 132 KB measured |
| `three/examples/jsm` GLTFLoader, KTX2Loader, DRACOLoader | model + compressed texture | ~15 KB |
| — | **no** R3F, **no** drei, **no** Babylon, no physics engine | — |

---

## 9. Rendering lifecycle

1. Route enters → shell + fallback content painted **first**.
2. `capability.ts` decides. Skip → stop, catalogue stays.
3. `import()` the chunk. Fail → stop, catalogue stays.
4. `WebGLRenderer` with `antialias` on desktop, `pixelRatio` capped at 2 (1.5 mobile).
5. Hall geometry (untextured) → first frame → **only then** models stream in.
6. `requestAnimationFrame` pauses on `visibilitychange`; resumes on return.
7. Exit → dispose everything, cancel RAF, remove canvas.

---

## 10. Implementation plan

| # | Step | Depends on | Risk |
|---|---|---|---|
| 0 | **Quotation request form** (shown absent in the previous audit) | approval | the showroom otherwise ends in a dead end |
| 1 | Second build target emitting `dist/showroom/`; **main bundle byte-identical** | this ADR | **highest** — touches the build |
| 2 | Capability gate + fallback, no 3D at all | 1 | low |
| 3 | One department, one product, real API data | 2 | medium |
| 4 | Camera states + selection wiring into `selection.ts` | 3 | medium |
| 5 | Remaining departments | 4 | low |
| 6 | Setup area + compatibility | 5 | medium |
| 7 | Device verification | 6 | — |

**Step 1 is the decision point.** If the main bundle is not byte-identical after it, the approach is wrong and the work stops there.

---

## 11. Risks

| Risk | Mitigation |
|---|---|
| Build split breaks deployment | Step 1 is standalone and revertible; main bundle must be byte-identical |
| No photography (0/45 today) | showroom requires photos first — it is a content gate, not a code gate |
| No 3D models exist | photo-first; models additive per product |
| Low-end GPU | capability gate; ≥ 30 fps budget |
| Bundle creep | CI assertion on `index.html` |
| CSP blocks assets | same-origin only; `connect-src 'self'` satisfied |
| Media validator rejects GLB | decide placement before any upload work |

---

## 12. Prototype plan (one department, one product)

**POS Devices · `biz-pos-terminal`**

1. `/business/showroom` paints the shell and the fallback list first.
2. Chunk loads; hall + six plinths; the terminal on the hero plinth.
3. Click → `inspect`; info panel fetches `/api/business/products/biz-pos-terminal`.
4. Compatibility against the **6 real rules**; unknown → "Requires verification".
5. "Add to selection" → existing `addLine` → `crx.business.draft.v1`, **same shape as the 2D catalogue's**.
6. **Acceptance:** draft identical to the 2D path's · main bundle byte-identical · chunk ≤ 300 KB · with WebGL disabled the customer lands on today's catalogue, selection intact.

---

## 13. What needs your decision

1. **Approve the separate-artifact architecture**, and with it abandoning the single-file property for the showroom *only*.
2. **Approve the deployment change** (a `/showroom/*` asset route). Nothing is applied today.
3. **Confirm the TALUS specification text** — camera framing, materials, fixture design. I will not invent them.
4. **Photography before geometry.** 0/45 products have an approved image; a showroom of unphotographed products is a showroom of empty plinths.
5. **Models:** none exist and the media validator rejects GLB. Decide whether models are authored, and where they live.

---

## 14. Separate matter — fixed today

**"The admin login is not loading"** was reproduced and fixed in `67c4eb2`, outside this ADR's scope. The credentials always worked; `settleAfterLogin()` treated "no hash" as "a public page", so an administrator signing in at the bare root got `setConsoleWorkspace(null)` and the `openConsole` fallback was unreachable. The header changed to "Console | Sign out" and the page behind it stayed the home page. Three lines, plus `scripts/admin-login-check.mjs` (14 checks) which fails with the fix reverted.

**Nothing in this document has been implemented.** No dependency installed, no build config changed, no deployment touched, no push.
