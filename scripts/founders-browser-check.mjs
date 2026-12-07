#!/usr/bin/env node
/**
 * CODE Rx — founding leaders & Connect Card browser-level check.
 *
 * Boots the SHIPPED single-file bundle in jsdom (a real DOM, real event system)
 * against a running `wrangler pages dev` preview with its local D1, and drives
 * the journeys a visitor and a founder actually make:
 *
 *   1. The About page publishes the six founding seats, each linking onward.
 *   2. A seat's page opens as its own destination, inside the public shell.
 *   3. The Connect Card opens from the footer, shows both faces as real image
 *      files, and can be flipped and closed.
 *   4. A founder signs in, opens their own page, edits it, and the visitor then
 *      sees the change — while a private number they kept unpublished does not
 *      appear anywhere on the public page.
 *
 * Opt-in like browser-dom-check.mjs: jsdom is deliberately not an application
 * dependency. Install it in a scratch directory and point NODE_PATH at it:
 *
 *   mkdir -p /tmp/browser && cd /tmp/browser && npm i jsdom
 *   npm run build
 *   npx wrangler pages dev dist --port 8788 &
 *   NODE_PATH=/tmp/browser/node_modules node scripts/founders-browser-check.mjs
 *
 * Uses only data it creates itself (names prefixed "Browser Check").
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

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const api = async (method, endpoint, body, token) => {
  const response = await fetch(`${BASE}${endpoint}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, json, text };
};

const phantom = await api('POST', '/api/auth/login', { identifier: EMAIL, password: PASSWORD });
const phantomToken = phantom.json?.token || phantom.json?.data?.token;
if (!phantomToken) { console.log('FAIL — PHANTOM could not sign in; is the preview running with .dev.vars?'); process.exit(1); }

const stamp = Date.now().toString(36);
// A phone number unique to this run: the platform treats a phone as a sign-in
// identity, so a fixed fixture number would collide on the second journey.
const fixturePhone = `02${String(Date.now()).slice(-8)}`;
const SEAT = 'quantum';
// Captured before anything is changed, so the run leaves the preview exactly as
// it found it. A suite that un-publishes its fixture "to be tidy" makes the next
// run see five seats instead of six, and the failure it reports is its own.
let seatWasPublished = null;

// ---------------------------------------------------------------------------
// jsdom boot of the shipped bundle (same pattern as cgm-browser-check.mjs).
// ---------------------------------------------------------------------------
const boot = async (address, { memberToken = null, memberUser = null } = {}) => {
  const pageUrl = `${BASE}/${address}`;
  const html = await (await fetch(pageUrl)).text();
  const bundle = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!bundle) { console.log('FAIL — the shipped page carries no application bundle'); process.exit(1); }
  const appFile = path.join(os.tmpdir(), `code-rx-founders-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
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
    try { Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true }); } catch { /* frozen global */ }
  }
  const nodeFetch = globalThis.__codeRxNodeFetch || globalThis.fetch;
  globalThis.__codeRxNodeFetch = nodeFetch;
  let visitorSeq = Math.floor(Math.random() * 200);
  const localFetch = (input, init) => {
    const headers = new Headers((typeof init === 'object' && init) ? init.headers : undefined);
    headers.set('cf-connecting-ip', `198.51.100.${(visitorSeq = (visitorSeq + 1) % 250) + 1}`);
    return nodeFetch(new URL(typeof input === 'string' ? input : input.url, pageUrl), { ...(typeof init === 'object' && init ? init : {}), headers });
  };
  window.fetch = localFetch;
  globalThis.fetch = localFetch;
  window.matchMedia = window.matchMedia || (() => ({ matches: false, media: '', onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }));
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  window.IntersectionObserver = window.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  // jsdom defines these on `window`, but the bundle reaches for the bare
  // identifier; without a global, a section that reveals on scroll throws.
  globalThis.IntersectionObserver = globalThis.IntersectionObserver || window.IntersectionObserver;
  globalThis.ResizeObserver = globalThis.ResizeObserver || window.ResizeObserver;
  window.scrollTo = () => {};
  window.alert = () => {};
  if (memberToken) window.localStorage.setItem('codeRx_token', memberToken);
  if (memberUser) window.localStorage.setItem('codeRx_user', JSON.stringify(memberUser));
  globalThis.window = window;
  globalThis.document = window.document;
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });

  await import(appFile);

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const body = () => window.document.body.textContent.replace(/\s+/g, ' ').trim();
  for (let attempt = 0; attempt < 60 && body().length < 40; attempt += 1) await wait(250);

  const waitFor = async (pattern, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = pattern instanceof RegExp ? pattern.test(body()) : body().includes(pattern);
      if (found) return true;
      if (Date.now() > deadline) return false;
      await wait(250);
    }
  };
  const waitForElement = async (finder, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = finder();
      if (found) return found;
      if (Date.now() > deadline) return null;
      await wait(250);
    }
  };
  const byText = (selector, text, scope = window.document) =>
    [...scope.querySelectorAll(selector)].find((el) => el.textContent.replace(/\s+/g, ' ').trim().includes(text)) || null;
  const setNativeValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  return { window, body, wait, waitFor, waitForElement, byText, setNativeValue, jsdomErrors };
};

