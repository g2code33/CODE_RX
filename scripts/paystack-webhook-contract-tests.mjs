import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_ROOT = path.join(ROOT, 'docs/society-payments/fixtures/r3.2-paystack-webhooks');
const POSITIVE = {
  'charge.success': 'positive/charge-success.json',
  'refund.pending': 'positive/refund-pending.json',
  'refund.processing': 'positive/refund-processing.json',
  'refund.processed': 'positive/refund-processed.json',
  'refund.failed': 'positive/refund-failed.json',
};
const NEGATIVE = {
  'missing-event': ['negative/missing-event.json', 'missing_event'],
  'unknown-event': ['negative/unknown-event.json', 'unknown_event'],
  'missing-data': ['negative/missing-data.json', 'missing_data'],
  'invalid-data-type': ['negative/invalid-data-type.json', 'invalid_data'],
  'missing-transaction-id': ['negative/missing-transaction-id.json', 'missing_provider_id'],
  'missing-reference': ['negative/missing-reference.json', 'missing_reference'],
  'invalid-amount': ['negative/invalid-amount.json', 'invalid_amount_format'],
  'invalid-currency': ['negative/invalid-currency.json', 'invalid_currency'],
  'missing-domain': ['negative/missing-domain.json', 'missing_domain'],
  'unexpected-null-values': ['negative/unexpected-null-values.json', 'invalid_provider_id'],
  'malformed-json': ['negative/malformed-json.json', 'malformed_json'],
  'incorrect-envelope': ['negative/incorrect-envelope.json', 'incorrect_envelope'],
  'unsupported-event': ['negative/unsupported-event.json', 'unsupported_event'],
  'unsupported-refund-needs-attention': ['negative/refund-needs-attention-unsupported.json', 'unsupported_event'],
  'missing-refund-transaction-id': ['negative/missing-refund-transaction-id.json', 'missing_transaction_reference'],
  'missing-refund-reference': ['negative/missing-refund-reference.json', 'missing_refund_reference'],
  'refund-reference-wrong-type': ['negative/refund-reference-wrong-type.json', 'invalid_refund_reference'],
  'transaction-reference-wrong-type': ['negative/transaction-reference-wrong-type.json', 'invalid_transaction_reference'],
};
const MAX_UINT64 = (1n << 64n) - 1n;
const MAX_SAFE_AMOUNT = BigInt(Number.MAX_SAFE_INTEGER);
const FINGERPRINT_DOMAIN = Buffer.from('CODERX-PAYSTACK-DELIVERY-FINGERPRINT\0v1', 'utf8');
const EXPECTED_FINGERPRINT_VECTOR = '15ee81231161c89f4b2b5aa4671a144f1d36468337c8d7e359f093b6142da50f';
let assertions = 0;

const check = async (label, fn) => {
  await fn();
  assertions += 1;
  console.log(`PASS ${label}`);
};
const fixture = async (name) => new Uint8Array(await readFile(path.join(FIXTURE_ROOT, name)));
const utf8 = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest();
const encodeLengthPrefixed = (value) => {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.byteLength);
  return Buffer.concat([length, bytes]);
};

// Test-only fixture scanner: extracts a direct scalar token from our deliberately
// flat synthetic `data` objects. It is not a general JSON parser and is not used
// by application code. Production needs a lossless JSON token parser.
const rawDataObject = (rawText) => {
  const match = /"data"\s*:\s*\{([\s\S]*?)\}/.exec(rawText);
  return match?.[1] ?? null;
};
const rawDataScalar = (rawText, name) => {
  const data = rawDataObject(rawText);
  if (data === null) return null;
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|,)\\s*"${escapedName}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?|null|true|false)`).exec(data);
  return match?.[1] ?? null;
};
const decimalIdentifier = (token) => {
  if (token === null) return { ok: false, reason: 'missing' };
  let digits;
  if (/^"[0-9]+"$/.test(token)) digits = JSON.parse(token);
  else if (/^[0-9]+$/.test(token)) digits = token;
  else return { ok: false, reason: 'invalid' };
  if (!/^[1-9][0-9]*$/.test(digits) || BigInt(digits) > MAX_UINT64) return { ok: false, reason: 'invalid' };
  return { ok: true, decimal: digits };
};

