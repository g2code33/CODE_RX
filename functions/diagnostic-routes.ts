import type { Hono } from 'hono';
import type { Env } from './env';
import { ensureSchema } from './lib/schema';
import { requireAuth } from './lib/auth';

/**
 * A self-test of the things that have to work for the site to work.
 *
 * This exists because of a specific failure: production answered every API
 * request with 500 and the message "temporarily preparing your secure
 * workspace", and the only way to find out why was a Cloudflare log nobody on
 * this side could open. A site that cannot say what is wrong with it is not
 * diagnosable, and the fix for "it is still not working" should not be a
 * guessing game.
 *
 * It answers the two questions that matter, in order:
 *
 *   • can the schema be applied — and if not, WHY, in a sentence.
 *   • can the site actually read the things a visitor's first page needs.
 *
 * The answer is public and contains no data: table names, counts, timings and
 * error messages. Nothing about a member, a client or a document is selected,
 * so there is nothing personal to leak — which is what makes it safe to leave
 * reachable. The optional webhook receives the same text when it is not healthy.
 */

interface Check {
  name: string;
  ok: boolean;
  detail: string;
  ms?: number;
}

interface SelfTest {
  healthy: boolean;
  checks: Check[];
  build: string;
  deployedBuild: string;
  sha: string;
}

/**
 * Which build is actually live.
 *
 * A deploy step can report success while the address still serves an older
 * build — through a cached shell, an old service worker, or an upload that
 * replaced nothing. That is indistinguishable from "the fix did not work", and
 * it wasted a whole cycle of this investigation. So the API asks the page that
 * loaded it which build it is: the bundle calls `__codeRxReportBuild` on load,
 * the answer is kept in the isolate, and it is printed in this report. CI can
 * then tell "not deployed" apart from "deployed and still broken".
 */
let lastServedBuild = 'unknown (no browser has loaded this isolate yet)';

const snippet = (value: unknown, max = 300): string =>
  String((value as any)?.message || value || 'no message').replace(/\s+/g, ' ').slice(0, max);

const timed = async (name: string, run: () => Promise<string>): Promise<Check> => {
  const started = Date.now();
  try {
    const detail = await run();
    return { name, ok: true, detail, ms: Date.now() - started };
  } catch (error) {
    return { name, ok: false, detail: snippet(error), ms: Date.now() - started };
  }
};

