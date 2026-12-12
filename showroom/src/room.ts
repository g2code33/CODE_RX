/**
 * The building: floor, walls, ceiling, entrance and lighting for the full store.
 *
 * Scale changed from the prototype's single bay (7 × 5.5 m) to a 22 × 14 m hall.
 * That change is not cosmetic — it breaks three things that worked at the old
 * size, and each is handled explicitly here:
 *
 *   1. **A single shadow map cannot cover 22 m.** At the old frustum the shadow
 *      texel covered ~2 mm; stretched over the hall it would cover ~2 cm and every
 *      contact shadow would turn to mush. So the key light's shadow is a *moving
 *      frustum* that follows the camera's current department (see `focusShadow`),
 *      which keeps texel density where the customer is looking.
 *
 *   2. **One ambient light flattens a big room.** The prototype got away with a
 *      single hemisphere. Here there is a soft ceiling wash plus per-department
 *      accent strips, so a zone at the far end still reads as a zone.
 *
 *   3. **Big rooms get dark at the edges.** Cool wall wash at both ends keeps the
 *      far walls white instead of grey.
 */

import * as THREE from 'three';
import { ROOM } from './layout';
import type { Palette } from './models';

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
  const track = <T extends { dispose(): void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const { width, depth, height } = ROOM;

  /* -------------------------------------------------------------- floor */
  // A very light warm grey. Pure white clips under the key light and loses the
  // contact shadows that make objects sit on it.
  // Value ladder: floor darkest, walls brightest, ceiling between. Without the
  // ladder the hall renders as one continuous pale field — measured in the live
  // 1440 x 900 screenshot, floor, walls and ceiling all sat within 6 grey levels
  // of each other and the room read as a void with objects in it.
  const floorMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xd9d5ce, roughness: 0.42, metalness: 0.03,
  }));
  const floorGeometry = track(new THREE.PlaneGeometry(width, depth));
  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  /**
   * A subtle floor inlay marking the central walkway.
   *
   * This is the "clear walking/viewing path" requirement made physical: a lighter
   * band in the floor that runs from the entrance around the island. It is a
   * 4 mm inset plane rather than a texture, so it costs nothing and cannot
   * shimmer under camera movement the way a high-frequency texture would.
   */
  const inlayMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xf6f4f0, roughness: 0.3, metalness: 0.06,
  }));
  const inlayGeometry = track(new THREE.PlaneGeometry(width - 3.4, depth - 5.2));
  const inlay = new THREE.Mesh(inlayGeometry, inlayMaterial);
  inlay.rotation.x = -Math.PI / 2;
  inlay.position.set(0, 0.004, 0.1);
  inlay.receiveShadow = true;
  group.add(inlay);

  /* -------------------------------------------------------------- walls */
  const wallMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xf8f7f4, roughness: 0.93, metalness: 0,
  }));

  const backWall = new THREE.Mesh(track(new THREE.PlaneGeometry(width, height)), wallMaterial);
  backWall.position.set(0, height / 2, -depth / 2);
  backWall.receiveShadow = true;
  group.add(backWall);

  const sideGeometry = track(new THREE.PlaneGeometry(depth, height));
  const leftWall = new THREE.Mesh(sideGeometry, wallMaterial);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-width / 2, height / 2, 0);
  leftWall.receiveShadow = true;
  group.add(leftWall);

  const rightWall = new THREE.Mesh(sideGeometry, wallMaterial);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(width / 2, height / 2, 0);
  rightWall.receiveShadow = true;
  group.add(rightWall);

  /**
   * A shadow gap where the walls meet the floor.
   *
   * Without it the back wall and the floor are two planes of nearly the same
   * value meeting at a line that only exists because of a normal change — in the
   * live render the far wall dissolved into the floor and the hall looked
   * bottomless. A 30 mm recess is the cheapest way to make a room feel built, and
   * it is geometry, so it cannot alias.
   */
  const skirtMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xbfbab2, roughness: 0.9, metalness: 0.02,
  }));
  const skirtHeight = 0.11;
  const skirtDepth = 0.03;
  const skirt = (w: number, x: number, z: number, alongX: boolean): void => {
    const band = new THREE.Mesh(
      track(new THREE.BoxGeometry(alongX ? w : skirtDepth, skirtHeight, alongX ? skirtDepth : w)),
      skirtMaterial,
    );
    band.position.set(x, skirtHeight / 2, z);
    band.receiveShadow = true;
    group.add(band);
  };
  skirt(width, 0, -depth / 2 + skirtDepth / 2, true);
  for (const side of [-1, 1]) skirt(depth, side * (width / 2 - skirtDepth / 2), 0, false);

  /**
   * The entrance wall: a portal frame rather than a solid plane.
   *
   * It is the wall the camera stands in front of, so a solid wall would put the
   * camera inside geometry. Instead there is a header and two returns, which gives
   * the entrance a real sense of arrival while leaving the view open.
   */
  const entranceMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xf4f2ee, roughness: 0.7, metalness: 0.04,
  }));
  const portalWidth = 7.2;
  const headerHeight = height - 3.0;
  const header = new THREE.Mesh(
    track(new THREE.BoxGeometry(portalWidth, headerHeight, 0.22)), entranceMaterial,
  );
  header.position.set(0, height - headerHeight / 2, ROOM.entranceZ);
  group.add(header);

  const returnWidth = (width - portalWidth) / 2;
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(
      track(new THREE.BoxGeometry(returnWidth, height, 0.22)), entranceMaterial,
    );
    wall.position.set(side * (portalWidth / 2 + returnWidth / 2), height / 2, ROOM.entranceZ);
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall);
  }

  /* ------------------------------------------------------------ ceiling */
  // Its own material: a ceiling faces down, receives none of the key light, and
  // would otherwise read grey in a white room.
  const ceilingMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xfffefb, roughness: 1, metalness: 0,
    // The ceiling faces down, receives no key light, and at 0.6 it rendered
    // *darker* than the walls — a grey sky over a white room. It is nearly white
    // now, and the coves stay a step brighter so they read as fittings.
    emissive: 0xfffdf8, emissiveIntensity: 1.0,
  }));
  const ceiling = new THREE.Mesh(track(new THREE.PlaneGeometry(width, depth)), ceilingMaterial);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = height;
  group.add(ceiling);

  /**
   * A perimeter shadow gap where the ceiling meets the walls.
   *
   * The coves alone read as white strips floating in the sky, because there was no
   * line telling the eye where the ceiling *is*. A shallow recessed band around the
   * perimeter draws that edge, and draws it with geometry rather than a texture.
   */
  const coveTrimMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xdcd8d1, roughness: 0.95, metalness: 0,
  }));
  const trimDepth = 0.07;
  for (const [w, d, x, z] of [
    [width - 0.5, 0.34, 0, -(depth / 2 - 0.25)],
    [width - 0.5, 0.34, 0, depth / 2 - 0.25],
  ]) {
    const band = new THREE.Mesh(track(new THREE.BoxGeometry(w, trimDepth, d)), coveTrimMaterial);
    band.position.set(x, height - trimDepth / 2, z);
    group.add(band);
  }
  for (const side of [-1, 1]) {
    const band = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.34, trimDepth, depth - 0.5)), coveTrimMaterial,
    );
    band.position.set(side * (width / 2 - 0.25), height - trimDepth / 2, 0);
    group.add(band);
  }

  /**
   * Recessed linear luminaires.
   *
   * Two earlier versions failed in ways worth recording. Twelve short emissive
   * dashes read as white strips floating in the sky, because nothing drew the
   * ceiling edge. Five long emissive strips at intensity 1.9 clipped to pure white
   * and disappeared into the ceiling entirely — an emissive surface brighter than
   * 1.0 has no tone mapping to fall into here (see the asset standard, §5).
   *
   * A real recessed fitting is legible because of its *housing*: a dark slot with a
   * light inside. That contrast is what the eye reads, not the light's own value.
   */
  const housingMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xc9c5bd, roughness: 0.9, metalness: 0.06,
  }));
  const coveMaterial = track(new THREE.MeshStandardMaterial({
    // Under 1.0 so it stays a colour rather than clipping to white.
    color: 0xfff8ec, emissive: 0xffeed6, emissiveIntensity: 0.85, roughness: 1,
  }));

  const fitting = (length: number, alongZ: boolean, x: number, z: number): void => {
    const housing = new THREE.Mesh(
      track(new THREE.BoxGeometry(alongZ ? 0.22 : length + 0.09, 0.05, alongZ ? length + 0.09 : 0.22)),
      housingMaterial,
    );
    housing.position.set(x, height - 0.026, z);
    group.add(housing);

    const tube = new THREE.Mesh(
      track(new THREE.BoxGeometry(alongZ ? 0.11 : length, 0.03, alongZ ? length : 0.11)),
      coveMaterial,
    );
    tube.position.set(x, height - 0.056, z);
    group.add(tube);
  };

  // Two runs down the side aisles and two across the hall, not three: a run over
  // the central aisle put a fitting directly above the entrance camera, where it
  // foreshortened into a tan wedge through the top of the frame — read as a beam
  // piercing the ceiling rather than as a light.
  for (const ix of [-1, 1]) fitting(depth - 5.2, true, ix * 6.2, 0);
  for (const iz of [-1, 1]) fitting(width - 5.2, false, 0, iz * 3.6);

  /* ----------------------------------------------------------- lighting */
  const key = new THREE.DirectionalLight(0xfff6ec, 2.35);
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

  const fill = new THREE.DirectionalLight(0xdfe9f5, 1.05);
  fill.position.set(6.2, 3.4, 3.2);
  group.add(fill);

  const washLeft = new THREE.DirectionalLight(0xfffaf3, 0.5);
  washLeft.position.set(-9, 3.2, 6.5);
  group.add(washLeft);

  const washRight = new THREE.DirectionalLight(0xfffaf3, 0.5);
  washRight.position.set(9, 3.2, 6.5);
  group.add(washRight);

  // Reference lighting rather than a full IBL, which would be a texture download
  // this prototype does not need.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xe6e3dd, 1.05);
  group.add(hemi);

  /**
   * Aim the key light and its shadow frustum at a point on the floor.
   *
   * Both the light *and its target* move, which keeps the light direction constant
   * (the room's lighting does not swing as you walk) while the shadow camera
   * follows you. Moving only one of the two would change the angle and make the
   * room's shadows slide as departments are visited.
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
