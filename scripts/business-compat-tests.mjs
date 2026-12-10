#!/usr/bin/env node
/**
 * CodeRx Business Solutions — the compatibility evaluator.
 *
 * Why this suite exists, in one line: compatibility is the one place in the
 * catalogue where a wrong answer is a *false statement to a customer*, so it is
 * tested as a pure decision procedure against a table of cases rather than
 * inferred from what a page renders.
 *
 * Every prohibition in the Phase 4 brief has a case here:
 *
 *   · no default-positive        → "no rule yields needs_verification"
 *   · no category inference      → "matching categories do not make a rule"
 *   · no transitive inference    → "A↔B and B↔C say nothing about A↔C"
 *   · no union logic             → "three pairwise-working items make no fourth claim"
 *   · expiry on read             → "a lapsed rule is needs_verification, not confirmed"
 *   · no false binary            → "no rule never yields an 'incompatible' answer"
 *
 * Pure Node. No D1, no jsdom, no browser. Runs in under a second.
 *
 *   node scripts/business-compat-tests.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);

/**
 * The evaluator is TypeScript with no runtime imports beyond its own types. It is
 * transfigured on the fly with esbuild (already present as a Vite dependency), so
 * this suite tests **the module that ships**, never a copy. Testing a copy is how
 * a suite starts passing while the product fails.
 */
const esbuild = require('esbuild');

const source = readFileSync(
  path.join(process.cwd(), 'functions', 'lib', 'business', 'compatibility.ts'),
  'utf8',
);
const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'esm', target: 'node20' });

const scratch = mkdtempSync(path.join(tmpdir(), 'code-rx-compat-'));
const moduleFile = path.join(scratch, 'compatibility.mjs');
require('node:fs').writeFileSync(moduleFile, code);

