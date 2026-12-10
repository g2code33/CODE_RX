/**
 * CodeRx Business Solutions — guest verification, for quotation tracking.
 *
 * The requirement, from brief §9: a customer checks progress "without mandatory
 * registration", but "a reference number alone must not reveal private customer
 * information."
 *
 * Those two sentences set the design. The reference is a label, not a credential —
 * it appears in WhatsApp messages and on documents, and it is short enough to read
 * aloud. So possession of a reference proves nothing. It buys the right to *ask* for
 * a code, and nothing else.
 *
 * The mechanism, and why each part is there
 * -----------------------------------------
 *   1. The customer submits a reference. The server looks it up and, if it exists,
 *      sends a one-time code to the contact channel **on record** for that request.
 *      It never sends to a channel supplied in the request body — otherwise the
 *      attacker verifies their own phone.
 *   2. The code is 6 digits, hashed at rest with a domain-separated SHA-256 (the
 *      repo's existing `sha256Hex` convention), single-use, short-lived, and
 *      attempt-capped.
 *   3. Success issues a **verification token** — a random 256-bit value, also hashed
 *      at rest, with an expiry and a use count. Tracking reads require it.
 *   4. Everything is throttled per reference *and* per IP, durably, because the
 *      in-memory limiter is per-isolate (`functions/lib/rate-limit.ts` says so).
 *
 * What this file does and does not do
 * -----------------------------------
 * It is **pure**: code generation, hashing input assembly, constant-time comparison,
 * and the decision about whether a verification attempt may proceed. It performs no
 * I/O, so the security rules are unit-testable without a database.
 *
 * The parts that must stay server-side are marked; nothing here may be imported into
 * a browser bundle except the non-secret constants (`CODE_LENGTH`, the copy strings).
 */

/** Six digits: short enough to read from a WhatsApp message, long enough with throttling. */
export const CODE_LENGTH = 6;

/** A code lives ten minutes. Long enough to switch apps; short enough to matter. */
export const CODE_TTL_SECONDS = 10 * 60;

/** A verification token lives 45 minutes — one tracking session, not a standing password. */
export const TOKEN_TTL_SECONDS = 45 * 60;

/**
 * Five attempts per issued code.
 *
 * With 10^6 codes and 5 guesses this is 1-in-200,000 per code, and the *durable*
 * throttle below limits how many codes a single reference or IP can request at all,
 * which is what actually bounds an attack. A per-code attempt cap alone would let an
 * attacker request a fresh code after exhausting five.
 */
export const MAX_CODE_ATTEMPTS = 5;

/** How many codes one reference may request per window. */
export const CODE_REQUESTS_PER_REFERENCE = 5;

/** How many codes one IP may request per window. */
export const CODE_REQUESTS_PER_ADDRESS = 12;

/** The window for the two limits above. */
export const CODE_REQUEST_WINDOW_SECONDS = 60 * 60;

/** Minimum gap between two code requests for the same reference, to stop a tap-loop. */
export const CODE_RESEND_COOLDOWN_SECONDS = 60;

/** Rate limit for verification attempts (a wrong code) per reference, per window. */
export const VERIFY_ATTEMPTS_PER_REFERENCE = 10;
export const VERIFY_ATTEMPTS_PER_ADDRESS = 40;

/**
 * Hashes are domain-separated so a code hash can never collide with a token hash or
 * a session hash, even if the same short string were used in two places. This mirrors
 * `LINK_HASH_DOMAIN`/`PASSKEY_HASH_DOMAIN` in `functions/lib/client-auth.ts`.
 */
export const CODE_HASH_DOMAIN = 'code-rx:business:otp:v1:';
export const TOKEN_HASH_DOMAIN = 'code-rx:business:quote-token:v1:';

/**
 * Generate a numeric code, uniformly distributed.
 *
 * `crypto.getRandomValues`, never `Math.random` — the latter is not cryptographic and
 * its output is predictable from prior values, which for a 6-digit OTP is fatal.
 *
 * Rejection sampling, because `random % 1000000` over a 32-bit space is biased:
 * 2^32 is not a multiple of 10^6, so the low values would appear slightly more often.
 * The bias is tiny, but this is a security primitive and the correct version is three
 * extra lines.
 */
export const generateCode = (): string => {
  const range = 10 ** CODE_LENGTH;
  const limit = Math.floor(0xFFFFFFFF / range) * range;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0] < limit) {
      return String(buffer[0] % range).padStart(CODE_LENGTH, '0');
    }
  }
};

/** Which channel a code was sent to, for the audit trail and the UI copy. */
export type VerificationChannel = 'whatsapp' | 'email';

