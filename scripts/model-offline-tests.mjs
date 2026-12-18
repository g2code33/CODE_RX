/**
 * Offline model behaviour, tested against the real service worker.
 *
 * Why a browser and not a unit test
 * --------------------------------
 * The claims this round makes are all claims about `caches`, and `caches` only
 * exists inside a page with a worker installed. A mock would prove the shape of the
 * code; it would not prove that a saved model survives a service-worker update, that
 * a private draft never enters the public cache, or that a cache hit still answers
 * when the network is gone. Those are exactly the claims in the brief.
 *
 * The suite drives Chromium over CDP, installs `dist/sw.js`, and asserts against
 * `caches.keys()` and the model cache's contents after each step.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9014 ADMIN_PASSWORD=… node scripts/model-offline-tests.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire('/tmp/pptr/package.json');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = process.env.SHOWROOM_BASE || 'http://127.0.0.1:9014';
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'r96-check-pass';
const PRODUCT = process.env.MODEL_TEST_PRODUCT || 'biz-hw-basic-desktop';

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
};

/** A tiny, valid, self-contained GLB: one triangle with a material. */
const fixtureGlb = () => {
  const positions = Buffer.alloc(9 * 4);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => positions.writeFloatLE(value, index * 4));
  const json = {
    asset: { version: '2.0', generator: 'CodeRx offline test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }],
    buffers: [{ byteLength: positions.length }],
    materials: [{ name: 'offline-test' }],
  };
  const raw = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPadded = Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat([positions, Buffer.alloc((4 - (positions.length % 4)) % 4)]);
  const total = 12 + 8 + jsonPadded.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonPadded, binHeader, bin]);
};

