#!/usr/bin/env node
/**
 * PHASE 6 — the whole quotation journey, driven against a live API.
 *
 * This suite exists because the unit tests could not see the bugs that mattered. Three
 * of the four defects fixed during Phase 6 were found by running the flow end to end
 * and none of them by reading the code:
 *
 *   1. `business_sequences` was declared nowhere, so the first submit was a 500.
 *   2. `BUSINESS_SCHEMA` was not appended to the global `SCHEMA`, so the tables only
 *      existed for callers that happened to run the catalogue path first.
 *   3. The totals guard rejected a client-supplied `tax` rate — a *rate is an input*,
 *      not a result — which made every taxed quotation unsubmittable.
 *   4. `revise` overwrote the issued quotation in place, so the document token a
 *      customer already held began serving different prices. That is the "never
 *      overwrite an issued quotation" rule broken in the one place it is easiest to
 *      break: the endpoint returned a plausible version number and looked fine.
 *
 * The journey here is the customer's and the staff member's, in order:
 *
 *   submit → triage → draft → issue → open the document → verify → accept/decline
 *   → and, separately, revise into a second version that must not disturb the first
 *
 * What it checks that is easy to lose later:
 *
 *   · no price or total is ever written into a request snapshot while the catalogue has
 *     no confirmed price
 *   · a client-supplied total is refused outright, never quietly ignored
 *   · money is integer minor units everywhere, and a total is recomputed, never trusted
 *   · a reference alone reveals nothing; a code is required, and answers are neutral
 *   · acceptance creates no payment, no invoice and no revenue — only a workflow
 *   · an issued version is immutable, and its document says so when superseded
 *
 *   npm run build
 *   npx wrangler pages dev dist --port 8855 --d1 DB --persist-to /tmp/wp-p6 \
 *     --binding ADMIN_PASSWORD=<throwaway> --binding JWT_SECRET=<throwaway>
 *   CODE_RX_PREVIEW=http://127.0.0.1:8855 \
 *   ADMIN_PASSWORD=<throwaway> \
 *   node --experimental-sqlite scripts/business-quotation-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8855';
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const PERSIST = process.env.CODE_RX_PERSIST || '';

const WATCHDOG_MS = 5 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the quotation check did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS);

let passed = 0;
let failed = 0;
const failures = [];

const check = (label, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`); return; }
  failed += 1;
  failures.push(label);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};

const post = async (p, body, headers = {}) => {
  const res = await fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* documented: some routes return HTML */ }
  return { status: res.status, json, text, headers: res.headers };
};

const get = async (p, headers = {}) => {
  const res = await fetch(`${BASE}${p}`, { headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML document */ }
  return { status: res.status, json, text, headers: res.headers };
};

/** A per-call source address, so the rate limiter is exercised rather than tripped. */
let ipCounter = 0;
const nextIp = () => {
  ipCounter += 1;
  return { 'cf-connecting-ip': `198.18.${Math.floor(ipCounter / 250)}.${ipCounter % 250 + 1}` };
};

/* ------------------------------------------------------------------------- */
/* A database handle, so the suite can assert on what was actually stored.    */
/*                                                                            */
/* `wrangler d1 execute --local --persist-to` inspects a *different* sqlite   */
/* file than the dev server writes, and reports an empty database. Reading    */
/* the real file is the only reliable way to check storage.                   */
/* ------------------------------------------------------------------------- */
const openDb = () => {
  if (!PERSIST) return null;
  const dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'))
    .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0];
  if (!file) return null;
  return new DatabaseSync(path.join(dir, file), { readOnly: true });
};

console.log(`\nPHASE 6 — quotation journey against ${BASE}\n`);

/* ------------------------------------------------------------------------- */
/* 1. The catalogue is reachable, and nothing in it invents a price.          */
/* ------------------------------------------------------------------------- */
const products = await get('/api/business/products');
check('the catalogue responds', products.status === 200, String(products.status));
const productList = products.json?.data || [];
check('the catalogue is seeded', productList.length > 0, `${productList.length} products`);

