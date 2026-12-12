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
    // `emptyOutDir` is left off deliberately. The main site's own build owns
    // `dist/` and clears it, so this build must be able to run *after* it and
    // write into a directory it does not own. Emptying would also mean a rebuild
    // of one target could silently delete the other's output.
    emptyOutDir: false,
    // Keep the output readable and cacheable: one JS chunk plus a CSS file.
    assetsInlineLimit: 4096,
    cssCodeSplit: false,
    target: 'es2020',
    rollupOptions: {
      output: {
        // A stable name is deliberate. A content hash would be better for cache
        // busting, but the host page is a single file whose own bytes must stay
        // stable, and a fixed name lets it reference the chunk with no build
        // coupling between the two projects. The trade is made knowingly: the
        // chunk is served with a short max-age instead of immutable.
        entryFileNames: 'showroom.js',
        chunkFileNames: 'chunk-[hash].js',
        assetFileNames: 'showroom.[ext]',
      },
    },
    // Source maps for the prototype only; they are not shipped to customers.
    sourcemap: false,
    minify: 'esbuild',
    reportCompressedSize: true,
  },
});
