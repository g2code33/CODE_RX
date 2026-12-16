/**
 * The product model library.
 *
 * One builder per *kind* of device, not one per record. Seven departments hold 44
 * records; many share a physical form (three software editions are three boxes,
 * six accessories are six small objects). Building a model per record would be
 * 44 near-identical functions and 44 copies of the same geometry.
 *
 * Every model is assembled from primitives at run time. That is a deliberate
 * answer to the brief's licensing requirement: the provenance of every model is
 * this file. The cost is stated in the asset standard (`ASSET_STANDARD.md`):
 * these are simplified industrial forms with correct proportions, not
 * photogrammetric scans.
 *
 * Drawing-call discipline
 * -----------------------
 * A model is a `Group` of meshes. At 44 records × ~8 meshes each that is ~350
 * draws if nothing is shared, which is what actually kills a mobile GPU — not
 * triangle count. So each model is built once, then `mergeByMaterial()` collapses
 * it into one mesh per material. The merge is cached and shared by every record
 * of that kind, and the shared geometry is never disposed by a zone.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Palette {
  shell: THREE.MeshStandardMaterial;
  bezel: THREE.MeshStandardMaterial;
  screen: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  paper: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  /** Softer white for cable, paper and plastic packaging. */
  soft: THREE.MeshStandardMaterial;
  /**
   * PMREM studio environment, attached by the stage before anything builds.
   * Metal and glazing materials read it at creation so they compile with it —
   * assigning it after the fact recompiles shaders mid-flight (and mid-wait
   * for a customer's first chip).
   */
  env: THREE.Texture | null;
}

export const createPalette = (): Palette => ({
  shell: new THREE.MeshStandardMaterial({ color: 0xf2f1ee, roughness: 0.62, metalness: 0.04 }),
  bezel: new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.46, metalness: 0.28 }),
  screen: new THREE.MeshStandardMaterial({
    color: 0x0b1418, roughness: 0.16, metalness: 0.1,
    emissive: 0x11333d, emissiveIntensity: 0.55,
  }),
  metal: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.34, metalness: 0.82 }),
  paper: new THREE.MeshStandardMaterial({ color: 0xfbfaf7, roughness: 0.94, metalness: 0 }),
  accent: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.4, metalness: 0.1 }),
  wood: new THREE.MeshStandardMaterial({ color: 0xd8cdbe, roughness: 0.78, metalness: 0.02 }),
  soft: new THREE.MeshStandardMaterial({ color: 0xe8e6e1, roughness: 0.86, metalness: 0.02 }),
  env: null,
});

/* ------------------------------------------------------------- primitives */

const box = (
  w: number, h: number, d: number, material: THREE.Material,
  x = 0, y = 0, z = 0,
): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return mesh;
};

/**
 * A slab with softened edges.
 *
 * `BoxGeometry` corners read as untextured CAD under a soft key light. An
 * extruded rounded rectangle is the cheapest way to a premium silhouette.
 */
const slab = (
  w: number, h: number, d: number, material: THREE.Material, radius = 0.012,
): THREE.Mesh => {
  const r = Math.max(0.0015, Math.min(radius, Math.min(w, h) / 2 - 1e-4));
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
    depth: d, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004,
    bevelSegments: 2, curveSegments: 6,
  });
  geometry.center();
  const mesh = new THREE.Mesh(geometry, material);
  return mesh;
};

const cylinder = (
  rTop: number, rBottom: number, height: number, material: THREE.Material, segments = 18,
): THREE.Mesh => new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, height, segments), material);

/** Position a mesh and return it, so builders can stay expression-shaped. */
const at = (mesh: THREE.Object3D, x: number, y: number, z: number): THREE.Object3D => {
  mesh.position.set(x, y, z);
  return mesh;
};

/* ------------------------------------------------------- merge / caching */

/**
 * Collapse a group into one mesh per material.
 *
 * This is the single most important function for frame rate in this scene. A
 * 30-part desktop becomes 4 draws instead of 30, and because the merged result is
 * cached per model kind, all 44 records together cost a few dozen draws rather
 * than several hundred.
 *
 * Shadows and materials survive the merge; per-part transforms are baked into the
 * geometry, so the result must not be re-positioned afterwards — the caller wraps
 * it in its own group for placement.
 */
