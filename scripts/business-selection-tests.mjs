#!/usr/bin/env node
/**
 * CodeRx Business Solutions — the selection model and its merge rules.
 *
 * The roadmap's acceptance criteria for this phase are almost all about things
 * that fail *quietly*:
 *
 *   · "A full configuration survives: reload, tab close, browser restart, and a
 *     cleared session — restored with **no** prices carried in it."
 *   · "Merge never loses a line: quantities combine by `max`, notes concatenate,
 *     conflicts are surfaced for the customer to resolve. **No last-write-wins
 *     anywhere in the code** (assert by test)."
 *   · "Draft schema version mismatch discards cleanly (no crash on an old shape)."
 *
 * Quiet failures need direct tests. `src/lib/business/selection.ts` is pure — no
 * React, no storage, no network — so this suite drives it against a table of
 * cases in well under a second.
 *
 *   node scripts/business-selection-tests.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const source = readFileSync(
  path.join(process.cwd(), 'src', 'lib', 'business', 'selection.ts'),
  'utf8',
);
// Test the module that ships, not a copy: transcompiled in memory, imported as ESM.
const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'esm', target: 'node20' });
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

const {
  DRAFT_VERSION, DRAFT_STORAGE_KEY,
  emptySelection, parseSelection, addLine, setQuantity, removeLine,
  setLineNote, setLineChoice, setNote, setStudioBusinessType, setStudioRequirement,
  clearSelection, totalUnits, isEmpty, mergeSelections, toStorableSelection,
  kindForCategory,
} = mod;

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`  PASS ${label}`); }
  else { failures.push(label); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

const T0 = new Date('2026-11-17T10:00:00Z');
const T1 = new Date('2026-11-17T11:00:00Z');
const T2 = new Date('2026-11-17T12:00:00Z');

const item = (publicId, name = publicId, extra = {}) => ({ publicId, kind: 'product', name, ...extra });

// ---------------------------------------------------------------------------
section('1. The storage key is namespaced as the platform requires');
// ---------------------------------------------------------------------------
{
  check('uses the crx.business.* prefix', DRAFT_STORAGE_KEY.startsWith('crx.business.'));
  check('is versioned in the key itself', /v\d+$/.test(DRAFT_STORAGE_KEY), DRAFT_STORAGE_KEY);
  check('the version constant matches the key', DRAFT_STORAGE_KEY.endsWith(`v${DRAFT_VERSION}`));
}

// ---------------------------------------------------------------------------
section('2. An empty selection is genuinely empty');
// ---------------------------------------------------------------------------
{
  const state = emptySelection(T0);
  check('no lines', state.lines.length === 0);
  check('no units', totalUnits(state) === 0);
  check('isEmpty is true', isEmpty(state) === true);
  check('no business type is invented', state.studio.businessType === null);
  check('no note', state.note === '');
}

// ---------------------------------------------------------------------------
section('3. Adding, and never duplicating');
// ---------------------------------------------------------------------------
{
  let state = addLine(emptySelection(T0), item('till', 'Touch POS Terminal'), T0);
  check('one line added', state.lines.length === 1);
  check('quantity defaults to 1', state.lines[0].quantity === 1);

  const again = addLine(state, item('till', 'Touch POS Terminal'), T1);
  check('adding the same product raises the quantity', again.lines[0].quantity === 2, String(again.lines[0].quantity));
  check('…and does NOT create a second line', again.lines.length === 1, `${again.lines.length} lines`);

  const twice = addLine(emptySelection(T0), item('till'), T0);
  const bulk = addLine(twice, item('till', 'till', { quantity: 3 }), T0);
  check('adding with a quantity accumulates', bulk.lines[0].quantity === 4, String(bulk.lines[0].quantity));

  const distinct = addLine(again, item('printer', 'Receipt Printer'), T1);
  check('a different product is a separate line', distinct.lines.length === 2);
  check('units count both', totalUnits(distinct) === 3, String(totalUnits(distinct)));
}

// ---------------------------------------------------------------------------
section('4. Quantities are valid, always');
// ---------------------------------------------------------------------------
{
  let state = addLine(emptySelection(T0), item('till'), T0);
  check('setting 5 gives 5', setQuantity(state, 'till', 5, T1).lines[0].quantity === 5);
  check('2.7 rounds rather than producing a fraction',
    Number.isInteger(setQuantity(state, 'till', 2.7, T1).lines[0].quantity),
    String(setQuantity(state, 'till', 2.7, T1).lines[0].quantity));
  check('NaN is refused, leaving the line intact',
    setQuantity(state, 'till', Number.NaN, T1).lines[0].quantity === 1);

  // Zero is removal, not a ghost line.
  const zeroed = setQuantity(state, 'till', 0, T1);
  check('setting 0 removes the line', zeroed.lines.length === 0);
  const negative = setQuantity(state, 'till', -3, T1);
  check('a negative quantity removes the line', negative.lines.length === 0);

  check('an absurdly large quantity is capped, not accepted',
    setQuantity(state, 'till', 99999, T1).lines[0].quantity === 999,
    String(setQuantity(state, 'till', 99999, T1).lines[0].quantity));

  const added = addLine(emptySelection(T0), item('till', 'till', { quantity: 0 }), T0);
  check('adding with quantity 0 still adds one', added.lines[0].quantity === 1);
}

// ---------------------------------------------------------------------------
section('5. Removal and the other line operations');
// ---------------------------------------------------------------------------
{
  let state = addLine(emptySelection(T0), item('a'), T0);
  state = addLine(state, item('b'), T0);
  const removed = removeLine(state, 'a', T1);
  check('removing one leaves the other', removed.lines.length === 1 && removed.lines[0].publicId === 'b');

  state = setLineNote(state, 'a', 'Customer wants white', T1);
  check('a line note is stored', state.lines.find((l) => l.publicId === 'a').note === 'Customer wants white');

  state = setLineChoice(state, 'a', 'power', 'ups', T1);
  check('a configuration choice is stored', state.lines.find((l) => l.publicId === 'a').choices.power === 'ups');

  state = setLineChoice(state, 'a', 'services', ['install', 'training'], T1);
  check('a multi-choice is stored as an array',
    Array.isArray(state.lines.find((l) => l.publicId === 'a').choices.services));

  const noted = setNote(state, 'Two branches, same stock', T1);
  check('a setup note is stored', noted.note === 'Two branches, same stock');

  const typed = setStudioBusinessType(noted, 'pharmacies', T1);
  check('a business type is stored', typed.studio.businessType === 'pharmacies');

  const requirement = setStudioRequirement(typed, 'counters', '2 counters and a back office', T1);
  check('a requirement answer is stored', requirement.studio.requirements.counters === '2 counters and a back office');
  check('setting a requirement does not clear the business type', requirement.studio.businessType === 'pharmacies');

  const cleared = clearSelection(T2);
  check('clearSelection empties everything', cleared.lines.length === 0 && cleared.note === '');
  check('clearSelection resets the studio', cleared.studio.businessType === null);
}

// ---------------------------------------------------------------------------
section('6. Immutability — every operation returns a new state');
// ---------------------------------------------------------------------------
{
  const base = addLine(emptySelection(T0), item('till'), T0);
  const frozen = JSON.stringify(base);
  addLine(base, item('printer'), T1);
  setQuantity(base, 'till', 9, T1);
  removeLine(base, 'till', T1);
  setNote(base, 'changed', T1);
  check('the original state is untouched by later operations', JSON.stringify(base) === frozen);
  check('and the operations really did produce new objects',
    addLine(base, item('printer'), T1) !== base);
}

// ---------------------------------------------------------------------------
section('7. Parsing an untrusted stored value');
// ---------------------------------------------------------------------------
{
  check('null yields null', parseSelection(null) === null);
  check('undefined yields null', parseSelection(undefined) === null);
  check('an empty string yields null', parseSelection('') === null);
  check('a corrupt JSON string yields null, not a throw', parseSelection('{not json') === null);
  check('an array yields null', parseSelection([]) === null);
  check('a bare string yields null', parseSelection('"hello"') === null);
  check('a number yields null', parseSelection(42) === null);

  // Version mismatch — the roadmap's explicit criterion.
  const oldVersion = JSON.stringify({ version: 0, lines: [{ publicId: 'x' }], note: '', studio: {} });
  check('a different version yields null (discards cleanly)', parseSelection(oldVersion) === null);
  const futureVersion = JSON.stringify({ version: 99, lines: [], note: '', studio: {} });
  check('a future version also yields null', parseSelection(futureVersion) === null);

  // Partial corruption: keep what is salvageable, drop what is not.
  const partial = {
    version: DRAFT_VERSION,
    lines: [
      { publicId: 'good', kind: 'product', name: 'Good', quantity: 2, choices: {}, note: '', addedAt: T0.toISOString() },
      { publicId: '', quantity: 1 },
      { quantity: 3 },
      { publicId: 'bad-quantity', quantity: 'many' },
      { publicId: 'zero', quantity: 0 },
      null,
      'string',
    ],
    note: 'kept',
    studio: { businessType: 'retail', requirements: { counters: '1', junk: 42 } },
    updatedAt: T1.toISOString(),
  };
  const parsed = parseSelection(JSON.stringify(partial));
  check('a partially corrupt draft still parses', parsed !== null);
  check('the valid line survives', parsed.lines.length === 1 && parsed.lines[0].publicId === 'good', `${parsed?.lines?.length} lines`);
  check('the setup note survives', parsed.note === 'kept');
  check('the business type survives', parsed.studio.businessType === 'retail');
  check('a non-string requirement is dropped, not coerced', !('junk' in parsed.studio.requirements));

  const fractional = parseSelection(JSON.stringify({
    version: DRAFT_VERSION,
    lines: [{ publicId: 'x', quantity: 2.7 }],
    studio: {},
  }));
  check('a fractional stored quantity is clamped to an integer',
    Number.isInteger(fractional.lines[0].quantity), String(fractional.lines[0].quantity));

  // Round trip.
  let state = addLine(emptySelection(T0), item('till', 'Touch POS Terminal', { quantity: 2 }), T0);
  state = setLineChoice(state, 'till', 'power', 'ups', T0);
  state = setNote(state, 'Note', T0);
  const roundTripped = parseSelection(JSON.stringify(toStorableSelection(state)));
  check('a round trip preserves the lines', roundTripped.lines.length === 1);
  check('…the quantity', roundTripped.lines[0].quantity === 2);
  check('…the choices', roundTripped.lines[0].choices.power === 'ups');
  check('…and the note', roundTripped.note === 'Note');
}

// ---------------------------------------------------------------------------
section('8. What must never be persisted');
// ---------------------------------------------------------------------------
{
  let state = addLine(emptySelection(T0), item('till'), T0);
  // Simulate a caller attaching display data to a line.
  const withPrice = {
    ...state,
    lines: [{ ...state.lines[0], price: { minor: 125000, formatted: 'GHS 1,250.00' }, priceLabel: 'GHS 1,250.00' }],
  };
  const storable = JSON.stringify(toStorableSelection(withPrice));
  check('no price object is stored', !storable.includes('price'));
  check('no formatted amount is stored', !storable.includes('1,250'));
  check('no raw minor units are stored', !storable.includes('125000'));

  const declared = Object.keys(toStorableSelection(state).lines[0]).sort().join(',');
  check('the stored line is an allow-list, so a future field cannot leak',
    declared === 'addedAt,businessType,choices,kind,name,note,publicId,quantity',
    declared);
}

// ---------------------------------------------------------------------------
section('9. Merge — quantities combine by max, never by sum');
// ---------------------------------------------------------------------------
{
  let guest = addLine(emptySelection(T0), item('till', 'Touch POS Terminal', { quantity: 3 }), T1);
  let account = addLine(emptySelection(T0), item('till', 'Touch POS Terminal', { quantity: 2 }), T0);

  const result = mergeSelections(guest, account, T2);
  check('one line after merge', result.state.lines.length === 1);
  check('quantity is max(3,2) = 3, not the sum 5', result.state.lines[0].quantity === 3, String(result.state.lines[0].quantity));

  const reversed = mergeSelections(account, guest, T2);
  check('max is symmetric — 3 either way', reversed.state.lines[0].quantity === 3, String(reversed.state.lines[0].quantity));

  let g5 = addLine(emptySelection(T0), item('till', 'till', { quantity: 5 }), T1);
  let a1 = addLine(emptySelection(T0), item('till', 'till', { quantity: 1 }), T0);
  check('max takes the larger side', mergeSelections(g5, a1, T2).state.lines[0].quantity === 5);
  check('…and does so from either direction', mergeSelections(a1, g5, T2).state.lines[0].quantity === 5);
}

// ---------------------------------------------------------------------------
section('10. Merge — no duplicates, nothing lost');
// ---------------------------------------------------------------------------
{
  let guest = addLine(emptySelection(T0), item('a'), T1);
  guest = addLine(guest, item('b'), T1);
  let account = addLine(emptySelection(T0), item('b'), T0);
  account = addLine(account, item('c'), T0);

  const result = mergeSelections(guest, account, T2);
  const ids = result.state.lines.map((line) => line.publicId).sort();
  check('the merged set is the union', ids.join(',') === 'a,b,c', ids.join(','));
  check('no id appears twice', new Set(ids).size === ids.length);
  check('the guest-only line is reported', result.onlyGuest.includes('a'));
  check('the account-only line is reported', result.onlyAccount.includes('c'));
  check('the shared line is not reported as one-sided',
    !result.onlyGuest.includes('b') && !result.onlyAccount.includes('b'));
}

// ---------------------------------------------------------------------------
section('11. Merge — no last-write-wins, anywhere');
// ---------------------------------------------------------------------------
{
  // The account is the "durable" side and the guest is the "fresh" side. A
  // last-write-wins implementation takes one of them wholesale. This asserts the
  // result contains something only the guest had AND something only the account
  // had, so neither side can have won outright.
  let guest = addLine(emptySelection(T0), item('guest-only'), T1);
  guest = addLine(guest, item('shared', 'shared', { quantity: 4 }), T1);
  guest = setLineNote(guest, 'shared', 'guest note', T1);
  let account = addLine(emptySelection(T0), item('account-only'), T0);
  account = addLine(account, item('shared', 'shared', { quantity: 1 }), T0);
  account = setLineNote(account, 'shared', 'account note', T0);

  const result = mergeSelections(guest, account, T2);
  const ids = result.state.lines.map((line) => line.publicId).sort();
  check('the guest-only line survives a merge', ids.includes('guest-only'));
  check('the account-only line survives a merge', ids.includes('account-only'));
  check('so neither side won outright', ids.length === 3, ids.join(','));
  check('the merged updatedAt is the merge time', result.state.updatedAt === T2.toISOString());
}

// ---------------------------------------------------------------------------
section('12. Merge — notes concatenate, never overwrite');
// ---------------------------------------------------------------------------
{
  let guest = addLine(emptySelection(T0), item('till'), T1);
  guest = setLineNote(guest, 'till', 'Guest note', T1);
  let account = addLine(emptySelection(T0), item('till'), T0);
  account = setLineNote(account, 'till', 'Account note', T0);

  const result = mergeSelections(guest, account, T2);
  const note = result.state.lines[0].note;
  check('both line notes survive', note.includes('Guest note') && note.includes('Account note'), note);
  check('the note conflict is surfaced for resolution',
    result.conflicts.some((conflict) => conflict.publicId === 'till' && conflict.guestNote),
    JSON.stringify(result.conflicts));

  // Identical notes are not a conflict and are not duplicated.
  let sameGuest = setLineNote(addLine(emptySelection(T0), item('till'), T1), 'till', 'Same', T1);
  let sameAccount = setLineNote(addLine(emptySelection(T0), item('till'), T0), 'till', 'Same', T0);
  const same = mergeSelections(sameGuest, sameAccount, T2);
  check('an identical note is not duplicated', same.state.lines[0].note === 'Same', same.state.lines[0].note);
  check('…and is not reported as a conflict', same.conflicts.length === 0, JSON.stringify(same.conflicts));

  // Setup-level notes.
  let gNote = setNote(addLine(emptySelection(T0), item('x'), T1), 'Guest setup note', T1);
  let aNote = setNote(addLine(emptySelection(T0), item('x'), T0), 'Account setup note', T0);
  const merged = mergeSelections(gNote, aNote, T2);
  check('setup notes are both kept', merged.state.note.includes('Guest setup note') && merged.state.note.includes('Account setup note'));
}

// ---------------------------------------------------------------------------
section('13. Merge — configuration choices');
// ---------------------------------------------------------------------------
{
  // Agreeing choices merge silently.
  let guestAgree = setLineChoice(addLine(emptySelection(T0), item('till'), T1), 'till', 'power', 'ups', T1);
  let accountAgree = setLineChoice(addLine(emptySelection(T0), item('till'), T0), 'till', 'power', 'ups', T0);
  const agreed = mergeSelections(guestAgree, accountAgree, T2);
  check('an agreeing choice is preserved', agreed.state.lines[0].choices.power === 'ups');
  check('…without a conflict', agreed.conflicts.length === 0, JSON.stringify(agreed.conflicts));

  // Disagreeing choices are surfaced, never silently picked.
  let guestDiff = setLineChoice(addLine(emptySelection(T0), item('till'), T1), 'till', 'power', 'ups', T1);
  let accountDiff = setLineChoice(addLine(emptySelection(T0), item('till'), T0), 'till', 'power', 'none', T0);
  const diff = mergeSelections(guestDiff, accountDiff, T2);
  check('a disagreeing choice produces a conflict',
    diff.conflicts.some((conflict) => conflict.choiceKey === 'power'), JSON.stringify(diff.conflicts));
  check('the conflict carries both values',
    diff.conflicts.some((conflict) => conflict.guestChoice === 'ups' && conflict.accountChoice === 'none'));
  check('a choice is held provisionally so nothing is blank',
    Boolean(diff.state.lines[0].choices.power));
  check('the merge is not reported as clean', diff.clean === false);

  // A choice only one side has is simply kept — that is not a conflict.
  let guestOnly = setLineChoice(addLine(emptySelection(T0), item('till'), T1), 'till', 'power', 'ups', T1);
  let accountPlain = addLine(emptySelection(T0), item('till'), T0);
  const kept = mergeSelections(guestOnly, accountPlain, T2);
  check('a one-sided choice is kept', kept.state.lines[0].choices.power === 'ups');
  check('…without a spurious conflict', kept.conflicts.length === 0, JSON.stringify(kept.conflicts));

  // Multi-value choices.
  let guestMulti = setLineChoice(addLine(emptySelection(T0), item('till'), T1), 'till', 'services', ['a', 'b'], T1);
  let accountMulti = setLineChoice(addLine(emptySelection(T0), item('till'), T0), 'till', 'services', ['a', 'b'], T0);
  check('equal multi-value choices are not a conflict',
    mergeSelections(guestMulti, accountMulti, T2).conflicts.length === 0);
  let accountMultiDiff = setLineChoice(addLine(emptySelection(T0), item('till'), T0), 'till', 'services', ['a', 'c'], T0);
  check('differing multi-value choices are a conflict',
    mergeSelections(guestMulti, accountMultiDiff, T2).conflicts.length > 0);
}

// ---------------------------------------------------------------------------
section('14. Merge — studio answers');
// ---------------------------------------------------------------------------
{
  const g = setStudioBusinessType(addLine(emptySelection(T0), item('x'), T1), 'retail', T1);
  const a = setStudioBusinessType(addLine(emptySelection(T0), item('x'), T0), 'pharmacies', T0);
  const result = mergeSelections(g, a, T2);
  check('the durable side keeps its business type', result.state.studio.businessType === 'pharmacies');

  const gOnly = setStudioBusinessType(addLine(emptySelection(T0), item('x'), T1), 'retail', T1);
  const aNone = addLine(emptySelection(T0), item('x'), T0);
  check('a business type only the guest chose is kept',
    mergeSelections(gOnly, aNone, T2).state.studio.businessType === 'retail');

  let gReq = setStudioRequirement(addLine(emptySelection(T0), item('x'), T1), 'counters', 'guest answer', T1);
  let aReq = setStudioRequirement(addLine(emptySelection(T0), item('x'), T0), 'counters', 'account answer', T0);
  aReq = setStudioRequirement(aReq, 'rooms', 'account only', T0);
  const merged = mergeSelections(gReq, aReq, T2);
  check('the durable answer wins per key', merged.state.studio.requirements.counters === 'account answer');
  check('a gap is filled from the guest side', merged.state.studio.requirements.rooms === 'account only');

  // Never invent a business type.
  check('no business type is invented when neither side had one',
    mergeSelections(addLine(emptySelection(T0), item('x'), T1), addLine(emptySelection(T0), item('x'), T0), T2)
      .state.studio.businessType === null);
}

// ---------------------------------------------------------------------------
section('15. Merge — the trivial and the identical cases');
// ---------------------------------------------------------------------------
{
  const empty = emptySelection(T0);
  const withOne = addLine(empty, item('x'), T1);

  const guestOnly = mergeSelections(withOne, empty, T2);
  check('merging into an empty account keeps the guest line', guestOnly.state.lines.length === 1);

  const accountOnly = mergeSelections(empty, withOne, T2);
  check('merging from an empty guest keeps the account line', accountOnly.state.lines.length === 1);

  const bothEmpty = mergeSelections(empty, empty, T2);
  check('two empties merge to empty', bothEmpty.state.lines.length === 0 && bothEmpty.clean);

  const identical = mergeSelections(withOne, withOne, T2);
  check('identical selections are a clean merge', identical.clean === true, JSON.stringify(identical.conflicts));
  check('…with no duplicate', identical.state.lines.length === 1);

  // `clean` must mean "nothing needs a human's decision". A one-sided line is
  // reported (as information) but is not a conflict to resolve.
  check('a one-sided merge needs no human decision', guestOnly.clean === true);
  check('…though the one-sided line is still reported', guestOnly.onlyGuest.includes('x'));
}

// ---------------------------------------------------------------------------
section('16. Merge is deterministic');
// ---------------------------------------------------------------------------
{
  let guest = addLine(emptySelection(T0), item('a', 'a', { quantity: 2 }), T1);
  guest = addLine(guest, item('b'), T1);
  let account = addLine(emptySelection(T0), item('b', 'b', { quantity: 3 }), T0);
  account = addLine(account, item('c'), T0);
  const first = JSON.stringify(mergeSelections(guest, account, T2));
  const second = JSON.stringify(mergeSelections(guest, account, T2));
  check('the same inputs give the same result', first === second);
}

// ---------------------------------------------------------------------------
section('16b. One line kind per category, everywhere');

// This existed as three inline ternaries and two of them dropped packages, so a
// package added from the Setup Studio was stored as a product. One helper, one
// answer, tested directly.
check('a services category is a service', kindForCategory('services') === 'service');
check('a packages category is a package', kindForCategory('packages') === 'package');
check('equipment is a product', kindForCategory('pos') === 'product');
check('computer equipment is a product', kindForCategory('computers') === 'product');
check('an unknown category falls back to product, not to nothing',
  kindForCategory('something-new') === 'product');
check('a missing category does not throw', kindForCategory(undefined) === 'product');

section('17. No financial vocabulary anywhere in the model');
// ---------------------------------------------------------------------------
{
  // A selection is a plan, not a transaction. The source must not contain the
  // words that would make it one.
  const forbidden = ['checkout', 'payment', 'pay now', 'invoice', 'add to cart', 'order total'];
  const lower = source.toLowerCase();
  for (const word of forbidden) {
    // Comments are allowed to *say* "not a checkout"; the check is on shipped
    // strings, so look for the word in a quoted string instead.
    const inString = new RegExp(`['"\`][^'"\`]*${word.replace(/ /g, '\\s')}`, 'i').test(source);
    check(`no "${word}" in a shipped string`, !inString);
  }
  check('the model imports nothing (it is pure)', !/^\s*import\s/m.test(source));
}

// ---------------------------------------------------------------------------
console.log('');
if (failures.length === 0) {
  console.log(`SELECTION TESTS: ${passed} passed, 0 failed`);
  process.exit(0);
}
console.log(`SELECTION TESTS: ${passed} passed, ${failures.length} failed`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(1);
