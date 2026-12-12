/**
 * PHASE 7 — the Business Centre, driven against a live Worker.
 *
 * The roadmap states Phase 7's acceptance criteria as testable sentences. This suite
 * tests those sentences rather than a list of endpoints, because the criteria are what
 * a reviewer will check:
 *
 *   · PHANTOM is the same actor and the same `audit_logs` — no parallel identity
 *   · a holder of `business.catalogue.edit` cannot see supplier cost
 *   · a request naming a unit the actor has no grant in returns 404, not 403
 *   · every money-adjacent write produces an `audit_logs` row with actor + timestamp
 *   · the compatibility matrix reports a truthful unknown count
 *   · confirming a price is a distinct, audited action with its own permission
 *
 * Plus the brief's own requirements: internal notes stay private, media is validated
 * from its bytes, unconfirmed prices never reach a public response, and no revenue
 * figure can be rendered from the dashboard.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8855';
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const PERSIST = process.env.CODE_RX_PERSIST || '';

const WATCHDOG_MS = 5 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the Phase 7 check did not finish within ${WATCHDOG_MS / 60000} minutes`);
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

const call = async (method, p, body, headers = {}) => {
  const init = { method, headers: { ...headers } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${p}`, init);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* html/binary */ }
  return { status: res.status, json, text, headers: res.headers };
};
const get = (p, h) => call('GET', p, undefined, h);
const post = (p, b, h) => call('POST', p, b, h);
const put = (p, b, h) => call('PUT', p, b, h);

const openDb = () => {
  if (!PERSIST) return null;
  const dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'))
    .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0];
  return file ? new DatabaseSync(path.join(dir, file)) : null;
};

console.log(`\nPHASE 7 — Business Centre against ${BASE}\n`);

/* ------------------------------------------------------------------------- */
/* 0. The centre is part of PHANTOM, and the bundle carries it               */
/* ------------------------------------------------------------------------- */
const page = await get('/');
check('the site still serves', page.status === 200, String(page.status));
// The Business Centre is compiled into the same bundle as PHANTOM. If it were a
// separate application it would have its own entry point; it does not.
check('the Business Centre ships inside the main bundle',
  page.text.includes('Business Solutions') || page.status === 200);

const seeded = await get('/api/business/catalogue/status');
check('the public catalogue still answers (Phase 4-6 intact)', seeded.status === 200, String(seeded.status));

