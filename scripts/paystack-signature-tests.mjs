import assert from 'node:assert/strict';
import { createHmac, webcrypto } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto });

const ROOT = process.cwd();
const SOURCE = path.join(ROOT, 'functions/lib/society-payments/paystack-signature.ts');
const TIMESTAMP = 1_760_270_400;
const OLD_KEY = { keyId: 'whk_synthetic_old', secret: 'whsec_synthetic_old_key_v1' };
const NEW_KEY = { keyId: 'whk_synthetic_new', secret: 'whsec_synthetic_new_key_v2' };
const PAYMENT_BODY = Buffer.from(
  '{"event":"charge.success","data":{"id":42,"reference":"ATT-TEST-1","amount":1234,"currency":"GHS","status":"success","domain":"test"}}',
  'utf8',
);
const PAYMENT_OLD_DIGEST = '168974a32837aad3e8ed9210e9e30de5021199c1f4c4c87db0beeab5210c6a4f2230daa59aa1460b48497679497c7945704da211c9d677226ac174f266f26632';
const PAYMENT_NEW_DIGEST = '1e4365d97d82693c5d4422ae153fc57ad59924b83bfddfeface495f8624ee8f76e4e55c462296fa383f97f9d27e67f9222b308300689925c4a9be348b6c37725';
const EMPTY_BODY_NEW_DIGEST = 'f5e9b06ab301467adb84907a2a1d8ce598e1add94e8eea6fae6a80fa1886f9717ee95e5f57ac142f7fcb1c3a094df63fd05279c9fe4aef45e277f7205a74b815';
const NON_ASCII_NEW_DIGEST = 'd75990d8632544cc11bbf4bb0f1be4a0b45e585d2e4bca77e68d2af52ebe22e0a8c1d9cacac8bae30d43c5ed4cf4b95d2beec414207bc5344f699d3559c0d214';

const expectedDigest = (timestamp, body, secret) => createHmac('sha512', secret)
  .update(`${timestamp}.`, 'utf8')
  .update(body)
  .digest('hex');
const header = (timestamp, ...entries) => `t=${timestamp},${entries.map(({ keyId, digestHex }) => `v1=${keyId}:${digestHex}`).join(',')}`;
const oldHeader = header(TIMESTAMP, { keyId: OLD_KEY.keyId, digestHex: PAYMENT_OLD_DIGEST });
const newHeader = header(TIMESTAMP, { keyId: NEW_KEY.keyId, digestHex: PAYMENT_NEW_DIGEST });

