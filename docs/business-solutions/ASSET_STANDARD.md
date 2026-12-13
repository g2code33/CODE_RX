# Asset Standard — CodeRx Virtual Technology Showroom

**Status** Proposed — awaiting approval.
**Repository** `g2code33/CODE_RX` · **Branch** `arena/fb22fdab-code-rx` · **Date** 2026-11-17
**Applies to** everything rendered inside `#showroom-canvas`.

> **Gap, stated up front.** The brief requires that showroom assets match the TALUS
> visual reference specification from Prompt 1. That specification is **not in this
> workspace** — not in the repository, not in `docs/`, not in the uploads. Every
> number below is therefore derived from *this* project's own constraints and
> measurements, and deliberately does not claim to be TALUS's. Where the TALUS
> document names a different material, scale, or fixture proportion, it wins and
> this file is wrong. It is written so that those substitutions are localised: each
> rule below names the single file that enforces it.

---

## 1. What "asset" means here

An asset is any geometry a customer can see: a product model, a fixture (counter,
desk, shelf, panel, service station), the island, the room shell, or a ceiling cove.

There are three **tiers**, and they are held to different standards on purpose. A
product must survive close inspection; a ceiling cove must survive being seen from
four metres and no closer.

| Tier | Contents | Inspection distance | Standard |
|---|---|---|---|
| **A — product** | the 32 device builders in `showroom/src/models.ts` | 0.45–1.2 m, the inspection camera | proportions correct, silhouette readable, no interior detail |
| **B — fixture** | counters, desks, shelves, panels, stations, island (`showroom/src/fixtures.ts`) | 1.5–6 m | plane structure and shadow lines; a fixture that reads as one flat face fails |
| **C — shell** | floor, walls, ceiling, portal, coves (`showroom/src/room.ts`) | 2–20 m | correct value relationships only; detail beyond that is wasted fill rate |

**Nothing in Tier A may be replaced by an icon or a flat image.** If no approved
model exists for a catalogue record, the record is shown as an honest product image
from the catalogue API, or as a neutral labelled plinth — never as a drawn glyph
standing in for equipment. Today every Category-A record is covered by a builder
(44 records, 30 distinct kinds, 32 builders).

---

## 2. Geometry

### 2.1 Budget

Measured from the current build (32 builders, merged, per model):

| Metric | Measured | Ceiling | Enforced by |
|---|---|---|---|
| Triangles per product model | 24 – 1,532 (median ≈ 400) | **1,800** | `showroom-visual.mjs` triangle readout |
| Draw calls per product model | 2 – 5 (median 3) | **6** | `mergeByMaterial()` in `models.ts` |
| Triangles across the whole 32-model library | 16,284 | **25,000** | build report |
| Triangles resident in a department view | 10,768 – 30,652 | **45,000** | `showroom-progressive.mjs` |
| Products framed (inside the viewport) per department | 3 – 12 of 3 – 12, all | **100 %** | `framing()` probe, `showroom-departments.mjs` |
| Draw calls in a department view | 23 – 126 | **160** | `showroom-progressive.mjs` |

The reasoning behind the draw-call ceiling, rather than a triangle ceiling: on a
mobile GPU the cost that dominates here is **per-draw overhead**, not rasterisation
of a few thousand triangles of flat white. `mergeByMaterial()` collapses each model
to one mesh per material after construction, which is what turns a 350-draw store
into a 100-draw one. A model that needs a seventh draw call to look right is a model
whose material list needs simplifying, not a model that needs an exception.

### 2.2 Construction rules

1. **Primitives only, assembled at run time.** No binary mesh files. Rationale in
   §8 — provenance and licensing. The cost is stated honestly: these are simplified
   industrial forms with correct proportions, not scanned hardware.
2. **Correct proportions beat detail.** A POS terminal is 0.31 × 0.40 × 0.21 m
   because a real one is. Every builder's dimensions were chosen in metres against a
   reference device; no dimension is a guess scaled to "look right on screen".
3. **Every visible edge is chamfered.**
   Boxes with hard 90° corners read as untextured CAD under a soft key light, which
   is the single most common way a primitive scene looks cheap. `slab()` applies the
   chamfer; `box()` is for the cases where the edge is genuinely sharp (a screen
   bezel, a paper edge).
