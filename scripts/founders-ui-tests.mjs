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
const anim = src('src/components/ConnectCardAnimation.tsx');
const founderServerLib = src('functions/lib/founders.ts');
const animCss = src('src/components/connectCardAnimation.css');

// ===========================================================================
section('1. The card is separate image files, not inline base64');
check('the front and back faces are real files on disk',
  ['public/connect-card-front.jpg', 'public/connect-card-back.jpg']
    .every((file) => existsSync(path.join(ROOT, file)) && statSync(path.join(ROOT, file)).size > 40_000));
check('the card page points at those files', /src="\/connect-card-front\.jpg"/.test(card) && /src="\/connect-card-back\.jpg"/.test(card));
check('no base64 image is embedded anywhere in the card page',
  !/data:image\//.test(card) && !/['"`]data:/.test(card) && !/base64,/.test(card));
check('the animation reuses the same two files, not its own copies',
  ['connect-card-front\.jpg', 'connect-card-back\.jpg'].every((face) => animCss.includes(face))
  && !/data:image/.test(animCss) && !/base64,/.test(animCss + anim));
check('the animation is inlined, so it is not a second document in a frame',
  !/coderx-embed/.test(hero) && !/iframe/.test(hero) && !/iframe/.test(card)
  && !existsSync(path.join(ROOT, 'public/coderx-embed.html')));
check('the faces are declared with their real dimensions, so the card cannot jump',
  /width=\{600\}\s*\n?\s*height=\{380\}/.test(card));

section('2. The QR is a real, scannable image');
check('the QR is an <img> pointing at the PNG', /<img[\s\S]{0,200}src="\/coderx-qr\.png"/.test(card));
check('the QR file exists and is a PNG', existsSync(path.join(ROOT, 'public/coderx-qr.png')));
check('the QR is never drawn from the card JPEG', !/background[^;]*coderx-qr/.test(card));
check('the QR image carries a description for assistive tech', /alt="QR code[^"]*"/.test(card));
check('the QR has a quiet white surround', /h-\[132px\] w-\[132px\] shrink-0 rounded-xl bg-white/.test(card));

section('3. One card: emblem, then animation, then the emblem again');
// The two visuals are one card now, on a loop — 3 s of emblem, the animation's
// own four scenes, then the emblem back. The animation itself is untouched: it
// keeps its 5.5 s beat and its own internal loop.
check('the visual is a single card, not two panels competing side by side',
  /ONE card, not two/.test(hero) && !/0\.92fr/.test(hero)
  && !/the emblem: the brand, always on screen/.test(hero));
check('the emblem and the animation live in the same 3:4 stage',
  (hero.match(/aria-label="Open the Code Rx Society Connect Card"/g) || []).length === 1
  && /relative aspect-\[3\/4\] w-full/.test(hero));
check('the emblem holds for three seconds first',
  /const EMBLEM_HOLD_MS = 3000;/.test(hero)
  && /setTimeout\(\(\) => setPhase\('animation'\), EMBLEM_HOLD_MS\)/.test(hero));
check('the animation is mounted only during its turn, so it never competes with the emblem on first paint',
  /phase === 'animation' && \(/.test(hero) && /<ConnectCardAnimation/.test(hero));
check('the card comes back to the emblem when the animation ends',
  /setTimeout\(\(\) => setPhase\('emblem'\), ANIMATION_MS\)/.test(hero));
check('the hand-back is timed to the animation\'s own four scenes, not to a guess',
  /ANIMATION_SCENES = 4/.test(hero) && /ANIMATION_SCENE_MS = 5500/.test(hero)
  && /ANIMATION_MS = ANIMATION_SCENES \* ANIMATION_SCENE_MS/.test(hero));
check('the sequence repeats indefinitely instead of playing once',
  /phase === 'emblem'/.test(hero) && /\}, \[phase\]\);/.test(hero)
  && !/mode=once/.test(hero) && !/animationFinished/.test(hero) && !/html\.done/.test(hero));
check('the hero renders the animation itself, on its own loop',
  /<ConnectCardAnimation/.test(hero) && !/finish\(\)/.test(hero));
check('it is not squeezed into a wide strip, which is what cropped it',
  !/flex-\[2\]/.test(hero) && /aspect-\[3\/4\]/.test(hero));
check('the delivered four scenes and their beat are carried over',
  ['Neon', 'Stack', 'Flip', 'Hero'].every((token) => anim.includes(token))
  && /SCENE_MS = 5500/.test(anim) && animCss.includes('crx-fly') && animCss.includes('crx-spin'));
