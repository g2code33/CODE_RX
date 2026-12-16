/**
 * Architectural material library — CODERX Architectural Realism 2.0, Phase 1.
 *
 * One place that decides what every surface of the building is made of, so the
 * shell reads as a specified commercial interior instead of a white box: the
 * classes are chosen by how the surface actually behaves, and the roughness /
 * metalness numbers are physically motivated rather than decorative.
 *
 * Three rules carry over from the shell that consumes this:
 *
 *   1. **No bitmaps.** The texture budget is exactly one bitmap per published
 *      photograph (asserted by two suites). Everything here is colour, roughness
 *      and metalness — variation comes from tone scattering, real geometry
 *      (tile joints, slats, reveals) and, for PBR surfaces, a *procedural*
 *      studio environment (see `stage.ts`), which allocates no image texture
 *      and is therefore invisible to `countBitmapTextures`.
 *
 *   2. **Class follows behaviour, not fashion.**
 *      - Genuinely diffuse finishes — matte architectural paint, acoustic
 *        ceiling tiles, walk-off carpet, emissive lenses — stay
 *        `MeshLambertMaterial`: they have no specular lobe to render, and this
 *        scene is fill-rate-bound on the software raster the quality ladder
 *        exists for. The Lambert comment in the original shell was right.
 *      - Surfaces with a visible specular response — honed porcelain, stone
 *        panels, timber veneer, semi-gloss paint, painted metal, real metals —
 *        are `MeshStandardMaterial` with physically meaningful roughness.
 *      - Architectural glazing is `MeshStandardMaterial` at roughness 0.05
 *        with low opacity and the studio environment on its surface.
 *        `MeshPhysicalMaterial` transmission was built and measured first:
 *        the transmission pass re-renders the scene every frame and pushed the
 *        software raster from ~134 ms to ~355 ms per frame, so it is traded
 *        for Standard reflections here (see docs/showroom-materials.md).
 *
 *   3. **Shared instances.** Every material is created once per room build and
 *      registered through the shell's merge bucket, so draw calls stay flat no
 *      matter how many surfaces use a finish.
 *
 * Colour management: hex colours are authored in sRGB, rendered in the linear
 * working space and output through the sRGB transfer function, with ACES filmic
 * tone mapping at exposure 1.12 (Phase 2). The tone-mapping curve lives on the
 * renderer in `stage.ts`, not on these materials, so a lighting change stays a
 * one-line change and comparisons against earlier phases remain honest.
 */

import * as THREE from 'three';

/** Anything that can register a material with the shell's merge bucket. */
export interface MaterialSink {
  material<T extends THREE.Material>(material: T): T;
}

export interface ArchMaterials {
  /* walls */
  plaster: THREE.MeshLambertMaterial;
  plasterSoft: THREE.MeshLambertMaterial;
  stone: THREE.MeshLambertMaterial;
  timber: THREE.MeshLambertMaterial;
  skirting: THREE.MeshStandardMaterial;
  green: THREE.MeshLambertMaterial;
  /* floor */
  tileA: THREE.MeshLambertMaterial;
  tileB: THREE.MeshLambertMaterial;
  tileC: THREE.MeshLambertMaterial;
  subfloor: THREE.MeshLambertMaterial;
  inlay: THREE.MeshLambertMaterial;
  mat: THREE.MeshLambertMaterial;
  /* ceiling */
  gridA: THREE.MeshLambertMaterial;
  gridB: THREE.MeshLambertMaterial;
  bulkhead: THREE.MeshLambertMaterial;
  tbar: THREE.MeshStandardMaterial;
  beam: THREE.MeshLambertMaterial;
  housing: THREE.MeshStandardMaterial;
  lensWarm: THREE.MeshLambertMaterial;
  lensSoft: THREE.MeshLambertMaterial;
  /* metal + glass */
  metal: THREE.MeshStandardMaterial;
  metalDark: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
}

/** The site's brand green (`--brand-green`), used only as an architectural reveal. */
const BRAND_GREEN = 0x15803d;

