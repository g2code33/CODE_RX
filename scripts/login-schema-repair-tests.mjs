/**
 * CODE Rx — a half-migrated database must never be able to lock people out.
 *
 * The failure this pins, in order:
 *
 *   1. A live database refuses one additive `ALTER TABLE … ADD COLUMN` — a
 *      busy table, a locked database, a statement that is fine on a fresh
 *      database and not on an old one.
 *   2. `runSafeMigrations` reported it and skipped it (correct: one refused
 *      ALTER must not take the whole API down).
 *   3. `ensureSchema` then wrote the schema-version stamp anyway. The stamp means
 *      "this database is current", and every later boot skips the migration it
 *      just failed — so the column is missing FOREVER, across any number of
 *      deploys.
 *   4. `POST /api/auth/login` reads `members.phone_login_key` in its own JOIN.
 *      Every page that only reads still renders perfectly; nobody can sign in.
 *
 * That is a total lockout with a healthy-looking site, so it gets a real test
 * rather than a comment. The checks below run the actual `ensureSchema` and
 * `ensureLoginSchema` from `functions/lib/schema.ts` against a real SQLite
 * database, with the ALTER refused the way a live D1 refuses one.
 *
 * Usage: node scripts/login-schema-repair-tests.mjs
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) passed += 1;
  else { failures.push(`${label}${detail ? ` — ${detail}` : ''}`); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

// ---------- the real schema module, bundled the way the deploy bundles it ----
const work = mkdtempSync(path.join(tmpdir(), 'code-rx-login-schema-'));
const bundle = path.join(work, 'schema.mjs');
execFileSync(path.join(ROOT, 'node_modules/.bin/esbuild'), [
  path.join(ROOT, 'functions/lib/schema.ts'),
  '--bundle', '--format=esm', '--platform=node', `--outfile=${bundle}`, '--external:node:*',
], { stdio: 'pipe' });
const schema = await import(pathToFileURL(bundle).href);

/** The sign-in JOIN from `POST /api/auth/login`, character for character. */
const LOGIN_JOIN = `SELECT DISTINCT u.id, u.email, u.password_hash, u.role
   FROM users u
   LEFT JOIN member_profiles mp ON mp.user_id = u.id
   LEFT JOIN members m ON m.id = mp.member_record_id
   LEFT JOIN codenames code ON code.claimed_by_member_profile_id = mp.id AND code.status = 'claimed'
   WHERE u.email = ? OR m.phone_login_key = ? OR code.normalized_name = ?
   LIMIT 3`;

/** The actor lookup that runs immediately after a correct password. */
const ACTOR_LOOKUP = `SELECT u.id, mp.codename_path
   FROM users u LEFT JOIN member_profiles mp ON mp.user_id = u.id WHERE u.id = ?`;

/**
 * A D1 stand-in over a real SQLite file.
 *
 * `refuse` names columns whose ADD COLUMN is rejected — as a live database
 * rejects one — both through `batch()` (which is a transaction, so the whole
 * batch fails) and through an individual `run()`.
 */
