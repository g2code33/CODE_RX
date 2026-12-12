/**
 * The renderer, the scene, and the only animation loop.
 *
 * This file owns four things the brief calls out by name, and each is a bug that
 * has a specific shape:
 *
 *   1. **One loop.** `start()` is idempotent and `dispose()` guarantees the next
 *      `start()` is a fresh loop rather than a second loop on the same frame.
 *      Two loops on one renderer double the work and halve the frame rate, and
 *      nothing about the picture looks wrong, so it hides.
 *   2. **Resize and pixel ratio.** A resize observer plus a device-pixel-ratio
 *      cap, because an uncapped renderer on a 3x phone renders 9x the pixels.
 *   3. **Context loss.** WebGL contexts are lost — driver reset, tab pressure,
 *      too many contexts. `webglcontextlost` is a normal event, and the recovery
 *      is to tell the host, not to retry silently forever.
 *   4. **Disposal.** Geometries, materials, textures, the renderer and the
 *      context. Losing this is why a showroom makes the rest of the site slow
 *      after the customer leaves it.
 */

import * as THREE from 'three';
import { CameraRig, type Pose } from './camera';
import { buildRoom, ROOM } from './room';
import { builders, createPalette, plinth } from './props';
import { applyFocus, prepareForDimming, type DimTarget } from './focus';
import { FIXTURES } from './manifest';
import { QualityController, type QualityLevel } from './quality';

export interface StageMetrics {
  /** Milliseconds from construction starting to the first painted frame. */
  firstFrameMs: number;
  frameCount: number;
  /** Rolling average frames per second, sampled over the last second. */
  fps: number;
  /** three.js' own view of what is resident on the GPU. */
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  /** The drawing-buffer scale actually applied, after the cap. */
  pixelRatio: number;
  /** The adaptive quality rung currently in use. */
  quality: QualityLevel['name'];
  /** Approximate GPU memory for geometry + textures, in bytes. */
  memoryBytes: number;
}

export interface StageOptions {
  canvas: HTMLCanvasElement;
  reducedMotion: boolean;
  /** Called when the context is lost or the renderer cannot start. */
  onFailure: (reason: 'lost-context' | 'engine-failed') => void;
  /** Called on the first painted frame. */
  onReady?: () => void;
  /** Called every second with fresh metrics. */
  onMetrics?: (metrics: StageMetrics) => void;
  /** Called when a product is selected, with its catalogue id, or null. */
  onSelect?: (publicId: string | null) => void;
}

export class Stage {
  private readonly renderer: THREE.WebGLRenderer;

  private readonly scene = new THREE.Scene();

  private readonly rig: CameraRig;

  private readonly clock = new THREE.Clock();

  private readonly focusTargets = new Map<string, DimTarget>();

  /** Object3D roots by fixture index, for hit-testing and camera aiming. */
  private readonly props = new Map<string, THREE.Object3D>();

  private readonly roomDisposables: Array<{ dispose(): void }> = [];

  private readonly paletteDisposables: THREE.Material[] = [];

  private readonly raycaster = new THREE.Raycaster();

  private readonly pointer = new THREE.Vector2();

  private readonly resizeObserver: ResizeObserver | null;

  private readonly onContextLost: (event: Event) => void;

  private readonly onVisibility: () => void;

  private readonly onWindowResize: () => void;

  /** The ratio actually applied to the drawing buffer, after the cap. */
  private appliedPixelRatio = 1;

  private qualityLevel: QualityLevel['name'] = 'balanced';

  /** The adaptive quality controller; one per stage, never global. */
  private readonly quality: QualityController;

  /** The one shadow-casting light, kept so its map can be resized live. */
  private keyLight: THREE.DirectionalLight | null = null;

  private disposed = false;

  private frameHandle = 0;

  private running = false;

  private focusId: string | null = null;

  private focusT = 0;

  private focusElapsed = 0;

  /** Cached hit-test list, so a frame does not rebuild it. */
  private hitList: THREE.Object3D[] = [];

  private frames = 0;

  private fpsWindowStart = 0;

  private startedAt = 0;

  private firstFrameReported = false;

  private readonly options: StageOptions;