// A deliberately small fixture-contract validator. Do not import into the app.
const validateFixture = (rawBytes) => {
  let text;
  let envelope;
  try {
    text = utf8(rawBytes);
    envelope = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'malformed_json' };
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { ok: false, reason: 'incorrect_envelope' };
  }
  if (typeof envelope.event !== 'string' || !envelope.event.trim()) return { ok: false, reason: 'missing_event' };
  if (envelope.event === 'charge.failed' || envelope.event === 'refund.needs-attention') {
    return { ok: false, reason: 'unsupported_event' };
  }
  if (!Object.hasOwn(POSITIVE, envelope.event)) return { ok: false, reason: 'unknown_event' };
  if (!Object.hasOwn(envelope, 'data')) return { ok: false, reason: 'missing_data' };
  if (!envelope.data || typeof envelope.data !== 'object' || Array.isArray(envelope.data)) {
    return { ok: false, reason: 'invalid_data' };
  }

  const data = envelope.data;
  const isRefund = envelope.event.startsWith('refund.');
  let providerTransactionId;
  let transactionReference;
  let refundReference;
  if (isRefund) {
    if (!Object.hasOwn(data, 'transaction_reference')) return { ok: false, reason: 'missing_transaction_reference' };
    if (typeof data.transaction_reference !== 'string' || !data.transaction_reference.trim()) {
      return { ok: false, reason: 'invalid_transaction_reference' };
    }
    transactionReference = data.transaction_reference;
    if (!Object.hasOwn(data, 'refund_reference')) return { ok: false, reason: 'missing_refund_reference' };
    if (data.refund_reference !== null
      && (typeof data.refund_reference !== 'string' || !data.refund_reference.trim())) {
      return { ok: false, reason: 'invalid_refund_reference' };
    }
    refundReference = data.refund_reference;
  } else {
    const id = decimalIdentifier(rawDataScalar(text, 'id'));
    if (!id.ok) return { ok: false, reason: id.reason === 'missing' ? 'missing_provider_id' : 'invalid_provider_id' };
    providerTransactionId = id.decimal;
    if (typeof data.reference !== 'string' || !data.reference.trim()) {
      return { ok: false, reason: 'missing_reference' };
    }
  }

  let amountRepresentation;
  const amountToken = rawDataScalar(text, 'amount');
  if (!isRefund) {
    if (typeof data.amount !== 'number') return { ok: false, reason: 'invalid_amount_type' };
    if (amountToken === null || !/^-?(?:0|[1-9][0-9]*)$/.test(amountToken)) {
      return { ok: false, reason: 'invalid_amount_format' };
    }
    const integer = BigInt(amountToken);
    if (integer <= 0n) return { ok: false, reason: 'invalid_amount' };
    if (integer > MAX_SAFE_AMOUNT) return { ok: false, reason: 'amount_overflow' };
    amountRepresentation = { type: 'json-integer', raw: amountToken, decimal: amountToken };
  } else {
    if (typeof data.amount !== 'string') return { ok: false, reason: 'invalid_amount_type' };
    if (!/^-?[0-9]+$/.test(data.amount)) return { ok: false, reason: 'invalid_amount_format' };
    const integer = BigInt(data.amount);
    if (integer <= 0n) return { ok: false, reason: 'invalid_amount' };
    if (data.amount !== integer.toString()) return { ok: false, reason: 'invalid_amount_format' };
    if (integer > MAX_SAFE_AMOUNT) return { ok: false, reason: 'amount_overflow' };
    amountRepresentation = { type: 'canonical-decimal-string', raw: data.amount, decimal: data.amount };
  }
  if (typeof data.currency !== 'string' || !/^[A-Z]{3}$/.test(data.currency)) {
    return { ok: false, reason: 'invalid_currency' };
  }
  if (typeof data.domain !== 'string' || !data.domain.trim()) return { ok: false, reason: 'missing_domain' };

  if (isRefund && !Object.hasOwn(data, 'status')) return { ok: false, reason: 'missing_status' };
  if (Object.hasOwn(data, 'status')) {
    const expectedStatus = isRefund ? envelope.event.slice('refund.'.length) : 'success';
    if (typeof data.status !== 'string' || data.status !== expectedStatus) {
      return { ok: false, reason: 'conflicting_event_status' };
    }
  }
  return {
    ok: true,
    value: {
      event: envelope.event,
      ...(isRefund
        ? { transactionReference, refundReference }
        : { providerTransactionId, paymentReference: data.reference }),
      amount: amountRepresentation,
      currency: data.currency,
      domain: data.domain,
    },
  };
};