4. **Nothing smaller than 4 mm unless it is being inspected.** Below that it is
   sub-pixel from the zone viewpoint and costs a draw call for nothing.
5. **Origin at the object's footprint centre, `+Y` up, `+Z` toward the viewer.**
   Every builder returns geometry standing on `y = 0`. This is what lets
   `Placement.offset` be authored by eye and stay correct.
6. **Normals and tangents computed, never authored.** `mergeByMaterial()` supplies a
   zeroed UV set where a primitive lacks one, so merges cannot fail on layout.

### 2.3 What is refused

- Interior detail that only exists inside a closed shell (fan blades, PCB, drive
  platters). It cannot be seen and it is paid for on every frame.
- Anything that requires a shader stronger than `MeshStandardMaterial`.
- Geometry generated per record rather than per kind. 44 records over 30 kinds; a
  builder duplicated for a second record is a merge bug waiting to happen.

---

## 3. Materials

One palette, declared once (`createPalette()` in `models.ts`), eight entries. A
Ninth Material Is A Design Change, not a local decision — it means a new draw call
on every model that uses it.

| Key | Base colour | Roughness | Metalness | Use |
|---|---|---|---|---|
| `shell` | `#f2f1ee` | 0.62 | 0.04 | device casings, white plastic |
| `bezel` | `#24262b` | 0.46 | 0.28 | bezels, plinths, rubber, dark trim |
| `screen` | `#0b1418` + `emissive #11333d` @ 0.55 | 0.16 | 0.10 | displays |
| `metal` | `#9aa0a6` | 0.34 | 0.82 | stands, hinges, connectors |
| `paper` | `#fbfaf7` | 0.94 | 0.00 | paper, receipt stock, labels |
| `accent` | `#1d4ed8` | 0.40 | 0.10 | the single brand note, used sparingly |
| `wood` | `#d8cdbe` | 0.78 | 0.02 | counter surfaces only |
| `soft` | `#e8e6e1` | 0.86 | 0.02 | cable, packaging, recessed panels |

Rules:

1. **Metalness is either ≤ 0.1 or ≥ 0.8.** A mid metalness value with no environment
   map reads as dirty plastic. There is no IBL in this scene (§5), so the two-value
   split is what keeps metal looking like metal.
2. **Roughness carries the material difference, not colour.** White-on-white is the
   whole palette; a matte casing against a satin counter top is contrast delivered
   by roughness.
3. **Emissive is for screens and light coves only.** Nothing else glows. The brief
   forbids glow and colour cycling, and an emissive surface that is not a light
   source is a lie about where the light comes from.
4. **No per-instance material clones.** The model cache shares geometry *and*
   materials across every record of a kind. A clone to tint one unit would break the
   merge and add draws to every sibling.
5. **Colour literals, never tokens.** The showroom chunk loads with no relationship
   to the host site's stylesheet; a `var(--...)` here resolves to nothing.

---

## 4. Texture resolution

**The only bitmap textures in the showroom are the products' own published
photographs.** That is the founder's instruction, in their words: *"the actual
uploaded image must be the one on the bench not the fake one"*. There is no 3D
scan of these products, so no primitive can stand in for one — the photograph is
the only honest thing to put on the counter, and it is what a customer sees.

Each placed product is a mounted print: a board, a graphite edge, and the
published image fitted to its own aspect ratio (`showroom/src/prints.ts`). One
bitmap per product, shared if the same product appears twice, disposed when the
zone is released. A product with no published photograph gets **no print at all** —
an empty counter, not a stand-in picture and not a blank frame.

Everything non-product is still textureless: no floor maps, no wall maps, no
branding, no logos (see the table below).

| Would-be texture | What is used instead | Why |
|---|---|---|
| Floor sheen / polish | roughness 0.22–0.34 + a 4 mm inset plane for the joint | a texture would shimmer under camera movement at grazing angles |
| Wall panel joints | geometry, 4 mm inset | costs no fill rate, cannot alias |
| Ceiling cove light | emissive material plus four low-cost lights | an emissive-texture projection needs a second render pass |
| Product branding | **absent** — no logos are drawn | inventing a device brand is fabricating a specification |
| Product labels | the catalogue's own API record, rendered as DOM | the API stays authoritative |

If a future asset *does* need a bitmap, the standard is:

