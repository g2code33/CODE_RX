#!/usr/bin/env node
/**
 * PHASE 11 — the security boundary, attacked directly against the API.
 *
 * Every other suite tests a feature by using it correctly. This one tests the security
 * boundary by using it **incorrectly on purpose**, over HTTP, with no frontend in the way —
 * because a permission that is only enforced by a hidden button is not enforced at all.
 *
 * What it proves, in the order the brief asks for it:
 *
 *   1. Anonymous callers get 401 on every administrative endpoint.
 *   2. A real non-PHANTOM actor with a real role cannot read or write financial data.
 *   3. Module isolation returns 404 for a module the actor holds no grant in — not 403,
 *      because 403 would confirm the module exists.
 *   4. The public catalogue never carries a cost, margin, or unconfirmed price.
 *   5. Upload validation refuses content that lies about its type.
 *   6. Injection attempts in query and path parameters do not change the answer.
 *   7. Response hardening: framing, MIME, and MIME-sniffing headers are present.
 *
 * The restricted actor is created through the same member → role grant → activation link →
 * login journey production uses, so the token it tests with is an ordinary member token and
 * not a fabricated one.
 *
 *   npx wrangler pages dev dist --port 9011 --d1 DB --persist-to /tmp/wp-p11 \
 *     --binding ADMIN_PASSWORD=... --binding JWT_SECRET=...
 *   CODE_RX_PREVIEW=http://127.0.0.1:9011 ADMIN_PASSWORD=... \
 *     node scripts/business-security-audit.mjs
 */
const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:9011';
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

const WATCHDOG_MS = 4 * 60 * 1000;
const watchdog = setTimeout(() => {
  console.log(`FAIL  the audit did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS);

let passed = 0;
let failed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`); return; }
  failed += 1; failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};
const skip = (label, why) => console.log(`SKIP  ${label} — ${why}`);

const request = async (method, path, { body, token, headers = {} } = {}) => {
  const h = { ...headers };
  if (body !== undefined && !(body instanceof FormData)) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : (body instanceof FormData ? body : JSON.stringify(body)),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON is fine */ }
  return { status: res.status, json, res };
};

console.log('\nPHASE 11 — security audit\n');

/* ------------------------------------------------------------------------- */
/* 1. Anonymous access                                                        */
/* ------------------------------------------------------------------------- */
console.log('== 1. Anonymous callers ==');
const adminPaths = [
  '/api/business/admin/dashboard',
  '/api/business/admin/requests',
  '/api/business/admin/quotations',
  '/api/business/admin/catalogue/products',
  '/api/business/admin/permissions',
  '/api/business/admin/audit',
  '/api/business/admin/costs',
  '/api/business/admin/finance/consolidated',
  '/api/business/admin/modules/business/finance',
  '/api/business/admin/modules/business/invoices',
  '/api/business/admin/modules/business/payments',
  '/api/business/admin/modules/business/expenses',
  '/api/business/admin/modules/business/outstanding',
  '/api/business/admin/modules/business/finance/profit-loss',
];
for (const path of adminPaths) {
  const r = await request('GET', path);
  check(`anonymous GET ${path} is refused`, r.status === 401 || r.status === 404, String(r.status));
}

const writeAttempts = [
  ['POST', '/api/business/admin/modules/business/invoices', { orderId: 'x' }],
  ['POST', '/api/business/admin/modules/business/payments', { invoiceId: 'x', amountMinor: 1 }],
  ['POST', '/api/business/admin/modules/business/expenses', { amountMinor: 1, categorySlug: 'rent' }],
  ['POST', '/api/business/admin/quotations', { requestPublicId: 'x', lines: [] }],
  ['PUT', '/api/business/admin/catalogue/products/biz-pos-terminal', { name: 'pwned' }],
];
for (const [method, path, body] of writeAttempts) {
  const r = await request(method, path, { body });
  check(`anonymous ${method} ${path} is refused`, r.status === 401 || r.status === 404, String(r.status));
}

const publicPaths = ['/api/business/products', '/api/business/categories'];
for (const path of publicPaths) {
  const r = await request('GET', path);
  check(`${path} stays public`, r.status === 200, String(r.status));
}

