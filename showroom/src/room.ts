/**
 * The building: the architectural shell plus the light that reveals it.
 *
 * Scale changed from the prototype's single bay (7 × 5.5 m) to a 22 × 14 m hall,
 * and then, in the architectural redevelopment, from four planes and a glowing
 * ceiling to a constructed interior — walls with thickness, a suspended ceiling
 * system, a tiled floor, an entrance storefront and a reception approach. The
 * shell itself now lives in `architecture.ts`; this file owns what the shell
 * needs from the room: the light rig and the shadow frustum.
 *
 * Three problems the lighting has to solve, carried over from the prototype and
 * still true of the new construction:
 *
 *   1. **A single shadow map cannot cover 22 m.** At the old frustum the shadow
 *      texel covered ~2 mm; stretched over the hall it would cover ~2 cm and every
 *      contact shadow would turn to mush. So the key light's shadow is a *moving
 *      frustum* that follows the camera's current department (see `focusShadow`),
 *      which keeps texel density where the customer is looking.
 *
 *   2. **One ambient light flattens a big room.** There is a hemisphere wash
 *      plus a cool north fill and two warm wall washes, so a zone at the far end
 *      still reads as a zone.
 *
 *   3. **Daylight has a direction.** The key light sits high on the entrance
 *      side, so light falls through the storefront — mullion shadows stripe the
 *      floor near the doors, and the room's shadows agree with its glass.
 *
 * The light *count* is deliberately unchanged (key + fill + two washes +
 * hemisphere): each light is per-fragment cost on the integrated-graphics
 * devices the quality ladder exists for.
 */

import * as THREE from 'three';
import type { Palette } from './models';
import { buildArchitecture } from './architecture';

export interface RoomParts {
  group: THREE.Group;
  keyLight: THREE.DirectionalLight;
  disposables: Array<{ dispose(): void }>;
  /** Moves the key light's shadow frustum to cover a point. */
  focusShadow: (x: number, z: number) => void;
}

export const buildRoom = (p: Palette, reducedMotion: boolean): RoomParts => {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];

  /* ------------------------------------------------------- the shell */
  const architecture = buildArchitecture(p.env);
  group.add(architecture.group);
  architecture.disposables.forEach((item) => disposables.push(item));

  /* ------------------------------------------------------------ lighting */

  // Daylight from the entrance side: high, warm-neutral, and the only shadow
  // caster in the room. Its direction never changes as the customer walks —
  // `focusShadow` moves the light *and* its target together so the sun stays
  // put and only the shadow frustum follows.
  const key = new THREE.DirectionalLight(0xfff2df, 2.35);
  key.position.set(-3.2, 6.4, 4.2);
  key.target.position.set(0, 0.9, -2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0012;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 3;
  // The frustum is deliberately tight — it tracks the viewed department rather
  // than covering the hall. See `focusShadow` below.
  const FRUSTUM = 5.2;
  key.shadow.camera.left = -FRUSTUM;
  key.shadow.camera.right = FRUSTUM;
  key.shadow.camera.top = FRUSTUM;
  key.shadow.camera.bottom = -FRUSTUM;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 26;
  group.add(key);
  group.add(key.target);

  // Cool bounce off the back of the hall — the north-light half of the scheme.
  const fill = new THREE.DirectionalLight(0xdfeaf6, 1.0);
  fill.position.set(5.5, 4.2, -4.5);
  group.add(fill);

  // Warm washes from the entrance corners, grazing the side walls so they read
  // as surfaces at the ends of a 22 m room instead of grey voids.
  const washLeft = new THREE.DirectionalLight(0xfff7ee, 0.55);
  washLeft.position.set(-9, 3.4, 5.5);
  group.add(washLeft);

  const washRight = new THREE.DirectionalLight(0xfff7ee, 0.55);
  washRight.position.set(9, 3.4, 5.5);
  group.add(washRight);

  // Reference lighting rather than a full IBL, which would be a texture download
  // this prototype does not need. The ground colour lifts ceiling undersides —
  // without it the suspended grid renders grey in a white room.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xe6e3dd, 1.05);
  group.add(hemi);

  /**
   * Aim the key light and its shadow frustum at a point on the floor.
   *
   * Both the light *and its target* move, which keeps the light direction
   * constant (the room's lighting does not swing as you walk) while the shadow
   * camera follows you. Moving only one of the two would change the angle and
   * make the room's shadows slide as departments are visited.
   */
  const focusShadow = (x: number, z: number): void => {
    const offset = new THREE.Vector3(-3.2, 6.4, 7.0);
    key.target.position.set(x, 0.9, z);
    key.position.set(x + offset.x, offset.y, z + offset.z);
    key.target.updateMatrixWorld();
    key.updateMatrixWorld();
    // The shadow camera reads the light's matrices; it needs the same nudge.
    key.shadow.camera.updateProjectionMatrix();
  };
  focusShadow(0, -2);

  void p;
  void reducedMotion;

  return { group, keyLight: key, disposables, focusShadow };
};

/**
 * A department identity panel — the physical nameplate above each zone.
 *
 * Text is not drawn here. The bar and the HUD carry names; a 3D text mesh would
 * need a font file (a download) and would still be unreadable at wide field of
 * view. Instead each zone gets a lit accent band, and the *HUD* says which zone
 * the camera is in. That is the honest division of labour between a 3D scene and
 * an interface.
 */
export const buildZoneAccent = (
  accentMaterial: THREE.Material, width: number,
): THREE.Mesh => {
  const band = new THREE.Mesh(new THREE.BoxGeometry(width, 0.03, 0.05), accentMaterial);
  band.position.set(0, 2.42, -0.02);
  return band;
};
