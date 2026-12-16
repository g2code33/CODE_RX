# Milestone 4 focused fixes — test report

**Branch:** `arena/1bd5497f-code-rx`
**Scope:** Business quotation hash routing, tablet hero spacing, and the mobile selection trigger. No merge, deployment, tag, or release was performed.

## Source changes

- `src/App.tsx` — authenticated-admin route resolution now considers quotation anchors only in the Business quotation pathname context, both on session restoration and hash changes. Explicit Console hash precedence is retained. The Society public-hash set was not changed.
- `src/lib/business/routes.ts` — added and exported `isBusinessQuotationAnchor(pathname, hash)`, a focused path-and-anchor predicate used by the host app.
- `src/index.css` — at 681–1199px reserves room above the hero caption/rail, tightens the stage panel at 681–740px, and improves tablet label sizes. At ≤680px moves the fixed selection trigger into the sticky header’s available space, with safe-area offsets and a 44px minimum touch height.
- `scripts/business-milestone4-browser.mjs` — focused pure-policy and Puppeteer browser regression coverage; no dependency was added.

## Test results

- `npm run typecheck` — passed.
- `npm run build` — passed, including the separate showroom build. Vite reports the existing single-file bundle-size warning (>500 kB); it is non-fatal.
- `node scripts/business-selection-tests.mjs` — **112 passed, 0 failed**.
- `node scripts/business-quotation-tests.mjs` — **202 passed, 0 failed**.
- `node scripts/business-module-tests.mjs` — **72 passed, 0 failed**.
- `LD_LIBRARY_PATH=/tmp/al2023/lib BUSINESS_BASE=http://127.0.0.1:4173 node scripts/business-milestone4-browser.mjs` — **56 passed, 0 failed**. This includes real-browser route/anchor behavior, viewport geometry, touch-target and clickability checks, and the four screenshots below.

No pre-existing failure was observed in the targeted tests above. A repository-wide test sweep was not run.

## Routing behavior observed in Chromium

Quotation navigation was tested at 390×844 for both a guest and a PHANTOM-admin browser session:

| Session | `/business/quotations#request` | `/business/quotations#track` | Hash navigation |
|---|---|---|---|
| Guest | Direct entry and refresh rendered the quotation form | Direct entry and refresh rendered the tracking section | Switching request ↔ track retained the Business quotation page and rendered each destination |
| Authenticated admin | Direct entry and refresh rendered the quotation form, not Admin Core | Direct entry and refresh rendered the tracking section, not Admin Core | Switching request ↔ track retained the Business quotation page |

At those route-test dimensions, measured destination-section top offsets were 56–139px after browser scrolling. The quotation page already has a sticky-header scroll margin. The suite also checked that the Business-only predicate returns false for Society paths, other Business pages, nested quotation routes, and explicit `#admin`, `#phantom`, `#builder`, and `#vault` hashes. All four explicit Console hashes rendered their expected Console views in the authenticated-admin browser.

The browser test used an isolated local PHANTOM identity response; it did not use real admin credentials, submit a quotation, or write backend data.

## Responsive measurements

### Tablet — 768×1024

- Stage: **x=366.4, y=216.2, 369.6×327.1px**.
- No-photo/empty visual panel: **x=396.8, y=243.2, 308.8×123.5px**.
- Caption: **x=383.4, y=372.5, 335.6×97.8px**.
- Selector rail: **x=379.4, y=487.1, 343.6×43.2px**.
- Panel-to-caption overlap: **0px** (5.8px gap). Caption-to-rail overlap: **0px** (16.8px gap).
- Measured typography: caption title **16px**, stage label **12px**, selector label **11.52px**.
- Intermediate widths **681, 700, 820, 900, 901, 960, 1024, 1100, and 1199px** also had no measured panel/caption or caption/rail intersection.

### Phones — fixed selection trigger

The trigger remained operable, displayed the seeded one-item count, cleared the hero stage and navigation controls, and opened the selection panel on a real click at 390px.

- **390×844:** trigger **x=245.6, y=4, 76.4×48.4px**; sticky nav **390×57px**; menu **x=334, y=8, 40×40px**; hero stage **x=16, y=594.3, 358×365.3px**.
- **360×800:** trigger **x=215.6, y=4, 76.4×48.4px**; sticky nav **360×57px**; menu **x=304, y=8, 40×40px**; hero stage **x=16, y=588.4, 328×334.7px**.
- Both widths had no horizontal document overflow. The trigger’s CSS retains top/right safe-area offsets; automated Chromium does not emulate a physical device notch.

## Screenshots

- [Desktop — 1440×1000](desktop.png)
- [Tablet — 768×1024](tablet-768.png)
- [Phone — 390×844](phone-390.png)
- [Phone — 360×800](phone-360.png)
- Machine-readable browser results: [browser-results.json](browser-results.json)

The screenshots are local Chromium captures. A valid one-item local draft was seeded only in the isolated test browser so the persistent count badge was visible.

## Limitations

- Authenticated-admin behavior was verified with a local mocked identity, not a live account or production auth service.
- The browser harness exercised local preview and local test/browser state; it did not exercise a real quotation submission or backend mutation.
- No physical iOS/Android device or notch/safe-area hardware was available; safe-area behavior is supported by CSS and the declared `viewport-fit=cover` viewport setting, but hardware-specific insets were not reproduced.
- The repository-wide test suite was not run. The only build warning observed was the non-fatal single-file bundle-size warning noted above.