const makeDb = (file, { refuse = [] } = {}) => {
  const handle = new DatabaseSync(file);
  const refused = (sql) => refuse.some((column) => new RegExp(`ALTER TABLE \\w+ ADD COLUMN ${column}\\b`).test(sql));
  const statement = (sql) => {
    const self = {
      sql,
      args: [],
      bind(...args) { self.args = args; return self; },
      async run() {
        if (refused(sql)) throw new Error(`D1_ERROR: refused ${sql.slice(0, 60)}`);
        try {
          handle.prepare(sql).run(...self.args);
          return { success: true };
        } catch (error) {
          // The schema module only needs to know it did not throw; a statement
          // this stand-in cannot model (a pragma form, a no-op) must not turn
          // into a false failure.
          if (/^(CREATE|ALTER|INSERT|UPDATE|DELETE)/i.test(sql.trim())) {
            if (/IF NOT EXISTS|OR IGNORE|OR REPLACE/i.test(sql)) return { success: true };
            throw error;
          }
          return { success: true };
        }
      },
      async first() {
        try { return handle.prepare(sql).get(...self.args) ?? null; } catch { return null; }
      },
      async all() {
        try { return { results: handle.prepare(sql).all(...self.args) }; } catch { return { results: [] }; }
      },
    };
    return self;
  };
  return {
    prepare: statement,
    async batch(statements) {
      for (const item of statements) {
        if (refused(item.sql)) throw new Error('D1_ERROR: a statement in this batch was rejected');
      }
      for (const item of statements) {
        try { handle.prepare(item.sql).run(...item.args); } catch { /* the schema module reports these */ }
      }
      return statements.map(() => ({ results: [], success: true }));
    },
    /** Test-only handle on the same file, for assertions. */
    probe: handle,
  };
};

const columns = (handle, table) => handle.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
const stamp = (handle) => handle.prepare("SELECT setting_value FROM system_settings WHERE setting_key = 'vault_schema_version'").get()?.setting_value;

/**
 * A real database, built by the real boot.
 *
 * The fixture is not a hand-written subset of the schema: it is whatever
 * `ensureSchema` produces, because the failure under test lives in that boot.
 * Afterwards the sign-in column is removed and, where the scenario needs it,
 * the version stamp is set to what a live database carried before the column
 * existed — so the next boot has genuine work to do.
 */
const fullDatabase = async (file, { dropLoginColumn = false, version = null } = {}) => {
  delete globalThis.__codeRxSchemaReady;
  delete globalThis.__codeRxSchemaReadyPromise;
  await schema.ensureSchema({ DB: makeDb(file), JWT_SECRET: 'test' });
  const handle = new DatabaseSync(file);
  if (!handle.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get()) {
    throw new Error('the schema boot did not create the users table');
  }
  if (!handle.prepare('PRAGMA table_info(members)').all().some((row) => row.name === 'phone_login_key')) {
    throw new Error('the schema boot did not add members.phone_login_key');
  }
  handle.exec('DROP INDEX IF EXISTS idx_members_phone_login_key');
  if (dropLoginColumn) handle.exec('ALTER TABLE members DROP COLUMN phone_login_key');
  handle.prepare("UPDATE system_settings SET setting_value = ? WHERE setting_key = 'vault_schema_version'").run(version || '2026-01-01-code-rx-old');
  // One known account, so the JOIN has something to match without a password.
  handle.prepare("INSERT OR IGNORE INTO users (id, email, name, role, password_hash) VALUES (1, 'coderxsociety@gmail.com', 'PHANTOM', 'admin', 'pbkdf2$100000$abc$def')").run();
  handle.close();
};

const loginWorks = (handle) => {
  try {
    handle.prepare(LOGIN_JOIN).all('coderxsociety@gmail.com', '233000000000', 'phantom');
    handle.prepare(ACTOR_LOOKUP).all(1);
    return true;
  } catch { return false; }
};

// ===========================================================================
section('1. A missing sign-in column really does break sign-in — and only sign-in');
{
  const file = path.join(work, 'missing.sqlite');
  await fullDatabase(file, { dropLoginColumn: true });
  const handle = new DatabaseSync(file);
  check('every other read still answers', handle.prepare('SELECT email FROM users WHERE id = 1').get()?.email === 'coderxsociety@gmail.com');
  check('the login JOIN fails with "no such column"', !loginWorks(handle), 'login unexpectedly worked');
  handle.close();
}

