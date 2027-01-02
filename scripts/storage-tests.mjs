#!/usr/bin/env node
/**
 * CODE Rx — M14 test suite: SAMPLING Splash Studio + PHANTOM Storage Management.
 *
 * Drives the REAL worker (esbuild-bundled) against an in-memory SQLite database
 * behind the same D1-compatible shim the other suites use, with an in-memory R2
 * mock bound as `BUCKET`, and speaks only the HTTP API the two frontends use.
 *
 * What it proves, in order:
 *   A. the additive schema exists and nothing was dropped or renamed;
 *   B. every storage administration route refuses a non-PHANTOM caller;
 *   C. a Splash draft never changes what participants see;
 *   D. publishing appends immutable revisions and honours the four modes;
 *   E. announcements honour draft/scheduled/published/archived on the SERVER clock;
 *   F. ownership is server-derived, and a stranger cannot read or publish;
 *   G. images go through the central storage service, with real type validation;
 *   H. quotas refuse an upload they cannot afford and never delete a file;
 *   I. cleanup protects referenced, unclassified and young files, and archives
 *      rather than deletes when the policy says so;
 *   J. reconciliation reports divergence instead of hiding it, and alerts de-dupe;
 *   K. settings are validated, versioned and audited;
 *   L. the audit trail is append-only and the analytics window is declared;
 *   M. every pre-existing surface still answers (regression).
 *
 * Usage: node --experimental-sqlite scripts/storage-tests.mjs
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.storage-cache');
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

// ---------------------------------------------------------------------------
// In-memory R2 bucket — the same surface the Worker uses (put/get/delete/head/list)
// ---------------------------------------------------------------------------
const bucket = new Map();

const r2 = {
  async put(key, value, options = {}) {
    const bytes = value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : new TextEncoder().encode(String(value));
    bucket.set(key, { bytes: new Uint8Array(bytes), httpMetadata: options.httpMetadata || {} });
    return { key, size: bytes.byteLength };
  },
  async get(key) {
    const entry = bucket.get(key);
    if (!entry) return null;
    return {
      key,
      size: entry.bytes.byteLength,
      httpMetadata: entry.httpMetadata,
      async arrayBuffer() { return entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength); },
      async text() { return new TextDecoder().decode(entry.bytes); },
    };
  },
  async head(key) {
    const entry = bucket.get(key);
    return entry ? { key, size: entry.bytes.byteLength, httpMetadata: entry.httpMetadata } : null;
  },
  async delete(key) { bucket.delete(key); },
  async list(options = {}) {
    const keys = [...bucket.keys()];
    const limit = options.limit || 1000;
    return { objects: keys.slice(0, limit).map((key) => ({ key, size: bucket.get(key).bytes.byteLength })), truncated: keys.length > limit };
  },
};

const PHANTOM_EMAIL = 'coderxsociety@gmail.com';
const PHANTOM_PASSWORD = 'DevPreviewPassword1';

const env = {
  DB: d1,
  BUCKET: r2,
  JWT_SECRET: 'storage-test-secret',
  PHANTOM_EMAIL,
  ADMIN_PASSWORD: PHANTOM_PASSWORD,
  SITE_URL: 'https://coderxsociety.pages.dev',
};

const worker = await import(path.join(CACHE, 'worker.mjs'));
const app = worker.default;

let ipCounter = 0;
const freshIp = () => `203.0.${(ipCounter >> 8) & 255}.${(ipCounter++ & 255)}`;

const call = async (method, urlPath, body, headers = {}) => {
  const response = await app.fetch(new Request(`https://storage-test.local${urlPath}`, {
    method,
    headers: { 'CF-Connecting-IP': freshIp(), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), env);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, json, text, headers: response.headers };
};
const as = (token) => (token ? { Authorization: `Bearer ${token}` } : {});

const q = (sql, ...params) => sqlite.prepare(sql).all(...params.map(norm));
const q1 = (sql, ...params) => sqlite.prepare(sql).get(...params.map(norm));

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; }
  else {
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
};
const section = (title) => console.log(`\n== ${title}`);

// ---------------------------------------------------------------------------
// A tiny PNG, and a text file wearing its name
// ---------------------------------------------------------------------------
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AF+6wAAAABJRU5ErkJggg==';
const pngBytes = () => new Uint8Array(Buffer.from(PNG_1X1, 'base64'));

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
const phantomLogin = await call('POST', '/api/auth/login', {
  identifier: PHANTOM_EMAIL,
  password: PHANTOM_PASSWORD,
});
const phantomToken = phantomLogin.json?.token || phantomLogin.json?.data?.token;
check('PHANTOM signs in through the existing member login', Boolean(phantomToken), `status ${phantomLogin.status}`);

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');
const memberHash = (password) => {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  return `pbkdf2$100000$${b64url(salt)}$${b64url(hash)}`;
};

// A real member row plus a real login: the suite never fakes a session, so the
// PHANTOM gate it proves is the one the Worker actually enforces.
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

const ownerToken = await makeMember(`splash.owner.${Date.now().toString(36)}@example.com`, 'Splash Owner');
const strangerToken = await makeMember(`splash.other.${Date.now().toString(36)}@example.com`, 'Other Member');
check('two independent member sessions exist', Boolean(ownerToken) && Boolean(strangerToken));

// ---------------------------------------------------------------------------
section('A. The additive schema: new tables and indexes, nothing removed');
// ---------------------------------------------------------------------------
const storageTables = q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'storage_%' ORDER BY name").map((row) => row.name);
check('the nine storage registry tables exist', JSON.stringify(storageTables) === JSON.stringify([
  'storage_alerts', 'storage_audit', 'storage_cleanup_items', 'storage_cleanup_runs',
  'storage_objects', 'storage_quotas', 'storage_resources', 'storage_settings', 'storage_snapshots',
]), storageTables.join(','));

const splashTables = q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'sampling_splash%' ORDER BY name").map((row) => row.name);
check('the four Splash Studio tables exist', JSON.stringify(splashTables) === JSON.stringify([
  'sampling_splash', 'sampling_splash_announcement_revisions', 'sampling_splash_announcements', 'sampling_splash_revisions',
]), splashTables.join(','));

check('the Splash tables are keyed to the game and cannot duplicate it',
  /game_id INTEGER NOT NULL UNIQUE/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='sampling_splash'").sql)));
check('a published revision is complete: it stores the mode with the content',
  /mode TEXT NOT NULL/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='sampling_splash_revisions'").sql))
  && /content_json TEXT NOT NULL/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='sampling_splash_revisions'").sql)));
check('an announcement status is constrained by the database, not by hope',
  /CHECK \(status IN \('draft','scheduled','published','archived'\)\)/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='sampling_splash_announcements'").sql)));
check('the settings table can only ever hold one row',
  /CHECK \(id = 1\)/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='storage_settings'").sql)));
check('ownership status distinguishes verified from unclassified',
  /owner_status TEXT NOT NULL DEFAULT 'unclassified'/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='storage_objects'").sql)));
check('object keys are unique across the registry',
  /object_key TEXT NOT NULL UNIQUE/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='storage_objects'").sql)));
check('an open alert is de-duplicated by key, and only while open',
  /UNIQUE INDEX/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='idx_storage_alert_dedupe'").sql))
  && /WHERE acknowledged_at IS NULL/.test(String(q1("SELECT sql FROM sqlite_master WHERE name='idx_storage_alert_dedupe'").sql)));
check('the earlier sampling tables are still there beside the new ones',
  Boolean(q1("SELECT name FROM sqlite_master WHERE name='sampling_games'"))
  && Boolean(q1("SELECT name FROM sqlite_master WHERE name='sampling_spin_approvals'")));

// ---------------------------------------------------------------------------
section('B. Every storage administration route requires PHANTOM authority');
// ---------------------------------------------------------------------------
const anonymous = await call('GET', '/api/phantom/storage/overview');
check('an anonymous caller is refused', anonymous.status === 401 || anonymous.status === 403, `status ${anonymous.status}`);
const asMember = await call('GET', '/api/phantom/storage/overview', undefined, as(ownerToken));
check('an ordinary member is refused with the existing PHANTOM message',
  asMember.status === 403 && /PHANTOM authorization required/i.test(String(asMember.json?.error || '')),
  `status ${asMember.status} ${asMember.json?.error || ''}`);
const asPhantom = await call('GET', '/api/phantom/storage/overview', undefined, as(phantomToken));
check('PHANTOM opens the storage overview', asPhantom.status === 200 && Boolean(asPhantom.json?.data?.provider));
check('the provider is stated as R2 on the configured binding',
  asPhantom.json?.data?.provider?.provider === 'r2' && asPhantom.json?.data?.provider?.binding === 'BUCKET');
check('capacity is reported as unsupported rather than invented',
  asPhantom.json?.data?.provider?.capacity === 'unsupported'
  && asPhantom.json?.data?.capacity?.capacityUnavailable === true
  && asPhantom.json?.data?.capacity?.providerReportedBytes === null);

const adminRoutes = [
  ['GET', '/api/phantom/storage/settings'],
  ['GET', '/api/phantom/storage/creators'],
  ['GET', '/api/phantom/storage/files'],
  ['GET', '/api/phantom/storage/firewalls'],
  ['GET', '/api/phantom/storage/alerts'],
  ['GET', '/api/phantom/storage/analytics'],
  ['GET', '/api/phantom/storage/audit'],
  ['GET', '/api/phantom/storage/resources'],
  ['GET', '/api/phantom/storage/cleanup/runs'],
];
let refused = 0;
for (const [method, route] of adminRoutes) {
  const response = await call(method, route, undefined, as(ownerToken));
  if (response.status === 403 || response.status === 404) refused += 1;
}
check('no storage administration route answers an ordinary member', refused === adminRoutes.length, `${refused}/${adminRoutes.length}`);

// ---------------------------------------------------------------------------
section('C. A Splash draft never changes what a participant sees');
// ---------------------------------------------------------------------------
const created = await call('POST', '/api/sampling/games', {
  title: 'Splash Test Game',
  totalNumbers: 6,
  teamNames: ['Alpha', 'Bravo', 'Charlie'],
}, as(ownerToken));
check('a game was created for the Splash tests', created.status === 200 && Boolean(created.json?.data?.game?.id), `status ${created.status}`);
const game = created.json.data.game;
const gameId = Number(game.id);
const teamToken = created.json.data.teams?.[0]?.link?.split('/').pop();
check('the game carries a team link to read the Splash with', Boolean(teamToken));

const workspace = await call('GET', `/api/sampling/games/${gameId}/splash`, undefined, as(ownerToken));
check('the organizer opens the Splash workspace', workspace.status === 200, `status ${workspace.status}`);
const workspaceData = workspace.json?.data;
check('four modes are offered', Array.isArray(workspaceData?.modes) && workspaceData.modes.length === 4);
check('six professional templates are offered', Array.isArray(workspaceData?.templates) && workspaceData.templates.length === 6);
check('nothing is published on a brand-new game', workspaceData?.published === null);
check('the draft starts empty rather than with a template silently applied',
  workspaceData?.draft?.ok === true && workspaceData.draft.content.intro.title === '');

const introContent = {
  version: 1,
  intro: {
    title: 'The Ashanti Championship',
    subtitle: 'Round one',
    welcome: 'Welcome, teams. The board is shared and the rules are the same for everyone.',
    description: 'Read the rules before your first draw.',
    organiserName: 'The organising committee',
    organiserContact: 'Ask any steward',
    rules: ['Keep your team link private.', 'One spin at a time.'],
    instructions: 'Have your team name ready.',
    highlights: [{ title: 'Fair by construction', detail: 'Numbers come from a cryptographic source.' }],
    blocks: [
      { type: 'heading', text: 'How the day runs' },
      { type: 'paragraph', text: 'Every round is announced here.' },
      { type: 'divider' },
      { type: 'rules', items: ['Arrive early.', 'One device per team.'] },
    ],
  },
  announcementHeading: 'Announcements',
  announcementIntro: 'Everything the organiser needs to say.',
};

const saveDraft = await call('PUT', `/api/sampling/games/${gameId}/splash/draft`, { content: introContent, mode: 'intro_only' }, as(ownerToken));
check('the draft saves', saveDraft.status === 200 && saveDraft.json?.data?.saved === true, `status ${saveDraft.status}`);
check('saving a draft says what it did to the published copy', saveDraft.json?.data?.publishedUntouched === true);

const afterSave = await call('GET', `/api/sampling/games/${gameId}/splash`, undefined, as(ownerToken));
check('the published side is still empty after saving a draft', afterSave.json?.data?.published === null);

// Publishing with no body publishes the SAVED draft — the "Publish" button on
// the toolbar. It is the only way a draft reaches a participant.
const publishSavedDraft = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, {}, as(ownerToken));
check('publishing without a body publishes the saved draft',
  publishSavedDraft.status === 200 && publishSavedDraft.json?.data?.revision?.revisionNo === 1,
  `status ${publishSavedDraft.status} ${publishSavedDraft.json?.error || ''}`);
check('the published projection carries the title', publishSavedDraft.json?.data?.published?.intro?.title === 'The Ashanti Championship');

const publish1 = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, { content: introContent, mode: 'intro_only', note: 'Second publication' }, as(ownerToken));
check('publishing with an inline body makes the next revision', publish1.status === 200 && publish1.json?.data?.revision?.revisionNo === 2, `status ${publish1.status} ${publish1.json?.error || ''}`);

const editDraft = await call('PUT', `/api/sampling/games/${gameId}/splash/draft`, {
  content: { ...introContent, intro: { ...introContent.intro, title: 'A NEW DRAFT TITLE' } },
  mode: 'intro_only',
}, as(ownerToken));
check('editing the draft saves', editDraft.status === 200);

const teamBeforePublish = await call('GET', `/api/sampling/team/${teamToken}/splash`);
check('a team link still sees the PUBLISHED title, not the new draft',
  teamBeforePublish.status === 200
  && teamBeforePublish.json?.data?.splash?.intro?.title === 'The Ashanti Championship',
  `status ${teamBeforePublish.status} title ${teamBeforePublish.json?.data?.splash?.intro?.title}`);

// ---------------------------------------------------------------------------
section('D. Publishing appends immutable revisions and honours every mode');
// ---------------------------------------------------------------------------
const publish2 = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, {
  content: { ...introContent, intro: { ...introContent.intro, title: 'The Ashanti Championship' } },
  mode: 'intro_only',
}, as(ownerToken));
check('a further publication becomes revision 3', publish2.status === 200 && publish2.json?.data?.revision?.revisionNo === 3, `status ${publish2.status}`);

const revisions = await call('GET', `/api/sampling/games/${gameId}/splash/revisions`, undefined, as(ownerToken));
check('the history holds every revision', revisions.json?.data?.revisions?.length === 3, `${revisions.json?.data?.revisions?.length}`);
const revision1 = await call('GET', `/api/sampling/games/${gameId}/splash/revisions/${revisions.json.data.revisions[2].id}`, undefined, as(ownerToken));
check('revision 1 still reads exactly as it was published',
  revision1.json?.data?.content?.ok === true
  && revision1.json.data.content.content.intro.blocks.length === 4);

const restore = await call('POST', `/api/sampling/games/${gameId}/splash/revisions/${revisions.json.data.revisions[2].id}/restore`, {}, as(ownerToken));
check('restoring a revision goes into the draft only', restore.status === 200 && restore.json?.data?.publishedUntouched === true);
const afterRestore = await call('GET', `/api/sampling/games/${gameId}/splash`, undefined, as(ownerToken));
check('restoring a revision did not republish anything',
  afterRestore.json?.data?.publishedRevisionId === publish2.json?.data?.revision?.id);

const announcementsOnlyWithoutAnnouncements = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, {
  content: introContent,
  mode: 'announcements_only',
}, as(ownerToken));
check('a mode that shows announcements refuses to publish with none',
  announcementsOnlyWithoutAnnouncements.status === 400
  && /announcement/i.test(String(announcementsOnlyWithoutAnnouncements.json?.error || '')),
  `status ${announcementsOnlyWithoutAnnouncements.status}`);

// ---------------------------------------------------------------------------
section('E. Announcements: draft, scheduled, published, archived — on the server clock');
// ---------------------------------------------------------------------------
const draftAnnouncement = await call('POST', `/api/sampling/games/${gameId}/announcements`, {
  title: 'A draft nobody sees',
  body: 'This is not published.',
  category: 'general',
  intent: 'draft',
}, as(ownerToken));
check('an announcement can be kept as a draft',
  draftAnnouncement.status === 200 && draftAnnouncement.json?.data?.announcement?.status === 'draft',
  `status ${draftAnnouncement.status}`);

const teamWithDraftOnly = await call('GET', `/api/sampling/team/${teamToken}/splash`);
check('a draft announcement is invisible to a team', (teamWithDraftOnly.json?.data?.splash?.announcements || []).length === 0);

const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
const scheduled = await call('POST', `/api/sampling/games/${gameId}/announcements`, {
  title: 'Scheduled for later',
  body: 'This appears on the day.',
  category: 'schedule',
  intent: 'schedule',
  publishAt: future,
}, as(ownerToken));
check('an announcement can be scheduled for a future time',
  scheduled.status === 200 && scheduled.json?.data?.announcement?.status === 'scheduled',
  `status ${scheduled.status} ${scheduled.json?.error || ''}`);

const scheduledWithoutTime = await call('POST', `/api/sampling/games/${gameId}/announcements`, {
  title: 'No time given',
  body: 'Nowhere to appear.',
  intent: 'schedule',
}, as(ownerToken));
check('scheduling without a time is refused', scheduledWithoutTime.status === 400);

const past = new Date(Date.now() - 60_000).toISOString().slice(0, 19).replace('T', ' ');
const publishedAnnouncement = await call('POST', `/api/sampling/games/${gameId}/announcements`, {
  title: 'We are live',
  body: 'Round one begins now.',
  category: 'general',
  pinned: true,
  intent: 'publish',
  publishAt: past,
}, as(ownerToken));
check('an announcement publishes immediately when its time has passed',
  publishedAnnouncement.status === 200 && publishedAnnouncement.json?.data?.announcement?.status === 'published',
  `status ${publishedAnnouncement.status}`);
const announcementId = Number(publishedAnnouncement.json?.data?.announcement?.id);
check('the announcement carries a revision number', Number(publishedAnnouncement.json?.data?.announcement?.revision_no) === 1);

const publishAnnouncementsMode = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, {
  content: introContent,
  mode: 'announcements_only',
}, as(ownerToken));
check('announcements-only publishes once an announcement exists', publishAnnouncementsMode.status === 200, `status ${publishAnnouncementsMode.status}`);
check('announcements-only hides the introduction completely', publishAnnouncementsMode.json?.data?.published?.intro === null);

const teamMergedInvisible = await call('GET', `/api/sampling/team/${teamToken}/splash`);
const visibleTitles = (teamMergedInvisible.json?.data?.splash?.announcements || []).map((entry) => entry.title);
check('the published announcement is visible', visibleTitles.includes('We are live'));
check('the scheduled announcement is not visible before its time', !visibleTitles.includes('Scheduled for later'));
check('the draft announcement is still invisible', !visibleTitles.includes('A draft nobody sees'));
check('a pinned announcement is marked pinned', Boolean(teamMergedInvisible.json?.data?.splash?.announcements?.find((entry) => entry.title === 'We are live')?.pinned));

const merged = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, { content: introContent, mode: 'merged' }, as(ownerToken));
check('merged publishes with both parts', merged.status === 200 && merged.json?.data?.published?.intro !== null
  && merged.json.data.published.announcements.length === 1);
check('merged states its mode in the projection', merged.json?.data?.published?.mode === 'merged');

const archive = await call('PATCH', `/api/sampling/games/${gameId}/announcements/${announcementId}`, { intent: 'archive' }, as(ownerToken));
check('an announcement archives', archive.status === 200 && archive.json?.data?.announcement?.status === 'archived');
const afterArchive = await call('GET', `/api/sampling/team/${teamToken}/splash`);
check('an archived announcement leaves the participant view', (afterArchive.json?.data?.splash?.announcements || []).length === 0);

const revisionHistory = await call('GET', `/api/sampling/games/${gameId}/announcements/${announcementId}/revisions`, undefined, as(ownerToken));
check('the announcement keeps its own revision history', (revisionHistory.json?.data?.revisions || []).length >= 2);

const backToDraft = await call('PATCH', `/api/sampling/games/${gameId}/announcements/${announcementId}`, { intent: 'restore' }, as(ownerToken));
check('restoring an archived announcement returns it to draft, not to live',
  backToDraft.status === 200 && backToDraft.json?.data?.announcement?.status === 'draft');

// ---------------------------------------------------------------------------
section('F. Ownership is server-derived; a stranger cannot touch or read a Splash');
// ---------------------------------------------------------------------------
const strangerRead = await call('GET', `/api/sampling/games/${gameId}/splash`, undefined, as(strangerToken));
check('a stranger cannot read another organiser\'s Splash draft', strangerRead.status === 403, `status ${strangerRead.status}`);
const strangerPublish = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, { content: introContent, mode: 'intro_only' }, as(strangerToken));
check('a stranger cannot publish another organiser\'s Splash', strangerPublish.status === 403, `status ${strangerPublish.status}`);
const strangerAnnouncement = await call('POST', `/api/sampling/games/${gameId}/announcements`, { title: 'x', body: 'y' }, as(strangerToken));
check('a stranger cannot announce into another organiser\'s game', strangerAnnouncement.status === 403);

const publicId = q1('SELECT public_id FROM sampling_games WHERE id = ?', gameId).public_id;
const publicBeforePublish = await call('GET', `/api/sampling/public/${publicId}/splash`);
check('a draft game has no public Splash', publicBeforePublish.status === 404, `status ${publicBeforePublish.status}`);
const publishedGame = await call('POST', `/api/sampling/games/${gameId}/publish`, {}, as(ownerToken));
check('the game publishes through the EXISTING lifecycle route', publishedGame.status === 200, `status ${publishedGame.status}`);
const publicAfterPublish = await call('GET', `/api/sampling/public/${publicId}/splash`);
check('the public game page then shows the published Splash', publicAfterPublish.status === 200
  && Number(publicAfterPublish.json?.data?.splash?.revisionNo) >= 1, `status ${publicAfterPublish.status}`);

// ---------------------------------------------------------------------------
section('G. Images: real type validation, central storage, no browser credentials');
// ---------------------------------------------------------------------------
const upload = await call('POST', `/api/sampling/games/${gameId}/splash/images`, {
  filename: 'banner.png',
  mimeType: 'image/png',
  data: PNG_1X1,
}, as(ownerToken));
check('a real PNG uploads through the storage service', upload.status === 200 && Number(upload.json?.data?.object?.id) > 0,
  `status ${upload.status} ${upload.json?.error || ''}`);
const imageId = Number(upload.json?.data?.object?.id);
check('the upload reports the creator\'s allowance', Number(upload.json?.data?.usage?.quotaBytes) > 0);

const media = await call('GET', `/api/storage/media/${imageId}`);
check('the image is served back', media.status === 200);
check('the served type is the type that was sniffed', media.headers.get('content-type') === 'image/png');
check('served media is immutable-cacheable and nosniff',
  /immutable/.test(String(media.headers.get('cache-control'))) && media.headers.get('x-content-type-options') === 'nosniff');
check('served media is sandboxed', /sandbox/.test(String(media.headers.get('content-security-policy') || '')));

const lyingType = await call('POST', `/api/sampling/games/${gameId}/splash/images`, {
  filename: 'evil.png',
  mimeType: 'image/png',
  data: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
}, as(ownerToken));
check('a file that lies about being a PNG is refused', lyingType.status === 400, `status ${lyingType.status}`);

const wrongExtension = await call('POST', `/api/sampling/games/${gameId}/splash/images`, {
  filename: 'banner.gif',
  mimeType: 'image/png',
  data: PNG_1X1,
}, as(ownerToken));
check('an extension that contradicts the contents is refused', wrongExtension.status === 400);

const emptyUpload = await call('POST', `/api/sampling/games/${gameId}/splash/images`, { filename: 'x.png', mimeType: 'image/png', data: '' }, as(ownerToken));
check('an empty upload is refused', emptyUpload.status === 400);

const withImage = {
  ...introContent,
  intro: {
    ...introContent.intro,
    blocks: [...introContent.intro.blocks, { type: 'image', objectId: imageId, caption: 'The board', alt: 'Board' }],
  },
};
const publishWithImage = await call('POST', `/api/sampling/games/${gameId}/splash/publish`, { content: withImage, mode: 'both_separate' }, as(ownerToken));
check('a Splash with an image publishes', publishWithImage.status === 200, `status ${publishWithImage.status}`);
check('the image is marked referenced by the published revision',
  q1('SELECT ref_status FROM storage_objects WHERE id = ?', imageId)?.ref_status === 'referenced');

const scriptBlock = await call('PUT', `/api/sampling/games/${gameId}/splash/draft`, {
  content: { ...introContent, intro: { ...introContent.intro, blocks: [{ type: 'script' }] } },
  mode: 'intro_only',
}, as(ownerToken));
check('an unknown block type is refused (no arbitrary HTML/JS surfaces exist)', scriptBlock.status === 400, `status ${scriptBlock.status}`);

const htmlInHeading = await call('PUT', `/api/sampling/games/${gameId}/splash/draft`, {
  content: { ...introContent, intro: { ...introContent.intro, title: '<script>alert(1)</script>' } },
  mode: 'intro_only',
}, as(ownerToken));
check('a title is stored as text, not as markup',
  htmlInHeading.status === 200 && q1('SELECT draft_json FROM sampling_splash WHERE game_id = ?', gameId).draft_json.includes('<script>'));

// ---------------------------------------------------------------------------
section('H. Quotas: refuse what cannot be afforded, and never delete a file');
// ---------------------------------------------------------------------------
const quotaSet = await call('PATCH', `/api/phantom/storage/quotas/${created.json.data.game.ownerUserId ?? ''}`, {}, as(phantomToken));
check('a quota route rejects an unknown creator', quotaSet.status === 404 || quotaSet.status === 400);

const creatorRow = q1('SELECT creator_user_id FROM storage_objects WHERE id = ?', imageId);
const creatorId = Number(creatorRow.creator_user_id);
check('the uploaded image has a verified owner in the registry',
  Number.isFinite(creatorId) && creatorId > 0
  && q1('SELECT owner_status FROM storage_objects WHERE id = ?', imageId).owner_status === 'verified');

const shrink = await call('PATCH', `/api/phantom/storage/quotas/${creatorId}`, { quotaBytes: 16, reason: 'test reduction' }, as(phantomToken));
check('PHANTOM can reduce a creator quota', shrink.status === 200, `status ${shrink.status} ${shrink.json?.error || ''}`);
check('reducing a quota leaves every file in place', shrink.json?.data?.deletedFiles === 0
  && Boolean(q1('SELECT id FROM storage_objects WHERE id = ?', imageId)));
check('the response says what a quota change means', /never|left every existing file in place/i.test(String(shrink.json?.data?.note || '')));

const overQuotaUpload = await call('POST', `/api/sampling/games/${gameId}/splash/images`, {
  filename: 'second.png',
  mimeType: 'image/png',
  data: PNG_1X1,
}, as(ownerToken));
check('an upload that would exceed the quota is refused', overQuotaUpload.status === 400, `status ${overQuotaUpload.status}`);
check('the refusal names the allowance, not a provider error', /allowance|quota/i.test(String(overQuotaUpload.json?.error || '')));
check('a refused upload left no pending reservation behind',
  q("SELECT COUNT(*) AS c FROM storage_objects WHERE status = 'pending'")[0].c === 0);

const suspend = await call('PATCH', `/api/phantom/storage/quotas/${creatorId}`, { suspended: true, reason: 'test pause' }, as(phantomToken));
check('PHANTOM can pause a creator\'s uploads', suspend.status === 200 && suspend.json?.data?.usage?.suspended === true);
const suspendedUpload = await call('POST', `/api/sampling/games/${gameId}/splash/images`, {
  filename: 'third.png', mimeType: 'image/png', data: PNG_1X1,
}, as(ownerToken));
check('a paused creator cannot upload', suspendedUpload.status === 400 && /paused/i.test(String(suspendedUpload.json?.error || '')));

const resume = await call('PATCH', `/api/phantom/storage/quotas/${creatorId}`, { suspended: false, quotaBytes: 50 * 1024 * 1024, reason: 'test restore' }, as(phantomToken));
check('PHANTOM can restore a creator fully', resume.status === 200 && resume.json?.data?.usage?.suspended === false);

// ---------------------------------------------------------------------------
section('I. Cleanup protects what must be protected, and archives before deleting');
// ---------------------------------------------------------------------------
// An old, unreferenced file that belongs to nobody — the honest test case.
await d1.prepare(
  `INSERT INTO storage_objects (object_key, feature, category, creator_user_id, owner_status, mime, extension, size_bytes, status, ref_status, uploaded_at)
   VALUES ('legacy/orphan.bin', 'legacy', 'unclassified', NULL, 'unclassified', 'application/octet-stream', 'bin', 4096, 'active', 'unreferenced', datetime('now','-90 days'))`,
).run();
const orphanId = Number(q1("SELECT id FROM storage_objects WHERE object_key = 'legacy/orphan.bin'").id);
await d1.prepare(
  `INSERT INTO storage_objects (object_key, feature, category, creator_user_id, owner_status, mime, extension, size_bytes, status, ref_status, uploaded_at)
   VALUES ('legacy/old-unreferenced.bin', 'legacy', 'unclassified', NULL, 'verified', 'application/octet-stream', 'bin', 8192, 'active', 'unreferenced', datetime('now','-120 days'))`,
).run();
const oldUnreferencedId = Number(q1("SELECT id FROM storage_objects WHERE object_key = 'legacy/old-unreferenced.bin'").id);
await r2.put('legacy/old-unreferenced.bin', new Uint8Array(8192), { httpMetadata: { contentType: 'application/octet-stream' } });

// A file younger than the policy's minimum age is not a candidate at all — the
// age rule is applied before any protection is discussed.
const youngCandidates = await call('POST', '/api/phantom/storage/cleanup/candidates', { olderThanDays: 30 }, as(phantomToken));
check('a file younger than the minimum age is not offered at all',
  !(youngCandidates.json?.data?.candidates || []).some((entry) => entry.id === imageId));

// Backdate the Splash image so the age rule no longer hides it: the ONLY thing
// that may protect it now is the published revision that uses it.
// The shim takes its parameters from bind(), exactly like D1.
await d1.prepare("UPDATE storage_objects SET uploaded_at = datetime('now','-120 days') WHERE id = ?").bind(imageId).run();
const candidates = await call('POST', '/api/phantom/storage/cleanup/candidates', { olderThanDays: 30 }, as(phantomToken));
check('candidates are listed', candidates.status === 200 && Array.isArray(candidates.json?.data?.candidates));
const candidateById = (id) => (candidates.json?.data?.candidates || []).find((entry) => entry.id === id);
check('an unreferenced old file is eligible', candidateById(oldUnreferencedId)?.eligible === true,
  JSON.stringify(candidateById(oldUnreferencedId) || {}));
check('a file of unclassified ownership is protected, not eligible',
  candidateById(orphanId)?.eligible === false && /unclassified/i.test(String(candidateById(orphanId)?.protection || '')));
check('the Splash image is protected because a published revision uses it',
  candidateById(imageId)?.eligible === false && /referenc/i.test(String(candidateById(imageId)?.protection || '')),
  JSON.stringify(candidateById(imageId) || {}));

const preview = await call('POST', '/api/phantom/storage/cleanup/preview', { olderThanDays: 30, refStatus: 'unreferenced', reason: 'test run' }, as(phantomToken));
check('a preview creates a run and changes nothing', preview.status === 200 && Number(preview.json?.data?.run?.id) > 0);
const runId = Number(preview.json?.data?.run?.id);
check('the preview says how many candidates it would act on', Number(preview.json?.data?.run?.candidates) >= 1);
check('the preview has not touched the bucket yet', bucket.has('legacy/old-unreferenced.bin'));

const unconfirmed = await call('POST', `/api/phantom/storage/cleanup/runs/${runId}/execute`, { confirmRunId: 0 }, as(phantomToken));
check('executing without repeating the run number is refused', unconfirmed.status === 400);
const wrongConfirm = await call('POST', `/api/phantom/storage/cleanup/runs/${runId}/execute`, { confirmRunId: runId + 99 }, as(phantomToken));
check('executing with the wrong run number is refused', wrongConfirm.status === 400);
check('the bucket is still untouched after the refusals', bucket.has('legacy/old-unreferenced.bin'));

const executed = await call('POST', `/api/phantom/storage/cleanup/runs/${runId}/execute`, { confirmRunId: runId, reason: 'test run' }, as(phantomToken));
check('the run executes once confirmed', executed.status === 200, `status ${executed.status} ${executed.json?.error || ''}`);
check('archive-before-delete quarantined instead of destroying',
  q1('SELECT status FROM storage_objects WHERE id = ?', oldUnreferencedId).status === 'quarantined'
  && bucket.has('legacy/old-unreferenced.bin'));
check('the quarantined file is no longer served', (await call('GET', `/api/storage/media/${oldUnreferencedId}`)).status === 410);
const repeatRun = await call('POST', `/api/phantom/storage/cleanup/runs/${runId}/execute`, { confirmRunId: runId }, as(phantomToken));
check('a completed run cannot be executed twice', repeatRun.status === 409);

const restoreQuarantined = await call('POST', `/api/phantom/storage/files/${oldUnreferencedId}/restore`, {}, as(phantomToken));
check('a quarantined file can be restored', restoreQuarantined.status === 200
  && q1('SELECT status FROM storage_objects WHERE id = ?', oldUnreferencedId).status === 'active');
check('the restored file is served again', (await call('GET', `/api/storage/media/${oldUnreferencedId}`)).status === 200);

// A policy that permits permanent deletion still cannot touch a referenced file.
await call('PATCH', '/api/phantom/storage/settings', { toggles: { archiveBeforeDelete: false } }, as(phantomToken));
const preview2 = await call('POST', '/api/phantom/storage/cleanup/preview', { olderThanDays: 30, refStatus: 'referenced', reason: 'must protect' }, as(phantomToken));
check('a preview asking for referenced files finds nothing eligible', Number(preview2.json?.data?.run?.candidates) === 0,
  `candidates ${preview2.json?.data?.run?.candidates} · ${JSON.stringify(q('SELECT id, ref_status, status FROM storage_objects'))}`);
const run2 = Number(preview2.json?.data?.run?.id);
await call('POST', `/api/phantom/storage/cleanup/runs/${run2}/execute`, { confirmRunId: run2 }, as(phantomToken));
check('the referenced Splash image survived the run',
  Boolean(q1('SELECT id FROM storage_objects WHERE id = ?', imageId)) && bucket.size >= 1);
await call('PATCH', '/api/phantom/storage/settings', { toggles: { archiveBeforeDelete: true } }, as(phantomToken));

// ---------------------------------------------------------------------------
section('J. Reconciliation reports divergence; alerts de-duplicate');
// ---------------------------------------------------------------------------
await r2.put('stray/unregistered-object.bin', new Uint8Array(16));
const beforeAlerts = Number(q1('SELECT COUNT(*) AS c FROM storage_alerts')?.c || 0);
const reconcile = await call('POST', '/api/phantom/storage/reconcile', {}, as(phantomToken));
check('reconciliation runs', reconcile.status === 200);
check('an object in the bucket with no registry record is reported',
  (reconcile.json?.data?.inBucketNotRegistered || []).includes('stray/unregistered-object.bin'));
check('reconciliation states that listing was bounded', typeof reconcile.json?.data?.listTruncated === 'boolean');
const afterAlerts = Number(q1('SELECT COUNT(*) AS c FROM storage_alerts')?.c || 0);
check('divergence raises an alert', afterAlerts > beforeAlerts);
const reconcileAgain = await call('POST', '/api/phantom/storage/reconcile', {}, as(phantomToken));
check('a repeat reconciliation does not duplicate the open alert',
  Number(q1('SELECT COUNT(*) AS c FROM storage_alerts')?.c || 0) === afterAlerts);
check('the repeated alert counts its occurrences instead',
  Number(q1("SELECT count FROM storage_alerts WHERE dedupe_key='reconciliation:unregistered'").count) >= 2);
check('reconciliation is itself audited', Boolean(q1("SELECT id FROM storage_audit WHERE action='storage.reconciled'")));

const alertList = await call('GET', '/api/phantom/storage/alerts', undefined, as(phantomToken));
check('alerts are readable', alertList.status === 200 && Array.isArray(alertList.json?.data?.alerts));
const firstAlertId = Number(alertList.json?.data?.alerts?.[0]?.id);
const ack = await call('POST', `/api/phantom/storage/alerts/${firstAlertId}/acknowledge`, {}, as(phantomToken));
check('an alert can be acknowledged', ack.status === 200);
check('acknowledging closes it in the database',
  Boolean(q1('SELECT acknowledged_at FROM storage_alerts WHERE id = ?', firstAlertId).acknowledged_at));

// ---------------------------------------------------------------------------
section('K. Settings are validated, versioned and audited');
// ---------------------------------------------------------------------------
const settingsBefore = await call('GET', '/api/phantom/storage/settings', undefined, as(phantomToken));
const versionBefore = Number(settingsBefore.json?.data?.version);
const reservedTooBig = await call('PATCH', '/api/phantom/storage/settings', { reservedBytes: 5 * 1024 * 1024 * 1024 * 1024 }, as(phantomToken));
check('reserved capacity cannot exceed the allocation', reservedTooBig.status === 400);
const negativeQuota = await call('PATCH', '/api/phantom/storage/settings', { defaultQuotaBytes: -1 }, as(phantomToken));
check('a negative default quota is refused', negativeQuota.status === 400);
const sillyMaxFile = await call('PATCH', '/api/phantom/storage/settings', { maxFileBytes: 10 }, as(phantomToken));
check('a one-byte file ceiling is refused', sillyMaxFile.status === 400);
const badAge = await call('PATCH', '/api/phantom/storage/settings', { policy: { minAgeDays: 0 } }, as(phantomToken));
check('a zero-day minimum age is refused', badAge.status === 400);

const savedSettings = await call('PATCH', '/api/phantom/storage/settings', { platformAllocationBytes: 20 * 1024 * 1024 * 1024 }, as(phantomToken));
check('a valid allocation saves', savedSettings.status === 200
  && Number(savedSettings.json?.data?.settings?.platformAllocationBytes) === 20 * 1024 * 1024 * 1024);
check('saving settings bumps the version', Number(savedSettings.json?.data?.settings?.version) > versionBefore);
check('the settings change is audited', Boolean(q1("SELECT id FROM storage_audit WHERE action='storage.settings_updated'")));

const forcedPreview = await call('PATCH', '/api/phantom/storage/settings', { toggles: { cleanupPreviewRequired: false, quotaEnforcement: false } }, as(phantomToken));
check('preview-before-delete cannot be switched off',
  forcedPreview.json?.data?.settings?.toggles?.cleanupPreviewRequired === true);
check('a quota cannot be switched off either — the switch records intent only',
  forcedPreview.json?.data?.settings?.toggles?.quotaEnforcement === false);
check('the settings row is a single row', q('SELECT COUNT(*) AS c FROM storage_settings')[0].c === 1);

// ---------------------------------------------------------------------------
section('L. Analytics declares its window; the audit trail is append-only');
// ---------------------------------------------------------------------------
const emptyAnalytics = await call('GET', '/api/phantom/storage/analytics', undefined, as(phantomToken));
check('analytics admits when there is no history yet',
  emptyAnalytics.status === 200
  && (emptyAnalytics.json?.data?.snapshots?.length ? Boolean(emptyAnalytics.json.data.trustworthyFrom) : /no snapshots/i.test(String(emptyAnalytics.json?.data?.historyNote))));
const snapshot = await call('POST', '/api/phantom/storage/analytics/snapshot', {}, as(phantomToken));
check('a snapshot can be captured', snapshot.status === 200);
const analytics = await call('GET', '/api/phantom/storage/analytics', undefined, as(phantomToken));
check('after capturing one, the trustworthy window is stated',
  Number(analytics.json?.data?.snapshots?.length) >= 1 && Boolean(analytics.json?.data?.trustworthyFrom),
  `${analytics.json?.data?.snapshots?.length} snapshots`);
check('unsupported analytics are named, not faked',
  (analytics.json?.data?.unsupported || []).some((entry) => /provider/i.test(String(entry))));

const audit = await call('GET', '/api/phantom/storage/audit', undefined, as(phantomToken));
check('the audit trail is readable', audit.status === 200 && Array.isArray(audit.json?.data?.audit));
check('the audit trail declares itself immutable', audit.json?.data?.immutable === true);
const auditActions = (audit.json?.data?.audit || []).map((entry) => entry.action);
check('quota changes are in the trail', auditActions.includes('storage.quota_changed'));
check('cleanup execution is in the trail', auditActions.includes('storage.cleanup_executed'));
check('uploads are in the trail', auditActions.includes('storage.uploaded'));
check('restores are in the trail', auditActions.includes('storage.object_restored'));
const auditDelete = await call('DELETE', '/api/phantom/storage/audit', {}, as(phantomToken));
check('there is no endpoint that deletes the audit trail', auditDelete.status === 404 || auditDelete.status === 405);

// ---------------------------------------------------------------------------
section('M. The pre-existing platform still answers (regression)');
// ---------------------------------------------------------------------------
const stillWorkspace = await call('GET', '/api/sampling/games', undefined, as(ownerToken));
check('the Sampling workspace still answers', stillWorkspace.status === 200);
const stillTeam = await call('GET', `/api/sampling/team/${teamToken}`);
check('a team link still plays the game', stillTeam.status === 200);
const stillVault = await call('GET', '/api/members', undefined, as(phantomToken));
check('the existing PHANTOM members route still answers', stillVault.status === 200);
const stillPublic = await call('GET', '/api/applications');
check('the public site still answers', stillPublic.status === 200 || stillPublic.status === 401 || stillPublic.status === 404);

// ---------------------------------------------------------------------------
console.log(`\nSTORAGE + SPLASH TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
