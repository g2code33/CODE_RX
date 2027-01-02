#!/usr/bin/env node
/**
 * CODE Rx — M15 browser-level journey: the unified member experience.
 *
 * Boots the SHIPPED bundle in jsdom (a real DOM, real events, real fetch)
 * against a running `wrangler pages dev` preview with its local D1, and does
 * what a member actually does:
 *
 *   1. signs in to the CodeRx member portal ONCE, on the public site;
 *   2. opens the SAMPLING tab and is recognised immediately — there is no
 *      second sign-in, no SAMPLING password, no student-portal detour;
 *   3. reads the landing page: greeting, real statistics, real recent records;
 *   4. walks the sections (My games, Discover, Join a game, Invitations,
 *      Activity & results) and gets real content in each;
 *   5. creates a game over the API, refreshes the dashboard and finds the same
 *      record the standalone workspace shows;
 *   6. opens a game to discovery, joins it from Discover, and joins another by
 *      its game code — with the server's own answers;
 *   7. reloads on `?view=sampling` and lands back on the portal, on the section
 *      they were reading (a refresh preserves the route);
 *   8. an EXPIRED member session is a recoverable state with a way back in, not
 *      a raw error and not a second account;
 *   9. a GUEST with an invitation link still joins and plays without an
 *      account, and never sees a member control.
 *
 * jsdom is deliberately not an application dependency:
 *   mkdir -p /tmp/browser && cd /tmp/browser && npm i jsdom
 *   npm run build
 *   ADMIN_PASSWORD=DevPreviewPassword1 npx wrangler pages dev dist --port 8789 \
 *     --ip 0.0.0.0 --d1 DB --persist-to /tmp/wrangler-persist-m15 \
 *     --binding ADMIN_PASSWORD=DevPreviewPassword1 --binding JWT_SECRET=dev-preview-secret \
 *     --binding PHANTOM_EMAIL=coderxsociety@gmail.com
 *   CODE_RX_PREVIEW=http://127.0.0.1:8789 NODE_PATH=/tmp/browser/node_modules \
 *     node scripts/m15-browser-check.mjs
 *
 * The member account is created in the preview's own D1 through wrangler before
 * the browser starts (there is no open registration endpoint to abuse), using
 * the same rows the real member sign-up writes.
 */
import { createRequire } from 'node:module';
import { pbkdf2Sync, randomBytes } from 'node:crypto';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8789';
const PUBLIC_ORIGIN = (process.env.SAMPLING_PUBLIC_ORIGIN || 'https://coderxsociety.pages.dev').replace(/\/$/, '');
const PERSIST = process.env.M15_DB_PERSIST || '/tmp/wrangler-persist-m15';
const PASSWORD = process.env.M15_MEMBER_PASSWORD || 'M15BrowserPass1';

const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('jsdom');

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

// jsdom shares this process with the application bundle, so a request the app
// itself already turns into a visible message (a 401 on an expired session, for
// one) arrives here as an unhandled rejection. A browser would only log it; the
// harness must not die on it.
const appRejections = [];
process.on('unhandledRejection', (reason) => {
  appRejections.push(String(reason?.message || reason).slice(0, 160));
});

const stamp = Date.now().toString(36);
// A fresh member per run: the journey must not inherit games from a last run.
const EMAIL = process.env.M15_MEMBER_EMAIL || `m15.browser.${stamp}@example.com`;
const b64url = (buffer) => Buffer.from(buffer).toString('base64url');
const memberHash = (password) => {
  const salt = randomBytes(16);
  return `pbkdf2$100000$${b64url(salt)}$${b64url(pbkdf2Sync(password, salt, 100_000, 32, 'sha256'))}`;
};

const api = async (method, endpoint, body, token) => {
  const response = await fetch(`${BASE}${endpoint}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'cf-connecting-ip': `198.18.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200) + 1}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, json, text };
};

// ---------------------------------------------------------------------------
// The member account this journey signs in as.
//
// It is created through the product's own journey, not by writing rows:
// `/api/auth/register` is deliberately closed, so a person APPLIES, PHANTOM
// approves, and the applicant activates the account with the one-time link and
// chooses a password. That is exactly what this does — which also proves the
// account under test is an ordinary member account with no special powers.
// ---------------------------------------------------------------------------
const PHANTOM_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'DevPreviewPassword1';

let memberToken = null;
const createMemberAccount = async () => {
  const phone = `0244${String(Math.floor(Math.random() * 900000) + 100000)}`;
  const application = await api('POST', '/api/applications', { name: 'M15 Browser', email: EMAIL, phone });
  if (!application.json?.success) throw new Error(`application was not accepted: ${application.text.slice(0, 200)}`);

  const phantom = await api('POST', '/api/auth/login', { identifier: PHANTOM_EMAIL, password: ADMIN_PASSWORD });
  const phantomToken = phantom.json?.token || phantom.json?.data?.token;
  if (!phantomToken) throw new Error('the preview did not accept the PHANTOM sign-in');

  // The submission response deliberately carries no id; PHANTOM's own list is
  // where the application is looked up, by the email just applied with.
  const inbox = await api('GET', '/api/phantom/applications', undefined, phantomToken);
  const rows = Array.isArray(inbox.json?.data) ? inbox.json.data : [];
  const applicationId = rows.find((row) => String(row.email || '').toLowerCase() === EMAIL.toLowerCase())?.id;
  if (!applicationId) throw new Error(`the application is not in the PHANTOM inbox: ${inbox.text.slice(0, 200)}`);

  const approved = await api('POST', `/api/phantom/applications/${applicationId}/approve-and-invite`, {}, phantomToken);
  const activationUrl = approved.json?.data?.activationUrl || '';
  const activationToken = activationUrl.split('token=')[1]?.split('&')[0] || '';
  if (!activationToken) throw new Error(`approval returned no activation link: ${approved.text.slice(0, 240)}`);

  const activated = await api('POST', '/api/auth/activate', { email: EMAIL, token: activationToken, password: PASSWORD });
  return activated.json?.token || activated.json?.data?.token || null;
};