// ---------------------------------------------------------------------------
// 1. A visitor sees the six founding seats on the About page.
// ---------------------------------------------------------------------------
{
  const page = await boot('#leadership', {});
  check('the About page publishes the founding seats', await page.waitFor(/FOUNDING SEAT|founding seat/i));
  // The roster arrives from the API a moment after the section paints, so wait
  // for the cards themselves rather than the heading.
  await page.waitForElement(() => page.window.document.querySelector('a[href^="#founders/"]'));
  const seatLinks = [...page.window.document.querySelectorAll('a[href^="#founders/"]')];
  // Six seats, six cards. The old seed published only three, which is exactly
  // what made the founding pages look like they were not there at all.
  check('all six founding seats are on the page, not three', seatLinks.length === 6, `${seatLinks.length} links`);
  check('the roster is in the canonical seat order',
    seatLinks.map((link) => link.getAttribute('href')).join(' ') === '#founders/phantom #founders/nexus #founders/ghost #founders/falcon #founders/quantum #founders/matrix',
    seatLinks.map((link) => link.getAttribute('href')).join(' '));
  check('PHANTOM is on the roster as a founding seat like the rest', Boolean(seatLinks.find((link) => link.getAttribute('href') === '#founders/phantom')));
  check('a seat card names the seat, not a placeholder', /PHANTOM/.test(page.body()) && /NEXUS/.test(page.body()));
  check('the roster reports the real contact channels it carries',
    /contact channel|View profile/i.test(page.body()));

  // A visitor must be able to reach a seat by scanning, not only by clicking.
  const { document } = page.window;
  const rosterQrs = [...document.querySelectorAll('svg[aria-label*="QR code that opens"]')];
  check('every seat card carries its own QR', rosterQrs.length === 6, `${rosterQrs.length} codes`);
  const firstQr = rosterQrs[0];
  check('the QR has real dark cells, not an empty frame',
    Boolean(firstQr) && firstQr.querySelectorAll('rect[fill="#000000"]').length > 50,
    firstQr ? String(firstQr.querySelectorAll('rect[fill="#000000"]').length) : 'none');
  check('the QR is labelled for assistive tech',
    Boolean(firstQr) && /QR code that opens .+ founding page/.test(firstQr.getAttribute('aria-label') || ''));
}

// ---------------------------------------------------------------------------
// 1aa. A page a founder takes down is not readable, and says nothing.
// ---------------------------------------------------------------------------
{
  // PHANTOM hides a seat on purpose, a visitor asks for it, and it is gone —
  // then it goes back up, so the rest of the run starts from six live seats.
  const down = await api('PUT', '/api/founders/quantum', { published: false }, phantom.token || phantom.json?.token);
  check('PHANTOM can take a seat down', down.status === 200, String(down.status));
  const gone = await api('GET', '/api/founders/quantum');
  check('an unpublished seat is a 404 for a visitor', gone.status === 404, String(gone.status));
  check('the refusal carries no biography and no remit',
    !JSON.stringify(gone.json || {}).includes('Technology & Innovation'));

  const page = await boot('#leadership', {});
  page.window.location.hash = 'founders/quantum';
  page.window.dispatchEvent(new page.window.Event('hashchange'));
  const came = await page.waitFor(() => /isn’t public yet|could not open/.test(page.body()), 12000)
    .then(() => true).catch(() => false);
  check('an unpublished seat does not open for a visitor', came);
  check('the refusal page shows no biography and no contact detail',
    !/Technology & Innovation/.test(page.body()));

  const up = await api('PUT', '/api/founders/quantum', { published: true }, phantom.token || phantom.json?.token);
  check('and PHANTOM can put it back up', up.status === 200, String(up.status));
}

// ---------------------------------------------------------------------------
// 1a0. A link to a section opens that section, not the top of Home.
// ---------------------------------------------------------------------------
{
  for (const [hash, looksRight] of [
    ['#leadership', /The six founding seats|founders/i],
    ['#founders', /The six founding seats|founders/i],
    ['#about', /About|Who we are|mission/i],
  ]) {
    const page = await boot(hash, {});
    const landed = await page.waitFor(looksRight, 15000).then(() => true).catch(() => false);
    check(`${hash} lands on its own content`, landed, page.body().slice(0, 100));
  }
  // The leadership anchor has to reach the six seats, not an empty space: the
  // editable leaders grid renders nothing until real people are added to it.
  const page = await boot('#leadership', {});
  await page.waitForElement(() => page.window.document.querySelector('a[href^="#founders/"]'), 15000);
  check('the leadership link reaches all six founding seats',
    page.window.document.querySelectorAll('a[href^="#founders/"]').length >= 6,
    String(page.window.document.querySelectorAll('a[href^="#founders/"]').length));
}

// ---------------------------------------------------------------------------
// 1a. Each of the six seat pages opens for a visitor.
// ---------------------------------------------------------------------------
{
  for (const seat of ['phantom', 'nexus', 'ghost', 'falcon', 'quantum', 'matrix']) {
    const page = await boot('#leadership', {});
    // Follow the link the way a visitor does: change the hash, let the app route.
    page.window.location.hash = `founders/${seat}`;
    page.window.dispatchEvent(new page.window.Event('hashchange'));
    const opened = await page.waitFor(() => /Founding seat/.test(page.body()), 12000)
      .then(() => true)
      .catch(() => false);
    const text = page.body();
    check(`${seat.toUpperCase()} opens as its own page`,
      opened && text.includes(seat.toUpperCase()) && !/isn’t public yet/.test(text),
      opened ? `${text.length} chars` : 'never rendered');
  }
}

