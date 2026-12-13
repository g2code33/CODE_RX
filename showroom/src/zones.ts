/**
 * Progressive zone loading and release.
 *
 * The brief: "Load department assets progressively. Do not load every model and
 * texture immediately. Unload or release assets when no longer needed."
 *
 * A `Zone` owns the geometry for one department. It is built on demand, kept
 * while the customer is near it, and released when they are not — but *release*
 * here does not mean throwing the geometry away. It means detaching it from the
 * scene and letting the shared merged-model cache keep the buffers, because:
 *
 *   - the merge cache is keyed by model *kind*, not by zone, so the POS terminal
 *     geometry is shared between the POS zone and the Computers zone;
 *   - disposing it when the POS zone unloads would corrupt the Computers zone,
 *     which is a bug that shows up as an invisible product on the far side of the
 *     room and takes a day to find.
 *
 * So the ownership rule is:
 *
 *   Zone geometry  →  owned by the zone, disposed on release.
 *   Model geometry →  owned by the cache (models.ts), disposed once at teardown.
 *   Fixtures       →  owned by the zone, disposed on release.
 *   Palette        →  owned by the stage, disposed once at teardown.
 *
 * That gives real release of per-zone fixtures without the shared-model aliasing
 * bug, and it is why re-entering a zone is instant rather than a rebuild.
 */

import * as THREE from 'three';
import type { Palette } from './models';
import type { Department } from './layout';
import type { ZoneContent, Placement } from './catalogue';
import {
  buildPhotoPrint, releasePrint, PRINT_AISLE_OFFSET, printYaw, type PhotoPrintParts,
} from './prints';
import {
  buildCounter, buildDesk, buildPanelWall, buildShelving, buildStationRun,
  type FixtureBuild,
} from './fixtures';

export interface ZoneRecord {
  department: Department;
  content: ZoneContent;
  /** The group added to the scene, or null when not built. */
  root: THREE.Group | null;
  /** Every placement's world-space anchor, for hit-testing and inspection. */
  anchors: Map<string, THREE.Vector3>;
  /** Groups per placement, for focusing. */
  placementGroups: Map<string, THREE.Group>;
  /** Meshes that can be hit-tested. */
  hitTargets: THREE.Object3D[];
  /** Fixture geometry to dispose on release. */
  fixtureDisposables: Array<{ dispose(): void }>;
  /** Every mounted photograph in this zone, so release can free its bitmap. */
  prints: Map<string, PhotoPrintParts>;
  /**
   * The fixture's working footprint, in zone-local coordinates, for the support
   * check. `z` is the *top surface* span, which is narrower than the fixture body
   * (a counter's top is deeper than its carcass on one side), and `surfaces` lists
   * every height a product may legitimately rest at — a shelf unit has two.
   */
  support: { surfaces: Array<{ y: number; z: [number, number] }>; x: [number, number] } | null;
  /** True once geometry exists. */
  built: boolean;
}

export interface ZoneBuildResult {
  root: THREE.Group;
  /**
   * The fixture's working surface in zone-local metres, and its footprint.
   *
   * Exposed so a suite can prove that a placement actually rests on something
   * rather than merely being at the right height by coincidence — the failure mode
   * is a product hovering at the front edge of a counter.
   */
  support: { surfaces: Array<{ y: number; z: [number, number] }>; x: [number, number] };
  anchors: Map<string, THREE.Vector3>;
  placementGroups: Map<string, THREE.Group>;
  hitTargets: THREE.Object3D[];
  disposables: Array<{ dispose(): void }>;
  /** Mounted photographs, keyed by catalogue id, for texture disposal. */
  prints: Map<string, PhotoPrintParts>;
}

/**
 * Build a department's geometry.
 *
 * Returns the group and everything it owns. The caller (the stage) decides when to
 * add it to the scene and when to release it.
 */
