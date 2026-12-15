/**
 * Compression decoders for the showroom's two GLTFLoader call sites.
 *
 * Why this module exists
 * ----------------------
 * Real models do not arrive as clean, uncompressed glTF. Tripo, Rodin, Meshy and
 * gltf-transform all emit `KHR_draco_mesh_compression` or `EXT_meshopt_compression`
 * by default or by option, and a compressed file is *still a valid GLB*: the JSON
 * chunk parses, the accessors carry their counts, so the server's validator
 * accepts it and reports honest triangles — and then the browser, with no decoder
 * wired, fails at parse time. That failure had two different faces:
 *
 *   · in the admin preview, `loader.parse` was called bare, so the loader's
 *     synchronous "No DRACOLoader instance provided" throw escaped the async
 *     reader and the dialog spun on "Reading the model…" forever;
 *   · in the room, `loader.load` catches the same throw and resolves null, so the
 *     photograph stayed and the published model simply never appeared.
 *
 * One shared setup, used by both call sites, so the next loader cannot forget it.
 *
 * The decoder files live at `/draco/` — same origin, because the site's own CSP
 * (`connect-src 'self'`) refuses a CDN, and precached by the service worker
 * (see ENGINE_ASSETS in public/sw.js) so a saved model still decodes with the
 * network off. Meshopt needs no files: three ships it as a module with the wasm
 * embedded, so it is wired straight from the bundle.
 */
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * One DRACOLoader for the whole page, shared by the room and the admin preview.
 *
 * The loader owns a worker pool; making a second instance per model would spawn
 * a second pool that nothing ever terminates.
 */
let sharedDraco: DRACOLoader | null = null;

/** Give a GLTFLoader every decoder this build supports. */
export const enableCompression = (loader: GLTFLoader): void => {
  if (!sharedDraco) {
    sharedDraco = new DRACOLoader();
    // Same-origin on purpose: a gstatic decoder URL is both a CSP violation and
    // an offline failure — the files are vendored and precached instead.
    sharedDraco.setDecoderPath('/draco/');
  }
  loader.setDRACOLoader(sharedDraco);
  loader.setMeshoptDecoder(MeshoptDecoder);
};