| Rule | Value |
|---|---|
| Source | the catalogue's published media only — never a bundled asset |
| Maximum dimension | as uploaded; the API caps the file at 8 MB |
| Format | PNG, JPEG, WebP or AVIF; SVG is refused |
| Mipmaps | generated by three.js; `anisotropy` 4 on a print |
| Colour space | `SRGBColorSpace`, set before first upload |
| Per-product budget | 1 bitmap on the floor, whatever the upload count (the panel pages the rest) |
| Scene budget | ≤ 8 MB decoded, i.e. the products in the resident zones |

`stage.metrics()` reports **both** numbers: `textures` (file-backed textures in the
scene, shadow maps and render targets excluded) and `photos` (how many published
photographs have decoded). The readout shows them as `2 photos · 2 tex`, and
`showroom-visual.mjs` asserts they are **equal and non-zero** — one bitmap per
photograph, none for decoration. Equal matters in both directions: zero textures
would mean the fake primitives are back, and more textures than photographs would
mean something is being invented again. `showroom-performance.mjs` repeats the
equality after walking the departments, which is where a leak would show up.

---

## 5. Lighting

The scene uses **analytic lights only** — no HDR environment map, no image-based
lighting. An IBL is typically a 1–4 MB download (ADR-001 measured the alternatives),
which would cost more than the whole engine budget of a storefront, so the reference
lighting is built from four directional/hemisphere sources and emissive coves:

| Light | Colour | Intensity | Job |
|---|---|---|---|
| key (directional) | `#fff6ec` | 2.35 | the sun-like source; **the only shadow caster** |
| fill (directional) | `#dfe9f5` | 1.05 | cool fill from the opposite side; kills pure-black shadows |
| wash left / right | `#fffaf3` | 0.50 each | separates the side walls from the floor |
| hemisphere | sky `#ffffff` / ground `#e6e3dd` | 1.05 | ambient, so no face is fully flat |

Shadow discipline:

- **One shadow map.** Two would double the per-frame shadow pass for a room whose
  shadows are all cast by the same overhead source.
- **A moving frustum.** A single 2048² map cannot cover 22 m at 2 cm/texel, so the
  key light's shadow camera is re-fitted to the zone the customer is looking at
  (`room.ts`, `focusShadow`). The lights do not swing as you walk; only the frustum
  slides. This is the single most important trick in the scene, and it is why a
  department view has crisp contact shadows while the overview is softer.
- `PCFSoftShadowMap`, `bias -0.0012`, `normalBias 0.02`, `radius 3`. Biases are
  fixed constants: retuning one to fix an artefact in one zone will re-introduce
  peter-panning in another.
- **Nothing dynamic casts a shadow.** No light moves, no object animates, so the
  shadow map is stable frame to frame.

Value relationships (the thing that actually reads as "premium"):

| Surface | Target relative value | Enforced |
|---|---|---|
| floor | 0.86 – 0.92 | floor material |
| walls | 0.94 – 0.98 | wall material |
| ceiling | brightest plane in frame | own material, emissive 0.6 |
| fixtures | 0.80 – 0.88, with a shadow line | plinth + recess (§2.2) |
| products | dark reading against white | bezel/screen materials |

Tone mapping is **linear** (`renderer` default, no `toneMapping` set). A filmic curve
would crush the whites that the Society identity depends on. This is a deliberate
choice, and it is why every colour above is authored slightly dimmer than a
photographic reference would suggest.

---

## 6. Scale

**1 unit = 1 metre.** Not a convention to be approximated: the camera's near plane
(0.05), the eye heights (1.58–1.66), the door (2.3 clear) and the room (22 × 14 ×
3.6) are all in metres, and every one of them would be wrong if a model disagreed.

| Reference | Dimension | Where it is checked |
|---|---|---|
| counter surface | 0.90 m island / 0.92 m counter | `fixtures.ts` `buildIsland`, `buildCounter` |
| desk surface | 0.76 m | `buildDesk` |
| screen top of a standing POS | 0.40 m | `posTerminal` builder |
| laptop, open | 0.35 m wide | `laptop` |
| router | 0.23 m | `router` |
| SIM-sized objects | 0.032 m | `memoryCard` |
| display panel (fixture) | 0.91 × 0.55 m | `wallPanel` |

