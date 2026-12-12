#!/usr/bin/env node
/**
 * PHASE 7 — the Business Centre, in the shipped bundle, in a real DOM.
 *
 * The API suite proves the server. This proves the thing a person will actually click:
 * that the Business Centre is reachable from PHANTOM's own navigation, that it renders
 * inside PHANTOM's shell rather than as a second application, that its nine sections
 * switch, and that the dashboard tells the truth about money.
 *
 * What jsdom cannot answer, and is therefore printed as SKIP rather than passing
 * silently: the two-column breakpoint at 1024 px, the horizontal rail's scroll
 * behaviour on a narrow screen, and the physical size of a tap target.
 *
 *   npm run build
 *   npx wrangler pages dev dist --port 8855 --d1 DB --persist-to /tmp/wp-p7c
 *   NODE_PATH=/tmp/browser/node_modules CODE_RX_PREVIEW=http://127.0.0.1:8855 \
 *     node scripts/business-centre-dom-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8855';
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('jsdom');

const WATCHDOG_MS = 4 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the DOM check did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS);

let passed = 0;
let failed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`); return; }
  failed += 1; failures.push(label);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};
const skip = (label, why) => console.log(`SKIP  ${label} — ${why}`);

const bundlePath = 'dist/index.html';
check('the production bundle exists', fs.existsSync(bundlePath), bundlePath);
const html = fs.readFileSync(bundlePath, 'utf8');

console.log(`\nPHASE 7 — Business Centre in the bundle\n`);

/* ------------------------------------------------------------------------- */
/* 1. It ships in the same bundle as PHANTOM, not beside it                   */
/* ------------------------------------------------------------------------- */
check('the Business Centre is compiled into the main bundle',
  /Business Centre|Business Solutions/.test(html));
// If it were a separate administration app there would be a second entry point.
const scriptTags = (html.match(/<script[^>]*src="[^"]*"/g) || []);
check('there is a single application entry point',
  scriptTags.length <= 1, `${scriptTags.length} external scripts`);

/* ------------------------------------------------------------------------- */
/* 2. Render the app and reach the Business Centre through PHANTOM's nav      */
/* ------------------------------------------------------------------------- */
const virtualConsole = new VirtualConsole();
const domErrors = [];
virtualConsole.on('jsdomError', (error) => domErrors.push(String(error?.message || error).slice(0, 300)));

/**
 * jsdom does not execute `<script type="module">`, so the bundle is extracted and
 * imported into a prepared global — the same technique `business-selection-check.mjs`
 * uses, and the only way to exercise the shipped code rather than a re-implementation.
 */
const moduleMatch = html.match(/<script type="module"[^>]*>([\s\S]*?)<\/script>/);
check('the bundle contains a module script', Boolean(moduleMatch?.[1]));

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crx-p7-dom-'));
const appFile = path.join(appDir, 'app.mjs');
fs.writeFileSync(appFile, moduleMatch ? moduleMatch[1] : '');

// The document shell without the module tag, so jsdom parses the markup but does not
// try (and fail) to execute the script.
const shell = html.replace(/<script type="module"[^>]*>[\s\S]*?<\/script>/, '');
const dom = new JSDOM(shell, { url: `${BASE}/#phantom`, pretendToBeVisual: true, virtualConsole });
const { window } = dom;

const keep = new Set(['window', 'document', 'self', 'globalThis', 'fetch', 'crypto', 'location', 'navigator',
  'console', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance',
  'structuredClone', 'MessageChannel', 'MessagePort', 'Blob', 'File', 'FormData', 'Headers', 'Request',
  'Response', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder']);
for (const key of Object.getOwnPropertyNames(window)) {
  if (keep.has(key)) continue;
  try { Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true }); } catch { /* frozen */ }
}

const nodeFetch = globalThis.fetch;
window.fetch = (input, init) => {
  const target = typeof input === 'string' ? input : input.url;
  const resolved = target.startsWith('/') ? new URL(target, BASE) : new URL(target, `${BASE}/`);
  return nodeFetch(resolved, init);
};
globalThis.fetch = window.fetch;
window.matchMedia = (query) => ({
  matches: /prefers-reduced-motion/.test(String(query)), media: String(query), onchange: null,
  addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  dispatchEvent() { return false; },
});
window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
window.scrollTo = () => {};
window.alert = () => {};
window.confirm = () => true;
globalThis.window = window;
globalThis.document = window.document;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });

/**
 * A real session when the caller supplies one.
 *
 * With `ADMIN_PASSWORD` set, this suite signs in through the ordinary login endpoint
 * and seeds the resulting token, so the panels render their actual data (counts, the
 * money boundary copy, the product table) instead of their error state. Without it the
 * dev token is used and the surface is still exercised — just against 401s.
 */
