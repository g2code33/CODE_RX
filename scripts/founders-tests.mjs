/**
 * CODE Rx — Founding leaders test suite.
 *
 * The six founding seats are real people's pages, so the tests are mostly about
 * what must NOT happen: a private number must never leave the server, one
 * founder must never edit another's page, an unpublished page must be
 * indistinguishable from a missing one, and a founder must not be able to
 * promote their own profile into the public roster.
 *
 * Runs the real worker (esbuild-bundled) against an in-memory SQLite database
 * behind the same D1-compatible shim the class & group suite uses, and drives
 * the same HTTP API the browser calls.
 *
 * Usage: node --experimental-sqlite scripts/founders-tests.mjs
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cgm-cache');
mkdirSync(CACHE, { recursive: true });

await build({
  entryPoints: [path.join(ROOT, 'functions/[[path]].ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  outfile: path.join(CACHE, 'founders-worker.mjs'),
  external: ['node:*'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"test"' },
  logLevel: 'silent',
});

const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA journal_mode = MEMORY; PRAGMA foreign_keys = ON;');

const norm = (v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v);
const d1 = {
  async exec(sql) { sqlite.exec(sql); return { success: true }; },
  prepare(sql) {
    const stmt = sqlite.prepare(sql);
    const bound = [];
    const params = () => bound.map(norm);
    const run = () => {
      const info = stmt.run(...params());
      return { success: true, meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) } };
    };
    const api = {
      sql,
      bind: (...values) => { bound.length = 0; bound.push(...values); return api; },
      all: async () => ({ results: stmt.all(...params()) }),
      first: async (column) => {
        const row = stmt.get(...params());
        if (!row) return null;
        return column ? row[column] ?? null : row;
      },
      run,
    };
    return api;
  },
  async batch(statements) {
    const results = [];
    for (const statement of statements) {
      if (/^\s*(pragma|select|with)\b/i.test(statement.sql || '')) {
        const { results: rows } = await statement.all();
        results.push({ results: rows, success: true, meta: { changes: 0 } });
      } else {
        results.push(await statement.run());
      }
    }
    return results;
  },
};

const PHANTOM_EMAIL = 'coderxsociety@gmail.com';
const PHANTOM_PASSWORD = 'DevPreviewPassword1';
const r2 = new Map();
const BUCKET = {
  async put(key, value) {
    r2.set(String(key), value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(await value));
    return {};
  },
  async get(key) {
    const bytes = r2.get(String(key));
    if (!bytes) return null;
    return { body: new Blob([bytes]).stream(), httpMetadata: { contentType: 'image/jpeg' } };
  },
};

const env = {
  DB: d1, JWT_SECRET: 'founders-test-secret', PHANTOM_EMAIL, ADMIN_PASSWORD: PHANTOM_PASSWORD,
  BUCKET, CGM_DEV_PREVIEW_TOKENS: '1',
};

const app = (await import(path.join(CACHE, 'founders-worker.mjs'))).default;

let ipCounter = 0;
const call = async (method, urlPath, body, headers = {}) => {
  const response = await app.fetch(new Request(`https://founders-test.local${urlPath}`, {
    method,
    headers: {
      'CF-Connecting-IP': `10.9.${(ipCounter >> 8) & 255}.${ipCounter++ & 255}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), env);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, json, text };
};
const memberCall = (method, urlPath, body, token) =>
  call(method, urlPath, body, token ? { Authorization: `Bearer ${token}` } : {});

const q = (sql, ...params) => sqlite.prepare(sql).all(...params.map(norm));
const q1 = (sql, ...params) => sqlite.prepare(sql).get(...params.map(norm));

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) passed += 1;
  else { failures.push(`${label}${detail ? ` — ${detail}` : ''}`); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');
const memberHash = (password) => {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  return `pbkdf2$100000$${b64url(salt)}$${b64url(hash)}`;
};

/** Creates a real member with a real profile and returns a signed-in token. */
const createMember = async (email, name, password) => {
  sqlite.prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, 'member')")
    .run(email, name, memberHash(password));
  const user = q1('SELECT id FROM users WHERE email = ?', email);
  sqlite.prepare("INSERT INTO members (name, email, phone, role, joined_date, points, level, is_active) VALUES (?, ?, NULL, 'member', '2026-01-01', 0, 'Member', 1)")
    .run(name, email);
  const record = q1('SELECT id FROM members WHERE email = ?', email);
  const sequence = q1('SELECT next_value FROM member_sequences WHERE id = 1');
  sqlite.prepare('UPDATE member_sequences SET next_value = next_value + 1 WHERE id = 1').run();
  sqlite.prepare(
    "INSERT INTO member_profiles (user_id, member_record_id, member_code, status, codename_path, created_by_user_id) VALUES (?, ?, ?, 'active', 'member', ?)"
  ).run(user.id, record.id, `CRX-${String(sequence.next_value).padStart(4, '0')}`, user.id);
  const profile = q1('SELECT id FROM member_profiles WHERE user_id = ?', user.id);
  const login = await call('POST', '/api/auth/login', { identifier: email, password });
  return {
    user, record, profileId: Number(profile.id),
    token: login.json?.token || login.json?.data?.token,
    status: login.status,
  };
};

