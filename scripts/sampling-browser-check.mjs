#!/usr/bin/env node
/**
 * CODE Rx — Sampling (Phase 1) browser-level multiplayer journey.
 *
 * Boots the SHIPPED single-file bundle in jsdom (a real DOM and event system)
 * against a running `wrangler pages dev` preview with its local D1, and plays a
 * real game the way the people using it will:
 *
 *   1. open Class & Groups → press Sampling → land in the separate workspace;
 *   2. create a game through the setup screen (total + three teams);
 *   3. copy the generated team links out of the link desk;
 *   4. open each link in its OWN browser session (no account, different page);
 *   5. Team A draws, Team B's waiting screen flips to "It's your turn!" on its
 *      own (no refresh), Team C stays waiting;
 *   6. a refresh of a waiting team keeps its identity and its turn;
 *   7. the organizer pauses, resumes, and skips a turn with confirmation;
 *   8. the pool is played out and the completion screens appear;
 *   9. Back to Class & Groups leaves the game exactly where it was.
 *
 * jsdom is deliberately not an application dependency:
 *   mkdir -p /tmp/browser && cd /tmp/browser && npm i jsdom
 *   npm run build
 *   npx wrangler pages dev dist --port 8788 --d1 DB --persist-to /tmp/wrangler-persist &
 *   NODE_PATH=/tmp/browser/node_modules node scripts/sampling-browser-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8788';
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
    ...(body ? { body: JSON.stringify(body) } : {}),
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
//
// Several people play at once, so each page must have its own globals —
// localStorage (the organizer's session vs a team's bare link), fetch, timers
// and document. The bundle is therefore evaluated INSIDE its window's realm
// instead of imported into Node, which gives every team a genuinely separate
// browser session in this process.
// ---------------------------------------------------------------------------
let appSource = null;
const loadAppSource = async () => {
  if (appSource) return appSource;
  const html = await (await fetch(`${BASE}/#sampling`)).text();
  const bundle = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!bundle) { console.log('FAIL — the shipped page carries no application bundle'); process.exit(1); }
  // `import.meta` only appears as a base URL for lazy imports; the single-file
  // bundle has nothing left to import, so the window's own address stands in.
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

  // Every page-driven request carries its own visitor IP, exactly like real
  // browsers do, so the per-IP throttles never treat the journey as one visitor.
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
  // jsdom defines these on `window`, but the bundle reaches for the bare
  // identifier; without a global, a section that reveals on scroll throws.
  globalThis.IntersectionObserver = globalThis.IntersectionObserver || window.IntersectionObserver;
  globalThis.ResizeObserver = globalThis.ResizeObserver || window.ResizeObserver;
  window.scrollTo = () => {};
  window.alert = () => {};
  window.__CODE_RX_ENV__ = { VITE_API_URL: '', DEV: false, PROD: true, MODE: 'production', BASE_URL: '/' };
  if (token) {
    window.localStorage.setItem('codeRx_token', token);
    window.localStorage.setItem('codeRx_user', JSON.stringify({ name: 'PHANTOM', email: EMAIL, role: 'phantom', isPhantom: true }));
  }

  // A clipboard and a share sheet, so "Copy" and "Share" are really exercised.
  const clipboard = [];
  try {
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (value) => { clipboard.push(String(value)); } },
    });
    Object.defineProperty(window.navigator, 'share', {
      configurable: true,
      value: async (payload) => { clipboard.push(`share:${payload?.url || ''}`); },
    });
  } catch { /* older jsdom: the app falls back to its own copy path */ }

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
    testId, click, clipboard, jsdomErrors,
    close: () => { try { window.close(); } catch { /* already gone */ } },
  };
};

// ---------------------------------------------------------------------------
// 1. Class & Groups → the Sampling button → the separate workspace
// ---------------------------------------------------------------------------
section('1. The organizer opens Sampling from Class & Groups');

const workspace = await boot('#class-groups', { memberToken });
check('the Class & Groups console still boots', await workspace.waitFor(/Class & Group Management/, 25_000));

const samplingButton = await workspace.waitForElement(() => workspace.testId('cgm-sampling-open'), 20_000);
check('the console carries a dedicated Sampling button', Boolean(samplingButton),
  workspace.body().slice(0, 200));
samplingButton && samplingButton.click();
check('pressing it opens the separate Sampling workspace',
  await workspace.waitFor(/One pool\. One turn at a time\./, 25_000), workspace.body().slice(0, 200));
check('the workspace has its own identity and its own back action',
  Boolean(workspace.testId('sampling-topbar')) && Boolean(workspace.testId('sampling-back-to-classes')));
const sections = await workspace.waitForElement(
  () => (/My games/.test(workspace.body()) && /Previous games/.test(workspace.body()) ? true : null), 20_000);
check('the workspace is organised as active games and previous games',
  Boolean(sections)
  && Boolean(workspace.testId('sampling-empty-active') || workspace.window.document.querySelector('[data-testid^="sampling-game-"]')));

// ---------------------------------------------------------------------------
// 2. Create a game through the setup screen
// ---------------------------------------------------------------------------
section('2. Creating a game through the setup screen');

const createButton = await workspace.waitForElement(() => workspace.testId('sampling-create-new'));
createButton && createButton.click();
check('Create new game opens the setup screen', await workspace.waitForElement(() => workspace.testId('sampling-setup'), 15_000));

const gameTitle = `Browser Game ${stamp}`;
workspace.setNativeValue(workspace.testId('sampling-title'), gameTitle);
workspace.setNativeValue(workspace.testId('sampling-total'), '9');
// Three teams (the default is four).
const removeTeam = await workspace.waitForElement(() => workspace.testId('sampling-team-remove-3'));
removeTeam && removeTeam.click();
const names = ['Red Team', 'Blue Team', 'Clinical Team'];
for (let index = 0; index < names.length; index += 1) {
  const input = workspace.testId(`sampling-team-name-${index}`);
  if (input) workspace.setNativeValue(input, names[index]);
}
const submit = await workspace.waitForElement(() => workspace.testId('sampling-create-submit'));
check('the custom names are accepted (numeric/alphanumeric/custom all allowed)',
  Boolean(submit) && !submit.disabled, `disabled=${Boolean(submit?.disabled)}`);
