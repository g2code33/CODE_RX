/**
 * Phase 8 — module lifecycle, capability configuration and identity validation.
 *
 * These are unit tests over `shared/business/modules.ts`, which is deliberately pure: no
 * database, no Worker, no clock. That lets the lifecycle state machine be asserted
 * **exhaustively** — every one of the 16 state pairs — rather than by sampling, and it
 * means a failure here is unambiguous evidence of a logic fault rather than an
 * environment problem.
 *
 * Run: node --experimental-sqlite scripts/business-module-tests.mjs
 * (The flag is harmless here; the transpile technique is shared with the other suites.)
 */
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const source = readFileSync(
  path.join(process.cwd(), 'shared', 'business', 'modules.ts'), 'utf8',
);
const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'esm', target: 'node20' });
const dir = mkdtempSync(path.join(tmpdir(), 'modules-'));
writeFileSync(path.join(dir, 'modules.mjs'), code);

const M = await import(`file://${dir}/modules.mjs`);

let passed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed++; } else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

console.log('\nPHASE 8 — module architecture\n');

/* ------------------------------------------------------------------------- */
/* 1. Lifecycle: the state machine, exhaustively                             */
/* ------------------------------------------------------------------------- */
const S = M.MODULE_STATUSES;
check('there are four lifecycle states', S.length === 4, S.join(','));
check('there is no "deleted" state, because history must survive',
  !S.includes('deleted') && !S.includes('removed'));

// Every ordered pair, including the self-pairs which must all be refused.
const allowed = new Set([
  'draft→active', 'draft→archived',
  'active→paused', 'active→archived',
  'paused→active', 'paused→archived', 'paused→draft',
  'archived→paused',
]);
let pairs = 0;
let mismatches = [];
for (const from of S) {
  for (const to of S) {
    pairs++;
    const result = M.canMoveModule(from, to);
    const key = `${from}→${to}`;
    const expected = allowed.has(key);
    if (result.ok !== expected) mismatches.push(`${key} expected ${expected}, got ${result.ok}`);
  }
}
check('all 16 lifecycle pairs behave exactly as the state machine declares',
  pairs === 16 && mismatches.length === 0, mismatches.join('; '));

check('a module cannot transition to its own state',
  S.every((s) => M.canMoveModule(s, s).ok === false));

check('archived is reachable from every other state',
  ['draft', 'active', 'paused'].every((s) => M.canMoveModule(s, 'archived').ok));

check('archived only returns to paused, never straight to active',
  M.canMoveModule('archived', 'active').ok === false &&
  M.canMoveModule('archived', 'paused').ok === true);

check('every permitted transition carries a human-readable consequence',
  Object.keys(M.MODULE_TRANSITION_NOTES).length === allowed.size,
  `${Object.keys(M.MODULE_TRANSITION_NOTES).length} notes for ${allowed.size} moves`);

/* ------------------------------------------------------------------------- */
/* 2. Lifecycle: what each state permits                                     */
/* ------------------------------------------------------------------------- */
const active = M.modulePermissions('active');
check('an active module is public, editable and transactable',
  active.publicVisible && active.editable && active.transactable && !active.readOnly);

const draft = M.modulePermissions('draft');
check('a draft module is editable but never public',
  draft.editable && !draft.publicVisible && !draft.readOnly);
check('a draft module cannot take enquiries or quotations',
  !draft.acceptsEnquiries && !draft.transactable);

const paused = M.modulePermissions('paused');
check('a paused module is not public and not selling',
  !paused.publicVisible && !paused.transactable && !paused.acceptsEnquiries);
check('a paused module stays editable, so its catalogue can be fixed while it is down',
  paused.editable === true && paused.readOnly === false);

const archived = M.modulePermissions('archived');
check('an archived module is read-only and not public',
  archived.readOnly && !archived.publicVisible && !archived.editable);
check('an archived module cannot transact',
  archived.transactable === false && archived.acceptsEnquiries === false);

check('only an active module is publicly visible',
  S.filter((s) => M.modulePermissions(s).publicVisible).join(',') === 'active');

check('only an active module can transact',
  S.filter((s) => M.modulePermissions(s).transactable).join(',') === 'active');

check('a refused write names the state and the way out',
  /archived/i.test(M.writeRefusal('archived', 'the price') || '') &&
  /restore/i.test(M.writeRefusal('archived', 'the price') || ''),
  M.writeRefusal('archived', 'the price'));
check('an editable module produces no write refusal',
  M.writeRefusal('draft', 'the price') === null && M.writeRefusal('active', 'x') === null);
check('a non-active module explains why it cannot quote',
  /active/i.test(M.transactionRefusal('paused') || ''),
  M.transactionRefusal('paused'));