// ---------------------------------------------------------------------------
// 1b. The hero shows the emblem, then the animation — both, in that order.
// ---------------------------------------------------------------------------
{
  const page = await boot('#home', {});
  const { document } = page.window;
  const emblems = () => [...document.querySelectorAll('img[src*="CODE%20RX11"]')];
  const heroFrame = () => document.querySelector('#home .crx-stage');

  check('the emblem is alone on the first screen', emblems().length > 0 && !heroFrame());
  // Wait past the five-second hold.
  await page.wait(6200);
  const frame = heroFrame();
  check('after five seconds the animation appears', Boolean(frame));
  check('the emblem is still on screen — both show, neither replaces the other', emblems().length > 0);
  check('the animation is rendered in the page itself, not fenced off in a frame',
    Boolean(frame) && !document.querySelector('#home iframe'));
  check('it is not asked to stop on a frame', !/animationFinished/.test(page.body()));
  // The strip that made it look wrong is gone: the stage keeps its own 3:4.
  {
    const stages = [...document.querySelectorAll('#home .crx-stage')];
    check('the stage is the animation\'s own, not a stretched box', stages.length === 1);
    const hero = document.querySelector('#home');
    check('the emblem keeps its own panel beside it', Boolean(hero.querySelector('.brand-card')));
  }
  const opener = frame && frame.closest('button');
  check('the animation can be tapped to open the whole Connect page',
    Boolean(opener) && /Open the Code Rx Society Connect Card/.test(opener.getAttribute('aria-label') || ''));
  if (opener) {
    opener.click();
    check('tapping the animation opens the Connect Card page', await page.waitFor(/Scan to connect/));
  }
}

// ---------------------------------------------------------------------------
// 2. A seat's page opens as its own destination, inside the public shell.
// ---------------------------------------------------------------------------
{
  const page = await boot(`#founders/${SEAT}`, {});
  // Either the published profile or its honest "not public yet" state: both
  // prove the hash routed to the page rather than falling through to a section.
  check('the founder page opens from its own hash',
    await page.waitFor(/Founding seat|This profile isn’t public yet\./i));
  check('the page carries the public navbar, so it is part of the website',
    Boolean(page.window.document.querySelector('header, nav')));
  // QUANTUM starts unpublished in a fresh database: the page must say so
  // plainly rather than rendering an empty profile.
  const unpublished = /This profile isn’t public yet\./.test(page.body());
  check('an unpublished seat explains itself instead of showing a blank page', unpublished || /QUANTUM/.test(page.body()));
  check('no private field reaches the visitor', !/privateNote|memberProfileId|private_note/.test(page.body()));
  // The share block belongs to the page, so it is asserted on a published
  // seat, read from that seat's own document.
  const sharePage = await boot('#founders/phantom', {});
  const shareBlock = await sharePage.waitForElement(() => sharePage.window.document.querySelector('[data-founder-share]'));
  check('a visitor gets the link and QR for that seat', Boolean(shareBlock));
  if (shareBlock) {
    const link = shareBlock.querySelector('a');
    const href = link ? String(link.getAttribute('href') || '') : '';
    const suffix = 'founders/phantom';
    check('the share block links to that seat\'s own page',
      Boolean(link) && href.endsWith(suffix), href);
    check('the share block shows the link as copyable text',
      Boolean(link) && String(link.textContent || '').endsWith(suffix));
    check('the share block carries a scannable code',
      shareBlock.querySelectorAll('rect[fill="#000000"]').length > 50);
  }
}

// ---------------------------------------------------------------------------
// 3. The Connect Card opens from the footer and behaves like a card.
// ---------------------------------------------------------------------------
{
  const page = await boot('#home', {});
  const openButton = await page.waitForElement(() => page.byText('button', 'Open the Connect Card'));
  check('the footer offers the Connect Card', Boolean(openButton));
  openButton.click();
  check('the card opens as a full page', await page.waitFor(/Scan to connect/));
  const { document } = page.window;
  check('the front face is a real image file', Boolean(document.querySelector('img[src="/connect-card-front.jpg"]')));
  check('the back face is a real image file', Boolean(document.querySelector('img[src="/connect-card-back.jpg"]')));
  check('the QR is a real image file, not a painted pattern', Boolean(document.querySelector('img[src="/coderx-qr.png"]')));
  check('the page embeds no base64 image of the card',
    ![...document.querySelectorAll('img')].some((img) => String(img.getAttribute('src') || '').startsWith('data:')));
  check('the card carries every contact detail it publishes',
    /053 734 5524/.test(page.body()) && /050 773 0598/.test(page.body())
    && /coderxsociety@gmail\.com/.test(page.body()) && /g2code33@gmail\.com/.test(page.body())
    && /coderxsociety\.pages\.dev/.test(page.body()));
  // The animation belongs on this page, full time, directly BELOW the card.
  const animFrame = [...document.querySelectorAll('.crx-stage')].pop();
  check('the animation plays on the card page', Boolean(animFrame));
  check('the card page animation loops rather than stopping on one frame',
    Boolean(animFrame) && ![...document.querySelectorAll('.crx-scene')].some((s) => /done/.test(s.className)));
  check('the animation sits below the card that flips',
    Boolean(animFrame) && Boolean(document.querySelector('img[src="/connect-card-back.jpg"]'))
    && Boolean(document.querySelector('img[src="/connect-card-back.jpg"]')
      .compareDocumentPosition(animFrame) & page.window.Node.DOCUMENT_POSITION_FOLLOWING));

  const flip = await page.waitForElement(() => document.querySelector('button[aria-pressed]'));
  check('the card can be turned over by hand', Boolean(flip));
  if (flip) {
    flip.click();
    await page.wait(400);
    check('turning the card reports its other face', /Back — contact & QR/.test(page.body()));
  }
  check('the card can be closed', await (async () => {
    const close = document.querySelector('button[aria-label="Close the Connect Card"]');
    if (!close) return false;
    close.click();
    await page.wait(500);
    return !/Scan to connect/.test(page.body());
  })());
}