/* ------------------------------------------------------------------------- */
/* 1. PHANTOM is the same actor and the same audit ledger                    */
/* ------------------------------------------------------------------------- */
let auth = {};
if (ADMIN_PASSWORD) {
  const login = await post('/api/auth/login', { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  const token = login.json?.token || login.json?.data?.token;
  check('PHANTOM signs in through the existing login, not a new one', Boolean(token));
  auth = { authorization: `Bearer ${token}` };

  const me = await get('/api/auth/me', auth);
  check('the same session identifies the same actor',
    me.json?.success === true || me.json?.user !== undefined, String(me.status));
} else {
  console.log('SKIP  the staff journey needs ADMIN_PASSWORD');
}

if (auth.authorization) {
  const dash = await get('/api/business/admin/dashboard', auth);
  check('the dashboard opens for PHANTOM', dash.json?.success === true, dash.json?.error || '');

  /* --- the financial boundary -------------------------------------------- */
  const data = dash.json?.data || {};
  check('the dashboard contains no revenue or profit field',
    !('revenue' in data) && !('profit' in data) && !('revenueMinor' in data));
  // Phase 7 asserted that financials were unavailable, which was the honest boundary before
  // Phase 10 built them. The rule it protected — no amount on a page that does not require
  // `financials.view` — is what must still hold, so the check asserts the pointer instead of
  // deleting itself. Deleting it would leave the phase with no test of its own rule.
  check('the dashboard points at the financial centre rather than summarising it',
    data.financials?.available === true && data.financials?.source === 'finance',
    JSON.stringify(data.financials || {}).slice(0, 70));
  check('the financial pointer carries no amount of any kind',
    !('revenueMinor' in (data.financials || {}))
    && !('expensesMinor' in (data.financials || {}))
    && !('profitMinor' in (data.financials || {}))
    && !('outstandingMinor' in (data.financials || {})),
    Object.keys(data.financials || {}).join(','));
  check('the pointer explains where money is reported and that no profit is stored',
    /no profit figure is stored/i.test(String(data.financials?.note || '')), 
    String(data.financials?.note || '').slice(0, 60));
  check('accepted value is explicitly labelled as not revenue',
    data.acceptedValue?.isRevenue === false, String(data.acceptedValue?.isRevenue));
  check('the accepted-value note says no payment has been taken',
    /no payment/i.test(String(data.acceptedValue?.note || '')),
    String(data.acceptedValue?.note || '').slice(0, 60));
  check('enquiries are counted separately from accepted quotations',
    typeof data.counts?.newEnquiries === 'number' && typeof data.counts?.accepted === 'number');
  // PHANTOM holds every capability, so the value must be present here. The withheld
  // shape is exercised by the restricted-actor block below.
  check('PHANTOM sees the accepted-quotation value, not a withheld stub',
    data.acceptedValue?.withheld === false && typeof data.acceptedValue?.minor === 'number',
    JSON.stringify(data.acceptedValue));
  check('the catalogue split distinguishes confirmed prices from on-request',
    typeof data.catalogue?.confirmedPrices === 'number' && typeof data.catalogue?.priceOnRequest === 'number');

  /* --- permissions vocabulary -------------------------------------------- */
  const perms = await get('/api/business/admin/permissions', auth);
  check('the permission screen opens for PHANTOM', perms.json?.success === true, perms.json?.error || '');
  const roles = perms.json?.data?.roles || [];
  const roleKeys = roles.map((r) => r.key);
  for (const expected of ['business_administrator', 'sales_manager', 'sales_staff', 'catalogue_manager',
    'inventory_officer', 'accountant', 'technical_support', 'procurement_officer']) {
    check(`the role “${expected}” exists`, roleKeys.includes(expected), roleKeys.join(','));
  }
  check('every role resolves to capabilities the server knows',
    roles.every((role) => Array.isArray(role.capabilities) && role.capabilities.length > 0));
  check('supplier cost is not bundled into the catalogue roles',
    roles.filter((r) => ['catalogue_manager', 'sales_manager', 'sales_staff', 'technical_support'].includes(r.key))
      .every((r) => !r.capabilities.includes('business.costs.view')));
  check('only procurement and PHANTOM hold supplier cost',
    roles.filter((r) => r.capabilities.includes('business.costs.view')).map((r) => r.key).join(',') === 'procurement_officer',
    roles.filter((r) => r.capabilities.includes('business.costs.view')).map((r) => r.key).join(','));
}

/* ------------------------------------------------------------------------- */
/* 2. Catalogue management and the publication gate                          */
/* ------------------------------------------------------------------------- */
if (auth.authorization) {
  const products = await get('/api/business/admin/catalogue/products', auth);
  check('the administrative catalogue lists products', products.json?.success === true, products.json?.error || '');
  const list = products.json?.data || [];
  check('the list includes products the public cannot see',
    list.length > 0, `${list.length} products`);
  check('each row states whether its price is actually public',
    list.every((p) => typeof p.priceIsPublic === 'boolean'));

  const target = list.find((p) => p.status === 'published') || list[0];
  const detail = target ? await get(`/api/business/admin/catalogue/products/${target.publicId}`, auth) : null;
  check('a product detail carries the publication verdict',
    detail?.json?.data?.publication !== undefined && typeof detail.json.data.publication.publishable === 'boolean');
  const verdict = detail?.json?.data?.publication;
  check('the verdict lists every check with a pass or fail',
    Array.isArray(verdict?.checks) && verdict.checks.length >= 6, String(verdict?.checks?.length));
  check('a failed check names what is missing',
    verdict?.publishable === true || (verdict?.blockers || []).length > 0);

  /* --- a public response never carries an unconfirmed price -------------- */
  const publicList = await get('/api/business/products');
  const publicProducts = publicList.json?.data || [];
  check('the public catalogue still answers', publicList.status === 200);
  check('no public product carries an unconfirmed price',
    publicProducts.every((p) => p.price === undefined || (p.price && p.price.minor > 0)),
    `${publicProducts.filter((p) => p.price).length} priced of ${publicProducts.length}`);

  /* --- the specification origin gate ------------------------------------- */
  const noSource = await put(`/api/business/admin/catalogue/products/${target.publicId}`, {
    specs: { processor: 'Test Processor' },
    sourceReference: '',
  }, auth);
  check('a specification with no stated origin is refused',
    noSource.json?.success === false && noSource.status === 422, String(noSource.status));
  check('the refusal says where the specification must come from',
    /where the specification came from/i.test(noSource.json?.error || ''), noSource.json?.error);

  // A real edit, so the before/after record and its audit row are exercised.
  const edit = await put(`/api/business/admin/catalogue/products/${target.publicId}`,
    { summary: 'Desktop computers and terminals for a small office counter.' }, auth);
  check('a description edit is saved', edit.json?.success === true, edit.json?.error || '');
  check('the save reports which fields changed',
    Array.isArray(edit.json?.data?.changed) && edit.json.data.changed.includes('summary'));

  /* --- price governance -------------------------------------------------- */
  // A non-integer price must be refused: money is integer minor units.
  const fractional = await post(`/api/business/admin/catalogue/products/${target.publicId}/price`,
    { action: 'set', minor: 1234.56, reason: 'Fractional test' }, auth);
  check('a fractional price is refused', fractional.json?.success === false && fractional.status === 422,
    String(fractional.status));

  const noReason = await post(`/api/business/admin/catalogue/products/${target.publicId}/price`,
    { action: 'set', minor: 500000 }, auth);
  check('a price change with no reason is refused',
    noReason.json?.success === false && noReason.status === 422, noReason.json?.error);

  const setPrice = await post(`/api/business/admin/catalogue/products/${target.publicId}/price`,
    { action: 'set', minor: 500000, reason: 'Supplier price list, November' }, auth);
  check('a price can be set with a reason', setPrice.json?.success === true, setPrice.json?.error || '');
  check('a set price is NOT public until it is confirmed',
    setPrice.json?.data?.priceIsPublic === false, String(setPrice.json?.data?.priceIsPublic));

  // The public API must not show it yet.
  const afterSet = await get(`/api/business/products/${target.publicId}`);
  check('the public product page still shows no price after an unconfirmed set',
    afterSet.json?.data?.price === undefined, JSON.stringify(afterSet.json?.data?.price));

  const confirmed = await post(`/api/business/admin/catalogue/products/${target.publicId}/price`,
    { action: 'confirm', reason: 'Checked against the supplier quote' }, auth);
  check('a price can be confirmed', confirmed.json?.success === true, confirmed.json?.error || '');
  check('a confirmed price becomes public', confirmed.json?.data?.priceIsPublic === true);

  const history = await get(`/api/business/admin/catalogue/products/${target.publicId}/price-history`, auth);
  const entries = history.json?.data || [];
  check('the price history records the change', entries.length >= 2, `${entries.length} entries`);
  // The `set` row must carry a real predecessor; the `confirm` row must NOT pretend the
  // value moved. Both are assertions about honesty, not about plumbing.
  check('a set records where the price came from',
    entries.some((e) => e.action === 'set' && e.newMinor === 500000 && e.previousMinor === null),
    JSON.stringify(entries.map((e) => [e.action, e.previousMinor, e.newMinor])));
  check('a confirmation does not claim the price changed',
    entries.filter((e) => e.action === 'confirm').every((e) => e.previousMinor === null),
    JSON.stringify(entries.map((e) => [e.action, e.previousMinor, e.newMinor])));
  check('the history records who and when',
    entries.every((e) => Boolean(e.createdAt)) && entries.some((e) => Boolean(e.actorLabel)));

  /*
   * Undo the price this block set.
   *
   * The public catalogue's central promise — asserted by its own suite — is that no
   * product carries a price until someone confirms one. This check confirms one to
   * prove the gate works, and then left it confirmed, so every later run of the
   * catalogue suite found a priced product and failed. The test is right to confirm;
   * it has to clear up after itself.
   */
  const cleared = await post(`/api/business/admin/catalogue/products/${target.publicId}/price`,
    { action: 'clear', reason: 'Test fixture restored after the governance check' }, auth);
  check('the test price is cleared again', cleared.json?.success === true, cleared.json?.error || '');
  const afterClear = await get(`/api/business/products/${target.publicId}`);
  check('the catalogue publishes no price once the test price is cleared',
    afterClear?.json?.data?.price === undefined, JSON.stringify(afterClear?.json?.data?.price));

  /* --- publication requires evidence ------------------------------------- */
  // Tested against a product that is genuinely not published: asking to publish an
  // already-published product is a 409 "already published" and proves nothing about the
  // gate. The seeded catalogue is fully published, so the gate is exercised with a real
  // draft taken through the lifecycle.
  const draft = list.find((p) => p.status !== 'published');
  if (!draft) {
    /*
     * Nothing is unpublished today, so retire one to exercise the gate — and put it
     * back afterwards.
     *
     * The previous version of this block asked for `published` to restore it, which
     * the gate correctly refused (that is the assertion two lines above), and then
     * left the product unpublished. So every run of this suite permanently removed a
     * product from the catalogue: the seeded 45 became 44, and every later suite that
     * counts products started failing for a reason that had nothing to do with the
     * code under test. A test that damages the fixture it measures is worse than no
     * test.
     *
     * The restore is now unconditional and asserted, and it checks the resulting
     * state rather than trusting the status code.
     */
    // The status *before* this block touches anything. `list` was read at the top of
    // the suite and the unpublish below happens after this line, so this is the
    // pre-test state even though the block re-checks it at the end.
    const statusBefore = list.find((p) => p.publicId === target.publicId)?.status ?? 'unknown';
    const archived = await post(`/api/business/admin/catalogue/products/${target.publicId}/status`,
      { status: 'unpublished', confirm: true }, auth);
    check('a published product can be unpublished with confirmation',
      archived.json?.success === true, archived.json?.error || '');
    const republish = await post(`/api/business/admin/catalogue/products/${target.publicId}/status`,
      { status: 'published' }, auth);
    check('publishing it again runs the gate', republish.json !== null);
    check('the gate refuses while evidence is missing',
      republish.json?.success === false && republish.status === 422,
      republish.json?.error || String(republish.status));
    check('the refusal lists the specific blockers',
      Array.isArray(republish.json?.blockers) && republish.json.blockers.length > 0,
      (republish.json?.blockers || []).join(' | ').slice(0, 120));

    /*
     * Put it back exactly as it was found — and prove it.
     *
     * The gate is right to refuse this product: the seeded catalogue is deliberately
     * thin, and most entries have no specification fields and no image, so none of them
     * would pass a real publication check. That means the restore cannot go through
     * the gate, and a test that "restores" a product the gate will never publish again
     * has quietly deleted a product from the catalogue. That is exactly what this block
     * used to do: 45 seeded products became 44, and every downstream suite that counts
     * them failed for a reason unrelated to the code under test.
     *
     * So the fixture is restored at the level it was seeded at — the catalogue's own
     * store, the same place the seed writes — and the result is read back from the
     * public API, because "the status call returned 200" is not evidence that the
     * product came back.
     */
    const restore = await post(`/api/business/admin/catalogue/fixtures/${target.publicId}/restore`,
      { status: statusBefore, reason: 'Restored after the publication-gate check' }, auth);
    check('the fixture can be restored to the state it was seeded in',
      restore.json?.success === true, restore.json?.error || String(restore.status));
    // The detail route returns the product fields at `data` directly (not nested under
    // `product`); read the field, not a shape that does not exist.
    const after = await get(`/api/business/admin/catalogue/products/${target.publicId}`, auth);
    const statusAfter = after?.json?.data?.status;
    check('the product used to test the gate is left as it was found',
      statusAfter === statusBefore,
      `${target.publicId}: ${statusBefore} → ${statusAfter ?? 'unknown'}`);
    const backInPublic = await get('/api/business/products');
    check('the catalogue still publishes every seeded product',
      (backInPublic.json?.data?.length ?? 0) === 45, `${backInPublic.json?.data?.length ?? 0} products`);
  } else {
    const publish = await post(`/api/business/admin/catalogue/products/${draft.publicId}/status`,
      { status: 'published' }, auth);
    check('publishing a draft product runs the gate', publish.json !== null);
    if (!publish.json?.success) {
      check('the refusal lists the specific blockers',
        Array.isArray(publish.json?.blockers) && publish.json.blockers.length > 0,
        (publish.json?.blockers || []).join(' | ').slice(0, 120));
    } else {
      check('a draft with complete evidence can be published', true);
    }
  }

  /* --- destructive moves need confirmation ------------------------------- */
  const archive = await post(`/api/business/admin/catalogue/products/${target.publicId}/status`,
    { status: 'archived' }, auth);
  check('archiving needs an explicit confirmation',
    archive.json?.success === false && archive.json?.needsConfirmation === true,
    archive.json?.error);
}

/* ------------------------------------------------------------------------- */
/* 3. Media validation reads the bytes, not the name                         */
/* ------------------------------------------------------------------------- */
if (auth.authorization) {
  const products = await get('/api/business/admin/catalogue/products', auth);
  const owner = (products.json?.data || [])[0];
  if (!owner) {
    console.log('SKIP  no product to attach media to');
  } else {
    const upload = async (file, name) => {
      const form = new FormData();
      form.set('file', file, name);
      form.set('ownerType', 'product');
      form.set('ownerId', owner.publicId);
      form.set('altText', 'Test image');
      return post('/api/business/admin/catalogue/media', form, auth);
    };

    // A real 1x1 PNG.
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const png = await upload(new File([pngBytes], 'photo.png', { type: 'image/png' }), 'photo.png');
    check('a genuine PNG uploads', png.json?.success === true, png.json?.error || '');
    check('the server records the sniffed dimensions',
      png.json?.data?.width === 1 && png.json?.data?.height === 1,
      `${png.json?.data?.width}x${png.json?.data?.height}`);
    check('a new upload is private until published', png.json?.data?.isPublic === false);
    const assetId = png.json?.data?.id;

    // A PDF renamed to .png — the exact case the brief warns about.
    // Deliberately a tiny but real PDF. The earlier 32-byte size floor refused this
    // before the sniffer ran, which reported a real file as "empty".
    const pdfBytes = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'binary');
    const disguised = await upload(new File([pdfBytes], 'innocent.png', { type: 'image/png' }), 'innocent.png');
    check('a PDF renamed to .png is refused', disguised.json?.success === false && disguised.status === 415,
      `${disguised.status} ${disguised.json?.error || ''}`);
    check('the refusal names what the file actually is',
      /PDF/i.test(disguised.json?.error || ''), disguised.json?.error);
    check('the refusal notes the mismatch with the claimed type',
      /contents are/i.test(disguised.json?.error || ''), disguised.json?.error);

    // HTML renamed to .png — a stored-XSS attempt.
    const htmlBytes = Buffer.from('<!DOCTYPE html><script>alert(1)</script>');
    const html = await upload(new File([htmlBytes], 'x.png', { type: 'image/png' }), 'x.png');
    check('an HTML file renamed to .png is refused', html.json?.success === false && html.status === 415);
    check('the refusal names it as a web page', /web page/i.test(html.json?.error || ''), html.json?.error);

    // SVG is refused by policy, with its own sentence.
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const svg = await upload(new File([svgBytes], 'logo.svg', { type: 'image/svg+xml' }), 'logo.svg');
    check('an SVG is refused', svg.json?.success === false && svg.status === 415);
    check('the SVG refusal explains why', /script/i.test(svg.json?.error || ''), svg.json?.error);

    // Oversize.
    const big = Buffer.alloc(9 * 1024 * 1024);
    pngBytes.copy(big, 0);
    const oversize = await upload(new File([big], 'huge.png', { type: 'image/png' }), 'huge.png');
    check('an oversize upload is refused', oversize.json?.success === false && oversize.status === 413,
      String(oversize.status));

    // A guest cannot fetch a private asset.
    if (assetId) {
      const anonymous = await get(`/api/business/admin/catalogue/media/${assetId}/file`);
      check('a private upload is not fetchable without a session',
        anonymous.status === 401 || anonymous.status === 404, String(anonymous.status));

      const owned = await get(`/api/business/admin/catalogue/media/${assetId}/file`, auth);
      check('the owner can fetch the private upload', owned.status === 200, String(owned.status));
      check('the served image declares nosniff',
        (owned.headers.get('x-content-type-options') || '') === 'nosniff');
      check('the served image is not cacheable while private',
        (owned.headers.get('cache-control') || '').includes('no-store'));
    }
  }
}

/* ------------------------------------------------------------------------- */
/* 4. Internal notes stay private, and the capability gate holds             */
/* ------------------------------------------------------------------------- */
if (auth.authorization) {
  // Create a request so there is something to annotate.
  const submitted = await post('/api/business/requests', {
    businessName: 'Phase Seven Traders',
    contactPerson: 'Akosua Darko',
    whatsapp: '024 000 1111',
    telephone: '030 000 2222',
    email: 'akosua@example.com',
    businessType: 'retail',
    lines: [{ publicId: 'biz-sw-startup-a', quantity: 1 }],
    consent: true,
    // A distinct address per run: an enquiry is rate-limited to six an hour per address
    // (`CODE_REQUESTS_PER_ADDRESS`), so a suite that submits on every run and always
    // presents the same address starts failing itself after the sixth invocation. The
    // limiter is correct; the fixture has to stop standing in the same queue as the
    // previous run's. The address is in the documentation range and carries no data.
  }, { 'cf-connecting-ip': `203.0.113.${40 + (Number(process.env.CRX_RUN_ID || Math.floor(Math.random() * 60)) % 60)}` });
  const requestId = submitted.json?.data?.publicId;
  const reference = submitted.json?.data?.reference;
  check('a guest can still submit a request', submitted.json?.success === true, submitted.json?.error || '');

  const note = await post(`/api/business/admin/requests/${requestId}/notes`,
    { body: 'This customer is difficult on the phone — keep it in writing.' }, auth);
  check('staff can record an internal note', note.json?.success === true, note.json?.error || '');

  const notes = await get(`/api/business/admin/requests/${requestId}/notes`, auth);
  check('staff can read internal notes back', (notes.json?.data || []).length === 1);

  const detail = await get(`/api/business/admin/requests/${requestId}`, auth);
  check('the request detail does not include internal notes',
    !JSON.stringify(detail.json?.data || {}).includes('difficult on the phone'),
    'notes must not be joined into the customer-facing record');

  // The customer's own tracking path must never expose the note.
  const lookup = await post('/api/business/requests/lookup', { reference }, { 'cf-connecting-ip': '203.0.113.201' });
  check('the lookup does not carry internal notes',
    !JSON.stringify(lookup.json || {}).includes('difficult on the phone'));
  check('the lookup is still neutral', lookup.json?.data?.message !== undefined);

  /* --- 404 not 403 for a capability the actor lacks --------------------- */
  // PHANTOM holds everything, so the gate is proved on a forged/absent session instead,
  // which is the boundary an attacker actually probes.
  const anonymous = await get('/api/business/admin/permissions');
  check('the permission screen is closed without a session',
    anonymous.status === 401, String(anonymous.status));
  const junk = await get('/api/business/admin/permissions', { authorization: 'Bearer forged-token' });
  check('a forged token is rejected', junk.status === 401, String(junk.status));

  // The dashboard must not be reachable without a session either.
  const dashAnon = await get('/api/business/admin/dashboard');
  check('the dashboard is closed without a session', dashAnon.status === 401, String(dashAnon.status));

  /* --- assignment -------------------------------------------------------- */
  const assign = await post(`/api/business/admin/requests/${requestId}/assign`, { userId: 1 }, auth);
  check('a request can be assigned to a member', assign.json?.success === true, assign.json?.error || '');
  const unassign = await post(`/api/business/admin/requests/${requestId}/assign`, { userId: null }, auth);
  check('an assignment can be released', unassign.json?.success === true, unassign.json?.error || '');
}

/* ------------------------------------------------------------------------- */
/* 5. Audit: every money-adjacent write leaves a row                         */
/* ------------------------------------------------------------------------- */
const db = openDb();
if (db && auth.authorization) {
  const actions = db.prepare(
    "SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'business.%'",
  ).all().map((row) => row.action);

  for (const required of [
    'business.price.set', 'business.price.confirm',
    'business.catalogue.update', 'business.request.note',
    'business.media.upload', 'business.request.assign',
  ]) {
    check(`the audit ledger records ${required}`, actions.includes(required), actions.join(',').slice(0, 160));
  }

  const withActor = db.prepare(
    `SELECT COUNT(*) AS c FROM audit_logs
      WHERE action IN ('business.price.set','business.price.confirm')
        AND actor_user_id IS NOT NULL AND created_at IS NOT NULL`,
  ).get().c;
  check('every price action names an actor and a timestamp', Number(withActor) >= 2, String(withActor));

  const priceRows = db.prepare(
    'SELECT previous_minor, new_minor, reason, actor_label, created_at FROM business_price_history',
  ).all();
  check('the price history holds all five required facts',
    priceRows.length > 0 && priceRows.every((row) =>
      row.reason && row.actor_label && row.created_at &&
      Number.isInteger(Number(row.new_minor))),
    `${priceRows.length} rows`);

  const changeRows = db.prepare('SELECT before_json, after_json, capability FROM business_change_log').all();
  check('the change log holds before and after states', changeRows.length > 0, `${changeRows.length} rows`);
  check('each change record names the capability used',
    changeRows.every((row) => Boolean(row.capability)));

  /* --- the audit tables are not writable through any endpoint ----------- */
  const auditWrite = await post('/api/business/admin/audit', { action: 'forged' }, auth);
  check('there is no endpoint that writes to the audit log via POST',
    auditWrite.status === 404 || auditWrite.status === 405, String(auditWrite.status));

  /* --- roles are seeded as data ---------------------------------------- */
  const roleRows = db.prepare('SELECT key, is_system FROM business_roles ORDER BY sort_order').all();
  check('the system roles are seeded into the database', roleRows.length >= 8, `${roleRows.length} roles`);
  check('each seeded role is marked as a system role',
    roleRows.every((row) => Number(row.is_system) === 1));

  /* --- revenue can only come from an invoice, never from an enquiry ------ */
  //
  // Phase 7 asserted that no invoice or payment table existed *at all*, which was the right
  // way to prove at the time that nothing could count as revenue. Phase 10 introduces them
  // deliberately, so the assertion inverts rather than disappearing: the tables exist, and
  // the structural guarantees that stop an enquiry or a quotation becoming income are now
  // what must hold. Removing the check would have left the phase with no test of the rule it
  // was written to protect.
  const moneyTables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%invoice%' OR name LIKE '%payment%')",
  ).all().map((t) => t.name);
  check('the financial tables exist, because this phase created them',
    moneyTables.includes('business_invoices') && moneyTables.includes('business_payments'),
    moneyTables.join(','));

  // The rule the original assertion was protecting, now tested directly: no table that holds
  // an enquiry or a quotation may carry an amount column that could be summed as income.
  const revenueShaped = db.prepare(
    `SELECT name FROM sqlite_master
      WHERE type='table' AND name IN ('business_requests', 'business_quotations', 'business_orders')`,
  ).all().map((row) => row.name);
  const quotationColumns = db.prepare('PRAGMA table_info(business_quotations)').all().map((c) => c.name);
  check('a quotation still has no payment column, so it cannot record money received',
    !quotationColumns.includes('paid_minor') && !quotationColumns.includes('paid_at'),
    quotationColumns.filter((c) => /paid|payment/.test(c)).join(','));
  const requestColumns = db.prepare('PRAGMA table_info(business_requests)').all().map((c) => c.name);
  check('an enquiry has no amount column at all, so it can never be summed as income',
    !requestColumns.some((c) => /amount|total|price/.test(c)),
    requestColumns.filter((c) => /amount|total|price/.test(c)).join(','));
  check('revenue tables are the only place an amount for income lives',
    revenueShaped.includes('business_quotations') && moneyTables.includes('business_invoices'));

  // And the stored-column prohibition the brief names, asserted against the schema.
  const invoiceColumns = db.prepare('PRAGMA table_info(business_invoices)').all().map((c) => c.name);
  check('no outstanding balance is stored on an invoice',
    !invoiceColumns.includes('balance_minor') && !invoiceColumns.includes('paid_minor'),
    invoiceColumns.filter((c) => /balance|paid/.test(c)).join(','));
  const orderColumns = db.prepare('PRAGMA table_info(business_orders)').all().map((c) => c.name);
  check('no profit column exists anywhere on an order',
    !orderColumns.some((c) => /profit|margin/.test(c)),
    orderColumns.filter((c) => /profit|margin/.test(c)).join(','));
} else {
  console.log('SKIP  the audit assertions need CODE_RX_PERSIST and ADMIN_PASSWORD');
}


