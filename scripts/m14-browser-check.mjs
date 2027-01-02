#!/usr/bin/env node
/**
 * CODE Rx — M14 browser-level journey: Splash Studio + Storage Management.
 *
 * Boots the SHIPPED single-file bundle in jsdom (a real DOM, real events, real
 * fetch) against a running `wrangler pages dev` preview with its local D1 and
 * R2 binding, and does what the two audiences actually do:
 *
 *   1. PHANTOM signs in, opens PHANTOM Control and finds Storage Management;
 *   2. the Overview states provider capacity as Unavailable — and never invents
 *      one — while showing the platform allocation that IS known;
 *   3. the Creators, Files, Cleanup Centre, Analytics, Provider Resources and
 *      Audit sections all render from live data;
 *   4. an organizer opens a game, walks into the Splash Studio, writes a title,
 *      saves the draft and publishes it;
 *   5. a TEAM LINK in its own isolated window then shows that published Splash;
 *   6. the organizer edits the draft WITHOUT publishing — the team page keeps
 *      showing the published title, which is the whole point of the split;
 *   7. publishing again moves the team page to the new revision.
 *
 * jsdom is deliberately not an application dependency:
 *   mkdir -p /tmp/browser && cd /tmp/browser && npm i jsdom
 *   npm run build
 *   ADMIN_PASSWORD=... npx wrangler pages dev dist --port 8789 --d1 DB --persist-to /tmp/wrangler-persist
 *   CODE_RX_PREVIEW=http://127.0.0.1:8789 NODE_PATH=/tmp/browser/node_modules node scripts/m14-browser-check.mjs
 */
import { createRequire } from 'node:module';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8789';
const PUBLIC_ORIGIN = (process.env.SAMPLING_PUBLIC_ORIGIN || 'https://coderxsociety.pages.dev').replace(/\/$/, '');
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
const section = (title) => console.log(`\n== ${title}`);

const stamp = Date.now().toString(36);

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
  return { status: response.status, json, text, headers: response.headers };
};

const login = await api('POST', '/api/auth/login', { identifier: EMAIL, password: PASSWORD });
const memberToken = login.json?.token || login.json?.data?.token;
if (!memberToken) {
  console.log('FAIL — the preview did not accept the PHANTOM sign-in');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// jsdom boot of the shipped bundle, ONE ISOLATED WINDOW PER PAGE
// ---------------------------------------------------------------------------
let appSource = null;
const loadAppSource = async () => {
  if (appSource) return appSource;
  const html = await (await fetch(`${BASE}/#sampling`)).text();
  const bundle = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!bundle) { console.log('FAIL — the shipped page carries no application bundle'); process.exit(1); }
  appSource = bundle[1]
    .replace(/import\.meta\.url/g, 'location.href')
    .replace(/import\.meta\.env/g, '__CODE_RX_ENV__');
  return appSource;
};

const nodeFetch = globalThis.fetch;

const boot = async (address, { memberToken: token = null, label = 'page' } = {}) => {
  const source = await loadAppSource();
  const pageUrl = /^https?:\/\//i.test(address) ? address : new URL(address, `${PUBLIC_ORIGIN}/`).href;
  const html = await (await fetch(`${BASE}/`)).text();

  const virtualConsole = new VirtualConsole();
  const jsdomErrors = [];
  virtualConsole.on('jsdomError', (error) => jsdomErrors.push(String(error?.message || error).slice(0, 200)));
  const dom = new JSDOM(html, { url: pageUrl, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole });
  const { window } = dom;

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
    window.localStorage.setItem('codeRx_user', JSON.stringify({ name: 'PHANTOM', email: EMAIL, role: 'phantom', isPhantom: true }));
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

  return {
    label, address, window, body, wait, waitFor, waitForElement, setNativeValue, buttonByText,
    testId, click, jsdomErrors,
    close: () => { try { window.close(); } catch { /* already gone */ } },
  };
};

// ---------------------------------------------------------------------------
section('1. PHANTOM signs in and finds Storage Management in PHANTOM Control');
// ---------------------------------------------------------------------------
const admin = await boot('#phantom', { memberToken, label: 'phantom console' });
check('the PHANTOM console boots', await admin.waitFor(/PHANTOM/i, 30_000), admin.body().slice(0, 200));

const nav = await admin.waitForElement(() => admin.buttonByText('Storage Management'), 20_000);
check('PHANTOM Control carries a Storage Management entry', Boolean(nav), admin.body().slice(0, 240));
nav && nav.click();
check('opening it renders the storage centre', await admin.waitForElement(() => admin.testId('storage-management'), 25_000),
  admin.body().slice(0, 240));
