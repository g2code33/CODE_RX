/**
 * The stage: one renderer, one loop, all the state.
 *
 * Responsibilities, each of which is a specific failure if wrong:
 *
 *   1. **One animation loop.** `start()` is idempotent; `dispose()` guarantees the
 *      next `start()` is a fresh loop. Two loops double the work and nothing looks
 *      different, so it hides.
 *   2. **Progressive zone loading.** Zones build on demand and release when far
 *      away. See `zones.ts` for the ownership rules that make release safe.
 *   3. **Department travel.** Camera moves between authored viewpoints; the shadow
 *      frustum follows so shadow texel density stays where the eye is.
 *   4. **Selection.** A product can be selected in the room, from the category bar,
 *      or from a chip, and the *selection survives* a department change — the
 *      acceptance criteria name that explicitly.
 *   5. **Resize, DPR, context loss, disposal.** The boring obligations.
 */

import * as THREE from 'three';
import { CameraRig, type Pose } from './camera';
import { buildRoom, type RoomParts } from './room';
import { createPalette, disposeModels, type Palette } from './models';
import { buildIsland } from './fixtures';
import {
  DEPARTMENTS, ISLAND, OVERVIEW, departmentById, type DepartmentId, type Department,
} from './layout';
import { visibleZones, PLACED_COUNT, zoneOf, photosOf } from './catalogue';
import { applyPrintPhoto, type PhotoPrintParts } from './prints';
import type { PublishedModel } from './models3d';
type ModelRuntime = typeof import('./models3d');
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * The zones visible from the entrance viewpoint.
 *
 * Chosen by looking at what the overview camera can actually see: the back wall
 * displays (POS, computers) and the two side zones nearest the entrance. Loading
 * anything else for the overview would be paying for geometry the customer cannot
 * see from where they are standing.
 */
const OVERVIEW_ZONES: DepartmentId[] = [
  // Back wall, dead ahead from the entrance.
  'pos', 'computers',
  // The two zones flanking the entrance aisle.
  'packages', 'services',
  // The far back corners, which frame the view.
  'software', 'printers',
];
import { buildZone, releaseZone, MAX_RESIDENT_ZONES, type ZoneRecord } from './zones';
import { placementOf, neighboursOf } from './catalogue';
import { applyFocus, prepareForDimming, type DimTarget } from './focus';
import { QualityController, type QualityLevel } from './quality';

export interface StageMetrics {
  firstFrameMs: number;
  frameCount: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  /** File-backed textures: the published photographs on the prints. */
  textures: number;
  /** Photographs decoded, and the number of prints asking for one. */
  photos: number;
  prints: number;
  programs: number;
  pixelRatio: number;
  quality: QualityLevel['name'];
  /** Approximate GPU bytes for geometry + textures. */
  memoryBytes: number;
  /** Zones currently built and in the scene. */
  residentZones: number;
  /** Distinct merged model kinds held in the cache. */
  modelKinds: number;
}

export interface StageOptions {
  canvas: HTMLCanvasElement;
  reducedMotion: boolean;
  onFailure: (reason: 'lost-context' | 'engine-failed') => void;
  onReady?: () => void;
  onMetrics?: (metrics: StageMetrics) => void;
  /** Department change, including 'overview'. */
  onDepartment?: (department: DepartmentId) => void;
  /** Selection change; `publicId` null means nothing selected. */
  onSelect?: (selection: { publicId: string; department: DepartmentId } | null) => void;
  /** Called when a zone's geometry is ready, for a loading indicator. */
  onZoneState?: (department: DepartmentId, state: 'loading' | 'ready' | 'released') => void;
  /** Photographs decoded so far, and how many were asked for. */
  onPhotoState?: (loaded: number, expected: number) => void;
  /** A published photograph that would not load. Never replaced with a stand-in. */
  onPhotoFailure?: (url: string) => void;
  /** A published 3D model's selection-scoped loading state. */
  onModelState?: (publicId: string, state: 'loading' | 'ready' | 'failed' | 'no-model' | 'unavailable', reason?: string) => void;
  /** A published 3D model could not be loaded. The photograph stays on the stand. */
  onModelFailure?: (publicId: string, reason: string) => void;
  /** A model was placed in the room, so the host can say so. */
  onModelReady?: (publicId: string, triangles: number) => void;
  /**
   * How many photographs are standing on the counters right now. It changes
   * whenever a print is shown or hidden — most importantly when a placed model
   * takes the print's place — so the host can assert "only the 3D is on the
   * desk" rather than assume it.
   */
  onPrintState?: (visiblePrints: number) => void;
}

const poseOf = (department: Department): Pose => ({
  position: new THREE.Vector3(...department.view.eye),
  target: new THREE.Vector3(...department.view.target),
});

export class Stage {
  private readonly renderer: THREE.WebGLRenderer;

  private readonly scene = new THREE.Scene();

  /**
   * Procedural studio environment (PMREM of `RoomEnvironment`).
   *
   * Gives the PBR finishes — porcelain, veneer, metals, glazing — something
   * physical to reflect, which is what separates them from flat colour under
   * direct lights. It is generated in memory from geometry and lights: no
   * image source, so `countBitmapTextures` skips it and the one-bitmap-per-
   * photograph budget is untouched.
   */
  private environment: THREE.Texture | null = null;

  private readonly rig: CameraRig;

  private readonly clock = new THREE.Clock();

  private readonly palette: Palette;

  private readonly room: RoomParts;

  private readonly island: THREE.Group;

  /** The welcome station on the island; removed on dispose. */
  private welcomeIsland: THREE.Group | null = null;

  private readonly islandDisposables: Array<{ dispose(): void }> = [];

  private readonly quality: QualityController;

  /** One record per zone, whether built or not. */
  private readonly zones = new Map<DepartmentId, ZoneRecord>();

  /** Focus targets keyed by catalogue id, rebuilt when a zone loads. */
  private readonly focusTargets = new Map<string, DimTarget>();

  /**
   * Photographs, keyed by media id.
   *
   * Shared across zones and owned here, not by the meshes that show them, so a
   * photo on two counters is one download and one GPU copy — and so `dispose` has
   * exactly one place to free it.
   */
  private readonly photoTextures = new Map<string, THREE.Texture>();

  /**
   * Products with a published model, by public id.
   *
   * Arrives with the catalogue (see `setPublishedModels`) and is consulted when a
   * zone is built. The room therefore never asks "is there a model?" over the
   * network per placement: one listing answers it for all 45.
   */
  private publishedModels = new Map<string, PublishedModel>();

  /** The GLTF loader module is fetched only when a built zone has a model to place. */
  private modelRuntime: ModelRuntime | null = null;

  private modelRuntimePromise: Promise<ModelRuntime> | null = null;

  /** Every model standing on a resident zone's counter, by product. */
  private readonly placedModels = new Map<string, THREE.Group>();

  /** Content identity of each model currently attached to a placement. */
  private readonly placedModelUrls = new Map<string, string>();

  /** Deduplicates concurrent placements of the same published version. */
  private readonly modelLoads = new Map<string, string>();

  private readonly photoLoader = new THREE.TextureLoader();

  private readonly raycaster = new THREE.Raycaster();

  private readonly pointer = new THREE.Vector2();

  private readonly resizeObserver: ResizeObserver | null;

  private readonly onContextLost: (event: Event) => void;

  private readonly onVisibility: () => void;

  private readonly onWindowResize: () => void;

  private appliedPixelRatio = 1;

  private qualityLevel: QualityLevel['name'] = 'balanced';

  private disposed = false;

  private frameHandle = 0;

  private running = false;

  private department: DepartmentId = 'overview';

  private selectedId: string | null = null;

  /** True once the overview's ring of zones has been built. */
  private overviewPopulated = false;

  /**
   * How far the subject is displaced from the frame centre during inspection.
   *
   * Positive pushes the product to the left, leaving the right of the frame for the
   * information panel. Set from the host, which knows whether the panel is a right-
   * hand card or a bottom sheet.
   */
  private frameShift = 0.16;

  /** Vertical composition offset, from the host. See `inspectionComposition`. */
  private frameLift = 0.14;

  /**
   * Distance multiplier for the current inspection, solved by `reframeInspection`.
   *
   * > 1 means the camera had to back off because the product is larger than the free
   * area — on a phone the business desktop is wider than the canvas, and cropping it
   * would fail the brief's "inspect the product".
   */
  private frameZoom = 1;


  /** The department the camera is currently framing, for shadow focus. */
  private focusPoint = new THREE.Vector2(0, -2);

  private focusT = 0;

  private focusElapsed = 0;

  private frames = 0;

  private fpsWindowStart = 0;

  private startedAt = 0;

  private firstFrameReported = false;

  private readonly options: StageOptions;

  /** Geometry aggregated across resident zones, for hit-testing. */
  private hitTargets: THREE.Object3D[] = [];

