/**
 * The props in the room, built from primitives.
 *
 * Why procedural and not GLB files
 * --------------------------------
 * Every model here is constructed from three.js geometry at run time. There are
 * no downloaded meshes, no purchased asset packs and no third-party licence to
 * verify — which is the honest answer to "use properly licensed, original or
 * otherwise approved assets": these are original, and their provenance is this
 * file. The cost is that they are simplified industrial shapes rather than
 * photogrammetric scans; the saving is that the entire product set is ~0 bytes
 * of model download and the prototype proves the *architecture* rather than a
 * vendor's asset pipeline.
 *
 * Materials are deliberately few and shared. A material is created once and
 * passed into every builder that needs it, because `dispose()` on a shared
 * material must happen exactly once — disposing per-mesh would blank the room.
 */

import * as THREE from 'three';

export interface Palette {
  shell: THREE.MeshStandardMaterial;
  bezel: THREE.MeshStandardMaterial;
  screen: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  paper: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
}

/** Every material the room and props use, created once and disposed once. */
export const createPalette = (): Palette => ({
  // Warm off-white casing — the showroom's own product language.
  shell: new THREE.MeshStandardMaterial({ color: 0xf2f1ee, roughness: 0.62, metalness: 0.04 }),
  // Near-black for bezels and grilles.
  bezel: new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.46, metalness: 0.28 }),
  // Unlit-looking glass. Emissive so it reads as a live screen without a light.
  screen: new THREE.MeshStandardMaterial({
    color: 0x0b1418, roughness: 0.16, metalness: 0.1,
    emissive: 0x11333d, emissiveIntensity: 0.55,
  }),
  metal: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.34, metalness: 0.82 }),
  paper: new THREE.MeshStandardMaterial({ color: 0xfbfaf7, roughness: 0.94, metalness: 0 }),
  accent: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.4, metalness: 0.1 }),
  wood: new THREE.MeshStandardMaterial({ color: 0xd8cdbe, roughness: 0.78, metalness: 0.02 }),
});

const box = (
  w: number, h: number, d: number,
  material: THREE.Material,
  x = 0, y = 0, z = 0,
): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/**
 * A rounded-edge slab, approximated by a shallow extruded shape.
 *
 * `BoxGeometry` gives hard 90° corners that read as untextured CAD under a
 * soft key light; the showroom brief asks for a premium product language, and
 * the single cheapest way to get it is to soften the silhouette.
 */
const slab = (
  w: number, h: number, d: number,
  material: THREE.Material,
  radius = 0.012,
): THREE.Mesh => {
  const r = Math.min(radius, Math.min(w, h) / 2 - 1e-4);
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: d, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 6,
  });
  geometry.center();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/* ------------------------------------------------------------------ props */

/** A touch POS terminal: weighted base, short neck, tilted head. */
export const posTerminal = (p: Palette): THREE.Group => {
  const group = new THREE.Group();
  const base = slab(0.26, 0.028, 0.2, p.shell, 0.012);
  base.position.y = 0.014;
  group.add(base);

  const neck = box(0.055, 0.2, 0.06, p.metal, 0, 0.13, -0.02);
  group.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.28, 0.01);
  head.rotation.x = -0.19;
  const shell = slab(0.3, 0.215, 0.028, p.shell, 0.014);
  head.add(shell);
  // The screen sits just proud of the casing so it catches a specular edge.
  const glass = box(0.264, 0.18, 0.004, p.screen, 0, 0.004, 0.017);
  head.add(glass);
  group.add(head);

  // A card slot, because a till without one is a tablet on a stick.
  const slot = box(0.09, 0.008, 0.012, p.bezel, 0, 0.006, -0.016);
  slot.position.y = -0.096;
  head.add(slot);
  return group;
};

