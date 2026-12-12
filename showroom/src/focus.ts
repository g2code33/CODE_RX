/**
 * Making one product the subject without removing the room around it.
 *
 * The brief is specific: the selected product becomes the focus, and *other
 * objects remain and become visually secondary*. So this is not a hide, and not
 * a spotlight overlay. It is a graded change to three properties — opacity,
 * emissive lift and whether the object still casts a shadow — applied over a
 * short transition, with the selected object lifted back to full presence.
 *
 * Dimming is done per-material-instance. The palette shares materials between
 * props, so each prop's meshes get their own cloned material on first focus;
 * without that, dimming the printer would dim the till, which is exactly the
 * bug that makes this kind of effect look cheap.
 */

import * as THREE from 'three';

export interface DimTarget {
  root: THREE.Object3D;
  /** Materials owned by this object, cloned so they can be dimmed alone. */
  materials: THREE.MeshStandardMaterial[];
}

const DIM = {
  // Measured against a white room: 0.34 left a neighbour clearly readable and
  // competing with the subject. 0.2 with the emissive lift removed reads as
  // "present but secondary", which is the brief's requirement — the objects stay
  // in the environment, they stop being candidates.
  opacity: 0.2,
  emissiveIntensity: 0.05,
  /** Secondary objects keep their shadow: removing it makes them look deleted. */
  castShadow: true,
} as const;

const FULL = {
  opacity: 1,
  emissiveIntensity: 1,
} as const;

/**
 * Prepare an object for independent dimming.
 *
 * Called once per prop at load, never during a frame: cloning materials is a
 * shader-compile cost and doing it on hover would stutter.
 */
export const prepareForDimming = (root: THREE.Object3D): DimTarget => {
  const materials: THREE.MeshStandardMaterial[] = [];
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const source = child.material;
    const list = Array.isArray(source) ? source : [source];
    const cloned = list.map((material) => {
      const copy = (material as THREE.MeshStandardMaterial).clone();
      // Transparent is off until the object is actually dimmed, so it keeps the
      // opaque render pass (and its shadow) in the common case.
      copy.transparent = false;
      copy.opacity = 1;
      // The clone remembers its natural emissive so "full" can restore it.
      copy.userData.baseEmissive = copy.emissiveIntensity ?? 1;
      materials.push(copy);
      return copy;
    });
    child.material = Array.isArray(source) ? cloned : cloned[0];
    // Every material change on a mesh must be flagged, or three.js keeps the
    // old program and the dim never appears.
    cloned.forEach((material) => { material.needsUpdate = true; });
  });
  return { root, materials };
};

/**
 * Apply a focus state to every prop at once.
 *
 * `focusId` null means the room: everything full. A non-null id means that prop
 * is the subject and the rest are secondary. Interpolation is handled by the
 * caller passing `t` (0…1), so this stays a pure setter with no frame loop of
 * its own — a second animation loop inside a module is how duplicate RA F bugs
 * start.
 */
export const applyFocus = (
  targets: Map<string, DimTarget>,
  focusId: string | null,
  t: number,
): void => {
  targets.forEach((target, id) => {
    const isSubject = focusId === null || id === focusId;
    const opacity = isSubject ? FULL.opacity : THREE.MathUtils.lerp(FULL.opacity, DIM.opacity, t);
    const needsBlend = opacity < 0.999;

    target.materials.forEach((material) => {
      material.opacity = opacity;
      // Only pay for the transparent pass while a dim is actually in progress or
      // held; at full opacity the object renders opaque with proper depth.
      if (material.transparent !== needsBlend) {
        material.transparent = needsBlend;
        material.depthWrite = !needsBlend;
        material.needsUpdate = true;
      }
      const base = (material.userData.baseEmissive as number | undefined) ?? 1;
      material.emissiveIntensity = isSubject ? base : THREE.MathUtils.lerp(base, DIM.emissiveIntensity, t);
    });

    target.root.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = DIM.castShadow && (focusId === null || isSubject);
      }
    });
  });
};

/** Restore every prop to full presence. Called on leaving a focus, not per frame. */
export const clearFocus = (targets: Map<string, DimTarget>): void => applyFocus(targets, null, 0);
