/**
 * Proof that a published GLB is actually placed in the room.
 *
 * Compiling is not evidence. The brief asks for a placed model, so this suite
 * publishes a real model, opens the room, waits for the host element to report it,
 * asserts the counts the stage publishes, and saves screenshots of what the
 * customer sees. If the model silently fell back to a photograph, every count here
 * would be zero and the screenshot would show a print.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9014 node scripts/showroom-models-visual.mjs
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
const SHOTS = process.env.SHOTS_DIR || '/tmp/model-shots';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

/** A deliberately recognisable shape: a two-triangle "tent" with a coloured material. */
const fixtureGlb = () => {
  const positions = Buffer.alloc(6 * 3 * 4);
  const values = [
    // front face
    -0.5, 0, 0.5, 0.5, 0, 0.5, 0, 1, 0.5,
    // back face
    0.5, 0, -0.5, -0.5, 0, -0.5, 0, 1, -0.5,
  ];
  values.forEach((value, index) => positions.writeFloatLE(value, index * 4));
  const json = {
    asset: { version: '2.0', generator: 'CodeRx placed-model fixture' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0, mode: 4 }] }],
    accessors: [{
      bufferView: 0, componentType: 5126, count: 6, type: 'VEC3',
      min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5],
    }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }],
    buffers: [{ byteLength: positions.length }],
    materials: [{
      name: 'CodeRx orange',
      pbrMetallicRoughness: { baseColorFactor: [0.98, 0.45, 0.09, 1], metallicFactor: 0.1, roughnessFactor: 0.6 },
    }],
  };
  const raw = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPadded = Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat([positions, Buffer.alloc((4 - (positions.length % 4)) % 4)]);
  const total = 12 + 8 + jsonPadded.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonPadded.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jh, jsonPadded, bh, bin]);
};

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
}).then((response) => response.json()).catch(() => null);
const token = login?.token || login?.data?.token;
if (!token) {
  console.error('No session: is the Worker running?');
  process.exit(1);
}
const auth = { Authorization: `Bearer ${token}` };

fs.mkdirSync(SHOTS, { recursive: true });

const form = new FormData();
form.set('file', new File([fixtureGlb()], 'placed-tent.glb', { type: 'model/gltf-binary' }));
const uploaded = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models`, {
  method: 'POST', headers: auth, body: form,
}).then((response) => response.json());
const modelId = uploaded?.data?.id;
check('a real GLB uploaded for the placement test', Boolean(modelId),
  `${uploaded?.data?.triangleCount ?? uploaded?.data?.triangles ?? '?'} triangles, ${uploaded?.data?.byteSize ?? '?'} bytes`);

const published = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/publish`, {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}',
}).then((response) => response.json());
check('the model is published', published?.data?.isPublic === true, published?.data?.publicUrl);

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});

