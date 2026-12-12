import fs from "node:fs";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type Connect } from "vite";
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

/**
 * Serve the showroom chunk to the dev server.
 *
 * Why this exists
 * ---------------
 * The showroom is a **second Vite project** (`showroom/vite.config.ts`) that builds
 * into `dist/showroom/`. In production that is exactly right: the host page imports
 * `/showroom/showroom.js` at the moment the customer enters, and the engine stays
 * off the main page's critical path.
 *
 * But `npm run dev` serves the site with Vite's root at the repository root, and
 * `dist/showroom/` is not part of that root. So a request for
 * `/showroom/showroom.js` matched Vite's SPA fallback and came back as
 * **`index.html` with `text/html`** — a 200, so nothing looked broken, but the
 * dynamic `import()` of an HTML document always fails. The result was a dev
 * environment where the showroom showed "The 3D showroom could not download" no
 * matter what the engine code did, which is indistinguishable from a code
 * regression and cost real time to diagnose.
 *
 * Serving the built chunk here — with the right content type, and with a loud 503
 * instead of HTML when it has not been built — makes `npm run dev` show the real
 * 3D room, and makes the one failure mode that remains self-explanatory.
 */
const showroomChunk = (): Plugin => ({
  name: 'showroom-chunk',
  apply: 'serve',
  configureServer(server) {
    const types: Record<string, string> = {
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.map': 'application/json; charset=utf-8',
    };
    server.middlewares.use((req: Connect.IncomingMessage, res, next) => {
      const url = String(req.url || '').split('?')[0];
      if (!url.startsWith('/showroom/') || url === '/showroom/' || url === '/showroom/index.html') {
        next();
        return;
      }
      const file = path.join(__dirname, 'dist', url.replace(/^\//, ''));
      if (!file.startsWith(path.join(__dirname, 'dist', 'showroom'))) {
        next();
        return;
      }
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(
          `The showroom chunk is not built: ${url}\n\n`
          + 'Run "npm run build:showroom" (or "npm run build"), then reload.\n'
          + 'It is a separate Vite project, so the dev server cannot compile it on demand.\n',
        );
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(fs.readFileSync(file));
    });
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile(), showroomChunk()],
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