export const buildZone = (
  department: Department,
  content: ZoneContent,
  palette: Palette,
): ZoneBuildResult => {
  const root = new THREE.Group();
  root.position.set(department.center[0], 0, department.center[1]);
  const disposables: Array<{ dispose(): void }> = [];

  const [zoneWidth, zoneDepth] = department.size;
  let fixture: FixtureBuild;
  /** The height products stand at, measured from the floor. */
  let surfaceY = 0;

  switch (department.fixture) {
    case 'counter':
      fixture = buildCounter(palette, Math.min(zoneWidth - 0.6, 5.2), 0.66);
      surfaceY = fixture.surfaceY;
      fixture.group.position.z = -zoneDepth / 2 + 0.9;
      break;
    case 'desk':
      fixture = buildDesk(palette, Math.min(zoneWidth - 0.4, 5.4), 0.72);
      surfaceY = fixture.surfaceY;
      fixture.group.position.z = -zoneDepth / 2 + 0.95;
      break;
    case 'shelf':
      fixture = buildShelving(palette, Math.min(zoneWidth - 0.5, 3.8), [0.92, 1.46]);
      surfaceY = fixture.surfaceY;
      fixture.group.position.z = -zoneDepth / 2 + 0.42;
      break;
    case 'panel':
      fixture = buildPanelWall(Math.min(zoneWidth - 0.5, 4.6));
      surfaceY = fixture.surfaceY;
      fixture.group.position.z = -zoneDepth / 2 + 0.22;
      break;
    case 'station':
      fixture = buildStationRun(palette, 4, 1.25);
      surfaceY = fixture.surfaceY;
      fixture.group.position.z = -zoneDepth / 2 + 0.9;
      break;
    default:
      fixture = buildCounter(palette, 4, 0.66);
      surfaceY = fixture.surfaceY;
  }

  root.add(fixture.group);
  // Fixture materials are owned by the fixture build; geometries too. Both are
  // listed as disposables by each builder.
  fixture.disposables.forEach((item) => disposables.push(item));
  fixture.group.traverse((child) => {
    if (child instanceof THREE.Mesh) disposables.push(child.geometry);
  });

  /* ---------------------------------------------------------- products */

  const anchors = new Map<string, THREE.Vector3>();
  const placementGroups = new Map<string, THREE.Group>();
  const hitTargets: THREE.Object3D[] = [];
  const prints = new Map<string, PhotoPrintParts>();

  content.placements.forEach((placement) => {
    const group = new THREE.Group();
    // Offsets are zone-relative and carry their own surface height; systems that
    // sit on a shelf use the shelf's height, so a placement never floats.
    const [ox, oy, oz] = placement.offset;
    /**
     * Offsets are relative to *the fixture*, not the zone centre.
     *
     * This was the bug behind products apparently hovering in front of their
     * counters: the catalogue authored `z: 0.02` meaning "just proud of the counter
     * top", but the builder added it to the zone's centre, which put the whole
     * department about 37 cm in front of the furniture it was supposed to be
     * standing on. Measured, not guessed — see `support()` in `stage.ts`, which now
     * fails the suite if any product's base is not within 12 mm of a surface that
     * covers its footprint.
     */
    group.position.set(
      ox,
      oy === 0 ? surfaceY : oy,
      fixture.group.position.z + oz + PRINT_AISLE_OFFSET,
    );
    group.rotation.y = printYaw(placement);

    /*
     * What stands on the counter is the product's own photograph.
     *
     * This replaced an invented group of primitives per model kind. Those were
     * honest geometry, but they were not *the product*: the customer was looking at
     * a shape we made up while the picture Phantom uploaded sat unused in the side
     * panel. There is no 3D scan of these products, so no primitive can stand in for
     * one — the photograph can. The room therefore shows the photograph, and the
     * bitmap is applied when it decodes (see `attachPhoto` in stage.ts).
     */
    const photoPrint = buildPhotoPrint(palette);
    group.add(photoPrint.print);
    prints.set(placement.publicId, photoPrint);

    // Frustum culling is computed per mesh rather than inherited: the parent
    // group's sphere is computed once at build time, and these prints are added to
    // and removed from the scene as zones come and go.
    photoPrint.print.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.computeBoundingSphere();
        child.geometry.computeBoundingBox();
        child.frustumCulled = true;
      }
    });

    group.userData.catalogueId = placement.publicId;
    group.userData.representational = Boolean(placement.representational);
    group.userData.model = placement.model;
    group.userData.print = true;

    root.add(group);
    placementGroups.set(placement.publicId, group);
    hitTargets.push(group);

    // Anchors are computed in world space *after* the zone is positioned, so an
    // inspection camera aims at the object wherever the zone ended up.
    const box = new THREE.Box3().setFromObject(group);
    const centre = box.getCenter(new THREE.Vector3());
    anchors.set(
      placement.publicId,
      centre.add(new THREE.Vector3(department.center[0], 0, department.center[1])),
    );
  });

  // Each surface is shifted into zone-local coordinates by the fixture's own
  // position, so a placement's `offset` and a surface's `z` are directly comparable.
  const support = {
    surfaces: fixture.surfaces.map((surface) => ({
      y: surface.y,
      z: [fixture.group.position.z + surface.z[0], fixture.group.position.z + surface.z[1]] as [number, number],
    })),
    x: [-fixture.width / 2, fixture.width / 2] as [number, number],
  };

  return { root, support, anchors, placementGroups, hitTargets, disposables, prints };
};

/**
 * Release everything a zone owns.
 *
 * Removes the group from its parent and disposes the fixture geometry and
 * materials. A zone's photographs are freed here too, bitmap included: they are
 * the one asset class the room adds after build, and walking the departments
 * without this would climb the GPU budget one photograph at a time.
 */
export const releaseZone = (zone: ZoneRecord): void => {
  if (!zone.root) return;
  zone.root.removeFromParent();
  zone.fixtureDisposables.forEach((item) => item.dispose());
  zone.prints.forEach((print) => releasePrint(print));
  zone.prints.clear();
  zone.root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      // Model clones share geometry with the cache, so only dispose geometry the
      // zone itself created: fixtures, which are not in the cache.
      if (child.userData.ownedByZone) child.geometry.dispose();
    }
  });
  zone.root.clear();
  zone.root = null;
  zone.fixtureDisposables = [];
  zone.anchors.clear();
  zone.placementGroups.clear();
  zone.hitTargets = [];
  zone.built = false;
};

/**
 * How many zones to keep resident.
 *
 * Two: the one being viewed and the one next to it. A third adds load time to
 * every transition for no benefit, and keeping all seven resident defeats the
 * point of progressive loading.
 */
export const MAX_RESIDENT_ZONES = 2;

/** Placement lookup for a record, used by the "find this product" path. */
export const placementOf = (content: ZoneContent, publicId: string): Placement | undefined =>
  content.placements.find((p) => p.publicId === publicId);