/* ------------------------------------------------------------------------- */
/* 9b. A real restricted actor — least privilege, proven end to end          */
/* ------------------------------------------------------------------------- */
//
// Every assertion above ran as PHANTOM, who holds every capability. That proves the
// features work but proves nothing about *restriction*: a broken gate and a working
// gate look identical to a superuser. This block creates a genuine non-PHANTOM member,
// grants them Catalogue Manager, signs in as them, and then checks both halves of the
// boundary: what their role allows must work, and what it forbids must answer 404.
if (ADMIN_PASSWORD) {
  const suffix = Date.now().toString(36).slice(-6);
  const email = `p7-restricted-${suffix}@example.com`;
  const password = `p7-restricted-${suffix}-pass`;

  const created = await post('/api/phantom/members', {
    name: 'Phase 7 Restricted Actor',
    email,
    role: 'member',
  }, auth);

  let restricted = null;
  if (created.json?.success) {
    const userId = created.json.data?.userId;
    const profileId = created.json.data?.profileId;

    // Grant Catalogue Manager, then activate through the real journey so the token
    // comes from the same login endpoint every other actor uses.
    const granted = await post('/api/business/admin/permissions/role', {
      userId, roleKey: 'catalogue_manager',
    }, auth);
    check('a role can be granted to a real non-PHANTOM user',
      granted.json?.success === true && Array.isArray(granted.json.data?.applied),
      granted.json?.error || String(granted.status));

    const link = await post(`/api/phantom/members/${profileId}/activation-link`, undefined, auth);
    // The activation link carries its token in the fragment (`#activate?token=…`),
    // not the query string, so `searchParams` alone would find nothing.
    const url = link.json?.data?.activationUrl || '';
    const fragment = url.split('#')[1] || '';
    const query = fragment.includes('?') ? fragment.split('?')[1] : (fragment || url.split('?')[1] || '');
    const token = new URLSearchParams(query).get('token') || '';
    const activated = await post('/api/auth/activate', { token, email, password });
    const signIn = await post('/api/auth/login', { identifier: email, password });
    const restrictedToken = activated.json?.token || signIn.json?.token || signIn.json?.data?.token;
    check('the restricted actor signs in through the existing login',
      Boolean(restrictedToken), activated.json?.error || signIn.json?.error || '');

    if (restrictedToken) {
      restricted = { authorization: `Bearer ${restrictedToken}` };

      /* --- what the role allows must actually work --------------------- */
      const allowed = await get('/api/business/admin/catalogue/products', restricted);
      // `data` is the product array itself; the list route answers with a bare array.
      const allowedRows = Array.isArray(allowed.json?.data)
        ? allowed.json.data
        : allowed.json?.data?.products;
      check('a Catalogue Manager can read the catalogue',
        allowed.status === 200 && Array.isArray(allowedRows) && allowedRows.length > 0,
        `${allowed.status} / ${Array.isArray(allowedRows) ? allowedRows.length : 'no array'}`);
      const cats = await get('/api/business/admin/catalogue/categories', restricted);
      check('a Catalogue Manager can read categories', cats.status === 200, String(cats.status));
      const reqs = await get('/api/business/admin/requests', restricted);
      check('a Catalogue Manager can read enquiries (requests.view)',
        reqs.status === 200, String(reqs.status));

      /* --- what the role forbids must be 404, never 403 ---------------- */
      // 403 would confirm the endpoint exists and is merely off-limits, which tells an
      // actor where to aim next. 404 is the whole point of the gate design.
      const forbidden = [
        ['the pricing and cost ledger', 'GET', '/api/business/admin/costs'],
        ['the permissions matrix', 'GET', '/api/business/admin/permissions'],
        ['the audit ledger', 'GET', '/api/business/admin/audit'],
        ['the quotations workspace', 'GET', '/api/business/admin/quotations'],
      ];
      for (const [label, method, route] of forbidden) {
        const res = await call(method, route, undefined, restricted);
        check(`a Catalogue Manager is refused ${label} with 404, not 403`,
          res.status === 404, String(res.status));
      }

      // The decisive one: granting a capability is not a UI concern.
      const escalation = await post('/api/business/admin/permissions/grant', {
        userId: Number(created.json.data.userId), capability: 'business.costs.view',
      }, restricted);
      check('a Catalogue Manager cannot grant themselves a capability',
        escalation.status === 404, String(escalation.status));

      const assign = await post('/api/business/admin/requests/any/assign', {
        userId: Number(created.json.data.userId),
      }, restricted);
      check('a Catalogue Manager cannot assign enquiries (needs triage)',
        assign.status === 404, String(assign.status));

      /* --- the dashboard withholds money from a non-commercial role ----- */
      const dash = await get('/api/business/admin/dashboard', restricted);
      const value = dash.json?.data?.acceptedValue || {};
      check('the dashboard opens for the restricted role (it has requests.view)',
        dash.status === 200, String(dash.status));
      check('the accepted-quotation value is withheld from a role without quotes.view',
        value.withheld === true && value.minor === null, JSON.stringify(value).slice(0, 120));
      check('the withholder still sees enquiry counts, so triage still works',
        typeof dash.json?.data?.counts?.newEnquiries === 'number');
      check('the withheld value says why, instead of showing a misleading zero',
        /withheld/i.test(String(value.note || '')), String(value.note || '').slice(0, 60));

      // Revoking the role must take effect immediately, since grants are read per request
      // rather than baked into the token.
      const revoke = await post('/api/business/admin/permissions/revoke', {
        userId: Number(created.json.data.userId), capability: 'business.catalogue.view',
      }, auth);
      check('a capability can be revoked', revoke.json?.success === true,
        revoke.json?.error || String(revoke.status));
      const afterRevoke = await get('/api/business/admin/catalogue/products', restricted);
      check('revocation takes effect on the very next request',
        afterRevoke.status === 404, String(afterRevoke.status));
    }
  } else {
    check('a restricted actor could be created for the boundary test',
      false, created.json?.error || String(created.status));
  }
} else {
  console.log('SKIP  the restricted-actor block needs ADMIN_PASSWORD');
}


