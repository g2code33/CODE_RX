/**
 * Compressed GLBs, end to end: upload, preview, publish, place.
 *
 * Why this exists: a real operator's model arrives from Tripo, Rodin or Meshy, and
 * those tools emit `KHR_draco_mesh_compression` or `EXT_meshopt_compression`. The
 * server's validator only reads the JSON chunk — it counts accessors, which carry
 * their counts even when the geometry is compressed — so a compressed file passes
 * upload with perfect metadata and then fails *in the browser*, where no decoder
 * was wired. Two different failures, one cause:
 *
 *   · the admin preview called `loader.parse` bare, so the loader's synchronous
 *     "No DRACOLoader instance provided" throw escaped the async reader and
 *     neither `onReady` nor `onError` ran — the dialog spun forever;
 *   · the room's `loader.load` catches the same throw and resolves null, so the
 *     photograph stays and the model simply never appears.
 *
 * This suite uploads a plain GLB (baseline), a Draco GLB and a Meshopt GLB, and
 * asserts the operator-visible outcome for each: ready, ready, ready — not a
 * spinner, not a silent photograph.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9014 node scripts/model-compression-check.mjs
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
const FIXTURES = process.env.FIXTURES_DIR || '/tmp/fixtures';
const SHOTS = process.env.SHOTS_DIR || '/tmp/model-shots';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

fs.mkdirSync(SHOTS, { recursive: true });

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
}).then((response) => response.json()).catch(() => null);
const token = login?.token || login?.data?.token;
const user = login?.user || login?.data?.user || { email: ADMIN_EMAIL, role: 'phantom', name: 'CodeRx' };
if (!token) {
  console.error('No session: is the Worker running?');
  process.exit(1);
}
const auth = { Authorization: `Bearer ${token}` };

/*
 * The room only stands products up in departments that have photographs — an
 * empty gallery is the "nothing photographed yet" state, which would make the
 * placement phase below test nothing at all. Seed the same condition production
 * is in: one real published photograph on the product under test.
 */
const photoBytes = fs.readFileSync(new URL('../public/CODE RX11.png', import.meta.url));
const mediaForm = new FormData();
mediaForm.set('file', new File([photoBytes], 'product.png', { type: 'image/png' }));
mediaForm.set('ownerType', 'product');
mediaForm.set('ownerId', PRODUCT);
const media = await fetch(`${BASE}/api/business/admin/catalogue/media`, {
  method: 'POST', headers: auth, body: mediaForm,
}).then((r) => r.json()).catch(() => null);
const mediaId = media?.data?.id;
if (mediaId) {
  await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/primary-photo`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaId }),
  }).catch(() => undefined);
}
check('the product has a published photograph, so the room builds its counter',
  Boolean(mediaId), mediaId ? 'photo seeded' : JSON.stringify(media).slice(0, 160));

/** Upload one fixture as a draft; returns the row the panel will list. */
const upload = async (file, name) => {
  const form = new FormData();
  form.set('file', new File([fs.readFileSync(path.join(FIXTURES, file))], name, { type: 'model/gltf-binary' }));
  const response = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models`, {
    method: 'POST', headers: auth, body: form,
  }).then((r) => r.json());
  return response?.data?.id ? response.data : null;
};

const setStatus = async (id, status) => fetch(
  `${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${id}/status`,
  { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) },
).catch(() => undefined);

// A fresh database has no catalogue until something asks for one; the upload
// route reports "product does not exist" rather than seeding, so warm it the way
// a browser would.
await fetch(`${BASE}/api/business/products`).then((r) => r.json()).catch(() => null);

const uploaded = [];
const plain = await upload('BoxTextured.glb', 'plain-box.glb');
uploaded.push(plain?.id);
check('the plain GLB uploads', Boolean(plain?.id), plain ? `${plain.triangleCount ?? plain.triangles} triangles` : 'no id');
const draco = await upload('box-draco.glb', 'draco-box.glb');
uploaded.push(draco?.id);
check('the Draco GLB uploads with honest metadata', Boolean(draco?.id),
  draco ? `${draco.triangleCount ?? draco.triangles} triangles, ${draco.byteSize} bytes` : 'no id');
const meshopt = await upload('box-meshopt.glb', 'meshopt-box.glb');
uploaded.push(meshopt?.id);
check('the Meshopt GLB uploads', Boolean(meshopt?.id), meshopt ? `${meshopt.byteSize} bytes` : 'no id');

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 1000, deviceScaleFactor: 1 },
});

