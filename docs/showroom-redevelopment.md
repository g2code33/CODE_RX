# Showroom architectural redevelopment — report

Branch `arena/fb22fdab-code-rx`. All work is local; nothing has been pushed.

## 1. Weaknesses found (audit, before touching anything)

The audit read `layout.ts`, `fixtures.ts`, `quality.ts`, `zones.ts`, `camera.ts`,
`stage.ts` (greps), ADR-001 and the test scripts before any edit. Findings:

- **The room read as a white box.** Blank cream walls, no ceiling detail visible
  from the customer's camera, no floor definition, no material contrast. The old
  room had a ceiling grid, but the entrance/overview camera barely saw it and the
  walls carried nothing.
- **No spatial hierarchy.** One wall treatment everywhere; no reception anchor,
  no wayfinding, no brand presence inside the space.
- **Geometry waste.** Floor tiles, ceiling tiles and mat ribs were box meshes
  (6 triangles each where 2 would do); cylinders ran 10–12 segments. 14,326
  triangles and a 208–220 ms frame median on the software raster.
- **Two real product bugs** (found by the suites, not by inspection):
  1. `CATALOGUE_DEADLINE_MS = 3500` starts at request time, but on a software
     raster the response *body* is only consumed after the build and first
     frames — the timeout aborted the read mid-flight, the catalogue stayed
     empty forever, and the room showed its empty state permanently.
  2. The catalogue fetch started *after* `boot()`, so a customer's chips waited
     behind the whole room build.

## 2. Changes

- **`showroom/src/architecture.ts` (new)** — one shell builder that composes the
  room: floor (3-tone tile module 1.1 m, entrance inlay, walk-off mat field with
  ribs), skirting, back wall (panel module, display niches, brand-green accent
  strips, timber slat feature), side walls, entrance portal (glass, no shadow
  casting), ceiling (tile grid with T-bar lines, bulkhead, cove, downlights,
  diffusers, track), reception counter.
- **`showroom/src/room.ts`** — composes the shell with the unchanged five-light
  rig (key 0xfff2df 2.35 @2048 focusShadow, fill, two washes, hemisphere),
  frustum and shadow settings identical to before; `buildZoneAccent` kept.
- **Materials** — 18 matte materials are `MeshLambertMaterial` (plaster, stone,
  timber, tiles, ceiling, lenses…); metal/glass/housing remain
  `MeshStandardMaterial`. Rationale: matte surfaces have no meaningful
  specular, Lambert compiles smaller shaders and shaded faster; measured frame
  median fell 220 ms → ~134 ms with the geometry cut, visual suite unaffected.
- **Geometry optimisation** — `Shell.plane()` helper: floor/inlay/mat/ceiling
  tiles are 2-triangle planes; cylinders at 8 segments. Triangles 14,326 → 8,100.
- **`showroom/src/main.ts`** — catalogue fetch starts before `boot()` (both
  orderings were already designed for: `publishedModels` buffers the listing,
  `reloadCatalogue` cannot run before the synchronous build returns), and
  `CATALOGUE_DEADLINE_MS` 3500 → 12 000 with the reasoning recorded in the
  comment: the deadline must clear the build-and-first-frame window, not just
  the network.

Preserved: dimensions 22×14×3.6, 8 departments, camera viewpoints/orbit,
progressive loading, adaptive quality ladder, quotation + catalogue integration,
reduced-motion, product set, no new dependencies.

## 3. Files

- `showroom/src/architecture.ts` — new shell builder (floor/walls/ceiling/
  entrance/reception, plane + cylinder helpers, material factories).
- `showroom/src/room.ts` — rewritten to compose the shell + lights.
- `showroom/src/main.ts` — catalogue start order + deadline (two-line behaviour
  change, comments document why).
- `docs/showroom-redevelopment.md` — this report.

## 4. Before/after screenshots

Captured with `/tmp/arch-shots.mjs` (pristine HEAD vs this build, same harness,
1440×900, SwiftShader) into `/tmp/arch-shots/before/` and `/tmp/arch-shots/after/`
(10 views each: overview, seven departments, overview-ceiling, travel-storefront).
Inspected:

- **overview (entrance)** — before: blank cream wall, no ceiling, no floor
  definition. after: ceiling grid with T-bar lines, panelised back wall with
  niches and brand-green accents, timber feature, defined floor zones.
- **overview-ceiling** — after: tile grid, bulkhead, lighting read clearly.
- **computers (department)** — before/after both captured with the same harness
  quirk (chip label reads the previous department); room content visibly
  structured in after.
- Glass/entrance close-ups from the south harness: `/tmp/south/entrance.png`,
  `/tmp/south/doors.png`.

No realism claim beyond what these renders show: the scene is flat-shaded
software-raster output — materials read as tone and structure, not as textured
photorealism.

## 5. Build + test results (final build, 118.02 kB raw / 35.69 kB gzip)

| Suite | Result |
|---|---|
| root `tsc --noEmit` | 0 errors |
| `tsc -p showroom` | baseline errors only (5, unchanged) |
| model-compression (prints) | 18/18 |
| model-offline | 25/25 |
| admin-models-panel | 13/13 |
| performance | 24/24 |
| visual | 36/36 (×3 consecutive runs) |
| departments | 60/60 |
| progressive | 13/13 |
| reference | 34/34 |
| inspection | 60/60 (one earlier transient crash, two clean runs) |
| responsive | 61/61 |
| services | 36/36 |
| failure-states | 23/23 |
| setup | 48/48 |
| models-visual | 7/7 |
| site-check | 15/15 |
| content-audit | 31/31 |
| dev-check | 5/5 (against `npm run dev:all`) |
| journey | 51/52 — **pre-existing failure**, see §7 |

## 6. Performance measurements

| Metric | Before (HEAD) | After |
|---|---|---|
| Draw calls | 118 | 110 |
| Triangles | 14,326 | 8,100 (−44 %) |
| Frame median (suite, 1440×900) | 208–220 ms | 129–138 ms |
| Frame p95 | 290 ms | 155–252 ms |
| Engine bundle | 110.55 kB raw | 118.02 kB raw (≤180 kB budget) |
| JS heap | 8.5 MB | 8.5 MB → 6.9 MB over cycles; 3.4 MB after dispose |
| Textures | 1 (= photos rule) | 1 |
| Visual suite | pass | pass ×3 (was ~50 % flaky before the deadline fix) |

Variant harness (`/tmp/south/perf-run.mjs`, fresh page per variant): full frame
≈ 62–80 ms, without glass ≈ 58 ms, shell-off ≈ 17 ms — the shell itself costs
≈ 60 ms of a software-raster frame, which is the price of the new surfaces.

## 7. Remaining limitations

- **journey suite: 1 failure, pre-existing.** `the service is filed as a
  service, not as equipment` fails identically on the baseline build: the
  suite's own comment states services "no longer stand in the room", so its
  `serviceChip` resolves to the first computers chip (`biz-hw-basic-desktop`,
  kind `product`) and the assertion can never hold in the current design.
  Reproduced with the architecture changes stashed. Not modified — fixing it
  means deciding where service-kind coverage belongs (services/quotation
  suites), which is outside this task.
- Software-raster renders are flat-shaded; no texture grain, PBR or
  post-processing (out of scope: no new heavy dependencies, photos rule).
- The ceiling/zone detail is geometry + tone only; light pools are suggested by
  the rig, not by emissive decals.
- Frame time on SwiftShader remains ~130 ms median (GPU hardware will be far
  faster); the residual gap to pristine (~115 ms) is the cost of the added
  surfaces and is within the suite's pass band.
