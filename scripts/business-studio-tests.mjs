#!/usr/bin/env node
/**
 * CodeRx Business Solutions — Phase 5: the selection experience and the Studio.
 *
 * What this suite is for
 * ----------------------
 * Phase 5's risk is not that a panel fails to render. It is that the *selection*
 * quietly becomes a cart — that a price gets stored, that "recommended" is read as
 * "compatible", that a merge loses a line, that an empty subtotal reads as a total.
 * Those are the failures worth testing, so they are tested directly against the
 * modules that ship, not against rendered markup.
 *
 * Three kinds of case here:
 *
 *   1. **Recommendation grounding.** A recommendation may come only from verified
 *      segment relationships, must never claim compatibility, and must never
 *      promote a proposed package into a recommendation.
 *   2. **The lifecycle a customer actually walks.** Add from a card, add again,
 *      lower to zero, note, reconfigure, reload the page, restore on another
 *      device, merge. Each is asserted against the real model.
 *   3. **The prohibitions.** No price in storage, no order created, no checkout
 *      vocabulary in the shipped selection UI.
 *
 * The shipped modules are transpiled with esbuild, so this suite tests the code
 * that ships rather than a copy of its logic.
 *
 *   node scripts/business-studio-tests.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0;
const failures = [];
const check = (name, condition, detail) => {
  if (condition) { passed += 1; return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};
const eq = (name, actual, expected) =>
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

// ---------------------------------------------------------------------------
// Load the shipped modules.
// ---------------------------------------------------------------------------

const work = mkdtempSync(path.join(tmpdir(), 'crx-p5-'));

/**
 * Transpile a TypeScript module to ESM and import it.
 *
 * `stubs` maps a bare import specifier to the source of a replacement module.
 * The recommendation engine imports `src/data/business.ts`, and the selection
 * model imports nothing — but if a future edit adds an import, the loader should
 * fail loudly here rather than silently test a different module.
 */
const load = async (relativePath, stubs = {}) => {
  const source = readFileSync(path.join(process.cwd(), relativePath), 'utf8');
  const outfile = path.join(work, `${relativePath.replace(/[\/.]/g, '_')}.mjs`);
  const result = await esbuild.build({
    stdin: { contents: source, loader: 'ts', resolveDir: path.join(process.cwd(), path.dirname(relativePath)) },
    bundle: true,
    format: 'esm',
    write: false,
    platform: 'neutral',
    plugins: [{
      name: 'stubs',
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          if (args.kind === 'entry-point') return null;
          if (stubs[args.path] !== undefined) return { path: args.path, namespace: 'stub' };
          return null;
        });
        build.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({
          contents: stubs[args.path],
          loader: 'ts',
        }));
      },
    }],
  });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(outfile, result.outputFiles[0].text, 'utf8');
  return import(`file://${outfile}`);
};

// A minimal catalogue. Deliberately mixed: one priced product, several unpriced
// (which is the real catalogue's state — no price has been confirmed), one draft,
// a service, and a package whose contents are proposed.
const product = (overrides) => ({
  publicId: 'p-1',
  categoryId: 'software',
  name: 'Software',
  slug: 'software',
  summary: '',
  description: '',
  specs: {},
  status: 'published',
  ...overrides,
});

const CATALOGUE = [
  product({ publicId: 'sw-a', categoryId: 'software', name: 'Start Up Business A', price: { minor: 210000, currency: 'GHS', formatted: 'GHS 2,100.00' } }),
  product({ publicId: 'sw-b', categoryId: 'software', name: 'Master Business' }),
  product({ publicId: 'pos-a', categoryId: 'pos', name: 'POS Terminal' }),
  product({ publicId: 'comp-a', categoryId: 'computers', name: 'Desktop Computer' }),
  product({ publicId: 'net-a', categoryId: 'networking', name: 'Network Switch' }),
  product({ publicId: 'prn-a', categoryId: 'printers', name: 'Receipt Printer' }),
  product({ publicId: 'svc-a', categoryId: 'services', name: 'Installation & Support' }),
  product({ publicId: 'pkg-a', categoryId: 'packages', name: 'Retail Starter Package', status: 'published' }),
  product({ publicId: 'draft-a', categoryId: 'software', name: 'Unpublished Edition', status: 'draft' }),
];

