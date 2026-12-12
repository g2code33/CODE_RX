# CodeRx 3D Showroom — prototype report

**Status** Prototype complete and tested. **Not pushed, tagged, released or deployed.**
**Branch** `arena/fb22fdab-code-rx` · **Date** 2026-11-17
**Route** `/business/showroom` · **Engine chunk** `/showroom/showroom.js`

Screenshots are in `docs/business-solutions/showroom-shots/` — captured from
real Chromium running the real build, not mockups:

| File | What it shows |
|---|---|
| `room.png` | The room, from the natural camera position |
| `inspect-pos-terminal.png` | The till in inspection; printer and scanner secondary |
| `inspect-receipt-printer.png` | A second product selected after returning |
| `room-portrait.png` | A 480 × 720 portrait frame — whole counter still in view |
| `inside-site.png` | The showroom mounted inside the real Business Solutions site |
| `fallback-no-webgl.png` | WebGL denied — the catalogue, in place of a dead canvas |

---

## 1. What was built

One premium white technology showroom, rendered live in WebGL, entered from the
existing Business Solutions site.

| Requirement | Built as |
|---|---|
| Realistic floor | 7 × 5.5 m plane, warm light grey, receives contact shadows |
| White architectural walls | Three walls + ceiling; off-white, lit by key/fill/wash |
| Room depth | 5.5 m deep, 3 m high; camera at 3.4 m gives a real foreground/background |
| Lighting and shadows | Key (2048² shadow map), fill, bounce, hemisphere, wall wash, emissive strip |
| Display counter | 3.2 m timber body, pale stone top, recessed kick strip |
| Wall-mounted display | 1.16 m panel behind the counter |
| Desktop computer | Tower, monitor, keyboard, mouse on a side desk |
| POS terminal | Base, neck, tilted head, screen, card slot |
| Receipt printer | Body, lid, paper slot, curved paper slip |
| Barcode scanner | Cradle, handle, head, scan window |

Every object is built from three.js primitives in `showroom/src/props.ts`. There
are **no downloaded meshes, no purchased asset packs and no third-party licence**
— the provenance of every model is that file. The trade-off is stated plainly in
§8: these are simplified industrial forms, not photogrammetric scans.

### Navigation and interaction

| Requirement | Behaviour |
|---|---|
| Enter the showroom | `/business/showroom` renders a shell, then fetches the engine |
| Natural camera position | Eye height 1.42 m, 3.4 m back, aimed slightly below the products |
| Rotate within limits | Azimuth ±0.62 rad, elevation −0.18…+0.42, dolly −0.55…+0.65 m |
| Select a product | Click the object, or its chip; raycast walks up to the fixture root |
| Close inspection | 700 ms pitch-down transition, object clear of the bottom chrome |
| Return to the room | "Back to the room", `Escape`, or re-selecting the same product |
| Select another | Any other chip or object; the previous focus is released |

**Focus is graded, not a swap.** The selected object stays at full opacity,
full emissive and keeps its shadow. Everything else drops to 0.2 opacity with
the emissive lift removed, over a 220 ms ramp, and stays in the room. The
wall display is hidden *only* while something on the counter is the subject,
and restored on return.

### Chrome

- Bottom-centred rounded department navigation, dark active pill.
- Small persistent selection indicator, top right, with a dot that fills when
  something is selected.
- Product chips — the accessibility backbone: every product is a real button,
  reachable by keyboard, and the 3D room is decoration over them.

The department pill has one live entry and three honestly disabled ones. The
prototype is one room; inventing departments that do nothing would be the
placeholder problem this project has already been through twice.

---

## 2. Bundle isolation — measured, not claimed

**The main page is unchanged.** `dist/index.html` contains **zero** occurrences
of `WebGLRenderer` and **zero** external `<script src>` tags.

| Artifact | Raw | gzip |
|---|---|---|
| `index.html` (main site) | 2,309,072 B | **564,343 B** |
| `showroom.js` (engine) | 582,710 B | **148,505 B** |
| `showroom.css` | 4,517 B | 1,474 B |

Against the pre-showroom baseline of 562,297 B gzip, the main page grew by
**2,046 B (+0.36 %)**. That is the route entry, the loader and the fallback text
— not the engine. For scale, the engine *in* the main bundle would have added
132,341 B (+24 %).

Verified by test, not by inspection: `showroom-site-check.mjs` records every
network request on the home page and asserts the engine is never among them.

**Build order matters and is now handled:** the site build owns `dist/` and
clears it, so `npm run build` runs `build:site` then `build:showroom`, and the
showroom's config sets `emptyOutDir: false` so it can write into a directory it
does not own. Building in the other order silently deleted the chunk.

---

## 3. Technical requirements