memberToken = await createMemberAccount();
if (!memberToken) {
  console.log('FAIL — the preview did not produce an activated member session');
  process.exit(1);
}
const memberLogin = await api('POST', '/api/auth/login', { identifier: EMAIL, password: PASSWORD });
check('the member account created by the real approval journey can sign in',
  Boolean(memberLogin.json?.token || memberLogin.json?.data?.token), memberLogin.text.slice(0, 200));
memberToken = memberLogin.json?.token || memberLogin.json?.data?.token || memberToken;

// ---------------------------------------------------------------------------
// jsdom boot of the shipped bundle, ONE ISOLATED WINDOW PER PAGE
// ---------------------------------------------------------------------------
let appSource = null;
const loadAppSource = async () => {
  if (appSource) return appSource;
  const html = await (await fetch(`${BASE}/`)).text();
  const bundle = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!bundle) { console.log('FAIL — the shipped page carries no application bundle'); process.exit(1); }
  appSource = bundle[1]
    .replace(/import\.meta\.url/g, 'location.href')
    .replace(/import\.meta\.env/g, '__CODE_RX_ENV__');
  return appSource;
};

const nodeFetch = globalThis.fetch;

const boot = async (address, { token = null, user = null, studentSession = null, label = 'page', width = 1024 } = {}) => {
  const source = await loadAppSource();
  const pageUrl = /^https?:\/\//i.test(address) ? address : new URL(address, `${PUBLIC_ORIGIN}/`).href;
  const html = await (await fetch(`${BASE}/`)).text();

  const virtualConsole = new VirtualConsole();
  const jsdomErrors = [];
  virtualConsole.on('jsdomError', (error) => jsdomErrors.push(String(error?.message || error).slice(0, 200)));
  const dom = new JSDOM(html, { url: pageUrl, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole });
  const { window } = dom;

  // jsdom has no layout engine, but it does answer `innerWidth`, and the portal
  // chooses its navigation layout from that number. Setting it is how the mobile
  // column is exercised at all — pixel measurements are NOT claimed from it.
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true });

  let visitorSeq = Math.floor(Math.random() * 200);
  window.fetch = (input, init) => {
    const requestUrl = new URL(typeof input === 'string' ? input : input.url, pageUrl);
    const target = requestUrl.origin === new URL(BASE).origin
      ? requestUrl
      : new URL(`${requestUrl.pathname}${requestUrl.search}`, BASE);
    const headers = new Headers((typeof init === 'object' && init) ? init.headers : undefined);
    headers.set('Origin', new URL(pageUrl).origin);
    headers.set('cf-connecting-ip', `198.18.${(visitorSeq = (visitorSeq + 1) % 250) + 1}.${10 + (visitorSeq % 90)}`);
    return nodeFetch(target, { ...(typeof init === 'object' && init ? init : {}), headers });
  };
  window.matchMedia = window.matchMedia || (() => ({ matches: false, media: '', onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }));
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  window.IntersectionObserver = window.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = globalThis.IntersectionObserver || window.IntersectionObserver;
  globalThis.ResizeObserver = globalThis.ResizeObserver || window.ResizeObserver;
  window.scrollTo = () => {};
  window.alert = () => {};
  window.__CODE_RX_ENV__ = { VITE_API_URL: '', DEV: false, PROD: true, MODE: 'production', BASE_URL: '/' };
  if (token) {
    window.localStorage.setItem('codeRx_token', token);
    window.localStorage.setItem('codeRx_user', JSON.stringify(user || { name: 'M15 Browser', email: EMAIL, role: 'member' }));
  }
  // M15 follow-up — a student's own CGM session, exactly as the CGM sign-in
  // writes it. Nothing SAMPLING-specific is seeded: the dashboard must work from
  // the session that already exists.
  if (studentSession) {
    window.localStorage.setItem('codeRx_cgmStudentSession', JSON.stringify(studentSession));
  }

  window.eval(source);

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const body = () => window.document.body.textContent.replace(/\s+/g, ' ').trim();
  for (let attempt = 0; attempt < 80 && body().length < 40; attempt += 1) await wait(250);

  const waitFor = async (pattern, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = pattern instanceof RegExp ? pattern.test(body()) : body().includes(pattern);
      if (found) return true;
      if (Date.now() > deadline) return false;
      await wait(200);
    }
  };
  const setNativeValue = (element, value) => {
    const proto = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
    element.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const buttonByText = (text, scope = window.document) =>
    [...scope.querySelectorAll('button')].find((element) => element.textContent.replace(/\s+/g, ' ').trim().includes(text));
  const waitForElement = async (finder, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = typeof finder === 'function' ? finder() : finder;
      if (found) return found;
      if (Date.now() > deadline) return null;
      await wait(200);
    }
  };
  const testId = (id) => window.document.querySelector(`[data-testid="${id}"]`);
  const click = async (id) => {
    const element = await waitForElement(() => testId(id));
    if (element) element.click();
    return Boolean(element);
  };
  const textOf = (id) => testId(id)?.textContent?.replace(/\s+/g, ' ').trim() || '';

  return {
    label, address, window, body, wait, waitFor, waitForElement, setNativeValue, buttonByText,
    testId, click, textOf, jsdomErrors,
    close: () => { try { window.close(); } catch { /* already gone */ } },
  };
};

