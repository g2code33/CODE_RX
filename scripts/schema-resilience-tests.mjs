/**
 * CODE Rx — the boot path may not take the whole API down.
 *
 * Production answered every `/api/*` route with 500 and the message
 * "Code Rx is temporarily preparing your secure workspace", on `#home` and on
 * `#founders/phantom` alike. That message is the schema middleware's, so the
 * failure was in `ensureSchema` — the step that runs before every API request.
 *
 * `ensureSchema` applied its ~137 statements as one D1 batch. A batch is a
 * transaction: one statement the live database refuses fails all of them, the
 * error propagates out of the middleware, and nothing works until a cold start
 * happens to succeed. One statement, total outage.
 *
 * These checks pin the fix, using a stand-in D1 whose batch is refused exactly
 * the way a live database refuses one. The important case is the second: the
 * batch fails, every individual statement is fine, and the boot must survive.
 *
 * Usage: node scripts/schema-resilience-tests.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) passed += 1;
  else { failures.push(`${label}${detail ? ` — ${detail}` : ''}`); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

// The module is TypeScript that imports without extensions (the worker build
// resolves it), so it is bundled the same way the deploy does before it can be
// loaded by node.
const work = mkdtempSync(path.join(tmpdir(), 'code-rx-schema-'));
const bundle = path.join(work, 'schema.mjs');
try {
  execFileSync(path.join(ROOT, 'node_modules/.bin/esbuild'), [
    path.join(ROOT, 'functions/lib/schema.ts'),
    '--bundle', '--format=esm', '--platform=node', `--outfile=${bundle}`, '--external:node:*',
  ], { stdio: 'pipe' });
} catch (error) {
  console.log('  FAIL the schema module could not be bundled');
  console.log(String(error?.stderr || error).slice(0, 800));
  process.exit(1);
}

/**
 * A stand-in D1.
 *   batchFails        — `db.batch()` rejects, as a refused transaction does.
 *   statementFails    — individual CREATEs are refused too.
 * `batch` answers with one result object per statement, which is what the real
 * binding does and what the code indexes into.
 */
const makeDb = ({ batchFails = false, statementFails = false } = {}) => ({
  prepare(sql) {
    return {
      sql,
      bind() { return this; },
      async run() {
        if (statementFails && /^(CREATE TABLE|CREATE INDEX)/i.test(sql)) throw new Error('refused');
        return { success: true };
      },
      async first() { return null; },
      async all() { return { results: [] }; },
    };
  },
  async batch(statements) {
    if (batchFails) { const error = new Error('D1_ERROR: a statement in this batch was rejected'); error.stack = 'batch'; throw error; }
    return statements.map(() => ({ results: [], success: true }));
  },
});

const schema = await import(pathToFileURL(bundle).href);
const runBoot = async (options) => {
  // The isolate cache would otherwise answer for a previous case.
  delete globalThis.__codeRxSchemaReady;
  delete globalThis.__codeRxSchemaReadyPromise;
  try {
    await schema.ensureSchema({ DB: makeDb(options), JWT_SECRET: 'test' });
    return { ok: true, message: '' };
  } catch (error) {
    return { ok: false, message: String(error?.message || error).slice(0, 120) };
  }
};

section('1. A healthy database still boots');
{
  const result = await runBoot({});
  check('the schema is applied without complaint', result.ok, result.message);
}

section('2. A refused transaction does not take the API down');
// This is the production failure, reproduced.
{
  const result = await runBoot({ batchFails: true });
  check('the boot survives a refused batch', result.ok, result.message);
  check('and it does not surface the batch error to routes', !/batch was rejected/.test(result.message), result.message);
}

section('3. Even a database that refuses everything cannot strand the site');
{
  const result = await runBoot({ batchFails: true, statementFails: true });
  check('the boot still resolves, so reads can still be attempted', result.ok, result.message);
}

section('4. The middleware no longer answers 500 for a schema failure');
const entry = readFileSync(path.join(ROOT, 'functions/[[path]].ts'), 'utf8');
check('a missing D1 binding is still a hard stop', /if \(!d1BindingPresent\) \{/.test(entry));
check('any other schema failure is reported and the request is allowed through',
  /ensureSchema failed \(continuing — routes handle their own data\)/.test(entry)
  && /await next\(\);\n\}\);/.test(entry));
check('the site-wide "preparing your workspace" message is gone',
  !/temporarily preparing your secure workspace/.test(entry));

section('5. The schema path itself is built to survive one bad statement');
const lib = readFileSync(path.join(ROOT, 'functions/lib/schema.ts'), 'utf8');
check('one runner owns the batch-then-individually behaviour',
  /const runSchemaStatements = async \(/.test(lib));
check('it retries statement by statement after a refused batch',
  /await runBatchInChunks\(db, statements\);\s*\n\s*return \[\];/.test(lib)
  && /refused\.push\(/.test(lib));
check('the main schema batch goes through it', /runSchemaStatements\(db, schemaStatements\.map/.test(lib));
check('the indexes do too', /runSchemaStatements\(db, indexStatements\.map/.test(lib));
check('so do the additive migrations', /runSchemaStatements\(db, missing\.map\(\(migration\) => db\.prepare\(migration\.sql\)\)/.test(lib));
check('the table inspection asks each table separately, not as one batch',
  /PRAGMA table_info\(\$\{table\}\)`\)\.all/.test(lib)
  && !/db\.batch\(tables\.map/.test(lib));
check('no seeding step can throw out of the boot',
  (lib.match(/await db\.batch\(\[/g) || []).length === 0,
  `${(lib.match(/await db\.batch\(\[/g) || []).length} direct batch call(s) left`);

rmSync(work, { recursive: true, force: true });
console.log(`\nSCHEMA RESILIENCE TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
