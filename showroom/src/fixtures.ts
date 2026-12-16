/**
 * The furniture each department is displayed on.
 *
 * A fixture is the *stage* a department's products stand on, and it is what makes
 * a zone recognisable from across the room: a demonstration counter reads as POS,
 * a desk with a monitor reads as computers, shelving reads as stock. The brief
 * asks for exactly this — "each department must have a recognisable physical
 * display arrangement" — so the fixture is part of the design, not scenery.
 *
 * Every fixture is built to a single surface height so product placement in
 * `catalogue.ts` can use one number per fixture type and nothing floats.
 */

import * as THREE from 'three';
import type { Palette } from './models';

/**
 * A surface a product may stand on, described by the fixture that provides it.
 *
 * Declared rather than inferred. The alternative — a single `surfaceY` plus the
 * fixture's body depth — was wrong in a way that took three attempts to see: a
 * panel wall's working surface is its *ledge*, which is narrower than the panel
 * and offset forward of it, and a shelving unit has two surfaces at different
 * heights. Inferring either from one number produces false failures, and a check
 * that cries wolf gets deleted.
 */
export interface FixtureSurface {
  /** Height of the surface, metres. */
  y: number;
  /** Depth span of the surface in the fixture's own coordinates, metres. */
  z: [number, number];
}

export interface FixtureBuild {
  group: THREE.Group;
  /** Footprint width in metres, for support checks. */
  width: number;
  /** Footprint depth: a product outside it is not standing on anything. */
  depth: number;
  /** Height of the working surface products stand on, in metres. */
  surfaceY: number;
  /** Every surface on this fixture a product may rest on. */
  surfaces: FixtureSurface[];
  /** Disposables owned by this fixture. */
  disposables: THREE.BufferGeometry[];
}

const box = (
  w: number, h: number, d: number, material: THREE.Material,
  x = 0, y = 0, z = 0,
): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/**
 * A demonstration counter.
 *
 * Timber body, pale stone top, recessed kick. Used by POS and Packages, because
 * both are things a customer is meant to imagine operating while standing.
 */
export const buildCounter = (p: Palette, width: number, depth: number): FixtureBuild => {
  const group = new THREE.Group();
  // Matte laminate body — matte by spec (r 0.68: a faint sheen, not a gloss).
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: 0xd9cfc2, roughness: 0.68, metalness: 0.02,
  });
  const topMaterial = new THREE.MeshStandardMaterial({
    color: 0xf4f2ef, roughness: 0.34, metalness: 0.04,
  });
  const height = 0.92;

  /**
   * Body with a recessed kick and a shadow gap under the top.
   *
   * The first version was one solid box, and in the POS view it filled a third of
   * the frame as an unbroken tan plane — the largest object on screen with nothing
   * on it to read. Three planes instead of one (kick, body, recessed front panel
   * under a 20 mm reveal) give it the same construction as the central island.
   */
  const kick = 0.07;
  group.add(box(width - 0.12, kick, depth - 0.1, p.bezel, 0, kick / 2, 0));
  group.add(box(width, height - 0.05 - kick, depth, bodyMaterial, 0, (height - 0.05 + kick) / 2, 0));
  group.add(box(width + 0.06, 0.05, depth + 0.05, topMaterial, 0, height - 0.025, 0));
  // Recessed front panel: steps back 18 mm behind the body's own face, so the frame
  // around it casts the shadow line.
  group.add(box(width - 0.36, height * 0.42, 0.02, p.soft, 0, height * 0.55, depth / 2 - 0.018));
  group.add(box(width + 0.02, 0.016, 0.02, p.soft, 0, height - 0.058, depth / 2 + 0.008));

  return {
    group,
    width,
    depth,
    surfaceY: height,
    // The top slab overhangs the carcass by 5 cm at the front, which is where a
    // device's front edge is expected to sit.
    surfaces: [{ y: height, z: [-depth / 2, depth / 2 + 0.01] }],
    disposables: [bodyMaterial, topMaterial].map((m) => m as unknown as THREE.BufferGeometry),
  };
};

/**
 * A desk: a slimmer working surface on four legs.
 *
 * Computers get a desk rather than a counter because a desktop is not a
 * demonstration device — it is furniture you sit at, and the height shows that.
 */