const main = async () => {
  // --- a published model to test against ------------------------------------
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  }).then((response) => response.json()).catch(() => null);
  const token = login?.token || login?.data?.token;
  if (!token) {
    console.error('Could not sign in; the offline suite needs a published model. Is the Worker running?');
    process.exit(1);
  }
  check('signed in as an administrator', true, BASE);

  const auth = { Authorization: `Bearer ${token}` };
  const form = new FormData();
  form.set('file', new File([fixtureGlb()], 'offline-fixture.glb', { type: 'model/gltf-binary' }));
  const uploaded = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models`, {
    method: 'POST', headers: auth, body: form,
  }).then((response) => response.json());
  const modelId = uploaded?.data?.id;
  if (!modelId) {
    console.error('The fixture model could not be uploaded:', JSON.stringify(uploaded).slice(0, 300));
    process.exit(1);
  }
  const published = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/publish`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}',
  }).then((response) => response.json());
  const publicUrl = published?.data?.publicUrl;
  check('published a fixture model for the offline test', Boolean(publicUrl), publicUrl);

  const browser = await puppeteer.launch({
    executablePath: await chromium.executablePath(),
    headless: 'shell',
    args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage'],
    defaultViewport: { width: 1440, height: 1000 },
  });

  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 160)));

  /**
   * Evaluate, tolerating the reload that follows a worker update.
   *
   * The site reloads itself on `controllerchange` (src/main.tsx), on purpose: that
   * is what stops a shipped fix from being invisible until the customer's next
   * visit. So a worker-activation test has to expect its own execution context to
   * be destroyed underneath it, wait for the new document, and try again — rather
   * than treating the reload as a failure.
   */
  const evaluateSurvivingReload = async (fn, argument, attempts = 6) => {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await page.evaluate(fn, argument);
      } catch (error) {
        lastError = error;
        if (!/Execution context was destroyed|Target closed|detached/i.test(String(error))) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        try {
          await page.waitForNavigation({ timeout: 4000 });
        } catch { /* already settled */ }
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
    }
    throw lastError;
  };

  /** Post a message to the worker and wait for its reply. */
  const tellWorker = (message) => page.evaluate(async (payload) => {
    const worker = navigator.serviceWorker.controller;
    if (!worker) return { ok: false, reason: 'no-controller' };
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = (event) => resolve(event.data);
      worker.postMessage(payload, [channel.port2]);
      setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 20000);
    });
  }, message);

  try {
    // --- install the worker --------------------------------------------------
    await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
    await new Promise((resolve) => setTimeout(resolve, 3500));

    let state = await evaluateSurvivingReload(async () => {
      const registration = await navigator.serviceWorker.getRegistration('/sw.js');
      return {
        controlled: Boolean(navigator.serviceWorker.controller),
        active: Boolean(registration && registration.active),
      };
    });
    if (!state.active && !state.controlled) {
      // A first visit does not control the page, so reload once and let the worker
      // claim it. Without this the message channel simply has no receiver and
      // every later assertion fails for the wrong reason.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await new Promise((resolve) => setTimeout(resolve, 3000));
      state = await evaluateSurvivingReload(async () => {
        const registration = await navigator.serviceWorker.getRegistration('/sw.js');
        return {
          controlled: Boolean(navigator.serviceWorker.controller),
          active: Boolean(registration && registration.active),
        };
      });
    }
    check('the service worker is installed and controlling the page',
      state.active && state.controlled, JSON.stringify(state));

    // --- the complete, versioned viewer runtime is atomically cached ----------
    const precache = await tellWorker({ type: 'showroom-precache', saveData: false, effectiveType: '4g' });
    const showroomStatus = await tellWorker({ type: 'showroom-status' });
    const engineCached = await page.evaluate(async (version) => {
      const names = await caches.keys();
      const engine = await caches.open(`code-rx-showroom-build-${version}`);
      return {
        names,
        hasShowroom: Boolean(await engine.match('/showroom/showroom.js')),
        hasManifest: Boolean(await engine.match('/__code_rx_showroom_manifest__')),
      };
    }, showroomStatus?.version);
    check('the service worker commits a complete versioned showroom build',
      ['cached', 'already-current', 'updated'].includes(precache?.status ?? '')
        && showroomStatus?.ready === true && Boolean(engineCached.hasShowroom) && engineCached.hasManifest,
      JSON.stringify({ precache, showroomStatus, caches: engineCached.names }));
    check('the preview runtime is built as its own chunk',
      fs.existsSync(path.join(process.cwd(), 'dist/showroom/preview.js')),
      'dist/showroom/preview.js');

    // The GLTF parser is now a hashed lazy chunk. The worker must retain that
    // code after its first request, or a saved model would be only half-offline.
    const parserChunk = fs.readdirSync(path.join(process.cwd(), 'dist/showroom'))
      .find((name) => /^chunk-[\w-]+\.js$/.test(name));
    const parserCached = parserChunk ? await page.evaluate(async (name) => {
      const path = `/showroom/${name}`;
      const response = await fetch(path);
      const status = await new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(event.data);
        navigator.serviceWorker.controller.postMessage({ type: 'showroom-status' }, [channel.port2]);
      });
      const cache = await caches.open(`code-rx-showroom-build-${status.version}`);
      return { ok: response.ok, cached: Boolean(await cache.match(path)) };
    }, parserChunk) : { ok: false, cached: false };
    check('a requested lazy showroom parser chunk is cached for offline model viewing',
      parserCached.ok && parserCached.cached, `${parserChunk || 'no chunk built'} ${JSON.stringify(parserCached)}`);

    // --- save-for-offline message -------------------------------------------
    const saved = await tellWorker({ type: 'model-save', url: publicUrl });
    const cacheContents = await page.evaluate(async () => {
      const cache = await caches.open('code-rx-showroom-models');
      return (await cache.keys()).map((request) => request.url);
    });
    check('Save for offline stores the model', saved?.ok === true, JSON.stringify(saved));
    check('the saved model is cached under its full checksum-versioned public URL',
      cacheContents.includes(new URL(publicUrl, BASE).href)
        && cacheContents.every((key) => /^[a-f0-9]{12}$/i.test(new URL(key).searchParams.get('v') || '')),
      JSON.stringify(cacheContents));
    check('the save reply reports the stored size',
      typeof saved?.bytes === 'number' && saved.bytes > 0, `${saved?.bytes} bytes`);

    // --- status -------------------------------------------------------------
    const status = await tellWorker({ type: 'model-status', url: publicUrl });
    check('the status message reports a saved model as saved', status?.cached === true, JSON.stringify(status));

    // --- a cache hit is served with the network cut -------------------------
    await page.setOfflineMode(true);
    let offline;
    try {
      offline = await page.evaluate(async (url) => {
        const response = await fetch(url);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          status: response.status,
          bytes: bytes.byteLength,
          magic: String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]),
          type: response.headers.get('content-type'),
        };
      }, publicUrl);
    } catch (error) {
      offline = { threw: String(error).slice(0, 120) };
    }
    check('a saved model is served while the device is offline',
      offline.status === 200 && offline.bytes > 0, JSON.stringify(offline));
    check('the offline response is the model itself, not a cached error page',
      offline.magic === 'glTF', `${offline.magic} ${offline.type}`);

    // --- a cache miss while offline fails honestly --------------------------
    const miss = await page.evaluate(async () => {
      try {
        const response = await fetch('/api/business/products/models/biz-not-saved.glb');
        return { status: response.status, ok: response.ok };
      } catch (error) {
        return { threw: String(error).slice(0, 60) };
      }
    });
    check('an unsaved model is not invented offline', miss.threw || miss.status >= 400, JSON.stringify(miss));

    // --- a first view offline is impossible, and says so --------------------
    const firstViewOffline = await page.evaluate(async () => {
      // No network, and a model that was never saved: the honest outcome is a
      // failure, not a spinner that never resolves.
      const started = performance.now();
      try {
        const response = await fetch('/api/business/products/models/biz-never-saved.glb');
        return { ok: response.ok, ms: Math.round(performance.now() - started) };
      } catch (error) {
        return { ok: false, ms: Math.round(performance.now() - started), threw: true };
      }
    });
    check('a model never downloaded cannot be viewed offline', firstViewOffline.ok === false,
      `${firstViewOffline.ms}ms`);

    await page.setOfflineMode(false);

    // --- private models never enter the public cache ------------------------
    const draft = new FormData();
    draft.set('file', new File([fixtureGlb()], 'private-draft.glb', { type: 'model/gltf-binary' }));
    const draftUpload = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models`, {
      method: 'POST', headers: auth, body: draft,
    }).then((response) => response.json());
    const draftId = draftUpload?.data?.id;
    check('a second, unpublished model exists to test against', Boolean(draftId), draftId ?? 'none');

    if (draftId) {
      /*
       * A model route that does not resolve to a published model.
       *
       * Worth stating precisely, because the first version of this test was wrong:
       * a query string on a *published* product's route still serves the published
       * bytes, and saving it is correct — the worker caches by path, so `?v=…` is
       * how a replacement invalidates a saved copy. What must be refused is a path
       * with nothing published behind it, so that is what is asked here.
       */
      const missing = await tellWorker({
        type: 'model-save',
        url: '/api/business/products/models/biz-nothing-published-here.glb',
      });
      check('the worker refuses a model route with nothing published behind it',
        missing?.ok === false && String(missing?.reason).startsWith('status-'),
        JSON.stringify(missing));

      const missingCached = await page.evaluate(async () => {
        const cache = await caches.open('code-rx-showroom-models');
        return (await cache.keys())
          .map((request) => new URL(request.url).pathname)
          .filter((key) => key.includes('nothing-published'));
      });
      check('a model that failed to download is not stored', missingCached.length === 0,
        JSON.stringify(missingCached));

      const privatePath = await tellWorker({
        type: 'model-save',
        url: `/api/business/admin/catalogue/products/${PRODUCT}/models/${draftId}/file`,
      });
      check('the worker refuses the private admin preview path',
        privatePath?.ok === false, JSON.stringify(privatePath));

      const cachedAdmin = await page.evaluate(async () => {
        const cache = await caches.open('code-rx-showroom-models');
        return (await cache.keys())
          .map((request) => new URL(request.url).pathname)
          .filter((key) => key.includes('/admin/'));
      });
      check('no admin path is ever stored in the public model cache',
        cachedAdmin.length === 0, JSON.stringify(cachedAdmin));
    }

    /* ----------------------------------------------------------------------- *
     * The trap: a worker update must not delete saved models.
     *
     * `activate` deletes every cache it does not recognise. When the model cache
     * was added, forgetting it there would have made every deploy silently throw
     * away every model a customer had chosen to keep — the kind of bug that only
     * shows up on a shop floor with no signal.
     *
     * The test does it the real way: it bumps the cached worker's own version
     * constant, registers that as a new script, waits for it to activate, and then
     * checks what is left.
     * ----------------------------------------------------------------------- */
    const beforeBump = await evaluateSurvivingReload(async () => {
      const cache = await caches.open('code-rx-showroom-models');
      return (await cache.keys()).length;
    });

    /*
     * A new worker version, installed the way a deploy installs one.
     *
     * The obvious approach — build the changed script in the page and register it as
     * a `blob:` URL — does not work, and the failure is instructive: `register()`
     * rejects any script whose URL protocol is not http(s). A `blob:` worker would
     * also have the wrong scope. So the same parameter the page uses to force a
     * *fresh* copy of the worker is used here, after the served bytes have been
     * rewritten on the wire by the test harness below.
     */
    const served = await fetch(`${BASE}/sw.js`, { cache: 'no-store' }).then((response) => response.text());
    const bumpedSource = served.replace(/const CACHE = 'code-rx-v\d+'/, "const CACHE = 'code-rx-v99-offline-suite'");
    check('the cache version constant was found in the served worker',
      bumpedSource !== served, `${served.length} bytes served`);

    /*
     * The update runs on a passive page, and that is not a shortcut.
     *
     * The site reloads itself on `controllerchange` (src/main.tsx), which is right
     * for customers: it is how a shipped fix reaches them without a second visit. In
     * a test it means the page tears itself down mid-assertion — and if two script
     * URLs chase the same scope, the reload can repeat. The showroom document has no
     * such listener and is on the same origin, so it is controlled by the same worker
     * and can install its successor without the page fighting back.
     */
    const passive = await browser.newPage();
    await passive.goto(`${BASE}/showroom/`, { waitUntil: 'domcontentloaded' });
    await new Promise((resolve) => setTimeout(resolve, 2500));

    const passiveControlled = await passive.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      return {
        registrations: registrations.length,
        controlled: Boolean(navigator.serviceWorker.controller),
      };
    });
    check('the passive page shares the same worker scope',
      passiveControlled.registrations > 0, JSON.stringify(passiveControlled));

    await passive.setRequestInterception(true);
    const onRequest = (request) => {
      if (request.url().startsWith(`${BASE}/sw.js`) && request.url().includes('offline-suite')) {
        request.respond({
          status: 200,
          contentType: 'text/javascript',
          headers: { 'Cache-Control': 'no-store' },
          body: bumpedSource,
        });
        return;
      }
      request.continue();
    };
    passive.on('request', onRequest);

    const bumped = await passive.evaluate(async (base) => {
      try {
        await navigator.serviceWorker.register(`${base}/sw.js?offline-suite`, { scope: '/' });
        for (let attempt = 0; attempt < 60; attempt += 1) {
          const registrations = await navigator.serviceWorker.getRegistrations();
          const active = registrations.map((registration) => registration.active?.scriptURL || '');
          if (active.some((url) => url.includes('offline-suite'))) {
            // Activation — the code under test — has now run its cleanup.
            await new Promise((resolve) => setTimeout(resolve, 1500));
            return { installed: true, active };
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        return { installed: false, reason: 'never-activated' };
      } catch (error) {
        return { installed: false, reason: String(error).slice(0, 160) };
      }
    }, BASE);
    passive.off('request', onRequest);
    await passive.setRequestInterception(false);

    const afterBump = await passive.evaluate(async () => {
      const names = await caches.keys();
      const cache = await caches.open('code-rx-showroom-models');
      return { names, models: (await cache.keys()).length };
    });
    await passive.close();
    check('a saved model survives a service-worker cache version bump',
      beforeBump > 0 && afterBump.models === beforeBump,
      `${beforeBump} before, ${afterBump.models} after; caches ${JSON.stringify(afterBump.names)}`);
    check('the model cache is in the activate keep-list',
      fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8').includes('k !== MODEL_CACHE'),
      'public/sw.js');

    // --- removing a downloaded model ----------------------------------------
    const removed = await tellWorker({ type: 'model-remove', url: publicUrl });
    check('a saved model can be removed again', removed?.removed === true, JSON.stringify(removed));

    const afterRemove = await evaluateSurvivingReload(async (url) => {
      const cache = await caches.open('code-rx-showroom-models');
      return Boolean(await cache.match(new URL(url, location.origin).href));
    }, publicUrl);
    check('a removed model is actually gone from the cache', afterRemove === false, String(afterRemove));

    check('no page error was raised during the offline journey',
      pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

    // --- cleanup ------------------------------------------------------------
    await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/status`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'archived' }),
    }).catch(() => undefined);
    if (draftId) {
      await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${draftId}/status`, {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'archived' }),
      }).catch(() => undefined);
    }
  } finally {
    await browser.close();
  }

  const failed = results.filter((entry) => !entry.ok);
  console.log(`\nOFFLINE TESTS: ${results.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) {
    failed.forEach((entry) => console.log(`  FAILED: ${entry.name} — ${entry.detail ?? ''}`));
    process.exit(1);
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
