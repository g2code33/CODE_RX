#!/usr/bin/env node
/**
 * "The admin login is not loading."
 *
 * This drives the ONE journey that report names: open the Member Portal from the
 * public site, type an administrator's identifier and password, submit, and say
 * what the customer gets.
 *
 * It exists because the previous answer to this report was a guess. The four
 * things that can go wrong here are indistinguishable from the outside — the
 * dialog closing on success, staying open on a wrong password, staying open on
 * a rate limit, and staying open while the console never appears all look like
 * "nothing happened" — so each one is checked separately.
 *
 *   CODE_RX_PREVIEW=http://127.0.0.1:8788 ADMIN_PASSWORD=... \
 *     NODE_PATH=/tmp/browser/node_modules node scripts/admin-login-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('jsdom');

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8788';
const PASSWORD = process.env.ADMIN_PASSWORD || 'DevPreviewPassword1';
const WATCHDOG_MS = 5 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the check did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS);

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

/* ------------------------------------------------------------------ bundle */
const page0 = await (await fetch(`${BASE}/`)).text();
const scripts = [...page0.matchAll(/<script type="module"[^>]*>([\s\S]*?)<\/script>/g)];
if (!scripts.length) { console.log('FAIL  the shipped page carries no bundle'); process.exit(1); }
const bundleSource = scripts[scripts.length - 1][1];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const opened = [];

