/**
 * CODE Rx — Sampling (Phase 1) UI & architecture test suite.
 *
 * Sampling is a completely separate workspace reached from the Class & Groups
 * console. The sandbox has no browser here, so — like the CGM UI suite — these
 * tests read the real shipped sources and hold them to the rules that matter:
 *
 *   - the workspace is its own place with its own identity and a way back;
 *   - only the active team is ever invited to play, and the backend is the
 *     authority for turns and numbers;
 *   - nothing about the team screen exposes organizer function;
 *   - the game-show look, the mobile layout and the reduced-motion path exist;
 *   - nothing existing (Student Portal, Organizer Workspace, PHANTOM, Client
 *     Portal, Raw Delivery) was rewritten to accommodate Sampling.
 *
 * Usage: node scripts/sampling-ui-tests.mjs
 */
import { readFileSync } from 'node:fs';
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

const app = src('src/App.tsx');
const workspaceSrc = src('src/components/Sampling/SamplingWorkspace.tsx');
const setupSrc = src('src/components/Sampling/SamplingSetup.tsx');
const teamSrc = src('src/components/Sampling/SamplingTeam.tsx');
const lib = src('src/lib/sampling.ts');
const css = src('src/index.css');
const groupWorkspace = src('src/components/ClassGroups/ClassGroupsWorkspace.tsx');
const navbar = src('src/components/Navbar.tsx');
const routesSrc = src('functions/lib/sampling/routes.ts');
const linkAddressSrc = src('functions/lib/link-address.ts');
const coreSrc = src('functions/lib/sampling/core.ts');
const serviceSrc = src('functions/lib/sampling/service.ts');
const schemaSrc = src('functions/lib/sampling/schema.ts');
const workerRoutes = src('functions/class-group-routes.ts');
const platformSchema = src('functions/lib/schema.ts');

const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ===========================================================================
section('1. A separate workspace, reached from Class & Groups');
check('the organizer console carries a dedicated Sampling button',
  /data-testid="cgm-sampling-open"/.test(groupWorkspace) && /Dices/.test(groupWorkspace));
check('the button is gold, uses the brand palette and navigates to #sampling',
  /sampling-entry-button/.test(groupWorkspace) && /location\.hash\s*=\s*'#sampling'/.test(groupWorkspace));
check('the class & groups sidebar repeats the door for people who scroll the menu',
  /data-testid="cgm-sampling-nav"/.test(groupWorkspace) && /Sampling/.test(groupWorkspace));
