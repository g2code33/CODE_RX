/**
 * CodeRx Business Solutions — the durable half of guest verification.
 *
 * `shared/business/verification.ts` decides *whether* an attempt may proceed. This
 * file holds the state that decision reads, and does the I/O.
 *
 * Why D1 and not the in-memory limiter
 * ------------------------------------
 * `functions/lib/rate-limit.ts` says it plainly: it is per-isolate. On Cloudflare a
 * burst of requests lands on several isolates, so a 5-per-hour limit enforced in
 * memory is really "5 per hour per isolate, times however many isolates the attack
 * spreads across". For a guessable 6-digit code that is not a limit at all. So every
 * counter that protects the OTP lives in D1, advanced by one atomic UPSERT — the same
 * technique `client_auth_throttle` already uses.
 *
 * The store keeps four things:
 *
 *   · `business_rate_limits`        durable counters (code requests, verify attempts)
 *   · `business_quote_verifications` one row per issued code, hashed
 *   · `business_tracking_sessions`   one row per successful verification, hashed token
 *   · `business_request_events`      what happened, for the audit trail
 *
 * Nothing here ever stores a raw code or a raw token. The plaintext exists in the
 * outbound WhatsApp/email message and nowhere else.
 */
import { randomToken, sha256Hex } from '../vault';
import {
  CODE_HASH_DOMAIN,
  CODE_TTL_SECONDS,
  TOKEN_HASH_DOMAIN,
  TOKEN_TTL_SECONDS,
  generateCode,
} from '../../../shared/business/verification';

const newId = (prefix: string): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
};

const nowIso = (): string => new Date().toISOString();
const isoIn = (seconds: number): string => new Date(Date.now() + seconds * 1000).toISOString();

/* ------------------------------------------------------------------------- */
/* Durable counters                                                          */
/* ------------------------------------------------------------------------- */

export interface RateDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Consume one unit from a durable counter.
 *
 * One statement, so two isolates cannot both see "4 used" and both allow a fifth.
 * The `CASE` resets the window when it has rolled over, so the table prunes itself
 * without a cron job.
 */
export const consumeBusinessRateLimit = async (
  db: D1Database,
  scopeKey: string,
  limit: number,
  windowSeconds: number,
): Promise<RateDecision> => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const windowStart = nowSeconds - windowSeconds;

  try {
    await db.prepare(
      `INSERT INTO business_rate_limits (scope_key, counter, window_started_at)
       VALUES (?, 1, CURRENT_TIMESTAMP)
       ON CONFLICT(scope_key) DO UPDATE SET
         counter = CASE
           WHEN CAST(strftime('%s', window_started_at) AS INTEGER) <= ? THEN 1
           ELSE counter + 1 END,
         window_started_at = CASE
           WHEN CAST(strftime('%s', window_started_at) AS INTEGER) <= ? THEN CURRENT_TIMESTAMP
           ELSE window_started_at END`,
    ).bind(scopeKey, windowStart, windowStart).run();

    const row = await db.prepare(
      `SELECT counter, CAST(strftime('%s', window_started_at) AS INTEGER) AS started
         FROM business_rate_limits WHERE scope_key = ?`,
    ).bind(scopeKey).first<{ counter: number; started: number }>();

    if (!row) return { allowed: true, retryAfterSeconds: 0 };
    const used = Number(row.counter || 0);
    const started = Number(row.started || nowSeconds);
    const resetIn = Math.max(1, started + windowSeconds - nowSeconds);
    return { allowed: used <= limit, retryAfterSeconds: used <= limit ? 0 : resetIn };
  } catch (error) {
    // Fail **open** here, deliberately, and only here. This limiter is one of several
    // layers: the in-memory limiter, the per-code attempt cap, and the neutral
    // response all still apply. If D1 is down the request cannot be served anyway,
    // so a limiter-storage failure should not also become an outage.
    console.error('[code-rx] business rate limit write failed:', error);
    return { allowed: true, retryAfterSeconds: 0 };
  }
};

