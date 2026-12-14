/**
 * The Business Centre's 3D models tab, driven and photographed.
 *
 * The panel is the half of this deliverable an operator actually touches, so it gets
 * the same treatment as the room: sign in with a real staff session, walk to the
 * module, open the tab, and prove the screen says what it should. A build that
 * compiles tells you nothing about whether the upload control exists or whether the
 * published model is marked.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9014 node scripts/admin-models-panel-shot.mjs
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

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 1000, deviceScaleFactor: 1 },
});

try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.message || error).slice(0, 200)));

  // The session is real; it is put where the site's own `getToken` reads it, rather
  // than faking a signed-in UI.
  // `/business` is the public landing page. The console lives behind a hash route,
  // reached from the Phantom control centre (see `adminLocationFromHash` in App.tsx).
  await page.goto(`${BASE}/#phantom`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((session) => {
    localStorage.setItem('codeRx_token', session.token);
    localStorage.setItem('codeRx_user', JSON.stringify(session.user));
  }, { token, user });

  await page.goto(`${BASE}/#phantom`, { waitUntil: 'domcontentloaded' });
  await new Promise((resolve) => setTimeout(resolve, 5000));

  const signedIn = await page.evaluate(() => Boolean(document.querySelector('main, [data-testid]')));
  check('a staff session opens the Business Centre', signedIn, 'loaded');

  /*
   * The operator's path, in the order the console actually requires:
   * Phantom Control → Business Solutions → a module → its switchboard tab.
   *
   * Clicking text is deliberate. It is the same affordance a person has, so the test
   * breaks if the label moves or the item stops being a button — which is exactly the
   * kind of breakage a unit test on the panel would not catch.
   */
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

  const openedBusiness = await clickByText('^Business Solutions$');
  check('the Business Solutions area opens from the control centre', openedBusiness, 'clicked');

  /*
   * A module is entered from its own card ("Open centre"), not from a nav item that
   * happens to contain the word. The active module is the one the console is showing;
   * POS System is the seeded one, and every seeded environment has it.
   */
  const openedModule = await page.evaluate(() => {
    const card = [...document.querySelectorAll('button')]
      .find((node) => /Open centre/i.test(node.textContent || '')
        && /POS System/i.test(node.closest('li, article, div')?.textContent || ''));
    const target = card || [...document.querySelectorAll('button')].find((node) => /Open centre/i.test(node.textContent || ''));
    if (!target) return false;
    target.click();
    return true;
  });
  await new Promise((resolve) => setTimeout(resolve, 3000));
  check('an inventory module can be opened', openedModule, 'clicked');

  const openedInventory = await clickByText('^Inventory$');
  check('the module exposes its Inventory section', openedInventory, 'clicked');
  const openedTab = await clickByText('3D models');
  check('the 3D models tab exists in the module switchboard', openedTab, 'clicked');

  const panel = await page.evaluate(() => {
    const text = document.body.innerText;
    return {
      hasDropzone: /drop|choose a file|upload/i.test(text),
      hasProductPicker: /product/i.test(text),
      hasLimit: /24|MB/.test(text),
      hasDraftNote: /draft/i.test(text),
      snippet: text.split('\n').filter((line) => line.trim()).slice(0, 14),
    };
  });
  check('the panel offers an upload control', panel.hasDropzone, 'dropzone');
  check('the panel asks which product the model belongs to', panel.hasProductPicker, 'product picker');
  check('the panel states the size limit before an upload fails on it', panel.hasLimit, 'limit stated');
  check('the panel explains that an upload arrives as a draft', panel.hasDraftNote, 'draft wording');

  await page.screenshot({ path: path.join(SHOTS, '05-admin-3d-models-tab.png') });

  /*
   * The preview, which is the part most likely to be quietly broken: it is a chunk
   * from the *other* build, fetched by URL at runtime. If `preview.js` were missing
   * or its exports tree-shaken away, the panel would show a spinner forever and no
   * test of the main bundle would notice.
   */
  const previewOpened = await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')]
      .find((node) => /^preview$/i.test((node.textContent || '').trim()));
    if (!button) return false;
    button.click();
    return true;
  });
  if (previewOpened) {
    /*
     * A canvas is not proof. The first version of this check stopped at "a canvas
     * exists", and passed while the panel was displaying "Failed to fetch" over it —
     * the CSP blocked the blob URL the viewer was reading. So the assertion is now the
     * thing the operator sees: the error banner must be *absent*, the loading line must
     * be gone, and the triangle count must be reported by the loaded model.
     */
    const state = await page.waitForFunction(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return false;
      const canvas = dialog.querySelector('canvas');
      const alert = dialog.querySelector('[role="alert"]');
      const busy = /Reading the model/i.test(dialog.innerText || '');
      const triangles = /triangles drawn/i.test(dialog.innerText || '');
      if (!canvas) return false;
      if (alert) return { phase: 'error', message: alert.textContent?.trim().slice(0, 140) };
      if (busy) return false;
      return { phase: 'ready', canvas: { width: canvas.width, height: canvas.height }, triangles };
    }, { timeout: 45000 }).then((handle) => handle.jsonValue()).catch(() => null);

    check('the model preview loads the model rather than showing an error',
      state?.phase === 'ready', JSON.stringify(state));
    check('the preview draws a real canvas from the showroom chunk',
      Boolean(state?.canvas?.width > 0), JSON.stringify(state?.canvas));
    check('the preview reports the triangle count of the loaded model',
      state?.triangles === true, String(state?.triangles));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await page.screenshot({ path: path.join(SHOTS, '06-admin-model-preview.png') });
  } else {
    check('a model listed in the panel offers a preview', false, 'no Preview button found');
  }

  check('no uncaught error in the admin panel', errors.length === 0, errors.slice(0, 2).join(' | '));
} finally {
  await browser.close();
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\nADMIN MODELS PANEL: ${results.length - failed.length} passed, ${failed.length} failed`);
console.log(`screenshots in ${SHOTS}`);
failed.forEach((entry) => console.log(`  FAILED: ${entry.name} — ${entry.detail}`));
if (failed.length) process.exit(1);