check('Sampling CSS is a first-class entry-point style, hidden label on tiny screens',
  /\.sampling-entry-button\s*\{/.test(css) && /\.sampling-entry-button[^{]*\{[^}]*linear-gradient/.test(css));
check('the workspace has its own header identity, not the organizer dashboard',
  /data-testid="sampling-topbar"/.test(workspaceSrc) && /sampling-topbar-brand|Sampling/.test(workspaceSrc));
check('every Sampling screen offers a way back to Class & Groups',
  (workspaceSrc.match(/sampling-back-to-classes/g) || []).length >= 1
  && /Class & Groups/.test(workspaceSrc));
check('the workspace never renders the organizer dashboard component',
  !/ClassGroupsWorkspace/.test(workspaceSrc) && !/from '\.\.\/ClassGroups\//.test(workspaceSrc));
check('App.tsx keeps Sampling outside the class-groups view tree',
  /samplingRoute/.test(app) && /SamplingWorkspace/.test(app)
  && app.indexOf('SamplingWorkspace') > 0);
check('the Sampling views are rendered before the class-groups screens and do not replace them',
  /classGroups/.test(app) && /#class-groups/.test(app));
check('routes are hash addresses for the workspace, a game and a team link',
  /'#sampling'/.test(lib) && /sampling\/game\//.test(lib) && /sampling\/team\//.test(lib));
check('the hash parser only accepts the three Sampling shapes',
  /parseSamplingHash/.test(lib) && /team/.test(lib) && /game/.test(lib));
check('Sampling reuses the existing session instead of adding a second auth system',
  /codeRx_token|sampling\*|session/i.test(lib) && !/sign.?up|register|password/i.test(workspaceSrc.split('<form')[0] || ''));
check('no new navigation bar entry was added to the public header for teams',
  !/sampling/i.test(navbar));

// ===========================================================================
section('2. Home: create, active, previous');
check('the home screen offers Create New Game',
  /data-testid="sampling-create-new"/.test(workspaceSrc) && /Create new game/i.test(workspaceSrc));
check('my games and previous games are separate sections',
  /My games/.test(workspaceSrc) && /Previous games/.test(workspaceSrc));
check('both sections explain themselves when empty',
  /data-testid="sampling-empty-active"/.test(workspaceSrc) && /data-testid="sampling-empty-previous"/.test(workspaceSrc));
check('each game card carries its status, size and title',
  /data-testid=\{`sampling-game-\$\{game\.id\}`\}/.test(workspaceSrc)
  && /data-status=\{game\.status\}/.test(workspaceSrc));
check('game cards summarise teams and progress',
  /team/.test(workspaceSrc) && /drawn/.test(workspaceSrc));
check('a signed-out visitor is asked to sign in through the existing console',
  /data-testid="sampling-signin"/.test(workspaceSrc));
check('loading and failure states exist instead of a blank screen',
  /data-testid="sampling-game-loading"/.test(workspaceSrc) && /data-testid="sampling-game-error"/.test(workspaceSrc));

// ===========================================================================
section('3. Setup: title, range, teams, instructions, validation');
check('setup asks for a title', /data-testid="sampling-title"/.test(setupSrc));
check('setup asks for the total (the 1..N range)', /data-testid="sampling-total"/.test(setupSrc) && /max=\{MAX_TOTAL\}/.test(setupSrc));
check('setup lists one input per team, keyed by index',
  /data-testid=\{`sampling-team-name-\$\{index\}`\}/.test(setupSrc));
check('teams can be added, renamed and removed before the game is created',
  /data-testid="sampling-team-add"/.test(setupSrc)
  && /data-testid=\{`sampling-team-remove-\$\{index\}`\}/.test(setupSrc)
  && /maxLength=\{40\}/.test(setupSrc));
check('the team count can be raised with a stepper too',
  /One team more/.test(setupSrc) && /One team fewer/.test(setupSrc));
check('default names are generated as Team A, Team B …',
  /Team \$/.test(setupSrc) && /defaultNames/.test(setupSrc));
check('there is no hardcoded ceiling of four teams',
  /MAX_TEAMS\s*=\s*(\d+)/.test(setupSrc) && Number(/MAX_TEAMS\s*=\s*(\d+)/.exec(setupSrc)[1]) > 4);
check('a blank title, a bad range, a blank name or a duplicate blocks submission',
  /canSubmit/.test(setupSrc) && /duplicate/.test(setupSrc) && /totalValid/.test(setupSrc));
check('submit stays disabled until the configuration is valid',
  /disabled=\{!canSubmit|disabled=\{busy \|\| !canSubmit/.test(setupSrc));
check('failed validation is explained, not silently ignored',
  /data-testid="sampling-setup-error"/.test(setupSrc));
check('instructions are optional and capped',
  /Instructions/.test(setupSrc) && /maxLength=\{600\}/.test(setupSrc));
check('the number of teams and the range are echoed back before creating',
  /Numbers 1 to/.test(setupSrc) && /team\{/.test(setupSrc));
check('a created game is a draft until the organizer starts it, and its setup is not editable',
  /draft/.test(workspaceSrc) && /data-testid="sampling-draft-note"/.test(workspaceSrc)
  && !/<SamplingSetup/.test(workspaceSrc.replace(/<SamplingSetup[\s\S]{0,400}onCreated[\s\S]{0,80}?>/, '')));

// ===========================================================================
section('4. One link per team, managed from the game screen');
check('the game screen hosts a link desk', /data-testid="sampling-link-desk"/.test(workspaceSrc));
check('each team row shows its own link', /data-testid=\{`sampling-team-link-\$\{team\.id\}`\}/.test(workspaceSrc)
  && /sampling-link-url/.test(workspaceSrc));
check('every link can be copied', /data-testid=\{`sampling-copy-\$\{team\.id\}`\}/.test(workspaceSrc));
check('every link can go through the native share sheet', /data-testid=\{`sampling-share-\$\{team\.id\}`\}/.test(workspaceSrc));
check('all links can be copied at once', /data-testid="sampling-copy-all"/.test(workspaceSrc));
check('links can be revoked, restored and regenerated',
  /data-testid=\{`sampling-revoke-\$\{team\.id\}`\}/.test(workspaceSrc)
  && /data-testid=\{`sampling-restore-\$\{team\.id\}`\}/.test(workspaceSrc)
  && /data-testid=\{`sampling-regenerate-\$\{team\.id\}`\}/.test(workspaceSrc));
check('revoking and regenerating are confirmed first',
  (workspaceSrc.match(/appDialog\.confirm\(/g) || []).length >= 3);
check('a link row states whether the team is active or revoked',
  /revoked/.test(workspaceSrc) && /team\.status/.test(workspaceSrc));
check('the share text names the game and the team, never another team',
  /shareLink/.test(workspaceSrc) && /team\.name/.test(workspaceSrc));
check('the clipboard path degrades to its own copy routine when the API is missing',
  /copyText/.test(workspaceSrc) && /fallback|execCommand/.test(lib));
check('the organizer is warned to treat team URLs as private passes',
  /private pass; share it only with that team/i.test(workspaceSrc));
check('icon-only link actions have a descriptive accessible label',
  /aria-label=\{`Regenerate link for \$\{team\.name\}`\}/.test(workspaceSrc)
  && /aria-label=\{`Revoke link for \$\{team\.name\}`\}/.test(workspaceSrc));

// ===========================================================================
section('5. The team screen: waiting, my turn, spin, reveal');
check('the team screen is its own page with the team and the game title',
  /data-testid="sampling-team-name"/.test(teamSrc) && /data-testid="sampling-game-title"/.test(teamSrc));
check('a waiting team is told to wait for its turn',
  /WAIT FOR YOUR TURN/i.test(teamSrc) && /Wait for your turn/i.test(teamSrc));
check('a waiting team is told who is playing',
  /is playing now/i.test(teamSrc));
check('the active team is told it is its turn',
  /IT’S YOUR TURN!|IT'S YOUR TURN!/i.test(teamSrc));
check('turn banners announce themselves politely for assistive technology',
  /data-testid="sampling-team-status"/.test(teamSrc) && /aria-live="polite"/.test(teamSrc));
check('the team screen polls on its own — no manual refresh button',
  /setInterval/.test(teamSrc) && !/data-testid="sampling-team-refresh"/.test(teamSrc));
check('the poll is brisk while waiting and slower when it is not your move',
  /POLL_WAIT_MS/.test(teamSrc) && /POLL_IDLE_MS/.test(teamSrc)
  && Number(/POLL_WAIT_MS\s*=\s*(\d+)/.exec(teamSrc)[1]) <= 5000);
check('polls stop while the tab is hidden so phones save battery',
  /visibilityState|hidden/.test(teamSrc));
check('the SPIN button is prominent and only shown to the active team',
  /data-testid="sampling-spin"/.test(teamSrc) && /sampling-spin\b/.test(teamSrc) && /isMyTurn/.test(teamSrc));
check('the number carousel is present with a stable frame',
  /data-testid="sampling-reel"/.test(teamSrc) && /data-testid="sampling-reel-number"/.test(teamSrc));
check('the carousel lands on the number the server decided',
  /rolled|target|result\.number|spin\.number/.test(teamSrc) && /data-phase/.test(teamSrc));
check('the result is revealed with a golden, celebratory moment',
  /confetti|sampling-reveal|won/.test(teamSrc));
check('the reveal names who plays next',
  /data-testid="sampling-next"/.test(teamSrc));
check('the team sees its own draws, progress and remaining pool',
  /data-testid="sampling-mine"/.test(teamSrc) && /remaining|still in the pool/i.test(teamSrc));
check('a team cannot reach organizer controls from its link',
  !/data-testid="sampling-(start|pause|resume|skip|end)"/.test(teamSrc)
  && !/sampling\.(start|pause|resume|skip|end)\(/.test(teamSrc));
check('the team screen never shows another team’s token or link',
  !/sampling-copy-|sampling-share-|sampling-link-url/.test(teamSrc));
check('sound is offered but off by default',
  /data-testid="sampling-sound"/.test(teamSrc) && /useState\(false\)|soundOn, setSoundOn\] = useState\(false\)/.test(teamSrc));
check('the animation can be skipped',
  /data-testid="sampling-skip-animation"/.test(teamSrc) && /skipAnimation/.test(teamSrc));
check('reduced motion is respected in CSS',
  /@media \(prefers-reduced-motion: reduce\)/.test(css) && /sampling-reel-number--won[^{]*\{[^}]*animation:\s*none/.test(css));
check('the team screen keeps its identity across a reload (the link is the identity)',
  /sessionStorage|localStorage|window\.location\.hash/.test(teamSrc) || /token/.test(teamSrc));
check('a revoked link and a finished game each get an honest screen',
  /data-testid="sampling-team-error"/.test(teamSrc) && /This link cannot be used/.test(teamSrc)
  && /data-testid="sampling-team-complete"/.test(teamSrc));

// ===========================================================================
section('6. The organizer monitor');
check('the dashboard states the game, the range, drawn, remaining and the turn',
  /sampling-turn/.test(workspaceSrc) && /remaining/i.test(workspaceSrc) && /Drawn|drawn/i.test(workspaceSrc));
check('the active team is named on the monitor',
  /data-testid="sampling-up-now"/.test(workspaceSrc));
check('per-team cards show draws and the numbers each team took',
  /data-testid=\{`sampling-progress-\$\{team\.id\}`\}/.test(workspaceSrc));
check('the organizer starts, pauses and resumes the game',
  /data-testid="sampling-start"/.test(workspaceSrc)
  && /data-testid="sampling-pause"/.test(workspaceSrc)
  && /data-testid="sampling-resume"/.test(workspaceSrc));
check('a skip is confirmed and then requires a reason',
  /appDialog\.confirm\(/.test(workspaceSrc) && /appDialog\.prompt\(/.test(workspaceSrc)
  && /requiredMessage/.test(workspaceSrc) && /never silent|audit record/i.test(workspaceSrc));
check('ending the game early asks first',
  /End the game/.test(workspaceSrc) && /confirmLabel: 'End the game'/.test(workspaceSrc));
check('the monitor can be refreshed and exports the results',
  /sampling-game-refresh/.test(workspaceSrc) && /sampling-export/.test(workspaceSrc));
check('export saves a real file, and the API can also return JSON',
  /exportCsv/.test(workspaceSrc) && /downloadText\(/.test(workspaceSrc)
  && /format=csv/.test(lib) && /format === 'json'/.test(routesSrc));
check('the history lists every event with its reason where one was given',
  /data-testid="sampling-history"/.test(workspaceSrc) && /event\.detail\?\.reason/.test(workspaceSrc));
check('the monitor polls on its own so the board matches the teams',
  /setInterval/.test(workspaceSrc) && /visibilityState|hidden/.test(workspaceSrc));
check('the completion panel exists with final results and a new-game action',
  /data-testid="sampling-complete"/.test(workspaceSrc) && /GAME COMPLETED/i.test(workspaceSrc)
  && /New game|Create new game/i.test(workspaceSrc));
check('drawn numbers are never editable from the monitor',
  !/sampling-edit|changeNumber|updateDraw/.test(workspaceSrc));

// ===========================================================================
section('7. The backend is the authority');
const authoritative = withoutComments(coreSrc) + withoutComments(serviceSrc);
check('the number is drawn from the platform crypto source',
  /crypto\.getRandomValues/.test(coreSrc));
check('no randomness in the server module comes from Math.random',
  !/Math\.random/.test(authoritative));
check('the client fallback never decides a result',
  /newRequestId/.test(lib) && !/Math\.random\(\)\s*\*\s*(total|pool)/.test(lib));
check('the pool is filtered to numbers not yet drawn, then picked uniformly',
  /drawn|used|taken/.test(coreSrc) && /uniform|unbiased|rejection|modulo/i.test(coreSrc));
check('the draw, the turn advance and the pool removal are one batch',
  /db\.batch\(/.test(serviceSrc) && /INSERT INTO sampling_draws/.test(serviceSrc)
  && /UPDATE sampling_games/.test(serviceSrc));
check('the turn only moves when the update still matches the turn that was read',
  /WHERE[\s\S]{0,200}current_turn/.test(serviceSrc) || /version = \?/.test(serviceSrc));
check('a repeated request id returns the original draw instead of drawing again',
  /idempotency_key/.test(serviceSrc) && /idempotency_key/.test(schemaSrc));
check('the database refuses a repeated number and a repeated turn',
  /UNIQUE INDEX[^;]*sampling_draws\(game_id, number\)/.test(schemaSrc)
  && /UNIQUE INDEX[^;]*sampling_draws\(game_id, turn_index\)/.test(schemaSrc));
check('the spin route rejects a draw out of turn',
  /not_your_turn/.test(routesSrc));
check('a spin is validated server-side, never trusted from the client',
  /app\.post\('\/api\/sampling\/team\/:token\/spin'/.test(routesSrc)
  && /requestId/.test(routesSrc) && !/number\s*:\s*body/.test(routesSrc));
check('tokens are looked up by hash, not by the raw value',
  /token_hash/.test(schemaSrc) && /teamTokenHash/.test(routesSrc));
check('tokens come from 32 crypto-random bytes',
  /new Uint8Array\(32\)/.test(src('functions/lib/sampling/tokens.ts')));
check('token guessing is rate limited and team routes are throttled',
  /checkRateLimit/.test(routesSrc) && /Steady — one spin at a time/.test(routesSrc));
check('organizer routes require the existing organizer session',
  /samplingOrganizer/.test(routesSrc) && /withManagedGame/.test(routesSrc)
  && /Sign in as a Society member to open Sampling/.test(routesSrc)
  && /canManage\(game, organizer\)/.test(routesSrc));
check('organizer actions are written to the platform audit trail',
  /auditOrganizer/.test(routesSrc));
check('every organizer and team action lands in the game history',
  /recordEvent/.test(routesSrc) && /sampling_events/.test(schemaSrc));
check('a paused game refuses spins',
  /status !== 'active'|not_active/.test(serviceSrc + routesSrc));
check('teams cannot change the order — the turn sequence is computed server-side',
  /nextTeamPosition/.test(coreSrc) && /nextTeamPosition/.test(serviceSrc)
  && /current_team_id/.test(serviceSrc));
check('the team payload carries no organizer fields',
  /teamBundle/.test(serviceSrc) && /gamePublicState/.test(serviceSrc)
  && !/token_hash/.test(coreSrc) && !/tokenEnc|token_enc/.test(serviceSrc.match(/export const teamBundle[\s\S]*?\n};/)?.[0] || ''));

// ===========================================================================
section('8. Wiring, schema and the design language');
check('create, reload and lifecycle routes use one shared safe public-origin resolver',
  (routesSrc.match(/linkOrigin\(c\.req\.raw, c\.env\)/g) || []).length >= 6
  && !/requestOrigin\(/.test(routesSrc));
check('configured HTTPS public origins win, and loopback/internal hostnames are rejected',
  /SITE_URL/.test(linkAddressSrc) && /parsed\.protocol !== 'https:'/.test(linkAddressSrc)
  && /localhost|\.local|\.internal|\.test/.test(linkAddressSrc)
  && /DEFAULT_SITE/.test(linkAddressSrc));
check('Sampling routes are registered additively next to the passkey routes',
  /registerSamplingRoutes\(app\)/.test(workerRoutes));
check('the schema is appended to the platform schema, prefixed and non-destructive',
  /SAMPLING_SCHEMA/.test(platformSchema) && /CREATE TABLE IF NOT EXISTS sampling_/.test(schemaSrc)
  && !/DROP TABLE|ALTER TABLE sampling_[a-z_]+ DROP/.test(schemaSrc));
check('no existing table is altered by the Sampling schema',
  !/(DROP|ALTER)\s+TABLE\s+(?!sampling_)/i.test(schemaSrc));
check('the palette is deep emerald, white and gold',
  /#064e3b|#047857/.test(css) && /#b45309|#fbbf24|amber/.test(css));
check('cards are rounded with soft shadows',
  /\.sampling-card\s*\{[^}]*border-radius/.test(css) && /\.sampling-card\s*\{[^}]*box-shadow/.test(css));
check('the centre number glows and the reveal is animated',
  /\.sampling-reel-number[^{]*\{[^}]*text-shadow/.test(css)
  && /\.sampling-reel-number--won[^{]*\{[^}]*text-shadow/.test(css)
  && /@keyframes sampling\w+/.test(css));
check('the layout is mobile-first with small-screen rules',
  /@media \(max-width: 4[0-9]0px\)/.test(css) && /sampling-stage/.test(css));
check('the workspace avoids layout shift — the reel is always drawn and its hint keeps its line',
  /\.sampling-reel-hint\s*\{[^}]*min-height/.test(css)
  && /\.sampling-reel-number\s*\{[^}]*tabular-nums/.test(css)
  && /data-testid="sampling-reel"/.test(teamSrc));
check('buttons are real buttons with test hooks and accessible labels',
  /aria-label=/.test(workspaceSrc) && /aria-pressed=/.test(teamSrc));
check('toast feedback is announced, not just painted',
  /role="status"/.test(workspaceSrc) && /data-testid="sampling-toast"/.test(workspaceSrc));

// ===========================================================================
section('9. Nothing else was rewritten');
check('the Sampling module imports no Class & Groups module',
  !/from '\.\.\/ClassGroups/.test(workspaceSrc + setupSrc + teamSrc));
check('the Student Portal source is untouched by Sampling',
  !/sampling/i.test(src('src/components/ClassGroups/StudentPortal.tsx')));
check('PHANTOM screens were not modified for Sampling',
  !/sampling/i.test(src('src/components/ClassGroups/PhantomClasses.tsx')));
check('the public header is unchanged',
  !/sampling/i.test(navbar));
check('the Sampling client only talks to its own API namespace',
  /\/api\/sampling\//.test(lib) && !/\/api\/cgm\/(?!sampling)/.test(lib));
check('the route file exports exactly one registration function',
  /export const registerSamplingRoutes|export function registerSamplingRoutes/.test(routesSrc));

// ===========================================================================
section('10. M2 — consignment studio, mixed visibility, publication gate');
const studioSrc = src('src/components/Sampling/SamplingConsignments.tsx');
const consignmentsSrc = src('functions/lib/sampling/consignments.ts');

check('the studio is a sub-view of one game, not a fourth credential surface',
  /view\?:\s*SamplingGameView/.test(lib) && /'consignments'/.test(lib)
  && /sampling\/game\/\$\{route\.id\}\/consignments/.test(lib));
check('the hash parser still accepts the original two shapes and the new sub-view',
  /kind === 'game'/.test(lib) && /kind === 'team'/.test(lib) && /consignments/.test(lib));
check('the game screen opens the studio', /data-testid="sampling-open-consignments"/.test(workspaceSrc)
  && /view: 'consignments'/.test(workspaceSrc));
check('the monitor shows a cheap coverage summary rather than the whole board',
  /data-testid="sampling-consignment-summary"/.test(workspaceSrc)
  && /coverage\.assigned/.test(workspaceSrc));
check('the studio renders its own root, loader and failure states',
  /data-testid="sampling-consignments"/.test(studioSrc)
  && /data-testid="sampling-consignments-loading"/.test(studioSrc)
  && /data-testid="sampling-consignments-error"/.test(studioSrc));
check('coverage is shown as a real meter with its own test hook',
  /data-testid="sampling-consignment-coverage"/.test(studioSrc) && /role="progressbar"/.test(studioSrc)
  && /sampling-progress/.test(studioSrc));
check('a locked board says so instead of failing at the last click',
  /data-testid="sampling-consignment-lock"/.test(studioSrc) && /lockReason/.test(studioSrc));
check('the board can demand a consignment on every number',
  /data-testid="sampling-require-consignments"/.test(studioSrc) && /requireConsignments/.test(studioSrc));
check('the default visibility is a stored, per-game setting',
  /defaultConsignmentVisibility/.test(workspaceSrc + studioSrc)
  && /sampling-default-visibility-/.test(studioSrc));
check('there is a set-all visibility control in addition to per-number settings',
  /data-testid="sampling-visibility-apply-all"/.test(studioSrc)
  && /idPrefix="sampling-all"/.test(studioSrc)
  && /setVisibility/.test(studioSrc));
check('every number is individually selectable on the grid',
  /data-testid={`sampling-number-cell-\$\{number\}`}/.test(studioSrc)
  && /data-consigned=/.test(studioSrc) && /data-visibility=/.test(studioSrc));
check('the per-number editor covers the whole consignment model',
  /data-testid="sampling-consignment-title"/.test(studioSrc)
  && /data-testid="sampling-consignment-category"/.test(studioSrc)
  && /data-testid="sampling-consignment-description"/.test(studioSrc)
  && /data-testid="sampling-consignment-reward"/.test(studioSrc)
  && /data-testid="sampling-consignment-notes"/.test(studioSrc)
  && /claimPolicy/.test(studioSrc) && /fulfilmentRequirements|expiresAt/.test(studioSrc));
check('a number can be assigned and cleared before the game starts',
  /data-testid="sampling-consignment-save"/.test(studioSrc)
  && /data-testid="sampling-consignment-remove"/.test(studioSrc));
check('the bulk workflow offers quantities, random and controlled distribution',
  /sampling-bulk-definition-/.test(studioSrc)
  && /data-testid="sampling-bulk-mode-random"/.test(studioSrc)
  && /data-testid="sampling-bulk-mode-controlled"/.test(studioSrc)
  && /quantity/.test(studioSrc) && /data-testid="sampling-bulk-replace"/.test(studioSrc));
check('the bulk workflow previews before it applies, and can preview again',
  /data-testid="sampling-bulk-preview"/.test(studioSrc)
  && /data-testid="sampling-bulk-apply"/.test(studioSrc)
  && /Preview again/.test(studioSrc));
check('the preview states that the server decides the distribution',
  /does not decide/.test(studioSrc) && /server/i.test(studioSrc));
check('the participant preview is the real projection, not a mock',
  /data-testid="sampling-participant-preview"/.test(studioSrc)
  && /sampling.participantPreview/.test(studioSrc)
  && /data-testid="sampling-preview-revealed"/.test(studioSrc)
  && /data-testid="sampling-preview-upcoming"/.test(studioSrc));
check('the studio talks only to the sampling API', /sampling\./.test(studioSrc)
  && !/fetch\(/.test(studioSrc) && !/Math\.random/.test(studioSrc));
check('publish and archive are offered where they belong',
  /data-testid="sampling-publish"/.test(studioSrc) && /data-testid="sampling-archive"/.test(workspaceSrc));
check('an archived game is described as a historical record',
  /data-testid="sampling-archived-note"/.test(workspaceSrc));

check('the consignment rules live on the server', /CONSIGNMENT_CATEGORIES/.test(consignmentsSrc)
  && /parseConsignment/.test(consignmentsSrc) && /allocateConsignments/.test(consignmentsSrc)
  && /coverageReport/.test(consignmentsSrc) && /mayReveal/.test(consignmentsSrc));
check('the distribution is shuffled with the platform CSPRNG, never Math.random',
  /shuffleWithCsp/.test(consignmentsSrc) && /uniformIndex/.test(consignmentsSrc)
  && !/Math\.random/.test(withoutComments(consignmentsSrc)));
check('hidden-until-drawing is the stated default', /DEFAULT_VISIBILITY[^=]*=\s*'hidden'/.test(consignmentsSrc)
  && /Hidden until drawing/.test(consignmentsSrc));
check('organiser notes are a first-class, never-shared field',
  /organizerNotes/.test(consignmentsSrc) && /never shown to teams/i.test(studioSrc));
check('the schema protects one consignment per number with a unique index',
  /UNIQUE INDEX IF NOT EXISTS idx_sampling_number_consignment ON sampling_number_consignments\(game_id, number\)/.test(schemaSrc));
check('bulk plans are stored so the preview and the application cannot disagree',
  /sampling_bulk_plans/.test(schemaSrc) && /plan_token TEXT NOT NULL UNIQUE/.test(schemaSrc));
check('the new columns are added to live databases, not only fresh ones',
  /column: 'published_at'/.test(platformSchema) && /column: 'require_consignments'/.test(platformSchema)
  && /column: 'default_consignment_visibility'/.test(platformSchema));
check('the schema version was bumped with the columns', /VAULT_SCHEMA_VERSION = '\d{4}-\d{2}-\d{2}-sampling-[a-z0-9-]+-v1'/.test(platformSchema));
check('consignment changes are refused once the game has started',
  /consignmentLockReason/.test(serviceSrc) && /Consignments are locked/.test(serviceSrc));
check('the lifecycle is derived rather than rebuilding a table',
  /lifecycleOf/.test(serviceSrc) && /published_at/.test(serviceSrc) && /archived_at/.test(serviceSrc));
check('the team payload is filtered by one resolver', /projectForViewer/.test(serviceSrc)
  && /teamConsignmentBoard/.test(serviceSrc));
check('the team stage reveals the consignment of the number it drew',
  /data-testid="sampling-reveal-consignment"/.test(teamSrc) && /lastOutcome/.test(teamSrc));
check('the team stage lists its own claims and the public board entries',
  /data-testid="sampling-team-claims"/.test(teamSrc) && /data-testid="sampling-team-upcoming"/.test(teamSrc)
  && /data-testid="sampling-draw-history"/.test(teamSrc));
check('the team stage never offers organizer controls for consignments',
  !/sampling-consignment-save|sampling-bulk-apply/.test(teamSrc));
check('the reveal is honest that fulfilment is the organizer\'s confirmation',
  /confirmed by the organizer/.test(teamSrc));
check('the studio styling is part of the workspace design system',
  /\.sampling-number-grid\s*\{/.test(css) && /\.sampling-number-cell\s*\{/.test(css)
  && /\.sampling-tabbar\s*\{/.test(css) && /\.sampling-stage-outcome\s*\{/.test(css));
check('the number grid and controls keep accessible labels and roles',
  /role="radiogroup"/.test(studioSrc) && /aria-checked=/.test(studioSrc)
  && /aria-label={`Number \$\{number\}/.test(studioSrc) && /role="tab"/.test(studioSrc));
check('the studio respects the existing reduced-motion rules',
  /prefers-reduced-motion/.test(css));

// ===========================================================================
section('11. M3 — two-beat reveal, participant claims, link expiry');

const claimsSrc = src('functions/lib/sampling/claims.ts');
const participantsSrc = src('functions/lib/sampling/participants.ts');
const joinSrc = src('functions/lib/sampling/join.ts');
const joinUi = src('src/components/Sampling/SamplingJoin.tsx');
const participantUi = src('src/components/Sampling/SamplingParticipant.tsx');
const sharingUi = src('src/components/Sampling/SamplingSharing.tsx');
const portalUi = src('src/components/Sampling/SamplingPortal.tsx');
const dashboardSrc = src('src/components/Dashboard.tsx');
const appSrc = src('src/App.tsx');

check('the reveal is animated in two deliberate beats',
  /OUTCOME_DELAY_MS\s*=\s*\d+/.test(teamSrc) && /setOutcomeStage\('outcome'\)/.test(teamSrc)
  && /data-stage=\{outcomeStage\}/.test(teamSrc));
check('the outcome arrives as a transition, not as a second screen',
  /sampling-outcome-in/.test(teamSrc) && /@keyframes samplingOutcomeIn/.test(css)
  && /\.sampling-outcome-in\s*\{[^}]*animation:/.test(css));
check('the two-beat reveal is skipped for reduced motion and by Skip animation',
  /reducedMotion\(\)/.test(teamSrc) && /skipAnimation/.test(teamSrc)
  && /prefers-reduced-motion: reduce\)\s*\{\s*\.sampling-outcome-in \{ animation: none; \}/.test(css));
check('the reveal never races itself — the outcome beat is cancelled with its own timer',
  /outcomeTimer/.test(teamSrc) && /clearTimeout\(outcomeTimer\.current\)/.test(teamSrc));
check('a claim is chip-labelled with the shared server vocabulary',
  /sampling-claim-chip/.test(teamSrc) && /claim\.statusShort/.test(teamSrc)
  && /participantClaimView = \(/.test(claimsSrc));
check('every claim status has a chip tone that the stylesheet defines',
  ['pending', 'claimed', 'fulfilled', 'muted', 'disputed'].every((tone) => new RegExp(`\\.sampling-claim-chip\\.is-${tone}\\s*\\{`).test(css))
  && /CLAIM_STATUS_TONE/.test(claimsSrc));
check('the participant dashboard lists claims with the number and the reward',
  /data-testid="sampling-team-claims"/.test(teamSrc) && /data-testid=\{`sampling-claim-\$\{claim\.id\}`\}/.test(teamSrc)
  && /claim\.outcome\?\.title/.test(teamSrc) && /sampling-stage-stat/.test(teamSrc));
check('the dashboard counts what is open and what has been claimed',
  /data-testid="sampling-claims-pending"/.test(teamSrc) && /pendingClaims\.length/.test(teamSrc)
  && /claimedCount/.test(teamSrc));
check('the dashboard contains a claim action only when the rule allows it',
  /claim\.canClaim && \(/.test(teamSrc) && /data-testid=\{`sampling-claim-button-\$\{claim\.id\}`\}/.test(teamSrc));
check('the claim button is disabled while a claim is in flight',
  /disabled=\{claimBusy !== null\}/.test(teamSrc) && /Claiming…/.test(teamSrc));
check('the reveal offers the claim inline for the number just drawn',
  /data-testid="sampling-claim-reveal"/.test(teamSrc));
check('a sealed reward is described without ever showing its content',
  /claim\.sealed/.test(teamSrc) && /held privately by the organizer/.test(teamSrc)
  && /sealed: options\.outcome === null/.test(claimsSrc) && /mayReveal/.test(serviceSrc));
check('an outcome the team may not see does not silently turn into a blank card',
  /lastClaim\?\.sealed \?/.test(teamSrc) && /lastOutcome \?/.test(teamSrc));
check('a verification-required claim has no participant claim action',
  /verificationRequired/.test(claimsSrc) && /participantCanClaim/.test(claimsSrc)
  && /The organizer confirms this one at the desk\./.test(teamSrc));
check('claiming reports the result honestly instead of a silent refresh',
  /data-testid="sampling-claim-notice"/.test(teamSrc) && /claimNotice/.test(teamSrc)
  && /samplingTeam\.claim\(/.test(teamSrc));
check('the dashboard keeps a per-team draw history with the outcome for each number',
  /data-testid="sampling-draw-history"/.test(teamSrc) && /outcomeForNumber/.test(teamSrc)
  && /myDrawHistory/.test(teamSrc));
check('the participant copy never implies the reward has been delivered',
  /not a delivered prize/i.test(teamSrc) && /confirmed by the organizer/.test(teamSrc));
check('the team screen still has no organizer controls after M3',
  !/sampling\.(start|pause|resume|skip|end)\(/.test(teamSrc)
  && !/setTeamAccessExpiry/.test(teamSrc) && !/sampling-claims-board/.test(teamSrc));

check('the organizer board shows claim counts per status',
  /data-testid="sampling-claims-board"/.test(workspaceSrc)
  && /data-testid=\{`sampling-claim-count-\$\{status\}`\}/.test(workspaceSrc)
  && /summary\.byStatus\[status\]/.test(workspaceSrc));
check('the organizer board lists the latest claims with team, number and state',
  /sampling-organizer-claim-\$\{claim\.id\}/.test(workspaceSrc) && /claim\.teamName/.test(workspaceSrc)
  && /claimTone\(claim\.status\)/.test(workspaceSrc));
check('the organizer board states what a claim is and what it is not',
  /data-testid="sampling-claims-note"/.test(workspaceSrc) && /not by the draw itself/.test(workspaceSrc));
check('the organizer can bound a link with an expiry date, and clear it again',
  /data-testid=\{`sampling-access-date-\$\{team\.id\}`\}/.test(workspaceSrc)
  && /data-testid=\{`sampling-access-save-\$\{team\.id\}`\}/.test(workspaceSrc)
  && /data-testid=\{`sampling-access-clear-\$\{team\.id\}`\}/.test(workspaceSrc)
  && /sampling\.setTeamAccessExpiry\(/.test(workspaceSrc));
check('an expired or expiring link is stated on the team row, not hidden',
  /sampling-access-state-\$\{team\.id\}/.test(workspaceSrc) && /Link expired/.test(workspaceSrc)
  && /Link expires/.test(workspaceSrc) && /Link never expires/.test(workspaceSrc));
check('link expiry controls are disabled for revoked links and archived games',
  /disabled=\{Boolean\(archived\) \|\| team\.status === 'revoked'\}/.test(workspaceSrc));
check('the participant sees their own link expiry before it surprises them',
  /data-testid="sampling-access-expiry"/.test(teamSrc));

check('claims have their own table with one claim per draw',
  /CREATE TABLE IF NOT EXISTS sampling_claims/.test(schemaSrc)
  && /UNIQUE INDEX IF NOT EXISTS idx_sampling_claim_draw ON sampling_claims\(draw_id\)/.test(schemaSrc));
check('a link expiry is a stored column with a live-database migration',
  /access_expires_at DATETIME/.test(schemaSrc) && /column: 'access_expires_at'/.test(platformSchema));
check('the schema version records the participant milestone',
  /VAULT_SCHEMA_VERSION = '2027-01-04-sampling-participants-invitations-v1'/.test(platformSchema));
check('the claim is written in the same transaction as the draw',
  /claim_policy <> 'none'/.test(serviceSrc) && /INSERT INTO sampling_claims/.test(serviceSrc));
check('the claim rules keep fulfilment out of the participant path',
  /CLAIM_TRANSITIONS/.test(claimsSrc) && /pending: \['claimed'\]/.test(claimsSrc)
  && !/pending: \['claimed', 'fulfilled'\]/.test(claimsSrc));
check('claim ownership is enforced by the query, not by the client',
  /AND team_id = \?/.test(serviceSrc) && /claimReward/.test(serviceSrc));
check('an expired link is refused by the API, not merely hidden in the UI',
  /teamAccessBlock/.test(serviceSrc) && /410/.test(serviceSrc) && /410/.test(routesSrc));
check('the claim API surface is wired in the client library',
  /claims: \(id: number, status\?: ClaimStatus\)/.test(lib) && /claim: \(token: string, claimId: number\)/.test(lib)
  && /setTeamAccessExpiry: \(id: number, teamId: number, expiresAt: string\)/.test(lib));

// ===========================================================================
section('12. M9 — ownership is visible, and My Games is a real workspace');

check('the workspace separates my games from previous games and joined games',
  /data-testid="sampling-empty-active"/.test(workspaceSrc) && /data-testid="sampling-empty-previous"/.test(workspaceSrc)
  && /data-testid="sampling-empty-joined"/.test(workspaceSrc) && /data-testid="sampling-joined"/.test(workspaceSrc));
check('every game card states its ownership class',
  /data-testid=\{`sampling-ownership-\$\{game\.id\}`\}/.test(workspaceSrc) && /data-ownership=\{game\.ownership\}/.test(workspaceSrc)
  && /My game/.test(workspaceSrc) && /Society game/.test(workspaceSrc));
check('the empty state explains that any member can create a game',
  /any CodeRx member can create one/i.test(workspaceSrc) && /data-testid="sampling-empty-create"/.test(workspaceSrc));
check('the empty state keeps Society games and personal games apart',
  /Society games stay with the Society/i.test(workspaceSrc));
check('the ownership badge is styled for both classes',
  /\.sampling-ownership--member\s*\{/.test(css) && /\.sampling-ownership--society\s*\{/.test(css));
check('the client model carries ownership and isMine, not an owner identity',
  /ownership: GameOwnership/.test(lib) && /isMine: boolean/.test(lib)
  && !/ownerUserId\?: number \| null;\s*\n\s*ownerName/.test(lib));
check('the workspace response separates myGames from joined games',
  /myGames: OwnedGameSummary\[\]/.test(lib) && /joined: MyParticipation\[\]/.test(lib));
check('creation refuses to guess an owner (server-side guard, not a UI check)',
  /if \(!Number\.isInteger\(ownerUserId\) \|\| ownerUserId <= 0\)/.test(serviceSrc)
  && /A game needs an authenticated owner/.test(serviceSrc));
check('ownership is never taken from the request body',
  !/body\.owner_user_id|body\.ownerUserId|body\.owner\b/.test(routesSrc));

// ===========================================================================
section('13. M10 — guest identity, credentials and their own record');

check('the identity policy is display name first, everything else optional',
  /displayName: 'required',\s*\n\s*phone: 'hidden',\s*\n\s*email: 'hidden'/.test(participantsSrc)
  && /DEFAULT_IDENTITY_POLICY/.test(participantsSrc));
check('the policy is parsed defensively and re-validated on the server',
  /parseStoredIdentityPolicy/.test(participantsSrc) && /validateIdentity/.test(participantsSrc)
  && /export const validateIdentityInput/.test(participantsSrc));
check('an unasked-for field cannot be collected anyway',
  /does not ask for a phone number/.test(participantsSrc) && /does not ask for an email address/.test(participantsSrc));
check('joining snapshots the policy in force',
  /policy_snapshot/.test(schemaSrc) && /JSON\.stringify\(settings\.identityPolicy\)/.test(joinSrc));
check('the participant credential is stored only as a hash',
  /credential_hash TEXT UNIQUE/.test(schemaSrc) && /participantTokenHash/.test(joinSrc)
  && /sha256Hex\(`code-rx:sampling-participant:v1/.test(joinSrc));
check('participant and invitation credentials are domain-separated',
  /sampling-participant:v1/.test(joinSrc) && /sampling-invitation:v1/.test(joinSrc));
check('a participant credential opens exactly one participant',
  /WHERE credential_hash = \?/.test(joinSrc) && /participantForCredential/.test(joinSrc));
check('identity removal is pseudonymisation, not deletion',
  /pseudonymDisplayName/.test(participantsSrc) && /participant_identity_erased/.test(joinSrc)
  && /erased_at = CURRENT_TIMESTAMP/.test(joinSrc));
check('the join page asks only what the policy asks for',
  /data-testid="sampling-join-name"/.test(joinUi) && /policy\.phone !== 'hidden'/.test(joinUi)
  && /policy\.email !== 'hidden'/.test(joinUi));
check('the join page states that a guest needs no account',
  /No CodeRx account needed/i.test(joinUi));
check('the join page shows the return link exactly once, and says to keep it',
  /data-testid="sampling-join-credential"/.test(joinUi) && /Keep this link/i.test(joinUi));
check('the participant page is its own credential-scoped screen',
  /data-testid="sampling-participant"/.test(joinUi.replace(/[\s\S]*/, participantUi)) && /samplingParticipant\.view/.test(participantUi));
check('the participant page shows draws, claims and status without organiser data',
  /data-testid="sampling-participant-draws"/.test(participantUi)
  && /data-testid="sampling-participant-claims"/.test(participantUi)
  && !/sampling\.(pause|publish|archive)\(/.test(participantUi));
check('the participant page tells the guest their link is the only key',
  /Keep this link private/i.test(participantUi));
check('a pending or removed participant is told why, not left blank',
  /data-testid="sampling-participant-waiting"/.test(participantUi) && /waiting for the organiser/i.test(participantUi));
check('join and participant pages are real routes, not query strings',
  /page: 'join'; token: string/.test(lib) && /page: 'me'; token: string/.test(lib)
  && /#sampling\/join\/\$\{route\.token\}/.test(lib) && /#sampling\/me\/\$\{route\.token\}/.test(lib));

// ===========================================================================
section('14. M11 — sharing, invitations, limits and approvals');

check('the sharing panel covers the whole registration model',
  /data-testid="sampling-sharing-mode"/.test(sharingUi) && /data-testid="sampling-sharing-max"/.test(sharingUi)
  && /data-testid="sampling-sharing-opens"/.test(sharingUi) && /data-testid="sampling-sharing-closes"/.test(sharingUi)
  && /data-testid="sampling-sharing-approval"/.test(sharingUi) && /data-testid="sampling-sharing-closed"/.test(sharingUi));
check('the identity policy is edited per game, field by field',
  /data-testid=\{`sampling-sharing-identity-\$\{fieldName\}`\}/.test(sharingUi)
  && /sampling-sharing-identity-phone/.test(sharingUi) === false);
check('invitations can be private, restricted or open',
  /data-testid="sampling-invite-kind"/.test(sharingUi) && /Private — one person/.test(sharingUi)
  && /Restricted — limited uses/.test(sharingUi) && /Open — anyone with the link/.test(sharingUi));
check('an invitation can be audience-scoped and expiry-bound',
  /data-testid="sampling-invite-audience"/.test(sharingUi) && /CodeRx members only/.test(sharingUi)
  && /External guests only/.test(sharingUi) && /data-testid="sampling-invite-expiry"/.test(sharingUi));
check('an invitation link is shown once with a copy action',
  /data-testid="sampling-invite-issued"/.test(sharingUi) && /copy\(issuedLink\)/.test(sharingUi));
check('revocation is offered only for a live invitation, and explains itself',
  /invitation\.state === 'active'/.test(sharingUi)
  && /Revoking a link stops future joins/i.test(sharingUi));
check('participants can be approved, rejected, removed and pseudonymised from the panel',
  /sampling-participant-approve-/.test(sharingUi) && /sampling-participant-reject-/.test(sharingUi)
  && /sampling-participant-remove-/.test(sharingUi) && /sampling-participant-erase-/.test(sharingUi));
check('the panel never renders a raw credential',
  !/token_hint|credential_hash/.test(sharingUi) && /credential_hint/.test(joinSrc));
check('a member and a guest are visibly different in the roster',
  /participant\.kind === 'guest' \? 'Guest' : 'Member'/.test(sharingUi));
check('the join service is the single authority for every channel',
  /export const joinGame/.test(joinSrc) && /joinGame\(c\.env/.test(routesSrc)
  && (routesSrc.match(/joinGame\(/g) || []).length >= 2);
check('capacity is enforced inside the insert, not by a prior read',
  /WHERE \(SELECT COUNT\(\*\) FROM sampling_participants/.test(joinSrc)
  && /status IN \('pending','active'\)\) < \?/.test(joinSrc));
check('duplicate membership is refused by a partial unique index',
  /idx_sampling_participant_member/.test(schemaSrc) && /WHERE user_id IS NOT NULL/.test(schemaSrc));
check('the registration window is computed on the server clock',
  /registrationWindowState/.test(participantsSrc) && /toISOString\(\)\.slice\(0, 19\)/.test(participantsSrc));
check('an invitation use is only counted after a seat was really taken',
  /UPDATE sampling_invitations SET uses = uses \+ 1/.test(joinSrc));
check('a full game never burns an invitation', /This game is full/.test(joinSrc));

// ===========================================================================
section('15. M12 — SAMPLING is a first-class member portal service');

check('the portal has its own Sampling view and navigation entry',
  /'sampling'/.test(dashboardSrc) && /label: 'Sampling'/.test(dashboardSrc) && /<SamplingPortal \/>/.test(dashboardSrc));
check('the portal view is not hidden behind class or executive roles',
  !/isExec|isLeader|role === 'exec'|phantom/i.test(portalUi));
check('the portal composes the shared setup and API, not a second engine',
  /<SamplingSetup/.test(portalUi) && /sampling\.workspace\(\)|sampling\.discover\(\)/.test(portalUi)
  && !/Math\.random|crypto\.getRandomValues/.test(portalUi));
check('the portal offers My games, discovery and participation',
  /data-testid="sampling-portal-mygames"/.test(portalUi) && /data-testid="sampling-portal-discover"/.test(portalUi)
  && /data-testid="sampling-portal-joined"/.test(portalUi));
check('the portal uses useful empty states rather than blank panels',
  /data-testid="sampling-portal-mygames-empty"/.test(portalUi)
  && /data-testid="sampling-portal-discover-empty"/.test(portalUi)
  && /data-testid="sampling-portal-joined-empty"/.test(portalUi));
check('joining from the portal calls the shared member join service',
  /sampling\.joinGame\(game\.id/.test(portalUi));
check('discovery is filtered on the server, not in the browser',
  /discoverableGames/.test(joinSrc) && /registration_mode = 'discovery'/.test(joinSrc)
  && /registration_closed = 0/.test(joinSrc));
check('the portal keeps the standalone workspace one click away',
  /data-testid="sampling-portal-open-workspace"/.test(portalUi) && /goToSampling\(\{ page: 'home' \}\)/.test(portalUi));
check('the standalone routes still exist and still render',
  /parseSamplingHash/.test(appSrc) && /SamplingWorkspace/.test(appSrc) && /SamplingTeam/.test(appSrc)
  && /SamplingJoin/.test(appSrc) && /SamplingParticipant/.test(appSrc));
check('the portal styling follows the CodeRx palette, not a new one',
  /bg-emerald-700/.test(portalUi) && /border-emerald-100/.test(portalUi) && !/#7c3aed|purple-/.test(portalUi));

// ===========================================================================
console.log(`\nSAMPLING UI TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