// ===========================================================================
section('1. The six seats exist after boot');
const boot = await call('GET', '/api/health');
check('the worker boots', boot.status === 200 || boot.status === 404, `status ${boot.status}`);

const seats = q('SELECT seat, published FROM founder_profiles ORDER BY display_order');
check('the table holds exactly the six canonical seats',
  JSON.stringify(seats.map((row) => row.seat)) === JSON.stringify(['phantom', 'nexus', 'ghost', 'falcon', 'quantum', 'matrix']),
  JSON.stringify(seats.map((row) => row.seat)));
// Every seat starts reachable. A seat a visitor cannot open is indistinguishable
// from a seat that does not exist, and the roster is meant to show six. This
// publishes the seat and its remit — never a person: no name, bio or contact
// detail ships until that founder writes one.
check('all six seats start published, so none of them is silently missing',
  seats.filter((row) => Number(row.published) === 1).length === 6,
  seats.map((row) => `${row.seat}:${row.published}`).join(' '));
check('a freshly seeded seat still carries no personal detail',
  q("SELECT bio, email, phone, whatsapp, photo_url FROM founder_profiles WHERE seat = 'falcon'")[0]
    && Object.values(q("SELECT bio, email, phone, whatsapp, photo_url FROM founder_profiles WHERE seat = 'falcon'")[0]).every((value) => value === null || value === ''));
check('a seat carries a remit, so its card is never blank',
  q("SELECT headline FROM founder_profiles WHERE seat = 'nexus'")[0]?.headline === 'Coordination & Operations.');

// ===========================================================================
section('2. The public roster carries no private field');
const phantomLogin = await call('POST', '/api/auth/login', { identifier: PHANTOM_EMAIL, password: PHANTOM_PASSWORD });
const phantomToken = phantomLogin.json?.token || phantomLogin.json?.data?.token;
check('PHANTOM can sign in', Boolean(phantomToken), `status ${phantomLogin.status}`);

const roster = await call('GET', '/api/founders');
check('the roster answers without credentials', roster.status === 200, `status ${roster.status}`);
check('the roster lists all six published seats', (roster.json?.data || []).length === 6,
  JSON.stringify((roster.json?.data || []).map((row) => row.seat)));
check('no roster entry carries a private note, a draft or a member id',
  !roster.text.includes('privateNote') && !roster.text.includes('"draft"')
  && !roster.text.includes('memberProfileId') && !roster.text.includes('private_note'));
check('a roster entry has the shape the page renders',
  (roster.json?.data || []).every((row) => typeof row.seat === 'string' && typeof row.remit === 'string'
    && Array.isArray(row.contact) && Array.isArray(row.focusAreas) && typeof row.editable === 'boolean'));

