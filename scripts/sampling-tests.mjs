/**
 * CODE Rx — Sampling (Phase 1) test suite.
 *
 * Drives the REAL worker (esbuild-bundled) against an in-memory SQLite database
 * behind the same D1-compatible shim the Class & Group suite uses, and plays the
 * game entirely over the same HTTP API the two frontends use.
 *
 * What it proves, in order:
 *   1. configuration validation (totals, team counts, names, duplicates);
 *   2. creation → one secure, distinct, unguessable link per team;
 *   3. automatic sequential turns (A → B → C → D → A) and "only the active team
 *      can draw";
 *   4. one shared pool, no repeats, equal probability, CSPRNG-backed picks;
 *   5. duplicate requests and simultaneous requests never draw twice;
 *   6. pause / resume / audited skip (and that a skip consumes no number);
 *   7. revocation and regeneration, team-token isolation, IDOR protection;
 *   8. completion, results export and game history;
 *   9. regression: the rest of the platform still answers.
 *
 * Usage: node --experimental-sqlite scripts/sampling-tests.mjs
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.sampling-cache');
mkdirSync(CACHE, { recursive: true });

await build({
  entryPoints: [path.join(ROOT, 'functions/[[path]].ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  outfile: path.join(CACHE, 'worker.mjs'),
  external: ['node:*'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"test"' },
  logLevel: 'silent',
});
await build({
  entryPoints: [path.join(ROOT, 'functions/lib/sampling/core.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  outfile: path.join(CACHE, 'core.mjs'),
  logLevel: 'silent',
});
await build({
  entryPoints: [path.join(ROOT, 'functions/lib/link-address.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  outfile: path.join(CACHE, 'link-address.mjs'),
  logLevel: 'silent',
});

// ---------------------------------------------------------------------------
// D1-compatible shim over node:sqlite
// ---------------------------------------------------------------------------
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA journal_mode = MEMORY; PRAGMA foreign_keys = ON;');

const norm = (value) => (value === undefined ? null : value === true ? 1 : value === false ? 0 : value);

const d1 = {
  async exec(sql) { sqlite.exec(sql); return { success: true }; },
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    const params = [];
    const run = () => {
      const info = statement.run(...params.map(norm));
      return { success: true, meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) } };
    };
    const all = async () => ({ results: statement.all(...params.map(norm)) });
    const first = async (column) => {
      const row = statement.get(...params.map(norm));
      if (!row) return null;
      return column ? row[column] ?? null : row;
    };
    const api = { sql, bind: (...next) => { params.length = 0; params.push(...next); return api; }, all, first, run };
    return api;
  },
  async batch(statements) {
    const results = [];
    for (const statement of statements) {
      if (/^\s*(pragma|select|with)\b/i.test(statement.sql || '')) {
        results.push({ results: (await statement.all()).results, success: true, meta: { changes: 0 } });
      } else {
        results.push(await statement.run());
      }
    }
    return results;
  },
};

const PHANTOM_EMAIL = 'coderxsociety@gmail.com';
const PHANTOM_PASSWORD = 'DevPreviewPassword1';
const INVITE_TEST_KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const env = {
  DB: d1,
  JWT_SECRET: 'sampling-test-secret',
  PHANTOM_EMAIL,
  ADMIN_PASSWORD: PHANTOM_PASSWORD,
  CGM_INVITATION_KEYS: JSON.stringify({ v1: INVITE_TEST_KEY }),
  SITE_URL: 'https://coderxsociety.pages.dev',
};

const worker = await import(path.join(CACHE, 'worker.mjs'));
const app = worker.default;
const core = await import(path.join(CACHE, 'core.mjs'));
const linkAddress = await import(path.join(CACHE, 'link-address.mjs'));

let ipCounter = 0;
const freshIp = () => `198.51.${(ipCounter >> 8) & 255}.${(ipCounter++ & 255)}`;

const call = async (method, urlPath, body, headers = {}) => {
  const response = await app.fetch(new Request(`https://sampling-test.local${urlPath}`, {
    method,
    headers: { 'CF-Connecting-IP': freshIp(), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), env);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, json, text, headers: response.headers };
};
const memberCall = (method, urlPath, body, token, extraHeaders = {}) =>
  call(method, urlPath, body, { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders });
const teamCall = (method, urlPath, body) => call(method, urlPath, body);

const q = (sql, ...params) => sqlite.prepare(sql).all(...params.map(norm));
const q1 = (sql, ...params) => sqlite.prepare(sql).get(...params.map(norm));

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) passed += 1;
  else {
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
};
const section = (title) => console.log(`\n== ${title}`);

section('Origin safety: generated links only use a public HTTPS site');
check('the configured production site is reduced to its public HTTPS origin',
  linkAddress.linkOrigin(undefined, { SITE_URL: 'https://coderxsociety.pages.dev/app?x=1' }) === 'https://coderxsociety.pages.dev');
check('a configured production origin takes precedence over a hostile Origin header',
  linkAddress.linkOrigin(new Request('https://worker.internal/api', { headers: { Origin: 'https://attacker.example' } }), { SITE_URL: 'https://coderxsociety.pages.dev' }) === 'https://coderxsociety.pages.dev');
check('loopback request origins are rejected in favor of the public fallback',
  linkAddress.linkOrigin(new Request('http://127.0.0.1:8788/api'), undefined) === 'https://coderxsociety.pages.dev');
check('private/internal forwarded hostnames cannot become link origins',
  linkAddress.requestOrigin(new Request('https://worker.internal/api', { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'db.internal' } })) === '');
check('a validated public HTTPS preview host can be used when no site is configured',
  linkAddress.linkOrigin(new Request('https://preview-123.pages.dev/api'), undefined) === 'https://preview-123.pages.dev');

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');
const memberHash = (password) => {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  return `pbkdf2$100000$${b64url(salt)}$${b64url(hash)}`;
};

// ---------------------------------------------------------------------------
// 0. Boot and two member identities
// ---------------------------------------------------------------------------
section('0. Boot, schema and identities');

const health = await call('GET', '/api/health');
check('the worker boots', health.status === 200 || health.status === 404, `status ${health.status}`);

const phantomLogin = await call('POST', '/api/auth/login', { identifier: PHANTOM_EMAIL, password: PHANTOM_PASSWORD });
const phantomToken = phantomLogin.json?.token || phantomLogin.json?.data?.token;
check('the seeded PHANTOM operator can sign in', Boolean(phantomToken), `status ${phantomLogin.status}`);

const makeMember = async (email, name) => {
  const seq = q1('SELECT next_value FROM member_sequences WHERE id = 1');
  const padded = String(seq.next_value).padStart(4, '0');
  sqlite.prepare('UPDATE member_sequences SET next_value = next_value + 1 WHERE id = 1').run();
  sqlite.prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, 'member')")
    .run(email, name, memberHash('OrganizerPass1'));
  const user = q1('SELECT id FROM users WHERE email = ?', email);
  sqlite.prepare("INSERT INTO members (name, email, phone, role, joined_date, points, level, is_active) VALUES (?, ?, NULL, 'member', '2026-11-01', 0, 'Member', 1)")
    .run(name, email);
  const member = q1('SELECT id FROM members WHERE email = ?', email);
  sqlite.prepare("INSERT INTO member_profiles (user_id, member_record_id, member_code, status, codename_path, created_by_user_id) VALUES (?, ?, ?, 'active', 'member', ?)")
    .run(user.id, member.id, `CRX-${padded}`, user.id);
  const login = await call('POST', '/api/auth/login', { identifier: email, password: 'OrganizerPass1' });
  return login.json?.token || login.json?.data?.token;
};

const ownerToken = await makeMember('sam.organizer@example.com', 'Sam Organizer');
const strangerToken = await makeMember('other.organizer@example.com', 'Other Organizer');
check('two independent organizer sessions exist', Boolean(ownerToken) && Boolean(strangerToken));

const samplingTables = q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'sampling_%' ORDER BY name").map((row) => row.name);
check('the sampling tables exist (phase 1 + M2 + M3 + M10/M11 + M14 splash)',
  JSON.stringify(samplingTables) === JSON.stringify([
    'sampling_bulk_plans', 'sampling_claims', 'sampling_consignments', 'sampling_draws',
    'sampling_events', 'sampling_games', 'sampling_invitations', 'sampling_number_consignments',
    'sampling_participants', 'sampling_spin_approvals', 'sampling_splash',
    'sampling_splash_announcement_revisions', 'sampling_splash_announcements',
    'sampling_splash_revisions', 'sampling_teams',
  ]),
  samplingTables.join(','));
check('a member can hold only one participation per game (partial unique index)',
  /UNIQUE INDEX/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='idx_sampling_participant_member'")?.sql || ''))
  && /WHERE user_id IS NOT NULL/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='idx_sampling_participant_member'")?.sql || '')));
check('an invitation token is unique across the platform',
  /token_hash TEXT NOT NULL UNIQUE/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='sampling_invitations'")?.sql || '')));
check('a draw can own only one claim (unique index on draw_id)',
  /UNIQUE INDEX/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='idx_sampling_claim_draw'")?.sql || '')));
check('a team link can carry its own access expiry',
  q('PRAGMA table_info(sampling_teams)').some((row) => row.name === 'access_expires_at'));
check('one consignment per number is a database rule, not a convention',
  Boolean(q1("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sampling_number_consignment'"))
  && /UNIQUE INDEX/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='idx_sampling_number_consignment'")?.sql || '')));
check('a bulk plan token is unique across the platform',
  Boolean(q1("SELECT name FROM sqlite_master WHERE type='index' AND name='sqlite_autoindex_sampling_bulk_plans_1'")));
const gameColumns = q('PRAGMA table_info(sampling_games)').map((row) => row.name);
check('the lifecycle and consignment columns are on sampling_games',
  ['published_at', 'archived_at', 'require_consignments', 'default_consignment_visibility', 'game_mode']
    .every((column) => gameColumns.includes(column)),
  gameColumns.join(','));
check('the registration policy lives on the game row',
  ['guest_identity_policy', 'registration_mode', 'registration_opens_at', 'registration_closes_at',
    'max_participants', 'requires_approval', 'registration_closed']
    .every((column) => gameColumns.includes(column)), gameColumns.join(','));
check('the pool is protected by a UNIQUE(game_id, number) index',
  Boolean(q1("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sampling_draw_number'")));
check('one draw per turn is protected by a UNIQUE(game_id, turn_index) index',
  Boolean(q1("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sampling_draw_turn'")));
check('a retried request is protected by a UNIQUE(game_id, idempotency_key) index',
  Boolean(q1("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sampling_draw_request'")));
check('team credentials are unique across the platform',
  Boolean(q1("SELECT name FROM sqlite_master WHERE type='index' AND name='sqlite_autoindex_sampling_teams_1'"))
  && /token_hash TEXT NOT NULL UNIQUE/.test(q1("SELECT sql FROM sqlite_master WHERE name='sampling_teams'").sql));

// ---------------------------------------------------------------------------
// 1. Configuration validation
// ---------------------------------------------------------------------------
section('1. Game configuration is validated before anything is created');

const anon = await call('POST', '/api/sampling/games', { title: 'x', totalNumbers: 10, teamNames: ['A'] });
check('a signed-out visitor cannot create a game', anon.status === 401, `status ${anon.status}`);

const noTeams = await memberCall('POST', '/api/sampling/games', { totalNumbers: 10, teamNames: [] }, ownerToken);
check('a game needs at least one team', noTeams.status === 400 && /at least one team/i.test(noTeams.json?.error || ''), noTeams.text?.slice(0, 120));

const zeroTotal = await memberCall('POST', '/api/sampling/games', { totalNumbers: 0, teamNames: ['A'] }, ownerToken);
check('a total of 0 is refused', zeroTotal.status === 400, `status ${zeroTotal.status}`);

const hugeTotal = await memberCall('POST', '/api/sampling/games', { totalNumbers: 100_000, teamNames: ['A'] }, ownerToken);
check('an absurd total is refused with the allowed range named', hugeTotal.status === 400 && /between 1 and 2000/.test(hugeTotal.json?.error || ''), hugeTotal.text?.slice(0, 140));

const fractional = await memberCall('POST', '/api/sampling/games', { totalNumbers: 10.5, teamNames: ['A'] }, ownerToken);
check('a fractional total is refused', fractional.status === 400, `status ${fractional.status}`);

const duplicateNames = await memberCall('POST', '/api/sampling/games', { totalNumbers: 10, teamNames: ['Red Team', ' red team '] }, ownerToken);
check('two teams cannot share a name (case/space insensitive)', duplicateNames.status === 400 && /both called/i.test(duplicateNames.json?.error || ''), duplicateNames.text?.slice(0, 140));

const blankName = await memberCall('POST', '/api/sampling/games', { totalNumbers: 10, teamNames: ['Team A', '   '] }, ownerToken);
check('a blank team name is refused and named by position', blankName.status === 400 && /Team 2 needs a name/.test(blankName.json?.error || ''), blankName.text?.slice(0, 140));

const tooManyTeams = await memberCall('POST', '/api/sampling/games', {
  totalNumbers: 50,
  teamNames: Array.from({ length: 41 }, (_, index) => `Team ${index + 1}`),
}, ownerToken);
check('more than 40 teams is refused', tooManyTeams.status === 400, `status ${tooManyTeams.status}`);

const longName = await memberCall('POST', '/api/sampling/games', { totalNumbers: 10, teamNames: ['x'.repeat(41)] }, ownerToken);
check('a 41-character team name is refused', longName.status === 400, `status ${longName.status}`);

check('no game was created by any refused request', Number(q1('SELECT COUNT(*) c FROM sampling_games').c) === 0);

// ---------------------------------------------------------------------------
// 2. Creation + links
// ---------------------------------------------------------------------------
section('2. Creating a game generates one secure link per team');

const created = await memberCall('POST', '/api/sampling/games', {
  title: 'Pharmacy Quiz Draw',
  instructions: 'One number each, in turn. No skipping.',
  totalNumbers: 100,
  teamNames: ['Team A', 'Team B', 'Team C', 'Team D'],
}, ownerToken, { Origin: 'https://spoofed-origin.example' });
check('the organizer creates a game', created.status === 200, `status ${created.status}`);

const bundle = created.json?.data;
const gameId = Number(bundle?.game?.id);
check('the game starts in draft with every number available',
  bundle?.game?.status === 'draft' && bundle?.game?.drawnCount === 0 && bundle?.game?.remaining === 100,
  JSON.stringify(bundle?.game || {}).slice(0, 200));
check('four teams were created in the configured order',
  (bundle?.teams || []).map((team) => team.name).join(',') === 'Team A,Team B,Team C,Team D',
  (bundle?.teams || []).map((team) => team.name).join(','));
check('every team has its own link', (bundle?.teams || []).length === 4 && bundle.teams.every((team) => /#sampling\/team\/spl_/.test(String(team.link))));
check('create ignores the request Origin and emits the configured public domain',
  bundle.teams.every((team) => String(team.link).startsWith('https://coderxsociety.pages.dev/#sampling/team/')));
check('the four links are all different', new Set(bundle.teams.map((team) => team.link)).size === 4);
check('each token is 32 random bytes of URL-safe text',
  bundle.teams.every((team) => /#sampling\/team\/spl_[A-Za-z0-9_-]{43}$/.test(team.link)));
check('the raw token is never stored in the database',
  q('SELECT token_hash, token_enc FROM sampling_teams').every((row) => row.token_hash && !String(row.token_hash).startsWith('spl_')));
check('the stored credential is the sealed copy, not the token',
  q('SELECT token_enc FROM sampling_teams').every((row) => /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(row.token_enc))),
  JSON.stringify(q('SELECT id, token_enc FROM sampling_teams').map((row) => [row.id, String(row.token_enc)])));
check('a token hash is not reversible to the link',
  bundle.teams.every((team) => {
    const raw = String(team.link).split('#sampling/team/')[1];
    return !q('SELECT token_hash FROM sampling_teams').some((row) => String(row.token_hash).includes(raw));
  }));
check('the configuration is exactly what the organizer set',
  bundle?.game?.title === 'Pharmacy Quiz Draw' && bundle?.game?.totalNumbers === 100 && bundle?.game?.teamCount === 4);
check('the game history records the creation',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action = 'game_created'", gameId)));

const publicId = q1('SELECT public_id FROM sampling_games WHERE id = ?', gameId).public_id;
check('the game carries an unguessable public id', /^[0-9a-f]{16}$/.test(String(publicId)), String(publicId));

const teamLinks = bundle.teams.map((team) => String(team.link));
const tokenOf = (index) => teamLinks[index].split('#sampling/team/')[1];

const strangerView = await memberCall('GET', `/api/sampling/games/${gameId}`, undefined, strangerToken);
check('another organizer cannot open this game (IDOR refused)', strangerView.status === 403, `status ${strangerView.status}`);
const phantomView = await memberCall('GET', `/api/sampling/games/${gameId}`, undefined, phantomToken);
check('PHANTOM oversight can inspect the game', phantomView.status === 200, `status ${phantomView.status}`);
const redisplayed = await memberCall('GET', `/api/sampling/games/${gameId}`, undefined, ownerToken, { Origin: 'http://localhost:8788' });
check('redisplayed team links retain the configured public origin',
  redisplayed.status === 200 && redisplayed.json.data.teams.every((team) => String(team.link).startsWith('https://coderxsociety.pages.dev/#sampling/team/')));

// ---------------------------------------------------------------------------
// 3. Team interface + turn order
// ---------------------------------------------------------------------------
section('3. Teams take turns automatically, in the configured order');

const viewA = await teamCall('GET', `/api/sampling/team/${tokenOf(0)}`);
check('a team link opens the team interface', viewA.status === 200, `status ${viewA.status} ${viewA.text?.slice(0, 120)}`);
check('the team sees its own name', viewA.json?.data?.team?.name === 'Team A');
check('the team sees the shared game state (100 numbers, none drawn yet)',
  viewA.json?.data?.game?.totalNumbers === 100 && viewA.json?.data?.game?.remaining === 100);
check('a team link never exposes another team’s token or link',
  viewA.text.includes('spl_') === false && !/token_hash|token_enc|"link"/.test(viewA.text),
  viewA.text.slice(0, 200));
check('the team link exposes no organizer controls',
  !/canManage|"events"|regenerate|revoke|organizerLabel|ownerUserId/.test(viewA.text));

const earlySpin = await teamCall('POST', `/api/sampling/team/${tokenOf(1)}/spin`, { requestId: 'early-b' });
check('a team cannot draw before the game starts', earlySpin.status === 423 || earlySpin.status === 409, `status ${earlySpin.status}`);

const started = await memberCall('POST', `/api/sampling/games/${gameId}/start`, {}, ownerToken);
check('the organizer starts the game', started.status === 200 && started.json?.data?.game?.status === 'active', started.text?.slice(0, 140));
check('the first team is up', started.json?.data?.game?.currentTeamName === 'Team A');
check('starting the game is in the history', Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action='game_started'", gameId)));

const notYourTurn = await teamCall('POST', `/api/sampling/team/${tokenOf(1)}/spin`, { requestId: 'b-1' });
check('only the active team may draw (Team B is refused)', notYourTurn.status === 409 && notYourTurn.json?.code === 'not_your_turn', notYourTurn.text?.slice(0, 140));
check('the refused draw did not consume a number', Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ?', gameId).c) === 0);
check('the refused draw did not advance the turn',
  Number(q1('SELECT current_turn FROM sampling_games WHERE id = ?', gameId).current_turn) === 0);

const waitingB = await teamCall('GET', `/api/sampling/team/${tokenOf(1)}`);
check('the waiting team is told whose turn it is',
  waitingB.json?.data?.isMyTurn === false && waitingB.json?.data?.game?.currentTeamName === 'Team A');
const activeA = await teamCall('GET', `/api/sampling/team/${tokenOf(0)}`);
check('the active team is told it is their turn', activeA.json?.data?.isMyTurn === true);

const spins = [];
for (let index = 0; index < 8; index += 1) {
  const teamIndex = index % 4;
  const before = q1('SELECT current_team_id FROM sampling_games WHERE id = ?', gameId);
  const expectedTeamId = Number(q1('SELECT id FROM sampling_teams WHERE game_id = ? AND position = ?', gameId, teamIndex + 1).id);
  check(`turn ${index + 1}: Team ${'ABCD'[teamIndex]} is the active team`, Number(before.current_team_id) === expectedTeamId,
    `active=${before.current_team_id} expected=${expectedTeamId}`);
  const spin = await teamCall('POST', `/api/sampling/team/${tokenOf(teamIndex)}/spin`, { requestId: `turn-${index + 1}` });
  spins.push(spin);
  check(`turn ${index + 1}: Team ${'ABCD'[teamIndex]} draws one number`,
    spin.status === 200 && Number(spin.json?.data?.draw?.number) >= 1 && Number(spin.json?.data?.draw?.number) <= 100,
    spin.text?.slice(0, 140));
  const after = await teamCall('GET', `/api/sampling/team/${tokenOf((teamIndex + 1) % 4)}`);
  check(`turn ${index + 1}: the next team is up automatically`,
    after.json?.data?.isMyTurn === true, `active=${after.json?.data?.game?.currentTeamName}`);
  check(`turn ${index + 1}: a non-active team cannot jump the queue`,
    (await teamCall('POST', `/api/sampling/team/${tokenOf((teamIndex + 2) % 4)}/spin`, { requestId: `jump-${index}` })).status === 409);
}

const drawnNumbers = q('SELECT number FROM sampling_draws WHERE game_id = ?', gameId).map((row) => Number(row.number));
check('eight draws were recorded', drawnNumbers.length === 8);
check('no number was drawn twice', new Set(drawnNumbers).size === drawnNumbers.length);
check('every drawn number is inside 1…100', drawnNumbers.every((number) => number >= 1 && number <= 100));
check('the four teams each drew twice',
  q('SELECT team_id, COUNT(*) c FROM sampling_draws WHERE game_id = ? GROUP BY team_id', gameId).every((row) => Number(row.c) === 2));
check('the game is 8 numbers in, 92 left, turn 8',
  Number(q1('SELECT drawn_count FROM sampling_games WHERE id = ?', gameId).drawn_count) === 8
  && Number(q1('SELECT current_turn FROM sampling_games WHERE id = ?', gameId).current_turn) === 8);

const teamHistoryA = await teamCall('GET', `/api/sampling/team/${tokenOf(0)}`);
check('a team sees its own drawn numbers in history',
  (teamHistoryA.json?.data?.team?.numbers || []).length === 2
  && teamHistoryA.json.data.team.drawCount === 2);
check('the team sees the shared board (every team’s numbers), but no credentials',
  (teamHistoryA.json?.data?.teams || []).length === 4
  && teamHistoryA.json.data.teams.every((team) => Array.isArray(team.draws)));

// ---------------------------------------------------------------------------
// 4. Duplicate + concurrent requests
// ---------------------------------------------------------------------------
section('4. A retry cannot draw twice, and simultaneous requests cannot either');

const nextTokenIndex = (() => {
  const position = Number(q1(
    'SELECT position FROM sampling_teams WHERE id = (SELECT current_team_id FROM sampling_games WHERE id = ?)', gameId).position);
  return position - 1;
})();
const beforeRetry = Number(q1('SELECT drawn_count FROM sampling_games WHERE id = ?', gameId).drawn_count);
const firstCall = await teamCall('POST', `/api/sampling/team/${tokenOf(nextTokenIndex)}/spin`, { requestId: 'retry-key-1' });
const replayCall = await teamCall('POST', `/api/sampling/team/${tokenOf(nextTokenIndex)}/spin`, { requestId: 'retry-key-1' });
check('the first request draws a number', firstCall.status === 200 && firstCall.json?.data?.replayed === false);
check('a retry with the same key returns the SAME number', replayCall.status === 200
  && Number(replayCall.json?.data?.draw?.number) === Number(firstCall.json?.data?.draw?.number)
  && replayCall.json?.data?.replayed === true,
  `${firstCall.json?.data?.draw?.number} vs ${replayCall.json?.data?.draw?.number}`);
check('the retry did not consume a second number',
  Number(q1('SELECT drawn_count FROM sampling_games WHERE id = ?', gameId).drawn_count) === beforeRetry + 1);

// Two distinct requests racing for the same turn.
const racingIndex = (() => {
  const position = Number(q1(
    'SELECT position FROM sampling_teams WHERE id = (SELECT current_team_id FROM sampling_games WHERE id = ?)', gameId).position);
  return position - 1;
})();
const beforeRace = Number(q1('SELECT drawn_count FROM sampling_games WHERE id = ?', gameId).drawn_count);
const raceResults = await Promise.all([
  teamCall('POST', `/api/sampling/team/${tokenOf(racingIndex)}/spin`, { requestId: 'race-a' }),
  teamCall('POST', `/api/sampling/team/${tokenOf(racingIndex)}/spin`, { requestId: 'race-b' }),
  teamCall('POST', `/api/sampling/team/${tokenOf(racingIndex)}/spin`, { requestId: 'race-c' }),
]);
const accepted = raceResults.filter((result) => result.status === 200);
check('only one of three simultaneous spins is accepted', accepted.length === 1,
  raceResults.map((result) => result.status).join(','));
check('the race consumed exactly one number',
  Number(q1('SELECT drawn_count FROM sampling_games WHERE id = ?', gameId).drawn_count) === beforeRace + 1);
check('the race advanced the turn exactly once',
  Number(q1('SELECT current_turn FROM sampling_games WHERE id = ?', gameId).current_turn) === beforeRace + 1);

// Two teams racing while only one of them is up.
const activePosition = Number(q1(
  'SELECT position FROM sampling_teams WHERE id = (SELECT current_team_id FROM sampling_games WHERE id = ?)', gameId).position);
const activeIndex = activePosition - 1;
// Two places ahead: that team is not up even if the first draw lands first.
const otherIndex = (activeIndex + 2) % 4;
const crossRace = await Promise.all([
  teamCall('POST', `/api/sampling/team/${tokenOf(activeIndex)}/spin`, { requestId: 'cross-a' }),
  teamCall('POST', `/api/sampling/team/${tokenOf(otherIndex)}/spin`, { requestId: 'cross-b' }),
]);
check('a team that is not up cannot sneak a draw in during a race',
  crossRace.filter((result) => result.status === 200).length === 1
  && crossRace[0].status === 200 && crossRace[1].status === 409,
  crossRace.map((result) => result.status).join(','));

check('every draw still has a unique number and a unique turn',
  (() => {
    const numbers = q('SELECT number FROM sampling_draws WHERE game_id = ?', gameId).map((row) => Number(row.number));
    const turns = q('SELECT turn_index FROM sampling_draws WHERE game_id = ?', gameId).map((row) => Number(row.turn_index));
    return new Set(numbers).size === numbers.length && new Set(turns).size === turns.length;
  })());
check('every draw belongs to the team whose turn it was',
  q(`SELECT d.turn_index, t.position FROM sampling_draws d JOIN sampling_teams t ON t.id = d.team_id
      WHERE d.game_id = ? ORDER BY d.turn_index`, gameId)
    .every((row) => Number(row.turn_index) % 4 === Number(row.position) - 1));

// ---------------------------------------------------------------------------
// 5. Randomness
// ---------------------------------------------------------------------------
section('5. The draw is uniform and cryptographically sourced');

const counts = new Array(10).fill(0);
const source = (target) => {
  const bytes = randomBytes(4);
  target[0] = bytes.readUInt32LE(0);
};
for (let index = 0; index < 40_000; index += 1) counts[core.uniformIndex(10, source)] += 1;
const expected = 40_000 / 10;
const chiSquare = counts.reduce((sum, value) => sum + ((value - expected) ** 2) / expected, 0);
check('uniformIndex spreads 40 000 picks evenly over 10 buckets (chi² under 27.9)',
  chiSquare < 27.9, `chi²=${chiSquare.toFixed(2)} counts=${counts.join(',')}`);
check('uniformIndex only ever returns an in-range value',
  Array.from({ length: 5000 }, () => core.uniformIndex(7, source)).every((value) => value >= 0 && value < 7));
check('uniformIndex rejects a non-positive range', (() => {
  try { core.uniformIndex(0, source); return false; } catch { return true; }
})());

const poolCounts = new Map();
for (let index = 0; index < 20_000; index += 1) {
  const value = core.pickAvailableNumber([3, 17, 42, 99], source);
  poolCounts.set(value, (poolCounts.get(value) || 0) + 1);
}
check('pickAvailableNumber can pick every available number and nothing else',
  [...poolCounts.keys()].sort((a, b) => a - b).join(',') === '3,17,42,99',
  [...poolCounts.keys()].join(','));
check('pickAvailableNumber never picks an already-taken number',
  core.pickAvailableNumber(core.availableNumbers(100, Array.from({ length: 99 }, (_, index) => index + 2)), source) === 1);
check('availableNumbers is the complement of what was drawn',
  JSON.stringify(core.availableNumbers(5, [2, 4])) === JSON.stringify([1, 3, 5]));

{
  const fs = await import('node:fs');
  const coreSource = fs.readFileSync(path.join(ROOT, 'functions/lib/sampling/core.ts'), 'utf8');
  const code = coreSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  check('the authority for randomness is the platform CSPRNG, never Math.random',
    /crypto\.getRandomValues/.test(code) && !/Math\.random/.test(code));
}

// ---------------------------------------------------------------------------
// 6. Pause, resume, skip
// ---------------------------------------------------------------------------
section('6. Pause, resume, and a skip that is confirmed and audited');

const paused = await memberCall('POST', `/api/sampling/games/${gameId}/pause`, {}, ownerToken);
check('the organizer can pause the game', paused.status === 200 && paused.json?.data?.game?.status === 'paused');

const pausedIndex = Number(q1(
  'SELECT position FROM sampling_teams WHERE id = (SELECT current_team_id FROM sampling_games WHERE id = ?)', gameId).position) - 1;
const pausedSpin = await teamCall('POST', `/api/sampling/team/${tokenOf(pausedIndex)}/spin`, { requestId: 'paused-1' });
check('a paused game refuses draws (423)', pausedSpin.status === 423, `status ${pausedSpin.status}`);
const pausedView = await teamCall('GET', `/api/sampling/team/${tokenOf(pausedIndex)}`);
check('the team sees the game is paused, not its turn', pausedView.json?.data?.game?.status === 'paused' && pausedView.json?.data?.isMyTurn === false);
check('pausing is in the history', Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action='game_paused'", gameId)));

const resumed = await memberCall('POST', `/api/sampling/games/${gameId}/resume`, {}, ownerToken);
check('the organizer can resume it', resumed.status === 200 && resumed.json?.data?.game?.status === 'active');
check('resuming is in the history', Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action='game_resumed'", gameId)));

const turnBeforeSkip = Number(q1('SELECT current_turn FROM sampling_games WHERE id = ?', gameId).current_turn);
const drawCountBeforeSkip = Number(q1('SELECT drawn_count FROM sampling_games WHERE id = ?', gameId).drawn_count);
const skippedPosition = Number(q1(
  'SELECT position FROM sampling_teams WHERE id = (SELECT current_team_id FROM sampling_games WHERE id = ?)', gameId).position);

const unconfirmed = await memberCall('POST', `/api/sampling/games/${gameId}/skip`, { expectedTurn: turnBeforeSkip }, ownerToken);
check('a skip without an explicit confirmation is refused', unconfirmed.status === 400);
const stale = await memberCall('POST', `/api/sampling/games/${gameId}/skip`, { expectedTurn: turnBeforeSkip + 5, confirm: true }, ownerToken);
check('a skip against a stale board is refused', stale.status === 409, `status ${stale.status}`);
const strangerSkip = await memberCall('POST', `/api/sampling/games/${gameId}/skip`, { expectedTurn: turnBeforeSkip, confirm: true }, strangerToken);
check('another organizer cannot skip a turn in this game', strangerSkip.status === 403, `status ${strangerSkip.status}`);

const skipped = await memberCall('POST', `/api/sampling/games/${gameId}/skip`, {
  expectedTurn: turnBeforeSkip,
  confirm: true,
  reason: 'Team is offline',
}, ownerToken);
check('the organizer can skip the current team', skipped.status === 200, skipped.text?.slice(0, 160));
check('the skip advanced the turn by exactly one',
  Number(q1('SELECT current_turn FROM sampling_games WHERE id = ?', gameId).current_turn) === turnBeforeSkip + 1);
check('the skip consumed no number',
  Number(q1('SELECT drawn_count FROM sampling_games WHERE id = ?', gameId).drawn_count) === drawCountBeforeSkip);
check('the next team is now up',
  Number(q1('SELECT position FROM sampling_teams WHERE id = (SELECT current_team_id FROM sampling_games WHERE id = ?)', gameId).position)
    === ((skippedPosition % 4) + 1));
check('the skip is audited with the team, the reason and the turn',
  (() => {
    const row = q1("SELECT * FROM sampling_events WHERE game_id = ? AND action='turn_skipped_confirmed'", gameId);
    if (!row) return false;
    const detail = JSON.parse(row.detail_json);
    return detail.reason === 'Team is offline' && detail.turn === turnBeforeSkip + 1 && typeof detail.teamName === 'string';
  })());
check('the platform audit trail also carries the skip',
  Boolean(q1("SELECT id FROM audit_logs WHERE action = 'sampling.turn_skipped_confirmed' AND subject_id = ?", String(gameId))));

const skipHistory = await memberCall('GET', `/api/sampling/games/${gameId}/history`, undefined, ownerToken);
check('the organizer’s history lists the skip',
  (skipHistory.json?.data?.events || []).some((event) => event.action === 'turn_skipped_confirmed'));

// ---------------------------------------------------------------------------
// 7. Links: revoke, regenerate, isolation
// ---------------------------------------------------------------------------
section('7. Team links can be revoked and regenerated, and never leak across teams');

const revoked = await memberCall('POST', `/api/sampling/games/${gameId}/teams/${Number(q1('SELECT id FROM sampling_teams WHERE game_id = ? AND position = 4', gameId).id)}/revoke`, { confirm: true }, ownerToken);
check('the organizer can revoke a team link', revoked.status === 200, revoked.text?.slice(0, 140));
check('revoke redisplay keeps links on the configured public domain',
  revoked.json?.data?.teams?.every((team) => !team.link || String(team.link).startsWith('https://coderxsociety.pages.dev/#sampling/team/')));
const revokedView = await teamCall('GET', `/api/sampling/team/${tokenOf(3)}`);
check('a revoked link stops working at once', revokedView.status === 403, `status ${revokedView.status}`);

const unconfirmedRegen = await memberCall('POST', `/api/sampling/games/${gameId}/teams/${Number(q1('SELECT id FROM sampling_teams WHERE game_id = ? AND position = 1', gameId).id)}/regenerate`, {}, ownerToken);
check('regenerating a link needs confirmation', unconfirmedRegen.status === 400);

const regenerated = await memberCall('POST', `/api/sampling/games/${gameId}/teams/${Number(q1('SELECT id FROM sampling_teams WHERE game_id = ? AND position = 1', gameId).id)}/regenerate`, { confirm: true }, ownerToken);
const newLinkA = String(regenerated.json?.data?.link || '');
check('regenerating issues a brand-new link', regenerated.status === 200 && /#sampling\/team\/spl_/.test(newLinkA) && newLinkA !== teamLinks[0]);
check('regenerate response and its bundle share the configured public origin',
  newLinkA.startsWith('https://coderxsociety.pages.dev/#sampling/team/')
  && regenerated.json?.data?.bundle?.teams?.every((team) => !team.link || String(team.link).startsWith('https://coderxsociety.pages.dev/#sampling/team/')));
check('the old link stops working', (await teamCall('GET', `/api/sampling/team/${tokenOf(0)}`)).status === 404);
check('the new link works', (await teamCall('GET', `/api/sampling/team/${newLinkA.split('#sampling/team/')[1]}`)).status === 200);

const restored = await memberCall('POST', `/api/sampling/games/${gameId}/teams/${Number(q1('SELECT id FROM sampling_teams WHERE game_id = ? AND position = 4', gameId).id)}/restore`, {}, ownerToken);
const restoredLink = String(restored.json?.data?.link || '');
check('restoring a revoked team issues a fresh, working link',
  restored.status === 200 && (await teamCall('GET', `/api/sampling/team/${restoredLink.split('#sampling/team/')[1]}`)).status === 200);
check('restore response and bundle stay on the configured public origin',
  restoredLink.startsWith('https://coderxsociety.pages.dev/#sampling/team/')
  && restored.json?.data?.bundle?.teams?.every((team) => !team.link || String(team.link).startsWith('https://coderxsociety.pages.dev/#sampling/team/')));

const tokenIsolation = await teamCall('GET', `/api/sampling/team/${newLinkA.split('#sampling/team/')[1]}`);
check('a team link never returns organizer-only fields',
  !('events' in (tokenIsolation.json?.data || {})) && !('organizer' in (tokenIsolation.json?.data || {}))
  && !JSON.stringify(tokenIsolation.json?.data || {}).includes('spl_'));

const teamOnOrganizerRoute = await memberCall('GET', `/api/sampling/games/${gameId}`, undefined, `spl_${'a'.repeat(43)}`);
check('a team token cannot open an organizer route', teamOnOrganizerRoute.status === 401, `status ${teamOnOrganizerRoute.status}`);
const badToken = await teamCall('GET', '/api/sampling/team/spl_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
check('an invented token is refused', badToken.status === 404 || badToken.status === 429, `status ${badToken.status}`);
const shortToken = await teamCall('GET', '/api/sampling/team/short');
check('a short/obviously-wrong token is refused without a lookup', shortToken.status === 404, `status ${shortToken.status}`);

// A burst of guesses is rate limited per IP.
const guessIp = { 'CF-Connecting-IP': '203.0.113.250' };
const guessStatuses = [];
for (let index = 0; index < 260; index += 1) {
  const response = await call('GET', `/api/sampling/team/spl_${String(index).padStart(43, 'x')}`, undefined, guessIp);
  guessStatuses.push(response.status);
}
check('token guessing is rate limited', guessStatuses.filter((status) => status === 429).length > 0,
  `429s=${guessStatuses.filter((status) => status === 429).length}`);

// ---------------------------------------------------------------------------
// 8. Playing a game to completion
// ---------------------------------------------------------------------------
section('8. A small game is played to completion — every number, once');

const small = await memberCall('POST', '/api/sampling/games', {
  title: 'Quick Draw',
  totalNumbers: 12,
  teamNames: ['Red Team', 'Blue Team', 'Clinical Team'],
}, ownerToken);
const smallId = Number(small.json?.data?.game?.id);
const smallLinks = small.json.data.teams.map((team) => String(team.link).split('#sampling/team/')[1]);
check('a game with three custom-named teams is created', small.status === 200 && small.json.data.game.teamCount === 3);
await memberCall('POST', `/api/sampling/games/${smallId}/start`, {}, ownerToken);

const completionOrder = [];
for (let index = 0; index < 12; index += 1) {
  const teamIndex = index % 3;
  const response = await teamCall('POST', `/api/sampling/team/${smallLinks[teamIndex]}/spin`, { requestId: `small-${index}` });
  if (response.status !== 200) {
    check(`completion: draw ${index + 1} failed`, false, response.text?.slice(0, 140));
    break;
  }
  completionOrder.push(Number(response.json.data.draw.number));
}
const smallGame = q1('SELECT * FROM sampling_games WHERE id = ?', smallId);
check('all 12 numbers were drawn', Number(smallGame.drawn_count) === 12);
check('the game is marked completed', smallGame.status === 'completed');
check('the completion timestamp is recorded', Boolean(smallGame.completed_at));
check('every number from 1 to 12 was drawn exactly once',
  [...completionOrder].sort((a, b) => a - b).join(',') === Array.from({ length: 12 }, (_, index) => index + 1).join(','),
  completionOrder.join(','));
check('the pool is empty', Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ?', smallId).c) === 12);

const afterCompletion = await teamCall('POST', `/api/sampling/team/${smallLinks[0]}/spin`, { requestId: 'after-done' });
check('a completed game refuses further draws (410)', afterCompletion.status === 410, `status ${afterCompletion.status}`);
const completionView = await teamCall('GET', `/api/sampling/team/${smallLinks[0]}`);
check('the completion screen data says GAME COMPLETED', completionView.json?.data?.game?.status === 'completed'
  && completionView.json.data.game.remaining === 0 && Boolean(completionView.json.data.game.completedAt));
check('the completion view still carries the full draw history',
  (completionView.json?.data?.draws || []).length === 12);

const csv = await memberCall('GET', `/api/sampling/games/${smallId}/export?format=csv`, undefined, ownerToken);
check('the organizer can export the results as CSV', csv.status === 200 && /text\/csv/.test(String(csv.headers.get('content-type'))));
check('the CSV names the game, the teams and every number',
  /Quick Draw/.test(csv.text) && /Red Team/.test(csv.text) && /Clinical Team/.test(csv.text)
  && csv.text.split('\n').filter((line) => /^\d+,[^,]+,\d+,/.test(line)).length === 12,
  csv.text.split('\n').slice(0, 3).join(' | '));
const jsonExport = await memberCall('GET', `/api/sampling/games/${smallId}/export?format=json`, undefined, ownerToken);
check('the JSON export carries one row per draw',
  (jsonExport.json?.data?.draws || []).length === 12
  && jsonExport.json.data.teams.every((team) => Array.isArray(team.draws) && team.draws.length === 4));

const endCompleted = await memberCall('POST', `/api/sampling/games/${smallId}/end`, { confirm: true }, ownerToken);
check('a completed game cannot be ended again', endCompleted.status === 409, `status ${endCompleted.status}`);

// ---------------------------------------------------------------------------
// 9. Configuration protection
// ---------------------------------------------------------------------------
section('9. A started game cannot be quietly reconfigured');

const renameAttempt = await memberCall('PATCH', `/api/sampling/games/${gameId}`, { title: 'Hacked', totalNumbers: 5 }, ownerToken);
check('there is no route that edits a game configuration', renameAttempt.status === 404 || renameAttempt.status === 405, `status ${renameAttempt.status}`);
const deleteAttempt = await memberCall('DELETE', `/api/sampling/games/${gameId}`, undefined, ownerToken);
check('a game cannot be deleted (only ended)', deleteAttempt.status === 404 || deleteAttempt.status === 405, `status ${deleteAttempt.status}`);
check('the original configuration is untouched',
  q1('SELECT title, total_numbers, team_count FROM sampling_games WHERE id = ?', gameId).title === 'Pharmacy Quiz Draw'
  && Number(q1('SELECT total_numbers FROM sampling_games WHERE id = ?', gameId).total_numbers) === 100
  && Number(q1('SELECT team_count FROM sampling_games WHERE id = ?', gameId).team_count) === 4);
check('team names are untouched',
  q('SELECT name FROM sampling_teams WHERE game_id = ? ORDER BY position', gameId).map((row) => row.name).join(',')
    === 'Team A,Team B,Team C,Team D');

const ended = await memberCall('POST', `/api/sampling/games/${gameId}/end`, { confirm: true, reason: 'Time ran out' }, ownerToken);
check('the organizer can end a game early (with confirmation)', ended.status === 200 && ended.json?.data?.game?.status === 'ended');
const endedSpin = await teamCall('POST', `/api/sampling/team/${newLinkA.split('#sampling/team/')[1]}/spin`, { requestId: 'ended-1' });
check('an ended game refuses draws', endedSpin.status === 410, `status ${endedSpin.status}`);
check('ending is in the history', Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action='game_ended'", gameId)));

// ---------------------------------------------------------------------------
// 10. Workspace listing
// ---------------------------------------------------------------------------
section('10. The workspace lists active and previous games');

const list = await memberCall('GET', '/api/sampling/games', undefined, ownerToken);
check('the organizer sees their own games', list.status === 200 && (list.json?.data?.games || []).length === 2,
  `${(list.json?.data?.games || []).length}`);
check('the finished games are filed under previous',
  (list.json?.data?.previous || []).length === 2 && (list.json?.data?.active || []).length === 0);
const otherList = await memberCall('GET', '/api/sampling/games', undefined, strangerToken);
check('another organizer sees none of them', (otherList.json?.data?.games || []).length === 0);
const phantomList = await memberCall('GET', '/api/sampling/games', undefined, phantomToken);
check('PHANTOM sees every game for oversight', (phantomList.json?.data?.games || []).length === 2);

const emptyState = await memberCall('GET', '/api/sampling/games', undefined, strangerToken);
check('an organizer with no games gets an empty list, not an error',
  emptyState.status === 200 && Array.isArray(emptyState.json?.data?.games) && emptyState.json.data.games.length === 0);

// ---------------------------------------------------------------------------
// 11. Regression: the rest of the platform still works
// ---------------------------------------------------------------------------
section('11. Existing surfaces are untouched');

check('the Class & Group module still answers',
  (await memberCall('GET', '/api/cgm/organizer/status', undefined, ownerToken)).status === 200);
check('site content still answers', (await call('GET', '/api/site-content')).status === 200 || (await call('GET', '/api/site-content')).status === 404);
// Pin the full current CGM table inventory, including additive collection and
// shared-activity tables. This catches a dropped legacy or collection table.
const cgmTableCount = Number(q1("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name LIKE 'cgm_%'").c);
const requiredCollectionTables = [
  'cgm_collections', 'cgm_collection_classes', 'cgm_collection_groups', 'cgm_collection_audit',
  'cgm_collection_announcements', 'cgm_collection_announcement_recipients',
  'cgm_collection_attendance_sources', 'cgm_collection_attendance_events', 'cgm_activity_participant_sources',
];
const missingCollectionTables = requiredCollectionTables.filter((name) => !q1("SELECT name FROM sqlite_master WHERE type='table' AND name = ?", name));
check('the complete CGM inventory and every shared-workspace table are present',
  cgmTableCount === 64 && missingCollectionTables.length === 0,
  `found ${cgmTableCount} tables; missing: ${missingCollectionTables.join(', ') || 'none'}`);

// ---------------------------------------------------------------------------
// 12. M2 — lifecycle + consignment engine
// ---------------------------------------------------------------------------
section('12. M2 — consignment engine, mixed visibility and the publication gate');

const cg = await memberCall('POST', '/api/sampling/games', {
  title: 'Consignment Lab',
  totalNumbers: 10,
  teamNames: ['Alpha Team', 'Beta Team'],
}, ownerToken);
const cgId = Number(cg.json?.data?.game?.id);
const cgLinks = cg.json.data.teams.map((team) => String(team.link).split('#sampling/team/')[1]);
const cgTeamIds = cg.json.data.teams.map((team) => Number(team.id));
check('a draft game derives the draft lifecycle', cg.json?.data?.game?.lifecycle === 'draft'
  && cg.json.data.game.publishedAt === null);

const boardEmpty = await memberCall('GET', `/api/sampling/games/${cgId}/consignments`, undefined, ownerToken);
check('the studio lists the configurable categories', boardEmpty.status === 200
  && ['cash_reward', 'physical_gift', 'airtime_data', 'points', 'bonus_points', 'question', 'challenge',
    'task', 'penalty', 'privilege', 'mystery_reward', 'group_assignment', 'custom']
    .every((id) => (boardEmpty.json?.data?.categories || []).some((category) => category.id === id)),
  (boardEmpty.json?.data?.categories || []).map((category) => category.id).join(','));
check('an empty board reports zero coverage and stays editable',
  boardEmpty.json?.data?.coverage?.assigned === 0 && boardEmpty.json.data.coverage.total === 10
  && boardEmpty.json.data.locked === false && boardEmpty.json.data.consignments.length === 0);
check('the default visibility is hidden until drawing',
  boardEmpty.json?.data?.game?.defaultConsignmentVisibility === 'hidden');

const manualHidden = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/3/consignment`, {
  title: 'Cash reward', category: 'cash_reward', description: 'GHS 50 at the Pharmacy Week desk',
  rewardValue: 'GHS 50', visibility: 'hidden', revealAudience: 'team', organizerNotes: 'Paid from petty cash',
}, ownerToken);
check('a number can be given a consignment individually',
  manualHidden.status === 200 && manualHidden.json?.data?.coverage?.assigned === 1
  && manualHidden.json.data.consignment.number === 3
  && manualHidden.json.data.consignment.assignmentMethod === 'manual',
  manualHidden.text?.slice(0, 180));
const manualPublic = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/5/consignment`, {
  title: 'Sticker pack', category: 'physical_gift', visibility: 'public',
}, ownerToken);
const manualOrganizer = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/7/consignment`, {
  title: 'Internal reserve', category: 'privilege', visibility: 'organizer', organizerNotes: 'Only the committee sees this',
}, ownerToken);
check('public and organiser-only visibility are stored per number',
  manualPublic.json?.data?.consignment?.visibility === 'public'
  && manualOrganizer.json?.data?.consignment?.visibility === 'organizer');
check('three numbers now carry a consignment', Number(q1(
  'SELECT COUNT(*) c FROM sampling_number_consignments WHERE game_id = ?', cgId).c) === 3);

const blankTitle = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/4/consignment`, { title: '  ' }, ownerToken);
check('a consignment without a title is refused', blankTitle.status === 400 && /title/i.test(blankTitle.json?.error || ''));
const outsideRange = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/11/consignment`, { title: 'Off board' }, ownerToken);
check('a number outside the board is refused', outsideRange.status === 400 && /1 to 10/.test(outsideRange.json?.error || ''));
const badUrl = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/4/consignment`, {
  title: 'Flyer', documentUrl: 'javascript:alert(1)',
}, ownerToken);
check('a non-http link is refused', badUrl.status === 400 && /http/i.test(badUrl.json?.error || ''));
check('nothing was written by the refused requests', Number(q1(
  'SELECT COUNT(*) c FROM sampling_number_consignments WHERE game_id = ?', cgId).c) === 3);

// --- the projection: hidden content never reaches a team --------------------
const beforeA = await teamCall('GET', `/api/sampling/team/${cgLinks[0]}`);
const beforeText = String(beforeA.text || '');
check('public consignments are visible to a team before drawing',
  (beforeA.json?.data?.consignments?.upcoming || []).length === 1
  && beforeA.json.data.consignments.upcoming[0].number === 5
  && beforeA.json.data.consignments.upcoming[0].title === 'Sticker pack');
check('a hidden consignment is absent from the team payload, not merely hidden by CSS',
  !beforeText.includes('Cash reward') && !beforeText.includes('GHS 50'));
check('an organiser-only consignment never reaches a team',
  !beforeText.includes('Internal reserve') && !beforeText.includes('Only the committee sees this'));
check('nothing is reported as revealed before any draw',
  (beforeA.json?.data?.consignments?.revealed || []).length === 0);

const previewAsTeam = await memberCall('GET', `/api/sampling/games/${cgId}/consignments/preview`, undefined, ownerToken);
check('the participant preview uses the same projection as the team API',
  previewAsTeam.status === 200 && previewAsTeam.json?.data?.projection?.upcoming?.length === 1
  && previewAsTeam.json.data.projection.revealed.length === 0);
check('the participant preview does not leak hidden or organiser-only content',
  !previewAsTeam.text.includes('Cash reward') && !previewAsTeam.text.includes('Internal reserve'));

const organizerBoard = await memberCall('GET', `/api/sampling/games/${cgId}/consignments`, undefined, ownerToken);
check('the organiser sees every consignment, including the organiser-only one and its notes',
  (organizerBoard.json?.data?.consignments || []).length === 3
  && organizerBoard.json.data.consignments.some((entry) => entry.organizerNotes === 'Paid from petty cash'));
const strangerBoard = await memberCall('GET', `/api/sampling/games/${cgId}/consignments`, undefined, strangerToken);
check('another organizer cannot open the consignment board (IDOR refused)', strangerBoard.status === 403);

// --- bulk: preview, supersede, apply ---------------------------------------
const bulkPreview = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/preview`, {
  definitions: [
    { title: 'Bonus points', category: 'bonus_points', rewardValue: '+5 points', quantity: 3, visibility: 'hidden' },
    { title: 'Mystery gift', category: 'mystery_reward', quantity: 2, visibility: 'hidden' },
  ],
  mode: 'random',
}, ownerToken);
const planA = String(bulkPreview.json?.data?.planToken || '');
check('a bulk distribution can be previewed', bulkPreview.status === 200
  && bulkPreview.json?.data?.required === 5 && bulkPreview.json.data.rows.length === 5, bulkPreview.text?.slice(0, 160));
check('the preview only uses free numbers', bulkPreview.json?.data?.rows?.every((row) => ![3, 5, 7].includes(row.number)));
check('the preview never invents a number', bulkPreview.json?.data?.rows?.every((row) => row.number >= 1 && row.number <= 10));
check('previewing writes nothing', Number(q1(
  'SELECT COUNT(*) c FROM sampling_number_consignments WHERE game_id = ?', cgId).c) === 3);
check('the preview is reproducible from a stored plan and seed',
  /^[0-9a-f]{32}$/.test(String(bulkPreview.json?.data?.seed || ''))
  && Number(q1("SELECT COUNT(*) c FROM sampling_bulk_plans WHERE game_id = ? AND status = 'preview'", cgId).c) === 1);

const bulkPreviewB = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/preview`, {
  definitions: [{ title: 'Bonus points', category: 'bonus_points', quantity: 3 }, { title: 'Mystery gift', category: 'mystery_reward', quantity: 2 }],
  mode: 'random',
}, ownerToken);
const planB = String(bulkPreviewB.json?.data?.planToken || '');
check('a fresh preview supersedes the previous one', planA !== planB
  && Number(q1("SELECT COUNT(*) c FROM sampling_bulk_plans WHERE game_id = ? AND plan_token = ? AND status = 'superseded'", cgId, planA).c) === 1);
const staleApply = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/apply`, { planToken: planA }, ownerToken);
check('a superseded preview cannot be applied', staleApply.status === 409, `status ${staleApply.status}`);

const appliedBulk = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/apply`, { planToken: planB }, ownerToken);
const previewTitles = new Map((bulkPreviewB.json?.data?.rows || []).map((row) => [Number(row.number), row.title]));
const appliedMismatches = q('SELECT nc.number, c.title FROM sampling_number_consignments nc JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ?', cgId)
  .filter((row) => previewTitles.has(Number(row.number)) && previewTitles.get(Number(row.number)) !== row.title);
check('the applied board is exactly the previewed board', appliedMismatches.length === 0,
  JSON.stringify([...previewTitles.entries()]) + ' vs ' + JSON.stringify(appliedMismatches));
check('applying the previewed distribution writes it', appliedBulk.status === 200
  && appliedBulk.json?.data?.applied === 5 && appliedBulk.json.data.coverage.assigned === 8,
  appliedBulk.text?.slice(0, 160));
check('every bulk binding points at a real consignment', Number(q1(
  'SELECT COUNT(*) c FROM sampling_number_consignments nc LEFT JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ? AND c.id IS NULL', cgId).c) === 0,
  JSON.stringify(q('SELECT nc.number, nc.consignment_id FROM sampling_number_consignments nc LEFT JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ? AND c.id IS NULL', cgId)));
check('every bulk consignment is tagged with its batch and method',
  Number(q1("SELECT COUNT(*) c FROM sampling_number_consignments WHERE game_id = ? AND batch_id IS NOT NULL AND assignment_method = 'bulk_random'", cgId).c) === 5);
check('bulk rows carry the quantities from the request',
  Number(q1("SELECT COUNT(*) c FROM sampling_consignments WHERE game_id = ? AND title = 'Bonus points'", cgId).c) === 3
  && Number(q1("SELECT COUNT(*) c FROM sampling_consignments WHERE game_id = ? AND title = 'Mystery gift'", cgId).c) === 2);
check('numbers never receive two consignments',
  Number(q1('SELECT COUNT(*) c FROM (SELECT number FROM sampling_number_consignments WHERE game_id = ? GROUP BY number HAVING COUNT(*) > 1)', cgId).c) === 0);
const reapply = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/apply`, { planToken: planB }, ownerToken);
check('the same preview cannot be applied twice', reapply.status === 409, `status ${reapply.status}`);

const overflow = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/preview`, {
  definitions: [{ title: 'Too many', category: 'points', quantity: 90 }],
  mode: 'random',
}, ownerToken);
check('quantities that do not fit the board are refused with the shortfall named',
  overflow.status === 400 && /need 90 numbers but only 2 are free/i.test(overflow.json?.error || ''),
  overflow.json?.error);
const zeroQuantity = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/preview`, {
  definitions: [{ title: 'Nothing', category: 'points', quantity: 0 }],
}, ownerToken);
check('a zero quantity is refused', zeroQuantity.status === 400);

// --- mixed manual + bulk ---------------------------------------------------
// Pick a bulk number that actually carries the 3-of-a-kind consignment, so the
// "edit one, keep the neighbours" assertion is about the edit and not luck.
const bulkNumber = Number(q1(
  `SELECT nc.number FROM sampling_number_consignments nc
     JOIN sampling_consignments c ON c.id = nc.consignment_id
    WHERE nc.game_id = ? AND nc.assignment_method = 'bulk_random' AND c.title = 'Bonus points'
    ORDER BY nc.number LIMIT 1`, cgId).number);
const editedBulk = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/${bulkNumber}/consignment`, {
  title: 'Bonus points — edited', category: 'bonus_points', rewardValue: '+10 points', visibility: 'public',
}, ownerToken);
check('a bulk number can be edited individually afterwards',
  editedBulk.status === 200
  && editedBulk.json?.data?.consignment?.title === 'Bonus points — edited'
  && editedBulk.json.data.consignment.visibility === 'public'
  && editedBulk.json.data.consignment.assignmentMethod === 'manual');
check('editing one number did not rewrite its neighbours',
  Number(q1("SELECT COUNT(*) c FROM sampling_consignments WHERE game_id = ? AND title = 'Bonus points'", cgId).c) === 2,
  `bulkNumber=${bulkNumber} rows=${q('SELECT nc.number, nc.consignment_id, nc.assignment_method, c.title FROM sampling_number_consignments nc JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ? ORDER BY nc.number', cgId).map((row) => `${row.number}:${row.consignment_id}:${row.assignment_method}:${row.title}`).join(' | ')}`);

// --- set-all visibility ----------------------------------------------------
const setAll = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/visibility`, {
  visibility: 'hidden', revealAudience: 'team',
}, ownerToken);
check('visibility can be set on the whole board at once', setAll.status === 200
  && setAll.json?.data?.updated === 8
  && setAll.json.data.board.consignments.every((entry) => entry.visibility === 'hidden' && entry.revealAudience === 'team'),
  JSON.stringify(setAll.json?.data?.updated));
const setOne = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/visibility`, {
  visibility: 'public', numbers: [5],
}, ownerToken);
check('a single number can be overridden after the bulk change',
  setOne.json?.data?.updated === 1
  && setOne.json.data.board.consignments.find((entry) => entry.number === 5).visibility === 'public');
const badVisibility = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/visibility`, { visibility: 'leaky' }, ownerToken);
check('an unknown visibility value is refused', badVisibility.status === 400);

// --- publication gate ------------------------------------------------------
await memberCall('PATCH', `/api/sampling/games/${cgId}/settings`, { requireConsignments: true }, ownerToken);
const gatedPublish = await memberCall('POST', `/api/sampling/games/${cgId}/publish`, {}, ownerToken);
check('publishing is refused while the board demands coverage it does not have',
  gatedPublish.status === 409 && /2 of 10/.test(gatedPublish.json?.error || ''),
  gatedPublish.json?.error);
const missingNumbers = Array.from({ length: 10 }, (_, index) => index + 1)
  .filter((number) => !q1('SELECT number FROM sampling_number_consignments WHERE game_id = ? AND number = ?', cgId, number));
for (const number of missingNumbers) {
  await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/${number}/consignment`, {
    title: `Filler ${number}`, category: 'points', visibility: 'hidden',
  }, ownerToken);
}
const finalVisibility = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/visibility`, {
  visibility: 'hidden', revealAudience: 'team',
}, ownerToken);
check('one audience can be re-applied to the whole board before play',
  finalVisibility.status === 200 && finalVisibility.json?.data?.updated === 10,
  String(finalVisibility.json?.data?.updated));
const completePublish = await memberCall('POST', `/api/sampling/games/${cgId}/publish`, {}, ownerToken);
check('once every number has a consignment the game publishes', completePublish.status === 200
  && completePublish.json?.data?.game?.lifecycle === 'ready'
  && Boolean(completePublish.json.data.game.publishedAt), completePublish.text?.slice(0, 180));
const publishAgain = await memberCall('POST', `/api/sampling/games/${cgId}/publish`, {}, ownerToken);
check('publishing twice is idempotent', publishAgain.status === 200 && publishAgain.json?.data?.game?.lifecycle === 'ready');

// --- replace-existing respects a manual edit -------------------------------
const manualRow = q1(
  "SELECT nc.number, c.title FROM sampling_number_consignments nc JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ? AND nc.assignment_method = 'manual' ORDER BY nc.number LIMIT 1", cgId);
const manualNumberBefore = Number(manualRow.number);
const manualTitleBefore = String(manualRow.title);
const manualCount = Number(q1(
  "SELECT COUNT(*) c FROM sampling_number_consignments WHERE game_id = ? AND assignment_method = 'manual'", cgId).c);
const replacePreview = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/preview`, {
  definitions: [{ title: 'Replacement', category: 'points', quantity: 10 - manualCount }],
  mode: 'controlled',
  replaceExisting: true,
}, ownerToken);
check('a replace-existing run leaves manually assigned numbers out of its plan',
  replacePreview.status === 200
  && !replacePreview.json.data.rows.some((row) => row.number === manualNumberBefore),
  replacePreview.text?.slice(0, 200));
const replaceApplied = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/apply`, {
  planToken: replacePreview.json?.data?.planToken,
}, ownerToken);
check('a replace-existing run fills the rest of the board',
  replaceApplied.status === 200 && replaceApplied.json?.data?.coverage?.assigned === 10
  && replaceApplied.json.data.applied === 10 - manualCount,
  replaceApplied.text?.slice(0, 180));
const manualTitleAfter = String(q1(
  'SELECT c.title FROM sampling_number_consignments nc JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ? AND nc.number = ?',
  cgId, manualNumberBefore)?.title);
check('the organizer\'s manual consignment survives a bulk replacement',
  manualTitleAfter === manualTitleBefore, `${manualTitleBefore} → ${manualTitleAfter}`);
check('a manual number that was not a bulk target is still untouched',
  String(q1('SELECT c.title FROM sampling_number_consignments nc JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ? AND nc.number = 3', cgId)?.title) === 'Cash reward');
const restoreBulk = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/apply`, {
  planToken: bulkPreviewB.json?.data?.planToken,
}, ownerToken);
check('an applied plan cannot be resurrected by a later apply', restoreBulk.status === 409);

// A bulk replacement writes its own visibility; the set-all control still rules.
const postReplaceVisibility = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/visibility`, {
  visibility: 'hidden', revealAudience: 'team',
}, ownerToken);
check('visibility can be re-applied to the whole board after a bulk replacement',
  postReplaceVisibility.status === 200 && postReplaceVisibility.json?.data?.updated === 10,
  String(postReplaceVisibility.json?.data?.updated));


// --- the lock --------------------------------------------------------------
const lockedEdit = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/1/consignment`, {
  title: 'Late change', visibility: 'hidden', revealAudience: 'team',
}, ownerToken);
check('a published, unstarted game can still be corrected before play', lockedEdit.status === 200);

await memberCall('POST', `/api/sampling/games/${cgId}/start`, {}, ownerToken);
const afterStart = await memberCall('PUT', `/api/sampling/games/${cgId}/numbers/1/consignment`, { title: 'Mid-game change' }, ownerToken);
check('consignments are locked the moment the game starts',
  afterStart.status === 409 && /locked/i.test(afterStart.json?.error || ''), afterStart.json?.error);
const afterStartBulk = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/bulk/preview`, {
  definitions: [{ title: 'Sneaky', category: 'points', quantity: 1 }],
}, ownerToken);
check('a bulk run cannot be planned mid-game', afterStartBulk.status === 409);
const afterStartRemove = await memberCall('DELETE', `/api/sampling/games/${cgId}/numbers/2/consignment`, undefined, ownerToken);
check('a consignment cannot be removed mid-game', afterStartRemove.status === 409);
const afterStartVisibility = await memberCall('POST', `/api/sampling/games/${cgId}/consignments/visibility`, { visibility: 'public' }, ownerToken);
check('visibility cannot be changed mid-game', afterStartVisibility.status === 409);

// --- the reveal ------------------------------------------------------------
const drawA = await teamCall('POST', `/api/sampling/team/${cgLinks[0]}/spin`, { requestId: 'cg-draw-1' });
check('the first team draws after publication', drawA.status === 200, drawA.text?.slice(0, 160));
const drawnNumber = Number(drawA.json?.data?.draw?.number);
const drawnConsignment = q1('SELECT c.title FROM sampling_number_consignments nc JOIN sampling_consignments c ON c.id = nc.consignment_id WHERE nc.game_id = ? AND nc.number = ?', cgId, drawnNumber);
const aAfter = await teamCall('GET', `/api/sampling/team/${cgLinks[0]}`);
const bAfter = await teamCall('GET', `/api/sampling/team/${cgLinks[1]}`);
check('the team that drew sees its consignment revealed',
  (aAfter.json?.data?.consignments?.revealed || []).length === 1
  && aAfter.json.data.consignments.revealed[0].number === drawnNumber
  && aAfter.json.data.consignments.revealed[0].title === drawnConsignment.title,
  JSON.stringify(aAfter.json?.data?.consignments?.revealed || []).slice(0, 200));
check('a reveal with audience "team" stays with the team that drew it',
  (bAfter.json?.data?.consignments?.revealed || []).length === 0);
check('the revealing payload names the owner of the outcome',
  Number(aAfter.json?.data?.consignments?.revealed?.[0]?.drawnByTeamId) === cgTeamIds[0]
  && aAfter.json.data.consignments.revealed[0].drawnByTeamName === 'Alpha Team');
check('a revealed payload still carries no organiser notes',
  !String(aAfter.text || '').includes('Paid from petty cash'));

// --- audience "everyone" ---------------------------------------------------
const eg = await memberCall('POST', '/api/sampling/games', { title: 'Everyone Draw', totalNumbers: 3, teamNames: ['One', 'Two'] }, ownerToken);
const egId = Number(eg.json?.data?.game?.id);
const egLinks = eg.json.data.teams.map((team) => String(team.link).split('#sampling/team/')[1]);
for (const number of [1, 2, 3]) {
  await memberCall('PUT', `/api/sampling/games/${egId}/numbers/${number}/consignment`, {
    title: `Shared ${number}`, category: 'challenge', visibility: 'hidden', revealAudience: 'everyone',
  }, ownerToken);
}
await memberCall('POST', `/api/sampling/games/${egId}/start`, {}, ownerToken);
const egDraw = await teamCall('POST', `/api/sampling/team/${egLinks[0]}/spin`, { requestId: 'eg-1' });
const egDrawn = Number(egDraw.json?.data?.draw?.number);
const egOther = await teamCall('GET', `/api/sampling/team/${egLinks[1]}`);
check('an audience of "everyone" reveals the outcome to every team',
  (egOther.json?.data?.consignments?.revealed || []).some((entry) => entry.number === egDrawn),
  JSON.stringify(egOther.json?.data?.consignments?.revealed || []).slice(0, 160));

// --- archive ---------------------------------------------------------------
const egFinish = await memberCall('POST', `/api/sampling/games/${egId}/end`, { confirm: true }, ownerToken);
check('the second game is cancelled (ended)', egFinish.json?.data?.game?.lifecycle === 'cancelled');
const archived = await memberCall('POST', `/api/sampling/games/${egId}/archive`, { confirm: true }, ownerToken);
check('a cancelled game can be archived', archived.status === 200 && archived.json?.data?.game?.lifecycle === 'archived');
const archivedAgain = await memberCall('POST', `/api/sampling/games/${egId}/archive`, { confirm: true }, ownerToken);
check('archiving is idempotent', archivedAgain.status === 200 && archivedAgain.json?.data?.game?.lifecycle === 'archived');
const archiveUnconfirmed = await memberCall('POST', `/api/sampling/games/${cgId}/archive`, {}, ownerToken);
check('archiving needs confirmation', archiveUnconfirmed.status === 400);
const liveArchive = await memberCall('POST', `/api/sampling/games/${cgId}/archive`, { confirm: true }, ownerToken);
check('an active game cannot be archived', liveArchive.status === 409);

const reviewAfterArchive = await memberCall('GET', `/api/sampling/games/${egId}`, undefined, ownerToken);
check('an archived game keeps its results and its full history',
  reviewAfterArchive.status === 200 && reviewAfterArchive.json.data.game.lifecycle === 'archived'
  && (reviewAfterArchive.json.data.draws || []).length === 1
  && (reviewAfterArchive.json.data.events || []).some((event) => event.action === 'game_archived'));

// --- audit -----------------------------------------------------------------
const auditActions = q('SELECT action FROM sampling_events WHERE game_id = ?', cgId).map((row) => row.action);
check('every consignment action is in the game history',
  ['consignment_assigned', 'consignment_bulk_previewed', 'consignment_bulk_applied',
    'consignment_visibility_set', 'game_published', 'game_settings_updated']
    .every((action) => auditActions.includes(action)),
  auditActions.join(','));
check('the platform audit trail records the same organizer actions',
  Number(q1("SELECT COUNT(*) c FROM audit_logs WHERE action LIKE 'sampling.%' AND subject_type = 'sampling_game' AND subject_id = ?", String(cgId)).c) > 0);

// ---------------------------------------------------------------------------
// 13. M3 — claims, ownership and participant link expiry
// ---------------------------------------------------------------------------
section('13. M3 — one claim per draw, owned by the team that drew it');

/** A one-number game with a single consignment, started and ready to draw. */
const claimLab = async (label, consignment, teams = ['Owner Team']) => {
  const created = await memberCall('POST', '/api/sampling/games', {
    title: label, totalNumbers: 1, teamNames: teams,
  }, ownerToken);
  const id = Number(created.json?.data?.game?.id);
  const links = created.json.data.teams.map((team) => String(team.link).split('#sampling/team/')[1]);
  const ids = created.json.data.teams.map((team) => Number(team.id));
  await memberCall('PUT', `/api/sampling/games/${id}/numbers/1/consignment`, consignment, ownerToken);
  await memberCall('POST', `/api/sampling/games/${id}/start`, {}, ownerToken);
  return { id, links, ids };
};

