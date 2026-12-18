/**
 * The showroom's own build.
 *
 * This is a *second, separate* Vite project, and that is the entire point of the
 * architecture: the main site is built by `viteSingleFile()` with
 * `inlineDynamicImports: true`, so anything imported there — dynamically or not
 * — lands inside the single 2.3 MB `index.html`. A separate build is the only
 * way the engine stays off the main page's critical path.
 *
 * Output goes to `dist/showroom/`, which the main build never touches. The
 * host's loader then imports `/showroom/showroom.js` at the moment the customer
 * enters.
 *
 * There is no `viteSingleFile` here: the showroom *is* the deferred chunk.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const sha256 = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * Emit a complete runtime manifest from Rollup's actual output graph.
 *
 * The room uses fixed URLs for its entry and stylesheet but content-hashed
 * filenames for code-split dependencies. The manifest therefore records every
 * static and dynamic import reachable from the room entry, plus the same-origin
 * Draco decoders needed to open saved compressed GLB models. The admin preview
 * entry is intentionally excluded.
 */
const showroomManifest = (): Plugin => ({
  name: 'showroom-runtime-manifest',
  apply: 'build',
  writeBundle(options, bundle) {
    const entry = Object.values(bundle).find((item) =>
      item.type === 'chunk' && item.isEntry && item.name === 'main');
    if (!entry || entry.type !== 'chunk') throw new Error('Showroom main entry was not emitted');

    const reachable = new Set<string>();
    const visit = (fileName: string): void => {
      if (reachable.has(fileName)) return;
      reachable.add(fileName);
      const chunk = bundle[fileName];
      if (!chunk || chunk.type !== 'chunk') throw new Error(`Missing showroom runtime chunk: ${fileName}`);
      for (const dependency of [...chunk.imports, ...chunk.dynamicImports]) visit(dependency);
    };
    visit(entry.fileName);

    const files = [...reachable].map((fileName) => ({
      url: `/showroom/${fileName}`,
      path: join(options.dir || here('../dist/showroom'), fileName),
    }));
    const stylesheet = Object.values(bundle).find((item) =>
      item.type === 'asset' && item.fileName === 'showroom.css');
    if (!stylesheet || stylesheet.type !== 'asset') throw new Error('Showroom stylesheet was not emitted');
    files.push({
      url: '/showroom/showroom.css',
      path: join(options.dir || here('../dist/showroom'), 'showroom.css'),
    });

    const draco = ['draco_wasm_wrapper.js', 'draco_decoder.wasm', 'draco_decoder.js'].map((name) => ({
      url: `/draco/${name}`,
      path: here(`../public/draco/${name}`),
    }));
    const actualFiles = [...files, ...draco].map(({ url, path }) => {
      // Read the final bytes from disk, after Vite/Rollup have finished applying
      // output transforms. Hashing bundle.code here was subtly wrong for entry
      // chunks and CSS: those hooks can still alter their emitted byte streams.
      const bytes = readFileSync(path);
      return { url, sha256: sha256(bytes), size: bytes.byteLength };
    }).sort((a, b) => a.url.localeCompare(b.url));
    const version = sha256(actualFiles.map(({ url, sha256: digest }) => `${url}:${digest}`).join('\n')).slice(0, 24);
    const manifest = {
      schema: 1,
      version,
      entry: '/showroom/showroom.js',
      stylesheet: '/showroom/showroom.css',
      assets: actualFiles,
    };
    writeFileSync(join(options.dir || here('../dist/showroom'), 'showroom-manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`);
  },
});

export default defineConfig({
  // Absolute base: the chunk is fetched from `/showroom/` regardless of the
  // address the customer entered on (`/business/showroom`, `/business/showroom/`).
  base: '/showroom/',
  root: here('.'),
  /*
   * `DRACOLoader` carries its default decoder URLs as
   * `new URL('../libs/draco/…', import.meta.url)` — the pattern Vite rewrites at
   * build time into emitted assets. Left alone, the build shipped five extra
   * copies of the decoder (1.5 MB), the asset names collided with the entry
   * names under `assetFileNames: 'showroom.[ext]'`, and the real room entry came
   * out as `showroom4.js` while `showroom.js` — the name the service worker
   * precaches as ENGINE_URL — was the Draco worker glue. The room still loaded
   * (index.html pointed at the renamed file) and the engine cache was silently
   * wrong: the classic shape of a deploy that works online and breaks offline.
   *
   * Two guards, because the failure mode is silent:
   *
   *   1. the loader's defaults are marked `@vite-ignore` so they are left as
   *      runtime URLs (they are never fetched — `decoders.ts` always calls
   *      `setDecoderPath('/draco/')`, which overrides all three paths before any
   *      decode), and no decoder bytes are emitted twice;
   *   2. `assetFileNames` keeps every non-CSS asset under `assets/`, so a future
   *      asset can never again take the entry's or the stylesheet's name — if
   *      guard 1 ever stops matching a three.js upgrade, the cost is dead weight
   *      in `dist/`, not a broken offline room.
   */
  plugins: [
    {
      name: 'draco-default-urls-left-at-runtime',
      enforce: 'pre' as const,
      transform(code: string, id: string) {
        if (!id.includes('DRACOLoader.js')) return null;
        const next = code.replace(/new URL\(\s*(['"])/g, 'new URL(/* @vite-ignore */ $1');
        return next === code ? null : { code: next, map: null };
      },
    },
    showroomManifest(),
  ],
  build: {
    outDir: here('../dist/showroom'),
    /*
     * Two entry points, one build.
     *
     * `main` is the room, an HTML page that boots itself.
     *
     * `preview` is a *library* chunk, not a page: the Business Centre imports
     * `/showroom/preview.js` as a module and calls `mount(element, url)`. It is a
     * lib entry rather than a second HTML document because a module with real
     * exports can be imported by URL, whereas an HTML page cannot — and because a
     * lib entry lets the two share Three.js as a chunk instead of duplicating it.
     *
     * Both belong in this project and nowhere near the main site: both need
     * Three.js, and the site's single-file build would inline it into index.html.
     */
    rollupOptions: {
      input: {
        main: here('./index.html'),
        preview: here('./src/preview-mount.ts'),
      },
      /*
       * Keep the preview entry's exports.
       *
       * Vite's app preset sets `preserveEntrySignatures: false`, which is right for
       * a page and fatal for a library entry: Rollup then drops every export
       * because nothing in the build imports them, and the result is a 1-byte
       * `preview.js` that imports cleanly, calls nothing, and silently draws
       * nothing. 'strict' keeps exactly what the module exports.
       */
      preserveEntrySignatures: 'strict',
      output: {
        /*
         * Stable names are deliberate. A content hash would be better for cache
         * busting, but the host page is a single file whose own bytes must stay
         * stable, and a fixed name lets it reference the chunk with no build
         * coupling between the two projects. The trade is made knowingly: the
         * chunks are served with a short max-age instead of immutable.
         *
         * The preview entry keeps its own stable name for the same reason: the
         * Business Centre imports `/showroom/preview.js` by URL and cannot know a
         * hash the site's build does not produce.
         */
        /*
         * Two stable names, one per entry.
         *
         * The room keeps `showroom.js` because the host page's bytes must not
         * depend on a hash the other build project does not produce. The preview
         * keeps `preview.js` because the Business Centre imports that exact URL.
         */
        entryFileNames: (chunk) => (chunk.name === 'preview' ? 'preview.js' : 'showroom.js'),
        chunkFileNames: 'chunk-[hash].js',
        assetFileNames: (asset) => {
          const original = asset.originalFileNames?.[0] ?? asset.name ?? '';
          // Exactly one stylesheet, named as the host page and the service worker
          // expect it. Everything else stays out of the entry-name namespace.
          return original.endsWith('.css') ? 'showroom.css' : 'assets/[name][extname]';
        },
      },
    },
    // `emptyOutDir` is left off deliberately. The main site's own build owns
    // `dist/` and clears it, so this build must be able to run *after* it and
    // write into a directory it does not own. Emptying would also mean a rebuild
    // of one target could silently delete the other's output.
    emptyOutDir: false,
    // Keep the output readable and cacheable.
    assetsInlineLimit: 4096,
    cssCodeSplit: false,
    target: 'es2020',
    // Source maps for the prototype only; they are not shipped to customers.
    sourcemap: false,
    minify: 'esbuild',
    reportCompressedSize: true,
  },
});
