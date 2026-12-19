#!/usr/bin/env node
/**
 * PHASE 4 — the catalogue, in the shipped bundle, against a live API.
 *
 * Boots the real single-file bundle in jsdom (same harness as
 * `login-journey-check.mjs`) and drives the catalogue the way a customer does:
 * open it, read a category, search, filter, sort, clear, open a product, read
 * its specifications panel, read its compatibility answers.
 *
 * It also asserts the things the phase is *accountable* for, which are mostly
 * prohibitions:
 *
 *   · no price is ever rendered for an unconfirmed product
 *   · no specification is ever invented
 *   · no compatibility state is inferred from a category
 *   · "Add to selection" is a working control as of Phase 5, and adding is not
 *     adding to a cart: no price is created, no order is placed
 *   · the empty states are honest (unreachable ≠ empty)
 *   · no unbounded media fetch on the catalogue page
 *
 * WHAT THIS CANNOT DO, stated in its own output: jsdom has no layout engine, so
 * responsive layout at 390 px and horizontal overflow cannot be measured here.
 * They are printed as SKIP with that reason rather than passing silently.
 *
 *   npm run build
 *   npx wrangler pages dev dist --port 8844 --d1 DB --persist-to /tmp/wp-p4
 *   NODE_PATH=/tmp/browser/node_modules \
 *     CODE_RX_PREVIEW=http://127.0.0.1:8844 node scripts/business-catalogue-check.mjs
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
  console.log(`FAIL  the catalogue check did not finish within ${WATCHDOG_MS / 60000} minutes`);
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
const bundleMatch = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
if (!bundleMatch) { console.log('FAIL  the bundle is not inlined'); process.exit(1); }

const boot = async (address) => {
  const pageUrl = `${BASE}${address}`;
  const appFile = path.join(os.tmpdir(), `code-rx-cat-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(appFile, bundleMatch[1]);

  const virtualConsole = new VirtualConsole();
  const jsdomErrors = [];
  virtualConsole.on('jsdomError', (error) => jsdomErrors.push(String(error?.message || error).slice(0, 300)));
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
  let seq = Math.floor(Math.random() * 200);
  const localFetch = (input, init) => {
    const headers = new Headers(typeof init === 'object' && init ? init.headers : undefined);
    headers.set('cf-connecting-ip', `198.51.100.${(seq = (seq + 1) % 250) + 1}`);
    const target = typeof input === 'string' ? input : input.url;
    // Relative API paths must reach the preview server, not a file URL.
    const resolved = target.startsWith('/') ? new URL(target, BASE) : new URL(target, pageUrl);
    return nodeFetch(resolved, { ...(typeof init === 'object' && init ? init : {}), headers });
  };
  window.fetch = localFetch;
  globalThis.fetch = localFetch;
  window.matchMedia = ((query) => ({
    matches: /prefers-reduced-motion/.test(String(query)),
    media: String(query), onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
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

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const body = () => window.document.body.textContent.replace(/\s+/g, ' ').trim();
  const painted = () => {
    const root = window.document.getElementById('root');
    return Boolean(root && root.childElementCount > 0) && !window.document.getElementById('boot-splash');
  };
  for (let i = 0; i < 120 && !painted(); i += 1) await wait(250);
  const waitFor = async (predicate, timeoutMs = 25_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (predicate()) return true;
      if (Date.now() > deadline) return false;
      await wait(200);
    }
  };
  const click = (element) => element?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const type = (input, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { window, body, wait, waitFor, click, type, jsdomErrors };
};

// ===========================================================================
// 1. The API contract, directly.
// ===========================================================================
{
  const status = await (await fetch(`${BASE}/api/business/catalogue/status`)).json();
  check('the catalogue reports itself available', status.data?.available === true);
  check('all seven categories are published', status.data?.categories === 7, String(status.data?.categories));
  check('the seeded catalogue has 45 products', status.data?.products === 45, String(status.data?.products));

  // The central claim of the phase: nothing is priced without confirmation.
  check('no product has a confirmed public price', status.data?.pricedProducts === 0, String(status.data?.pricedProducts));
  check('no product has a verified specification', status.data?.specifiedProducts === 0, String(status.data?.specifiedProducts));

  const list = await (await fetch(`${BASE}/api/business/products`)).json();
  check('the list returns every product', list.data?.length === 45, String(list.data?.length));
  check('not one product carries a price field', list.data.every((p) => !('price' in p)));
  check('…nor a raw price column', list.data.every((p) => !('price_minor' in p) && !('priceMinor' in p)));
  check('the meta counts priced products as zero', list.meta?.priced === 0);
  const firstPage = await (await fetch(`${BASE}/api/business/products?for=public&limit=5&offset=0`)).json();
  const secondPage = await (await fetch(`${BASE}/api/business/products?for=public&limit=5&offset=5`)).json();
  check('the public product endpoint honors bounded page size', firstPage.data?.length === 5);
  check('offset pagination returns subsequent published products without duplication',
    secondPage.data?.length === 5
    && firstPage.data.every((product) => !secondPage.data.some((next) => next.publicId === product.publicId)));
  check('each page remains restricted to published products',
    [...firstPage.data, ...secondPage.data].every((product) => product.status === 'published'));
  check('every product has a specification object, empty', list.data.every((p) => p.specs && Object.keys(p.specs).length === 0));
  check('every product states where it came from', list.data.every((p) => typeof p.sourceReference === 'string' && p.sourceReference.length > 0));

  // Internal data must never surface.
  const rawJson = JSON.stringify(list);
  check('no supplier cost reaches the public response', !/supplier_?cost/i.test(rawJson));
  check('no staff identity reaches the public response', !/@example\.com/i.test(rawJson) && !/created_by|price_confirmed_by/.test(rawJson));

  // A draft product is a 404.
  const missing = await fetch(`${BASE}/api/business/products/not-a-real-product`);
  check('an unknown product is a 404', missing.status === 404, String(missing.status));
  const injection = await fetch(`${BASE}/api/business/products/${encodeURIComponent("'; DROP TABLE business_products--")}`);
  check('an injection-shaped id is a 404', injection.status === 404, String(injection.status));
  const stillThere = await (await fetch(`${BASE}/api/business/catalogue/status`)).json();
  check('…and the table is intact afterwards', stillThere.data?.products === 45, String(stillThere.data?.products));
}

// ===========================================================================
// 2. Categories carry the expanded experience.
// ===========================================================================
{
  const categories = await (await fetch(`${BASE}/api/business/categories`)).json();
  check('every category explains what it covers', categories.data.every((c) => Array.isArray(c.covers) && c.covers.length > 0));
  check('every category says who may need it', categories.data.every((c) => Array.isArray(c.audience) && c.audience.length > 0));
  check('every category lists buying considerations', categories.data.every((c) => Array.isArray(c.considerations) && c.considerations.length > 0));
  check('every category has a real introduction', categories.data.every((c) => typeof c.intro === 'string' && c.intro.length > 60));
  check('the booklet\'s six offering categories are all present',
    ['software', 'pos', 'computers', 'printers', 'networking'].every((id) => categories.data.some((c) => c.id === id)));
  check('packages and services are categories too',
    categories.data.some((c) => c.id === 'packages') && categories.data.some((c) => c.id === 'services'));
}

// ===========================================================================
// 3. The catalogue page.
// ===========================================================================
{
  const page = await boot('/business/products');
  const doc = page.window.document;

  const loaded = await page.waitFor(() => doc.querySelectorAll('.biz-products-bar').length > 0 || /could not be loaded/i.test(page.body()));
  check('the Products page renders', loaded, page.jsdomErrors[0] || 'no products bar');
  check('it did not render as an error state', !/could not be loaded/i.test(page.body()));

  // Product categories are filters only; the old "What we supply" card wall is removed.
  const catCards = doc.querySelectorAll('[id^="cat-"]');
  check('category landing cards are removed from the Products page', catCards.length === 0, `${catCards.length}`);
  check('the retired "What we supply" section is absent', !/what we supply/i.test(page.body()));

  // The product grid.
  const cards = doc.querySelectorAll('#browse li');
  check('products are listed', cards.length >= 40, `${cards.length} cards`);

  // --- prices -----------------------------------------------------------
  const text = page.body();
  check('no GHS amount is rendered anywhere on the catalogue', !/GHS\s?[\d,]+\.\d{2}/.test(text));
  check('the cards say "Price on request"', /price on request/i.test(text));
  check('product cards keep to the requested concise fields', !/specs pending|3d preview|no 3d model/i.test(text));

  // --- filters that must not exist -------------------------------------
  check('no price filter is offered', !/filter[^.]*by price/i.test(text));
  check('the page explains that filters appear when PHANTOM publishes confirmed values',
    /price and specification filters appear when phantom publishes confirmed values/i.test(text));

  // --- "Add to selection" is offered on cards, as Phase 5 requires --------
  //
  // It must be a selection control and nothing more: no cart language, no
  // checkout, no price invented by adding.
  check('cards offer "Add to selection"', /add to selection/i.test(text));
  check('the catalogue never calls it a cart or a checkout',
    !/\bcart\b|checkout|basket/i.test(text));

  // --- search -----------------------------------------------------------
  const searchInput = doc.querySelector('.biz-search-input');
  check('there is a search field', Boolean(searchInput));
  page.type(searchInput, 'printer');
  const searched = await page.waitFor(() => {
    const count = doc.querySelectorAll('#browse li').length;
    return count > 0 && count < 45;
  });
  check('searching narrows the list', searched, `${doc.querySelectorAll('#browse li').length} results`);
  const searchText = page.body();
  check('the results are about what was searched',
    /printer/i.test(searchText));

  // --- empty state -------------------------------------------------------
  page.type(searchInput, 'zzzzzzzz-no-such-product');
  const emptied = await page.waitFor(() => /nothing matches that yet/i.test(page.body()));
  check('an empty search shows a stated empty state, not a blank page', emptied);
  check('the empty state offers a way out', /clear filters/i.test(page.body()));
  check('the empty state is not a lie about the catalogue',
    !/the catalogue is being prepared/i.test(page.body()));

  // --- clear ------------------------------------------------------------
  const clear = Array.from(doc.querySelectorAll('button')).find((b) => /clear filters|clear all filters/i.test(b.textContent || ''));
  check('there is a clear-filters control', Boolean(clear));
  page.click(clear);
  const cleared = await page.waitFor(() => doc.querySelectorAll('#browse li').length >= 40);
  check('clearing restores the full list', cleared, `${doc.querySelectorAll('#browse li').length}`);

  // --- category filter ---------------------------------------------------
  const posChip = Array.from(doc.querySelectorAll('.biz-chip-btn')).find((b) => /^POS Devices$/i.test((b.textContent || '').trim()));
  check('a category filter chip exists', Boolean(posChip));
  page.click(posChip);
  const filtered = await page.waitFor(() => doc.querySelectorAll('#browse li').length === 6);
  check('filtering to POS Devices yields exactly its six products', filtered, `${doc.querySelectorAll('#browse li').length}`);
  check('the filter chip reports its pressed state', posChip?.getAttribute('aria-pressed') === 'true');

  // --- sorting ------------------------------------------------------------
  const sortSelect = doc.querySelector('.biz-sort-select');
  check('a sort control exists', Boolean(sortSelect));
  check('sorting offers only honest orders',
    Array.from(sortSelect?.options || []).every((option) => !/price/i.test(option.textContent || '')));

  skip('layout at 390 px', 'jsdom has no layout engine; needs a real browser');
  skip('horizontal overflow', 'jsdom has no layout engine; needs a real browser');
}

// ===========================================================================
// 4. A product detail page.
// ===========================================================================
{
  const page = await boot('/business/products/biz-pos-terminal');
  const doc = page.window.document;

  const loaded = await page.waitFor(() => /Touch POS Terminal/i.test(page.body()));
  check('the detail page names the product', loaded, page.jsdomErrors[0] || '');
  check('it has exactly one h1', doc.querySelectorAll('.biz h1').length === 1, `${doc.querySelectorAll('.biz h1').length}`);

  const text = page.body();
  check('the product explains what it is', /centre of a POS setup|till itself/i.test(text));
  check('price is shown as "on request", never a number',
    /price on request/i.test(text) && !/GHS\s?[\d,]+/.test(text));
  check('the gallery states when no photograph is published', /no published photograph/i.test(text));
  check('specifications are explicitly not confirmed', /no specifications are confirmed/i.test(text));
  check('the specs panel says what it will not guess at',
    /processor, memory, storage, connectivity/i.test(text));
  check('the specs panel offers the next action', /ask us for the specification/i.test(text));

  // "Add to selection" is live, and says what selecting does — and does not do.
  const addButton = Array.from(doc.querySelectorAll('button')).find((b) => /add to selection/i.test(b.textContent || ''));
  check('"Add to selection" is present', Boolean(addButton));
  check('…and is enabled', Boolean(addButton) && addButton.disabled !== true);
  check('…and is labelled for the item it adds',
    /add .+ to your selection/i.test(addButton?.getAttribute('aria-label') || ''));
  check('the page states that selecting orders nothing and pays for nothing',
    /nothing is ordered/i.test(text) && /no payment step/i.test(text));

  // Compatibility comes from the server, with a basis.
  const compatLoaded = await page.waitFor(() => /compatibility/i.test(page.body()) && doc.querySelectorAll('.biz-compat').length > 0, 30_000);
  check('compatibility answers are rendered', compatLoaded, `${doc.querySelectorAll('.biz-compat').length} entries`);
  check('the page says compatibility is not inferred from category',
    /not inferred from what category/i.test(text));
  const stateClasses = Array.from(doc.querySelectorAll('.biz-compat')).map((el) =>
    Array.from(el.classList).find((c) => c.startsWith('biz-compat--')));
  check('every compatibility answer carries a state class',
    stateClasses.length > 0 && stateClasses.every(Boolean), stateClasses.join(' '));
  check('no compatibility answer is presented as "incompatible"',
    !/incompatible/i.test(text));

  check('related products are offered', /from the same category/i.test(text));
  check('services are related to the product', /services that go with it/i.test(text));
  check('there is a route back to Products', /Products/i.test(text));

  skip('drag-to-rotate sequence', 'no image sequence asset exists; the static gallery is the shipped state');
}

// ===========================================================================
// 5. Unknown product, and the empty/absent distinction.
// ===========================================================================
{
  const page = await boot('/business/products/this-does-not-exist');
  const handled = await page.waitFor(() => /not available|could not be loaded/i.test(page.body()));
  check('an unknown product renders a stated page, not a crash', handled);
  check('the unknown-product page is not a blank screen', page.body().length > 200);
  check('it offers the way back', /back to products/i.test(page.body()));
  check('it does not claim the whole product range is broken',
    !/products are being prepared/i.test(page.body()));
  check('no unhandled error escaped into the page', page.jsdomErrors.length === 0, page.jsdomErrors[0] || '');
}

// ===========================================================================
// 6. The rest of the division is unaffected.
// ===========================================================================
for (const route of ['', '/solutions', '/businesses', '/services', '/about', '/contact']) {
  const page = await boot(`/business${route}`);
  const alive = page.jsdomErrors.length === 0 && page.body().length > 300;
  check(`/business${route || '/'} still renders`, alive, page.jsdomErrors[0] || `${page.body().length} chars`);
}

// ===========================================================================
// 7. The homepage uses only published media and defers non-hero imagery.
// ===========================================================================
{
  const page = await boot('/business');
  const doc = page.window.document;
  const heroImages = doc.querySelectorAll('.biz-home-stage img');
  const otherImages = doc.querySelectorAll('.biz-home-product-art img');
  check('the hero uses at most one current catalogue photograph', heroImages.length <= 1, `${heroImages.length} hero images`);
  check('the hero photograph comes from the public PHANTOM endpoint',
    Array.from(heroImages).every((img) =>
      new URL(img.getAttribute('src') || '', BASE).pathname.startsWith('/api/business/products/photos/')));
  check('the visible hero photograph is loaded eagerly',
    Array.from(heroImages).every((img) => img.getAttribute('loading') === 'eager'));
  check('other product photographs are lazy-loaded',
    Array.from(otherImages).every((img) => img.getAttribute('loading') === 'lazy'));
  const preloads = doc.querySelectorAll('link[rel="preload"][as="image"]');
  check('the homepage adds no speculative image preloads', preloads.length === 0, `${preloads.length} images`);
  check('the homepage does not initialize a 3D viewer',
    !doc.querySelector('.biz-home-stage canvas, .biz-home-product-grid canvas, model-viewer'));
}

clearTimeout(watchdog);
console.log('');
if (failures.length === 0) {
  console.log(`PASS  all ${passed} Phase 4 catalogue checks`);
  process.exit(0);
}
console.log(`FAIL  ${failures.length} of ${passed + failures.length} Phase 4 catalogue checks`);
for (const failure of failures) console.log(`      · ${failure}`);
process.exit(1);