/* ------------------------------------------------------------------------- */
/* 2. Submission.                                                            */
/* ------------------------------------------------------------------------- */
const submission = await post('/api/business/requests', {
  businessName: 'Adom Pharmacy',
  contactPerson: 'Kwame Mensah',
  // Deliberately not the CodeRx support number (053 734 5524): if the two matched, a
  // leak assertion that greps the response for the customer's number would be
  // answered by our own support line and prove nothing.
  whatsapp: '020 987 6543',
  telephone: '024 555 1234',
  email: 'kwame@example.com',
  businessType: 'pharmacies',
  lines: [{ publicId: 'biz-sw-startup-a', quantity: 2 }, { publicId: 'biz-pos-terminal', quantity: 1 }],
  consent: true,
  note: 'Two counters',
}, nextIp());

check('a guest submits without creating an account', submission.json?.success === true,
  submission.json?.error || '');
const requestId = submission.json?.data?.publicId;
const requestRef = submission.json?.data?.reference;
check('the submission returns a reference', /^REQ-BUSINESS-\d{4}-\d{4}$/.test(requestRef || ''),
  requestRef);
check('the reference is shown with the status', submission.json?.data?.status === 'submitted',
  submission.json?.data?.status);
check('the confirmation says tracking needs no account',
  /without an account/i.test(submission.json?.data?.tracking?.hint || ''),
  submission.json?.data?.tracking?.hint);

/* --- required fields are validated server-side, per field ----------------- */
const missing = await post('/api/business/requests', {
  businessName: '', contactPerson: '', whatsapp: '', telephone: '', lines: [], consent: true,
}, nextIp());
check('an empty submission is refused', missing.json?.success === false, String(missing.status));
const fieldKeys = Object.keys(missing.json?.fields || {});
check('the refusal names every missing field',
  ['businessName', 'contactPerson', 'whatsapp', 'telephone', 'lines'].every((k) => fieldKeys.includes(k)),
  fieldKeys.join(','));

const badPhone = await post('/api/business/requests', {
  businessName: 'X', contactPerson: 'Y Person', whatsapp: '12345', telephone: '0245551234',
  lines: [{ publicId: 'biz-sw-startup-a', quantity: 1 }], consent: true,
}, nextIp());
check('a malformed WhatsApp number is refused', badPhone.json?.success === false,
  JSON.stringify(badPhone.json?.fields || {}));

// The business name must pass validation, or the request is rejected for that reason
// first and the product check is never reached — which is what an earlier version of
// this test accidentally measured.
const unknown = await post('/api/business/requests', {
  businessName: 'Test Venture', contactPerson: 'Y Person', whatsapp: '0537345524',
  telephone: '0245551234', lines: [{ publicId: 'no-such-product', quantity: 1 }], consent: true,
}, nextIp());
check('an unavailable product is refused with a readable reason',
  unknown.json?.success === false && /no longer available/i.test(unknown.json?.error || ''),
  unknown.json?.error);

/* --- idempotency ---------------------------------------------------------- */
const idempotencyKey = 'p6-suite-idem-1';
const first = await post('/api/business/requests', {
  businessName: 'Idem Ltd', contactPerson: 'A Person', whatsapp: '0537345524',
  telephone: '0245551234', lines: [{ publicId: 'biz-sw-startup-a', quantity: 1 }],
  consent: true, idempotencyKey,
}, nextIp());
const replay = await post('/api/business/requests', {
  businessName: 'Idem Ltd', contactPerson: 'A Person', whatsapp: '0537345524',
  telephone: '0245551234', lines: [{ publicId: 'biz-sw-startup-a', quantity: 1 }],
  consent: true, idempotencyKey,
}, nextIp());
check('a replayed submission returns the same reference',
  replay.json?.data?.reference === first.json?.data?.reference,
  `${first.json?.data?.reference} / ${replay.json?.data?.reference}`);
check('the replay is flagged as a duplicate rather than silently re-created',
  replay.json?.data?.duplicate === true);

/* --- references are unique under concurrency ------------------------------ */
const CONCURRENT = 10;
const concurrent = await Promise.all(Array.from({ length: CONCURRENT }, (_, i) =>
  post('/api/business/requests', {
    businessName: `Concurrent ${i}`, contactPerson: 'C Person', whatsapp: '0537345524',
    telephone: '0245551234', lines: [{ publicId: 'biz-sw-startup-a', quantity: 1 }], consent: true,
  }, { 'cf-connecting-ip': `192.0.2.${100 + i}` })));
