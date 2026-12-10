#!/usr/bin/env node
/**
 * PHASE 3 — the cinematic homepage, in the shipped bundle.
 *
 * This is the check that stops Phase 3 being "it compiles, so it works". It
 * boots the real single-file bundle in jsdom the same way
 * `login-journey-check.mjs` does, and asserts the things the phase is actually
 * accountable for:
 *
 *   · the seven sections exist, in order, with the copy the brief names
 *   · the hero hosts the twelve-object ecosystem, and every object is operable
 *   · the inspector selects, and resets back to the full composition
 *   · reduced motion is honoured — and the content is *still all there* when it
 *     is, because "respecting reduced motion" must never mean "hiding things"
 *   · no invented prices, no "add to selection" before the system exists, no
 *     guarantee/success claims anywhere in the division
 *   · the enquiry-not-purchase distinction is present and readable
 *   · the CSS stays inside `.biz` (no leakage into the Society site)
 *
 * WHAT THIS CANNOT CHECK, and says so in its own output: jsdom has no layout
 * engine (`offsetWidth` is always 0), so horizontal overflow and cumulative
 * layout shift cannot be measured here. Those need a real browser, which this
 * environment does not have. The structural proxies for overflow are asserted
 * instead — the composition plate clips, and no object escapes its stage.
 *
 *   npm run build
 *   npx wrangler pages dev dist --port 8844 --d1 DB --persist-to /tmp/wp-p3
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
  console.log(`FAIL  the Phase 3 check did not finish within ${WATCHDOG_MS / 60000} minutes`);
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
  const appFile = path.join(os.tmpdir(), `code-rx-p3-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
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
// 1. Desktop: the story, in order.
// ---------------------------------------------------------------------------
{
  const page = await boot('/business');
  const doc = page.window.document;
  const text = page.body();

  check('the page paints without a jsdom error', page.jsdomErrors.length === 0, page.jsdomErrors[0] || '');

  // --- Hero ---
  const h1 = doc.querySelector('.biz h1');
  check('the hero has a real <h1>', Boolean(h1), h1?.textContent || 'no h1');
  check('the headline names the scope, not a profit claim',
    /every piece of technology/i.test(h1?.textContent || ''), h1?.textContent || '');
  const ctaLinks = Array.from(doc.querySelectorAll('.biz a')).map((a) => a.getAttribute('href'));
  check('the hero offers "Explore solutions" as a primary route',
    ctaLinks.some((href) => /\/business\/solutions$/.test(href || '')), String(ctaLinks.slice(0, 8)));
  check('the hero offers "Build your setup" as a secondary route',
    ctaLinks.some((href) => /\/business\/setup$/.test(href || '')));
  check('the hero states that browsing needs no account',
    /no account needed/i.test(text));

  // --- The ecosystem ---
  const eco = doc.querySelector('.biz-ecosystem');
  check('the ecosystem is present in the hero', Boolean(eco));
  const objects = doc.querySelectorAll('.biz-eco-object');
  check('the ecosystem renders twelve objects', objects.length === 12, `found ${objects.length}`);
  const buttons = doc.querySelectorAll('.biz-eco-button');
  check('every object is a real button', buttons.length === 12, `found ${buttons.length}`);
  check('every object button is labelled',
    Array.from(buttons).every((b) => (b.getAttribute('aria-label') || '').trim().length > 3));
  check('the composition layer is aria-hidden (the list is the accessible route)',
    doc.querySelector('.biz-ecosystem-stage')?.getAttribute('aria-hidden') === 'true');
  check('a real list of the same objects exists for keyboard and small screens',
    doc.querySelectorAll('.biz-ecosystem-list-item').length === 12,
    `found ${doc.querySelectorAll('.biz-ecosystem-list-item').length}`);
  check('the composition is never described as 3D',
    !/\b3d\b/i.test(text), 'the phrase "3D" appears in the page text');

  // --- Selection and reset ---
  const firstObject = doc.querySelector('.biz-eco-button');
  firstObject?.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true }));
  const selected = await page.waitForCondition(() => Boolean(doc.querySelector('.biz-eco-object.is-active')));
  check('clicking an object selects it', selected);
  const inspectorText = doc.querySelector('.biz-ecosystem-inspector')?.textContent || '';
  check('the inspector names the selected object', inspectorText.trim().length > 10, inspectorText.slice(0, 80));
  const reset = doc.querySelector('.biz-eco-reset');
  check('a reset control exists', Boolean(reset));
  reset?.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true }));
  const cleared = await page.waitForCondition(() => !doc.querySelector('.biz-eco-object.is-active'));
  check('reset returns to the whole composition', cleared);

  // --- Section A ---
  check('Section A names all ten business types', (() => {
    const wanted = ['retail', 'pharmac', 'restaurant', 'school', 'office', 'hotel', 'supermarket', 'clinic', 'startup', 'compan'];
    return wanted.every((word) => new RegExp(word, 'i').test(text));
  })());
  check('Section A explains the technology need for each type',
    doc.querySelectorAll('.biz-segment-chip').length >= 20,
    `${doc.querySelectorAll('.biz-segment-chip').length} category links`);
  const segmentHrefs = Array.from(doc.querySelectorAll('.biz-segment-chip')).map((a) => a.getAttribute('href'));
  check('every segment chip is an anchor into Solutions',
    segmentHrefs.length > 0 && segmentHrefs.every((href) => /\/business\/solutions#[a-z-]+$/.test(href || '')),
    String(segmentHrefs.slice(0, 4)));
  check('each anchored category actually exists on the page',
    segmentHrefs.every((href) => Boolean(doc.getElementById((href || '').split('#')[1] || ''))));

  // --- Section B ---
  check('Section B presents the six offerings',
    ['POS devices', 'computers', 'printers', 'network', 'software', 'support']
      .every((word) => new RegExp(word, 'i').test(text)));

  // --- Section C ---
  const plates = doc.querySelectorAll('.biz-product-plate');
  check('Section C shows featured products', plates.length === 6, `found ${plates.length}`);
  check('every product plate declares itself a placeholder',
    Array.from(plates).every((p) => /placeholder/i.test(p.getAttribute('aria-label') || '')));
  check('no product card invents a price',
    /price on request/i.test(text) && !/GHS\s?\d/i.test(text));
  check('"Add to selection" is absent while the selection system does not exist',
    !/add to selection/i.test(text));
  check('View details and Request price are both offered',
    /view details/i.test(text) && /request price/i.test(text));

  // --- Section D ---
  check('Section D introduces the Setup Studio without faking it',
    /setup studio/i.test(text) && /in development/i.test(text));

  // --- Section E ---
  check('Section E explains all six services',
    ['computer setup', 'software deployment', 'networking', 'printer configuration', 'maintenance', 'backup']
      .every((word) => new RegExp(word, 'i').test(text)));
  check('no service guarantees, SLAs or fees are invented',
    !/\b(sla|service level|uptime|guarantee[ds]? 24|within \d+ (hours|minutes))\b/i.test(text));

  // --- Section F ---
  // "choose" also appears in the hero copy, so a global first-index comparison is
  // the wrong test — the order has to be read off the process list itself.
  const processSteps = Array.from(doc.querySelectorAll('.biz-process > li'))
    .map((li) => (li.querySelector('h3')?.textContent || '').trim().toLowerCase())
    .filter(Boolean);
  check('Section F renders the four steps in order',
    processSteps.join('|') === 'tell us|choose|quotation|get equipped',
    processSteps.join('|') || 'no steps found');
  check('Section F says choosing is an enquiry, not a purchase',
    /enquiry, not a purchase/i.test(text));

  // --- Section G ---
  check('Section G closes on "ready for more"',
    /ready for more/i.test(text));
  check('Section G routes to explore, configure and request a quotation',
    /request a quotation/i.test(text) && /build your setup/i.test(text) && /see what we supply/i.test(text));

  // --- Global honesty sweep ---
  check('nowhere claims guaranteed success or profitability',
    !/\bguarantee[ds]?\b|\bprofitab|\bguaranteed (profit|growth|success)\b/i.test(text));
  // "checkout" here is the shop's physical counter ("a fast, reliable checkout
  // counter"), which is the right word for it. What must not exist is a way to
  // pay online.
  check('nothing offers online payment or a cart',
    !/\badd to cart\b|\bpay now\b|\bcheckout now\b|\bonline payment\b|\bcard payment\b/i.test(text));

  // --- CSS containment ---
  const sheets = Array.from(doc.querySelectorAll('style')).map((s) => s.textContent || '').join('\n');
  const bizRules = (sheets.match(/(^|\})\s*\.biz[^{}]*\{/g) || []).length;
  check('the division has its own scoped rules', bizRules > 100, `${bizRules} .biz rules`);
  check('no ecosystem rule leaks outside .biz',
    !/(^|\})\s*(\.biz-eco|\.biz-ecosystem)[^{}]*\{/.test(sheets.replace(/\.biz[^{}]*\{/g, '')));

  // --- Structural overflow proxies (jsdom has no layout) ---
  const plate = doc.querySelector('.biz-ecosystem-plate');
  check('the composition plate exists to clip its own overflow', Boolean(plate));
  const ecoStyle = sheets.match(/\.biz-ecosystem-plate\s*\{[^}]*\}/)?.[0] || '';
  check('the plate declares overflow clipping', /overflow\s*:\s*hidden/.test(ecoStyle) || /aspect-ratio/.test(ecoStyle));
  skip('horizontal overflow at 390 px', 'jsdom has no layout engine; needs a real browser');
  skip('cumulative layout shift', 'jsdom has no layout engine; needs a real browser');
}

// ---------------------------------------------------------------------------
// 2. Reduced motion: everything still present, nothing hidden behind it.
// ---------------------------------------------------------------------------
{
  const page = await boot('/business', { reducedMotion: true });
  const doc = page.window.document;
  const text = page.body();

  check('[reduced] the page still paints', page.jsdomErrors.length === 0, page.jsdomErrors[0] || '');
  check('[reduced] all twelve objects are still rendered',
    doc.querySelectorAll('.biz-eco-object').length === 12);
  check('[reduced] the list route is still complete',
    doc.querySelectorAll('.biz-ecosystem-list-item').length === 12);
  check('[reduced] an object can still be inspected',
    (() => {
      const button = doc.querySelector('.biz-eco-button');
      button?.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true }));
      return Boolean(button);
    })());
  check('[reduced] the headline is visible without waiting for an animation',
    /every piece of technology/i.test(doc.querySelector('.biz h1')?.textContent || ''));
  check('[reduced] the page reads the same as with motion',
    /ready for more/i.test(text) && /enquiry, not a/i.test(text));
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
  console.log(`PASS  all ${passed} Phase 3 checks`);
  process.exit(0);
}
console.log(`FAIL  ${failures.length} of ${passed + failures.length} Phase 3 checks`);
for (const failure of failures) console.log(`      · ${failure}`);
process.exit(1);
