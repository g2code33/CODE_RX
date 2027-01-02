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
check('organizer routes require an existing, verified session',
  /samplingOrganizer/.test(routesSrc) && /withManagedGame/.test(routesSrc)
  && /Sign in to open Sampling/.test(routesSrc)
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
// Phase 3 deliberately gives the student portal a Sampling ENTRY POINT — it was
// the one member-facing surface without one. The invariant is unchanged in
// substance: the portal may open Sampling, but it may not carry any of it.
check('the Student Portal carries a Sampling entry point and nothing else',
  !/\/api\/sampling\//.test(src('src/components/ClassGroups/StudentPortal.tsx'))
  && !/Math\.random|crypto\.getRandomValues/.test(src('src/components/ClassGroups/StudentPortal.tsx'))
  && !/drawNumber|spinEligibility|owner_user_id/.test(src('src/components/ClassGroups/StudentPortal.tsx')));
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
// M15 — the member portal's Sampling screen is one shell plus its sections.
// Reading them together keeps every source-level guarantee in this file honest
// while allowing the screen to be split into files a person can find again.
const portalUi = [
  'src/components/Sampling/SamplingPortal.tsx',
  'src/components/Sampling/portal/MemberSamplingDashboard.tsx',
  'src/components/Sampling/portal/SamplingSections.tsx',
  'src/components/Sampling/portal/SamplingSignIn.tsx',
  'src/components/Sampling/portal/PortalKit.tsx',
].map(src).join('\n');
const portalShell = src('src/components/Sampling/portal/MemberSamplingDashboard.tsx');
const portalSections = src('src/components/Sampling/portal/SamplingSections.tsx');
const portalSignIn = src('src/components/Sampling/portal/SamplingSignIn.tsx');
const portalKit = src('src/components/Sampling/portal/PortalKit.tsx');
const dashboardSrc = src('src/components/Dashboard.tsx');
const appSrc = src('src/App.tsx');
const setupUi = src('src/components/Sampling/SamplingSetup.tsx');
const teamUi = src('src/components/Sampling/SamplingTeam.tsx');
const studentPortal = src('src/components/ClassGroups/StudentPortal.tsx');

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
check('the schema version records the student-actor milestone',
  /VAULT_SCHEMA_VERSION = '2027-01-07-sampling-student-actors-v1'/.test(platformSchema));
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
  /if \(memberOwner === studentOwner\)/.test(serviceSrc)
  && /A game needs exactly one authenticated owner/.test(serviceSrc));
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
  /'sampling'/.test(dashboardSrc) && /label: 'Sampling'/.test(dashboardSrc) && /<SamplingPortal memberName=\{user\?\.name\} \/>/.test(dashboardSrc));
check('the portal view is not hidden behind class or executive roles',
  !/isExec|isLeader|role === 'exec'|phantom/i.test(portalUi));
check('the portal composes the shared setup and API, not a second engine',
  /<SamplingSetup/.test(portalUi) && /sampling\.workspace\(\)|sampling\.discover\(\)/.test(portalUi)
  && !/Math\.random|crypto\.getRandomValues/.test(portalUi));
const emptyStateSrc = portalKit.slice(portalKit.indexOf('export const EmptyState'), portalKit.indexOf('export const StatCard'));
check('the portal offers My games, discovery, joining and participation',
  /testId="sampling-mygames"/.test(portalSections) && /testId="sampling-discover"/.test(portalSections)
  && /sampling-game-record-/.test(portalSections) && /Your record/.test(portalSections));
check('the portal uses useful empty states rather than blank panels',
  /testId="sampling-mygames-empty"/.test(portalSections)
  && /testId="sampling-discover-empty"/.test(portalSections)
  && /testId="sampling-activity-empty"/.test(portalSections)
  && /testId="sampling-recent-empty"/.test(portalShell)
  && /export const EmptyState/.test(portalKit) && /data-testid=\{testId\}/.test(emptyStateSrc)
  && /action/.test(emptyStateSrc));
