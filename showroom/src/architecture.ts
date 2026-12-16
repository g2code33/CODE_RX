/**
 * The architectural shell: structure, finishes, ceiling, glazing and fittings.
 *
 * This is the building the showroom stands in — perimeter construction with real
 * thickness, a suspended commercial ceiling system, a large-format tile floor,
 * wall finishes that read as specified materials rather than one white paint,
 * an entrance storefront with glass and doors, and a reception approach. It
 * replaces the prototype's four planes and a glowing ceiling with something
 * that could be built.
 *
 * Three rules shaped every decision here:
 *
 *   1. **Coordinates are sacred.** Interior faces stay exactly where the plan
 *      puts them (back z −7, sides x ±11, entrance z 6.4, floor y 0, slab y 3.6),
 *      because every camera pose, zone footprint and fixture position in
 *      `layout.ts` is authored against those planes. Thickness grows *outward*
 *      or into the wall build-up, never into the room.
 *
 *   2. **No bitmaps.** The scene's texture budget is exactly one bitmap per
 *      published photograph (asserted by two suites), so every surface here is
 *      geometry, colour and roughness — tile joints are real gaps, timber is
 *      real slats, stone is real slab reveals. It also keeps the engine inside
 *      its download budget and costs no runtime generation.
 *
 *   3. **Merge by material.** The draw-call envelope is 300 for the whole
 *      scene with six zones resident. Every static piece of architecture is
 *      bucketed by material and merged into a single mesh, so this file adds
 *      roughly fifty meshes, not five hundred.
 *
 * Disposal: every material and merged geometry is handed back through
 * `disposables`, which the stage already disposes at teardown.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROOM } from './layout';

/** The site's brand green (`--brand-green`), used only as an architectural reveal. */
const BRAND_GREEN = 0x15803d;

export interface ArchitectureBuild {
  group: THREE.Group;
  disposables: Array<{ dispose(): void }>;
}

/* ------------------------------------------------------------------ builder */

interface Bucket {
  material: THREE.Material;
  cast: boolean;
  receive: boolean;
  list: THREE.BufferGeometry[];
}

interface PlaceOptions {
  rotY?: number;
  cast?: boolean;
  receive?: boolean;
}

/**
 * Collects transformed geometries into per-material buckets and merges each
 * bucket into one mesh. Cast/receive flags participate in the bucket key so a
 * floor (receive only) never shares a mesh with a column (cast and receive).
 */
class Shell {
  private readonly buckets = new Map<string, Bucket>();

  readonly materials: THREE.Material[] = [];

  material<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  box(
    material: THREE.Material,
    w: number, h: number, d: number,
    x: number, y: number, z: number,
    options: PlaceOptions = {},
  ): void {
    const geometry = new THREE.BoxGeometry(w, h, d);
    if (options.rotY) geometry.rotateY(options.rotY);
    geometry.translate(x, y, z);
    this.push(material, geometry, options);
  }