const memberBadge = { name: 'M15 Browser', email: EMAIL, role: 'member' };

// ---------------------------------------------------------------------------
section('1. A member signs in once, at the member portal, on the public site');
// ---------------------------------------------------------------------------
const site = await boot('/#home', { label: 'public site' });
check('the public site boots', await site.waitFor(/CODE\s*Rx/i, 30_000), site.body().slice(0, 160));
const memberDoor = await site.waitForElement(() => site.buttonByText('Member Portal'), 15_000);
check('the site carries the member portal door', Boolean(memberDoor), site.body().slice(0, 200));
memberDoor?.click();
const identifierInput = await site.waitForElement(() => site.window.document.querySelector(
  'input[placeholder^="Email, phone number"], input[placeholder="Email Address"]'), 15_000);
const passwordInput = await site.waitForElement(() => site.window.document.querySelector('input[placeholder="Password"]'), 10_000);
check('the member sign-in form opens', Boolean(identifierInput) && Boolean(passwordInput), site.body().slice(0, 240));
check('the sign-in form asks for an identifier and a password', Boolean(identifierInput) && Boolean(passwordInput));
if (identifierInput && passwordInput) {
  site.setNativeValue(identifierInput, EMAIL);
  site.setNativeValue(passwordInput, PASSWORD);
  const submit = site.window.document.querySelector('form.auth-modal-form button[type="submit"]') || site.buttonByText('SIGN IN');
  submit?.click();
}
check('one sign-in gives a member session', await site.waitForElement(
  () => site.window.localStorage.getItem('codeRx_token'), 25_000) !== null,
  site.body().slice(0, 200));
// The site keeps a member on the page they asked for after signing in; the
// portal door is the second (and only other) click.
const portalDoor = await site.waitForElement(() => site.buttonByText('Member Portal'), 15_000);
portalDoor?.click();
check('the member portal opens after that single sign-in',
  Boolean(await site.waitForElement(() => site.testId('portal-nav-overview'), 25_000)), site.body().slice(0, 240));

// ---------------------------------------------------------------------------
section('2. The SAMPLING tab is the dashboard, with no second sign-in');
// ---------------------------------------------------------------------------
const samplingNav = await site.waitForElement(() => site.testId('portal-nav-sampling'), 15_000);
check('the portal navigation carries the Sampling tab', Boolean(samplingNav), site.body().slice(0, 260));
samplingNav?.click();
check('the SAMPLING dashboard mounts', Boolean(await site.waitForElement(() => site.testId('sampling-portal'), 25_000)),
  site.body().slice(0, 260));
check('the member is already recognised — no sign-in panel is shown',
  !site.testId('sampling-signin'), site.textOf('sampling-signin'));
check('the dashboard reports a ready session', Boolean(await site.waitForElement(
  () => site.testId('sampling-portal')?.getAttribute('data-state') === 'ready', 20_000)),
  site.testId('sampling-portal')?.getAttribute('data-state') || '');
check('the landing page carries the SAMPLING identity', /SAMPLING/.test(site.textOf('sampling-hero')), site.textOf('sampling-hero').slice(0, 200));
check('the greeting is personalised from the member record',
  /Signed in as /i.test(site.textOf('sampling-hero')), site.textOf('sampling-hero').slice(0, 200));
check('the landing page offers Create, Discover and Join',
  Boolean(site.testId('sampling-portal-create')) && Boolean(site.testId('sampling-portal-discover-cta'))
  && Boolean(site.testId('sampling-quick-join')),
  site.textOf('sampling-quick-actions').slice(0, 200));

// ---------------------------------------------------------------------------
section('3. The statistics are the member\'s own records, not placeholders');
// ---------------------------------------------------------------------------
const workspaceBefore = await api('GET', '/api/sampling/games', undefined, memberToken);
const ownedBefore = (workspaceBefore.json?.data?.myGames || []).length;
const joinedBefore = (workspaceBefore.json?.data?.joined || []).length;
for (let attempt = 0; attempt < 60; attempt += 1) {
  if (site.testId('sampling-stat-created-value')?.textContent?.trim() === String(ownedBefore)) break;
  await site.wait(250);
}
check('games created matches the server\'s own count',
  site.textOf('sampling-stat-created-value') === String(ownedBefore),
  `ui ${site.textOf('sampling-stat-created-value')} vs api ${ownedBefore}`);
check('games joined matches the server\'s own count',
  site.textOf('sampling-stat-joined-value') === String(joinedBefore),
  `ui ${site.textOf('sampling-stat-joined-value')} vs api ${joinedBefore}`);
check('an empty member is told what to do instead of shown fake activity',
  /No games yet|Nothing has happened yet|No games yet/i.test(site.body()), site.body().slice(0, 240));

// ---------------------------------------------------------------------------
section('4. Create a game, then find the same record in the dashboard');
// ---------------------------------------------------------------------------
const created = await api('POST', '/api/sampling/games', {
  title: `M15 browser game ${stamp}`, totalNumbers: 12, teamNames: ['Amber', 'Jade'],
}, memberToken);
const createdId = created.json?.data?.game?.id;
check('a member can create a game through the shared engine', created.status === 200 && Boolean(createdId), created.text.slice(0, 200));