export const mergeByMaterial = (root: THREE.Object3D): THREE.Group => {
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.updateMatrixWorld(true);

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry.clone();
    // Merging requires identical vertex layouts; a cylinder and a box do not
    // agree on normals/uv ordering until both carry the same attribute set.
    if (!geometry.attributes.uv) {
      const count = geometry.attributes.position.count;
      geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    geometry.applyMatrix4(child.matrixWorld);
    const material = child.material as THREE.Material;
    const bucket = byMaterial.get(material);
    if (bucket) bucket.push(geometry);
    else byMaterial.set(material, [geometry]);
  });

  const group = new THREE.Group();
  byMaterial.forEach((geometries, material) => {
    // A single geometry needs no merge, and merging one item would still cost a
    // copy. Non-indexed and indexed buffers cannot be merged together either.
    const sameIndexState = geometries.every((g) => Boolean(g.index) === Boolean(geometries[0].index));
    let geometry: THREE.BufferGeometry;
    if (geometries.length === 1) {
      geometry = geometries[0];
    } else if (sameIndexState) {
      geometry = mergeGeometries(geometries, false) ?? geometries[0];
      geometries.forEach((g) => { if (g !== geometry) g.dispose(); });
    } else {
      // Mixed: force everything non-indexed so they share a layout.
      const flattened = geometries.map((g) => (g.index ? g.toNonIndexed() : g));
      geometry = mergeGeometries(flattened, false) ?? flattened[0];
      geometries.forEach((g) => { if (g !== geometry && !flattened.includes(g)) g.dispose(); });
      flattened.forEach((g) => { if (g !== geometry) g.dispose(); });
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  // The source geometries are no longer referenced by anything.
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) child.geometry.dispose();
  });
  return group;
};

/* ---------------------------------------------------------------- models */

type Builder = (p: Palette) => THREE.Object3D;

/** POS terminal: weighted base, short neck, tilted head, card slot. */
const posTerminal: Builder = (p) => {
  const g = new THREE.Group();
  const base = slab(0.26, 0.028, 0.2, p.shell, 0.012);
  g.add(at(base, 0, 0.014, 0));
  g.add(at(box(0.055, 0.2, 0.06, p.metal), 0, 0.13, -0.02));
  const head = new THREE.Group();
  head.position.set(0, 0.28, 0.01);
  head.rotation.x = -0.19;
  head.add(slab(0.3, 0.215, 0.028, p.shell, 0.014));
  head.add(at(box(0.264, 0.18, 0.004, p.screen), 0, 0.004, 0.017));
  head.add(at(box(0.09, 0.008, 0.012, p.bezel), 0, -0.096, -0.016));
  g.add(head);
  return g;
};

/** Receipt printer: body, lid, slot, and a slip emerging. */
const receiptPrinter: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.19, 0.13, 0.18, p.shell, 0.014), 0, 0.065, 0));
  g.add(at(slab(0.185, 0.028, 0.175, p.shell, 0.012), 0, 0.132, 0));
  g.add(at(box(0.1, 0.006, 0.02, p.bezel), 0, 0.148, 0.03));
  const slipGeometry = new THREE.PlaneGeometry(0.08, 0.11, 1, 4);
  const pos = slipGeometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    pos.setZ(i, ((y + 0.055) / 0.11) ** 2 * 0.04);
  }
  slipGeometry.computeVertexNormals();
  const slip = new THREE.Mesh(slipGeometry, new THREE.MeshStandardMaterial({
    color: 0xfbfaf7, roughness: 0.94, side: THREE.DoubleSide,
  }));
  g.add(at(slip, 0, 0.19, 0.02));
  slip.rotation.x = -0.16;
  return g;
};

