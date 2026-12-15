/**
 * Published 3D models, loaded on demand.
 *
 * The founder's requirement: Phantom uploads a GLB made elsewhere (Meshy, Tripo),
 * associates it with a catalogue product, publishes it — and the room shows *that*
 * model, smoothly, on a phone, and still offline afterwards.
 *
 * Why this file is separate from `stage.ts`
 * -----------------------------------------
 * `GLTFLoader` is the largest thing the showroom imports. Keeping every use of it
 * behind one module means the dependency is paid for once, at the point a model is
 * actually wanted, and it is impossible for a stray import to drag the loader into
 * a code path that only shows photographs.
 *
 * The rules this module holds
 * ---------------------------
 *   · **A model never replaces the catalogue.** Price, stock, compatibility and
 *     specifications come from the API. A GLB is geometry and, at most, an
 *     appearance; it is not evidence about a product.
 *   · **A missing model is not a failure.** No published model means the photograph
 *     keeps standing on the counter, exactly as before this feature existed. The
 *     loader returning null is the normal path for 44 of 45 products today.
 *   · **Nothing is loaded twice.** Models are cached by URL, and the same product
 *     standing in two zones shares one parsed scene, cloned per placement.
 *   · **Everything is disposed.** Geometry, materials, texture bitmaps and the
 *     parsed glTF are freed when a zone is released, so walking the departments
 *     cannot climb the GPU budget.
 *   · **Rejection is graceful.** A corrupt file, a truncated download or a model
 *     whose textures fail to decode resolves to null and a reported reason — never
 *     an unhandled rejection in a render loop.
 */
import * as THREE from 'three';
// The addon lives in the showroom's own bundle. It is the only importer of
// GLTFLoader, which is what keeps the main site free of it (see showroom/vite.config.ts).
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { enableCompression } from './decoders';

/** What the room needs to know about one product's published model. */
export interface PublishedModel {
  publicId: string;
  /** Same-origin route, versioned by checksum. Cacheable, and never a CDN URL. */
  url: string;
  byteSize: number;
  triangles: number | null;
}

export interface LoadedModel {
  /** The scene root, already centred on its footprint's origin at the table line. */
  root: THREE.Group;
  /** Measured size in metres, after normalisation. */
  size: THREE.Vector3;
  /** Everything that must be freed: geometries, materials, texture bitmaps. */
  disposables: Array<{ dispose(): void }>;
  triangles: number;
}

/**
 * How large a model may be drawn, in metres, before it is scaled down.
 *
 * A counter is 0.66 m deep and the print beside the model is 0.53 m tall. An
 * AI-generated model arrives in whatever units its author used — centimetres,
 * inches, or an arbitrary unit cube — so it cannot be trusted to be the right size.
 * The model is therefore normalised to fit inside this box, which makes *every*
 * published model presentable without Phantom having to know anything about units.
 *
 * Deliberately not a per-product dimension claim: the room is a display, and no
 * specification is read from the geometry (see `inspection-data.ts`).
 */
export const MODEL_TARGET_HEIGHT = 0.42;
const MODEL_MAX_FOOTPRINT = 0.44;

/** Everything the loader needs, keyed by URL. One entry per published model. */
const modelCache = new Map<string, Promise<LoadedModel | null>>();

/** Models the room has actually put on a counter, for the metrics readout. */
const loadedUrls = new Set<string>();

const disposeObject = (root: THREE.Object3D): void => {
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
      // Every texture slot, not just `map`: an AI export routinely carries normal,
      // roughness, metalness, occlusion and emissive maps, and leaking five bitmaps
      // per model is exactly the GPU climb this module exists to prevent.
      Object.values(material as unknown as Record<string, unknown>).forEach((value) => {
        if (value instanceof THREE.Texture) value.dispose();
      });
      material.dispose();
    });
  });
};

/**
 * Count the triangles a loaded scene actually contains.
 *
 * Measured from geometry rather than taken from the server's summary, because the
 * two can disagree after normalisation and the readout must describe the scene on
 * screen, not the file on disk.
 */
const countTriangles = (root: THREE.Object3D): number => {
  let total = 0;
  const seen = new Set<string>();
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.geometry || seen.has(mesh.geometry.uuid)) return;
    seen.add(mesh.geometry.uuid);
    const index = mesh.geometry.index;
    const position = mesh.geometry.attributes.position;
    if (index) total += Math.floor(index.count / 3);
    else if (position) total += Math.floor(position.count / 3);
  });
  return total;
};

/**
 * Centre and scale a loaded scene so it stands on a counter.
 *
 * Three things have to be true for a model to look right on a stand, and all three
 * are the *file's* problem rather than the room's:
 *
 *   1. **On the surface.** A glTF's origin is wherever its author put it — often the
 *      centre of the bounding box, so a model placed at the counter's height would
 *      be half-buried in it. The root is shifted so its lowest point sits at y = 0.
 *   2. **Centred.** Same reason, horizontally: the origin may be a corner.
 *   3. **Sensibly sized.** Normalised to `MODEL_TARGET_HEIGHT`, keeping the aspect, so
 *      a centimetre-scaled export and a metre-scaled one both stand at counter scale.
 */
const normalise = (scene: THREE.Object3D): { size: THREE.Vector3; triangles: number } => {
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());

  const largestFootprint = Math.max(size.x, size.z, 0.0001);
  const heightScale = size.y > 0.0001 ? MODEL_TARGET_HEIGHT / size.y : 1;
  const footprintScale = MODEL_MAX_FOOTPRINT / largestFootprint;
  // The smaller of the two, so neither the height nor the width can overflow the stand.
  const scale = Math.min(heightScale, footprintScale);

  const holder = new THREE.Group();
  holder.add(scene);
  scene.position.set(-centre.x, -box.min.y, -centre.z);
  holder.scale.setScalar(scale);
  holder.userData.normalisedScale = scale;

  return { size: size.clone().multiplyScalar(scale), triangles: countTriangles(scene) };
};