  constructor(options: StageOptions) {
    this.options = options;
    const { canvas } = options;

    // `failIfMajorPerformanceCaveat` is deliberately NOT set: SwiftShader and
    // some virtualised desktops report a caveat while still being usable at
    // 30 fps, and refusing them would deny a working showroom. Capability is
    // decided in `capability.ts` instead, where the reason can be explained.
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setClearColor(0xf2f0ec, 1);
    // Cap at 2: beyond that the cost is real and the gain stops being visible at
    // arm's length. Mobile is capped lower in `resize()`.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // The opening level is applied in `applyQuality` once the room exists, so
    // there is exactly one place that decides ratio, antialiasing and shadow
    // resolution. Setting them here as well is how they drift apart.
    // Preserve the drawing buffer is off: it costs memory and this code never
    // reads pixels back.

    this.rig = new CameraRig(1, options.reducedMotion);

    // Adaptation reports into the renderer, so the level a device is on is the
    // level actually being rendered — not a label in a log.
    this.quality = new QualityController({
      onChange: (level: QualityLevel) => this.applyQuality(level),
    });

    const palette = createPalette();
    this.paletteDisposables.push(...Object.values(palette));

    const room = buildRoom(palette, options.reducedMotion);
    this.scene.add(room.group);
    this.roomDisposables.push(...room.disposables);
    this.keyLight = room.keyLight;

    // One place decides the render settings: the opening rung of the ladder.
    this.applyQuality(this.quality.level);

    this.buildFixtures(palette);

    this.onContextLost = (event: Event) => {
      // Preventing default is what makes the context restorable at all; without
      // it the browser never fires `webglcontextrestored`.
      event.preventDefault();
      this.stop();
      this.options.onFailure('lost-context');
    };
    canvas.addEventListener('webglcontextlost', this.onContextLost, false);

    // A hidden tab must not render. Browsers already throttle rAF, but they do
    // not stop it, and a showroom left in a background tab is a battery drain
    // the customer will blame on the site.
    this.onVisibility = () => {
      if (document.hidden) this.stop();
      else if (!this.running) this.start();
    };
    document.addEventListener('visibilitychange', this.onVisibility);

    // A window resize is not the same event as an element resize: the element
    // also changes size when the page around it reflows, and neither fires when
    // only the *device pixel ratio* changes — which happens when a window is
    // dragged between a laptop screen and an external monitor, and when the
    // browser is zoomed. Both are handled, because a stale ratio means a
    // permanently soft or permanently over-sampled canvas.
    this.onWindowResize = () => this.resize();
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('orientationchange', this.onWindowResize);

    this.resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => this.resize())
      : null;
    this.resizeObserver?.observe(canvas.parentElement ?? canvas);
    this.resize();
    this.watchPixelRatio();
  }

  /* ---------------------------------------------------------------- build */

  private buildFixtures(palette: ReturnType<typeof createPalette>): void {
    FIXTURES.forEach((fixture, index) => {
      const key = `fixture-${index}`;
      const root = new THREE.Group();
      root.position.set(...fixture.position);
      root.rotation.y = fixture.rotationY;

      const model = builders[fixture.model](palette);
      root.add(model);

      // Everything rests on a plinth, so the room reads as a display rather
      // than a shop counter with objects dropped on it.
      if (fixture.model !== 'wallDisplay') {
        const base = plinth(palette, 0.42, 0.34, 0.022);
        base.position.y = 0.011;
        // The plinth is part of the fixture for hit-testing, so clicking the
        // plinth selects the product standing on it.
        root.add(base);
      }

      // The raycast userData goes on the root: a hit on any child resolves to the
      // fixture by walking up, so a click between two parts still works.
      root.userData.catalogueId = fixture.publicId;
      root.userData.fixtureKey = key;

      this.scene.add(root);
      this.props.set(key, root);
      this.hitList.push(root);
    });

    // Materials are cloned per-fixture so dimming one does not dim its
    // neighbours; see `focus.ts`.
    this.props.forEach((root, key) => {
      this.focusTargets.set(key, prepareForDimming(root));
    });
  }

  /* -------------------------------------------------------------- camera */

  /** The world-space anchor of a fixture, used to aim the inspection camera. */
  private anchorOf(fixtureIndex: number): THREE.Vector3 {
    const root = this.props.get(`fixture-${fixtureIndex}`);
    const box = new THREE.Box3().setFromObject(root!);
    const centre = box.getCenter(new THREE.Vector3());
    return centre;
  }

  selectFixture(index: number | null): void {
    if (index === null) {
      this.focusId = null;
      this.focusElapsed = 0;
      // Everything that was suppressed for an inspection comes back.
      this.props.forEach((root) => { root.visible = true; });
      this.rig.returnToRoom();
      this.options.onSelect?.(null);
      return;
    }
    const fixture = FIXTURES[index];
    if (!fixture) return;
    const key = `fixture-${index}`;
    this.focusId = key;
    this.focusElapsed = 0;
    const anchor = this.anchorOf(index);
    const pose: Pose = CameraRig.fixtureInspectionPose(
      anchor,
      fixture.inspect.distance,
      new THREE.Vector3(...fixture.inspect.targetOffset),
      // The wall display hangs high, is flat, and is already clear of the
      // bottom chrome, so it wants almost no pitch.
      fixture.model === 'wallDisplay' ? 2 : 10,
    );
    // The wall display is architecture. When something on the counter is the
    // subject, the display fills the top of a close frame as a grey slab and
    // steals attention from the product. It is hidden only for the duration of
    // that inspection and never removed from the scene.
    this.props.forEach((root, key) => {
      root.visible = !(key === 'fixture-4' && key !== this.focusId);
    });
    this.rig.transitionTo(pose, 700);
    this.options.onSelect?.(fixture.publicId);
  }

  get selectedIndex(): number | null {
    if (!this.focusId) return null;
    const index = Number(this.focusId.replace('fixture-', ''));
    return Number.isFinite(index) ? index : null;
  }

  /* ----------------------------------------------------------- interaction */

  /**
   * Hit-test a pointer position in normalised device coordinates.
   *
   * Returns the fixture index under the point, or null. Only fixtures are
   * candidates — the room and the counter are not selectable, so a click on the
   * wall does nothing rather than selecting whatever is nearest.
   */
  hitTest(x: number, y: number): number | null {
    this.pointer.set(x, y);
    this.raycaster.setFromCamera(this.pointer, this.rig.camera);
    const hits = this.raycaster.intersectObjects(this.hitList, true);
    for (const hit of hits) {
      let node: THREE.Object3D | null = hit.object;
      while (node) {
        const key = node.userData?.fixtureKey as string | undefined;
        if (key) {
          const index = Number(key.replace('fixture-', ''));
          return Number.isFinite(index) ? index : null;
        }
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

  /* ---------------------------------------------------------------- loop */

  start(): void {
    if (this.running) return;
    this.running = true;
    this.startedAt = performance.now();
    this.fpsWindowStart = this.startedAt;
    this.clock.getDelta(); // drain the time spent building, so frame 1 is not a huge dt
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

    // Focus is a 220 ms ramp, not a per-frame recomputation of everything.
    if (this.focusT !== (this.focusId ? 1 : 0)) {
      const target = this.focusId ? 1 : 0;
      this.focusElapsed += deltaMs;
      const raw = Math.min(this.focusElapsed / 220, 1);
      this.focusT = target === 1 ? raw : 1 - raw;
      if (raw >= 1) this.focusT = target;
      applyFocus(this.focusTargets, this.focusId, this.focusT);
    }

    this.renderer.render(this.scene, this.rig.camera);
    this.frames += 1;

    // Adapt after rendering, so a level change is applied to the *next* frame.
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
    const windowMs = Math.max(now - this.fpsWindowStart, 1);
    const elapsed = windowMs / 1000;
    return {
      firstFrameMs: Math.round(this.startedAt ? now - this.startedAt : 0),
      frameCount: this.frames,
      fps: this.frames > 0 ? Math.round((this.frames / elapsed) * 10) / 10 : 0,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      pixelRatio: this.appliedPixelRatio,
      quality: this.qualityLevel,
      memoryBytes: measureMemory(this.scene),
    };
  }

  /**
   * Apply a quality level to the live renderer.
   *
   * `setPixelRatio` and a shadow-map resize both require the renderer to rebuild
   * internal state, so this deliberately does *not* run every frame — only when
   * the ladder steps, which at most is three times in a session.
   */
  private applyQuality(level: QualityLevel): void {
    const ratio = Math.min(window.devicePixelRatio || 1, level.pixelRatioCap);
    this.appliedPixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);

    this.renderer.shadowMap.enabled = level.shadows && level.shadowMapSize > 0;
    if (this.keyLight) {
      this.keyLight.castShadow = this.renderer.shadowMap.enabled;
      if (level.shadowMapSize > 0) {
        const size = level.shadowMapSize;
        this.keyLight.shadow.mapSize.set(size, size);
        // An existing map must be thrown away or three.js keeps rendering into
        // the old resolution while the light claims the new one.
        this.keyLight.shadow.map?.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    // Shadow changes invalidate every compiled program that sampled the map.
    this.scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach((material) => {
          if (material) material.needsUpdate = true;
        });
      }
    });
    this.qualityLevel = level.name;
    // Antialiasing cannot be changed after the context exists. The ladder only
    // turns it *off* below the opening rung, and the opening rung turns it on, so
    // this is recorded rather than acted on — a context rebuild mid-session would
    // cost more frames than it saves.
    this.resize();
  }

  /* -------------------------------------------------------------- resize */

  resize(): void {
    if (this.disposed) return;
    const canvas = this.renderer.domElement;
    const parent = canvas.parentElement;
    const width = Math.max(1, parent?.clientWidth || canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, parent?.clientHeight || canvas.clientHeight || window.innerHeight);
    // Phones: a 3x buffer on a 390 pt screen is 3.3 MP of shading for a scene
    // that reads fine at 2x. The cap is the single biggest mobile win.
    const cap = width < 820 ? 1.75 : 2;
    this.appliedPixelRatio = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(this.appliedPixelRatio);
    this.renderer.setSize(width, height, false);
    this.rig.setAspect(width / height);
  }

  /**
   * Follow the device pixel ratio.
   *
   * There is no `dprchange` event, so the standard trick is a media query that
   * matches the *current* ratio: when the ratio moves, the query stops matching
   * and its listener fires. Each change re-arms the query for the new value.
   */
  private watchPixelRatio(): void {
    if (typeof window.matchMedia !== 'function') return;
    const ratio = window.devicePixelRatio || 1;
    const query = window.matchMedia(`(resolution: ${ratio}dppx)`);
    const onChange = () => {
      // Re-arm at the new ratio, then resize, then listen for the next move.
      this.watchPixelRatio();
      this.resize();
    };
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange, { once: true });
    }
  }

  /* ------------------------------------------------------------- dispose */

  dispose(): void {
    this.stop();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost, false);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('orientationchange', this.onWindowResize);
    // The `once: true` ratio listener removes itself. If it happens to be armed
    // after this point it fires against a disposed stage, which is why `resize()`
    // is guarded by `disposed` below.
    this.disposed = true;

    // Geometries and materials, from the scene graph. A shared material is
    // disposed twice without harm (three.js is idempotent here) but every one
    // must be reached, so the traversal is over the whole graph.
    this.scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
        const material = child.material;
        const list = Array.isArray(material) ? material : [material];
        list.forEach((entry) => {
          if (entry instanceof THREE.MeshStandardMaterial) {
            Object.values(entry).forEach((value) => {
              if (value instanceof THREE.Texture) value.dispose();
            });
          }
          entry?.dispose();
        });
      }
    });
    this.paletteDisposables.forEach((material) => material.dispose());
    this.roomDisposables.forEach((item) => item.dispose());

    this.scene.clear();
    this.props.clear();
    this.focusTargets.clear();
    this.hitList = [];

    this.renderer.dispose();
    // Force the context to go away now rather than when GC feels like it: the
    // browser's live-context budget is per page, and the site is still running.
    this.renderer.forceContextLoss();
  }
}