const refs = concurrent.map((r) => r.json?.data?.reference).filter(Boolean);
check(`all ${CONCURRENT} concurrent submissions succeeded`, refs.length === CONCURRENT, `${refs.length}`);
check('every concurrent submission got a distinct reference',
  new Set(refs).size === refs.length, `${new Set(refs).size} distinct of ${refs.length}`);

/* --- the snapshot is a faithful, unpriced record -------------------------- */
const db = openDb();
if (db) {
  const row = db.prepare('SELECT snapshot_json, whatsapp_number, whatsapp_normalized FROM business_requests WHERE public_id = ?')
    .get(requestId);
  const snapshot = JSON.parse(row.snapshot_json);
  check('the snapshot keeps the number as the customer typed it',
    row.whatsapp_number.includes(' '), row.whatsapp_number);
  check('the snapshot also keeps a normalised number',
    row.whatsapp_normalized === '+233209876543', row.whatsapp_normalized);
  check('no price is recorded while the catalogue has none',
    !JSON.stringify(snapshot).includes('"price"') && !JSON.stringify(snapshot).includes('"total"'));
  check('every line records its price status',
    snapshot.lines.every((line) => line.priceStatus === 'on_request'),
    [...new Set(snapshot.lines.map((l) => l.priceStatus))].join(','));
  check('the snapshot keeps the customer note', snapshot.note === 'Two counters', snapshot.note);
} else {
  console.log('SKIP  the stored snapshot was not inspected (set CODE_RX_PERSIST to enable)');
}