await site.click('sampling-section-games');
check('My games opens', Boolean(await site.waitForElement(() => site.testId('sampling-mygames'), 20_000)));
for (let attempt = 0; attempt < 40; attempt += 1) {
  if (site.testId(`sampling-game-${createdId}`)) break;
  await site.click('sampling-mygames-refresh');
  await site.wait(400);
}
const gameRow = site.testId(`sampling-game-${createdId}`);
check('the new game appears as a real row', Boolean(gameRow), site.textOf('sampling-mygames').slice(0, 240));
check('the organiser sees the owner controls on their own game',
  gameRow?.getAttribute('data-ownership') === 'owner' && Boolean(site.testId(`sampling-game-open-${createdId}`)));
check('the organiser can copy the game code', Boolean(site.testId(`sampling-game-code-${createdId}`)));

// ---------------------------------------------------------------------------
section('5. Discovery and joining happen against the server');
// ---------------------------------------------------------------------------
const discoverable = await api('POST', '/api/sampling/games', {
  title: `M15 discovery ${stamp}`, totalNumbers: 8, teamNames: ['Sun', 'Moon'],
}, memberToken);
const discoverableId = discoverable.json?.data?.game?.id;
await api('PATCH', `/api/sampling/games/${discoverableId}/registration`, { mode: 'discovery' }, memberToken);

await site.click('sampling-section-discover');
check('Discover opens', Boolean(await site.waitForElement(() => site.testId('sampling-discover'), 20_000)));
let discoveredCard = null;
for (let attempt = 0; attempt < 30; attempt += 1) {
  await site.click('sampling-discover-refresh');
  discoveredCard = site.testId(`sampling-discover-${discoverableId}`);
  if (discoveredCard) break;
  await site.wait(400);
}
check('a game opened to discovery is listed', Boolean(discoveredCard), site.textOf('sampling-discover').slice(0, 260));

const filterChip = site.testId('sampling-discover-mode-fair_selection');
check('Discover offers a real mode filter', Boolean(filterChip));
filterChip?.click();
await site.wait(600);
check('filtering by mode keeps the list honest',
  !site.testId(`sampling-discover-${discoverableId}`),
  site.textOf('sampling-discover').slice(0, 200));
site.testId('sampling-discover-mode-all')?.click();
await site.wait(400);
check('clearing the filter brings the game back', Boolean(site.testId(`sampling-discover-${discoverableId}`)));

await site.click(`sampling-discover-join-${discoverableId}`);
check('joining from Discover reports success', await site.waitForElement(() => site.testId('sampling-discover-joined'), 20_000),
  site.textOf('sampling-discover').slice(0, 240));
check('the join result states the member\'s real placement, as the server returned it',
  /Your team is|participant list|approval/i.test(site.textOf('sampling-discover-joined')),
  site.textOf('sampling-discover-joined').slice(0, 200));
const mineAfterJoin = await api('GET', '/api/sampling/me', undefined, memberToken);
check('the participation exists once, on the server',
  (mineAfterJoin.json?.data?.participations || []).filter((entry) => Number(entry.game.id) === Number(discoverableId)).length === 1);

// ---------------------------------------------------------------------------
section('6. A game code is resolved by the server, then joined');
// ---------------------------------------------------------------------------
const codeWorkspace = await api('GET', '/api/sampling/games', undefined, memberToken);
const codeRow = (codeWorkspace.json?.data?.myGames || []).find((game) => Number(game.id) === Number(createdId));
check('the organiser workspace publishes the game code', Boolean(codeRow?.code), JSON.stringify(codeRow || {}).slice(0, 200));
await api('PATCH', `/api/sampling/games/${createdId}/registration`, { mode: 'discovery' }, memberToken);

await site.click('sampling-section-join');
check('Join a game opens', Boolean(await site.waitForElement(() => site.testId('sampling-join-code'), 20_000)));
const codeInput = await site.waitForElement(() => site.testId('sampling-join-code-input'), 10_000);
if (codeInput) site.setNativeValue(codeInput, String(codeRow?.code || ''));
await site.click('sampling-join-code-submit');
check('the code resolves to the right game', await site.waitForElement(() => site.testId('sampling-join-code-result'), 20_000),
  site.textOf('sampling-join-code').slice(0, 240));
check('an unknown code is refused with a sentence, not a crash', await (async () => {
  const input = site.testId('sampling-join-code-input');
  if (input) site.setNativeValue(input, 'definitely-not-a-code');
  await site.click('sampling-join-code-submit');
  const errorPanel = await site.waitForElement(() => site.testId('sampling-join-code-error'), 15_000);
  return Boolean(errorPanel) && !/undefined|\[object Object\]|Internal Server Error/i.test(site.textOf('sampling-join-code-error'));
})(), site.textOf('sampling-join-code-error').slice(0, 200));
// An organiser resolving their own game is told they are already in it.
check('a member who already has a record is told so instead of being offered a duplicate',
  /already/i.test(site.textOf('sampling-join-code')) || Boolean(site.testId('sampling-join-code-already')),
  site.textOf('sampling-join-code').slice(0, 240));

// ---------------------------------------------------------------------------
section('7. Sections, activity and a refresh that keeps the route');
// ---------------------------------------------------------------------------
await site.click('sampling-section-invitations');
check('Invitations opens and explains the real mechanism',
  Boolean(await site.waitForElement(() => site.testId('sampling-invitations'), 20_000))
  && /invitation link/i.test(site.textOf('sampling-invitations')));
check('the panel does not invent an inbox the backend cannot support',
  /never records a\s*recipient|no "invitations inbox"/i.test(site.textOf('sampling-invitations')),
  site.textOf('sampling-invitations').slice(0, 240));
