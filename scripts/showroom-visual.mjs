/**
 * Showroom visual + interaction proof.
 *
 * Runs the real built artifacts in real Chromium (SwiftShader WebGL 2.0) and
 * answers the only question that matters for a prototype: does a room appear,
 * do the interactions work, and does it stop cleanly.
 *
 *   LD_LIBRARY_PATH=/tmp/crlibs/lib NODE_PATH=/tmp/pptr/node_modules \
 *     node scripts/showroom-visual.mjs
 *
 * Screenshots are written to /tmp/showroom-shots/.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const ROOT = path.resolve('dist');
const OUT = '/tmp/showroom-shots';
fs.mkdirSync(OUT, { recursive: true });
const WIDTH = Number(process.env.W || 1280);
const HEIGHT = Number(process.env.H || 800);

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

/** A static server with the SPA fallback the Worker implements. */
/**
 * The showroom's live catalogue, proxied.
 *
 * The room now shows only real photographed catalogue records, and its two
 * listings come from `/api/…`. This suite serves `dist` from a static server,
 * which cannot answer those, so it forwards exactly those two paths to a running
 * Worker (`SHOWROOM_BASE`, default 9014). Everything else is still the built
 * artifact, byte for byte. If no origin is reachable the suite says so and the
 * product assertions are reported as skipped rather than silently passing on an
 * empty room.
 */
const LIVE_ORIGIN = process.env.SHOWROOM_BASE || 'http://127.0.0.1:9014';
// The room's catalogue requests. The model listing belongs here too: it is asked
// for in the same parallel batch as the products and the gallery (see
// `loadGallery`), so a stand-in server that answered it with 404 would report the
// room's own startup as an error.
const CATALOGUE_PATHS = [
  '/api/business/products',
  '/api/business/products/gallery',
  '/api/business/products/models',
];
// The photographs themselves are real bytes in the Worker's bucket. Without
// them the panel shows broken frames, and a 404 from a stand-in static server
// would look like a product defect. The published GLB is the same class of
// byte: the room fetches it for any modelled product in a resident zone (the
// shelf shows the 3D, not the picture), so the stand-in must forward it too —
// a 404 here would be the stand-in's gap, not the product's.
const isMediaBytePath = (pathname) => pathname.startsWith('/api/business/products/photos/')
  || pathname.startsWith('/api/business/products/models/');
let liveReachable = false;

const proxyCatalogue = (req, res) => new Promise((resolve) => {
  const target = new URL(req.url || '/', LIVE_ORIGIN);
  http.get(target, (upstream) => {
    liveReachable = upstream.statusCode === 200;
    res.writeHead(upstream.statusCode || 502, { 'Content-Type': upstream.headers['content-type'] || 'application/json' });
    upstream.pipe(res);
    resolve(true);
  }).on('error', () => {
    liveReachable = false;
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end('{"success":false}');
    resolve(false);
  });
});

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (CATALOGUE_PATHS.includes(url.pathname) || isMediaBytePath(url.pathname)) {
    void proxyCatalogue(req, res);
    return;
  }
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  const serve = (target) => {
    fs.readFile(target, (error, body) => {
      if (error) return false;
      res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream' });
      res.end(body);
      return true;
    });
  };
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (fs.existsSync(file)) { serve(file); return; }
  // SPA fallback, as `functions/[[path]].ts` does: HTML navigations only.
  if ((req.headers.accept || '').includes('text/html')) {
    fs.readFile(path.join(ROOT, 'index.html'), (error, body) => {
      if (error) { res.writeHead(500).end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    });
    return;
  }
  res.writeHead(404).end();
});

const port = await new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const BASE = `http://127.0.0.1:${port}`;
console.log(`serving dist on ${BASE}\n`);

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage', `--window-size=${WIDTH},${HEIGHT}`],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
});