check('the Overview is the first thing shown', Boolean(admin.testId('storage-overview')));
check('all ten sections are offered',
  ['overview', 'creators', 'capacity', 'files', 'cleanup', 'policies', 'alerts', 'analytics', 'resources', 'audit']
    .every((id) => Boolean(admin.testId(`storage-section-${id}`))));

// ---------------------------------------------------------------------------
section('2. The Overview tells the truth about capacity');
// ---------------------------------------------------------------------------
const overviewText = admin.testId('storage-overview')?.textContent?.replace(/\s+/g, ' ').trim() || '';
check('provider capacity is shown as Unavailable, not as a number',
  /Provider capacity\s*Unavailable/.test(overviewText), overviewText.slice(0, 220));
check('the reason is stated in the interface itself',
  /does not report bucket capacity/i.test(overviewText), overviewText.slice(0, 260));
check('the platform allocation — the figure that IS known — is displayed',
  /Platform allocation/.test(overviewText) && /\d/.test(overviewText));
check('consumption is shown against that allocation', /Consumed/.test(overviewText));

// ---------------------------------------------------------------------------
section('3. The other sections render live data');
// ---------------------------------------------------------------------------
for (const [id, marker] of [
  ['creators', /Default allowance|No creator has stored/],
  ['files', /Files & Assets|No files match/],
  ['cleanup', /Preview a run/],
  ['analytics', /Usage over time/],
  ['resources', /Provider:/],
  ['audit', /Append-only/],
]) {
  await admin.click(`storage-section-${id}`);
  const rendered = await admin.waitForElement(() => admin.testId(`storage-${id}`), 20_000);
  const text = admin.testId(`storage-${id}`)?.textContent?.replace(/\s+/g, ' ').trim() || '';
  check(`the ${id} section renders from live data`, Boolean(rendered) && marker.test(text), text.slice(0, 200));
}
await admin.click('storage-section-resources');
await admin.waitForElement(() => admin.testId('storage-resources'), 15_000);
const resourcesText = admin.testId('storage-resources')?.textContent || '';
check('the provider table says capacity is Unsupported rather than guessing',
  /Capacity\s*Unsupported/.test(resourcesText), resourcesText.slice(0, 200));
check('expansion is stated as an external action',
  /External action required/.test(resourcesText) && /wrangler/i.test(resourcesText));

// ---------------------------------------------------------------------------
section('4. An organizer writes a Splash and publishes it');
// ---------------------------------------------------------------------------
const created = await api('POST', '/api/sampling/games', {
  title: `Splash Journey ${stamp}`,
  totalNumbers: 6,
  teamNames: ['Journey One', 'Journey Two', 'Journey Three'],
}, memberToken);
check('a game exists to carry the Splash', created.status === 200 && Boolean(created.json?.data?.game?.id), `status ${created.status}`);
const gameId = Number(created.json?.data?.game?.id);
const teamToken = String(created.json?.data?.teams?.[0]?.link || '').split('/').pop();
check('the game has a team link to read it with', Boolean(teamToken));

const studio = await boot(`#sampling/game/${gameId}/splash`, { memberToken, label: 'splash studio' });
check('the Splash Studio opens from its own address',
  await studio.waitForElement(() => studio.testId('splash-studio'), 30_000), studio.body().slice(0, 240));
check('it names the game it is editing', /Splash Journey/.test(studio.body()));
check('it states that it cannot change the game',
  /cannot change the game/i.test(studio.body()), studio.body().slice(0, 300));
check('all four modes are offered as real controls',
  ['intro_only', 'announcements_only', 'both_separate', 'merged'].every((id) => Boolean(studio.testId(`splash-mode-${id}`))));
check('the six templates are offered',
  ['competition', 'quiz', 'game-show', 'mission', 'community', 'minimal'].every((id) => Boolean(studio.testId(`splash-template-${id}`))));
// The DRAFT preview is always drawn (it is the editor's canvas). The PUBLISHED
// preview is where "nothing has been published" must be stated plainly.
await studio.click('splash-preview-source-published');
check('the published preview says plainly that nothing is published yet',
  await studio.waitFor(/Nothing published yet/i, 8_000), studio.body().slice(0, 240));
check('it explains that drafts are private', /Drafts are private/i.test(studio.body()));
await studio.click('splash-preview-source-draft');