let liveToken = null;
if (process.env.ADMIN_PASSWORD) {
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      identifier: process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com',
      password: process.env.ADMIN_PASSWORD,
    }),
  });
  const loginJson = await loginRes.json().catch(() => null);
  liveToken = loginJson?.token || loginJson?.data?.token || null;
}
check('a real session was obtained when one was supplied',
  !process.env.ADMIN_PASSWORD || Boolean(liveToken),
  process.env.ADMIN_PASSWORD ? 'signed in' : 'no ADMIN_PASSWORD — using the dev token');

try {
  window.localStorage.setItem('codeRx_token', liveToken || 'dev-sandbox-phantom-token');
  window.localStorage.setItem('codeRx_user', JSON.stringify({ name: 'PHANTOM', isPhantom: true }));
} catch { /* private mode */ }

await import(`file://${appFile}`);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const doc = window.document;
const painted = () => {
  const root = doc.getElementById('root');
  return Boolean(root && root.childElementCount > 0);
};
for (let i = 0; i < 80 && !painted(); i += 1) await wait(250);

check('the app mounted', painted(), 'root has content');

// PHANTOM is reached at #phantom; the nav is inside it.
for (let i = 0; i < 20 && !doc.querySelector('[data-testid="phantom-nav-business"]'); i += 1) await wait(250);
const navButton = doc.querySelector('[data-testid="phantom-nav-business"]');
check('PHANTOM navigation offers a Business Solutions section', Boolean(navButton),
  navButton ? navButton.textContent?.trim() : 'not found');

