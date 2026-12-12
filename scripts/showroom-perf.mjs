/**
 * Showroom performance bench — what actually costs the frame.
 *
 * IMPORTANT LIMITATION, stated here because it is reported in the results:
 * this sandbox has no GPU. Chromium falls back to SwiftShader, a *software*
 * rasteriser, so the absolute frame times measured here are roughly an order of
 * magnitude worse than a real device and must not be quoted as expected
 * performance. What the numbers ARE good for is relative cost: they show which
 * settings dominate the frame, which is the decision that has to be made now.
 *
 *   LD_LIBRARY_PATH=/tmp/crlibs/lib NODE_PATH=/tmp/pptr/node_modules \
 *     node scripts/showroom-perf.mjs
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const ROOT = path.resolve('dist');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    if ((req.headers.accept || '').includes('text/html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(ROOT, 'index.html')));
      return;
    }
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const BASE = `http://127.0.0.1:${port}`;

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
});

/** Measure steady-state frame time at a given viewport. */
const measure = async (page, label) => {
  const result = await page.evaluate(async () => {
    const samples = [];
    let last = performance.now();
    await new Promise((resolve) => {
      let n = 0;
      const tick = () => {
        const now = performance.now();
        samples.push(now - last);
        last = now;
        n += 1;
        if (n > 70) resolve(); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const sorted = samples.slice(15).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const metrics = document.getElementById('showroom-metrics')?.textContent || '';
    return { medianMs: Math.round(median * 10) / 10, fps: Math.round((1000 / median) * 10) / 10, metrics };
  });
  console.log(`${label.padEnd(42)} ${String(result.medianMs).padStart(8)} ms  ${String(result.fps).padStart(6)} fps  ${result.metrics}`);
  return result;
};

const results = {};

/* ------------------------------------------------------------- baseline */
{
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  const bytes = { js: 0, css: 0 };
  page.on('response', async (res) => {
    const url = res.url();
    try {
      const size = Number(res.headers()['content-length'] || 0);
      if (url.endsWith('showroom.js')) bytes.js = size;
      if (url.endsWith('showroom.css')) bytes.css = size;
    } catch { /* ignore */ }
  });
  const t0 = Date.now();
  await page.goto(`${BASE}/showroom/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.getElementById('showroom-root')?.dataset.state === 'ready',
    { timeout: 45_000, polling: 100 },
  );
  results.firstFrameMs = Date.now() - t0;

  // Transfer size of the engine, from the Resource Timing API rather than a
  // header, because the dev server may omit content-length.
  // `performance.getEntriesByType('resource')` yields the entries but Chromium
  // reports zero body sizes for them here, so the sizes are fetched directly.
  const transfer = await page.evaluate(async () => {
    const out = [];
    for (const name of ['showroom.js', 'showroom.css']) {
      const res = await fetch(`/showroom/${name}`, { cache: 'no-store' });
      const buf = await res.arrayBuffer();
      out.push({
        name,
        bytes: buf.byteLength,
        contentLength: res.headers.get('content-length'),
        encoding: res.headers.get('content-encoding') || 'identity',
      });
    }
    return out;
  });
  results.transfer = transfer;
  console.log('\nengine transfer:');
  // The field is `encodedBodySize`. Reading a non-existent `encoded` printed
  // "0.0 KB over the wire" for a 610 kB chunk — a wrong number is worse than no
  // number, because it reads like a win.
  transfer.forEach((t) => console.log(
    `  ${t.name}: ${(t.bytes / 1024).toFixed(1)} KB, ${t.bytes} bytes as served `
    + `(content-encoding: ${t.encoding}, content-length: ${t.contentLength ?? 'absent'})`));
  // The local static server does not gzip, so the encoded figure here is the raw
  // size. The build's own report is the authority on what a CDN would ship.
  console.log('  (local server serves uncompressed; see the build report for gzip figures)');
  console.log(`  first frame after ${results.firstFrameMs} ms\n`);

  console.log('frame time (median of 55 frames, software rasteriser):');
  results.baseline = await measure(page, 'baseline 1280x720 dpr1');

  /* ------------------------------------- the variables, isolated one at a time */
  // These run in the live page by poking at the renderer through the canvas's
  // context. The stage is not exposed globally (deliberately — see main.ts), so
  // the bench rebuilds the scene with modified settings instead, via query
  // parameters the showroom reads only when `?bench` is present.

  // Pixel ratio: the single biggest lever on fill rate.
  for (const dpr of [1, 1.5, 2]) {
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: dpr });
    await new Promise((r) => setTimeout(r, 700));
    results[`dpr${dpr}`] = await measure(page, `deviceScaleFactor ${dpr}`);
  }
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });

  // Resolution: fill-rate cost scales with area, which is what a phone is
  // actually doing when it renders a 390 pt screen at 3x.
  for (const [w, h] of [[390, 700], [768, 900], [1280, 720]]) {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await new Promise((r) => setTimeout(r, 700));
    results[`${w}x${h}`] = await measure(page, `${w}x${h}`);
  }

  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await page.close();
}

/* --------------------------------------------- memory, from the page itself */
{
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  const cdp = await page.createCDPSession();
  await cdp.send('Performance.enable');
  await page.goto(`${BASE}/showroom/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.getElementById('showroom-root')?.dataset.state === 'ready',
    { timeout: 45_000, polling: 100 },
  );
  await new Promise((r) => setTimeout(r, 2500));
  const before = await cdp.send('Performance.getMetrics');
  const heapBefore = before.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;

  // Live GPU-side counts, straight from the renderer's own bookkeeping.
  const scene = await page.evaluate(() => {
    const text = document.getElementById('showroom-metrics')?.textContent || '';
    return { readout: text };
  });
  results.sceneMemory = { heapBytes: heapBefore, readout: scene.readout };
  console.log(`\nJS heap while running: ${(heapBefore / (1024 * 1024)).toFixed(1)} MB`);
  console.log(`engine readout: ${scene.readout}`);

  // Now dispose, and see whether the heap comes back down — the real test of
  // "dispose of resources correctly".
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('showroom:host-dispose')));
  await new Promise((r) => setTimeout(r, 1200));
  // Force a collection so the comparison is not a GC artefact.
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  await new Promise((r) => setTimeout(r, 800));
  const after = await cdp.send('Performance.getMetrics');
  const heapAfter = after.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
  results.disposeMemory = { heapBefore, heapAfter };
  console.log(`JS heap after dispose: ${(heapAfter / (1024 * 1024)).toFixed(1)} MB `
    + `(${heapAfter < heapBefore ? 'released ' : 'grew '}${(Math.abs(heapBefore - heapAfter) / (1024 * 1024)).toFixed(1)} MB)`);
  await page.close();
}

await browser.close();
server.close();

fs.writeFileSync('/tmp/showroom-perf.json', JSON.stringify(results, null, 2));
console.log('\nraw numbers written to /tmp/showroom-perf.json');
process.exit(0);