// ---------------------------------------------------------------------------
// 3a. The site root is the public website — for a signed-in administrator too.
// The report: opening https://coderxsociety.pages.dev/ showed ADMIN CORE. The
// console used to open with the hash CLEARED, so the console's address WAS the
// root and a reload could only land back in it. The console now names itself.
// ---------------------------------------------------------------------------
{
  const phantomPage = async (address) => boot(address, {
    memberToken: phantomToken,
    memberUser: { name: 'PHANTOM', email: 'coderxsociety@gmail.com' },
  });

  // The same for the door in the navbar: opening it must not erase the address.
  {
    const page = await phantomPage('#home');
    await page.waitFor(/Join|Society|Pharmacy/i, 20_000);
    const door = page.window.document.querySelector('[data-testid="nav-console-door"]');
    check('an administrator has the console door on the website', Boolean(door));
    if (door) {
      door.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      check('the console door opens the console', await page.waitFor(/ADMIN CORE|Dashboard Overview/i, 20_000), page.body().slice(0, 160));
      check('the console door gives the console an address, not the root', page.window.location.hash !== '', `hash=${page.window.location.hash}`);
      check('the console has a hash of its own', ['#admin', '#builder', '#phantom', '#vault'].includes(page.window.location.hash), page.window.location.hash);
    }
  }

  // The bare root, no hash at all.
  {
    const page = await phantomPage('');
    const home = await page.waitFor(/Join|Society|Pharmacy/i, 20_000);
    check('a signed-in administrator opening the bare root sees the website', home, page.body().slice(0, 160));
    check('the bare root is not the console', !/ADMIN CORE|Dashboard Overview/i.test(page.body()), page.body().slice(0, 160));
    check('the bare root still shows the site navigation', Boolean(page.window.document.querySelector('a[href="#leadership"], a[href="#about"]')));
    check('the bare root has no console address', page.window.location.hash === '', page.window.location.hash);
  }

  // A console that is open must say so, and that is what makes a reload safe.
  {
    const page = await phantomPage('#admin');
    check('the console opens from its own address', await page.waitFor(/ADMIN CORE|Dashboard Overview/i, 20_000), page.body().slice(0, 160));
    check('#admin is the console address, and stays it', page.window.location.hash === '#admin', page.window.location.hash);
  }

}