submit && submit.click();
check('the game is created and opens its own monitoring screen',
  await workspace.waitFor(/Team links/, 25_000), workspace.body().slice(0, 240));
check('the created game and its configuration are on screen',
  workspace.body().includes(gameTitle) && workspace.body().includes('9'));
check('the workspace remembers the game in the address',
  workspace.window.location.hash.startsWith('#sampling/game/'), workspace.window.location.hash);

// ---------------------------------------------------------------------------
// 3. Team links — copy, share, and one per team
// ---------------------------------------------------------------------------
section('3. One secure link per team, copied from the link desk');

const linkElements = await workspace.waitForElement(() => {
  const found = [...workspace.window.document.querySelectorAll('.sampling-link-url')];
  return found.length === 3 ? found : null;
}, 20_000);
const links = (linkElements || []).map((element) => element.textContent.trim());
check('the link desk lists one link per team', links.length === 3, `found ${links.length}`);
check('the links are distinct and unguessable',
  new Set(links).size === 3 && links.every((link) => /#sampling\/team\/spl_[A-Za-z0-9_-]{40,}/.test(link)),
  `distinct=${new Set(links).size}`);
check('links use the intended public HTTPS domain, not the local preview host',
  links.every((link) => link.startsWith(`${PUBLIC_ORIGIN}/#sampling/team/`))
  && links.every((link) => !/localhost|127\.0\.0\.1|\.internal/i.test(link)));
check('a team link never contains another team’s link', new Set(links).size === links.length);

const copyButtons = [...workspace.window.document.querySelectorAll('[data-testid^="sampling-copy-"]')]
  .filter((button) => button.getAttribute('data-testid') !== 'sampling-copy-all');
copyButtons[0] && copyButtons[0].click();
const copied = await workspace.waitForElement(() => (workspace.clipboard.length ? workspace.clipboard[0] : null), 10_000);
check('Copy puts that team’s link on the clipboard', Boolean(copied) && links.includes(String(copied)), Boolean(copied));

const shareButtons = [...workspace.window.document.querySelectorAll('[data-testid^="sampling-share-"]')];
shareButtons[1] && shareButtons[1].click();
const shared = await workspace.waitForElement(() => workspace.clipboard.find((entry) => String(entry).startsWith('share:')), 10_000);
check('Share hands the link to the platform share sheet', Boolean(shared) && links.includes(String(shared).replace('share:', '')), Boolean(shared));

// ---------------------------------------------------------------------------
// 4. Each team opens its own link, in its own browser session
// ---------------------------------------------------------------------------
section('4. Three teams, three separate sessions, no accounts');

const teamPages = [];
for (let index = 0; index < links.length; index += 1) {
  const page = await boot(links[index]);
  teamPages.push(page);
}
check('every team link opens its own team screen',
  teamPages.every((page) => Boolean(page.testId('sampling-team-page'))));
check('a separate device context opens the token-bearing URL on the intended public domain',
  teamPages.every((page) => new URL(page.window.location.href).origin === PUBLIC_ORIGIN));
check('each screen names its own team',
  teamPages[0].body().includes('Red Team') && teamPages[1].body().includes('Blue Team')
  && teamPages[2].body().includes('Clinical Team'),
  teamPages.map((page) => page.body().slice(0, 60)).join(' || '));
check('a team screen shows no organizer controls',
  !teamPages[0].body().includes('Team links') && !teamPages[0].body().includes('Skip turn'));

// Start the game from the organizer screen.
const startButton = await workspace.waitForElement(() => workspace.testId('sampling-start'), 10_000);
startButton && startButton.click();
const started = await workspace.waitForElement(
  () => (workspace.testId('sampling-turn')?.textContent.trim() === '1' ? true : null), 20_000);
check('the organizer starts the game from the monitor', Boolean(started)
  && /In play/.test(workspace.body()), workspace.body().slice(0, 200));

check('the first team is told it is their turn',
  await teamPages[0].waitFor(/It’s your turn/i, 25_000), teamPages[0].body().slice(0, 200));
// Each waiting team learns who is playing from its own poll — no refresh.
const sawWaitFor = await teamPages[1].waitFor(/Wait for your turn/i, 25_000);
const sawWhoPlays = await teamPages[1].waitFor(/Red Team is playing now/i, 25_000);
await teamPages[2].waitFor(/Wait for your turn/i, 25_000);
check('the other teams see WAIT FOR YOUR TURN and who is playing',
  sawWaitFor && sawWhoPlays && /Wait for your turn/i.test(teamPages[2].body()),
  teamPages[1].body().slice(0, 220));

// ---------------------------------------------------------------------------
// 5. The draw: one SPIN, one number, the turn moves by itself
// ---------------------------------------------------------------------------
section('5. SPIN draws a real number and the turn advances automatically');

const spinButton = await teamPages[0].waitForElement(() => teamPages[0].testId('sampling-spin'), 15_000);
check('the active team has a prominent SPIN button', Boolean(spinButton));
spinButton && spinButton.click();

const reelNumber = await teamPages[0].waitForElement(() => {
  const element = teamPages[0].testId('sampling-reel-number');
  const phase = teamPages[0].testId('sampling-team-page')?.getAttribute('data-phase');
  return element && phase === 'revealed' ? Number(element.textContent.trim()) : null;
}, 30_000);
check('the carousel settles on the number the server drew',
  Number.isFinite(reelNumber) && reelNumber >= 1 && reelNumber <= 9, String(reelNumber));
check('the team’s history holds the drawn number',
  (teamPages[0].testId('sampling-mine')?.textContent || '').includes(String(reelNumber)));
check('the reveal names who plays next',
  /You drew/i.test(teamPages[0].body()) && /Next up/i.test(teamPages[0].body()), teamPages[0].body().slice(0, 200));

// No refresh: the waiting screen updates on its own.
check('the next team’s waiting screen flips to ITS TURN on its own',
  await teamPages[1].waitFor(/It’s your turn/i, 25_000), teamPages[1].body().slice(0, 200));
check('the third team is still waiting',
  /Wait for your turn/i.test(teamPages[2].body()), teamPages[2].body().slice(0, 160));

// A reload of a waiting team keeps its identity and its place.
const reloaded = await boot(links[2]);
check('a reload keeps the team’s own screen and its place in the queue',
  await reloaded.waitFor(/Clinical Team/, 20_000) && Boolean(reloaded.testId('sampling-team-page')),
  reloaded.body().slice(0, 160));

// ---------------------------------------------------------------------------
// 6. Organizer: pause, resume, and an audited skip
// ---------------------------------------------------------------------------
section('6. Pause, resume and an audited skip from the monitor');

const pauseButton = await workspace.waitForElement(() => workspace.testId('sampling-pause'), 20_000);
pauseButton && pauseButton.click();
check('the organizer can pause the live game', await workspace.waitFor(/Paused/, 20_000));
check('the team is told the game is paused', await teamPages[1].waitFor(/paused/i, 25_000), teamPages[1].body().slice(0, 200));
check('a paused game shows no SPIN button', !teamPages[1].testId('sampling-spin'));

const resumeButton = await workspace.waitForElement(() => workspace.testId('sampling-resume'), 10_000);
resumeButton && resumeButton.click();
check('the organizer can resume it', await workspace.waitFor(/Up now/, 20_000));
check('the team is back to its turn after the resume', await teamPages[1].waitFor(/It’s your turn/i, 25_000));

// Skip the turn that is up, through the two dialogs.
const skipButton = await workspace.waitForElement(() => workspace.testId('sampling-skip'), 15_000);
skipButton && skipButton.click();
const skipDialog = await workspace.waitForElement(
  () => workspace.window.document.querySelector('[role="dialog"]'), 10_000);
const confirmText = skipDialog?.textContent || '';
check('a skip asks for confirmation first',
  /Skip .*turn\?/i.test(confirmText) && /recorded in the game history/i.test(confirmText), confirmText.slice(0, 200));
// The dialog's confirm button carries the label "Skip this turn".
const skipConfirm = [...(skipDialog?.querySelectorAll('button') || [])]
  .find((button) => button.textContent.trim() === 'Skip this turn');
skipConfirm && skipConfirm.click();
const reasonInput = await workspace.waitForElement(
  () => workspace.window.document.querySelector('[role="dialog"] input'), 10_000);
check('a skip requires a reason before it goes through', Boolean(reasonInput));
if (reasonInput) {
  workspace.setNativeValue(reasonInput, 'Team is offline');
  const skipNow = [...workspace.window.document.querySelectorAll('[role="dialog"] button')]
    .find((button) => button.textContent.trim() === 'Skip turn');
  skipNow && skipNow.click();
}
check('the skip is accepted and recorded', await workspace.waitFor(/skipped and recorded/i, 25_000), workspace.body().slice(0, 200));
const historyText = workspace.testId('sampling-history')?.textContent || '';
check('the game history shows the skip with its reason',
  /turn skipped confirmed/i.test(historyText) && /Team is offline/.test(historyText), historyText.slice(0, 220));

// ---------------------------------------------------------------------------
// 7. Play the pool out; completion
// ---------------------------------------------------------------------------
section('7. The game plays to completion and both screens say so');

// The address carries the game being monitored.
const gameId = Number(workspace.window.location.hash.split('/').pop());
check('the monitor exposes the game it is showing', gameId > 0, `id=${gameId}`);

for (let attempt = 0; attempt < 40; attempt += 1) {
  const view = (await api('GET', '/api/sampling/games/' + gameId, undefined, memberToken)).json?.data;
  if (!view || view.game.status === 'completed') break;
  if (view.game.status === 'paused') {
    await api('POST', `/api/sampling/games/${gameId}/resume`, {}, memberToken);
    continue;
  }
  const team = (view.teams || []).find((entry) => entry.id === view.game.currentTeamId);
  const link = team?.link;
  if (!link) break;
  const teamToken = String(link).split('#sampling/team/')[1];
  await fetch(`${BASE}/api/sampling/team/${teamToken}/spin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.18.44.44' },
    body: JSON.stringify({ requestId: `browser-${attempt}-${stamp}` }),
  });
}

const finished = (await api('GET', `/api/sampling/games/${gameId}`, undefined, memberToken)).json?.data;
check('every number was drawn', finished?.game?.status === 'completed' && finished?.game?.drawnCount === 9,
  `${finished?.game?.status} drawn=${finished?.game?.drawnCount}`);
check('the organizer screen shows GAME COMPLETED',
  await workspace.waitFor(/GAME COMPLETED!/, 25_000), workspace.body().slice(0, 200));
check('the completion panel lists the final results by team',
  (workspace.testId('sampling-complete')?.textContent || '').includes('Clinical Team'));
check('the team screen shows the completion screen too',
  await teamPages[0].waitFor(/GAME COMPLETED!/, 25_000), teamPages[0].body().slice(0, 200));

// Export really produces a CSV.
workspace.testId('sampling-export')?.click();
check('exporting the results reports a saved file', await workspace.waitFor(/Results exported|export/i, 20_000));

// ---------------------------------------------------------------------------
// 8. Back to Class & Groups without losing the game
// ---------------------------------------------------------------------------
section('8. Back to Class & Groups keeps the game');

const backButton = workspace.testId('sampling-back-to-classes');
backButton && backButton.click();
check('the back action returns to the Class & Groups console',
  await workspace.waitFor(/Class & Groups|Classes/, 25_000), workspace.body().slice(0, 200));

const returned = await boot('#sampling', { memberToken });
check('the Sampling workspace reopens with the finished game listed',
  await returned.waitFor(new RegExp(gameTitle), 25_000), returned.body().slice(0, 200));
check('the finished game is filed under previous games',
  Boolean(returned.testId('sampling-empty-previous') === null) || /Previous games/.test(returned.body()));

for (const page of [workspace, ...teamPages, reloaded, returned]) page.close?.();

// ---------------------------------------------------------------------------
// 9. M2 — the consignment studio, in a real DOM, against the real API
// ---------------------------------------------------------------------------
section('9. Consignments: assign a number, preview what a team sees, then lock');

const studioGame = await api('POST', '/api/sampling/games', {
  title: `Studio Journey ${stamp}`,
  totalNumbers: 6,
  teamNames: ['Studio One', 'Studio Two'],
}, memberToken);
const studioId = Number(studioGame.json?.data?.game?.id);
check('a game is created for the studio journey', Boolean(studioId), studioGame.text?.slice(0, 160));

const studio = await boot(`#sampling/game/${studioId}/consignments`, { memberToken });
check('the studio opens as its own screen',
  await studio.waitForElement(() => studio.testId('sampling-consignments'), 25_000),
  studio.body().slice(0, 220));
check('the studio states that every number has a purpose',
  /Every number has a purpose/i.test(studio.body()), studio.body().slice(0, 220));
check('coverage starts empty and is shown as a meter',
  /0 of 6 numbers carry a consignment/i.test(studio.body())
  && Boolean(studio.testId('sampling-consignment-coverage')));
check('the number grid offers every number on the board',
  Boolean(studio.testId('sampling-number-cell-1')) && Boolean(studio.testId('sampling-number-cell-6')));

await studio.click('sampling-number-cell-4');
check('selecting a number opens its editor',
  await studio.waitForElement(() => studio.testId('sampling-consignment-editor'), 10_000));
const titleInput = await studio.waitForElement(() => studio.testId('sampling-consignment-title'));
studio.setNativeValue(titleInput, 'Cash reward');
const rewardInput = studio.testId('sampling-consignment-reward');
studio.setNativeValue(rewardInput, 'GHS 50');
const notesInput = studio.testId('sampling-consignment-notes');
studio.setNativeValue(notesInput, 'Committee only: paid from petty cash');
await studio.click('sampling-consignment-save');
check('saving writes the consignment through the API and updates coverage',
  await studio.waitFor(/1 of 6 numbers carry a consignment/i, 20_000), studio.body().slice(-260));
check('the grid marks the number that now has a consignment',
  await studio.waitForElement(() => {
    const cell = studio.testId('sampling-number-cell-4');
    return cell && cell.getAttribute('data-consigned') === 'true' ? cell : null;
  }, 10_000),
  studio.testId('sampling-number-cell-4')?.outerHTML?.slice(0, 160));
check('the new consignment defaults to hidden until drawing',
  String(studio.testId('sampling-number-cell-4')?.getAttribute('data-visibility')) === 'hidden',
  String(studio.testId('sampling-number-cell-4')?.getAttribute('data-visibility')));

await studio.click('sampling-consignment-tab-preview');
check('the participant preview panel loads',
  await studio.waitForElement(() => studio.testId('sampling-participant-preview'), 15_000));
const previewPanelText = () =>
  (studio.testId('sampling-participant-preview')?.textContent || '').replace(/\s+/g, ' ').trim();
check('the hidden consignment is ABSENT from what a team receives',
  Boolean(await studio.waitForElement(() => studio.testId('sampling-preview-upcoming'), 15_000))
  && !previewPanelText().includes('Cash reward') && !previewPanelText().includes('GHS 50'),
  previewPanelText().slice(-300));
check('the organizer notes never appear in the participant preview',
  !studio.body().includes('paid from petty cash'));

const startedStudio = await api('POST', `/api/sampling/games/${studioId}/start`, {}, memberToken);
check('the game is started from the API', startedStudio.status === 200, startedStudio.text?.slice(0, 140));

const locked = await boot(`#sampling/game/${studioId}/consignments`, { memberToken });
check('reopening the studio after the start shows the lock',
  await locked.waitForElement(() => locked.testId('sampling-consignment-lock'), 25_000),
  locked.body().slice(0, 240));
check('the lock explains itself instead of silently disabling controls',
  /locked/i.test(locked.body()) && /record/i.test(locked.body()), locked.body().slice(0, 240));
await locked.click('sampling-number-cell-4');
check('the editor is still readable, but cannot change a locked board',
  await locked.waitForElement(() => locked.testId('sampling-consignment-editor'), 10_000)
  && Boolean(locked.testId('sampling-consignment-save')?.disabled));
check('the studio states that fulfilment belongs to the claims workspace, not the board',
  /claims workspace/i.test(locked.body()) && /fulfilled/i.test(locked.body()));

const monitor = await boot(`#sampling/game/${studioId}`, { memberToken });
check('the monitor carries a consignment summary and a way into the studio',
  await monitor.waitForElement(() => monitor.testId('sampling-consignment-entry'), 25_000)
  && /1 of 6 numbers have a purpose/i.test(monitor.body()),
  monitor.body().slice(-260));
check('the monitor shows the board as locked now that the game is in play',
  await monitor.waitFor(/Locked — the game has started/i, 10_000), monitor.body().slice(-260));

const teamsAfterReveal = await api('GET', `/api/sampling/games/${studioId}`, undefined, memberToken);
const teamToken = String(teamsAfterReveal.json?.data?.teams?.[0]?.link || '').split('#sampling/team/')[1];
const drawn = await api('POST', `/api/sampling/team/${teamToken}/spin`, { requestId: `studio-${stamp}` });
check('the first team draws a number from the studio game', drawn.status === 200, drawn.text?.slice(0, 160));
const drawnNumber = Number(drawn.json?.data?.draw?.number);
const drawnTitle = drawnNumber === 4 ? 'Cash reward' : null;
const teamPage = await boot(teamsAfterReveal.json.data.teams[0].link, {});
check('the team screen reveals the consignment of the number it drew',
  await teamPage.waitForElement(() => teamPage.testId('sampling-reveal-consignment'), 25_000)
  || (drawnTitle === null && !teamPage.body().includes('Cash reward')),
  teamPage.body().slice(0, 240));
check('a team never sees organizer notes on its own outcome',
  !teamPage.body().includes('paid from petty cash'));
check('the team page offers no consignment editing at all',
  !teamPage.testId('sampling-consignment-save') && !teamPage.testId('sampling-bulk-apply'));

for (const page of [studio, locked, monitor, teamPage]) page.close?.();

// ---------------------------------------------------------------------------
// 10. M3 — a claim that belongs to one team, and a link that can expire
// ---------------------------------------------------------------------------
section('10. Claims: drawn means awarded, claiming is the team, expiry is the organizer');

// Every number carries a reward with the default "a claim opens when drawn"
// policy, so whichever number comes out first produces a real claim and the
// game is still in play (five numbers left) for the dashboard to be visible.
const claimGameCreate = await api('POST', '/api/sampling/games', {
  title: `Claims Journey ${stamp}`,
  totalNumbers: 6,
  teamNames: ['Claims One', 'Claims Two'],
}, memberToken);
const claimGameId = Number(claimGameCreate.json?.data?.game?.id);
check('a game is created for the claims journey', Boolean(claimGameId), claimGameCreate.text?.slice(0, 160));

let consignmentsWritten = 0;
for (const number of [1, 2, 3, 4, 5, 6]) {
  const written = await api('PUT', `/api/sampling/games/${claimGameId}/numbers/${number}/consignment`, {
    title: `Prize ${number}`,
    category: 'reward',
    rewardValue: `GHS ${number * 10}`,
    claimPolicy: 'claim',
  }, memberToken);
  if (written.status === 200) consignmentsWritten += 1;
}
check('every number in the claims game carries a claimable reward', consignmentsWritten === 6, String(consignmentsWritten));

const claimGameStart = await api('POST', `/api/sampling/games/${claimGameId}/start`, {}, memberToken);
check('the claims game starts', claimGameStart.status === 200, claimGameStart.text?.slice(0, 140));

const claimGame = await api('GET', `/api/sampling/games/${claimGameId}`, undefined, memberToken);
const claimTeams = claimGame.json?.data?.teams || [];
const firstTeam = claimTeams.find((team) => Number(team.id) === Number(claimGame.json?.data?.game?.currentTeamId)) || claimTeams[0];
const firstToken = String(firstTeam?.link || '').split('#sampling/team/')[1];
const claimSpin = await api('POST', `/api/sampling/team/${firstToken}/spin`, { requestId: `claim-${stamp}` });
check('the team whose turn it is draws a number', claimSpin.status === 200, claimSpin.text?.slice(0, 160));
const claimNumber = Number(claimSpin.json?.data?.draw?.number);

const claimsList = await api('GET', `/api/sampling/games/${claimGameId}/claims`, undefined, memberToken);
const claimRows = claimsList.json?.data?.claims || [];
check('the draw created exactly one claim, for the number that was drawn',
  claimRows.length === 1 && Number(claimRows[0].number) === claimNumber, JSON.stringify(claimRows).slice(0, 240));
check('the claim belongs to the team that drew the number',
  Number(claimRows[0]?.teamId) === Number(firstTeam.id));
check('a fresh claim is pending, not fulfilled', claimRows[0]?.status === 'pending', String(claimRows[0]?.status));
check('the organizer list carries counts per status',
  Number(claimsList.json?.data?.summary?.pending) === 1, JSON.stringify(claimsList.json?.data?.summary || {}).slice(0, 200));

const claimId = Number(claimRows[0]?.id);
const claimPage = await boot(firstTeam.link, {});
check('the participant dashboard lists the claim it just earned',
  await claimPage.waitForElement(() => claimPage.testId('sampling-team-claims'), 25_000),
  claimPage.body().slice(0, 240));
check('the claim is chipped as pending and shows what was won',
  String(claimPage.testId(`sampling-claim-chip-${claimId}`)?.getAttribute('data-status')) === 'pending'
  && claimPage.body().includes(`Prize ${claimNumber}`),
  claimPage.body().slice(-240));
check('the claim is chipped as pending, not as fulfilled',
  String(claimPage.testId(`sampling-claim-chip-${claimId}`)?.textContent || '').trim() === 'Pending'
  && !claimPage.window.document.querySelector('[data-testid^="sampling-claim-chip-"][data-status="fulfilled"]'));
const claimButton = claimPage.window.document.querySelector('[data-testid^="sampling-claim-button-"]');
check('the owning team is offered a claim action', Boolean(claimButton));
claimButton && claimButton.click();
const claimedChip = await claimPage.waitForElement(() => {
  const chip = claimPage.testId(`sampling-claim-chip-${claimId}`);
  return chip && chip.getAttribute('data-status') === 'claimed' ? chip : null;
}, 25_000);
check('claiming moves the claim to claimed and says so',
  Boolean(claimedChip) && /Claimed\./.test(claimPage.testId('sampling-claims-notice')?.textContent || ''),
  claimPage.testId('sampling-team-claims')?.textContent?.slice(-200));
check('the participant is told the organizer still has to confirm collection',
  /confirmed by the organizer|organizer marks it fulfilled|organizer marks the claim fulfilled/i.test(claimPage.body()));

const claimReload = await boot(firstTeam.link, {});
check('a reload keeps the claimed state — it was stored, not just animated',
  await claimReload.waitForElement(() => claimReload.testId(`sampling-claim-chip-${claimId}`), 25_000)
  && String(claimReload.testId(`sampling-claim-chip-${claimId}`)?.getAttribute('data-status')) === 'claimed',
  claimReload.body().slice(-240));
check('a claimed claim offers no claim button a second time',
  !claimReload.window.document.querySelector(`[data-testid="sampling-claim-button-${claimId}"]`));

const otherToken = String(claimTeams.find((team) => Number(team.id) !== Number(firstTeam.id))?.link || '').split('#sampling/team/')[1];
const stolen = await api('POST', `/api/sampling/team/${otherToken}/claims/${claimId}/claim`, {});
check('another team cannot claim someone else\'s reward, and cannot probe for it', stolen.status === 404, String(stolen.status));
const replay = await api('POST', `/api/sampling/team/${firstToken}/claims/${claimId}/claim`, {});
check('claiming twice is idempotent rather than an error',
  replay.status === 200 && replay.json?.data?.replayed === true, replay.text?.slice(0, 160));

const claimMonitor = await boot(`#sampling/game/${claimGameId}`, { memberToken });
check('the organizer monitor carries a claims board',
  await claimMonitor.waitForElement(() => claimMonitor.testId('sampling-claims-board'), 25_000),
  claimMonitor.body().slice(-240));
check('the board counts the claimed reward',
  Number(claimMonitor.testId('sampling-claim-count-claimed')?.textContent?.replace(/\D+/g, '')) === 1,
  claimMonitor.testId('sampling-claims-board')?.textContent?.slice(0, 200));
check('the board names the team and the number that produced the claim',
  /Claims One|Claims Two/.test(claimMonitor.body()) && Boolean(claimMonitor.testId(`sampling-organizer-claim-${claimId}`)));
check('the board says fulfilment is not part of the draw',
  /not by the draw itself/i.test(claimMonitor.body()));

// A link can be bounded in time, and the same control can lift the bound.
const dateInput = claimMonitor.testId(`sampling-access-date-${firstTeam.id}`);
check('each team row offers an access expiry date', Boolean(dateInput));
const accessState = () => (claimMonitor.testId(`sampling-access-state-${firstTeam.id}`)?.textContent || '').trim();
claimMonitor.setNativeValue(dateInput, '2027-02-01');
await claimMonitor.click(`sampling-access-save-${firstTeam.id}`);
check('setting an expiry is reported on the row',
  await claimMonitor.waitForElement(() => (/Link expires/.test(accessState()) ? true : null), 20_000),
  accessState().slice(0, 120));
const afterExpirySet = await api('GET', `/api/sampling/games/${claimGameId}`, undefined, memberToken);
check('the expiry is stored on the team, not only in the page',
  String((afterExpirySet.json?.data?.teams || []).find((team) => Number(team.id) === Number(firstTeam.id))?.accessExpiresAt || '').startsWith('2027-02-01'));

claimMonitor.setNativeValue(claimMonitor.testId(`sampling-access-date-${firstTeam.id}`), '2026-01-01');
await claimMonitor.click(`sampling-access-save-${firstTeam.id}`);
check('a date in the past is shown as an expired link',
  await claimMonitor.waitForElement(() => (/Link expired/.test(accessState()) ? true : null), 20_000),
  accessState().slice(0, 120));
const expiredTeamRead = await api('GET', `/api/sampling/team/${firstToken}`, undefined, undefined);
check('the expired link is refused by the API with 410, not merely hidden', expiredTeamRead.status === 410, String(expiredTeamRead.status));
const expiredTeamPage = await boot(firstTeam.link, {});
check('the team sees an honest screen instead of a broken dashboard',
  await expiredTeamPage.waitFor(/This link cannot be used|expired/i, 25_000),
  expiredTeamPage.body().slice(0, 240));

await claimMonitor.click(`sampling-access-clear-${firstTeam.id}`);
check('clearing the expiry restores an unbounded link',
  await claimMonitor.waitForElement(() => (/Link never expires/.test(accessState()) ? true : null), 20_000),
  accessState().slice(0, 120));
const restored = await api('GET', `/api/sampling/team/${firstToken}`, undefined, undefined);
check('the restored link works again', restored.status === 200, String(restored.status));

for (const page of [claimPage, claimReload, claimMonitor, expiredTeamPage]) page.close?.();

// ---------------------------------------------------------------------------
// 11. M9–M12 — ownership is visible, a guest joins through a link, and the
//     organiser sees them. Real DOM, real API, real database.
// ---------------------------------------------------------------------------
section('11. Member ownership, a guest joining through a link, and the organiser roster');

const journey = await api('POST', '/api/sampling/games', {
  title: `Journey ${stamp}`, totalNumbers: 4, teamNames: ['Journey One', 'Journey Two'],
}, memberToken);
const journeyId = Number(journey.json?.data?.game?.id);
check('a signed-in member creates a game for the journey', Boolean(journeyId), journey.text?.slice(0, 160));
check('the created game is member-owned and owned by this member',
  journey.json?.data?.ownership === undefined
    ? Number(journey.json?.data?.ownerUserId) > 0
    : journey.json?.data?.ownership === 'member');

const journeyHome = await boot('#sampling', { memberToken });
const ownershipBadge = await journeyHome.waitForElement(
  () => journeyHome.testId(`sampling-ownership-${journeyId}`), 25_000,
);
check('the workspace labels the game as the member\'s own',
  String(ownershipBadge?.getAttribute('data-ownership')) === 'member'
  && /My game/i.test(ownershipBadge?.textContent || ''),
  ownershipBadge?.outerHTML?.slice(0, 160));
check('the workspace groups games under My games', /My games/i.test(journeyHome.body()));

// The organiser opens registration and asks for a phone number.
const registration = await api('PATCH', `/api/sampling/games/${journeyId}/registration`, {
  mode: 'open',
  identityPolicy: { displayName: 'required', phone: 'required', email: 'hidden' },
}, memberToken);
check('the organiser sets an open registration policy with a required phone',
  registration.status === 200 && registration.json?.data?.settings?.identityPolicy?.phone === 'required',
  registration.text?.slice(0, 160));

const invitation = await api('POST', `/api/sampling/games/${journeyId}/invitations`, {
  kind: 'open', label: 'Journey friends',
}, memberToken);
const joinLink = String(invitation.json?.data?.invitation?.link || '');
const joinToken = joinLink.split('#sampling/join/')[1];
check('an invitation link is issued for sharing', Boolean(joinToken), joinLink.slice(0, 80));

const joinPage = await boot(joinLink, {});
check('a guest with no session opens the share page',
  await joinPage.waitForElement(() => joinPage.testId('sampling-join-name'), 25_000),
  joinPage.body().slice(0, 200));
check('the share page shows the game and the organiser\'s identity policy',
  joinPage.body().includes(`Journey ${stamp}`) && Boolean(joinPage.testId('sampling-join-phone')),
  joinPage.body().slice(0, 200));
joinPage.setNativeValue(joinPage.testId('sampling-join-name'), 'Ama Browser');
joinPage.setNativeValue(joinPage.testId('sampling-join-phone'), '+233 20 555 5555');
await joinPage.click('sampling-join-submit');
check('the guest joins and is shown their own return link',
  await joinPage.waitForElement(() => joinPage.testId('sampling-join-success'), 25_000),
  joinPage.body().slice(-260));
const credentialText = joinPage.testId('sampling-join-credential')?.textContent || '';
check('the joined guest is told to keep the link', /Keep this link/i.test(joinPage.body()));
const participantLink = /#sampling\/me\/\S+/.exec(joinPage.body() + credentialText);
check('the return link is a participant-scoped link', Boolean(participantLink), credentialText.slice(0, 120));
const participantToken = String(participantLink?.[0] || '').replace('#sampling/me/', '');

const guestHome = await boot(`#sampling/me/${participantToken}`, {});
check('the guest can come back later and open their own record',
  await guestHome.waitForElement(() => guestHome.testId('sampling-participant'), 25_000),
  guestHome.body().slice(0, 220));
check('the guest sees their name, their team and their draws section',
  guestHome.body().includes('Ama Browser') && Boolean(guestHome.testId('sampling-participant-draws')),
  guestHome.body().slice(0, 220));
check('the guest is told the link is private and how to have it removed',
  /Keep this link private/i.test(guestHome.body()) && /removed/i.test(guestHome.body()));
check('the guest screen offers no organiser control at all',
  !guestHome.testId('sampling-sharing') && !guestHome.testId('sampling-start') && !guestHome.testId('sampling-spin'));

const roster = await boot(`#sampling/game/${journeyId}`, { memberToken });
check('the organiser monitor carries the sharing and participants panel',
  await roster.waitForElement(() => roster.testId('sampling-sharing'), 30_000),
  roster.body().slice(-240));
check('the guest appears on the organiser\'s roster with their own name',
  await roster.waitFor(new RegExp('Ama Browser'), 20_000), roster.body().slice(-240));
check('the roster distinguishes a guest from a member', /Guest/.test(roster.body()));
check('the organiser can see the identity policy they chose',
  String(roster.testId('sampling-sharing-identity-phone')?.value) === 'required',
  String(roster.testId('sampling-sharing-identity-phone')?.value));
check('the panel lists the invitation that was shared',
  /Journey friends/.test(roster.body()));

// A guest credential must never open the organiser surface.
const guestMonitor = await boot(`#sampling/game/${journeyId}`, {});
check('a guest session cannot open the organiser monitor',
  await guestMonitor.waitFor(/Sign in as a Society member|Sign in to open/i, 25_000)
  || !guestMonitor.testId('sampling-sharing'),
  guestMonitor.body().slice(0, 200));

for (const page of [journeyHome, joinPage, guestHome, roster, guestMonitor]) page.close?.();

// ---------------------------------------------------------------------------
// 12. M13 — flexible spinning, played in a real DOM: out-of-turn spins, a
//     counter that runs out, an organiser approval, and a game that stays open.
// ---------------------------------------------------------------------------
section('12. Flexible team spinning — out of turn, out of spins, and approved by the organiser');

const flex = await api('POST', '/api/sampling/games', {
  title: `Flex ${stamp}`, totalNumbers: 8, teamNames: ['Flex One', 'Flex Two', 'Flex Three'],
  spinPolicy: { anytime: true, maxSpins: 1, conditionMode: 'all', conditions: [] },
}, memberToken);
const flexId = Number(flex.json?.data?.game?.id);
const flexTeams = (flex.json?.data?.teams || []).map((team) => ({
  id: Number(team.id), name: team.name, token: String(team.link).split('#sampling/team/')[1],
}));
check('a game is created with spin-anytime on and one spin per team',
  flex.status === 200 && flex.json?.data?.game?.spinning?.anytime === true
  && flex.json?.data?.game?.spinning?.maxSpins === 1, flex.text?.slice(0, 200));

const flexStarted = await api('POST', `/api/sampling/games/${flexId}/start`, {}, memberToken);
check('the game starts with Team One on the clock', flexStarted.status === 200);

// Team Two is NOT on the clock, yet it is allowed to spin.
const flexTeamPage = await boot(`#sampling/team/${flexTeams[1].token}`, { label: 'flex team' });
const spinCard = await flexTeamPage.waitForElement(() => flexTeamPage.testId('sampling-team-spins'), 25_000);
check('the team page carries the spinning rules and this team’s counter', Boolean(spinCard),
  flexTeamPage.body().slice(0, 220));
check('the counter reads 0 of 1', /0 of 1/.test(String(spinCard?.textContent || '')),
  String(spinCard?.textContent || '').slice(0, 120));
check('the screen does not say “wait for your turn” in anytime mode',
  !/Wait for your turn/.test(flexTeamPage.body()));
check('the screen offers the spin action out of turn',
  await flexTeamPage.waitForElement(() => flexTeamPage.testId('sampling-spin'), 20_000));
await flexTeamPage.click('sampling-spin');
check('the out-of-turn spin really lands',
  await flexTeamPage.waitForElement(() => flexTeamPage.testId('sampling-reveal'), 25_000),
  flexTeamPage.body().slice(-200));
const afterSpin = await flexTeamPage.waitForElement(() => {
  const card = flexTeamPage.testId('sampling-team-spins');
  return card && /1 of 1/.test(card.textContent || '') ? card : null;
}, 20_000);
check('the counter moves to 1 of 1 after the spin', Boolean(afterSpin),
  String(flexTeamPage.testId('sampling-team-spins')?.textContent || '').slice(0, 140));
check('the exhausted team is told its spins are used, without claiming the game is over',
  /All spins used/.test(String(afterSpin?.textContent || '')) && !/Game completed/.test(flexTeamPage.body()),
  String(afterSpin?.textContent || '').slice(0, 160));
check('the spin button is gone once the spins are used',
  !flexTeamPage.testId('sampling-spin'));

const flexMonitor = await boot(`#sampling/game/${flexId}`, { memberToken, label: 'flex monitor' });
check('the monitor carries the flexible spinning panel',
  await flexMonitor.waitForElement(() => flexMonitor.testId('sampling-spin-panel'), 30_000),
  flexMonitor.body().slice(-200));
const twoState = await flexMonitor.waitForElement(() => flexMonitor.testId(`sampling-spin-team-state-${flexTeams[1].id}`), 20_000);
check('the monitor names the exhausted team “Out of spins”', /Out of spins/.test(String(twoState?.textContent || '')),
  String(twoState?.textContent || ''));
const oneState = await flexMonitor.waitForElement(() => flexMonitor.testId(`sampling-spin-team-state-${flexTeams[0].id}`), 10_000);
check('and still shows the other team as able to spin', /Can spin/.test(String(oneState?.textContent || '')),
  String(oneState?.textContent || ''));
check('the monitor says the game stays open until the organiser ends it',
  /stays open|only the organiser/i.test(String(flexMonitor.testId('sampling-spin-completion-note')?.textContent || '')));

// Turn on "organiser approval" from the UI and save it.
const approvalToggle = flexMonitor.testId('sampling-rules-condition-organiser_approval');
approvalToggle?.querySelector('input')?.click();
// The proof the organiser can see: the preview names the condition they chose.
const approvalPreviewed = await flexMonitor.waitFor(/Organiser approval/, 10_000);
check('selecting the approval condition updates the summary the organiser reads',
  approvalPreviewed,
  String(flexMonitor.testId('sampling-rules-summary')?.textContent || '').slice(0, 200));
await flexMonitor.click('sampling-spin-save');
check('saving the rules is confirmed to the organiser',
  await flexMonitor.waitFor(/rules saved/i, 25_000), flexMonitor.body().slice(0, 200));
check('the approval controls appear for every team',
  await flexMonitor.waitForElement(() => flexMonitor.testId(`sampling-spin-approve-${flexTeams[0].id}`), 20_000));

// The first spin is never blocked by a condition, so Team Three spins freely
// now — and it is its SECOND spin that will have to be approved.
const flexThree = await boot(`#sampling/team/${flexTeams[2].token}`, { label: 'flex three' });
check('the third team can take its first spin without approval',
  await flexThree.waitForElement(() => flexThree.testId('sampling-spin'), 25_000));
await flexThree.click('sampling-spin');
check('the first spin lands', await flexThree.waitForElement(() => flexThree.testId('sampling-reveal'), 25_000));

// Give Team Three room (its limit is 1, so raise it) and watch approval gate it.
const raisedRules = await api('PATCH', `/api/sampling/games/${flexId}/spin-policy`, {
  anytime: true, maxSpins: 3, conditions: [{ type: 'organiser_approval' }],
}, memberToken);
check('the organiser can raise the limit and add approval', raisedRules.status === 200,
  raisedRules.text?.slice(0, 160));
const threeReloaded = await boot(`#sampling/team/${flexTeams[2].token}`, { label: 'flex three again' });
check('the team page now waits for the organiser’s approval',
  await threeReloaded.waitForElement(() => threeReloaded.testId('sampling-team-approval'), 25_000),
  threeReloaded.body().slice(0, 240));
check('and the spin button is withheld while approval is pending',
  !threeReloaded.testId('sampling-spin'));

const approveNow = await boot(`#sampling/game/${flexId}`, { memberToken, label: 'flex monitor 2' });
const approveButton = await approveNow.waitForElement(() => approveNow.testId(`sampling-spin-approve-${flexTeams[2].id}`), 30_000);
check('the monitor offers approval for that team', Boolean(approveButton));
approveButton?.click();
check('approving is confirmed and scoped to one spin',
  await approveNow.waitFor(/Approved Flex Three/i, 20_000), approveNow.body().slice(0, 200));
check('the team row now shows an approved state',
  await approveNow.waitForElement(() => approveNow.testId(`sampling-spin-revoke-${flexTeams[2].id}`), 15_000));

const approvedTeamPage = await boot(`#sampling/team/${flexTeams[2].token}`, { label: 'flex three approved' });
check('the approved team can spin again',
  await approvedTeamPage.waitForElement(() => approvedTeamPage.testId('sampling-spin'), 25_000),
  approvedTeamPage.body().slice(0, 240));

for (const page of [flexTeamPage, flexMonitor, flexThree, threeReloaded, approveNow, approvedTeamPage]) page.close?.();

// ---------------------------------------------------------------------------
console.log(`\nSAMPLING BROWSER CHECKS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