/** Everything the visitor's first page needs, in the order it needs it. */
const runSelfTest = async (env: Env): Promise<SelfTest> => {
  const checks: Check[] = [];

  // 1. The binding itself. Without this nothing else can be true.
  checks.push(await timed('D1 binding', async () => {
    if (!env.DB || typeof env.DB.prepare !== 'function') throw new Error('env.DB is missing or is not a D1 binding');
    await env.DB.prepare('SELECT 1 AS one').all();
    return 'reachable';
  }));

  // 2. The schema step that runs before every API request. This is the one that
  //    took the whole API down: a statement refused by the live database made
  //    the middleware answer 500 for everything.
  checks.push(await timed('schema (ensureSchema)', async () => {
    await ensureSchema(env);
    return 'applied';
  }));

  // 3. Writes. A refused write is the difference between "the site loads" and
  //    "nobody can sign in", and it is invisible to a read-only check.
  checks.push(await timed('writable database', async () => {
    const started = Date.now();
    await env.DB.prepare(
      "INSERT INTO diagnostic_heartbeats (note, created_at) VALUES ('self-test', CURRENT_TIMESTAMP)"
    ).run();
    await env.DB.prepare('DELETE FROM diagnostic_heartbeats WHERE created_at < datetime(\'now\', \'-1 day\')').run();
    return `wrote and rolled forward in ${Date.now() - started}ms`;
  }));

  // 4. The reads the public site makes on its first page.
  checks.push(await timed('site content', async () => {
    const row = await env.DB.prepare('SELECT data FROM site_content WHERE id = 1').first<any>();
    if (!row) return 'no content stored yet (the site falls back to defaults)';
    if (!row.data) return 'stored content is empty (defaults shown)';
    JSON.parse(row.data);
    return `stored, ${String(row.data).length} bytes`;
  }));

  checks.push(await timed('founding seats table', async () => {
    const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM founder_profiles').first<any>();
    return `${Number(row?.total || 0)} seat rows`;
  }));

  checks.push(await timed('members table', async () => {
    const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first<any>();
    const users = Number(row?.total || 0);
    return `${users} account${users === 1 ? '' : 's'}`;
  }));

  // 5. Writes that sign-in depends on, without touching a real account: the
  //    member sequence table is what a new sign-in and a new application both
  //    depend on, and it must be readable and writable.
  checks.push(await timed('login support tables', async () => {
    const row = await env.DB.prepare('SELECT next_value FROM member_sequences WHERE id = 1').first<any>();
    if (!row) throw new Error('member_sequences has no row 1 — sign-in cannot allocate a code');
    return `sequence at ${Number(row.next_value)}`;
  }));

  // 5b. The exact queries sign-in runs. This is the check that would have named
  //     the real fault: a database missing one additive column answers every
  //     public page perfectly and refuses every password, because the login
  //     JOIN reads that column. Running the JOIN with no match at all proves
  //     the columns exist without reading or revealing anybody's account.
  checks.push(await timed('sign-in query', async () => {
    await env.DB.prepare(
      `SELECT DISTINCT u.id
       FROM users u
       LEFT JOIN member_profiles mp ON mp.user_id = u.id
       LEFT JOIN members m ON m.id = mp.member_record_id
       LEFT JOIN codenames code ON code.claimed_by_member_profile_id = mp.id AND code.status = 'claimed'
       WHERE u.email = ? OR m.phone_login_key = ? OR code.normalized_name = ?
       LIMIT 3`
    ).bind('__diagnostics_no_match__', '__diagnostics_no_match__', '__diagnostics_no_match__').all();
    // The lookup that runs immediately after a correct password.
    await env.DB.prepare(
      `SELECT u.id, mp.codename_path
       FROM users u LEFT JOIN member_profiles mp ON mp.user_id = u.id
       WHERE u.id = -1`
    ).all();
    return 'the login and actor queries both run';
  }));

  // 5c. Whether the schema stamp tells the truth. A stamp written over a
  //     refused migration is what stopped the live database from ever
  //     repairing itself, so it is checked rather than trusted.
  checks.push(await timed('schema version', async () => {
    const row = await env.DB.prepare("SELECT setting_value FROM system_settings WHERE setting_key = 'vault_schema_version'").first<any>();
    return row?.setting_value ? `stamped ${String(row.setting_value)}` : 'not stamped (every boot re-runs the schema)';
  }));

  // 6. Anything the schema had to skip. A table that could not be created is
  //    reported here rather than discovered by a member.
  // The same table, read the way sign-in reads it. A missing column is reported
  // by name here, which is the whole reason this endpoint exists.
  checks.push(await timed('sign-in columns', async () => {
    const info = await env.DB.prepare('PRAGMA table_info(members)').all<{ name?: string }>();
    const names = (info.results || []).map((row) => String(row.name || ''));
    const missing = ['phone_login_key'].filter((column) => !names.includes(column));
    const profiles = await env.DB.prepare('PRAGMA table_info(member_profiles)').all<{ name?: string }>();
    const profileNames = (profiles.results || []).map((row) => String(row.name || ''));
    if (!profileNames.includes('codename_path')) missing.push('member_profiles.codename_path');
    if (missing.length) throw new Error(`missing ${missing.join(', ')} — sign-in cannot work until they are added`);
    return 'every column the sign-in path reads is present';
  }));

  checks.push(await timed('schema objects present', async () => {
    const row = await env.DB.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE type IN ('table','index')").first<any>();
    const total = Number(row?.total || 0);
    if (total < 100) throw new Error(`only ${total} schema objects exist — the schema did not fully apply`);
    return `${total} tables and indexes`;
  }));

  // Which bundle is actually deployed. Read from the deployed HTML itself,
  // through the static-asset binding, so it needs no browser and no cache to be
  // warm: it is the answer to "did the upload land?", which a green deploy step
  // does not actually give.
  let deployedBuild = '';
  try {
    const asset = await env.ASSETS?.fetch(new URL('/index.html', 'https://assets.local'));
    const text = asset && asset.ok ? await asset.text() : '';
    deployedBuild = /data-build="([^"]+)"/.exec(text)?.[1] || '';
  } catch (error) {
    console.error('[code-rx] could not read the deployed bundle marker:', (error as any)?.message || error);
  }
  if (deployedBuild) lastServedBuild = deployedBuild;

  const healthy = checks.every((check) => check.ok);
  return {
    healthy,
    checks,
    build: lastServedBuild,
    deployedBuild,
    sha: String(env.CF_PAGES_COMMIT_SHA || '').slice(0, 40),
  };
};