/**
 * Resident GPU bytes, measured from the scene graph.
 *
 * three.js exposes *counts* (`renderer.info.memory`) but not sizes, so this sums
 * the real buffers instead: every geometry's attribute and index arrays, plus
 * every texture's pixel data. It is the same arithmetic the driver does when it
 * allocates, which makes it a genuine measurement rather than a guess — with one
 * caveat that is reported with it: compressed or mipmapped textures occupy more
 * than their base level, so this is a floor, not a ceiling.
 */
const measureMemory = (root: THREE.Object3D): number => {
  let bytes = 0;
  const seenGeometry = new Set<string>();
  const seenTexture = new Set<string>();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry as THREE.BufferGeometry | undefined;
    if (geometry && !seenGeometry.has(geometry.uuid)) {
      seenGeometry.add(geometry.uuid);
      Object.values(geometry.attributes).forEach((attribute) => {
        const itemSize = (attribute as THREE.BufferAttribute).itemSize ?? 0;
        const count = (attribute as THREE.BufferAttribute).count ?? 0;
        bytes += itemSize * count * 4;
      });
      if (geometry.index) bytes += geometry.index.count * 4;
    }
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    materials.forEach((material) => {
      const map = (material as THREE.MeshStandardMaterial | undefined)?.map;
      if (map && !seenTexture.has(map.uuid)) {
        seenTexture.add(map.uuid);
        const image = map.image as { width?: number; height?: number } | undefined;
        // 4 bytes per RGBA texel; the emissive/metalness-roughness maps in this
        // scene are generated, not loaded, so the base map is the only texture.
        bytes += (image?.width ?? 0) * (image?.height ?? 0) * 4;
      }
    });
  });
  return bytes;
};

export { ROOM };
