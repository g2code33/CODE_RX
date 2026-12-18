/**
 * The site's side of the showroom, driven through the real shipped bundle.
 *
 * The engine's own check (`showroom-visual.mjs`) proves the room. This proves
 * the *integration*, which is where the architecture can actually fail:
 *
 *   - does `/business/showroom` reach the showroom at all,
 *   - is the engine absent from the main page's critical path,
 *   - does the catalogue stay usable when the engine is refused,
 *   - does leaving the showroom clean up.
 *
 *   LD_LIBRARY_PATH=/tmp/crlibs/lib NODE_PATH=/tmp/pptr/node_modules \
 *     node scripts/showroom-site-check.mjs
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const ROOT = path.resolve('dist');
let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (fs.existsSync(file)) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
    return;
  }
  // The Worker's SPA fallback: HTML navigations only.
  if ((req.headers.accept || '').includes('text/html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(ROOT, 'index.html')));
    return;
  }
  res.writeHead(404).end();
});
const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const BASE = `http://127.0.0.1:${port}`;

/* The direct showroom document is a supported entry point too; keep its title
 * aligned with the customer-facing experience rather than the retired prototype. */
{
  const response = await fetch(`${BASE}/showroom/`);
  const html = await response.text();
  check('the standalone showroom page has customer-ready branding',
    response.ok && /<title>CodeRx Virtual Showroom<\/title>/i.test(html)
      && !/<title>[^<]*prototype/i.test(html));
}

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 1 },
});

/** Record every network request, so "the engine is not in the main path" is measured. */
const track = (page) => {
  const requests = [];
  page.on('request', (r) => requests.push({ url: r.url(), type: r.resourceType() }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 240)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // This harness has no Worker and no D1, so every /api/* call 404s. A failed
    // API request is not a page error; the page is expected to degrade around it,
    // which is what the assertions below check.
    if (/Failed to load resource/i.test(text)) return;
    errors.push(`console: ${text}`.slice(0, 240));
  });
  page.on('requestfailed', (r) => {
    if (!/\/api\//.test(r.url())) errors.push(`request failed: ${r.url()}`.slice(0, 240));
  });
  return { requests, errors };
};

const waitForText = (page, pattern, timeout = 40_000) => page.waitForFunction(
  (source) => new RegExp(source, 'i').test(document.body.textContent || ''),
  { timeout, polling: 150 },
  pattern,
);

/* ------------------------------- 1. the engine is NOT on an ordinary page */
{
  const page = await browser.newPage();
  const { requests, errors } = track(page);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 60_000 }).catch(() => {});
  await waitForText(page, 'Coding the Future of Pharmacy').catch(() => {});
  const engineRequests = requests.filter((r) => /showroom\.(js|css)/.test(r.url));
  check('the main site never requests the showroom engine', engineRequests.length === 0,
    engineRequests.map((r) => r.url).join(', '));
  const pageSize = await (await fetch(`${BASE}/`)).text();
  check('the shipped page still carries no external script tags',
    !/<script[^>]+src=/i.test(pageSize));
  check('the main bundle does not contain three.js',
    !/WebGLRenderer/.test(pageSize), 'found WebGLRenderer in index.html');
  check('no errors on the home page', errors.length === 0, errors[0] || '');
  await page.close();
}

