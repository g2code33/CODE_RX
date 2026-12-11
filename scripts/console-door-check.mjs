#!/usr/bin/env node
/**
 * Does the Console door work from inside the Business division?
 *
 * The bug: the division is addressed by PATH (/business/...) and returns early
 * in App.tsx, while the console is addressed by HASH (#admin). Clicking Console
 * from /business/products wrote #admin but the early return still rendered the
 * division, so the button looked dead.
 *
 * This drives the real bundle in jsdom: sign in, land on a business path, find
 * the Console door, click it, and assert the console rendered.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('jsdom');
const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:9013';
const PASSWORD = process.env.ADMIN_PASSWORD || 'p8-local-only-not-a-secret';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

const signIn = await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ identifier: 'coderxsociety@gmail.com', password: PASSWORD }),
})).json();
const token = signIn?.token;
check('the API signs the founder in', Boolean(token));
const user = signIn?.user;

const html = await (await fetch(`${BASE}/`)).text();
const scripts = [...html.matchAll(/<script type="module"[^>]*>([\s\S]*?)<\/script>/g)];
const bundleSource = scripts.length ? scripts[scripts.length - 1][1] : null;
check('the built bundle is inlined in the page', Boolean(bundleSource));

const boot = async (route) => {
  const appFile = path.join(os.tmpdir(), `cfc-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(appFile, bundleSource);
  const vc = new VirtualConsole();
  const errors = [];
  vc.on('jsdomError', (e) => errors.push(String(e?.message || e).slice(0, 200)));
  const dom = new JSDOM(html, { url: `${BASE}${route}`, pretendToBeVisual: true, virtualConsole: vc });
  const { window } = dom;
  const KEEP = new Set(['window','document','self','globalThis','fetch','crypto','location','navigator','console',
    'queueMicrotask','setTimeout','clearTimeout','setInterval','clearInterval','performance','structuredClone',
    'MessageChannel','MessagePort','Blob','File','FormData','Headers','Request','Response','URL','URLSearchParams',
    'TextEncoder','TextDecoder']);
  for (const key of Object.getOwnPropertyNames(window)) {
    if (KEEP.has(key)) continue;
    try { Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true }); } catch {}
  }
  const STUB_OBSERVER = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  window.ResizeObserver = STUB_OBSERVER;
  window.IntersectionObserver = STUB_OBSERVER;
  globalThis.ResizeObserver = STUB_OBSERVER;
  globalThis.IntersectionObserver = STUB_OBSERVER;
  for (const key of ['MutationObserver','getComputedStyle','Element','Node',
    'HTMLElement','Event','MouseEvent','KeyboardEvent','CustomEvent','DOMParser']) {
    try { globalThis[key] = globalThis[key] || window[key]; } catch {}
  }
  window.scrollTo = () => {}; globalThis.scrollTo = () => {};
  window.matchMedia = (q) => ({ matches: false, media: String(q), onchange: null, addListener() {},
    removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } });
  const nodeFetch = globalThis.__codeRxFetch || globalThis.fetch;
  globalThis.__codeRxFetch = nodeFetch;
  window.fetch = (input, init) => nodeFetch(new URL(typeof input === 'string' ? input : input.url, `${BASE}/`), init);
  globalThis.fetch = window.fetch;
  window.localStorage.setItem('codeRx_token', token);
  if (user) window.localStorage.setItem('codeRx_user', JSON.stringify(user));
  globalThis.window = window; globalThis.document = window.document;
  await import(appFile);
  await new Promise((r) => setTimeout(r, 2500));
  return { window, document: window.document, errors };
};

// ---- the regression this fix is for -------------------------------------
{
  const page = await boot('/business/products');
  const { window, document: d } = page;
  const visible = (el) => el && !el.hasAttribute('disabled') && !el.closest('[aria-hidden="true"]');
  const door = [...d.querySelectorAll('a,button')]
    .find((el) => /^Console$/i.test((el.textContent || '').trim()));
  check('a business route still renders the division (not the console on arrival)',
    /Every category, explained|THE CATALOGUE/i.test(d.body.innerHTML));
  check('the Console door is present on the business route', Boolean(door));
  if (door) {
    door.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 1500));
    const after = d.body.innerHTML;
    check('clicking Console from a business route opens the console',
      /PHANTOM CONTROL|Controller|Console/i.test(after) && !/Every category, explained/i.test(after),
      `hash=${window.location.hash}`);
    check('the console is reached without leaving /business',
      window.location.pathname.startsWith('/business'), window.location.pathname);
  }
}

// ---- the division itself must not have regressed ------------------------
{
  const page = await boot('/business');
  check('the division home still renders for an administrator',
    /Code Rx Society|BUSINESS SOLUTIONS/i.test(page.document.body.innerHTML));
  check('no uncaught error while rendering the division', page.errors.length === 0, page.errors[0] || '');
}

clearTimeout();
console.log(`\nCONSOLE DOOR: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