const uploadedIds = uploaded.filter(Boolean);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.message || error).slice(0, 200)));
  // Decoder problems (a worker that never starts, a wasm module that will not
  // compile) surface as console errors, not page errors — capture both or a
  // hung preview says nothing about why it hung.
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 220));
  });

  await page.goto(`${BASE}/#phantom`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((session) => {
    localStorage.setItem('codeRx_token', session.token);
    localStorage.setItem('codeRx_user', JSON.stringify(session.user));
  }, { token, user });
  await page.goto(`${BASE}/#phantom`, { waitUntil: 'domcontentloaded' });
  await new Promise((resolve) => setTimeout(resolve, 5000));

  const clickByText = async (pattern) => {
    const clicked = await page.evaluate((source) => {
      const matcher = new RegExp(source, 'i');
      const node = [...document.querySelectorAll('button, a, [role="menuitem"], [role="tab"]')]
        .find((candidate) => matcher.test((candidate.textContent || '').trim()));
      if (!node) return false;
      node.click();
      return true;
    }, pattern);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    return clicked;
  };

  await clickByText('^Business Solutions$');
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('button')]
      .find((node) => /Open centre/i.test(node.textContent || '')
        && /POS System/i.test(node.closest('li, article, div')?.textContent || ''));
    (card || [...document.querySelectorAll('button')].find((node) => /Open centre/i.test(node.textContent || '')))?.click();
  });
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await clickByText('^Inventory$');
  await clickByText('3D models');

  /**
   * Open one model's preview and wait for a *conclusive* outcome: either the
   * triangle count (ready) or the error banner. A timeout means the dialog is
   * still saying "Reading the model…" — the hang this suite exists to catch.
   */
  const previewOutcome = async (filename, timeoutMs) => {
    const opened = await page.evaluate((name) => {
      const rows = [...document.querySelectorAll('div, li, tr')].filter((node) =>
        (node.textContent || '').includes(name) && node.querySelector('button'));
      const row = rows.sort((a, b) => a.textContent.length - b.textContent.length)[0];
      const button = row && [...row.querySelectorAll('button')]
        .find((node) => /^preview$/i.test((node.textContent || '').trim()));
      if (!button) return false;
      button.click();
      return true;
    }, filename);
    if (!opened) return { phase: 'no-button' };
    const outcome = await page.waitForFunction(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return false;
      const alert = dialog.querySelector('[role="alert"]');
      if (alert) return { phase: 'error', message: (alert.textContent || '').trim().slice(0, 160) };
      if (/triangles drawn/i.test(dialog.innerText || '')) return { phase: 'ready' };
      return false;
    }, { timeout: timeoutMs, polling: 250 }).then((handle) => handle.jsonValue()).catch(() => null);
    // Close the dialog for the next round, whichever way it went.
    await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const close = dialog && [...dialog.querySelectorAll('button')]
        .find((node) => node.getAttribute('aria-label')?.toLowerCase().includes('close'));
      close?.click();
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    return outcome || { phase: 'stuck' };
  };

  const plainOutcome = await previewOutcome('plain-box.glb', 45000);
  check('the plain GLB previews (baseline)', plainOutcome.phase === 'ready', JSON.stringify(plainOutcome));

  const dracoOutcome = await previewOutcome('draco-box.glb', 20000);
  check('the Draco GLB previews instead of spinning forever',
    dracoOutcome.phase === 'ready', JSON.stringify(dracoOutcome));

  const meshoptOutcome = await previewOutcome('meshopt-box.glb', 20000);
  check('the Meshopt GLB previews',
    meshoptOutcome.phase === 'ready', JSON.stringify(meshoptOutcome));

  await page.screenshot({ path: path.join(SHOTS, '07-compression-previews.png') });

  // --- the room ------------------------------------------------------------
  const publish = await fetch(
    `${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${draco.id}/publish`,
    { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}' },
  ).then((r) => r.json());
  check('the Draco model publishes', publish?.data?.isPublic === true, publish?.data?.publicUrl || JSON.stringify(publish));

  const openRoom = async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
        await new Promise((resolve) => setTimeout(resolve, 2500));
        if (await page.evaluate(() => Boolean(document.querySelector('#showroom-root'))).catch(() => false)) return;
      } catch { /* navigation raced the reload; try again */ }
    }
    throw new Error('the showroom page did not stay loaded');
  };
  await openRoom();

  await page.waitForFunction(() => Boolean(document.querySelector('.dept[data-department="computers"]')), { timeout: 30000 });
  await page.evaluate(() => {
    document.querySelector('.dept[data-department="computers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  const placed = await page.waitForFunction(() => {
    const host = document.querySelector('#showroom-root');
    if (!host) return false;
    const count = Number(host.dataset.modelCount || 0);
    const failed = Number(host.dataset.modelFailureCount || 0);
    return count > 0 || failed > 0 ? { count, failed } : false;
  }, { timeout: 45000, polling: 250 }).then((handle) => handle.jsonValue()).catch(() => null);

  const counts = await page.evaluate(() => {
    const host = document.querySelector('#showroom-root');
    return host ? {
      modelCount: host.dataset.modelCount,
      modelFailureCount: host.dataset.modelFailureCount,
      status: document.querySelector('#showroom-status')?.textContent?.trim() || null,
    } : null;
  });
  check('the room places the published Draco model',
    Number(placed?.count ?? counts?.modelCount ?? 0) > 0, JSON.stringify(counts));
  /*
   * The model took the counter's place — the photograph that used to stand
   * behind it must not be standing there too. This is the whole of the
   * founder's rule: on a modelled desk, only the 3D shows.
   */
  const deskAfterPlace = await page.evaluate(() => {
    const host = document.querySelector('#showroom-root');
    return host ? { modelCount: host.dataset.modelCount, visiblePrints: host.dataset.visiblePrints } : null;
  });
  check('with the model placed, no photograph stands on the desk',
    Number(deskAfterPlace?.modelCount ?? 0) > 0 && deskAfterPlace?.visiblePrints === '0',
    JSON.stringify(deskAfterPlace));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await page.screenshot({ path: path.join(SHOTS, '08-room-with-compressed-model.png') });

  check('no uncaught page error during the compression run',
    errors.length === 0, errors.slice(0, 2).join(' | '));
  const decoderNoise = consoleErrors.filter((line) => !/Failed to load resource|net::ERR/i.test(line));
  check('no decoder complaints in the console',
    decoderNoise.length === 0, decoderNoise.slice(0, 2).join(' | '));

  // --- offline ------------------------------------------------------------
  /*
   * The customer's promise, end to end: save the model, lose the signal, come
   * back. Everything the room needs must come from caches the service worker
   * controls — the document, the three catalogue listings (including the model
   * listing, which is what tells the room the model exists at all), the model
   * bytes, and the Draco decoder files that ride in the engine cache. The
   * canary fetch proves the network really is cut rather than the test
   * quietly passing against a live server.
   */
  await page.evaluate(() => {
    document.querySelector('.dept[data-department="computers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const chipFound = await page.evaluate((publicId) => {
    const chip = document.querySelector(`.product-chip[data-public-id="${publicId}"]`);
    if (chip) { chip.click(); return true; }
    return false;
  }, PRODUCT);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const saveAction = await page.evaluate(() =>
    document.querySelector('.inspection-offline-button')?.getAttribute('data-action') ?? null);
  if (chipFound && saveAction === 'save-model') {
    await page.click('.inspection-offline-button');
    const saved = await page.waitForFunction(() =>
      document.querySelector('.inspection-offline-button')?.getAttribute('data-action') === 'remove-model',
    { timeout: 25000 }).then(() => true).catch(() => false);
    check('the model saves for offline from the inspection panel', saved, String(saved));
  } else {
    check('the model saves for offline from the inspection panel', false,
      `chip=${chipFound} action=${saveAction}`);
  }
  /*
   * Opening the panel opens the photograph viewer, and the viewer tells the
   * room which frame is showing — the exact path that used to switch the print
   * back on behind the already-placed model. The desk must still be model-only.
   */
  const deskWithPanel = await page.evaluate(() => {
    const host = document.querySelector('#showroom-root');
    return host ? { modelCount: host.dataset.modelCount, visiblePrints: host.dataset.visiblePrints } : null;
  });
  check('opening the photo panel leaves only the 3D on the desk',
    Number(deskWithPanel?.modelCount ?? 0) > 0 && deskWithPanel?.visiblePrints === '0',
    JSON.stringify(deskWithPanel));
  await page.screenshot({ path: path.join(SHOTS, '09-saved-for-offline.png') });

  /*
   * Walk out to a far department and back. Leaving releases the computers
   * zone (only two zones stay resident), and the rebuilt counter must come
   * back with its model — not fall back to the photograph, and not keep a
   * ghost of the released model that would block the rebuild.
   *
   * The return leg waits for a *fresh* `showroom:model-ready` event rather
   * than `modelCount > 0`: the dataset is not reset when a zone is released,
   * so reading it straight would pass on the stale value from the first
   * placement while the room was still showing nothing.
   */
  await page.evaluate(() => {
    document.querySelector('.dept[data-department="services"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const afterWalk = await page.evaluate(() => new Promise((resolve) => {
    const host = document.querySelector('#showroom-root');
    if (!host) { resolve(null); return; }
    const timer = setTimeout(() => resolve(null), 45000);
    host.addEventListener('showroom:model-ready', () => {
      clearTimeout(timer);
      resolve({
        modelCount: host.dataset.modelCount,
        visiblePrints: host.dataset.visiblePrints,
        department: host.dataset.department,
      });
    }, { once: true });
    document.querySelector('.dept[data-department="computers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }));
  check('walking out and back re-places the model on the desk, photograph-free',
    Boolean(afterWalk) && Number(afterWalk?.modelCount ?? 0) > 0
      && afterWalk?.visiblePrints === '0' && afterWalk?.department === 'computers',
    JSON.stringify(afterWalk));
  // The camera is still travelling when the model (cached) lands; let the rig
  // settle so the screenshot is evidence rather than a blur of ceiling.
  await new Promise((resolve) => setTimeout(resolve, 2500));
  await page.screenshot({ path: path.join(SHOTS, '11-after-department-walk.png') });

  /*
   * Cut the network for real — on the page *and* on the service worker's own
   * CDP session. `page.setOfflineMode` alone only covers the page's network
   * stack: a fetch that the worker intercepts still reaches the server through
   * the worker's stack, which is exactly how a test like this can pass while
   * every response is coming from live network. The canary targets an API path
   * the worker deliberately does not handle (`/api/auth/me`), so a successful
   * fetch can only mean the page's network is still up.
   */
  await page.setOfflineMode(true);
  const swTarget = browser.targets().find((target) => /service/i.test(target.type()));
  if (swTarget) {
    const swSession = await swTarget.createCDPSession();
    await swSession.send('Network.enable');
    await swSession.send('Network.emulateNetworkConditions', {
      offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
  }
  const canary = await page.evaluate(() =>
    fetch('/api/auth/me').then(() => 'reached-network').catch(() => 'offline'));
  check('the network is actually cut for the offline phase',
    Boolean(swTarget) && canary === 'offline', `sw=${Boolean(swTarget)} canary=${canary}`);

  await openRoom();
  await page.waitForFunction(() => Boolean(document.querySelector('.dept[data-department="computers"]')), { timeout: 30000 });
  await page.evaluate(() => {
    document.querySelector('.dept[data-department="computers"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  const offlinePlaced = await page.waitForFunction(() => {
    const host = document.querySelector('#showroom-root');
    if (!host) return false;
    const count = Number(host.dataset.modelCount || 0);
    const failed = Number(host.dataset.modelFailureCount || 0);
    return count > 0 || failed > 0 ? { count, failed } : false;
  }, { timeout: 45000, polling: 250 }).then((handle) => handle.jsonValue()).catch(() => null);
  check('offline, the room still places the saved model',
    Number(offlinePlaced?.count ?? 0) > 0, JSON.stringify(offlinePlaced));
  const offlineDesk = await page.evaluate(() => {
    const host = document.querySelector('#showroom-root');
    return host ? { modelCount: host.dataset.modelCount, visiblePrints: host.dataset.visiblePrints } : null;
  });
  check('offline, only the 3D stands on the desk',
    Number(offlineDesk?.modelCount ?? 0) > 0 && offlineDesk?.visiblePrints === '0',
    JSON.stringify(offlineDesk));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await page.screenshot({ path: path.join(SHOTS, '10-offline-room.png') });
  await page.setOfflineMode(false);
  if (swTarget) {
    const swSession = await swTarget.createCDPSession();
    await swSession.send('Network.enable');
    await swSession.send('Network.emulateNetworkConditions', {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
  }
} finally {
  await browser.close();
}

// Leave nothing published behind.
for (const id of uploadedIds) await setStatus(id, 'archived');

const failed = results.filter((entry) => !entry.ok);
console.log(`\nMODEL COMPRESSION CHECK: ${results.length - failed.length} passed, ${failed.length} failed`);
console.log(`screenshots in ${SHOTS}`);
failed.forEach((entry) => console.log(`  FAILED: ${entry.name} — ${entry.detail}`));
if (failed.length) process.exit(1);