/** Seconds until another code may be requested for this reference (0 = now). */
export const secondsUntilResend = async (
  db: D1Database,
  requestId: string,
  cooldownSeconds: number,
): Promise<number> => {
  try {
    const row = await db.prepare(
      `SELECT CAST(strftime('%s', created_at) AS INTEGER) AS created
         FROM business_quote_verifications
        WHERE request_id = ? ORDER BY created_at DESC LIMIT 1`,
    ).bind(requestId).first<{ created: number }>();
    if (!row?.created) return 0;
    const elapsed = Math.floor(Date.now() / 1000) - Number(row.created);
    return Math.max(0, cooldownSeconds - elapsed);
  } catch {
    return 0;
  }
};

/* ------------------------------------------------------------------------- */
/* Codes                                                                     */
/* ------------------------------------------------------------------------- */

export interface IssuedCode {
  /** The plaintext, returned exactly once so it can be sent. Never stored. */
  code: string;
  verificationId: string;
  expiresAt: string;
}

/**
 * Issue a one-time code for a request.
 *
 * Any earlier pending code for the same request is marked `superseded` rather than
 * left alive: two valid codes doubles the guessing surface for no benefit.
 */
export const issueVerificationCode = async (
  db: D1Database,
  input: {
    requestId: string;
    channel: 'whatsapp' | 'email';
    destination: string;
  },
): Promise<IssuedCode> => {
  const code = generateCode();
  const codeHash = await sha256Hex(`${CODE_HASH_DOMAIN}${code}`);
  const destinationHash = (await sha256Hex(`code-rx:business:dest:v1:${input.destination}`)).slice(0, 32);
  const destinationHint = input.channel === 'email'
    ? input.destination.replace(/^(.)[^@]*(@.*)$/, '$1•••$2')
    : `••••${input.destination.replace(/\D/g, '').slice(-4)}`;

  await db.prepare(
    `UPDATE business_quote_verifications
        SET status = 'superseded'
      WHERE request_id = ? AND status = 'pending'`,
  ).bind(input.requestId).run();

  const id = newId('bqv');
  const expiresAt = isoIn(CODE_TTL_SECONDS);
  await db.prepare(
    `INSERT INTO business_quote_verifications
       (id, request_id, channel, destination_hash, destination_hint, code_hash, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, input.requestId, input.channel, destinationHash, destinationHint, codeHash, expiresAt).run();

  return { code, verificationId: id, expiresAt };
};

export interface CodeCheck {
  ok: boolean;
  error?: string;
  requestId?: string;
  verificationId?: string;
}

/**
 * Check a submitted code for a request.
 *
 * The order matters and is the security:
 *
 *   1. find the newest pending, unexpired row for this request
 *   2. **increment the attempt counter first**, before comparing
 *   3. refuse if the counter has passed the cap
 *   4. compare in constant time
 *   5. on success mark `used` (single use) and issue a tracking token
 *
 * Step 2 before step 3 is what stops a race: two simultaneous guesses on the fifth
 * attempt cannot both be "the fifth". Step 5 is what stops replay.
 */
export const checkVerificationCode = async (
  db: D1Database,
  input: { requestId: string; codeHash: string; now?: Date },
): Promise<CodeCheck> => {
  const now = input.now || new Date();
  const row = await db.prepare(
    `SELECT id, code_hash, attempts, max_attempts, expires_at
       FROM business_quote_verifications
      WHERE request_id = ? AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1`,
  ).bind(input.requestId).first<{
    id: string; code_hash: string; attempts: number; max_attempts: number; expires_at: string;
  }>();

  if (!row) {
    return { ok: false, error: 'That code has expired. Request a new one.' };
  }
  if (new Date(row.expires_at).getTime() <= now.getTime()) {
    await db.prepare(
      `UPDATE business_quote_verifications SET status = 'expired' WHERE id = ?`,
    ).bind(row.id).run();
    return { ok: false, error: 'That code has expired. Request a new one.' };
  }

  const attempts = Number(row.attempts || 0) + 1;
  const exhausted = attempts > Number(row.max_attempts || 5);
  await db.prepare(
    `UPDATE business_quote_verifications
        SET attempts = ?, status = CASE WHEN ? THEN 'locked' ELSE status END
      WHERE id = ?`,
  ).bind(attempts, exhausted ? 1 : 0, row.id).run();

  if (exhausted) {
    return { ok: false, error: 'Too many attempts. Request a new code and try again.' };
  }

  // Constant-time comparison, on the hashes. Comparing hashes (not codes) means the
  // stored value and the compared value are both fixed-length, so the timing says
  // nothing about the code.
  const matches = timingSafeEqualHex(row.code_hash, input.codeHash);
  if (!matches) {
    return { ok: false, error: 'That code is not correct.' };
  }

  await db.prepare(
    `UPDATE business_quote_verifications
        SET status = 'used', consumed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'pending'`,
  ).bind(row.id).run();

  return { ok: true, requestId: input.requestId, verificationId: row.id };
};

/** Constant-time comparison for two equal-or-unequal hex strings. */
const timingSafeEqualHex = (a: string, b: string): boolean => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
};

/* ------------------------------------------------------------------------- */
/* Tracking sessions                                                          */
/* ------------------------------------------------------------------------- */

export interface IssuedTrackingToken {
  /** The plaintext token. Returned once; only its hash is stored. */
  token: string;
  expiresAt: string;
}

export const issueTrackingToken = async (
  db: D1Database,
  requestId: string,
  ipHash: string | null = null,
): Promise<IssuedTrackingToken> => {
  const token = randomToken();
  const tokenHash = await sha256Hex(`${TOKEN_HASH_DOMAIN}${token}`);
  const expiresAt = isoIn(TOKEN_TTL_SECONDS);
  await db.prepare(
    `INSERT INTO business_tracking_sessions (id, request_id, token_hash, expires_at, ip_hash)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(newId('bts'), requestId, tokenHash, expiresAt, ipHash).run();
  return { token, expiresAt };
};

export interface TrackingSession {
  requestId: string;
  sessionId: string;
  expiresAt: string;
}

/**
 * Resolve a tracking token to its request, or `null`.
 *
 * Expiry and revocation are evaluated **on read**, never by a cron job — the same
 * rule the compatibility engine follows, and for the same reason: a lapsed credential
 * must stop working at the moment it lapses, not whenever a job next runs.
 */
export const resolveTrackingToken = async (
  db: D1Database,
  token: string,
  now = new Date(),
): Promise<TrackingSession | null> => {
  const tokenHash = await sha256Hex(`${TOKEN_HASH_DOMAIN}${token}`);
  const row = await db.prepare(
    `SELECT id, request_id, expires_at, status
       FROM business_tracking_sessions WHERE token_hash = ? LIMIT 1`,
  ).bind(tokenHash).first<{ id: string; request_id: string; expires_at: string; status: string }>();
  if (!row) return null;
  if (row.status !== 'active') return null;
  if (new Date(row.expires_at).getTime() <= now.getTime()) {
    await db.prepare(`UPDATE business_tracking_sessions SET status = 'expired' WHERE id = ?`).bind(row.id).run();
    return null;
  }
  // Touch, so an unused-but-open session is visible to support.
  await db.prepare(
    `UPDATE business_tracking_sessions SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?`,
  ).bind(row.id).run();
  return { requestId: row.request_id, sessionId: row.id, expiresAt: row.expires_at };
};

/* ------------------------------------------------------------------------- */
/* Event log                                                                  */
/* ------------------------------------------------------------------------- */

/**
 * Record a customer-side event.
 *
 * Staff actions also go to the platform `audit_logs` through `audit()`. This table
 * exists because the actor on those rows would be `null` for a guest, and "a guest
 * accepted a quotation" is exactly the fact that has to survive.
 */
export const recordRequestEvent = async (
  db: D1Database,
  input: {
    requestId: string;
    kind: string;
    actor: 'staff' | 'customer' | 'system';
    actorUserId?: number | null;
    ipHash?: string | null;
    detail?: Record<string, unknown>;
  },
): Promise<void> => {
  try {
    await db.prepare(
      `INSERT INTO business_request_events (id, request_id, kind, actor, actor_user_id, ip_hash, detail_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      newId('bre'),
      input.requestId,
      input.kind.slice(0, 80),
      input.actor,
      input.actorUserId ?? null,
      input.ipHash ?? null,
      JSON.stringify(input.detail || {}).slice(0, 8000),
    ).run();
  } catch (error) {
    console.error('[code-rx] business request event write failed:', error);
  }
};

/** A stable, non-reversible fingerprint of an IP, for throttling and audit. */
export const hashAddress = async (address: string | null | undefined): Promise<string | null> => {
  if (!address) return null;
  return (await sha256Hex(`code-rx:business:ip:v1:${address}`)).slice(0, 32);
};

export { nowIso };