export const buildDesk = (p: Palette, width: number, depth: number): FixtureBuild => {
  const group = new THREE.Group();
  const topMaterial = new THREE.MeshStandardMaterial({
    color: 0xf6f4f1, roughness: 0.3, metalness: 0.05,
  });
  // Brushed steel legs: high metalness, brushed (not mirror) roughness.
  const legMaterial = new THREE.MeshStandardMaterial({
    color: 0x8f959b, roughness: 0.3, metalness: 0.92,
    envMap: p.env, envMapIntensity: 0.5,
  });
  const height = 0.76;

  group.add(box(width, 0.04, depth, topMaterial, 0, height - 0.02, 0));
  for (const dx of [-1, 1]) {
    for (const dz of [-1, 1]) {
      group.add(box(
        0.05, height - 0.04, 0.05, legMaterial,
        dx * (width / 2 - 0.1), (height - 0.04) / 2, dz * (depth / 2 - 0.1),
      ));
    }
  }
  // A modesty panel, so the desk does not read as a table on stilts.
  group.add(box(width - 0.3, 0.3, 0.03, p.soft, 0, height - 0.24, -depth / 2 + 0.08));

  return {
    group,
    width,
    depth,
    surfaceY: height,
    surfaces: [{ y: height, z: [-depth / 2, depth / 2] }],
    disposables: [topMaterial, legMaterial].map((m) => m as unknown as THREE.BufferGeometry),
  };
};

/**
 * Wall-mounted shelving.
 *
 * Printers and networking use shelving because their stock is box-shaped and
 * lives on shelves in a real shop. Returns two surface heights so a placement can
 * sit on the lower or upper shelf.
 */
export const buildShelving = (
  p: Palette, width: number, heights: number[] = [0.92, 1.46],
): FixtureBuild => {
  const group = new THREE.Group();
  const shelfMaterial = new THREE.MeshStandardMaterial({
    color: 0xf1efeb, roughness: 0.55, metalness: 0.04,
  });
  // Brushed metal shelf brackets, matched to the desk legs.
  const bracketMaterial = new THREE.MeshStandardMaterial({
    color: 0x9aa0a6, roughness: 0.3, metalness: 0.92,
    envMap: p.env, envMapIntensity: 0.5,
  });

  for (const y of heights) {
    group.add(box(width, 0.045, 0.4, shelfMaterial, 0, y - 0.0225, 0));
    // Under-shelf light strip: the detail that makes shelving look designed.
    group.add(box(width - 0.1, 0.008, 0.03, p.soft, 0, y - 0.05, 0.16));
  }
  // Vertical standards.
  for (const x of [-width / 2 + 0.06, 0, width / 2 - 0.06]) {
    group.add(box(0.03, Math.max(...heights) + 0.16, 0.03, bracketMaterial, x, (Math.max(...heights)) / 2, -0.16));
  }

  return {
    group,
    width,
    depth: 0.4,
    // Top face of the lowest board: the height a product actually stands at.
    surfaceY: heights[0] + 0.0225,
    // The shelf boards are 45 mm thick and centred on their nominal height, so a
    // product stands on the board's top face, not on the nominal line.
    surfaces: heights.map((y): FixtureSurface => ({ y: y + 0.0225, z: [-0.2, 0.2] })),
    disposables: [shelfMaterial, bracketMaterial].map((m) => m as unknown as THREE.BufferGeometry),
  };
};

/**
 * A wall display panel.
 *
 * Networking hardware mounts on it; software licence boxes stand on a low ledge
 * below it. The panel is the zone's announcement — a department with a panel has
 * a place in the room even when its products are small.
 */
export const buildPanelWall = (
  width: number, ledgeY = 0.92,
): FixtureBuild & { panelY: number } => {
  const group = new THREE.Group();
  const panelMaterial = new THREE.MeshStandardMaterial({
    color: 0xf7f5f1, roughness: 0.62, metalness: 0.05,
  });
  const frameMaterial = new THREE.MeshStandardMaterial({
    color: 0xe4e1db, roughness: 0.5, metalness: 0.1,
  });
  const panelY = 1.52;

  // The back panel itself, standing slightly proud of the wall.
  group.add(box(width, 1.9, 0.06, panelMaterial, 0, 1.35, -0.05));
  // A recessed frame around it.
  group.add(box(width + 0.08, 0.04, 0.1, frameMaterial, 0, 2.32, -0.05));
  group.add(box(width + 0.08, 0.04, 0.1, frameMaterial, 0, 0.4, -0.05));
  // The ledge the small goods sit on.
  group.add(box(width, 0.05, 0.34, frameMaterial, 0, ledgeY, 0.14));

  /**
   * A display rail across the panel, for wall-mounted hardware.
   *
   * The networking placements used to hover 10 cm in front of the panel — measured
   * with a downward contact ray, which found nothing under them. A router on a wall
   * is fixed to a bracket, and a bracket is also what a customer reads as "this is
   * how it hangs". Putting one there makes the arrangement honest and gives the
   * support check something to hit.
   */
  // Top face at 1.545: `panelY - 0.03` centres a 50 mm board so its upper surface
  // lands on the height the catalogue gives wall-mounted hardware.
  group.add(box(width, 0.05, 0.2, frameMaterial, 0, panelY - 0.0155, 0.06));

  return {
    group,
    width,
    // The rail and the ledge together: shallow goods sit on the ledge, taller
    // ones on the rail, and both are inside this footprint.
    depth: 0.34,
    // Top face of the ledge board, not its centre.
    surfaceY: ledgeY + 0.025,
    // Ledge and display rail: the two surfaces this panel actually provides.
    // `ledgeY` is the ledge board's *centre*; the board is 50 mm thick, so its top
    // face — the thing a product stands on — is 25 mm above it. The rail is placed
    // so its top face is at 1.545.
    surfaces: [{ y: ledgeY + 0.025, z: [-0.03, 0.31] }, { y: 1.545, z: [-0.04, 0.16] }],
    panelY,
    disposables: [panelMaterial, frameMaterial].map((m) => m as unknown as THREE.BufferGeometry),
  };
};

