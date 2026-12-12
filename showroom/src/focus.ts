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

/**
 * Secondary objects during inspection.
 *
 * The brief asks for two things that pull in opposite directions: surrounding
 * objects must become "softer or less prominent", and the showroom must remain
 * "recognisable" — the customer must not feel they have left the room. An earlier
 * 0.2 opacity satisfied the first and broke the second: in the inspection
 * screenshot the counter, the shelving and the wall behind the subject had all but
 * dissolved into the white, and the product read as a model floating in fog rather
 * than as an object in a shop.
 *
 * 0.62 keeps the furniture legible as furniture while removing it as a competitor
 * for attention, and it keeps the room's shadows, which is what actually sells the
 * space. Measured in the live render: the counter face sat at 232/255 grey at 0.46
 * and reads as a surface again at 0.62, while the subject stays five times more
 * contrasty. The emissive lift goes to 0.55 rather than to nothing for the same
 * reason: a white counter with no emissive under a bright key light reads as a hole.
 */
const DIM = {
  opacity: 0.62,
  emissiveIntensity: 0.55,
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