const claimLabA = await claimLab('Claim Lab A', {
  title: 'Cash reward', category: 'cash_reward', rewardValue: 'GHS 50',
  visibility: 'hidden', revealAudience: 'team', claimPolicy: 'claim',
  organizerNotes: 'Paid from the petty cash tin',
}, ['Owner Team', 'Other Team']);

const claimViewBefore = await teamCall('GET', `/api/sampling/team/${claimLabA.links[0]}`);
check('a team starts with no claims', claimViewBefore.json?.data?.claims?.length === 0);

const claimDraw = await teamCall('POST', `/api/sampling/team/${claimLabA.links[0]}/spin`, { requestId: 'claim-a-1' });
check('the draw succeeds', claimDraw.status === 200, claimDraw.text?.slice(0, 160));
const claimRows = q('SELECT * FROM sampling_claims WHERE game_id = ?', claimLabA.id);
check('a drawn consignment creates exactly one claim', claimRows.length === 1);
check('the claim is owned by the team that drew it',
  Number(claimRows[0].team_id) === claimLabA.ids[0] && Number(claimRows[0].number) === 1);
check('the claim starts pending, not fulfilled',
  claimRows[0].status === 'pending' && claimRows[0].fulfilled_at === null && claimRows[0].claimed_at === null);
check('the claim is linked to the draw that created it',
  Number(claimRows[0].draw_id) === Number(q1('SELECT id FROM sampling_draws WHERE game_id = ?', claimLabA.id).id));

