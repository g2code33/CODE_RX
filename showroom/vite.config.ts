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
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // Absolute base: the chunk is fetched from `/showroom/` regardless of the
  // address the customer entered on (`/business/showroom`, `/business/showroom/`).
  base: '/showroom/',
  root: here('.'),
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
        assetFileNames: 'showroom.[ext]',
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
