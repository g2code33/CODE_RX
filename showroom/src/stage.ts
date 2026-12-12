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
import { createPalette, disposeModels, getModel, modelCacheSize, type Palette } from './models';
import { buildIsland } from './fixtures';
import {
  DEPARTMENTS, ISLAND, OVERVIEW, departmentById, type DepartmentId, type Department,
} from './layout';
import { ZONES, PLACED_COUNT, zoneOf } from './catalogue';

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
import { applyFocus, prepareForDimming, type DimTarget } from './focus';
import { QualityController, type QualityLevel } from './quality';

export interface StageMetrics {
  firstFrameMs: number;
  frameCount: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  /** File-backed textures only. Shadow maps and render targets are excluded. */
  textures: number;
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
}

const poseOf = (department: Department): Pose => ({
  position: new THREE.Vector3(...department.view.eye),
  target: new THREE.Vector3(...department.view.target),
});

export class Stage {
  private readonly renderer: THREE.WebGLRenderer;

  private readonly scene = new THREE.Scene();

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

    // One welcome plinth on the island, so the centre of the room is not empty.
    const welcome = new THREE.Group();
    welcome.add(getModel('serviceStation', this.palette));
    // On the island's top surface (0.9 m), not floating at the old doubled height.
    welcome.position.set(ISLAND.center[0], 0.9, ISLAND.center[1]);
    welcome.userData.catalogueId = null;
    this.welcomeIsland = welcome;
    this.scene.add(welcome);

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
      support: null,
      built: false,
    });
    ZONES.forEach((content) => {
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
    zone.built = true;

    // Each placement gets its own cloned materials so dimming one does not dim
    // its neighbours; see focus.ts.
    built.placementGroups.forEach((group, publicId) => {
      this.focusTargets.set(publicId, prepareForDimming(group));
    });

    this.scene.add(built.root);
    this.refreshHitTargets();
    // Any selection that lives in this zone must regain its presence.
    if (this.selectedId) this.applySelectionFocus();
    this.options.onZoneState?.(id, 'ready');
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
      zone.built = true;
      built.placementGroups.forEach((group, publicId) => {
        this.focusTargets.set(publicId, prepareForDimming(group));
      });
      this.scene.add(built.root);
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
      publicIds.forEach((publicId) => this.focusTargets.delete(publicId));
      releaseZone(zone);
      resident -= 1;
      this.options.onZoneState?.(id, 'released');
    });
    this.refreshHitTargets();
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

  selectProduct(publicId: string | null): void {
    if (this.disposed) return;
    if (publicId === null) {
      this.clearSelection();
      return;
    }
    const zoneId = zoneOf(publicId);
    if (!zoneId) return;

    // Selecting a product in another department moves the customer to it, then
    // inspects. That is how a search result or a chip from elsewhere should behave.
    if (zoneId !== this.department) {
      this.department = zoneId;
      this.ensureZone(zoneId);
      this.options.onDepartment?.(zoneId);
      this.releaseDistantZones();
    }

    const zone = this.zones.get(zoneId);
    const anchor = zone?.anchors.get(publicId);
    if (!anchor) return;

    this.selectedId = publicId;
    this.focusElapsed = 0;

    const placement = zone?.content.placements.find((p) => p.publicId === publicId);
    const distance = placement?.inspect?.distance ?? 1.5;
    const pitch = placement?.inspect?.pitchDeg ?? (placement?.model === 'wallPanel' ? 2 : 10);
    this.rig.travelTo(CameraRig.inspectPose(anchor, distance, pitch), 700);

    this.applySelectionFocus();
    this.options.onSelect?.({ publicId, department: zoneId });
  }

  private clearSelection(): void {
    this.selectedId = null;
    this.focusElapsed = 0;
    this.applySelectionFocus();
    // Return to the department the customer was in, not the overview: leaving an
    // inspection should put them back where they were standing.
    this.rig.travelTo(poseOf(departmentById(this.department)), 700);
    this.options.onSelect?.(null);
  }

  /** The "back to the room" control, from an inspection. */
  returnToRoom(): void {
    this.clearSelection();
  }

  /** The "overview" control, from anywhere. */
  goToOverview(): void {
    this.selectedId = null;
    this.focusElapsed = 0;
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

  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.startedAt = performance.now();
    this.fpsWindowStart = this.startedAt;
    this.clock.getDelta();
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
      // bitmaps — it reads 3 in a scene that loads no image at all. What the asset
      // standard actually forbids is a *file-backed* texture, so that is what is
      // counted: every material in the scene checked for an image slot.
      textures: this.countBitmapTextures(),
      programs: info.programs?.length ?? 0,
      pixelRatio: this.appliedPixelRatio,
      quality: this.qualityLevel,
      memoryBytes: this.measureMemory(),
      residentZones: resident,
      modelKinds: modelCacheSize(),
    };
  }

  /**
   * File-backed textures in the scene: 0 by design (see `ASSET_STANDARD.md` §4).
   *
   * Shadow maps and render targets are allocated by the renderer and have no
   * `image` source, so they are excluded rather than conflated with downloads.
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
    this.scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach((material) => { if (material) material.needsUpdate = true; });
      }
    });
    this.qualityLevel = level.name;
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
    this.zones.clear();
    this.focusTargets.clear();

    this.welcomeIsland?.removeFromParent();
    this.welcomeIsland = null;
    this.islandDisposables.forEach((item) => item.dispose());
    this.room.disposables.forEach((item) => item.dispose());
    // Shared model geometry and materials, once, after every zone has released.
    disposeModels();
    Object.values(this.palette).forEach((material) => material.dispose());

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