// Test-only identity adjudication illustrates the contract boundary: structural
// validity remains a candidate for API verification, never settlement.
const compareChargeIdentity = (rawBytes, expectedAttempt) => {
  const result = validateFixture(rawBytes);
  if (!result.ok) return { decision: 'manual_review', reason: result.reason };
  if (result.value.event !== 'charge.success'
    || result.value.providerTransactionId !== expectedAttempt.providerTransactionId
    || result.value.paymentReference !== expectedAttempt.reference) {
    return { decision: 'manual_review', reason: 'conflicting_transaction_identity' };
  }
  if (result.value.amount.decimal !== expectedAttempt.amount) {
    return { decision: 'manual_review', reason: 'conflicting_amount' };
  }
  if (result.value.currency !== expectedAttempt.currency) {
    return { decision: 'manual_review', reason: 'conflicting_currency' };
  }
  return { decision: 'requires_authoritative_api_verification' };
};
const compareRefundIdentity = (rawBytes, expectedRefund) => {
  const result = validateFixture(rawBytes);
  if (!result.ok) return { decision: 'manual_review', reason: result.reason };
  if (!result.value.event.startsWith('refund.')) {
    return { decision: 'manual_review', reason: 'not_a_refund_event' };
  }
  if (result.value.refundReference === null) {
    return { decision: 'manual_review', reason: 'provider_refund_reference_pending_or_missing' };
  }
  if (result.value.transactionReference !== expectedRefund.originalTransactionReference
    || result.value.refundReference !== expectedRefund.refundReference) {
    return { decision: 'manual_review', reason: 'conflicting_refund_identity' };
  }
  if (result.value.amount.decimal !== expectedRefund.amount) {
    return { decision: 'manual_review', reason: 'conflicting_amount' };
  }
  if (result.value.currency !== expectedRefund.currency) {
    return { decision: 'manual_review', reason: 'conflicting_currency' };
  }
  // The event fixture does not supply a provider refund ID; API verification
  // must resolve it and bind it to the approved local operation.
  return { decision: 'requires_authoritative_api_verification' };
};

// Local delivery fingerprint test vector. Inputs are explicit; body bytes are
// hashed as read and are never JSON-parsed or reserialized here.
const deliveryFingerprint = (accountIdentity, mode, rawBody) => {
  if (typeof accountIdentity !== 'string' || accountIdentity.length === 0) throw new TypeError('account identity required');
  if (mode !== 'test' && mode !== 'live') throw new TypeError('mode token invalid');
  const bodyDigest = sha256(rawBody);
  const preimage = fingerprintPreimage(accountIdentity, mode, bodyDigest);
  return createHash('sha256').update(preimage).digest('hex');
};

const fingerprintPreimage = (accountIdentity, mode, bodyDigest) => Buffer.concat([
  FINGERPRINT_DOMAIN,
  encodeLengthPrefixed(Buffer.from(accountIdentity, 'utf8')),
  encodeLengthPrefixed(Buffer.from(mode, 'utf8')),
  encodeLengthPrefixed(bodyDigest),
]);
const replaceDataToken = (rawBytes, fieldName, replacementToken) => {
  const text = utf8(rawBytes);
  const oldToken = rawDataScalar(text, fieldName);
  assert.notEqual(oldToken, null, `fixture field ${fieldName} exists`);
  return Buffer.from(text.replace(`\"${fieldName}\":${oldToken}`, `\"${fieldName}\":${replacementToken}`), 'utf8');
};
const loadPositive = async (eventName) => fixture(POSITIVE[eventName]);

for (const [eventName, filename] of Object.entries(POSITIVE)) {
  await check(`supported event fixture validates: ${eventName}`, async () => {
    const raw = await fixture(filename);
    const result = validateFixture(raw);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.value.event, eventName);
  });
}