/**
 * Where a code may be sent, in preference order.
 *
 * WhatsApp first because that is how this audience actually communicates and because
 * the request form requires a WhatsApp number. Email only when supplied. If neither
 * exists the request cannot be verified at all, and the UI must say so plainly rather
 * than pretending to send.
 */
export const deliveryChannels = (input: {
  whatsapp?: string | null;
  email?: string | null;
}): VerificationChannel[] => {
  const channels: VerificationChannel[] = [];
  if (input.whatsapp && String(input.whatsapp).trim()) channels.push('whatsapp');
  if (input.email && String(input.email).trim()) channels.push('email');
  return channels;
};

/**
 * Mask a contact for display **before** verification.
 *
 * The brief: "Do not expose full customer contact details in unverified tracking
 * responses." So an unverified response may say "a code was sent to a number ending
 * 4524" and nothing more. The mask keeps the last four digits, which is enough for a
 * customer to recognise their own number and useless to anyone else.
 */
export const maskContact = (value: string | null | undefined, channel: VerificationChannel): string => {
  const text = String(value || '').trim();
  if (!text) return '';
  if (channel === 'email') {
    const [localPart, domain] = text.split('@');
    if (!domain) return '•••';
    const visible = localPart.slice(0, 1);
    return `${visible}${'•'.repeat(Math.min(6, Math.max(2, localPart.length - 1)))}@${domain}`;
  }
  const digits = text.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `${'•'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
};

/**
 * Constant-time string comparison.
 *
 * A naive `===` on a 6-digit code leaks timing information, and while a network
 * attacker's advantage here is small, the code path is trivial to get right. Lengths
 * are compared first (which does leak length, and that is fine — the length is fixed
 * and public).
 */
export const timingSafeEqual = (a: string, b: string): boolean => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
};

/**
 * Normalise what the customer typed into the code field.
 *
 * People paste codes with spaces, and some phones insert a non-breaking space. The
 * server strips everything that is not a digit, then checks the length — it never
 * "repairs" a short code by padding, because a padded code is a guess.
 */
export const normalizeCodeInput = (value: unknown): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const digits = String(value).replace(/\D/g, '');
  return digits.length === CODE_LENGTH ? digits : null;
};

export interface AttemptDecision {
  allowed: boolean;
  /** Customer-facing message. Never reveals whether the reference exists. */
  error?: string;
  retryAfterSeconds?: number;
}

/**
 * Decide whether a verification attempt may proceed, given counts already held.
 *
 * Kept pure so the policy is inspectable: the route supplies the counts from D1, this
 * decides. The order of the checks is deliberate — a locked code is refused before
 * its attempt counter is even consulted, so a locked record cannot be ground down.
 */
export const decideAttempt = (input: {
  attemptsUsed: number;
  maxAttempts?: number;
  lockedUntilSeconds?: number | null;
  nowSeconds?: number;
}): AttemptDecision => {
  const max = input.maxAttempts ?? MAX_CODE_ATTEMPTS;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (input.lockedUntilSeconds && input.lockedUntilSeconds > now) {
    return {
      allowed: false,
      error: 'Too many attempts. Request a new code and try again.',
      retryAfterSeconds: Math.max(1, input.lockedUntilSeconds - now),
    };
  }
  if (input.attemptsUsed >= max) {
    return {
      allowed: false,
      error: 'This code has been used too many times. Request a new one.',
      retryAfterSeconds: CODE_RESEND_COOLDOWN_SECONDS,
    };
  }
  return { allowed: true };
};

/**
 * The single message returned for every failed lookup.
 *
 * Whether the reference exists, whether it has a code outstanding, whether the code
 * expired — all of it answers identically, because a distinguishable failure is an
 * enumeration oracle. The customer who owns the reference can tell what happened from
 * the code they did or did not receive.
 */
export const NEUTRAL_LOOKUP_MESSAGE =
  'If that reference exists, we have sent a code to the contact number on the request.';

/** What the tracking page may say before verification. Nothing private. */
export const UNVERIFIED_FIELDS = ['reference', 'status', 'statusLabel', 'updatedAt'] as const;

/**
 * What a verified tracking response may include.
 *
 * Enumerated rather than relied upon: the route builds its response through
 * `shapeVerifiedTracking`, which reads only these keys, so a future field added to the
 * request row cannot arrive on an unverified page by accident.
 */
export const VERIFIED_FIELDS = [
  'reference', 'status', 'statusLabel', 'statusDescription',
  'submittedAt', 'updatedAt', 'businessType', 'itemSummary',
  'quotation', 'history',
] as const;

/** Token shapes. Opaque, lowercase hex, 64 chars (256 bits). */
export const isVerificationTokenShaped = (value: unknown): boolean =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
