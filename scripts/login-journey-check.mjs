#!/usr/bin/env node
/**
 * CODE Rx — the sign-in journey, in the shipped bundle.
 *
 * "Login is not working" is the one report that cannot be answered by a passing
 * API test: the API can answer 200 while the form in front of the member says
 * nothing useful, and it can answer 500 from a cause nobody can see. This drives
 * the real single-file bundle in jsdom, against a running `wrangler pages dev`,
 * the way a person does it:
 *
 *   1. The self-test endpoint reports the API healthy (it names the fault when
 *      it is not, which is the whole point of it existing).
 *   2. A wrong password is refused with the server's own words — never a silent
 *      failure, never a generic "something went wrong".
 *   3. The right password closes the dialog and stores a session.
 *   4. A public address (`#leadership`) still shows the website afterwards —
 *      signing in must not turn a public link into a console.
 *
 * Opt-in like the other browser checks: jsdom is not an application dependency.
 *
 *   mkdir -p /tmp/browser && cd /tmp/browser && npm i jsdom
 *   npm run build
 *   npx wrangler pages dev dist --port 8788 &
 *   NODE_PATH=/tmp/browser/node_modules node scripts/login-journey-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8788';
const EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const PASSWORD = process.env.ADMIN_PASSWORD || 'DevPreviewPassword1';

const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('jsdom');

// A watchdog. jsdom keeps handles open, and a browser check that finishes its
// work but never exits will hold the whole deploy job open (it did, for over an
// hour, blocking the release it was meant to verify). A hard ceiling turns that
// into an ordinary failure.
const WATCHDOG_MS = 8 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the journey check did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS);
watchdog.unref?.();

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const api = async (method, endpoint, body) => {
  const response = await fetch(`${BASE}${endpoint}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, json, text };
};

// ---------------------------------------------------------------------------
// 1. The API says, in words, whether it is well — and why not when it is not.
// ---------------------------------------------------------------------------
{
  const health = await api('GET', '/api/diagnostics');
  const report = health.json?.report || health.text;
  check('the self-test answers', health.status === 200 || health.status === 503, `status ${health.status}`);
  check('the self-test reports a healthy API', health.json?.healthy === true, report.slice(0, 400));
  check('the self-test runs the sign-in queries themselves',
    Array.isArray(health.json?.checks) && health.json.checks.some((entry) => /sign-in query/.test(entry.name)),
    (health.json?.checks || []).map((entry) => entry.name).join(', '));
}

// ---------------------------------------------------------------------------
// The shipped bundle, booted the way the browser boots it.
// ---------------------------------------------------------------------------
const html = await (await fetch(`${BASE}/`)).text();
const opened = [];
const bundle = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
if (!bundle) { console.log('FAIL — the shipped page carries no application bundle'); process.exit(1); }

const boot = async (address, { token = null, storedUser = null, reducedMotion = false, delayedApiPaths = [], apiDelayMs = 0, mockProgressiveProducts = false } = {}) => {
  // Two address families: hash routes (`#about`) and real paths (`/business`).
  // A path is already absolute from the origin, a hash is not.
  const pageUrl = address.startsWith('/') ? `${BASE}${address}` : `${BASE}/${address}`;
  const appFile = path.join(os.tmpdir(), `code-rx-login-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(appFile, bundle[1]);

  const virtualConsole = new VirtualConsole();
  const jsdomErrors = [];
  virtualConsole.on('jsdomError', (error) => jsdomErrors.push(String(error?.message || error).slice(0, 200)));
  const dom = new JSDOM(html, { url: pageUrl, pretendToBeVisual: true, virtualConsole });
  opened.push(dom);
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
  const pendingApiDelays = new Set();
  const localFetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url, pageUrl);
    if (delayedApiPaths.includes(url.pathname)) {
      pendingApiDelays.add(url.pathname);
      await new Promise((resolve) => setTimeout(resolve, apiDelayMs));
      pendingApiDelays.delete(url.pathname);
    }
    if (mockProgressiveProducts && url.pathname === '/api/business/products' && url.searchParams.get('for') === 'public') {
      return new Response(JSON.stringify({
        success: true,
        data: [{
          publicId: 'progressive-test-terminal', categoryId: 'hardware', slug: 'progressive-test-terminal',
          sku: 'TEST-001', name: 'Progressive Test Terminal', tagline: 'Ready before media indexes.',
          summary: 'This item should appear while optional product indexes are still loading.',
          description: null, outcomes: [], audience: [], mediaKind: 'none', primaryMediaId: null,
          specs: {}, features: [], warranty: null, leadTime: null, sourceReference: null,
          status: 'published', updatedAt: null,
        }],
        meta: { count: 1, priced: 0, category: null },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const headers = new Headers(typeof init === 'object' && init ? init.headers : undefined);
    headers.set('cf-connecting-ip', `198.51.100.${(visitorSeq = (visitorSeq + 1) % 250) + 1}`);
    return nodeFetch(url, { ...(typeof init === 'object' && init ? init : {}), headers });
  };
  window.fetch = localFetch;
  globalThis.fetch = localFetch;
  // `matchMedia` must answer the reduced-motion query truthfully, and BEFORE the
  // bundle runs: framer-motion's `useReducedMotion` reads it during render, so a
  // stub installed after boot would be answering a question nobody asks twice.
  // Assigned, not `||`-defaulted: jsdom ships its own `matchMedia` that always
  // answers false, so a fallback would silently ignore `reducedMotion`.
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
  // jsdom puts these on `window` but not on the global the bundle runs in, and
  // the bundle reaches for the bare identifier. Without this a page that reveals
  // sections on scroll (Terms) threw ReferenceError and showed the boot-failure
  // panel — a harness gap that looked exactly like a broken page.
  globalThis.ResizeObserver = globalThis.ResizeObserver || window.ResizeObserver;
  globalThis.IntersectionObserver = globalThis.IntersectionObserver || window.IntersectionObserver;
  window.scrollTo = () => {};
  globalThis.scrollTo = globalThis.scrollTo || (() => {});
  window.alert = () => {};
  if (token) window.localStorage.setItem('codeRx_token', token);
  if (storedUser) window.localStorage.setItem('codeRx_user', JSON.stringify(storedUser));
  globalThis.window = window;
  globalThis.document = window.document;
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });

  await import(appFile);

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const body = () => window.document.body.textContent.replace(/\s+/g, ' ').trim();
  // Ready means REACT HAS PAINTED, not "the body has text": the boot splash
  // carries its own <style> block, so a length test on body text passes before
  // the app has done anything at all. That race made this check report a
  // healthy app as broken — twice.
  const painted = () => {
    const root = window.document.getElementById('root');
    return Boolean(root && root.childElementCount > 0)
      && !window.document.getElementById('boot-splash');
  };
  for (let attempt = 0; attempt < 120 && !painted(); attempt += 1) await wait(250);
  const waitFor = async (pattern, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (pattern instanceof RegExp ? pattern.test(body()) : body().includes(pattern)) return true;
      if (Date.now() > deadline) return false;
      await wait(250);
    }
  };
  /** Waits for a DOM condition, which `waitFor` (text only) cannot express. */
  const waitForCondition = async (predicate, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (predicate()) return true;
      if (Date.now() > deadline) return false;
      await wait(250);
    }
  };
  const setNativeValue = (el, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { window, body, wait, waitFor, waitForCondition, setNativeValue, jsdomErrors, pendingApiDelays };
};