for (const [name, [filename, expectedReason]] of Object.entries(NEGATIVE)) {
  await check(`negative fixture rejected: ${name}`, async () => {
    const result = validateFixture(await fixture(filename));
    assert.deepEqual(result, { ok: false, reason: expectedReason });
  });
}

await check('amount representation is event-specific and preserved without Number conversion', async () => {
  const charge = validateFixture(await loadPositive('charge.success')).value.amount;
  assert.deepEqual(charge, { type: 'json-integer', raw: '125000', decimal: '125000' });
  for (const eventName of ['refund.pending', 'refund.processing', 'refund.processed', 'refund.failed']) {
    const amount = validateFixture(await loadPositive(eventName)).value.amount;
    assert.deepEqual(amount, { type: 'canonical-decimal-string', raw: '25000', decimal: '25000' }, eventName);
  }
});

await check('amount JSON types are strict for every supported event', async () => {
  const charge = await loadPositive('charge.success');
  assert.deepEqual(validateFixture(replaceDataToken(charge, 'amount', '\"125000\"')),
    { ok: false, reason: 'invalid_amount_type' });
  for (const eventName of ['refund.pending', 'refund.processing', 'refund.processed', 'refund.failed']) {
    const raw = await loadPositive(eventName);
    assert.deepEqual(validateFixture(replaceDataToken(raw, 'amount', '25000')),
      { ok: false, reason: 'invalid_amount_type' }, eventName);
  }
});

await check('charge.success amount boundaries accept the safe maximum and reject invalid JSON-number representations', async () => {
  const raw = await loadPositive('charge.success');
  const maxSafe = validateFixture(replaceDataToken(raw, 'amount', MAX_SAFE_AMOUNT.toString()));
  assert.equal(maxSafe.ok, true);
  assert.deepEqual(maxSafe.value.amount, {
    type: 'json-integer', raw: MAX_SAFE_AMOUNT.toString(), decimal: MAX_SAFE_AMOUNT.toString(),
  });
  const cases = [
    ['0', 'invalid_amount'],
    ['-1', 'invalid_amount'],
    ['12500.5', 'invalid_amount_format'],
    ['1e3', 'invalid_amount_format'],
    [(MAX_SAFE_AMOUNT + 1n).toString(), 'amount_overflow'],
  ];
  for (const [token, reason] of cases) {
    assert.deepEqual(validateFixture(replaceDataToken(raw, 'amount', token)), { ok: false, reason }, token);
  }
});

await check('each supported refund event enforces canonical positive decimal-string amount boundaries', async () => {
  const cases = [
    ['0', 'invalid_amount'],
    ['-1', 'invalid_amount'],
    ['025000', 'invalid_amount_format'],
    ['+1', 'invalid_amount_format'],
    ['1.2', 'invalid_amount_format'],
    ['1e3', 'invalid_amount_format'],
    [(MAX_SAFE_AMOUNT + 1n).toString(), 'amount_overflow'],
  ];
  for (const eventName of ['refund.pending', 'refund.processing', 'refund.processed', 'refund.failed']) {
    const raw = await loadPositive(eventName);
    const maxSafe = validateFixture(replaceDataToken(raw, 'amount', JSON.stringify(MAX_SAFE_AMOUNT.toString())));
    assert.equal(maxSafe.ok, true, eventName);
    assert.deepEqual(maxSafe.value.amount, {
      type: 'canonical-decimal-string', raw: MAX_SAFE_AMOUNT.toString(), decimal: MAX_SAFE_AMOUNT.toString(),
    }, eventName);
    for (const [value, reason] of cases) {
      assert.deepEqual(validateFixture(replaceDataToken(raw, 'amount', JSON.stringify(value))),
        { ok: false, reason }, `${eventName}: ${value}`);
    }
  }
});

await check('provider U64 maximum is preserved as exact decimal text, not Number', async () => {
  const raw = await loadPositive('charge.success');
  const text = utf8(raw);
  assert.equal(rawDataScalar(text, 'id'), '18446744073709551615');
  const exact = decimalIdentifier(rawDataScalar(text, 'id'));
  assert.deepEqual(exact, { ok: true, decimal: '18446744073709551615' });
  const ordinarilyParsed = JSON.parse(text).data.id;
  assert.equal(typeof ordinarilyParsed, 'number');
  assert.notEqual(String(ordinarilyParsed), exact.decimal, 'ordinary JSON.parse loses the exact U64 decimal token');
  assert.equal(BigInt(exact.decimal), MAX_UINT64);
});