  cylinder(
    material: THREE.Material,
    radiusTop: number, radiusBottom: number, height: number, segments: number,
    x: number, y: number, z: number,
    options: PlaceOptions = {},
  ): void {
    const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments);
    if (options.rotY) geometry.rotateY(options.rotY);
    geometry.translate(x, y, z);
    this.push(material, geometry, options);
  }

  /**
   * A flat surface seen from one side only — floors, ceiling tiles, inlays.
   *
   * Two triangles instead of a box's twelve. On a GPU that saving is invisible;
   * on the software raster the quality ladder exists for, vertex work is the
   * single largest cost in the room, and the flat surfaces are most of the
   * geometry. The edge of a tile is never in frame (the joints are gaps over a
   * subfloor, not visible thickness), so a plane renders identically.
   */
  plane(
    material: THREE.Material,
    w: number, d: number,
    x: number, y: number, z: number,
    facing: 'up' | 'down',
    options: PlaceOptions = {},
  ): void {
    const geometry = new THREE.PlaneGeometry(w, d);
    geometry.rotateX(facing === 'up' ? -Math.PI / 2 : Math.PI / 2);
    geometry.translate(x, y, z);
    this.push(material, geometry, options);
  }

  private push(material: THREE.Material, geometry: THREE.BufferGeometry, options: PlaceOptions): void {
    const cast = options.cast ?? false;
    const receive = options.receive ?? false;
    const key = `${material.uuid}|${cast ? 1 : 0}|${receive ? 1 : 0}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { material, cast, receive, list: [] };
      this.buckets.set(key, bucket);
    }
    bucket.list.push(geometry);
  }

  /** Merge every bucket into one mesh each and attach them to `group`. */
  finish(group: THREE.Group, disposables: Array<{ dispose(): void }>): void {
    this.buckets.forEach((bucket) => {
      const merged = bucket.list.length === 1 ? bucket.list[0] : mergeGeometries(bucket.list, false);
      bucket.list.forEach((geometry) => { if (geometry !== merged) geometry.dispose(); });
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.castShadow = bucket.cast;
      mesh.receiveShadow = bucket.receive;
      mesh.geometry.computeBoundingSphere();
      group.add(mesh);
      disposables.push(merged);
    });
    this.buckets.clear();
    this.materials.forEach((material) => disposables.push(material));
  }
}

/* --------------------------------------------------------------- materials */

interface ArchMaterials {
  plaster: THREE.MeshLambertMaterial;
  plasterSoft: THREE.MeshLambertMaterial;
  stone: THREE.MeshLambertMaterial;
  timber: THREE.MeshLambertMaterial;
  metal: THREE.MeshStandardMaterial;
  metalDark: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  tileA: THREE.MeshLambertMaterial;
  tileB: THREE.MeshLambertMaterial;
  tileC: THREE.MeshLambertMaterial;
  subfloor: THREE.MeshLambertMaterial;
  skirting: THREE.MeshLambertMaterial;
  mat: THREE.MeshLambertMaterial;
  gridA: THREE.MeshLambertMaterial;
  gridB: THREE.MeshLambertMaterial;
  bulkhead: THREE.MeshLambertMaterial;
  tbar: THREE.MeshLambertMaterial;
  housing: THREE.MeshStandardMaterial;
  lensWarm: THREE.MeshLambertMaterial;
  lensSoft: THREE.MeshLambertMaterial;
  green: THREE.MeshLambertMaterial;
  beam: THREE.MeshLambertMaterial;
}

const createMaterials = (shell: Shell): ArchMaterials => {
  const standard = (parameters: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial =>
    shell.material(new THREE.MeshStandardMaterial(parameters));
  /**
   * Matte finishes — plaster, stone, timber, tile, ceiling grid.
   *
   * Lambert computes the same per-fragment diffuse lighting with a fraction of
   * the arithmetic of the full PBR shader, and these surfaces are most of the
   * room's screen area. On a GPU the difference is unmeasurable; on the software
   * raster the quality ladder exists for, it is the single largest saving
   * available. Anything that needs a specular response — metal, glass — stays on
   * `standard`.
   */
  const matte = (parameters: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial =>
    shell.material(new THREE.MeshLambertMaterial(parameters));

  return {
    // Warm white plaster: the room's default wall finish.
    plaster: matte({ color: 0xf6f4f0, }),
    // A half-step down for the slab and soffits, so planes read as separate
    // construction rather than one continuous white field.
    plasterSoft: matte({ color: 0xefece6, }),
    // Limestone-ish feature finish behind the central displays.
    stone: matte({ color: 0xdcd5c8, }),
    timber: matte({ color: 0xb99b77, }),
    metal: standard({ color: 0xb4b8bc, roughness: 0.34, metalness: 0.85 }),
    metalDark: standard({ color: 0x3c3f44, roughness: 0.48, metalness: 0.7 }),
    glass: standard({
      color: 0xd9e7ea, roughness: 0.06, metalness: 0.1,
      transparent: true, opacity: 0.18, depthWrite: false,
    }),
    tileA: matte({ color: 0xdad4c7, }),
    tileB: matte({ color: 0xcfc8b9, }),
    tileC: matte({ color: 0xe0dbd2, }),
    subfloor: matte({ color: 0xb9b3a9, }),
    skirting: matte({ color: 0x35373b, }),
    mat: matte({ color: 0x43464b, }),
    gridA: matte({
      color: 0xfaf9f6, emissive: 0xfaf9f6, emissiveIntensity: 0.42,
    }),
    gridB: matte({
      color: 0xf5f3ef, emissive: 0xf5f3ef, emissiveIntensity: 0.42,
    }),
    bulkhead: matte({
      color: 0xf1eee9, emissive: 0xf1eee9, emissiveIntensity: 0.38,
    }),
    // T-bar grid: painted steel, not bare metal — bare metal reads black in a
    // scene with no environment map, and a real grid is white.
    tbar: matte({ color: 0xf2f1ec, }),
    housing: standard({ color: 0x8f9297, roughness: 0.42, metalness: 0.72 }),
    // Fittings stay under 1.0 so they read as lit metal, not clipped white.
    lensWarm: matte({
      color: 0xfff6e8, emissive: 0xffeeda, emissiveIntensity: 0.85,
    }),
    lensSoft: matte({
      color: 0xfff8ef, emissive: 0xffeeda, emissiveIntensity: 0.62,
    }),
    green: matte({ color: BRAND_GREEN, }),
    beam: matte({
      color: 0xefece7, emissive: 0xefece7, emissiveIntensity: 0.3,
    }),
  };
};

/* ------------------------------------------------------------------- floor */

/**
 * Large-format tile field: real joints (2 mm gaps over a darker subfloor),
 * three tones laid in a deterministic pattern, and the walkway inlay the plan
 * already promised. Tile tops sit 2 mm proud of y 0, so fixtures resting at
 * y 0 sink imperceptibly instead of floating.
 */
const buildFloor = (shell: Shell, m: ArchMaterials): void => {
  const { width, depth } = ROOM;
  const receive = { receive: true } as const;

  shell.box(m.subfloor, width, 0.02, depth, 0, -0.01, 0, receive);

  const module = 1.1;
  const gap = 0.002;
  const cols = Math.ceil(width / module);
  const rows = Math.ceil(depth / module);
  const tones = [m.tileA, m.tileB, m.tileC];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x0 = -width / 2 + col * module;
      const z0 = -depth / 2 + row * module;
      const w = Math.min(module, width / 2 - x0) - gap;
      const d = Math.min(module, depth / 2 - z0) - gap;
      if (w <= 0.05 || d <= 0.05) continue;
      // Deterministic tone scatter: no texture, but no checkerboard either.
      const tone = tones[((col * 7 + row * 13) + ((col * row) % 3)) % tones.length];
      shell.plane(tone, w, d, x0 + w / 2, 0.002, z0 + d / 2, 'up', receive);
    }
  }

  // The walkway inlay, kept from the prototype: a lighter band from the
  // entrance around the island, above the tiles so it cannot shimmer.
  const inlay = shell.material(new THREE.MeshStandardMaterial({
    color: 0xf1efe9, roughness: 0.3, metalness: 0.06,
  }));
  shell.plane(inlay, width - 3.4, depth - 5.2, 0, 0.004, 0.1, 'up', receive);

  // Entrance walk-off mat, sunk between the tiles: frame, field, ribs.
  const matZ = 5.93;
  const matW = 3.8;
  const matD = 0.86;
  shell.box(m.metal, matW + 0.1, 0.014, matD + 0.1, 0, 0.003, matZ, receive);
  shell.plane(m.mat, matW, matD, 0, 0.006, matZ, 'up', receive);
  for (let i = -3; i <= 3; i += 1) {
    shell.plane(m.mat, 0.06, matD - 0.1, i * 0.5, 0.007, matZ, 'up', receive);
  }
};

/* --------------------------------------------------------------- skirting */

/** Charcoal skirting around the interior perimeter, stopping at the portal. */
const buildSkirting = (shell: Shell, m: ArchMaterials): void => {
  const { width, depth } = ROOM;
  const h = 0.12;
  const t = 0.03;
  const receive = { receive: true } as const;
  shell.box(m.skirting, width, h, t, 0, h / 2, -depth / 2 + t / 2, receive);
  for (const side of [-1, 1]) {
    shell.box(m.skirting, t, h, depth - 0.6, side * (width / 2 - t / 2), h / 2, -0.3, receive);
    // Skirting along the entrance returns' inner face (z 6.29), to the portal.
    const returnWidth = (width - 7.2) / 2;
    shell.box(m.skirting, returnWidth - 0.02, h, t,
      side * (7.2 / 2 + returnWidth / 2 + 0.01), h / 2, ROOM.entranceZ - 0.11 - t / 2, receive);
  }
};

/* ------------------------------------------------------------- back wall */

/** Niche openings in the feature bay: [x, width] pairs, centred on the wall. */
const NICHES: Array<[number, number]> = [
  [-3.1, 1.05],
  [0, 1.05],
  [3.1, 1.05],
];
const NICHE_Y: [number, number] = [1.45, 2.25];
const WALL_T = 0.3;
const WALL_FACE = -ROOM.depth / 2; // −7

/**
 * The back wall — the surface every department view looks at.
 *
 * Built as construction rather than a plane: a structural back (thickness to
 * the outside), a central stone feature split into real slabs with recessed
 * joints, three lit niches cut into that feature, a timber slat bay over the
 * printers display, bay pilasters with brand-green reveals, and the horizontal
 * reveal line that ties the room together at 2.86 m.
 */
const buildBackWall = (shell: Shell, m: ArchMaterials): void => {
  const { width, height } = ROOM;
  const face = WALL_FACE;
  const back = face - WALL_T;
  const structure = { receive: true } as const;

  const featureX: [number, number] = [-4.7, 4.7];
  const timberX: [number, number] = [5.9, 10.3];

  // Structural wall behind everything: full width outside the feature bay.
  shell.box(m.plaster, featureX[0] + width / 2, height, WALL_T,
    (-width / 2 + featureX[0]) / 2, height / 2, back + WALL_T / 2, structure);
  shell.box(m.plaster, width / 2 - featureX[1], height, WALL_T,
    (featureX[1] + width / 2) / 2, height / 2, back + WALL_T / 2, structure);

  // Feature bay segmentation: piers between niches, then niche bays with a
  // sill below, a lintel above and a backing panel set 25 cm back from the
  // finish face — a recess you could put an object in.
  let cursor = featureX[0];
  const segments: Array<{ x0: number; x1: number; kind: 'pier' | 'niche' }> = [];
  for (const [cx, w] of NICHES) {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    if (x0 > cursor) segments.push({ x0: cursor, x1, kind: 'pier' });
    segments.push({ x0, x1, kind: 'niche' });
    cursor = x1;
  }
  if (cursor < featureX[1]) segments.push({ x0: cursor, x1: featureX[1], kind: 'pier' });

  for (const segment of segments) {
    const w = segment.x1 - segment.x0;
    const cx = (segment.x0 + segment.x1) / 2;
    if (segment.kind === 'pier') {
      shell.box(m.plaster, w, height, WALL_T, cx, height / 2, back + WALL_T / 2, structure);
      continue;
    }
    const [ny0, ny1] = NICHE_Y;
    shell.box(m.plaster, w, ny0, WALL_T, cx, ny0 / 2, back + WALL_T / 2, structure);
    shell.box(m.plaster, w, height - ny1, WALL_T, cx, (height + ny1) / 2, back + WALL_T / 2, structure);
    // The niche backing stays stone, so an opening reads as a shadow slot cut
    // through the feature finish rather than a white panel hung on it.
    shell.box(m.stone, w, ny1 - ny0, WALL_T - 0.05, cx, (ny0 + ny1) / 2, back + (WALL_T - 0.05) / 2,
      structure);
  }

  /* Stone feature: proud slabs with real joints, split around the niches. */
  const slabCount = 7;
  const slabSpan = featureX[1] - featureX[0];
  const slabW = slabSpan / slabCount;
  const proud = 0.05;
  for (let i = 0; i < slabCount; i += 1) {
    const x0 = featureX[0] + i * slabW;
    const cx = x0 + slabW / 2;
    const inNiche = NICHES.some(([nx, nw]) => Math.abs(cx - nx) < nw / 2 + slabW / 2 - 0.01);
    const w = slabW - 0.014;
    const z = face + proud / 2;
    const slabOptions = { receive: true, cast: true } as const;
    if (!inNiche) {
      shell.box(m.stone, w, height, proud, cx, height / 2, z, slabOptions);
      continue;
    }
    const [ny0, ny1] = NICHE_Y;
    shell.box(m.stone, w, ny0, proud, cx, ny0 / 2, z, slabOptions);
    shell.box(m.stone, w, height - ny1, proud, cx, (height + ny1) / 2, z, slabOptions);
  }

  /* Niche liners: reveal sides, stone sill, and a soft wash under the head. */
  for (const [cx, w] of NICHES) {
    const [ny0, ny1] = NICHE_Y;
    const linerZ = face - 0.11;
    shell.box(m.stone, 0.03, ny1 - ny0, 0.26, cx - w / 2 + 0.015, (ny0 + ny1) / 2, linerZ,
      { receive: true });
    shell.box(m.stone, 0.03, ny1 - ny0, 0.26, cx + w / 2 - 0.015, (ny0 + ny1) / 2, linerZ,
      { receive: true });
    shell.box(m.stone, w, 0.03, 0.26, cx, ny1 - 0.015, linerZ, { receive: true });
    shell.box(m.stone, w, 0.05, 0.3, cx, ny0 + 0.02, face + 0.02, { receive: true, cast: true });
    // A wash fitting under the niche head: lit, but under 1.0.
    shell.box(m.lensSoft, w - 0.1, 0.018, 0.05, cx, ny1 - 0.04, face - 0.06, {});
  }

  /* Timber slat bay over the printers display. */
  shell.box(m.timber, timberX[1] - timberX[0], height, 0.04,
    (timberX[0] + timberX[1]) / 2, height / 2, face + 0.02, { receive: true });
  const slatW = 0.09;
  const pitch = 0.135;
  const slatCount = Math.floor((timberX[1] - timberX[0] - 0.1) / pitch);
  for (let i = 0; i < slatCount; i += 1) {
    const x = timberX[0] + 0.08 + i * pitch + slatW / 2;
    shell.box(m.timber, slatW, height - 0.16, 0.05, x, height / 2, face + 0.045,
      { receive: true, cast: true });
  }

  /* Bay pilasters with brand-green reveals — the wayfinding accent. */
  for (const x of [-5.15, 0.05, 5.3]) {
    shell.box(m.plaster, 0.34, height, 0.16, x, height / 2, face + 0.08,
      { receive: true, cast: true });
    shell.box(m.green, 0.045, 2.0, 0.02, x, 2.0, face + 0.17, { receive: true });
  }
  // Corner piers, tying the side walls into the back wall.
  for (const side of [-1, 1]) {
    shell.box(m.plaster, 0.44, height, 0.17, side * (width / 2 - 0.22), height / 2, face + 0.085,
      { receive: true, cast: true });
  }

  /* Horizontal reveal at 2.86 m — the line that reads across the whole room. */
  shell.box(m.metalDark, width, 0.022, 0.012, 0, 2.86, face + 0.006, { receive: true });
  // Vertical metal transitions where finishes change.
  for (const x of [featureX[0], featureX[1], timberX[0], timberX[1]]) {
    shell.box(m.metal, 0.02, height, 0.014, x, height / 2, face + 0.007, { receive: true });
  }
};

/* ------------------------------------------------------------- side walls */

const buildSideWalls = (shell: Shell, m: ArchMaterials): void => {
  const { width, depth, height } = ROOM;
  const receive = { receive: true } as const;
  for (const side of [-1, 1]) {
    const x = side * (width / 2 + WALL_T / 2);
    shell.box(m.plaster, WALL_T, height, depth, x, height / 2, -0.3, receive);
    // The same reveal line, wrapping from the back wall.
    shell.box(m.metalDark, 0.012, 0.022, depth - 0.6, side * (width / 2 - 0.006), 2.86, -0.3,
      receive);
  }
};

/* --------------------------------------------------------- entrance wall */

/**
 * The entrance: portal returns and header (dimensions unchanged — `layout.ts`
 * pins the returns at z 6.29–6.51), a storefront with real mullions and glass,
 * double doors with handles, and the brand reveal under the header.
 *
 * Daylight enters here: the key light comes from the south, so the mullions
 * and door frames cast the striping that tells the eye the glass is there.
 */
const buildEntrance = (shell: Shell, m: ArchMaterials): void => {
  const { width, height } = ROOM;
  const z = ROOM.entranceZ;
  const portal = 7.2;
  const structure = { cast: true, receive: true } as const;

  // Returns and header — same envelope the plan documents.
  const returnWidth = (width - portal) / 2;
  for (const side of [-1, 1]) {
    shell.box(m.plaster, returnWidth, height, 0.22,
      side * (portal / 2 + returnWidth / 2), height / 2, z, structure);
    // Metal reveal on the portal edge of each return.
    shell.box(m.metal, 0.03, 3.0, 0.05, side * (portal / 2 + 0.015), 1.5, z - 0.11,
      { receive: true });
  }
  const headerH = height - 3.0;
  shell.box(m.plaster, portal, headerH, 0.22, 0, height - headerH / 2, z, structure);
  // Brand reveal across the header face.
  shell.box(m.green, portal - 0.5, 0.05, 0.014, 0, 3.06, z - 0.117, { receive: true });

  /* Storefront: threshold, base rail, mullions, transom, glass, doors. */
  shell.box(m.metalDark, portal, 0.02, 0.26, 0, 0.01, z, { receive: true });
  shell.box(m.metalDark, portal, 0.14, 0.12, 0, 0.09, z, { receive: true, cast: true });

  for (const x of [-3.55, -2.28, -1.04, 1.04, 2.28, 3.55]) {
    shell.box(m.metal, 0.07, 2.44, 0.1, x, 1.38, z, { receive: true, cast: true });
  }
  shell.box(m.metal, portal - 0.1, 0.08, 0.1, 0, 2.64, z, { receive: true, cast: true });
  shell.box(m.metal, portal - 0.1, 0.05, 0.1, 0, 2.975, z, { receive: true, cast: true });

  const pane = (x0: number, x1: number, y0: number, y1: number): void => {
    shell.box(m.glass, x1 - x0, y1 - y0, 0.012, (x0 + x1) / 2, (y0 + y1) / 2, z, {});
  };
  pane(-3.51, -1.075, 0.16, 2.6); // fixed light, west
  pane(1.075, 3.51, 0.16, 2.6); // fixed light, east
  pane(-3.51, 3.51, 2.68, 2.95); // transom light
  pane(-1.0, -0.06, 0.16, 2.6); // door leaf, west
  pane(0.06, 1.0, 0.16, 2.6); // door leaf, east

  /* Door leaves: stiles meeting at the centre, rails, kick plates, handles. */
  const leaves: Array<[number, number]> = [[-1.04, 0.03], [-0.03, 1.04]];
  for (const [x0, x1] of leaves) {
    shell.box(m.metal, 0.06, 2.44, 0.09, x0 + 0.03, 1.38, z, { receive: true, cast: true });
    shell.box(m.metal, 0.06, 2.44, 0.09, x1 - 0.03, 1.38, z, { receive: true, cast: true });
    shell.box(m.metal, x1 - x0, 0.07, 0.09, (x0 + x1) / 2, 2.565, z, { receive: true, cast: true });
    shell.box(m.metalDark, x1 - x0, 0.26, 0.09, (x0 + x1) / 2, 0.29, z,
      { receive: true, cast: true });
  }
  for (const side of [-1, 1]) {
    const hx = side * 0.15;
    shell.cylinder(m.metal, 0.016, 0.016, 0.85, 8, hx, 1.45, z - 0.07, { cast: true });
    shell.box(m.metal, 0.05, 0.03, 0.05, hx, 1.86, z - 0.055, {});
    shell.box(m.metal, 0.05, 0.03, 0.05, hx, 1.04, z - 0.055, {});
  }
};

/* --------------------------------------------------------------- ceiling */

/**
 * The ceiling system: perimeter bulkhead with cove lighting, a suspended
 * grid of acoustic tiles on T-bars, recessed linear channels on the original
 * four runs (interrupted where they would pass through a beam), transverse
 * structural beams, downlights in the bulkhead, diffusers, access panels,
 * and a track over the feature displays.
 *
 * Everything below the slab is built to believable dimensions: grid modules
 * are 1.2 × 0.6 m, the bulkhead drops 26 cm, beams 26 cm, channels sit proud
 * of the tile plane the way a recessed fitting does.
 */
const buildCeiling = (shell: Shell, m: ArchMaterials): void => {
  const { width, depth, height } = ROOM;
  const slabY = height;
  const bulkDrop = 0.26;
  const bulkW = 0.72;
  const bulkUnder = slabY - bulkDrop; // 3.34
  const gridY = slabY - 0.14; // tile top 3.46
  const gridX = width / 2 - 1.4; // field ±9.6
  const gridZ = depth / 2 - 1.4; // field ±5.6

  // Slab (faces down; only glimpsed through the cove gap).
  shell.box(m.plasterSoft, width, 0.04, depth, 0, slabY + 0.02, 0, {});

  // Bulkhead ring — north, west, east (the south edge is the portal header).
  shell.box(m.bulkhead, width, bulkDrop, bulkW, 0, slabY - bulkDrop / 2, -depth / 2 + bulkW / 2,
    { cast: true, receive: true });
  for (const side of [-1, 1]) {
    shell.box(m.bulkhead, bulkW, bulkDrop, depth - bulkW * 2,
      side * (width / 2 - bulkW / 2), slabY - bulkDrop / 2, 0, { cast: true, receive: true });
  }

  // Cove: glow strip washing the slab through the gap between bulkhead and grid.
  shell.box(m.lensWarm, width - bulkW * 2 - 0.4, 0.05, 0.08,
    0, slabY - 0.06, -depth / 2 + bulkW + 0.34, {});
  for (const side of [-1, 1]) {
    shell.box(m.lensWarm, 0.08, 0.05, depth - bulkW * 2 - 0.4,
      side * (width / 2 - bulkW - 0.34), slabY - 0.06, 0, {});
  }
  // Dark reveal where the grid field meets the cove gap.
  shell.box(m.metalDark, gridX * 2, 0.03, 0.03, 0, gridY - 0.02, -gridZ - 0.02, { receive: true });
  shell.box(m.metalDark, gridX * 2, 0.03, 0.03, 0, gridY - 0.02, gridZ + 0.02, { receive: true });
  for (const side of [-1, 1]) {
    shell.box(m.metalDark, 0.03, 0.03, gridZ * 2, side * (gridX + 0.02), gridY - 0.02, 0,
      { receive: true });
  }

  /* Transverse beams at the two aisle lines, dropping under the grid. */
  for (const z of [-3.45, 3.45]) {
    shell.box(m.beam, width - bulkW * 2, bulkDrop, 0.3, 0, slabY - bulkDrop / 2, z,
      { cast: true, receive: true });
  }

  /* Suspended grid: tiles in two tones, T-bars on the module lines. */
  const tilePitchX = 1.2;
  const tilePitchZ = 0.6;
  const inBeam = (z: number): boolean => Math.abs(Math.abs(z) - 3.45) < 0.17;
  const tileCols = Math.round((gridX * 2) / tilePitchX);
  const tileRows = Math.round((gridZ * 2) / tilePitchZ);
  for (let row = 0; row < tileRows; row += 1) {
    for (let col = 0; col < tileCols; col += 1) {
      const cx = -gridX + col * tilePitchX + tilePitchX / 2;
      const cz = -gridZ + row * tilePitchZ + tilePitchZ / 2;
      if (inBeam(cz)) continue;
      const tone = (col + row) % 2 === 0 ? m.gridA : m.gridB;
      shell.plane(tone, tilePitchX - 0.02, tilePitchZ - 0.02, cx, gridY - 0.012, cz,
        'down', { receive: true });
    }
  }
  for (let row = 0; row <= tileRows; row += 1) {
    const z = -gridZ + row * tilePitchZ;
    if (inBeam(z)) continue;
    shell.box(m.tbar, gridX * 2, 0.03, 0.026, 0, gridY - 0.03, z, { receive: true });
  }
  for (let col = 0; col <= tileCols; col += 1) {
    const x = -gridX + col * tilePitchX;
    shell.box(m.tbar, 0.026, 0.03, gridZ * 2, x, gridY - 0.03, 0, { receive: true });
  }

  /* Recessed linear channels on the prototype's four proven runs, split where
   * a structural beam crosses so no fitting is swallowed by the beam. */
  const channelLens = (w: number, d: number, x: number, z: number): void => {
    shell.box(m.housing, w, 0.07, d, x, gridY - 0.028, z, { receive: true, cast: true });
    shell.box(m.lensWarm, w - 0.12, 0.016, d - 0.12, x, gridY - 0.05, z, {});
  };
  for (const x of [-6.2, 6.2]) {
    // Along z: three segments cut by the beams at z ±3.45 (beam z 3.30–3.60).
    for (const [cz, len] of [[-4.0, 0.8], [0, 6.6], [4.0, 0.8]] as Array<[number, number]>) {
      channelLens(0.26, len, x, cz);
    }
  }
  for (const z of [-3.6, 3.6]) {
    // Along x: segments either side of the two x ±6.2 columns' beams — the
    // beams run the full width, so the channel crosses them; cut at ±6.2±0.16.
    for (const [cx, len] of [[-8.4, 3.4], [0, 12.0], [8.4, 3.4]] as Array<[number, number]>) {
      channelLens(len, 0.26, cx, z);
    }
  }

  /* Downlights in the bulkhead: dark trim ring + warm lens. */
  const downlights: Array<[number, number]> = [];
  for (let x = -9.6; x <= 9.6; x += 2.4) downlights.push([x, -depth / 2 + bulkW / 2]);
  for (const side of [-1, 1]) {
    for (let z = -4.6; z <= 4.6; z += 2.3) downlights.push([side * (width / 2 - bulkW / 2), z]);
  }
  for (const [x, z] of downlights) {
    shell.cylinder(m.metalDark, 0.058, 0.058, 0.02, 8, x, bulkUnder - 0.006, z,
      { receive: true });
    shell.cylinder(m.lensSoft, 0.042, 0.042, 0.012, 8, x, bulkUnder - 0.014, z, {});
  }

  /* HVAC diffusers: plate with slot strips, hung just below the tile plane. */
  const diffusers: Array<[number, number]> = [
    [-8.4, 1.5], [-2.4, -1.5], [3.6, 1.5], [8.4, -1.5], [-3.6, 4.8], [4.8, -4.8],
  ];
  for (const [x, z] of diffusers) {
    shell.box(m.housing, 0.58, 0.014, 0.58, x, gridY - 0.02, z, { receive: true });
    for (const offset of [-0.17, -0.06, 0.06, 0.17]) {
      shell.box(m.metalDark, 0.44, 0.008, 0.02, x, gridY - 0.03, z + offset, {});
    }
  }

  /* Ceiling access panels: a frame line and a recessed pull. */
  for (const [x, z] of [[-7.2, 2.4], [1.2, -4.8]]) {
    shell.box(m.gridB, 0.62, 0.01, 0.62, x, gridY - 0.016, z, { receive: true });
    shell.box(m.metalDark, 0.16, 0.008, 0.03, x, gridY - 0.024, z, {});
  }

  /* Track lighting over the feature displays. */
  const trackZ = -5.0;
  shell.box(m.metalDark, 17.6, 0.03, 0.05, 0, gridY - 0.04, trackZ,
    { receive: true, cast: true });
  for (const x of [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5]) {
    shell.cylinder(m.metalDark, 0.034, 0.04, 0.12, 8, x, gridY - 0.105, trackZ, { cast: true });
    shell.cylinder(m.lensWarm, 0.03, 0.03, 0.014, 8, x, gridY - 0.17, trackZ, {});
  }
};

/* ------------------------------------------------------------ reception */

/**
 * The reception approach, just inside the entrance on the east side: counter
 * with a stone top and timber front, a slatted backdrop with a brand reveal,
 * and a glass screen separating the queue from the walkway.
 *
 * The authored viewpoints all face into the hall, so this assembly is read
 * from the entrance side of the room rather than from the department cameras —
 * it is built because the building needs an arrival, not because a camera
 * happens to frame it.
 */
const buildReception = (shell: Shell, m: ArchMaterials): void => {
  const cx = 9.3;
  const cz = 5.25;
  const options = { cast: true, receive: true } as const;

  // Counter: plinth, body, timber front band, stone top, shadow reveal.
  shell.box(m.skirting, 2.14, 0.09, 0.58, cx, 0.045, cz, options);
  shell.box(m.plasterSoft, 2.3, 0.88, 0.72, cx, 0.53, cz, options);
  shell.box(m.timber, 2.06, 0.5, 0.03, cx, 0.56, cz - 0.375, options);
  shell.box(m.stone, 2.42, 0.05, 0.82, cx, 1.015, cz, options);
  shell.box(m.metalDark, 2.1, 0.02, 0.04, cx, 0.94, cz - 0.38, {});

  // Backdrop: backing panel, vertical slats, brand reveal, metal cap.
  const bz = cz + 0.62;
  shell.box(m.plasterSoft, 1.9, 2.3, 0.1, cx, 1.15, bz, options);
  for (let i = -6; i <= 6; i += 1) {
    shell.box(m.timber, 0.09, 2.14, 0.05, cx + i * 0.14, 1.14, bz - 0.07,
      { receive: true, cast: true });
  }
  shell.box(m.green, 0.05, 1.8, 0.02, cx + 0.78, 1.2, bz - 0.1, { receive: true });
  shell.box(m.metal, 1.96, 0.04, 0.14, cx, 2.32, bz, options);

  // Glass screen west of the counter, separating arrival from circulation.
  const px = 7.7;
  shell.box(m.metal, 0.07, 2.5, 0.07, px, 1.25, 4.6, options);
  shell.box(m.metal, 0.07, 2.5, 0.07, px, 1.25, 6.1, options);
  shell.box(m.metal, 0.07, 0.06, 1.5, px, 2.5, 5.35, options);
  shell.box(m.glass, 0.02, 2.36, 1.42, px, 1.24, 5.35, {});
};

/* ------------------------------------------------------------------- API */

/**
 * Build the whole architectural shell into one group.
 *
 * Returns the group and everything it owns; the room adds it to the scene and
 * the stage disposes `disposables` at teardown.
 */
export const buildArchitecture = (): ArchitectureBuild => {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];
  const shell = new Shell();
  const m = createMaterials(shell);

  buildFloor(shell, m);
  buildSkirting(shell, m);
  buildBackWall(shell, m);
  buildSideWalls(shell, m);
  buildEntrance(shell, m);
  buildCeiling(shell, m);
  buildReception(shell, m);

  shell.finish(group, disposables);
  return { group, disposables };
};