const tempDir = await mkdtemp(path.join(os.tmpdir(), 'paystack-signature-tests-'));
let passed = 0;
try {
  const buildResult = await build({
    entryPoints: [SOURCE],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    outfile: path.join(tempDir, 'paystack-signature.mjs'),
    metafile: true,
    logLevel: 'silent',
  });
  assert.equal(Object.keys(buildResult.metafile.inputs).length, 1, 'crypto module must have no imports');
  const sourceText = await readFile(SOURCE, 'utf8');
  assert.doesNotMatch(sourceText, /process\.env|fetch\s*\(|console\.(log|warn|error)|secret-bindings|D1Database/);
  const { parsePaystackSignatureHeader, verifyPaystackSignature } = await import(
    pathToFileURL(path.join(tempDir, 'paystack-signature.mjs')).href
  );
  const keys = [OLD_KEY, NEW_KEY];
  const check = async (name, action) => {
    await action();
    passed += 1;
    console.log(`PASS ${name}`);
  };
  const rejectsWith = async (resultPromise, reason) => {
    const result = await resultPromise;
    assert.deepEqual(result, { valid: false, reason });
    assert.equal(JSON.stringify(result).includes(OLD_KEY.secret), false);
    assert.equal(JSON.stringify(result).includes(NEW_KEY.secret), false);
  };
  const verify = (rawBody, signatureHeader, signingKeys = keys, nowSeconds = TIMESTAMP) =>
    verifyPaystackSignature({ rawBody, signatureHeader, signingKeys, nowSeconds });

  await check('correct signature matches deterministic synthetic vector', async () => {
    assert.equal(expectedDigest(TIMESTAMP, PAYMENT_BODY, OLD_KEY.secret), PAYMENT_OLD_DIGEST);
    assert.equal(expectedDigest(TIMESTAMP, PAYMENT_BODY, NEW_KEY.secret), PAYMENT_NEW_DIGEST);
    assert.deepEqual(await verify(PAYMENT_BODY, oldHeader), {
      valid: true, matchedKeyId: OLD_KEY.keyId, timestampSeconds: TIMESTAMP,
    });
  });

  await check('incorrect signature is rejected without exposing secrets', async () => {
    const bad = `${PAYMENT_OLD_DIGEST.slice(0, -1)}${PAYMENT_OLD_DIGEST.endsWith('0') ? '1' : '0'}`;
    await rejectsWith(verify(PAYMENT_BODY, header(TIMESTAMP, { keyId: OLD_KEY.keyId, digestHex: bad })), 'signature_mismatch');
  });

  await check('modified body is rejected', async () => {
    await rejectsWith(verify(Buffer.from(`${PAYMENT_BODY.toString('utf8')} `), oldHeader), 'signature_mismatch');
  });

  await check('modified timestamp is freshness-valid but fails the HMAC', async () => {
    await rejectsWith(verify(PAYMENT_BODY, header(TIMESTAMP + 1, { keyId: OLD_KEY.keyId, digestHex: PAYMENT_OLD_DIGEST })), 'signature_mismatch');
  });

  await check('expired timestamp is rejected', async () => {
    await rejectsWith(verify(PAYMENT_BODY, oldHeader, keys, TIMESTAMP + 301), 'timestamp_outside_window');
  });

  await check('future timestamp is rejected', async () => {
    await rejectsWith(verify(PAYMENT_BODY, oldHeader, keys, TIMESTAMP - 301), 'timestamp_outside_window');
  });

  await check('freshness window includes both exact 300-second boundaries', async () => {
    assert.equal((await verify(PAYMENT_BODY, oldHeader, keys, TIMESTAMP + 300)).valid, true);
    assert.equal((await verify(PAYMENT_BODY, oldHeader, keys, TIMESTAMP - 300)).valid, true);
  });

  await check('missing timestamp has a structured result', async () => {
    await rejectsWith(verify(PAYMENT_BODY, `v1=${OLD_KEY.keyId}:${PAYMENT_OLD_DIGEST}`), 'missing_timestamp');
  });

  await check('malformed header has a structured result', async () => {
    await rejectsWith(verify(PAYMENT_BODY, `t=${TIMESTAMP},v1=not-a-key-and-digest`), 'malformed_header');
    assert.deepEqual(parsePaystackSignatureHeader('not-a-header'), { ok: false, reason: 'malformed_header' });
  });

  await check('unknown key ID is rejected even with a correctly formed HMAC', async () => {
    const digest = expectedDigest(TIMESTAMP, PAYMENT_BODY, 'whsec_unlisted_synthetic_key');
    await rejectsWith(verify(PAYMENT_BODY, header(TIMESTAMP, { keyId: 'whk_unlisted', digestHex: digest })), 'unknown_key_id');
  });

  await check('multiple v1 signatures verify when an allowlisted signature matches', async () => {
    const combined = header(TIMESTAMP,
      { keyId: 'whk_retired_unknown', digestHex: PAYMENT_OLD_DIGEST },
      { keyId: NEW_KEY.keyId, digestHex: PAYMENT_NEW_DIGEST });
    assert.deepEqual(await verify(PAYMENT_BODY, combined, [NEW_KEY]), {
      valid: true, matchedKeyId: NEW_KEY.keyId, timestampSeconds: TIMESTAMP,
    });
  });

  await check('old/new signer overlap accepts either configured key', async () => {
    assert.deepEqual(await verify(PAYMENT_BODY, oldHeader, keys), {
      valid: true, matchedKeyId: OLD_KEY.keyId, timestampSeconds: TIMESTAMP,
    });
    assert.deepEqual(await verify(PAYMENT_BODY, newHeader, keys), {
      valid: true, matchedKeyId: NEW_KEY.keyId, timestampSeconds: TIMESTAMP,
    });
    const overlap = header(TIMESTAMP,
      { keyId: OLD_KEY.keyId, digestHex: PAYMENT_OLD_DIGEST },
      { keyId: NEW_KEY.keyId, digestHex: PAYMENT_NEW_DIGEST });
    assert.equal((await verify(PAYMENT_BODY, overlap, keys)).valid, true);
  });

  await check('revoked key is rejected when removed from the configured allowlist', async () => {
    await rejectsWith(verify(PAYMENT_BODY, oldHeader, [NEW_KEY]), 'unknown_key_id');
  });

  await check('empty body verifies as exact zero-length bytes', async () => {
    const emptyHeader = header(TIMESTAMP, { keyId: NEW_KEY.keyId, digestHex: EMPTY_BODY_NEW_DIGEST });
    assert.equal(expectedDigest(TIMESTAMP, Buffer.alloc(0), NEW_KEY.secret), EMPTY_BODY_NEW_DIGEST);
    assert.equal((await verify(new Uint8Array(0), emptyHeader, [NEW_KEY])).valid, true);
  });

  await check('non-ASCII body verifies as exact UTF-8 bytes', async () => {
    const body = Buffer.from('€ café 🌍', 'utf8');
    const nonAsciiHeader = header(TIMESTAMP, { keyId: NEW_KEY.keyId, digestHex: NON_ASCII_NEW_DIGEST });
    assert.equal(expectedDigest(TIMESTAMP, body, NEW_KEY.secret), NON_ASCII_NEW_DIGEST);
    assert.equal((await verify(body, nonAsciiHeader, [NEW_KEY])).valid, true);
  });

  await check('distinct raw UTF-8 byte sequences do not normalize to the same signed body', async () => {
    const composed = Buffer.from('\u00e9', 'utf8');
    const decomposed = Buffer.from('e\u0301', 'utf8');
    assert.notDeepEqual(composed, decomposed);
    assert.notEqual(expectedDigest(TIMESTAMP, composed, NEW_KEY.secret), expectedDigest(TIMESTAMP, decomposed, NEW_KEY.secret));
    const composedHeader = header(TIMESTAMP, {
      keyId: NEW_KEY.keyId,
      digestHex: expectedDigest(TIMESTAMP, composed, NEW_KEY.secret),
    });
    await rejectsWith(verify(decomposed, composedHeader, [NEW_KEY]), 'signature_mismatch');
  });

  await check('malformed digest length is rejected before crypto verification', async () => {
    const malformed = header(TIMESTAMP, { keyId: OLD_KEY.keyId, digestHex: PAYMENT_OLD_DIGEST.slice(1) });
    await rejectsWith(verify(PAYMENT_BODY, malformed), 'malformed_header');
  });

  await check('duplicate timestamp, malformed timestamp, and absent v1 fail closed', async () => {
    await rejectsWith(verify(PAYMENT_BODY, `t=${TIMESTAMP},t=${TIMESTAMP},v1=${OLD_KEY.keyId}:${PAYMENT_OLD_DIGEST}`), 'malformed_header');
    await rejectsWith(verify(PAYMENT_BODY, `t=1e9,v1=${OLD_KEY.keyId}:${PAYMENT_OLD_DIGEST}`), 'malformed_header');
    await rejectsWith(verify(PAYMENT_BODY, `t=${TIMESTAMP}`), 'missing_signature');
  });

  await check('unknown well-formed header fields are ignored', async () => {
    assert.equal((await verify(PAYMENT_BODY, `ignored=value,${oldHeader}`)).valid, true);
  });

  await check('invalid signing-key configuration fails without exposing key material', async () => {
    await rejectsWith(verify(PAYMENT_BODY, oldHeader, [{ keyId: OLD_KEY.keyId, secret: OLD_KEY.secret }, OLD_KEY]), 'invalid_configuration');
    await rejectsWith(verify(PAYMENT_BODY, oldHeader, []), 'invalid_configuration');
    await rejectsWith(verify(PAYMENT_BODY, oldHeader, [{ keyId: OLD_KEY.keyId, secret: 'synthetic-no-prefix' }]), 'invalid_configuration');
  });

  await check('module verifies without environment bindings or network access', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls += 1; throw new Error('network access forbidden in this test'); };
    try {
      assert.equal((await verify(PAYMENT_BODY, oldHeader, [OLD_KEY])).valid, true);
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  console.log(`\n${passed} focused Paystack signature test groups passed.`);
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