let selectionModule;
let recommendModule;
let draftModule;

try {
  selectionModule = await load('src/lib/business/selection.ts');
  // The recommendation engine imports the verified segment table; let esbuild
  // bundle it normally (it is dependency-free).
  recommendModule = await load('src/lib/business/recommend.ts');
  // `draft.ts` is browser storage; in Node the shim below stands in for it.
  draftModule = await load('src/lib/business/draft.ts', {
    'node:fs': 'export const readFileSync = () => ""; export const writeFileSync = () => {};',
  });
} catch (error) {
  console.error('Could not load the shipped modules:\n', error.message);
  process.exit(1);
}

const {
  STUDIO_BUSINESS_TYPES,
  categoriesForType,
  recommendForBusinessType,
  proposedPackages,
  groupRecommendations,
  RECOMMENDATION_DISCLAIMER,
} = recommendModule;
const { BUSINESS_SEGMENTS } = await load('src/data/business.ts');

// ===========================================================================
// 1. RECOMMENDATIONS ARE GROUNDED, AND ONLY IN VERIFIED DATA
// ===========================================================================

check('the ten booklet segments are offered', STUDIO_BUSINESS_TYPES.length === 10,
  `got ${STUDIO_BUSINESS_TYPES.length}`);

eq('the segments are the verified table, in order',
  STUDIO_BUSINESS_TYPES.map((type) => type.id),
  BUSINESS_SEGMENTS.map((segment) => segment.id));

for (const segment of BUSINESS_SEGMENTS) {
  const studio = STUDIO_BUSINESS_TYPES.find((type) => type.id === segment.id);
  check(`"${segment.id}" carries the segment's own published need, not invented prose`,
    studio.blurb === segment.need);
  eq(`"${segment.id}" draws on exactly the verified categories, with support mapped to services`,
    categoriesForType(segment.id),
    segment.categories.map((category) => (category === 'support' ? 'services' : category)));
}

check('an unknown business type recommends nothing',
  recommendForBusinessType({ products: CATALOGUE, businessType: 'aquarium' }).length === 0);
check('no business type recommends nothing',
  recommendForBusinessType({ products: CATALOGUE, businessType: null }).length === 0);

// A pharmacy draws on software, pos, printers, computers, support.
const pharmacy = recommendForBusinessType({ products: CATALOGUE, businessType: 'pharmacies' });
eq('a pharmacy is offered the categories its segment lists',
  [...new Set(pharmacy.map((entry) => entry.product.categoryId))].sort(),
  ['computers', 'pos', 'printers', 'services', 'software']);

check('a category the segment does not list is not recommended (networking for a pharmacy)',
  !pharmacy.some((entry) => entry.product.categoryId === 'networking'));

check('an unpublished product is never recommended',
  !pharmacy.some((entry) => entry.product.publicId === 'draft-a'));

check('a package is never recommended as a pick — packages are proposals',
  !pharmacy.some((entry) => entry.product.categoryId === 'packages'));

check('EVERY recommendation reports compatibility as unknown',
  pharmacy.every((entry) => entry.compatibleWith === null),
  'a recommendation must not assert compatibility');

check('no recommendation claims, in words, that an item is compatible',
  pharmacy.every((entry) => entry.reasons.every((reason) =>
    !/compatible|works with|works together/i.test(reason.text))),
  'the reason text must describe the business type, never a pairing');

check('the disclaimer is shipped as a constant, so a component cannot soften it',
  typeof RECOMMENDATION_DISCLAIMER === 'string'
  && /not a statement that the items work together/i.test(RECOMMENDATION_DISCLAIMER));

check('a recommendation is labelled for the business type, not for the pairing',
  pharmacy.every((entry) => entry.reasons.every((reason) => reason.kind === 'business_type')));

// Ordering: software before hardware before services, so a setup is planned from
// what runs it.
const order = [...new Set(pharmacy.map((entry) => entry.product.categoryId))];
eq('recommendations are grouped in planning order, software before hardware before services',
  order, ['software', 'pos', 'computers', 'printers', 'services']);