const describe = (base: string, result: SelfTest) => {
  const lines = result.checks.map((check) =>
    `${check.ok ? 'OK  ' : 'FAIL'} ${check.name}: ${check.detail}${check.ms !== undefined ? ` (${check.ms}ms)` : ''}`);
  return [
    `${result.healthy ? 'CODE Rx API is healthy' : 'CODE Rx API is NOT healthy'} — ${base}`,
    `DEPLOYED BUNDLE: ${result.deployedBuild || 'not readable'}${result.sha ? ` (deploy ${result.sha})` : ''}`,
    `LIVE BUILD SEEN BY A BROWSER: ${result.build || 'unknown'}`,
    ...lines,
  ].join('\n');
};

export const registerDiagnosticRoutes = (app: Hono<{ Bindings: Env }>) => {
  /**
   * The loaded page reports which build it is. Sent by the bundle itself (`send`
   * with a plain string, so no preflight), which is why it survives even when
   * the rest of the API is unwell: it touches nothing but one isolate variable.
   */
  app.post('/api/build', async (c: any) => {
    const reported = String((await c.req.text().catch(() => '')).slice(0, 120)).trim();
    if (reported) {
      lastServedBuild = reported;
      console.log(`[code-rx] live build: ${reported}`);
    }
    return c.json({ success: true, build: lastServedBuild });
  });

  /** Public, data-free, and cheap: what is wrong, in plain words. */
  app.get('/api/diagnostics', async (c: any) => {
    const result = await runSelfTest(c.env);
    const report = describe(new URL(c.req.url).origin, result);
    const webhook = String(c.env.DIAGNOSTICS_WEBHOOK_URL || '').trim();

    if (!result.healthy && webhook) {
      // Best effort, and never allowed to affect the answer.
      c.executionCtx?.waitUntil?.(fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: report.slice(0, 3500) }),
      }).catch(() => undefined));
    }

    return c.json({
      success: true,
      healthy: result.healthy,
      report,
      checks: result.checks,
      build: result.build,
      deployedBuild: result.deployedBuild,
      sha: result.sha,
      fired: Boolean(!result.healthy && webhook),
    }, result.healthy ? 200 : 503);
  });

  /**
   * Deliberately NOT behind the public route: it re-runs the schema step, which
   * is safe, but it is an operator tool and it should not be something a visitor
   * can hammer. PHANTOM's session is enough.
   */
  app.post('/api/diagnostics/reheal', requireAuth, async (c: any) => {
    // The isolate-level schema cache is what makes a failed boot sticky; clear
    // it so the next request genuinely retries instead of reusing the failure.
    const scope = globalThis as any;
    delete scope.__codeRxSchemaReady;
    delete scope.__codeRxSchemaReadyPromise;
    const result = await runSelfTest(c.env);
    return c.json({ success: true, healthy: result.healthy, report: describe(new URL(c.req.url).origin, result), checks: result.checks, build: result.build, sha: result.sha },
      result.healthy ? 200 : 503);
  });
};