await check('decimal-string identifier tokens are retained without numeric coercion', async () => {
  const value = decimalIdentifier('"9007199254740993"');
  assert.deepEqual(value, { ok: true, decimal: '9007199254740993' });
  assert.equal(value.decimal, '9007199254740993');
});

await check('uint64 identifier boundaries and canonical decimal forms reject invalid tokens', async () => {
  const invalidTokens = [
    '0', '01', '-1', '1e3', (MAX_UINT64 + 1n).toString(),
    '\"0\"', '\"01\"', '\"-1\"', '\"+1\"', '\"1.0\"', '\"1e3\"', '\"\"',
  ];
  for (const token of invalidTokens) {
    assert.deepEqual(decimalIdentifier(token), { ok: false, reason: 'invalid' }, `reject ${token}`);
  }
  assert.deepEqual(decimalIdentifier('18446744073709551615'), {
    ok: true, decimal: '18446744073709551615',
  });
  assert.deepEqual(decimalIdentifier('\"18446744073709551615\"'), {
    ok: true, decimal: '18446744073709551615',
  });
  assert.deepEqual(decimalIdentifier('\"9007199254740993\"'), {
    ok: true, decimal: '9007199254740993',
  });
});

await check('charge transaction ID and payment reference remain distinct identities', async () => {
  const raw = await loadPositive('charge.success');
  const parsed = validateFixture(raw);
  assert.equal(parsed.value.providerTransactionId, '18446744073709551615');
  assert.equal(parsed.value.paymentReference, 'SYN-CHG-R32-001');
  const expected = { providerTransactionId: '18446744073709551615', reference: 'SYN-CHG-R32-001' };
  assert.equal(parsed.value.providerTransactionId, expected.providerTransactionId);
  assert.equal(parsed.value.paymentReference, expected.reference);
});

await check('conflicting charge identity is unresolved against the immutable local attempt', async () => {
  const raw = await fixture('negative/conflicting-transaction-identity.json');
  const expectedAttempt = { providerTransactionId: '42', reference: 'SYN-CHG-R32-001' };
  assert.deepEqual(compareChargeIdentity(raw, expectedAttempt), {
    decision: 'manual_review', reason: 'conflicting_transaction_identity',
  });
});

await check('refund identity mismatch is manual review and refund reference is not invented', async () => {
  const raw = await fixture('negative/conflicting-refund-identity.json');
  const expectedApprovedRefund = {
    refundReference: 'SYN-RFD-R32-001',
    originalTransactionReference: 'SYN-CHG-R32-001',
    amount: '25000',
    currency: 'GHS',
  };
  assert.deepEqual(compareRefundIdentity(raw, expectedApprovedRefund), {
    decision: 'manual_review', reason: 'conflicting_refund_identity',
  });
  const parsed = validateFixture(raw);
  assert.equal(parsed.ok, true);
  assert.equal(Object.hasOwn(parsed.value, 'providerRefundId'), false);
  assert.equal(typeof expectedApprovedRefund.originalTransactionReference, 'string');
});

await check('otherwise-valid charge amount mismatch is unresolved manual review', async () => {
  const raw = await fixture('negative/conflicting-charge-amount.json');
  assert.deepEqual(compareChargeIdentity(raw, {
    providerTransactionId: '18446744073709551615',
    reference: 'SYN-CHG-R32-001',
    amount: '125000',
    currency: 'GHS',
  }), { decision: 'manual_review', reason: 'conflicting_amount' });
});

await check('otherwise-valid refund amount and currency mismatches are unresolved manual review', async () => {
  const expected = {
    refundReference: 'SYN-RFD-R32-001',
    originalTransactionReference: 'SYN-CHG-R32-001',
    amount: '25000',
    currency: 'GHS',
  };
  assert.deepEqual(compareRefundIdentity(await fixture('negative/refund-amount-mismatch.json'), expected), {
    decision: 'manual_review', reason: 'conflicting_amount',
  });
  assert.deepEqual(compareRefundIdentity(await fixture('negative/refund-currency-mismatch.json'), expected), {
    decision: 'manual_review', reason: 'conflicting_currency',
  });
});