/** A receipt printer: body, lid, paper slot, and a slip emerging. */
export const receiptPrinter = (p: Palette): THREE.Group => {
  const group = new THREE.Group();
  const body = slab(0.19, 0.13, 0.18, p.shell, 0.014);
  body.position.y = 0.065;
  group.add(body);

  const lid = slab(0.185, 0.028, 0.175, p.shell, 0.012);
  lid.position.set(0, 0.132, 0);
  group.add(lid);

  // The slip. Slightly curved away from the slot, which is what paper does.
  const slipGeometry = new THREE.PlaneGeometry(0.08, 0.11, 1, 6);
  const pos = slipGeometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    // Bend increases with height above the slot.
    pos.setZ(i, Math.pow((y + 0.055) / 0.11, 2) * 0.05);
  }
  slipGeometry.computeVertexNormals();
  const slip = new THREE.Mesh(slipGeometry, p.paper);
  slip.material.side = THREE.DoubleSide;
  slip.position.set(0, 0.19, 0.02);
  slip.rotation.x = -0.16;
  slip.castShadow = true;
  group.add(slip);

  const slot = box(0.1, 0.006, 0.02, p.bezel, 0, 0.148, 0.03);
  group.add(slot);
  return group;
};

/** A handheld barcode scanner, resting in a low stand. */
export const barcodeScanner = (p: Palette): THREE.Group => {
  const group = new THREE.Group();

  const cradle = slab(0.1, 0.042, 0.1, p.shell, 0.012);
  cradle.position.y = 0.021;
  group.add(cradle);

  const body = new THREE.Group();
  body.position.set(0, 0.11, 0);
  body.rotation.x = 0.12;

  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.026, 0.14, 20), p.bezel);
  handle.position.y = -0.03;
  handle.castShadow = true;
  body.add(handle);

  const head = slab(0.075, 0.05, 0.045, p.bezel, 0.012);
  head.position.y = 0.055;
  body.add(head);

  // The window the beam leaves through.
  const window_ = box(0.05, 0.014, 0.004, p.accent, 0, 0.058, 0.024);
  body.add(window_);
  group.add(body);
  return group;
};

/** A business desktop: case, monitor, keyboard, mouse. */
export const desktop = (p: Palette): THREE.Group => {
  const group = new THREE.Group();

  // Tower, standing on the desk beside the monitor.
  const tower = slab(0.19, 0.42, 0.4, p.shell, 0.016);
  tower.position.set(0.3, 0.21, 0);
  group.add(tower);
  const grille = box(0.002, 0.3, 0.26, p.bezel, 0.396, 0.22, 0);
  group.add(grille);

  // Monitor: foot, stem, panel.
  const foot = slab(0.2, 0.014, 0.14, p.metal, 0.012);
  foot.position.set(-0.02, 0.007, 0);
  group.add(foot);
  const stem = box(0.032, 0.17, 0.03, p.metal, -0.02, 0.09, -0.02);
  group.add(stem);

  const panel = new THREE.Group();
  panel.position.set(-0.02, 0.26, 0.005);
  panel.rotation.x = -0.06;
  const bezel = slab(0.5, 0.31, 0.022, p.bezel, 0.01);
  panel.add(bezel);
  const glass = box(0.47, 0.28, 0.004, p.screen, 0, 0, 0.013);
  panel.add(glass);
  group.add(panel);

  // Keyboard and mouse on the desk in front.
  const keys = slab(0.36, 0.012, 0.13, p.shell, 0.008);
  keys.position.set(-0.02, 0.006, 0.24);
  group.add(keys);
  const mouse = new THREE.Mesh(new THREE.SphereGeometry(0.032, 16, 12), p.shell);
  mouse.scale.set(1, 0.55, 1.35);
  mouse.position.set(0.26, 0.018, 0.25);
  mouse.castShadow = true;
  group.add(mouse);
  return group;
};

/** The wall-mounted technology display. */
export const wallDisplay = (p: Palette): THREE.Group => {
  const group = new THREE.Group();
  const bezel = slab(1.16, 0.68, 0.045, p.bezel, 0.014);
  group.add(bezel);
  const glass = box(1.11, 0.63, 0.004, p.screen, 0, 0, 0.026);
  group.add(glass);
  return group;
};

/**
 * A display plinth — the low white platform a counter product stands on.
 *
 * Kept in the room rather than in each prop because the brief is about
 * *fixtures*: the product sits on something designed, not on a bare shelf.
 */
export const plinth = (
  p: Palette, width: number, depth: number, height = 0.03,
): THREE.Mesh => {
  const mesh = slab(width, height, depth, p.shell, 0.008);
  mesh.position.y = height / 2;
  return mesh;
};

export const builders = {
  posTerminal,
  receiptPrinter,
  barcodeScanner,
  desktop,
  wallDisplay,
} as const;