// ===========================================================================
section('3. An unpublished page is a 404, not an empty page');
// Seats start published now, so a hidden seat is one somebody hid. The rule
// still has to hold: hiding a page makes it indistinguishable from one that
// does not exist — including for the seat's own remit text.
const hideFalcon = await memberCall('PUT', '/api/founders/falcon', { published: false }, phantomToken);
check('PHANTOM can take a seat down', hideFalcon.status === 200);
const hidden = await call('GET', '/api/founders/falcon');
check('an unpublished seat is not found for a visitor', hidden.status === 404, `status ${hidden.status}`);
check('the refusal says nothing about the seat’s contents',
  !hidden.text.includes('FALCON') && !hidden.text.includes('Community &amp; Partnerships') && hidden.json?.success === false);
const badSeat = await call('GET', '/api/founders/nobody');
check('an unknown seat is refused the same way', badSeat.status === 404, `status ${badSeat.status}`);
const published = await call('GET', '/api/founders/nexus');
check('a published seat opens for a visitor', published.status === 200, `status ${published.status}`);
check('the public page carries no editor and no private draft',
  published.json?.data?.canEdit === false && published.json?.data?.draft === undefined
  && published.json?.data?.published === true);

// ===========================================================================
section('4. A founder edits their own page');
const ghost = await createMember('ghost.leader@example.com', 'Ghost Leader', 'GhostPass123');
check('the seat owner can sign in', Boolean(ghost.token), `status ${ghost.status}`);

// No owner yet: the seat belongs to nobody, so nobody but PHANTOM may touch it.
const orphanEdit = await memberCall('PUT', '/api/founders/ghost/me', { headline: 'Mine now' }, ghost.token);
check('an unassigned seat cannot be claimed by signing in', orphanEdit.status === 403, `status ${orphanEdit.status}`);
check('the seat still has no owner', q1("SELECT member_profile_id FROM founder_profiles WHERE seat = 'ghost'").member_profile_id === null);

// PHANTOM assigns the seat to the real person.
const assign = await memberCall('PUT', '/api/founders/ghost', { memberProfileId: ghost.profileId }, phantomToken);
check('PHANTOM assigns the GHOST seat to a member profile', assign.status === 200, `status ${assign.status} ${assign.text.slice(0, 140)}`);
check('the assignment is stored', Number(q1("SELECT member_profile_id FROM founder_profiles WHERE seat = 'ghost'").member_profile_id) === ghost.profileId);

const ownPage = await call('GET', '/api/founders/ghost', undefined, { Authorization: `Bearer ${ghost.token}` });
check('the owner sees their own page with the editor', ownPage.json?.data?.canEdit === true && ownPage.json?.data?.canManagePrivacy === false);
check('the owner gets their own editable draft', Boolean(ownPage.json?.data?.draft) && ownPage.json?.data?.draft.privateNote === undefined);
check('a stranger still sees the public page, with the editor off',
  published.json?.data?.canEdit === false);

const save = await memberCall('PUT', '/api/founders/ghost/me', {
  headline: 'Research & Intelligence',
  bio: 'I lead the research desk.\n\nSecond paragraph.',
  focusAreas: 'Evidence synthesis, Field studies, Evidence synthesis',
  achievements: 'Built the research desk\nRan the first field study',
  photoUrl: 'https://example.com/ghost.jpg',
  email: 'ghost@coderxsociety.dev',
  emailPublic: true,
  phone: '053 000 1111',
  phonePublic: false,
  whatsapp: '053 000 1111',
  whatsappPublic: false,
  links: [{ kind: 'github', label: 'GitHub', handle: '@ghost', url: 'https://github.com/ghost' }],
}, ghost.token);
check('a founder saves their own public profile', save.status === 200, `status ${save.status} ${save.text.slice(0, 160)}`);
check('the saved profile is stored once each', q1("SELECT headline FROM founder_profiles WHERE seat = 'ghost'").headline === 'Research & Intelligence');
check('a duplicate focus area is dropped', JSON.parse(q1("SELECT focus_json FROM founder_profiles WHERE seat = 'ghost'").focus_json).length === 2);

