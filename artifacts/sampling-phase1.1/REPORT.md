# CODE Rx — Sampling Phase 1.1

## Delivered

- Centralized Sampling link-origin selection. Configured public `SITE_URL` now wins over client-supplied origin headers; only public HTTPS request origins are eligible as a fallback. Loopback, private IP literals, and local/internal hostnames are refused. Create, refresh/redisplay, lifecycle bundle, regenerate, and restore flows all use the same resolver.
- Extended origin/lifecycle coverage and added an isolated browser-context proof. The browser journey used `https://coderxsociety.pages.dev` as the public page origin while mapping API calls to the local preview; three teams opened separate sessions, and the links did not use the local preview address.
- Improved the link desk with private-link guidance, accessible names for icon-only destructive/rotation actions, mobile wrapping, and a visible keyboard focus treatment. Tightened spacing on the team play screen at phone widths without changing game behavior.
- Redacted the four complete team-link URLs in `docs/sampling-phase-1/03-team-links.png`, replacing them with nonfunctional safety labels. The other eight ordered screenshots were reviewed and retained; no complete usable bearer credential remains visible in the nine-image sequence.
- Captured an actual Sampling home view, a redacted organizer link-desk view, and the team screen at all requested phone sizes plus desktop.

## Verification

| Check | Result |
|---|---:|
| Sampling backend (`node --experimental-sqlite scripts/sampling-tests.mjs`) | **167 passed, 0 failed** |
| Sampling UI (`node scripts/sampling-ui-tests.mjs`) | **115 passed, 0 failed** |
| Sampling browser journey (`scripts/sampling-browser-check.mjs`) | **48 passed, 0 failed** |
| Class & Groups backend (`node --experimental-sqlite scripts/cgm-tests.mjs`) | **1,186 passed, 0 failed** |
| Class & Groups UI (`node scripts/cgm-ui-tests.mjs`) | **552 passed, 0 failed** |
| `npm run typecheck` | **Passed** |
| `npm run build` (site + showroom) | **Passed** |
| `git diff --check` | **Passed** |

The production build emitted the existing non-fatal Vite warning for a minified chunk over 500 kB. The Class & Groups backend run also printed non-fatal fixture/email warnings; it exited successfully.

### Class & Groups browser-suite limitation

The broader `scripts/cgm-browser-check.mjs` was attempted against an isolated local D1 fixture, not production data. It reached the passkey/link journeys, then the local Wrangler worker returned a 500 for published site content, emitted four follow-on link-state assertion failures, and exited with `ECONNREFUSED` before printing a suite summary. Therefore this browser suite is **incomplete and not counted as passed**. Sampling's own browser suite completed successfully.

## Screenshot files

- `sampling-home.png` — actual Sampling home, **1440×1000**.
- `link-desk-desktop-redacted.png` — organizer link desk, **1440×1000**; URLs replaced in the capture with a synthetic `[redacted]` marker.
- `team-mobile-360x800.png`, `team-mobile-390x844.png`, `team-mobile-430x932.png` — team waiting screen at the requested sizes.
- `team-desktop-1440x1000.png` — team play screen, desktop.

Browser viewport checks found no horizontal overflow at **360×800**, **390×844**, or **430×932**. Organizer link-desk action rows were also checked at those widths; all three rows and their controls stayed within the viewport.

All screenshot fixtures used temporary local D1 state. No existing database records or team credentials were changed. No merge, deployment, tag, or release was performed.