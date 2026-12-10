#!/usr/bin/env node
/**
 * PHASE 11 — the public Business Solutions surface, audited in the shipped bundle.
 *
 * Every other suite proves a *feature*. This one proves the two things a release review
 * asks that a feature test never does:
 *
 *  1. **The public pages actually say what the booklet says.** The 12-page printed booklet
 *     is the foundation and the website must be its expanded version, so the categories,
 *     services and calls to action it names are asserted to be present on the real page —
 *     not in a component file, in the rendered DOM.
 *  2. **The rendered page is accessible.** Accessible names, labelled controls, alt text,
 *     a single main landmark, no positive tabindex, and a reduced-motion path that keeps
 *     content reachable when animation is suppressed.
 *
 * jsdom cannot answer layout questions (tap-target size, breakpoint columns, contrast of a
 * computed style). Those are reported as SKIP rather than passing silently — the same
 * convention `business-centre-dom-check.mjs` established.
 *
 *   npx vite build
 *   npx wrangler pages dev dist --port 9011 --d1 DB --persist-to /tmp/wp-p11
 *   NODE_PATH=/tmp/browser/node_modules CODE_RX_PREVIEW=http://127.0.0.1:9011 \
 *     node scripts/business-public-audit.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:9011';
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('jsdom');

const WATCHDOG_MS = 4 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the audit did not finish within ${WATCHDOG_MS / 60000} minutes`);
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

console.log('\nPHASE 11 — public Business Solutions surface\n');

/* ------------------------------------------------------------------------- */
/* 1. The build's own shape                                                   */
/* ------------------------------------------------------------------------- */
const scriptTags = html.match(/<script[^>]*src="[^"]*"/g) || [];
check('the site still ships as one self-contained file', scriptTags.length === 0,
  `${scriptTags.length} external script(s)`);
check('no WebGL payload was introduced in the final phase',
  !/three\.module|WebGLRenderer|@react-three/.test(html),
  'no three.js / R3F reference in the bundle');
const gzipish = Buffer.byteLength(html, 'utf8');
check('the single file is within the measured budget envelope', gzipish < 2_400_000,
  `${gzipish} bytes raw`);

/* ------------------------------------------------------------------------- */
/* 2. Render the real application                                             */
/* ------------------------------------------------------------------------- */
const virtualConsole = new VirtualConsole();
const domErrors = [];
virtualConsole.on('jsdomError', (e) => domErrors.push(String(e?.message || e).slice(0, 300)));

const moduleMatch = html.match(/<script type="module"[^>]*>([\s\S]*?)<\/script>/);
check('the bundle contains a module script', Boolean(moduleMatch?.[1]));

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crx-p11-'));
const appFile = path.join(appDir, 'app.mjs');
fs.writeFileSync(appFile, moduleMatch ? moduleMatch[1] : '');

const shell = html.replace(/<script type="module"[^>]*>[\s\S]*?<\/script>/, '');
const dom = new JSDOM(shell, { url: `${BASE}/business`, pretendToBeVisual: true, virtualConsole });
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

// Reduced motion ON: the audit asserts the content is still reachable in that mode,
// which is the accessibility requirement that animation "never blocks access to content".
window.matchMedia = (query) => ({
  matches: /prefers-reduced-motion/.test(String(query)),
  media: String(query), onchange: null,
  addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  dispatchEvent() { return false; },
});
window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
// The bundle is imported into this realm, so the observer classes must exist on the
// global object too — not only on `window`. Missing them throws inside the first render
// and the page never paints, which reads as a content failure rather than a harness bug.
globalThis.ResizeObserver = window.ResizeObserver;
globalThis.IntersectionObserver = window.IntersectionObserver;
window.scrollTo = () => {};
window.alert = () => {};
window.confirm = () => true;
globalThis.window = window;
globalThis.document = window.document;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });

try {
  window.localStorage.setItem('codeRx_token', 'dev-sandbox-phantom-token');
} catch { /* private mode */ }

await import(`file://${appFile}`);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const doc = window.document;
const painted = () => {
  const root = doc.getElementById('root');
  return Boolean(root && root.childElementCount > 0);
};
for (let i = 0; i < 100 && !painted(); i += 1) await wait(250);
check('the app mounts on the public business path', painted(), 'root has content');

// Give the catalogue fetch time to land, since the products page is data-driven.
for (let i = 0; i < 40 && !/Business|Products|Solutions/i.test(doc.body.textContent || ''); i += 1) await wait(250);

const text = () => (doc.body.textContent || '').replace(/\s+/g, ' ');
const body = text();

/* ------------------------------------------------------------------------- */
/* 3. Booklet coverage — the website must expand the printed pages            */
/* ------------------------------------------------------------------------- */
// Booklet page 2 lists SIX offerings, and these are their exact printed titles. They are
// a different vocabulary from the catalogue categories stored in the database
// ("Accessories & Networking", "Professional Services"), and the two must not be
// conflated: the home page presents the booklet's six, the catalogue presents the seven
// it is stocked under. An earlier version of this audit asserted the catalogue names
// against the home page and failed on vocabulary it had invented, not on missing content.
const bookletOfferings = [
  'Business Software',
  'POS Devices',
  'Computers',
  'Printers',
  'Networking',
  'Installation & Support',
];
for (const offering of bookletOfferings) {
  check(`the home page names the booklet's "${offering}" offering`, body.includes(offering));
}