await check('matching charge identity remains an API-verification candidate, not settlement', async () => {
  const raw = await loadPositive('charge.success');
  assert.deepEqual(compareChargeIdentity(raw, {
    providerTransactionId: '18446744073709551615',
    reference: 'SYN-CHG-R32-001',
    amount: '125000',
    currency: 'GHS',
  }), { decision: 'requires_authoritative_api_verification' });
});

await check('missing original refund transaction identity maps to unresolved manual review', async () => {
  const raw = await fixture('negative/missing-refund-transaction-id.json');
  assert.deepEqual(compareRefundIdentity(raw, {
    refundReference: 'SYN-RFD-R32-001',
    originalTransactionReference: 'SYN-CHG-R32-001',
    amount: '25000',
    currency: 'GHS',
  }), { decision: 'manual_review', reason: 'missing_transaction_reference' });
});

await check('refund identity fields with wrong types remain unresolved manual review', async () => {
  const expected = {
    refundReference: 'SYN-RFD-R32-001',
    originalTransactionReference: 'SYN-CHG-R32-001',
    amount: '25000',
    currency: 'GHS',
  };
  const wrongRefundReference = await fixture('negative/refund-reference-wrong-type.json');
  const wrongOriginalReference = await fixture('negative/transaction-reference-wrong-type.json');
  assert.deepEqual(compareRefundIdentity(wrongRefundReference, expected), {
    decision: 'manual_review', reason: 'invalid_refund_reference',
  });
  assert.deepEqual(compareRefundIdentity(wrongOriginalReference, expected), {
    decision: 'manual_review', reason: 'invalid_transaction_reference',
  });
});

await check('refund pending with null refund_reference remains unresolved', async () => {
  const raw = await loadPositive('refund.pending');
  assert.deepEqual(compareRefundIdentity(raw, {
    refundReference: 'SYN-RFD-R32-001',
    originalTransactionReference: 'SYN-CHG-R32-001',
    amount: '25000',
    currency: 'GHS',
  }), { decision: 'manual_review', reason: 'provider_refund_reference_pending_or_missing' });
});

await check('matching refund references still require authoritative verification and provider refund ID resolution', async () => {
  const raw = await loadPositive('refund.processed');
  const decision = compareRefundIdentity(raw, {
    refundReference: 'SYN-RFD-R32-001',
    originalTransactionReference: 'SYN-CHG-R32-001',
    amount: '25000',
    currency: 'GHS',
  });
  assert.deepEqual(decision, { decision: 'requires_authoritative_api_verification' });
  const value = validateFixture(raw).value;
  assert.equal(Object.hasOwn(value, 'providerRefundId'), false);
});

await check('refund status is required by the fixture profile and must match the event', async () => {
  const raw = await loadPositive('refund.processed');
  const missing = Buffer.from(utf8(raw).replace('"status":"processed",', ''), 'utf8');
  const conflicting = Buffer.from(utf8(raw).replace('"status":"processed"', '"status":"pending"'), 'utf8');
  assert.deepEqual(validateFixture(missing), { ok: false, reason: 'missing_status' });
  assert.deepEqual(validateFixture(conflicting), { ok: false, reason: 'conflicting_event_status' });
});

await check('refund lifecycle fixtures preserve reference continuity without assuming provider IDs', async () => {
  const lifecycle = ['refund.pending', 'refund.processing', 'refund.processed', 'refund.failed'];
  const values = await Promise.all(lifecycle.map(loadPositive));
  const parsed = values.map((raw) => validateFixture(raw).value);
  assert.equal(new Set(parsed.map((value) => value.transactionReference)).size, 1);
  assert.deepEqual(parsed.map((value) => value.refundReference), [null, null, 'SYN-RFD-R32-001', 'SYN-RFD-R32-001']);
  assert.equal(new Set(parsed.map((value) => `${value.amount.decimal}:${value.currency}`)).size, 1);
});