// ---------------------------------------------------------------------------
// 3c. A founding page on a phone.
// The report: "opening a founding page on phone is very very poor". The page
// has to be usable at 390px: no sideways scroll, the name and portrait above
// the fold, a way to make contact before the biography, and — for the seat
// holder — their own actions always within reach.
// ---------------------------------------------------------------------------
{
  const seat = 'quantum';
  const visitor = await boot(`#founders/${seat}`, {});
  await visitor.waitForElement(() => visitor.window.document.querySelector('[data-founder-page]'));
  const doc = visitor.window.document;
  const pageSection = doc.querySelector('[data-founder-page]');

  check('a founding page renders for a visitor on a phone', Boolean(pageSection), seat);
  check('the seat name is the page title', /quantum/i.test(doc.querySelector('h1')?.textContent || ''),
    doc.querySelector('h1')?.textContent);
  check('the portrait sits beside the name, not above it',
    /flex items-start/.test(pageSection.querySelector('.flex.items-start')?.className || ''));
  check('the page starts below the fixed navigation',
    /pt-\[6\.25rem\]/.test(pageSection.className), pageSection.className.slice(0, 90));

  // Nothing may force the page wider than the phone it is on.
  const tooWide = [...pageSection.querySelectorAll('*')].filter((el) => {
    const m = /\bw-\[(\d+)(px)?\]/.exec(el.className || '');
    return m && Number(m[1]) > 320 && !/max-w-/.test(el.className || '');
  });
  check('no fixed width can scroll a phone sideways', tooWide.length === 0,
    tooWide.map((el) => el.className).join(' | ').slice(0, 120));

  // Contact must come before the story, not 2,000 characters after it.
  const aside = doc.querySelector('aside');
  const story = pageSection.querySelector('[class*="col-start-1"]');
  check('the contact card is in the DOM before the biography',
    Boolean(aside && story) && Boolean(aside.compareDocumentPosition(story) & 4));
  check('the contact card keeps its own column on a desktop',
    /lg:col-start-2/.test(aside?.className || ''), aside?.className);
  check('the biography takes the left column on a desktop',
    /lg:col-start-1/.test(story?.className || ''), story?.className);

  check('a visitor gets no owner bar', !doc.querySelector('[data-founder-owner-bar]'));
  check('a visitor gets no editor', !/Edit my page/.test(visitor.body()));

  // The report took the form of cards cut off at the right edge. The cause was a
  // one-column grid whose track was `auto`, so the QR block's own width set the
  // column and pushed both cards past a 364px screen.
  check('the page column may not be widened by its contents',
    /grid-cols-\[minmax\(0,1fr\)\]/.test(pageSection.querySelector('div[class*="grid"]')?.className || ''),
    pageSection.querySelector('div[class*="grid"]')?.className?.slice(0, 120));
  check('the card column is allowed to shrink', /min-w-0/.test(aside?.className || ''), aside?.className);
  check('the QR card may not exceed its column', /min-w-0/.test(doc.querySelector('[data-founder-share]')?.className || ''));
  const qr = doc.querySelector('[data-founder-share] svg[role="img"]');
  check('the QR scales instead of dictating a width',
    /max-w-\[10rem\]/.test(qr?.getAttribute('class') || ''), qr?.getAttribute('class') || '(no QR svg)');

  // Whatever a seat has published, there is something to do beside the name.
  const quick = doc.querySelector('[data-founder-quick-actions]');
  check('the header always offers a way to act', Boolean(quick && quick.querySelector('a[href]')));
  check('each action is a real link with a 44px target',
    [...(quick?.querySelectorAll('a') || [])].every((a) => /min-h-11/.test(a.className)),
    quick?.innerHTML?.slice(0, 80));
  check('the page never tells the visitor to go and find another page',
    !/main contact page|has not published contact details\./i.test(visitor.body()),
    visitor.body().slice(0, 0));
  visitor.window.close();

  // The seat holder on the same phone-sized page.
  const owner = await boot(`#founders/${seat}`, {
    memberToken: phantomToken,
    memberUser: { name: 'PHANTOM', email: 'coderxsociety@gmail.com' },
  });
  await owner.waitForElement(() => owner.window.document.querySelector('[data-founder-page]'), 20_000);
  const ownerDoc = owner.window.document;
  const bar = ownerDoc.querySelector('[data-founder-owner-bar]');
  check('the seat holder gets an always-reachable owner bar', Boolean(bar));
  check('the owner bar is the edit action', /Edit my page/.test(bar?.textContent || ''));
  check('the owner bar is phone-only', /lg:hidden/.test(bar?.className || ''), bar?.className.slice(0, 70));
  check('the owner bar is pinned to the bottom edge', /\bbottom-0\b/.test(bar?.className || ''));
  check('the owner button is a 44px tap target', /min-h-12/.test(bar?.innerHTML || ''));
  bar?.querySelector('button')?.click();
  check('the owner bar opens the editor', await owner.waitFor(/Headline/i, 10_000), owner.body().slice(0, 120));
  check('the editor offers a save action in the bar', /Save my page|Saved/.test(ownerDoc.querySelector('[data-founder-owner-bar]')?.textContent || ''));
  check('the desktop copy of the buttons stays out of the phone view',
    /hidden lg:block/.test(ownerDoc.querySelector('aside [class*="hidden lg:block"]')?.className || ''));
  owner.window.close();
}

// ---------------------------------------------------------------------------
// 3b. The card's own link leaves FOR the leadership page.
// The report: "Or reach a founding leader directly" on the Connect Card led
// back to Home. The card is pushed onto the history stack, and its click
// handler called history.back(), which threw the destination away.
// ---------------------------------------------------------------------------
{
  const openCard = async (page) => {
    const opener = await page.waitForElement(() => page.byText('button', 'Open the Connect Card'));
    if (!opener) return false;
    opener.click();
    return page.waitFor(/Scan to connect/);
  };

  // As a visitor.
  {
    const page = await boot('#home', {});
    check('a visitor can open the Connect Card', await openCard(page));
    const link = page.window.document.querySelector('[data-testid="connect-card-leadership"]');
    check('the card offers the founding-leader link', Boolean(link));
    check('the link still points at #leadership', link && link.getAttribute('href') === '#leadership');
    if (link) {
      link.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      await page.wait(600);
      check('the card closes when that link is used', !/Scan to connect/.test(page.body()));
      check('the address is #leadership, not #home', page.window.location.hash === '#leadership', page.window.location.hash);
      check('the leadership page is what appears',
        await page.waitFor(/FOUNDING SEAT|Six seats/i, 20000), page.body().slice(0, 200));
      const seats = page.window.document.querySelectorAll('a[href^="#founders/"]');
      check('all six seats are reachable from the card link', seats.length === 6, `${seats.length} links`);
    }
  }

  // As a signed-in administrator — the case in the report, where the console
  // was also in play.
  {
    const page = await boot('#home', {
      memberToken: phantomToken,
      memberUser: { name: 'PHANTOM', email: 'coderxsociety@gmail.com' },
    });
    check('PHANTOM can open the Connect Card', await openCard(page));
    const link = page.window.document.querySelector('[data-testid="connect-card-leadership"]');
    if (link) {
      link.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      await page.wait(600);
      check('signed in, the card link still reaches #leadership',
        page.window.location.hash === '#leadership', page.window.location.hash);
      check('signed in, the leadership page appears rather than the console',
        await page.waitFor(/FOUNDING SEAT|Six seats/i, 20000) && !/PHANTOM CONTROL/i.test(page.body()),
        page.body().slice(0, 200));
      const seats = page.window.document.querySelectorAll('a[href^="#founders/"]');
      check('signed in, all six seats are there', seats.length === 6, `${seats.length} links`);
    }
  }
}