/** Handheld scanner in a low cradle. */
const barcodeScanner: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.1, 0.042, 0.1, p.shell, 0.012), 0, 0.021, 0));
  const body = new THREE.Group();
  body.position.set(0, 0.1, 0);
  body.rotation.x = 0.12;
  body.add(at(cylinder(0.021, 0.026, 0.14, p.bezel, 18), 0, -0.03, 0));
  body.add(at(slab(0.075, 0.05, 0.045, p.bezel, 0.012), 0, 0.055, 0));
  body.add(at(box(0.05, 0.014, 0.004, p.accent), 0, 0.058, 0.024));
  g.add(body);
  return g;
};

/** Cash drawer: low metal box with a front lip. */
const cashDrawer: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.34, 0.11, 0.36, p.shell, 0.01), 0, 0.055, 0));
  g.add(at(box(0.3, 0.014, 0.01, p.bezel), 0, 0.098, 0.181));
  g.add(at(box(0.16, 0.07, 0.008, p.metal), 0, 0.055, 0.182));
  return g;
};

/** Customer-facing display on a short stand. */
const customerDisplay: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.14, 0.018, 0.12, p.shell, 0.01), 0, 0.009, 0));
  g.add(at(box(0.028, 0.16, 0.028, p.metal), 0, 0.09, 0));
  const head = new THREE.Group();
  head.position.set(0, 0.2, 0.01);
  head.rotation.x = -0.3;
  head.add(slab(0.18, 0.115, 0.022, p.shell, 0.01));
  head.add(at(box(0.155, 0.09, 0.004, p.screen), 0, 0, 0.014));
  g.add(head);
  return g;
};

/** A handheld POS device lying on a pad. */
const handPos: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.12, 0.01, 0.16, p.soft, 0.006), 0, 0.005, 0));
  const body = new THREE.Group();
  body.position.set(0, 0.028, 0);
  body.rotation.x = -0.28;
  body.add(slab(0.085, 0.018, 0.155, p.bezel, 0.008));
  body.add(at(box(0.062, 0.003, 0.07, p.screen), 0, 0.011, -0.02));
  g.add(body);
  return g;
};

/** Desktop computer: tower, monitor, keyboard, mouse. */
const desktopComputer: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.19, 0.42, 0.4, p.shell, 0.016), 0.3, 0.21, 0));
  g.add(at(box(0.002, 0.3, 0.26, p.bezel), 0.396, 0.22, 0));
  g.add(at(slab(0.2, 0.014, 0.14, p.metal, 0.012), -0.02, 0.007, 0));
  g.add(at(box(0.032, 0.17, 0.03, p.metal), -0.02, 0.09, -0.02));
  const panel = new THREE.Group();
  panel.position.set(-0.02, 0.26, 0.005);
  panel.rotation.x = -0.06;
  panel.add(slab(0.5, 0.31, 0.022, p.bezel, 0.01));
  panel.add(at(box(0.47, 0.28, 0.004, p.screen), 0, 0, 0.013));
  g.add(panel);
  g.add(at(slab(0.36, 0.012, 0.13, p.shell, 0.008), -0.02, 0.006, 0.24));
  const mouse = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), p.shell);
  mouse.scale.set(1, 0.55, 1.35);
  g.add(at(mouse, 0.26, 0.018, 0.25));
  return g;
};

/** A laptop, open at a working angle. */
const laptop: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.34, 0.016, 0.24, p.shell, 0.008), 0, 0.008, 0));
  g.add(at(box(0.28, 0.002, 0.1, p.bezel), 0, 0.017, 0.03));
  const lid = new THREE.Group();
  // Hinged at its *bottom edge*: the lid group sits on the hinge, and the slab is
  // lifted by half its height inside it. Rotating a slab about its own centre
  // dropped the far corner 9 cm below the desk, which the support check caught.
  lid.position.set(0, 0.016, -0.115);
  lid.rotation.x = 0.28;
  lid.add(at(slab(0.34, 0.225, 0.012, p.shell, 0.008), 0, 0.1125, 0));
  lid.add(at(box(0.31, 0.2, 0.003, p.screen), 0, 0.113, 0.008));
  g.add(lid);
  return g;
};

/** A tablet on a kick stand. */
const tablet: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.2, 0.022, 0.13, p.soft, 0.008), 0, 0.011, 0));
  const body = new THREE.Group();
  body.position.set(0, 0.13, 0);
  body.rotation.x = -0.22;
  body.add(slab(0.2, 0.27, 0.012, p.bezel, 0.01));
  body.add(at(box(0.183, 0.252, 0.003, p.screen), 0, 0, 0.008));
  g.add(body);
  return g;
};