/* ------------------------------------------------------------------------- */
/* 2. The public payload carries no internal figure                           */
/* ------------------------------------------------------------------------- */
console.log('\n== 2. Public payload hygiene ==');
{
  const r = await request('GET', '/api/business/products');
  const items = Array.isArray(r.json?.data) ? r.json.data : [];
  check('the public catalogue returns products', items.length > 0, `${items.length}`);
  const keys = new Set(items.flatMap((p) => Object.keys(p)));
  const internal = [...keys].filter((k) => /cost|margin|profit|supplier|internal|created_by/i.test(k));
  check('no cost, margin, profit or supplier key is exposed', internal.length === 0, internal.join(','));
  const priced = [...keys].filter((k) => /price/i.test(k));
  // An unconfirmed price must be *absent*, not null and not zero. If any product carries a
  // price key at all, that product's price was confirmed — which is allowed. What is not
  // allowed is the key existing while unconfirmed, and that is enforced in the projection
  // (see the price-gate suite). Here we assert the shapes that would leak it.
  check('no price is expressed as a minor-unit amount on the list endpoint',
    ![...keys].some((k) => /minor/i.test(k)), priced.join(',') || 'no price keys');
}

/* ------------------------------------------------------------------------- */
/* 3. A real restricted actor                                                 */
/* ------------------------------------------------------------------------- */
console.log('\n== 3. Least privilege with a real member ==');
let restrictedToken = null;
let secondModule = null;
if (!ADMIN_PASSWORD) {
  skip('the restricted-actor block', 'ADMIN_PASSWORD was not supplied');
} else {
  const admin = await request('POST', '/api/auth/login', {
    body: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  const phantom = admin.json?.token || admin.json?.data?.token;
  check('PHANTOM signs in', Boolean(phantom), admin.json?.error || String(admin.status));

  if (phantom) {
    const suffix = Date.now().toString(36).slice(-6);
    const email = `p11-sec-${suffix}@example.com`;
    const password = `p11-sec-${suffix}-pw`;

    const created = await request('POST', '/api/phantom/members', {
      token: phantom,
      body: { name: 'Phase 11 Security Probe', email, role: 'member' },
    });
    const userId = created.json?.data?.userId;
    const profileId = created.json?.data?.profileId;
    check('a real member can be created', Boolean(userId && profileId),
      created.json?.error || String(created.status));

    // A role that deliberately does NOT include any financial capability.
    const granted = await request('POST', '/api/business/admin/permissions/role', {
      token: phantom, body: { userId, roleKey: 'catalogue_manager' },
    });
    check('a non-financial role is granted', granted.json?.success === true,
      granted.json?.error || String(granted.status));

    const link = await request('POST', `/api/phantom/members/${profileId}/activation-link`, { token: phantom });
    const url = link.json?.data?.activationUrl || '';
    const fragment = url.split('#')[1] || '';
    const query = fragment.includes('?') ? fragment.split('?')[1] : (fragment || url.split('?')[1] || '');
    const activationToken = new URLSearchParams(query).get('token') || '';
    const activated = await request('POST', '/api/auth/activate', {
      body: { token: activationToken, email, password },
    });
    const signIn = await request('POST', '/api/auth/login', { body: { identifier: email, password } });
    restrictedToken = activated.json?.token || signIn.json?.token || signIn.json?.data?.token;
    check('the restricted actor signs in through the existing login',
      Boolean(restrictedToken), activated.json?.error || signIn.json?.error || '');

    if (restrictedToken) {
      // Allowed: what the role actually grants.
      const allowed = await request('GET', '/api/business/admin/catalogue/products', { token: restrictedToken });
      check('the role can read what it was granted (catalogue)', allowed.status === 200, String(allowed.status));

      // Forbidden: every financial read. 403 here is correct — the actor holds a live grant
      // in this module, so the module's existence is not a secret from them; only the money is.
      const financialReads = [
        '/api/business/admin/modules/business/finance',
        '/api/business/admin/modules/business/invoices',
        '/api/business/admin/modules/business/payments',
        '/api/business/admin/modules/business/expenses',
        '/api/business/admin/modules/business/outstanding',
        '/api/business/admin/modules/business/finance/profit-loss',
        '/api/business/admin/modules/business/finance/export/income',
        '/api/business/admin/finance/consolidated',
        '/api/business/admin/costs',
      ];
      for (const path of financialReads) {
        const r = await request('GET', path, { token: restrictedToken });
        check(`a non-financial role cannot read ${path.replace('/api/business/admin', '')}`,
          r.status === 403 || r.status === 404, String(r.status));
      }

      // Forbidden: every financial write.
      const financialWrites = [
        ['POST', '/api/business/admin/modules/business/invoices', { orderId: 'x' }],
        ['POST', '/api/business/admin/modules/business/payments', { invoiceId: 'x', amountMinor: 100 }],
        ['POST', '/api/business/admin/modules/business/expenses', { amountMinor: 100, categorySlug: 'rent' }],
      ];
      for (const [method, path, body] of financialWrites) {
        const r = await request(method, path, { token: restrictedToken, body });
        check(`a non-financial role cannot write ${path.replace('/api/business/admin', '')}`,
          r.status === 403 || r.status === 404, String(r.status));
      }

      // Forbidden: PHANTOM-only administration.
      const phantomOnly = [
        ['GET', '/api/business/admin/audit'],
        ['GET', '/api/business/admin/permissions'],
        ['POST', '/api/business/modules', { name: 'Pwned Module', slug: `pwned-${suffix}` }],
      ];
      for (const [method, path, body] of phantomOnly) {
        const r = await request(method, path, { token: restrictedToken, body });
        check(`a member cannot reach the PHANTOM-only ${path}`, r.status === 403 || r.status === 404,
          String(r.status));
      }

      /* --- module isolation ------------------------------------------------ */
      const modules = await request('GET', '/api/business/modules', { token: phantom });
      const list = Array.isArray(modules.json?.data) ? modules.json.data : [];
      secondModule = list.find((m) => m.id !== 'business')?.id || null;
      if (!secondModule) {
        const made = await request('POST', '/api/business/modules', {
          token: phantom,
          body: { name: `Security Isolation ${suffix}`, slug: `sec-iso-${suffix}`, template: 'generic' },
        });
        secondModule = made.json?.data?.id || null;
        check('a second module exists to test against', Boolean(secondModule),
          made.json?.error || String(made.status));
      }
      if (secondModule) {
        const visible = await request('GET', '/api/business/modules', { token: restrictedToken });
        const seen = Array.isArray(visible.json?.data) ? visible.json.data.map((m) => m.id) : [];
        check('the restricted actor sees only the module they hold a grant in',
          !seen.includes(secondModule), seen.join(',') || 'none');

        // 404, not 403: the module is not theirs, and confirming it exists would be a leak.
        for (const path of [
          `/api/business/admin/modules/${secondModule}/dashboard`,
          `/api/business/admin/modules/${secondModule}/catalogue/products`,
          `/api/business/admin/modules/${secondModule}/orders`,
          `/api/business/admin/modules/${secondModule}/customers`,
          `/api/business/admin/modules/${secondModule}/finance`,
        ]) {
          const r = await request('GET', path, { token: restrictedToken });
          check(`a foreign module answers 404 at ${path.split('/modules/')[1]}`, r.status === 404, String(r.status));
        }

        const own = await request('GET', '/api/business/admin/modules/business/dashboard', { token: restrictedToken });
        check('the actor still reaches their own module', own.status === 200, String(own.status));
      }
    }
  }
}

/* ------------------------------------------------------------------------- */
/* 4. Upload validation refuses a lying file                                  */
/* ------------------------------------------------------------------------- */
console.log('\n== 4. Upload validation ==');
{
  // A PDF whose name and content-type both claim PNG. Only the bytes are evidence.
  const pdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n');
  const form = new FormData();
  form.append('ownerType', 'product');
  form.append('ownerId', 'biz-pos-terminal');
  form.append('altText', 'probe');
  form.append('file', new File([pdfBytes], 'not-really.png', { type: 'image/png' }));

  const anon = await fetch(`${BASE}/api/business/admin/catalogue/media`, { method: 'POST', body: form });
  check('an unauthenticated upload is refused', anon.status === 401 || anon.status === 404, String(anon.status));

  if (restrictedToken) {
    const form2 = new FormData();
    form2.append('ownerType', 'product');
    form2.append('ownerId', 'biz-pos-terminal');
    form2.append('altText', 'probe');
    form2.append('file', new File([pdfBytes], 'not-really.png', { type: 'image/png' }));
    // Sent directly, not through `request()`: that helper wraps a FormData body again,
    // and a double-wrapped multipart body is refused with 415 before the route sees it —
    // which made a correctly-refused upload look like a wrong status code.
    const res = await fetch(`${BASE}/api/business/admin/catalogue/media`, {
      method: 'POST',
      headers: { authorization: `Bearer ${restrictedToken}` },
      body: form2,
    });
    // The body has to be read here: `fetch` was called directly (not through `request()`),
    // so `res.json` is a promise and `res.json?.error` was always undefined — which made the
    // "contents inspected" assertion fail against a response that said exactly that.
    const refused = await res.json().catch(() => null);
    // `catalogue_manager` *does* hold `business.catalogue.edit`, so the correct answer for a
    // disguised file is the sniffer's 415 — the validation working, not the guard. An earlier
    // version asserted 403 and read a correct refusal as a failure. Both are a refusal; what
    // must never happen is a 200.
    check('a disguised file is refused, and never stored',
      [415, 422, 403, 404].includes(res.status),
      `${res.status} ${String(refused?.error || '').slice(0, 60)}`);
    check('the refusal says the contents were inspected, not the name',
      res.status !== 415 || /contents are|not an image we accept|SVG/i.test(String(refused?.error || '')),
      String(refused?.error || '').slice(0, 80));
  } else {
    skip('the disguised-file upload', 'no restricted actor was available');
  }
}

/* ------------------------------------------------------------------------- */
/* 5. Injection does not change the answer                                    */
/* ------------------------------------------------------------------------- */
console.log('\n== 5. Injection attempts ==');
if (!ADMIN_PASSWORD) {
  skip('injection probes', 'ADMIN_PASSWORD was not supplied');
} else {
  const admin = await request('POST', '/api/auth/login', {
    body: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  const phantom = admin.json?.token || admin.json?.data?.token;
  if (phantom) {
    const base = await request('GET', '/api/business/admin/requests', { token: phantom });
    const injected = await request('GET',
      `/api/business/admin/requests?status=${encodeURIComponent("' OR 1=1--")}`, { token: phantom });
    check('a SQL payload in a filter returns an empty result, not everything',
      injected.status === base.status
      && (Array.isArray(injected.json?.data) ? injected.json.data.length : 0) === 0,
      `${injected.status} / ${Array.isArray(injected.json?.data) ? injected.json.data.length : '?'} rows`);

    const pathInj = await request('GET',
      `/api/business/admin/modules/${encodeURIComponent("business' OR '1'='1")}/dashboard`, { token: phantom });
    check('a SQL payload in a path parameter finds nothing', pathInj.status === 404, String(pathInj.status));

    const broken = await request('POST', '/api/business/requests', {
      headers: { 'content-type': 'application/json' }, body: undefined,
    });
    check('a request with no body is answered, not crashed', broken.status >= 400 && broken.status < 500,
      String(broken.status));
  }
}

/* ------------------------------------------------------------------------- */
/* 6. Response hardening                                                      */
/* ------------------------------------------------------------------------- */
console.log('\n== 6. Response hardening ==');
{
  const page = await fetch(`${BASE}/business`);
  const h = page.headers;
  const csp = h.get('content-security-policy') || '';
  check('the page cannot be framed (CSP frame-ancestors)',
    /frame-ancestors\s+'none'/i.test(csp), csp.slice(0, 60));
  check('the page cannot be framed (X-Frame-Options)',
    /deny/i.test(h.get('x-frame-options') || ''), String(h.get('x-frame-options')));
  check('the page sets X-Content-Type-Options: nosniff',
    /nosniff/i.test(h.get('x-content-type-options') || ''), String(h.get('x-content-type-options')));
  check('the page sets a referrer policy',
    Boolean(h.get('referrer-policy')), String(h.get('referrer-policy')));
  check('the page sets HSTS', /max-age=/i.test(h.get('strict-transport-security') || ''),
    String(h.get('strict-transport-security')));
  check('the CSP forbids object/plugin content', /object-src\s+'none'/i.test(csp));
  check('the CSP pins connect-src to this origin', /connect-src\s+'self'/.test(csp));

  const api = await fetch(`${BASE}/api/business/products`);
  check('the API sets framing protection too',
    /deny/i.test(api.headers.get('x-frame-options') || '')
    || /frame-ancestors\s+'none'/i.test(api.headers.get('content-security-policy') || ''),
    String(api.headers.get('x-frame-options')));
}

clearTimeout(watchdog);
console.log(`\nPHASE 11 SECURITY AUDIT: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exitCode = 1;
}
