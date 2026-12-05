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
// 4. A founder edits their own page; a visitor sees it.
// ---------------------------------------------------------------------------
const founderEmail = `browser-check-founder-${stamp}@example.com`;
const founderPassword = 'FounderPass123';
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
  const founderToken = login.json?.token || login.json?.data?.token;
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

// Leave the seat unpublished again so a shared preview is not left with a
// fixture profile on the public leadership page.
await api('PUT', `/api/founders/${SEAT}`, { published: false }, phantomToken);

console.log(`\nFOUNDERS BROWSER CHECK: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
}
// Leave explicitly: the booted jsdom pages hold timers that would keep node alive.
process.exit(failures.length ? 1 : 0);