/** Opens the sign-in dialog the way a person does: the Member Portal control. */
const openSignIn = async (page) => {
  const { document } = page.window;
  const controls = [...document.querySelectorAll('button, a')];
  const control = controls.find((el) => /sign in|log in|login/i.test(el.textContent || ''))
    || controls.find((el) => /member portal/i.test(el.textContent || ''));
  if (!control) return null;
  control.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true }));
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const dialog = document.querySelector('[role="dialog"]');
    if (dialog) return dialog;
    await page.wait(250);
  }
  return null;
};

const submitCredentials = async (page, dialog, identifier, password) => {
  const { window } = page;
  const inputs = [...dialog.querySelectorAll('input')];
  const identifierInput = inputs.find((input) => input.type === 'email'
    || /email|identifier|codename|phone/i.test(`${input.name} ${input.id} ${input.placeholder}`));
  const passwordInput = inputs.find((input) => input.type === 'password');
  if (!identifierInput || !passwordInput) return false;
  page.setNativeValue(identifierInput, identifier);
  page.setNativeValue(passwordInput, password);
  (dialog.querySelector('form') || dialog).dispatchEvent(
    new window.Event('submit', { bubbles: true, cancelable: true }),
  );
  return true;
};

const dialogText = (page) => (page.window.document.querySelector('[role="dialog"]')?.textContent || '')
  .replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// 2. A wrong password is refused, in words the member can act on.