try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.message || error).slice(0, 200)));

  /*
   * Open the room, tolerating one self-reload.
   *
   * The site reloads on `controllerchange` (src/main.tsx) so a new service worker
   * takes effect immediately. That is correct for customers and hostile to a test
   * that grabs an execution context at the wrong moment, so the first navigation is
   * followed by a check that the document survived, and one clean retry if it did not.
   */
  const openRoom = async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const alive = await page.evaluate(() => Boolean(document.querySelector('#showroom-root'))).catch(() => false);
        if (alive) return;
      } catch { /* navigation raced the reload; try again */ }
    }
    throw new Error('the showroom page did not stay loaded');
  };
  await openRoom();

  /*
   * Wait on the host element's own dataset, not on a fixed sleep.
   *
   * The stage publishes what it actually placed: `modelCount` and
   * `modelFailureCount`. Waiting for those numbers is waiting for the truth; a
   * timeout would only prove that time passed.
   */
  /*
   * The department has to be walked into before its counters exist: zones are built
   * lazily, which is what keeps the first frame cheap. So the customer's own path —
   * open the department, then look — is the path the test takes.
   */
  await page.waitForFunction(() => Boolean(document.querySelector('.dept[data-department="computers"]')), { timeout: 30000 });
  const enterComputers = () => page.evaluate(() => {
    document.querySelector('.dept[data-department="computers"]')?.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
  });
  try {
    await enterComputers();
  } catch {
    await openRoom();
    await page.waitForFunction(() => Boolean(document.querySelector('.dept[data-department="computers"]')), { timeout: 30000 });
    await enterComputers();
  }

  const placed = await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="showroom-shell"] #showroom-root, #showroom-root');
    if (!host) return false;
    const count = host.dataset.modelCount;
    return count !== undefined && Number(count) > 0;
  }, { timeout: 45000 }).then(() => true).catch(() => false);

  const counts = await page.evaluate(() => {
    const host = document.querySelector('#showroom-root');
    return host ? {
      modelCount: host.dataset.modelCount,
      modelFailureCount: host.dataset.modelFailureCount,
      state: host.dataset.state,
      selected: host.dataset.selected,
    } : null;
  });
  check('the room reports a placed model on its own element',
    placed && Number(counts?.modelCount) > 0, JSON.stringify(counts));
  check('no model failed to load', String(counts?.modelFailureCount ?? '0') === '0', String(counts?.modelFailureCount));

  // The room, wide: the model should be standing on its counter.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await page.screenshot({ path: path.join(SHOTS, '01-room-with-model.png') });

  // The inspection panel for the product that owns the model: name, and the
  // offline row the brief asks for.
  // Chips exist only for the current department, so the department has to be opened
  // first — the same path a customer takes.
  await page.evaluate(() => {
    document.querySelector('.dept[data-department="computers"]')?.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
  });
  await new Promise((resolve) => setTimeout(resolve, 1200));

  const opened = await page.evaluate((publicId) => {
    const chip = document.querySelector(`.product-chip[data-public-id="${publicId}"]`);
    if (chip) { chip.click(); return true; }
    return false;
  }, PRODUCT);
  if (opened) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await page.screenshot({ path: path.join(SHOTS, '02-inspection-with-offline-row.png') });

    const offlineRow = await page.evaluate(() => {
      const row = document.querySelector('.inspection-offline');
      const button = document.querySelector('.inspection-offline-button');
      const note = document.querySelector('.inspection-offline-note');
      return row ? {
        visible: !row.hasAttribute('hidden') && row.getBoundingClientRect().height > 0,
        label: button?.textContent?.trim() ?? null,
        action: button?.getAttribute('data-action') ?? null,
        note: note?.textContent?.trim() ?? null,
      } : null;
    });
    check('the inspection panel offers a real offline control for a modelled product',
      Boolean(offlineRow?.visible) && /offline/i.test(offlineRow?.label ?? ''),
      JSON.stringify(offlineRow));

    // Press it, and check the panel's own words change to the saved state.
    if (offlineRow?.action === 'save-model') {
      await page.click('.inspection-offline-button');
      const saved = await page.waitForFunction(() => {
        const button = document.querySelector('.inspection-offline-button');
        const note = document.querySelector('.inspection-offline-note');
        return button?.getAttribute('data-action') === 'remove-model'
          ? { label: button.textContent?.trim(), note: note?.textContent?.trim() }
          : false;
      }, { timeout: 25000 }).then((handle) => handle.jsonValue()).catch(() => null);
      check('pressing Save for offline changes the panel to the saved state',
        Boolean(saved) && /remove/i.test(saved?.label ?? ''), JSON.stringify(saved));
      await page.screenshot({ path: path.join(SHOTS, '03-saved-for-offline.png') });
    }
  } else {
    check('the modelled product could be opened in the panel', false, 'no product chip found');
  }

  check('no uncaught error while placing and inspecting the model',
    errors.length === 0, errors.slice(0, 2).join(' | '));

  // --- the admin panel, which is the other half of the deliverable ----------
  const admin = await browser.newPage();
  await admin.goto(`${BASE}/business`, { waitUntil: 'domcontentloaded' });
  await admin.evaluate(() => {
    localStorage.setItem('codeRx_cgmStudentSession', JSON.stringify({
      token: '', expiresAt: null,
    }));
  }).catch(() => undefined);
  await admin.screenshot({ path: path.join(SHOTS, '04-admin-landing.png') });
} finally {
  await browser.close();
}

// Leave nothing public behind.
await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/status`, {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'archived' }),
}).catch(() => undefined);

const failed = results.filter((entry) => !entry.ok);
console.log(`\nMODEL PLACEMENT PROOF: ${results.length - failed.length} passed, ${failed.length} failed`);
console.log(`screenshots in ${SHOTS}`);
failed.forEach((entry) => console.log(`  FAILED: ${entry.name} — ${entry.detail}`));
if (failed.length) process.exit(1);