check('joining from the portal calls the shared member join service',
  /sampling\.joinGame\(game\.id/.test(portalSections));
check('the dashboard shows only real, server-derived statistics',
  /sampling-stat-created/.test(portalShell) && /owned\.length/.test(portalShell)
  && /participatingOnly\.length/.test(portalShell) && /awaitingApproval\.length/.test(portalShell)
  && !/Math\.random|Math\.floor\(Math|mock|placeholder/i.test(portalShell));
check('the member identity comes from the session, never from browser state',
  /getToken\(\)/.test(portalShell) && /sampling\.workspace\(\)/.test(portalShell)
  && !/localStorage|sessionStorage|memberId|userId.*=.*readQueryParam/.test(portalShell));
check('an ended member session is a state with a way back in, not an error string',
  /isAuthFailure/.test(portalShell) && /setSession\('expired'\)/.test(portalShell)
  && /<SamplingSignIn/.test(portalShell) && /auth\.login\(/.test(portalSignIn));
check('the sign-in panel is the member account, and guests are told they need none',
  /same sign-in you use for the member portal/.test(portalSignIn)
  && /no account needed/i.test(portalSignIn) && /guest/i.test(portalSignIn));
check('a game code is resolved by the server, not guessed in the browser',
  /sampling\.resolveCode\(/.test(portalSections) && !/publicId ===|code ===.*find\(/.test(portalSections));
check('the sections are addressable, so a refresh keeps the member where they were',
  /readQueryParam\('sampling'\)/.test(portalShell) && /writeQueryParam\('sampling'/.test(portalShell));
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
section('16. M13 — flexible team spinning: rules, counter, blockers and approval');

const spinSrc = src('functions/lib/sampling/spin.ts');
const rulesUi = src('src/components/Sampling/SpinRulesEditor.tsx');
const spinPanelUi = src('src/components/Sampling/SamplingSpinPanel.tsx');

check('the rules are a versioned document with shipped defaults',
  /version: 1/.test(spinSrc) && /anytime: false,/.test(spinSrc) && /maxSpins: null/.test(spinSrc)
  && /conditionMode: 'all'/.test(spinSrc) && /conditions: \[\]/.test(spinSrc));
check('the column default is the old behaviour, so existing games are untouched',
  /spin_policy TEXT NOT NULL DEFAULT '\{"version":1,"anytime":false,"maxSpins":null,"conditionMode":"all","conditions":\[\]\}'/.test(schemaSrc));
check('a broken or unknown stored policy falls back to turn order, never to something looser',
  /parseStoredSpinPolicy/.test(spinSrc) && /catch \{ return DEFAULT_SPIN_POLICY; \}/.test(spinSrc));
check('a zero, negative, fractional or oversized maximum is an error, never "unlimited"',
  /value <= 0/.test(spinSrc) && /Math\.floor\(value\) !== value/.test(spinSrc) && /SPIN_LIMITS\.maxSpins/.test(spinSrc));
check('a maximum beyond the number pool is refused with the pool named',
  /cannot spin more than the \$\{options\.totalNumbers\}/.test(spinSrc));
check('only conditions the engine can actually evaluate are accepted',
  /SPIN_CONDITION_TYPES/.test(spinSrc) && !/previous_task_completed:/.test(spinSrc)
  && /UNSUPPORTED_CONDITION_TYPES = \['previous_task_completed', 'answer_correct'\]/.test(spinSrc));
check('an unsupported condition is refused by name rather than ignored',
  /not supported by this game engine/.test(spinSrc));
check('the waiting period is bounded and measured in seconds',
  /minWaitSeconds: 5/.test(spinSrc) && /maxWaitSeconds: 3600/.test(spinSrc));
check('ALL and ANY are the only two evaluation modes',
  /conditionMode === 'any'\s*\n?\s*\? items\.some/.test(spinSrc) || /items\.some\(\(item\) => item\.satisfied\)/.test(spinSrc));
check('the first spin is never blocked by a previous-spin condition',
  /if \(facts\.lastDrawTurn === null\)/.test(spinSrc) && /First spin/.test(spinSrc));
check('an organiser approval is bound to the team and the spin it authorises',
  /granted_after_turn/.test(schemaSrc) && /consumed_draw_id/.test(schemaSrc)
  && /liveSpinApproval/.test(serviceSrc));
check('an approval is spent by the draw it authorised, inside the same batch',
  /3b\. Spend the organiser approval/.test(serviceSrc) && /consumed_draw_id = \(SELECT d\.id FROM sampling_draws/.test(serviceSrc));
check('the eligibility evaluator is the one authority for the route, the screen and the monitor',
  /export const spinEligibility/.test(serviceSrc)
  && (serviceSrc.match(/spinEligibility\(/g) || []).length >= 3);
check('every reason code the specification names exists',
  ['GAME_NOT_ACTIVE', 'TEAM_NOT_ELIGIBLE', 'WAITING_FOR_TURN', 'SPIN_LIMIT_REACHED',
    'NO_NUMBERS_AVAILABLE', 'PREVIOUS_OUTCOME_PENDING', 'ORGANISER_APPROVAL_REQUIRED',
    'ANOTHER_TEAM_SPIN_REQUIRED', 'WAITING_PERIOD_NOT_ELAPSED']
    .every((code) => new RegExp(`'${code}'`).test(spinSrc)));
check('the team limit is enforced inside the INSERT, not by a prior read',
  /SELECT COUNT\(\*\) FROM sampling_draws sd\s*\n?\s*WHERE sd\.game_id = g\.id AND sd\.team_id = \?\) < \?/.test(serviceSrc));
check('spin-anytime relaxes the turn guard and nothing else',
  /\(\? = 1 OR g\.current_team_id = \?\)/.test(serviceSrc) && /\(\? = 1 OR current_team_id = \?\)/.test(serviceSrc));
check('an out-of-turn spin leaves the organiser’s turn pointer alone',
  /current_team_id = CASE WHEN \? = 1 THEN current_team_id ELSE \? END/.test(serviceSrc));
check('the draw records the rules that were in force',
  /anytime,\s*\n\s*spinCount: myDraws\.length \+ 1,/.test(serviceSrc));
check('a retry is answered before eligibility, so a landed spin is never reported as refused',
  /const replay = requestId \? await readDrawByKey/.test(routesSrc));
check('the legacy snake_case codes survive for existing clients',
  /case: legacyCode|code: terminal \? 'game_over' : legacyCode/.test(routesSrc) || /legacyCode/.test(routesSrc));
check('only the organiser can save rules, and it is audited',
  /spin-policy', async \(c: any\) => \{/.test(routesSrc) && /spin_policy_updated/.test(routesSrc)
  && /auditOrganizer\(c, managed\.organizer, 'spin_policy_updated'/.test(routesSrc));
check('a team link cannot reach the rules or the approval routes',
  !/team\/:token\/spin-policy/.test(routesSrc) && !/team\/:token\/.*approval/.test(routesSrc));
check('skipping a turn is refused when turn order is switched off',
  /Turn order is switched off for this game/.test(serviceSrc));
check('nothing in the engine ends a game because of a spin limit',
  !/SPIN_LIMIT_REACHED[^]*?status = 'completed'/.test(serviceSrc)
  && /Only the organiser can end or complete a game/.test(serviceSrc));

// --- organiser UI
check('the setup screen carries the flexible spinning editor',
  /SpinRulesEditor/.test(setupUi) && /spinPolicy/.test(setupUi));
check('the rules are sent at creation only when the organiser changed something',
  /\.\.\.\(spinPolicy\.anytime \|\| spinPolicy\.maxSpins !== null \|\| spinPolicy\.conditions\.length/.test(setupUi));
check('the editor offers spin-anytime, a limit and a limit value',
  /data-testid="sampling-rules-anytime"/.test(rulesUi) && /data-testid="sampling-rules-limit-toggle"/.test(rulesUi)
  && /data-testid="sampling-rules-limit"/.test(rulesUi));
check('the maximum input only appears when the maximum is on',
  /\{limitEnabled && \(/.test(rulesUi));
check('every condition the engine supports is offered, and nothing else',
  /previous_outcome_resolved/.test(rulesUi) && /organiser_approval/.test(rulesUi)
  && /another_team_spun/.test(rulesUi) && /min_wait_seconds/.test(rulesUi)
  && !/previous_task_completed|answer_correct/.test(rulesUi));
check('the ALL/ANY choice appears only when there is a real choice to make',
  /value\.conditions\.length > 1/.test(rulesUi) && /sampling-rules-mode-all/.test(rulesUi)
  && /sampling-rules-mode-any/.test(rulesUi));
check('the empty condition state is explained rather than left blank',
  /data-testid="sampling-rules-empty"/.test(rulesUi));
check('the organiser sees a plain-language summary before saving',
  /data-testid="sampling-rules-summary"/.test(rulesUi) && /describePolicy/.test(rulesUi));
check('the summary says completion belongs to the organiser',
  /only you can end the game/.test(rulesUi));
check('the monitor lets the organiser save, revert and see that rules are frozen',
  /data-testid="sampling-spin-save"/.test(spinPanelUi) && /data-testid="sampling-spin-revert"/.test(spinPanelUi)
  && /its rules are history/.test(spinPanelUi));
check('the monitor shows each team’s count, state and blockers',
  /sampling-spin-team-count-/.test(spinPanelUi) && /sampling-spin-team-state-/.test(spinPanelUi));
check('approval is offered, withdrawn and named per team',
  /sampling-spin-approve-/.test(spinPanelUi) && /sampling-spin-revoke-/.test(spinPanelUi));
check('the monitor never offers to end the game itself',
  !/sampling\.end\(/.test(spinPanelUi) && !/sampling\.archive\(/.test(spinPanelUi));
check('the panel is mounted in the monitor above the sharing section',
  /SamplingSpinPanel/.test(workspaceSrc) && /Flexible team spinning/.test(workspaceSrc));

// --- team UI
check('the team page shows its own spin counter and what remains',
  /data-testid="sampling-team-spins"/.test(teamUi) && /data-testid="sampling-team-spin-count"/.test(teamUi)
  && /data-testid="sampling-team-spin-remaining"/.test(teamUi));
check('the team page lists the conditions that are still unmet',
  /sampling-team-condition-/.test(teamUi) && /Waiting for all of these/.test(teamUi)
  && /Waiting for one of these/.test(teamUi));
check('the team page names a pending approval and counts down a waiting period',
  /data-testid="sampling-team-approval"/.test(teamUi) && /data-testid="sampling-team-wait"/.test(teamUi));
check('the spin button follows server eligibility, not just the turn flag',
  /\{canSpin && !finished \? \(/.test(teamUi) && /spinState \? spinState\.eligible : Boolean\(bundle\.isMyTurn\)/.test(teamUi));
check('the team cannot start an animation the server would refuse',
  /const allowed = bundle \? \(bundle\.spin \? bundle\.spin\.eligible : bundle\.isMyTurn\) : false;/.test(teamUi));
check('an anytime game never says “wait for your turn”',
  /Wait for your turn/.test(teamUi) && /data-status=\{spinState\?\.anytime \? 'anytime' : 'mine'\}/.test(teamUi));
check('the countdown hooks sit above the early returns, so hook order never changes',
  teamUi.indexOf('const [waitLeft, setWaitLeft]') < teamUi.indexOf("if (phase === 'error' || !bundle)"));
check('the team is reminded that only the organiser ends the game',
  /Only the organiser ends the game/.test(teamUi));

// ===========================================================================

// ===========================================================================
section('17. SAMPLING is reachable from the student portal too — for every student, not just leaders');

check('the student portal has a Sampling section in its own navigation',
  /\['sampling', 'Sampling', Dices\]/.test(studentPortal) && /type Section = [^;]*'sampling'/.test(studentPortal.replace(/\n/g, ' ')));
check('Sampling sits under My CODE Rx in the student sidebar',
  /key === 'sampling' && <p[^>]*>My CODE Rx<\/p>/.test(studentPortal));
check('the My CODE Rx heading appears once, whether or not the student leads a group',
  /key === 'leader' && Number\(leaderSeatCount \|\| 0\) <= 0/.test(studentPortal));
check('the Sampling entry is not hidden behind a leader seat or class role',
  /SECTIONS\.filter\(\(\[key\]\) => key !== 'leader' \|\| Number\(leaderSeatCount \|\| 0\) > 0\)/.test(studentPortal)
  && /\{section === 'sampling' && \(/.test(studentPortal));
check('the student portal reuses the one portal component, not a second one',
  /import \{ SamplingPortal \} from '\.\.\/Sampling\/SamplingPortal'/.test(studentPortal)
  && /<SamplingPortal[\s\S]{0,400}?\/>/.test(studentPortal));
check('no sampling engine, draw or API call is duplicated in the student portal',
  !/Math\.random|crypto\.getRandomValues/.test(studentPortal)
  && !/\/api\/sampling\//.test(studentPortal)
  && !/drawNumber|spinEligibility/.test(studentPortal));
check('the tab mounts the redesigned dashboard, never a placeholder of its own',
  /data-testid="student-sampling"/.test(studentPortal)
  && /<SamplingPortal[\s\S]{0,400}?actor="student"/.test(studentPortal)
  && !/student-sampling-open|student-sampling-links/.test(studentPortal));
check('the active tab is marked for assistive technology and styled as a feature',
  /aria-current=\{section === key \? 'page' : undefined\}/.test(studentPortal)
  && /cgm-side-link--feature/.test(studentPortal) && /data-feature=\{key === 'sampling'/.test(studentPortal));
check('the feature tab keeps the rest of the navigation untouched',
  /key === 'sampling' \? 'cgm-side-link--feature' : ''/.test(studentPortal)
  && /SECTIONS\.map|SECTIONS\.filter/.test(studentPortal));
const samplingMount = studentPortal.slice(
  studentPortal.indexOf("{section === 'sampling' && ("),
  studentPortal.indexOf("{!loading && section === 'groups'"),
);
check('the student entry uses the student session and offers no member sign-in',
  /actor="student"/.test(samplingMount)
  && /studentSession\.clear\(\)/.test(samplingMount)
  && /onSessionExpired=/.test(samplingMount)
  && !/getToken as getMemberToken/.test(studentPortal));
check('the member entry still reads the member session',
  /getToken\(\)/.test(portalShell) && /isStudent \? Boolean\(studentSession\.read\(\)\?\.token\) : Boolean\(getToken\(\)\)/.test(portalShell));
check('the copy is explicit that Sampling is not a privilege',
  /not a class, leader or executive privilege/i.test(portalShell));

// ===========================================================================
section('18. M15 — the redesigned member experience holds its own rules');

const siteCss = src('src/index.css');
const dashboardUi = dashboardSrc;
const sectionNav = portalShell.slice(portalShell.indexOf('sampling-section-nav'), portalShell.indexOf('{/* Landing'));
const myGamesSrc = portalSections.slice(portalSections.indexOf('export const MyGamesSection'), portalSections.indexOf('export const DiscoverSection'));

check('management controls exist only on games this member owns',
  /row\.isOwner \?/.test(myGamesSrc) && /onOpenGame\(row\.id\)/.test(myGamesSrc)
  && /sampling-game-record-/.test(myGamesSrc)
  && !/canManage|isOwner = true|ownership: 'owner'/.test(myGamesSrc));
check('a participant can never be shown as an organiser by browser state',
  /data-ownership=\{row\.isOwner \? 'owner' : 'participant'\}/.test(myGamesSrc));
check('no invented game categories: discovery filters on attributes the server stores',
  /gameMode \|\| 'competitive'/.test(portalSections) && /requiresApproval/.test(portalSections)
  && !/educational|quiz bundle|missions|challenges category/i.test(portalSections));
check('every join refusal the member can meet has a place to be shown',
  /sampling-join-code-error/.test(portalSections) && /sampling-join-invitation/.test(portalSections)
  && /sampling-discover-joined/.test(portalSections));
check('the dashboard never calls the API itself around the shared client',
  !/fetch\(/.test(portalUi) && /from '..\/..\/..\/lib\/sampling'/.test(portalShell));
check('a failed load is recoverable and never a raw error',
  /sampling-portal-error/.test(portalShell) && /sampling-portal-retry/.test(portalShell)
  && /could not be loaded/.test(portalShell));
check('loading states are skeletons, not blank space',
  /animate-pulse/.test(portalShell) && /animate-pulse/.test(portalSections));
check('the section navigation states which page is current',
  /aria-current=\{active \? 'page' : undefined\}/.test(portalShell)
  && /aria-label="Sampling sections"/.test(portalShell));
check('filters are announced, not only coloured',
  /aria-pressed=\{active\}/.test(portalKit) && /role="group"/.test(portalKit));
check('decorative icons are hidden from assistive technology',
  (portalShell.match(/aria-hidden="true"/g) || []).length >= 10);
check('the layout is responsive without fixed widths or horizontal overflow',
  /grid-cols-2 gap-3 lg:grid-cols-4/.test(portalShell)
  && /sm:grid-cols-2/.test(portalSections) && /overflow-x-auto/.test(portalShell)
  && !/w-\[\d{3,}px\]/.test(portalShell));
check('the feature tab is keyboard reachable and has a visible focus ring',
  /\.cgm-side-link--feature:focus-visible/.test(siteCss) && /outline: 2px solid #065f46/.test(siteCss));
check('the feature tab keeps a touch-sized target',
  /\.cgm-side-link--feature \{[\s\S]*?min-height: 2\.75rem/.test(siteCss));
check('motion is subtle and respects the reduced-motion preference',
  /@media \(prefers-reduced-motion: reduce\) \{\s*\.cgm-side-link--feature \{ transition: none; \}/.test(siteCss)
  && !/animate-bounce|animate-ping|blink/.test(portalUi));
check('no dark-mode promise the rest of the site does not keep',
  !/dark:/.test(portalUi) && !/dark:/.test(siteCss.slice(siteCss.indexOf('.cgm-side-link--feature'), siteCss.indexOf('.cgm-main {'))));
check('the portal view survives a refresh through the query string, not the hash',
  /readQueryParam\(PORTAL_VIEW_PARAM\)/.test(dashboardUi) && /writeQueryParam\(PORTAL_VIEW_PARAM/.test(dashboardUi)
  && !/window\.location\.hash = .*sampling/.test(dashboardUi));
check('a member who follows that link gets the portal, not the landing page',
  /isPortalView\(readQueryParam\('view'\)\)/.test(appSrc) && /import \{ Dashboard, isPortalView \}/.test(appSrc));
check('back and forward keep the portal on the view the address names',
  /addEventListener\('popstate', onPopState\)/.test(dashboardUi) && /setView\(portalViewFromUrl\(\)\)/.test(dashboardUi));
check('the standalone workspace is still one click away, unchanged',
  /goToSampling\(\{ page: 'home' \}\)/.test(portalShell) && /parseSamplingHash/.test(appSrc));
check('the student portal remembers the tab it was on across a refresh',
  /readQueryParam\('student'\)/.test(studentPortal) && /writeQueryParam\('student'/.test(studentPortal)
  && /SECTIONS\.some\(\(\[key\]\) => key === fromUrl\)/.test(studentPortal));
check('leaving the portal view does not leave a stale section behind',
  /if \(view !== 'sampling'\) writeQueryParam\('sampling', null\)/.test(dashboardUi));
check('PHANTOM financial code was not touched by this milestone',
  !/\bphantom_client\b|\bcalcitonin\b|\bawardAutomaticScore\b/i.test(portalUi));


// ===========================================================================
section('19. M15 follow-up — the student session is the SAMPLING credential');

const samplingClient = src('src/lib/sampling.ts');
const cgmService = src('functions/lib/cgm/service.ts');
const samplingService = src('functions/lib/sampling/service.ts');
const samplingJoin = src('functions/lib/sampling/join.ts');
const samplingParticipants = src('functions/lib/sampling/participants.ts');
const samplingSchema = src('functions/lib/sampling/schema.ts');

check('the server verifies the existing CGM student session, and no other mechanism exists',
  /studentFromRequest/.test(samplingService) && /import\('\.\.\/cgm\/service'\)/.test(samplingService)
  && /export const studentFromRequest/.test(cgmService)
  && /sess\.revoked_at IS NULL AND sess\.expires_at > CURRENT_TIMESTAMP/.test(cgmService)
  && !/new TextEncoder\(\)[\s\S]{0,80}student/i.test(samplingService));
check('the actor type is explicit and never interchangeable',
  /export type SamplingActorKind = 'member' \| 'student'/.test(samplingService)
  && /kind: 'member'/.test(samplingService) && /kind: 'student'/.test(samplingService)
  && /organizer\.kind === 'student'/.test(samplingService));
check('a student is never PHANTOM and never gets a member id',
  /kind: 'student',\s*userId: null,\s*profileId: null,\s*studentId: Number\(student\.id\)/.test(samplingService)
  && /isPhantom: false,/.test(samplingService));
check('ownership is decided by the owner column, per actor kind',
  /owner_student_id !== null[\s\S]{0,160}?Number\(game\.owner_student_id\) === Number\(organizer\.studentId\)/.test(samplingService)
  && /&& !game\.owner_user_id/.test(samplingService) && /&& !game\.owner_student_id/.test(samplingService));
check('PHANTOM oversight survives, and only PHANTOM sees everything',
  /export const canManage = \(game: GameRow, organizer: SamplingOrganizer\): boolean =>\s*organizer\.isPhantom \|\| isOwnGame\(game, organizer\)/.test(samplingService)
  && /organizer\.isPhantom\s*\? c\.env\.DB\.prepare\('SELECT \* FROM sampling_games ORDER BY id DESC LIMIT 100'\)/.test(routesSrc));
check('creation writes exactly one owner column',
  /memberOwner === studentOwner/.test(samplingService)
  && /memberOwner \? ownerUserId : null,[\s\S]{0,120}?memberOwner \? input\.owner\.profileId : null,[\s\S]{0,80}?studentOwner \? ownerStudentId : null,/.test(samplingService));
check('a student never reaches a member id column at join time',
  /studentId = actorKind === 'student' \? Number\(request\.student\?\.studentId \|\| 0\) \|\| null : null/.test(samplingJoin)
  && /const studentId = actorKind === 'student'/.test(samplingJoin)
  && /NOT EXISTS \(\s*SELECT 1 FROM sampling_participants WHERE game_id = \? AND student_id IS NOT NULL AND student_id = \?/.test(samplingJoin));
check('the shipped participant CHECK is not silently widened',
  /CHECK \(kind IN \('member','guest'\)\)/.test(samplingSchema)
  && /student_id INTEGER/.test(samplingSchema)
  && /participantActorKind/.test(samplingParticipants));
check('a student participant is reported as a student, not as a guest',
  /export const participantActorKind = /.test(samplingParticipants)
  && /kind: participantActorKind\(row\)/.test(samplingParticipants));
check('a members-only invitation refuses a student instead of promoting them',
  /actorKind === 'student'[\s\S]{0,220}?This invitation is for CodeRx members/.test(samplingJoin));
check('the migration is additive: nullable columns, no rewrite, no drop',
  /ALTER TABLE sampling_games ADD COLUMN owner_student_id INTEGER/.test(platformSchema)
  && /ALTER TABLE sampling_participants ADD COLUMN student_id INTEGER/.test(platformSchema)
  && !/DROP TABLE|DROP COLUMN|CREATE TABLE sampling_participants_new/.test(platformSchema.slice(platformSchema.indexOf('2027-01-07'))));
check('the browser sends the class session as its own header, never as a bearer token',
  /STUDENT_SESSION_HEADER/.test(samplingClient) && /studentSession\.read\(\)/.test(samplingClient)
  && !/Authorization: `Bearer \$\{student/.test(samplingClient));
check('there is no second SAMPLING credential in browser storage',
  !/localStorage\.setItem\([^)]*sampling[^)]*token/i.test(portalUi));
check('a student never sees the member sign-in form',
  /if \(isStudent\) \{[\s\S]{0,2200}?sampling-portal-return-to-signin/.test(portalShell)
  // The student branch returns before the member branch is ever reached.
  && portalShell.indexOf('if (isStudent) {') >= 0
  && portalShell.indexOf('if (isStudent) {') < portalShell.indexOf('<SamplingSignIn'));
check('the ended-session state names the session and offers the way back',
  /Your class session has expired|Sign in to your class account/.test(portalShell)
  && /Return to sign in/.test(portalShell));
check('the student badge shows the verified name, never a token',
  /Class student · \$\{displayName\}/.test(portalShell) && !/\$\{session\.token\}|\$\{studentSession\.read\(\)\.token\}/.test(portalShell));
check('the student door is told the actor explicitly, not inferred in the component',
  /actor="student"/.test(studentPortal) && /actor = 'member'/.test(portalShell));


// ===========================================================================
section('21. M16 — teams that already exist can be edited');

const workspaceUi = src('src/components/Sampling/SamplingWorkspace.tsx');

check('the server exposes one edit route for a team and one for the whole list',
  /app\.patch\('\/api\/sampling\/games\/:id\/teams\/:teamId'/.test(routesSrc)
  && /app\.patch\('\/api\/sampling\/games\/:id\/teams'/.test(routesSrc));
const teamEditRoutes = [...routesSrc.matchAll(/app\.patch\('(\/api\/sampling\/games\/:id\/teams[^']*)'[\s\S]{0,300}?withManagedGame\(c\)/g)]
  .map((match) => match[1]);
check('every team edit route goes through the same ownership gate as the other organiser actions',
  teamEditRoutes.includes('/api/sampling/games/:id/teams/:teamId')
  && teamEditRoutes.includes('/api/sampling/games/:id/teams')
  && teamEditRoutes.includes('/api/sampling/games/:id/teams/:teamId/access'),
  teamEditRoutes.join(','));
check('a rename is validated by the same rules a new game follows',
  /SAMPLING_LIMITS\.maxTeamName/.test(serviceSrc)
  && /Two teams are both called “\$\{name\}”/.test(serviceSrc)
  && /Give the team a name/.test(serviceSrc));
check('names are compared over the final state of the game, not just the edited rows',
  /const finalNames = new Map<number, string>\(\)/.test(serviceSrc)
  && /finalNames\.set\(Number\(team\.id\), names\.get\(Number\(team\.id\)\) \?\? String\(team\.name\)\)/.test(serviceSrc));
check('a bulk edit is applied in one transaction, or not at all',
  /await db\.batch\(statements\)/.test(serviceSrc)
  && /if \(!statements\.length\) return \{ ok: true, changed: \[\] \}/.test(serviceSrc));
check('the edit only ever writes name and expiry on a team of that game',
  /UPDATE sampling_teams SET name = \?, access_expires_at = \?, updated_at = CURRENT_TIMESTAMP WHERE id = \? AND game_id = \?/.test(serviceSrc)
  && !/UPDATE sampling_teams SET[^`]*token_hash/.test(serviceSrc));
check('an archived game is history, so its teams cannot be edited',
  /if \(game\.archived_at\) \{\s*return \{ ok: false, message: 'This game is archived\./.test(serviceSrc));
check('every edit reaches the game history and the platform audit trail',
  /'team_renamed'/.test(routesSrc) && /auditOrganizer\(c, managed\.organizer, 'team_renamed'/.test(routesSrc)
  && /recordEvent\(c\.env\.DB, Number\(managed\.game\.id\), 'team_renamed'/.test(routesSrc));
check('the browser client calls those two routes and nothing else',
  /updateTeam: \(id: number, teamId: number, edit: \{ name\?: string; accessExpiresAt\?: string \}\)/.test(samplingClient)
  && /updateTeams: \(id: number, teams: Array<\{ id: number; name\?: string; accessExpiresAt\?: string \}>\)/.test(samplingClient)
  && /`\/api\/sampling\/games\/\$\{id\}\/teams\/\$\{teamId\}`/.test(samplingClient)
  && /`\/api\/sampling\/games\/\$\{id\}\/teams`/.test(samplingClient));
check('each team card offers its own edit form',
  /data-testid=\{`sampling-team-edit-\$\{team\.id\}`\}/.test(workspaceUi)
  && /data-testid=\{`sampling-team-name-\$\{team\.id\}`\}/.test(workspaceUi)
  && /data-testid=\{`sampling-team-save-\$\{team\.id\}`\}/.test(workspaceUi));
check('the whole list can be edited in one form',
  /data-testid="sampling-teams-edit-toggle"/.test(workspaceUi)
  && /data-testid=\{`sampling-bulk-name-\$\{row\.id\}`\}/.test(workspaceUi)
  && /data-testid="sampling-teams-save"/.test(workspaceUi)
  && /data-testid="sampling-teams-reset"/.test(workspaceUi));
check('only changed teams are sent, so an untouched team is never rewritten',
  /const dirty = rows\.filter\(\(row\) => \{/.test(workspaceUi)
  && /row\.name !== team\.name \? \{ name: row\.name \} : \{\}/.test(workspaceUi.replace(/\n\s*/g, ' '))
  && /row\.expiry !== currentExpiry \? \{ accessExpiresAt: row\.expiry \} : \{\}/.test(workspaceUi.replace(/\n\s*/g, ' ')));
check('the editor is disabled on an archived game',
  /disabled=\{Boolean\(archived\)\}/.test(workspaceUi)
  && /disabled=\{Boolean\(archived\) \|\| team\.status === 'revoked'\}/.test(workspaceUi));
check('the organiser is told what changed, in words',
  /Team renamed to “\$\{renamed\.name\}”\./.test(workspaceUi)
  && /\$\{result\.changed\.length\} team\$\{result\.changed\.length === 1 \? '' : 's'\} updated\./.test(workspaceUi));
check('the editor never mints or rotates a link',
  !/regenerate|newTeamToken/.test(workspaceUi.slice(workspaceUi.indexOf('const TeamsEditor'), workspaceUi.indexOf('const TeamProgress'))));

// ===========================================================================
console.log(`\nSAMPLING UI TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