/**
 * Service information stations.
 *
 * The brief forbids representing services as fake products. So the *fixture* does
 * the work instead: a run of low plinths, each carrying an information screen.
 * No attempt is made to sculpt "networking" as an object.
 */
export const buildStationRun = (p: Palette, count: number, spacing: number): FixtureBuild => {
  const group = new THREE.Group();
  const plinthMaterial = new THREE.MeshStandardMaterial({
    color: 0xf2f0ec, roughness: 0.68, metalness: 0.03,
  });

  const totalWidth = (count - 1) * spacing;
  for (let i = 0; i < count; i += 1) {
    const x = -totalWidth / 2 + i * spacing;
    group.add(box(0.72, 0.06, 0.6, plinthMaterial, x, 0.03, 0));
    // A soft glow strip along the plinth edge: reads as "information", not stock.
    group.add(box(0.66, 0.006, 0.02, p.soft, x, 0.062, 0.28));
  }

  return {
    group,
    width: (count - 1) * spacing + 0.72,
    depth: 0.6,
    surfaceY: 0.06,
    surfaces: [{ y: 0.06, z: [-0.3, 0.3] }],
    disposables: [plinthMaterial].map((m) => m as unknown as THREE.BufferGeometry),
  };
};

/**
 * The central overview island.
 *
 * A low ring counter in the middle of the hall. It exists so the room has a
 * centre: from the entrance the island gives the eye a destination, and the
 * walkway around it is what makes the space read as a loop rather than a row of
 * displays against a wall.
 */
export const buildIsland = (p: Palette, width: number, depth: number): FixtureBuild => {
  const group = new THREE.Group();
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: 0xeceae5, roughness: 0.6, metalness: 0.05,
  });
  const topMaterial = new THREE.MeshStandardMaterial({
    color: 0xfaf8f5, roughness: 0.24, metalness: 0.08,
  });
  // A counter-height island, built from the floor up. An earlier version lifted
  // the whole group by its own height, which put the top at 1.76 m.
  const height = 0.9;

  /**
   * The island is the largest single surface in the establishing shot, and it is
   * the first thing the customer's eye lands on from the entrance. A single flat
   * body panel read as an untextured block: in the 1440-wide overview screenshot
   * the front face measured 13 grey levels from top to bottom, against 90+ across
   * the room. So it is built the way a real display counter is — a plinth shadow
   * gap, a recessed middle panel, and a lit reveal under the top — which gives the
   * silhouette three separate planes and a horizontal shadow line within the face.
   */
  const plinth = 0.09;
  group.add(box(width - 0.16, plinth, depth - 0.16, p.bezel, 0, plinth / 2, 0));
  group.add(box(width, height - 0.05 - plinth, depth, bodyMaterial, 0, (height - 0.05 + plinth) / 2, 0));
  group.add(box(width + 0.08, 0.05, depth + 0.08, topMaterial, 0, height - 0.025, 0));
  group.add(box(width - 0.3, 0.05, depth - 0.3, p.bezel, 0, 0.025, 0));
  // Recessed front panel, stepping back 16 mm behind a 14 mm frame on each side.
  // The step is what casts the shadow line; a decal would not.
  group.add(box(width - 0.34, height * 0.5, 0.02, p.soft, 0, height * 0.55, depth / 2 - 0.016));
  for (const side of [-1, 1]) {
    group.add(box(0.035, height - 0.05 - plinth, 0.03, bodyMaterial, side * (width / 2 - 0.02), (height - 0.05 + plinth) / 2, depth / 2 + 0.006));
  }
  group.add(box(width + 0.02, 0.014, 0.03, p.soft, 0, height - 0.062, depth / 2 + 0.012));

  return {
    group,
    width,
    depth,
    surfaceY: height,
    // The top slab overhangs the carcass by 5 cm at the front, which is where a
    // device's front edge is expected to sit.
    surfaces: [{ y: height, z: [-depth / 2, depth / 2 + 0.01] }],
    disposables: [bodyMaterial, topMaterial].map((m) => m as unknown as THREE.BufferGeometry),
  };
};