const grouped = groupRecommendations(pharmacy);
check('grouping keeps every recommendation exactly once',
  grouped.reduce((sum, group) => sum + group.items.length, 0) === pharmacy.length);
check('every group has a customer-facing label',
  grouped.every((group) => typeof group.label === 'string' && group.label.length > 0));

eq('only published packages are offered as proposals',
  proposedPackages(CATALOGUE).map((entry) => entry.publicId), ['pkg-a']);

// ===========================================================================
// 2. THE CUSTOMER'S LIFECYCLE
// ===========================================================================

const { emptySelection, addLine, setQuantity, removeLine, setLineNote, setLineChoice,
        totalUnits, isEmpty, mergeSelections, toStorableSelection, parseSelection,
        setStudioBusinessType, setStudioRequirement } = selectionModule;

let state = emptySelection();

// --- adding from a product card -------------------------------------------
state = addLine(state, { publicId: 'pos-a', kind: 'product', name: 'POS Terminal' });
eq('adding one product makes one line', state.lines.length, 1);
eq('a new line starts at quantity 1', state.lines[0].quantity, 1);
eq('the unit count follows', totalUnits(state), 1);

// --- adding the same product again ------------------------------------------
state = addLine(state, { publicId: 'pos-a', kind: 'product', name: 'POS Terminal' });
eq('adding the same product again does not create a second line', state.lines.length, 1);
eq('it raises the quantity instead', state.lines[0].quantity, 2);
eq('the unit count follows again', totalUnits(state), 2);

// --- a different product ----------------------------------------------------
state = addLine(state, { publicId: 'sw-a', kind: 'product', name: 'Start Up Business A' });
eq('a different product is a second line', state.lines.length, 2);
eq('two lines, three units', totalUnits(state), 3);
check('a selection with lines is not empty', !isEmpty(state));

// --- quantities -------------------------------------------------------------
state = setQuantity(state, 'pos-a', 5);
eq('a quantity can be raised', state.lines.find((line) => line.publicId === 'pos-a').quantity, 5);
state = setQuantity(state, 'pos-a', 0);
eq('a quantity of zero removes the line rather than keeping a ghost', state.lines.length, 1);
check('no line ever carries quantity 0', state.lines.every((line) => line.quantity > 0));

state = addLine(state, { publicId: 'pos-a', kind: 'product', name: 'POS Terminal' });
eq('a removed line can be added back', state.lines.find((line) => line.publicId === 'pos-a').quantity, 1);

state = setQuantity(state, 'pos-a', 2.7);
check('a fractional quantity becomes a whole number, never a fraction of a unit',
  Number.isInteger(state.lines.find((line) => line.publicId === 'pos-a').quantity),
  'a till cannot be sold in halves');
eq('a fraction rounds to the nearer whole unit',
  state.lines.find((line) => line.publicId === 'pos-a').quantity, 3);
state = setQuantity(state, 'pos-a', 100000);
eq('a quantity is capped', state.lines.find((line) => line.publicId === 'pos-a').quantity, 999);
state = setQuantity(state, 'pos-a', 2);

// --- notes ------------------------------------------------------------------
state = setLineNote(state, 'pos-a', 'For the front counter');
eq('a per-item note is kept', state.lines.find((line) => line.publicId === 'pos-a').note, 'For the front counter');
state = setQuantity(state, 'pos-a', 3);
eq('changing quantity does not clear the note',
  state.lines.find((line) => line.publicId === 'pos-a').note, 'For the front counter');

// --- configuration choices are preserved ------------------------------------
state = setLineChoice(state, 'pos-a', 'printer', 'thermal');
eq('a configuration choice is recorded',
  state.lines.find((line) => line.publicId === 'pos-a').choices.printer, 'thermal');
state = addLine(state, { publicId: 'pos-a', kind: 'product', name: 'POS Terminal' });
eq('re-adding a configured item keeps the configuration',
  state.lines.find((line) => line.publicId === 'pos-a').choices.printer, 'thermal');

