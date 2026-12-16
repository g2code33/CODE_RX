# Business homepage visual evidence

Captured from the local production build with the five supplied public PHANTOM JSON responses intercepted as a deterministic fixture. The visual-check script records the exact viewport dimensions, scene bounds, overflow state, and reduced-motion check.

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

The supplied inventory confirms two published product photo records and one published 3D model, but the attachments contain only JSON metadata and relative media URLs—not the photo or GLB bytes. The isolated local screenshot harness returns a media-fetch failure for those image routes, so these captures show the page's intentional failure fallback rather than the live product photography. They verify rendered layout and responsive behavior; they are **not** photographic sign-off. The homepage itself continues to request the published PHANTOM media URLs at runtime, and does not substitute stock or generated imagery.

## Bundle warning investigation

The production build still emits Vite's >500 kB chunk warning. The site build deliberately uses `vite-plugin-singlefile`, so the application ships as one self-contained `dist/index.html` rather than independently cached homepage chunks. This build measured about 2.37 MB raw / 582.45 kB gzip; the measured delivered HTML is below the audit's 2.4 MB raw envelope. The separate showroom build is not eagerly loaded by the homepage: it remains a separate project and route, and its largest chunk is about 588 kB raw / 146 kB gzip. No Three.js/WebGL payload is present in the homepage bundle. Splitting the homepage into separate deployable files would conflict with the current self-contained artifact constraint and was not attempted in this focused redesign. The warning remains a known performance follow-up, not a resolved issue.

See `visual-check.json` for per-viewport measurements and `scripts/business-home-visual-check.mjs` for the repeatable capture process.