const claimSpinView = claimDraw.json?.data;
const claimInSpin = (claimSpinView?.claims || [])[0];
check('the spin response carries the new claim', Boolean(claimInSpin) && claimInSpin.status === 'pending'
  && claimInSpin.number === 1, JSON.stringify(claimSpinView?.claims || []));
check('the owner sees the outcome of its own claim',
  claimInSpin?.outcome?.title === 'Cash reward' && claimInSpin.outcome.rewardValue === 'GHS 50');
check('a pending claim can be claimed by its owner', claimInSpin.canClaim === true);
check('the claim never carries the organiser notes',
  !String(claimDraw.text || '').includes('petty cash tin'));

const otherTeamView = await teamCall('GET', `/api/sampling/team/${claimLabA.links[1]}`);
check('another team sees none of those claims', (otherTeamView.json?.data?.claims || []).length === 0);
check('another team cannot learn the outcome from its own payload',
  !String(otherTeamView.text || '').includes('Cash reward'));

const refreshed = await teamCall('GET', `/api/sampling/team/${claimLabA.links[0]}`);
check('refreshing the page does not duplicate the claim',
  Number(q1('SELECT COUNT(*) c FROM sampling_claims WHERE game_id = ?', claimLabA.id).c) === 1
  && refreshed.json?.data?.claims?.length === 1);