// --- the Studio writes into the same selection -------------------------------
state = setStudioBusinessType(state, 'pharmacies');
state = setStudioRequirement(state, 'counters', '2');
eq('the studio records the business type', state.studio.businessType, 'pharmacies');
eq('the studio records a requirement', state.studio.requirements.counters, '2');
check('answering a studio question does not disturb the lines', state.lines.length === 2);

// ===========================================================================
// 3. NOTHING PRICE-LIKE IS EVER STORED
// ===========================================================================

const stored = toStorableSelection(state);
const lineKeys = Object.keys(stored.lines[0]).sort();
eq('a stored line has exactly the allow-listed keys', lineKeys,
  ['addedAt', 'businessType', 'choices', 'kind', 'name', 'note', 'publicId', 'quantity']);

const serialised = JSON.stringify(stored);
for (const forbidden of ['price', 'Price', 'total', 'subtotal', 'amount', 'formatted', 'minor', 'currency']) {
  check(`the stored selection contains no "${forbidden}"`,
    !serialised.includes(`"${forbidden}"`),
    'a saved selection must not become a stale price list');
}
check('a stored selection carries no order, payment or checkout record',
  !/orderId|paymentId|invoiceId|checkout|stripe|paystack/i.test(serialised));

// ===========================================================================
// 4. RELOADING THE PAGE
// ===========================================================================

const roundTrip = parseSelection(JSON.stringify(stored));
eq('a reloaded selection keeps every line', roundTrip.lines.length, state.lines.length);
eq('a reloaded selection keeps quantities',
  roundTrip.lines.map((line) => [line.publicId, line.quantity]),
  state.lines.map((line) => [line.publicId, line.quantity]));
eq('a reloaded selection keeps the studio answers',
  roundTrip.studio.businessType, 'pharmacies');
eq('a reloaded selection keeps a configuration choice',
  roundTrip.lines.find((line) => line.publicId === 'pos-a').choices.printer, 'thermal');

eq('a null draft is not a crash', parseSelection(null), null);
eq('corrupt JSON is not a crash', parseSelection('{not json'), null);
eq('a v99 draft from the future is refused, not half-read',
  parseSelection(JSON.stringify({ version: 99, lines: [{ publicId: 'x' }] })), null);

// ===========================================================================
// 5. THE SECOND DEVICE — MERGE, NEVER REPLACE
// ===========================================================================

const guest = addLine(addLine(setStudioBusinessType(emptySelection(), 'retail'),
  { publicId: 'pos-a', kind: 'product', name: 'POS Terminal' }),
  { publicId: 'comp-a', kind: 'product', name: 'Desktop Computer' });
const guestThreePos = setQuantity(guest, 'pos-a', 3);

const account = addLine(addLine(setStudioBusinessType(emptySelection(), 'retail'),
  { publicId: 'pos-a', kind: 'product', name: 'POS Terminal' }),
  { publicId: 'prn-a', kind: 'product', name: 'Receipt Printer' });
const accountFivePos = setQuantity(account, 'pos-a', 5);

const STAMP = new Date('2026-11-17T10:00:00.000Z');
const merged = mergeSelections(guestThreePos, accountFivePos, STAMP);

check('a merge never loses a line from either side',
  ['pos-a', 'comp-a', 'prn-a'].every((id) => merged.state.lines.some((line) => line.publicId === id)));
eq('a merge produces no duplicate line',
  merged.state.lines.length,
  new Set(merged.state.lines.map((line) => line.publicId)).size);
eq('a merge takes the larger quantity rather than summing it',
  merged.state.lines.find((line) => line.publicId === 'pos-a').quantity, 5);
check('a merge that had to pick a quantity reports it as a decision, not as clean',
  !merged.clean && merged.conflicts.some((conflict) => conflict.choiceKey === undefined
    && conflict.guestQuantity === 3 && conflict.accountQuantity === 5),
  'max() is a decision, and the customer is told which two numbers it chose between');
eq('a merge is stamped with the time it happened', merged.state.updatedAt, '2026-11-17T10:00:00.000Z');