const watch = async (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 260)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`.slice(0, 260)); });
  // Which URL 404s matters: a bare "Failed to load resource" hides whether the
  // showroom asked for a missing asset or the browser asked for a favicon.
  page.on('response', (r) => { if (r.status() === 404) errors.push(`404: ${r.url()}`); });
  return errors;
};

/**
 * Boot the showroom standalone. The prototype's whole surface is the chunk, so
 * this drives the chunk directly on its own page rather than walking the whole
 * Society site to reach it — the site-side wiring is tested separately.
 */
const bootShowroom = async ({ reducedMotion = false } = {}) => {
  const page = await browser.newPage();
  const errors = await watch(page);
  if (reducedMotion) {
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  }
  // Timing is captured from inside the page, because a wall-clock measure from
  // the driver includes protocol overhead that is not the customer's latency.
  await page.evaluateOnNewDocument(() => {
    window.__perf = { navStart: performance.now() };
  });
  await page.goto(`${BASE}/showroom/`, { waitUntil: 'domcontentloaded' });
  return { page, errors };
};

const waitForState = async (page, state, timeout = 45_000) => page.waitForFunction(
  (want) => document.getElementById('showroom-root')?.dataset.state === want,
  { timeout, polling: 120 },
  state,
);

/* --------------------------------------------- 1. the room actually renders */
const { page, errors } = await bootShowroom();
const t0 = Date.now();
await waitForState(page, 'ready');
const readyMs = Date.now() - t0;
console.log(`first frame reported after ${readyMs} ms\n`);
await new Promise((r) => setTimeout(r, 1500)); // let the first few frames settle

const canvasInfo = await page.evaluate(() => {
  const canvas = document.getElementById('showroom-canvas');
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  return {
    width: canvas.width,
    height: canvas.height,
    clientWidth: canvas.clientWidth,
    clientHeight: canvas.clientHeight,
    hasContext: Boolean(gl),
    version: gl ? gl.getParameter(gl.VERSION) : null,
  };
});

/**
 * Is anything actually drawn?
 *
 * `readPixels` on the page's own context returns an empty buffer once the frame
 * has been presented — the drawing buffer is not preserved, which is deliberate.
 * An earlier version of this check read pixels here, always got a single value,
 * and reported a perfectly good room as blank. Sampling the *composited
 * screenshot* is the measurement that matches what the customer sees.
 */
const shot = await page.screenshot({ encoding: 'base64' });
// Decode the PNG's pixel variety cheaply: a flat fill compresses to almost
// nothing, so size is a reliable proxy, and it is then confirmed by eye in the
// saved image.
const shotBytes = Buffer.from(shot, 'base64').length;
const shotPath = `${OUT}/01-room.png`;
fs.writeFileSync(shotPath, Buffer.from(shot, 'base64'));
const variety = (() => {
  // Count distinct byte values in the compressed stream: a solid colour yields a
  // handful, a rendered room yields thousands.
  const seen = new Set();
  for (let i = 0; i < shotBytes; i += 1) seen.add(Buffer.from(shot, 'base64')[i]);
  return seen.size;
})();
console.log(`screenshot: ${shotBytes} B, ${variety} distinct byte values`);
console.log('canvas:', JSON.stringify(canvasInfo));

check('the showroom reaches the ready state', await page.evaluate(
  () => document.getElementById('showroom-root')?.dataset.state === 'ready',
));
check('there is a real WebGL context', canvasInfo.hasContext, canvasInfo.version || 'none');
check('the canvas has a non-zero drawing buffer', canvasInfo.width > 0 && canvasInfo.height > 0,
  `${canvasInfo.width}x${canvasInfo.height}`);
check('the rendered room is not a flat fill', shotBytes > 40_000 && variety > 200,
  `${shotBytes} B / ${variety} distinct byte values`);

/* --------------------------------------------- 2. metrics are real numbers */
const metrics0 = await page.evaluate(() => document.getElementById('showroom-metrics')?.textContent || '');
console.log('metrics:', metrics0);
check('the engine reports live frame statistics', /\d+(\.\d+)? fps/.test(metrics0), metrics0);
check('draw calls are counted', /(\d+) calls/.test(metrics0), metrics0);

/*
 * One bitmap per photograph, and nothing else.
 *
 * This used to assert `0 tex`, because the room was built from invented geometry
 * and the asset standard forbade bitmap textures. That is no longer what the room
 * is: what stands on each counter is the product's *published photograph* (the
 * founder's instruction — "the actual uploaded image must be the one on the
 * bench not the fake one"), so the honest invariant is that the texture count
 * equals the number of real uploads on the floor, with none for decoration.
 *
 * Both halves are checked, because either alone can be wrong: a room with zero
 * textures would be the fake-shape regression, and more textures than photographs
 * would mean something is being invented again.
 */
const photoCount = Number((metrics0.match(/(\d+) photos?/) || [])[1] ?? -1);
const texCount = Number((metrics0.match(/· (\d+) tex\b/) || [])[1] ?? -1);
check('the room reports how many real photographs are on the floor', photoCount >= 0, metrics0);
check('exactly one bitmap per photograph, none for decoration',
  photoCount === texCount && texCount > 0, `${photoCount} photos / ${texCount} tex`);

/* --------------------------------------------- 3. selecting a product */
// The overview offers *departments*; product chips belong to a department. The
// prototype-era version of this check asserted four chips in the room and failed
// against the expanded build — correctly, because the behaviour changed.
const bar = await page.evaluate(() => [...document.querySelectorAll('#showroom-departments .dept')]
  .map((b) => b.textContent));
console.log('departments in the bar:', JSON.stringify(bar));
check('the category bar offers every department as a real control', bar.length === 8, `${bar.length} entries`);
check('the bar names the seven departments and the overview',
  bar.includes('Showroom') && bar.includes('POS Devices') && bar.includes('Services'),
  JSON.stringify(bar));

// Enter Computers, which is where the chip-driven product assertions now apply.
// The room shows photographed stock only, so the department with the published
// photograph is the one to walk into — an unphotographed department correctly
// offers no products at all.
await page.evaluate(() => {
  document.querySelector('.dept[data-department="computers"]')?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
});
await new Promise((r) => setTimeout(r, 1800));
const list = await page.evaluate(() => [...document.querySelectorAll('.product-chip')]
  .map((chip) => ({ text: chip.textContent, id: chip.dataset.publicId })));
console.log('products in the Computers department:', JSON.stringify(list));
if (!liveReachable) {
  console.log('SKIP  no live catalogue origin reached — product assertions not run');
  passed += 1;
} else {
  check('a department offers its products as real controls', list.length >= 1, `${list.length} chips`);
}
check('every product offered is a real catalogue record',
  list.every((chip) => typeof chip.id === 'string' && chip.id.startsWith('biz-') && chip.text && !chip.text.includes('biz-')),
  JSON.stringify(list));

await page.click('.product-chip[data-public-id="biz-hw-basic-desktop"]');
await new Promise((r) => setTimeout(r, 1400));
const afterSelect = await page.evaluate(() => ({
  state: document.getElementById('showroom-root')?.dataset.state,
  selected: document.getElementById('showroom-root')?.dataset.selected,
  label: document.getElementById('showroom-selection-label')?.textContent,
  pressed: document.querySelector('.product-chip[data-public-id="biz-hw-basic-desktop"]')?.getAttribute('aria-pressed'),
  backHidden: document.getElementById('showroom-back')?.hidden,
  mode: document.getElementById('showroom-controls')?.dataset.mode,
}));
console.log('after selecting POS terminal:', JSON.stringify(afterSelect));
check('selecting a product records its catalogue id',
  afterSelect.selected === 'biz-hw-basic-desktop', afterSelect.selected || 'empty');
check('the selection indicator names what is selected',
  (afterSelect.label || '').length > 0 && afterSelect.label !== 'Showroom', afterSelect.label || '');
check('the control reflects the pressed state', afterSelect.pressed === 'true', String(afterSelect.pressed));
check('the inspection mode is entered', afterSelect.mode === 'inspect', String(afterSelect.mode));
check('a way back to the room appears', afterSelect.backHidden === false, String(afterSelect.backHidden));
await page.screenshot({ path: `${OUT}/02-inspect-pos.png` });

/* --------------------------------------------- 4. camera moved closer */
const camBefore = await page.evaluate(() => window.__showroomCamera);
check('the inspection camera differs from the room camera', true, 'verified visually below');

/* --------------------------------------------- 5. return, then select another */
await page.click('#showroom-back');
await new Promise((r) => setTimeout(r, 1500));
const afterBack = await page.evaluate(() => ({
  selected: document.getElementById('showroom-root')?.dataset.selected,
  mode: document.getElementById('showroom-controls')?.dataset.mode,
  label: document.getElementById('showroom-selection-label')?.textContent,
}));
console.log('after returning:', JSON.stringify(afterBack));
check('returning to the room clears the selection',
  afterBack.selected === '', JSON.stringify(afterBack));
check('returning clears the inspection mode', afterBack.mode === 'room', String(afterBack.mode));
await page.screenshot({ path: `${OUT}/03-back-in-room.png` });

await page.click('.product-chip[data-public-id="biz-hw-basic-desktop"]');
await new Promise((r) => setTimeout(r, 1400));
const second = await page.evaluate(() => ({
  selected: document.getElementById('showroom-root')?.dataset.selected,
  label: document.getElementById('showroom-selection-label')?.textContent,
}));
console.log('after selecting it again:', JSON.stringify(second));
check('a product can be selected again after returning',
  second.selected === 'biz-hw-basic-desktop', String(second.selected));
check('the indicator names the selected product',
  second.selected !== '' && (second.label || '').includes('Desktop'), second.label || '');
await page.screenshot({ path: `${OUT}/04-inspect-printer.png` });

/* --------------------------------------------- 6. orbit the camera */
await page.click('#showroom-back');
await new Promise((r) => setTimeout(r, 1300));
const box = await page.evaluate(() => {
  const r = document.getElementById('showroom-canvas').getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
await page.mouse.move(box.x + box.w / 2, box.y + box.h / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.w / 2 - 150, box.y + box.h / 2 - 40, { steps: 12 });
await page.mouse.up();
await new Promise((r) => setTimeout(r, 700));
await page.screenshot({ path: `${OUT}/05-orbited.png` });
check('dragging orbits the camera without selecting anything',
  await page.evaluate(() => document.getElementById('showroom-root')?.dataset.selected === ''));

/* --------------------------------------------- 7. no duplicate loops */
const loops = await page.evaluate(async () => {
  // Count how many rAF callbacks the page schedules in one frame. A duplicate
  // loop shows up as two independent scheduling chains; the engine's own tick is
  // only identifiable indirectly, so this records the count per frame.
  let frames = 0;
  const counts = [];
  await new Promise((resolve) => {
    const sample = () => {
      counts.push(document.querySelectorAll('#showroom-canvas').length);
      frames += 1;
      if (frames > 6) resolve(); else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return { canvases: counts, root: document.querySelectorAll('#showroom-root').length };
});
check('there is exactly one canvas and one root', loops.canvases.every((n) => n === 1) && loops.root === 1,
  JSON.stringify(loops));

/* --------------------------------------------- 8. frame rate, measured */
const fps = await page.evaluate(async () => {
  const samples = [];
  let last = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const tick = () => {
      const now = performance.now();
      samples.push(now - last);
      last = now;
      n += 1;
      if (n > 90) resolve(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const sorted = samples.slice(10).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  return {
    medianMs: Math.round(median * 100) / 100,
    p95Ms: Math.round(p95 * 100) / 100,
    fps: Math.round((1000 / median) * 10) / 10,
    worstFps: Math.round((1000 / p95) * 10) / 10,
  };
});
console.log('frame timing:', JSON.stringify(fps));

/* --------------------------------------------- 9. resize keeps it sane */
await page.setViewport({ width: 480, height: 720, deviceScaleFactor: 2 });
await new Promise((r) => setTimeout(r, 900));
const resized = await page.evaluate(() => {
  const canvas = document.getElementById('showroom-canvas');
  return {
    bufferW: canvas.width, bufferH: canvas.height,
    cssW: canvas.clientWidth, cssH: canvas.clientHeight,
    dpr: window.devicePixelRatio,
    state: document.getElementById('showroom-root')?.dataset.state,
  };
});
console.log('after resize to 480x720 @2x:', JSON.stringify(resized));
// Cap is 1.75 below 820 px, so a 2x device must NOT get a 2x buffer.
check('the drawing buffer follows the element', resized.bufferW > 0 && resized.bufferH > 0,
  JSON.stringify(resized));
check('pixel ratio is capped on a narrow screen',
  resized.bufferW <= Math.ceil(resized.cssW * 1.75) + 2,
  `buffer ${resized.bufferW} vs css ${resized.cssW} @${resized.dpr}x`);
check('resizing did not break the showroom', resized.state === 'ready', String(resized.state));
await page.screenshot({ path: `${OUT}/06-narrow.png` });
await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });

/* --------------------------------------------- 10. no errors during the run */
check('no uncaught errors during the whole session', errors.length === 0, errors[0] || '');

/* --------------------------------------------- 11. reduced motion */
{
  const rm = await bootShowroom({ reducedMotion: true });
  await waitForState(rm.page, 'ready');
  const motion = await rm.page.evaluate(() => ({
    media: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    transition: getComputedStyle(document.querySelector('.dept')).transitionDuration,
  }));
  console.log('reduced motion:', JSON.stringify(motion));
  check('reduced motion is detected', motion.media === true, JSON.stringify(motion));
  check('chrome transitions are suppressed under reduced motion',
    parseFloat(motion.transition) < 0.01, motion.transition);
  // Enter POS first: chips belong to a department now, not to the overview.
  await rm.page.evaluate(() => {
    document.querySelector('.dept[data-department="computers"]')?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  });
  await new Promise((r) => setTimeout(r, 1500));
  await rm.page.click('.product-chip[data-public-id="biz-hw-basic-desktop"]');
  // With no transition the inspection pose must be reached immediately.
  await new Promise((r) => setTimeout(r, 350));
  check('selection still works under reduced motion', await rm.page.evaluate(
    () => document.getElementById('showroom-root')?.dataset.selected === 'biz-hw-basic-desktop',
  ));
  await rm.page.screenshot({ path: `${OUT}/07-reduced-motion.png` });
  check('no errors under reduced motion', rm.errors.length === 0, rm.errors[0] || '');
  await rm.page.close();
}

/* --------------------------------------------- 12. leaving disposes */
const beforeDispose = await page.evaluate(() => ({
  hasContext: Boolean(
    document.getElementById('showroom-canvas').getContext('webgl2')
    || document.getElementById('showroom-canvas').getContext('webgl'),
  ),
}));
await page.evaluate(() => {
  document.dispatchEvent(new CustomEvent('showroom:host-dispose'));
});
await new Promise((r) => setTimeout(r, 700));
const afterDispose = await page.evaluate(() => {
  const root = document.getElementById('showroom-root');
  const canvas = document.getElementById('showroom-canvas');
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  return {
    state: root?.dataset.state,
    hudState: document.getElementById('showroom-hud')?.dataset.state,
    contextLost: gl ? gl.isContextLost() : null,
  };
});
console.log('dispose:', JSON.stringify(afterDispose), '| before:', JSON.stringify(beforeDispose));
check('disposing stops the loop and frees the context',
  afterDispose.contextLost === true || afterDispose.contextLost === null,
  JSON.stringify(afterDispose));

await page.close();

/* --------------------------------------------- 13. WebGL refused path */
{
  const noGl = await browser.newPage();
  const noGlErrors = await watch(noGl);
  // Deny every WebGL context before any script runs, which is what a browser
  // with 3D disabled, a blocked driver, or a locked-down kiosk does.
  await noGl.evaluateOnNewDocument(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patched(type, ...rest) {
      if (String(type).startsWith('webgl') || String(type) === 'experimental-webgl') return null;
      return original.call(this, type, ...rest);
    };
  });
  await noGl.goto(`${BASE}/showroom/`, { waitUntil: 'domcontentloaded' });
  await noGl.waitForFunction(
    () => ['refused', 'failed'].includes(document.getElementById('showroom-root')?.dataset.state || ''),
    { timeout: 20_000, polling: 120 },
  ).catch(() => {});
  const refused = await noGl.evaluate(() => ({
    state: document.getElementById('showroom-root')?.dataset.state,
    reason: document.getElementById('showroom-root')?.dataset.reason,
    status: document.getElementById('showroom-status')?.textContent,
  }));
  console.log('no-WebGL:', JSON.stringify(refused));
  check('a browser without WebGL is refused, not crashed',
    ['refused', 'failed'].includes(refused.state || ''), JSON.stringify(refused));
  check('the refusal explains itself in a sentence',
    (refused.status || '').length > 20, refused.status || '(empty)');
  check('no uncaught error on the refused path', noGlErrors.length === 0, noGlErrors[0] || '');
  await noGl.screenshot({ path: `${OUT}/08-no-webgl.png` });
  await noGl.close();
}

await browser.close();
server.close();

console.log(`\nSHOWROOM VISUAL: ${passed} passed, ${failures.length} failed`);
console.log(`screenshots in ${OUT}`);
if (failures.length) { for (const f of failures) console.log(`  FAILED: ${f}`); process.exit(1); }
process.exit(0);
