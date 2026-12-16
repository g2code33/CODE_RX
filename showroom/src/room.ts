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
  /**
   * The architectural fixture lights — reception feature, linear channels,
   * track spots. Quality-dependent: the stage switches them off below the
   * balanced tier so integrated-graphics devices keep the base rig only.
   */
  fixtureLights: THREE.Light[];
}

export const buildRoom = (p: Palette, reducedMotion: boolean): RoomParts => {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];

  /* ------------------------------------------------------- the shell */
  const architecture = buildArchitecture(p.env);
  group.add(architecture.group);
  architecture.disposables.forEach((item) => disposables.push(item));

  /* ------------------------------------------------------------ lighting */

  /*
   * The plan, in two layers.
   *
   * **Base rig (five lights, always on).** The daylight and the room's general
   * balance: sun through the storefront, cool fill off the back hall, warm
   * cove-end washes on the side walls, hemisphere sky/ground. The washes are
   * *points* rather than the old directionals — same light count, but a point
   * at the entrance corner falls off toward the back of the hall the way real
   * cove lighting does, instead of grazing every wall at full strength from
   * floor to far end.
   *
   * **Fixture layer (five more, quality-dependent).** Real light from the
   * fittings the ceiling actually builds: a warm feature pool over reception,
   * two pools under the long linear channel runs, two track spots raking the
   * back-wall displays. Every one of them sits where its fixture sits — the
   * light and the lens you can see agree. All five are unshadowed: one moving
   * sun frustum is the shadow budget, and the fixtures only shape the
   * brightness. `fixtureLights` lets the quality ladder drop this layer.
   *
   * Total: ten lights. Each is per-fragment cost, so the layer exists only
   * where the architecture gives it a reason to, and the ladder can turn it
   * off (see `applyQuality` in the stage).
   */

  // Daylight from the entrance side: high, warm-neutral, and the only shadow
  // caster in the room. Its direction never changes as the customer walks —
  // `focusShadow` moves the light *and* its target together so the sun stays
  // put and only the shadow frustum follows.
  const key = new THREE.DirectionalLight(0xfff2df, 2.0);
  key.position.set(-3.2, 6.4, 4.2);
  key.target.position.set(0, 0.9, -2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0012;
  // Texels in the focused frustum are ~5 mm; 15 mm of normal bias keeps the
  // floor and the counter edges free of shadow acne while contact shadows
  // under furniture stay tight. (`shadow.radius` is not set: PCFSoft uses a
  // fixed kernel, so a radius there would be a dead knob.)
  key.shadow.normalBias = 0.015;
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
  const fill = new THREE.DirectionalLight(0xdfeaf6, 0.8);
  fill.position.set(5.5, 4.2, -4.5);
  group.add(fill);

  // Cove-end washes: warm points in the entrance corners, grazing the side
  // walls near the doors and falling off naturally toward the back.
  const washLeft = new THREE.PointLight(0xfff1e2, 8, 16, 2);
  washLeft.position.set(-8.5, 3.15, 4.7);
  group.add(washLeft);
  const washRight = new THREE.PointLight(0xfff1e2, 8, 16, 2);
  washRight.position.set(8.5, 3.15, 4.7);
  group.add(washRight);

  // Reference lighting rather than a full IBL, which would be a texture download
  // this prototype does not need. The ground colour lifts ceiling undersides —
  // without it the suspended grid renders grey in a white room.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xe6e3dd, 0.65);
  group.add(hemi);

  /* --- fixture layer: the fittings the ceiling actually builds ------------ */

  // Reception feature: a warm pool on the stone counter and timber slats,
  // hung where the pendant over the desk would be.
  const receptionFeature = new THREE.PointLight(0xffe4c6, 5, 10, 2);
  receptionFeature.position.set(9.3, 2.75, 4.95);
  group.add(receptionFeature);

  // Linear channels: pools under the two long recessed runs at x ±6.2 —
  // the same warm-white as their lens strips, decayed the way a fitting at
  // 3.3 m throws onto the floor.
  const channelWest = new THREE.PointLight(0xfff2e0, 4.5, 10, 2);
  channelWest.position.set(-6.2, 3.1, 0);
  group.add(channelWest);
  const channelEast = new THREE.PointLight(0xfff2e0, 4.5, 10, 2);
  channelEast.position.set(6.2, 3.1, 0);
  group.add(channelEast);

  // Track spots: two of the six heads over the back-wall feature displays,
  // aimed down the wall so the stone bay and the shelving read as lit objects
  // rather than a grey end to the room.
  const makeTrackSpot = (x: number): THREE.SpotLight => {
    const spot = new THREE.SpotLight(0xfff1db, 10, 15, 0.5, 0.55, 2);
    spot.position.set(x, 3.27, -5.0);
    spot.target.position.set(x, 1.2, -6.9);
    group.add(spot.target);
    return spot;
  };
  const trackWest = makeTrackSpot(-4.5);
  const trackEast = makeTrackSpot(4.5);
  group.add(trackWest, trackEast);

  const fixtureLights: THREE.Light[] = [
    receptionFeature, channelWest, channelEast, trackWest, trackEast,
  ];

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

  return { group, keyLight: key, disposables, focusShadow, fixtureLights };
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