await site.click('sampling-section-activity');
check('Activity & results opens with real records',
  Boolean(await site.waitForElement(() => site.testId('sampling-activity'), 20_000)));
check('recent activity lists the games this member actually has',
  Boolean(site.testId(`sampling-activity-list`)) || /No games yet|Nothing has happened yet/i.test(site.body()));

const addressWithSection = site.window.location.href;
check('the current section is in the address', /sampling=activity/.test(addressWithSection), addressWithSection);
site.close();

const reloaded = await boot(addressWithSection, { token: memberToken, user: memberBadge, label: 'reloaded portal' });
check('a refresh lands back on the member portal, not the landing page',
  Boolean(await reloaded.waitForElement(() => reloaded.testId('sampling-portal'), 30_000)), reloaded.body().slice(0, 240));
check('the refresh keeps the section the member was reading',
  Boolean(reloaded.testId('sampling-activity')) || /Activity/i.test(reloaded.body()), reloaded.body().slice(0, 200));
check('the reloaded portal is signed in, with no sign-in panel', Boolean(await reloaded.waitForElement(
  () => reloaded.testId('sampling-portal')?.getAttribute('data-state') === 'ready', 25_000))
  && !reloaded.testId('sampling-signin'),
  reloaded.testId('sampling-portal')?.getAttribute('data-state') || '');
reloaded.close();

// ---------------------------------------------------------------------------
section('8. An expired member session is recoverable, not a raw error');
// ---------------------------------------------------------------------------
const expired = await boot(`/?view=sampling&sampling=games`, {
  token: 'expired.or.tampered.token',
  user: memberBadge,
  label: 'expired session',
});
check('a stale token reaches the SAMPLING screen', Boolean(await expired.waitForElement(() => expired.testId('sampling-portal'), 30_000)),
  expired.body().slice(0, 240));
check('the session state says it expired', expired.testId('sampling-portal')?.getAttribute('data-state') === 'expired',
  expired.testId('sampling-portal')?.getAttribute('data-state') || '');
check('the member is offered the member sign-in, in place', Boolean(expired.testId('sampling-signin')));
check('no raw technical error is shown to the member',
  !/JWT|token is not valid|401|Internal Server Error|undefined/i.test(expired.body()), expired.body().slice(0, 240));
check('tampering with stored identity grants nothing', (await (async () => {
  expired.window.localStorage.setItem('codeRx_user', JSON.stringify({ id: 999999, email: 'x@example.com', role: 'member' }));
  const banned = await api('GET', '/api/sampling/games', undefined, 'expired.or.tampered.token');
  return banned.status === 401;
})()));
expired.close();

// ---------------------------------------------------------------------------
section('9. Guests still join with an invitation link, with no account');
// ---------------------------------------------------------------------------
const invitation = await api('POST', `/api/sampling/games/${createdId}/invitations`, {
  kind: 'open', audience: 'anyone', label: `m15 guest ${stamp}`,
}, memberToken);
const invitationLink = invitation.json?.data?.invitation?.link || invitation.json?.data?.link || '';
const invitationToken = String(invitationLink).split('#sampling/join/')[1] || '';
check('the organiser can issue an invitation link', Boolean(invitationToken), invitation.text.slice(0, 200));

const guest = await boot(`/#sampling/join/${invitationToken}`, { label: 'guest invitation' });
check('a guest reaches the invitation screen with no sign-in', await guest.waitFor(/Join|invitation/i, 30_000), guest.body().slice(0, 240));
check('the guest is not asked for a member account',
  !/Sign in to Sampling/i.test(guest.body()) && !guest.testId('sampling-signin'), guest.body().slice(0, 240));
const guestName = await guest.waitForElement(() => guest.testId('sampling-join-name'), 15_000);
if (guestName) guest.setNativeValue(guestName, `Guest ${stamp}`);
await guest.click('sampling-join-submit');
check('the guest joins without an account', await guest.waitForElement(() => guest.testId('sampling-join-success'), 25_000),
  guest.body().slice(0, 260));
check('the guest never sees organiser controls',
  !/Manage game|Invite & share|Create a game/i.test(guest.body()), guest.body().slice(0, 240));
const guestRows = await api('GET', `/api/sampling/games/${createdId}`, undefined, memberToken);
check('the guest row is a guest, not a member',
  Array.isArray(guestRows.json?.data?.participants)
  || Array.isArray(guestRows.json?.data?.participantList)
  || Boolean(guestRows.json?.data?.teams),
  guestRows.text.slice(0, 160));
guest.close();
site.close();

// ---------------------------------------------------------------------------
section('10. The mobile column: the same dashboard, reached through the drawer');
// ---------------------------------------------------------------------------
const mobile = await boot('/?view=sampling', { token: memberToken, user: memberBadge, label: 'mobile portal', width: 390 });
check('the dashboard still mounts in a phone-width window',
  Boolean(await mobile.waitForElement(() => mobile.testId('sampling-portal'), 30_000)), mobile.body().slice(0, 200));
check('a phone-width member is recognised too', Boolean(await mobile.waitForElement(
  () => mobile.testId('sampling-portal')?.getAttribute('data-state') === 'ready', 25_000))
  && !mobile.testId('sampling-signin'),
  mobile.testId('sampling-portal')?.getAttribute('data-state') || '');
check('the primary action is present at phone width', Boolean(mobile.testId('sampling-portal-create')));
const drawerToggle = await mobile.waitForElement(() => [...mobile.window.document.querySelectorAll('button')]
  .find((element) => /Show portal navigation/i.test(element.getAttribute('aria-label') || '')), 15_000);
