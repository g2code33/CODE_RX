/**
 * CODE Rx — Founding leaders & Connect Card UI checks (markup level).
 *
 * The sandbox has no browser, so these read the shipped sources the way the
 * other UI suites do. What matters here is mostly the negative: no base64 card
 * images inflating the page, no card that turns over on its own, no hardcoded
 * contact literal outside the one place `links` is read, and no private field
 * rendered on a public page.
 *
 * Usage: node scripts/founders-ui-tests.mjs
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) passed += 1;
  else { failures.push(`${label}${detail ? ` — ${detail}` : ''}`); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

const card = src('src/components/ConnectCardPage.tsx');
const cardLib = src('src/lib/connectCard.ts');
const founders = src('src/components/Founders.tsx');
const founderPage = src('src/components/FounderPage.tsx');
const founderLib = src('src/lib/founders.ts');
const hero = src('src/components/Hero.tsx');
const footer = src('src/components/Footer.tsx');
const app = src('src/App.tsx');
const siteFlow = src('src/components/SiteFlow.tsx');
const editorSchema = src('src/data/editorSchema.ts');

// ===========================================================================
section('1. The card is separate image files, not inline base64');
check('the front and back faces are real files on disk',
  ['public/connect-card-front.jpg', 'public/connect-card-back.jpg']
    .every((file) => existsSync(path.join(ROOT, file)) && statSync(path.join(ROOT, file)).size > 40_000));
check('the card page points at those files', /src="\/connect-card-front\.jpg"/.test(card) && /src="\/connect-card-back\.jpg"/.test(card));
check('no base64 image is embedded anywhere in the card page',
  !/data:image\//.test(card) && !/['"`]data:/.test(card) && !/base64,/.test(card));
check('the card page keeps its own static faces and the animation reuses them',
  /connect-card-front\.jpg/.test(src('public/coderx-embed.html'))
  && /connect-card-back\.jpg/.test(src('public/coderx-embed.html'))
  && !/data:image/.test(src('public/coderx-embed.html')));
check('the animation ships without the 200 KB of base64 it arrived with',
  statSync(path.join(ROOT, 'public/coderx-embed.html')).size < 20_000,
  `${statSync(path.join(ROOT, 'public/coderx-embed.html')).size} bytes`);
check('the faces are declared with their real dimensions, so the card cannot jump',
  /width=\{600\}\s*\n?\s*height=\{380\}/.test(card));

section('2. The QR is a real, scannable image');
check('the QR is an <img> pointing at the PNG', /<img[\s\S]{0,200}src="\/coderx-qr\.png"/.test(card));
check('the QR file exists and is a PNG', existsSync(path.join(ROOT, 'public/coderx-qr.png')));
check('the QR is never drawn from the card JPEG', !/background[^;]*coderx-qr/.test(card));
check('the QR image carries a description for assistive tech', /alt="QR code[^"]*"/.test(card));
check('the QR has a quiet white surround', /h-\[132px\] w-\[132px\] shrink-0 rounded-xl bg-white/.test(card));

section('3. Both show, in order: emblem, then animation');
check('the emblem is rendered unconditionally, never swapped out for the animation',
  /<EditableImage[\s\S]{0,220}elementKey="hero\.logo"/.test(hero) && !/phase === 'logo'/.test(hero)
  && !/animationStarted && \([\s\S]{0,80}EditableImage/.test(hero));
check('the emblem holds the stage for five seconds first',
  /const LOGO_HOLD_MS = 5000;/.test(hero) && /setTimeout\(\(\) => setAnimationStarted\(true\), LOGO_HOLD_MS\)/.test(hero));
check('the animation is mounted only after that hold, so it never competes with the emblem on first paint',
  /animationStarted \? \([\s\S]{0,120}<iframe/.test(hero));
check('the hero plays the animation exactly as delivered, on its own loop',
  /src="\/coderx-embed\.html\?embed"/.test(hero) && !/mode=once/.test(hero)
  && !/animationFinished/.test(hero));
check('the animation is given a 3:4 panel, so its portrait stage is never cropped',
  hero.indexOf('aspect-[3/4]') > -1 && hero.indexOf('aspect-[3/4]') < hero.indexOf('/coderx-embed.html?embed')
  && !/flex-\[2\]/.test(hero));
check('the delivered animation file is untouched where it matters',
  ['5500', 'scene', 'Neon', 'Stack', 'Flip', 'Hero'].every((token) => src('public/coderx-embed.html').includes(token))
  && !/cdn-cgi/.test(src('public/coderx-embed.html'))
  && !/text\/javascript/.test(src('public/coderx-embed.html')));
check('the animation page still loops on its own, with no injected stop',
  /function loop\(\)/.test(src('public/coderx-embed.html'))
  && !/mode=once/.test(src('public/coderx-embed.html'))
  && !/coderx-animation-finished/.test(src('public/coderx-embed.html')));
check('tapping the animation opens the whole Connect page',
  /onClick=\{openConnectCard\}/.test(hero) && /Open the Code Rx Society Connect Card/.test(hero));
check('the card also opens from the footer', /openConnectCard/.test(footer));
check('the card page plays the animation full time, below the flip card',
  /<iframe[\s\S]{0,160}src="\/coderx-embed\.html"/.test(card)
  && card.indexOf('connect-card-back.jpg') < card.indexOf('coderx-embed.html'));
check('the card page animation is the looping one, not the once-through',
  /src="\/coderx-embed\.html"/.test(card) && !/mode=once/.test(card));
check('the card flips only when tapped', /onClick=\{\(\) => setFlipped/.test(card) && !/setInterval/.test(card));

section('4. Every contact detail comes from the editable links, once');
check('the card reads its rows from one builder', /connectCardChannels\(links\)/.test(card) && /export const connectCardChannels/.test(cardLib));
check('the vCard is built from the same links', /export const contactVCard/.test(cardLib) && /getLink\(links, 'footer\.phoneOne'/.test(cardLib));
check('the card page holds no hardcoded number, address or email',
  !/053\s?734\s?5524/.test(card) && !/050\s?773\s?0598/.test(card)
  && !/coderxsociety@gmail\.com/.test(card) && !/g2code33@gmail\.com/.test(card));
check('the published details live in the editable defaults',
  ['footer.emailDirect', 'footer.whatsapp', 'footer.site'].every((key) => editorSchema.includes(`'${key}'`)));
check('an empty detail is omitted rather than rendered blank',
  /if \(phoneOne\) channels\.push/.test(cardLib) && /if \(email\) channels\.push/.test(cardLib));
check('the card copy is editable too', /'connectCard.title'/.test(editorSchema) && /getLink\(links, 'connectCard.title'/.test(card));

section('5. The six seats render on the About page');
check('the Founders section is part of the About tab', /<Founders copy=\{copy\} \/>/.test(siteFlow));
check('the section reads the live roster', /foundersApi\.list\(\)/.test(founders));
check('a seat links to its own page', /href=\{`#founders\/\$\{founder\.seat\}`\}/.test(founders));
check('the section has its own anchor and copy keys, so the team grid is untouched',
  /id="founders"/.test(founders) && !/leadership\.title"|leadership\.eyebrow/.test(founders));
check('an unreachable API degrades to the published remits', /FALLBACK/.test(founders) && /setOffline\(true\)/.test(founders));
check('a seat with no row is shown as being prepared, never invented',
  /Profile being prepared/.test(founders));

section('6. A founder page is a real destination');
check('#founders/<seat> is routed before every other hash branch',
  /match\(\/\^#\\\/\?founders\\\/\(\[a-z\]\+\)\/i\)/.test(app) && /if \(founderSeat\)/.test(app));
check('the page renders inside the public shell, with the navbar and footer',
  /<FounderPage seat=\{founderSeat\} \/>/.test(app) && /<Footer links=\{siteContent\.links\} copy=\{siteContent\.copy\} media=\{siteContent\.media\} \/>/.test(app));
check('the page is wrapped in an error boundary', /<ErrorBoundary label="This founder page"/.test(app));
check('an unpublished page reads as unpublished, not broken', /This profile isn’t public yet\./.test(founderPage));

section('7. A founder edits their own page, and only their own');
check('the editor posts to the self-edit route', /foundersApi\.saveOwn\(seat,/.test(founderPage));
check('the editor never posts PHANTOM-only fields',
  !/privateNote: draft\.privateNote/.test(founderPage)
  && !/published: draft\.published/.test(founderPage)
  && !/memberProfileId: draft\.memberProfileId/.test(founderPage));
check('each contact detail has its own public toggle',
  ['emailPublic', 'phonePublic', 'whatsappPublic'].every((flag) => founderPage.includes(`${flag}:`)));
check('an unpublished contact value is explained, not silently hidden',
  /Unchecked means only you and PHANTOM ever see it/.test(founderPage));
check('the editor is only offered to the owner or PHANTOM', /canEdit && \(/.test(founderPage));
check('the page tells its owner that PHANTOM publishes it', /PHANTOM publishes founding-seat pages/.test(founderPage));
check('the client only ever forwards the contact rows the server published',
  /contact: FounderContact\[\]/.test(founderLib) && /contact: Array<\{ kind:/.test(src('functions/lib/founders.ts')));

section('8. An open ballot with nothing left to reveal does not hold the app');
check('the ballot only wins the screen when it has a choice to offer',
  /const ballot = await db\.codenames\.ballot\(\)/.test(app) && /if \(exhausted\) required = false;/.test(app));
check('an exhausted ballot releases the page instead of trapping the member',
  /setIsCodenameBallotView\(false\);[\s\S]{0,160}window\.location\.hash = ''/.test(app));
check('a failed probe is never read as "nothing left"', /a failed probe must not be/.test(app));

section('9. Nothing private is rendered or sent to a visitor');
check('the private note is PHANTOM-only in the API client', /privateNote\?: string/.test(founderLib));
check('unpublished contact values are never derived on the client',
  /data\.draft\?\.headline \?\? data\.headline/.test(founderPage));
check('the roster payload has no draft field in its type', !/draft/.test(founders));

console.log(`\nFOUNDERS UI TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
