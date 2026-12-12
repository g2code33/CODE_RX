/**
 * Dev-server check: does `npm run dev` actually deliver the 3D room?
 *
 * This exists because it did not, for an unknown length of time, and every
 * behaviour suite still passed. They serve `dist/` directly, so they exercise the
 * production shape; the dev server serves the repository root, where
 * `/showroom/showroom.js` did not exist and Vite's SPA fallback answered with
 * `index.html` and a 200. A dynamic `import()` of HTML always fails, so the
 * showroom fell back to the catalogue with no error a developer could see.
 *
 * The check is deliberately about *transport*, not appearance: the chunk must come
 * back as JavaScript, and if it has not been built the server must say so in plain
 * words rather than hand back a page.
 *
 *   node scripts/showroom-dev-check.mjs            # against http://127.0.0.1:5173
 *   node scripts/showroom-dev-check.mjs http://... # against any dev address
 */
const BASE = (process.argv[2] || 'http://127.0.0.1:5173').replace(/\/$/, '');
const CHUNK = '/showroom/showroom.js';

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const chunk = await fetch(`${BASE}${CHUNK}`).catch((error) => ({ error }));
if (chunk.error) {
  console.log(`\nThe dev server is not answering on ${BASE}.\nStart it with: npm run dev:all\n`);
  process.exit(1);
}
const body = await chunk.text();
const type = chunk.headers.get('content-type') || '';

check('the dev server answers for the showroom chunk', chunk.status === 200 || chunk.status === 503,
  `HTTP ${chunk.status}`);

if (chunk.status === 503) {
  // Honest and actionable. A 503 with an instruction is a working dev server whose
  // second project has not been built; a 200 with HTML is a broken one.
  check('an unbuilt chunk is refused in words, not served as a page',
    /build:showroom/.test(body), body.slice(0, 120));
  console.log('\nThe chunk is not built yet. Run: npm run build:showroom\n');
} else {
  check('the chunk is served as JavaScript, never as HTML',
    type.includes('javascript') && !/^<!doctype html>/i.test(body.trim()),
    `content-type ${type}`);
  check('the chunk is the real engine, not a placeholder',
    /showroom/i.test(body) && body.length > 100_000,
    `${body.length} bytes`);
}

const page = await fetch(`${BASE}/business/showroom`);
check('the showroom route itself loads', page.status === 200, `HTTP ${page.status}`);

const api = await fetch(`${BASE}/api/business/catalogue/status`);
const apiType = api.headers.get('content-type') || '';
check('the dev API is reachable through the proxy',
  api.ok && apiType.includes('json'), `HTTP ${api.status}, ${apiType}`);

console.log(`\nSHOWROOM DEV CHECK: ${passed} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAILED: ${f}`); process.exit(1); }
