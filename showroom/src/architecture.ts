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
import { createArchMaterials, type ArchMaterials } from './materials';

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

/*
 * The material library lives in `materials.ts` (CODERX Architectural Realism
 * 2.0): finish classes and roughness/metalness are chosen there by how each
 * surface behaves — diffuse paint on Lambert, specular finishes on Standard,
 * glazing on Physical — and registered here through the shell so every finish
 * still merges into one mesh per material.
 */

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
  const inlay = m.inlay;
  shell.plane(inlay, width - 3.4, depth - 5.2, 0, 0.004, 0.1, 'up', receive);

  // Metal transition strips where the inlay meets the tile field — the
  // expansion joint the change of finish requires, not a painted line.
  shell.box(m.metal, 0.02, 0.006, depth - 5.2, -(width - 3.4) / 2, 0.005, 0.1, receive);
  shell.box(m.metal, 0.02, 0.006, depth - 5.2, (width - 3.4) / 2, 0.005, 0.1, receive);
  shell.box(m.metal, width - 3.4, 0.006, 0.02, 0, 0.005, 0.1 - (depth - 5.2) / 2, receive);
  shell.box(m.metal, width - 3.4, 0.006, 0.02, 0, 0.005, 0.1 + (depth - 5.2) / 2, receive);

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
  // Base rail runs only under the fixed lights — the door leaves have their
  // own bottom rails down to the threshold, the way a real storefront is
  // assembled (a continuous rail behind the doors would block their swing).
  for (const side of [-1, 1]) {
    shell.box(m.metalDark, 2.57, 0.14, 0.12, side * 2.295, 0.09, z,
      { receive: true, cast: true });
  }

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

  /* Door leaves: stiles meeting at the centre, rails, kick plates, handles,
   * hinge barrels at the jambs, overhead closers, and a brush sweep at the
   * floor — the leaf now starts at the threshold (0.03) instead of hovering
   * 16 cm above it, which is what made the doors read as un constructible. */
  const leaves: Array<[number, number]> = [[-1.04, 0.03], [-0.03, 1.04]];
  for (const [x0, x1] of leaves) {
    const cx = (x0 + x1) / 2;
    shell.box(m.metal, 0.06, 2.57, 0.09, x0 + 0.03, 1.315, z, { receive: true, cast: true });
    shell.box(m.metal, 0.06, 2.57, 0.09, x1 - 0.03, 1.315, z, { receive: true, cast: true });
    shell.box(m.metal, x1 - x0, 0.07, 0.09, cx, 2.565, z, { receive: true, cast: true });
    // Bottom rail: 13 cm, from the threshold plate up to the glass line.
    shell.box(m.metal, x1 - x0 - 0.12, 0.13, 0.09, cx, 0.095, z, { receive: true, cast: true });
    shell.box(m.metalDark, x1 - x0, 0.26, 0.09, cx, 0.29, z, { receive: true, cast: true });
    // Brush sweep under the leaf, on the room face.
    shell.box(m.metalDark, x1 - x0 - 0.12, 0.018, 0.012, cx, 0.038, z - 0.048, { receive: true });
    // Overhead closer: body on the leaf, slide track on the transom bar.
    shell.box(m.metal, 0.3, 0.07, 0.055, cx, 2.47, z - 0.03, { receive: true, cast: true });
    shell.box(m.metalDark, 0.34, 0.03, 0.016, cx, 2.64, z - 0.056, { receive: true });
  }
  /* Hinges: three barrels per leaf at the jamb stile, with one plate on the
   * leaf and one on the mullion that forms the door pocket. */
  for (const [x0, x1] of leaves) {
    const west = x0 < 0;
    const leafPlateX = west ? x0 + 0.06 : x1 - 0.06;
    const framePlateX = west ? x0 - 0.015 : x1 + 0.015;
    const knuckleX = west ? x0 + 0.02 : x1 - 0.02;
    for (const hy of [0.42, 1.35, 2.28]) {
      shell.cylinder(m.metalDark, 0.014, 0.014, 0.1, 8, knuckleX, hy, z - 0.05, { cast: true });
      shell.box(m.metal, 0.05, 0.032, 0.012, leafPlateX, hy, z - 0.045, {});
      shell.box(m.metal, 0.05, 0.032, 0.012, framePlateX, hy, z - 0.045, {});
    }
  }
  for (const side of [-1, 1]) {
    const hx = side * 0.15;
    shell.cylinder(m.metal, 0.016, 0.016, 0.85, 8, hx, 1.45, z - 0.07, { cast: true });
    shell.box(m.metal, 0.05, 0.03, 0.05, hx, 1.86, z - 0.055, {});
    shell.box(m.metal, 0.05, 0.03, 0.05, hx, 1.04, z - 0.055, {});
  }

  /* Life-safety fitting: exit sign on the header face, under the brand reveal. */
  shell.box(m.metalDark, 0.26, 0.1, 0.03, 0, 3.25, z - 0.125, { receive: true });
  shell.box(m.lensSoft, 0.21, 0.055, 0.012, 0, 3.25, z - 0.142, {});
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

  /* Shadow-gap reveals where the bulkhead meets the wall plane — the joint a
   * real ceiling grid leaves against plaster instead of a bare abutment. */
  shell.box(m.metalDark, width - 0.04, 0.014, 0.016, 0, slabY - bulkDrop - 0.007,
    -depth / 2 + 0.008, { receive: true });
  for (const side of [-1, 1]) {
    shell.box(m.metalDark, 0.016, 0.014, depth - bulkW * 2,
      side * (width / 2 - 0.008), slabY - bulkDrop - 0.007, 0, { receive: true });
  }

  /* Transverse beams at the two aisle lines, dropping under the grid.
   * The rear beam (z −3.45) lands on two columns (see buildColumns); the
   * front beam is a service furr-down buried into the side-wall plaster. */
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

  /* Return-air grilles in the bulkhead: supply lives in the field, returns at
   * the perimeter — frame recessed into the soffit with slot blades. */
  const northReturn: Array<[number, number]> = [[-4.8, -depth / 2 + bulkW / 2], [4.8, -depth / 2 + bulkW / 2]];
  for (const [x, z] of northReturn) {
    shell.box(m.housing, 0.76, 0.02, 0.22, x, bulkUnder - 0.007, z, { receive: true });
    for (const offset of [-0.075, -0.025, 0.025, 0.075]) {
      shell.box(m.metalDark, 0.62, 0.012, 0.022, x, bulkUnder - 0.017, z + offset, {});
    }
  }
  for (const [side, gz] of [[-1, -2.2], [1, 5.0]] as Array<[number, number]>) {
    shell.box(m.housing, 0.24, 0.02, 0.78, side * (width / 2 - bulkW / 2), bulkUnder - 0.007, gz,
      { receive: true });
    for (const offset of [-0.075, -0.025, 0.025, 0.075]) {
      shell.box(m.metalDark, 0.022, 0.012, 0.62, side * (width / 2 - bulkW / 2) + offset,
        bulkUnder - 0.017, gz, {});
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
  // Floor shoe: the glazing sits in a channel, it does not hover over the tile.
  shell.box(m.metalDark, 0.05, 0.06, 1.54, px, 0.03, 5.35, options);
  shell.box(m.glass, 0.02, 2.36, 1.42, px, 1.24, 5.35, {});
};

/* -------------------------------------------------------------- columns */

/**
 * Two structural columns carrying the rear beam at z −3.45.
 *
 * The hall spans 22 m between the side walls; a 26 cm beam cannot do that
 * alone, so the rear beam lands on columns at the aisle line (x ±6.2 — the
 * same axes the ceiling channels already cross). Both sit at the back edge of
 * the 2.6 m rear aisle with the zone fixtures behind them, so navigation is
 * untouched: base plate and skirting collar at the floor, a reveal band at
 * 2.86 m tying into the wall reveal line, capital plate under the beam.
 */
const buildColumns = (shell: Shell, m: ArchMaterials): void => {
  const z = -3.45;
  const receive = { receive: true } as const;
  for (const side of [-1, 1]) {
    const x = side * 6.2;
    shell.box(m.plaster, 0.3, 3.34, 0.3, x, 1.67, z, { cast: true, receive: true });
    shell.box(m.metalDark, 0.38, 0.014, 0.38, x, 0.007, z, receive);
    shell.box(m.skirting, 0.34, 0.12, 0.34, x, 0.06, z, receive);
    shell.box(m.metalDark, 0.312, 0.022, 0.312, x, 2.86, z, receive);
    shell.box(m.metalDark, 0.34, 0.02, 0.34, x, 3.33, z, receive);
  }
};

/* --------------------------------------------------------------- fittings */

/**
 * Wall-mounted electrical fittings: light switches at the entrance returns,
 * power sockets above the skirting — placed where a visitor would actually
 * reach for them, on plain plaster, away from the display fixtures.
 */
const buildFittings = (shell: Shell, m: ArchMaterials): void => {
  const receive = { receive: true } as const;
  // Two-gang switches on the room face of the portal returns (z 6.29).
  for (const side of [-1, 1]) {
    shell.box(m.plaster, 0.075, 0.12, 0.016, side * 3.95, 1.1, 6.283, receive);
    shell.box(m.metal, 0.03, 0.045, 0.01, side * 3.95, 1.1, 6.272, receive);
  }
  // Sockets on the side walls, proud of the plaster face at x ±11.
  const sideSockets: Array<[number, number, number]> = [
    [-11, 0.3, 1.2], [-11, 0.3, -4.6], [11, 0.3, -6.0], [11, 0.3, 5.4],
  ];
  for (const [wx, y, z] of sideSockets) {
    const face = Math.sign(wx);
    shell.box(m.plaster, 0.016, 0.12, 0.075, wx - face * 0.008, y, z, receive);
    shell.box(m.metalDark, 0.01, 0.05, 0.03, wx - face * 0.019, y, z, receive);
  }
  // One socket on the plain plaster of the back wall.
  shell.box(m.plaster, 0.075, 0.12, 0.016, -8.5, 0.3, -6.992, receive);
  shell.box(m.metalDark, 0.03, 0.05, 0.01, -8.5, 0.3, -6.979, receive);
};

/* ------------------------------------------------------------------- API */

/**
 * Build the whole architectural shell into one group.
 *
 * Returns the group and everything it owns; the room adds it to the scene and
 * the stage disposes `disposables` at teardown.
 */
/**
 * What stands beyond the storefront: ground, sky and distant massing.
 *
 * Through-glass views previously looked out onto the clear colour — a flat
 * wall of nothing that made the glazing read as a painted panel. Daylight has
 * to have somewhere to come *from*: a sidewalk under the threshold, a hazy
 * horizon and a few quiet blocks against a graded sky. Everything here is
 * unlit (`MeshBasicMaterial`, vertex colours, no textures) — the exterior is
 * already in full sun, it does not need the room's lights, it must not cast
 * into the room's shadow map, and it adds no bitmap to the photograph budget.
 */
const buildExterior = (group: THREE.Group, disposables: Array<{ dispose(): void }>): void => {
  const add = (mesh: THREE.Mesh, ...mats: THREE.Material[]): void => {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    disposables.push(mesh.geometry);
    mats.forEach((mat) => disposables.push(mat));
  };

  // Sidewalk: continues the floor plane out under the threshold.
  const groundMat = new THREE.MeshBasicMaterial({ color: 0xcac5bb });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(64, 26), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.004, ROOM.entranceZ + 13);
  add(ground, groundMat);

  // Sky: a two-row gradient from hazy horizon to clear daylight blue.
  const skyGeo = new THREE.PlaneGeometry(90, 44, 1, 1);
  const positions = skyGeo.attributes.position;
  const colors = new Float32Array(positions.count * 3);
  const horizon = new THREE.Color(0xf0eee6);
  const zenith = new THREE.Color(0x8fb8e2);
  const mixed = new THREE.Color();
  for (let i = 0; i < positions.count; i += 1) {
    const t = Math.min(1, Math.max(0, (positions.getY(i) + 22) / 44));
    mixed.copy(horizon).lerp(zenith, Math.pow(t, 0.8));
    colors[i * 3] = mixed.r;
    colors[i * 3 + 1] = mixed.g;
    colors[i * 3 + 2] = mixed.b;
  }
  skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const skyMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.rotation.y = Math.PI;
  sky.position.set(0, 12, ROOM.entranceZ + 24);
  add(sky, skyMat);

  // Distant massing — three quiet blocks so the horizon has a street edge.
  const blocks: Array<[number, number, number, number, number, number]> = [
    [-9, 17.5, 7, 6, 5, 0xb9b6ae],
    [-3.5, 21, 8, 7, 6, 0xa6abb1],
    [11.5, 16.5, 6, 4.5, 5, 0xc7c2b8],
  ];
  for (const [x, z, w, h, d, color] of blocks) {
    const mat = new THREE.MeshBasicMaterial({ color });
    const block = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    block.position.set(x, h / 2, z);
    add(block, mat);
  }
};

export const buildArchitecture = (env: THREE.Texture | null = null): ArchitectureBuild => {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];
  const shell = new Shell();
  const m = createArchMaterials(shell, env);

  buildFloor(shell, m);
  buildSkirting(shell, m);
  buildBackWall(shell, m);
  buildSideWalls(shell, m);
  buildEntrance(shell, m);
  buildCeiling(shell, m);
  buildColumns(shell, m);
  buildReception(shell, m);
  buildFittings(shell, m);

  shell.finish(group, disposables);
  buildExterior(group, disposables);
  return { group, disposables };
};
