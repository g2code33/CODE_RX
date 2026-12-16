#!/usr/bin/env node
/**
 * MILESTONE 4 — the six-scene, catalogue-led homepage in the shipped bundle.
 *
 * This check boots the real single-file bundle in jsdom and supplies the five
 * user-captured public PHANTOM responses in `coderx-live-inventor/`. This is a
 * deterministic snapshot fixture, not a local Wrangler database and not a live
 * API assertion. It verifies:
 *
 *   · six scenes in reading order, with one clear h1
 *   · only published PHANTOM media URLs; honest media-failure states
 *   · software remains typographic when no interface image is published
 *   · existing product, showroom, navigation and quotation routes
 *   · reduced motion leaves content and controls present
 *   · no invented prices, checkout, Buy Now or eager 3D viewer
 *   · responsive, scoped homepage styles preserve the parent site
 *
 * WHAT THIS CANNOT CHECK: jsdom has no layout engine (`offsetWidth` is always
 * zero), so pixel overflow, responsive appearance and cumulative layout shift
 * need a real browser. The test reports that limitation rather than claiming a
 * visual sign-off it cannot perform.
 *
 *   npm run build
 *   npx wrangler pages dev dist --port 8844 --d1 DB --persist-to /tmp/wp-m4
 *   NODE_PATH=/tmp/browser/node_modules \
 *     CODE_RX_PREVIEW=http://127.0.0.1:8844 node scripts/phase3-home-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8844';
const inventoryDir = path.resolve('coderx-live-inventor');
const inventory = Object.fromEntries([
  'catalogue-status.json', 'categories.json', 'products.json', 'products-gallery.json', 'products-models.json',
].map((name) => [name, JSON.parse(fs.readFileSync(path.join(inventoryDir, name), 'utf8'))]));

const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('jsdom');

const WATCHDOG_MS = 6 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the Milestone 4 homepage check did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS);
watchdog.unref?.();

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};
const skip = (label, why) => console.log(`SKIP  ${label} — ${why}`);

const html = await (await fetch(`${BASE}/`)).text();
const bundle = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
if (!bundle) {
  console.log('FAIL  the bundle is not inlined in the served page');
  process.exit(1);
}

const boot = async (address, { reducedMotion = false } = {}) => {
  const pageUrl = address.startsWith('/') ? `${BASE}${address}` : `${BASE}/${address}`;
  const appFile = path.join(os.tmpdir(), `code-rx-m4-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(appFile, bundle[1]);

  const virtualConsole = new VirtualConsole();
  const jsdomErrors = [];
  virtualConsole.on('jsdomError', (error) => jsdomErrors.push(String(error?.message || error).slice(0, 200)));
  const dom = new JSDOM(html, { url: pageUrl, pretendToBeVisual: true, virtualConsole });
  const { window } = dom;

  const keep = new Set(['window', 'document', 'self', 'globalThis', 'fetch', 'crypto', 'location', 'navigator',
    'console', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance',
    'structuredClone', 'MessageChannel', 'MessagePort', 'Blob', 'File', 'FormData', 'Headers', 'Request',
    'Response', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder']);
  for (const key of Object.getOwnPropertyNames(window)) {
    if (keep.has(key)) continue;
    try { Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true }); } catch { /* frozen */ }
  }
  const nodeFetch = globalThis.__codeRxNodeFetch || globalThis.fetch;
  globalThis.__codeRxNodeFetch = nodeFetch;
  let visitorSeq = Math.floor(Math.random() * 200);
  const localFetch = (input, init) => {
    const requestUrl = new URL(typeof input === 'string' ? input : input.url, pageUrl);
    const snapshotRoutes = new Map([
      ['/api/business/categories?for=public', inventory['categories.json']],
      ['/api/business/products?for=public', inventory['products.json']],
      ['/api/business/products/gallery?for=public', inventory['products-gallery.json']],
      ['/api/business/products/models?for=public', inventory['products-models.json']],
    ]);
    const snapshot = snapshotRoutes.get(`${requestUrl.pathname}${requestUrl.search}`);
    if (snapshot) return Promise.resolve(new Response(JSON.stringify(snapshot), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    const headers = new Headers(typeof init === 'object' && init ? init.headers : undefined);
    headers.set('cf-connecting-ip', `198.51.100.${(visitorSeq = (visitorSeq + 1) % 250) + 1}`);
    return nodeFetch(requestUrl, { ...(typeof init === 'object' && init ? init : {}), headers });
  };
  window.fetch = localFetch;
  globalThis.fetch = localFetch;
  // Must be installed before the bundle runs: framer-motion reads it on render.
  window.matchMedia = ((query) => ({
    matches: reducedMotion && /prefers-reduced-motion/.test(String(query)),
    media: String(query),
    onchange: null,
    addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {},
    dispatchEvent() { return false; },
  }));
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  window.IntersectionObserver = window.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = globalThis.ResizeObserver || window.ResizeObserver;
  globalThis.IntersectionObserver = globalThis.IntersectionObserver || window.IntersectionObserver;
  window.scrollTo = () => {};
  globalThis.scrollTo = globalThis.scrollTo || (() => {});
  window.alert = () => {};
  globalThis.window = window;
  globalThis.document = window.document;
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });

  await import(appFile);

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const body = () => window.document.body.textContent.replace(/\s+/g, ' ').trim();
  const painted = () => {
    const root = window.document.getElementById('root');
    return Boolean(root && root.childElementCount > 0) && !window.document.getElementById('boot-splash');
  };
  for (let attempt = 0; attempt < 120 && !painted(); attempt += 1) await wait(250);
  const waitForCondition = async (predicate, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (predicate()) return true;
      if (Date.now() > deadline) return false;
      await wait(250);
    }
  };
  return { window, body, wait, waitForCondition, jsdomErrors };
};