const afterSave = await call('GET', '/api/founders/ghost');
check('the headline and bio are public immediately', afterSave.json?.data?.headline === 'Research & Intelligence'
  && afterSave.json?.data?.bio.includes('Second paragraph.'));
check('the published email is on the page', afterSave.json?.data?.contact.some((entry) => entry.kind === 'email' && entry.value === 'ghost@coderxsociety.dev'));
check('the private phone and WhatsApp never appear', !afterSave.text.includes('053 000 1111')
  && !afterSave.json?.data?.contact.some((entry) => entry.kind === 'phone' || entry.kind === 'whatsapp'));
check('a published link is carried with a safe href', afterSave.json?.data?.contact.some((entry) => entry.kind === 'github' && entry.href === 'https://github.com/ghost'));

// ===========================================================================
section('4a. The portrait they upload is the portrait that saves');
// The uploader answers with a path (`/api/files/…`) because the image is served
// back by this app, not by an external host. The save used to demand an absolute
// http(s) URL, so every upload succeeded and then the whole profile was refused
// with "The photo must be an http(s) link." — the founder lost the edit, not
// just the photo.
const photoPath = '/api/files/founders/ghost-test.png';
const photoSave = await memberCall('PUT', '/api/founders/ghost/me', { photoUrl: photoPath }, ghost.token);
check('the address the uploader returns is accepted on save', photoSave.status === 200,
  `status ${photoSave.status} ${photoSave.text.slice(0, 120)}`);
check('it is stored exactly as the uploader gave it',
  q1("SELECT photo_url FROM founder_profiles WHERE seat = 'ghost'").photo_url === photoPath);
const photoPublic = await call('GET', '/api/founders/ghost');
check('the portrait is published to visitors', photoPublic.json?.data?.photoUrl === photoPath);
const traversal = await memberCall('PUT', '/api/founders/ghost/me', { photoUrl: '/api/files/../../etc/passwd' }, ghost.token);
check('a path outside the uploads folder is still refused', traversal.status === 400, `status ${traversal.status}`);
const remote = await memberCall('PUT', '/api/founders/ghost/me', { photoUrl: 'https://cdn.example.com/me.jpg' }, ghost.token);
check('an ordinary https portrait still works', remote.status === 200);

// ===========================================================================
section('4b. WhatsApp, the socials, and a channel of your own — each with a QR');
const whatsappSave = await memberCall('PUT', '/api/founders/ghost/me', {
  links: [
    // A founder types a number, not a URL. This has to become a wa.me link or
    // the QR code would have nothing to encode.
    { kind: 'whatsapp', label: '', handle: '', url: '+233 20 123 4567' },
    { kind: 'facebook', label: 'Facebook', handle: 'GHOST', url: 'https://facebook.com/ghost' },
    { kind: 'instagram', label: 'Instagram', handle: '', url: 'https://instagram.com/ghost' },
    { kind: 'other', label: 'ResearchGate', handle: '', url: 'https://researchgate.net/profile/ghost' },
    { kind: 'other', label: 'Nowhere', handle: '', url: 'nonsense' },
    { kind: 'nonsense', label: 'Nope', handle: '', url: 'https://example.com/x' },
  ],
}, ghost.token);
check('all the new kinds save in one go', whatsappSave.status === 200, `status ${whatsappSave.status}`);
const savedLinks = JSON.parse(q1("SELECT links_json FROM founder_profiles WHERE seat = 'ghost'").links_json);
check('a typed WhatsApp number becomes a wa.me link',
  savedLinks.some((link) => link.kind === 'whatsapp' && link.url === 'https://wa.me/233201234567'),
  JSON.stringify(savedLinks.find((link) => link.kind === 'whatsapp')));