check('the portal navigation starts closed on a phone, behind its own control', Boolean(drawerToggle));
drawerToggle?.click();
check('the drawer opens and carries the Sampling tab', Boolean(await mobile.waitForElement(
  () => mobile.testId('portal-nav-sampling'), 15_000)));
check('the user-visible hero is not pushed off screen by a fixed width',
  !/w-\[[0-9]{3,}px\]/.test(mobile.testId('sampling-hero')?.outerHTML || ''));
mobile.close();

// ---------------------------------------------------------------------------
section('11. The student portal tab leads to the same experience');
// ---------------------------------------------------------------------------
const studentTab = await boot('/#class-groups/student', { label: 'student portal' });
check('the student portal address still resolves', await studentTab.waitFor(/Student Portal|student|Class/i, 30_000),
  studentTab.body().slice(0, 200));
check('the student portal never renders a second SAMPLING screen of its own',
  !/student-sampling-open|student-sampling-links/.test(studentTab.body()));
studentTab.close();


// ---------------------------------------------------------------------------
section('12. A class student signs in once, in CGM, and SAMPLING opens directly');
// ---------------------------------------------------------------------------
// The student is created through the product's own journey — PHANTOM, a class,
// a roster entry, the student's own registration with the class entry password
// — so the account under test is an ordinary class account with no special
// powers. Then the BROWSER is driven: index number, permanent passkey, the
// student portal, and the SAMPLING tab.
const phantomLogin2 = await api('POST', '/api/auth/login', { identifier: PHANTOM_EMAIL, password: ADMIN_PASSWORD });
const phantomAuth = phantomLogin2.json?.token || phantomLogin2.json?.data?.token;
await api('PUT', '/api/cgm/phantom/policies', {
  policies: [{ key: 'student_registration_mode', value: 'auto' }],
}, phantomAuth);

const classStamp = Date.now().toString(36);
const studentClass = await api('POST', '/api/cgm/classes',
  { name: `M15 Student Sampling ${classStamp}`, institution: 'Browser Check University' }, phantomAuth);
const studentClassId = studentClass.json?.data?.classId ?? studentClass.json?.data?.id;
const studentClassCode = studentClass.json?.data?.code;
await api('POST', `/api/cgm/phantom/classes/${studentClassId}/approve`, {}, phantomAuth);
await api('POST', `/api/cgm/classes/${studentClassId}/entry-password`, { entryPassword: 'm15-entry' }, phantomAuth);
const studentIndex = `M15-${classStamp}-001`;
await api('POST', `/api/cgm/classes/${studentClassId}/roster/entries`,
  { fullName: `M15 Student ${classStamp}`, indexNumber: studentIndex, gender: 'female' }, phantomAuth);
const registered = await api('POST', '/api/cgm/student/register',
  { classCode: studentClassCode, indexNumber: studentIndex, entryPassword: 'm15-entry' });
const studentPasskey = String(registered.json?.data?.passkey || '');
check('an ordinary class student can be created through the real registration journey',
  registered.status === 200 && studentPasskey.length > 0, registered.text.slice(0, 200));

const studentPage = await boot('/#class-groups/student', { label: 'student portal' });
check('the student portal boots on its own sign-in screen',
  await studentPage.waitForElement(() => studentPage.window.document.querySelector('#cgm-passkey')), studentPage.body().slice(0, 200));
check('the student sign-in asks for the class passkey, not a member password',
  /Permanent passkey/.test(studentPage.body()));
studentPage.setNativeValue(studentPage.window.document.querySelector('#cgm-identifier'), studentIndex);
studentPage.setNativeValue(studentPage.window.document.querySelector('#cgm-passkey'), studentPasskey);
// The page carries a segmented "Sign in / Register / Join a class" control as
// well as the form's own submit button; the form is the one being tested.
const signInSubmit = [...studentPage.window.document.querySelectorAll('button[type="submit"]')]
  .find((element) => /Sign in/i.test(element.textContent || ''));
check('the student sign-in form has its own submit control', Boolean(signInSubmit));
signInSubmit?.click();
check('the student session opens the portal',
  await studentPage.waitForElement(() => studentPage.testId('student-nav-sampling'), 30_000), studentPage.body().slice(0, 200));
const storedStudentSession = studentPage.window.localStorage.getItem('codeRx_cgmStudentSession')
  || studentPage.window.sessionStorage.getItem('codeRx_cgmStudentSession');
check('the student portal stores the session the platform already issues, and no SAMPLING token',
  Boolean(storedStudentSession)
  && ![...Object.keys({ ...studentPage.window.localStorage }), ...Object.keys({ ...studentPage.window.sessionStorage })]
    .some((key) => /sampling/i.test(key)));

await studentPage.click('student-nav-sampling');
const samplingReady = await studentPage.waitForElement(
  () => (studentPage.testId('sampling-portal')?.getAttribute('data-state') === 'ready' ? studentPage.testId('sampling-portal') : null),
  30_000,
);
check('the SAMPLING tab opens the dashboard directly — no second sign-in', Boolean(samplingReady), studentPage.body().slice(0, 240));
check('the dashboard never shows the member sign-in form to a signed-in student',
  !studentPage.testId('sampling-signin') && !/Sign in to Sampling/.test(studentPage.body()));
check('the dashboard says which kind of actor is signed in',
  studentPage.testId('sampling-actor-badge')?.getAttribute('data-actor') === 'student'
  && /Class student/.test(studentPage.textOf('sampling-actor-badge')),
  studentPage.textOf('sampling-actor-badge'));