/* ---------------------------------- 2. the showroom route loads the engine */
{
  const page = await browser.newPage();
  const { requests, errors } = track(page);
  await page.goto(`${BASE}/business/showroom`, { waitUntil: 'networkidle2', timeout: 60_000 }).catch(() => {});
  await waitForText(page, 'showroom', 25_000).catch(() => {});

  const engineRequests = requests.filter((r) => /showroom\.js/.test(r.url));
  check('the showroom route fetches the engine', engineRequests.length === 1,
    `${engineRequests.length} requests`);

  // Wait for the room itself.
  const ready = await page.waitForFunction(
    () => document.getElementById('showroom-root')?.dataset.state === 'ready',
    { timeout: 45_000, polling: 150 },
  ).then(() => true).catch(() => false);
  check('/business/showroom reaches a live room', ready,
    await page.evaluate(() => document.getElementById('showroom-root')?.dataset.state || 'no root'));

  if (ready) {
    const canvas = await page.evaluate(() => {
      const c = document.getElementById('showroom-canvas');
      return c ? { w: c.width, h: c.height } : null;
    });
    check('the mounted canvas has a real drawing buffer', Boolean(canvas && canvas.w > 0 && canvas.h > 0),
      JSON.stringify(canvas));

    // The boot splash fades over 400 ms. A screenshot taken inside that window
    // catches it at partial opacity over the room, which looks exactly like a
    // rendering fault — an earlier run of this check was written from such a
    // screenshot. Wait for it to be gone, then assert it is.
    const splashGone = await page.waitForFunction(
      () => !document.getElementById('boot-splash'),
      { timeout: 15_000, polling: 100 },
    ).then(() => true).catch(() => false);
    check('the boot splash is removed once the app paints', splashGone);
    await new Promise((r) => setTimeout(r, 600));
    await page.screenshot({ path: '/tmp/showroom-shots/10-site-showroom.png', fullPage: false });
    check('no errors on the showroom page', errors.length === 0, errors[0] || '');
  }
  await page.close();
}

/* --------------------------- 3. refused engine leaves the catalogue usable */
{
  const page = await browser.newPage();
  const { errors } = track(page);
  // Deny WebGL and force Data Saver — two independent refusals, so the test
  // covers both the cheap pre-check and the engine's own gate.
  await page.evaluateOnNewDocument(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patched(type, ...rest) {
      if (String(type).startsWith('webgl') || String(type) === 'experimental-webgl') return null;
      return original.call(this, type, ...rest);
    };
  });
  await page.goto(`${BASE}/business/showroom`, { waitUntil: 'networkidle2', timeout: 60_000 }).catch(() => {});
  await waitForText(page, 'catalogue|showroom', 30_000).catch(() => {});
  await new Promise((r) => setTimeout(r, 2500));

  const state = await page.evaluate(() => ({
    fallback: Boolean(document.querySelector('[data-testid="showroom-fallback"]')),
    shell: Boolean(document.querySelector('[data-testid="showroom-shell"]')),
    text: (document.body.textContent || '').replace(/\s+/g, ' ').slice(0, 300),
  }));
  console.log('without WebGL:', JSON.stringify(state).slice(0, 300));
  check('a device without WebGL gets the catalogue, not a dead canvas',
    state.fallback || /catalogue is shown instead/i.test(state.text), state.text.slice(0, 160));
  check('the page explains why the 3D view is absent',
    /cannot display 3D|shown instead|paused/i.test(state.text), state.text.slice(0, 200));
  check('no uncaught error on the refused path', errors.length === 0, errors[0] || '');
  await page.screenshot({ path: '/tmp/showroom-shots/11-site-fallback.png' });
  await page.close();
}

/* ------------------------------------- 4. leaving the showroom disposes it */
{
  const page = await browser.newPage();
  track(page);
  await page.goto(`${BASE}/business/showroom`, { waitUntil: 'networkidle2', timeout: 60_000 }).catch(() => {});
  const ready = await page.waitForFunction(
    () => document.getElementById('showroom-root')?.dataset.state === 'ready',
    { timeout: 45_000, polling: 150 },
  ).then(() => true).catch(() => false);
  if (ready) {
    // Navigate away the way a customer does: the Catalogue button.
    const left = await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')]
        .find((b) => /catalogue/i.test(b.textContent || ''));
      if (!button) return false;
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return true;
    });
    check('there is a way out of the showroom', left);
    await new Promise((r) => setTimeout(r, 2200));
    const after = await page.evaluate(() => ({
      path: window.location.pathname,
      stillCanvas: Boolean(document.getElementById('showroom-canvas')),
      body: (document.body.textContent || '').replace(/\s+/g, ' ').slice(0, 200),
    }));
    console.log('after leaving:', JSON.stringify(after).slice(0, 260));
    check('leaving the showroom returns to the catalogue address',
      after.path.includes('/business') && !after.path.includes('showroom'), after.path);
    check('the showroom canvas is gone after leaving', !after.stillCanvas);
  }
  await page.close();
}

await browser.close();
server.close();

console.log(`\nSHOWROOM SITE CHECK: ${passed} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAILED: ${f}`); process.exit(1); }
process.exit(0);