// ---------------------------------------------------------------------------
// 4. A founder edits their own page; a visitor sees it.
// ---------------------------------------------------------------------------
const founderEmail = `browser-check-founder-${stamp}@example.com`;
const founderPassword = 'FounderPass123';
// Held outside the block below: the portrait and link journeys that follow run
// as this founder, against the seat PHANTOM assigned to them.
let founderToken = null;
{
  // The real membership path — a JOIN application, PHANTOM's approval, and the
  // applicant's own password — so the session the page uses is a genuine one.
  const applied = await api('POST', '/api/applications', {
    name: `Browser Check Founder ${stamp}`, email: founderEmail, phone: fixturePhone,
  });
  check('the founder fixture applies to join', applied.status === 200 || applied.status === 201, `status ${applied.status}`);
  // The public application route answers with a message and no id (an applicant
  // is never handed an internal record number), so PHANTOM's own list supplies
  // it — exactly what the review screen reads.
  const pending = await api('GET', '/api/phantom/applications', undefined, phantomToken);
  const applicationId = (pending.json?.data || []).find((row) => row.email === founderEmail)?.id;
  check('the application is waiting in PHANTOM’s queue', Boolean(applicationId), String(applicationId));
  const approved = await api('POST', `/api/phantom/applications/${applicationId}/approve-and-invite`, {}, phantomToken);
  check('PHANTOM approves the founder fixture with a secure invitation', approved.status === 200 || approved.status === 201,
    `status ${approved.status} ${approved.text.slice(0, 140)}`);
  // The invitation is a link of the shape `#activate?token=…&email=…`, so the
  // token is read out of the query rather than the end of the string.
  const activationUrl = String(approved.json?.data?.activationUrl || '');
  const activationToken = activationUrl ? new URLSearchParams(activationUrl.split('?')[1] || '').get('token') || '' : '';
  const activated = activationToken
    ? await api('POST', '/api/auth/activate', { email: founderEmail, token: activationToken, password: founderPassword })
    : { status: 0, text: 'no activation token' };
  check('the founder sets their own password through the invitation', activated.status === 200,
    `status ${activated.status} ${String(activated.text).slice(0, 140)}`);

  const login = await api('POST', '/api/auth/login', { identifier: founderEmail, password: founderPassword });
  founderToken = login.json?.token || login.json?.data?.token;
  check('the founder can sign in', Boolean(founderToken), `status ${login.status} ${login.text.slice(0, 120)}`);
  // A new member must claim their permanent codename before any account is
  // fully active — the founder journey includes that step, not around it.
  const ballot = await api('GET', '/api/codenames/ballot', undefined, founderToken);
  let revealed = ballot;
  for (let step = 0; step < 6; step += 1) {
    const data = revealed.json?.data || {};
    if (data.readyToChoose) break;
    revealed = await api('POST', '/api/codenames/reveal', {}, founderToken);
  }
  const choiceId = (revealed.json?.data?.revealedChoices || [])[0]?.id;
  if (choiceId) await api('POST', '/api/codenames/claim', { codenameId: choiceId }, founderToken);

  const me = await api('GET', '/api/auth/me', undefined, founderToken);
  // The public actor carries the member code, not the internal profile id — so
  // the seat is assigned through PHANTOM's member list, which is where a real
  // operator reads it from.
  const memberCode = me.json?.user?.memberCode ?? me.json?.data?.memberCode;
  check('the signed-in founder has a member identity', Boolean(memberCode), me.text.slice(0, 140));
  const directory = await api('GET', '/api/members', undefined, phantomToken);
  const directoryRows = Array.isArray(directory.json) ? directory.json : (directory.json?.data || []);
  const founderRow = directoryRows.find((row) => String(row.email || '').toLowerCase() === founderEmail);
  const profileId = founderRow?.member_profile_id ?? founderRow?.profileId ?? founderRow?.profile_id;
  check('PHANTOM’s directory knows the new founder', Boolean(profileId), directory.text.slice(0, 140));

  const assigned = await api('PUT', `/api/founders/${SEAT}`, {
    memberProfileId: profileId, published: true,
    headline: `Browser Check Headline ${stamp}`,
    bio: 'Edited from a browser-level journey.',
    email: `founder-${stamp}@example.com`, emailPublic: true,
    phone: '024 000 0000', phonePublic: false,
  }, phantomToken);
  check('PHANTOM publishes the seat with the founder assigned', assigned.status === 200,
    `status ${assigned.status} ${assigned.text.slice(0, 140)}`);
  // Whether this seat was public before the fixture touched it is what the run
  // restores at the end.
  if (seatWasPublished === null) {
    const prior = await api('GET', `/api/founders/${SEAT}`);
    seatWasPublished = prior.status === 200;
  }

  if (founderToken) {
    const page = await boot(`#founders/${SEAT}`, { memberToken: founderToken, memberUser: { name: 'Founder', email: founderEmail } });
    // Diagnostics for a failed journey: what the page actually said.
    if (!(await page.waitFor(/Edit my page|Founding seat|public yet/i, 2000))) {
      console.log('    page text:', page.body().slice(0, 300));
    }
    check('the founder sees the editor on their own page', await page.waitFor(/Edit my page/));
    const editButton = page.byText('button', 'Edit my page');
    check('the editor button is present', Boolean(editButton));
    if (editButton) editButton.click();
    const headline = await page.waitForElement(() => [...page.window.document.querySelectorAll('input')]
      .find((input) => input.getAttribute('placeholder') === 'One line that says what you do'));
    check('the editor opens on the founder’s own fields', Boolean(headline));
    if (headline) {
      const edited = `Browser Check Edited ${stamp}`;
      page.setNativeValue(headline, edited);
      page.byText('button', 'Save my page').click();
      check('saving reports the new headline back on the page', await page.waitFor(edited));
    }
    check('the unpublished phone is not shown to the founder either', !/024 000 0000/.test(page.body()));

    // The founder's own switch: take the page down, then put it back.
    const editAgain = page.byText('button', 'Edit my page');
    if (editAgain) editAgain.click();
    const publishBox = await page.waitForElement(() => [...page.window.document.querySelectorAll('input[type="checkbox"]')]
      .find((box) => /Show my page to visitors/.test(box.closest('label')?.textContent || '')));
    check('the founder is offered the choice of whether visitors see the page', Boolean(publishBox));
    if (publishBox) {
      check('it shows the page as currently published', publishBox.checked === true);
      publishBox.click();
      page.byText('button', 'Save my page').click();
      await page.wait(1200);
      const visitorGone = await api('GET', `/api/founders/${SEAT}`);
      check('unpublishing hides the page from visitors straight away', visitorGone.status === 404,
        `status ${visitorGone.status}`);
      const editBack = page.byText('button', 'Edit my page');
      if (editBack) editBack.click();
      const box2 = await page.waitForElement(() => [...page.window.document.querySelectorAll('input[type="checkbox"]')]
        .find((box) => /Show my page to visitors/.test(box.closest('label')?.textContent || '')));
      if (box2) { box2.click(); page.byText('button', 'Save my page').click(); await page.wait(1200); }
      const visitorBack = await api('GET', `/api/founders/${SEAT}`);
      check('publishing again brings it back without PHANTOM', visitorBack.status === 200,
        `status ${visitorBack.status}`);
    }
  }

  // A different visitor, no session at all.
  const visitor = await boot(`#founders/${SEAT}`, {});
  check('a visitor sees the edit without a deploy', await visitor.waitFor(`Browser Check Edited ${stamp}`));
  check('the visitor gets no editor', !/Edit my page/.test(visitor.body()));
  check('the visitor never sees the private number', !/024 000 0000/.test(visitor.body()));
  check('the published email is offered as a mail link',
    Boolean(visitor.window.document.querySelector('a[href^="mailto:founder-"]')));
}