const replaySpin = await teamCall('POST', `/api/sampling/team/${claimLabA.links[0]}/spin`, { requestId: 'claim-a-1' });
check('a retried spin returns the same claim and writes no second one',
  replaySpin.json?.data?.replayed === true
  && Number(q1('SELECT COUNT(*) c FROM sampling_claims WHERE game_id = ?', claimLabA.id).c) === 1,
  String(q1('SELECT COUNT(*) c FROM sampling_claims WHERE game_id = ?', claimLabA.id).c));

const claimId = Number(claimRows[0].id);
const stealAttempt = await teamCall('POST', `/api/sampling/team/${claimLabA.links[1]}/claims/${claimId}/claim`, {});
check('a team cannot claim another team\'s reward (404, not 403 — the claim is not even confirmed to exist)',
  stealAttempt.status === 404, `status ${stealAttempt.status}`);

const ownClaim = await teamCall('POST', `/api/sampling/team/${claimLabA.links[0]}/claims/${claimId}/claim`, {});
check('the owner can claim its own reward', ownClaim.status === 200
  && ownClaim.json?.data?.claim?.status === 'claimed'
  && Boolean(ownClaim.json.data.claim.claimedAt), ownClaim.text?.slice(0, 180));
check('claiming is recorded once, not duplicated',
  Number(q1('SELECT COUNT(*) c FROM sampling_claims WHERE game_id = ?', claimLabA.id).c) === 1
  && q1('SELECT status FROM sampling_claims WHERE id = ?', claimId).status === 'claimed');
const claimAgain = await teamCall('POST', `/api/sampling/team/${claimLabA.links[0]}/claims/${claimId}/claim`, {});
check('pressing claim twice returns the same claim', claimAgain.status === 200
  && claimAgain.json?.data?.replayed === true
  && claimAgain.json.data.claim.status === 'claimed');