| Requirement | How it is met | Test |
|---|---|---|
| Load the engine lazily | Separate build target; a single `import()` in the loader, nowhere else | main page never requests it |
| Keep the site lightweight | See §2 | engine absent from `index.html` |
| Dispose correctly | Scene traversal disposes geometries, materials, textures; then renderer, then forced context loss | heap 8.4 MB → 3.2 MB; context reports lost |
| No duplicate loops | One `requestAnimationFrame` chain owned by `Stage`; `start()` is idempotent; `dispose()` cancels | one canvas, one root |
| Resize and DPR | `ResizeObserver` + `resize` + `orientationchange` + a `matchMedia` DPR watcher; ratio capped 1.75 narrow / 2 wide | buffer follows element; cap asserted |
| Reduced motion | Transitions become 0 ms; chrome transitions suppressed; selection still works | asserted under emulated `prefers-reduced-motion` |
| WebGL failure | Probe at the gate, `webglcontextlost` handler, try/catch around construction | three separate refusal paths tested |
| Non-3D fallback | The real catalogue renders in place of the room | asserted with WebGL denied |
| Exit cleanly | `dispose()` on unmount; stylesheet released; canvas removed | asserted after clicking "Catalogue" |

---

## 4. Performance — what was measured, and what was not

### Measured

| Metric | Value | Notes |
|---|---|---|
| Engine download | **148,505 B gzip** | the number that matters |
| First shader frame | 115–645 ms | software rasteriser; real hardware will be faster |
| Draw calls | 74 (balanced) → 40 (minimal) | from `renderer.info` |
| Triangles | 11,254 | from `renderer.info` |
| GPU-resident buffers | **497 KB** | summed from real geometry and texture data |
| JS heap while running | 8.4 MB | CDP `Performance.getMetrics` |
| JS heap after dispose | 3.2 MB | **5.2 MB released** |

### Adaptive quality

Frame time is dominated by fill rate, so the showroom measures itself and steps
down a four-rung ladder (`high → balanced → low → minimal`): pixel-ratio cap,
shadow-map size, shadows on/off. It ignores the first 1.2 s (shader compile and
texture upload), then needs 700 ms of sustained shortfall before moving. It never
steps back **up** within a session — oscillating between quality levels is more
distracting than a slightly soft image.

Under the software rasteriser it drove itself to `minimal` (40 calls, shadows
off) without intervention, which is the behaviour working as designed.

### NOT measured — and this is the important section

**There is no GPU in this environment.** Chromium falls back to SwiftShader, a
software rasteriser. The absolute frame rates below are therefore **not**
representative and must not be quoted as expected performance:

| Configuration | Software-rasteriser frame time | Real-hardware expectation |
|---|---|---|
| 390 × 700 | 57.6 ms (17.4 fps) | not measured |
| 768 × 900 | 120 ms (8.3 fps) | not measured |
| 1280 × 720 | 175 ms (5.7 fps) | not measured |

What these numbers *are* good for is **relative cost**, which is the decision
that had to be made now: frame time scales almost linearly with pixel area
(5.7 fps at 1280×720 vs 17.4 fps at 390×700 — a 5.4× area ratio) and barely
moves with DPR *setting* once the buffer is capped. That is exactly what a
fill-rate-bound scene looks like, and it is why the ladder caps pixel ratio
first and shadow resolution second.

**Desktop, mobile and integrated-graphics performance were not measured.** I do
not have those devices. Every figure above that looks like a frame rate came
from a software rasteriser and is labelled as such. Verifying the ≥30 fps
integrated-graphics target requires running `scripts/showroom-perf.mjs` on real
hardware.

---

## 5. Bugs found and fixed during the build

Each of these was found by testing, and each would have shipped:

1. **The stylesheet was never loaded on the site.** Vite emits the CSS `<link>`
   only into its *own* HTML entry. The chunk loaded, the room rendered, and the
   chrome was completely unstyled — chips with no appearance, host page text
   visible through the overlay. Fixed by having the chunk inject its own `<link>`
   from a `?url` import, refcounted and released on dispose.

2. **Refusal was overridden by success.** The engine boots synchronously on
   import, so its `showroom:refused` event fired *before* the loader's promise
   resolved — and the loader then unconditionally set `ready`. The customer got a
   dead canvas with an error message floating over it. Fixed by reading the
   engine's own state instead of assuming.

3. **`devicePixelRatio` changes were ignored.** Resizing tracked the element, but
   a DPR change (window dragged to another monitor, browser zoomed) fires no
   resize event. Added a re-arming `matchMedia` watcher.

4. **Inspection framing put products behind the chrome.** The first pass centred
   the object, which placed it directly behind the product chips. Two wrong
   fixes were tried (lift the aim point; widen the lens) before the right one:
   pitch the camera down from above.

5. **The room was framed as a distant wall.** A 9 × 6 m hall at 4.3 m made a real
   counter read as scenery and the products as toys.