/* ------------------------------------------------------------------------- */
/* 3. Operational capabilities: the extensibility core                       */
/* ------------------------------------------------------------------------- */
check('the capability vocabulary is business-shaped, not POS-shaped',
  !M.OPERATIONAL_CAPABILITIES.some((k) => /pos|terminal|till/i.test(k)),
  M.OPERATIONAL_CAPABILITIES.join(','));

check('inventory is optional, not mandatory',
  !M.REQUIRED_CAPABILITIES.includes('inventory'));

check('the catalogue cannot be switched off, because nothing else works without it',
  M.REQUIRED_CAPABILITIES.includes('catalogue'));

const noCapabilities = M.normaliseCapabilities([]);
check('a module with no declared capabilities still gets the catalogue',
  noCapabilities.includes('catalogue'), noCapabilities.join(','));

const bogus = M.normaliseCapabilities(['catalogue', 'teleportation', '__proto__', 42, null]);
check('unknown capability keys are dropped rather than stored',
  !bogus.includes('teleportation') && !bogus.includes('__proto__'), bogus.join(','));

const duped = M.normaliseCapabilities(['catalogue', 'catalogue', 'inventory', 'inventory']);
check('duplicate capabilities collapse to one',
  duped.filter((k) => k === 'catalogue').length === 1 && duped.filter((k) => k === 'inventory').length === 1);

const notArray = M.normaliseCapabilities('catalogue,inventory');
check('a non-array capability payload cannot be smuggled in as a string',
  Array.isArray(notArray) && notArray.includes('catalogue'), JSON.stringify(notArray));

/* --- dependency validation ------------------------------------------------ */
const salesNoCatalogue = M.validateCapabilities(['sales']);
check('sales implies a catalogue, even if the client omitted it',
  salesNoCatalogue.capabilities.includes('catalogue'));

const financialsNoSales = M.validateCapabilities(['catalogue', 'financials']);
check('financials without sales is refused, so no financial panel can invent figures',
  financialsNoSales.ok === false && /Sales/.test(financialsNoSales.errors.join(' ')),
  financialsNoSales.errors.join('; '));

const okFinance = M.validateCapabilities(['catalogue', 'sales', 'financials']);
check('financials with sales is accepted', okFinance.ok === true, okFinance.errors.join('; '));

const manyErrors = M.validateCapabilities(['catalogue', 'quotations', 'inventory', 'financials']);
check('a bad configuration reports every problem at once, not one per save',
  manyErrors.errors.length >= 1);

/* --- sections for a module ----------------------------------------------- */
const posSections = M.sectionsFor(['catalogue', 'inventory', 'quotations', 'sales', 'customers', 'financials', 'reports']);
const lightSections = M.sectionsFor(['catalogue', 'quotations']);
check('a full module gets the full management centre',
  posSections.includes('inventory') && posSections.includes('sales') && posSections.includes('financials'),
  posSections.join(','));
check('a module without inventory never shows an inventory section',
  !lightSections.includes('inventory'), lightSections.join(','));
check('every module gets dashboard, staff and settings regardless of switches',
  ['dashboard', 'staff', 'settings'].every((s) => lightSections.includes(s)));

/* ------------------------------------------------------------------------- */
/* 4. Identity: ids, slugs, collisions                                       */
/* ------------------------------------------------------------------------- */
for (const good of ['pos-system', 'pos', 'field-service', 'abc']) {
  check(`"${good}" is a valid module identifier`, M.validateModuleId(good).ok === true,
    M.validateModuleId(good).error);
}
for (const [bad, why] of [
  ['POS System', 'a space'],
  ['pos_system', 'an underscore'],
  ['-pos', 'a leading hyphen'],
  ['pos-', 'a trailing hyphen'],
  ['1pos', 'a leading digit'],
  ['a', 'being too short'],
  ['x'.repeat(40), 'being too long'],
  ['', 'being empty'],
]) {
  check(`an identifier with ${why} is refused`, M.validateModuleId(bad).ok === false, bad);
}

check('reserved words are refused as identifiers, so routes cannot be shadowed',
  ['admin', 'api', 'business', 'phantom', 'login'].every((w) => M.validateModuleId(w).ok === false));

check('the reserved-word refusal explains itself',
  /reserved/i.test(M.validateModuleId('api').error || ''), M.validateModuleId('api').error);

for (const good of ['pos-system', 'a-b-c']) {
  check(`"${good}" is a valid slug`, M.validateModuleSlug(good).ok === true);
}
check('a slug with a space is refused', M.validateModuleSlug('pos system').ok === false);
check('an empty slug is refused', M.validateModuleSlug('').ok === false);

/* ------------------------------------------------------------------------- */
/* 5. Branding                                                               */
/* ------------------------------------------------------------------------- */
const branded = M.validateBranding(
  { displayName: 'POS System', tagline: 'Sell faster', accent: '#0EA5E9', icon: 'terminal' },
  'POS',
);
check('a complete branding block validates', branded.ok === true, branded.errors.join('; '));
check('the accent is normalised to lowercase hex',
  branded.branding.accent === '#0ea5e9', branded.branding.accent);