// ===========================================================================
section('2. A refused ALTER is never stamped as "database is current"');
{
  const file = path.join(work, 'refused.sqlite');
  await fullDatabase(file, { dropLoginColumn: true });
  delete globalThis.__codeRxSchemaReady;
  delete globalThis.__codeRxSchemaReadyPromise;
  await schema.ensureSchema({ DB: makeDb(file, { refuse: ['phone_login_key'] }), JWT_SECRET: 'test' });

  const handle = new DatabaseSync(file);
  const stillMissing = !columns(handle, 'members').includes('phone_login_key');
  const stamped = String(stamp(handle) || '');
  check('the refused column is still missing (the database is genuinely not current)', stillMissing);
  check('the old version stamp is left in place so the next boot retries',
    !(stillMissing && stamped.includes('code-rx29')), `stamped "${stamped}" over a missing column`);
  handle.close();
}

// ===========================================================================
section('3. The next boot repairs what the refused one could not apply');
{
  const file = path.join(work, 'retry.sqlite');
  await fullDatabase(file, { dropLoginColumn: true });
  delete globalThis.__codeRxSchemaReady;
  delete globalThis.__codeRxSchemaReadyPromise;
  await schema.ensureSchema({ DB: makeDb(file, { refuse: ['phone_login_key'] }), JWT_SECRET: 'test' });

  // A later boot, on a database that no longer refuses anything.
  delete globalThis.__codeRxSchemaReady;
  delete globalThis.__codeRxSchemaReadyPromise;
  await schema.ensureSchema({ DB: makeDb(file), JWT_SECRET: 'test' });
  const handle = new DatabaseSync(file);
  check('the column is applied on the retry', columns(handle, 'members').includes('phone_login_key'));
  check('sign-in works again', loginWorks(handle));
  handle.close();
}

// ===========================================================================
section('4. A database already frozen by the shipped bug repairs itself on sign-in');
// This is the production state to assume: the version stamp is CURRENT, so no
// migration will ever run again, and the column is missing.
{
  const file = path.join(work, 'frozen.sqlite');
  await fullDatabase(file, { dropLoginColumn: true, version: '2026-11-05-code-rx29-phantom-attention' });
  const handle = new DatabaseSync(file);
  check('the frozen database is stamped as current and refuses sign-in', !loginWorks(handle));
  handle.close();

  const repair = await schema.ensureLoginSchema(makeDb(file));
  check('ensureLoginSchema reports the column it repaired', repair.repaired.includes('members.phone_login_key'), JSON.stringify(repair));
  check('and nothing was left unrepaired', repair.missing.length === 0, JSON.stringify(repair));
  const after = new DatabaseSync(file);
  check('sign-in works on the frozen database afterwards', loginWorks(after));
  const second = await schema.ensureLoginSchema(makeDb(file));
  check('a healthy database pays nothing for the check', second.repaired.length === 0 && second.missing.length === 0, JSON.stringify(second));
  after.close();
}

// ===========================================================================
section('5. The repair is wired into the route that needs it');
const entry = (await import('node:fs')).readFileSync(path.join(ROOT, 'functions/[[path]].ts'), 'utf8');
check('the login handler imports the repair', /import \{[^}]*ensureLoginSchema[^}]*\} from '\.\/lib\/schema'/.test(entry));
check('it runs only for a missing-column failure, not for every login error',
  /no such column/i.test(entry) && /ensureLoginSchema\(c\.env\.DB\)/.test(entry));
check('a login failure logs its own message instead of an opaque error object',
  /login error: \$\{String\(e\?\.message \|\| e\)\}/.test(entry));
const lib = (await import('node:fs')).readFileSync(path.join(ROOT, 'functions/lib/schema.ts'), 'utf8');
check('the stamp is only written when no additive column is still missing',
  /if \(stillMissing\.length\) \{/.test(lib) && /schema NOT stamped/.test(lib));
check('the repair covers both columns the sign-in path reads',
  /phone_login_key/.test(lib) && /LOGIN_CRITICAL_COLUMNS/.test(lib) && /codename_path/.test(lib));

rmSync(work, { recursive: true, force: true });
console.log(`\nLOGIN SCHEMA REPAIR TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