6. **Portrait phones lost the counter.** A vertical FOV is only correct for
   landscape; on a 9:19 frame the horizontal FOV collapses. Fixed with a
   horizontal-FOV lock plus a pull-back on narrow frames.

7. **A dimmed neighbour still competed** at 0.34 opacity against a white room.

Two of my own tests were also wrong and produced false failures — a `readPixels`
"blank canvas" check that ran after the buffer was presented, and a screenshot
taken inside the boot splash's 400 ms fade. Both were corrected rather than
worked around, and the fade is now asserted instead of raced.

---

## 6. Data honesty

- Every `publicId` in `showroom/src/manifest.ts` is a real seeded record from
  `functions/lib/business/seed.ts`. Nothing was invented.
- **No price, specification, warranty, stock or compatibility claim appears
  anywhere in the prototype**, because the catalogue has none to display yet
  (0/45 products carry a price, spec or photo).
- The display names are the catalogue's own names, held in the chunk only
  because the engine has no API client. The next pass should read them from
  `/api/business/products` — the 3D layer must never become the source of truth.
- The wall display reuses the till's record for narration. That is a prototype
  shortcut, marked as one in the manifest, not a claim that a display is a till.

---

## 7. Tests

| Suite | Result |
|---|---|
| `scripts/showroom-visual.mjs` — the room, interactions, refusal, dispose | **31 / 31** |
| `scripts/showroom-site-check.mjs` — route, lazy load, fallback, exit | **15 / 15** |
| `scripts/showroom-perf.mjs` — frame cost, memory, dispose | runs; numbers above |

Regressions, all green and all at their previous counts:

`client-portal` 1622 · `client-portal-ui` 698 · `cgm` 1186 · `cgm-ui` 552 ·
`founders` 97 · `founders-ui` 115 · `sampling` 157 · `sampling-ui` 111 ·
`login-schema` 16 · `schema-resilience` 20 · `login-journey` 133 ·
`admin-login` 14 · `centre-dom` 29 · `public-audit` 33 · `security-audit` 66 ·
`module-check` 77 · `ops-check` 76 · `console-door` 8 · `business-finance-tests` 216 ·
`business-module-tests` 72 · `business-ops-tests` 132.

`business-finance-check` reports 28/30 with the same two failures with and
without these changes — a fixture-ordering dependency in the harness, confirmed
by stashing the work and re-running, not caused by the showroom.

Running the visual suites needs a WebGL-capable Chromium; this environment has
no GPU, so they run against SwiftShader:

```
LD_LIBRARY_PATH=/tmp/crlibs/lib NODE_PATH=/tmp/pptr/node_modules node scripts/showroom-visual.mjs
```

---

## 8. Limitations — stated plainly

1. **No GPU here.** Every frame-rate number is software-rasterised. Desktop,
   mobile and integrated-graphics targets are **unverified**.
2. **Geometry is primitive-built, not scanned.** The products are recognisable
   simplified forms. They are not photoreal and would not survive a close
   inspection at 4K. Closing that gap means authored GLB models — and the media
   validator currently rejects `.glb`, so that is a decision, not a task.
3. **No textures.** Materials are flat colour + roughness/metalness. The room
   reads clean and premium, but there is no surface detail — no grain, no
   brushed metal, no printed labels.
4. **Five products, one department.** Deliberately. No other department is built
   and no other record is placed.
5. **The product names are duplicated** between the chunk's label table and the
   API. They must converge on the API.
6. **No compatibility display.** The six real compatibility rules are not yet
   surfaced in the room. That is the setup area's job and it is not built.
7. **The department pill is inert** apart from Showroom, with the other three
   clearly disabled.
8. **No 3D asset pipeline.** Nothing streams models or compressed textures,
   because there are no models. The ADR's asset pipeline is still a design.
9. **`prefers-reduced-motion` disables camera travel but not the room's own
   lighting**, which is static anyway. If ambient motion is added later it must
   be gated here too.

---

## 9. What is needed from you

1. **Look at it.** The screenshots are in `/tmp/showroom-shots/`; the honest way
   to judge this is on your own hardware, where the frame rate will also be real.
2. **Approve or redirect the visual direction.** The white room, the timber
   counter and the restrained chrome are my reading of the brief. The TALUS
   specification is still not in this workspace, so fixture design and camera
   framing are inferences, not transcriptions.
3. **Decide the model question.** Primitive geometry proves the architecture;
   it does not prove a product showroom. Authored GLB models need a storage
   decision and a validator change.
4. **Decide about photography.** 0/45 products have an approved image, which
   blocks the catalogue and the showroom equally.

**Nothing has been pushed, tagged, released or deployed. `dist/` is gitignored,
so the built artifacts exist locally only.**
