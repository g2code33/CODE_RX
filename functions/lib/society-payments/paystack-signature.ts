/**
 * Pure Paystack `Paystack-Signature` verification for Cloudflare Workers.
 *
 * This module has no environment, database, route, provider-registry, or network
 * dependencies. Callers must explicitly pass the raw request bytes and the
 * allowlisted signer keys for exactly one profile/mode.
 */

const DEFAULT_TOLERANCE_SECONDS = 300;
const MAX_HEADER_LENGTH = 8_192;
const HMAC_SHA512_BYTES = 64;
const KEY_ID_PATTERN = /^whk_[A-Za-z0-9_-]{1,120}$/;
const HEX_SHA512_PATTERN = /^[0-9a-f]{128}$/;
const encoder = new TextEncoder();

export interface PaystackSigningKey {
  /** Paystack key ID from `v1=<key-id>:<hex-digest>`; treated as untrusted selector. */
  keyId: string;
  /** Full signing secret, including the `whsec_` prefix. */
  secret: string;
}

export interface ParsedPaystackSignature {
  /** Original decimal header text; this exact text is part of the HMAC message. */
  timestampText: string;
  /** Parsed timestamp used only for freshness validation and the result. */
  timestampSeconds: number;
  signatures: Array<{ keyId: string; digestHex: string }>;
}

export type PaystackSignatureParseFailure =
  | 'missing_header'
  | 'malformed_header'
  | 'missing_timestamp'
  | 'missing_signature'
  | 'invalid_timestamp';

export type PaystackSignatureParseResult =
  | { ok: true; value: ParsedPaystackSignature }
  | { ok: false; reason: PaystackSignatureParseFailure };

export type PaystackSignatureFailure =
  | PaystackSignatureParseFailure
  | 'timestamp_outside_window'
  | 'unknown_key_id'
  | 'signature_mismatch'
  | 'invalid_configuration'
  | 'invalid_input'
  | 'crypto_unavailable'
  | 'crypto_failure';

export type PaystackSignatureVerificationResult =
  | { valid: true; matchedKeyId: string; timestampSeconds: number }
  | { valid: false; reason: PaystackSignatureFailure };

/**
 * Parse Paystack's comma-separated signature header. Unknown `key=value`
 * fields are ignored as specified by Paystack; malformed `t`/`v1` fields fail
 * closed. No secret material is accepted or returned by this parser.
 */
export const parsePaystackSignatureHeader = (header: unknown): PaystackSignatureParseResult => {
  if (typeof header !== 'string' || header.trim().length === 0) {
    return { ok: false, reason: 'missing_header' };
  }
  if (header.length > MAX_HEADER_LENGTH) return { ok: false, reason: 'malformed_header' };

  let timestampText: string | null = null;
  const signatures: Array<{ keyId: string; digestHex: string }> = [];
  const parts = header.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return { ok: false, reason: 'malformed_header' };
    const equalsAt = part.indexOf('=');
    if (equalsAt <= 0) return { ok: false, reason: 'malformed_header' };
    const name = part.slice(0, equalsAt).trim();
    const value = part.slice(equalsAt + 1).trim();

    if (name === 't') {
      if (timestampText !== null || !/^[0-9]+$/.test(value)) {
        return { ok: false, reason: 'malformed_header' };
      }
      const timestampSeconds = Number(value);
      if (!Number.isSafeInteger(timestampSeconds) || timestampSeconds < 0) {
        return { ok: false, reason: 'invalid_timestamp' };
      }
      timestampText = value;
      continue;
    }

    if (name === 'v1') {
      const colonAt = value.indexOf(':');
      if (colonAt <= 0) return { ok: false, reason: 'malformed_header' };
      const keyId = value.slice(0, colonAt);
      const digestHex = value.slice(colonAt + 1);
      if (!KEY_ID_PATTERN.test(keyId) || !HEX_SHA512_PATTERN.test(digestHex)) {
        return { ok: false, reason: 'malformed_header' };
      }
      signatures.push({ keyId, digestHex });
      continue;
    }

    // Paystack specifies that other well-formed fields may be ignored.
  }

  if (timestampText === null) return { ok: false, reason: 'missing_timestamp' };
  if (signatures.length === 0) return { ok: false, reason: 'missing_signature' };
  return {
    ok: true,
    value: {
      timestampText,
      timestampSeconds: Number(timestampText),
      signatures,
    },
  };
};

