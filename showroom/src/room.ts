/**
 * The room the prototype lives in: one premium white technology showroom.
 *
 * Dimensions are metres and chosen so the fixed camera has real depth behind the
 * counter (6 m) without needing a long walk to the back wall. Everything is
 * white or warm off-white with a light timber counter — the Society's identity
 * carried into 3D rather than the reference booklet's darker palette.
 *
 * Lighting is one key, one fill, one bounce and a hemisphere. That is enough for
 * soft contact shadows on a white floor and it keeps the shadow map count at
 * one, which is what makes 30 fps on integrated graphics realistic.
 */

import * as THREE from 'three';
import type { Palette } from './props';

export const ROOM = {
  // Tuned against the fixed camera, not chosen for realism. A 9 m hall at a 4 m
  // viewing distance made a real counter read as a distant wall and the products
  // as toys; 7 m puts the counter at arm's length, which is what a showroom
  // visit actually feels like.
  width: 7,
  depth: 5.5,
  height: 3,
  counterTop: 0.92,
  counterZ: -1.55,
  counterWidth: 3.2,
  counterDepth: 0.6,
  deskTop: 0.74,
  deskCenterX: -2.15,
  deskZ: -0.75,
} as const;

export interface RoomParts {
  group: THREE.Group;
  /** Everything that must be disposed, in one list. */
  disposables: Array<{ dispose(): void }>;
  /** The single shadow-casting light, so quality adaptation can retune it. */
  keyLight: THREE.DirectionalLight;
}

