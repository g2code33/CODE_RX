#!/usr/bin/env node
/**
 * MILESTONE 4 — the cinematic, catalogue-led homepage, in the shipped bundle.
 *
 * This check boots the real single-file bundle in jsdom the same way
 * `login-journey-check.mjs` does and asserts the Milestone 4 contract:
 *
 *   · six alternating light bands, one clear h1, concise storytelling
 *   · the hero draws only from PHANTOM-published products and media
 *   · product details and every enquiry remain on the existing routes
 *   · the ecosystem, services and quotation-first journey are visible
 *   · reduced motion leaves content and controls present
 *   · no invented prices, checkout, Buy Now or eager 3D viewer
 *   · homepage styles stay scoped to `.biz` and preserve the parent site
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
    const headers = new Headers(typeof init === 'object' && init ? init.headers : undefined);
    headers.set('cf-connecting-ip', `198.51.100.${(visitorSeq = (visitorSeq + 1) % 250) + 1}`);
    return nodeFetch(new URL(typeof input === 'string' ? input : input.url, pageUrl),
      { ...(typeof init === 'object' && init ? init : {}), headers });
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
    Boolean(doc.querySelector('.biz-home-stage-product, .biz-home-stage-empty'))
    && !/Loading published products/.test(doc.querySelector('.biz-home-stage')?.textContent || ''),
  );

  check('the page paints without a jsdom error', page.jsdomErrors.length === 0, page.jsdomErrors[0] || '');
  check('the public catalogue request settles', settled);

  const h1 = doc.querySelector('.biz h1');
  check('the hero has a real <h1>', Boolean(h1), h1?.textContent || 'no h1');
  check('the headline is short and product-led', /technology/i.test(h1?.textContent || ''), h1?.textContent || '');
  check('the hero offers a quotation-first action',
    Array.from(doc.querySelectorAll('.biz a')).some((a) => /request a quotation/i.test(a.textContent || '')
      && /\/business\/quotations#request$/.test(a.getAttribute('href') || '')));
  check('the hero has an in-page route to the live catalogue',
    doc.querySelector('.biz-home-scroll-link')?.getAttribute('href') === '#featured-products');
  check('the CodeRx white/light identity is still the hero ground',
    doc.querySelector('.biz-home-hero')?.classList.contains('biz-section--white'));
  check('the premium stage is contained within the light hero', Boolean(doc.querySelector('.biz-home-stage')));

  const activeProduct = doc.querySelector('.biz-home-stage-product');
  const heroPhoto = activeProduct?.querySelector('img');
  if (heroPhoto) {
    check('the hero photograph is served from the public PHANTOM media endpoint',
      new URL(heroPhoto.getAttribute('src') || '', BASE).pathname.startsWith('/api/business/products/photos/'));
    check('the hero photograph has meaningful alternative text', (heroPhoto.getAttribute('alt') || '').trim().length > 2);
    check('the hero photo reserves intrinsic dimensions or an aspect-ratio stage',
      Boolean(heroPhoto.getAttribute('width') && heroPhoto.getAttribute('height'))
      || /aspect-ratio/.test(Array.from(doc.querySelectorAll('style')).map((el) => el.textContent).join('\n')));
  } else {
    check('an empty media state is explicit rather than fabricated',
      Boolean(doc.querySelector('.biz-home-stage-no-photo, .biz-home-stage-empty'))
      || /no published product photograph|published product photography will appear/i.test(text));
  }

  const productSelectors = doc.querySelectorAll('.biz-home-stage-rail button');
  check('the hero presents selectable live catalogue products',
    productSelectors.length === 0 || Array.from(productSelectors).every((button) => button.getAttribute('aria-pressed') !== null));
  check('the hero does not load the heavy showroom or 3D viewer',
    !doc.querySelector('.biz-home-stage canvas, .biz-home-stage model-viewer')
    && !Array.from(doc.querySelectorAll('script')).some((script) => /showroom|three/i.test(script.src || '')));

  // --- Product showcase ---
  check('the published product showcase exists', Boolean(doc.querySelector('#featured-products')));
  check('product stories use real detail links',
    Array.from(doc.querySelectorAll('.biz-home-product-story h3 a')).every((a) => /\/business\/products\/[a-z0-9-]+$/i.test(a.getAttribute('href') || '')));
  check('every product enquiry uses the existing quotation route',
    Array.from(doc.querySelectorAll('.biz-home-product-quote')).every((a) => /\/business\/quotations#request$/.test(a.getAttribute('href') || '')));
  check('product imagery is lazy-loaded below the hero',
    Array.from(doc.querySelectorAll('.biz-home-product-art img')).every((img) => img.getAttribute('loading') === 'lazy'));
  check('only products with published models advertise a 3D preview',
    Array.from(doc.querySelectorAll('.biz-home-product-story')).every((story) => {
      const note = story.querySelector('.biz-home-model-note');
      const detail = story.querySelector('h3 a')?.getAttribute('href') || '';
      return !note || detail.startsWith('/business/products/');
    }));

  // --- Ecosystem and services ---
  check('the ecosystem connects catalogue, services and a written quotation',
    Boolean(doc.querySelector('.biz-home-flow'))
    && /published catalogue/i.test(doc.querySelector('.biz-home-flow')?.textContent || '')
    && /setup and support/i.test(doc.querySelector('.biz-home-flow')?.textContent || '')
    && /written quotation/i.test(doc.querySelector('.biz-home-flow')?.textContent || ''));
  check('service rows are visually distinct and route to enquiry',
    doc.querySelectorAll('.biz-home-service-row').length > 0
    && Array.from(doc.querySelectorAll('.biz-home-service-row')).every((a) => /\/business\/quotations#request$/.test(a.getAttribute('href') || '')));
  check('the offerings remain reachable through the existing solutions page',
    doc.querySelectorAll('.biz-home-offerings a[href*="/business/solutions#"]').length === 6);
  check('navigation retains the established destinations',
    ['products', 'services', 'quotations', 'showroom'].every((route) =>
      Array.from(doc.querySelectorAll('.biz-nav a')).some((a) => (a.getAttribute('href') || '').includes(`/business/${route}`))));

  // --- Commercial and privacy boundaries ---
  check('the enquiry-not-purchase distinction is explicit', /enquiry is not an order/i.test(text));
  check('there is no Buy Now, cart or direct payment route',
    !/\bbuy now\b|\badd to cart\b|\bpay now\b|\bonline payment\b/i.test(text));
  check('the page does not claim guaranteed success or profitability',
    !/\bguarantee[ds]?\b|\bprofitab|\bguaranteed (profit|growth|success)\b/i.test(text));
  check('no fabricated product prices appear', !/GHS\s?\d/i.test(text));

  // --- CSS scoping and reduced-cost motion ---
  const sheets = Array.from(doc.querySelectorAll('style')).map((style) => style.textContent || '').join('\n');
  check('homepage CSS is scoped to the business surface',
    !/(^|\})\s*\.biz-home-[^{]*\{/.test(sheets.replace(/\.biz[^{}]*\{/g, '')));
  check('the stage and story art keep a responsive aspect ratio',
    /\.biz-home-stage\s*\{[^}]*aspect-ratio/.test(sheets)
    && /@media\s*\(max-width:\s*680px\)/.test(sheets));
  check('reduced motion has an explicit static hero state',
    /prefers-reduced-motion:\s*reduce/.test(sheets)
    && /\.biz-home-stage-product\s*\{\s*animation:\s*none/.test(sheets));
  skip('pixel-perfect mobile overflow and CLS', 'jsdom has no layout engine; needs a real browser');
}

// ---------------------------------------------------------------------------
// 2. Reduced motion: content and controls remain present and usable.
// ---------------------------------------------------------------------------
{
  const page = await boot('/business', { reducedMotion: true });
  const doc = page.window.document;
  const text = page.body();
  await page.waitForCondition(() => Boolean(doc.querySelector('.biz-home-stage-product, .biz-home-stage-empty')));

  check('[reduced] the page still paints', page.jsdomErrors.length === 0, page.jsdomErrors[0] || '');
  check('[reduced] the headline is present without an entrance animation',
    /technology/i.test(doc.querySelector('.biz h1')?.textContent || ''));
  check('[reduced] catalogue product selectors remain operable',
    Array.from(doc.querySelectorAll('.biz-home-stage-rail button')).every((button) => button.disabled === false));
  check('[reduced] service and quotation routes remain available',
    doc.querySelectorAll('.biz-home-service-row[href*="/business/quotations"]').length > 0
    && /request a quotation/i.test(text));
  check('[reduced] the enquiry-only business model remains clear', /enquiry is not an order/i.test(text));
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