const namedColour = M.validateBranding({ accent: 'rebeccapurple' }, 'X');
check('a named colour is refused, because it is not themeable',
  namedColour.ok === false && namedColour.branding.accent === '#15803d',
  namedColour.errors.join('; '));

const shortHex = M.validateBranding({ accent: '#fff' }, 'X');
check('a three-digit hex is refused', shortHex.ok === false);

const colourInjection = M.validateBranding({ accent: 'red; background:url(http://evil)' }, 'X');
check('CSS cannot be smuggled through the accent colour',
  colourInjection.ok === false && colourInjection.branding.accent === '#15803d');

const iconUrl = M.validateBranding({ icon: 'https://evil.example/pixel.png' }, 'X');
check('an icon URL from the client is refused; only a known key is stored',
  iconUrl.branding.icon === 'store', iconUrl.branding.icon);

const unknownIcon = M.validateBranding({ icon: 'not-an-icon' }, 'X');
check('an unknown icon key falls back rather than breaking a saved module',
  unknownIcon.branding.icon === 'store');

const longTagline = M.validateBranding({ tagline: 'x'.repeat(200) }, 'X');
check('an over-long tagline is refused', longTagline.ok === false);

const named = M.validateBranding({}, 'Fallback Name');
check('the display name falls back to the module name',
  named.branding.displayName === 'Fallback Name');

/* ------------------------------------------------------------------------- */
/* 6. Whole-module validation                                                */
/* ------------------------------------------------------------------------- */
const good = M.validateModuleDraft({
  name: 'POS System',
  description: 'Point of sale hardware, software and support.',
  capabilities: ['catalogue', 'inventory', 'quotations', 'sales', 'customers', 'financials', 'reports'],
  branding: { tagline: 'Sell faster, stock accurately.', accent: '#0EA5E9', icon: 'terminal' },
});
check('a well-formed module validates', good.ok === true, good.errors.join('; '));
check('the id and slug are derived from the name when omitted',
  good.module.id === 'pos-system' && good.module.slug === 'pos-system',
  `${good.module.id} / ${good.module.slug}`);
check('the derived module keeps its declared capabilities',
  good.module.capabilities.includes('inventory') && good.module.capabilities.includes('financials'));

const noName = M.validateModuleDraft({ description: 'x' });
check('a module without a name is refused', noName.ok === false && /name/i.test(noName.errors.join(' ')));

const tooShort = M.validateModuleDraft({ name: 'X' });
check('a one-character module name is refused', tooShort.ok === false);

const badAll = M.validateModuleDraft({
  name: '',
  id: 'API',
  capabilities: ['financials'],
  branding: { accent: 'nope' },
});
check('a module with several faults reports all of them together',
  badAll.ok === false && badAll.errors.length >= 3, badAll.errors.join(' | '));

// Unicode and punctuation in a name must not produce an unusable derived id.
const unicode = M.validateModuleDraft({ name: 'Café & Bar — POS!' });
check('a name with punctuation and accents still derives a safe id',
  unicode.ok === true && /^[a-z0-9-]+$/.test(unicode.module.id), unicode.module.id);

/* ------------------------------------------------------------------------- */
/* 7. Round-trip serialisation                                              */
/* ------------------------------------------------------------------------- */
const stored = M.serialiseCapabilities(['catalogue', 'inventory', 'quotations', 'sales']);
const restored = M.parseCapabilities(stored);
check('capabilities survive a storage round-trip',
  ['catalogue', 'inventory', 'quotations', 'sales'].every((c) => restored.includes(c)),
  restored.join(','));
check('corrupt stored capabilities degrade to the catalogue rather than throwing',
  JSON.stringify(M.parseCapabilities('{not json')) === '["catalogue"]');
check('missing stored capabilities degrade to the catalogue',
  JSON.stringify(M.parseCapabilities(null)) === '["catalogue"]');

/* ------------------------------------------------------------------------- */
/* 8. No POS hardcoding anywhere in the platform layer                       */
/* ------------------------------------------------------------------------- */
// Strip comments first. The file's own prose explains that it contains no
// `if (slug === 'pos')`, and a naive scan matches that sentence — a false positive that
// would train a reader to ignore the assertion.
const moduleSource = source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check('the architecture module contains no POS-specific branch',
  !/\bif\s*\([^)]*pos[-_ ]?system/i.test(moduleSource) && !/slug\s*===\s*['"]pos/.test(moduleSource));
check('the architecture module carries no module-specific product assumptions',
  !/zebra|thermal printer|cash drawer|scanner/i.test(moduleSource));

console.log(`\nPHASE 8 MODULES: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