const titleInput = await studio.waitForElement(() => studio.testId('splash-field-title'));
check('the title field is editable', Boolean(titleInput));
titleInput && studio.setNativeValue(titleInput, 'The Kumasi Invitational');
const welcome = studio.testId('splash-field-welcome');
welcome && studio.setNativeValue(welcome, 'Welcome. Read the rules, then watch this page for announcements.');
const ruleInput = await studio.waitForElement(() => studio.testId('splash-rule-0'));
if (!ruleInput) await studio.click('splash-add-rule');
const firstRule = await studio.waitForElement(() => studio.testId('splash-rule-0'));
firstRule && studio.setNativeValue(firstRule, 'Keep your team link private.');
check('the draft preview updates as the fields are typed',
  await studio.waitFor(/The Kumasi Invitational/, 10_000), studio.body().slice(0, 240));

await studio.click('splash-save-draft');
check('saving the draft is confirmed', await studio.waitFor(/Draft saved/i, 25_000), studio.body().slice(-300));
check('the confirmation says participants still see the published copy',
  /still see the last published revision/i.test(studio.body()));

await studio.click('splash-publish');
const confirm = await studio.waitForElement(() => studio.testId('splash-publish-confirm'), 10_000);
check('publishing asks for confirmation first', Boolean(confirm));
await studio.click('splash-publish-confirm-button');
check('publishing reports the revision it created',
  await studio.waitFor(/Published revision 1/i, 25_000), studio.body().slice(-300));
check('the published preview now shows the title',
  Boolean(studio.testId('splash-preview-title')) && /The Kumasi Invitational/.test(studio.testId('splash-preview-title').textContent));

// ---------------------------------------------------------------------------
section('5. A team link in its own window shows the published Splash');
// ---------------------------------------------------------------------------
const teamPage = await boot(`#sampling/team/${teamToken}`, { label: 'team link' });
check('the team page boots', await teamPage.waitForElement(() => teamPage.testId('sampling-team-page'), 30_000),
  teamPage.body().slice(0, 240));
check('the published Splash is rendered on the team page',
  await teamPage.waitFor(/The Kumasi Invitational/, 20_000), teamPage.body().slice(0, 300));
check('the team still gets its own stage below the Splash',
  Boolean(teamPage.testId('sampling-team-name')) && Boolean(teamPage.testId('sampling-spin') || teamPage.testId('sampling-waiting')));
check('the published revision number is stated to the participant',
  /Revision 1/.test(teamPage.body()));

// ---------------------------------------------------------------------------
section('6. Editing the draft does NOT change what the team sees');
// ---------------------------------------------------------------------------
const titleAgain = await studio.waitForElement(() => studio.testId('splash-field-title'));
titleAgain && studio.setNativeValue(titleAgain, 'A Title Nobody Has Published');
await studio.click('splash-save-draft');
check('the second draft saves', await studio.waitFor(/Draft saved/i, 25_000));

const teamReloaded = await boot(`#sampling/team/${teamToken}`, { label: 'team link after draft edit' });
check('the team page still shows the PUBLISHED title',
  await teamReloaded.waitFor(/The Kumasi Invitational/, 25_000), teamReloaded.body().slice(0, 300));
check('the team page never shows the unpublished draft title',
  !/A Title Nobody Has Published/.test(teamReloaded.body()));

// ---------------------------------------------------------------------------
section('7. Publishing again moves the team page forward');
// ---------------------------------------------------------------------------
await studio.click('splash-publish');
await studio.waitForElement(() => studio.testId('splash-publish-confirm'), 10_000);
await studio.click('splash-publish-confirm-button');
check('the second publication is reported as revision 2',
  await studio.waitFor(/Published revision 2/i, 25_000), studio.body().slice(-260));

const teamFinal = await boot(`#sampling/team/${teamToken}`, { label: 'team link after publish' });
check('the team page now shows the new revision',
  await teamFinal.waitFor(/A Title Nobody Has Published/, 25_000), teamFinal.body().slice(0, 300));
check('the participant sees the new revision number', /Revision 2/.test(teamFinal.body()));

// ---------------------------------------------------------------------------
section('8. No page threw while doing any of that');
// ---------------------------------------------------------------------------
for (const page of [admin, studio, teamPage, teamReloaded, teamFinal]) {
  const errors = (page.jsdomErrors || []).filter((entry) => !/Not implemented: window\./.test(entry));
  check(`${page.label}: no uncaught page error`, errors.length === 0, errors.join(' | ').slice(0, 240));
}
for (const page of [admin, studio, teamPage, teamReloaded, teamFinal]) page.close?.();

// ---------------------------------------------------------------------------
console.log(`\nM14 BROWSER CHECKS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