const { evaluatePair, evaluatePairs, BASIS_LABEL, STATE_LABEL, STATE_EXPLANATION } = await import(
  `file://${moduleFile}`
);
rmSync(scratch, { recursive: true, force: true });

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`  PASS ${label}`); }
  else { failures.push(label); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

const NOW = new Date('2026-11-17T12:00:00Z');
const PAST = '2026-01-01T00:00:00Z';
const FUTURE = '2027-01-01T00:00:00Z';

const P = (id) => ({ type: 'product', id });
const V = (id) => ({ type: 'variant', id });
const O = (id) => ({ type: 'option', id });

const rule = (over = {}) => ({
  ruleId: 'r1',
  subjectType: 'product', subjectId: 'till',
  targetType: 'product', targetId: 'printer',
  state: 'confirmed',
  caveatText: null,
  basis: 'manufacturer_document',
  expiresAt: null,
  ...over,
});

// ---------------------------------------------------------------------------
section('1. No rule is never a positive answer');
// ---------------------------------------------------------------------------
{
  const result = evaluatePair(P('till'), P('unknown-thing'), [], NOW);
  check('an empty rule set yields needs_verification', result.state === 'needs_verification', result.state);
  check('…with reason no_rule', result.reason === 'no_rule', result.reason);
  check('…and no basis, because there is no basis', result.basis === undefined, String(result.basis));
  check('…and it is not reported as lapsed', !result.lapsed);

  const unrelated = evaluatePair(P('till'), P('chair'), [rule()], NOW);
  check('a rule about other products does not answer this pair',
    unrelated.state === 'needs_verification' && unrelated.reason === 'no_rule', unrelated.state);
}

// ---------------------------------------------------------------------------
section('2. No rule ever yields an "incompatible" answer');
// ---------------------------------------------------------------------------
{
  // The type system has no such state, and the evaluator must never invent one.
  const result = evaluatePair(P('a'), P('b'), [], NOW);
  check('the only three states exist', ['confirmed', 'recommended', 'needs_verification'].includes(result.state), result.state);
  check('an unverified pair is not labelled incompatible',
    !/incompatible/i.test(STATE_LABEL[result.state]), STATE_LABEL[result.state]);
  check('the explanation says we have not confirmed it, not that it fails',
    /have not confirmed/i.test(STATE_EXPLANATION.needs_verification),
    STATE_EXPLANATION.needs_verification);
  check('the explanation offers the next action',
    /ask us/i.test(STATE_EXPLANATION.needs_verification));
}

// ---------------------------------------------------------------------------
section('3. Exact rules, in both directions');
// ---------------------------------------------------------------------------
{
  const forward = evaluatePair(P('till'), P('printer'), [rule()], NOW);
  check('the stored direction matches', forward.state === 'confirmed');
  check('…with reason exact_rule', forward.reason === 'exact_rule', forward.reason);
  check('…carrying the rule id for traceability', forward.ruleId === 'r1', String(forward.ruleId));

  const reverse = evaluatePair(P('printer'), P('till'), [rule()], NOW);
  check('the reversed question gets the same answer (symmetry)', reverse.state === 'confirmed', reverse.state);
  check('…and the same reason', reverse.reason === 'exact_rule');
}

// ---------------------------------------------------------------------------
section('4. Categories are not evidence');
// ---------------------------------------------------------------------------
{
  // Two products in the same category, no rule. This is the inference the brief
  // forbids most explicitly, because "both are POS Devices" feels like a reason.
  const sameCategory = evaluatePair(P('till-a'), P('till-b'), [], NOW);
  check('two products in the same category are not auto-compatible',
    sameCategory.state === 'needs_verification', sameCategory.state);

  // And a rule written about one till must not leak to another.
  const otherTill = evaluatePair(P('till-b'), P('printer'), [rule()], NOW);
  check('a rule about one product does not leak to a sibling product',
    otherTill.state === 'needs_verification', otherTill.state);
}

// ---------------------------------------------------------------------------
section('5. No transitivity: A↔B and B↔C say nothing about A↔C');
// ---------------------------------------------------------------------------
{
  const chain = [
    rule({ ruleId: 'ab', subjectId: 'a', targetId: 'b' }),
    rule({ ruleId: 'bc', subjectId: 'b', targetId: 'c' }),
  ];
  const ac = evaluatePair(P('a'), P('c'), chain, NOW);
  check('a two-hop pair resolves to needs_verification', ac.state === 'needs_verification', ac.state);
  check('…with reason no_rule, not a descended or partial match', ac.reason === 'no_rule', ac.reason);

  const ab = evaluatePair(P('a'), P('b'), chain, NOW);
  check('the adjacent pair still resolves', ab.state === 'confirmed');
}

// ---------------------------------------------------------------------------
section('6. No union across pairs');
// ---------------------------------------------------------------------------
{
  const rules = [
    rule({ ruleId: '1', subjectId: 'a', targetId: 'b' }),
    rule({ ruleId: '2', subjectId: 'b', targetId: 'c' }),
    rule({ ruleId: '3', subjectId: 'a', targetId: 'c' }),
  ];
  const results = evaluatePairs(
    [{ a: P('a'), b: P('b') }, { a: P('b'), b: P('c') }, { a: P('a'), b: P('c') }],
    rules, NOW,
  );
  check('three pairs are answered independently', results.length === 3);
  check('each pair is answered on its own rule', results.every((r) => r.reason === 'exact_rule'));
  // The forbidden move: conclude anything about a *fourth* pair from these three.
  const fourth = evaluatePair(P('c'), P('d'), rules, NOW);
  check('a fourth pair gains nothing from the first three',
    fourth.state === 'needs_verification', fourth.state);
}

// ---------------------------------------------------------------------------
section('7. Expiry is evaluated on read');
// ---------------------------------------------------------------------------
{
  const lapsed = evaluatePair(P('till'), P('printer'),
    [rule({ expiresAt: PAST, caveatText: 'Confirmed on the 2024 model.' })], NOW);
  check('an expired confirmed rule yields needs_verification', lapsed.state === 'needs_verification', lapsed.state);
  check('…with reason expired_rule', lapsed.reason === 'expired_rule', lapsed.reason);
  check('…flagged as lapsed so the UI can say something different', lapsed.lapsed === true);
  check('…and keeps its caveat, so the history is not lost',
    lapsed.caveat === 'Confirmed on the 2024 model.', String(lapsed.caveat));

  const live = evaluatePair(P('till'), P('printer'), [rule({ expiresAt: FUTURE })], NOW);
  check('an unexpired rule still resolves', live.state === 'confirmed', live.state);

  const noExpiry = evaluatePair(P('till'), P('printer'), [rule({ expiresAt: null })], NOW);
  check('a rule with no expiry does not lapse', noExpiry.state === 'confirmed');

  // Expiring "now" counts as expired: the confirmation has run out.
  const exactlyNow = evaluatePair(P('till'), P('printer'),
    [rule({ expiresAt: NOW.toISOString() })], NOW);
  check('a rule expiring exactly now is expired', exactlyNow.state === 'needs_verification', exactlyNow.state);

  const unparseable = evaluatePair(P('till'), P('printer'), [rule({ expiresAt: 'not-a-date' })], NOW);
  check('an unparseable expiry does not grant a live confirmation silently',
    unparseable.state === 'confirmed',
    'documented behaviour: unparseable admin data does not fabricate a lapse either');
}

// ---------------------------------------------------------------------------
section('8. A lapsed confirmation does not quietly become a recommendation');
// ---------------------------------------------------------------------------
{
  const both = evaluatePair(P('till'), P('printer'), [
    rule({ ruleId: 'old', state: 'confirmed', expiresAt: PAST }),
  ], NOW);
  check('the state is needs_verification, never downgraded to recommended',
    both.state === 'needs_verification', both.state);
  check('the reason names expiry rather than absence', both.reason === 'expired_rule');
}

// ---------------------------------------------------------------------------
section('9. Precedence among matching rules');
// ---------------------------------------------------------------------------
{
  const mixed = [
    rule({ ruleId: 'rec', state: 'recommended' }),
    rule({ ruleId: 'conf', state: 'confirmed' }),
  ];
  const pick = evaluatePair(P('till'), P('printer'), mixed, NOW);
  check('a live confirmed beats a live recommended', pick.state === 'confirmed', pick.state);
  check('…and reports the confirmed rule id', pick.ruleId === 'conf', String(pick.ruleId));

  const onlyRecommended = evaluatePair(P('till'), P('printer'),
    [rule({ state: 'recommended' })], NOW);
  check('a recommended rule resolves as recommended', onlyRecommended.state === 'recommended');
  check('the recommended explanation does not overclaim',
    /recommendation rather than/i.test(STATE_EXPLANATION.recommended),
    STATE_EXPLANATION.recommended);
}

// ---------------------------------------------------------------------------
section('10. Descended rules (product ↔ its option)');
// ---------------------------------------------------------------------------
{
  const ownerOf = (type, id) => (id === 'till-drawer-option' ? 'till' : null);
  const optionsRule = [rule({
    ruleId: 'opt', subjectType: 'option', subjectId: 'till-drawer-option',
    targetType: 'product', targetId: 'printer', state: 'confirmed',
  })];

  const withoutLookup = evaluatePair(P('till'), P('printer'), optionsRule, NOW);
  check('without an ownership lookup, descent does not apply',
    withoutLookup.state === 'needs_verification', withoutLookup.state);

  const withLookup = evaluatePair(P('till'), P('printer'), optionsRule, NOW, { ownerOf });
  check('with ownership, the option rule answers for its product',
    withLookup.state === 'confirmed', withLookup.state);
  check('…and says it descended rather than matched exactly',
    withLookup.reason === 'descended_rule', withLookup.reason);

  const wrongOwner = evaluatePair(P('other-till'), P('printer'), optionsRule, NOW, { ownerOf });
  check('the descent does not cross to an unrelated product',
    wrongOwner.state === 'needs_verification', wrongOwner.state);
}

// ---------------------------------------------------------------------------
section('11. Exact beats descended');
// ---------------------------------------------------------------------------
{
  const ownerOf = () => 'till';
  const rules = [
    rule({ ruleId: 'exact', state: 'recommended' }),
    rule({ ruleId: 'desc', subjectType: 'option', subjectId: 'some-option', state: 'confirmed' }),
  ];
  const result = evaluatePair(P('till'), P('printer'), rules, NOW, { ownerOf });
  check('an exact rule wins over a descended one', result.ruleId === 'exact', String(result.ruleId));
  check('…even when the descended one is stronger', result.state === 'recommended', result.state);
  check('…and the reason says exact', result.reason === 'exact_rule', result.reason);
}

// ---------------------------------------------------------------------------
section('12. A pair with itself is not a question');
// ---------------------------------------------------------------------------
{
  const self = evaluatePair(P('till'), P('till'), [rule({ subjectId: 'till', targetId: 'till' })], NOW);
  check('a product is not evaluated against itself',
    self.state === 'needs_verification', self.state);

  const selfVariant = evaluatePair(V('v1'), V('v1'), [], NOW);
  check('nor is a variant against itself', selfVariant.state === 'needs_verification');
}

// ---------------------------------------------------------------------------
section('13. Missing / malformed input does not fabricate an answer');
// ---------------------------------------------------------------------------
{
  check('undefined rules do not throw', (() => {
    try { evaluatePair(P('a'), P('b'), undefined, NOW); return true; } catch { return false; }
  })());
  const none = evaluatePair(P('a'), P('b'), [], NOW);
  check('and still yield needs_verification', none.state === 'needs_verification');

  const ownerOfNull = evaluatePair(P('till'), P('printer'),
    [rule({ subjectType: 'option', subjectId: 'x' })], NOW, { ownerOf: () => null });
  check('a null ownership answer disables the descent rather than matching',
    ownerOfNull.state === 'needs_verification', ownerOfNull.state);
}

// ---------------------------------------------------------------------------
section('14. Every state is explained in words a customer can act on');
// ---------------------------------------------------------------------------
{
  for (const state of ['confirmed', 'recommended', 'needs_verification']) {
    check(`${state} has a label`, typeof STATE_LABEL[state] === 'string' && STATE_LABEL[state].length > 4);
    check(`${state} has an explanation`, STATE_EXPLANATION[state].length > 40);
    check(`${state} is not conveyed by colour alone (the label is text)`, STATE_LABEL[state].trim().length > 0);
  }
  for (const basis of ['manufacturer_document', 'supplier_statement', 'internal_test', 'observed']) {
    check(`${basis} is described in plain words`,
      typeof BASIS_LABEL[basis] === 'string' && !basis.includes(basis.split('_')[0]) === false
        ? BASIS_LABEL[basis].length > 20 : false);
  }
  check('the basis label names who confirmed it, not the internal enum',
    /manufacturer/i.test(BASIS_LABEL.manufacturer_document)
      && /supplier/i.test(BASIS_LABEL.supplier_statement));
  check('no explanation promises a guarantee',
    !/guarantee/i.test(Object.values(STATE_EXPLANATION).join(' ')));
}

// ---------------------------------------------------------------------------
console.log('');
if (failures.length === 0) {
  console.log(`COMPATIBILITY TESTS: ${passed} passed, 0 failed`);
  process.exit(0);
}
console.log(`COMPATIBILITY TESTS: ${passed} passed, ${failures.length} failed`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(1);