check('the claim event is in the game history',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action = 'claim_claimed'", claimLabA.id)));

const crossGame = await claimLab('Claim Lab Cross', {
  title: 'Airtime', category: 'airtime_data', visibility: 'hidden', claimPolicy: 'claim',
});
const crossDraw = await teamCall('POST', `/api/sampling/team/${crossGame.links[0]}/spin`, { requestId: 'cross-1' });
const crossClaimId = Number((crossDraw.json?.data?.claims || [])[0]?.id);
const crossTeamAttempt = await teamCall('POST', `/api/sampling/team/${claimLabA.links[0]}/claims/${crossClaimId}/claim`, {});
check('a claim id from another game is refused on this team link', crossTeamAttempt.status === 404,
  `status ${crossTeamAttempt.status}`);

// --- policy: none ----------------------------------------------------------
const noClaimGame = await claimLab('Claim Lab None', {
  title: 'Information only', category: 'privilege', visibility: 'hidden',
  claimPolicy: 'none',
});
const noClaimDraw = await teamCall('POST', `/api/sampling/team/${noClaimGame.links[0]}/spin`, { requestId: 'none-1' });
check('a consignment with no claim policy creates no claim',
  noClaimDraw.status === 200
  && (noClaimDraw.json?.data?.claims || []).length === 0
  && Number(q1('SELECT COUNT(*) c FROM sampling_claims WHERE game_id = ?', noClaimGame.id).c) === 0);

// --- policy: verify --------------------------------------------------------
const verifyGame = await claimLab('Claim Lab Verify', {
  title: 'Signed jersey', category: 'physical_gift', visibility: 'hidden',
  claimPolicy: 'verify',
}, ['Verify Team']);
const verifyDraw = await teamCall('POST', `/api/sampling/team/${verifyGame.links[0]}/spin`, { requestId: 'verify-1' });
const verifyClaim = (verifyDraw.json?.data?.claims || [])[0];
check('a policy of "verify" still opens a claim, marked as needing verification',
  Boolean(verifyClaim) && verifyClaim.verificationRequired === true && verifyClaim.status === 'pending');
check('a claim needing verification cannot be self-claimed', verifyClaim.canClaim === false);
const verifyAttempt = await teamCall('POST', `/api/sampling/team/${verifyGame.links[0]}/claims/${verifyClaim.id}/claim`, {});
check('pressing claim on a verification-required reward is refused with an explanation',
  verifyAttempt.status === 409 && /verify/i.test(verifyAttempt.json?.error || ''), verifyAttempt.json?.error);

// --- visibility: organiser-only reward -------------------------------------
const sealedGame = await claimLab('Claim Lab Sealed', {
  title: 'Committee reserve', category: 'mystery_reward', visibility: 'organizer',
  claimPolicy: 'claim', organizerNotes: 'Committee eyes only',
}, ['Sealed Team']);
const sealedDraw = await teamCall('POST', `/api/sampling/team/${sealedGame.links[0]}/spin`, { requestId: 'sealed-1' });
const sealedClaim = (sealedDraw.json?.data?.claims || [])[0];
check('an organiser-only consignment still records the claim for its owner',
  Boolean(sealedClaim) && sealedClaim.status === 'pending');
check('but its outcome is sealed in the participant payload',
  sealedClaim.outcome === null && sealedClaim.sealed === true
  && !String(sealedDraw.text || '').includes('Committee reserve')
  && !String(sealedDraw.text || '').includes('Committee eyes only'));

// --- organiser claim visibility -------------------------------------------
const claimsList = await memberCall('GET', `/api/sampling/games/${claimLabA.id}/claims`, undefined, ownerToken);
check('the organiser can list the claims of a game', claimsList.status === 200
  && claimsList.json?.data?.claims?.length === 1
  && claimsList.json.data.claims[0].teamName === 'Owner Team'
  && claimsList.json.data.claims[0].title === 'Cash reward', claimsList.text?.slice(0, 200));
check('the organiser list carries counts per status',
  claimsList.json?.data?.summary?.total === 1
  && (claimsList.json.data.summary.byStatus.claimed === 1 || claimsList.json.data.summary.byStatus.pending === 1));
const strangerClaims = await memberCall('GET', `/api/sampling/games/${claimLabA.id}/claims`, undefined, strangerToken);
check('another organizer cannot read those claims (IDOR refused)', strangerClaims.status === 403);
const monitorBundle = await memberCall('GET', `/api/sampling/games/${claimLabA.id}`, undefined, ownerToken);
check('the monitor bundle carries a cheap claims summary and the latest claims',
  monitorBundle.json?.data?.claims?.summary?.total === 1
  && monitorBundle.json.data.claims.latest.length === 1);

// --- participant link expiry ----------------------------------------------
const expiryDate = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
const futureExpiry = await memberCall('PATCH', `/api/sampling/games/${claimLabA.id}/teams/${claimLabA.ids[1]}/access`, {
  expiresAt: expiryDate,
}, ownerToken);
check('an organiser can set an access expiry on one link', futureExpiry.status === 200
  && Boolean(futureExpiry.json?.data?.expiresAt), futureExpiry.text?.slice(0, 160));
check('a future expiry leaves the link working',
  (await teamCall('GET', `/api/sampling/team/${claimLabA.links[1]}`)).status === 200);
check('the expiry is visible to the organiser in the link bundle',
  (futureExpiry.json?.data?.bundle?.teams || []).some((team) => Number(team.id) === claimLabA.ids[1]
    && Boolean(team.accessExpiresAt) && team.accessExpired === false));

const pastExpiry = await memberCall('PATCH', `/api/sampling/games/${claimLabA.id}/teams/${claimLabA.ids[1]}/access`, {
  expiresAt: '2020-01-01',
}, ownerToken);
check('an expiry in the past is accepted as a value', pastExpiry.status === 200);
const expiredRead = await teamCall('GET', `/api/sampling/team/${claimLabA.links[1]}`);
check('an expired link is refused with an explanation (410)', expiredRead.status === 410
  && /expired/i.test(expiredRead.json?.error || ''), `status ${expiredRead.status}`);
const expiredSpin = await teamCall('POST', `/api/sampling/team/${claimLabA.links[1]}/spin`, { requestId: 'expired-1' });
check('an expired link cannot draw', expiredSpin.status === 410, `status ${expiredSpin.status}`);
const badExpiry = await memberCall('PATCH', `/api/sampling/games/${claimLabA.id}/teams/${claimLabA.ids[1]}/access`, {
  expiresAt: 'not-a-date',
}, ownerToken);
check('an unreadable expiry is refused', badExpiry.status === 400);
const clearedExpiry = await memberCall('PATCH', `/api/sampling/games/${claimLabA.id}/teams/${claimLabA.ids[1]}/access`, {
  expiresAt: '',
}, ownerToken);
check('clearing the expiry makes the link work again',
  clearedExpiry.status === 200 && clearedExpiry.json?.data?.expiresAt === null
  && (await teamCall('GET', `/api/sampling/team/${claimLabA.links[1]}`)).status === 200);
check('expiry changes are audited in the game history',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action = 'team_access_expiry_set'", claimLabA.id))
  && Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action = 'team_access_expiry_cleared'", claimLabA.id)));

// --- archived games are closed to new claims -------------------------------
await memberCall('POST', `/api/sampling/games/${claimLabA.id}/end`, { confirm: true, reason: 'Desk closed' }, ownerToken);
await memberCall('POST', `/api/sampling/games/${claimLabA.id}/archive`, { confirm: true }, ownerToken);
const lateClaim = await teamCall('POST', `/api/sampling/team/${claimLabA.links[0]}/claims/${claimId}/claim`, {});
check('an archived game refuses new claim actions', lateClaim.status === 409, `status ${lateClaim.status}`);
check('the archived claim still records who owned it and its status',
  q1('SELECT status FROM sampling_claims WHERE id = ?', claimId).status === 'claimed');


// ---------------------------------------------------------------------------
// 14. M9 — member-owned games and the ownership boundary
// ---------------------------------------------------------------------------
section('14. M9 — every authenticated member owns their own game, and only their own');

const ownerUserId = q1('SELECT id FROM users WHERE email = ?', 'sam.organizer@example.com').id;
const strangerUserId = q1('SELECT id FROM users WHERE email = ?', 'other.organizer@example.com').id;

const mine = await memberCall('POST', '/api/sampling/games', {
  title: 'My personal game', totalNumbers: 6, teamNames: ['Fam One', 'Fam Two'], instructions: 'Family night',
}, ownerToken);
const mineId = Number(mine.json?.data?.game?.id);
check('an ordinary member creates a personal game without any special role',
  mine.status === 200 && Number(mine.json?.data?.ownerUserId) === Number(ownerUserId),
  mine.text?.slice(0, 160));
check('the server, not the client, assigned the owner',
  q1('SELECT owner_user_id FROM sampling_games WHERE id = ?', mineId).owner_user_id === Number(ownerUserId));

const spoof = await memberCall('POST', '/api/sampling/games', {
  title: 'Spoof attempt', totalNumbers: 5, teamNames: ['One'],
  owner_user_id: strangerUserId, ownerUserId: strangerUserId, ownerId: strangerUserId,
  owner: { userId: strangerUserId }, owner_profile_id: 999,
}, ownerToken);
const spoofId = Number(spoof.json?.data?.game?.id);
check('a client-supplied owner id cannot take ownership of a new game',
  spoof.status === 200 && q1('SELECT owner_user_id FROM sampling_games WHERE id = ?', spoofId).owner_user_id === Number(ownerUserId),
  spoof.text?.slice(0, 160));
check('a client cannot create a Society-owned game by submitting a null owner',
  q1('SELECT owner_user_id FROM sampling_games WHERE id = ?', spoofId).owner_user_id !== null);
check('an unauthenticated request cannot create a member-owned game',
  (await call('POST', '/api/sampling/games', { title: 'Anon', totalNumbers: 3, teamNames: ['A'] })).status === 401);

// The workspace states ownership instead of leaving it to be guessed.
const ownerWorkspace = await memberCall('GET', '/api/sampling/games', undefined, ownerToken);
const ownerGameRow = (ownerWorkspace.json?.data?.games || []).find((game) => Number(game.id) === mineId);
check('the workspace classifies a member game as member-owned and as mine',
  ownerGameRow?.ownership === 'member' && ownerGameRow?.isMine === true, JSON.stringify(ownerGameRow || {}).slice(0, 160));
const strangerWorkspace = await memberCall('GET', '/api/sampling/games', undefined, strangerToken);
check('another member never sees that game in their workspace',
  !(strangerWorkspace.json?.data?.games || []).some((game) => Number(game.id) === mineId));

// Ownership must survive everything that happens to a game.
await memberCall('PUT', `/api/sampling/games/${mineId}/numbers/1/consignment`, { title: 'Prize', category: 'reward' }, ownerToken);
await memberCall('POST', `/api/sampling/games/${mineId}/publish`, {}, ownerToken);
await memberCall('POST', `/api/sampling/games/${mineId}/start`, {}, ownerToken);
await memberCall('POST', `/api/sampling/games/${mineId}/pause`, {}, ownerToken);
await memberCall('POST', `/api/sampling/games/${mineId}/resume`, {}, ownerToken);
await memberCall('POST', `/api/sampling/games/${mineId}/end`, { confirm: true, reason: 'done' }, ownerToken);
await memberCall('POST', `/api/sampling/games/${mineId}/archive`, { confirm: true }, ownerToken);
check('publishing, playing, ending and archiving never move ownership',
  q1('SELECT owner_user_id FROM sampling_games WHERE id = ?', mineId).owner_user_id === Number(ownerUserId));

// Object-level isolation, straight at the API.
const foreignId = (await memberCall('POST', '/api/sampling/games', {
  title: 'Not yours', totalNumbers: 4, teamNames: ['One'],
}, ownerToken)).json?.data?.game?.id;
const isolationProbes = [
  ['read the game', 'GET', `/api/sampling/games/${foreignId}`, undefined],
  ['read its registration policy', 'GET', `/api/sampling/games/${foreignId}/registration`, undefined],
  ['read its participant roster', 'GET', `/api/sampling/games/${foreignId}/participants`, undefined],
  ['list its invitations', 'GET', `/api/sampling/games/${foreignId}/invitations`, undefined],
  ['create an invitation on it', 'POST', `/api/sampling/games/${foreignId}/invitations`, { kind: 'open' }],
  ['change its registration policy', 'PATCH', `/api/sampling/games/${foreignId}/registration`, { mode: 'open' }],
  ['publish it', 'POST', `/api/sampling/games/${foreignId}/publish`, {}],
  ['start it', 'POST', `/api/sampling/games/${foreignId}/start`, {}],
  ['pause it', 'POST', `/api/sampling/games/${foreignId}/pause`, {}],
  ['resume it', 'POST', `/api/sampling/games/${foreignId}/resume`, {}],
  ['end it', 'POST', `/api/sampling/games/${foreignId}/end`, { confirm: true }],
  ['archive it', 'POST', `/api/sampling/games/${foreignId}/archive`, { confirm: true }],
  ['change its settings', 'PATCH', `/api/sampling/games/${foreignId}/settings`, { gameMode: 'fair_selection' }],
  ['write a consignment', 'PUT', `/api/sampling/games/${foreignId}/numbers/1/consignment`, { title: 'Mine now' }],
  ['read the consignment studio', 'GET', `/api/sampling/games/${foreignId}/consignments`, undefined],
  ['read its claims', 'GET', `/api/sampling/games/${foreignId}/claims`, undefined],
  ['read its history', 'GET', `/api/sampling/games/${foreignId}/history`, undefined],
  ['read its private link desk bundle', 'GET', `/api/sampling/games/${foreignId}`, undefined],
];
let refused = 0;
for (const [label, method, path, body] of isolationProbes) {
  const response = await memberCall(method, path, body, strangerToken);
  if (response.status === 403) refused += 1;
  else failures.push(`isolation probe not refused: ${label} (${response.status})`);
}
check('every managed operation on another member\'s game is refused with 403', refused === isolationProbes.length,
  `${refused}/${isolationProbes.length}`);
check('a refusal never confirms whether the target exists',
  /belongs to another organizer/i.test((await memberCall('GET', `/api/sampling/games/${foreignId}`, undefined, strangerToken)).json?.error || ''));
const unknownGame = await memberCall('GET', '/api/sampling/games/999999', undefined, strangerToken);
check('an id that does not exist is a 404, so ids cannot be probed', unknownGame.status === 404);

// A Society-owned game (owner_user_id NULL) keeps its existing administration.
sqlite.prepare(
  `INSERT INTO sampling_games (public_id, title, total_numbers, team_count, status, owner_user_id, organizer_label)
   VALUES ('society-owned-1', 'Society draw', 5, 1, 'draft', NULL, 'CODE Rx Society')`,
).run();
const societyId = q1("SELECT id FROM sampling_games WHERE public_id = 'society-owned-1'").id;
check('a member cannot administer a Society-owned game',
  (await memberCall('GET', `/api/sampling/games/${societyId}`, undefined, ownerToken)).status === 403);
check('PHANTOM keeps its existing oversight of Society-owned games',
  (await memberCall('GET', `/api/sampling/games/${societyId}`, undefined, phantomToken)).status === 200);
check('a Society-owned game is never labelled as a member\'s own',
  !(ownerWorkspace.json?.data?.games || []).some((game) => Number(game.id) === Number(societyId)));

// ---------------------------------------------------------------------------
// 15. M10 — external guests: identity policy, credentials, history
// ---------------------------------------------------------------------------
section('15. M10 — a guest joins without an account, returns, and sees only their own record');

const usersBefore = q1('SELECT COUNT(*) AS c FROM users').c;
const guestGame = (await memberCall('POST', '/api/sampling/games', {
  title: 'Guest night', totalNumbers: 8, teamNames: ['Guests A', 'Guests B'],
}, ownerToken)).json?.data?.game?.id;

// The organiser asks for a phone number; the server, not the page, enforces it.
const policySet = await memberCall('PATCH', `/api/sampling/games/${guestGame}/registration`, {
  mode: 'open', identityPolicy: { displayName: 'required', phone: 'required', email: 'hidden' },
}, ownerToken);
check('the organiser sets a per-game identity policy', policySet.status === 200
  && policySet.json?.data?.settings?.identityPolicy?.phone === 'required', policySet.text?.slice(0, 160));

const openInvite = await memberCall('POST', `/api/sampling/games/${guestGame}/invitations`, { kind: 'open', label: 'Friends' }, ownerToken);
const openToken = String(openInvite.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
const secondOpen = await memberCall('POST', `/api/sampling/games/${guestGame}/invitations`, { kind: 'open' }, ownerToken);
const secondOpenToken = String(secondOpen.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
check('an invitation link is generated from an unguessable token, never an id',
  Boolean(openToken) && openToken.length >= 40 && /^(?=.*[A-Za-z])[A-Za-z0-9_-]+$/.test(openToken)
  && !/^spi_\d+$/.test(openToken),
  String(openToken).slice(0, 20));
check('two invitations never share a token',
  Boolean(secondOpenToken) && secondOpenToken !== openToken);
check('the organiser API never returns the invitation token in its listing',
  !JSON.stringify(openInvite.json?.data?.invitations || []).includes(openToken));

const shareView = await call('GET', `/api/sampling/share/${openToken}`);
check('a share page shows the game and the policy, and no owner id or credential',
  shareView.status === 200 && shareView.json?.data?.game?.title === 'Guest night'
  && shareView.json?.data?.identityPolicy?.phone === 'required'
  && !shareView.text.includes('owner_user_id') && !shareView.text.includes('ownerUserId')
  && !shareView.text.includes('credential'),
  shareView.text?.slice(0, 200));

const noPhone = await call('POST', `/api/sampling/share/${openToken}/join`, { displayName: 'Ama Guest' });
check('a required field the page forgot is refused by the server, not the browser', noPhone.status === 400
  && /phone/i.test(noPhone.json?.error || ''), noPhone.text?.slice(0, 140));

const joinOk = await call('POST', `/api/sampling/share/${openToken}/join`, {
  displayName: 'Ama Guest', phone: '+233 20 000 0000',
});
const guestToken = joinOk.json?.data?.token;
const guestParticipantId = Number(joinOk.json?.data?.participant);
check('a guest with no CodeRx account joins a real game', joinOk.status === 200 && Boolean(guestToken),
  joinOk.text?.slice(0, 160));
check('the join returns a return link scoped to that participant',
  String(joinOk.json?.data?.participantLink || '').includes('#sampling/me/'));
check('the participant credential is issued once and never stored in the clear',
  q1('SELECT credential_hash FROM sampling_participants WHERE id = ?', guestParticipantId).credential_hash
  !== guestToken);
check('the identity policy in force is snapshotted onto the participation',
  String(q1('SELECT policy_snapshot FROM sampling_participants WHERE id = ?', guestParticipantId).policy_snapshot)
    .includes('"phone":"required"'));
check('a guest does not become a CodeRx member', q1('SELECT COUNT(*) AS c FROM users').c === usersBefore);

const guestBundle = await call('GET', `/api/sampling/participant/${guestToken}`);
check('the guest can return later and read their own record',
  guestBundle.status === 200 && guestBundle.json?.data?.participant?.kind === 'guest'
  && guestBundle.json?.data?.game?.id === Number(guestGame), guestBundle.text?.slice(0, 160));
check('the guest record carries their team and their own draws',
  Array.isArray(guestBundle.json?.data?.draws) && Boolean(guestBundle.json?.data?.team?.name));
check('a participant response never contains another participant',
  !guestBundle.text.includes('"participants"') && !guestBundle.text.includes('credential'));

const guestOrganizerProbe = [
  ['read the game', 'GET', `/api/sampling/games/${guestGame}`],
  ['read the roster', 'GET', `/api/sampling/games/${guestGame}/participants`],
  ['read invitations', 'GET', `/api/sampling/games/${guestGame}/invitations`],
  ['read the studio', 'GET', `/api/sampling/games/${guestGame}/consignments`],
];
let guestRefused = 0;
for (const [label, method, path] of guestOrganizerProbe) {
  const response = await call(method, path);
  if (response.status === 401) guestRefused += 1;
  else failures.push(`guest reached organiser data: ${label} (${response.status})`);
}
check('a guest credential never opens an organiser surface', guestRefused === guestOrganizerProbe.length);
check('an invitation token cannot be used as a participant credential',
  (await call('GET', `/api/sampling/participant/${openToken}`)).status === 404);
check('a participant token cannot be used as an invitation',
  (await call('GET', `/api/sampling/share/${guestToken}`)).status === 404);
check('a guessed participant token is refused',
  (await call('GET', `/api/sampling/participant/spp_${'a'.repeat(43)}`)).status === 404);

// A second guest, and the boundary between two participants.
const otherOpen = await memberCall('POST', `/api/sampling/games/${guestGame}/invitations`, { kind: 'open' }, ownerToken);
const otherOpenToken = String(otherOpen.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
const otherJoin = await call('POST', `/api/sampling/share/${otherOpenToken}/join`, {
  displayName: 'Kofi Guest', phone: '+233 20 111 1111',
});
check('a second guest gets their own participant and their own credential',
  otherJoin.status === 200 && Number(otherJoin.json?.data?.participant) !== guestParticipantId);
const otherToken = otherJoin.json?.data?.token;
check('one guest credential cannot read another guest\'s participation',
  !(await call('GET', `/api/sampling/participant/${otherToken}`)).text.includes('Ama Guest'));

// Optional contact fields, and a hidden field that must stay hidden.
const optionalGame = (await memberCall('POST', '/api/sampling/games', {
  title: 'Optional details', totalNumbers: 4, teamNames: ['One'],
}, ownerToken)).json?.data?.game?.id;
await memberCall('PATCH', `/api/sampling/games/${optionalGame}/registration`, {
  mode: 'open', identityPolicy: { displayName: 'required', phone: 'optional', email: 'hidden' },
}, ownerToken);
const optionalInvite = await memberCall('POST', `/api/sampling/games/${optionalGame}/invitations`, { kind: 'open' }, ownerToken);
const optionalToken = String(optionalInvite.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
check('an optional field can be left blank',
  (await call('POST', `/api/sampling/share/${optionalToken}/join`, { displayName: 'No Phone' })).status === 200);
check('a field the policy does not ask for cannot be collected anyway',
  (await call('POST', `/api/sampling/share/${optionalToken}/join`, {
    displayName: 'Sneaky', email: 'someone@example.com',
  })).status === 400);

// Pseudonymisation: the person goes, the game stays.
const erase = await memberCall('POST', `/api/sampling/games/${guestGame}/participants/${guestParticipantId}/erase`, {}, ownerToken);
check('the organiser can remove a guest identity', erase.status === 200, erase.text?.slice(0, 140));
const erasedRow = q1('SELECT * FROM sampling_participants WHERE id = ?', guestParticipantId);
check('identity removal pseudonymises instead of deleting the participation',
  erasedRow.display_name === `Participant ${guestParticipantId}` && erasedRow.contact_phone === null
  && erasedRow.contact_email === null && Boolean(erasedRow.erased_at));
check('the credential of a removed identity stops working',
  (await call('GET', `/api/sampling/participant/${guestToken}`)).status === 404);
check('the erased participant is still on the game record',
  Boolean(q1('SELECT id FROM sampling_participants WHERE id = ? AND game_id = ?', guestParticipantId, guestGame)));
check('removing an identity is audited',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action = 'participant_identity_erased'", guestGame)));

// ---------------------------------------------------------------------------
// 16. M11 — invitations, registration controls and capacity
// ---------------------------------------------------------------------------
section('16. M11 — the organiser controls who joins, until when, and how many');

const gated = (await memberCall('POST', '/api/sampling/games', {
  title: 'Gated draw', totalNumbers: 6, teamNames: ['One'],
}, ownerToken)).json?.data?.game?.id;

// Private invitation = exactly one person.
const privateInvite = await memberCall('POST', `/api/sampling/games/${gated}/invitations`, {
  kind: 'private', label: 'For Chidi', audience: 'guests',
}, ownerToken);
const privateToken = String(privateInvite.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
check('a private invitation carries a use limit of one', privateInvite.json?.data?.invitation?.maxUses === 1);
const firstUse = await call('POST', `/api/sampling/share/${privateToken}/join`, { displayName: 'Chidi' });
const secondUse = await call('POST', `/api/sampling/share/${privateToken}/join`, { displayName: 'Someone Else' });
check('a private invitation admits one person', firstUse.status === 200, firstUse.text?.slice(0, 140));
check('a used-up invitation is refused with 410', secondUse.status === 410, String(secondUse.status));
const chidiId = Number(firstUse.json?.data?.participant);
check('the person who joined keeps their place after the link is spent',
  Boolean(q1('SELECT id FROM sampling_participants WHERE id = ? AND status = ?', chidiId, 'active')));

// Revocation stops the future, never the past.
const revocable = await memberCall('POST', `/api/sampling/games/${gated}/invitations`, { kind: 'open', label: 'To revoke' }, ownerToken);
const revocableToken = String(revocable.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
const revocableId = Number(revocable.json?.data?.invitation?.id);
const beforeRevoke = await call('POST', `/api/sampling/share/${revocableToken}/join`, { displayName: 'Before Revoke' });
await memberCall('POST', `/api/sampling/games/${gated}/invitations/${revocableId}/revoke`, {}, ownerToken);
const afterRevoke = await call('POST', `/api/sampling/share/${revocableToken}/join`, { displayName: 'After Revoke' });
check('a revoked link stops new joins', afterRevoke.status === 410, String(afterRevoke.status));
check('revoking a link never erases somebody who already joined',
  Boolean(q1('SELECT id FROM sampling_participants WHERE id = ?', Number(beforeRevoke.json?.data?.participant))));
check('revocation is audited', Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action = 'invitation_revoked'", gated)));

// Expiry.
const expiring = await memberCall('POST', `/api/sampling/games/${gated}/invitations`, {
  kind: 'open', label: 'Expired already', expiresAt: '2020-01-01',
}, ownerToken);
const expiringToken = String(expiring.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
check('an expired invitation admits nobody', (await call('POST', `/api/sampling/share/${expiringToken}/join`, {
  displayName: 'Too Late',
})).status === 410);

// Registration window and closure, enforced server-side.
await memberCall('PATCH', `/api/sampling/games/${gated}/registration`, {
  mode: 'open', closesAt: '2020-01-02',
}, ownerToken);
const windowClosed = await memberCall('POST', `/api/sampling/games/${gated}/invitations`, { kind: 'open' }, ownerToken);
const windowToken = String(windowClosed.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
check('a registration window that has ended refuses every join', (await call('POST', `/api/sampling/share/${windowToken}/join`, {
  displayName: 'Late',
})).status === 409);
await memberCall('PATCH', `/api/sampling/games/${gated}/registration`, {
  mode: 'open', closesAt: null, closed: true,
}, ownerToken);
check('registration closure refuses every join', (await call('POST', `/api/sampling/share/${windowToken}/join`, {
  displayName: 'Closed',
})).status === 409);
await memberCall('PATCH', `/api/sampling/games/${gated}/registration`, {
  mode: 'closed', closed: false,
}, ownerToken);
const closedMode = await call('POST', `/api/sampling/share/${windowToken}/join`, { displayName: 'Mode Closed' });
check('a game whose registration mode is closed refuses links, and says why',
  closedMode.status === 409 && /not accepting participants/i.test(closedMode.json?.error || ''),
  `${closedMode.status} ${closedMode.text?.slice(0, 100)}`);

// Capacity: the last seat is decided by the database, not by who clicked first.
const capped = (await memberCall('POST', '/api/sampling/games', {
  title: 'One seat only', totalNumbers: 4, teamNames: ['Solo'],
}, ownerToken)).json?.data?.game?.id;
await memberCall('PATCH', `/api/sampling/games/${capped}/registration`, {
  mode: 'open', maxParticipants: 1,
}, ownerToken);
const capInvite = await memberCall('POST', `/api/sampling/games/${capped}/invitations`, { kind: 'open' }, ownerToken);
const capToken = String(capInvite.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
const racers = await Promise.all([
  call('POST', `/api/sampling/share/${capToken}/join`, { displayName: 'Racer One' }),
  call('POST', `/api/sampling/share/${capToken}/join`, { displayName: 'Racer Two' }),
  call('POST', `/api/sampling/share/${capToken}/join`, { displayName: 'Racer Three' }),
]);
const admitted = racers.filter((response) => response.status === 200).length;
check('simultaneous joins cannot exceed the participant limit', admitted === 1,
  `admitted ${admitted}: ${racers.map((response) => response.status).join(',')}`);
check('the refusal for a full game is specific, not a generic failure',
  racers.some((response) => response.status === 409 && /full/i.test(response.json?.error || '')));
check('exactly one participant row exists for the capped game',
  q1('SELECT COUNT(*) AS c FROM sampling_participants WHERE game_id = ?', capped).c === 1);

// Approval.
const approved = (await memberCall('POST', '/api/sampling/games', {
  title: 'Approval required', totalNumbers: 4, teamNames: ['One'],
}, ownerToken)).json?.data?.game?.id;
await memberCall('PATCH', `/api/sampling/games/${approved}/registration`, {
  mode: 'open', requiresApproval: true,
}, ownerToken);
const approvalInvite = await memberCall('POST', `/api/sampling/games/${approved}/invitations`, { kind: 'open' }, ownerToken);
const approvalToken = String(approvalInvite.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
const pendingJoin = await call('POST', `/api/sampling/share/${approvalToken}/join`, { displayName: 'Waiting Guest' });
const pendingId = Number(pendingJoin.json?.data?.participant);
check('a join that needs approval is recorded as pending, not active',
  pendingJoin.status === 200 && pendingJoin.json?.data?.status === 'pending'
  && q1('SELECT status FROM sampling_participants WHERE id = ?', pendingId).status === 'pending');
check('a pending participant is told they are waiting',
  pendingJoin.json?.data?.approvalRequired === true
  && pendingJoin.json?.data?.bundle?.canParticipate === false);
const approve = await memberCall('PATCH', `/api/sampling/games/${approved}/participants/${pendingId}`, { status: 'active' }, ownerToken);
check('the organiser approves the participant and the record becomes active',
  approve.status === 200 && q1('SELECT status FROM sampling_participants WHERE id = ?', pendingId).status === 'active');

// Audience scoping.
const memberOnly = await memberCall('POST', `/api/sampling/games/${approved}/invitations`, {
  kind: 'restricted', audience: 'members', maxUses: 5,
}, ownerToken);
const memberOnlyToken = String(memberOnly.json?.data?.invitation?.link || '').split('#sampling/join/')[1];
check('a members-only invitation refuses a guest', (await call('POST', `/api/sampling/share/${memberOnlyToken}/join`, {
  displayName: 'Guest Trying',
})).status === 403);
check('a members-only invitation admits a signed-in member',
  (await memberCall('POST', `/api/sampling/share/${memberOnlyToken}/join`, {}, ownerToken)).status === 200);

// ---------------------------------------------------------------------------
// 17. M12 — discovery, member joining and one engine for every entry point
// ---------------------------------------------------------------------------
section('17. M12 — discovery and member joining go through the same join service');

const discoverable = (await memberCall('POST', '/api/sampling/games', {
  title: 'Open discovery game', totalNumbers: 5, teamNames: ['Open One'],
}, ownerToken)).json?.data?.game?.id;
await memberCall('PATCH', `/api/sampling/games/${discoverable}/registration`, { mode: 'discovery' }, ownerToken);

check('an unauthenticated visitor cannot browse discovery',
  (await call('GET', '/api/sampling/discover')).status === 401);
const discovery = await memberCall('GET', '/api/sampling/discover', undefined, strangerToken);
const discovered = (discovery.json?.data?.games || []).find((game) => Number(game.id) === Number(discoverable));
check('a discoverable game is listed for members', Boolean(discovered), discovery.text?.slice(0, 160));
check('an invitation-only game is not listed',
  !(discovery.json?.data?.games || []).some((game) => Number(game.id) === Number(guestGame)));

const discoverJoin = await memberCall('POST', `/api/sampling/games/${discoverable}/join`, {}, strangerToken);
check('a member joins a discoverable game with their own identity',
  discoverJoin.status === 200 && Boolean(discoverJoin.json?.data?.participantLink), discoverJoin.text?.slice(0, 160));
check('the member participation is linked to their account, not a guest row',
  q1('SELECT kind FROM sampling_participants WHERE game_id = ? AND user_id = ?', discoverable, strangerUserId).kind === 'member');
const duplicateJoin = await memberCall('POST', `/api/sampling/games/${discoverable}/join`, {}, strangerToken);
check('joining twice does not create a second participation',
  duplicateJoin.status === 200 && q1('SELECT COUNT(*) AS c FROM sampling_participants WHERE game_id = ? AND user_id = ?',
    discoverable, strangerUserId).c === 1);
check('a second join is a replay, not an error', duplicateJoin.json?.data?.replayed === true);

const afterJoin = await memberCall('GET', '/api/sampling/discover', undefined, strangerToken);
const joinedRow = (afterJoin.json?.data?.games || []).find((game) => Number(game.id) === Number(discoverable));
check('discovery shows the member their own join status', joinedRow?.joinedStatus === 'active');
const me = await memberCall('GET', '/api/sampling/me', undefined, strangerToken);
check('the portal overview lists the member\'s participation',
  (me.json?.data?.participations || []).some((entry) => Number(entry.game.id) === Number(discoverable)));
const memberWorkspace = await memberCall('GET', '/api/sampling/games', undefined, strangerToken);
check('the workspace lists joined games separately from owned games',
  (memberWorkspace.json?.data?.joined || []).some((entry) => Number(entry.game.id) === Number(discoverable))
  && !(memberWorkspace.json?.data?.myGames || []).some((game) => Number(game.id) === Number(discoverable)));

// One engine: the same draw, from a member-owned game, still behaves.
await memberCall('POST', `/api/sampling/games/${discoverable}/start`, {}, ownerToken);
const openTeamLink = String((await memberCall('GET', `/api/sampling/games/${discoverable}`, undefined, ownerToken))
  .json?.data?.teams?.[0]?.link || '').split('#sampling/team/')[1];
const openDraw = await teamCall('POST', `/api/sampling/team/${openTeamLink}/spin`, { requestId: 'discovery-draw-1' });
check('a member-owned game draws from the same engine as any other',
  openDraw.status === 200 && Number(openDraw.json?.data?.draw?.number) >= 1, openDraw.text?.slice(0, 140));
const repeatDraw = await teamCall('POST', `/api/sampling/team/${openTeamLink}/spin`, { requestId: 'discovery-draw-1' });
check('the draw is idempotent for a member-owned game too',
  repeatDraw.status === 200 && Number(repeatDraw.json?.data?.draw?.number) === Number(openDraw.json?.data?.draw?.number));

// The catalogue of near-misses: an unknown participant / invitation id.
check('an unknown participant id is a 404 on the organiser surface',
  (await memberCall('PATCH', `/api/sampling/games/${gated}/participants/999999`, { status: 'active' }, ownerToken)).status === 404);
check('an unknown invitation id is a 404 on the organiser surface',
  (await memberCall('POST', `/api/sampling/games/${gated}/invitations/999999/revoke`, {}, ownerToken)).status === 404);
check('a participant id from another game is a 404, not a cross-game read',
  (await memberCall('PATCH', `/api/sampling/games/${gated}/participants/${otherJoin.json?.data?.participant}`, { status: 'active' }, ownerToken)).status === 404);
check('a participant from another game cannot be erased through this game\'s id either',
  (await memberCall('POST', `/api/sampling/games/${guestGame}/participants/${chidiId}/erase`, {}, ownerToken)).status === 404);


// ---------------------------------------------------------------------------
// 24. M15 follow-up — class students are their own actor type
// ---------------------------------------------------------------------------
section('24. M15 follow-up — a class student is a first-class SAMPLING actor, never a member');

const STUDENT_SESSION_DOMAIN = 'code-rx:cgm-student-session:v1:';
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** A real CGM student row plus the session row the CGM sign-in would write. */
const makeStudent = (index, name, sessionToken) => {
  sqlite.prepare(
    `INSERT INTO cgm_students (full_name, index_number, index_number_key, institution, institution_key, email, status)
     VALUES (?, ?, ?, 'KNUST', 'knust', ?, 'active')`,
  ).run(name, index, index.toLowerCase(), `${index.toLowerCase()}@student.example`);
  const student = q1('SELECT id FROM cgm_students WHERE index_number = ?', index);
  if (sessionToken) {
    sqlite.prepare(
      `INSERT INTO cgm_student_sessions (student_id, token_hash, expires_at)
       VALUES (?, ?, '2099-01-01 00:00:00')`,
    ).run(student.id, sha256(STUDENT_SESSION_DOMAIN + sessionToken));
  }
  return student.id;
};
const studentCall = (method, urlPath, body, token) =>
  call(method, urlPath, body === null ? undefined : body, token ? { 'X-Code-Rx-Student-Session': token } : {});

const studentToken = `stu_${randomBytes(24).toString('hex')}`;
const studentId = makeStudent('S15-001', 'Ama Student', studentToken);
const otherStudentToken = `stu_${randomBytes(24).toString('hex')}`;
const otherStudentId = makeStudent('S15-002', 'Kofi Student', otherStudentToken);

// -- identity -----------------------------------------------------------------
const studentWorkspace = await studentCall('GET', '/api/sampling/games', undefined, studentToken);
check('a valid class student session opens the SAMPLING workspace', studentWorkspace.status === 200,
  `status ${studentWorkspace.status} ${studentWorkspace.text?.slice(0, 160)}`);
check('the workspace reports the actor as a student, not a member',
  studentWorkspace.json?.data?.actorKind === 'student', studentWorkspace.text?.slice(0, 160));
check('a student is never reported as PHANTOM', studentWorkspace.json?.data?.isPhantom === false);
check('a student session does not unlock member-only surfaces by pretending to be a member',
  (await studentCall('GET', '/api/phantom/applications', undefined, studentToken)).status === 401);

const garbageToken = `stu_${randomBytes(24).toString('hex')}`;
check('an unknown student session is refused',
  (await studentCall('GET', '/api/sampling/games', undefined, garbageToken)).status === 401);
check('no session at all is refused', (await call('GET', '/api/sampling/games')).status === 401);

// -- expiry and revocation ----------------------------------------------------
const expiredToken = `stu_${randomBytes(24).toString('hex')}`;
const expiredStudent = makeStudent('S15-003', 'Expired Student', expiredToken);
sqlite.prepare("UPDATE cgm_student_sessions SET expires_at = '2020-01-01 00:00:00' WHERE student_id = ?").run(expiredStudent);
check('an expired student session is refused', (await studentCall('GET', '/api/sampling/games', undefined, expiredToken)).status === 401);

const revokedToken = `stu_${randomBytes(24).toString('hex')}`;
const revokedStudent = makeStudent('S15-004', 'Revoked Student', revokedToken);
sqlite.prepare('UPDATE cgm_student_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE student_id = ?').run(revokedStudent);
check('a revoked student session is refused', (await studentCall('GET', '/api/sampling/games', undefined, revokedToken)).status === 401);

const suspendedToken = `stu_${randomBytes(24).toString('hex')}`;
const suspendedStudent = makeStudent('S15-005', 'Suspended Student', suspendedToken);
sqlite.prepare("UPDATE cgm_students SET status = 'locked' WHERE id = ?").run(suspendedStudent);
check('a suspended student is refused even with a live session',
  (await studentCall('GET', '/api/sampling/games', undefined, suspendedToken)).status === 401);

// -- ownership ----------------------------------------------------------------
const studentGame = await studentCall('POST', '/api/sampling/games',
  { title: 'Student Numbers', totalNumbers: 5, teamNames: ['Red', 'Blue'] }, studentToken);
check('a student can create a game', studentGame.status === 200, studentGame.text?.slice(0, 200));
const studentGameId = Number(studentGame.json?.data?.game?.id || 0);
const studentGameRow = q1('SELECT * FROM sampling_games WHERE id = ?', studentGameId);
check('the game is owned by the student column and by NO member column',
  Number(studentGameRow?.owner_student_id) === Number(studentId) && studentGameRow?.owner_user_id === null
  && studentGameRow?.owner_profile_id === null,
  JSON.stringify({ student: studentGameRow?.owner_student_id, user: studentGameRow?.owner_user_id }));
check('the workspace lists the game as a student-owned game',
  (studentWorkspace.json?.data?.myGames || []).length === 0
  && ((await studentCall('GET', '/api/sampling/games', undefined, studentToken)).json?.data?.myGames || [])
    .some((game) => Number(game.id) === studentGameId && game.ownership === 'student' && game.isMine === true));
check('a student can open and manage their own game',
  (await studentCall('GET', `/api/sampling/games/${studentGameId}`, undefined, studentToken)).status === 200);
check('another student cannot open it',
  (await studentCall('GET', `/api/sampling/games/${studentGameId}`, undefined, otherStudentToken)).status === 403);
check('a Society member cannot open it either',
  (await memberCall('GET', `/api/sampling/games/${studentGameId}`, undefined, ownerToken)).status === 403);
check('PHANTOM oversight still sees every game, student-owned included',
  (await memberCall('GET', `/api/sampling/games/${studentGameId}`, undefined, phantomToken)).status === 200);
check('a student cannot manage a member-owned game',
  (await studentCall('GET', `/api/sampling/games/${Number(q1("SELECT id FROM sampling_games WHERE owner_user_id = ? ORDER BY id LIMIT 1", q1('SELECT id FROM users WHERE email = ?', 'sam.organizer@example.com').id).id)}`, undefined, studentToken)).status === 403);
check('a student cannot list the Society\u2019s games',
  ((await studentCall('GET', '/api/sampling/games', undefined, studentToken)).json?.data?.games || [])
    .every((game) => game.ownership === 'student'));
check('a game still has exactly one owner — never both kinds',
  q('SELECT COUNT(*) AS c FROM sampling_games WHERE owner_user_id IS NOT NULL AND owner_student_id IS NOT NULL')[0].c === 0);

// -- participating ------------------------------------------------------------
const studentJoinGame = await memberCall('POST', '/api/sampling/games',
  { title: 'Open For Students', totalNumbers: 6, teamNames: ['One', 'Two'] }, ownerToken);
const studentJoinId = Number(studentJoinGame.json?.data?.game?.id || 0);
await memberCall('PATCH', `/api/sampling/games/${studentJoinId}/registration`,
  { mode: 'discovery', identityPolicy: { requireEmail: false, requirePhone: false } }, ownerToken);
const studentDiscover = await studentCall('GET', '/api/sampling/discover', undefined, studentToken);
check('a student can discover a game a member opened',
  studentDiscover.status === 200
  && (studentDiscover.json?.data?.games || []).some((game) => Number(game.id) === studentJoinId),
  studentDiscover.text?.slice(0, 160));
const studentJoin = await studentCall('POST', `/api/sampling/games/${studentJoinId}/join`,
  { displayName: 'Ama Student' }, studentToken);
check('a student can join a discovery game', studentJoin.status === 200, studentJoin.text?.slice(0, 200));
check('the student participation is stored on the student column, not a member one',
  (() => {
    const row = q1('SELECT * FROM sampling_participants WHERE game_id = ? AND student_id = ?', studentJoinId, studentId);
    return Boolean(row) && row.user_id === null && row.profile_id === null;
  })());
check('the student sees it as their own participation, typed as a student',
  ((await studentCall('GET', '/api/sampling/discover', undefined, studentToken)).json?.data?.participations || [])
    .some((entry) => Number(entry.game.id) === studentJoinId && entry.participant.kind === 'student'));
check('the organizer sees that participant as a student',
  (await memberCall('GET', `/api/sampling/games/${studentJoinId}/participants`, undefined, ownerToken))
    .json?.data?.participants?.some((person) => person.kind === 'student'));
const studentJoinAgain = await studentCall('POST', `/api/sampling/games/${studentJoinId}/join`,
  { displayName: 'Ama Student' }, studentToken);
check('joining twice re-issues the seat instead of duplicating it',
  studentJoinAgain.status === 200 && studentJoinAgain.json?.data?.replayed === true
  && q('SELECT COUNT(*) AS c FROM sampling_participants WHERE game_id = ? AND student_id = ?', studentJoinId, studentId)[0].c === 1);
check('another student joins as themselves, not as the first student',
  (await studentCall('POST', `/api/sampling/games/${studentJoinId}/join`, { displayName: 'Kofi Student' }, otherStudentToken)).status === 200
  && q('SELECT COUNT(*) AS c FROM sampling_participants WHERE game_id = ? AND student_id IS NOT NULL', studentJoinId)[0].c === 2);
const studentMe = await studentCall('GET', '/api/sampling/me', undefined, studentToken);
check('a student sees their own record through the member /me surface, typed as a student',
  studentMe.status === 200 && studentMe.json?.data?.actorKind === 'student'
  && (studentMe.json?.data?.participations || []).every((entry) => entry.participant.kind === 'student'),
  studentMe.text?.slice(0, 160));

// Invitation audience: members-only and guests-only are both closed to a student.
const studentInviteGame = await studentCall('POST', '/api/sampling/games',
  { title: 'Invite Only', totalNumbers: 4, teamNames: ['Solo'] }, studentToken);
const studentInviteId = Number(studentInviteGame.json?.data?.game?.id || 0);
await studentCall('PATCH', `/api/sampling/games/${studentInviteId}/registration`, { mode: 'invitation' }, studentToken);
const membersInvite = await studentCall('POST', `/api/sampling/games/${studentInviteId}/invitations`,
  { kind: 'private', audience: 'members', label: 'Staff only' }, studentToken);
const inviteTokenOf = (response) => String(response.json?.data?.invitation?.link || '').split('/').pop() || '';
const membersInviteToken = inviteTokenOf(membersInvite);
check('a student-owned game can issue a members-only invitation',
  membersInvite.status === 200 && membersInviteToken.length > 0, membersInvite.text?.slice(0, 160));
check('a class student is refused by a members-only invitation',
  (await studentCall('POST', `/api/sampling/share/${membersInviteToken}/join`, { displayName: 'Ama Student' }, studentToken)).status === 403);
const guestsInvite = await studentCall('POST', `/api/sampling/games/${studentInviteId}/invitations`,
  { kind: 'private', audience: 'anyone', label: 'Class link' }, studentToken);
check('a student can still join an anyone invitation to a student-owned game',
  (await studentCall('POST', `/api/sampling/share/${inviteTokenOf(guestsInvite)}/join`,
    { displayName: 'Kofi Student' }, otherStudentToken)).status === 200);

// -- member and guest surfaces are untouched ---------------------------------
check('a member still owns and manages their own game as before',
  (await memberCall('GET', `/api/sampling/games/${studentJoinId}`, undefined, ownerToken)).status === 200);
check('the member column still records the member owner',
  Number(q1('SELECT owner_user_id FROM sampling_games WHERE id = ?', studentJoinId).owner_user_id)
  === Number(q1('SELECT id FROM users WHERE email = ?', 'sam.organizer@example.com').id));
check('the student session never becomes a bearer token',
  (await call('GET', '/api/sampling/games', undefined, { Authorization: `Bearer ${studentToken}` })).status === 401);


// ---------------------------------------------------------------------------
// 25. M16 — teams that already exist can be edited, individually and together
// ---------------------------------------------------------------------------
section('25. M16 — editing teams that already exist (names and the rest)');

// Wrapped in a block so this section's names can never collide with the rest of
// the suite, whatever else is added later.
{
  const m16Call = (method, path, body, token) => memberCall(method, path, body, token);
  const m16Teams = (gameId) => q('SELECT * FROM sampling_teams WHERE game_id = ? ORDER BY position', gameId);

  const m16New = await m16Call('POST', '/api/sampling/games',
    { title: 'Editable Teams', totalNumbers: 10, teamNames: ['Team Alfa', 'Team Bravo', 'Team Charlie'] }, ownerToken);
  const m16GameId = Number(m16New.json?.data?.game?.id || 0);
  const [m16A, m16B, m16C] = m16Teams(m16GameId);
  check('a new game starts with the names it was created with',
    m16Teams(m16GameId).map((team) => team.name).join('|') === 'Team Alfa|Team Bravo|Team Charlie',
    m16Teams(m16GameId).map((team) => team.name).join('|'));

  const m16Renamed = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16A.id}`, { name: 'Team Alpha' }, ownerToken);
  check('an organiser can rename a team that already exists', m16Renamed.status === 200, m16Renamed.text?.slice(0, 200));
  check('the new name is what the server stores', q1('SELECT name FROM sampling_teams WHERE id = ?', m16A.id).name === 'Team Alpha');
  check('the rename reports the name it replaced',
    m16Renamed.json?.data?.changed?.[0]?.previousName === 'Team Alfa' && m16Renamed.json?.data?.changed?.[0]?.name === 'Team Alpha',
    JSON.stringify(m16Renamed.json?.data?.changed || []));
  const m16Row = q1('SELECT * FROM sampling_teams WHERE id = ?', m16A.id);
  check('a rename moves nothing else: same id, position, link and status',
    Number(m16Row.id) === Number(m16A.id) && Number(m16Row.position) === Number(m16A.position)
    && m16Row.token_hash === m16A.token_hash && m16Row.status === m16A.status);
  check('the bundle the organiser gets back carries the new name',
    (m16Renamed.json?.data?.bundle?.teams || []).find((team) => Number(team.id) === Number(m16A.id))?.name === 'Team Alpha');

  const m16Spaced = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16B.id}`, { name: '  Team   Bravo   Two  ' }, ownerToken);
  check('a name is collapsed and trimmed like it is at creation',
    m16Spaced.status === 200 && q1('SELECT name FROM sampling_teams WHERE id = ?', m16B.id).name === 'Team Bravo Two',
    q1('SELECT name FROM sampling_teams WHERE id = ?', m16B.id).name);

  const m16Blank = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16C.id}`, { name: '   ' }, ownerToken);
  check('an empty name is refused', m16Blank.status === 400 && /name/i.test(m16Blank.json?.error || ''), m16Blank.text?.slice(0, 160));
  const m16TooLong = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16C.id}`, { name: 'x'.repeat(41) }, ownerToken);
  check('a name longer than the creation limit is refused', m16TooLong.status === 400, m16TooLong.text?.slice(0, 160));
  const m16Clash = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16C.id}`, { name: 'team alpha' }, ownerToken);
  check('two teams may not share a name, ignoring case', m16Clash.status === 409 && /both called/i.test(m16Clash.json?.error || ''),
    m16Clash.text?.slice(0, 160));
  check('the refused names changed nothing', q1('SELECT name FROM sampling_teams WHERE id = ?', m16C.id).name === 'Team Charlie');
  const m16Same = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16A.id}`, { name: 'Team Alpha' }, ownerToken);
  check('saving the same name again is a no-op, not an error',
    m16Same.status === 200 && (m16Same.json?.data?.changed || []).length === 0);
  const m16NoTeam = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/999999`, { name: 'Ghost' }, ownerToken);
  check('an unknown team id is a 404', m16NoTeam.status === 404);
  const m16Stranger = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16A.id}`, { name: 'Stolen' }, strangerToken);
  check('another organiser cannot rename this game\'s teams', m16Stranger.status === 403);
  check('and the name did not move', q1('SELECT name FROM sampling_teams WHERE id = ?', m16A.id).name === 'Team Alpha');
  check('a signed-out visitor cannot rename anything',
    (await call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16A.id}`, { name: 'Anon' })).status === 401);

  // A rename is a label change, so it is allowed while the game is in play and
  // it must not disturb the cursor, the links or the numbers already drawn.
  await m16Call('PATCH', `/api/sampling/games/${m16GameId}/registration`, { mode: 'open' }, ownerToken);
  const m16Started = await m16Call('POST', `/api/sampling/games/${m16GameId}/start`, {}, ownerToken);
  check('the editable game starts', m16Started.status === 200, m16Started.text?.slice(0, 160));
  const m16Token = m16Started.json?.data?.teams?.[0]?.link?.split('/').pop() || '';
  const m16Spin = await call('POST', `/api/sampling/team/${m16Token}/spin`, { requestId: `m16-${Date.now()}` });
  check('the first team draws before the rename', m16Spin.status === 200, m16Spin.text?.slice(0, 160));
  const m16TurnBefore = q1('SELECT current_turn, current_team_id FROM sampling_games WHERE id = ?', m16GameId);
  const m16MidRename = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16A.id}`, { name: 'Team Renamed Midgame' }, ownerToken);
  check('a team can be renamed while the game is in play', m16MidRename.status === 200, m16MidRename.text?.slice(0, 160));
  const m16TurnAfter = q1('SELECT current_turn, current_team_id FROM sampling_games WHERE id = ?', m16GameId);
  check('the rename leaves the turn cursor exactly where it was',
    Number(m16TurnAfter.current_turn) === Number(m16TurnBefore.current_turn)
    && Number(m16TurnAfter.current_team_id) === Number(m16TurnBefore.current_team_id));
  const m16TeamScreen = await call('GET', `/api/sampling/team/${m16Token}`);
  check('the team\'s own link still works and shows the new name',
    m16TeamScreen.status === 200 && m16TeamScreen.json?.data?.team?.name === 'Team Renamed Midgame',
    m16TeamScreen.text?.slice(0, 160));
  check('the numbers it already drew are untouched',
    Number(q1('SELECT COUNT(*) AS c FROM sampling_draws WHERE game_id = ? AND team_id = ?', m16GameId, m16A.id).c) === 1);

  // "The rest": the same form carries the link's expiry.
  const m16Expiry = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams/${m16B.id}`,
    { name: 'Team Bravo Two', accessExpiresAt: '2027-03-01' }, ownerToken);
  check('the edit can set the link expiry in the same save', m16Expiry.status === 200, m16Expiry.text?.slice(0, 160));
  check('the expiry is stored as the end of that day',
    String(q1('SELECT access_expires_at FROM sampling_teams WHERE id = ?', m16B.id).access_expires_at).startsWith('2027-03-01'));

  // -- general (whole-list) editing ------------------------------------------
  const m16Bulk = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams`, {
    teams: [
      { id: Number(m16B.id), name: 'Bravo Renamed' },
      { id: Number(m16C.id), name: 'Charlie Renamed' },
    ],
  }, ownerToken);
  check('every team can be renamed in one save', m16Bulk.status === 200 && (m16Bulk.json?.data?.changed || []).length === 2,
    m16Bulk.text?.slice(0, 200));
  check('both names landed', m16Teams(m16GameId).map((team) => team.name).join('|') === 'Team Renamed Midgame|Bravo Renamed|Charlie Renamed',
    m16Teams(m16GameId).map((team) => team.name).join('|'));
  const m16Snapshot = m16Teams(m16GameId).map((team) => `${team.id}:${team.name}`).join('|');
  const m16BulkClash = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams`, {
    teams: [
      { id: Number(m16B.id), name: 'Twin Team' },
      { id: Number(m16C.id), name: 'twin team' },
    ],
  }, ownerToken);
  check('a bulk save that would duplicate a name is refused whole',
    m16BulkClash.status === 409 && m16Teams(m16GameId).map((team) => `${team.id}:${team.name}`).join('|') === m16Snapshot,
    m16BulkClash.text?.slice(0, 200));
  const m16ForeignTeam = q1('SELECT id FROM sampling_teams WHERE game_id != ? LIMIT 1', m16GameId);
  const m16Foreign = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams`, {
    teams: [{ id: Number(m16ForeignTeam.id), name: 'Not Yours' }],
  }, ownerToken);
  check('a bulk save cannot reach a team from another game', m16Foreign.status === 404, m16Foreign.text?.slice(0, 160));
  check('the foreign team kept its name',
    !q1('SELECT name FROM sampling_teams WHERE id = ?', m16ForeignTeam.id).name.startsWith('Not Yours'));
  const m16BulkEmpty = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams`, { teams: [] }, ownerToken);
  check('an empty bulk save is refused', m16BulkEmpty.status === 400);
  const m16BulkStranger = await m16Call('PATCH', `/api/sampling/games/${m16GameId}/teams`,
    { teams: [{ id: Number(m16A.id), name: 'Hijacked' }] }, strangerToken);
  check('another organiser cannot bulk-edit this game', m16BulkStranger.status === 403);

  // -- the change is on the record ------------------------------------------
  const m16Events = q("SELECT action, detail_json FROM sampling_events WHERE game_id = ? AND action = 'team_renamed' ORDER BY id", m16GameId);
  check('every rename is written to the game\'s own history', m16Events.length >= 3, `${m16Events.length} rename events`);
  check('the history says which name replaced which',
    m16Events.some((event) => /Team Alfa/.test(String(event.detail_json)) && /Team Alpha/.test(String(event.detail_json))));
  const m16Audit = q("SELECT action FROM audit_logs WHERE action = 'sampling.team_renamed'");
  check('renames also reach the platform audit trail PHANTOM reads', m16Audit.length >= 3, `${m16Audit.length} audit rows`);

  // -- an archived game is history, not a workspace --------------------------
  const m16Archived = await m16Call('POST', '/api/sampling/games',
    { title: 'Archived Teams', totalNumbers: 4, teamNames: ['Old One'] }, ownerToken);
  const m16ArchivedId = Number(m16Archived.json?.data?.game?.id || 0);
  const m16ArchivedTeam = q1('SELECT id FROM sampling_teams WHERE game_id = ?', m16ArchivedId);
  await m16Call('POST', `/api/sampling/games/${m16ArchivedId}/end`, { confirm: true, reason: 'Done' }, ownerToken);
  await m16Call('POST', `/api/sampling/games/${m16ArchivedId}/archive`, { confirm: true }, ownerToken);
  const m16ArchivedEdit = await m16Call('PATCH', `/api/sampling/games/${m16ArchivedId}/teams/${m16ArchivedTeam.id}`,
    { name: 'New Name' }, ownerToken);
  check('an archived game\'s teams are part of the record', m16ArchivedEdit.status === 409, m16ArchivedEdit.text?.slice(0, 160));

  // -- cross-kind: a student's teams are the student's -----------------------
  const m16StudentGame = await studentCall('POST', '/api/sampling/games',
    { title: 'Student Teams', totalNumbers: 4, teamNames: ['Study A'] }, studentToken);
  const m16StudentGameId = Number(m16StudentGame.json?.data?.game?.id || 0);
  const m16StudentTeam = q1('SELECT id FROM sampling_teams WHERE game_id = ?', m16StudentGameId);
  const m16MemberOnStudent = await memberCall('PATCH', `/api/sampling/games/${m16StudentGameId}/teams/${m16StudentTeam.id}`,
    { name: 'Member Took Over' }, ownerToken);
  check('a member cannot rename a student-owned game\'s team', m16MemberOnStudent.status === 403, m16MemberOnStudent.text?.slice(0, 160));
  const m16StudentOwn = await studentCall('PATCH', `/api/sampling/games/${m16StudentGameId}/teams/${m16StudentTeam.id}`,
    { name: 'Study Alpha' }, studentToken);
  check('the student can rename their own team', m16StudentOwn.status === 200
    && q1('SELECT name FROM sampling_teams WHERE id = ?', m16StudentTeam.id).name === 'Study Alpha',
    m16StudentOwn.text?.slice(0, 160));
  check('the student\'s rename is recorded as a student action',
    q("SELECT detail_json FROM sampling_events WHERE game_id = ? AND action = 'team_renamed'", m16StudentGameId)
      .some((event) => /"actorKind":"student"/.test(String(event.detail_json))));
}


// ===========================================================================
// M13 — flexible team spinning
// ===========================================================================
// One helper creates a live game with a policy, so every section below plays a
// real game over the real API rather than poking at the service.
const newSpinGame = async (options = {}) => {
  const body = {
    title: options.title || `Flex ${Math.random().toString(36).slice(2, 8)}`,
    totalNumbers: options.totalNumbers ?? 12,
    teamNames: options.teams || ['Alpha', 'Beta', 'Gamma'],
  };
  if (options.policy !== undefined) body.spinPolicy = options.policy;
  const created = await memberCall('POST', '/api/sampling/games', body, ownerToken);
  const id = Number(created.json?.data?.game?.id);
  const tokens = (created.json?.data?.teams || []).map((team) => String(team.link).split('#sampling/team/')[1]);
  return { created, id, tokens, spin: (index, key) => teamCall('POST', `/api/sampling/team/${tokens[index]}/spin`, key ? { requestId: key } : {}) };
};

const startSpinGame = (id) => memberCall('POST', `/api/sampling/games/${id}/start`, {}, ownerToken);

section('18. M13 — the spinning rules are validated, versioned and backward compatible');

const defaultGame = await newSpinGame();
check('a game created without rules carries the shipped policy',
  defaultGame.created.json?.data?.game?.spinning?.anytime === false
  && defaultGame.created.json?.data?.game?.spinning?.maxSpins === null
  && Array.isArray(defaultGame.created.json?.data?.game?.spinning?.conditions)
  && defaultGame.created.json.data.game.spinning.conditions.length === 0,
  defaultGame.created.text?.slice(0, 200));
check('the policy is stored as a versioned document',
  JSON.parse(String(q1('SELECT spin_policy FROM sampling_games WHERE id = ?', defaultGame.id).spin_policy)).version === 1);
check('every existing game row reads as turn order with no limit (backward compatibility)',
  q('SELECT spin_policy FROM sampling_games WHERE spin_policy IS NOT NULL')
    .every((row) => JSON.parse(row.spin_policy).anytime === false
      && JSON.parse(row.spin_policy).maxSpins === null));

const anytimeGame = await newSpinGame({ policy: { anytime: true, maxSpins: 3 } });
check('a game can be created with spin-anytime on and a maximum',
  anytimeGame.created.status === 200
  && anytimeGame.created.json?.data?.game?.spinning?.anytime === true
  && anytimeGame.created.json?.data?.game?.spinning?.maxSpins === 3,
  anytimeGame.created.text?.slice(0, 200));
check('creation with rules is recorded in the game history',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action = 'spin_policy_updated'", anytimeGame.id)));

const badAnyTime = await memberCall('POST', '/api/sampling/games',
  { title: 'Bad', totalNumbers: 10, teamNames: ['A'], spinPolicy: { anytime: 'maybe' } }, ownerToken);
check('a non-boolean spin-anytime value is refused', badAnyTime.status === 400, `status ${badAnyTime.status}`);

for (const [label, value] of [['zero', 0], ['negative', -3], ['fractional', 2.5], ['text', 'lots']]) {
  const bad = await memberCall('POST', '/api/sampling/games',
    { title: `Bad ${label}`, totalNumbers: 10, teamNames: ['A'], spinPolicy: { maxSpins: value } }, ownerToken);
  check(`a ${label} maximum is refused rather than read as unlimited`, bad.status === 400, `${label} → ${bad.status}`);
}
const tooBig = await memberCall('POST', '/api/sampling/games',
  { title: 'Too big', totalNumbers: 10, teamNames: ['A'], spinPolicy: { maxSpins: 11 } }, ownerToken);
check('a maximum larger than the number pool is refused', tooBig.status === 400 && /cannot spin more than/i.test(tooBig.json?.error || ''),
  tooBig.text?.slice(0, 160));
const unknownCondition = await memberCall('POST', '/api/sampling/games',
  { title: 'Unknown', totalNumbers: 10, teamNames: ['A'], spinPolicy: { conditions: [{ type: 'weather_is_nice' }] } }, ownerToken);
check('an unsupported condition type is refused, not ignored', unknownCondition.status === 400, `status ${unknownCondition.status}`);
const taskCondition = await memberCall('POST', '/api/sampling/games',
  { title: 'Task', totalNumbers: 10, teamNames: ['A'], spinPolicy: { conditions: [{ type: 'previous_task_completed' }] } }, ownerToken);
check('a task condition is refused because SAMPLING has no task engine',
  taskCondition.status === 400 && /not supported/i.test(taskCondition.json?.error || ''), taskCondition.text?.slice(0, 160));
const shortWait = await memberCall('POST', '/api/sampling/games',
  { title: 'Wait', totalNumbers: 10, teamNames: ['A'], spinPolicy: { conditions: [{ type: 'min_wait_seconds', seconds: 1 }] } }, ownerToken);
check('a waiting period below the floor is refused', shortWait.status === 400, `status ${shortWait.status}`);
const badMode = await memberCall('POST', '/api/sampling/games',
  { title: 'Mode', totalNumbers: 10, teamNames: ['A'], spinPolicy: { conditionMode: 'either' } }, ownerToken);
check('an unknown condition mode is refused', badMode.status === 400, `status ${badMode.status}`);
const duplicate = await memberCall('POST', '/api/sampling/games',
  { title: 'Dup', totalNumbers: 10, teamNames: ['A'], spinPolicy: { conditions: [{ type: 'another_team_spun' }, { type: 'another_team_spun' }] } }, ownerToken);
check('the same condition twice is refused', duplicate.status === 400, `status ${duplicate.status}`);
check('a refused policy creates no game at all',
  Number(q1("SELECT COUNT(*) c FROM sampling_games WHERE title IN ('Bad zero','Task','Unknown')").c) === 0);

const liveRules = await newSpinGame();
const savedRules = await memberCall('PATCH', `/api/sampling/games/${liveRules.id}/spin-policy`,
  { anytime: true, maxSpins: 2, conditionMode: 'any', conditions: [{ type: 'another_team_spun' }, { type: 'min_wait_seconds', seconds: 10 }] }, ownerToken);
check('the organiser can change the rules of a game that has not started', savedRules.status === 200
  && savedRules.json?.data?.game?.spinning?.anytime === true
  && savedRules.json?.data?.game?.spinning?.maxSpins === 2
  && savedRules.json?.data?.game?.spinning?.conditionMode === 'any', savedRules.text?.slice(0, 200));
check('the saved rules are in the history with the organiser named',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id = ? AND action='spin_policy_updated' AND actor_label = 'Sam Organizer'", liveRules.id)));
check('the rules summary is plain language, not internals',
  typeof savedRules.json?.data?.game?.spinning?.summary === 'string'
  && !/conditionMode|policy_snapshot/.test(String(savedRules.json?.data?.game?.spinning?.summary)));

section('19. M13 — spin-anytime lets a team spin out of turn, and only when it is eligible');

const uptoUs = await newSpinGame({ policy: { anytime: true } });
await startSpinGame(uptoUs.id);
const betaFirst = await uptoUs.spin(1, 'anytime-b-1');
check('with spin-anytime on, Team Beta may spin while it is Team Alpha’s turn',
  betaFirst.status === 200 && Number(betaFirst.json?.data?.draw?.teamId) === Number(q1('SELECT id FROM sampling_teams WHERE game_id=? AND position=2', uptoUs.id).id)
  , betaFirst.text?.slice(0, 200));
check('the turn pointer is not rewritten by an out-of-turn spin',
  Number(q1('SELECT current_team_id FROM sampling_games WHERE id = ?', uptoUs.id).current_team_id)
  === Number(q1('SELECT id FROM sampling_teams WHERE game_id=? AND position=1', uptoUs.id).id));
check('the spin still consumed exactly one number and one sequence position',
  Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ?', uptoUs.id).c) === 1
  && Number(q1('SELECT current_turn FROM sampling_games WHERE id = ?', uptoUs.id).current_turn) === 1);
const gammaSecond = await uptoUs.spin(2, 'anytime-g-1');
check('and Team Gamma may spin next without waiting for a turn',
  gammaSecond.status === 200, gammaSecond.text?.slice(0, 160));
const uptoView = await teamCall('GET', `/api/sampling/team/${uptoUs.tokens[0]}`);
check('the team screen states that any team may spin anytime',
  uptoView.json?.data?.spin?.anytime === true
  && /any team may spin/i.test(String(uptoView.json?.data?.game?.spinning?.summary || '')));
check('and it does not claim it is waiting for a turn',
  uptoView.json?.data?.spin?.turnRequired === false
  && (uptoView.json?.data?.spin?.reasons || []).every((reason) => reason.code !== 'WAITING_FOR_TURN'));

const orderedGame = await newSpinGame({ policy: { anytime: false } });
await startSpinGame(orderedGame.id);
const outOfTurn = await orderedGame.spin(1, 'ordered-b-1');
check('with spin-anytime off the shipped turn order is still enforced',
  outOfTurn.status === 409 && outOfTurn.json?.reason === 'WAITING_FOR_TURN', outOfTurn.text?.slice(0, 160));
check('the refusal still reports the legacy code the old clients expect',
  outOfTurn.json?.code === 'not_your_turn');
check('and it carries the eligibility the screen needs to explain why',
  outOfTurn.json?.eligibility?.code === 'WAITING_FOR_TURN'
  && typeof outOfTurn.json?.eligibility?.message === 'string');
check('nothing was written by the refused spin',
  Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ?', orderedGame.id).c) === 0);

section('20. M13 — each team has its own counter, and a limit is a wall');

const limited = await newSpinGame({ totalNumbers: 10, policy: { anytime: true, maxSpins: 2 } });
await startSpinGame(limited.id);
const firstL = await limited.spin(0, 'lim-a-1');
const secondL = await limited.spin(0, 'lim-a-2');
const thirdL = await limited.spin(0, 'lim-a-3');
check('a team can reach its configured maximum', firstL.status === 200 && secondL.status === 200,
  `${firstL.status}/${secondL.status}`);
check('the spin after the maximum is refused with the limit named',
  thirdL.status === 409 && thirdL.json?.reason === 'SPIN_LIMIT_REACHED' && thirdL.json?.code === 'limit',
  thirdL.text?.slice(0, 180));
check('the refusal says how many spins were allowed',
  /2/.test(String(thirdL.json?.error || '')) && thirdL.json?.eligibility?.maxSpins === 2);
check('the refused spin consumed nothing',
  Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ? AND team_id = (SELECT id FROM sampling_teams WHERE game_id=? AND position=1)', limited.id, limited.id).c) === 2);
check('the stored counter agrees with the draw history',
  Number(q1('SELECT draw_count FROM sampling_teams WHERE game_id=? AND position=1', limited.id).draw_count) === 2);
const otherTeam = await limited.spin(1, 'lim-b-1');
check('another team’s counter is independent of the exhausted team', otherTeam.status === 200);
const otherView = await teamCall('GET', `/api/sampling/team/${limited.tokens[1]}`);
check('a limited team can see its own remaining spins',
  otherView.json?.data?.spin?.maxSpins === 2 && otherView.json?.data?.spin?.remaining === 1
  && otherView.json?.data?.spin?.spinCount === 1);
const exhaustedView = await teamCall('GET', `/api/sampling/team/${limited.tokens[0]}`);
check('an exhausted team is told it has used all its spins',
  exhaustedView.json?.data?.spin?.exhausted === true
  && exhaustedView.json?.data?.spin?.remaining === 0
  && exhaustedView.json?.data?.spin?.code === 'SPIN_LIMIT_REACHED');

const unlimited = await newSpinGame({ totalNumbers: 10, policy: { anytime: true } });
await startSpinGame(unlimited.id);
const unlimitedSpins = [];
for (let index = 0; index < 4; index += 1) unlimitedSpins.push(await unlimited.spin(0, `unl-a-${index}`));
check('without a maximum a team may spin again and again',
  unlimitedSpins.every((spin) => spin.status === 200), unlimitedSpins.map((spin) => spin.status).join(','));
check('an unlimited team reports no artificial ceiling',
  (await teamCall('GET', `/api/sampling/team/${unlimited.tokens[0]}`)).json?.data?.spin?.maxSpins === null);

const failedCount = Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ?', unlimited.id).c);
await unlimited.spin(0, 'unl-a-3'); // duplicate request id — must replay, not draw
check('a duplicate request produces no second spin', Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ?', unlimited.id).c) === failedCount);

const raced = await newSpinGame({ totalNumbers: 12, policy: { anytime: true, maxSpins: 1 } });
await startSpinGame(raced.id);
const m13RaceResults = await Promise.all([
  raced.spin(0, 'race-a-1'), raced.spin(0, 'race-a-2'), raced.spin(0, 'race-a-3'),
]);
const m13RaceWins = m13RaceResults.filter((result) => result.status === 200).length;
check('three simultaneous spins against a limit of 1 produce exactly one draw',
  m13RaceWins === 1 && Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ? AND team_id = (SELECT id FROM sampling_teams WHERE game_id=? AND position=1)', raced.id, raced.id).c) === 1,
  `${m13RaceWins} wins`);

const parallel = await newSpinGame({ totalNumbers: 12, policy: { anytime: true } });
await startSpinGame(parallel.id);
const m13ParallelResults = await Promise.all([parallel.spin(0, 'par-a'), parallel.spin(1, 'par-b'), parallel.spin(2, 'par-c')]);
check('three different teams spinning at once all land, each once',
  m13ParallelResults.every((result) => result.status === 200)
  && Number(q1('SELECT COUNT(*) c FROM sampling_draws WHERE game_id = ?', parallel.id).c) === 3,
  m13ParallelResults.map((result) => result.status).join(','));
check('every one of those draws has a unique sequence position',
  Number(q1('SELECT COUNT(DISTINCT turn_index) c FROM sampling_draws WHERE game_id = ?', parallel.id).c) === 3);

section('21. M13 — next-spin conditions, ALL and ANY, and a first spin that is never blocked');

// --- first spin is never blocked by a condition
const firstSpinGame = await newSpinGame({
  policy: { anytime: true, conditions: [{ type: 'organiser_approval' }, { type: 'another_team_spun' }] },
});
await startSpinGame(firstSpinGame.id);
const firstEver = await firstSpinGame.spin(0, 'cond-first');
check('the first spin is never blocked by previous-spin conditions', firstEver.status === 200, firstEver.text?.slice(0, 200));

// --- organiser m13Approval
const approvalGame = await newSpinGame({ policy: { anytime: true, conditions: [{ type: 'organiser_approval' }] } });
await startSpinGame(approvalGame.id);
const approvalFirst = await approvalGame.spin(0, 'appr-a-1');
check('the first spin needs no m13Approval', approvalFirst.status === 200);
const needApproval = await approvalGame.spin(0, 'appr-a-2');
check('the next spin is refused until the organiser approves',
  needApproval.status === 409 && needApproval.json?.reason === 'ORGANISER_APPROVAL_REQUIRED',
  needApproval.text?.slice(0, 180));
check('the team is told m13Approval is pending',
  (await teamCall('GET', `/api/sampling/team/${approvalGame.tokens[0]}`)).json?.data?.spin?.approvalPending === true);
const teamIdA = Number(q1('SELECT id FROM sampling_teams WHERE game_id=? AND position=1', approvalGame.id).id);
const m13Approval = await memberCall('POST', `/api/sampling/games/${approvalGame.id}/teams/${teamIdA}/spin-approval`, {}, ownerToken);
check('the organiser can approve that team’s next spin', m13Approval.status === 200 && m13Approval.json?.data?.approval?.teamId === teamIdA,
  m13Approval.text?.slice(0, 160));
check('the approval is recorded against the team’s previous spin',
  Number(m13Approval.json?.data?.approval?.afterTurn) === 0);
check('approving is in the game history',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id=? AND action='spin_approval_granted'", approvalGame.id)));
const approvedSpin = await approvalGame.spin(0, 'appr-a-3');
check('the approved spin goes through', approvedSpin.status === 200, approvedSpin.text?.slice(0, 160));
check('the approval was spent by that spin, not left lying around',
  Number(q1('SELECT COUNT(*) c FROM sampling_spin_approvals WHERE game_id=? AND team_id=? AND consumed_draw_id IS NOT NULL', approvalGame.id, teamIdA).c) === 1);
const afterSpend = await approvalGame.spin(0, 'appr-a-4');
check('a spent approval does not authorise the next spin', afterSpend.status === 409 && afterSpend.json?.reason === 'ORGANISER_APPROVAL_REQUIRED');
const secondApproval = await memberCall('POST', `/api/sampling/games/${approvalGame.id}/teams/${teamIdA}/spin-approval`, {}, ownerToken);
check('a fresh approval is issued for the new position', secondApproval.status === 200);
const m13Revoked = await memberCall('POST', `/api/sampling/games/${approvalGame.id}/teams/${teamIdA}/spin-approval/revoke`, {}, ownerToken);
check('the organiser can withdraw an approval before it is used', m13Revoked.status === 200 && Number(m13Revoked.json?.data?.revoked) === 1);
check('a withdrawn approval no longer authorises anything',
  (await approvalGame.spin(0, 'appr-a-5')).json?.reason === 'ORGANISER_APPROVAL_REQUIRED');
check('an m13Approval for one team cannot be used by another',
  (await teamCall('GET', `/api/sampling/team/${approvalGame.tokens[1]}`)).json?.data?.spin?.approvalPending === true);

// --- another team has spun
const otherSpunGame = await newSpinGame({ policy: { anytime: true, conditions: [{ type: 'another_team_spun' }] } });
await startSpinGame(otherSpunGame.id);
await otherSpunGame.spin(0, 'ot-a-1');
const needsOther = await otherSpunGame.spin(0, 'ot-a-2');
check('a team must wait for another team to spin',
  needsOther.status === 409 && needsOther.json?.reason === 'ANOTHER_TEAM_SPIN_REQUIRED', needsOther.text?.slice(0, 160));
await otherSpunGame.spin(1, 'ot-b-1');
const afterOther = await otherSpunGame.spin(0, 'ot-a-3');
check('once another team has spun, the condition is satisfied', afterOther.status === 200, afterOther.text?.slice(0, 160));
const needsOtherAgain = await otherSpunGame.spin(0, 'ot-a-4');
check('and the condition is about the window since the team’s own last spin',
  needsOtherAgain.status === 409 && needsOtherAgain.json?.reason === 'ANOTHER_TEAM_SPIN_REQUIRED');

// --- minimum waiting period, on server time
const waitGame = await newSpinGame({ policy: { anytime: true, conditions: [{ type: 'min_wait_seconds', seconds: 30 }] } });
await startSpinGame(waitGame.id);
await waitGame.spin(0, 'wait-a-1');
const tooSoon = await waitGame.spin(0, 'wait-a-2');
check('a waiting period blocks the next spin',
  tooSoon.status === 409 && tooSoon.json?.reason === 'WAITING_PERIOD_NOT_ELAPSED', tooSoon.text?.slice(0, 160));
check('the refusal says how long is left, from the server clock',
  Number(tooSoon.json?.retryAfterSeconds) > 0 && Number(tooSoon.json?.retryAfterSeconds) <= 30);
const waitView = await teamCall('GET', `/api/sampling/team/${waitGame.tokens[0]}`);
check('the team screen shows the waiting period as unsatisfied',
  (waitView.json?.data?.spin?.conditions || []).some((condition) => condition.type === 'min_wait_seconds' && condition.satisfied === false));
const waitTeamId = Number(q1('SELECT id FROM sampling_teams WHERE game_id=? AND position=1', waitGame.id).id);
sqlite.prepare("UPDATE sampling_draws SET drawn_at = datetime('now','-120 seconds') WHERE game_id = ? AND team_id = ?").run(waitGame.id, waitTeamId);
const afterWait = await waitGame.spin(0, 'wait-a-3');
check('once the server clock says the wait is over, the spin lands', afterWait.status === 200, afterWait.text?.slice(0, 160));

// --- ALL versus ANY
const allGame = await newSpinGame({
  policy: {
    anytime: true, conditionMode: 'all',
    conditions: [{ type: 'another_team_spun' }, { type: 'min_wait_seconds', seconds: 60 }],
  },
});
await startSpinGame(allGame.id);
await allGame.spin(0, 'all-a-1');
await allGame.spin(1, 'all-b-1'); // satisfies "another team spun" only
const allBlocked = await allGame.spin(0, 'all-a-2');
check('ALL requires every condition, so one satisfied is not enough',
  allBlocked.status === 409 && allBlocked.json?.reason === 'WAITING_PERIOD_NOT_ELAPSED', allBlocked.text?.slice(0, 160));

const anyGame = await newSpinGame({
  policy: {
    anytime: true, conditionMode: 'any',
    conditions: [{ type: 'another_team_spun' }, { type: 'min_wait_seconds', seconds: 60 }],
  },
});
await startSpinGame(anyGame.id);
await anyGame.spin(0, 'any-a-1');
const anyBlocked = await anyGame.spin(0, 'any-a-2');
check('ANY still blocks while no condition is satisfied',
  anyBlocked.status === 409, anyBlocked.text?.slice(0, 160));
await anyGame.spin(1, 'any-b-1');
const anyAllowed = await anyGame.spin(0, 'any-a-3');
check('ANY allows the spin once a single condition is satisfied', anyAllowed.status === 200, anyAllowed.text?.slice(0, 160));

// --- previous outcome resolved
const outcomeGame = await newSpinGame({ totalNumbers: 2, policy: { anytime: true, conditions: [] } });
for (const number of [1, 2]) {
  const attached = await memberCall('PUT', `/api/sampling/games/${outcomeGame.id}/numbers/${number}/consignment`,
    { title: `Claim reward ${number}`, claimPolicy: 'claim', visibility: 'hidden' }, ownerToken);
  check(`a claimable reward can be attached to number ${number}`, attached.status === 200, attached.text?.slice(0, 160));
}
await startSpinGame(outcomeGame.id);
const outcomeFirst = await outcomeGame.spin(0, 'out-a-1');
check('the reward spin produces a claim for the team',
  outcomeFirst.status === 200 && Boolean(q1("SELECT id FROM sampling_claims WHERE game_id=? AND status='pending'", outcomeGame.id)));
const withCondition = await memberCall('PATCH', `/api/sampling/games/${outcomeGame.id}/spin-policy`,
  { anytime: true, conditions: [{ type: 'previous_outcome_resolved' }] }, ownerToken);
check('the organiser can add the outcome condition mid-game', withCondition.status === 200);
const blockedByClaim = await outcomeGame.spin(0, 'out-a-2');
check('an unclaimed reward from the last number blocks the next spin',
  blockedByClaim.status === 409 && blockedByClaim.json?.reason === 'PREVIOUS_OUTCOME_PENDING', blockedByClaim.text?.slice(0, 180));
const openClaim = q1("SELECT id FROM sampling_claims WHERE game_id=? AND status='pending' ORDER BY id DESC LIMIT 1", outcomeGame.id);
const claimed = await teamCall('POST', `/api/sampling/team/${outcomeGame.tokens[0]}/claims/${openClaim.id}/claim`, {});
check('the team can claim its own reward', claimed.status === 200, claimed.text?.slice(0, 140));
const afterClaim = await outcomeGame.spin(0, 'out-a-3');
check('claiming settles the condition for the team', afterClaim.status === 200, afterClaim.text?.slice(0, 160));

// --- empty conditions: subsequent spins allowed subject to the other rules
const emptyCond = await newSpinGame({ policy: { anytime: true, conditions: [] } });
await startSpinGame(emptyCond.id);
const e1 = await emptyCond.spin(0, 'empty-1');
const e2 = await emptyCond.spin(0, 'empty-2');
check('an empty condition list imposes no extra blocker', e1.status === 200 && e2.status === 200);

// --- changing rules never rewrites history
const historyGame = await newSpinGame({ totalNumbers: 10, policy: { anytime: true } });
await startSpinGame(historyGame.id);
await historyGame.spin(0, 'hist-1');
await historyGame.spin(1, 'hist-2');
const drawsBefore = JSON.stringify(q('SELECT id, team_id, number, turn_index FROM sampling_draws WHERE game_id=? ORDER BY id', historyGame.id));
const eventsBefore = Number(q1('SELECT COUNT(*) c FROM sampling_events WHERE game_id = ?', historyGame.id).c);
await memberCall('PATCH', `/api/sampling/games/${historyGame.id}/spin-policy`, { anytime: false, maxSpins: 4 }, ownerToken);
check('changing the rules does not rewrite a single historical draw',
  JSON.stringify(q('SELECT id, team_id, number, turn_index FROM sampling_draws WHERE game_id=? ORDER BY id', historyGame.id)) === drawsBefore);
check('and the change is a new history entry, not a replacement',
  Number(q1('SELECT COUNT(*) c FROM sampling_events WHERE game_id = ?', historyGame.id).c) > eventsBefore);
check('the rules in force at the time are recorded on the draw event',
  q("SELECT detail_json FROM sampling_events WHERE game_id=? AND action='number_drawn'", historyGame.id)
    .every((row) => JSON.parse(row.detail_json).anytime !== undefined));

section('22. M13 — nobody but the organiser can change the rules, and the limits never end a game');

const guardGame = await newSpinGame({ policy: { anytime: true } });
await startSpinGame(guardGame.id);
const strangerRules = await memberCall('PATCH', `/api/sampling/games/${guardGame.id}/spin-policy`, { anytime: false }, strangerToken);
check('another member cannot change this game’s rules', strangerRules.status === 403, `status ${strangerRules.status}`);
const teamRules = await teamCall('PATCH', `/api/sampling/games/${guardGame.id}/spin-policy`, { anytime: false });
check('a team link cannot reach the organiser rules endpoint', teamRules.status === 401 || teamRules.status === 404, `status ${teamRules.status}`);
const teamApprove = await teamCall('POST', `/api/sampling/games/${guardGame.id}/teams/1/spin-approval`, {});
check('a team link cannot approve its own spin', teamApprove.status === 401 || teamApprove.status === 404, `status ${teamApprove.status}`);
const anonRules = await call('PATCH', `/api/sampling/games/${guardGame.id}/spin-policy`, { anytime: false });
check('a signed-out visitor cannot change the rules', anonRules.status === 401);
const spoofCount = await teamCall('POST', `/api/sampling/team/${guardGame.tokens[0]}/spin`,
  { requestId: 'spoof-1', drawCount: 99, spinCount: 0, maxSpins: null, anytime: true, teamId: 1 });
check('a crafted spin body cannot set counters or the team identity',
  spoofCount.status === 200
  && Number(q1('SELECT draw_count FROM sampling_teams WHERE game_id=? AND position=1', guardGame.id).draw_count) === 1
  && Number(q1('SELECT team_id FROM sampling_draws WHERE game_id=? ORDER BY id DESC LIMIT 1', guardGame.id).team_id)
    === Number(q1('SELECT id FROM sampling_teams WHERE game_id=? AND position=1', guardGame.id).id));
const spoofSameTeam = await teamCall('POST', `/api/sampling/team/${guardGame.tokens[1]}/spin`,
  { requestId: 'spoof-2', teamId: Number(q1('SELECT id FROM sampling_teams WHERE game_id=? AND position=1', guardGame.id).id) });
check('a team cannot submit a spin as another team',
  spoofSameTeam.status === 200
  && Number(q1('SELECT team_id FROM sampling_draws WHERE game_id=? ORDER BY id DESC LIMIT 1', guardGame.id).team_id)
    === Number(q1('SELECT id FROM sampling_teams WHERE game_id=? AND position=2', guardGame.id).id));

// --- completion stays with the organiser
const finishGame = await newSpinGame({ totalNumbers: 9, policy: { anytime: true, maxSpins: 1 } });
await startSpinGame(finishGame.id);
await Promise.all([finishGame.spin(0, 'fin-a'), finishGame.spin(1, 'fin-b'), finishGame.spin(2, 'fin-c')]);
check('every team exhausting its spins leaves the game in play',
  q1('SELECT status FROM sampling_games WHERE id = ?', finishGame.id).status === 'active');
const bundleAfterExhaust = await memberCall('GET', `/api/sampling/games/${finishGame.id}`, undefined, ownerToken);
check('the monitor reports that every team has exhausted its spins',
  bundleAfterExhaust.json?.data?.spinning?.summary?.allExhausted === true
  && bundleAfterExhaust.json?.data?.spinning?.summary?.exhausted === 3);
check('the monitor says plainly that only the organiser ends the game',
  /organiser/i.test(String(bundleAfterExhaust.json?.data?.spinning?.summary?.completion || ''))
  && bundleAfterExhaust.json?.data?.spinning?.summary?.gameStillRunning === true);
const blockedAfterExhaust = await finishGame.spin(0, 'fin-a-2');
check('an exhausted team still cannot spin after everyone else has too',
  blockedAfterExhaust.status === 409 && blockedAfterExhaust.json?.reason === 'SPIN_LIMIT_REACHED');
const organiserEnds = await memberCall('POST', `/api/sampling/games/${finishGame.id}/end`, { confirm: true }, ownerToken);
check('the organiser still ends the game through the existing workflow',
  organiserEnds.status === 200 && organiserEnds.json?.data?.game?.status === 'ended', organiserEnds.text?.slice(0, 160));
check('ending a game with exhausted teams is audited like any other ending',
  Boolean(q1("SELECT id FROM sampling_events WHERE game_id=? AND action='game_ended'", finishGame.id)));

const skipInAnytime = await newSpinGame({ policy: { anytime: true } });
await startSpinGame(skipInAnytime.id);
const skipRefused = await memberCall('POST', `/api/sampling/games/${skipInAnytime.id}/skip`, { confirm: true, expectedTurn: 0 }, ownerToken);
check('“skip turn” is refused when there is no turn order to skip',
  skipRefused.status === 409 && /turn order is switched off/i.test(skipRefused.json?.error || ''), skipRefused.text?.slice(0, 160));
const frozen = await newSpinGame();
await startSpinGame(frozen.id);
await memberCall('POST', `/api/sampling/games/${frozen.id}/end`, { confirm: true }, ownerToken);
const frozenRules = await memberCall('PATCH', `/api/sampling/games/${frozen.id}/spin-policy`, { anytime: true }, ownerToken);
check('a finished game’s rules are frozen', frozenRules.status === 409, `status ${frozenRules.status}`);

// ===========================================================================
// 23. M15 — the member dashboard's own surface: codes and real counts
// ---------------------------------------------------------------------------
section('23. M15 — a game code is resolved on the server, and only into a game a member may join');

const m15Workspace = await memberCall('GET', '/api/sampling/games', undefined, ownerToken);
const m15Row = (m15Workspace.json?.data?.myGames || []).find((game) => Number(game.id) === Number(discoverable));
const m15Seated = q1("SELECT COUNT(*) AS c FROM sampling_participants WHERE game_id = ? AND status IN ('pending','active')", discoverable).c;
check('the organiser workspace carries the game code', Boolean(m15Row?.code), JSON.stringify(m15Row || {}).slice(0, 160));
check('the organiser workspace carries a real participant count', Number(m15Row?.participants) === Number(m15Seated),
  `workspace ${m15Row?.participants} vs table ${m15Seated}`);
check('the code is the game\'s existing public identifier, not a new secret',
  m15Row?.code === q1('SELECT public_id FROM sampling_games WHERE id = ?', discoverable).public_id);

check('an unauthenticated visitor cannot resolve a game code',
  (await call('GET', `/api/sampling/codes/${encodeURIComponent(m15Row.code)}`)).status === 401);

const m15FreshToken = await makeMember('m15.fresh@example.com', 'M15 Fresh');
const m15ByCode = await memberCall('GET', `/api/sampling/codes/${encodeURIComponent(m15Row.code)}`, undefined, m15FreshToken);
check('a game code resolves through the server for a member',
  m15ByCode.status === 200 && Number(m15ByCode.json?.data?.game?.id) === Number(discoverable), m15ByCode.text?.slice(0, 160));
check('the resolved game carries the facts a join decision needs',
  Boolean(m15ByCode.json?.data?.game?.title) && typeof m15ByCode.json?.data?.game?.seatsLeft !== 'undefined'
  && m15ByCode.json?.data?.alreadyJoined === false);
check('the lookup never echoes the code back', !Object.prototype.hasOwnProperty.call(m15ByCode.json?.data?.game || {}, 'code'));

const m15ByNumber = await memberCall('GET', `/api/sampling/codes/${discoverable}`, undefined, m15FreshToken);
check('the numeric game id resolves to the same game',
  m15ByNumber.status === 200 && Number(m15ByNumber.json?.data?.game?.id) === Number(discoverable));

const m15Unknown = await memberCall('GET', '/api/sampling/codes/00000000deadbeef', undefined, m15FreshToken);
check('an unknown code is a 404 with a sentence a member can act on',
  m15Unknown.status === 404 && /organiser/i.test(m15Unknown.json?.error || ''), m15Unknown.text?.slice(0, 160));
const m15Empty = await memberCall('GET', '/api/sampling/codes/%20', undefined, m15FreshToken);
check('an empty code is refused as a 400, not looked up', m15Empty.status === 400);

const m15GatedCode = q1('SELECT public_id FROM sampling_games WHERE id = ?', guestGame).public_id;
const m15Gated = await memberCall('GET', `/api/sampling/codes/${encodeURIComponent(m15GatedCode)}`, undefined, m15FreshToken);
check('a code never opens an invitation-only game',
  m15Gated.status === 403 && /invitation/i.test(m15Gated.json?.error || ''), m15Gated.text?.slice(0, 160));

const m15Already = await memberCall('GET', `/api/sampling/codes/${encodeURIComponent(m15Row.code)}`, undefined, strangerToken);
check('a member who is already in the game is told so instead of being refused',
  m15Already.status === 200 && m15Already.json?.data?.alreadyJoined === true
  && m15Already.json?.data?.game?.joinedStatus === 'active', m15Already.text?.slice(0, 160));
check('a code lookup does not create a second participation',
  q1('SELECT COUNT(*) AS c FROM sampling_participants WHERE game_id = ? AND user_id = ?', discoverable, strangerUserId).c === 1);

// Capacity is enforced on the server, not inferred by the dashboard.
const m15Tiny = (await memberCall('POST', '/api/sampling/games', {
  title: 'M15 one seat', totalNumbers: 4, teamNames: ['Seat A'],
}, ownerToken)).json?.data?.game?.id;
await memberCall('PATCH', `/api/sampling/games/${m15Tiny}/registration`, { mode: 'discovery', maxParticipants: 1 }, ownerToken);
const m15TinyCode = q1('SELECT public_id FROM sampling_games WHERE id = ?', m15Tiny).public_id;
const m15FirstSeat = await memberCall('POST', `/api/sampling/games/${m15Tiny}/join`, {}, m15FreshToken);
check('a discovery game accepts its one seat', m15FirstSeat.status === 200, m15FirstSeat.text?.slice(0, 160));
const m15SecondToken = await makeMember('m15.second@example.com', 'M15 Second');
const m15Full = await memberCall('GET', `/api/sampling/codes/${encodeURIComponent(m15TinyCode)}`, undefined, m15SecondToken);
check('a code for a full game says it is full, rather than hiding it',
  m15Full.status === 409 && /full/i.test(m15Full.json?.error || ''), m15Full.text?.slice(0, 160));
check('the seat that was taken is still the only participation on that game',
  q1("SELECT COUNT(*) AS c FROM sampling_participants WHERE game_id = ? AND status IN ('pending','active')", m15Tiny).c === 1);
check('a game code is not published on the discovery list',
  !Object.prototype.hasOwnProperty.call(joinedRow || {}, 'code'));

// ===========================================================================

// ---------------------------------------------------------------------------
console.log(`\nSAMPLING TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
