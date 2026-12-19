#!/usr/bin/env node
/**
 * `npm run dev:all` — Vite and the API, together.
 *
 * Why this script exists
 * ----------------------
 * The client calls the API same-origin (`API_BASE` is `''`), which is correct in
 * production because `functions/[[path]].ts` serves both from one host. In dev
 * there are two processes, and Vite's SPA fallback answers `/api/*` with
 * `index.html` — a 200 that is not JSON. The app cannot read site content from
 * that and falls back to its boot-failure panel, so the page "does not open".
 *
 * `vite.config.ts` forwards `/api` to the Worker. This script is only the
 * convenience that starts both, waits for the API to answer, and then starts
 * Vite — so the first request the browser makes already has somewhere to go.
 *
 * Set `DEV_WEB_PORT` and `DEV_API_PORT` to choose the ports; e.g.
 * `DEV_WEB_PORT=8788 DEV_API_PORT=8789 npm run dev:all` serves the app on 8788.
 *
 * Deliberately plain: no new dependency, and it works on any machine with node.
 */
import { spawn } from 'node:child_process';

const API_PORT = process.env.DEV_API_PORT || '8788';
const WEB_PORT = process.env.DEV_WEB_PORT || '5173';
const API_URL = process.env.VITE_DEV_API_URL || `http://127.0.0.1:${API_PORT}`;
const HEALTH = `${API_URL}/api/health`;

if (API_PORT === WEB_PORT) {
  console.error(`[dev] DEV_API_PORT and DEV_WEB_PORT must differ (both are ${API_PORT}).`);
  process.exit(1);
}
const WAIT_MS = 60_000;

const children = [];
let shuttingDown = false;

const start = (name, command, args, extraEnv = {}) => {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
    shell: process.platform === 'win32',
  });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    // One half dying must not leave the other running invisibly: the developer
    // gets a server that half-works and a confusing page.
    console.error(`[dev] ${name} exited (${signal || code}). Stopping the other.`);
    shutdown(code ?? 1);
  });
  return child;
};

const shutdown = (code = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  setTimeout(() => process.exit(code), 300);
};

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const waitForApi = async () => {
  const started = Date.now();
  process.stdout.write(`[dev] waiting for the API at ${HEALTH} … `);
  while (Date.now() - started < WAIT_MS) {
    try {
      const response = await fetch(HEALTH, { signal: AbortSignal.timeout(2000) });
      const type = String(response.headers.get('content-type') || '');
      // A JSON answer from /api/health is the only acceptable proof. HTML means
      // the SPA fallback answered, which is the exact failure being fixed.
      if (response.ok && type.includes('application/json')) {
        const body = await response.json().catch(() => ({}));
        if (body && body.status === 'ok') {
          console.log(`ready (${Math.round((Date.now() - started) / 100) / 10}s)`);
          return true;
        }
      }
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  console.log('timed out');
  return false;
};

const main = async () => {
  // `.dev-assets` is a committed placeholder directory so `wrangler pages dev`
  // has something to serve and needs no prior `npm run build`.
  start('api', 'npx', [
    '--no-install', 'wrangler', 'pages', 'dev', '.dev-assets',
    '--port', API_PORT, '--d1', 'DB', '--persist-to', '.wrangler/state',
  ]);

  if (!(await waitForApi())) {
    console.error(
      '\n[dev] The API did not become healthy.\n' +
      '  - If it is not a fresh database, PHANTOM is seeded only on first boot.\n' +
      '  - Set ADMIN_PASSWORD in .dev.vars (see .dev.vars.example).\n' +
      '  - Or run "npm run dev" alone; the site will load but /api calls will fail.\n',
    );
    shutdown(1);
    return;
  }

  /**
   * Warm the schema before handing over to Vite.
   *
   * `ensureSchema` runs lazily on the first request that needs the database, and
   * on a fresh local D1 that first call takes ~25 s (140 tables plus every
   * seeder). The browser would hit it as a stalled `/api/site-content` and the
   * app would sit on its boot splash — which reads as "dev is not opening".
   * Paying that cost here, before the developer opens a tab, turns it into a few
   * seconds of startup and nothing visible afterwards. Every call after it is
   * ~10 ms.
   */
  process.stdout.write('[dev] warming the schema … ');
  const warmStarted = Date.now();
  try {
    await fetch(`${API_URL}/api/site-content`, { signal: AbortSignal.timeout(120_000) });
    console.log(`done (${Math.round((Date.now() - warmStarted) / 100) / 10}s)`);
  } catch {
    console.log('skipped (the first request will pay for it)');
  }

  start('vite', 'npx', ['--no-install', 'vite', '--host', '0.0.0.0', '--port', WEB_PORT, '--strictPort'], {
    VITE_DEV_API_URL: API_URL,
  });
};

main();