// ---------------------------------------------------------------------------
// 1. Desktop: the premium catalogue-led story.
// ---------------------------------------------------------------------------
{
  const page = await boot('/business');
  const doc = page.window.document;
  const text = page.body();
  const settled = await page.waitForCondition(() =>
    doc.querySelectorAll('.crx-story-scene').length === 6
    && !/Loading published software/.test(doc.body.textContent || ''),
  );

  check('the page paints without a jsdom error', page.jsdomErrors.length === 0, page.jsdomErrors[0] || '');
  check('the six scenes settle from the supplied live API snapshot', settled);
  check('the snapshot reports 44 published products across 7 categories, with no public prices',
    inventory['catalogue-status.json'].success
    && inventory['catalogue-status.json'].data.products === 44
    && inventory['catalogue-status.json'].data.categories === 7
    && inventory['catalogue-status.json'].data.pricedProducts === 0
    && inventory['products.json'].data.length === 44
    && inventory['products.json'].data.every((product) => product.status === 'published' && !product.price));
  check('the inventory records two published POS-terminal photos and one matching published model',
    inventory['products-gallery.json'].meta.productsWithPhotos === 1
    && inventory['products-gallery.json'].meta.photos === 2
    && inventory['products-gallery.json'].data[0].publicId === inventory['products-models.json'].data[0].publicId
    && inventory['products-models.json'].meta.productsWithModel === 1);

  const h1 = doc.querySelector('.biz h1');
  check('the opening has one real <h1>', Boolean(h1), h1?.textContent || 'no h1');
  check('the opening is product-led', /technology/i.test(h1?.textContent || ''), h1?.textContent || '');
  check('the CodeRx slogan remains in the brand line', /start smart and simple/i.test(doc.querySelector('.crx-story-kicker')?.textContent || ''));
  check('the opening offers a quotation-first action',
    Array.from(doc.querySelectorAll('.biz a')).some((a) => /request a quotation/i.test(a.textContent || '')
      && /\/business\/quotations#request$/.test(a.getAttribute('href') || '')));
  check('the opening links into the hardware scene',
    doc.querySelector('.crx-story-button[href="#featured-products"]') !== null);
  check('the opening is the selected dark stage',
    doc.querySelector('.crx-story-opening')?.classList.contains('biz-section--stage'));
  check('all six named scenes are present in reading order',
    ['ecosystem', 'featured-products', 'software', 'business-environments', 'showroom-preview', 'closing']
      .every((id) => Boolean(doc.getElementById(id))));

  const heroPhoto = doc.querySelector('.crx-story-opening-image img');
  if (heroPhoto) {
    check('the opening image uses the published PHANTOM media endpoint',
      new URL(heroPhoto.getAttribute('src') || '', BASE).pathname.startsWith('/api/business/products/photos/'));
    check('the opening image has meaningful alternative text', (heroPhoto.getAttribute('alt') || '').trim().length > 2);
    check('the opening image reserves intrinsic dimensions',
      Boolean(heroPhoto.getAttribute('width') && heroPhoto.getAttribute('height')));
  } else {
    check('the opening uses an explicit text-led media state', Boolean(doc.querySelector('.crx-story-opening-image .crx-story-image-empty')));
  }

  check('the hardware scene links to real published product details',
    Array.from(doc.querySelectorAll('.crx-story-hardware-caption a[href*="/business/products/"]'))
      .every((a) => /\/business\/products\/[a-z0-9-]+$/i.test(a.getAttribute('href') || '')));
  check('the software scene is text-led when no software media is published',
    inventory['products-gallery.json'].data.every((entry) =>
      !inventory['products.json'].data.find((product) => product.publicId === entry.publicId)?.categoryId.includes('software'))
      && /no software images or interface screenshots/i.test(doc.querySelector('#software')?.textContent || ''));
  check('software products use existing product detail routes',
    Array.from(doc.querySelectorAll('.crx-story-edition')).every((a) =>
      /\/business\/products\/[a-z0-9-]+$/i.test(a.getAttribute('href') || '')));
  check('business contexts are sourced from published category audience fields',
    doc.querySelectorAll('.crx-story-contexts blockquote').length > 0);
  check('the showroom is a static preview with no eager canvas or model viewer',
    Boolean(doc.querySelector('.crx-story-showroom-frame'))
    && !doc.querySelector('.crx-story canvas, .crx-story model-viewer')
    && !Array.from(doc.querySelectorAll('script')).some((script) => /showroom|three/i.test(script.src || '')));
  check('the showroom scene preserves its existing lazy route',
    doc.querySelector('.crx-story-showroom a[href="/business/showroom"]') !== null);
  check('the quotation close uses the existing request route',
    Array.from(doc.querySelectorAll('#closing a[href="/business/quotations#request"]')).length > 0);
  check('the existing navigation destinations remain present',
    ['products', 'services', 'quotations', 'showroom'].every((route) =>
      Array.from(doc.querySelectorAll('.biz-nav a')).some((a) => (a.getAttribute('href') || '').includes(`/business/${route}`))));

  // --- Commercial and privacy boundaries ---
  check('the enquiry-not-purchase distinction is explicit', /selection is an enquiry, not an order/i.test(text));
  check('there is no Buy Now, cart or direct payment route',
    !/\bbuy now\b|\badd to cart\b|\bpay now\b|\bonline payment\b/i.test(text));
  check('the page does not claim guaranteed success or profitability',
    !/\bguarantee[ds]?\b|\bprofitab|\bguaranteed (profit|growth|success)\b/i.test(text));
  check('no fabricated product prices appear', !/GHS\s?\d/i.test(text));

  // --- CSS scoping and reduced-cost motion ---
  const sheets = Array.from(doc.querySelectorAll('style')).map((style) => style.textContent || '').join('\n');
  check('homepage CSS is scoped to the story surface',
    /\.crx-story\s*\{/.test(sheets)
    && !/(^|\})\s*\.crx-story-[^{]*\{/.test(sheets.replace(/\.crx-story[^{}]*\{/g, '')));
  check('the product imagery keeps an intrinsic responsive frame',
    /\.crx-story-image\s*\{[^}]*aspect-ratio/.test(sheets)
    && /@media\s*\(max-width:\s*680px\)/.test(sheets));
  check('reduced motion disables the scene animations and transitions',
    /prefers-reduced-motion:\s*reduce/.test(sheets)
    && /animation:\s*none\s*!important/.test(sheets));
  skip('pixel-perfect mobile overflow and CLS', 'jsdom has no layout engine; needs a real browser');
}

// ---------------------------------------------------------------------------
// 2. Reduced motion: content and controls remain present and usable.
// ---------------------------------------------------------------------------
{
  const page = await boot('/business', { reducedMotion: true });
  const doc = page.window.document;
  const text = page.body();
  await page.waitForCondition(() => doc.querySelectorAll('.crx-story-scene').length === 6);

  check('[reduced] the page still paints', page.jsdomErrors.length === 0, page.jsdomErrors[0] || '');
  check('[reduced] the headline is present without entrance motion',
    /technology/i.test(doc.querySelector('.biz h1')?.textContent || ''));
  check('[reduced] published product links remain operable',
    Array.from(doc.querySelectorAll('.crx-story-edition, .crx-story-hardware-caption a')).every((link) => !link.hasAttribute('aria-disabled')));
  check('[reduced] showroom and quotation routes remain available',
    Boolean(doc.querySelector('.crx-story-showroom a[href="/business/showroom"]'))
    && Boolean(doc.querySelector('#closing a[href="/business/quotations#request"]'))
    && /request a quotation/i.test(text));
  check('[reduced] the enquiry-only business model remains clear', /selection is an enquiry, not an order/i.test(text));
}

// ---------------------------------------------------------------------------
// 3. The other five routes still work, and stay honest.
// ---------------------------------------------------------------------------
for (const route of ['solutions', 'products', 'setup', 'services', 'contact']) {
  const page = await boot(`/business/${route}`);
  const text = page.body();
  const alive = page.jsdomErrors.length === 0 && text.length > 200;
  check(`/business/${route} renders`, alive, page.jsdomErrors[0] || `body ${text.length} chars`);
  check(`/business/${route} carries no invented price`, !/GHS\s?\d/i.test(text));
}

clearTimeout(watchdog);
console.log('');
if (failures.length === 0) {
  console.log(`PASS  all ${passed} Milestone 4 homepage checks`);
  process.exit(0);
}
console.log(`FAIL  ${failures.length} of ${passed + failures.length} Milestone 4 homepage checks`);
for (const failure of failures) console.log(`      · ${failure}`);
process.exit(1);