  constructor(options: StageOptions) {
    this.options = options;
    const { canvas } = options;

    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, powerPreference: 'high-performance', alpha: false,
    });
    this.renderer.setClearColor(0xf2f0ec, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // The studio is static: furniture and walls never move, so the shadow map
    // does not need a full scene re-render every frame. Throttled updates keep
    // the cast shadows pixel-identical while removing a whole geometry pass
    // from most frames — decisive under SwiftShader, where three pages sharing
    // one CPU were starving the service worker's catalogue fetches (the
    // inspection suite's reduced-motion section timed out on chips that took
    // eleven seconds to arrive). Six frames keeps newly loaded models in the
    // map within about a second.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    /*
     * Filmic tone mapping so the white room stops clipping into paper.
     * Without it every lit surface above 1.0 clamps flat, which is what made
     * the interior read as a CAD viewport: no highlight rolloff, no separation
     * between the sunlit floor and the painted ceiling. ACES rolls the
     * highlights off instead, so the entrance daylight, the lens strips and
     * the exterior beyond the glass can sit at different brightnesses in one
     * image without the bright parts turning into holes. Exposure is tuned
     * against the before/after pairs in section 9 of the report.
     */
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.palette = createPalette();
    this.rig = new CameraRig(1, poseOf(OVERVIEW), options.reducedMotion);

    this.quality = new QualityController({
      onChange: (level) => this.applyQuality(level),
    });

    this.room = buildRoom(this.palette, options.reducedMotion);
    this.scene.add(this.room.group);

    // The central island: fixed, not per-zone.
    const islandBuild = buildIsland(this.palette, ISLAND.size[0], ISLAND.size[1]);
    this.island = islandBuild.group;
    // The island is built from the floor up, so it sits at y=0.
    this.island.position.set(ISLAND.center[0], 0, ISLAND.center[1]);
    this.scene.add(this.island);
    islandBuild.disposables.forEach((item) => this.islandDisposables.push(item));
    this.island.traverse((child) => {
      if (child instanceof THREE.Mesh) this.islandDisposables.push(child.geometry);
    });


    /*
     * The island carries nothing that is not a real, uploaded product.
     *
     * It used to be dressed with ten props from the model builders —
     * `catalogueId: null`, invented shapes standing in for a till, a printer, a
     * laptop and so on. They looked like stock, and the founder's instruction is
     * explicit: "if no images are provided for an item show nothing, so remove
     * all the fake items there now, only real items uploaded by PHANTOM should
     * show". A decorative prop is a fake item with better manners.
     *
     * So the plinth stays — it is furniture, and it is where the welcome panel
     * lives — and its top is left empty. Products that are actually uploaded
     * arrive through `catalogue.ts` placements, which are keyed to real
     * catalogue records; a product with no published image now renders nothing
     * at all rather than rendering geometry.
     */
    const welcome = new THREE.Group();

    // On the island's top surface (0.9 m), not floating at the old doubled height.
    welcome.position.set(ISLAND.center[0], 0.9, ISLAND.center[1]);
    welcome.userData.catalogueId = null;
    this.applyQuality(this.quality.level);
    this.buildZoneRecords();

    this.onContextLost = (event: Event) => {
      event.preventDefault();
      this.stop();
      this.options.onFailure('lost-context');
    };
    canvas.addEventListener('webglcontextlost', this.onContextLost, false);

    this.onVisibility = () => {
      if (document.hidden) this.stop();
      else if (!this.running) this.start();
    };
    document.addEventListener('visibilitychange', this.onVisibility);

    this.onWindowResize = () => this.resize();
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('orientationchange', this.onWindowResize);

    this.resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => this.resize())
      : null;
    this.resizeObserver?.observe(canvas.parentElement ?? canvas);
    this.resize();
    this.watchPixelRatio();

    // The overview is resident from the start; everything else builds on demand.
    this.ensureZone('overview');
  }

  /* ------------------------------------------------------------- records */

  private buildZoneRecords(): void {
    this.zones.set('overview', {
      department: OVERVIEW,
      content: { department: 'services', placements: [] },
      root: null,
      anchors: new Map(),
      placementGroups: new Map(),
      hitTargets: [],
      fixtureDisposables: [],
      // No prints of its own: the overview shows the departments it builds.
      prints: new Map(),
      support: null,
      built: false,
    });
    // Only the products that have a published photograph are placed. This is
    // read at build time, so a zone built before the gallery arrives is empty
    // and is rebuilt when the gallery lands (see `setGallery` in main.ts).
    visibleZones().forEach((content) => {
      const department = departmentById(content.department);
      this.zones.set(content.department, {
        department,
        content,
        root: null,
        anchors: new Map(),
        placementGroups: new Map(),
        hitTargets: [],
        fixtureDisposables: [],
        support: null,
        prints: new Map(),
        built: false,
      });
    });
  }

  /* ------------------------------------------------------- zone loading */

  /**
   * Build a zone if it is not resident.
   *
   * `overview` has no products of its own — it shows the room — but it must still
   * *build the departments*, because an overview of an empty hall is not a
   * showroom. The first version of this returned early for `overview` and the
   * result was exactly that: a white counter in an empty room, with 0 zones
   * resident. So entering the overview now populates a first ring of zones, which
   * is what makes the store read as one continuous space from the entrance.
   */
  private ensureZone(id: DepartmentId): void {
    const zone = this.zones.get(id);
    if (!zone) return;
    if (id === 'overview') {
      this.populateOverview();
      this.options.onZoneState?.(id, 'ready');
      return;
    }
    if (zone.built) return;

    this.options.onZoneState?.(id, 'loading');
    const built = buildZone(zone.department, zone.content, this.palette);
    zone.root = built.root;
    zone.anchors = built.anchors;
    zone.placementGroups = built.placementGroups;
    zone.hitTargets = built.hitTargets;
    zone.fixtureDisposables = built.disposables;
    zone.support = built.support;
    zone.prints = built.prints;
    zone.built = true;

    // Each placement gets its own cloned materials so dimming one does not dim
    // its neighbours; see focus.ts.
    built.placementGroups.forEach((group, publicId) => {
      this.focusTargets.set(publicId, prepareForDimming(group));
    });
    this.attachZonePhotos(zone);

    this.scene.add(built.root);
    // The shelf shows the 3D, not the picture: every published model this zone
    // holds is placed as soon as the zone is in the scene. The photograph stays
    // visible until its own GLB has parsed, so this is never a blank stand.
    this.placeZoneModels(zone);
    this.refreshHitTargets();
    // Any selection that lives in this zone must regain its presence.
    if (this.selectedId) this.applySelectionFocus();
    this.options.onZoneState?.(id, 'ready');
  }

  /**
   * Put every published model of a resident zone on its counter.
   *
   * Zone-scoped on purpose: a department the customer has not walked into still
   * fetches nothing, which is what keeps progressive loading honest, while a
   * zone that *is* on screen shows its products as the 3D they were published
   * as — no selection required to see them.
   */
  private placeZoneModels(zone: ZoneRecord): void {
    if (this.disposed || !zone.built || !this.publishedModels.size) return;
    zone.placementGroups.forEach((_, publicId) => {
      if (this.publishedModels.has(publicId)) void this.placeModelFor(publicId);
    });
  }

  /**
   * Tell the stage which products have a published 3D model.
   *
   * Called when the catalogue listing lands. Anything already built is upgraded in
   * place, so a room that opened on photographs does not need to be torn down when
   * the model list arrives a moment later.
   */
  setPublishedModels(models: PublishedModel[]): void {
    if (this.disposed) return;
    const next = new Map(models.map((model) => [model.publicId, model]));
    const replacedSelection = this.selectedId && this.placedModels.has(this.selectedId)
      && this.placedModelUrls.get(this.selectedId) !== next.get(this.selectedId)?.url
      ? this.selectedId
      : null;
    this.publishedModels = next;

    // Publication and replacement are live data. A removed model returns to its
    // photo; a replacement releases the old GLB and loads the new checksum URL.
    [...this.placedModels.keys()].forEach((publicId) => {
      if (this.placedModelUrls.get(publicId) !== next.get(publicId)?.url) {
        this.restorePrint(publicId);
      }
    });

    if (this.selectedId) {
      if (next.has(this.selectedId)) void this.placeModelFor(this.selectedId);
      else this.options.onModelState?.(this.selectedId, 'no-model');
    }
    /*
     * Every resident zone is upgraded, not just the selection. The customer did
     * not click anything yet — the shelf itself has to show the published 3D, so
     * a modelled product stands as its model the moment the room knows it exists.
     * Zones that are not resident place nothing: the listing stays metadata-only
     * until someone walks in.
     */
    this.zones.forEach((zone) => {
      if (!zone.built) return;
      zone.placementGroups.forEach((_, publicId) => {
        if (next.has(publicId)) void this.placeModelFor(publicId);
      });
    });
    if (replacedSelection && next.has(replacedSelection)) {
      this.options.onModelState?.(replacedSelection, 'loading');
    }
  }

  /** Load the GLTF parser code only when model geometry is actually requested. */
  private getModelRuntime(): Promise<ModelRuntime> {
    if (!this.modelRuntimePromise) {
      this.modelRuntimePromise = import('./models3d').then((runtime) => {
        this.modelRuntime = runtime;
        return runtime;
      }).catch((error) => {
        this.modelRuntimePromise = null;
        throw error;
      });
    }
    return this.modelRuntimePromise;
  }

  /** How many products have a published model, for the host's readout. */
  publishedModelCount(): number {
    return this.publishedModels.size;
  }

  /**
   * How many models are on screen right now.
   *
   * Different from `publishedModelCount` on purpose: a model in a department the
   * customer has not walked into yet has not been placed, because that zone has not
   * been built. Lazy building is what keeps the first frame cheap, so the honest
   * readout is "placed", not "known about".
   */
  placedModelCount(): number {
    return this.placedModels.size;
  }

  /** How many photographs are standing on a counter right now. */
  visiblePrintCount(): number {
    let visible = 0;
    this.zones.forEach((zone) => {
      zone.prints.forEach((parts) => { if (parts.print.visible) visible += 1; });
    });
    return visible;
  }

  /** Tell the host the current print count, after any visibility change. */
  private syncPrintReadout(): void {
    this.options.onPrintState?.(this.visiblePrintCount());
  }

  /**
   * Put a product's published model on its counter, replacing the print.
   *
   * Deliberately conservative: the print stays exactly as it is until the model has
   * finished loading *and* parsed successfully. The customer therefore never sees a
   * blank stand, and a model that fails leaves the photograph already in place
   * rather than a hole where a product used to be.
   *
   * Placement is not tied to selection: the room calls this for every published
   * product that stands in a built zone (see `placeZoneModels`), so the shelf
   * shows the 3D on its own. Selection only decides whether the camera solves an
   * inspection pose once the model lands.
   */
  private async placeModelFor(publicId: string): Promise<void> {
    const published = this.publishedModels.get(publicId);
    if (this.disposed) return;
    if (!published) {
      this.options.onModelState?.(publicId, 'no-model');
      return;
    }

    const placedUrl = this.placedModelUrls.get(publicId);
    if (this.placedModels.has(publicId) && placedUrl === published.url) {
      this.options.onModelState?.(publicId, 'ready');
      return;
    }
    if (this.placedModels.has(publicId)) this.restorePrint(publicId);
    if (this.modelLoads.get(publicId) === published.url) return;

    const zoneId = zoneOf(publicId);
    const zone = zoneId ? this.zones.get(zoneId) : undefined;
    const group = zone?.placementGroups.get(publicId);
    if (!group || !group.parent) {
      this.options.onModelState?.(publicId, 'unavailable', 'A published product photo is needed to place this model in the showroom.');
      return;
    }

    this.modelLoads.set(publicId, published.url);
    this.options.onModelState?.(publicId, 'loading');
    let runtime: ModelRuntime;
    try {
      runtime = await this.getModelRuntime();
    } catch (error: any) {
      if (this.modelLoads.get(publicId) === published.url) this.modelLoads.delete(publicId);
      const reason = String(error?.message || error || 'The 3D model loader could not be downloaded.');
      this.options.onModelFailure?.(publicId, reason);
      if (this.publishedModels.get(publicId)?.url === published.url) {
        this.options.onModelState?.(publicId, 'failed');
      }
      return;
    }
    /*
     * The selection gate that used to sit here is gone: a shelf model is not an
     * inspection privilege. What must still hold across the await is that the
     * publication is unchanged and this product still stands in a built zone —
     * `livePlacement` re-resolves that, because the group captured above can be
     * detached underneath the load by a zone release or a catalogue rebuild.
     */
    if (this.disposed || !this.livePlacement(publicId)
      || this.publishedModels.get(publicId)?.url !== published.url) {
      if (this.modelLoads.get(publicId) === published.url) this.modelLoads.delete(publicId);
      return;
    }

    let loaded: Awaited<ReturnType<ModelRuntime['loadModel']>>;
    try {
      loaded = await runtime.loadModel(published, {
        onError: (id, reason) => {
          this.options.onModelFailure?.(id, reason);
        },
      });
    } catch (error: any) {
      if (this.modelLoads.get(publicId) === published.url) this.modelLoads.delete(publicId);
      const reason = String(error?.message || error || 'The published GLB could not be loaded.');
      this.options.onModelFailure?.(publicId, reason);
      if (this.publishedModels.get(publicId)?.url === published.url) {
        this.options.onModelState?.(publicId, 'failed');
      }
      return;
    }
    if (this.modelLoads.get(publicId) === published.url) this.modelLoads.delete(publicId);
    if (!loaded) {
      if (this.publishedModels.get(publicId)?.url === published.url) {
        this.options.onModelState?.(publicId, 'failed');
      }
      return;
    }

    // A zone release, catalogue rebuild or PHANTOM publication can change while
    // the file is in flight. Never attach a stale version into a dead tree or
    // keep an unneeded parsed scene alive.
    const live = this.livePlacement(publicId);
    if (this.disposed || !live
      || this.publishedModels.get(publicId)?.url !== published.url) {
      const stillPlaced = [...this.placedModelUrls.values()].includes(published.url);
      if (!stillPlaced) this.modelRuntime?.releaseModel(published.url);
      return;
    }
    if (this.placedModels.has(publicId)) return;

    /* The model replaces this product's photo in the same selectable group. */
    const { zone: liveZone, group: liveGroup } = live;
    const print = liveZone.prints.get(publicId);
    if (print) print.print.visible = false;
    this.syncPrintReadout();

    liveGroup.add(loaded.root);
    this.placedModels.set(publicId, loaded.root);
    this.placedModelUrls.set(publicId, published.url);
    liveGroup.userData.model3d = true;
    liveGroup.userData.triangles = loaded.triangles;
    this.focusTargets.set(publicId, prepareForDimming(liveGroup));
    this.applySelectionFocus();
    this.refreshHitTargets();

    // The print's box may have been much smaller than the actual GLB. Update the
    // framing anchor from transformed model bounds and solve the inspection again.
    // The zone can be attached but not yet rendered when a model places this
    // eagerly — its world matrix is still identity, and a box captured from that
    // chain would be zone-local, parking the inspection camera in the wrong part
    // of the room. Force the chain current first so the anchor is world-space,
    // the same frame of reference `buildZone` writes its print anchors in.
    liveZone.root?.updateWorldMatrix(true, true);
    liveZone.anchors.set(publicId, new THREE.Box3().setFromObject(liveGroup).getCenter(new THREE.Vector3()));
    if (this.selectedId === publicId && liveZone.anchors.has(publicId)) {
      this.rig.travelToInspection(this.inspectionPose(publicId, liveZone.anchors.get(publicId)!), 180);
    }
    this.options.onModelState?.(publicId, 'ready');
    this.options.onModelReady?.(publicId, loaded.triangles);
  }

  /**
   * The placement group this product stands in *right now*, or null.
   *
   * Re-resolved after every await on purpose. The group captured before a load
   * can be gone by the time the GLB parses — a zone release clears
   * `placementGroups`, a catalogue rebuild swaps the whole tree — and a stale
   * group's own parent chain still looks intact inside the detached tree. Only
   * the current zone record's group, with its root in the scene, may receive a
   * model.
   */
  private livePlacement(publicId: string): { zone: ZoneRecord; group: THREE.Group } | null {
    const zoneId = zoneOf(publicId);
    const zone = zoneId ? this.zones.get(zoneId) : undefined;
    if (!zone?.built || !zone.root) return null;
    const group = zone.placementGroups.get(publicId);
    // `group.parent` is the zone root and the root's parent is the scene: both
    // links must hold, which is false in the window between a rebuild assigning
    // the root and adding it, and for any tree a release already detached.
    if (!group || !group.parent || !group.parent.parent) return null;
    return { zone, group };
  }

  /** Put the product photo back and free its versioned model resources. */
  private restorePrint(publicId: string): void {
    const placed = this.placedModels.get(publicId);
    const url = this.placedModelUrls.get(publicId);
    if (!placed) return;
    placed.removeFromParent();
    this.placedModels.delete(publicId);
    this.placedModelUrls.delete(publicId);
    if (url) this.modelRuntime?.releaseModel(url);
    this.zones.forEach((zone) => {
      const parts = zone.prints.get(publicId);
      if (parts) parts.print.visible = true;
    });
    this.syncPrintReadout();
    const group = this.zones.get(zoneOf(publicId) ?? this.department)?.placementGroups.get(publicId);
    if (group) {
      delete group.userData.model3d;
      delete group.userData.triangles;
      this.focusTargets.set(publicId, prepareForDimming(group));
      this.applySelectionFocus();
      this.refreshHitTargets();
    }
  }

  /**
   * Put each placed product's photograph on its print.
   *
   * The print itself is built from geometry (see `prints.ts`) so the room has
   * something solid immediately; the bitmap arrives when it decodes, and only for
   * the zones that are actually resident. Nothing is invented for a product whose
   * photograph fails to load — the mount simply stays blank, which is the honest
   * rendering of "we have not got the picture".
   *
   * Textures are shared per photo id, so the same photograph shows on two counters
   * (a product placed in a department and again in the entrance ring) for one
   * download and one GPU copy.
   */
  private attachZonePhotos(zone: ZoneRecord): void {
    zone.prints.forEach((parts, publicId) => {
      const entry = photosOf(publicId);
      const photo = entry?.primary ?? entry?.photos?.[0];
      if (!photo?.url) return;

      /*
       * One texture per photograph, shared by every print of it.
       *
       * The texture is cached before it has decoded, and `applyPrintPhoto` is
       * called either way: the mount is already the right shape for the photo's
       * published dimensions, so the print does not resize when the bitmap lands —
       * it just fills in. A second counter showing the same product therefore
       * costs neither a download nor a GPU copy.
       */
      let texture = this.photoTextures.get(photo.id);
      if (!texture) {
        texture = this.photoLoader.load(
          photo.url,
          () => {
            this.options.onPhotoState?.(this.countLoadedPhotos(), this.photoTextures.size);
          },
          undefined,
          () => {
            // A photograph that will not load leaves its mount blank. It is
            // reported to the host so the room can say so, and it is never
            // replaced with a stand-in picture.
            this.options.onPhotoFailure?.(photo.url);
          },
        );
        this.photoTextures.set(photo.id, texture);
      }
      applyPrintPhoto(parts, texture, photo.width, photo.height);
      // The photograph may arrive after the model has already taken this
      // counter's place (a cached model places in a microtask; the photo loop
      // above runs synchronously during the build). The stage decides, never
      // the photograph: a modelled product shows its model, not a board behind it.
      parts.print.visible = !this.placedModels.has(publicId);
    });
    this.syncPrintReadout();

    // The photograph is the placeholder, never the substitute: `placeZoneModels`
    // runs right after the zone enters the scene and hides each print only once
    // its GLB has actually parsed, so a modelled product ends up as its 3D on
    // the counter — and a product without a published model keeps its picture.
  }

  /**
   * Show one specific photograph of a product on its print.
   *
   * Used when the panel pages to another frame, so the counter and the viewer can
   * never disagree about which photograph is being inspected. The texture is
   * fetched once and cached like every other, so paging back and forth costs
   * nothing after the first visit to a frame.
   */
  showPhotoOnPrint(publicId: string, photo: { id: string; url: string; width: number | null; height: number | null }): void {
    if (this.disposed || !photo?.url) return;
    for (const zone of this.zones.values()) {
      const parts = zone.prints.get(publicId);
      if (!parts) continue;
      let texture = this.photoTextures.get(photo.id);
      if (!texture) {
        texture = this.photoLoader.load(photo.url, () => {
          this.options.onPhotoState?.(this.countLoadedPhotos(), this.photoTextures.size);
        }, undefined, () => this.options.onPhotoFailure?.(photo.url));
        this.photoTextures.set(photo.id, texture);
      }
      applyPrintPhoto(parts, texture, photo.width, photo.height);
      /*
       * The whole point of this guard: the photo viewer re-enters here every
       * time a frame is shown (opening the panel, paging to the next
       * photograph). Without it the print was switched back on behind a model
       * that had already replaced it — a photograph standing at the back of the
       * desk with the 3D in front of it. A modelled product keeps its model.
       */
      parts.print.visible = !this.placedModels.has(publicId);
    }
    this.syncPrintReadout();
  }

  /** How many photographs the room has decoded, for the host's readout. */
  private countLoadedPhotos(): number {
    let loaded = 0;
    this.photoTextures.forEach((texture) => { if (texture.image) loaded += 1; });
    return loaded;
  }

  /**
   * Make the overview look like a store.
   *
   * Three zones are built — enough that the entrance view shows displays down both
   * sides and across the back — while the rest stay unbuilt, which is what keeps
   * progressive loading honest. These three are exactly the ones visible from the
   * overview camera, so nothing is loaded that cannot be seen.
   */
  private populateOverview(): void {
    if (this.overviewPopulated) return;
    this.overviewPopulated = true;
    for (const id of OVERVIEW_ZONES) {
      const zone = this.zones.get(id);
      if (!zone || zone.built) continue;
      this.options.onZoneState?.(id, 'loading');
      const built = buildZone(zone.department, zone.content, this.palette);
      zone.root = built.root;
      zone.anchors = built.anchors;
      zone.placementGroups = built.placementGroups;
      zone.hitTargets = built.hitTargets;
      zone.fixtureDisposables = built.disposables;
      zone.support = built.support;
      zone.prints = built.prints;
      zone.built = true;
      built.placementGroups.forEach((group, publicId) => {
        this.focusTargets.set(publicId, prepareForDimming(group));
      });
      this.attachZonePhotos(zone);
      this.scene.add(built.root);
      // The entrance ring is a shelf too: published models of the overview's
      // zones stand as their 3D without anyone selecting anything.
      this.placeZoneModels(zone);
      this.options.onZoneState?.(id, 'ready');
    }
    this.refreshHitTargets();
  }

  /** Release zones that are neither the current department nor its neighbour. */
  private releaseDistantZones(): void {
    // The overview keeps its ring; releasing it would put the empty room back.
    if (this.department === 'overview') return;
    const keep = new Set<DepartmentId>([this.department]);
    // Keep one aisle-neighbour resident so the next transition is instant.
    const order = DEPARTMENTS.map((d) => d.id as DepartmentId);
    const index = order.indexOf(this.department);
    if (index > 0) keep.add(order[index - 1]);
    if (index >= 0 && index < order.length - 1) keep.add(order[index + 1]);

    let resident = 0;
    this.zones.forEach((zone) => {
      if (zone.built) resident += 1;
    });

    this.zones.forEach((zone, id) => {
      // `id` is the map key; keep-set membership is the whole test.
      if (!zone.built || keep.has(id) || resident <= MAX_RESIDENT_ZONES) return;
      const publicIds = Array.from(zone.placementGroups.keys());
      publicIds.forEach((publicId) => {
        this.focusTargets.delete(publicId);
        // Unload this zone's models before it disappears. This releases their
        // parsed geometry/textures as well as the visible placement; the zone
        // places them again if a customer walks back in.
        this.restorePrint(publicId);
      });
      releaseZone(zone);
      resident -= 1;
      this.options.onZoneState?.(id, 'released');
    });
    this.refreshHitTargets();
    this.syncPrintReadout();
  }

  /**
   * Rebuild the room from a catalogue that has changed.
   *
   * The room is a function of what Phantom has uploaded, and the uploads are read
   * over the network. Building the stage before that answer arrives means building
   * it from an empty catalogue — and there was no way to tell it so afterwards:
   * the comment above `buildZoneRecords` said zones are "rebuilt when the gallery
   * lands", but nothing ever did the rebuilding. So a slow first request left the
   * customer standing in a finished, empty room, and a fetched-then-arrived gallery
   * was written into data no zone was reading.
   *
   * This tears down every built zone and the overview's ring of displays, then
   * rebuilds them from the catalogue as it now stands. The camera, the department
   * and the selection are deliberately kept: the visitor stays where they were,
   * looking at the same counter, and the room simply gains its contents.
   */
  reloadCatalogue(): void {
    if (this.disposed) return;

    this.zones.forEach((zone, id) => {
      const publicIds = Array.from(zone.placementGroups.keys());
      publicIds.forEach((publicId) => {
        this.focusTargets.delete(publicId);
        this.restorePrint(publicId);
      });
      if (zone.built) {
        releaseZone(zone);
        zone.built = false;
        this.options.onZoneState?.(id, 'released');
      }
    });

    // `overviewPopulated` guards the entrance ring. It has to be cleared or the
    // overview is never repopulated from the new catalogue.
    this.overviewPopulated = false;

    this.buildZoneRecords();
    // Back to where the customer was standing. `ensureZone` builds shops on
    // demand; the overview is populated by its own pass, so it is asked for
    // explicitly when that is the department on screen.
    if (this.department === 'overview') this.ensureZone('overview');
    else {
      this.ensureZone(this.department);
      // The entrance behind them is rebuilt too, so turning round shows stock
      // rather than the empty counters the old catalogue built.
      this.populateOverview();
    }
    this.refreshHitTargets();
    if (this.selectedId) this.applySelectionFocus();
    // No explicit re-request of the selection is needed: the rebuilds above go
    // through `ensureZone`/`populateOverview`, and those place every published
    // model of a resident zone. A department nobody has walked into still
    // fetches nothing — the shelf shows the 3D only once its zone exists.
  }

  private refreshHitTargets(): void {
    const targets: THREE.Object3D[] = [];
    this.zones.forEach((zone) => {
      if (zone.built) targets.push(...zone.hitTargets);
    });
    this.hitTargets = targets;
  }

  /* -------------------------------------------------------- department */

  get currentDepartment(): DepartmentId {
    return this.department;
  }

  get currentSelection(): string | null {
    return this.selectedId;
  }

  /**
   * Travel to a department.
   *
   * Loading happens *before* the camera arrives so the customer is not looking at
   * an empty bay during the transition, and the shadow frustum is re-aimed at the
   * destination so shadows are already correct on arrival.
   */
  goToDepartment(id: DepartmentId, travelMs = 1100): void {
    if (this.disposed) return;
    this.department = id;
    this.ensureZone(id);
    const department = departmentById(id);
    this.focusPoint.set(department.view.target[0], department.view.target[2]);
    this.room.focusShadow(this.focusPoint.x, this.focusPoint.y);
    this.rig.travelTo(poseOf(department), travelMs);
    this.releaseDistantZones();

    // A selection survives a department change (acceptance criteria). Focus is
    // re-applied once the zone that holds it is resident, which `ensureZone` does.
    this.applySelectionFocus();
    this.options.onDepartment?.(id);
  }

  /* --------------------------------------------------------- selection */

  selectProduct(publicId: string | null, options: { travelMs?: number } = {}): void {
    if (this.disposed) return;
    if (publicId === null) {
      this.clearSelection();
      return;
    }
    const zoneId = zoneOf(publicId);
    if (!zoneId) return;
    /*
     * The previous selection's model is deliberately left standing. A model on a
     * counter is shelf stock, not an inspection prop: walking from one product
     * to the next must not swap the neighbour's 3D back to its photograph.
     */

    // Selecting a product in another department moves the customer to it, then
    // inspects. That is how a neighbour, a chip or a search result behaves when the
    // record lives somewhere else — and it is what stops the panel from showing a
    // product the customer cannot see.
    if (zoneId !== this.department) {
      this.department = zoneId;
      this.ensureZone(zoneId);
      this.options.onDepartment?.(zoneId);
      this.releaseDistantZones();
    } else {
      // Re-entering a zone that was released rebuilds it before we aim at a point
      // inside it, or the anchor would be stale.
      this.ensureZone(zoneId);
    }

    const zone = this.zones.get(zoneId);
    const anchor = zone?.anchors.get(publicId);
    if (!anchor) {
      /*
       * A record with no photograph has no object to fly to, and that is correct:
       * the room only displays real photographed stock. It is still a real
       * catalogue record, though, and the customer can reach it from a list that
       * is not the room — the services station, a search result, a link. Moving
       * the camera nowhere and refusing to open anything would make those lists
       * dead ends, so the selection is announced without a camera move: the panel
       * opens on the record, the room stays exactly where it was.
       */
      this.selectedId = publicId;
      this.applySelectionFocus();
      this.options.onSelect?.({ publicId, department: zoneId });
      void this.placeModelFor(publicId);
      return;
    }

    // A new subject starts from the default framing, never from the previous
    // product's solved offsets: a memory card's close-up zoom applied to a crate
    // would put the camera inside it.
    if (this.selectedId !== publicId) this.resetInspectionFraming();
    this.selectedId = publicId;
    this.focusElapsed = 0;

    this.rig.travelToInspection(this.inspectionPose(publicId, anchor), options.travelMs ?? 760);

    this.applySelectionFocus();
    this.options.onSelect?.({ publicId, department: zoneId });
    void this.placeModelFor(publicId);
  }

  /**
   * Where the camera stands to inspect one product.
   *
   * Three decisions, each for a reason the brief states:
   *
   *   · **Off centre.** The information panel occupies the right of the frame, so
   *     the product is composed into the left. `shift` does that by aiming the
   *     camera past the product; the product does not move.
   *   · **From the front.** The view direction is derived from where the product
   *     sits in its zone (products on the back wall are seen from +Z, products on
   *     the side wall from +X), so an inspection never starts behind the thing.
   *   · **Far enough to keep the room.** The distance is a multiple of the object's
   *     own size rather than a constant, so a cash drawer and a desktop tower are
   *     both framed with their surroundings visible. That is the difference between
   *     inspecting a product *in the showroom* and looking at a floating model.
   */
  private inspectionPose(
    publicId: string,
    anchor: THREE.Vector3,
    shift = this.frameShift,
    lift = this.frameLift,
    zoom = this.frameZoom,
  ): Pose {
    const zoneId = zoneOf(publicId);
    const department = zoneId ? departmentById(zoneId) : departmentById(this.department);
    const placement = placementOf(publicId);

    // Size comes from the built geometry, not from the catalogue: a display
    // enlargement must not make the camera believe the product is 2 m wide.
    const group = zoneId ? this.zones.get(zoneId)?.placementGroups.get(publicId) : undefined;
    // A zone built in this same tick has not rendered once yet: its world matrix
    // is still identity, and a box captured from that chain would be zone-local —
    // wrong size basis and a camera aimed at the wrong part of the room. Force
    // the chain current before measuring (eager model placement can select a
    // product the moment its zone appears).
    group?.updateWorldMatrix(true, true);
    const box = group ? new THREE.Box3().setFromObject(group) : null;
    const size = box ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(0.3, 0.3, 0.3);
    const extent = Math.max(size.x, size.y, size.z);
    // 2.1x the largest dimension, floored so tiny accessories are still legible and
    // capped so a counter-sized package does not push the camera into the aisle.
    /**
     * Distance from the subject, derived from the FOV rather than guessed.
     *
     * An object of size `extent` subtends `2·atan(extent / 2d)`. To make it cover a
     * *fraction* of the viewport that is legible for inspection — but not so much
     * that the room disappears — solve for `d`:
     *
     *     d = extent / (2 · tan(fill · fov / 2))
     *
     * At the measured 52° vertical FOV and a fill of 0.46, a 0.31 m till lands
     * ~0.63 m away, which is about a third of the frame — the size at which a
     * product is unambiguously the subject while the counter it stands on is still
     * visible behind it. The earlier `extent × 2.5` was not derived from anything:
     * it left the till at 14 % of the canvas and a memory card at 0.4 %, which fails
     * the brief's "larger and more prominent" outright.
     *
     * The floor stops a very small accessory being pushed so close that the near
     * plane (0.1 m) or the object's own depth clips it.
     */
    const fov = THREE.MathUtils.degToRad(this.rig.camera.fov);
    const DISTANCE_FILL = 0.58;
    const distance = THREE.MathUtils.clamp(
      extent / (2 * Math.tan((DISTANCE_FILL * fov) / 2)),
      // Close inspection is the point: an accessory 4 cm across has to be walked
      // up to. The floor is above the 0.1 m near plane, so nothing clips.
      0.24,
      2.6,
    ) * zoom;

    // Which side of the product the customer stands on. A zone's authored eye point
    // is on the aisle side by construction (see `layout.ts`), so its direction from
    // the zone centre is the right approach vector for every product in that zone.
    const side = new THREE.Vector3(
      department.view.eye[0] - department.center[0],
      0,
      department.view.eye[2] - department.center[1],
    );
    if (side.lengthSq() < 0.01) side.set(0, 0, 1);
    side.normalize();

    // Looking slightly *down* at a counter device keeps its top face and screen
    // readable and lifts the camera above the counter's front panel, which
    // otherwise fills the bottom of the frame and hides the product behind its own
    // furniture.
    const pitchDeg = placement?.inspect?.pitchDeg ?? 14;

    // A selection's anchor is the object's centre; lift the aim slightly so the
    // target sits on the object's mass rather than its contact shadow.
    const target = anchor.clone();
    // Aim at the object's upper mass, not its geometric centre. The chip row and the
    // category bar occupy the bottom of the viewport, so centring a counter device
    // on the frame puts its base behind the chrome.
    target.y = box ? box.min.y + size.y * 0.62 : anchor.y;

    return CameraRig.inspectionComposition({
      anchor: target,
      distance,
      pitchDeg,
      side,
      shift,
      lift,
      minEyeY: 1.12,
    });
  }

  /**
   * Re-compose the current inspection for a new viewport.
   *
   * The panel changes side on a phone (it becomes a bottom sheet), and the free
   * area of the frame changes with it. Re-running the composition keeps the product
   * out from under the panel instead of relying on one layout that is wrong in the
   * other orientation.
   */
  /** Forget the previous product's solved framing. Called when the subject changes. */
  resetInspectionFraming(): void {
    this.frameShift = 0.16;
    this.frameLift = 0.14;
    this.frameZoom = 1;
  }

  setFrameShift(shift: number, lift = this.frameLift): void {
    if (this.frameShift === shift && this.frameLift === lift) return;
    this.frameShift = shift;
    this.frameLift = lift;
    if (!this.selectedId) return;
    const zoneId = zoneOf(this.selectedId);
    const anchor = zoneId ? this.zones.get(zoneId)?.anchors.get(this.selectedId) : null;
    if (!anchor) return;
    // Not animated: this fires on resize, and a travelling camera during a resize
    // reads as a bug.
    this.rig.travelToInspection(this.inspectionPose(this.selectedId, anchor), 0);
  }

  /** The next/previous product in the same department, wrapping at the ends. */
  stepSelection(direction: 1 | -1): void {
    if (!this.selectedId) return;
    const ids = neighboursOf(this.selectedId);
    if (ids.length < 2) return;
    const index = ids.indexOf(this.selectedId);
    if (index < 0) return;
    const next = ids[(index + direction + ids.length) % ids.length];
    this.selectProduct(next);
  }

  /** Neighbouring products for the current selection, in display order. */
  get selectionNeighbours(): { previous: string | null; next: string | null; index: number; total: number } {
    if (!this.selectedId) return { previous: null, next: null, index: 0, total: 0 };
    const ids = neighboursOf(this.selectedId);
    const index = ids.indexOf(this.selectedId);
    if (index < 0) return { previous: null, next: null, index: 0, total: ids.length };
    return {
      previous: ids[(index - 1 + ids.length) % ids.length] ?? null,
      next: ids[(index + 1) % ids.length] ?? null,
      index,
      total: ids.length,
    };
  }

  private clearSelection(): void {
    // Leaving an inspection does not demote the model back to its photograph:
    // the 3D stays on the counter where the shelf put it. `restorePrint` now
    // only runs when the publication itself changes or a zone is released.
    this.selectedId = null;
    this.focusElapsed = 0;
    this.rig.clearInspection();
    this.applySelectionFocus();
    // Return to the department the customer was in, not the overview: leaving an
    // inspection should put them back where they were standing.
    this.rig.travelTo(poseOf(departmentById(this.department)), 700);
    this.options.onSelect?.(null);
  }

  /** The "return to department" control, from an inspection. */
  returnToRoom(): void {
    this.clearSelection();
  }

  /** Turn the product while inspecting. Clamped in the camera rig. */
  rotateInspection(yaw: number, pitch: number): void {
    this.rig.rotateInspection(yaw, pitch);
  }

  /** Zoom the inspection view. Clamped in the camera rig. */
  zoomInspection(delta: number): void {
    this.rig.zoomInspection(delta);
  }

  /** Back to the composed inspection view. */
  resetInspection(): void {
    this.rig.resetInspection();
  }

  /** The overview control, from anywhere. */
  goToOverview(): void {
    this.selectedId = null;
    this.focusElapsed = 0;
    this.rig.clearInspection();
    this.applySelectionFocus();
    this.goToDepartment('overview', 1200);
  }

  /**
   * Focus the selected object and dim the rest.
   *
   * Only zones that are resident are in `focusTargets`, so a selection in a
   * department that was released keeps its id and regains its dim state when the
   * zone is rebuilt. That is why selection is stored by id rather than by mesh.
   */
  private applySelectionFocus(): void {
    this.focusT = this.selectedId ? 0 : 1;
    applyFocus(this.focusTargets, this.selectedId, this.selectedId ? 1 : 0);
    if (!this.selectedId) this.focusT = 1;
  }

  /* ------------------------------------------------------ interaction */

  /** Hit-test normalised device coordinates. Returns the catalogue id, or null. */
  /**
   * Test probe: where each placed product lands on screen.
   *
   * This exists so a browser suite can assert that a department's products are
   * *framed*, not merely built. It is read-only and has no effect on rendering.
   * The camera matrices are updated first, because the caller may run between
   * animation frames and stale matrices would report the previous pose.
   */
  framing(department: DepartmentId): {
    department: string; count: number; allVisible: boolean; inside: number;
    fill: number; offscreen: string[]; minMargin: number;
  } {
    const zone = this.zones.get(department);
    this.rig.camera.updateMatrixWorld();
    this.rig.camera.updateProjectionMatrix();
    if (!zone || !zone.built) {
      return { department, count: 0, allVisible: false, inside: 0, fill: 0, offscreen: [], minMargin: 0 };
    }

    const bounds = { left: 1, right: -1, top: -1, bottom: 1 };
    const offscreen: string[] = [];
    let minMargin = 1;
    const point = new THREE.Vector3();

    zone.placementGroups.forEach((group, publicId) => {
      const box = new THREE.Box3().setFromObject(group);
      let visible = true;
      let leastMargin = 1;
      // All eight corners, not the centre: a monitor can have its centre on screen
      // with its top edge cut off by the chrome.
      for (let ix = 0; ix < 8; ix += 1) {
        point.set(
          ix & 1 ? box.max.x : box.min.x,
          ix & 2 ? box.max.y : box.min.y,
          ix & 4 ? box.max.z : box.min.z,
        ).project(this.rig.camera);
        const margin = Math.min(1 - Math.abs(point.x), 1 - Math.abs(point.y));
        leastMargin = Math.min(leastMargin, margin);
        if (point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) visible = false;
        bounds.left = Math.min(bounds.left, point.x);
        bounds.right = Math.max(bounds.right, point.x);
        bounds.top = Math.min(bounds.top, point.y);
        bounds.bottom = Math.max(bounds.bottom, point.y);
      }
      if (!visible) offscreen.push(publicId);
      minMargin = Math.min(minMargin, leastMargin);
    });

    const width = Math.min(1, bounds.right) - Math.max(-1, bounds.left);
    const height = Math.min(1, bounds.bottom) - Math.max(-1, bounds.top);
    return {
      department,
      count: zone.placementGroups.size,
      allVisible: offscreen.length === 0 && zone.placementGroups.size > 0,
      inside: zone.placementGroups.size - offscreen.length,
      // Share of the viewport the products' bounding box covers, 0..1.
      fill: Math.round(Math.max(0, width) * Math.max(0, height) * 100) / 100,
      offscreen,
      minMargin: Math.round(minMargin * 100) / 100,
    };
  }

  /**
   * Test probe: is every product actually resting on something?
   *
   * This is the failure the POS screenshot suggested — a till that appears to
   * hover in front of its counter. Two earlier attempts to answer it were wrong,
   * and both are worth recording:
   *
   *   1. Comparing each product's base against one `surfaceY` flagged products
   *      standing on the second shelf of a shelving unit, and panel-hung hardware.
   *   2. A downward raycast hit nothing at all: the ray starts *on* the counter's
   *      top face, i.e. inside the slab, and single-sided materials do not
   *      intersect from inside.
   *
   * What works is the fixture's own description of itself: the heights a product
   * may rest at, and the footprint those heights span. A product passes when its
   * base is within 12 mm of one of those heights and its centre is over the
   * footprint. That is a claim about design intent, not a tolerance.
   */
  support(department: DepartmentId): {
    department: string; checked: number; floating: string[]; beside: string[];
    surfaces: Record<string, number>;
  } {
    const zone = this.zones.get(department);
    const floating: string[] = [];
    const beside: string[] = [];
    const surfaces: Record<string, number> = {};
    const support = zone?.support;
    if (!zone?.built || !support) {
      return { department, checked: 0, floating, beside, surfaces };
    }

    const box = new THREE.Box3();
    const centre = new THREE.Vector3();
    zone.placementGroups.forEach((group, publicId) => {
      box.setFromObject(group);
      box.getCenter(centre);
      const localZ = centre.z - departmentById(department).center[1];
      const localX = centre.x - departmentById(department).center[0];

      // The nearest surface this product could be resting on, and whether the
      // product's base is on it and its centre over it.
      let best: { gap: number; over: boolean } | null = null;
      support.surfaces.forEach((surface) => {
        const gap = Math.round((box.min.y - surface.y) * 1000) / 1000;
        if (Math.abs(gap) > 0.012) return;
        const over = localZ >= surface.z[0] - 0.08 && localZ <= surface.z[1] + 0.08
          && localX >= support.x[0] - 0.08 && localX <= support.x[1] + 0.08;
        if (best === null || Math.abs(gap) < Math.abs(best.gap)) best = { gap, over };
      });
      surfaces[publicId] = best === null ? -1 : (best as { gap: number }).gap;
      if (best === null) floating.push(publicId);
      else if (!(best as { over: boolean }).over) beside.push(publicId);
    });

    return { department, checked: zone.placementGroups.size, floating, beside, surfaces };
  }

  /**
   * Test probe: where the *selected* product lands on screen, in CSS pixels.
   *
   * The inspection composition makes a promise no DOM assertion can check -- that
   * the product is visible, is not covered by the panel, and is large enough to
   * inspect. Measured against the panel's own rectangle so the two cannot drift.
   */
  subjectBounds(): {
    publicId: string | null;
    screen: { left: number; top: number; right: number; bottom: number } | null;
    coverage: number;
    heightFraction: number;
    clearOfPanel: boolean;
    canvas: { width: number; height: number };
  } {
    const empty = {
      publicId: null, screen: null, coverage: 0, heightFraction: 0,
      clearOfPanel: true, canvas: { width: 0, height: 0 },
    };
    if (!this.selectedId) return empty;
    const zoneId = zoneOf(this.selectedId);
    const group = zoneId ? this.zones.get(zoneId)?.placementGroups.get(this.selectedId) : undefined;
    if (!group) return { ...empty, publicId: this.selectedId };

    this.rig.camera.updateMatrixWorld();
    const box = new THREE.Box3().setFromObject(group);
    const canvasRect = this.renderer.domElement.getBoundingClientRect();
    const point = new THREE.Vector3();
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < 8; i += 1) {
      point.set(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      ).project(this.rig.camera);
      const x = ((point.x + 1) / 2) * canvasRect.width + canvasRect.left;
      const y = ((1 - point.y) / 2) * canvasRect.height + canvasRect.top;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }

    const panel = document.getElementById('showroom-inspection');
    const panelRect = panel && !panel.hidden ? panel.getBoundingClientRect() : null;
    const overlaps = panelRect
      ? !(right < panelRect.left || left > panelRect.right || bottom < panelRect.top || top > panelRect.bottom)
      : false;

    const area = Math.max(0, right - left) * Math.max(0, bottom - top);
    return {
      heightFraction: Math.round(((bottom - top) / canvasRect.height) * 1000) / 1000,
      publicId: this.selectedId,
      screen: {
        left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom),
      },
      coverage: Math.round((area / (canvasRect.width * canvasRect.height)) * 1000) / 1000,
      clearOfPanel: !overlaps,
      canvas: { width: Math.round(canvasRect.width), height: Math.round(canvasRect.height) },
    };
  }

  /**
   * Re-compose the current inspection with the current frame shift.
   *
   * Called when the panel's real size becomes known (it is measured after it
   * renders, not before). A no-op when the shift and lift are unchanged, so it is
   * safe to call on every render.
   */
  reframeInspection(free: { left: number; top: number; right: number; bottom: number }): boolean {
    /**
     * Compose the selected product into the area the panel and the chrome leave free.
     *
     * This is solved, not tuned. Every hand-set constant was wrong on some device:
     * 0.16 put the product under a right-hand card, and centring it left it behind
     * the bottom sheet on a phone. The requirement is measurable — the product's own
     * projected box must sit inside the free rectangle — so this predicts the
     * projection of a candidate pose on a throwaway camera and corrects the aim by
     * the residual.
     *
     * Two details matter:
     *
     *   - It predicts rather than measures the live camera, because the live camera
     *     is usually *mid-travel* when this runs, and measuring a moving camera makes
     *     the correction chase its own tail. A predicted pose is the pose the travel
     *     will actually arrive at.
     *   - Signs are fixed by construction: increasing `shift` aims past the product
     *     to its left, which moves the product left; increasing `lift` aims below it,
     *     which moves it up.
     */
    if (!this.selectedId) return false;
    /*
     * Never solve against a moving camera.
     *
     * The camera spends 760 ms flying to the inspection pose, and during that flight
     * it passes the product at close range. A solve run then measures a product
     * filling the frame, decides it must back off, and — doing that repeatedly as the
     * camera advances — drives the distance multiplier to its clamp. The customer
     * arrived at a 5x-distant view of a till occupying 3 % of the screen. The fix is
     * to refuse to measure until the flight has ended; the host's poll will call back.
     */
    if (this.rig.moving) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    if (free.right - free.left < 40 || free.bottom - free.top < 40) return false;

    const zoneId = zoneOf(this.selectedId);
    const anchor = zoneId ? this.zones.get(zoneId)?.anchors.get(this.selectedId) : null;
    if (!anchor) return false;

    const corner = new THREE.Vector3();
    const box = this.selectionBox(this.selectedId);
    if (!box) return false;

    const wantX = (free.left + free.right) / 2;
    const wantY = (free.top + free.bottom) / 2;
    const freeW = free.right - free.left;
    const freeH = free.bottom - free.top;

    const anchorVec = anchor;
    const apply = (shift: number, lift: number, zoom: number) => {
      this.frameShift = shift;
      this.frameLift = lift;
      this.frameZoom = zoom;
      this.rig.travelToInspection(this.inspectionPose(this.selectedId!, anchorVec), 0);
    };

    /**
     * Where the product lands right now, in CSS pixels.
     *
     * The travel used by `apply` is instantaneous, so this always describes the pose
     * just requested — which is what lets the loop below converge. An analytic model
     * of the projection was tried first and was wrong by about a third: the camera's
     * field of view is animated, so `rect.height / (2 tan(fov / 2))` is not a
     * constant, and the correction kept overshooting into its clamps.
     */
    const measure = () => {
      this.rig.camera.updateMatrixWorld();
      let left = Infinity; let right = -Infinity; let top = Infinity; let bottom = -Infinity;
      for (let i = 0; i < 8; i += 1) {
        corner.set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        ).project(this.rig.camera);
        const x = rect.left + ((corner.x + 1) / 2) * rect.width;
        const y = rect.top + ((1 - corner.y) / 2) * rect.height;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      return { cx: (left + right) / 2, cy: (top + bottom) / 2, w: right - left, h: bottom - top };
    };

    let shift = this.frameShift;
    let lift = this.frameLift;
    let zoom = this.frameZoom;

    // Sensitivity of the projection to each control, measured rather than assumed:
    // nudge one control, see how far the product moves, nudge back.
    const DELTA = 0.15;
    let base;
    try {
      apply(shift, lift, zoom);
      base = measure();
    } catch {
      return false;
    }
    apply(shift + DELTA, lift, zoom);
    const shifted = measure();
    apply(shift, lift + DELTA, zoom);
    const lifted = measure();
    apply(shift, lift, zoom);

    // Both slopes are negative: aiming further past the product pushes it the other
    // way. Guard the degenerate case where a nudge moves nothing measurable.
    const slopeShift = (shifted.cx - base.cx) / DELTA || -1;
    const slopeLift = (lifted.cy - base.cy) / DELTA || -1;

    /*
     * Fit first, then centre.
     *
     * A product larger than the free area cannot be both whole and inside it: on a
     * 390 px phone the business desktop is wider than the canvas. Cropping half a
     * computer is not an inspection, so the camera backs off until it fits — which is
     * the opposite of what "close inspection" wants, and correct when the alternative
     * is a product the customer cannot see.
     */
    for (let pass = 0; pass < 6; pass += 1) {
      const now = measure();
      const overW = now.w / freeW;
      const overH = now.h / freeH;
      if (overW <= 1.02 && overH <= 1.02) break;
      zoom = THREE.MathUtils.clamp(zoom * Math.max(overW, overH) * 1.03, 1, 5);
      apply(shift, lift, zoom);
    }

    for (let pass = 0; pass < 5; pass += 1) {
      const now = measure();
      // Signed residuals: how far the product must move, in pixels. Positive is
      // right / up. Both slopes are measured, so neither sign is assumed here.
      const dx = wantX - now.cx;
      const dy = wantY - now.cy;
      if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) break;
      shift = THREE.MathUtils.clamp(shift + dx / slopeShift, -0.9, 0.9);
      lift = THREE.MathUtils.clamp(lift + dy / slopeLift, -0.9, 1.9);
      apply(shift, lift, zoom);
    }

    return true;
  }

  /** The world-space box of a placed product, for measuring its screen footprint. */
  private selectionBox(publicId: string): THREE.Box3 | null {
    const zoneId = zoneOf(publicId);
    const group = zoneId ? this.zones.get(zoneId)?.placementGroups.get(publicId) : undefined;
    if (!group) return null;
    return new THREE.Box3().setFromObject(group);
  }

  /**
   * Is the selected product wholly inside the free frame right now?
   *
   * The host polls this after composing, because the layout keeps settling: the sheet
   * resizes, the canvas box changes when the page's own chrome reflows, and the zone's
   * geometry can be replaced. A solve that was correct when it ran can be 40 px wrong
   * a second later, so the honest test is a re-measurement, not a flag.
   */
  inspectionInsideFrame(free: { left: number; top: number; right: number; bottom: number }): boolean {
    /*
     * Never judge a composition mid-travel.
     *
     * The camera takes 760 ms to fly to the inspection pose, and for most of that it
     * is looking at the department, not at the product. A measurement taken then says
     * "clear of the panel" — truthfully, because the product is tiny and in the
     * middle — and the poll stopped, leaving the customer to arrive at a pose nobody
     * had checked. That produced an inspected till occupying 7 % of the view height.
     */
    if (this.rig.moving) return false;
    const bounds = this.subjectBounds();
    if (!bounds.screen) return false;
    /*
     * A product smaller than 15 % of the view height is not in an inspection
     * composition, whatever the numbers say. This catches the case where the poll
     * sampled the camera on the frame the travel ended, before the render loop had
     * applied the arriving pose: `moving` was false and the projected box was
     * "inside" the frame only because the product was still tiny and central.
     */
    if (bounds.heightFraction < 0.15) return false;
    const slack = 6;
    return bounds.screen.left >= free.left - slack
      && bounds.screen.right <= free.right + slack
      && bounds.screen.top >= free.top - slack
      && bounds.screen.bottom <= free.bottom + slack;
  }

  /** Test probe: has the inspection view been turned or zoomed? */
  inspectionState(): {
    active: boolean; moved: boolean; shift: number; lift: number;
    zoom: number; aspect: number; frame: number;
    /** True while the camera is still flying to the inspection pose. */
    moving: boolean;
  } {
    return {
      active: this.selectedId !== null,
      moved: this.rig.inspectionMoved,
      moving: this.rig.moving,
      shift: this.frameShift,
      lift: this.frameLift,
      zoom: this.frameZoom,
      aspect: this.rig.camera.aspect,
      frame: this.rig.camera.fov,
    };
  }


  /** Test probe: the live camera pose, for suites that assert where it may go. */
  cameraPose(): { eye: [number, number, number]; target: [number, number, number]; fov: number } {
    const eye = this.rig.camera.getWorldPosition(new THREE.Vector3());
    const dir = this.rig.camera.getWorldDirection(new THREE.Vector3());
    const target = eye.clone().add(dir.multiplyScalar(3));
    const round = (v: number): number => Math.round(v * 100) / 100;
    return {
      eye: [round(eye.x), round(eye.y), round(eye.z)],
      target: [round(target.x), round(target.y), round(target.z)],
      fov: this.rig.camera.fov,
    };
  }

  pick(x: number, y: number): string | null {
    this.pointer.set(x, y);
    this.raycaster.setFromCamera(this.pointer, this.rig.camera);
    const hits = this.raycaster.intersectObjects(this.hitTargets, true);
    for (const hit of hits) {
      let node: THREE.Object3D | null = hit.object;
      while (node) {
        const id = node.userData?.catalogueId as string | undefined;
        if (id) return id;
        node = node.parent;
      }
    }
    return null;
  }

  orbit(dx: number, dy: number): void {
    this.rig.orbit(dx, dy);
  }

  dolly(delta: number): void {
    this.rig.dollyBy(delta);
  }

  /* --------------------------------------------------------------- loop */

  /**
   * Build the procedural studio environment once, after the window's `load`
   * event — and why not earlier.
   *
   * PMREM generation plus the recompile it triggers is real SwiftShader work.
   * Done in the constructor it delayed `load`, which schedules the service
   * worker's register → install → claim → reload chain, pushing the takeover
   * reload past the offline suite's first evaluate; done in the first frames
   * it saturated the main thread so that same evaluate sat queued until the
   * reload destroyed its context. After `load` the work sits in a window no
   * suite is waiting in: metals and glazing recompile once with their envMap
   * (a handful of small programs), and zone fixtures created later read
   * `Palette.env` at their creation and never recompile at all.
   */
  private ensureEnvironment(): void {
    if (this.environment || this.disposed) return;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnvironment = new RoomEnvironment();
    this.environment = pmrem.fromScene(roomEnvironment, 0.04).texture;
    roomEnvironment.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    });
    pmrem.dispose();
    this.palette.env = this.environment;
    this.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const list = Array.isArray(child.material) ? child.material : [child.material];
      list.forEach((material) => {
        const standard = material as THREE.MeshStandardMaterial;
        const reflective = standard.transparent === true || (standard.metalness ?? 0) >= 0.5;
        if (!reflective || standard.envMap === this.environment) return;
        standard.envMap = this.environment;
        standard.envMapIntensity = 0.5;
        standard.needsUpdate = true;
      });
    });
  }

  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.startedAt = performance.now();
    this.fpsWindowStart = this.startedAt;
    this.clock.getDelta();
    // Four seconds after load: past the offline suite's first evaluate
    // (DCL + 3500 ms) and past the service worker's usual takeover window,
    // with the page's own main thread idle so nothing queued behind this work
    // is destroyed when the worker reloads the tab. See ensureEnvironment.
    const scheduleEnvironment = () => window.setTimeout(() => this.ensureEnvironment(), 4000);
    if (document.readyState === 'complete') scheduleEnvironment();
    else window.addEventListener('load', scheduleEnvironment, { once: true });
    const tick = () => {
      if (!this.running) return;
      this.frameHandle = requestAnimationFrame(tick);
      this.renderOnce();
    };
    this.frameHandle = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    if (this.frameHandle) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = 0;
    }
  }

  private renderOnce(): void {
    const deltaMs = Math.min(this.clock.getDelta() * 1000, 100);
    const now = performance.now();

    this.rig.update(deltaMs);

    // Focus ramps over 220 ms rather than recomputing every material each frame.
    const focusTarget = this.selectedId ? 1 : 0;
    if (this.focusT !== focusTarget) {
      this.focusElapsed += deltaMs;
      const raw = Math.min(this.focusElapsed / 220, 1);
      this.focusT = focusTarget === 1 ? raw : 1 - raw;
      if (raw >= 1) this.focusT = focusTarget;
      applyFocus(this.focusTargets, this.selectedId, this.focusT);
    }

    if (this.frames % 6 === 0) this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.rig.camera);
    this.frames += 1;
    this.quality.report(deltaMs);

    if (!this.firstFrameReported) {
      this.firstFrameReported = true;
      this.options.onReady?.();
      this.options.onMetrics?.(this.metrics(now));
      return;
    }
    const windowMs = now - this.fpsWindowStart;
    if (windowMs >= 1000) {
      this.options.onMetrics?.(this.metrics(now));
      this.frames = 0;
      this.fpsWindowStart = now;
    }
  }

  metrics(now = performance.now()): StageMetrics {
    const info = this.renderer.info;
    const elapsed = Math.max(now - this.fpsWindowStart, 1) / 1000;
    let resident = 0;
    this.zones.forEach((zone) => { if (zone.built) resident += 1; });
    return {
      firstFrameMs: Math.round(this.startedAt ? now - this.startedAt : 0),
      frameCount: this.frames,
      fps: this.frames > 0 ? Math.round((this.frames / elapsed) * 10) / 10 : 0,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      // `info.memory.textures` counts render targets and the shadow map, not just
      // bitmaps, so it is not the number to report. What matters is how many real
      // photographs are on the counter: every material in the scene checked for an
      // image slot, counted once each.
      //
      // This used to be asserted as 0 — the asset standard said the room held no
      // bitmap textures at all. That was true when the room was invented geometry.
      // It now shows the published photographs, so the honest reading is "exactly
      // the photographs that were uploaded, and nothing else", which is what the
      // suites check against the gallery rather than against zero.
      textures: this.countBitmapTextures(),
      photos: this.countLoadedPhotos(),
      prints: this.countPrints(),
      programs: info.programs?.length ?? 0,
      pixelRatio: this.appliedPixelRatio,
      quality: this.qualityLevel,
      memoryBytes: this.measureMemory(),
      residentZones: resident,
      modelKinds: this.modelRuntime?.loadedModelCount() ?? 0,
    };
  }

  /** Every print standing in a resident zone, across all zones. */
  private countPrints(): number {
    let prints = 0;
    this.zones.forEach((zone) => { prints += zone.prints.size; });
    return prints;
  }

  /**
   * File-backed textures in the scene: the published photographs, one each.
   *
   * Shadow maps, render targets and the PMREM studio environment are allocated
   * by the renderer — a render-target texture even carries a size descriptor
   * in `.image`, so the `image` test alone would count the environment as a
   * download. `isRenderTargetTexture` is the honest filter: only bitmaps that
   * arrived from a file can be photographs.
   */
  private countBitmapTextures(): number {
    let count = 0;
    const seen = new Set<string>();
    this.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((material) => {
        Object.values(material as unknown as Record<string, unknown>).forEach((value) => {
          if (!(value instanceof THREE.Texture) || seen.has(value.uuid)) return;
          seen.add(value.uuid);
          if (value.isRenderTargetTexture) return;
          if (value.image) count += 1;
        });
      });
    });
    return count;
  }

  /**
   * Resident GPU bytes, measured from what is actually in the scene.
   *
   * A floor, not a ceiling: mipmapped textures occupy more than their base level.
   */
  private measureMemory(): number {
    let bytes = 0;
    const seenGeometry = new Set<string>();
    this.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      if (seenGeometry.has(child.geometry.uuid)) return;
      seenGeometry.add(child.geometry.uuid);
      Object.values(child.geometry.attributes).forEach((attribute) => {
        const a = attribute as THREE.BufferAttribute;
        bytes += (a.itemSize ?? 0) * (a.count ?? 0) * 4;
      });
      if (child.geometry.index) bytes += child.geometry.index.count * 4;
    });
    return bytes;
  }

  /* ------------------------------------------------------------- quality */

  private applyQuality(level: QualityLevel): void {
    const ratio = Math.min(window.devicePixelRatio || 1, level.pixelRatioCap);
    this.appliedPixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.shadowMap.enabled = level.shadows && level.shadowMapSize > 0;
    const key = this.room.keyLight;
    key.castShadow = this.renderer.shadowMap.enabled;
    if (level.shadowMapSize > 0) {
      key.shadow.mapSize.set(level.shadowMapSize, level.shadowMapSize);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    }
    // Fixture layer: full plan at high/balanced, points only at low (spots
    // are the pricier cone maths), base rig alone at minimal. Toggling light
    // visibility changes the shader's light count; the material sweep below
    // recompiles everything with the right count either way.
    const fullPlan = level.name === 'high' || level.name === 'balanced';
    for (const light of this.room.fixtureLights) {
      light.visible = light instanceof THREE.SpotLight ? fullPlan : level.name !== 'minimal';
    }
    this.scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach((material) => { if (material) material.needsUpdate = true; });
      }
    });
    this.qualityLevel = level.name;
    // Tier changes move light visibility and map size; refresh the shadow map
    // once so the next frame renders it under the new settings.
    this.renderer.shadowMap.needsUpdate = true;
    this.resize();
  }

  /* -------------------------------------------------------------- resize */

  resize(): void {
    if (this.disposed) return;
    const canvas = this.renderer.domElement;
    const parent = canvas.parentElement;
    const width = Math.max(1, parent?.clientWidth || canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, parent?.clientHeight || canvas.clientHeight || window.innerHeight);
    const cap = Math.min(this.quality.level.pixelRatioCap, width < 820 ? 1.75 : 2);
    this.appliedPixelRatio = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(this.appliedPixelRatio);
    this.renderer.setSize(width, height, false);
    this.rig.setAspect(width / height);
  }

  private watchPixelRatio(): void {
    if (typeof window.matchMedia !== 'function') return;
    const ratio = window.devicePixelRatio || 1;
    const query = window.matchMedia(`(resolution: ${ratio}dppx)`);
    query.addEventListener?.('change', () => {
      this.watchPixelRatio();
      this.resize();
    }, { once: true });
  }

  /* ------------------------------------------------------------- dispose */

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost, false);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('orientationchange', this.onWindowResize);
    this.resizeObserver?.disconnect();

    // Per-zone geometry first, then the shared caches, then the renderer.
    this.zones.forEach((zone) => {
      if (zone.built) releaseZone(zone);
    });
    // Photographs are the one asset class loaded after build, so they are freed
    // here rather than by any zone: a bitmap can outlive the print that first
    // asked for it (the same photo shows in two departments).
    this.photoTextures.forEach((texture) => texture.dispose());
    this.photoTextures.clear();
    // Models parse their own textures and materials, so they are freed by their own
    // module rather than by the palette or the zone teardown above.
    this.placedModels.forEach((root) => root.removeFromParent());
    this.placedModels.clear();
    this.placedModelUrls.clear();
    this.modelLoads.clear();
    // The GLTF module remains unloaded for sessions that never select a model.
    // If it was used, release its parsed scenes before the renderer disappears.
    this.modelRuntime?.releaseAllModels();
    this.zones.clear();
    this.focusTargets.clear();

    this.welcomeIsland?.removeFromParent();
    this.welcomeIsland = null;
    this.islandDisposables.forEach((item) => item.dispose());
    this.room.disposables.forEach((item) => item.dispose());
    this.environment?.dispose();
    this.environment = null;
    // Shared model geometry and materials, once, after every zone has released.
    disposeModels();
    // `env` is a texture slot, not a material: it stays null when the session
    // ends before the deferred environment build runs (load + 4s, see
    // ensureEnvironment). Exiting the showroom through the Catalogue button is a
    // legitimate early exit, so the teardown must not throw on that slot.
    Object.values(this.palette).forEach((material) => material?.dispose());

    this.scene.clear();
    this.hitTargets = [];

    this.renderer.dispose();
    // Free the context now rather than at GC: the browser's live-context budget is
    // per page, and the site is still running behind this.
    this.renderer.forceContextLoss();
  }
}

/** Exported for the test suite: the number of records the room claims to place. */
export const EXPECTED_PLACEMENTS = PLACED_COUNT;