/**
 * Load one published model.
 *
 * Resolves to null — never rejects — so a caller can `await` it inside a render
 * path without a try/catch, and a bad model can never take the room down. The
 * failure reason is reported through `onError` for the host's status line.
 */
export const loadModel = (
  model: PublishedModel,
  options: { onError?: (publicId: string, reason: string) => void } = {},
): Promise<LoadedModel | null> => {
  const cached = modelCache.get(model.url);
  if (cached) return cached;

  const loading = new Promise<LoadedModel | null>((resolve) => {
    const loader = new GLTFLoader();
    // Compressed files are the normal case for AI-tool exports; without this the
    // room silently keeps the photograph for exactly the models it was built for.
    enableCompression(loader);
    loader.load(
      model.url,
      (gltf) => {
        try {
          const scene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
          if (!scene) {
            options.onError?.(model.publicId, 'the file contains no scene');
            resolve(null);
            return;
          }
          const { size, triangles } = normalise(scene);
          const root = new THREE.Group();
          root.add(scene.parent ?? scene);

          /*
           * Lighting and shadows.
           *
           * `castShadow` is set on every mesh so the model sits in the room's key
           * light like the furniture does, rather than floating. `receiveShadow` is
           * left off: a model receiving its own shadow needs the shadow map's bias
           * tuned per model, and a mis-tuned bias is worse than none.
           */
          scene.traverse((child) => {
            const mesh = child as THREE.Mesh;
            if (!(mesh.isMesh)) return;
            mesh.castShadow = true;
            mesh.receiveShadow = false;
            // Frustum culling must be computed against the *normalised* bounds.
            mesh.frustumCulled = true;
            mesh.geometry?.computeBoundingSphere?.();
            mesh.geometry?.computeBoundingBox?.();
          });

          const disposables: Array<{ dispose(): void }> = [];
          root.traverse((child) => {
            const mesh = child as THREE.Mesh;
            if (mesh.geometry) disposables.push(mesh.geometry);
            const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
            materials.forEach((material) => {
              disposables.push(material);
              Object.values(material as unknown as Record<string, unknown>).forEach((value) => {
                if (value instanceof THREE.Texture) disposables.push(value);
              });
            });
          });

          loadedUrls.add(model.url);
          // The parsed glTF's own scene graph is now owned by `root`; dropping the
          // reference lets the loader's copy be collected.
          resolve({ root, size, disposables, triangles });
        } catch (error: any) {
          options.onError?.(model.publicId, String(error?.message || error).slice(0, 120));
          resolve(null);
        }
      },
      undefined,
      (error: any) => {
        /*
         * A failed fetch is reported, not thrown.
         *
         * This is the path a truncated offline copy takes, and the path a product
         * whose model was archived between the listing and the fetch takes. In both
         * cases the photograph behind it stays visible, so the counter is never
         * empty — the customer sees the product, just not in 3D.
         */
        options.onError?.(model.publicId, String(error?.message || error || 'the file could not be fetched').slice(0, 120));
        resolve(null);
      },
    );
  });

  modelCache.set(model.url, loading);
  return loading;
};

/**
 * Start fetching the published models' bytes as soon as the listing lands.
 *
 * The room builds zones lazily, so without this the first walk into a department
 * pays for a multi-megabyte download *while the customer is looking at an empty
 * counter*. Warming the bytes here — right after the listing arrives, before any
 * department is opened — means the later `loader.load` finds the response in the
 * HTTP cache and placement is a parse away rather than a download away.
 *
 * Bytes only, deliberately: the parsed scene is NOT built here (holding every
 * model's geometry for a room that may never show it is how a phone runs out of
 * GPU memory), and nothing is written into the service worker's offline cache
 * (saving for offline is the customer's decision, not a side effect of looking —
 * see the `model-save` contract in public/sw.js).
 *
 * Bounded and polite: a small total budget so a catalogue that grows to forty-five
 * models does not prefetch them all, and `saveData` / 2G connections are left
 * alone — a customer on a metered link should not pay for models they may never
 * open.
 */
export const warmModelBytes = (models: PublishedModel[]): void => {
  if (!models.length || typeof fetch !== 'function') return;
  const connection = (navigator as any)?.connection;
  if (connection && (connection.saveData === true || /(^|[^0-9])2g/.test(String(connection.effectiveType || '')))) return;
  const budget = 12 * 1024 * 1024;
  let promised = 0;
  for (const model of models) {
    promised += model.byteSize || 0;
    if (promised > budget) break;
    fetch(model.url, { cache: 'force-cache' }).catch(() => undefined);
  }
};

/** How many distinct models are currently held. Measured, not estimated. */
export const loadedModelCount = (): number => loadedUrls.size;

/** Free one model's GPU resources and forget it, so a replacement is fetched. */
export const releaseModel = (url: string): void => {
  const entry = modelCache.get(url);
  modelCache.delete(url);
  loadedUrls.delete(url);
  if (!entry) return;
  void entry.then((loaded) => {
    if (!loaded) return;
    disposeObject(loaded.root);
    loaded.root.clear();
  });
};

/** Free every model. Called by the stage's dispose, once, at teardown. */
export const releaseAllModels = (): void => {
  [...modelCache.keys()].forEach((url) => releaseModel(url));
  modelCache.clear();
  loadedUrls.clear();
};