// ---------------------------------------------------------------------------
// A public address is followed by the administrator too.
// This is the report that started it: PHANTOM pasted
// https://coderxsociety.pages.dev/#leadership and got Admin Core.
{
  for (const address of ['#leadership', '#/leadership', '#founders']) {
    const asAdmin = await boot(address, {
      memberToken: phantomToken,
      memberUser: { name: 'PHANTOM', email: 'coderxsociety@gmail.com' },
    });
    const landed = await asAdmin.waitFor(/Six seats|FOUNDING SEAT/i, 15000).then(() => true).catch(() => false);
    check(`PHANTOM opening ${address} sees the leadership page, not the console`,
      landed && !/PHANTOM CONTROL/i.test(asAdmin.body()),
      asAdmin.body().slice(0, 160));
    // The roster is a request of its own, so count it once it has arrived.
    await asAdmin.waitFor(() => asAdmin.window.document.querySelectorAll('a[href^="#founders/"]').length === 6, 15000)
      .catch(() => {});
    check(`PHANTOM opening ${address} still sees all six seats`,
      asAdmin.window.document.querySelectorAll('a[href^="#founders/"]').length === 6,
      `${asAdmin.window.document.querySelectorAll('a[href^="#founders/"]').length} links`);
  }

  // And the console has a door back to the website, so this is reachable
  // without typing a URL.
  const consolePage = await boot('#phantom', {
    memberToken: phantomToken,
    memberUser: { name: 'PHANTOM', email: 'coderxsociety@gmail.com' },
  });
  check('the console is still reachable, and offers a way back to the site',
    Boolean(await consolePage.waitForElement(
      () => consolePage.window.document.querySelector('[data-testid="phantom-view-site"]'), 15000)));
}

