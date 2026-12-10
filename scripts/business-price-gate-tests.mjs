#!/usr/bin/env node
/**
 * CodeRx Business Solutions — the price gate.
 *
 * The brief is specific: *do not hide an unconfirmed price with CSS while
 * leaving it in the page source or API response; the server must omit prices
 * that are not authorized for public display.*
 *
 * `toPublicProduct` in `functions/lib/business/catalogue.ts` is the only
 * function that turns a database row into a public response, so this suite tests
 * that function directly. That is better than testing through a route, because
 * it needs no test-only endpoint left in the deployed worker — an endpoint that
 * writes prices would be a hole even if it were "only for tests".
 *
 * What is asserted:
 *   · an unconfirmed price is absent from the JSON entirely — not null, not 0
 *   · neither the raw minor units nor a formatted string appears anywhere
 *   · a confirmed price appears, formatted in GHS with the pesewa preserved
 *   · a blank/whitespace confirmation string is not a confirmation
 *   · negative and non-finite prices are refused
 *   · internal columns (cost, staff identity) can never reach the public shape
 *
 * Run: node scripts/business-price-gate-tests.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const source = readFileSync(path.join(process.cwd(), "functions", "lib", "business", "catalogue.ts"), "utf8");
// The catalogue module imports Hono-free modules only; stub the schema/seed
// imports so this can run without the worker runtime.
const stubbed = source
  .replace(/^import type .*$/gm, '')
  .replace(/from '\.\/schema'/g, "from './schema-stub.mjs'")
  .replace(/from '\.\/seed'/g, "from './seed-stub.mjs'")
  // Phase 7 gave `catalogue.ts` a `./grants` import (it seeds the role vocabulary).
  // This suite only exercises the price predicate, so the seeder is stubbed to a no-op
  // rather than pulling the worker's audit and D1 dependencies in with it.
  .replace(/from '\.\/grants'/g, "from './grants-stub.mjs'");
const { code } = esbuild.transformSync(stubbed, { loader: 'ts', format: 'esm', target: 'node20' });

const dir = mkdtempSync(path.join(tmpdir(), 'price-'));
writeFileSync(path.join(dir, 'catalogue.mjs'), code);
// The stub must export everything `catalogue.ts` imports, or the module fails to link.
// Phase 8 added the column-upgrade list and the lifecycle backfill.
writeFileSync(path.join(dir, 'schema-stub.mjs'), `export const BUSINESS_SCHEMA='';export const BUSINESS_UNIT_ID='business';export const PUBLIC_PRODUCT_COLUMNS=['public_id'];export const BUSINESS_COLUMN_UPGRADES=[];export const BUSINESS_LIFECYCLE_BACKFILL='';`);
writeFileSync(path.join(dir, 'seed-stub.mjs'), `export const SEED_CATEGORIES=[];export const SEED_PRODUCTS=[];export const SEED_COMPATIBILITY_RULES=[];export const SEED_MODULE={id:'business',slug:'pos-system',name:'POS System',description:'',lifecycle:'active',capabilities:['catalogue'],branding:{displayName:'POS',tagline:'',accent:'#15803d',icon:'store'}};`);
writeFileSync(path.join(dir, 'grants-stub.mjs'), `export const seedSystemRoles = async () => 0;`);

const { toPublicProduct, isPriceConfirmed } = await import(`file://${dir}/catalogue.mjs`);

let passed=0; const fails=[];
const check=(l,c,d='')=>{ if(c){passed++;console.log('  PASS '+l);} else {fails.push(l);console.log('  FAIL '+l+(d?` — ${d}`:''));} };

const row = (over={}) => ({
  public_id:'biz-test', unit_id:'business', category_id:'pos', slug:'test', sku:null,
  name:'Test Product', tagline:null, summary:null, description:null,
  outcomes_json:'[]', audience_json:'[]', status:'published', media_kind:'gallery',
  primary_media_id:null, sort_order:1, specs_json:'{}', features_json:'[]',
  warranty_text:null, lead_time_text:null, source_reference:null,
  price_minor:null, currency:'GHS', price_confirmed_at:null, published_at:null, updated_at:null,
  ...over,
});

console.log('\n== 1. no price row');
const none = toPublicProduct(row());
check('price key is absent', !('price' in none));
check('isPriceConfirmed is false', isPriceConfirmed(row()) === false);

console.log('\n== 2. a price with NO confirmation timestamp');
const unconfirmed = toPublicProduct(row({ price_minor: 125000 }));
check('price key stays absent', !('price' in unconfirmed));
check('the number does not appear anywhere in the JSON', !JSON.stringify(unconfirmed).includes('125000'));
check('nor as a formatted string', !JSON.stringify(unconfirmed).includes('1,250'));
check('isPriceConfirmed is false', isPriceConfirmed(row({ price_minor: 125000 })) === false);

console.log('\n== 3. a price WITH a confirmation timestamp');
const confirmed = toPublicProduct(row({ price_minor: 125000, price_confirmed_at: '2026-11-17T00:00:00Z' }));
check('price key is present', 'price' in confirmed);
check('formatted in GHS', confirmed.price.formatted === 'GHS 1,250.00', confirmed.price.formatted);
check('minor units preserved exactly', confirmed.price.minor === 125000);
check('pesewas render as two digits', toPublicProduct(row({price_minor:1205,price_confirmed_at:'2026-11-17T00:00:00Z'})).price.formatted === 'GHS 12.05');
check('zero renders as 0.00', toPublicProduct(row({price_minor:0,price_confirmed_at:'2026-11-17T00:00:00Z'})).price.formatted === 'GHS 0.00');

console.log('\n== 4. a blank confirmation string is not a confirmation');
const blank = toPublicProduct(row({ price_minor: 125000, price_confirmed_at: '   ' }));
check('price stays absent', !('price' in blank));

console.log('\n== 5. negative and non-finite values are rejected');
check('negative price rejected', !('price' in toPublicProduct(row({ price_minor: -500, price_confirmed_at:'2026-11-17T00:00:00Z' }))));
check('NaN rejected', !('price' in toPublicProduct(row({ price_minor: NaN, price_confirmed_at:'2026-11-17T00:00:00Z' }))));

console.log('\n== 6. internal fields never escape');
const internal = toPublicProduct(row({
  price_minor: 999, price_confirmed_at:'2026-11-17T00:00:00Z',
  // Simulate internal columns a future migration might add.
  supplier_cost_minor: 450, created_by: 'admin@example.com', price_confirmed_by: 'admin@example.com',
}));
const json = JSON.stringify(internal);
check('supplier cost never appears', !json.includes('450'));
check('no staff identity appears', !json.includes('admin@example.com'));
check('no internal id column appears', !json.includes('cost'));

console.log(`\n${fails.length===0?`PRICE GATE: ${passed} passed, 0 failed`:`PRICE GATE: ${passed} passed, ${fails.length} failed`}`);
for (const f of fails) console.log('  - '+f);
process.exit(fails.length?1:0);