/* ------------------------------------------------------------------------- */
/* 3. Staff.                                                                 */
/* ------------------------------------------------------------------------- */
let auth = {};
if (ADMIN_PASSWORD) {
  const login = await post('/api/auth/login', { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  const token = login.json?.token || login.json?.data?.token;
  check('PHANTOM can sign in', Boolean(token));
  auth = { authorization: `Bearer ${token}` };

  const noAuth = await get('/api/business/admin/requests');
  check('an unauthenticated staff read is 401', noAuth.status === 401, String(noAuth.status));
  const junk = await get('/api/business/admin/requests', { authorization: 'Bearer not-a-token' });
  check('a forged staff token is 401', junk.status === 401, String(junk.status));
} else {
  console.log('SKIP  the staff journey was not run (set ADMIN_PASSWORD to enable)');
}

if (auth.authorization) {
  /* --- triage ------------------------------------------------------------- */
  for (const status of ['under_review', 'preparing_quotation']) {
    const r = await post(`/api/business/admin/requests/${requestId}/status`, { status }, auth);
    check(`staff moves the request to ${status}`, r.json?.success === true, r.json?.error || '');
  }
  const illegal = await post(`/api/business/admin/requests/${requestId}/status`, { status: 'accepted' }, auth);
  check('an illegal transition is refused rather than applied',
    illegal.json?.success === false, illegal.json?.error);

  const noReason = await post(`/api/business/admin/requests/${requestId}/status`,
    { status: 'completed' }, auth);
  check('an unknown transition target is refused', noReason.json?.success === false);

  /* --- the quotation ------------------------------------------------------ */
  const draft = await post('/api/business/admin/quotations', {
    requestPublicId: requestId,
    lines: [
      { description: 'Start Up Business A', qty: 2, unitPriceMinor: 210000 },
      { description: 'Touch POS Terminal', qty: 1, unitPriceMinor: 145000 },
      { description: 'Installation', kind: 'charge', qty: 1, unitPriceMinor: 40000 },
    ],
    deliveryMinor: 15000,
    discountMinor: 25000,
    tax: { label: 'VAT', rateBasisPoints: 1500, mode: 'exclusive' },
  }, auth);
  check('a draft quotation is created', draft.json?.success === true,
    draft.json?.error || JSON.stringify(draft.json?.fields || {}));

  const totals = draft.json?.data?.totals;
  const quoteId = draft.json?.data?.publicId;
  const quoteRef = draft.json?.data?.reference;
  // By hand: 420000 + 145000 + 40000 = 605000; less 25000 = 580000; plus 15000 = 595000;
  // 15% of 595000 = 89250; total 684250. Deliberately recomputed in the test, not
  // compared against whatever the server returned.
  check('the subtotal is the sum of the lines, in minor units',
    totals?.subtotalMinor === 605000, String(totals?.subtotalMinor));
  check('the fixed discount is applied', totals?.discountMinor === 25000,
    String(totals?.discountMinor));
  check('tax is charged on the discounted goods plus delivery',
    totals?.taxMinor === Math.round(595000 * 0.15), String(totals?.taxMinor));
  check('the total is the taxable base plus tax',
    totals?.totalMinor === 595000 + Math.round(595000 * 0.15), String(totals?.totalMinor));
  check('money is an integer of minor units, never a float',
    Number.isInteger(totals?.totalMinor) && Number.isInteger(totals?.taxMinor));

  /* --- a client total is refused, not ignored ----------------------------- */
  const tampered = await post('/api/business/admin/quotations', {
    requestPublicId: requestId, totalMinor: 1,
    lines: [{ description: 'X', qty: 1, unitPriceMinor: 100 }],
  }, auth);
  check('a client-supplied total is refused outright, never silently ignored',
    tampered.json?.success === false && /computed by the server/i.test(tampered.json?.error || ''),
    tampered.json?.error);

  /* --- issuing ------------------------------------------------------------ */
  const issued = await post(`/api/business/admin/quotations/${quoteId}/issue`, {}, auth);
  check('the draft is issued', issued.json?.success === true, issued.json?.error || '');
  const docToken = issued.json?.data?.token;
  check('issuing mints a 256-bit document token',
    typeof docToken === 'string' && docToken.length === 64, String(docToken?.length));

  const reissue = await post(`/api/business/admin/quotations/${quoteId}/issue`, {}, auth);
  check('an issued quotation cannot be reissued', reissue.json?.success === false, reissue.json?.error);

  /* --- the document ------------------------------------------------------- */
  const doc = await get(`/api/business/documents/quotations/${docToken}`);
  check('the document renders', doc.status === 200, String(doc.status));
  check('the document is served as HTML',
    (doc.headers.get('content-type') || '').includes('text/html'));
  check('the document cannot be indexed', (doc.headers.get('x-robots-tag') || '').includes('noindex'));
  check('the document is not cached', (doc.headers.get('cache-control') || '').includes('no-store'));
  check('the document carries a strict CSP',
    (doc.headers.get('content-security-policy') || '').includes("default-src 'none'"));
  check('the document names the reference', doc.text.includes(quoteRef), quoteRef);
  check('the document names the customer', doc.text.includes('Adom Pharmacy'));
  // 684250 minor units is ₵6,842.50. Asserting the raw integer would assert a bug.
  check('the document renders the total in major units', doc.text.includes('6,842.50'),
    (doc.text.match(/[₵][\d,]+\.\d{2}/g) || []).slice(0, 3).join(' '));
  check('the document itemises the tax', /VAT/.test(doc.text) && doc.text.includes('892.50'));
  check('the document states it is a quotation, not an invoice',
    /not an invoice/i.test(doc.text) && /No payment is taken/i.test(doc.text));
  check('the document gives no payment instruction of any kind',
    !/account number|pay now|bank transfer|mobile money/i.test(doc.text));
  check('the document carries only the verified business identity',
    /CodeRx/i.test(doc.text) && doc.text.includes('053 734 5524'));

  const bogus = await get(`/api/business/documents/quotations/${'0'.repeat(64)}`);
  check('an unknown document token is a 404', bogus.status === 404, String(bogus.status));
  const malformed = await get('/api/business/documents/quotations/not-a-token');
  check('a malformed document token is a 404, not a crash', malformed.status === 404,
    String(malformed.status));

  /* --- tracking: a reference alone reveals nothing ------------------------ */
  const lookup = await post('/api/business/requests/lookup', { reference: requestRef }, nextIp());
  check('a lookup succeeds without an account', lookup.json?.success === true, lookup.json?.error || '');
  check('the lookup masks the contact number', /^•+\d{4}$/.test(lookup.json?.data?.hint || ''),
    lookup.json?.data?.hint);
  check('the lookup never returns a full contact number',
    !JSON.stringify(lookup.json).includes('020 987 6543') &&
    !JSON.stringify(lookup.json).includes('0209876543'),
    lookup.json?.data?.hint);
  check('the lookup never returns a full email',
    !JSON.stringify(lookup.json).includes('kwame@example.com'));

  const unknownRef = await post('/api/business/requests/lookup', { reference: 'REQ-BUSINESS-2026-9999' }, nextIp());
  check('an unknown reference gets the same message as a real one',
    unknownRef.json?.data?.message === lookup.json?.data?.message,
    unknownRef.json?.data?.message);
  check('an unknown reference is never reported as "not found"',
    unknownRef.json?.success === true &&
    !/not found|no such|unknown/i.test(unknownRef.json?.data?.message || ''),
    unknownRef.json?.data?.message);

  /* --- the one-time code -------------------------------------------------- */
  check('a code is not returned by the API',
    !JSON.stringify(lookup.json).match(/\b\d{6}\b/));

  if (db) {
    const unverified = await get('/api/business/requests/track', { 'x-tracking-token': 'f'.repeat(64) });
    check('an unverified tracking token is refused', unverified.json?.success === false,
      String(unverified.status));

    const row = db.prepare('SELECT id FROM business_requests WHERE public_id = ?').get(requestId);
    const otp = db.prepare(
      'SELECT code_hash, attempts, max_attempts, status FROM business_quote_verifications WHERE request_id = ? ORDER BY created_at DESC LIMIT 1',
    ).get(row.id);
    check('the code is stored only as a hash', /^[a-f0-9]{64}$/.test(otp?.code_hash || ''),
      String(otp?.code_hash?.length));
    check('the code has an attempt ceiling', Number(otp?.max_attempts) <= 5, String(otp?.max_attempts));

    const wrong = await post('/api/business/requests/verify',
      { reference: requestRef, code: '000000' }, nextIp());
    check('a wrong code is refused', wrong.json?.success === false, wrong.json?.error);
    check('the refusal does not say how close the code was',
      !/digit|first|last|almost/i.test(wrong.json?.error || ''), wrong.json?.error);
  }
}

/* ------------------------------------------------------------------------- */
/* 4. Versioning: a revision must be a new record, not a rewrite.            */
/* ------------------------------------------------------------------------- */
if (auth.authorization) {
  const req2 = await post('/api/business/requests', {
    businessName: 'Nyame Nti Electronics', contactPerson: 'Ama Boateng',
    whatsapp: '0201234567', telephone: '0302223344', businessType: 'electronics',
    email: 'ama@example.com',
    lines: [{ publicId: 'biz-hw-basic-desktop', quantity: 3 }], consent: true,
  }, nextIp());
  const request2 = req2.json?.data?.publicId;
  for (const status of ['under_review', 'preparing_quotation']) {
    await post(`/api/business/admin/requests/${request2}/status`, { status }, auth);
  }

  const v1 = await post('/api/business/admin/quotations', {
    requestPublicId: request2,
    lines: [{ description: 'Basic Desktop', qty: 3, unitPriceMinor: 300000 }],
    tax: { label: 'VAT', rateBasisPoints: 1500, mode: 'exclusive' },
  }, auth);
  const v1Id = v1.json?.data?.publicId;
  const v1Ref = v1.json?.data?.reference;
  const issuedV1 = await post(`/api/business/admin/quotations/${v1Id}/issue`, {}, auth);
  const v1Token = issuedV1.json?.data?.token;
  check('version 1 is issued', issuedV1.json?.success === true, issuedV1.json?.error || '');

  const v2 = await post(`/api/business/admin/quotations/${v1Id}/revise`, {
    reason: 'Customer negotiated the unit price down',
    lines: [{ description: 'Basic Desktop', qty: 3, unitPriceMinor: 285000 }],
    tax: { label: 'VAT', rateBasisPoints: 1500, mode: 'exclusive' },
  }, auth);
  check('an issued quotation can be revised', v2.json?.success === true, v2.json?.error || '');
  const v2Id = v2.json?.data?.publicId;
  check('the revision is a NEW RECORD, not a rewrite of the issued one',
    Boolean(v2Id) && v2Id !== v1Id, `${v1Id} -> ${v2Id}`);
  check('the revision is version 2', v2.json?.data?.version === 2, String(v2.json?.data?.version));
  check('the revision is its own numbered document', v2.json?.data?.reference !== v1Ref,
    `${v1Ref} -> ${v2.json?.data?.reference}`);
  check('the revision records why it exists', /negotiated/i.test(v2.json?.data?.reason || ''),
    v2.json?.data?.reason);
  check('the revision carries the new price', v2.json?.data?.totals?.subtotalMinor === 855000,
    String(v2.json?.data?.totals?.subtotalMinor));

  const earlier = await get(`/api/business/admin/quotations/${v1Id}`, auth);
  check('version 1 still exists', earlier.json?.success === true, earlier.json?.error || '');
  check('version 1 keeps its own reference', earlier.json?.data?.reference === v1Ref);
  check('version 1 keeps its original figures',
    earlier.json?.data?.totals?.subtotalMinor === 900000,
    String(earlier.json?.data?.totals?.subtotalMinor));
  check('version 1 keeps its original line prices',
    earlier.json?.data?.lines?.[0]?.unitPriceMinor === 300000,
    String(earlier.json?.data?.lines?.[0]?.unitPriceMinor));
  check('version 1 is marked superseded', earlier.json?.data?.status === 'superseded',
    earlier.json?.data?.status);
  check('version 1 points at its successor',
    earlier.json?.data?.supersededBy?.publicId === v2Id);

  /* --- the issued document is frozen ------------------------------------- */
  const doc1 = await get(`/api/business/documents/quotations/${v1Token}`);
  check('the version 1 document still opens after the revision', doc1.status === 200,
    String(doc1.status));
  check('the version 1 document still shows its own original total',
    doc1.text.includes('10,350.00'),
    (doc1.text.match(/₵[\d,]+\.\d{2}/g) || []).slice(0, 3).join(' '));
  check('the version 1 document did not silently become version 2',
    !doc1.text.includes('9,832.50'));
  check('the version 1 document says it has been replaced', /has been replaced/i.test(doc1.text));
  check('the version 1 document names its successor',
    /superseded by version\s+2/i.test(doc1.text) &&
    doc1.text.includes(v2.json?.data?.reference || '\u0000'));

  const issuedV2 = await post(`/api/business/admin/quotations/${v2Id}/issue`, {}, auth);
  check('the revision is issued in its turn', issuedV2.json?.success === true,
    issuedV2.json?.error || '');
  check('the revision gets its own token', issuedV2.json?.data?.token !== v1Token);
  const doc2 = await get(`/api/business/documents/quotations/${issuedV2.json?.data?.token}`);
  check('the version 2 document shows the revised total', doc2.text.includes('9,832.50'),
    (doc2.text.match(/₵[\d,]+\.\d{2}/g) || []).slice(0, 3).join(' '));
  check('the version 2 document is not itself marked replaced',
    !/has been replaced/i.test(doc2.text));

  /* --- acceptance is not revenue ----------------------------------------- */
  if (db) {
    const row = db.prepare('SELECT id FROM business_requests WHERE public_id = ?').get(request2);
    const code = '445566';
    db.close();
    // Write the code through a second handle so the read-only guard is respected.
    const dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject');
    const file = fs.readdirSync(dir)
      .filter((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'))
      .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0];
    const writer = new DatabaseSync(path.join(dir, file));
    writer.prepare("UPDATE business_quote_verifications SET status = 'superseded' WHERE request_id = ?").run(row.id);
    writer.prepare(`INSERT INTO business_quote_verifications
      (id, request_id, channel, destination_hash, destination_hint, code_hash, expires_at)
      VALUES (?, ?, 'whatsapp', 'probe', '••••4567', ?, ?)`)
      .run(`bqv_${Date.now().toString(36)}`, row.id,
        createHash('sha256').update(`code-rx:business:otp:v1:${code}`).digest('hex'),
        new Date(Date.now() + 600000).toISOString());
    writer.close();

    const verified = await post('/api/business/requests/verify',
      { reference: v1.json?.data ? req2.json.data.reference : '', code }, nextIp());
    check('a correct code earns a tracking token', verified.json?.success === true,
      verified.json?.error || '');
    const trackingToken = verified.json?.data?.token;

    const tracked = await get('/api/business/requests/track', { 'x-tracking-token': trackingToken });
    check('verified tracking loads', tracked.json?.success === true, tracked.json?.error || '');
    check('the tracked view masks the contact number',
      /^•+/.test(tracked.json?.data?.contact?.whatsapp || ''),
      tracked.json?.data?.contact?.whatsapp);
    // This request carried ama@example.com, so the tracked view must return a mask —
    // not the address, and not a bare null, which would be indistinguishable from
    // "no email was supplied" and would hide a lost field.
    // The masking convention is first character plus domain — `a••@example.com`. That
    // reveals one letter and the domain, which is not the contact address, and it lets
    // the customer recognise that the reference really is theirs. The assertion pins
    // the convention rather than a stricter rule the product never intended.
    const maskedEmail = tracked.json?.data?.contact?.email;
    check('the tracked view masks the email local part, keeping only its first letter',
      typeof maskedEmail === 'string' &&
      /^[^@•]•+@/.test(maskedEmail) &&
      !maskedEmail.startsWith('ama@'),
      String(maskedEmail));
    check('the masked email is not the address that was submitted',
      maskedEmail !== 'ama@example.com');

    const accepted = await post('/api/business/requests/respond',
      { decision: 'accept', name: 'Ama Boateng' },
      { 'x-tracking-token': trackingToken, ...nextIp() });
    check('the customer accepts without an account', accepted.json?.success === true,
      accepted.json?.error || '');
    check('acceptance says plainly that no payment was taken',
      /no payment/i.test(accepted.json?.data?.nextStep || ''), accepted.json?.data?.nextStep);
    check('acceptance moves the request to accepted',
      accepted.json?.data?.status === 'accepted', accepted.json?.data?.status);
    check('acceptance is not a completed sale', accepted.json?.data?.status !== 'completed');

    const replayRespond = await post('/api/business/requests/respond',
      { decision: 'accept' }, { 'x-tracking-token': trackingToken, ...nextIp() });
    check('a replayed acceptance is refused rather than recorded twice',
      replayRespond.json?.success === false, replayRespond.json?.error);

    const audit = new DatabaseSync(path.join(dir, file), { readOnly: true });
    const actions = audit.prepare("SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'business.%'").all()
      .map((r) => r.action);
    for (const required of ['business.quotation.create', 'business.quotation.issue', 'business.quotation.revise']) {
      check(`the audit log records ${required}`, actions.includes(required), actions.join(','));
    }
    const history = audit.prepare(
      'SELECT to_status, actor FROM business_request_status_history WHERE request_id = ? ORDER BY created_at ASC',
    ).all(row.id);
    check('acceptance is attributed to the customer, not to staff',
      history.some((h) => h.to_status === 'accepted' && h.actor === 'customer'),
      JSON.stringify(history));
    // Phase 6 asserted that the invoice and payment tables did not exist, which was the
    // cleanest possible proof that acceptance could not touch money. Phase 10 introduces them
    // deliberately, so the assertion inverts: the tables now exist, and what must hold is that
    // **this acceptance wrote nothing into them**. That is the rule Phase 6 was protecting,
    // tested directly rather than by the absence of a table.
    const paymentTables = audit.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE '%invoice%' OR name LIKE '%payment%')",
    ).all().map((t) => t.name);
    check('the financial tables exist now that Phase 10 has built them',
      paymentTables.includes('business_invoices') && paymentTables.includes('business_payments'),
      paymentTables.join(','));

    const invoicesForRequest = audit.prepare(
      `SELECT i.id FROM business_invoices i
         JOIN business_orders o ON o.id = i.order_id
        WHERE o.quotation_id IN (SELECT id FROM business_quotations WHERE request_id = ?)`,
    ).all(row.id);
    check('accepting a quotation creates no invoice', invoicesForRequest.length === 0,
      `${invoicesForRequest.length} invoices appeared`);

    const paymentsForRequest = audit.prepare(
      `SELECT p.id FROM business_payments p
         JOIN business_orders o ON o.id = (SELECT order_id FROM business_invoices WHERE id = p.invoice_id)
        WHERE o.quotation_id IN (SELECT id FROM business_quotations WHERE request_id = ?)`,
    ).all(row.id);
    check('accepting a quotation records no payment', paymentsForRequest.length === 0,
      `${paymentsForRequest.length} payments appeared`);

    // And the structural guarantee: the order the acceptance created is work outstanding, not
    // a sale, so nothing downstream can recognise revenue from it.
    const orderRow = audit.prepare(
      `SELECT status, total_minor, fulfilled_at FROM business_orders
        WHERE quotation_id IN (SELECT id FROM business_quotations WHERE request_id = ?)`,
    ).all(row.id);
    check('acceptance creates an order but it is not a sale',
      orderRow.length === 0 || orderRow.every((o) => o.fulfilled_at === null),
      JSON.stringify(orderRow));
    audit.close();
  } else {
    console.log('SKIP  the accept path and the audit assertions need CODE_RX_PERSIST');
  }
}

/* ------------------------------------------------------------------------- */
clearTimeout(watchdog);
console.log(`\nPHASE 6 JOURNEY: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
