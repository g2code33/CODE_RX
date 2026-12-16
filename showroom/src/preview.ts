/**
 * The standalone model preview, used by the Business Centre.
 *
 * Why this is a second entry point rather than a component
 * -------------------------------------------------------
 * The admin editor lives in the *main* site's bundle, which `viteSingleFile()`
 * inlines with `inlineDynamicImports`. Anything that editor imports statically is
 * inside that page — and Three.js plus GLTFLoader is about 500 kB gzipped. A
 * `import()` of Three from the editor would not help either: with dynamic imports
 * inlined, the bundler folds that module into the main bundle instead of emitting a
 * chunk, which is exactly the regression this file prevents.
 *
 * So the preview lives where the 3D code already lives: the showroom's own build,
 * which is a separate Vite project emitting `/showroom/*.js`. It is fetched with a
 * plain dynamic import from a *URL* (`@vite-ignore`), the same technique the host
 * page already uses for `showroom.js`, so the bundler never sees these imports and
 * cannot inline them.
 *
 * The contract is deliberately tiny and imperative — `mountPreview(element, url)`
 * returns a `dispose()` — because it crosses a bundle boundary: no shared types, no
 * React, no assumption about the page around it.
 *
 * What it guarantees
 * ------------------
 *   · reads the model from the caller's own authenticated URL with the session
 *     token, so a draft can be previewed without making its bytes public;
 *   · decodes compressed glTF (Draco, meshopt) through the shared setup in
 *     `decoders.ts`, so an AI-tool export previews like any other file;
 *   · normalises it the way the room does (centred, standing on the floor, at
 *     counter scale), so the preview tells the truth about what will be published;
 *   · drag to rotate, wheel/pinch to zoom, auto-rotate and reset — the same gestures
 *     as the room's inspection panel;
 *   · releases every geometry, material and texture on dispose, so opening and
 *     closing the panel repeatedly cannot climb the GPU budget.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { enableCompression } from './decoders';

export interface PreviewOptions {
  /** Called once the model is visible, with the measured triangle count. */
  onReady?: (triangles: number) => void;
  /** Called if the bytes cannot be read. Never thrown. */
  onError?: (reason: string) => void;
  /**
   * The operator's session token, if the URL needs one.
   *
   * `GLTFLoader` sends no `Authorization` header — it is a plain `fetch`/XHR with no
   * credentials hook — so a private draft preview would always be a 401. Rather than
   * make the bytes public to solve that, the token is handed to this module, which
   * fetches once with the header and parses the result. The token never leaves this
   * call and is not stored.
   */
  token?: string | null;
}

export interface PreviewHandle {
  dispose: () => void;
  reset: () => void;
  setSpin: (on: boolean) => void;
}

/** Target height for a previewed model, in scene units. Matches the room's idea of counter scale. */
const TARGET_HEIGHT = 0.42;

/**
 * Bytes already read this session, keyed by URL.
 *
 * The admin route answers `no-store`, so the browser's own cache deliberately
 * will not remember a draft between opens — and a3.6 MB model re-downloading
 * every time the operator closes and reopens the dialog is the difference
 * between a preview that feels instant and one that does not. The cache lives
 * only in this page's memory (nothing is written to disk), holds a bounded
 * number of bytes, and stores bytes alone — never the token that fetched them.
 * A model row's bytes never change under its URL: a replacement is a new row.
 */
const readCache = new Map<string, ArrayBuffer>();
const READ_CACHE_LIMIT = 48 * 1024 * 1024;
let readCacheBytes = 0;
const rememberRead = (url: string, buffer: ArrayBuffer): void => {
  if (buffer.byteLength > READ_CACHE_LIMIT) return;
  readCache.set(url, buffer);
  readCacheBytes += buffer.byteLength;
  while (readCacheBytes > READ_CACHE_LIMIT && readCache.size > 1) {
    const oldest = readCache.keys().next().value as string;
    const evicted = readCache.get(oldest);
    readCache.delete(oldest);
    readCacheBytes -= evicted?.byteLength ?? 0;
  }
};