const isValidSigningKeySet = (keys: unknown): keys is readonly PaystackSigningKey[] => {
  if (!Array.isArray(keys) || keys.length === 0) return false;
  const seen = new Set<string>();
  for (const entry of keys) {
    if (!entry || typeof entry !== 'object') return false;
    const key = entry as Partial<PaystackSigningKey>;
    if (typeof key.keyId !== 'string' || !KEY_ID_PATTERN.test(key.keyId) || seen.has(key.keyId)) return false;
    if (typeof key.secret !== 'string' || !key.secret.startsWith('whsec_') || key.secret.length <= 'whsec_'.length) return false;
    seen.add(key.keyId);
  }
  return true;
};

const decodeHexDigest = (hex: string): ArrayBuffer => {
  const bytes = new Uint8Array(HMAC_SHA512_BYTES);
  for (let index = 0; index < HMAC_SHA512_BYTES; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes.buffer as ArrayBuffer;
};

/**
 * Verify a Paystack signature using only explicitly supplied signer keys.
 * `rawBody` is copied before any asynchronous crypto operation, preserving the
 * exact bytes observed at call time. The Web Crypto HMAC `verify` operation is
 * used rather than a JavaScript digest comparison.
 */
export const verifyPaystackSignature = async (input: {
  rawBody: Uint8Array;
  signatureHeader: unknown;
  signingKeys: readonly PaystackSigningKey[];
  nowSeconds?: number;
  toleranceSeconds?: number;
}): Promise<PaystackSignatureVerificationResult> => {
  if (!input || !(input.rawBody instanceof Uint8Array)) return { valid: false, reason: 'invalid_input' };

  const parsed = parsePaystackSignatureHeader(input.signatureHeader);
  if (!parsed.ok) return { valid: false, reason: parsed.reason };
  if (!isValidSigningKeySet(input.signingKeys)) return { valid: false, reason: 'invalid_configuration' };

  const nowSeconds = input.nowSeconds === undefined ? Math.floor(Date.now() / 1_000) : input.nowSeconds;
  const toleranceSeconds = input.toleranceSeconds === undefined ? DEFAULT_TOLERANCE_SECONDS : input.toleranceSeconds;
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0
    || !Number.isSafeInteger(toleranceSeconds) || toleranceSeconds < 0) {
    return { valid: false, reason: 'invalid_configuration' };
  }
  if (Math.abs(nowSeconds - parsed.value.timestampSeconds) > toleranceSeconds) {
    return { valid: false, reason: 'timestamp_outside_window' };
  }

  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) return { valid: false, reason: 'crypto_unavailable' };

  const keysById = new Map(input.signingKeys.map((key) => [key.keyId, key.secret]));
  const body = new Uint8Array(input.rawBody.byteLength);
  body.set(input.rawBody);
  const prefix = encoder.encode(`${parsed.value.timestampText}.`);
  const message = new Uint8Array(prefix.byteLength + body.byteLength);
  message.set(prefix, 0);
  message.set(body, prefix.byteLength);

  let attemptedAllowlistedKey = false;
  const importedKeys = new Map<string, CryptoKey>();
  try {
    for (const candidate of parsed.value.signatures) {
      const secret = keysById.get(candidate.keyId);
      if (secret === undefined) continue;
      attemptedAllowlistedKey = true;

      let cryptoKey = importedKeys.get(candidate.keyId);
      if (!cryptoKey) {
        cryptoKey = await cryptoApi.subtle.importKey(
          'raw',
          encoder.encode(secret),
          { name: 'HMAC', hash: 'SHA-512' },
          false,
          ['verify'],
        );
        importedKeys.set(candidate.keyId, cryptoKey);
      }

      const valid = await cryptoApi.subtle.verify(
        'HMAC',
        cryptoKey,
        decodeHexDigest(candidate.digestHex),
        message,
      );
      if (valid) {
        return {
          valid: true,
          matchedKeyId: candidate.keyId,
          timestampSeconds: parsed.value.timestampSeconds,
        };
      }
    }
  } catch {
    // Do not expose Web Crypto exceptions or any key material to callers.
    return { valid: false, reason: 'crypto_failure' };
  }

  return {
    valid: false,
    reason: attemptedAllowlistedKey ? 'signature_mismatch' : 'unknown_key_id',
  };
};