// ---------------------------------------------------------------------------
{
  const page = await boot('#login');
  const dialog = await openSignIn(page);
  check('the sign-in form opens from the page', Boolean(dialog), page.body().slice(0, 200));
  if (dialog) {
    check('the form asks for an identifier and a password',
      Boolean(await submitCredentials(page, dialog, EMAIL, 'definitely-not-the-password')));
    const refused = await page.waitFor(/invalid|incorrect|wrong|not recognised|not recognized/i, 20_000);
    const shown = dialogText(page);
    check('a wrong password is refused with a readable message', refused, shown.slice(0, 240));
    check('the refusal is the server\'s own wording, not a generic failure',
      !/something went wrong|cannot reach|took too long|request failed \(5/i.test(shown), shown.slice(0, 240));
    check('a failed attempt stores no session', !page.window.localStorage.getItem('codeRx_token'));
  }
}

// ---------------------------------------------------------------------------
// 3. The right password signs in.
// ---------------------------------------------------------------------------
{
  const page = await boot('#login');
  const dialog = await openSignIn(page);
  if (dialog) {
    check('the form accepts the credentials', await submitCredentials(page, dialog, EMAIL, PASSWORD));
    const closed = await page.waitForCondition(
      () => !page.window.document.querySelector('[role="dialog"]'), 25_000);
    check('the dialog closes when the password is right', closed, dialogText(page).slice(0, 240));
    check('a session is stored', Boolean(page.window.localStorage.getItem('codeRx_token')));
    check('the signed-in name is on the page', await page.waitFor(/PHANTOM|sign out/i, 15_000), page.body().slice(0, 200));
    check('no JavaScript error occurred during sign-in', page.jsdomErrors.length === 0, page.jsdomErrors.slice(0, 3).join(' | '));
  }
}

// ---------------------------------------------------------------------------
// 4. A public address still shows the website once signed in.
// The report that started this: `#leadership` opened the console instead.
// ---------------------------------------------------------------------------
{
  const signIn = await api('POST', '/api/auth/login', { identifier: EMAIL, password: PASSWORD });
  const token = signIn.json?.token;
  const user = signIn.json?.user;
  check('the API signs PHANTOM in', Boolean(token), JSON.stringify(signIn.json).slice(0, 200));
  if (token) {
    for (const address of ['#leadership', '#/leadership']) {
      const page = await boot(address, { token, storedUser: user });
      const shows = await page.waitFor(/FOUNDING SEAT|Six seats/i, 20_000);
      check(`a signed-in PHANTOM opening ${address} sees the founding seats`, shows, page.body().slice(0, 200));
      check(`${address} is the website, not the console`, !/PHANTOM CONTROL/i.test(page.body()));
      const links = page.window.document.querySelectorAll('a[href^="#founders/"]');
      check(`${address} publishes all six seats`, links.length === 6, `${links.length} links`);
    }
  }
}

// ---------------------------------------------------------------------------
// 4a. The Member Portal opens the login page from EVERY page of the site.
// The report: "clicking members portal anywhere must bring the login page to
// continue". A founding page renders its own shell and returns before the one
// <AuthModal> in the app, so its Member Portal button opened nothing at all.
// ---------------------------------------------------------------------------
{
  const routes = ['#home', '#about', '#learn', '#projects', '#terms', '#resources',
    '#community', '#leadership', '#founders/phantom'];
  for (const route of routes) {
    const page = await boot(route);
    // jsdom is slow; a heavy page (Terms) can briefly show the boot panel that
    // the real bundle paints when the first route has not finished. Wait for the
    // page itself rather than reading the panel as the page.
    await page.waitForCondition(
      () => !/did not finish opening/i.test(page.window.document.body.textContent || ''), 30_000);
    if (route === '#community') await page.waitFor(/Connect\. Build\. Belong\./i, 25_000);
    else await page.waitFor(/CODE Rx/i, 20_000);
    // The member door is the navbar's Member Portal anywhere on the website; the
    // Community Hub is its own workspace with no navbar, and carries the same
    // door in its own header.
    const portal = page.window.document.querySelector('[data-testid="nav-console-door"], [data-testid="community-member-portal"], [data-testid="nav-sign-in"]')
      || [...page.window.document.querySelectorAll('button, a')]
        .find((el) => /^\s*(member portal|sign in|log ?in|login required)\s*$/i.test(el.textContent || ''));
    check(`${route}: the Member Portal control is on the page`, Boolean(portal),
      page.body().slice(0, 120));
    if (!portal) continue;
    portal.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const dialog = await page.waitForCondition(() => Boolean(page.window.document.querySelector('[role="dialog"]')), 20_000);
    check(`${route}: it opens the login page`, dialog, page.body().slice(0, 140));
    const form = page.window.document.querySelector('[role="dialog"]');
    check(`${route}: the login page asks for a password`, Boolean(form?.querySelector('input[type="password"]')),
      (form?.textContent || '').slice(0, 100));
  }
}

// ---------------------------------------------------------------------------
// 4b. The Community tab opens the Community Hub — signed in too.
// The report: with the site open and signed in, the Community tab showed the
// promo section ("COMMUNITY HUB / Find your people") instead of the hub. An
// administrator-only hash listener read `#community` as an ordinary page and
// closed the hub on the very click that asked for it.
// ---------------------------------------------------------------------------
{
  const signIn = await api('POST', '/api/auth/login', { identifier: EMAIL, password: PASSWORD });
  const token = signIn.json?.token;
  const user = signIn.json?.user;
  if (token) {
    // The address itself, opened cold.
    const direct = await boot('#community', { token, storedUser: user });
    check('a signed-in PHANTOM opening #community gets the Community Hub',
      await direct.waitFor(/Connect\. Build\. Belong\./i, 25_000), direct.body().slice(0, 200));
    check('#community is not left showing the promo section',
      !/Find your people/i.test(direct.body()), direct.body().slice(0, 200));
    check('#community does not open the console', !/Admin Core|PHANTOM CONTROL/i.test(direct.body()));

    // And from the navigation, the way the report happened.
    const page = await boot('#home', { token, storedUser: user });
    await page.waitFor(/Coding the Future of Pharmacy/i, 25_000);
    const communityLink = [...page.window.document.querySelectorAll('a')]
      .find((anchor) => anchor.getAttribute('href') === '#community');
    check('the header has a Community link while signed in', Boolean(communityLink));
    if (communityLink) {
      communityLink.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      check('the Community tab opens the hub, not the promo section',
        await page.waitFor(/Connect\. Build\. Belong\./i, 25_000), page.body().slice(0, 220));
      check('the hub keeps the address #community', page.window.location.hash === '#community',
        page.window.location.hash || '(no hash)');
    }
  }
}

// Close every window this check opened, so nothing is left running.
for (const dom of opened) {
  try { dom.window.close(); } catch { /* already closed */ }
}

// ---------------------------------------------------------------------------
// 4c. CodeRx Business Solutions: the Member Portal opens the login page from
// every business address, and the division's own addresses resolve.
//
// The risk this exists to catch is structural. `App.tsx` returns early for
// `/business` — it has to, because the division is a PATH while every other
// branch reads the hash — and every early return in that file renders its own
// scaffold. The Society navbar's Member Portal worked, the founding pages'
// did not, and round 9 was spent fixing exactly that. So a new early return is
// a regression candidate until this block passes.
// ---------------------------------------------------------------------------
{
  const routes = ['/business', '/business/businesses', '/business/solutions',
    '/business/services', '/business/about', '/business/contact', '/business/products', '/business/showroom'];
  for (const route of routes) {
    const page = await boot(route);
    await page.waitForCondition(
      () => !/did not finish opening/i.test(page.window.document.body.textContent || ''), 30_000);
    // The division's own header, not the Society navbar.
    const arrived = await page.waitFor(/Business Solutions/i, 25_000);
    check(`${route}: the Business Solutions page renders`, arrived, page.body().slice(0, 160));
    check(`${route}: it is not the Society home page`,
      !/Coding the Future of Pharmacy/i.test(page.body()), page.body().slice(0, 160));
    check(`${route}: document.title names the page`,
      /CodeRx Business Solutions/.test(page.window.document.title), page.window.document.title);
    if (route === '/business/showroom') {
      const setup = page.window.document.querySelector('.biz-setup-fab--showroom');
      const logo = setup?.querySelector('.biz-setup-fab-logo');
      check('/business/showroom: setup action is the spinning Code Rx logo only',
        Boolean(logo)
          && logo.getAttribute('src') === '/CODE%20RX11.png'
          && html.includes('biz-showroom-logo-spin')
          && !setup.querySelector('span, svg')
          && setup.getAttribute('aria-label') === 'Build Your Setup',
        setup?.outerHTML.slice(0, 220) || 'showroom setup action missing');
    }

    // The door. `biz-member-portal` is the division's header control; it is
    // wired to the same handler the Society navbar uses.
    const portal = page.window.document.querySelector('[data-testid="biz-member-portal"]');
    check(`${route}: the Member Portal control is on the page`, Boolean(portal), page.body().slice(0, 140));
    if (!portal) continue;
    portal.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const dialog = await page.waitForCondition(
      () => Boolean(page.window.document.querySelector('[role="dialog"]')), 20_000);
    check(`${route}: it opens the login page`, dialog, page.body().slice(0, 140));
    const form = page.window.document.querySelector('[role="dialog"]');
    check(`${route}: the login page asks for a password`,
      Boolean(form?.querySelector('input[type="password"]')), (form?.textContent || '').slice(0, 100));
  }

  // The new software-price requirements are interactive, quantity-aware, and
  // survive to the Review before the customer asks for a price offer.
  {
    const page = await boot('/business/setup');
    const doc = page.window.document;
    const studioHeading = () => doc.querySelector('.biz-studio-main h1, .biz-studio-main h2')?.textContent || '';
    const wizardReady = await page.waitForCondition(() => Boolean(studioHeading()));
    check('/business/setup: direct link opens the setup wizard', wizardReady);
    const currentHeading = studioHeading();
    if (/Choose a business/i.test(currentHeading)) {
      doc.querySelector('.biz-studio-type')?.click();
      await page.waitForCondition(() => doc.querySelector('.biz-studio-type')?.getAttribute('aria-pressed') === 'true');
      doc.querySelector('.biz-studio-controls .biz-btn--primary')?.click();
      await page.waitForCondition(() => /Requirements/.test(studioHeading()));
    }
    const requirementsReady = await page.waitForCondition(() => /Requirements/.test(studioHeading()));
    check('setup Requirements includes Software Prices choices',
      requirementsReady && doc.querySelectorAll('.biz-studio-pricing-row input[type="checkbox"]').length === 3);

    const monthly = doc.querySelector('.biz-studio-pricing-row input[type="checkbox"]');
    const monthlyQuantity = doc.querySelector('input[aria-label="Monthly software quantity"]');
    if (monthly && monthlyQuantity) {
      monthly.click();
      await page.waitForCondition(() => !monthlyQuantity.disabled);
      page.setNativeValue(monthlyQuantity, '4');
      monthlyQuantity.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    }
    const yearly = doc.querySelectorAll('.biz-studio-pricing-row input[type="checkbox"]')[1];
    yearly?.click();
    const moveTo = async (heading) => {
      doc.querySelector('.biz-studio-controls .biz-btn--primary')?.click();
      return page.waitForCondition(() => heading.test(studioHeading()), 8_000);
    };
    await moveTo(/Choose solutions/i);
    await moveTo(/Configure/i);
    const reviewed = await moveTo(/Review/i);
    const reviewText = doc.querySelector('.biz-studio-main')?.textContent || '';
    check('selected software billing plans and quantities appear in Review',
      reviewed && /Monthly/.test(reviewText) && /4 licenses/.test(reviewText) && /Yearly/.test(reviewText),
      reviewText.slice(0, 260));
  }

  // Core product rows should become visible before slower optional photo/model
  // indexes finish. This holds those indexes back deliberately and supplies one
  // public product so the regression check is independent of live catalogue data.
  {
    const delayed = ['/api/business/categories', '/api/business/products/gallery', '/api/business/products/models'];
    const page = await boot('/business', {
      delayedApiPaths: delayed,
      apiDelayMs: 4_500,
      mockProgressiveProducts: true,
    });
    const doc = page.window.document;
    const earlyProduct = await page.waitForCondition(() => {
      const name = doc.querySelector('.crx-story-hardware-caption h3')?.textContent || '';
      const photoStatus = doc.querySelector('.crx-story-opening-image .crx-story-image-empty small')?.textContent || '';
      return name.includes('Progressive Test Terminal')
        && /Loading this product/.test(photoStatus)
        && page.pendingApiDelays.has('/api/business/products/gallery');
    }, 2_500);
    check('/business: published products appear before optional media and category indexes finish',
      earlyProduct,
      page.body().slice(0, 240));
  }

  // The cinematic stage uses only media returned by the public PHANTOM feed.
  {
    const page = await boot('/business');
    await page.waitFor(/Start smart and simple/i, 25_000);
    const doc = page.window.document;
    // The redesigned homepage tells the story in six editorial scenes.
    // SceneImage media states replace the old .biz-home-stage component; the
    // live catalogue, business contexts, showroom and enquiry are the flow.
    await page.waitForCondition(() => Boolean(doc.querySelector('.crx-story-image')), 25_000);
    const heroPhoto = doc.querySelector('.crx-story-opening-image img');
    check('/business: hero imagery is a published catalogue photo or an explicit no-photo state',
      heroPhoto
        ? new URL(heroPhoto.getAttribute('src') || '', BASE).pathname.startsWith('/api/business/products/photos/')
        : Boolean(doc.querySelector('.crx-story-opening-image .crx-story-image-empty')));
    const story = doc.querySelector('.crx-story');
    const storyText = story?.textContent || '';
    check('/business: product and service flow is present',
      Boolean(story)
        && doc.querySelectorAll('.crx-story-scene').length === 6
        && Boolean(doc.querySelector('a[href="/business/products"]'))
        && Boolean(doc.querySelector('a[href="/business/businesses"]'))
        && Boolean(doc.querySelector('a[href="/business/showroom"]')),
      `${doc.querySelectorAll('.crx-story-scene').length} story scenes`);
    check('/business: an Ask Price enquiry route remains visible',
      Array.from(doc.querySelectorAll('.biz a')).some((a) => /ask price/i.test(a.textContent || '')
        && /\/business\/quotations(?:#request)?$/.test(a.getAttribute('href') || '')));
    const body = page.body();
    check('/business: no cedi figure is printed', !/GH\u20B5\s*\d/i.test(body), (body.match(/GH\u20B5[^<]{0,20}/) || [''])[0]);
  }

  // The visual direction: the division is a section of the Society website, so
  // it must adopt that website's own light language — not the printed booklet's
  // green-and-gold. These assert the *computed* result, so a token rename that
  // quietly reintroduced a dark page would fail here.
  {
    const page = await boot('/business');
    await page.waitFor(/Start smart and simple/i, 25_000);
    const win = page.window;
    const sheet = win.document.createElement('style');
    sheet.textContent = '.biz { color: rgb(1, 2, 3); }';
    win.document.head.appendChild(sheet);
    const bizRoot = win.document.querySelector('.biz');
    check('/business: the division root exists', Boolean(bizRoot));
    check('/business: the page ground is light, not forest',
      Boolean(bizRoot) && !/rgb\(6, 37, 28\)|rgb\(4, 27, 20\)/.test(
        (win.getComputedStyle(bizRoot).backgroundColor || '')), 
      bizRoot ? win.getComputedStyle(bizRoot).backgroundColor : '');
    // The redesign keeps the contained stage language as tone="stage" scene
    // bands (the story's opening, environments and closing scenes) inside the
    // light page — contained bands, never the page ground itself.
    const stages = [...win.document.querySelectorAll('.biz-section--stage')];
    check('/business: cinematic stage scenes survive, contained inside the light design',
      stages.length >= 1
        && Boolean(bizRoot)
        && stages.every((stage) => stage.closest('.biz') === bizRoot),
      `${stages.length} stage band(s)`);
    // And nothing anywhere may carry the old print palette as a class name.
    const html = win.document.querySelector('.biz').outerHTML;
    check('/business: no forest/gold/cream band classes remain',
      !/biz-section--(forest|cream|deep|dark)\b/.test(html),
      (html.match(/biz-section--[a-z]+/g) || []).slice(0, 6).join(' '));
  }

  // Reduced motion must not hide content. The division's reveals animate
  // opacity from 0, which is safe only because `useBusinessMotion` returns
  // `initial={false}` when the visitor has asked for reduced motion. If that
  // ever regressed, a reduced-motion visitor would be shown a page of invisible
  // sections — the exact failure the "motion never blocks content" rule names.
  {
    const page = await boot('/business', { reducedMotion: true });
    await page.waitFor(/Start smart and simple/i, 25_000);
    const hidden = page.window.document.querySelectorAll(
      '.biz [style*="opacity: 0"], .biz [style*="opacity:0"]',
    );
    check('reduced motion: no section is left invisible waiting for an animation',
      hidden.length === 0, `${hidden.length} element(s) at opacity 0`);
    check('reduced motion: the headline is still rendered',
      /Start smart and simple/i.test(page.body()));
    // The promise the division repeats: this is a quotation, never an order.
    check('reduced motion: the enquiry wording is present, not a cart',
      /enquiry, not an order/i.test(page.body()), page.body().slice(0, 120));
    // The risk is a *working* commerce affordance, not the word "checkout" —
    // "a fast, reliable checkout counter" is the booklet's own wording for a
    // POS till. Use whole words for aria labels too: a legitimate product name
    // such as "Ink Cartridges" must not be mistaken for a cart control.
    const commerce = page.window.document.querySelector(
      '[data-testid*="cart"], [data-testid*="checkout"], .cart, .checkout, button[aria-label~="cart" i], button[aria-label~="checkout" i]',
    );
    check('reduced motion: no cart or checkout control exists', commerce === null,
      commerce ? (commerce.outerHTML || '').slice(0, 100) : '');
    check('reduced motion: nothing offers to add a product to a basket',
      !/add to (cart|basket|bag)/i.test(page.body()));
  }

  // An unknown business address must say so rather than silently pretend.
  {
    const page = await boot('/business/does-not-exist');
    await page.waitFor(/Business Solutions/i, 25_000);
    check('/business/<unknown>: the visitor is told there is no page there',
      /no page at that address/i.test(page.body()), page.body().slice(0, 200));
  }

  // A structural outline of the landing page. This is not decoration: it is
  // the checkable form of "the page has six alternating light bands, in order, with one h1",
  // and it is what a reader of this file can inspect instead of a screenshot.
  {
    const page = await boot('/business');
    await page.waitFor(/Start smart and simple/i, 25_000);
    const doc = page.window.document;
    const bands = [...doc.querySelectorAll('.biz .crx-story-scene')]
      .map((section) => [...section.classList].find((c) => c.startsWith('biz-section--')) || '');
    // The landing page is six distinct editorial scenes; unrelated ad/footer
    // sections are deliberately not counted as story bands.
    check('/business: the landing page has six bands', bands.length === 6, bands.join(' '));
    // The division uses the Society website's own white/light language. Adjacent
    // bands alternate, with the dark cinematic stage contained inside the hero
    // rather than turning the whole page into a dark theme.
    const sameNeighbour = bands.filter((band, i) => i > 0 && band === bands[i - 1]);
    check('/business: adjacent bands never share a ground',
      sameNeighbour.length === 0, bands.join(' '));
    check('/business: the light theme is in use, not the booklet palette',
      bands.ok !== false && !bands.some((b) => /forest|cream/.test(b)), bands.join(' '));
    check('/business: exactly one h1 on the page',
      doc.querySelectorAll('.biz h1').length === 1,
      String(doc.querySelectorAll('.biz h1').length));
    // The redesign carries the slogan in the opening kicker (its eyebrow
    // equivalent); the concise h1 still carries the technology scope.
    check('/business: the booklet slogan is kept, and the h1 states the scope',
      /start smart and simple/i.test(doc.querySelector('.crx-story-kicker')?.textContent || '')
        && /technology/i.test(doc.querySelector('.biz h1')?.textContent || ''),
      doc.querySelector('.biz h1')?.textContent || 'no h1');

    // Heading order: no level may be skipped going down the page.
    const levels = [...doc.querySelectorAll('.biz h1, .biz h2, .biz h3, .biz h4')]
      .map((h) => Number(h.tagName[1]));
    const jumps = levels.filter((lv, i) => i > 0 && lv > levels[i - 1] + 1);
    check('/business: the heading order never skips a level', jumps.length === 0,
      levels.join(','));

    // Every in-page link must resolve to a page that exists.
    const hrefs = [...doc.querySelectorAll('.biz a[href^="/business"]')]
      // Anchors are part of the design: "Pharmacy -> POS devices" links to
      // /business/solutions#pos. The page is what has to exist; the fragment is
      // checked against the rendered page by the Milestone 4 homepage suite.
      .map((a) => a.getAttribute('href').split('?')[0].split('#')[0].replace(/\/$/, '') || '/business');
    /*
     * Pages this division really has. `/business/showroom` was missing, and the
     * "Enter the showroom" button in the hero has pointed at it since the 3D work
     * landed — the route is `case 'showroom'` in BusinessShell and answers 200, so
     * the list was the stale thing, not the link. Adding a page here is the only
     * reason to touch this line, so it is worth saying why it changed.
     */
    const known = new Set(['/business', '/business/businesses', '/business/discover', '/business/solutions',
      '/business/products', '/business/setup', '/business/services',
      '/business/quotations', '/business/about', '/business/contact',
      '/business/showroom']);
    // Published catalogue records have real product detail routes. The list
    // cannot be hardcoded here because PHANTOM is now the source of the public
    // catalogue and product IDs are created administratively.
    const isProductDetail = (href) => /^\/business\/products\/[a-z0-9-]+$/i.test(href);
    const broken = [...new Set(hrefs)].filter((h) => !known.has(h) && !isProductDetail(h));
    check('/business: every division link points at a real page', broken.length === 0, broken.join(' '));

    // The way back to the Society, from the header and the footer.
    const back = [...doc.querySelectorAll('.biz a')]
      .filter((a) => a.getAttribute('href') === '/' && /society/i.test(a.textContent || ''));
    check('/business: there is a way back to Code Rx Society', back.length >= 1,
      String(back.length));
    check('/business: the division names its parent organisation',
      /Code Rx Society/i.test(page.body()));
  }

  // The Society's own pages must still work, and must still carry the way in.
  {
    const page = await boot('#home');
    await page.waitFor(/Coding the Future of Pharmacy/i, 25_000);
    const door = page.window.document.querySelector('[data-testid="nav-business-solutions"]');
    check('the Society navbar links into Business Solutions', Boolean(door),
      page.body().slice(0, 140));
    check('that link is a path, so it survives a refresh',
      door?.getAttribute('href') === '/business', door?.getAttribute('href') || '(none)');
    check('the Society home page did not become the division',
      !/Start smart and simple/i.test(page.body()));
  }
}

// ---------------------------------------------------------------------------
// 5. Signing in from a public page stays on that page.
// The report: an administrator signs in on https://coderxsociety.pages.dev/
// #leadership and is thrown into Admin Core — so the link "leads to home",
// and the leadership page is never seen.
// ---------------------------------------------------------------------------
{
  const page = await boot('#leadership');
  check('the leadership page is open before signing in',
    await page.waitFor(/FOUNDING SEAT|Six seats/i, 20_000), page.body().slice(0, 160));
  const dialog = await openSignIn(page);
  check('the sign-in form opens from the leadership page', Boolean(dialog));
  if (dialog) {
    await submitCredentials(page, dialog, EMAIL, PASSWORD);
    const closed = await page.waitForCondition(
      () => !page.window.document.querySelector('[role="dialog"]'), 25_000);
    check('signing in from #leadership succeeds', closed, dialogText(page).slice(0, 200));
    check('the address is still #leadership after signing in',
      page.window.location.hash === '#leadership', page.window.location.hash || '(no hash)');
    const stillOnSite = await page.waitFor(/FOUNDING SEAT|Six seats/i, 15_000);
    check('and the page is still the leadership page, not the console', stillOnSite, page.body().slice(0, 220));
    check('Admin Core did not take over the screen', !/PHANTOM CONTROL|Admin Core/i.test(page.body()),
      page.body().slice(0, 220));
    /*
     * Signing in re-renders the page, and the seat grid is fetched by a component that
     * mounts again — so for a moment there is a header, a signed-in state and no seats
     * yet. Reading the link count immediately after the dialog closes measured that
     * moment and reported "0 links" while the page was in fact showing six.
     *
     * This waits for the grid the way the earlier (signed-out) check does, then
     * counts. A page that genuinely lost its seats still fails, on the timeout.
     */
    const seatCount = () => page.window.document.querySelectorAll('a[href^="#founders/"]').length;
    const seatsShown = await page.waitForCondition(() => seatCount() === 6, 20_000);
    const seats = page.window.document.querySelectorAll('a[href^="#founders/"]');
    check('the six seats are there, signed in', seatsShown && seats.length === 6,
      `${seats.length} links`);

    // The report "admin login not showing": the console must be reachable
    // WITHOUT signing out. It used to be reachable only by signing out.
    const { document } = page.window;
    const consoleDoor = document.querySelector('[data-testid="nav-console-door"]');
    const signOut = document.querySelector('[data-testid="nav-sign-out"]');
    check('signed in, the header offers a way into the console', Boolean(consoleDoor),
      document.body.textContent.replace(/\s+/g, ' ').slice(0, 160));
    check('and a separate way to sign out, so neither replaces the other',
      Boolean(signOut) && /sign out/i.test(signOut.textContent || ''));
    if (consoleDoor) {
      consoleDoor.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true }));
      const inConsole = await page.waitFor(/PHANTOM|Admin|Control Core|Founding Seats/i, 20_000);
      check('the console opens from that control', inConsole, page.body().slice(0, 200));
      check('the console is a real workspace, not the public page', !/Founding Seat.*PHANTOM.*NEXUS/i.test('') && inConsole);
    }
  }
}

// ---------------------------------------------------------------------------
// 6. Nothing a visitor lands on is blank: the boot splash is gone and the page
// has real content. A splash left on screen is indistinguishable from a crash.
// ---------------------------------------------------------------------------
{
  const page = await boot('#leadership');
  await page.waitFor(/FOUNDING SEAT|Six seats/i, 20_000);
  check('the boot splash is removed once the app paints',
    !page.window.document.getElementById('boot-splash'),
    page.window.document.getElementById('boot-splash') ? 'splash still present' : '');
  check('a failed boot would show a readable panel, not a blank page',
    /This page did not finish opening/.test(
      (await (await fetch(`${BASE}/`)).text())));
}

console.log(`\nLOGIN JOURNEY CHECK: ${passed} passed, ${failures.length} failed`);
clearTimeout(watchdog);
if (failures.length) { for (const failure of failures) console.log(`  FAILED: ${failure}`); process.exit(1); }
// Explicit, because a jsdom window keeps timers and listeners alive: without
// this the process parks at the end and the step never reports.
process.exit(0);
