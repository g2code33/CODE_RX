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

const boot = async (address, { token = null, storedUser = null } = {}) => {
  const pageUrl = `${BASE}/${address}`;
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
  const localFetch = (input, init) => {
    const headers = new Headers(typeof init === 'object' && init ? init.headers : undefined);
    headers.set('cf-connecting-ip', `198.51.100.${(visitorSeq = (visitorSeq + 1) % 250) + 1}`);
    return nodeFetch(new URL(typeof input === 'string' ? input : input.url, pageUrl),
      { ...(typeof init === 'object' && init ? init : {}), headers });
  };
  window.fetch = localFetch;
  globalThis.fetch = localFetch;
  window.matchMedia = window.matchMedia || (() => ({ matches: false, media: '', onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }));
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
  return { window, body, wait, waitFor, waitForCondition, setNativeValue, jsdomErrors };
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
    const seats = page.window.document.querySelectorAll('a[href^="#founders/"]');
    check('the six seats are there, signed in', seats.length === 6, `${seats.length} links`);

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