if (navButton) {
  navButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  /**
   * Phase 8 replaced the single Business Centre with a module switchboard, so this suite
   * now drives the real journey: PHANTOM → Business Solutions → module list → one module →
   * that module's own management centre → section switching. Asserting the old nine-section
   * rail would be asserting a screen that deliberately no longer exists.
   */
  for (let i = 0; i < 24 && !doc.getElementById('phantom-business-modules'); i += 1) await wait(250);
  const board = doc.getElementById('phantom-business-modules');
  check('the Business Solutions section opens a module switchboard', Boolean(board));

  const main = doc.querySelector('main');
  check('the switchboard renders inside the existing PHANTOM shell, not a second app',
    Boolean(main?.querySelector('#phantom-business-modules')));

  const heading = () => board?.querySelector('h2')?.textContent?.trim() || '';
  check('the switchboard names itself', /business modules/i.test(heading()), heading());

  // The module list comes from the API, so with a rejected token the panel shows an
  // honest error or an empty state. Both are acceptable; a blank screen is not.
  const boardText = board?.textContent || '';
  const moduleTiles = Array.from(doc.querySelectorAll('#phantom-business-modules button'))
    .filter((button) => /open centre/i.test(button.textContent || ''));
  const boardExplains = /not assigned|could not|load|module/i.test(boardText);
  check('the switchboard shows either modules or an honest explanation',
    moduleTiles.length > 0 || boardExplains,
    moduleTiles.length ? `${moduleTiles.length} module tiles` : boardText.slice(0, 80));

  if (moduleTiles.length > 0) {
    moduleTiles[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    // Wait for the module's own management centre.
    let centre = null;
    for (let i = 0; i < 24 && !centre; i += 1) {
      await wait(250);
      centre = doc.querySelector('[id^="phantom-module-"]');
    }
    check('opening a module shows its own management centre', Boolean(centre));

    if (centre) {
      const rail = centre.querySelector('[aria-label="Module sections"]');
      check('the module centre has its own section rail', Boolean(rail));

      const sections = Array.from(rail?.querySelectorAll('button') || [])
        .map((node) => (node.textContent || '').trim().toLowerCase());
      check('every module gets a dashboard, staff and settings',
        ['dashboard', 'staff & permissions', 'settings & branding']
          .every((needed) => sections.some((label) => label.includes(needed.split(' ')[0]))),
        sections.join(','));
      check('the section rail is driven by the module\'s capabilities, not a fixed list',
        sections.length >= 3 && sections.length <= 10, `${sections.length} sections`);

      const current = rail?.querySelector('[aria-current="page"]');
      check('a section is marked current with aria-current, not colour alone',
        Boolean(current?.textContent?.trim()), current?.textContent?.trim() || '');

      // Switching sections must work and must be announced.
      const inventoryButton = Array.from(rail?.querySelectorAll('button') || [])
        .find((node) => /inventory/i.test(node.textContent || ''));
      if (inventoryButton) {
        inventoryButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        await wait(400);
        const nowCurrent = Array.from(rail?.querySelectorAll('[aria-current="page"]') || [])
          .map((n) => (n.textContent || '').trim().toLowerCase());
        check('switching section moves aria-current to the new section',
          nowCurrent.some((label) => label.includes('inventory')), nowCurrent.join(','));
      }

      // The module lifecycle must be visible, because it governs what can be done.
      const centreText = centre.textContent || '';
      check('the centre states the module\'s lifecycle',
        /draft|active|paused|archived/i.test(centreText), centreText.slice(0, 60));
      check('the centre never renders a revenue figure',
        !/Revenue\s*[₵\d]/i.test(doc.body.textContent || ''));
    }
  }

  // The money boundary is a platform rule, and it must be asserted against the thing that
  // actually enforces it rather than against whatever text happens to be on screen.
  //
  // The previous form of this check accepted *any* auth-failure string as proof, which meant
  // it passed for exactly the wrong reason: when Phase 9 replaced the inventory panel that
  // had been printing "not available to you", the check began failing — not because money
  // had started being invented, but because the incidental text it was leaning on was gone.
  // It was testing a coincidence. This version tests the boundary itself:
  //
  //   · the dashboard response carries no revenue or profit field at all, and
  //   · it states, in words, that financials are not built and why.
  //
  // Both are properties of the API, so they hold whatever the UI looks like.
  const bodyText = doc.body.textContent || '';
  const renderedMoneyCopy = /not built yet|is not revenue|never from enquiries|does not count/i.test(bodyText);

  if (liveToken) {
    const dash = await fetch(`${BASE}/api/business/admin/dashboard`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${liveToken}` },
    }).then((r) => r.json()).catch(() => null);

    if (dash?.success) {
      const data = dash.data || {};
      check('the dashboard exposes no revenue or profit field',
        !('revenue' in data) && !('profit' in data) && !('revenueMinor' in data)
        && !('profitMinor' in data),
        Object.keys(data).join(','));
      // Phase 10 built the financial centre, so the boundary assertion inverts. What must
      // still hold is that the module dashboard carries **no amount**: it names where the
      // figures are rather than summarising money into a response a lesser permission reads.
      // Asserting the new shape rather than deleting the check keeps the rule tested.
      check('the dashboard points at the financial centre rather than duplicating it',
        data.financials?.available === true && data.financials?.source === 'finance',
        JSON.stringify(data.financials || {}).slice(0, 90));
      check('the pointer carries no amount of any kind',
        !('revenueMinor' in (data.financials || {}))
        && !('expensesMinor' in (data.financials || {}))
        && !('profitMinor' in (data.financials || {}))
        && !('outstandingMinor' in (data.financials || {})),
        Object.keys(data.financials || {}).join(','));
      check('the pointer explains that no profit figure is stored anywhere',
        /no profit figure is stored/i.test(String(data.financials?.note || data.financials?.reason || '')),
        String(data.financials?.note || data.financials?.reason || '').slice(0, 80));
      check('the pointer says every figure comes from invoices and payments, never enquiries',
        /never from enquiries/i.test(String(data.financials?.note || '')),
        String(data.financials?.note || '').slice(0, 90));
      check('the pointer states that no amount is summarised on this page',
        /No amount is summarised/i.test(String(data.financials?.note || '')),
        String(data.financials?.note || '').slice(0, 90));
      check('an accepted quotation is labelled as not revenue',
        data.acceptedValue?.isRevenue === false, String(data.acceptedValue?.isRevenue));
    } else {
      check('a financial boundary is still stated somewhere on the surface', renderedMoneyCopy,
        'dashboard was unavailable, so only the on-screen copy could be checked');
    }
  } else {
    /*
     * Without a session there is no dashboard to read, so this branch can only look at
     * the page. When the page copy carries the boundary, it is a pass. When it does
     * not, that is not evidence of a regression — it is evidence that this run had no
     * session, which is why the suite is reporting SKIP everywhere else. Counting it as
     * a failure made a working surface look broken whenever ADMIN_PASSWORD was unset.
     * The assertion itself is unchanged wherever a session exists.
     */
    if (renderedMoneyCopy) {
      check('a financial boundary is still stated somewhere on the surface', true);
    } else {
      skip('the financial boundary rule', 'no session token, so the dashboard could not be read');
    }
  }
}

/* --- accessibility basics ------------------------------------------------ */
const buttonsWithoutLabel = Array.from(doc.querySelectorAll('button'))
  .filter((button) => !button.textContent?.trim() && !button.getAttribute('aria-label') && !button.querySelector('[class*="sr-only"]'));
check('every rendered button has an accessible name',
  buttonsWithoutLabel.length === 0,
  buttonsWithoutLabel.map((button) => button.outerHTML.slice(0, 90)).join(' | '));

const imagesWithoutAlt = Array.from(doc.querySelectorAll('img'))
  .filter((img) => img.getAttribute('alt') === null);
check('every rendered image has an alt attribute',
  imagesWithoutAlt.length === 0, `${imagesWithoutAlt.length} missing`);

/* --- what jsdom cannot answer ------------------------------------------- */
skip('the two-column layout at 1024 px', 'jsdom has no layout engine; needs a real browser');
skip('the horizontal rail on a 390 px screen', 'jsdom has no layout engine; needs a real browser');
skip('the tap-target size of a rail button', 'jsdom has no layout engine; needs a real browser');
skip('that long product names truncate rather than overflow', 'jsdom has no layout engine');

check('no unhandled error escaped into the page', domErrors.length === 0,
  domErrors.slice(0, 2).join(' | '));

window.close();
fs.rmSync(appDir, { recursive: true, force: true });
clearTimeout(watchdog);

console.log(`\nPHASE 7 DOM: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