const disposeObjectResources = (root: THREE.Object3D): void => {
  const seenGeometry = new Set<string>();
  const seenMaterial = new Set<string>();
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry && !seenGeometry.has(mesh.geometry.uuid)) {
      seenGeometry.add(mesh.geometry.uuid);
      mesh.geometry.dispose();
    }
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    materials.forEach((material) => {
      if (!material || seenMaterial.has(material.uuid)) return;
      seenMaterial.add(material.uuid);
      // Every texture slot: an AI export routinely carries normal, roughness,
      // metalness, occlusion and emissive maps, and each is a bitmap on the GPU.
      Object.values(material as unknown as Record<string, unknown>).forEach((value) => {
        if (value instanceof THREE.Texture) value.dispose();
      });
      material.dispose();
    });
  });
};

const disposeScene = (root: THREE.Object3D, renderer: THREE.WebGLRenderer): void => {
  disposeObjectResources(root);
  renderer.dispose();
};

/**
 * Mount a preview of one GLB into `element`.
 *
 * Returns synchronously with a handle so the caller can always dispose, even while
 * the model is still downloading — disposing before the load finishes cancels the
 * render loop and frees whatever arrived.
 */
export const mountPreview = (
  element: HTMLElement,
  url: string,
  options: PreviewOptions = {},
): PreviewHandle => {
  let disposed = false;
  let frame = 0;
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let root: THREE.Object3D | null = null;
  let spin = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const width = Math.max(240, element.clientWidth || 480);
  const height = Math.max(200, element.clientHeight || 320);

  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = false;
    element.replaceChildren(renderer.domElement);
  } catch (error: any) {
    // A browser without WebGL keeps a working editor: the operator is told the
    // preview is unavailable, and everything else about the model is still listed.
    options.onError?.(`This browser could not start the 3D preview (${String(error?.message || error).slice(0, 80)}).`);
    return { dispose: () => undefined, reset: () => undefined, setSpin: () => undefined };
  }

  const activeRenderer = renderer;
  scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, width / height, 0.01, 100);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8d8d8d, 2.1));
  const key = new THREE.DirectionalLight(0xfff6ec, 2.3);
  key.position.set(2.4, 3.6, 2.6);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe9ff, 0.8);
  fill.position.set(-2.6, 1.4, -2.2);
  scene.add(fill);

  const HOME = { radius: 1.45, theta: Math.atan2(0.85, 1.15), phi: Math.acos(0.37 / 1.45) };
  let radius = HOME.radius;
  let theta = HOME.theta;
  let phi = HOME.phi;
  const target = new THREE.Vector3(0, TARGET_HEIGHT * 0.45, 0);

  const apply = (): void => {
    camera.position.set(
      target.x + radius * Math.sin(phi) * Math.sin(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * Math.sin(phi) * Math.cos(theta),
    );
    camera.lookAt(target);
  };
  apply();

  const canvas = activeRenderer.domElement;
  canvas.style.touchAction = 'none';
  let dragging: 'rotate' | 'pan' | null = null;
  let lastX = 0;
  let lastY = 0;
  const onDown = (event: PointerEvent): void => {
    dragging = event.button === 2 || event.shiftKey ? 'pan' : 'rotate';
    lastX = event.clientX; lastY = event.clientY;
    if (dragging === 'pan') event.preventDefault();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* pointer may be gone */ }
  };
  const onMove = (event: PointerEvent): void => {
    if (!dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    if (dragging === 'pan') {
      const scale = radius / Math.max(200, canvas.clientHeight || 320);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
      target.addScaledVector(right, -dx * scale);
      target.addScaledVector(up, dy * scale);
    } else {
      theta -= dx * 0.008;
      phi = Math.min(Math.PI * 0.92, Math.max(0.2, phi - dy * 0.006));
    }
    lastX = event.clientX; lastY = event.clientY;
    apply();
  };
  const onUp = (event: PointerEvent): void => {
    dragging = null;
    try { canvas.releasePointerCapture(event.pointerId); } catch { /* already released */ }
  };
  const onContextMenu = (event: Event): void => event.preventDefault();
  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    radius = Math.min(3.4, Math.max(0.7, radius + event.deltaY * 0.0016));
    apply();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  const tick = (): void => {
    if (disposed) return;
    frame = requestAnimationFrame(tick);
    if (spin) { theta += 0.006; apply(); }
    activeRenderer.render(scene!, camera);
  };
  tick();

  const loader = new GLTFLoader();
  enableCompression(loader);

  /**
   * Read the bytes, then parse them.
   *
   * Two steps rather than `loader.load(url)`, because the preview URL may be private:
   * `GLTFLoader` cannot send an `Authorization` header, so a draft's own bytes would
   * come back 401 and the operator would see a model that "could not be read" — with
   * nothing on screen to explain that the request, not the file, was the problem.
   */
  const read = async (): Promise<void> => {
    let buffer: ArrayBuffer | undefined = readCache.get(url);
    if (!buffer) {
      try {
        const response = await fetch(url, {
          credentials: 'same-origin',
          headers: options.token ? { Authorization: `Bearer ${options.token}` } : {},
        });
        if (!response.ok) {
          options.onError?.(response.status === 401 || response.status === 403
            ? 'Your session has expired, so this model cannot be previewed. Sign in again.'
            : `That model could not be read (${response.status}).`);
          return;
        }
        buffer = await response.arrayBuffer();
        rememberRead(url, buffer);
      } catch (error: any) {
        options.onError?.(`That model could not be read: ${String(error?.message || error).slice(0, 120)}`);
        return;
      }
    }
    if (disposed) return;
    /*
     * `parse` can throw *synchronously* — a compressed file whose decoder is
     * not wired does exactly that ("No DRACOLoader instance provided"). This
     * reader is async, so an uncaught throw here would reject into `void read()`
     * and leave the dialog spinning on "Reading the model…" forever, with neither
     * `onReady` nor `onError` ever firing. Every outcome must land in a callback.
     */
    try {
      loader.parse(
        buffer,
        '',
        (gltf) => {
          const loaded = (gltf.scene || (gltf.scenes && gltf.scenes[0])) as THREE.Object3D | undefined;
          if (disposed) {
            // A close can race the decoder callback. Release geometry and textures
            // from a scene that finished parsing after its renderer was torn down.
            if (loaded) disposeObjectResources(loaded);
            return;
          }
          if (!loaded) { options.onError?.('That model contains no scene.'); return; }

          /*
           * The same normalisation the room applies, so the preview is not a nicer
           * picture than the showroom will give: centred on its footprint, standing on
           * the floor, scaled to counter height.
           */
          const box = new THREE.Box3().setFromObject(loaded);
          const size = box.getSize(new THREE.Vector3());
          const centre = box.getCenter(new THREE.Vector3());
          loaded.position.set(-centre.x, -box.min.y, -centre.z);
          const holder = new THREE.Group();
          holder.add(loaded);
          holder.scale.setScalar(TARGET_HEIGHT / Math.max(size.y, 0.0001));
          scene!.add(holder);
          root = holder;

          let triangles = 0;
          const counted = new Set<string>();
          loaded.traverse((child) => {
            const mesh = child as THREE.Mesh;
            if (!mesh.geometry || counted.has(mesh.geometry.uuid)) return;
            counted.add(mesh.geometry.uuid);
            const index = mesh.geometry.index;
            const position = mesh.geometry.attributes.position;
            triangles += index ? Math.floor(index.count / 3) : Math.floor((position?.count ?? 0) / 3);
          });
          options.onReady?.(triangles);
        },
        (error: any) => {
          if (disposed) return;
          options.onError?.(`That model could not be read${error?.message ? `: ${String(error.message).slice(0, 120)}` : '.'}`);
        },
      );
    } catch (error: any) {
      options.onError?.(`That model could not be read${error?.message ? `: ${String(error.message).slice(0, 120)}` : '.'}`);
    }

  };

  void read();

  return {
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
      if (root) disposeScene(root, activeRenderer);
      else activeRenderer.dispose();
      element.replaceChildren();
    },
    reset: () => {
      radius = HOME.radius; theta = HOME.theta; phi = HOME.phi;
      apply();
    },
    setSpin: (on: boolean) => { spin = on; },
  };
};