export const buildRoom = (p: Palette, reducedMotion: boolean): RoomParts => {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends { dispose(): void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const { width, depth, height } = ROOM;

  /* -------------------------------------------------------------- surfaces */
  // Floor: a very light warm grey. Pure white would clip under the key light and
  // lose the contact shadows that make objects sit on it.
  const floorGeometry = track(new THREE.PlaneGeometry(width, depth));
  const floorMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xe7e5e1, roughness: 0.52, metalness: 0.02,
  }));
  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  const wallMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xf7f6f3, roughness: 0.92, metalness: 0,
  }));
  const backWallGeometry = track(new THREE.PlaneGeometry(width, height));
  const backWall = new THREE.Mesh(backWallGeometry, wallMaterial);
  backWall.position.set(0, height / 2, -depth / 2);
  backWall.receiveShadow = true;
  group.add(backWall);

  const sideWallGeometry = track(new THREE.PlaneGeometry(depth, height));
  const leftWall = new THREE.Mesh(sideWallGeometry, wallMaterial);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-width / 2, height / 2, 0);
  leftWall.receiveShadow = true;
  group.add(leftWall);

  const rightWall = new THREE.Mesh(sideWallGeometry, wallMaterial);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(width / 2, height / 2, 0);
  rightWall.receiveShadow = true;
  group.add(rightWall);

  // Ceiling, so the room does not read as an open stage from a high angle.
  const ceilingGeometry = track(new THREE.PlaneGeometry(width, depth));
  // Its own material rather than the shared wall one: a ceiling faces *down*, so
  // it receives none of the key light and needs a brighter base to read as white
  // instead of grey. `MeshBasicMaterial` would be cheaper but would flatten the
  // light strip's bounce, so this stays standard with a lifted colour.
  const ceilingMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xfffefb, roughness: 1, metalness: 0,
    // Emissive floor standing in for the bounce no light source in the scene can
    // provide: the room's own white surfaces.
    emissive: 0xf6f3ee, emissiveIntensity: 0.62,
  }));
  const ceiling = new THREE.Mesh(ceilingGeometry, ceilingMaterial);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = height;
  group.add(ceiling);

  /* --------------------------------------------------------------- counter */
  // A light timber counter body with a pale stone top. Two materials, because a
  // single flat slab is what makes a showroom look like a game level.
  const counterWidth = ROOM.counterWidth;
  const counterDepth = ROOM.counterDepth;
  const counterBodyMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xd9cfc2, roughness: 0.74, metalness: 0.02,
  }));
  const counterTopMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xf4f2ef, roughness: 0.34, metalness: 0.04,
  }));

  const bodyGeometry = track(new THREE.BoxGeometry(counterWidth, ROOM.counterTop - 0.04, counterDepth));
  const body = new THREE.Mesh(bodyGeometry, counterBodyMaterial);
  body.position.set(0, (ROOM.counterTop - 0.04) / 2, ROOM.counterZ);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const topGeometry = track(new THREE.BoxGeometry(counterWidth + 0.06, 0.04, counterDepth + 0.05));
  const top = new THREE.Mesh(topGeometry, counterTopMaterial);
  top.position.set(0, ROOM.counterTop - 0.02, ROOM.counterZ);
  top.castShadow = true;
  top.receiveShadow = true;
  group.add(top);

  // A recessed kick strip, so the counter's base does not meet the floor as a
  // hard line.
  const kickGeometry = track(new THREE.BoxGeometry(counterWidth - 0.2, 0.06, counterDepth - 0.14));
  const kick = new THREE.Mesh(kickGeometry, p.bezel);
  kick.position.set(0, 0.03, ROOM.counterZ);
  group.add(kick);

  /* ------------------------------------------------------------------ desk */
  // The side desk the desktop computer stands on. Narrower and lower.
  const deskWidth = 1.8;
  const deskDepth = 0.65;
  const deskTop = ROOM.deskTop;
  const deskGeometry = track(new THREE.BoxGeometry(deskWidth, 0.035, deskDepth));
  const desk = new THREE.Mesh(deskGeometry, counterTopMaterial);
  desk.position.set(ROOM.deskCenterX, deskTop - 0.0175, ROOM.deskZ);
  desk.castShadow = true;
  desk.receiveShadow = true;
  group.add(desk);

  const legGeometry = track(new THREE.BoxGeometry(0.05, deskTop - 0.035, 0.05));
  for (const dx of [-1, 1]) {
    for (const dz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeometry, p.metal);
      leg.position.set(
        desk.position.x + dx * (deskWidth / 2 - 0.1),
        (deskTop - 0.035) / 2,
        desk.position.z + dz * (deskDepth / 2 - 0.08),
      );
      leg.castShadow = true;
      group.add(leg);
    }
  }

  /* --------------------------------------------------------------- lighting */
  // Key: a soft area light high and camera-left. Its shadow is the only shadow
  // map in the scene (2048², tight frustum around the counter).
  const key = new THREE.DirectionalLight(0xfff6ec, 2.55);
  key.position.set(-2.6, 4.1, 2.4);
  key.target.position.set(0, 0.9, ROOM.counterZ);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -4.4;
  key.shadow.camera.right = 4.4;
  key.shadow.camera.top = 3.4;
  key.shadow.camera.bottom = -2.2;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 12;
  // Bias tuned against the counter top: too little and the plinths acne, too
  // much and products float.
  key.shadow.bias = -0.0012;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = 3;
  group.add(key);
  group.add(key.target);

  // Fill: cool, from the opposite side, no shadow. Keeps the shadow side of a
  // white product from going flat grey.
  const fill = new THREE.DirectionalLight(0xdfe9f5, 1.15);
  fill.position.set(3.4, 2.2, 1.8);
  group.add(fill);

  // Bounce: a very dim upward light standing in for light coming back off the
  // floor. Without it, the undersides read as holes.
  const bounce = new THREE.DirectionalLight(0xffffff, 0.28);
  bounce.position.set(0, -1, 1.5);
  group.add(bounce);

  // Ambient stand-in for the room's own white walls. Cheap, and it removes the
  // need for a full IBL, which would be a texture download the prototype does
  // not need.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xe4e1dc, 1.15);
  group.add(hemi);

  // Wall wash: a third shadow-free light aimed at the back corners, which is what
  // stops a side wall facing away from the key from rendering as a grey slab in a
  // room that is supposed to be white.
  const wash = new THREE.DirectionalLight(0xfffaf3, 0.55);
  wash.position.set(-4.5, 2.6, 3.5);
  group.add(wash);

  // A ceiling light strip, emissive only — it is the visible source of the key
  // light and costs nothing to render.
  const stripMaterial = track(new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xfff4e6, emissiveIntensity: 1.4, roughness: 1,
  }));
  const stripGeometry = track(new THREE.BoxGeometry(2.6, 0.03, 0.12));
  const strip = new THREE.Mesh(stripGeometry, stripMaterial);
  strip.position.set(-0.4, height - 0.12, -0.9);
  group.add(strip);

  // Idle motion is disabled entirely under reduced-motion, upstream of this
  // function; the flag is accepted here so future animated fixtures inherit it.
  void reducedMotion;

  return { group, disposables, keyLight: key };
};
