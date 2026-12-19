# Business homepage visual evidence

Fresh captures from this branch's local production build, with the user-supplied PHANTOM JSON snapshots intercepted as a deterministic fixture. These are layout/data-binding captures, not a fetch from the live PHANTOM origin. The visual-check script records exact viewport dimensions, scene bounds, overflow state, media failure count, keyboard focus, and reduced-motion behavior. It also checks a PHANTOM-backed featured Touch POS Terminal, its two photo-selection controls, product/quotation routes, and model-aware showroom link.

## Full-page captures

- `homepage-360x800-full.png`
- `homepage-390x844-full.png`
- `homepage-430x932-full.png`
- `homepage-768x1024-full.png`
- `homepage-1024x768-full.png`
- `homepage-1440x1000-full.png`
- `homepage-1920x1080-full.png`

## Scene captures

Individual desktop, tablet, and mobile captures for all six scenes are named `scene-{desktop|tablet|mobile}-{scene-id}.png`.

## Media limitation

The user-supplied inventory snapshot lists two published Touch POS Terminal photo records and one published 3D model, but the attachments contain JSON metadata and relative media URLs—not the photo or GLB bytes. The snapshot was not freshly fetched from the live PHANTOM origin in this session. The isolated local screenshot harness deliberately returns a media-fetch failure for the photo routes, so these captures show designed fallback states rather than the published product photography; they are **not** photographic or model-loading sign-off. The homepage requests the published PHANTOM media URLs at runtime and does not substitute stock or generated imagery. A live-origin media fetch and product-model request remain necessary for final sign-off.

## Bundle warning investigation

The production build still emits Vite's >500 kB chunk warning. The site build deliberately uses `vite-plugin-singlefile`, so the application ships as one self-contained `dist/index.html` rather than independently cached homepage chunks. The expanded Business experience (including Discover, PHANTOM-managed advertising/media, and the enquiry journey) measures 2,454,044 bytes raw / 600.43 kB gzip in the current locked production build. The public audit uses an explicit 2.5 MB raw ceiling; the chunk warning remains a performance follow-up. The separate showroom build is not eagerly loaded by the homepage: it remains a separate project and route, and its largest chunk is about 588 kB raw / 146 kB gzip. No Three.js/WebGL payload is present in the homepage bundle. Splitting the homepage into separate deployable files would conflict with the current self-contained artifact constraint and was not attempted in this focused redesign. The warning remains a known performance follow-up, not a resolved issue.

See `visual-check.json` for per-viewport measurements and `scripts/business-home-visual-check.mjs` for the repeatable capture process.