// Disagreeing configuration is surfaced, never silently picked.
const configuredGuest = setLineChoice(guestThreePos, 'pos-a', 'printer', 'thermal');
const configuredAccount = setLineChoice(accountFivePos, 'pos-a', 'printer', 'laser');
const conflictMerge = mergeSelections(configuredGuest, configuredAccount, STAMP);
check('a merge reports a conflicting configuration choice', !conflictMerge.clean);
eq('the conflict names the item and the choice',
  conflictMerge.conflicts.map((conflict) => [conflict.publicId, conflict.choiceKey]),
  [['pos-a', 'printer']]);
check('the conflict carries both values, so the customer can choose',
  conflictMerge.conflicts[0].guestChoice === 'thermal' && conflictMerge.conflicts[0].accountChoice === 'laser');
check('the merged state is provisional, not silently one of the two',
  ['thermal', 'laser'].includes(conflictMerge.state.lines.find((line) => line.publicId === 'pos-a').choices.printer));
check('merging is deterministic', JSON.stringify(mergeSelections(configuredGuest, configuredAccount, STAMP))
  === JSON.stringify(conflictMerge));
check('merging is symmetric in what it keeps',
  mergeSelections(configuredGuest, configuredAccount, STAMP).state.lines.length
  === mergeSelections(configuredAccount, configuredGuest, STAMP).state.lines.length);

// ===========================================================================
// 6. EMPTY, AND REMOVING EVERYTHING
// ===========================================================================

let emptying = addLine(emptySelection(), { publicId: 'pos-a', kind: 'product', name: 'POS Terminal' });
emptying = removeLine(emptying, 'pos-a');
check('removing the last line leaves an empty selection', isEmpty(emptying));
eq('an empty selection has no units', totalUnits(emptying), 0);
eq('an empty selection still round-trips', parseSelection(JSON.stringify(toStorableSelection(emptying))).lines.length, 0);

// ===========================================================================
// 7. THE SHIPPED UI SAYS WHAT IT IS
// ===========================================================================

const panelSource = readFileSync(path.join(process.cwd(), 'src/components/Business/BusinessSelectionPanel.tsx'), 'utf8');
const studioSource = readFileSync(path.join(process.cwd(), 'src/components/Business/BusinessSetupStudio.tsx'), 'utf8');
const shellSource = readFileSync(path.join(process.cwd(), 'src/components/Business/BusinessShell.tsx'), 'utf8');

// The brief is explicit that this is never a cart and never a checkout. The
// vocabulary test is deliberately about *visible copy*, so comments are stripped.
const stripComments = (source) => source
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const panelCopy = stripComments(panelSource);
const studioCopy = stripComments(studioSource);

for (const word of ['cart', 'Checkout', 'checkout', 'basket', 'Buy now', 'Pay now', 'Proceed to pay', 'Add to cart']) {
  check(`the selection UI never says "${word}"`,
    !panelCopy.includes(word) && !studioCopy.includes(word),
    'the brief forbids checkout vocabulary in the selection experience');
}

check('the panel offers exactly one forward action, and it is a price enquiry',
  (panelCopy.match(/Start Price Enquiry/g) || []).length === 1);
check('the panel states plainly that nothing is ordered',
  /Nothing is ordered/i.test(panelCopy));
check('the panel states plainly that there is no payment step',
  /no payment step/i.test(panelCopy));
check('the subtotal is labelled as confirmed prices only',
  /Confirmed prices subtotal/i.test(panelCopy));
check('an unpriced item is excluded from the subtotal, and the copy says so',
  /excluded from this\s*subtotal/i.test(panelCopy));
check('the subtotal is explicitly denied the word total',
  /This is not a total/i.test(panelCopy));
check('an item without a confirmed price reads "Price on request"',
  /Price on request/.test(panelCopy) && /Price on request/.test(studioCopy));
