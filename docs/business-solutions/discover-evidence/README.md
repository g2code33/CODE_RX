# Discover page browser evidence

These are actual Chromium screenshots from the local app preview, not design mockups. The repeatable capture and assertions are in `scripts/business-discover-check.mjs`; per-viewport image load, white canvas, overflow, navigation, floating action and browser error data is in `visual-check.json`. A keyboard pass confirmed the setup action is reachable with a visible focus ring, all Discover images have alt attributes, and scene links have accessible names. The fixed action is also hit-tested against footer text and links at every viewport; the footer reserves enough bottom space so the action does not obscure them.

## Full-page captures

- `discover-1920x1080-full.png`
- `discover-1440x1000-full.png`
- `discover-1024x768-full.png`
- `discover-768x1024-full.png`
- `discover-430x932-full.png`
- `discover-390x844-full.png`
- `discover-360x800-full.png`

Each viewport also has selected full-scene captures for Businesses, Solutions and Services, named `scene-{destination}-{width}x{height}.png` (21 captures total).

## Visual asset provenance

The nine default JPGs in `public/discover-*.jpg` are original generated concept artwork, not customer photos or evidence of CodeRx deployments. All nine image slots can be replaced in PHANTOM's existing Website Builder through its **Discover images** view; published Site Content media overrides the local fallback at runtime. Image loading was verified in Chromium at all seven viewport sizes.

## PHANTOM content-management finding

See `docs/business-solutions/discover-content-contract.md`. PHANTOM's Business API has no Discover destination collection or authoring/publish workflow. Existing general Site Content / Website Builder `customBlocks` provide text, one image and one link but do not cover independent destination publication or multi-image galleries, and are not wired as a Business Discover collection. The page therefore uses a reusable local destination contract, without modifying PHANTOM administration or fabricating an endpoint.