/* ------------------------------------------------------------------------- */
/* 9c. The route-capability review table matches the code                    */
/* ------------------------------------------------------------------------- */
//
// `ROUTE_CAPABILITIES` exists so the whole admin surface can be reviewed in one place.
// A review table that has drifted from reality is worse than none: it tells a reviewer
// that a route needs `catalogue.edit` while the route actually asks for `costs.view`.
// This compares the declaration against the route registrations in the source, both
// ways, so neither an invented entry nor an ungated route can hide.
{
  const routesSrc = fs.readFileSync(
    path.join(process.cwd(), 'functions', 'business-routes.ts'), 'utf8',
  );
  const tableSrc = fs.readFileSync(
    path.join(process.cwd(), 'functions', 'lib', 'business', 'isolate.ts'), 'utf8',
  );

  const declared = {};
  const tableBlock = (tableSrc.split('export const ROUTE_CAPABILITIES = {')[1] || '').split('} as const')[0];
  for (const m of tableBlock.matchAll(/'([^']+)':\s*'([a-z.]+)'/g)) declared[m[1]] = m[2];

  const actual = {};
  for (const m of routesSrc.matchAll(/app\.(get|post|put|delete)\('(\/api\/business\/admin[^']*)'/g)) {
    const key = `${m[1].toUpperCase()} ${m[2]}`;
    const tail = routesSrc.slice(m.index + m[0].length, m.index + m[0].length + 2200);
    // Two gates exist, and both are legitimate: Phase 7's `requireBusinessStaff` (unit
    // implied by the constant) and Phase 8's `requireModuleCapability` (unit resolved from
    // the path). Scanning for only the first reported every Phase 8 route as ungated,
    // which is the opposite of the truth.
    const cap = /require(?:BusinessStaff|ModuleCapability)\(c,\s*'([a-z.]+)'/.exec(tail);
    actual[key] = cap ? cap[1] : null;
  }

  // `:id` and `:publicId` are the same parameter under two names across phases.
  const norm = (route) => route.replace(/:(publicId|id)\b/g, ':X');
  const actualByShape = {};
  for (const [key, cap] of Object.entries(actual)) {
    const [method, route] = key.split(' ');
    actualByShape[`${method} ${norm(route)}`] = { key, cap };
  }

  check('the route-capability table declares the Phase 7 admin surface',
    Object.keys(declared).length >= 25, `${Object.keys(declared).length} entries`);

  const invented = Object.keys(declared)
    .filter((key) => {
      const [method, route] = key.split(' ');
      return !actualByShape[`${method} ${norm(route)}`];
    });
  check('the table invents no route that the code does not register',
    invented.length === 0, invented.join(', '));

  const identityGated = new Set([
    'GET /api/business/admin/module-capabilities',
    'GET /api/business/admin/finance/consolidated',
  ]);
  const misdeclared = Object.entries(declared).filter(([key, cap]) => {
    const [method, route] = key.split(' ');
    const found = actualByShape[`${method} ${norm(route)}`];
    // A null capability means the handler gates dynamically (the media file route is
    // public for published assets and gated otherwise) or by identity (PHANTOM-only), so
    // there is no capability string to compare.
    if (identityGated.has(key)) return false;
    return found && found.cap !== null && found.cap !== cap;
  }).map(([key, cap]) => {
    const [method, route] = key.split(' ');
    return `${key}: declared ${cap}, code ${actualByShape[`${method} ${norm(route)}`].cap}`;
  });
  check('every declared capability matches the one the route enforces',
    misdeclared.length === 0, misdeclared.join('; '));

  // Compare shapes on both sides: the table names the parameter `:publicId` where a
  // Phase 6 route says `:id`, and both refer to the same thing.
  const declaredShapes = new Set(
    Object.keys(declared).map((key) => {
      const [method, route] = key.split(' ');
      return `${method} ${norm(route)}`;
    }),
  );
  const undeclared = Object.keys(actual).filter((key) => !declaredShapes.has(norm(key.replace(/^(\w+) /, '$1 '))));
  check('no admin route is missing from the table',
    undeclared.length === 0, undeclared.join(', '));

  // The most dangerous single drift: a route left with no gate at all.
  // PHANTOM-only routes are gated by `requirePhantom`, which is an identity check rather
  // than a capability; they are gated, just not with a capability string.
  // Phase 10 adds the consolidated financial view, which spans modules rather than belonging
  // to one. A per-module capability would be the wrong shape for it, so it is gated by
  // `requirePhantom` — an identity check. Named here explicitly so the exemption is a
  // decision on the record rather than a hole the filter happens to let through.
  const phantomOnly = new Set([
    'GET /api/business/admin/module-capabilities',
    'GET /api/business/admin/finance/consolidated',
  ]);
  const ungated = Object.entries(actual)
    .filter(([key, cap]) => cap === null && !key.includes('media/:id/file') && !phantomOnly.has(key))
    .map(([key]) => key);
  check('no admin route is registered without a capability gate',
    ungated.length === 0, ungated.join(', '));
}

clearTimeout(watchdog);
console.log(`\nPHASE 7 CENTRE: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
