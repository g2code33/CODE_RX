import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * The API the dev server forwards to.
 *
 * Why this exists
 * ---------------
 * The client talks to the API **same-origin**: `API_BASE` in `src/lib/cloudflare`
 * is `''`, so every call is `/api/...`. In production that is correct — the
 * Hono app in `functions/[[path]].ts` serves `/api` from the same host as the
 * bundled page.
 *
 * `vite` alone does not run Cloudflare Functions. So in dev, `/api/health`
 * matched Vite's SPA fallback and returned **`index.html` with `text/html`**
 * instead of JSON. The app then failed to read site content and landed on its
 * boot-failure panel — the page looked like it "was not opening", while the
 * server was answering 200 the whole time. A 200 carrying HTML is the worst kind
 * of failure to spot, which is why this is fixed here rather than left as advice.
 *
 * A proxy makes dev behave like production for the client, with no code change
 * and no second origin to keep in step.
 *
 * Start the API alongside the dev server:
 *
 *     npm run dev:api     # wrangler pages dev dist  (or the stub, see below)
 *     npm run dev         # vite, forwarding /api to it
 *
 * Both are wired up in `package.json`; `npm run dev:all` runs them together.
 */
const apiTarget = process.env.VITE_DEV_API_URL || "http://127.0.0.1:8788";

if (!process.env.VITE_API_URL) {
  console.warn(
    `[code-rx] dev: /api/* is proxied to ${apiTarget}. ` +
      `If that address is not running, start it with "npm run dev:api" ` +
      `(or run "npm run dev:all").`,
  );
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  server: {
    allowedHosts: true,
    proxy: {
      // Same-origin in production; forwarded in dev. `changeOrigin` keeps the
      // Host header honest for the Worker's own routing.
      //
      // `^/api/` and not `"/api"`: a plain string prefix ALSO matches
      // `/business` (`/api` + `ness`), which silently sent the division's own
      // home page to the API — it hung, and `/business` appeared not to load.
      // Anchoring to the trailing slash makes the two paths unable to collide.
      "^/api/": {
        target: apiTarget,
        changeOrigin: true,
        // A real API answer is never HTML. If the target is not running (or is
        // serving the SPA fallback), say so instead of handing the app a page
        // it will choke on.
        configure: (proxy) => {
          proxy.on("proxyRes", (proxyRes) => {
            const type = String(proxyRes.headers["content-type"] || "");
            if (type.includes("text/html")) {
              console.warn(
                `[code-rx] dev: ${apiTarget} answered an /api request with HTML. ` +
                  `That is the SPA fallback, not the API — start it with "npm run dev:api".`,
              );
            }
          });
          proxy.on("error", (error) => {
            console.warn(`[code-rx] dev: API proxy error: ${error.message}`);
          });
        },
      },
    },
  },
  optimizeDeps: {
    /**
     * Don't hold the first request until the dependency crawl finishes.
     *
     * By default Vite crawls the entry graph and pre-bundles dependencies before
     * it answers anything. On this project — a large single-file app with
     * framer-motion, recharts and friends — that first request measured **27
     * seconds** on a cold start, which reads exactly like "dev is not opening".
     * Every request after it was 9 ms.
     *
     * `false` answers the page immediately and discovers dependencies as the
     * browser asks for them. A first load may re-optimise once with a full
     * reload; that is a far better failure than a blank screen for half a minute.
     */
    holdUntilCrawlEnd: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