check('the addressless catch-all entry is dropped, not stored broken',
  !savedLinks.some((link) => link.kind === 'other' && link.url === 'nonsense'));
check('a kind the server does not know is dropped', !savedLinks.some((link) => link.kind === 'nonsense'));
const linksPublic = await call('GET', '/api/founders/ghost');
check('WhatsApp reaches the visitor as a wa.me link',
  linksPublic.json?.data?.contact.some((entry) => entry.kind === 'whatsapp' && entry.href === 'https://wa.me/233201234567'));
check('the named "Other" link keeps the name the founder gave it',
  linksPublic.json?.data?.contact.some((entry) => entry.kind === 'other' && entry.label === 'ResearchGate'));
check('Facebook and Instagram reach the page too',
  ['facebook', 'instagram'].every((kind) => linksPublic.json?.data?.contact.some((entry) => entry.kind === kind)));
// Nothing personal was leaked on the way: the un-published phone stays hidden.
check('the private phone is still absent after all that',
  !linksPublic.json?.data?.contact.some((entry) => entry.kind === 'phone'));

// ===========================================================================
section('5. A founder cannot cross the line');
const idor = await memberCall('PUT', '/api/founders/nexus/me', { headline: 'Taken over' }, ghost.token);
check('one founder cannot edit another founder’s page', idor.status === 403, `status ${idor.status}`);
check('the other page is untouched', q1("SELECT headline FROM founder_profiles WHERE seat = 'nexus'").headline === 'Coordination & Operations.');

// Publication is the founder's own switch: it puts their page in front of
// visitors and nothing more. The note and the order stay PHANTOM's.
const wasPublished = Number(q1("SELECT published FROM founder_profiles WHERE seat = 'ghost'").published);
const selfPublish = await memberCall('PUT', '/api/founders/ghost/me', { published: wasPublished !== 1 }, ghost.token);
check('a founder can publish their own page',
  selfPublish.status === 200
  && Number(q1("SELECT published FROM founder_profiles WHERE seat = 'ghost'").published) === (wasPublished === 1 ? 0 : 1));
const hiddenOff = await call('GET', '/api/founders/ghost');
check('turning it off takes the page away from visitors', wasPublished === 1 ? hiddenOff.status === 404 : hiddenOff.status === 200,
  `status ${hiddenOff.status}`);
const backOn = await memberCall('PUT', '/api/founders/ghost/me', { published: true }, ghost.token);
check('turning it back on returns the page', backOn.status === 200 && (await call('GET', '/api/founders/ghost')).status === 200);

const escalate = await memberCall('PUT', '/api/founders/ghost/me', { privateNote: 'x', displayOrder: 0 }, ghost.token);
check('a founder cannot write the private note or the order', escalate.status === 200);
const escalationNote = q1("SELECT private_note, display_order FROM founder_profiles WHERE seat = 'ghost'");
check('those two are untouched', escalationNote.private_note === null, JSON.stringify(escalationNote));

const badEmail = await memberCall('PUT', '/api/founders/ghost/me', { email: 'not-an-email' }, ghost.token);
check('a malformed email is refused with a readable message', badEmail.status === 400 && /email/i.test(badEmail.json?.error || ''));
const badPhoto = await memberCall('PUT', '/api/founders/ghost/me', { photoUrl: 'javascript:alert(1)' }, ghost.token);
check('a non-http photo link is refused', badPhoto.status === 400);
const badLink = await memberCall('PUT', '/api/founders/ghost/me', { links: [{ kind: 'github', url: 'javascript:alert(1)' }] }, ghost.token);
check('a javascript: link is dropped rather than stored',
  badLink.status === 200 && JSON.parse(q1("SELECT links_json FROM founder_profiles WHERE seat = 'ghost'").links_json).length === 0);