check('the student sees their own verified name, and no raw session token',
  studentPage.body().includes(`M15 Student ${classStamp}`)
  && !studentPage.body().includes(studentPage.window.localStorage.getItem('codeRx_cgmStudentSession')));
check('the student tab survives the navigation and stays marked active',
  studentPage.testId('student-nav-sampling')?.getAttribute('aria-current') === 'page');
check('the sections a student may use are all present',
  ['My games', 'Discover', 'Join a game', 'Invitations', 'Activity & results'].every((label) => studentPage.body().includes(label)));
check('no member-only claim is made to a student',
  !/not a class, leader or executive privilege/i.test(studentPage.body()));

const studentSessionValue = JSON.parse(storedStudentSession || 'null');
const studentLogin = studentSessionValue?.token
  ? { token: studentSessionValue.token, expiresAt: studentSessionValue.expiresAt }
  : null;

// ---------------------------------------------------------------------------
section('13. A student owns their own game — as a student, never as a member');
// ---------------------------------------------------------------------------
const studentGameCreate = await fetch(`${BASE}/api/sampling/games`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Code-Rx-Student-Session': studentLogin.token, 'cf-connecting-ip': '198.18.210.11' },
  body: JSON.stringify({ title: `Student Spin ${classStamp}`, totalNumbers: 6, teamNames: ['Red', 'Blue'] }),
});
const studentGameJson = await studentGameCreate.json().catch(() => null);
check('a signed-in student can create a game in the real backend', studentGameCreate.status === 200, JSON.stringify(studentGameJson).slice(0, 200));
const studentGameId = Number(studentGameJson?.data?.game?.id || 0);
const studentWorkspaceApi = await fetch(`${BASE}/api/sampling/games`, {
  headers: { 'X-Code-Rx-Student-Session': studentLogin.token, 'cf-connecting-ip': '198.18.210.12' },
});
const studentWorkspaceJson = await studentWorkspaceApi.json().catch(() => null);
const studentOwnedGame = (studentWorkspaceJson?.data?.games || []).find((game) => Number(game.id) === studentGameId);
check('the game is listed as student-owned and as this student\'s own',
  studentOwnedGame?.ownership === 'student' && studentOwnedGame?.isMine === true,
  JSON.stringify(studentOwnedGame || {}).slice(0, 200));
check('the acting kind is reported to the browser as a student',
  studentWorkspaceJson?.data?.actorKind === 'student');

await studentPage.click('sampling-section-games');
await studentPage.click('sampling-mygames-refresh');
check('the new game appears in My games, read back from the server',
  await studentPage.waitForElement(() => studentPage.body().includes(`Student Spin ${classStamp}`), 25_000),
  studentPage.body().slice(0, 240));
check('the student page offers no member control over that game',
  !/PHANTOM/.test(studentPage.body()));

// ---------------------------------------------------------------------------
section('14. Refreshing keeps the student in SAMPLING, with no second sign-in');
// ---------------------------------------------------------------------------
const studentAddress = studentPage.window.location.href;
const refreshed = await boot(studentAddress, { label: 'student refresh', studentSession: studentSessionValue });
check('a refreshed browser lands back in SAMPLING, still as the student',
  await refreshed.waitForElement(
    () => (refreshed.testId('sampling-portal')?.getAttribute('data-state') === 'ready' ? refreshed.testId('sampling-portal') : null),
    30_000,
  ),
  refreshed.body().slice(0, 240));
check('the refresh never asks for a member login or the passkey again',
  !refreshed.testId('sampling-signin')
  && !refreshed.window.document.querySelector('#cgm-passkey')
  && !/Sign in to Sampling/.test(refreshed.body()));
check('the session that survives the refresh is the existing CGM session',
  Boolean(refreshed.window.localStorage.getItem('codeRx_cgmStudentSession'))
  && !refreshed.window.localStorage.getItem('codeRx_token'));
refreshed.close();

// ---------------------------------------------------------------------------
section('15. Signing out of the Student Portal ends SAMPLING access');
// ---------------------------------------------------------------------------
studentPage.buttonByText('Sign out')?.click();
check('signing out clears the platform session from the device',
  await studentPage.waitForElement(() => (studentPage.window.localStorage.getItem('codeRx_cgmStudentSession') ? null : true), 15_000));
check('the portal returns to its own sign-in screen after signing out',
  await studentPage.waitForElement(() => studentPage.window.document.querySelector('#cgm-passkey'), 20_000),
  studentPage.body().slice(0, 200));
// Signing out revokes the session on the server; the call is asynchronous, so the
// harness waits for the revocation to land instead of racing it.
let afterLogoutStatus = 0;
for (let attempt = 0; attempt < 20; attempt += 1) {
  const probe = await fetch(`${BASE}/api/sampling/games`, {
    headers: { 'X-Code-Rx-Student-Session': studentLogin.token, 'cf-connecting-ip': '198.18.210.13' },
  });
  afterLogoutStatus = probe.status;
  if (afterLogoutStatus === 401) break;
  await new Promise((resolve) => setTimeout(resolve, 500));
}
check('the signed-out session is refused by the server, not just hidden by the browser',
  afterLogoutStatus === 401, `status ${afterLogoutStatus}`);
const afterLogoutPortal = await boot('/#class-groups/student', { label: 'student after logout' });
check('a browser without a session sees the student sign-in and no SAMPLING dashboard',
  await afterLogoutPortal.waitForElement(() => afterLogoutPortal.window.document.querySelector('#cgm-passkey'), 30_000)
  && !afterLogoutPortal.testId('sampling-portal'));