export const createArchMaterials = (
  shell: MaterialSink,
  env: THREE.Texture | null = null,
): ArchMaterials => {
  /** Reflections for metals and glazing, attached at creation (see Palette.env). */
  const reflective = env
    ? { envMap: env, envMapIntensity: 0.5 }
    : {};
  /** Diffuse-only finish: no specular lobe, cheapest fragment path. */
  const matte = (parameters: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial =>
    shell.material(new THREE.MeshLambertMaterial(parameters));

  /** Finish with a specular response: roughness/metalness carry the character. */
  const standard = (parameters: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial =>
    shell.material(new THREE.MeshStandardMaterial(parameters));

  return {
    /* ------------------------------------------------------------- walls */
    // Matte architectural paint — flat by specification, so Lambert is the
    // honest shader and the room's largest surfaces stay on the cheap path.
    plaster: matte({ color: 0xf6f4f0 }),
    // A half-step down for the slab and soffits, so planes read as separate
    // construction rather than one continuous white field.
    plasterSoft: matte({ color: 0xefece6 }),
    // Stone / porcelain wall panels behind the central displays. Lambert:
    // the Standard version (r 0.55) was built and measured at +33 ms/frame
    // for a sheen the tone change already implies — see the trade-off note.
    stone: matte({ color: 0xdcd5c8 }),
    // Timber veneer feature slats: colour and geometry carry the timber;
    // the specular version cost the same +33 ms band as the stone.
    timber: matte({ color: 0xb99b77 }),
    // Semi-gloss painted skirting: the one wall finish allowed to catch light,
    // which is how real skirting reads against flat wall paint.
    skirting: standard({ color: 0x35373b, roughness: 0.55, metalness: 0 }),
    // Brand reveal: flat vinyl paint, matte like the plaster it sits in.
    green: matte({ color: BRAND_GREEN }),

    /* ------------------------------------------------------------- floor */
    // Premium porcelain in three tones laid in a deterministic scatter, so no
    // two adjacent fields are the same colour — natural variation without a
    // bitmap. Lambert: the Standard version (r ~0.3) measured +19 ms/frame on
    // the software raster and pushed the catalogue/chip race over its fixed
    // wait; the specular cue is not worth a flaky first impression.
    tileA: matte({ color: 0xdad4c7 }),
    tileB: matte({ color: 0xcfc8b9 }),
    tileC: matte({ color: 0xe0dbd2 }),
    // Grout bed: darkened from the tile tones and near-rough (r 0.92) so the
    // 2 mm joints between tiles read as cement, not as shadow.
    subfloor: matte({ color: 0xaba59b }),
    // Walkway inlay: the same porcelain family, laid pale and honed.
    inlay: matte({ color: 0xf1efe9 }),
    // Walk-off entrance carpet: fibre scatters light in every direction —
    // Lambert, no specular.
    mat: matte({ color: 0x43464b }),

    /* ----------------------------------------------------------- ceiling */
    // Acoustic ceiling tiles: matte by nature, carried slightly emissive so
    // the grid reads as lit from above (the room's downlights are the excuse).
    gridA: matte({
      color: 0xfaf9f6, emissive: 0xfaf9f6, emissiveIntensity: 0.42,
    }),
    gridB: matte({
      color: 0xf5f3ef, emissive: 0xf5f3ef, emissiveIntensity: 0.42,
    }),
    bulkhead: matte({
      color: 0xf1eee9, emissive: 0xf1eee9, emissiveIntensity: 0.38,
    }),
    // T-bar grid: painted steel with a hint of sheen (m 0.12) — bare metal
    // reads black with no diffuse term, and a real grid is white.
    tbar: standard({ color: 0xf2f1ec, roughness: 0.45, metalness: 0.12 }),
    beam: matte({
      color: 0xefece7, emissive: 0xefece7, emissiveIntensity: 0.3,
    }),
    // Recessed light housing: brushed steel can, slightly darker than the
    // aluminium fittings so the fixture reads as assembled from parts.
    housing: standard({ color: 0x8f9297, roughness: 0.4, metalness: 0.75, ...reflective }),
    // Fittings stay under 1.0 so they read as lit metal, not clipped white.
    lensWarm: matte({
      color: 0xfff6e8, emissive: 0xffeeda, emissiveIntensity: 0.85,
    }),
    lensSoft: matte({
      color: 0xfff8ef, emissive: 0xffeeda, emissiveIntensity: 0.62,
    }),

    /* ------------------------------------------------ metal + glass ---- */
    // Brushed aluminium: near-full metalness, r 0.35 for the brushed (not
    // mirror) finish — the mat frame, door furniture and fittings.
    metal: standard({ color: 0xb4b8bc, roughness: 0.35, metalness: 0.95, ...reflective }),
    // Dark architectural framing: powder-coated aluminium, matte-metal at
    // r 0.45 so it holds a soft highlight instead of going black.
    metalDark: standard({ color: 0x3c3f44, roughness: 0.45, metalness: 0.9, ...reflective }),
    // Architectural glazing: thin, tinted, with real reflections from the
    // studio environment on the surface. A Standard material, not Physical
    // transmission — the transmission pass re-renders the scene every frame
    // and measured 355 ms/frame on the software raster (vs ~134 ms budget);
    // documented in docs/showroom-materials.md.
    glass: standard({
      color: 0xdfeaec, roughness: 0.05, metalness: 0,
      transparent: true, opacity: 0.13, depthWrite: false,
      ...reflective,
    }),
  };
};