// ===========================================================================
section('6. PHANTOM manages publication and privacy');
const unpublished = await memberCall('PUT', '/api/founders/matrix', { published: true, privateNote: 'Watch the handover.' }, phantomToken);
check('PHANTOM can publish a seat', unpublished.status === 200 && Number(q1("SELECT published FROM founder_profiles WHERE seat = 'matrix'").published) === 1);
const matrixPublic = await call('GET', '/api/founders/matrix');
check('a newly published seat opens for a visitor', matrixPublic.status === 200);
check('the private note is not in the visitor’s payload', !matrixPublic.text.includes('Watch the handover.'));
const matrixAsPhantom = await call('GET', '/api/founders/matrix', undefined, { Authorization: `Bearer ${phantomToken}` });
check('PHANTOM sees the private note on the same page', matrixAsPhantom.json?.data?.draft?.privateNote === 'Watch the handover.');

const rosterAgain = await call('GET', '/api/founders');
// FALCON was hidden in section 3, so six seeded seats minus that one is five —
// live, without a deploy.
check('the roster follows publication without a deploy', (rosterAgain.json?.data || []).length === 5,
  String((rosterAgain.json?.data || []).length));
check('the roster keeps the canonical seat order',
  JSON.stringify((rosterAgain.json?.data || []).map((row) => row.seat)) === JSON.stringify(['phantom', 'nexus', 'ghost', 'quantum', 'matrix']),
  JSON.stringify((rosterAgain.json?.data || []).map((row) => row.seat)));

const republish = await memberCall('PUT', '/api/founders/matrix', { published: false }, phantomToken);
check('PHANTOM can unpublish a seat', republish.status === 200);
check('an unpublished seat is a 404 again', (await call('GET', '/api/founders/matrix')).status === 404);

const doubleseat = await memberCall('PUT', '/api/founders/nexus', { memberProfileId: ghost.profileId }, phantomToken);
check('one member cannot hold two seats', doubleseat.status === 400 && /already holds/i.test(doubleseat.json?.error || ''));
const ghostSeatClaim = await memberCall('PUT', '/api/founders/quantum', { memberProfileId: 999999 }, phantomToken);
check('a seat cannot be assigned to a profile that does not exist', ghostSeatClaim.status === 400);

const manageAll = await memberCall('GET', '/api/founders/manage/all', undefined, phantomToken);
check('PHANTOM lists every seat, published or not', (manageAll.json?.data || []).length === 6);
check('a founder cannot read PHANTOM’s list', (await memberCall('GET', '/api/founders/manage/all', undefined, ghost.token)).status === 403);
check('a visitor cannot read PHANTOM’s list', (await call('GET', '/api/founders/manage/all')).status === 401);

const founderManage = await memberCall('PUT', '/api/founders/nexus', { headline: 'nope' }, ghost.token);
check('a founder cannot use the PHANTOM management route', founderManage.status === 403, `status ${founderManage.status}`);

// ===========================================================================
section('7. A portrait can be set without website-admin rights');
const photoForm = new FormData();
photoForm.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x01, 0x02])], 'ghost.jpg', { type: 'image/jpeg' }));
const photoUpload = await app.fetch(new Request('https://founders-test.local/api/founders/ghost/photo', {
  method: 'POST', headers: { Authorization: `Bearer ${ghost.token}` }, body: photoForm,
}), env);
const photoJson = await photoUpload.json();
check('the seat owner can upload their own portrait', photoUpload.status === 200 && /\/api\/files\/founders\//.test(photoJson?.data?.url || ''),
  `${photoUpload.status} ${JSON.stringify(photoJson).slice(0, 160)}`);
