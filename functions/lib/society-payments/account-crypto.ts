/** AES-256-GCM sealing for official Society payment destination identifiers. */
import type { Env } from '../../env';
import { PaymentDomainError } from '../../../shared/society-payments/domain';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CONTEXT = encoder.encode('code-rx:society-payment-receiving-account:v1');

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
};

const fromBase64 = (value: string): Uint8Array => {
  const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const bytes = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(bytes, (character) => character.charCodeAt(0));
};
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
};

const keyRing = async (env: Pick<Env, 'SOCIETY_PAYMENT_ACCOUNT_KEYS'>): Promise<Map<string, CryptoKey>> => {
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(String(env.SOCIETY_PAYMENT_ACCOUNT_KEYS || '')); } catch {
    throw new PaymentDomainError('ACCOUNT_ENCRYPTION_UNAVAILABLE', 'Official account encryption is not configured; account changes are disabled.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new PaymentDomainError('ACCOUNT_ENCRYPTION_UNAVAILABLE', 'Official account encryption is not configured; account changes are disabled.');
  const ring = new Map<string, CryptoKey>();
  for (const [version, value] of Object.entries(parsed)) {
    if (!/^v\d+$/.test(version)) throw new PaymentDomainError('ACCOUNT_ENCRYPTION_UNAVAILABLE', 'Official account encryption key configuration is invalid.');
    const raw = fromBase64(String(value));
    if (raw.byteLength !== 32) throw new PaymentDomainError('ACCOUNT_ENCRYPTION_UNAVAILABLE', 'Official account encryption keys must decode to 32 bytes.');
    ring.set(version, await crypto.subtle.importKey('raw', toArrayBuffer(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']));
  }
  if (!ring.size) throw new PaymentDomainError('ACCOUNT_ENCRYPTION_UNAVAILABLE', 'Official account encryption is not configured; account changes are disabled.');
  return ring;
};

const newestVersion = (ring: Map<string, CryptoKey>) =>
  [...ring.keys()].sort((left, right) => Number(left.slice(1)) - Number(right.slice(1))).at(-1) as string;

export const sealReceivingAccountIdentifier = async (
  env: Pick<Env, 'SOCIETY_PAYMENT_ACCOUNT_KEYS'>,
  identifier: string,
): Promise<{ ciphertext: string; keyVersion: string }> => {
  const ring = await keyRing(env);
  const keyVersion = newestVersion(ring);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(CONTEXT), tagLength: 128 },
    ring.get(keyVersion) as CryptoKey,
    toArrayBuffer(encoder.encode(identifier)),
  );
  return { ciphertext: `${keyVersion}.${toBase64(iv)}.${toBase64(new Uint8Array(ciphertext))}`, keyVersion };
};

export const openReceivingAccountIdentifier = async (
  env: Pick<Env, 'SOCIETY_PAYMENT_ACCOUNT_KEYS'>,
  ciphertext: string,
): Promise<string> => {
  const [version, encodedIv, encodedCiphertext, extra] = String(ciphertext || '').split('.');
  if (!version || !encodedIv || !encodedCiphertext || extra !== undefined || !/^v\d+$/.test(version)) {
    throw new Error('Stored Society receiving-account data is invalid.');
  }
  const ring = await keyRing(env);
  const key = ring.get(version);
  if (!key) throw new PaymentDomainError('ACCOUNT_KEY_UNAVAILABLE', `Society payment account key ${version} is unavailable.`);
  const iv = fromBase64(encodedIv);
  const sealed = fromBase64(encodedCiphertext);
  if (iv.byteLength !== 12 || sealed.byteLength < 16) throw new Error('Stored Society receiving-account data is invalid.');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(CONTEXT), tagLength: 128 },
    key,
    toArrayBuffer(sealed),
  );
  return decoder.decode(plaintext);
};

export const accountIdentifierLastFour = (identifier: string): string => {
  const visible = String(identifier || '').replace(/\s+/g, '').slice(-4);
  return visible ? `•••• ${visible}` : '••••';
};