### The one permitted exception

`Placement.scale` enlarges a model on a **display panel** only, and only where a
true-to-size object is illegible from the zone's viewing distance — a 22 cm router on
a 4.6 m panel seen from 4 m away. Seven placements use it: router 1.9, switch 1.75,
access point 2.1, ethernet 1.8, flash drive 1.7, memory card 1.7, chargers 1.6.

This is **display enlargement on a display board, not a dimension claim**, and it is
allowed only because of three safeguards:

1. it is a property of the *placement*, never of the model (so inspection can and
   does show the real proportions);
2. no specification, dimension or capacity is ever printed in 3D;
3. the standard for the board is a retail specimen tray, where enlargement is a
   normal presentation device a customer already understands.

**Never** apply `scale` to a device on a counter or a desk, where the object's size
relative to a human hand is part of reading what it is.

---

## 7. File size and loading

| Artifact | Measured | Ceiling |
|---|---|---|
| `showroom.js` (whole engine + all 44 records) | 616,332 B raw / **159.3 kB gzip** | 180 kB gzip |
| `showroom.css` | 6,600 B / **1.8 kB gzip** | 4 kB gzip |
| Main `dist/index.html` (unaffected by the showroom) | 2,309.5 kB / 568.5 kB gzip | unchanged |
| No showroom network request beyond those two files | **0** | 0 |
| GPU memory, overview (6 zones resident) | 1,057 KB | 4 MB |
| GPU memory, department (2 zones resident) | ~400–900 KB | 4 MB |
| Resident zones, any view | **2** (6 in the overview) | 2 / 6 |

Two points of discipline:

1. **The 44 records are free.** All products are built from primitives inside the one
   chunk; there is no per-product download, so a department costs **0 additional
   bytes**. That is why the loading requirement is met by zone *construction* rather
   than by network prefetch: the expensive resource is GPU residency, not bandwidth.
2. **The ordinary site pays nothing.** The showroom is a separate Vite project
   emitting its own two files; the main page's 568.5 kB gzip is unchanged, and a
   visitor who never opens the showroom never fetches it. This is the whole point of
   ADR-001's separate-lazy-app decision, and it must not regress — a showroom import
   reaching into `src/` would put Three.js back on every page.

---

## 8. Naming

| Thing | Rule | Example |
|---|---|---|
| Model builder | `camelCase` noun for the **kind**, not the product | `posTerminal`, not `bizPosTerminalA` |
| Model name (catalogue) | the builder's key, as a string literal | `model: 'posTerminal'` |
| Department id | lowercase, matches the API category id | `pos`, `networking` |
| Catalogue record id | the API's `publicId`, verbatim, never re-cased | `biz-pos-terminal` |
| CSS class | `showroom-` prefix on hosts, bare names for internals | `#showroom-root`, `.dept`, `.product-chip` |
| DOM id | `showroom-` prefix, always | `#showroom-departments` |
| Palette key | one of the eight, lowercase | `soft` |

Two naming rules that matter more than they look:

- **A builder is named for what it is, not for the record that uses it.** Six service
  records share `serviceStation` and five software records share `softwareBox`.
  Naming a builder after a product is how a "kind" library decays into 44 copies.
- **`publicId` is the only identifier that crosses the API boundary.** It is the
  correlation key for a selection, and it is never derived, hashed or slugged.

---

## 9. Licensing and provenance

**Every asset in the showroom is original to this repository.** There are no
downloaded models, no purchased packs, no scraped glTF, and no third-party textures.

| Asset | Provenance | Licence status |
|---|---|---|
| 32 product models | written in `showroom/src/models.ts` | © CodeRx Society, original work |
| fixtures (counter, desk, shelf, panel, station, island) | `fixtures.ts`, original | © CodeRx Society |
| room shell, portal, coves | `room.ts`, original | © CodeRx Society |
| materials | eight `MeshStandardMaterial` declarations, original | © CodeRx Society |
| textures | **none exist** | n/a |
| engine | `three@0.187.0` | MIT, `node_modules/three/LICENSE` |
| type definitions | `@types/three@0.187.0` | MIT, build-time only |

Rules for any future asset:

1. **Original, or explicitly approved in writing.** A permissive licence (CC0, MIT,
   CC-BY) is *not* approval on its own; it is a precondition for asking for one.
   CC-BY additionally requires an attribution surface in the showroom, which the
   restrained UI does not currently have.
2. **No asset may be sourced from TALUS.** The reference governs interaction and
   visual language; it is not an asset licence, and copying its models or branding is
   excluded by the brief.
3. **No asset may carry a third party's trademark** — no device logos, no brand
   wordmarks on casings, no badge colours. An invented brand on a model is a
   fabricated specification (§6).
4. **Provenance is recorded in this table before the asset is merged**, with the
   source, the licence and the date. An asset whose provenance is not in this table
   does not ship.
5. **Assets must not encode business data.** No price, stock count, spec, warranty or
   compatibility string may live in geometry, a material or a name. The catalogue API
   stays authoritative for all of it, and the 3D is a view of the *catalogue*, not a
   copy of it.

---

## 10. Representational items

Three catalogue categories are **not physical products** and must never be presented
as equipment:

| Category | Model used | Why | Marked how |
|---|---|---|---|
| software (5 records) | `softwareBox` | a licence is not an object | `representational: true` |
| services (6 records) | `serviceStation` | an information station, in the store's own furniture vocabulary | `representational: true` + the line "This is a service, not equipment" |
| consumables: paper, thermal rolls, ink | `paperReam`, `thermalRolls`, `inkCartridge` | these *are* physical, but the pack shown is a generic representation of a verified consumable, not a specific SKU | `representational: true` |

The marking is deliberately **redundant**, because a single cue fails someone: a
dashed chip border in the control, a note in the HUD, and a different fixture. It is
also the reason `services` renders a station and not a row of boxes.
`showroom-departments.mjs` asserts the note is present in the services zone — a
regression that turned a service into a fake product would fail the suite.

---

## 11. Review checklist

Before an asset is merged:

- [ ] Triangles and draws inside §2.1, measured, not estimated
- [ ] Proportions in metres against a real device; origin at footprint centre, `y = 0`
- [ ] Materials from the eight-key palette only; metalness ≤ 0.1 or ≥ 0.8
- [ ] No new texture; if unavoidable, §4 respected and `metrics().textures` updated
- [ ] Casts and receives shadow; nothing dynamic added
- [ ] Named for its kind; `publicId` never touched
- [ ] Provenance row added to §9
- [ ] If it is not a physical product: `representational: true` and the UI says so
- [ ] The product's base is on a surface the fixture declares (`FixtureSurface`), and
      its centre is over that surface's extent — the `support()` probe asserts both
- [ ] It is inside the frame at its department's authored viewpoint (the `framing()` probe)
- [ ] `npm run build:showroom`, then all three suites: departments, progressive, visual

---

## 12. Open items

### The two probes

Both are read-only and reachable as `window.__showroomProbe`; neither changes rendering
and neither is a source of truth for any catalogue fact.

| Probe | Answers | Why a DOM assertion cannot |
|---|---|---|
| `framing(department)` | where each product lands in normalised device coordinates, the share of the viewport its bounding box covers, and which products fall outside | A department can render its chips correctly while its camera shows a counter corner and three empty walls |
| `support(department)` | each product's base height against the fixture's *declared* surfaces, plus whether its centre is over that surface | A product at the right height but half a metre in front of its counter is invisible to any height check — this is the bug the probes actually found |

**Recorded failure, so it is not repeated:** the first version of `support()` cast a
downward contact ray and reported *every* product as floating. The ray started on the
counter's top face — inside the slab — and single-sided materials do not intersect a ray
from inside. Two earlier attempts also failed: a single `surfaceY` flagged second-shelf
items, and container-level world matrices went stale without a render. Fixtures now
declare their own surfaces, which removes the inference entirely.

| Item | Status |
|---|---|
| TALUS written specification | **absent from this workspace** — §3 and §5 materials/proportions cannot be verified against it |
| Photographic product imagery for records with no approved model | not needed today (44/44 covered), but the fallback path is specified in §1 and not yet exercised by a test |
| Real-device performance | every figure here is from SwiftShader software rasterisation; the draw-call ceilings are set conservatively because of that, not because a device was measured |
| KTX2 loader | not implemented — there is no texture to load. Adding one before it is needed would ship dead weight into the 157 kB chunk |