check('the animation loops, exactly as the delivered file does',
  /setTimeout/.test(anim) && /\(index \+ 1\) % scenes\.length/.test(anim)
  && !/clearTimeout\(timer\);\s*auto = false/.test(anim));
check('tapping the card opens the whole Connect page',
  /onClick=\{openConnectCard\}/.test(hero) && /Open the Code Rx Society Connect Card/.test(hero));
check('the card also opens from the footer', /openConnectCard/.test(footer));
check('the card page plays the animation full time, below the flip card',
  /<ConnectCardAnimation/.test(card)
  && card.indexOf('connect-card-back.jpg') < card.indexOf('<ConnectCardAnimation'));
check('the same animation component is used on both pages, so they cannot drift',
  /<ConnectCardAnimation/.test(hero) && /<ConnectCardAnimation/.test(card));
check('the card flips only when tapped', /onClick=\{\(\) => setFlipped/.test(card) && !/setInterval/.test(card));

section('3b. Each seat has a link and a scannable QR, for visitors too');
const share = src('src/components/FounderShare.tsx');
check('the share block is built from the seat, not hardcoded per founder',
  /FounderShare seat=\{founder\.seat\}/.test(src('src/components/Founders.tsx'))
  && /FounderShare seat=\{visible\.seat\}/.test(founderPage));
check('it points at the seat\'s own page',
  share.includes('`/#founders/${encodeURIComponent(seat)}`')
  && share.includes('/#founders/{seat}'));
check('the QR is a real matrix from the in-house encoder, not a picture',
  /import \{ encodeQr \} from '\.\.\/lib\/qr'/.test(share) && /encodeQr\(url\)/.test(share));
check('the QR is drawn as crisp cells, so a camera can resolve it',
  /shapeRendering="crispEdges"/.test(share) && /qr\.dark\.flatMap/.test(share));
check('the link is also shown as text a phone can long-press',
  /<a href=\{url\}[\s\S]{0,160}\{url\}<\/a>/.test(share));
check('visitors get it too — it is not hidden behind the editor',
  share.indexOf('data-founder-share') > -1 && !/\{editing && \(\s*<FounderShare/.test(founderPage));
check('a founder can download the same code as an image',
  /toBlob/.test(share) && /code-rx-\$\{seat\}-qr\.png/.test(share));
check('the QR payload is the page the site actually routes',
  /window\.location\.origin/.test(share) && share.includes('`/#founders/${encodeURIComponent(seat)}`'));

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
  && !/memberProfileId: draft\.memberProfileId/.test(founderPage)
  && !/displayOrder: draft\.displayOrder/.test(founderPage));
check('each contact detail has its own public toggle',
  ['emailPublic', 'phonePublic', 'whatsappPublic'].every((flag) => founderPage.includes(`${flag}:`)));
check('an unpublished contact value is explained, not silently hidden',
  /Unchecked means only you and PHANTOM ever see it/.test(founderPage));
check('the editor is only offered to the owner or PHANTOM', /canEdit && \(/.test(founderPage));
check('a founder decides whether their own page is shown to visitors',
  /Show my page to visitors/.test(founderPage)
  && /published: Boolean\(draft\.published\)/.test(founderPage)
  && /patch\('published'/.test(founderPage));
check('self-publication is honoured by the server, not just the form',
  /if \(has\('published'\)\) push\('published', body\.published \? 1 : 0\);/.test(founderServerLib));
check('publishing never bypasses the per-detail privacy flags',
  /Number\(row\.email_public\) === 1/.test(founderServerLib)
  && /Number\(row\.phone_public\) === 1/.test(founderServerLib));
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

section('10. A founder finds their page from the member portal, not by guessing a URL');
const dash = src('src/components/Dashboard.tsx');
const workspace = src('src/components/FounderWorkspace.tsx');
const phantomFounders = src('src/components/PhantomFounders.tsx');
check('the portal asks which seat the signed-in account holds',
  /foundersApi\.mine\(\)/.test(dash) && /setFoundingSeat\(result\?\.seat/.test(dash));
check('the entry is offered only to a founder',
  /\.\.\.\(foundingSeat \? \[\{ icon: ShieldIcon, label: 'My founding page'/.test(dash));
check('a member without a seat is not shown an entry that would be empty',
  /\.catch\(\(\) => \{ if \(alive\) setFoundingSeat\(null\); \}\)/.test(dash));
check('the view opens the founder workspace', /<FounderWorkspace seat=\{foundingSeat\}/.test(dash));
check('the workspace edits through the same owner endpoint as the public page',
  /foundersApi\.saveOwn\(seat,/.test(workspace) && !/phantomSave|manage\(/.test(workspace));
check('the workspace shows the founder their own unpublished draft',
  /data\.draft\?\.headline \?\? data\.headline/.test(workspace));
check('the workspace runs the same contact privacy switches',
  ['emailPublic', 'phonePublic', 'whatsappPublic'].every((flag) => workspace.includes(flag)));
check('the workspace can publish and unpublish the founder\'s own page',
  /patch\('published', event\.target\.checked\)/.test(workspace) && /published: Boolean\(draft\.published\)/.test(workspace));
check('the workspace carries the founder\'s link and QR, so they can hand it out',
  /<FounderShare seat=\{seat\}/.test(workspace));
check('the workspace opens the real public page for review',
  /onOpenPublicPage/.test(workspace) && /window\.location\.hash = `founders\/\$\{seat\}`/.test(dash));

section('11. PHANTOM sees every founding seat, including PHANTOM\'s own');
check('PHANTOM has a founding-seats tab', /\['founders', 'Founding Seats', Crown\]/.test(src('src/components/PhantomControlCenter.tsx')));
check('the tab reads the PHANTOM-only roster, which includes hidden seats',
  /foundersApi\.manageAll\(\)/.test(phantomFounders));
check('every seat can be opened from the list', /#founders\/\{seat\}/.test(phantomFounders) || /`founders\/\$\{seat\}`/.test(phantomFounders));
check('every seat can be published or hidden from the list',
  /foundersApi\.manage\(seat\.seat, \{ published: !seat\.published \}\)/.test(phantomFounders));
check('the list says how many seats are actually live',
  /seats\.filter\(\(seat\) => seat\.published\)\.length/.test(phantomFounders));
check('PHANTOM is not treated as a special case outside the six',
  /including your own/.test(phantomFounders));

section('12. A link to a section lands on it, on a cold load');
const appSource = src('src/App.tsx');
check('the first paint already knows which tab the link asked for',
  /const \[activeTab, setActiveTab\] = useState\(\(\) => tabFromHash\(window\.location\.hash\)\)/.test(appSource));
check('an anchor inside About resolves to the About tab',
  /if \(id === 'founders' \|\| id === 'team'\) return 'about'/.test(appSource));
check('the old leadership anchor resolves to a section that always exists',
  /if \(id === 'leadership'\) return 'founders'/.test(appSource),
  'the leaders grid is empty on a new site, so its anchor pointed at nothing');
check('a cold load scrolls to the linked section once it has painted',
  /const target = anchorForHash\(window\.location\.hash\)/.test(appSource)
  && /if \(jump\(\) \|\| attempts > 40\)/.test(appSource));
check('the scroll is guarded, so a missing API cannot blank the page',
  (appSource.match(/scrollIntoView\?\.\(/g) || []).length >= 2);

section('13. PHANTOM can reach his own founding edit from his console');
check('the console has a Founding Seats tab', /\['founders', 'Founding Seats', Crown\]/.test(src('src/components/PhantomControlCenter.tsx')));
check('the tab answers where his own edit lives, in place',
  /Your own founding edit/.test(phantomFounders) && /Edit my PHANTOM page/.test(phantomFounders));
check('it separates the founding page from the site wording around it',
  /Site wording/.test(phantomFounders) && /href="#builder"/.test(phantomFounders));
check('his own seat is marked as his, and its action reads as editing',
  /seat\.seat === 'phantom'/.test(phantomFounders) && /'Edit my page'/.test(phantomFounders));
check('#builder is a real route inside the console, not a dead hash',
  /window\.location\.hash\.startsWith\('#builder'\)/.test(appSource)
  && /setConsoleWorkspace\('builder'\)/.test(appSource));
check('one helper decides the console workspace, so a link cannot be undone by a session restore',
  /const adminLocationFromHash = \(hash: string\)/.test(appSource)
  && (appSource.match(/adminLocationFromHash\(window\.location\.hash\)/g) || []).length >= 2);

section('14. A public address opens the public page, even for the administrator');
check('the console can be off, which is what reading the website means',
  /consoleWorkspace, setConsoleWorkspace\] = useState<'controller' \| 'builder' \| 'vault' \| 'phantom' \| null>/.test(appSource));
check('a leadership/about hash counts as the website, not a console panel',
  /const PUBLIC_SITE_HASHES = new Set\(\['leadership'/.test(appSource)
  && /if \(isPublicSiteHash\(hash\)\) return 'site';/.test(appSource));
check('opening a public address takes the administrator out of the console',
  /if \(isPublicSiteHash\(hash\)\) return 'site'/.test(appSource)
  && /setConsoleWorkspace\(restored === 'site' \? null : restored\)/.test(appSource));
check('a pasted public hash leaves the console even mid-session',
  /addEventListener\('hashchange', onHashChange\)/.test(appSource)
  // The early-return may carry the Business quotation-anchor exception added
  // with quotation routing: the contract is that anything which is not a
  // public address leaves the console alone.
  && /if \(!isPublicSiteHash\(hash\)(?: && !isBusinessQuotationAnchor\(window\.location\.pathname, hash\))?\) return;/.test(appSource));
check('the console offers a way back to the website',
  /onViewSite/.test(appSource) && /data-testid="phantom-view-site"/.test(src('src/components/PhantomControlCenter.tsx')));
check('the public site is still shown to an administrator, not the console',
  /isAdmin && consoleWorkspace\n?\s*\?/.test(appSource) && /consoleWorkspace && \(consoleWorkspace === 'vault'/.test(appSource));

section('15. A photo is chosen, cropped, shown, and only then saved');
const cropper = src('src/components/PortraitCropper.tsx');
check('the portrait is cropped before it is uploaded',
  /const cropper|PortraitCropper/.test(founderPage) && /onConfirm\(\{ file: cropped/.test(cropper));
check('the crop is a real square re-drawn from the source image',
  /drawImage\(image, sx, sy, boxInSource, boxInSource, 0, 0, OUTPUT, OUTPUT\)/.test(cropper));
check('the founder can zoom and drag the crop',
  /type="range"/.test(cropper) && /onMouseMove=/.test(cropper));
check('the chosen portrait shows before saving, labelled unsaved',
  /data-founder-portrait-preview/.test(founderPage)
  && /Not saved yet/.test(founderPage));
check('the same portrait control exists in the member portal',
  /data-founder-portrait-preview/.test(src('src/components/FounderWorkspace.tsx')));
check('an upload does not send a JSON content type at a multipart body',
  /init\.body instanceof FormData/.test(founderLib));
check('the server accepts the address its own uploader returns',
  /const safePhotoUrl = /.test(founderServerLib) && /photoUrl: safePhotoUrl\(row\.photo_url\)/.test(founderServerLib));

section('16. Links: WhatsApp, the socials, and a name of your own — each with a QR');
const linkEditor = src('src/components/FounderLinkEditor.tsx');
const linkLib = src('src/lib/founderLinks.ts');
check('every link gets its own QR code in the editor',
  /data-founder-link-qr/.test(linkEditor) && /encodeQr\(href\)/.test(linkEditor));
check('WhatsApp takes a number and becomes a wa.me link',
  /kind === 'whatsapp'/.test(linkLib) && /https:\/\/wa\.me\//.test(linkLib));
check('the server builds the same WhatsApp link, so the page and the QR agree',
  /kind === 'whatsapp'/.test(founderServerLib) && /https:\/\/wa\.me\/\$\{digits\}/.test(founderServerLib));
check('facebook, instagram and the rest are offered, not just the first four',
  ['facebook', 'instagram', 'whatsapp', 'other'].every((kind) => linkLib.includes(`'${kind}'`)));
check('an "Other" link can be named by the founder',
  /kind: 'other', label: 'Other…'/.test(linkLib) && /What to call it/.test(linkEditor));
check('the server keeps the same list, so a new kind cannot silently fail to save',
  ['facebook', 'instagram', 'whatsapp', 'other'].every((kind) => founderServerLib.includes(`'${kind}'`)));
check('both editors use the one link editor',
  /FounderLinkEditor/.test(founderPage) && /FounderLinkEditor/.test(src('src/components/FounderWorkspace.tsx')));

section('17. An empty page says what it is, instead of claiming nothing was written');
check('the owner is told their profile is empty and how to fix it',
  /Your profile is still empty/.test(founderPage));
check('a visitor is told the seat is held, and what it is for',
  /holds this seat/.test(founderPage) && !/has not written their profile yet/.test(founderPage));

console.log(`\nFOUNDERS UI TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