/** A freestanding monitor. */
const monitor: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.26, 0.016, 0.17, p.metal, 0.01), 0, 0.008, 0));
  g.add(at(box(0.04, 0.2, 0.035, p.metal), 0, 0.11, -0.02));
  const panel = new THREE.Group();
  panel.position.set(0, 0.33, 0.005);
  panel.rotation.x = -0.05;
  panel.add(slab(0.56, 0.34, 0.024, p.bezel, 0.01));
  panel.add(at(box(0.53, 0.31, 0.004, p.screen), 0, 0, 0.014));
  g.add(panel);
  return g;
};

/** A UPS: a compact box with a front display strip. */
const ups: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.14, 0.2, 0.34, p.bezel, 0.01), 0, 0.1, 0));
  g.add(at(box(0.1, 0.03, 0.008, p.screen), 0, 0.15, 0.171));
  g.add(at(box(0.09, 0.05, 0.006, p.soft), 0, 0.09, 0.171));
  return g;
};

/** Keyboard and mouse as a pair. */
const keyboardMouse: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.4, 0.016, 0.14, p.shell, 0.008), 0, 0.008, 0));
  g.add(at(box(0.36, 0.003, 0.1, p.bezel), 0, 0.017, 0));
  const mouse = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), p.shell);
  mouse.scale.set(1, 0.55, 1.35);
  g.add(at(mouse, 0.28, 0.018, 0.02));
  return g;
};

/** A webcam on a small clip. */
const webcam: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.05, 0.012, 0.05, p.soft, 0.006), 0, 0.006, 0));
  const head = new THREE.Group();
  head.position.set(0, 0.05, 0);
  head.add(at(cylinder(0.03, 0.03, 0.035, p.bezel, 16), 0, 0, 0));
  head.rotation.x = Math.PI / 2;
  head.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.016, 16), p.screen), 0, 0, 0.019));
  g.add(head);
  return g;
};

/** A router: flat body, angled antennas. */
const router: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.22, 0.04, 0.15, p.bezel, 0.012), 0, 0.02, 0));
  for (const [x, tilt] of [[-0.07, -0.35], [0.07, 0.35]] as const) {
    const antenna = cylinder(0.006, 0.006, 0.16, p.bezel, 8);
    antenna.position.set(x, 0.11, -0.05);
    antenna.rotation.x = tilt;
    g.add(antenna);
  }
  g.add(at(box(0.06, 0.006, 0.004, p.accent), 0.06, 0.03, 0.077));
  return g;
};

/** A rack switch: long low box with a row of ports. */
const networkSwitch: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.42, 0.045, 0.16, p.bezel, 0.008), 0, 0.022, 0));
  for (let i = 0; i < 8; i += 1) {
    g.add(at(box(0.02, 0.018, 0.004, p.metal), -0.16 + i * 0.045, 0.022, 0.082));
  }
  g.add(at(box(0.012, 0.008, 0.004, p.accent), 0.18, 0.03, 0.082));
  return g;
};

/** A ceiling/wall access point: a flat disc on a bracket. */
const accessPoint: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(cylinder(0.09, 0.09, 0.026, p.shell, 24), 0, 0.013, 0));
  g.add(at(cylinder(0.03, 0.03, 0.008, p.bezel, 16), 0, 0.029, 0));
  g.add(at(box(0.05, 0.004, 0.004, p.screen), 0.05, 0.027, 0));
  return g;
};

/** A coiled/short cable bundle. */
const cables: Builder = (p) => {
  const g = new THREE.Group();
  const torus = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.012, 8, 20), p.bezel);
  torus.rotation.x = Math.PI / 2;
  g.add(at(torus, 0, 0.014, 0));
  g.add(at(box(0.05, 0.01, 0.02, p.metal), 0.07, 0.012, 0.02));
  return g;
};