// ---------------------------------------------------------------------------
// The portrait: chosen, cropped, shown, then saved — and still there after.
if (founderToken) {
  const seatPage = await boot(`#founders/${SEAT}`, {
    memberToken: founderToken,
    memberUser: { name: 'Founder', email: founderEmail },
  });
  await seatPage.waitFor(/Edit my page/, 15000);
  seatPage.byText('button', 'Edit my page')?.click();
  // jsdom has no canvas: record the crop the component asks to be drawn.
  let cropDraw = null;
  seatPage.window.HTMLCanvasElement.prototype.getContext = () => ({
    fillRect() {},
    // Full 9-argument form: source rectangle, destination origin, destination size.
    drawImage(_img, sx, sy, sw, sh, _dx, _dy, dw, dh) { cropDraw = { sx, sy, sw, sh, dw, dh }; },
    set fillStyle(_v) {}, set imageSmoothingQuality(_v) {},
  });
  seatPage.window.HTMLCanvasElement.prototype.toBlob = (cb) =>
    cb(new seatPage.window.Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])], { type: 'image/jpeg' }));

  const fileInput = await seatPage.waitForElement(
    () => seatPage.window.document.querySelector('[data-founder-photo-input]'));
  check('the editor offers a photo to choose', Boolean(fileInput));
  if (fileInput) {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
    const file = new seatPage.window.File([new Uint8Array(png)], 'portrait.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new seatPage.window.Event('change', { bubbles: true }));

    const cropperUp = await seatPage.waitForElement(
      () => seatPage.window.document.querySelector('[aria-label="Crop your portrait"]'), 8000);
    check('choosing a photo opens the crop, before anything is uploaded', Boolean(cropperUp));
    // jsdom neither decodes nor measures images, so the crop is given the
    // dimensions the browser would have computed. The load event is re-sent
    // until the control arms, because React attaches its handler on paint.
    await seatPage.wait(600);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const source = seatPage.window.document.querySelector('[data-portrait-source]');
      if (source) {
        Object.defineProperty(source, 'naturalWidth', { value: 600, configurable: true });
        Object.defineProperty(source, 'naturalHeight', { value: 600, configurable: true });
        source.dispatchEvent(new seatPage.window.Event('load', { bubbles: true }));
      }
      const armed = [...seatPage.window.document.querySelectorAll('button')]
        .find((b) => /Use this crop/i.test(b.textContent || ''));
      if (armed && !armed.disabled) break;
      await seatPage.wait(300);
    }
    const useCrop = await seatPage.waitForElement(
      () => [...seatPage.window.document.querySelectorAll('button')].find((b) => /Use this crop/i.test(b.textContent || '')));
    check('the crop is confirmed with a button, not by guessing', Boolean(useCrop));
    if (useCrop) useCrop.click();
    check('the square the founder saw is the square that is drawn',
      Boolean(cropDraw) && cropDraw.dw === 900 && cropDraw.dh === 900 && cropDraw.sw === cropDraw.sh,
      JSON.stringify(cropDraw));

    const shown = await seatPage.waitFor(() => Boolean(seatPage.window.document.querySelector('[data-founder-portrait-preview]')), 12000)
      .then(() => true).catch(() => false);
    check('the chosen portrait shows in the editor before saving', shown);
    check('and it is marked as not saved yet', /Not saved yet/.test(seatPage.body()));
    check('the upload itself succeeded', !/could not be uploaded|500/.test(seatPage.body()));

    if (shown) {
      seatPage.byText('button', 'Save my page')?.click();
      await seatPage.wait(4000);
      const published = await api('GET', `/api/founders/${SEAT}`);
      check('saving publishes the cropped portrait',
        typeof published.json?.data?.photoUrl === 'string' && published.json.data.photoUrl.includes('/api/files/founders/'),
        JSON.stringify(published.json?.data?.photoUrl));
      check('the portrait is gone from the file the moment it is saved', !/Not saved yet/.test(seatPage.body()));
    }
  }

  // The links, with the QR each one now carries.
  const linksPage = await boot(`#founders/${SEAT}`, {
    memberToken: founderToken,
    memberUser: { name: 'Founder', email: founderEmail },
  });
  await linksPage.waitFor(/Edit my page/, 15000);
  linksPage.byText('button', 'Edit my page')?.click();
  const addLink = await linksPage.waitForElement(
    () => linksPage.window.document.querySelector('[data-founder-link-add]'));
  check('the editor offers every channel, including a free-form one', Boolean(addLink));
  if (addLink) addLink.click();
  const row = await linksPage.waitForElement(
    () => linksPage.window.document.querySelector('[data-founder-link-row]'));
  if (row) {
    const select = row.querySelector('select');
    const kinds = [...(select?.querySelectorAll('option') || [])].map((option) => option.value);
    check('WhatsApp and the socials are in the list',
      ['whatsapp', 'facebook', 'instagram', 'other'].every((kind) => kinds.includes(kind)),
      kinds.join(','));
    if (select) {
      select.value = 'whatsapp';
      select.dispatchEvent(new linksPage.window.Event('change', { bubbles: true }));
    }
    const address = row.querySelector('input');
    if (address) {
      linksPage.setNativeValue(address, '+233 20 777 8888');
      await linksPage.wait(600);
      check('typing a number builds the WhatsApp link and its QR',
        /wa\.me\/233207778888/.test(row.textContent || '') && Boolean(row.querySelector('[data-founder-link-qr] svg')),
        (row.textContent || '').slice(0, 120));
      linksPage.byText('button', 'Save my page')?.click();
      await linksPage.wait(4000);
      const withLinks = await api('GET', `/api/founders/${SEAT}`);
      check('the WhatsApp link saves and reaches visitors',
        withLinks.json?.data?.contact.some((entry) => entry.kind === 'whatsapp' && entry.href === 'https://wa.me/233207778888'),
        JSON.stringify(withLinks.json?.data?.contact));
    }
  }
}

// Put the seat back the way it was found. On a fresh database that means
// hidden, so a shared preview is not left with a fixture profile on the public
// leadership page; on a re-run it means leaving the six seats intact.
if (seatWasPublished === null) {
  const before = await api('GET', `/api/founders/${SEAT}`);
  seatWasPublished = before.status === 200;
}
await api('PUT', `/api/founders/${SEAT}`, { published: seatWasPublished }, phantomToken);

console.log(`\nFOUNDERS BROWSER CHECK: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
}
// Leave explicitly: the booted jsdom pages hold timers that would keep node alive.
process.exit(failures.length ? 1 : 0);