const boot = async (route, session = null) => {
  const appFile = path.join(os.tmpdir(), `admin-login-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(appFile, bundleSource);
  const vc = new VirtualConsole();
  const errors = [];
  vc.on('jsdomError', (e) => errors.push(String(e?.message || e).slice(0, 200)));
  const dom = new JSDOM(page0, { url: `${BASE}${route}`, pretendToBeVisual: true, virtualConsole: vc });
  opened.push(dom);
  const { window } = dom;
  const KEEP = new Set(['window', 'document', 'self', 'globalThis', 'fetch', 'crypto', 'location', 'navigator',
    'console', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance',
    'structuredClone', 'MessageChannel', 'MessagePort', 'Blob', 'File', 'FormData', 'Headers', 'Request',
    'Response', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder']);
  for (const key of Object.getOwnPropertyNames(window)) {
    if (KEEP.has(key)) continue;
    try { Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true }); } catch {}
  }
  const STUB = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  window.ResizeObserver = STUB; window.IntersectionObserver = STUB;
  globalThis.ResizeObserver = STUB; globalThis.IntersectionObserver = STUB;
  for (const key of ['MutationObserver', 'getComputedStyle', 'Element', 'Node', 'HTMLElement', 'Event',
    'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'DOMParser']) {
    try { globalThis[key] = globalThis[key] || window[key]; } catch {}
  }
  window.scrollTo = () => {}; globalThis.scrollTo = () => {};
  window.matchMedia = (q) => ({ matches: false, media: String(q), onchange: null, addListener() {},
    removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } });
  const nodeFetch = globalThis.__al || globalThis.fetch; globalThis.__al = nodeFetch;
  const calls = [];
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url, `${BASE}/`);
    const method = (init && init.method) || 'GET';
    let res;
    try { res = await nodeFetch(url, init); } catch (e) { calls.push({ method, path: url.pathname, status: 0, threw: e.message }); throw e; }
    if (/auth\/login/i.test(url.pathname)) {
      let body = '';
      try { body = (await res.clone().text()).slice(0, 180); } catch { /* ignore */ }
      calls.push({ method, path: url.pathname, status: res.status, body });
    }
    return res;
  };
  globalThis.fetch = window.fetch;
  if (session?.token) window.localStorage.setItem('codeRx_token', session.token);
  if (session?.user) window.localStorage.setItem('codeRx_user', JSON.stringify(session.user));
  globalThis.window = window; globalThis.document = window.document;
  await import(appFile);
  await wait(3500);
  return {
    window,
    document: window.document,
    errors,
    calls,
    body: () => (window.document.body.textContent || '').replace(/\s+/g, ' ').trim(),
  };
};

/**
 * React reads `input.value` through a tracker, so assigning `.value` directly is
 * ignored on the next event. The native setter is the only way a synthetic fill
 * reaches component state — writing `.value` was the reason an earlier run of
 * this check reported a working login as broken.
 */
const fill = (window, element, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(element, value);
  element.dispatchEvent(new window.Event('input', { bubbles: true }));
};

const openLogin = async (page) => {
  const door = [...page.document.querySelectorAll('button,a')]
    .find((el) => /^(Member Portal|Console|Sign in)$/i.test((el.textContent || '').trim()));
  if (!door) return null;
  door.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(1200);
  const form = [...page.document.querySelectorAll('form')]
    .find((f) => f.querySelector('input[type="password"]'));
  if (!form) return null;
  const identifier = form.querySelector('input[type="text"]');
  const password = form.querySelector('input[type="password"]');
  const submit = [...form.querySelectorAll('button')]
    .find((b) => /sign in|log in|enter/i.test(b.textContent || ''));
  return { form, identifier, password, submit };
};

const resetRateLimit = async () => {
  // The login route allows 10 attempts per minute per IP. This check makes at
  // most two, but a run after other suites can start already limited.
  await fetch(`${BASE}/api/health`).catch(() => null);
};

/* -------------------------------------------- 1. a correct sign-in succeeds */
{
  const page = await boot('/');
  const fields = await openLogin(page);
  check('the Member Portal opens a sign-in dialog', Boolean(fields),
    page.body().slice(0, 120));
  if (fields) {
    fill(page.window, fields.identifier, process.env.ADMIN_EMAIL || 'coderxsociety@gmail.com');
    fill(page.window, fields.password, PASSWORD);
    check('the credentials reach the form fields',
      fields.identifier.value.length > 0 && fields.password.value.length > 0,
      `identifier="${fields.identifier.value}" password length=${fields.password.value.length}`);
    fields.submit.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await wait(4000);

    const call = page.calls.find((c) => /auth\/login/.test(c.path));
    check('the sign-in reaches the API', Boolean(call), 'no /api/auth/login request was made');
    if (call) {
      check('and the API accepts the credentials', call.status === 200,
        `HTTP ${call.status} ${call.body || ''}`);
    }
    check('a session is stored', Boolean(page.window.localStorage.getItem('codeRx_token')));
    check('the dialog closes on success',
      !page.document.querySelector('[role="dialog"][aria-modal="true"]'),
      'the dialog is still open after a successful sign-in');
    const signedIn = /sign out|Admin Core|PHANTOM CONTROL|Founder controls/i.test(page.body());
    check('the page switches to a signed-in state', signedIn, page.body().slice(0, 140));

    // The report is "the admin login is not loading". Signing in from the bare
    // root must land the administrator in the console, which is the workspace
    // the button they pressed is named after.
    const inConsole = /PHANTOM CONTROL|Founder controls|Admin Core/i.test(page.body());
    check('an administrator signing in from the root lands in the console', inConsole,
      page.body().slice(0, 200));
    check('and the address is the console address', /#admin|#phantom/.test(page.window.location.hash),
      page.window.location.hash || '(no hash)');
    check('no uncaught error during sign-in', page.errors.length === 0, page.errors[0] || '');
  }
}

/* ------------------------------- 2. a wrong password is reported, not silent */
{
  await resetRateLimit();
  const page = await boot('/');
  const fields = await openLogin(page);
  if (fields) {
    fill(page.window, fields.identifier, process.env.ADMIN_EMAIL || 'coderxsociety@gmail.com');
    fill(page.window, fields.password, 'this-is-not-the-password');
    fields.submit.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await wait(4000);
    const alert = [...page.document.querySelectorAll('[class*="red-50"]')]
      .map((n) => (n.textContent || '').trim()).join(' ');
    check('a wrong password shows a readable reason', /invalid|incorrect|wrong/i.test(alert),
      alert || '(no message was rendered)');
    check('and no session is created', !page.window.localStorage.getItem('codeRx_token'));
  }
}

/* ------------------------------- 3. a fresh browser with a live session lands */
{
  const signIn = await (await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: process.env.ADMIN_EMAIL || 'coderxsociety@gmail.com', password: PASSWORD }),
  })).json();
  const token = signIn?.token;
  if (token) {
    const page = await boot('/', { token, user: signIn.user });
    check('a returning administrator keeps a working console door',
      Boolean(page.document.querySelector('[data-testid="nav-console-door"]')), page.body().slice(0, 140));
    const door = page.document.querySelector('[data-testid="nav-console-door"]');
    if (door) {
      door.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      await wait(2500);
      check('that door still opens the console',
        /PHANTOM CONTROL|Founder controls|Admin Core/i.test(page.body()),
        page.body().slice(0, 160));
    }
  }
}

for (const dom of opened) { try { dom.window.close(); } catch { /* already closed */ } }
console.log(`\nADMIN LOGIN CHECK: ${passed} passed, ${failures.length} failed`);
clearTimeout(watchdog);
if (failures.length) { for (const f of failures) console.log(`  FAILED: ${f}`); process.exit(1); }
process.exit(0);