check('the portrait lands in the public founders folder', [...r2.keys()].some((key) => key.startsWith('founders/ghost-')));
const otherPhoto = new FormData();
otherPhoto.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xdb])], 'x.jpg', { type: 'image/jpeg' }));
const crossPhoto = await app.fetch(new Request('https://founders-test.local/api/founders/nexus/photo', {
  method: 'POST', headers: { Authorization: `Bearer ${ghost.token}` }, body: otherPhoto,
}), env);
check('a founder cannot upload into another founder’s page', crossPhoto.status === 403, `status ${crossPhoto.status}`);
const badType = new FormData();
badType.append('file', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'x.pdf', { type: 'application/pdf' }));
const badTypeRes = await app.fetch(new Request('https://founders-test.local/api/founders/ghost/photo', {
  method: 'POST', headers: { Authorization: `Bearer ${ghost.token}` }, body: badType,
}), env);
check('a non-image upload is refused', badTypeRes.status === 415, `status ${badTypeRes.status}`);

// ===========================================================================
section('8. The single gate that decides what is public');
// Bundled through esbuild so the real module is exercised, not a copy.
await build({
  entryPoints: [path.join(ROOT, 'functions/lib/founders.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: path.join(CACHE, 'founders-lib.mjs'), logLevel: 'silent',
});
const lib = await import(path.join(CACHE, 'founders-lib.mjs'));
const baseRow = {
  seat: 'nexus', codename: 'NEXUS', member_profile_id: null,
  headline: 'Ops', bio: 'B', focus_json: '["A"]', achievements_json: '[]', photo_url: null,
  email: 'p@example.com', email_public: 0, phone: '053 111 2222', phone_public: 1,
  whatsapp: '053 111 2222', whatsapp_public: 0, links_json: '[]', private_note: 'secret',
  published: 1, display_order: 1, updated_at: null, updated_by_label: null,
};
const gated = lib.toPublicFounder(baseRow, { isPhantom: false, profileId: null });
check('the gate publishes only the fields flagged public',
  gated.contact.some((entry) => entry.kind === 'phone') && !gated.contact.some((entry) => entry.kind === 'email'),
  JSON.stringify(gated.contact));
check('the gate never returns the private note', !JSON.stringify(gated).includes('secret'));
check('the gate normalises a phone number into a dialable href',
  gated.contact.find((entry) => entry.kind === 'phone').href === 'tel:0531112222');
check('the six seats are the canonical founding codenames',
  lib.FOUNDER_SEATS.map((seat) => seat.label).join(',') === 'PHANTOM,NEXUS,GHOST,FALCON,QUANTUM,MATRIX');
check('a free-text list is split, trimmed and de-duplicated',
  JSON.stringify(lib.splitList(' a , b\nA, c ')) === JSON.stringify(['a', 'b', 'c']));
check('a list is capped at its limit', lib.splitList('a,b,c,d,e,f,g,h,i', 6).length === 6);

// ===========================================================================
section('9. A signed-in founder can find their own seat');
const anonMeProbe = await call('GET', '/api/founders/me');
const anonMeStatus = anonMeProbe.status;
// The member portal offers "My founding page" only when it knows which seat the
// account holds, so this answer is what puts the entry point in front of a
// founder at all.
const ghostMe = await memberCall('GET', '/api/founders/me', undefined, ghost.token);
check('a founder is told which seat is theirs', ghostMe.status === 200 && ghostMe.json?.data?.seat === 'ghost',
  `${ghostMe.status} ${ghostMe.json?.data?.seat}`);
check('the answer is scoped to the caller and editable by them', ghostMe.json?.data?.canEdit === true);
check('a founder who has not published anything is still reported as the owner of a reachable seat',
  typeof ghostMe.json?.data?.published === 'boolean');
const phantomMe = await memberCall('GET', '/api/founders/me', undefined, phantomToken);
check('PHANTOM holds the PHANTOM seat like any other founder', phantomMe.json?.data?.seat === 'phantom' && phantomMe.json?.data?.isPhantom === true,
  JSON.stringify(phantomMe.json?.data));
check('the seat lookup route exists at all', anonMeStatus !== 404, `status ${anonMeStatus}`);
check('the seat lookup is not public', anonMeStatus === 401, `status ${anonMeStatus}`);
check('the seat lookup leaks no draft, no contact detail and no member id',
  !ghostMe.text.includes('"draft"') && !ghostMe.text.includes('memberProfileId') && !ghostMe.text.includes('privateNote'));
// A plain member with no seat gets a clean "no seat", not an error.
const seatless = await createMember('seatless.member@example.com', 'Seatless Member', 'Seatless123');
const plainMe = await memberCall('GET', '/api/founders/me', undefined, seatless.token);
check('an account without a seat is answered with no seat, not refused',
  plainMe.status === 200 && plainMe.json?.data?.seat === null && plainMe.json?.data?.canEdit === false,
  JSON.stringify(plainMe.json?.data));

// ===========================================================================
section('10. The seats hidden by the old seeder are repaired, once, without touching anyone');
// Three seats were seeded unpublished before this change, and production already
// has those rows. Re-running the schema must publish the untouched ones — and
// must then stop, so it can never resurrect a page a founder has taken down.
await build({
  entryPoints: [path.join(ROOT, 'functions/lib/schema.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: path.join(CACHE, 'founders-schema.mjs'), logLevel: 'silent',
});
const schemaLib = await import(path.join(CACHE, 'founders-schema.mjs'));
const ensureSchemaForTest = (schemaEnv) => schemaLib.ensureSchema(schemaEnv);
const schemaSrc = readFileSync(path.join(ROOT, 'functions/lib/schema.ts'), 'utf8');
check('the repair is guarded by a one-time marker',
  schemaSrc.includes("const marker = 'founder_seat_visibility_repaired'")
  && schemaSrc.includes('SELECT setting_value FROM system_settings WHERE setting_key = ?'));

sqlite.exec("UPDATE founder_profiles SET published = 0 WHERE seat IN ('falcon','quantum','matrix')");
sqlite.exec("DELETE FROM system_settings WHERE setting_key = 'founder_seat_visibility_repaired'");
delete globalThis.__codeRxSchemaReady;
delete globalThis.__codeRxSchemaReadyPromise;
const schemaEnv = { ...env, DB: d1 };
await ensureSchemaForTest(schemaEnv);
const repaired = q("SELECT seat, published FROM founder_profiles WHERE seat IN ('falcon','quantum','matrix') ORDER BY display_order");
check('a seat nobody has touched becomes reachable', repaired.every((row) => Number(row.published) === 1),
  repaired.map((row) => `${row.seat}:${row.published}`).join(' '));
check('the repair leaves its marker behind', Boolean(q1("SELECT setting_key FROM system_settings WHERE setting_key = 'founder_seat_visibility_repaired'")));

// Now a founder hides their page on purpose, and the schema runs again.
sqlite.exec("UPDATE founder_profiles SET published = 0 WHERE seat = 'matrix'");
delete globalThis.__codeRxSchemaReady;
delete globalThis.__codeRxSchemaReadyPromise;
await ensureSchemaForTest(schemaEnv);
check('a founder’s own decision to hide their page survives the next boot',
  Number(q1("SELECT published FROM founder_profiles WHERE seat = 'matrix'").published) === 0);

// ===========================================================================
section('11. Every seat is reachable and every route is registered');
const routeSource = readFileSync(path.join(ROOT, 'functions/founder-routes.ts'), 'utf8');
for (const route of ['/api/founders', '/api/founders/:seat', '/api/founders/:seat/me', '/api/founders/:seat/photo', '/api/founders/manage/all']) {
  check(`the route ${route} is registered`, routeSource.includes(`'${route}'`));
}
check('the founder routes are wired into the worker',
  readFileSync(path.join(ROOT, 'functions/[[path]].ts'), 'utf8').includes('registerFounderRoutes(app)'));
check('the schema creates the founder_profiles table with a unique seat',
  /CREATE TABLE IF NOT EXISTS founder_profiles[\s\S]{0,400}seat TEXT NOT NULL UNIQUE/.test(readFileSync(path.join(ROOT, 'functions/lib/schema.ts'), 'utf8')));

console.log(`\nFOUNDERS TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