/** A flash drive on a small rest. */
const flashDrive: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.03, 0.012, 0.075, p.bezel, 0.004), 0, 0.006, 0));
  g.add(at(box(0.018, 0.008, 0.016, p.metal), 0, 0.006, 0.045));
  return g;
};

/** An external hard drive. */
const externalHdd: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.1, 0.03, 0.14, p.bezel, 0.008), 0, 0.015, 0));
  g.add(at(box(0.06, 0.004, 0.004, p.accent), 0, 0.031, 0.05));
  return g;
};

/** A memory card. */
const memoryCard: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.03, 0.003, 0.024, p.bezel, 0.002), 0, 0.002, 0));
  g.add(at(box(0.012, 0.002, 0.006, p.metal), 0.008, 0.004, 0));
  return g;
};

/** A power bank on its side. */
const powerBank: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.07, 0.02, 0.14, p.shell, 0.008), 0, 0.01, 0));
  g.add(at(box(0.03, 0.004, 0.004, p.accent), 0, 0.021, 0.055));
  return g;
};

/** A multi-socket extension block. */
const extensionSocket: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.36, 0.045, 0.09, p.soft, 0.01), 0, 0.023, 0));
  for (let i = 0; i < 4; i += 1) {
    g.add(at(box(0.03, 0.004, 0.03, p.bezel), -0.12 + i * 0.08, 0.046, 0));
  }
  return g;
};

/** A charger brick. */
const charger: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.05, 0.055, 0.05, p.shell, 0.008), 0, 0.028, 0));
  g.add(at(box(0.012, 0.03, 0.012, p.metal), 0, 0.045, 0.03));
  return g;
};

/** Webcam and headset together. */
const headset: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.05, 0.012, 0.05, p.soft, 0.006), 0, 0.004, 0));
  // The band sits *on* the stand rather than through it: a half-torus centred at
  // 0.02 reached 7 cm below the base, so the whole headset appeared to float.
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.008, 8, 20, Math.PI), p.bezel);
  band.rotation.z = Math.PI;
  g.add(at(band, 0.14, 0.095, 0));
  g.add(at(cylinder(0.038, 0.038, 0.02, p.bezel, 16), 0.055, 0.095, 0));
  g.add(at(cylinder(0.038, 0.038, 0.02, p.bezel, 16), 0.225, 0.095, 0));
  return g;
};

/** An ink cartridge. */
const inkCartridge: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.07, 0.055, 0.05, p.bezel, 0.006), 0, 0.028, 0));
  g.add(at(box(0.05, 0.008, 0.006, p.accent), 0, 0.05, 0.026));
  return g;
};

/** A ream of A4 paper. */
const paperReam: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(box(0.21, 0.05, 0.297, p.paper), 0, 0.025, 0));
  g.add(at(box(0.19, 0.006, 0.21, p.soft), 0, 0.052, 0));
  return g;
};

/** A pack of thermal rolls. */
const thermalRolls: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(box(0.12, 0.02, 0.09, p.soft), 0, 0.01, 0));
  for (let i = 0; i < 3; i += 1) {
    g.add(at(cylinder(0.035, 0.035, 0.075, p.paper, 16), -0.035 + i * 0.036, 0.036, 0));
  }
  return g;
};

/** A floor-standing office printer: body, paper tray, output tray. */
const officePrinter: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.44, 0.28, 0.42, p.shell, 0.014), 0, 0.16, 0));
  g.add(at(box(0.4, 0.02, 0.34, p.bezel), 0, 0.31, 0.01));
  g.add(at(box(0.3, 0.012, 0.24, p.soft), 0, 0.325, 0.02));
  g.add(at(slab(0.38, 0.1, 0.3, p.soft, 0.01), 0, 0.03, 0.02));
  g.add(at(box(0.09, 0.05, 0.008, p.screen), 0.14, 0.235, 0.212));
  return g;
};

/** A software box — the physical form of a licence edition. */
const softwareBox: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.14, 0.19, 0.032, p.shell, 0.006), 0, 0.095, 0));
  g.add(at(box(0.115, 0.15, 0.003, p.accent), 0, 0.1, 0.017));
  g.add(at(box(0.075, 0.012, 0.002, p.paper), 0, 0.045, 0.019));
  return g;
};