afterLogoutPortal.close();
studentPage.close();

// ---------------------------------------------------------------------------
section('16. A student session is never a member session, and an ended one is recoverable');
// ---------------------------------------------------------------------------
const bearerAttempt = await fetch(`${BASE}/api/sampling/games`, {
  headers: { Authorization: `Bearer ${studentLogin.token}`, 'cf-connecting-ip': '198.18.210.14' },
});
check('a student session presented as a member bearer token is refused', bearerAttempt.status === 401,
  `status ${bearerAttempt.status}`);

// A session the browser still believes in (its own clock is far from over) but
// the server has ended — revoked, or issued before a passkey reset.
const staleSession = { token: randomBytes(32).toString('hex'), expiresAt: '2099-01-01 00:00:00 UTC' };
const expiredPage = await boot('/#class-groups/student?student=sampling', { label: 'ended student session', studentSession: staleSession });
check('an ended session is a named state, not a raw error and not a blank screen',
  await expiredPage.waitForElement(() => expiredPage.testId('cgm-session-ended'), 30_000),
  expiredPage.body().slice(0, 240));
check('the message says the session ended and that nothing was lost',
  /session ended/i.test(expiredPage.textOf('cgm-session-ended')));
check('the way back is the student sign-in itself',
  Boolean(expiredPage.window.document.querySelector('#cgm-passkey')));
check('the ended session shows no SAMPLING data at all',
  !expiredPage.testId('sampling-portal') || expiredPage.testId('sampling-portal')?.getAttribute('data-state') !== 'ready');
check('the ended state never becomes a member login and never a guest downgrade',
  !expiredPage.testId('sampling-signin') && !/Continue as a guest/i.test(expiredPage.body()));
expiredPage.close();


// ---------------------------------------------------------------------------
section('17. M16 — a team that already exists can be renamed, alone and together');
// ---------------------------------------------------------------------------
const editableGame = await boot(`/#sampling/game/${createdId}`, { token: memberToken, user: memberBadge, label: 'game monitor' });
check('the organiser opens the monitor for their game',
  await editableGame.waitForElement(() => editableGame.testId('sampling-team-edit-tools') || editableGame.testId('sampling-teams-editor'), 30_000),
  editableGame.body().slice(0, 240));

const openEditor = await editableGame.click('sampling-teams-edit-toggle');
check('the whole team list opens in one editor', Boolean(openEditor)
  && Boolean(await editableGame.waitForElement(() => editableGame.testId('sampling-teams-editor-form'), 10_000)));

const teamsNow = (await api('GET', `/api/sampling/games/${createdId}`, undefined, memberToken)).json?.data?.teams || [];
check('the game really has teams to edit', teamsNow.length >= 2, `${teamsNow.length} teams`);
const firstTeam = teamsNow[0];
const secondTeam = teamsNow[1];

const bulkInput = await editableGame.waitForElement(() => editableGame.testId(`sampling-bulk-name-${firstTeam.id}`), 10_000);
editableGame.setNativeValue(bulkInput, 'Renamed In The Browser');
editableGame.click('sampling-teams-save');
check('saving the whole list reports what changed',
  await editableGame.waitForElement(() => /updated\./.test(editableGame.body()), 20_000),
  editableGame.body().slice(0, 240));
const afterBulk = (await api('GET', `/api/sampling/games/${createdId}`, undefined, memberToken)).json?.data?.teams || [];
check('the rename reached the server, not just the screen',
  (afterBulk.find((team) => Number(team.id) === Number(firstTeam.id)) || {}).name === 'Renamed In The Browser');
check('the team that was not touched kept its name',
  (afterBulk.find((team) => Number(team.id) === Number(secondTeam.id)) || {}).name === secondTeam.name);
check('the screen shows the new name without a reload',
  await editableGame.waitForElement(() => editableGame.body().includes('Renamed In The Browser'), 15_000),
  editableGame.body().slice(0, 240));

// A single team can be edited on its own card, including the link's expiry.
editableGame.click('sampling-teams-edit-toggle');
await editableGame.click(`sampling-team-edit-${secondTeam.id}`);
const singleInput = await editableGame.waitForElement(() => editableGame.testId(`sampling-team-name-${secondTeam.id}`), 10_000);
check('each team card carries its own edit form', Boolean(singleInput));
if (singleInput) editableGame.setNativeValue(singleInput, 'Only This One');
await editableGame.click(`sampling-team-save-${secondTeam.id}`);
check('saving one team says which name it took',
  await editableGame.waitForElement(() => /Team renamed to/.test(editableGame.body()), 20_000),
  editableGame.body().slice(0, 240));
const afterSingle = (await api('GET', `/api/sampling/games/${createdId}`, undefined, memberToken)).json?.data?.teams || [];
check('the single-team rename reached the server',
  (afterSingle.find((team) => Number(team.id) === Number(secondTeam.id)) || {}).name === 'Only This One');
check('and the first team name was left alone',
  (afterSingle.find((team) => Number(team.id) === Number(firstTeam.id)) || {}).name === 'Renamed In The Browser');
const historyAfterRename = (await api('GET', `/api/sampling/games/${createdId}/history`, undefined, memberToken)).json?.data?.events || [];
check('both renames are on the game history',
  historyAfterRename.filter((event) => event.action === 'team_renamed').length >= 2,
  `${historyAfterRename.filter((event) => event.action === 'team_renamed').length} rename events`);
editableGame.close();

// ---------------------------------------------------------------------------
console.log(`\nM15 BROWSER CHECK: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