// The catalogue categories come from the database, so they are asserted against the API
// that serves them — where they must all be present — rather than against the home page.
const catRes = await fetch(`${BASE}/api/business/categories`).catch(() => null);
const catJson = catRes ? await catRes.json().catch(() => null) : null;
const served = (Array.isArray(catJson?.data) ? catJson.data : []).map((c) => c.name);
const expectedCategories = [
  'Business Software', 'POS Devices', 'Computers & Hardware', 'Printers & Printing',
  'Accessories & Networking', 'Business Packages', 'Professional Services',
];
for (const name of expectedCategories) {
  check(`the catalogue serves the "${name}" category`, served.includes(name),
    `${served.length} served`);
}
check('the public surface carries a quotation call to action',
  /quotation|quote/i.test(body), 'quotation language present');
check('the public surface reaches a selection/cart action',
  /selection|add to|selected/i.test(body), 'selection language present');

/* ------------------------------------------------------------------------- */
/* 4. Accessibility of the rendered document                                  */
/* ------------------------------------------------------------------------- */
check('the rendered document keeps its language declaration',
  Boolean(doc.documentElement.getAttribute('lang')));
check('there is at most one main landmark',
  doc.querySelectorAll('main').length <= 1, String(doc.querySelectorAll('main').length));
check('no element uses a positive tabindex',
  ![...doc.querySelectorAll('[tabindex]')].some((el) => Number(el.getAttribute('tabindex')) > 0));

const imgs = [...doc.querySelectorAll('img')];
const noAlt = imgs.filter((i) => !i.hasAttribute('alt'));
check('every rendered image has an alt attribute', noAlt.length === 0,
  `${noAlt.length} of ${imgs.length} missing`);

const btns = [...doc.querySelectorAll('button')];
const nameless = btns.filter((b) => !(b.textContent || '').trim()
  && !b.getAttribute('aria-label') && !b.getAttribute('aria-labelledby') && !b.getAttribute('title'));
check('every rendered button has an accessible name', nameless.length === 0,
  `${nameless.length} of ${btns.length}`);

const controls = [...doc.querySelectorAll('input:not([type=hidden]), select, textarea')];
const unlabelled = controls.filter((el) => {
  if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
  if (el.id && doc.querySelector(`label[for="${el.id}"]`)) return false;
  if (el.closest('label')) return false;
  return true;
});
check('every rendered form control is labelled', unlabelled.length === 0,
  `${unlabelled.length} of ${controls.length}`);

const hrefs = [...doc.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
const emptyLinks = hrefs.filter((h) => !h || h === '#' || h === 'javascript:void(0)');
check('no link is a dead "#" or javascript: pseudo-link', emptyLinks.length === 0,
  `${emptyLinks.length} of ${hrefs.length}`);

const headings = [...doc.querySelectorAll('h1')];
check('the page has exactly one h1', headings.length === 1, `${headings.length} h1 element(s)`);

/* ------------------------------------------------------------------------- */
/* 5. Reduced motion must not remove content                                  */
/* ------------------------------------------------------------------------- */
// The harness runs with `prefers-reduced-motion: reduce` matching, so anything on screen
// now is what a motion-sensitive visitor sees. Assert the substance survives it.
check('content is reachable with reduced motion enabled', body.trim().length > 400,
  `${body.trim().length} characters of text`);
check('the reduced-motion render still shows the booklet offerings',
  bookletOfferings.filter((c) => body.includes(c)).length >= 5,
  `${bookletOfferings.filter((c) => body.includes(c)).length} of ${bookletOfferings.length}`);

/* ------------------------------------------------------------------------- */
/* 6. No animation that blocks reading                                        */
/* ------------------------------------------------------------------------- */
// A CSS rule that hides content until an animation completes is the classic failure.
// `opacity: 0` on a container that is not animation-scoped would leave text invisible.
// Sum every inline style block. A single non-greedy match caught a small scoped block
// and reported the whole stylesheet missing — the file inlines several.
const css = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n');
check('the stylesheet is present in the single file', css.length > 1000, `${css.length} chars`);
check('reduced motion is handled in CSS, not only in JS',
  /prefers-reduced-motion/.test(css), 'no CSS reduced-motion block');

console.log('');
skip('the two-column layout at 1024 px', 'jsdom has no layout engine; needs a real browser');
skip('tap-target physical size', 'jsdom has no layout engine; needs a real browser');
skip('computed colour contrast', 'jsdom does not resolve the cascade to final colours');
skip('focus ring visibility', 'jsdom does not paint focus outlines');

if (domErrors.length) {
  console.log(`\n  (${domErrors.length} jsdom error(s), first: ${domErrors[0]})`);
}

clearTimeout(watchdog);
console.log(`\nPHASE 11 PUBLIC AUDIT: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exitCode = 1;
}