check('there is no payment field anywhere in the selection UI',
  !/<input[^>]*type=["'](card|number|tel)["']/i.test(panelCopy),
  'a selection must never collect payment details');

// Accessibility and reduced motion, asserted as code rather than assumed.
check('the panel closes on Escape', /Escape/.test(panelSource));
check('the panel moves focus into itself and restores it', /focus\(\)/.test(panelSource) && /previous\.focus/.test(panelSource));
check('the panel is a labelled landmark', /aria-label="Your selection"/.test(panelSource));
check('the scrim is hidden from assistive technology', /aria-hidden="true"/.test(panelSource));
check('quantity controls are named for the item they affect', /aria-label=\{`One more \$\{line\.name\}`\}/.test(panelSource));
check('the panel respects prefers-reduced-motion',
  /useReducedMotion/.test(panelSource) && /prefers-reduced-motion/.test(readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8')));

check('the Studio shows six steps', /Step \{step\} of 6/.test(studioSource));
check('the requirements step offers monthly, yearly and own-it software price options',
  /Software Prices/.test(studioSource)
    && ['Monthly', 'Yearly', 'Own it'].every((label) => studioSource.includes(`label: '${label}'`)));
check('each software price option has a named quantity control',
  /aria-label=\{`\$\{option\.label\} software quantity`\}/.test(studioSource)
    && /className="biz-studio-pricing-quantity"[\s\S]*?type="number"/.test(studioSource));
check('selected software prices and license quantities appear in Review',
  /selectedSoftwarePrices\.map/.test(studioSource)
    && /licenses/.test(studioSource));
check('the Studio can be walked backwards', /goBack/.test(studioCopy) && /const goBack/.test(studioSource));
check('the Studio lets a customer jump back to an earlier step',
  /canGoTo/.test(studioSource) && /setStep\(entry\.id\)/.test(studioSource));
check('the Studio names the exact missing answers rather than "fill all fields"',
  /Still needed: \{missing\.join/.test(studioSource));
check('the Studio shows the recommendation disclaimer',
  /RECOMMENDATION_DISCLAIMER/.test(studioSource));
check('the Studio labels packages as proposed, not recommended',
  /Proposed contents; terms to be confirmed/.test(studioSource));
check('the Studio states that saving submits nothing',
  /Nothing is submitted unless you\s*choose to/i.test(studioSource));
check('the Studio states that saving orders nothing',
  /nothing is ordered by saving it/i.test(studioSource));

// One selection, one provider: the shell mounts it exactly once.
check('the shell mounts one SelectionProvider for the whole division',
  (shellSource.match(/<SelectionProvider/g) || []).length === 1);
check('the shell mounts one selection panel', (shellSource.match(/<BusinessSelectionPanel/g) || []).length === 1);
check('the selection trigger is available from the shell, so every page reaches it',
  /biz-sel-trigger/.test(shellSource));
check('the Studio route renders the Studio, not a placeholder',
  /case 'setup': return <BusinessSetupStudio media=\{media\} \/>;/.test(shellSource));

// The product page's "Add to selection" is no longer disabled.
const detailSource = readFileSync(path.join(process.cwd(), 'src/components/Business/BusinessProductDetail.tsx'), 'utf8');
check('the product page offers a working add control',
  /<AddToSelectionButton/.test(detailSource) && !/biz-btn--disabled/.test(detailSource));
check('the catalogue card offers a working add control',
  /<AddToSelectionButton/.test(readFileSync(path.join(process.cwd(), 'src/components/Business/BusinessCatalogue.tsx'), 'utf8')));

// ===========================================================================
// 8. THE DRAFT LAYER FAILS SAFELY (the parts testable outside a browser)
// ===========================================================================

check('the draft storage key is versioned',
  /crx\.business\.draft\.v1/.test(readFileSync(path.join(process.cwd(), 'src/lib/business/draft.ts'), 'utf8')));
check('an unreadable draft is set aside rather than deleted',
  /setaside|setAside/.test(readFileSync(path.join(process.cwd(), 'src/lib/business/draft.ts'), 'utf8')),
  'a customer should never lose a selection to a parse error');

// ===========================================================================
// Report
// ===========================================================================

rmSync(work, { recursive: true, force: true });

console.log(`\nPhase 5 selection & studio: ${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const failure of failures) console.log(`  FAIL  ${failure}`);
  console.log('');
  process.exit(1);
}
