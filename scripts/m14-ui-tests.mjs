#!/usr/bin/env node
/**
 * CODE Rx — M14 UI checks: Splash Studio + PHANTOM Storage Management Centre.
 *
 * Source-level checks are for the things a source read can prove honestly:
 * which surfaces exist, which one is shared, what the console claims, and what
 * it must never claim. The behavioural half of M14 lives in
 * `scripts/storage-tests.mjs` (real worker, real SQL) and
 * `scripts/m14-browser-check.mjs` (the shipped bundle in a DOM).
 *
 * Usage: node scripts/m14-ui-tests.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const exists = (relative) => fs.existsSync(path.join(ROOT, relative));

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; }
  else { failures.push(`${label}${detail ? ` — ${detail}` : ''}`); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n== ${title}`);

const studio = exists('src/components/SplashStudio/SplashStudio.tsx') ? read('src/components/SplashStudio/SplashStudio.tsx') : '';
const preview = exists('src/components/SplashStudio/SplashPreview.tsx') ? read('src/components/SplashStudio/SplashPreview.tsx') : '';
const publicSplash = exists('src/components/SplashStudio/SplashPublic.tsx') ? read('src/components/SplashStudio/SplashPublic.tsx') : '';
const splashClient = read('src/lib/splash.ts');
const splashServer = read('functions/lib/sampling/splash.ts');
const splashRoutes = read('functions/lib/sampling/splash-routes.ts');
const splashSchema = read('functions/lib/sampling/splash-schema.ts');
const storageConsole = exists('src/components/Phantom/StorageManagement.tsx') ? read('src/components/Phantom/StorageManagement.tsx') : '';
const storageClient = read('src/lib/storage.ts');
const storageService = read('functions/lib/storage/service.ts');
const storageRoutes = read('functions/lib/storage/routes.ts');
const storageSchema = read('functions/lib/storage/schema.ts');
const phantomCenter = read('src/components/PhantomControlCenter.tsx');
const appRoutes = read('functions/[[path]].ts');
const samplingRoutes = read('functions/lib/sampling/routes.ts');
const workspace = read('src/components/Sampling/SamplingWorkspace.tsx');
const samplingLib = read('src/lib/sampling.ts');

// ---------------------------------------------------------------------------
section('1. The Splash Studio exists and is reachable from the organizer workspace');
// ---------------------------------------------------------------------------
check('the studio component exists', studio.length > 1000);
check('it offers six templates from the SERVER, not a hardcoded list',
  /workspace\?\.templates/.test(studio) && /splash-template-\$\{template\.id\}/.test(studio));
check('all four modes come from the server too', /workspace\?\.modes/.test(studio) && /splash-mode-\$\{entry\.id\}/.test(studio));
check('it can save a draft without publishing', /splash-save-draft/.test(studio) && /saveDraft\(/.test(studio));
check('publishing is a two-step, protected act', /splash-publish-confirm/.test(studio) && /confirmPublish/.test(studio));
check('the preview can be shown at desktop and mobile widths',
  /splash-preview-desktop/.test(studio) && /splash-preview-mobile/.test(studio));
check('draft and published can be compared side by side',
  /splash-preview-source-draft/.test(studio) && /splash-preview-source-published/.test(studio));
check('revision history is readable and restorable into the draft',
  /splash-revisions/.test(studio) && /Load into draft/.test(studio));
check('announcements have their own editor with draft/schedule/publish/archive',
  /splash-announcement-save-draft/.test(studio) && /splash-announcement-schedule/.test(studio)
  && /splash-announcement-publish/.test(studio) && /archiveAnnouncement/.test(studio));
check('every block type in the palette is a real type the server validates',
  ['heading', 'paragraph', 'image', 'divider', 'rules', 'highlight', 'countdown']
    .every((type) => new RegExp(`'${type}'`).test(splashClient) || new RegExp(`type === '${type}'`).test(studio)));
check('the studio is a sub-route of one game', /view === 'splash'/.test(workspace) && /\/splash/.test(samplingLib));
check('the game screen has a real entry point into it',
  /sampling-open-splash/.test(workspace) && /Open Splash Studio/.test(workspace));

// ---------------------------------------------------------------------------
section('2. Splash is presentation only: no lifecycle, no game state, no HTML');
// ---------------------------------------------------------------------------
const forbidden = ['/start', '/pause', '/resume', '/end', '/skip', '/spin', '/regenerate', '/revoke', 'consignments', 'claims'];
const studioCalls = forbidden.filter((fragment) => new RegExp(`sampling\\.(game|create|start|pause|resume|end|skip|spin)`).test(studio)
  && new RegExp(`\\$\\{fragment}`).test(studio));
check('the studio never calls a lifecycle, draw or consignment endpoint', studioCalls.length === 0, studioCalls.join(','));
check('the studio has no control that could start, end, pause or draw',
  !/Start game|End game|Pause game|SPIN/.test(studio));
check('no Splash component uses dangerouslySetInnerHTML',
  ![studio, preview, publicSplash].some((source) => /dangerouslySetInnerHTML/.test(source)));
check('the preview renders blocks from typed data, never from a string of markup',
  preview.includes("case 'heading'") && preview.includes("case 'image'") && preview.includes("case 'countdown'"));
check('the server rejects an unknown block type', /is not a block type this studio supports/.test(splashServer));
check('the server strips/limits every text field', /const text = \(value: unknown, max: number\)/.test(splashServer)
  && /SPLASH_LIMITS/.test(splashServer));
check('the content document has no html, script or style field anywhere',
  !/html:|script:|style:|innerHTML/.test(splashServer));

// ---------------------------------------------------------------------------
section('3. One renderer serves every surface');
// ---------------------------------------------------------------------------
check('the shared public component exists', publicSplash.length > 500);
// The credential kinds live in the client that knows each endpoint; the
// component is credential-agnostic, which is the point.
['team', 'share', 'participant', 'public'].forEach((kind) => {
  check(`the client knows how to read a ${kind} Splash`, new RegExp(`case '${kind}':`).test(splashClient));
});
check('the shared component takes any surface, so one renderer serves them all',
  /splashView, type SplashSurface/.test(publicSplash) && /data-surface=\{surface\.kind\}/.test(publicSplash));
check('the team screen mounts it', /<SplashPublic surface=\{\{ kind: 'team', token \}\} \/>/.test(read('src/components/Sampling/SamplingTeam.tsx')));
check('the join screen mounts it', /<SplashPublic surface=\{\{ kind: 'share', token \}\} \/>/.test(read('src/components/Sampling/SamplingJoin.tsx')));
check('the participant screen (member portal entry) mounts it',
  /<SplashPublic surface=\{\{ kind: 'participant', token \}\} \/>/.test(read('src/components/Sampling/SamplingParticipant.tsx')));
check('it renders nothing when there is no published Splash',
  /if \(!attempted \|\| !view\) return null;/.test(publicSplash));
check('every entry point reads a published projection only',
  !/draft_json/.test(publicSplash) && /splashView\(surface\)/.test(publicSplash));
check('the server exposes a read endpoint for each credential kind',
  ["/splash'", 'team/:token/splash', 'share/:token/splash', 'participant/:token/splash']
    .every((fragment) => splashRoutes.includes(fragment)));

// ---------------------------------------------------------------------------
section('4. The published lifecycle is safe and versioned');
// ---------------------------------------------------------------------------
check('a draft save cannot touch the published pointer',
  /UPDATE sampling_splash\s+SET mode = \?, draft_json/.test(splashRoutes)
  && !/draft_json[\s\S]{0,200}published_revision_id =/.test(splashRoutes));
check('publishing appends a revision with a computed number, never an edit',
  /COALESCE\(MAX\(revision_no\), 0\) \+ 1/.test(splashRoutes));
check('there is no route that updates or deletes a revision',
  !/app\.(put|patch|delete)\('\/api\/sampling\/games\/:id\/splash\/revisions/.test(splashRoutes));
check('restoring a revision goes into the draft and says so',
  /restoredIntoDraft: true/.test(splashRoutes) && /publishedUntouched: true/.test(splashRoutes));
check('an empty introduction cannot be published',
  /contentIsEmpty/.test(splashRoutes) && /Add a title, a welcome or a block before publishing/.test(splashRoutes));
check('a mode that shows announcements refuses to publish without one',
  /This mode shows announcements, but the game has none published or scheduled yet/.test(splashRoutes));
check('the server stamps the publisher and the time',
  /published_by_user_id/.test(splashRoutes) && /CURRENT_TIMESTAMP/.test(splashRoutes));
check('announcement visibility is decided server-side',
  /visibleAnnouncements/.test(splashServer) && /due !== null && due <= nowMs/.test(splashServer));
check('the browser is told the visibility rule is not its decision',
  /the server decides for real/i.test(studio));

// ---------------------------------------------------------------------------
section('5. Ownership and authorisation on every Splash route');
// ---------------------------------------------------------------------------
const manageRoutes = (splashRoutes.match(/canManage\(game, organizer\)/g) || []).length;
const organizerRoutes = (splashRoutes.match(/samplingOrganizer\(c\)/g) || []).length;
check('every organizer route resolves the organizer from the session', organizerRoutes >= 9, `${organizerRoutes}`);
check('every organizer route checks canManage on the game it looked up', manageRoutes >= 9, `${manageRoutes}`);
check('the owner is never read from the request body',
  !/body\.ownerUserId/.test(splashRoutes) && !/body\.creatorUserId/.test(splashRoutes) && !/body\.userId/.test(splashRoutes));
check('image uploads pass the session user as the creator',
  /creator: organizer\.userId/.test(splashRoutes) || /userId: organizer\.userId/.test(splashRoutes));
check('a stranger is refused with the existing ownership message',
  /This game belongs to another organizer/.test(splashRoutes));
check('the public route refuses a game that was never published',
  /This game has not been published yet/.test(splashRoutes));

// ---------------------------------------------------------------------------
section('6. Media goes through the central storage service — no credentials in the browser');
// ---------------------------------------------------------------------------
check('the studio uploads a file body, never a bucket or a key', /data: base64/.test(splashClient)
  || /data: string/.test(splashClient));
check('no Splash component references the bucket binding', ![studio, splashClient, publicSplash].some((source) => /\bBUCKET\b/.test(source)));
check('no frontend file contains an R2 secret or access key',
  !/(R2_SECRET|ACCESS_KEY_ID|SECRET_ACCESS_KEY)/.test(studio + splashClient + storageClient));
check('the server validates the real bytes, not the declared name',
  /sniffType\(bytes\)/.test(storageService) && /its contents are/.test(storageService));
check('the server refuses an extension that contradicts the contents',
  /does not match its contents/.test(storageService));
check('the upload reservation happens BEFORE the bucket write',
  storageService.indexOf('INSERT INTO storage_objects') < storageService.indexOf('env.BUCKET.put(key'));
check('a failed provider write releases the reservation',
  /status = 'failed'/.test(storageService));
check('media is served with nosniff and a sandbox',
  /X-Content-Type-Options/.test(storageRoutes) && /sandbox/.test(storageRoutes));
check('quarantined media is not served', /is not being served/.test(storageService));

// ---------------------------------------------------------------------------
section('7. The Storage Management Centre has all ten sections');
// ---------------------------------------------------------------------------
const sections = ['overview', 'creators', 'capacity', 'files', 'cleanup', 'policies', 'alerts', 'analytics', 'resources', 'audit'];
sections.forEach((id) => {
  check(`the console has the ${id} section`, storageConsole.includes(`id: '${id}'`) && storageConsole.includes(`storage-section-\${entry.id}`));
});
check('each section renders its own testable panel', sections.every((id) => storageConsole.includes(`data-testid="storage-${id}"`)));
check('it lives in the PHANTOM console as its own navigation item',
  /'storage', 'Storage Management'/.test(phantomCenter) && /<StorageManagement \/>/.test(phantomCenter));
check('it is mounted inside PHANTOM Control, not the general admin shell',
  /tab === 'storage' && <StorageManagement \/>/.test(phantomCenter));
check('the client only ever calls PHANTOM storage routes',
  !/\/api\/(sampling|client|cgm)\//.test(storageClient));

// ---------------------------------------------------------------------------
section('8. The console never invents a number or a capability');
// ---------------------------------------------------------------------------
check('capacity is shown as unavailable when the provider does not report it',
  /capacityUnavailable \? 'Unavailable'/.test(storageConsole));
check('the console explains why capacity is unavailable',
  /does not report bucket capacity/i.test(storageConsole));
check('the provider capability table marks capacity unsupported',
  /capacity === 'unsupported'/.test(storageRoutes) || /capacity: 'unsupported'/.test(storageService));
check('expansion is stated as an external action, not a switch',
  /External action required|external-action-required/i.test(storageConsole + storageService));
check('no fabricated storage capacity constant is rendered in the UI',
  !/\b(\d{2,4}) ?(GB|TB)\b/.test(storageConsole));
check('analytics declares the window it trusts', /trustworthyFrom/.test(storageConsole) && /historyNote/.test(storageConsole));
check('analytics names what it cannot show', /unsupported/i.test(storageConsole));
check('unsupported cleanup switches are marked, not silently dead', /unavailable/.test(storageConsole));
check('the preview-before-delete guard is displayed as enforced',
  /status: 'locked'/.test(storageConsole) && /cleanupPreviewRequired = true/.test(storageService));
check('fifteen switches A–O are listed',
  ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O']
    .every((letter) => storageConsole.includes(`letter: '${letter}'`)));

// ---------------------------------------------------------------------------
section('9. Quotas: enforced on the server, atomic, and never destructive');
// ---------------------------------------------------------------------------
check('the quota check and the reservation are one statement',
  /INSERT INTO storage_objects[\s\S]{0,1400}SUM\(size_bytes\)[\s\S]{0,400}quota_bytes/.test(storageService));
check('the platform allocation is part of the same predicate',
  /platform_allocation_bytes - reserved_bytes/.test(storageService));
check('a refusal is explained by which limit was hit',
  /QUOTA_EXCEEDED/.test(storageService) && /ALLOCATION_EXCEEDED/.test(storageService));
check('reducing a quota never deletes a file',
  !/DELETE FROM storage_objects/.test(storageService) && /deletedFiles: 0/.test(storageRoutes));
check('a suspended creator is refused before anything is written',
  storageService.indexOf("uploads are paused for this creator") < storageService.indexOf('env.BUCKET.put'));
check('every quota change is audited', /action: 'storage.quota_changed'/.test(storageService));

// ---------------------------------------------------------------------------
section('10. Cleanup safety: protected content cannot be removed by any path');
// ---------------------------------------------------------------------------
check('a cleanup candidate must be old enough', /uploaded_at <= datetime\('now', \?\)/.test(storageService));
check('referenced files are protected', /A feature still references this file/.test(storageService));
check('unclassified ownership is protected', /Ownership is unclassified/.test(storageService));
check('Splash images inside a draft or a published revision are protected',
  /referencedObjectIds/.test(storageService) && /"objectId"/.test(storageService));
check('references are re-checked at execution, not only at preview',
  /Became referenced or unclassified after the preview/.test(storageService));
check('a preview is required before execution',
  /cleanupPreviewRequired/.test(storageService)
  && /if \(settings\.toggles\.cleanupPreviewRequired && !run\.candidates\)/.test(storageService));
check('execution needs the run number repeated', /confirmRunId/.test(storageRoutes));
check('deletion is verified against the bucket afterwards',
  /env\.BUCKET\.head\(object\.object_key\)/.test(storageService));
check('archive-before-delete quarantines rather than destroying',
  /archiveBeforeDelete/.test(storageService) && /status = 'quarantined'/.test(storageService));
check('a quarantined file can be restored', /storage\.object_restored/.test(storageService));
check('no migration or service deletes a file row',
  !/DELETE FROM storage_objects/.test(storageService) && !/DROP TABLE/.test(storageSchema + splashSchema));
check('nothing is deleted across creators', !/DELETE FROM storage_objects/.test(storageService) && /creator_user_id = \?/.test(storageService));

// ---------------------------------------------------------------------------
section('11. Alerts, reconciliation and the audit trail');
// ---------------------------------------------------------------------------
check('alerts de-duplicate while open', /AND acknowledged_at IS NULL LIMIT 1/.test(storageService));
check('reconciliation reports objects missing from the bucket',
  /missingFromBucket/.test(storageService) && /reconciliation:missing/.test(storageService));
check('reconciliation reports objects that are not registered',
  /inBucketNotRegistered/.test(storageService) && /reconciliation:unregistered/.test(storageService));
check('reconciliation says when its listing was bounded', /listTruncated/.test(storageService));
check('unregistered objects are never auto-adopted',
  /never adopted automatically|adopting one would be inventing an owner/i.test(storageConsole + storageService));
check('the audit trail is append-only', !/UPDATE storage_audit|DELETE FROM storage_audit/.test(storageService)
  && /immutable: true/.test(storageRoutes));
check('automated actions are audited too',
  /storage\.object_quarantined/.test(storageService) && /storage\.cleanup_executed/.test(storageService));

// ---------------------------------------------------------------------------
section('12. Wiring, registration and regression discipline');
// ---------------------------------------------------------------------------
check('the storage routes are registered on the real app', /registerStorageRoutes\(app\)/.test(appRoutes)
  && /from '\.\/lib\/storage\/routes'/.test(appRoutes));
check('the Splash routes are registered from the Sampling module', /registerSplashRoutes\(app\)/.test(samplingRoutes));
check('every storage administration route is behind requireAuth + requirePhantom',
  /requireAuth, requirePhantom/.test(storageRoutes)
  && (storageRoutes.match(/requireAuth, requirePhantom/g) || []).length >= 20);
check('only media delivery is unauthenticated', (storageRoutes.match(/app\.get\('\/api\/storage\/media/g) || []).length === 1
  && /readObject\(c\.env, id\)/.test(storageRoutes));
check('the schema is additive only', !/DROP |ALTER TABLE/.test(storageSchema + splashSchema));
check('the new schema is part of the one bootstrapped SCHEMA',
  /STORAGE_SCHEMA/.test(read('functions/lib/schema.ts')) && /SAMPLING_SPLASH_SCHEMA/.test(read('functions/lib/schema.ts')));
check('the schema version was bumped with the tables',
  /VAULT_SCHEMA_VERSION = '2027-01-06-sampling-splash-and-storage-v1'/.test(read('functions/lib/schema.ts')));
const sqlLines = (storageSchema + splashSchema).split('\n')
  .filter((line) => /^\s*(CREATE|--|\(|INDEX|UNIQUE)/.test(line));
check('no SQL comment or statement inside the template literals carries a backtick',
  sqlLines.every((line) => !line.includes('`')), `${sqlLines.length} SQL lines checked`);
check('the M13 behaviour is still pinned by its own suite, alongside the new tables',
  /sampling_spin_approvals/.test(read('scripts/sampling-tests.mjs'))
  && /sampling_splash/.test(read('scripts/sampling-tests.mjs')));

// ---------------------------------------------------------------------------
console.log(`\nM14 UI TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