/** A package: a crate of coordinated equipment, presented as one honest block. */
const packageCrate: Builder = (p) => {
  const g = new THREE.Group();
  g.add(at(slab(0.52, 0.16, 0.4, p.soft, 0.01), 0, 0.08, 0));
  g.add(at(box(0.48, 0.002, 0.36, p.shell), 0, 0.161, 0));
  // A strap and a label — the two details that read as "sealed package".
  g.add(at(box(0.05, 0.168, 0.41, p.wood), 0, 0.081, 0));
  g.add(at(box(0.16, 0.09, 0.003, p.paper), 0, 0.09, 0.202));
  return g;
};

/**
 * A service information station — the honest form for a service.
 *
 * The brief is explicit: do not represent services as fake physical products.
 * A service is a screen on a stand, and that is what this is: a plinth, a live
 * display panel and a printed panel beneath it. No invented hardware.
 */
const serviceStation: Builder = (p) => {
  const g = new THREE.Group();
  // Plinth.
  g.add(at(slab(0.34, 0.02, 0.26, p.shell, 0.01), 0, 0.01, 0));
  g.add(at(slab(0.06, 0.34, 0.06, p.metal, 0.01), 0, 0.19, -0.02));
  // Screen.
  const head = new THREE.Group();
  head.position.set(0, 0.42, 0);
  head.rotation.x = -0.16;
  head.add(slab(0.46, 0.3, 0.026, p.bezel, 0.01));
  head.add(at(box(0.43, 0.27, 0.004, p.screen), 0, 0, 0.015));
  g.add(head);
  // An information panel on the plinth face.
  g.add(at(box(0.26, 0.09, 0.004, p.paper), 0, 0.075, 0.132));
  return g;
};

/**
 * A wall-mounted technology display.
 *
 * Every department needs one: it is how a zone announces itself without floating
 * text, and how a product category with no distinct physical form (software,
 * services) still gets a physical presence.
 */
const wallPanel: Builder = (p) => {
  const g = new THREE.Group();
  g.add(slab(0.9, 0.54, 0.04, p.bezel, 0.014));
  g.add(at(box(0.86, 0.5, 0.004, p.screen), 0, 0, 0.023));
  return g;
};

export const builders = {
  posTerminal,
  receiptPrinter,
  barcodeScanner,
  cashDrawer,
  customerDisplay,
  handPos,
  desktopComputer,
  laptop,
  tablet,
  monitor,
  ups,
  keyboardMouse,
  webcam,
  router,
  networkSwitch,
  accessPoint,
  cables,
  flashDrive,
  externalHdd,
  memoryCard,
  powerBank,
  extensionSocket,
  charger,
  headset,
  inkCartridge,
  paperReam,
  thermalRolls,
  officePrinter,
  softwareBox,
  packageCrate,
  serviceStation,
  wallPanel,
} as const;

export type ModelName = keyof typeof builders;

/**
 * Merged-model cache.
 *
 * One merged group per model kind, reused by every record that shares it. The
 * cache is module-level on purpose: it is keyed by model *kind*, not by scene, so
 * two zones showing the same printer share one geometry. `disposeModels()` is
 * called by the stage on teardown, once, after every zone has released its
 * references.
 */
const mergedCache = new Map<ModelName, THREE.Group>();

export const getModel = (name: ModelName, palette: Palette): THREE.Group => {
  const cached = mergedCache.get(name);
  if (cached) {
    // Clones share geometry and materials, which is the point: N records of the
    // same kind cost one buffer set on the GPU and one draw call each.
    return cached.clone(true);
  }
  const built = mergeByMaterial(builders[name](palette));
  mergedCache.set(name, built);
  return built.clone(true);
};

/** Every distinct geometry and material currently held by the cache. */
export const disposeModels = (): void => {
  mergedCache.forEach((group) => {
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((material) => {
        // Textures are owned by the palette, which the stage disposes separately.
        material?.dispose();
      });
    });
  });
  mergedCache.clear();
};

/** How many distinct model kinds have been built — used by the perf report. */
export const modelCacheSize = (): number => mergedCache.size;