await check('optional status may be absent and unknown synthetic extension fields are ignored', async () => {
  const raw = await loadPositive('charge.success');
  let text = utf8(raw).replace(',"status":"success"', '');
  text = text.replace(/}}$/, ',"fixture_extension":{"synthetic_only":true}}}');
  const result = validateFixture(Buffer.from(text, 'utf8'));
  assert.equal(result.ok, true, JSON.stringify(result));
});

await check('identical raw delivery bytes produce stable account-scoped local fingerprint', async () => {
  const first = await loadPositive('charge.success');
  const duplicate = await fixture('negative/duplicate-delivery.json');
  assert.deepEqual(duplicate, first);
  const left = deliveryFingerprint('acct_verified_synthetic_A', 'test', first);
  const right = deliveryFingerprint('acct_verified_synthetic_A', 'test', duplicate);
  assert.equal(left, EXPECTED_FINGERPRINT_VECTOR);
  assert.equal(right, left);
});

await check('different verified provider accounts and modes are isolated', async () => {
  const raw = await loadPositive('charge.success');
  const baseline = deliveryFingerprint('acct_verified_synthetic_A', 'test', raw);
  assert.notEqual(deliveryFingerprint('acct_verified_synthetic_B', 'test', raw), baseline);
  assert.notEqual(deliveryFingerprint('acct_verified_synthetic_A', 'live', raw), baseline);
});

await check('different exact raw body bytes yield a different fingerprint', async () => {
  const raw = await loadPositive('charge.success');
  const changed = Buffer.from(`${utf8(raw)} `, 'utf8');
  assert.notDeepEqual(changed, raw);
  assert.notEqual(deliveryFingerprint('acct_verified_synthetic_A', 'test', changed),
    deliveryFingerprint('acct_verified_synthetic_A', 'test', raw));
});

await check('same JSON with different byte formatting validates but fingerprints differently', async () => {
  const raw = await loadPositive('charge.success');
  const reformatted = Buffer.from(utf8(raw).replaceAll(',', ', '), 'utf8');
  assert.deepEqual(JSON.parse(utf8(reformatted)), JSON.parse(utf8(raw)));
  assert.equal(validateFixture(reformatted).ok, true);
  assert.notEqual(deliveryFingerprint('acct_verified_synthetic_A', 'test', reformatted),
    deliveryFingerprint('acct_verified_synthetic_A', 'test', raw));
});

await check('fingerprint length prefixes separate adversarial adjacent fields and count UTF-8 bytes', async () => {
  const digest = sha256(Buffer.from('synthetic body', 'utf8'));
  const leftAccount = 'x';
  const leftMode = 'test';
  const rightAccount = 'xt';
  const rightMode = 'est';
  assert.equal(leftAccount + leftMode, rightAccount + rightMode,
    'unframed adjacent account/mode fields would be ambiguous');
  const left = fingerprintPreimage(leftAccount, leftMode, digest);
  const right = fingerprintPreimage(rightAccount, rightMode, digest);
  assert.notDeepEqual(left, right, 'length framing must distinguish the ambiguous split');
  assert.deepEqual(left.subarray(0, FINGERPRINT_DOMAIN.length), FINGERPRINT_DOMAIN,
    'the established domain separator remains the preimage prefix');
  assert.equal(left.readUInt32BE(FINGERPRINT_DOMAIN.length), Buffer.byteLength(leftAccount, 'utf8'));
  const modeLengthOffset = FINGERPRINT_DOMAIN.length + 4 + Buffer.byteLength(leftAccount, 'utf8');
  assert.equal(left.readUInt32BE(modeLengthOffset), Buffer.byteLength(leftMode, 'utf8'));
  const unicode = fingerprintPreimage('é', 'test', digest);
  assert.equal(unicode.readUInt32BE(FINGERPRINT_DOMAIN.length), 2,
    'prefix stores UTF-8 byte length, not JavaScript character count');
});

await check('fingerprint encoding rejects ambiguous mode and empty account identity inputs', async () => {
  const raw = await loadPositive('charge.success');
  assert.throws(() => deliveryFingerprint('', 'test', raw), /account identity/);
  assert.throws(() => deliveryFingerprint('acct_verified_synthetic_A', 'production', raw), /mode token/);
});

console.log(`\n${assertions} focused R3.2 webhook contract assertions passed.`);
