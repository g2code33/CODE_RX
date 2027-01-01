/**
 * CODE Rx — Class & Group Management UI test suite (spec §41, markup level).
 *
 * The sandbox has no browser, so these tests read the real component sources
 * the way the client-portal UI suite does: every navigation entry, role gate,
 * student flow and PHANTOM control must be present in the shipped code, and
 * the patterns that are forbidden everywhere else in this app (browser chrome
 * dialogs, leaking sessions across namespaces, fabricating offline results)
 * must be absent.
 *
 * Usage: node scripts/cgm-ui-tests.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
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

const workspace = src('src/components/ClassGroups/ClassGroupsWorkspace.tsx');
const studentPortal = src('src/components/ClassGroups/StudentPortal.tsx');
const leaderConsole = src('src/components/ClassGroups/LeaderConsole.tsx');
const notifyLib = src('src/lib/cgmNotify.ts');
const outboxLib = src('src/lib/cgmOutbox.ts');
const errorBoundary = src('src/components/ErrorBoundary.tsx');
const pwaCards = src('src/components/ClassGroups/PwaCards.tsx');
const offlineBanner = src('src/components/ClassGroups/OfflineBanner.tsx');
const pushLib = src('functions/lib/cgm/push.ts');
const manifestSrc = src('public/manifest.webmanifest');
const pkg = src('package.json');
const reportsPanel = src('src/components/ClassGroups/ReportsArea.tsx');
const collectionsPanel = src('src/components/ClassGroups/CollectionsArea.tsx');
const approvedCollections = src('src/components/ClassGroups/ApprovedCollectionsInClasses.tsx');
const collectionRoutes = src('functions/lib/cgm/routes-collections.ts');
const collectionEngine = src('functions/lib/cgm/collections.ts');
const serviceWorker = src('public/sw.js');
const leaderRoutesSrc = src('functions/lib/cgm/routes-leader.ts');
const leaderCoreSrc = src('functions/lib/cgm/leader.ts');
const cgmCoreSrc = src('functions/lib/cgm/core.ts');
const phantom = src('src/components/ClassGroups/PhantomClasses.tsx');
const client = src('src/lib/cgm.ts');
const app = src('src/App.tsx');
const navbar = src('src/components/Navbar.tsx');
const phantomCenter = src('src/components/PhantomControlCenter.tsx');
const organizerRoutesSrc = src('functions/lib/cgm/routes-organizer.ts');
const activityRoutesSrc = src('functions/lib/cgm/routes-activities.ts');
const css = src('src/index.css');

// ===========================================================================
section('1. The dedicated navigation entry exists exactly once');
check('the navbar carries the dedicated Class & Groups door to #class-groups',
  /href="#class-groups"/.test(navbar) && /Classes &amp; Groups|Classes & Groups/.test(navbar));
const classGroupsEntry = src('src/components/ClassGroupsEntry.tsx');
check('the Class & Groups door is a compact icon button beside the client access door (no header text pills)',
  /href="#class-groups"/.test(classGroupsEntry) && /CGP\.jpg/.test(classGroupsEntry)
  && /<ClassGroupsEntry variant="icon" \/>/.test(navbar) && /<ClientPortalEntry variant="icon" \/>/.test(navbar)
  && !/variant="chip"/.test(navbar)
  && navbar.indexOf('<ClassGroupsEntry') < navbar.indexOf('<ClientPortalEntry'));
check('the door appears in the header and keeps its labelled row in the mobile dropdown',
  (navbar.match(/href="#class-groups"/g) || []).length === 1
  && /Classes &amp; Groups/.test(navbar));
check('the door is titled with the full module name',
  /title="CODE Rx — Class & Group Management"/.test(navbar));
check('classless sidebar areas open real guidance panes, never a frozen create card',
  /NoClassPane/.test(workspace) && /area !== 'overview' && area !== 'classes'/.test(workspace)
  && /arrive per class/.test(workspace) && /Templates store an activity/.test(workspace)
  && /area === 'overview' && \(\n?\s*<NoClassView/.test(workspace));

section('2. Hash routing in App.tsx');
check('#class-groups opens the workspace for members',
  /classGroupsView === 'workspace' && user/.test(app) && /<ClassGroupsWorkspace/.test(app));
check('#class-groups/student opens the student portal',
  /hash.startsWith\('#class-groups\/student'\)/.test(app));
check('#class-groups/phantom opens the PHANTOM oversight area only for PHANTOM',
  /hash.startsWith\('#class-groups\/phantom'\)/.test(app) && /current\?\.isPhantom \|\| current\?\.role === 'phantom'/.test(app));
check('#class-invite/<code> lands in the student portal with the code',
  /hash.startsWith\('#class-invite\/'\)/.test(app) && /decodeURIComponent\(hash.replace\('#class-invite\/', ''\)/.test(app));
check('visitors without a member session get the student portal, not the organizer workspace',
  /setClassGroupsView\(userRef\.current \? 'workspace' : 'student'\)/.test(app));
check('the workspaces render standalone, outside the member shell',
  app.indexOf("classGroupsView === 'student'") < app.indexOf('if (isClientPortalView)'));

section('3. The 18 role-gated organizer areas');
for (const area of ['Overview', 'My Classes', 'Students', 'Class Invitations', 'Grouping Activities', 'Groups',
  'Elections', 'Leadership', 'Attendance', 'Calendar', 'Announcements', 'Notifications', 'Reports',
  'Templates', 'Approvals', 'Permissions', 'Archives', 'Settings']) {
  check(`nav area “${area}” is declared`, workspace.includes(`'${area}'`));
}
check('areas are permission-gated, not hidden by CSS alone',
  /can\('view_roster'\)/.test(workspace) && /can\('manage_invitations'\)/.test(workspace)
  && /can\('manage_elections'\)/.test(workspace) && /can\('manage_class_settings'\)/.test(workspace));
check('PHANTOM and primary organizers see everything; assistants only their grants',
  /activeClass.role === 'phantom'/.test(workspace) && /activeClass.role === 'primary'/.test(workspace));

section('3b. Shared Collections lives inside the organizer workspace');
check('Collections is a hash-addressable workspace area beside My Classes, not a separate app',
  /'collections', 'Collections', FolderOpen/.test(workspace)
  && /area === 'collections' && canManageAnyCollection && <CollectionsArea initialCollectionId=/.test(workspace)
  && /CollectionsArea/.test(workspace) && !/window\.location\.hash = '#collections'/.test(collectionsPanel));
check('collection navigation is shown only when PHANTOM or a source-class manager has collection authority',
  /canManageAnyCollection/.test(workspace) && /manage_collections/.test(workspace)
  && /if \(key === 'collections'\) return canManageAnyCollection/.test(workspace));
check('the collection screen offers separate Class Collections and Group Collections creation paths',
  /Create Class Collection/.test(collectionsPanel) && /Create Group Collection/.test(collectionsPanel)
  && /Class Collection/.test(collectionsPanel) && /Group Collection/.test(collectionsPanel));
check('creation previews source student counts and a server-deduplicated combined total before confirmation',
  /previewCollectionSources/.test(collectionsPanel) && /Unique students across chosen sources/.test(collectionsPanel)
  && /Review selection/.test(collectionsPanel) && /Confirm and create/.test(collectionsPanel));
check('class and group selectors identify their original class/activity and active-student count',
  /Original \{detailKind === 'classes' \? 'class' : 'group'\}/.test(collectionsPanel)
  && /activityName/.test(collectionsPanel) && /classCode/.test(collectionsPanel)
  && /active students/.test(collectionsPanel));
check('collection detail supports rename, description, add/remove sources, source breakdown and distinct count',
  /updateCollection/.test(collectionsPanel) && /addCollectionSource/.test(collectionsPanel)
  && /removeCollectionSource/.test(collectionsPanel) && /sourceBreakdown/.test(collectionsPanel)
  && /studentCount/.test(collectionsPanel));
check('archive and restore use an accessible in-app confirmation dialog and preserve original source records',
  /role="dialog" aria-modal="true"/.test(collectionsPanel)
  && /Archive this collection\?/.test(collectionsPanel) && /Restore this collection\?/.test(collectionsPanel)
  && /original CGM records remain untouched/i.test(collectionsPanel));
check('empty, loading, retry/error, and responsive mobile states are present',
  /collections-empty/.test(collectionsPanel) && /collections-loading/.test(collectionsPanel)
  && /role="alert"/.test(collectionsPanel) && /Retry/.test(collectionsPanel)
  && /grid-cols-2/.test(collectionsPanel) && /lg:grid-cols/.test(collectionsPanel)
  && /sm:flex-row/.test(collectionsPanel) && /flex-col-reverse/.test(collectionsPanel));
check('organizer Collections remains focused on aggregate organizer management, while student access is implemented in the existing portal',
  !/cgmStudent|StudentPortal/.test(collectionsPanel)
  && /studentCount/.test(collectionsPanel) && !/\.map\(\(student\)/.test(collectionsPanel)
  && /StudentCollectionsView/.test(studentPortal));
check('the collection API client exposes list, eligible source options, preview and lifecycle mutations',
  /collections: \(/.test(client) && /collectionSources:/.test(client)
  && /previewCollectionSources:/.test(client) && /createCollection:/.test(client)
  && /archiveCollection:/.test(client) && /restoreCollection:/.test(client));
check('the source-options and preview endpoints reauthorize at the backend and return source counts',
  /api\/cgm\/collections\/sources/.test(collectionRoutes)
  && /api\/cgm\/collections\/preview/.test(collectionRoutes)
  && /assertCollectionAuthority/.test(collectionEngine)
  && /studentCount: Number\(source\.student_count/.test(collectionEngine));
check('PHANTOM-approved collections appear as shared-workspace cards in My Classes with their live name and student count',
  /ApprovedCollectionsInClasses/.test(workspace) && /cgm\.collections\(\)/.test(approvedCollections)
  && /row\.status === 'active'/.test(approvedCollections) && /collections\.map/.test(approvedCollections)
  && /PHANTOM approved/.test(approvedCollections) && /collection\.name/.test(approvedCollections)
  && /collection\.studentCount/.test(approvedCollections));
check('opening an approved collection card opens its existing Collections detail and shared operations',
  /onOpen\(Number\(collection\.id\)\)/.test(approvedCollections)
  && /setOpenSharedCollectionId\(id\)/.test(workspace)
  && /initialCollectionId=\{openSharedCollectionId\}/.test(workspace)
  && /loadDetail\(Number\(initialCollectionId\)\)/.test(collectionsPanel)
  && /collection-operations-heading/.test(collectionsPanel));
check('collection name, description and source edits stay in the canonical collection record and require review before reactivation',
  /updateCollection\(Number\(detail\.id\), \{ name: nameDraft, description: descriptionDraft \}\)/.test(collectionsPanel)
  && /Changes to an approved collection return it to draft/.test(collectionsPanel)
  && /its approved name, description and live student count are reflected on the My Classes cards/i.test(collectionsPanel)
  && /linked to the original spaces—not a duplicate class/.test(collectionsPanel));

section('4. Student portal');
check('registration asks for class code, index number and shared entry password',
  /classCode/.test(studentPortal) && /indexNumber/.test(studentPortal) && /entryPassword/.test(studentPortal));
check('the entry password is labelled as never being the login',
  /only for registration/.test(studentPortal));
check('sign-in always requires the permanent passkey next to one identifier',
  /identifierType/.test(studentPortal) && /passkey/i.test(studentPortal));
check('the passkey placeholder teaches the rx30 shape', /rx30a/.test(studentPortal));
check('students see approvals pending without organizer controls',
  /Awaiting review/.test(studentPortal) && !/PHANTOM/.test(studentPortal.split('AuthScreen')[1] || ''));
check('the student portal covers classes, groups, elections, attendance, calendar, notifications, profile and history',
  ['My Classes', 'My Groups', 'My Elections', 'My Attendance', 'My Calendar', 'Notifications', 'My Profile', 'Activity History']
    .every((label) => studentPortal.includes(label)));
check('profile changes go through the approval workflow with a reason',
  /requestProfileChange/.test(studentPortal) && /reason/i.test(studentPortal));
check('the Request-a-group-change card carries a SMALL idea icon that reveals the expectation note and folds back on any click',
  /cgm-group-change-tip-toggle/.test(studentPortal) && /data-testid="cgm-group-change-tip"/.test(studentPortal)
  && studentPortal.includes('kindly accept your group and work in harmony')
  && studentPortal.includes("onClick={() => setOpen(true)}")
  && studentPortal.includes("onClick={() => setOpen(false)}")
  && /!open && \(/.test(studentPortal));
check('the student group page shows the group topic + agenda BEFORE Request a group change',
  /cgm-student-topic-block/.test(studentPortal) && /cgm-topic-agenda-lines/.test(studentPortal)
  && studentPortal.indexOf('cgm-student-topic-block') < studentPortal.indexOf('Request a group change')
  && /myGroup\.topic/.test(studentPortal) && /myGroup\.agenda/.test(studentPortal));
check('the topic + agenda come BEFORE the “My group” card, with no idea button anywhere',
  studentPortal.indexOf('data-testid="cgm-student-topic-block"') < studentPortal.indexOf('data-testid="cgm-student-my-group"')
  && !/cgm-topic-agenda-idea/.test(studentPortal)
  && !/TopicAgendaIdea/.test(studentPortal)
  && !/aria-expanded=\{open\}/.test(studentPortal.split('const GroupChangeTip')[1] || ''));
check('the CGP logo replaces the icon everywhere: navbar door, organizer topbar, student header',
  /CGP\.jpg/.test(classGroupsEntry) && !/Users className/.test(classGroupsEntry)
  && (workspace.match(/CGP\.jpg/g) || []).length >= 1
  && (studentPortal.match(/CGP\.jpg/g) || []).length >= 1
  && !/bg-emerald-600 text-white"><GraduationCap className="h-5 w-5"/.test(workspace)
  && !/bg-emerald-600 text-white"><GraduationCap className="h-5 w-5"/.test(studentPortal));
check('zooming is prevented inside Class & Group: viewport guard hook + touch-action pan-y',
  /useCgmNoZoom/.test(workspace) && /useCgmNoZoom/.test(studentPortal)
  && /user-scalable=no/.test(src('src/components/ClassGroups/noZoom.ts'))
  && /touch-action: pan-y/.test(src('src/index.css')));
check('student class doors are unique navigation cards (stable accent + monogram + Open affordance) and the welcome board has a Continue-to-groups CTA',
  /ClassNavCard/.test(studentPortal) && /accentForClass/.test(studentPortal) && /monogramOf/.test(studentPortal)
  && /cgm-continue-groups/.test(studentPortal) && /Continue to choose group/.test(studentPortal)
  && /onOpenGroups/.test(studentPortal));
check('the passkey card is request-based: current passkey to ask, organizer approves, Generate is system-issued',
  /cgm-student-passkey-card/.test(studentPortal) && /requestPasskeyChange/.test(studentPortal)
  && /generatePasskey/.test(studentPortal) && /cgm-passkey-generate/.test(studentPortal)
  && /never type your own new passkey|never type your own new passkey/i.test(studentPortal)
  && !/newPasskey \(rx30…\)/.test(studentPortal));
check('the organizer sees passkey change requests with approve-and-notify / decline',
  /cgm-passkey-requests/.test(workspace) && /decidePasskeyRequest/.test(workspace)
  && /Approve &amp; notify/.test(workspace) && /Passkey change requests/.test(workspace));
check('invitation join flow exists for signed-in students', /joinClass/.test(studentPortal) && /claimInvitation/.test(studentPortal));

section('5. Frontend API client namespaces');
check('organizers and PHANTOM call through the member bearer client',
  /Authorization.*Bearer/.test(client) && /memberCall/.test(client));
check('students use their own session header, never the member token',
  client.includes("X-Code-Rx-Student-Session") && /studentCall/.test(client));
check('the student session is remembered in localStorage (an old sessionStorage copy is migrated) and clears on 401',
  /localStorage\.setItem\(STUDENT_SESSION_KEY/.test(client)
  && /parse\(sessionStorage\.getItem\(STUDENT_SESSION_KEY\)\)/.test(client)
  && /status === 401\) studentSession\.clear\(\)/.test(client));
check('roster import posts multipart form data', /FormData/.test(client));
check('report downloads exist for the nine report kinds',
  ['roster', 'assignments', 'movements', 'leadership', 'elections', 'turnout', 'attendance', 'pending', 'organizer-actions']
    .every((kind) => reportsPanel.includes(`'${kind}'`)) && /downloadReport/.test(client));
check('the client exposes the PHANTOM oversight namespace',
  /phantomOverview/.test(client) && /phantomDecideApplication|phantomOrganizerAction/.test(client)
  && /phantomGrantDelegation/.test(client) && /phantomDecideSensitiveChange/.test(client));

section('6. Organizer workspace behaviours');
check('roster import supports the three formats and duplicate policies',
  /\.xlsx/.test(workspace) && /\.csv/.test(workspace) && /\.json/.test(workspace)
  && /'skip'|value="skip"/.test(workspace) && /value="update"/.test(workspace) && /value="flag"/.test(workspace));
check('the import flow validates before it imports: the file is inspected on choose and rows can be re-checked',
  /previewRosterFile/.test(workspace) && /Check rows for problems/.test(workspace) && /Import \$\{info\?\.totalRows/.test(workspace));
check('invitations keep their link: copy, share and re-render the QR any time',
  /copy or share it any time/.test(workspace) && /QrBlock/.test(workspace) && /Copy link/.test(workspace)
  && /Show QR/.test(workspace) && /Download image \(PNG\)/.test(workspace));
check('general and individual invitations are distinct flows',
  /'general'/.test(workspace) && /'individual'/.test(workspace) && /rosterEntryId/.test(workspace));
check('disable, revoke and regenerate are all reachable',
  /invitationAction\(/.test(workspace) && /'disable'/.test(workspace) && /'revoke'/.test(workspace) && /'regenerate'/.test(workspace));
check('the login-format change follows propose → notify → activate',
  /proposeLoginFormat/.test(workspace) && /activateLoginFormat/.test(workspace) && /Propose change/.test(workspace));
check('the entry password is rotated, never edited in place', /rotateEntryPassword|entry-password/.test(workspace));
check('assignment methods A, B and C are all configurable',
  /value="automatic"/.test(workspace) && /value="self"/.test(workspace) && /value="hybrid"/.test(workspace));
check('gender rules are balanced / separate / none — never inferred',
  /value="balanced"/.test(workspace) && /value="separate"/.test(workspace) && /value="none"/.test(workspace));
check('overflow behaviour is an explicit choice', /value="waitlist"/.test(workspace) && /value="organizer"/.test(workspace) && /value="block"/.test(workspace));
check('the election anonymity is a configured choice at creation, not an afterthought',
  /value="anonymous"/.test(workspace) && /value="public"/.test(workspace)
  && /createElection/.test(client) && /anonymity === 'anonymous'/.test(studentPortal));
check('tie-breaks are chosen up front', /value="runoff"/.test(workspace) && /value="appointment"/.test(workspace) && /value="random"/.test(workspace)
  && /resolveTie/.test(client) && /tie_break_method|tieBreak:/.test(workspace));
check('attendance statuses are exactly present/late/absent/excused',
  /\['present', 'late', 'absent', 'excused'\]/.test(workspace));
check('issued passkeys are shown once with a warning',
  /shown once/.test(workspace) && /passkey/i.test(workspace));
check('approvals cover registrations, memberships and profile changes',
  /approveRegistration/.test(workspace) && /reviewMembership/.test(workspace) && /reviewProfileChange/.test(workspace));
check('team permissions are granular, not a single toggle',
  /view_sensitive_profiles/.test(workspace) && /approve_registrations/.test(workspace) && /manage_whatsapp/.test(workspace));
check('reports are downloads, not on-page fabrication', /downloadReport/.test(reportsPanel));
check('activity templates copy configuration only',
  /Templates \(configuration only/.test(workspace) || /never students, votes or attendance/.test(workspace));
check('succession is triggered by ending an appointment, with history kept',
  /endLeadership/.test(workspace) && /End/.test(workspace));
check('the workspace never fabricates offline successes',
  !/offline.*(saved|approved|success)/i.test(workspace));

section('7. PHANTOM oversight');
check('the PHANTOM area covers applications, classes, sensitive changes, delegation, disputes, organizer activity and audit',
  ['Overview', 'Organizer applications', 'Class approvals', 'Sensitive changes', 'Registration delegation', 'Disputes', 'Organizer activity', 'Audit trail']
    .every((label) => phantom.includes(label)));
check('suspend, reinstate and revoke are available for organizers',
  /'suspend'/.test(phantom) && /'reinstate'/.test(phantom) && /'revoke'/.test(phantom));
check('class approvals offer approve, correction and reject',
  /'approve'/.test(phantom) && /'correction'/.test(phantom) && /'reject'/.test(phantom));
check('PHANTOM has a dedicated collection approval queue wired to the pending-list and review APIs',
  /\['collections', 'Collection approvals'\]/.test(phantom)
  && /collections: \(\) => cgm\.phantomCollections\(\)/.test(phantom)
  && /Collection approvals/.test(phantom) && /Linked original sources/.test(phantom)
  && /cgm\.phantomCollectionAction\(Number\(row\.id\), 'approve'\)/.test(phantom)
  && /cgm\.phantomCollectionAction\(Number\(row\.id\), 'reject'/.test(phantom)
  && /phantomCollections: \(status = 'pending'\)/.test(client)
  && /\/api\/cgm\/phantom\/collections\/:id\/review/.test(collectionRoutes));
check('the module flag can be toggled with data preserved',
  /phantomModule\(/.test(phantom) && /data is preserved/.test(phantom));
check('delegation grants an optional batch cap and revokes immediately',
  /maxBatch/.test(phantom) && /phantomRevokeDelegation/.test(phantom));
check('the PHANTOM area embeds into the Control Center as its own tab',
  phantomCenter.includes("'classgroups'") && phantomCenter.includes('<PhantomClassGroups embedded'));
check('PHANTOM decisions carry a reason prompt, never silent actions',
  (phantom.match(/appDialog\.prompt/g) || []).length >= 6);

section('8. Forbidden patterns stay forbidden');
for (const [name, source] of [['ClassGroupsWorkspace', workspace], ['StudentPortal', studentPortal], ['PhantomClasses', phantom]]) {
  check(`${name} never uses browser chrome dialogs`,
    !/window\.prompt|window\.confirm|window\.alert/.test(source));
  check(`${name} never logs credentials or passkeys`, !/console\.log\([^)]*passkey/i.test(source));
}
check('the student session header never carries a member JWT',
  !/Authorization/.test(studentPortal));
check('raw passkeys are never persisted by the client', !/localStorage\.setItem\([^)]*passkey/i.test(client) && !/sessionStorage\.setItem\([^)]*passkey/i.test(client));

section('9. Shared chrome & styling');
check('the cgm shell, sidebar and topbar styles exist', /cgm-shell/.test(css) && /cgm-sidenav/.test(css) && /cgm-topbar/.test(css));
check('the sidebar collapses on small screens', /@media \(max-width: 860px\)/.test(css) && /cgm-sidenav--open/.test(css));
check('the cgm primary button keeps the emerald identity', /cgm-primary-button/.test(css) && /#059669/.test(css));
check('nav links expose aria-current for assistive tech',
  /aria-current=\{section === key \? 'page' : undefined\}/.test(studentPortal)
  && /aria-current=\{area === key \? 'page' : undefined\}/.test(workspace));

section('10. Backend routes the UI depends on actually exist');
const backendDir = 'functions/lib/cgm';
const backend = ['routes-student.ts', 'routes-organizer.ts', 'routes-activities.ts', 'core.ts', 'service.ts', 'parse.ts', 'schema.ts', 'assignment.ts']
  .filter((file) => existsSync(path.join(ROOT, backendDir, file)))
  .map((file) => src(`${backendDir}/${file}`)).join('\n');
for (const endpoint of [
  '/api/cgm/student/register', '/api/cgm/student/login', '/api/cgm/student/join',
  '/api/cgm/student/invitations/:code/claim', '/api/cgm/student/profile/change',
  '/api/cgm/student/passkey/request', '/api/cgm/student/passkey/generate',
  '/api/cgm/classes/:id/passkey-requests', '/api/cgm/classes/:id/passkey-requests/:requestId/approve',
  '/api/cgm/classes/:id/passkey-requests/:requestId/decline', '/api/cgm/classes', '/api/cgm/classes/:id/roster/import',
  '/api/cgm/classes/:id/invitations', '/api/cgm/classes/:id/registrations/:requestId/approve',
  '/api/cgm/activities/:id/generate', '/api/cgm/activities/:id/assign-remaining',
  '/api/cgm/activities/:id/lifecycle', '/api/cgm/groups/:id/elections', '/api/cgm/elections/:id/close',
  '/api/cgm/elections/:id/tiebreak', '/api/cgm/groups/:id/leaders',
  '/api/cgm/attendance-sessions/:id/records', '/api/cgm/attendance/records/:id/correct',
  '/api/cgm/classes/:id/announcements', '/api/cgm/announcements/:id/moderate',
  '/api/cgm/phantom/overview', '/api/cgm/phantom/organizer-applications', '/api/cgm/phantom/classes',
  '/api/cgm/phantom/sensitive-changes', '/api/cgm/phantom/delegations', '/api/cgm/phantom/disputes',
  '/api/cgm/phantom/organizer-activity', '/api/cgm/phantom/audit', '/api/cgm/phantom/module',
  '/api/cgm/organizer/apply', '/api/cgm/organizer/verify',
]) {
  check(`${endpoint} is registered server-side`, backend.includes(`'${endpoint}'`));
}
check('the worker mounts the class & group routes', src('functions/[[path]].ts').includes('registerClassGroupRoutes(app)'));

// ===========================================================================
section('11. Step-5 additions: attachments, reads, reminders, succession, windows, WhatsApp, offline guard, file reports');
const banner = src('src/components/ClassGroups/OfflineBanner.tsx');
const schemaCgm = src('functions/lib/cgm/schema.ts');
const schemaVault = src('functions/lib/schema.ts');
const pdfWriter = src('functions/lib/cgm/pdf.ts');

// Offline & connection state (spec §38)
check('the connection banner exists with online/offline states and a status role',
  /export const OfflineBanner/.test(banner) && /role="status"/.test(banner) && /offline/i.test(banner));
check('every module request carries an abort deadline — a dead network shows an error, never an eternal spinner',
  /cgmFetch/.test(client) && /AbortController/.test(client) && /CGM_TIMEOUT_MS = 20_000/.test(client)
  && /The server took too long to answer/.test(client)
  && !/await fetch\(`\$\{API_BASE\}\$\{endpoint\}`/.test(client));
check('every class & group shell renders the connection banner',
  /<OfflineBanner \/>/.test(workspace) && /<OfflineBanner \/>/.test(studentPortal) && /<OfflineBanner \/>/.test(phantom));
check('mutating calls are guarded against duplicate submissions (in-flight lock → 409)',
  /guardDuplicate/.test(client) && /'duplicate'/.test(client) && /409/.test(client));
check('a failed fetch raises a real offline error instead of faking a result',
  /CgmError\('We could not reach Code Rx Society[^']*', 0, 'offline'\)/.test(client));

// Announcement attachments + read tracking (spec §12)
check('the announcement composer accepts a file attachment', /setAttachment\]/.test(workspace) && /type="file"/.test(workspace));
check('organizers see who read an announcement ("Seen by" + reads endpoint client)',
  /Seen by/.test(workspace) && /announcementReads:/.test(client));
check('students download attachments straight from the announcement row (📎 link)',
  /attachment_url \|\| row\.attachmentUrl/.test(studentPortal) && /📎/.test(studentPortal));
check('the announcement rows carry the R2 attachment columns',
  /attachment_r2_key/.test(schemaVault) && /attachment_name/.test(schemaVault) && /attachment_size/.test(schemaVault));

// Deadline reminders (spec §31)
check('the activities area can send deadline reminders with a dedupe-aware result message',
  /remindActivity:/.test(client) && /already reminded for this deadline/.test(workspace) && /Remind\s*<\/button>/.test(workspace));
check('reminder notifications carry a dedupe key backed by a unique index',
  /dedupe_key/.test(schemaVault) && /idx_cgm_notifications_dedupe/.test(schemaCgm) && /UNIQUE INDEX/.test(schemaCgm));

// Succession & election windows (spec §11)
check('leadership offers the three succession paths (automatic, appointment, fresh election)',
  /planSuccession:/.test(client) && /method: 'election'/.test(workspace) && /Fresh election/.test(workspace) && /Automatic promotes the most senior assistant/.test(workspace));
check('the election form collects nomination and voting windows',
  /nominationOpenAt/.test(workspace) && /nominationCloseAt/.test(workspace) && /votingOpenAt/.test(workspace) && /votingCloseAt/.test(workspace));

// WhatsApp manager (spec §12)
check('organizers manage one WhatsApp link per group (set, replace, disable, revoke)',
  /canManageWhatsapp/.test(workspace) && /cgm\.setWhatsApp\(/.test(workspace) && /whatsappAction\(/.test(workspace) && /setWhatsApp:/.test(client) && /whatsappAction:/.test(client));
check('the WhatsApp link shows a QR and tracks clicks without claiming join-proof',
  /QrBlock/.test(workspace) && /click_count} member click\(s\)/.test(workspace) && /clicks are not proof of joining/.test(workspace));
check('the group cards carry NO WhatsApp editor — the group workspace owns it',
  !/Paste link…/.test(workspace) && !/qrByGroup/.test(workspace) && /data-testid="cgm-groups-board"/.test(workspace));

// Reports in three formats (spec §16)
check('reports download as CSV, Excel or PDF from one control',
  /downloadReport/.test(client) && /\['csv', 'xlsx', 'pdf'\]/.test(reportsPanel) && existsSync(path.join(ROOT, 'functions/lib/cgm/pdf.ts')));
check('the PDF writer produces a real PDF 1.4 header without dependencies',
  /%PDF-1\.4/.test(pdfWriter) && /buildReportPdf/.test(pdfWriter));
check('the xlsx export goes through the same ESM build the roster import uses',
  /xlsx\/xlsx\.mjs/.test(backend) && /bookType: 'xlsx'/.test(backend));

// Delegated approvals visibility (spec §30)
check('a delegated organizer sees the delegation banner and gains the approvals area',
  /delegatedClassIds/.test(workspace) && /PHANTOM delegated registration approvals/.test(workspace) && /delegated=\{delegated\}/.test(workspace));
check('the client exposes delegatedClassIds on the organizer status payload', /delegatedClassIds/.test(client));

// Student month-grid calendar (spec §31)
check('the student calendar renders a Monday-first month grid with navigation',
  /grid-cols-7/.test(studentPortal) && /Previous month/.test(studentPortal) && /Next month/.test(studentPortal));
check('calendar days are selectable buttons with an event count label',
  /aria-pressed=\{isSelected\}/.test(studentPortal) && /event\(s\)/.test(studentPortal));
check('the agenda list survives next to the month grid', /All upcoming/.test(studentPortal));

// Organizer email verification surfaced in the UI (spec §5)
check('the apply flow surfaces the email-verification result to the applicant', /emailSent|verification/i.test(workspace) || /emailSent/.test(client));

// Server-side endpoints behind the new UI
for (const endpoint of [
  '/api/cgm/announcements/:id/attachment', '/api/cgm/announcements/:id/reads',
  '/api/cgm/activities/:id/reminders', '/api/cgm/groups/:id/succession',
  '/api/cgm/groups/:id/whatsapp', '/api/cgm/groups/:id/whatsapp/:action',
  '/api/cgm/whatsapp/:linkId/click',
]) {
  check(`${endpoint} is registered server-side`, backend.includes(`'${endpoint}'`));
}

// ===========================================================================
section('12. Step-6 additions: preferences, contact privacy, own records, sample templates');
check('students read and save per-category notification preferences',
  /notificationPrefs:/.test(client) && /cgmStudent\.saveNotificationPrefs/.test(studentPortal) && /notification-prefs/.test(backend));
check('the preferences UI is a real switch with security categories pinned server-side',
  /role="switch"/.test(studentPortal) && /aria-checked=\{entry\.muted\}/.test(studentPortal) && /cannot be turned off/.test(studentPortal));
check('the client exposes the records export and the roster template download',
  /downloadMyRecords/.test(client) && /downloadRosterTemplate/.test(client) && /records\/export/.test(backend) && /roster\/template/.test(backend));
check('the student portal offers the own-records CSV download',
  /Download my records \(CSV\)/.test(studentPortal) && /records survive leaving a class/.test(studentPortal));
check('contact details appear on group-mates only when the server allowed them',
  /member\.phone \|\| member\.email/.test(studentPortal));
check('the import card offers sample roster templates in all three formats',
  /Sample template:/.test(workspace) && /downloadRosterTemplate\(format\)/.test(workspace));
check('notification preferences live in their own table with a unique per-category row',
  /cgm_notification_prefs/.test(schemaCgm) && /UNIQUE \(student_id, category\)/.test(schemaCgm));

// ===========================================================================
section('13. Step-7 additions: field-visibility floor, published-config freeze, activities report');
check('the privacy editor offers only fields the server will honour for classmates',
  /\['full_name', 'phone', 'email'\]\.map/.test(workspace) && !/\['full_name', 'index_number', 'university_id', 'phone', 'gender', 'email'\]\.map/.test(workspace));
check('the settings copy explains the credential floor and per-activity scoping',
  /half of a sign-in credential/.test(workspace) && /limited per activity to the group or the class/.test(workspace));
check('published activities refuse structural config changes server-side',
  /silently change/.test(backend) && /STRUCTURE_FIELDS/.test(backend) && /A published activity cannot change/.test(backend));
check('deadline extensions stay open while the structure is frozen',
  /selfDeadline/.test(backend) && !/STRUCTURE_FIELDS = \['method', 'groupCount', 'targetGroupSize', 'capacity', 'genderRule', 'overflow', 'selfDeadline'\]/.test(backend));
check('the reports list includes the activities overview',
  /\['activities', 'Activities overview'\]/.test(reportsPanel) && /Active leaders/.test(backend));
check('the class field-visibility gate runs in the student payload path',
  /sanitizeClassSettings/.test(src('functions/lib/cgm/routes-student.ts')) && /studentVisibleFields\.includes\('phone'\)/.test(src('functions/lib/cgm/routes-student.ts')));

// ===========================================================================
section('14. Step-8 hardening: atomic seat claims, vote ledger, move compensation');
const service = src('functions/lib/cgm/service.ts');
const studentRoutes = src('functions/lib/cgm/routes-student.ts');
check('assignment inserts re-check capacity and uniqueness inside one atomic statement',
  /insertAssignmentGuarded/.test(service) && /WHERE NOT EXISTS \(SELECT 1 FROM cgm_group_assignments/.test(service)
  && /< COALESCE\(\(SELECT capacity FROM cgm_groups/.test(service));
check('self-assignment, waitlist promotion and organizer placement all use the atomic guard',
  (studentRoutes.match(/insertAssignmentRespectingDesignations/g) || []).length >= 3
  && (backend.match(/insertAssignmentRespectingDesignations/g) || []).length >= 4
  && /insertAssignmentGuarded/.test(service));
check('a lost move restores the student\'s original seat instead of leaving them seatless',
  /restoreAssignment/.test(service) && /keeps their current group/.test(backend));
check('the vote ledger commits participation and ballot together with a clean 409 on double votes',
  /cgm_election_participation[\s\S]*cgm_election_ballots/.test(studentRoutes.match(/DB\.batch\(\[[\s\S]*?\]\);/)?.[0] || '')
  && /You have already voted in this election\.', 409/.test(studentRoutes));
check('the service worker keeps caching the shell only', /CACHE = 'code-rx-v\d+'/.test(src('public/sw.js')));

// ===========================================================================
section('15. Step-9 security sweep: verifiable credential rotation, lockout model');
check('passkey generation verifies the current passkey and rotates verifier + sequence + suffix together (system-issued)',
  /passkey_sequence = \?, passkey_suffix = \?/.test(studentRoutes)
  && /allocateStudentPasskey/.test(studentRoutes)
  && /Your current passkey did not match/.test(studentRoutes));
check('a passkey change revokes every live session and issues exactly one fresh one',
  /revokeStudentSessions/.test(studentRoutes) && /passkey was changed/.test(studentRoutes));
check('lockout guards the confirming half: the audit marks the lock without counting anonymous wrong passkeys',
  /cgm\.student\.locked/.test(studentRoutes) && /failed_attempts = failed_attempts \+ 1 WHERE id = \?/.test(studentRoutes));
check('the audit trail scan is part of the suite contract (no raw passkeys or entry passwords)',
  /never contains a raw passkey/.test(readFileSync(path.join(ROOT, 'scripts/cgm-tests.mjs'), 'utf8')));

// ---------------------------------------------------------------------------
// 16. §30 module policy console, draft overrides, inline passkey reveal
// ---------------------------------------------------------------------------
section('16. Step-11: module settings console, draft overrides, auto-registration reveal');

check('the PHANTOM area has a dedicated Module settings tab',
  /\['policies', 'Module settings'\]/.test(phantom) && /type Tab = 'overview' \| 'policies'/.test(phantom));
check('the console loads and saves through the policy endpoints',
  /phantomPolicies\(\)/.test(phantom) && /phantomSavePolicies\(/.test(phantom)
  && client.includes('/api/cgm/phantom/policies'));
check('every process is manageable: applications, classes, registration, membership, profile',
  ['organizer_application_mode', 'class_creation_mode', 'student_registration_mode', 'membership_request_mode', 'profile_change_mode']
    .every((key) => phantom.includes(`'${key}'`)));
check('each process offers approval, automatic and (where legal) closed modes',
  /'Wait for PHANTOM approval'/.test(phantom) && /'Automatic after email verification'/.test(phantom)
  && /'Closed — PHANTOM invites only'/.test(phantom) && /'Automatic — passkey issued at once'/.test(phantom)
  && /'Closed — no join requests'/.test(phantom));
check('the modes are real radio groups with a save button that reports success',
  /role="radiogroup"/.test(phantom) && /aria-checked=/.test(phantom) && /Save module settings/.test(phantom)
  && /role="status"/.test(phantom));
check('the console explains that choices are module-wide and audited',
  /module-wide/.test(phantom) && /audit trail/.test(phantom));

check('a draft class is still actionable: PHANTOM can submit & approve it as an override',
  phantom.includes('Submit &amp; approve (override)') && phantom.includes('Still a draft — the organizer has not submitted it for approval yet.'));
check('a rejected class can be approved later without resubmission',
  /status === 'rejected'/.test(phantom) && /Approve now/.test(phantom));

check('automatic registration reveals the permanent passkey on its own dedicated page',
  studentPortal.includes('data-testid="cgm-passkey-reveal"') && /if \(issuedPasskey\) \{/.test(studentPortal)
  && /cannot be re-issued/.test(studentPortal)
  && !studentPortal.includes('I saved my passkey — continue'));
check('the register form no longer claims every registration waits for a person',
  !studentPortal.includes('Your organizer reviews every registration.')
  && studentPortal.includes('approved automatically'));

check('the workspace reads the classes list as the unwrapped array the client returns (My Classes never blank)',
  /Array\.isArray\(myClasses\) \? myClasses : \(myClasses\?\.classes \|\| \[\]\)/.test(workspace)
  && !/setClasses\(myClasses\.classes/.test(workspace));
check('My Classes renders the class-list surface even when there are no original classes, and shows empty guidance after approved collections load',
  /area === 'classes'[\s\S]{0,500}<ClassesArea/.test(workspace)
  && /No active classes or approved shared collections yet/.test(approvedCollections)
  && /showEmpty=\{!classes\.length\}/.test(workspace));

check('verification tokens are gated: production responses never carry one',
  /CGM_DEV_PREVIEW_TOKENS/.test(organizerRoutesSrc) && /\.\.\.\(devPreview \? \{ verifyToken: token \} : \{\}\)/.test(organizerRoutesSrc));
check('a secure resend-verification workflow exists with a cooldown and audit',
  /resend-verification/.test(organizerRoutesSrc) && /cgm\.organizer\.verification_resent/.test(organizerRoutesSrc)
  && /verification link has expired/i.test(organizerRoutesSrc));
check('verification links embed an expiry in the hashed material',
  /CGM_VERIFY_TTL_HOURS/.test(organizerRoutesSrc) && /Math\.floor\(Date\.now\(\) \/ 1000\) \+ ttlHours \* 3600/.test(organizerRoutesSrc));
{
  const leakInNotification = (source) => {
    for (const match of source.matchAll(/passkey is \$\{[^}]*\}/g)) {
      const before = source.lastIndexOf('notifyStudent(', match.index);
      if (before >= 0 && !source.slice(before, match.index).includes(');')) return true;
    }
    return false;
  };
  check('raw passkeys are never written into student notifications (both issuance paths)',
    !leakInNotification(studentRoutes) && !leakInNotification(organizerRoutesSrc)
    && /passkey was issued at approval/.test(organizerRoutesSrc)
    && /shown once on your registration screen/.test(studentRoutes));
}
check('lockout counts the verifier half as well as the identifier half',
  /registerFailedAttempt/.test(studentRoutes)
  && (studentRoutes.match(/await registerFailedAttempt\(\);/g) || []).length === 2);
check('the organizer UI offers resend verification and no longer hints at the token endpoint',
  /Resend verification email/.test(workspace) && !/verify at \/api\/cgm\/organizer\/verify/.test(workspace));
check('PHANTOM sees email delivery health (status only, never secret values)',
  /Verification email delivery:/g.test(phantom) && /emailConfigStatus/.test(activityRoutesSrc));

check('invitation context survives authentication and is claimed automatically after sign-in',
  /continueInvite\(next\)/.test(studentPortal) && /INVITE_CONTINUATION_KEY/.test(studentPortal));
check('general codes ride a short-lived sessionStorage continuation; individual tokens never touch storage',
  /INVITE_CONTINUATION_TTL_MS/.test(studentPortal) && /if \(pendingInvite\.individual\) return;/.test(studentPortal)
  && /clearContinuation\(\)/.test(studentPortal));
check('the invitation landing shows the class and guides registration with the class prefilled',
  /You are invited/.test(studentPortal) && /setClassCode\(String\(info\?\.class\?\.code \|\| ''\)\)/.test(studentPortal));
check('the dead-end "tap Join again" flow is gone',
  !studentPortal.includes('tap Join again'));
check('a just-issued passkey blocks the handoff until the student confirms saving it',
  /I have saved my passkey — continue/.test(studentPortal));
check('the reveal page shows the details on file (name, index, phone, email, class)',
  /Your details on file/.test(studentPortal) && /detailRows/.test(studentPortal));
check('the claim result is shown on the dashboard and can be dismissed',
  /inviteNotice/.test(studentPortal) && /Dismiss/.test(studentPortal));

check('policy transitions never touch queued rows and closed only closes new requests (§25 contract)',
  /does NOT silently approve/.test(readFileSync(path.join(ROOT, 'scripts/cgm-tests.mjs'), 'utf8')));
check('auth tabs and policy toggles wrap on narrow screens',
  /mt-5 flex flex-wrap gap-2" role="tablist"/.test(studentPortal) && /flex flex-wrap gap-1\.5" role="radiogroup"/.test(phantom));

check('a student registered under automatic approval keeps a persisted session (register writes it like login)',
  /register: async/.test(client) && /if \(data\?\.session\) studentSession\.write\(data\.session\);/.test(client));
check('the post-claim dashboard refresh compares session tokens, never object identity',
  /session\.token === studentSession\.read\(\)\?\.token/.test(studentPortal));
check('an organizer with classes can still create a new class from My Classes',
  /New class/.test(workspace) && (workspace.match(/<CreateClassForm/g) || []).length === 2 && /defaultOpen \? \{ onCreated/.test(workspace) === false || Boolean(/defaultOpen/.test(workspace)));

check('choosing a file inspects it immediately: columns, total rows and the first four rows for reference',
  /previewRosterFile/.test(workspace) && /First \{Math\.min\(4,/.test(workspace)
  && /for reference while you link the columns/.test(workspace));
check('the linking selects come from the file with a peek of the data inside each column',
  /columnPeek/.test(workspace) && /e\.g\. \$\{String\(peek\[header\]\)\.slice\(0, 18\)\}/.test(workspace));
check('columns are linked automatically from the header names and the link says so',
  /setMapping\(\{ \.\.\.\(result\.suggestedMapping \|\| \{\}\) \}\);/.test(workspace)
  && /Linked automatically from your file/.test(workspace));
check('required columns block the import with a clear call to action',
  /missingRequired\.length > 0/.test(workspace) && /Map \$\{missingRequired/.test(workspace)
  && /requiredFields/.test(workspace));

check('the organizer can set a per-class passkey mark in Settings, default rx30, existing passkeys never rewritten',
  /Passkey mark for this class/.test(workspace) && /Save passkey mark/.test(workspace)
  && /empty = default rx30/.test(workspace) && /keep theirs/.test(workspace)
  && /setPasskeyPrefix/.test(client) && /passkey-prefix/.test(organizerRoutesSrc));
check('the server validates the mark and audits every change',
  /sanitizePasskeyPrefix/.test(activityRoutesSrc) === false && /sanitizePasskeyPrefix/.test(src('functions/lib/cgm/core.ts'))
  && /cgm\.class\.passkey_prefix/.test(organizerRoutesSrc));
check('login resolves the passkey by its stored mark plus letters (prefix-aware lookup)',
  /s\.passkey_prefix \|\| s\.passkey_suffix = \?/.test(studentRoutes));

section('17. Roster mass actions, row editing, no university ID, dependency-free QR');

const qrSource = src('src/lib/qr.ts');

check('university ID is gone from every module surface (index number is the identity)',
  !/university/i.test(workspace) && !/university/i.test(studentPortal)
  && !/university/i.test(src('functions/lib/cgm/parse.ts'))
  && /'index_number', 'phone' as const|LOGIN_IDENTIFIER_KEYS = \['index_number', 'phone'\]/.test(src('functions/lib/cgm/core.ts')));

check('the organizer can edit a roster row after the upload (name, index, phone, gender)',
  /Edit this row/.test(workspace) && /updateRosterEntry/.test(workspace)
  && /aria-label="Index number"/.test(workspace)
  && /Another roster entry already uses this index number/.test(organizerRoutesSrc)
  && /already registered/.test(workspace));

check('the roster has select-all plus bulk delete for mass actions',
  /Select all unregistered rows/.test(workspace) && /bulkDeleteRosterEntries/.test(workspace)
  && /Delete selected/.test(workspace) && /Clear selection/.test(workspace)
  && /skippedRegistered/.test(workspace));

check('the Members tab has select-all with bulk suspend and remove',
  /Select all members/.test(workspace) && /bulkMemberAction/.test(workspace)
  && /Suspend selected/.test(workspace) && /Remove selected/.test(workspace));

check('invitation QR codes render from the module\'s own dependency-free encoder',
  /import \{ encodeQr \} from '\.\.\/\.\.\/lib\/qr'/.test(workspace) && /const QrBlock/.test(workspace)
  && /<svg viewBox=/.test(workspace) && /crispEdges/.test(workspace)
  && /ISO\/IEC 18004|Reed–Solomon/.test(qrSource) && /GF_EXP/.test(qrSource) && /penaltyN3/.test(qrSource));

check('the QR image downloads as a PNG stamped with the class name and shared entry',
  /downloadPng/.test(workspace) && /toBlob/.test(workspace) && /'image\/png'/.test(workspace)
  && /\.png`/.test(workspace) && /Entry password: /.test(workspace)
  && /Shared class entry password/.test(workspace));

check('the student sign-in halves are the index number or the phone only',
  /index_number: 'Index number',/.test(studentPortal) && !/university/i.test(studentPortal)
  && /index_number: 'Index number',\n  phone: 'Telephone number',/.test(src('functions/lib/cgm/core.ts')));

section('18. Automation in Settings, classmates, voting links, session persistence');

const studentClient = src('src/lib/cgm.ts');

check('Settings offers Approval/Automatic for registrations AND membership requests',
  /aria-label="Student registration mode"/.test(workspace) && /aria-label="Membership request mode"/.test(workspace)
  && /passkey issued on the spot/.test(workspace) && /walk straight in/.test(workspace)
  && /registrationMode/.test(workspace) && /registrationMode: 'approval' \| 'auto'/.test(src('functions/lib/cgm/core.ts')));

check('automatic registration is applied server-side (class switch under the module cap)',
  /classRegistrationMode === 'auto'/.test(src('functions/lib/cgm/routes-student.ts'))
  && /student_registration_mode'\) === 'auto' \|\| classRegistrationMode/.test(src('functions/lib/cgm/routes-student.ts')));

check('students see classmates with contacts only when the organizer set them visible',
  /Classmates \(/.test(studentPortal) && /made visible to classmates/.test(studentPortal)
  && /visibleFields\.includes\('phone'\)/.test(src('functions/lib/cgm/routes-student.ts')));

check('every open election has a voting link that signs students in and lands on the ballot',
  /#student-vote\//.test(workspace) && /Voting link/.test(workspace) && /Copy link/.test(workspace)
  && /Scan → sign in → vote/.test(workspace)
  && /student\/elections'\)/.test(studentClient));

check('the voting link opens the student portal straight on the ballot after sign-in',
  /#student-vote\//.test(app) && /voteTarget/.test(app) && /voteTarget/.test(studentPortal)
  && /You opened a voting link/.test(studentPortal));

check('My Elections is a real list with vote actions, not a pointer',
  /MyElectionsView/.test(studentPortal) && /electionsList/.test(studentClient) && /Vote now/.test(studentPortal));

check('the student login status persists (localStorage session with expiry, sign out clears it)',
  /localStorage\.setItem\(STUDENT_SESSION_KEY/.test(studentClient)
  && /localStorage\.removeItem\(STUDENT_SESSION_KEY/.test(studentClient)
  && /Sign out/.test(studentPortal));

check('the organizer workspace has its own Sign out beside Exit',
  /memberAuth\.logout\(\)/.test(workspace) && /End this session on this device/.test(workspace));

check('group planning is one-way from the total roster: groups never get rewritten, sizes are derived',
  /const setGroupCount/.test(workspace) && !/applyGroupMath/.test(workspace)
  && /Total roster: \$\{plannedStudents\}/.test(workspace)
  && /maximum per group: \$\{maxPerGroup\}/.test(workspace)
  && /group\$\{surplusStudents === 1 \? '' : 's'\} of \$\{maxPerGroup\}/.test(workspace));
check('the group count input is the only writer of groupCount (nothing changes it after setting)',
  /onChange=\{\(event\) => setGroupCount\(event\.target\.value\)\}/.test(workspace)
  && !/cgm-act-size/.test(workspace));

// ---------------------------------------------------------------------------
// 19. Random Group Selection: premium reveal over a server-persisted draw
// ---------------------------------------------------------------------------
section('19. Random Group Selection reveal (premium overlay)');
const reveal = src('src/components/ClassGroups/RandomGroupReveal.tsx');
const portalUi = src('src/components/ClassGroups/StudentPortal.tsx');
const cgmClient = src('src/lib/cgm.ts');
const portalCss = src('src/index.css');

check('the random draw API is a real student call', /randomDraw: \(activityId: number\)/.test(cgmClient) && /activities\/\$\{activityId\}\/random-draw/.test(cgmClient));
check('the portal draws FIRST (server persists) and only then opens the reveal overlay',
  /cgmStudent\.randomDraw\(Number\(data\.activity\.id\)\)[\s\S]{0,420}setReveal\(\{/.test(portalUi)
  && /<RandomGroupReveal/.test(portalUi) && /cgm-random-open/.test(portalUi));
check('the reveal reproduces the reference composition (title panel, orbital carousel, status pill, result panel, 3-stage track)',
  /Random Group Selection/.test(reveal) && /All groups have an equal chance of being selected/.test(reveal)
  && /Selecting your group…/.test(reveal) && /Please wait while we make a random selection…/.test(reveal)
  && /Congratulations!/.test(reveal) && /You are assigned to/.test(reveal)
  && /'Processing…', 'Random Selection…', 'Complete!'/.test(reveal)
  && /cgmSparkle/.test(reveal) && /cgmConfetti/.test(portalCss) && /cgmOrbit/.test(reveal));
check('group labels are fully dynamic — the winner name renders from the server payload, never a hardcoded label',
  /\{resolved\.name\}/.test(reveal) && !/Group C/.test(reveal) && /resolveRevealWinner\(/.test(reveal));
check('the winner id is validated against the renderable groups — a stale list NEVER promotes the first card',
  /known: false/.test(reveal) && !/Math\.max\(0, safeGroups\.findIndex/.test(reveal)
  && /groupName\?:/.test(reveal) && /resolved\.name/.test(reveal));
check('the carousel is centred on the MEASURED lane, never viewport units (desktop drift fixed)',
  /laneRef/.test(reveal) && /getBoundingClientRect/.test(reveal)
  && /laneTransform\(laneW, cardW, gap, landingIndex, progress\)/.test(reveal) && !/50vw/.test(reveal));
check('sound state syncs through a live ref — enabling sound mid-animation is heard',
  /soundRef\.current = next/.test(reveal) && /soundRef\.current\) chime/.test(reveal)
  && /soundRef\.current\) \{ chime\(660/.test(reveal));
check('the confetti palette is clean and reduced motion skips the confetti field',
  /'\#f59e0b', '\#fbbf24', '\#059669'/.test(reveal) && !/' \#f59e0b'/.test(reveal)
  && /!reducedMotion && confetti\.map/.test(reveal));
check('animation quality: rAF ease-out deceleration, golden centre ring, light rays, skip + reduced-motion + sound-off-by-default',
  /requestAnimationFrame/.test(reveal) && /easeOutQuart/.test(reveal) && /border-amber-400 bg-amber-200\/10/.test(reveal)
  && /Skip animation/.test(reveal) && /prefers-reduced-motion: reduce/.test(reveal)
  && /useState\(false\); \/\/ OFF by default/.test(reveal) && /AudioContext/.test(reveal));
check('the experience is premium-professional with zero gambling vocabulary',
  !/\b(casino|bets?|betting|jackpot|gambl\w*|wager\w*)\b/i.test(reveal.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ')));
check('the carousel adapts to any group count with a recycled strip and measured card width',
  /const passes = Math\.max\(2, Math\.ceil\(12 \/ safeGroups\.length\)\)/.test(reveal)
  && /Math\.min\(148, Math\.max\(96, window\.innerWidth \* 0\.235\)\)/.test(reveal));

// ---------------------------------------------------------------------------
// 20. Forced random mode, organizer finish, PHANTOM-regulated direct swaps
// ---------------------------------------------------------------------------
section('20. Forced random mode + organizer swaps');
const forcedWorkspace = src('src/components/ClassGroups/ClassGroupsWorkspace.tsx');
const forcedPortal = src('src/components/ClassGroups/StudentPortal.tsx');
const forcedClient = src('src/lib/cgm.ts');

check("the assignment-method dropdown offers 'Random selection — system picks for every student'",
  /value="random">Random selection — system picks for every student</.test(forcedWorkspace));
check('the organizer finish button names the random mode so stragglers can be swept in',
  /Assign remaining \(random mode\)/.test(forcedWorkspace) && /assignRemaining/.test(forcedWorkspace));
check('random mode shows ONLY the fair finisher — no place-all button that could bypass the draw, no staging button',
  /cgm-create-empty-groups/.test(forcedWorkspace) === false
  && /data\.config\.method === 'automatic' && \(/.test(forcedWorkspace)
  && /the groups above already exist for the draw/.test(forcedWorkspace));
check('students get a dedicated WhatsApp join page (QR, copy link, open chat, Join button) right after placement',
  /cgm-student-whatsapp-page/.test(forcedPortal) && /cgm-student-join-whatsapp/.test(forcedPortal)
  && /Copy link/.test(forcedPortal) && /Open chat/.test(forcedPortal)
  && /setWaPage\(true\)/.test(forcedPortal) && /cgm-student-whatsapp-empty/.test(forcedPortal)
  && /cgm-student-whatsapp-open-page/.test(forcedPortal));
check('group naming is decided in the activity form: numbered / lettered / custom list',
  /cgm-act-naming/.test(forcedWorkspace) && /Numbered — Group 1, Group 2, Group 3…/.test(forcedWorkspace)
  && /Lettered — Group A, Group B, Group C…/.test(forcedWorkspace) && /cgm-act-names/.test(forcedWorkspace));
check('the Groups page shows a read-only planned strip and routes plan changes to the activity settings',
  /cgm-planned-groups/.test(forcedWorkspace) && /cgm-edit-activity-settings/.test(forcedWorkspace)
  && /Change in activity settings/.test(forcedWorkspace) && /cgm-gen-count/.test(forcedWorkspace) === false);
check('the activity form edits exactly the planned groups one by one (per-group name editor + will-be-created preview)',
  /cgm-group-name-editor/.test(forcedWorkspace) && /Name of group \$\{index \+ 1\}/.test(forcedWorkspace)
  && /Will be created as/.test(forcedWorkspace));
check('the plan is honestly labelled editable-until-placed and saving re-syncs the groups',
  /can change any time until the first student is placed/.test(forcedWorkspace)
  && /Groups now match the plan/.test(forcedWorkspace));
// Swapping is a people operation, so it lives INSIDE the group workspace
// (Members section) — the board itself only reports seat counts.
check('every member row inside the group workspace carries a Swap… control fed from the other groups\' members',
  /aria-label=\{`Swap \$\{row\.full_name\}`\}/.test(forcedWorkspace)
  && /cgm\.swapStudents\(Number\(activityId\), Number\(row\.id\), partner\)/.test(forcedWorkspace)
  && /Swap…<\/option>/.test(forcedWorkspace)
  && /detail\.otherMembers\.map/.test(forcedWorkspace));
check('the client library exposes the PHANTOM-regulated swap endpoint',
  /swapStudents: \(activityId: number, studentIdA: number, studentIdB: number\)/.test(forcedClient)
  && /swap-students/.test(forcedClient));
check('forced random mode gives students ONLY the fair draw — no pick grid, no auto button',
  /const forcedRandom = data\.activity\.config\?\.method === 'random'/.test(forcedPortal)
  && /Your organizer set this activity to random selection — every group has an exactly equal chance/.test(forcedPortal)
  && (forcedPortal.match(/!forcedRandom && /g) || []).length >= 2);
check('every group card opens a full per-group workspace covering everything about that group',
  /cgm-open-group/.test(forcedWorkspace) && /const GroupDetail = /.test(forcedWorkspace)
  && /cgm-group-workspace/.test(forcedWorkspace) && /Save topic/.test(forcedWorkspace)
  && /Notify members directly/.test(forcedWorkspace) && /Open chat ↗/.test(forcedWorkspace)
  && /Save capacity/.test(forcedWorkspace) && /Recent history/.test(forcedWorkspace));
check('the workspace manages THIS group only — dossier, sibling members for swaps, group-scoped announcements',
  /groupDetail: \(groupId: number\)/.test(forcedClient) && /notifyGroup: \(groupId: number, body/.test(forcedClient)
  && /updateGroup: \(groupId: number, body/.test(forcedClient)
  && /createAnnouncement\(Number\(classId\), \{ title: announceTitle, body: announceBody, pinned: announcePinned, activityId: Number\(activityId\), groupId \}/.test(forcedWorkspace.replace(/\s+/g, ' ')));
check('the main nav is a collapsible hamburger: entering a group collapses it, the sections drawer leads from the left',
  /cgm-sidenav--collapsed/.test(workspace) && /onGroupFocus/.test(workspace)
  && /setNavCollapsed\(open\)/.test(workspace)
  && /inset-y-0 left-0 z-50 w-80/.test(workspace) && !/inset-y-0 right-0/.test(workspace));
check('the member sheet prints/downloads customizable PNG/PDF with featured topic + AOB and header/title',
  /cgm-member-sheet/.test(forcedWorkspace) && /cgm-member-sheet-panel/.test(forcedWorkspace)
  && /downloadGroupSheetPng/.test(forcedWorkspace) && /downloadGroupSheetPdf/.test(forcedWorkspace)
  && /printGroupSheet/.test(forcedWorkspace) && /cgm-sheet-topic-toggle/.test(forcedWorkspace)
  && /AOB \/ other business/.test(forcedWorkspace)
  && /Joined via/.test(forcedWorkspace));
check('the swap route enforces capacity-safe in-place exchange, gender-separate protection and audit',
  /swap-students/.test(src('functions/lib/cgm/routes-activities.ts'))
  && /Gender-separate groups cannot exchange students of different genders/.test(src('functions/lib/cgm/routes-activities.ts'))
  && /cgm\.assignment\.swapped/.test(src('functions/lib/cgm/routes-activities.ts')));

// ---------------------------------------------------------------------------
// 21. Student continue-cards + honest profile identity fields
// ---------------------------------------------------------------------------
section('21. Student continue-cards + profile identity');
const ccPortal = src('src/components/ClassGroups/StudentPortal.tsx');

check('each grouping activity is a state-aware continue card, visually distinct from plain lists',
  /cgm-student-activity-card/.test(ccPortal)
  && /border-emerald-300 bg-gradient-to-r from-emerald-50 via-white to-amber-50\/70/.test(ccPortal)
  && /Continue — you are in \$\{mine\.group_name\}/.test(ccPortal)
  && /Random selection — tap to draw your group/.test(ccPortal)
  && /Continue — choose your group/.test(ccPortal));
check('live activities carry a Continue pill and forced-random ones a gold Random badge',
  /text-white">Continue<\/span>/.test(ccPortal)
  && /bg-amber-200 px-2 py-0\.5 text-\[9px\] font-black uppercase tracking-wider text-amber-800">Random<\/span>/.test(ccPortal));
check('the profile shows every identity field with its real value — fixed index number included, read-only',
  /\['index_number', 'Index number \(fixed\)', 'indexNumber', false\]/.test(ccPortal)
  && /\['full_name', 'Full name', 'fullName', true\]/.test(ccPortal)
  && /Not set yet/.test(ccPortal) && /Not provided/.test(ccPortal)
  && /const currentValue = \(displayKey: string\)/.test(ccPortal));

// ---------------------------------------------------------------------------
// 22. Dialogs inside standalone workspaces, the compact groups board, and
//     every hamburger closing when you click anywhere else.
// ---------------------------------------------------------------------------
section('22. Standalone dialog host, compact board, dismissable hamburgers');
const appSrc = src('src/App.tsx');
const boardWs = src('src/components/ClassGroups/ClassGroupsWorkspace.tsx');

// The CGM workspaces return BEFORE the app shell, so they used to render with
// no <AppDialogHost/> — every appDialog.prompt() there waited forever and the
// buttons looked broken (Re-choose, cancel election, resolve tie, PHANTOM).
check('the standalone Class & Groups, Student and PHANTOM workspaces mount the dialog host themselves',
  /const withDialogs = \(node: React\.ReactNode\) => \(<>\{node\}<AppDialogHost \/><\/>\)/.test(appSrc)
  // Each workspace is wrapped in its own error boundary INSIDE withDialogs, so a
  // broken render in one module can never blank the site (and the dialog host
  // still mounts around it).
  && /return withDialogs\(\s*<ErrorBoundary label="The student portal"[\s\S]{0,220}?<StudentPortal/.test(appSrc)
  && /return withDialogs\(\s*<ErrorBoundary label="PHANTOM class oversight"[\s\S]{0,220}?<PhantomClassGroups/.test(appSrc)
  && /return withDialogs\(\s*<ErrorBoundary label="Class & Group Management"[\s\S]{0,220}?<ClassGroupsWorkspace/.test(appSrc));
check('the PHANTOM Vault early return also carries the dialog host',
  /<AdminPanel siteContent=\{siteContent\}[^\n]*\/><AppDialogHost \/><\/>/.test(appSrc));
check('Re-choose is driven by a real dialog, so it now resolves instead of hanging',
  /const reason = await appDialog\.prompt\(\{\s*title: `Ask \$\{memberName\} to choose again\?`/.test(boardWs));

// The Groups board is a status board: names + counts, nothing else.
const groupsAreaSrc = boardWs.slice(boardWs.indexOf('const GroupsArea = ('), boardWs.indexOf('const ElectionsArea =', boardWs.indexOf('const GroupsArea = (')));
const boardOnly = groupsAreaSrc.slice(groupsAreaSrc.indexOf('cgm-groups-board'), groupsAreaSrc.indexOf('Unassigned students'));
check('the groups board shows only the group name and its filled seats — no member lists, no Move/Swap',
  /data-testid="cgm-groups-board"/.test(groupsAreaSrc)
  && /\{size\}\/\{capacity \?\? '∞'\}/.test(boardOnly)
  && !/member\.full_name/.test(boardOnly) && !/Move…<\/option>/.test(boardOnly)
  && !/Swap…<\/option>/.test(boardOnly) && !/RechooseControl/.test(boardOnly));
check('opening a group card is how you reach the members',
  /data-testid="cgm-open-group"/.test(boardOnly) && /setOpenGroupId/.test(boardOnly));

// Every hamburger closes when you click anywhere else.
const dismissHook = src('src/lib/useOutsideDismiss.ts');
check('one shared hook closes a menu on any outside pointer or Escape',
  /export const useOutsideDismiss/.test(dismissHook)
  && /addEventListener\('pointerdown', onPointer, true\)/.test(dismissHook)
  && /addEventListener\('keydown', onKey\)/.test(dismissHook)
  && /event\.key === 'Escape'/.test(dismissHook));
check('the student portal closes its navigation on any outside click',
  /useOutsideDismiss\(navOpen, \(\) => setNavOpen\(false\), '\.cgm-sidenav, \.cgm-nav-toggle'\)/.test(src('src/components/ClassGroups/StudentPortal.tsx')));
check('the class & groups workspace closes its navigation and its sections drawer on any outside click',
  /useOutsideDismiss\(navOpen, \(\) => setNavOpen\(false\), '\.cgm-sidenav, \.cgm-nav-toggle'\)/.test(boardWs)
  && /useOutsideDismiss\(menuOpen, \(\) => setMenuOpen\(false\), '\[data-testid="cgm-workspace-drawer"\]/.test(boardWs));
check('the PHANTOM console gained a working navigation toggle that also dismisses',
  /data-testid="phantom-nav-toggle"/.test(src('src/components/ClassGroups/PhantomClasses.tsx'))
  && /useOutsideDismiss\(navOpen/.test(src('src/components/ClassGroups/PhantomClasses.tsx')));
check('Community, the public navbar, the identity ballot and the client room dismiss the same way',
  /useOutsideDismiss\(menuOpen/.test(src('src/components/CommunityHub.tsx'))
  && /useOutsideDismiss\(isOpen/.test(src('src/components/Navbar.tsx'))
  && /useOutsideDismiss\(navOpen/.test(src('src/components/CodenameBallot.tsx'))
  && /useOutsideDismiss\(\s*sectionsOpen/.test(src('src/components/ClientProjectRoom.tsx')));

check('a PHANTOM-approved re-choice is shown inside the group instead of the row vanishing',
  /data-testid="cgm-rechoose-approved"/.test(boardWs) && /PHANTOM approved a fresh choice/.test(boardWs)
  && /rechooseApproved/.test(boardWs));
check('the add-student picker falls back to the class roster when eligibility is ALL',
  /config\.eligibility === 'selected'/.test(src('functions/lib/cgm/routes-activities.ts'))
  && /config\?\.eligibility === 'selected'/.test(src('functions/lib/cgm/routes-activities.ts'))
  && /FROM cgm_class_members cm JOIN cgm_students s ON s\.id = cm\.student_id/.test(src('functions/lib/cgm/routes-activities.ts')));

section('23. Force Get — organizer proposal, PHANTOM approval, real destinations');

const forceGetWs = src('src/components/ClassGroups/ForceGetWorkspace.tsx');
const clientLib = src('src/lib/cgm.ts');
const routesActivities = src('functions/lib/cgm/routes-activities.ts');
const forceGetLib = src('functions/lib/cgm/forceGet.ts');

check('the Force Get button sits immediately beside Assign Remaining, emerald + gold, target icon',
  /data-testid="cgm-force-get-open"[\s\S]{0,1200}?<Target className="h-4 w-4 text-amber-300"/.test(workspace)
  && workspace.indexOf('Assign remaining') < workspace.indexOf('cgm-force-get-open')
  && /bg-emerald-600/.test(workspace.slice(workspace.indexOf('cgm-force-get-open') - 400, workspace.indexOf('cgm-force-get-open') + 900))
  && /hover:bg-emerald-700/.test(workspace) && /active:bg-emerald-800/.test(workspace)
  && /disabled:cursor-not-allowed disabled:opacity-50/.test(workspace));
check('the Force Get button is gated by the generate_groups permission and needs real groups',
  /disabled=\{busy \|\| !\(data\.groups \|\| \[\]\)\.length\}/.test(workspace)
  && workspace.indexOf("canGenerate && (") < workspace.indexOf('cgm-force-get-open'));
check('clicking it opens a dedicated FULL-PAGE workspace (returns a page, not a popup/dialog)',
  /if \(forceGetOpen && activityId\) \{\s*return \(\s*<ForceGetWorkspace/.test(workspace)
  && !/modal|dialog/i.test(forceGetWs.slice(0, 4000)));
check('the workspace lists every state: sampled, unsampled, re-choose and ineligible',
  /SAMPLED/.test(forceGetWs) && /NOT SAMPLED/.test(forceGetWs) && /AWAITING RESAMPLE/.test(forceGetWs)
  && /RE-CHOOSE PENDING/.test(forceGetWs) && /INELIGIBLE/.test(forceGetWs) && /DESIGNATION APPROVED/.test(forceGetWs));
check('destinations come from the real group names returned by the backend (never assumed numbering)',
  /groups\.map\(\(group\) => \(/.test(forceGetWs) && /group\.name/.test(forceGetWs)
  && /cgm-force-get-group/.test(forceGetWs));
check('selection supports single, multi, select-all-filtered and clear',
  /data-testid="cgm-force-get-select"/.test(forceGetWs) && /selectAllFiltered/.test(forceGetWs)
  && /data-testid="cgm-force-get-select-all"/.test(forceGetWs) && /data-testid="cgm-force-get-clear"/.test(forceGetWs));
check('bulk destination assignment exists for the selected rows',
  /data-testid="cgm-force-get-bulk-group"/.test(forceGetWs) && /data-testid="cgm-force-get-bulk-apply"/.test(forceGetWs)
  && /applyBulk/.test(forceGetWs));
check('a live preview shows current vs projected capacity and blocks over-capacity proposals',
  /data-testid="cgm-force-get-preview"/.test(forceGetWs) && /projected/.test(forceGetWs)
  && /over capacity/.test(forceGetWs)
  && /const canSubmit = \(readyItems\.length > 0 \|\| readyEntries\.length > 0\) && !missingDestination && !blockedIneligible[\s\S]{0,140}?!overfilled\.length[\s\S]{0,140}?!genderConflicts\.length/.test(forceGetWs));
check('the workspace states that nothing moves until PHANTOM approves',
  /Nothing moves until PHANTOM approves/.test(forceGetWs));
check('a pending version can be revised or cancelled from the workspace',
  /data-testid="cgm-force-get-pending"/.test(forceGetWs) && /reviseForceGet/.test(forceGetWs)
  && /data-testid="cgm-force-get-cancel"/.test(forceGetWs));
check('PHANTOM has a Force Get Requests tab with full detail, approve and reject-with-reason',
  /'force-get', 'Force Get Requests'/.test(phantom)
  && /data-testid="cgm-phantom-force-get-panel"/.test(phantom)
  && /cgm-phantom-approve-force-get/.test(phantom) && /cgm-phantom-reject-force-get/.test(phantom)
  && /A rejection needs a reason/.test(phantom));
check('the PHANTOM detail shows distribution, current vs proposed, sampling/re-choose state and capacity impact',
  /bucket\.size/.test(phantom) && /bucket\.projected/.test(phantom) && /sampled \? 'sampled' : 'not sampled yet'/.test(phantom)
  && /re-choose \{student\.rechooseState\}/.test(phantom) && /conflicts/.test(phantom));
check('the board count renders n/capacity with the bracketed forced number in red plus a legend',
  /data-testid="cgm-group-forced-count"/.test(workspace) && /text-red-600/.test(workspace)
  && /data-testid="cgm-groups-legend"/.test(workspace) && /organizer-forced members/.test(workspace)
  && /\{size\}\//.test(workspace) && /\?\? '∞'/.test(workspace));
check('group members carry FORCED / SAMPLED / AWAITING RESAMPLE / DESIGNATION APPROVED badges',
  /cgm-member-forced/.test(workspace) && /cgm-member-sampled/.test(workspace)
  && /cgm-member-awaiting/.test(workspace) && /cgm-member-designated/.test(workspace)
  && /designation\.approvedBy/.test(workspace) && /designation\.designatedAt/.test(workspace)
  && /designation\.applied/.test(workspace));
check('the group workspace summarises approved designations without exposing the organizer reasoning',
  /data-testid="cgm-group-force-get"/.test(workspace) && /students never see them here/.test(workspace));
check('the client library exposes the Force Get surface with typed responses and existing auth helpers',
  /forceGetRoster: \(activityId: number\) =>\s*memberCall<ForceGetRoster>/.test(clientLib)
  && /submitForceGet: \(activityId: number, items: ForceGetItemInput\[\]/.test(clientLib)
  && /reviseForceGet: \(requestId: number/.test(clientLib) && /cancelForceGet: \(requestId: number/.test(clientLib)
  && /phantomForceGetRequests: \(status = 'all'\)/.test(clientLib)
  && /phantomDecideForceGet: \(id: number, decision: 'approve' \| 'reject'/.test(clientLib));
check('the backend keeps designation separate from assignment and applies it exactly once',
  /status = 'active'/.test(forceGetLib) && /markDesignationApplied/.test(forceGetLib)
  && /WHERE id = \? AND status = 'active'/.test(forceGetLib)
  && /insertAssignmentRespectingDesignations/.test(forceGetLib));
check('sampling honours the designation on both the draw and the self-assignment path',
  /claimDesignatedSeat/.test(src('functions/lib/cgm/routes-student.ts'))
  && /placeByDesignation/.test(src('functions/lib/cgm/routes-student.ts'))
  && (src('functions/lib/cgm/routes-student.ts').match(/placeByDesignation\(c, activity, student, config\)/g) || []).length === 2);
check('organizer planners place approved designations first, before any planning',
  /placeDesignatedStudents/.test(routesActivities)
  && (routesActivities.match(/placeDesignatedStudents\(c\.env\.DB/g) || []).length >= 2);
check('the rejection reason is stored and surfaced back to the organizer',
  /review_reason = \?/.test(routesActivities) && /reviewReason/.test(forceGetWs));

check('the organizer preview names the destination group, its current composition and the proposed additions when genders clash',
  /data-testid="cgm-force-get-gender-conflict"/.test(forceGetWs)
  && /Already there:/.test(forceGetWs) && /This proposal adds:/.test(forceGetWs)
  && /Gender pools held now:/.test(forceGetWs)
  && /unknown is never assumed to be male or female/.test(forceGetWs));
check('the preview judges the COMPLETE composition (members + reservations + every student added at once)',
  /counts\.male|counts\.female/.test(forceGetWs) && /for \(const \w+ of proposed\) pools\.add\(\w+\.gender\)/.test(forceGetWs)
  && /\.groupId\) !== Number\(bucket\.groupId\)/.test(forceGetWs));
check('an unknown gender is surfaced separately and never silently treated as male/female',
  /data-testid="cgm-force-get-gender-unknown"/.test(forceGetWs) && /const asGender =/.test(forceGetWs));
check('PHANTOM sees which group, which students, which pools and where the clash comes from BEFORE approving',
  /data-testid="cgm-phantom-force-get-conflict"/.test(phantom)
  && /in this proposal/.test(phantom) && /holds a reserved approved seat here/.test(phantom)
  && /already a member of this group/.test(phantom)
  && /Approving is refused until the conflict is gone/.test(phantom));
check('the shared evaluator is the single source of truth for both preview and enforcement',
  /export const evaluateComposition/.test(src('functions/lib/cgm/groupComposition.ts'))
  && /forceGetComposition/.test(routesActivities)
  && /forceGetComposition/.test(forceGetLib)
  && /evaluateComposition/.test(forceGetLib));
check('the atomic seat claim re-checks the gender pool inside the INSERT (members AND reservations)',
  /enforceGenderPools/.test(forceGetLib)
  && (forceGetLib.match(/FROM cgm_force_get_designations dm/g) || []).length >= 1
  && /groupHoldsOtherPool/.test(forceGetLib));
check('the activity settings document that the separated rule has no Force Get exception',
  /data-testid="cgm-act-gender-note"/.test(workspace) && /Force Get\s+proposals\/revisions\/approvals/.test(workspace));
check('revisions, sampling and Re-choose all route through the same pool guard',
  /enforceGenderPools: separated/.test(src('functions/lib/cgm/routes-student.ts'))
  && /enforceGenderPools: enforcePools/.test(routesActivities)
  && /placeByDesignation/.test(src('functions/lib/cgm/routes-student.ts')));

section('24. Forgot passkey from the sign-in page');

const routesStudent = src('functions/lib/cgm/routes-student.ts');
const routesOrganizer = src('functions/lib/cgm/routes-organizer.ts');
check('the reset control sits beside the Sign in button on the login form',
  /data-testid="cgm-student-passkey-reset-open"/.test(studentPortal)
  && studentPortal.indexOf('type="submit" disabled={busy} className="cgm-primary-button flex-1"')
     < studentPortal.indexOf('cgm-student-passkey-reset-open')
  && /Reset passkey/.test(studentPortal));
check('the reset panel asks for the identifier only (never the forgotten passkey) and names the organizer step',
  /data-testid="cgm-passkey-reset-identifier"/.test(studentPortal)
  && /data-testid="cgm-passkey-reset-send"/.test(studentPortal)
  && /organizer approves it/i.test(studentPortal)
  && /data-testid="cgm-passkey-reset\/identifier-type|data-testid="cgm-passkey-reset-identifier-type"/.test(studentPortal));
check('after approval the SAME page generates the passkey and shows it once',
  /data-testid="cgm-passkey-reset-generate"/.test(studentPortal)
  && /data-testid="cgm-passkey-reset-issued"/.test(studentPortal)
  && /shown only on this page/.test(studentPortal)
  && /data-testid="cgm-passkey-reset-signin"/.test(studentPortal));
check('the reset code is kept in this browser so a returning student can collect the passkey',
  /codeRx_passkeyReset/.test(studentPortal) && /localStorage/.test(studentPortal)
  && /data-testid="cgm-passkey-reset-continue"/.test(studentPortal));
check('the client exposes session-less reset methods on the student auth helper',
  /resetPasskeyRequest: \(body: \{ identifier: string/.test(client)
  && /resetPasskeyGenerate: \(claimCode: string\)/.test(client)
  && /\/api\/cgm\/student\/passkey\/reset\/request/.test(client)
  && /\/api\/cgm\/student\/passkey\/reset\/generate/.test(client));
check('the backend route needs NO session and answers identically for unknown identifiers',
  /app\.post\('\/api\/cgm\/student\/passkey\/reset\/request'/.test(routesStudent)
  && !/app\.post\('\/api\/cgm\/student\/passkey\/reset\/request',[\s\S]{0,200}?requireStudent/.test(routesStudent)
  && /your request is now with your class organizer/.test(routesStudent)
  && /studentByIdentifier/.test(routesStudent));
check('the claim code is one-time, hashed at rest, and burned when the passkey is issued',
  /claim_token_hash/.test(routesStudent) && /claimHash/.test(routesStudent)
  && /cgm-passkey-reset:\$\{normaliseClaim\(raw\)\}/.test(routesStudent)
  && /claim_token_hash = NULL WHERE id = \? AND status = 'approved'/.test(routesStudent));
check('generation is refused before approval and after a decline, with distinct reasons',
  /reset_pending/.test(routesStudent) && /reset_declined/.test(routesStudent)
  && /reset_code_invalid/.test(routesStudent) && /reset_used/.test(routesStudent));
check('issuing the new passkey revokes the old sessions and audits the login-page source',
  /revokeStudentSessions\(c\.env\.DB, Number\(request\.student_id\)\)/.test(routesStudent)
  && /source: 'login'/.test(routesStudent)
  && /cgm\.passkey\.reset_requested/.test(routesStudent));
check('the organizer queue marks sign-in requests as unproven and shows what the student typed',
  /data-testid="cgm-passkey-request-login-source"/.test(workspace)
  && /from sign-in/.test(workspace)
  && /could not prove their current passkey/.test(workspace)
  && /requestedIdentifier/.test(routesOrganizer));
check('the organizer notification warns that the request carries no passkey proof',
  /could not prove their current passkey/.test(routesStudent)
  && /verify this student before approving/.test(routesStudent));

section('25. Force Get works on the WHOLE roster, including students who have not registered');

const forceGet = src('src/components/ClassGroups/ForceGetWorkspace.tsx');
check('the workspace lists the unregistered roster rows in the same table as the members',
  /data-testid="cgm-force-get-unregistered-row"/.test(forceGet)
  && /roster\.unregistered|unregistered\b/.test(forceGet)
  && /data-testid="cgm-force-get-unregistered-chip"/.test(forceGet)
  && /NOT REGISTERED/.test(forceGet));
check('an unregistered row still gets a destination picker and a checkbox',
  /data-testid="cgm-force-get-unregistered-group"/.test(forceGet)
  && /data-testid="cgm-force-get-select"/.test(forceGet)
  && /toggleEntry\(/.test(forceGet));
check('the page explains that the seat is held and becomes theirs when they register',
  /becomes their own designation/.test(forceGet)
  && /Placed automatically when they register/.test(forceGet)
  && /data-testid="cgm-force-get-unregistered-note"/.test(forceGet));
check('the held seat is visible per row, and the summary counts unregistered students and held seats',
  /data-testid="cgm-force-get-reservation"/.test(forceGet)
  && /'Not registered'/.test(forceGet) && /'Seats held'/.test(forceGet)
  && /SEAT HELD/.test(forceGet));
check('the roster filter can isolate the rows that have not registered',
  /\['unregistered', 'Not registered yet'\]/.test(forceGet)
  && /case 'unregistered': return false;/.test(forceGet));
check('the preview, the gender check and the submit all include the unregistered rows',
  /selectedEntries/.test(forceGet)
  && /readyEntries/.test(forceGet)
  && /not registered yet\)/.test(forceGet)
  && /readyItems\.length \+ readyEntries\.length/.test(forceGet));
check('submitting sends them as their own list, separate from the student items',
  /submitForceGet\(activityId, items, explanation\.trim\(\) \|\| undefined, entries\)/.test(forceGet)
  && /reviseForceGet\(Number\(pending\.id\), items, explanation\.trim\(\) \|\| undefined, entries\)/.test(forceGet));
const fgClientLib = src('src/lib/cgm.ts');
check('the client types the unregistered rows and the entry input',
  /export interface ForceGetUnregisteredRow/.test(fgClientLib)
  && /export interface ForceGetEntryInput \{ rosterEntryId: number; groupId: number \}/.test(fgClientLib)
  && /unregistered\?: ForceGetUnregisteredRow\[\]/.test(fgClientLib));
const activitiesRoute = src('functions/lib/cgm/routes-activities.ts');
check('the backend roster returns every unregistered roster row of the class',
  /re\.status = 'unregistered' AND re\.student_id IS NULL/.test(activitiesRoute)
  && /unregisteredCount: unregistered\.length/.test(activitiesRoute)
  && /reservation: reservation \?/.test(activitiesRoute));
check('a roster row cannot be forced twice, or forced after it registered',
  /appears twice in the same request/.test(activitiesRoute)
  && /already be registered; choose that student from Members instead/.test(activitiesRoute)
  && /Every unregistered row needs a roster entry/.test(activitiesRoute));
check('a selected-only activity shows the rows but refuses to force them',
  /eligible: config\.eligibility !== 'selected'/.test(activitiesRoute)
  && /was never selected/.test(activitiesRoute)
  && /this activity only includes selected students/.test(activitiesRoute));
check('approval holds a seat instead of inventing a student identity',
  /reserveRosterEntry\(c\.env\.DB/.test(activitiesRoute)
  && /cgm\.force_get\.reserved_roster_row/.test(activitiesRoute));
const fgLib = src('functions/lib/cgm/forceGet.ts');
check('the held seat competes for capacity and gender exactly like a designation',
  /cgm_force_get_reservations/.test(fgLib)
  && /seats held for students who are on the roster/.test(fgLib)
  && /export const reserveRosterEntry/.test(fgLib)
  && /export const convertReservationsForEntry/.test(fgLib));
check('registering converts the held seat into that student\'s own designation',
  /convertReservationsForEntry\(c\.env\.DB/.test(src('functions/lib/cgm/routes-student.ts'))
  && /convertReservationsForEntry\(c\.env\.DB/.test(src('functions/lib/cgm/routes-organizer.ts'))
  && /cgm\.force_get\.reservation_converted/.test(fgLib));
check('PHANTOM sees the unregistered row in the destination group it was proposed for',
  /unregistered: true/.test(activitiesRoute)
  && /cgm-phantom-force-get-unregistered/.test(phantom)
  && /the seat is held and becomes theirs when they register/.test(phantom));

section('26. PHANTOM attention: a number on every tab, cleared when PHANTOM looks');

const phantomPanel = src('src/components/ClassGroups/PhantomClasses.tsx');
check('the panel asks the server for its attention board and reloads it on refresh',
  /cgm\.phantomAttention\(\)/.test(phantomPanel)
  && /const loadAttention = useCallback/.test(phantomPanel)
  && /void loadOverview\(\); void loadAttention\(\);/.test(phantomPanel)
  && /await Promise\.all\(\[loadOverview\(\), loadTab\(tab\), loadAttention\(\)\]\)/.test(phantomPanel));
check('opening a section marks it seen, so its number clears',
  /cgm\.phantomAttentionSeen\(which\)/.test(phantomPanel)
  && /void markSeen\(tab\);/.test(phantomPanel)
  && /I have looked at this section/.test(phantomPanel));
check('the embedded pill row (the Classes view) shows the per-tab number',
  /phantom-tab-badge-/.test(phantomPanel)
  && /phantom-tab-\$\{key\}/.test(phantomPanel)
  && /const badge = tabBadge\(attention, key\);/.test(phantomPanel)
  && /data-testid=\{`phantom-tab-badge-/.test(phantomPanel));
check('the sidenav shows the same number for every section, not five hard-coded ones',
  /data-testid=\{`phantom-nav-badge-\$\{key\}`\}/.test(phantomPanel)
  && !/overview\?\.queues\?\.rechoose/.test(phantomPanel)
  && !/overview\?\.queues\?\.disputes/.test(phantomPanel));
check('the number is new arrivals only, and undecided work keeps a dot instead',
  /badge && Boolean\(badge\.unseen\)/.test(phantomPanel)
  && /phantom-tab-waiting-/.test(phantomPanel)
  && /phantom-nav-waiting-/.test(phantomPanel)
  && /new since you last opened this/.test(phantomPanel)
  && /still waiting \(nothing new\)/.test(phantomPanel));
const attentionClient = src('src/lib/cgm.ts');
check('the client exposes the attention board and the mark-seen call',
  /phantomAttention: \(\) => memberCall\('\/api\/cgm\/phantom\/attention'\)/.test(attentionClient)
  && /phantomAttentionSeen: \(tab: string\) =>/.test(attentionClient)
  && /\/api\/cgm\/phantom\/attention\/\$\{encodeURIComponent\(tab\)\}\/seen/.test(attentionClient));
check('the server serves the board and clears one section at a time',
  /app\.get\('\/api\/cgm\/phantom\/attention'/.test(activitiesRoute)
  && /app\.post\('\/api\/cgm\/phantom\/attention\/:tab\/seen'/.test(activitiesRoute)
  && /markPhantomTabSeen\(c\.env\.DB/.test(activitiesRoute)
  && /requireCgmPhantom\(c\)/.test(activitiesRoute.split("'/api/cgm/phantom/attention'")[1]?.slice(0, 400) || ''));
check('the Overview keeps the live backlog, since the tab numbers clear on view',
  /Waiting on you/.test(phantomPanel)
  && /phantom-overview-queue-/.test(phantomPanel)
  && /nothing waiting can go unseen/.test(phantomPanel)
  && /attention\?\.totalPending/.test(phantomPanel));
const attentionLib = src('functions/lib/cgm/attention.ts');
const attentionLib2 = src('functions/lib/cgm/attention.ts');
const moveWorkspace = src('src/components/ClassGroups/ClassGroupsWorkspace.tsx');
check('every oversight section is described once, with where its number comes from',
  /PHANTOM_ATTENTION_TABS/.test(attentionLib)
  && ['overview', 'policies', 'applications', 'classes', 'collections', 'sensitive', 'rechoose', 'moves', 'force-get', 'delegation', 'disputes', 'organizers', 'audit']
    .every((key) => new RegExp(`key: '${key}'`).test(attentionLib))
  && /queue: true/.test(attentionLib) && /queue: false/.test(attentionLib));
check('the seen watermark is per PHANTOM account and per tab (row ids, not timestamps)',
  /PRIMARY KEY\(member_profile_id, tab_key\)/.test(attentionLib)
  && /last_seen_id/.test(attentionLib)
  && /ON CONFLICT\(member_profile_id, tab_key\) DO UPDATE SET/.test(attentionLib));
const communityHub = src('src/components/CommunityHub.tsx');
check('the PHANTOM inbox lists the Class & Groups stream like every other channel',
  /\['class_groups', '🏛️ Class & Groups'\]/.test(communityHub)
  && (communityHub.match(/class_groups/g) || []).length >= 2);
check('Class & Groups is a real inbox channel, so PHANTOM is notified as well as badged',
  /key: 'class_groups'/.test(src('functions/lib/phantom-inbox.ts'))
  && /channel: 'class_groups'/.test(activitiesRoute)
  && /recordPhantomInboxItem\(c\.env\.DB/.test(activitiesRoute));
check('a re-choose request, a sensitive change and a dispute each raise a PHANTOM notice',
  /source: 'cgm_rechoose'/.test(activitiesRoute)
  && /source: 'cgm_profile_change'/.test(src('functions/lib/cgm/routes-student.ts'))
  && /source: 'cgm_report'/.test(src('functions/lib/cgm/routes-student.ts')));
check('the class & group table count is pinned for the attention watermark',
  /cgm_phantom_attention/.test(src('functions/lib/cgm/schema.ts'))
  && /2026-12-16-cgm-collections-v1/.test(src('functions/lib/schema.ts')));

section("27. Moves & swaps: PHANTOM decides, and a decision stays visible");

check('the oversight panel has a Moves & swaps tab that lists the queue',
  /\['moves', 'Moves & swaps'\]/.test(phantomPanel)
  && /moves: \(\) => cgm\.phantomMoveRequests\(\)/.test(phantomPanel)
  && /tab === 'moves'/.test(phantomPanel)
  && /data-testid="cgm-phantom-approve-move"/.test(phantomPanel)
  && /data-testid="cgm-phantom-reject-move"/.test(phantomPanel));
check('an approved move says so — with who approved it and when it was applied',
  /Approved\{row\.reviewerLabel/.test(phantomPanel)
  && /applied \$\{formatWhen\(row\.appliedAt\)\}/.test(phantomPanel)
  && /the change is live/.test(phantomPanel)
  && /Nobody moved\./.test(phantomPanel));
check('a swap shows both members and both groups before PHANTOM decides',
  /swapping with \$\{row\.partnerName\}/.test(phantomPanel)
  && /partnerFromGroupName/.test(phantomPanel));
check('the module settings expose moving & swapping as a process PHANTOM controls',
  /key: 'move_approval_mode'/.test(phantomPanel)
  && /Moving & swapping members/.test(phantomPanel)
  && /Wait for PHANTOM approval/.test(phantomPanel)
  && /Apply immediately/.test(phantomPanel));
check('the client can queue and decide moves',
  /phantomMoveRequests: \(status = 'all'\)/.test(attentionClient)
  && /phantomDecideMove: \(id: number, decision: 'approve' \| 'reject'/.test(attentionClient)
  && /\/api\/cgm\/phantom\/move-requests\/\$\{id\}\/\$\{decision\}/.test(attentionClient));
check('the decided queues are read in full, so an approval never vanishes',
  /phantomForceGetRequests: \(status = 'all'\)/.test(attentionClient)
  && /phantomRechooseRequests: \(status = 'all'\)/.test(attentionClient)
  && /phantomSensitiveChanges: \(status = 'all'\)/.test(attentionClient));
check('the server lists decided rows first-class, pending work ordered first',
  /WHERE \(\? = 'all' OR r\.status = \?\)/.test(activitiesRoute)
  && /CASE WHEN r\.status = 'pending' THEN 0 ELSE 1 END/.test(activitiesRoute)
  && /WHERE \(\? = 'all' OR pcr\.status = \?\)/.test(activitiesRoute));
check('every decided row carries its verdict, reviewer and moment',
  /toUpperCase\(\)\}\{row\.reviewerLabel/.test(phantomPanel)
  && /row\.reviewedAt/.test(phantomPanel)
  && /Approved\{row\.reviewerLabel \? ` by \$\{row\.reviewerLabel\}` : ''\}/.test(phantomPanel));
check('the server never applies an organizer move or swap without PHANTOM',
  /move_approval_mode/.test(activitiesRoute)
  && /!member\.isPhantom && await modulePolicy\(c\.env\.DB, 'move_approval_mode'\) === 'approval'/.test(activitiesRoute)
  && (activitiesRoute.match(/queueMoveRequest\(c, \{/g) || []).length >= 2
  && /applyMemberMove\(c, member, activity, studentId, groupId\)/.test(activitiesRoute)
  && /applyMemberSwap\(c, member, activity, studentAId, studentBId\)/.test(activitiesRoute));
check('an approved request is applied through exactly the same code path',
  /decideMoveRequest/.test(activitiesRoute)
  && /\/api\/cgm\/phantom\/move-requests\/\:id\/approve/.test(activitiesRoute)
  && /await applyMemberSwap\(c, member, activity, Number\(request\.student_id\)/.test(activitiesRoute)
  && /await applyMemberMove\(c, member, activity, Number\(request\.student_id\)/.test(activitiesRoute));
check('a queued move tells PHANTOM through the notice system and the attention badge',
  /source: 'cgm_move'/.test(activitiesRoute)
  && /key: 'moves', label: 'Moves & swaps', queue: true/.test(attentionLib2));
check('the workspace reports the server\'s answer instead of claiming the member moved',
  /const moveNotice = \(result: any, applied: string\)/.test(moveWorkspace)
  && /moveNotice\(result, 'Member moved\.'\)/.test(moveWorkspace)
  && /moveNotice\(result, 'Members swapped\.'\)/.test(moveWorkspace)
  && /the member stays where they are until PHANTOM approves the move/.test(activitiesRoute));

section('28. One listing rule: the latest five, then "view more"');

const recentItems = src('src/components/RecentItems.tsx');
check('one shared primitive owns the rule, and its preview is five',
  /export const LIST_PREVIEW = 5;/.test(recentItems)
  && /limit = LIST_PREVIEW/.test(recentItems)
  && /View more — \$\{remaining\} more/.test(recentItems)
  && /aria-expanded=\{expanded\}/.test(recentItems)
  && /data-testid=\{testId\}/.test(recentItems));
check('every oversight list uses it — no list dumps every row',
  /<RecentItems\s/.test(phantomPanel)
  && /items=\{rows \|\| \[\]\}/.test(phantomPanel)
  && !/\{\(rows \|\| \[\]\)\.map\(/.test(phantomPanel));
const listSurfaces = [
  ['src/components/CommunityHub.tsx', 5],
  ['src/components/ClassGroups/ClassGroupsWorkspace.tsx', 1],
  ['src/components/ClassGroups/StudentPortal.tsx', 4],
  ['src/components/ClientAccessCenter.tsx', 2],
  ['src/components/AdminPanel.tsx', 1],
  ['src/components/NotificationCenter.tsx', 1],
  ['src/components/PhantomControlCenter.tsx', 4],
];
for (const [file, minimum] of listSurfaces) {
  const body = src(file);
  check(`${file.split('/').pop()} lists through the shared rule`, (body.match(/<RecentItems/g) || []).length >= minimum,
    `${(body.match(/<RecentItems/g) || []).length} < ${minimum}`);
}
check('the recycle bin is not exempt — it follows the same rule',
  !/limit=\{items\.length\}/.test(src('src/components/PhantomControlCenter.tsx')));
check('the copy no longer promises "three" anywhere it used to',
  !/newest three/i.test(src('src/components/PhantomControlCenter.tsx'))
  && !/Three recent notifications/i.test(src('src/components/NotificationCenter.tsx')));

section('29. The audit trail shows real facts, never dashes');

check('the audit list reads the fields the API actually returns',
  /const auditActor = \(row: any\) => row\.actor \|\| row\.actor_label/.test(phantomPanel)
  && /row\.entityType \|\| row\.entity_type/.test(phantomPanel)
  && /row\.createdAt \|\| row\.created_at/.test(phantomPanel));
check('every row names the actor, the target and the moment',
  /\{auditActor\(row\)\} · \{auditTarget\(row\)\}/.test(phantomPanel)
  && /formatWhen\(auditWhen\(row\)\)/.test(phantomPanel));
check('a row with no entity still says what it was about instead of "—"',
  /module-wide/.test(phantomPanel)
  && !/target \{row\.entity_type \|\| '—'\}/.test(phantomPanel));
check('the audit API returns camelCase that matches it',
  /actorType: row\.actor_type, actor: row\.actor_label/.test(activitiesRoute)
  && /entityType: row\.entity_type, entityId: row\.entity_id/.test(activitiesRoute)
  && /createdAt: row\.created_at/.test(activitiesRoute));

section('30. Removals are PHANTOM decisions, decisions are race-safe, organizers hear back');

check('removal goes through the same queue and the same apply path',
  /if \(!member\.isPhantom && await modulePolicy\(c\.env\.DB, 'move_approval_mode'\) === 'approval'\) \{\n      const activity = await activityCore/.test(activitiesRoute)
  && /applyMemberRemoval\(c, member, live\[0\], request\.reason\)/.test(activitiesRoute)
  && /kind: 'remove'/.test(activitiesRoute)
  && /kind IN \('move','swap','remove'\)/.test(src('functions/lib/cgm/schema.ts')));
check('a decision is claimed before it is applied, and released if the roster refuses it',
  /UPDATE cgm_move_requests SET status = 'approved'[\s\S]{0,200}WHERE id = \? AND status = 'pending'/.test(activitiesRoute)
  && /SET status = 'pending', reviewer_label = NULL[\s\S]{0,160}applied_at IS NULL/.test(activitiesRoute)
  && /Somebody already decided this request\./.test(activitiesRoute));
check('the organizer who asked is told the outcome',
  /const notifyMoveRequester = async/.test(activitiesRoute)
  && /Your \$\{request\.kind\} request was approved/.test(activitiesRoute)
  && /Your \$\{request\.kind\} request was not approved/.test(activitiesRoute));
check('the member row shows the pending request in place',
  /moveStatus: row\.move_status \|\| null/.test(activitiesRoute)
  && /data-testid="cgm-member-move-pending"/.test(moveWorkspace)
  && /awaiting PHANTOM/.test(moveWorkspace));
check('the attention board is one statement, not one query per tab',
  /const BOARD_SQL =/.test(attentionLib2)
  && /SELECT\\n  \$\{columns\.join/.test(attentionLib2)
  && /BOARD_SQL\.match\(\/\\\?\/g\)/.test(attentionLib2));
// D1 refuses a compound SELECT with more than five terms, so the board must not
// be built as a UNION ALL chain — that is what silently zeroed every badge.
check('the board avoids a compound SELECT D1 would reject',
  !/UNION ALL\\n/.test(attentionLib2) && !/'\\n  UNION ALL/.test(attentionLib2)
  && /\$\{tab\.key\}_unseen/.test(attentionLib2)
  && /FROM cgm_phantom_attention WHERE member_profile_id = \? AND tab_key/.test(attentionLib2));
check('badges carry a screen-reader label',
  /aria-label=\{`\$\{badge\.unseen\} new \$\{badge\.unseen === 1 \? 'item' : 'items'\} in \$\{text\}`\}/.test(phantomPanel));
check('the test helper refuses a reused index number instead of lying',
  /reuses the taken index number/.test(src('scripts/cgm-tests.mjs')));

section('31. A crowded panel keeps one honest number instead of a wall of chips');

check('the section strip scrolls sideways instead of stacking twelve chips',
  /data-testid="phantom-tabstrip"/.test(phantomPanel)
  && /overflow-x-auto/.test(phantomPanel)
  && /md:flex-wrap/.test(phantomPanel)
  && /role="tablist"/.test(phantomPanel));
check('one chip carries the work still waiting across every queue',
  /data-testid="phantom-queue-chip"/.test(phantomPanel)
  && /Queues \(\{queueWaiting\}\)/.test(phantomPanel)
  && /const queueWaiting = tabQueueTotal\(attention\)/.test(phantomPanel)
  && /const QUEUE_TABS: Tab\[\] = \['applications', 'classes', 'collections', 'sensitive', 'rechoose', 'moves', 'force-get', 'disputes'\]/.test(phantomPanel));
check('the chip opens the first queue that has something waiting',
  /const openFirstQueue = \(\) => \{/.test(phantomPanel)
  && /QUEUE_TABS\.find\(\(key\) => Number\(tabBadge\(attention, key\)\?\.pending \|\| 0\) > 0\)/.test(phantomPanel)
  && /setTab\(waiting \|\| QUEUE_TABS\[0\]\)/.test(phantomPanel)
  && /onClick=\{openFirstQueue\}/.test(phantomPanel));
check('the chip and the strip announce themselves to a screen reader',
  /aria-label=\{queueWaiting/.test(phantomPanel)
  && /aria-label="PHANTOM sections"/.test(phantomPanel));

section('32. The control-center navigation carries the same numbers');

const controlCenter = src('src/components/PhantomControlCenter.tsx');
const navAttentionLib = src('functions/lib/phantom-attention.ts');

check('every navigation tab can show what arrived since PHANTOM last opened it',
  /data-testid=\{`phantom-nav-badge-\$\{id\}`\}/.test(controlCenter)
  && /data-testid=\{`phantom-nav-waiting-\$\{id\}`\}/.test(controlCenter)
  && /aria-label=\{unseen \? `\$\{label\} — \$\{unseen\} new` : label\}/.test(controlCenter));
check('opening a tab is what clears its number — not scrolling past it',
  /const openTab = async \(target: Tab\) => \{/.test(controlCenter)
  && /db\.phantom\.markNavAttentionSeen\(target\)/.test(controlCenter)
  && /if \(!section\?\.markable\) return;/.test(controlCenter));
check('Class Groups is the sum of its sections and Overview the grand total',
  /\{ key: 'classgroups', label: 'Class Groups', derive: 'class-groups' \}/.test(navAttentionLib)
  && /unseen\.set\('classgroups', Number\(board\.totalUnseen \|\| 0\)\)/.test(navAttentionLib)
  && /if \(overview\) overview\.unseen = totalUnseen;/.test(navAttentionLib));
check('the navigation counts are one statement, never a compound SELECT',
  /const NAV_SQL =/.test(navAttentionLib)
  && !/UNION ALL\n/.test(navAttentionLib)
  && /NAV_WATERMARK_PREFIX = 'nav:'/.test(navAttentionLib)
  && /cgm_phantom_attention WHERE member_profile_id = \? AND tab_key/.test(navAttentionLib));
check('the badge API is wired through the client and refuses a derived tab',
  /navAttention: async \(\) =>/.test(src('src/lib/cloudflare.ts'))
  && /markNavAttentionSeen: async \(key: string\)/.test(src('src/lib/cloudflare.ts'))
  && /app\.post\('\/api\/phantom\/attention\/:key\/seen'/.test(src('functions/[[path]].ts'))
  && /code: 'UNKNOWN_SECTION'/.test(src('functions/[[path]].ts')));
check('the class-groups panel tells the control center when a section is opened',
  /onAttentionChange\?: \(\) => void/.test(phantomPanel)
  && /onAttentionChange\?\.\(\);/.test(phantomPanel)
  && /onAttentionChange=\{loadNavAttention\}/.test(controlCenter));

section('33. Elections use every member, and every delete can be reversed');

const recycleLib = src('functions/lib/cgm/recycle.ts');
const organizerRoutes = src('functions/lib/cgm/routes-organizer.ts');

check('ALL puts the whole group on the ballot instead of waiting for volunteers',
  /const seeded = eligibleMode === 'all' \? await seedAllCandidates\(c\.env\.DB, newElectionId, groupId\) : 0;/.test(activitiesRoute)
  && /if \(Number\(candidates\[0\]\?\.c \|\| 0\) === 0 && String\(election\.eligible_mode \|\| 'all'\) === 'all'\)/.test(activitiesRoute)
  && /INSERT INTO cgm_candidates \(election_id, student_id, statement\) VALUES \(\?, \?, NULL\)/.test(activitiesRoute)
  && /const seedAllCandidates = async/.test(activitiesRoute)
  && /candidatesSeeded: seeded/.test(activitiesRoute));
check('the form states what will actually happen, with real counts',
  /ALL — \$\{groupMembers\.length\} active member\(s\) of this group will be placed on the ballot/.test(workspace)
  && /CUSTOMIZE — only the \$\{chosenIds\.size\} member\(s\) you ticked may stand/.test(workspace)
  && /CUSTOMIZE — tick exactly who may stand as a candidate\. Nothing is placed on the ballot for you\./.test(workspace));
check('hand-picked members are cleared when the group changes',
  /setChosenIds\(new Set\(\)\);\n    if \(!selectedGroupId\)/.test(workspace));
check('the ALL choice says what it does, in the form itself',
  /ALL puts every current member of the chosen group on the ballot the moment you create the election/.test(workspace)
  && /every group member goes on the ballot/.test(workspace)
  && /all \$\{seeded\} member\(s\) of the group are on the ballot/.test(workspace));
check('an election record can be deleted from the page, with a reason',
  /data-testid=\{`cgm-election-delete-\$\{election\.id\}`\}/.test(workspace)
  && /Delete election/.test(workspace)
  && /cgm\.deleteElection\(Number\(entry\.election\.id\), String\(extra\?\.reason/.test(workspace));
check('Close and Cancel stay exactly where they were',
  /onAction\('close'\)/.test(workspace) && /onAction\('cancel', \{ reason \}\)/.test(workspace));
check('the delete route snapshots the whole record before removing it',
  /app\.delete\('\/api\/cgm\/elections\/:id',/.test(activitiesRoute)
  && /\{ table: 'cgm_elections', where: 'id = \?', params: \[electionId\] \}/.test(activitiesRoute)
  && /\{ table: 'cgm_election_ballots', where: 'election_id = \?', params: \[electionId\] \}/.test(activitiesRoute)
  && /Record a reason when deleting an election\./.test(activitiesRoute));
check('the Recycle Bin reverses roster rows, members, announcements and templates too',
  /entityType: 'roster_entry'/.test(organizerRoutes)
  && /entityType: 'membership'/.test(organizerRoutes)
  && /entityType: 'announcement'/.test(activitiesRoute)
  && /entityType: 'template'/.test(activitiesRoute)
  && /entityType: 'assignment'/.test(activitiesRoute));
check('restoring is a re-insert of the snapshotted rows, once',
  /INSERT OR REPLACE INTO \$\{group\.table\}/.test(recycleLib)
  && /RESTORABLE_TABLES/.test(recycleLib)
  && /That change was already reversed\./.test(recycleLib)
  && /app\.post\('\/api\/cgm\/recycle-bin\/:id\/restore',/.test(activitiesRoute));
check('the Recycle Bin is its own page in the organizer navigation',
  /\['recycle', 'Recycle Bin', Recycle\]/.test(workspace)
  && /<RecycleArea classId=\{Number\(activeClass\.id\)\} \/>/.test(workspace)
  && /data-testid="cgm-recycle-area"/.test(workspace)
  && /data-testid=\{`cgm-recycle-restore-\$\{item\.id\}`\}/.test(workspace));
check('its list obeys the one listing rule',
  /<RecentItems\s+items=\{items\}\s+label="deleted items"\s+testId="cgm-recycle-list"/.test(workspace));

section('34. Election records open a full page, and the ballot names every candidate');

check('the elections list is compact tappable records, not an inline wall of candidates',
  /const ElectionRecordRow = /.test(workspace)
  && /<ElectionRecordRow/.test(workspace)
  && /onOpen=\{\(\) => setOpenElectionId\(Number\(entry\.election\.id\)\)\}/.test(workspace)
  && /data-testid="cgm-election-records"/.test(workspace)
  && !/<ElectionManager/.test(workspace));

check('clicking a record opens its own full page, with a way back to the list',
  /const ElectionDossier = /.test(workspace)
  && /data-testid="cgm-election-page"/.test(workspace)
  && /data-testid="cgm-election-page-back"/.test(workspace)
  && /Back to elections/.test(workspace)
  && /data-testid=\{`cgm-election-dossier-\$\{election\.id\}`\}/.test(workspace));

check('the full page carries the ballot counts, turnout, result, links and lifecycle',
  /data-testid=\{`cgm-dossier-candidate-\$\{candidate\.id\}`\}/.test(workspace)
  && /Turnout/.test(workspace)
  && /data-testid="cgm-election-result"/.test(workspace)
  && /onAction\('close'\)/.test(workspace) && /onAction\('cancel', \{ reason \}\)/.test(workspace)
  && /sign in, then straight to this ballot/.test(workspace));

check('a record never shows its candidates until the page is opened',
  (() => {
    const listStart = workspace.indexOf('const ElectionRecordRow = ');
    const listEnd = workspace.indexOf('const OpenVotingForm = ');
    const row = workspace.slice(listStart, listEnd);
    return listStart > 0 && listEnd > listStart && !/candidates\.map/.test(row) && !/vote\(s\)/.test(row);
  })());

const ballot = studentPortal.slice(studentPortal.indexOf('const ElectionVoteCard = '), studentPortal.indexOf('const MyElectionsView = '));

check('the ballot reads the name from both shapes, so no candidate row is ever blank',
  /row\.fullName \|\| row\.full_name \|\| row\.name/.test(ballot)
  && /Candidate \$\{row\.id\}/.test(ballot)
  && /fullName: String\(row\.full_name \|\| 'Candidate'\)/.test(src('functions/lib/cgm/routes-student.ts'))
  && /full_name: String\(row\.full_name \|\| 'Candidate'\)/.test(src('functions/lib/cgm/routes-student.ts')));

check('the ballot is a real radio group with a sticky confirm bar, not tiny Vote pills',
  /role=\{canVote \? 'radiogroup' : undefined\}/.test(ballot)
  && /role=\{canVote \? 'radio' : undefined\}/.test(ballot)
  && /aria-checked=\{canVote \? selected : undefined\}/.test(ballot)
  && /cgm-ballot-bar/.test(ballot) && /Cast my vote/.test(ballot)
  && /cgm-ballot-card/.test(ballot) && !/Vote<\/button>/.test(ballot));

check('a student picks first and confirms second — the choice is named on the bar',
  /chosen \? chosen\.name : 'No candidate picked yet'/.test(ballot)
  && /disabled=\{!chosen \|\| busy\}/.test(ballot)
  && /setChoice\(candidate\.id\)/.test(ballot));

check('the ballot page opens on its own with a back link to all elections',
  /data-testid="cgm-student-ballot-page"/.test(studentPortal)
  && /data-testid="cgm-ballot-back"/.test(studentPortal)
  && /All my elections/.test(studentPortal)
  && /data-testid=\{`cgm-student-election-\$\{row\.id\}`\}/.test(studentPortal)
  && /Tap an election to open its ballot full page\./.test(studentPortal));

check('an already-voted ballot says so plainly and cannot be voted twice',
  /data-testid="cgm-ballot-voted"/.test(ballot)
  && /Anonymous ballot — nobody, not even the organizer, can see who you chose\./.test(ballot)
  && /One vote per member\./.test(ballot));

check('the ballot is mobile-first CSS: full-width cards, thumb-height targets, a sticky bar',
  /\.cgm-ballot-card \{[\s\S]{0,400}min-height: 4\.25rem/.test(css)
  && /\.cgm-ballot-bar \{[\s\S]{0,300}position: sticky;/.test(css)
  && /env\(safe-area-inset-bottom\)/.test(css)
  && /\.cgm-record-row \{[\s\S]{0,300}min-height: 3\.5rem/.test(css)
  && /@media \(max-width: 420px\) \{[\s\S]{0,400}\.cgm-ballot-bar \{[\s\S]{0,200}position: fixed;/.test(css)
  && /\[data-testid\^="cgm-election-dossier-"\] \.mini-button[\s\S]{0,200}min-height: 2\.75rem/.test(css));

check('the record rows and the student list share the same thumb-sized hit area',
  /className="cgm-record-row"/.test(workspace) && /className="cgm-record-row"/.test(studentPortal));

section('35. Passkeys are tracked, issued and handed out as one-time links');

const passkeyRoutes = src('functions/lib/cgm/routes-passkeys.ts');
const linkPage = src('src/components/ClassGroups/PasskeyLinkPage.tsx');

check('the hamburger carries a Passkeys page for the organizer',
  /\['passkeys', 'Passkeys', KeyRound\]/.test(workspace)
  && /case 'passkeys': return can\('view_roster'\);/.test(workspace)
  && /area === 'passkeys' && can\('view_roster'\) && <PasskeysArea/.test(workspace)
  && /const PasskeysArea = /.test(workspace));

check('it tracks every member: passkey, sign-in, devices, attempts, lock, request, link',
  /passkeyDesk: \(classId: number\) => memberCall\(`\/api\/cgm\/classes\/\$\{classId\}\/passkeys`\)/.test(src('src/lib/cgm.ts'))
  && /passkeyHint/.test(passkeyRoutes) && /liveSessions/.test(passkeyRoutes)
  && /failedAttempts/.test(passkeyRoutes) && /lockedUntil/.test(passkeyRoutes)
  && /last_login_at/.test(passkeyRoutes) && /last_issued_at/.test(passkeyRoutes));

check('the desk is a list of tappable members that opens a full page with a way back',
  /data-testid="cgm-passkey-members"/.test(workspace)
  && /data-testid=\{`cgm-passkey-member-\$\{student\.studentId\}`\}/.test(workspace)
  && /data-testid=\{`cgm-passkey-member-page-\$\{open\.studentId\}`\}/.test(workspace)
  && /data-testid="cgm-passkey-member-back"/.test(workspace)
  && /Back to passkeys/.test(workspace));

check('the organizer can issue a passkey on the spot, and it is shown exactly once',
  /data-testid="cgm-passkey-issue-now"/.test(workspace)
  && /data-testid="cgm-passkey-issued-now"/.test(workspace)
  && /shown only now/.test(workspace)
  && /rotatePasskey: \(classId: number, studentId: number, reason\?: string\)/.test(src('src/lib/cgm.ts'))
  && /app\.post\('\/api\/cgm\/classes\/:id\/passkeys\/:studentId\/rotate'/.test(passkeyRoutes));

check('a lock can be seen and cleared from the desk',
  /data-testid="cgm-passkey-unlock"/.test(workspace)
  && /unlockPasskey: \(classId: number, studentId: number\)/.test(src('src/lib/cgm.ts'))
  && /app\.post\('\/api\/cgm\/classes\/:id\/passkeys\/:studentId\/unlock'/.test(passkeyRoutes));

check('a ONE-TIME link can be generated for one individual member, with an expiry the organizer picks',
  /data-testid="cgm-passkey-make-link"/.test(workspace)
  && /createPasskeyLinks: \(classId: number, body: \{ studentId\?: number; studentIds\?: number\[\]; expiresInHours\?: number; note\?: string \}\)/.test(src('src/lib/cgm.ts'))
  && /app\.post\('\/api\/cgm\/classes\/:id\/passkeys\/links'/.test(passkeyRoutes)
  && /Expires in 1 hour[\s\S]{0,400}Expires in 30 days/.test(workspace)
  && /works <span className="font-bold">once<\/span>/.test(workspace));

check('the link needs no approval: the student opens it and the passkey is generated there and then',
  /app\.post\('\/api\/cgm\/passkey-links\/:code\/redeem'/.test(src('functions/lib/cgm/routes-student.ts'))
  && /redeemPasskeyLink: \(code: string\)/.test(src('src/lib/cgm.ts'))
  && /data-testid="cgm-passkey-link-generate"/.test(linkPage)
  && /Generate my new passkey/.test(linkPage)
  && /data-testid="cgm-passkey-link-issued"/.test(linkPage)
  && /#passkey-link\//.test(src('src/App.tsx')));

check('the link is single-use by construction — a conditional UPDATE decides the winner',
  /UPDATE cgm_passkey_links SET used_at = CURRENT_TIMESTAMP, used_ip_hash = \?/.test(src('functions/lib/cgm/routes-student.ts'))
  && /WHERE id = \? AND used_at IS NULL AND revoked_at IS NULL/.test(src('functions/lib/cgm/routes-student.ts'))
  && /AND expires_at > strftime\('%Y-%m-%d %H:%M:%S', 'now'\)/.test(src('functions/lib/cgm/routes-student.ts'))
  && /link_used/.test(src('functions/lib/cgm/routes-student.ts')));

check('the raw link code is never stored — only its hash — and the schema keeps the table',
  /const linkCodeHash = \(raw: unknown\) => sha256Hex\(`cgm-passkey-link:\$\{normaliseLinkCode\(raw\)\}`\)/.test(passkeyRoutes)
  && /code_hash TEXT NOT NULL UNIQUE/.test(src('functions/lib/cgm/schema.ts'))
  && /CREATE TABLE IF NOT EXISTS cgm_passkey_links/.test(passkeyRoutes)
  && /ensurePasskeyLinkSchema/.test(src('functions/lib/cgm/routes-student.ts')));

check('the organizer regulates links: expiry, one live link per member, revoke with a reason, and the list shows real states',
  /expiresInHours/.test(passkeyRoutes)
  && /Superseded by a newer link/.test(passkeyRoutes)
  && /app\.post\('\/api\/cgm\/classes\/:id\/passkeys\/links\/:linkId\/revoke'/.test(passkeyRoutes)
  && /data-testid=\{`cgm-passkey-link-revoke-\$\{link\.id\}`\}/.test(workspace)
  && /\['live', 'used', 'expired', 'revoked'\]|state === 'live' \? 'bg-emerald-100/.test(workspace)
  && /data-testid="cgm-passkey-links"/.test(workspace));

check('every passkey change is on the record with real names, and the lists obey the latest-five rule',
  /action: 'cgm\.passkey\.link_created'/.test(passkeyRoutes)
  && /action: 'cgm\.passkey\.link_revoked'/.test(passkeyRoutes)
  && /action: 'cgm\.passkey\.rotated_by_organizer'/.test(passkeyRoutes)
  && /action: 'cgm\.passkey\.link_redeemed'/.test(src('functions/lib/cgm/routes-student.ts'))
  && /<RecentItems[\s\S]{0,200}testId="cgm-passkey-history-more"/.test(workspace)
  && /testId="cgm-passkey-links-more"/.test(workspace)
  && /testId="cgm-passkey-members-more"/.test(workspace));

check('the passkey desk and the link page are mobile-first',
  /className="cgm-record-row"/.test(workspace)
  && /cgm-ballot-hero/.test(workspace)
  && /cgm-ballot-hero/.test(linkPage)
  && /!\?rounded-xl !py-3|!rounded-xl !py-3/.test(workspace)
  && /className="cgm-primary-button mt-4 w-full/.test(linkPage)
  && /viewport/.test(linkPage) === false); // no second viewport meta is introduced

check('a student cannot reach the organizer desk, and the link page needs no session',
  /requireClassPermission\(c, member, classId, 'view_roster'\)/.test(passkeyRoutes)
  && /requireClassPermission\(c, member, classId, 'edit_roster'\)/.test(passkeyRoutes)
  && !/studentSession\.read\(\)/.test(linkPage)
  && /cgmStudent\.passkeyLinkInfo\(code\)/.test(linkPage));

check('the desk re-reads when the organizer comes back from a member page', (() => {
  const back = workspace.indexOf('data-testid="cgm-passkey-member-back"');
  if (back < 0) return false;
  const handler = workspace.slice(back, back + 700);
  return /setOpenStudentId\(null\)/.test(handler) && /void load\(\)/.test(handler);
})(), 'the way back out of a member page must refetch, or a link the student just used still reads "live"');

check('a time still ahead of us is not printed as "just now" (link expiry)', (() => {
  const fn = workspace.indexOf('const formatWhen = ');
  if (fn < 0) return false;
  const body = workspace.slice(fn, fn + 900);
  return /if \(minutes <= -1\)/.test(body) && /`in \$\{ahead\}m`/.test(body) && /`in \$\{Math\.round\(ahead \/ 60\)\}h`/.test(body);
})(), 'expires_at sits in the future, so it must read "in 3h", never "just now"');

// ---------------------------------------------------------------------------
// 36. The passkey desk is searchable, and the reveal overlay cannot be bled
//     through by the page behind it
// ---------------------------------------------------------------------------
section('36. Passkey desk search + a reveal overlay that owns the screen');

check('the passkey desk carries its own search bar (76 members is not a browse list)',
  /data-testid="cgm-passkey-search"/.test(workspace)
  && /data-testid="cgm-passkey-search-input"/.test(workspace)
  && /aria-label="Search members"/.test(workspace)
  && /placeholder="Search name, index number, passkey or state…"/.test(workspace)
  && /const \[query, setQuery\] = useState\(''\)/.test(workspace));

check('the search matches name, index number, passkey mark AND the state the desk shows',
  /const memberText = \(student: any\) => \{/.test(workspace)
  && /student\.passkeyHint \|\| ''\} \$\{state\}/.test(workspace)
  && /student\.lockedUntil \? 'locked' : 'unlocked'/.test(workspace)
  && /student\.passkeyHint \? 'has passkey' : 'no passkey'/.test(workspace)
  && /student\.link \? 'one-time link live' : ''/.test(workspace)
  && /words\.every\(\(word\) => memberText\(student\)\.includes\(word\)\)/.test(workspace));

check('the filtered list is what renders, with a live count and a one-tap clear',
  /items=\{matched\}/.test(workspace)
  && /data-testid="cgm-passkey-search-count"/.test(workspace)
  && /data-testid="cgm-passkey-search-clear"/.test(workspace)
  && /data-testid="cgm-passkey-search-empty"/.test(workspace)
  && workspace.includes('No member matches “{query.trim()}”.'));

check('the state badge is declared BEFORE the search reads it (no use-before-init)',
  workspace.indexOf('const flag = (student: any) =>') > -1
  && workspace.indexOf('const flag = (student: any) =>') < workspace.indexOf('const memberText = (student: any) =>')
  && workspace.indexOf('const matched =') > workspace.indexOf('const flag = (student: any) =>'));

check('the reveal is portalled to <body> — no ancestor can clip it into a small card',
  /import \{ createPortal \} from 'react-dom'/.test(reveal)
  && /return createPortal\(overlay, document\.body\)/.test(reveal)
  && /data-testid="cgm-random-reveal"/.test(reveal));

check('the reveal backdrop is FIXED, so it cannot scroll away and let the page show through',
  /pointer-events-none fixed inset-0 bg-gradient-to-b/.test(reveal)
  && !/<div className="absolute inset-0 bg-gradient-to-b/.test(reveal)
  && /overflow-x-hidden overscroll-contain/.test(reveal));

check('the page behind is frozen while the reveal is open (body scroll locked, then restored)',
  /body\.style\.overflow = 'hidden'/.test(reveal)
  && /body\.style\.overscrollBehavior = 'contain'/.test(reveal)
  && /body\.style\.overflow = previousOverflow/.test(reveal));

check('on a short screen the result panel is scrolled into view when the draw lands',
  /const resultRef = useRef<HTMLDivElement \| null>\(null\)/.test(reveal)
  && /if \(panelBox\.top < surfaceBox\.top \|\| panelBox\.bottom > surfaceBox\.bottom\)/.test(reveal)
  && /panel\.scrollIntoView\(\{ block: 'center'/.test(reveal));

// ---------------------------------------------------------------------------
// 37. Printed records: one letterhead for Print, PDF and PNG
// ---------------------------------------------------------------------------
section('37. Every printed record carries the CODE Rx letterhead');

const printEngine = src('src/lib/cgmPrint.ts');
const docBuilders = src('src/lib/cgmDocs.ts');
const groupSheetLib = src('src/lib/groupSheet.ts');

check('the election record offers Print, PDF and PNG from the record itself',
  /cgm-election-export-/.test(workspace) && /cgm-election-print-/.test(workspace)
  && /cgm-election-pdf-/.test(workspace) && /cgm-election-png-/.test(workspace)
  && /downloadPrintPdf/.test(workspace) && /downloadPrintPng/.test(workspace) && /printPrintDoc/.test(workspace));

check('the letterhead is the society mark on the LEFT and the class & grouping mark on the RIGHT',
  /PRINT_MARKS = \{\s*codeRx: '\/CODE%20RX11\.png',\s*classGroups: '\/CGP\.jpg'/.test(printEngine)
  && /CODE Rx SOCIETY/.test(printEngine) && /Class & Group Management/.test(printEngine)
  && printEngine.indexOf('PRINT_MARKS.codeRx') < printEngine.indexOf('PRINT_MARKS.classGroups'));

check('the marks are real embedded images in the PDF, not coloured rectangles',
  /\/Subtype \/Image/.test(printEngine) && /\/Filter \/DCTDecode/.test(printEngine)
  && /codeRxJpeg/.test(printEngine) && /classGroupsJpeg/.test(printEngine) && /embedJpeg/.test(printEngine));

check('the footer always names the organizer AND PHANTOM, with class, date and page',
  /export const preparedBy/.test(printEngine) && /PHANTOM oversight \(Code Rx Society\)/.test(printEngine)
  && /Code Rx Society oversight/.test(printEngine)
  && /Page \$\{page\} of \$\{pages\}/.test(printEngine)
  && /footerLines/.test(printEngine) && /doc\.classCode/.test(printEngine));

check('the letters are issued with a real date and a document reference',
  /printDate\(doc\.issuedAt\)/.test(printEngine) && /Document ref/.test(printEngine)
  && /documentFileName/.test(printEngine));

check('an election record prints VOTED and NOT VOTED, the result first, the ballot bars and the links',
  /'Not voted'/.test(docBuilders) && /'Voted'/.test(docBuilders)
  && /kind: 'hero'/.test(docBuilders) && /kind: 'bars'/.test(docBuilders)
  && /Ballot — \$\{rows\.length\}/.test(docBuilders)
  && /student-vote\/\$\{election\?\.id\}/.test(docBuilders)
  && /leader-apply\/\$\{election\?\.id\}/.test(docBuilders));

check('the group sheet uses the same letterhead and footer (class mark, organizer, group link)',
  /loadPrintBrand/.test(groupSheetLib) && /PRINT_MARKS\.codeRx/.test(groupSheetLib)
  && /PRINT_MARKS\.classGroups/.test(groupSheetLib) && /sheetFooter/.test(groupSheetLib)
  && /preparedBy/.test(groupSheetLib) && /GROUP LINK/.test(groupSheetLib));

check('the organizer and the class are real values, never placeholders',
  /getUser\(\)\?\.name \|\| memberAuth\.getUser\(\)\?\.email/.test(workspace)
  && /className: String\(activeClass\.name/.test(workspace)
  && /classCode: activeClass\.code/.test(workspace));

check('the print sheet is a real A4 document on white paper, with the footer in the flow',
  /@page \{ size: A4/.test(printEngine) && /class="foot"/.test(printEngine)
  && /html, body \{ background: #ffffff; \}/.test(printEngine)
  // A fixed footer repeats on every printed page in Chrome and lands on top of
  // the closing notes; the sheet closes with its footer instead.
  && !/position: fixed/.test(printEngine)
  && /\.foot \{ margin-top/.test(printEngine));

// ---------------------------------------------------------------------------
// 38. "Leave out candidates with no votes" — an option, off by default
// ---------------------------------------------------------------------------
section('38. The printed ballot can leave out candidates with no votes');

check('the export card offers the choice as a real checkbox, not a hidden default',
  /data-testid=\{`cgm-election-only-votes-\$\{election\.id\}`\}/.test(workspace)
  && /type="checkbox"/.test(workspace)
  && /data-testid=\{`cgm-election-only-votes-input-\$\{election\.id\}`\}/.test(workspace));

check('the choice starts OFF, so the default print is still the whole ballot',
  /const \[onlyVoted, setOnlyVoted\] = useState\(false\)/.test(workspace));

check('the choice is carried into the document builder on every output',
  /onlyVotedCandidates: onlyVoted/.test(workspace)
  && /const buildDoc = \(\) => buildElectionRecordDoc\(\{[\s\S]{0,400}?onlyVotedCandidates: onlyVoted/.test(workspace)
  && /printPrintDoc\(document_\)/.test(workspace) && /downloadPrintPdf\(document_\)/.test(workspace)
  && /downloadPrintPng\(document_\)/.test(workspace));

check('the control explains itself: how many print, how many are left out, and that the counts hold',
  /Leave out candidates with no votes/.test(workspace)
  && /The printed ballot shows \$\{votedCandidates\} of \$\{rows\.length\}/.test(workspace)
  && /Voted and not-voted numbers never change/.test(workspace));

check('with no votes cast the option is disabled rather than printing an empty ballot',
  /disabled=\{Boolean\(exporting\) \|\| votedCandidates === 0\}/.test(workspace)
  && /No candidate has a vote yet/.test(workspace));

check('the export note reports the ballot scope it just printed',
  /Ballot: \$\{votedCandidates\} of \$\{rows\.length\}/.test(workspace)
  && /left out and counted/.test(workspace));

// ---------------------------------------------------------------------------
// 39. Refresh refreshes (and keeps the tab); the tab survives a reload
// ---------------------------------------------------------------------------
section('39. Refresh reloads the open tab, and reloading reopens it');

check('the address carries the tab, the class and the activity',
  /parseWorkspaceNav/.test(workspace) && /rememberWorkspaceNav/.test(workspace)
  && /buildWorkspaceHash/.test(workspace) === false // it goes through rememberWorkspaceNav
  && /rememberWorkspaceNav\(\{ area, classId: activeClassId, activityId \}\)/.test(workspace));

check('a browser reload reopens the tab instead of the overview',
  /useState\(\(\) => parseWorkspaceNav/.test(workspace)
  && /const \[area, setAreaState\] = useState<Area>/.test(workspace)
  && /window\.addEventListener\('hashchange', onHashChange\)/.test(workspace));

check('changing tab writes the new tab down (and drops the old activity)',
  /const setArea = \(next: Area\) => \{[\s\S]{0,220}?rememberWorkspaceNav\(\{ area: next, classId: activeClassId, activityId: null \}\)/.test(workspace));

check('picking an activity writes it down too, so the tab reopens on it',
  /const pickActivity = \(next: number \| null\) => \{/.test(workspace)
  && /rememberWorkspaceNav\(\{ area, classId: activeClassId, activityId: next \}\)/.test(workspace)
  && /initialActivityId\?: number \| null; onActivityChange\?: \(id: number \| null\) => void/.test(workspace));

check('switching class drops the activity of the class you left',
  /if \(previousClass\.current !== activeClassId\) \{[\s\S]{0,200}?setActivityId\(null\)/.test(workspace));

check('Refresh re-reads the workspace AND makes the open tab re-read its data',
  /const refreshEverything = useCallback\(async \(\) => \{/.test(workspace)
  && /await refresh\(\); \} finally \{\s*setRefreshNonce\(\(value\) => value \+ 1\)/.test(workspace)
  && /<div key=\{\`\$\{area\}-\$\{activeClassId \?\? 0\}-\$\{refreshNonce\}\`\}/.test(workspace));

check('Refresh never changes the tab, the class or the activity',
  /onClick=\{\(\) => \{ void refreshEverything\(\); \}\}/.test(workspace)
  && !/onClick=\{\(\) => \{ void refreshEverything\(\); \}\}[\s\S]{0,120}?setArea\(/.test(workspace));

check('the PHANTOM oversight section is in the address too, so a reload keeps it',
  /window\.location\.hash\)\.replace\('#class-groups\/phantom'/.test(phantom)
  && /window\.history\.replaceState\(null, '', `#class-groups\/phantom\/\$\{next\}`\)/.test(phantom));

check('the PHANTOM Refresh reloads the open section (never the overview) and shows it is working',
  /const refreshTab = useCallback\(async \(\) => \{/.test(phantom)
  && /await Promise\.all\(\[loadOverview\(\), loadTab\(tab\), loadAttention\(\)\]\)/.test(phantom)
  && /data-testid="cgm-phantom-refresh"/.test(phantom)
  && /aria-busy=\{refreshing\}/.test(phantom));

check('Refresh shows it is working (disabled + spinning) instead of looking dead',
  /data-testid="cgm-refresh"/.test(workspace) && /aria-busy=\{refreshing\}/.test(workspace)
  && /animate-spin/.test(workspace) && /disabled=\{refreshing\}/.test(workspace));

// ===========================================================================
section('40. Sign-in is remembered, and the organizer agenda reaches every student');
// ===========================================================================
const authModal = src('src/components/AuthModal.tsx');
const rememberedStore = src('src/lib/cgmRemember.ts');
const memberClient = src('src/lib/cloudflare.ts');
const authLib = src('functions/lib/auth.ts');
const cgmService = src('functions/lib/cgm/service.ts');

check('a member stays signed in until they sign out: the browser keeps the session in localStorage and the toggle asks for exactly that',
  /const TOKEN_KEY = 'codeRx_token'/.test(memberClient)
  && /store\.setItem\(key, value\)/.test(memberClient)
  && /codeRx_rememberMe/.test(memberClient)
  && /export const isRememberMe = \(\): boolean => \{\s*try \{ return localStorage\.getItem\(REMEMBER_KEY\) !== 'off';/.test(memberClient));
check('the member token lives a year on the server, not a week',
  /TOKEN_TTL_SECONDS = 60 \* 60 \* 24 \* 365/.test(authLib));
check('a signed-in student is never logged out by a deadline — only Sign out ends it',
  /STUDENT_SESSION_TTL_HOURS = 24 \* 365 \* 100/.test(cgmService)
  // A sign-in also lifts any older, shorter deadline off the live sessions.
  && /UPDATE cgm_student_sessions SET expires_at = \? WHERE student_id = \? AND revoked_at IS NULL/.test(cgmService));
check('signing out still ends it immediately, whatever the deadline says',
  /export const revokeStudentSessions/.test(cgmService)
  && /SET revoked_at = CURRENT_TIMESTAMP/.test(cgmService));
check('the sign-in dialog carries a Remember me toggle that starts ON every time it opens',
  /auth-remember-me/.test(authModal) && /role="switch"/.test(authModal)
  && /const \[rememberMe, setRememberMeState\] = useState\(true\)/.test(authModal)
  && /setRememberMeState\(true\);/.test(authModal)
  && /auth\.login\(formData\.email, formData\.password, rememberMe\)/.test(authModal));
check('the toggle says what it does in plain words',
  /stay signed in on this device until you sign out/.test(authModal)
  && /signed out when this tab closes/.test(authModal));
check('a sign out still clears both stores, so nobody stays signed in by accident',
  /logout: \(\) => \{\s*setToken\(null\);\s*setStoredUser\(null\);/.test(memberClient)
  && /const writeStore = \(key: string, value: string \| null\) =>/.test(memberClient));

// --- the agenda the organizer sets reaches every member of the group -------
check('the topic + numbered agenda sit at the TOP of the activity page, before "My group"',
  /data-testid="cgm-student-topic-block"/.test(studentPortal)
  && /data-testid="cgm-student-my-group"/.test(studentPortal)
  && studentPortal.indexOf('data-testid="cgm-student-topic-block"') < studentPortal.indexOf('data-testid="cgm-student-my-group"')
  && /\{topicAgendaBlock\(String\(myGroup\.topic \|\| ''\), String\(myGroup\.agenda \|\| ''\), 'cgm-student-topic'\)\}/.test(studentPortal));
check('the agenda is a plain numbered list through one shared panel — no toggle, nothing to click',
  /const GroupAgendaPanel = \(\{ agenda, topic \}/.test(studentPortal)
  && /const topicAgendaBlock = \(topic: string, agenda: string, topicTestId: string\)/.test(studentPortal)
  && /<ol className="mt-2 space-y-1\.5" data-testid="cgm-topic-agenda-lines">/.test(studentPortal)
  && /cgm-topic-agenda-empty/.test(studentPortal)
  && !/<TopicAgendaIdea /.test(studentPortal)
  && !/cgm-topic-agenda-idea-panel/.test(studentPortal));
check('the agenda is visible with no click at all: no button, no aria-expanded, no collapsed state',
  !/Lightbulb/.test(studentPortal.slice(studentPortal.indexOf('const GroupAgendaPanel'), studentPortal.indexOf('const GroupChangeTip')))
  && !/<button[^>]*cgm-topic-agenda/.test(studentPortal)
  && /the agenda is simply there/.test(studentPortal));
check('the WhatsApp join page carries the same topic + agenda, above the QR and the members',
  /cgm-student-whatsapp-topic-block/.test(studentPortal)
  && studentPortal.indexOf('data-testid="cgm-student-whatsapp-page"') < studentPortal.indexOf('data-testid="cgm-student-whatsapp-topic-block"')
  && studentPortal.indexOf('data-testid="cgm-student-whatsapp-topic-block"') < studentPortal.indexOf('<QrBlock', studentPortal.indexOf('data-testid="cgm-student-whatsapp-topic-block"'))
  && !/cgm-student-topic-card/.test(studentPortal)
  && !/Our topic &amp; agenda/.test(studentPortal));
// --- Remember me remembers the ACCOUNT, and the account is not a credential --
check('the device keeps a list of the accounts that signed in, newest first',
  /codeRx_cgmRememberedAccounts/.test(rememberedStore)
  && /export const listRememberedAccounts/.test(rememberedStore)
  && /export const lastRememberedAccount/.test(rememberedStore)
  && /MAX_ACCOUNTS = 6/.test(rememberedStore));
check('the remembered account is the identifier only — the passkey is never written down',
  /identifier: string;/.test(rememberedStore)
  && /label: string;/.test(rememberedStore)
  // Only the two comments above may say the word; no field stores one.
  && !/passkey\s*[:?]/.test(rememberedStore)
  && !/verifier/i.test(rememberedStore)
  && /Storing the passkey would make a stolen device a stolen account/.test(rememberedStore));
check('signing out never forgets the account; only the toggle (or the forget button) does',
  /forgetRememberedAccount/.test(rememberedStore) && /forgetAllRememberedAccounts/.test(rememberedStore)
  && /Signing out does NOT erase the account list/.test(rememberedStore)
  && !/studentSession\.clear\(\)[\s\S]{0,80}forgetAllRememberedAccounts/.test(studentPortal));
check('the account is remembered only AFTER the server accepted the credentials',
  (() => {
    // The remember call must sit BELOW the login call, never above it, so a
    // refused sign-in can never write an account down.
    const loginAt = studentPortal.indexOf('const data = await cgmStudent.login(');
    const rememberAt = studentPortal.indexOf('rememberAccount({', loginAt);
    return loginAt > 0 && rememberAt > loginAt
      && rememberAt - loginAt < 1400
      && !/rememberAccount\(\{[\s\S]{0,200}?await cgmStudent\.login/.test(studentPortal);
  })());
check('a returning student lands on tiles that fill the identifier, not a search for it',
  /cgm-remembered-accounts/.test(studentPortal)
  && /cgm-remembered-account-\$\{account\.key\}/.test(studentPortal)
  && /const \[identifier, setIdentifier\] = useState\(\(\) => lastRememberedAccount\(\)\?\.identifier \|\| ''\)/.test(studentPortal));
check('the passkey field has an eye button, off by default, that only reveals what was typed',
  /cgm-student-passkey-eye/.test(studentPortal)
  && /type=\{showPasskey \? 'text' : 'password'\}/.test(studentPortal)
  && /const \[showPasskey, setShowPasskey\] = useState\(false\)/.test(studentPortal)
  && /aria-pressed=\{showPasskey\}/.test(studentPortal));
check('the student sign-in screen carries the same Remember me toggle, also starting ON',
  /cgm-student-remember-me/.test(studentPortal) && /role="switch"/.test(studentPortal)
  && /const \[rememberMe, setRememberMeState\] = useState\(true\)/.test(studentPortal)
  && /setStudentRemembered\(rememberMe\)/.test(studentPortal)
  && /isStudentRemembered/.test(client) && /STUDENT_REMEMBER_KEY/.test(client));
check('the student session write honours the toggle and never leaves a copy in the other store',
  /\(remember \? localStorage : sessionStorage\)\.setItem\(STUDENT_SESSION_KEY/.test(client)
  && /\(remember \? sessionStorage : localStorage\)\.removeItem\(STUDENT_SESSION_KEY/.test(client));

section('41. A leader gets a real console for their own group');

// The catalogue is the contract: one list, enforced by the server.
check('the leader capabilities cover the work a group actually needs doing',
  ['view_members', 'send_announcements', 'edit_topic', 'notify_members', 'coordinate',
    'assist_attendance', 'view_attendance', 'request_member_additions', 'add_members',
    'request_member_removals', 'remove_members', 'manage_whatsapp', 'report_issues']
    .every((key) => new RegExp(`'${key}'`).test(cgmCoreSrc)));
check('every capability has a human label and a one-line hint for the organizer',
  /LEADER_PERMISSION_LABELS/.test(cgmCoreSrc) && /LEADER_PERMISSION_HINTS/.test(cgmCoreSrc));
check('a freshly appointed leader starts equipped, not empty-handed',
  /leaderPermissions: \[[\s\S]{0,400}'edit_topic'[\s\S]{0,400}'notify_members'/.test(cgmCoreSrc));

// Server-side enforcement, from the session — never from the request body.
check('the seat is resolved from the student session and the group only',
  /leaderSeatFor = async \(/.test(leaderCoreSrc)
  && /l.student_id = \? AND l.group_id = \? AND l.status = 'active'/.test(leaderCoreSrc));
check('every leader route re-reads the seat permissions on each request',
  // One gate function per route, with the capability named at the call site.
  /permissionOr403 = \(c: any, seat: any, permission: any\)/.test(leaderRoutesSrc)
  && /if \(leaderHas\(seat, permission\)\) return null/.test(leaderRoutesSrc)
  && /permissionOr403\(c, seat, 'edit_topic'\)/.test(leaderRoutesSrc)
  && /permissionOr403\(c, seat, 'send_announcements'\)/.test(leaderRoutesSrc)
  && /permissionOr403\(c, seat, 'notify_members'\)/.test(leaderRoutesSrc)
  && /permissionOr403\(c, seat, 'coordinate'\)/.test(leaderRoutesSrc)
  && /permissionOr403\(c, seat, 'assist_attendance'\)/.test(leaderRoutesSrc)
  && /leaderHas\(seat, 'view_members'\)/.test(leaderRoutesSrc));
check('a refused capability answers 403 with the reason, never a silent no-op',
  /does not include/.test(leaderRoutesSrc) && /'You are not an active leader of this group/.test(leaderRoutesSrc));
check('an assistant can never be granted the direct membership capabilities',
  /ASSISTANT_LEADER_PERMISSIONS/.test(activityRoutesSrc)
  && /appointment.role === 'assistant'/.test(activityRoutesSrc)
  && /allowed.has\(permission\)/.test(activityRoutesSrc)
  && /ASSISTANT_LEADER_PERMISSIONS: LeaderPermission\[\] = \[/.test(cgmCoreSrc));
check('a leader can only mark attendance for their own group’s members',
  /allowed.has\(studentId\)/.test(leaderRoutesSrc) && /belongs to another group/.test(leaderRoutesSrc));
check('a leader can never remove themselves out of their own seat',
  /cannot remove yourself/.test(leaderRoutesSrc));

// The leader console UI.
check('the portal carries a leader console section, gated on holding a seat',
  /'My group \(leader\)'/.test(studentPortal) && /section === 'leader'/.test(studentPortal)
  && /leaderSeatCount/.test(studentPortal) && /cgm-continue-leader/.test(studentPortal));
check('the console renders one panel per capability and hides the rest',
  /data-testid="cgm-leader-console"/.test(leaderConsole)
  && /panels.filter\(\(entry\) => entry.allowed\)/.test(leaderConsole)
  && /cgm-leader-tab-\$\{entry.key\}/.test(leaderConsole)
  && /key: 'plan'/.test(leaderConsole) && /key: 'attendance'/.test(leaderConsole));
check('the console explains what was NOT granted instead of hiding the gap',
  /cgm-leader-withheld/.test(leaderConsole) && /Not granted to you/.test(leaderConsole));
check('the leader edits the topic and agenda with the same shape students see',
  /cgm-leader-plan-form/.test(leaderConsole) && /cgm-leader-agenda/.test(leaderConsole)
  && /leaderSaveTopic/.test(client));
check('the leader announces, messages, books meetings and raises requests',
  /leaderAnnounce/.test(client) && /leaderNotify/.test(client)
  && /leaderScheduleMeeting/.test(client) && /leaderRequest/.test(client)
  && /cgm-leader-request-form/.test(leaderConsole));
check('the console tells the leader when their organizer reviews announcements first',
  /announcementMode === 'direct'/.test(leaderConsole) && /reviews group announcements first/.test(leaderConsole));

// The organizer side: a REAL permission editor, not a one-click narrowing.
check('the organizer edits every capability of one seat, with labels and hints',
  /LeaderPermissionsEditor/.test(workspace) && /cgm-leader-permission-editor/.test(workspace)
  && /cgm-leader-permission-\$\{entry.key\}/.test(workspace) && /Save permissions/.test(workspace));
check('the old blind “Narrow permissions” shortcut is gone',
  !/onClick=\{async \(\) => \{ await cgm\.updateLeaderPermissions/.test(workspace)
  && !/\['view_members', 'coordinate'\]/.test(workspace));
check('the editor reads its catalogue from the server, not a hard-coded list',
  /cgm.leaderPermissionCatalogue\(\)/.test(workspace) && /setLeaderPermissions/.test(client)
  && /data.permissions/.test(workspace));
check('assistants only see the assistant-safe capabilities in the editor',
  /appointment.role !== 'assistant' \|\| entry.assistant/.test(workspace));
check('a leader can ask their organizer to OPEN a tool the seat does not hold',
  /key: 'access'/.test(leaderConsole) === false // 'access' is a request kind, not a tab
  && /value="access"/.test(leaderConsole) && /Ask for a tool to be opened/.test(leaderConsole)
  && /cgm-leader-request-tool/.test(leaderConsole) && /data\.seat\.withheld/.test(leaderConsole)
  && /kind: requestKind/.test(leaderConsole) && /permission: requestKind === 'access' \? requestTool : undefined/.test(leaderConsole)
  && /permission\?: string/.test(client));
check('the Ask-the-organizer tab is reachable even with no tool at all',
  /key: 'requests', text: 'Ask the organizer', icon: MessageSquarePlus, allowed: true/.test(leaderConsole));
check('the organizer sees which tool is being asked for, and approves by opening it',
  /requestedPermissionLabel/.test(workspace) && /cgm-leader-request-tool-label/.test(workspace)
  && /Opens: \{request\.requestedPermissionLabel\}/.test(workspace)
  && /request\.kind === 'access' \? 'Open this tool' : 'Approve'/.test(workspace));
check('approving a tool request grants it on the seat, not on a copy',
  /permission_granted_on_request/.test(activityRoutesSrc)
  && /permissions_json/.test(activityRoutesSrc) && /requested_permission/.test(activityRoutesSrc));
check('the organizer decides leader requests from the Leadership tab',
  /cgm-leader-requests-panel/.test(workspace) && /decideLeaderRequest/.test(client)
  && /decideLeaderRequest\(Number\(request.id\)/.test(workspace));
check('the activity form chooses the leader defaults for that activity',
  /cgm-act-leader-permissions/.test(workspace) && /config.leaderPermissions = form.leaderPermissions/.test(workspace));

// Backend routes the console depends on actually exist.
for (const endpoint of [
  '/api/cgm/student/leadership', '/api/cgm/student/leader/groups/:id',
  '/api/cgm/student/leader/groups/:id/announcements', '/api/cgm/student/leader/groups/:id/notify',
  '/api/cgm/student/leader/groups/:id/meetings', '/api/cgm/student/leader/groups/:id/attendance',
  '/api/cgm/student/leader/groups/:id/members', '/api/cgm/student/leader/groups/:id/requests',
  '/api/cgm/leadership/permissions',
]) {
  const haystack = `${leaderRoutesSrc}\n${activityRoutesSrc}`;
  check(`${endpoint} is registered server-side`, haystack.includes(`'${endpoint}'`));
}
check('the leader routes are mounted in the module registration',
  src('functions/class-group-routes.ts').includes('registerCgmLeaderRoutes(app)'));

// ===========================================================================
section('42. A notice takes you there, a crash cannot blank the page, and the phone hears');
// ===========================================================================
check('notifications carry a destination, and the portal honours it',
  /#class-groups\/student\/leader\?group=/.test(activityRoutesSrc)
  && /#class-groups\/student\/activity\//.test(activityRoutesSrc)
  && /#class-groups\/student\/activity\//.test(leaderRoutesSrc)
  && /const parseStudentDeepLink = \(hash: string\)/.test(studentPortal)
  && /kind: 'activity', activityId/.test(studentPortal) && /kind: 'leader', groupId/.test(studentPortal));
check('a notification is opened by tapping it, and that marks it read',
  /cgm-notification-open-\$\{row\.id\}/.test(studentPortal)
  && /await cgmStudent\.markRead\(\{ ids: \[Number\(row\.id\)\] \}\)[\s\S]{0,120}onOpenLink/.test(studentPortal));
check('a deep link is consumed once, so a refresh does not re-navigate over the student',
  /window\.history\.replaceState\(null, '', '#class-groups\/student'\)/.test(studentPortal));
check('a broken render cannot blank a module: the three workspaces sit behind a boundary',
  /export class ErrorBoundary extends Component/.test(errorBoundary)
  && /getDerivedStateFromError/.test(errorBoundary)
  && /code-rx-error-reload/.test(errorBoundary)
  && /<ErrorBoundary label="The student portal"/.test(src('src/App.tsx'))
  && /<ErrorBoundary label="Class & Group Management"/.test(src('src/App.tsx')));
check('dead sessions and stale notices are swept where the traffic already is',
  /export const sweepStudentHousekeeping/.test(cgmService)
  && /DELETE FROM cgm_student_sessions/.test(cgmService)
  && /STUDENT_NOTIFICATION_RETENTION_DAYS/.test(cgmService)
  && /await sweepStudentHousekeeping\(c\.env\.DB\)/.test(studentRoutes));
check('there is a way back to the website from inside the module, without signing out',
  /cgm-student-visit-website/.test(studentPortal) && /href="\/"/.test(studentPortal)
  && /cgm-visit-website/.test(workspace) && /href="\/"/.test(workspace));

// --- installable PWA -------------------------------------------------------
check('the app is installable: a real manifest with shortcuts and a maskable icon',
  /"display": "standalone"/.test(manifestSrc)
  && /"shortcuts"/.test(manifestSrc)
  && /class-groups\/student\/leader/.test(manifestSrc)
  && (manifestSrc.match(/"purpose": "maskable"/) || []).length >= 1);
check('the install card is honest: it uses the real prompt, and on iPhone it says Share → Add to Home Screen',
  /beforeinstallprompt/.test(pwaCards) && /promptEvent\.prompt\(\)/.test(pwaCards)
  && /Add to Home Screen/.test(pwaCards) && /isProbablyIos/.test(pwaCards)
  && /isInstalledApp/.test(pwaCards));
check('the service worker can draw a real system notification and open it on tap',
  /self\.addEventListener\('push'/.test(serviceWorker)
  && /showNotification\(/.test(serviceWorker)
  && /self\.addEventListener\('notificationclick'/.test(serviceWorker)
  && /clients\.openWindow/.test(serviceWorker)
  && /link\.startsWith\('#'\)/.test(serviceWorker) // only in-app destinations
  // The cache name carries a version that is bumped on every release, so this
  // asserts the SHAPE, not one release's number: pinning 'code-rx-v9' here made
  // a correct cache bump look like a broken service worker.
  && /CACHE = 'code-rx-v\d+'/.test(serviceWorker));
check('permission is asked on a press, never on load, and a denial is explained instead of hidden',
  /requestNotificationPermission/.test(notifyLib) && /cgm-notify-enable/.test(pwaCards)
  && /permission === 'denied'/.test(pwaCards) && /padlock by the address/.test(pwaCards));

// --- real Web Push ---------------------------------------------------------
check('Web Push is implemented without a dependency: VAPID + aes128gcm in WebCrypto',
  /vapidAuthorization/.test(pushLib) && /ES256/.test(pushLib)
  && /Content-Encoding: aes128gcm/.test(pushLib) && /WebPush: info/.test(pushLib)
  && /export const pushToStudent/.test(pushLib));
check('a dead subscription is deleted instead of retried forever',
  /response\.status === 404 \|\| response\.status === 410/.test(pushLib)
  && /DELETE FROM cgm_push_subscriptions/.test(pushLib));
check('a push failure can never fail the action that caused it',
  /const deliverToPhone = async \(/.test(cgmService)
  && /if \(!env\?\.VAPID_PRIVATE_KEY/.test(cgmService)
  && /await pushToStudent\(env, db, studentId/.test(cgmService));
check('the device registers itself with the server, and unregisters when paused',
  /student\/push\/subscribe/.test(studentRoutes) && /student\/push\/unsubscribe/.test(studentRoutes)
  && /student\/push\/public-key/.test(studentRoutes)
  && /cgm_push_subscriptions/.test(src('functions/lib/cgm/schema.ts'))
  && /subscribeToPush/.test(notifyLib) && /pushSubscribe/.test(client));
check('the VAPID private key is never shipped to the browser',
  !/VAPID_PRIVATE_KEY/.test(src('src/lib/cgmNotify.ts'))
  && !/VAPID_PRIVATE_KEY/.test(studentPortal)
  && /VAPID_PRIVATE_KEY\?: string/.test(src('functions/env.d.ts')));

// --- offline ---------------------------------------------------------------
check('an offline write is kept on the device instead of lost, and replayed in order',
  /codeRx_cgmOutbox/.test(outboxLib)
  && /export const flushOutbox/.test(outboxLib)
  && /networkDown = true/.test(outboxLib)   // stops at the first real outage
  && /status >= 400 && status < 500/.test(outboxLib)); // a refusal is final, not retried
check('the leader’s topic, agenda and group message survive a dropped connection',
  /leaderSaveTopic: \(groupId: number, body: \{ topic\?: string; agenda\?: string \}\) =>\s*\n\s*studentWrite/.test(client)
  && /leaderNotify: \(groupId: number, body: \{ title\?: string; message: string \}\) =>\s*\n\s*studentWrite/.test(client)
  && /Saved on this device — it will send itself/.test(client));
check('the banner says exactly what is waiting and sends it on reconnect',
  /cgm-offline-banner/.test(offlineBanner) && /cgm-offline-send-now/.test(offlineBanner)
  && /window\.addEventListener\('online', goOnline\)/.test(offlineBanner)
  && /waiting to send: \{queue\.map/.test(offlineBanner)
  && /saved on this device/.test(offlineBanner)
  // Both shells mount it (the testid lives in the component itself).
  && /<OfflineBanner \/>/.test(studentPortal) && /<OfflineBanner \/>/.test(workspace));

// ===========================================================================
section('43. The organizer can read the trail on screen');
// ===========================================================================
const auditArea = src('src/components/ClassGroups/AuditArea.tsx');
check('the trail is a real screen: filter by area, search, page back',
  /cgm-audit-area/.test(auditArea) && /cgm-audit-areas/.test(auditArea)
  && /cgm-audit-search/.test(auditArea) && /cgm-audit-more/.test(auditArea)
  && /classAudit/.test(client));
check('a run of the same action is counted, never silently dropped',
  /count: 1, firstAt: entry\.createdAt, ids: \[entry\.id\]/.test(src('functions/lib/cgm/routes-activities.ts'))
  && /in a row/.test(auditArea));
check('it is reachable only with the permission that already allows the audit export',
  /case 'audit': return can\('generate_reports'\)/.test(workspace)
  && /area === 'audit' && <AuditArea/.test(workspace)
  && /app\.get\('\/api\/cgm\/classes\/:id\/audit'[\s\S]{0,400}?requireClassPermission\(c, member, classId, 'generate_reports' as ClassPermission\)/.test(src('functions/lib/cgm/routes-activities.ts')));
check('the screen never invents an entry the server did not store',
  /Nothing has been recorded in this class yet\./.test(auditArea)
  && /nothing here is generated/i.test(auditArea));

// ===========================================================================
section('44. Accessibility: reach the page, know what changed, hear the result');
// ===========================================================================
const skipLink = src('src/components/ClassGroups/SkipLink.tsx');
check('the keyboard can jump straight past the navigation into the page',
  /cgm-skip-link/.test(skipLink) && /node\.focus\(\)/.test(skipLink)
  && /<SkipLink \/>/.test(studentPortal) && /<SkipLink \/>/.test(workspace)
  && /id="cgm-main-content" tabIndex=\{-1\}/.test(studentPortal)
  && /id="cgm-main-content" tabIndex=\{-1\}/.test(workspace)
  && /transform: translateY\(-160%\)/.test(src('src/index.css')));
check('both navigation drawers announce their state and say which panel they open',
  /aria-controls="cgm-portal-nav"/.test(studentPortal) && /id="cgm-portal-nav"/.test(studentPortal)
  && /aria-controls="cgm-workspace-nav"/.test(workspace) && /id="cgm-workspace-nav"/.test(workspace)
  && /Hide the portal navigation/.test(studentPortal));
check('results are announced politely, not shouted',
  /role="status" aria-live="polite" aria-atomic="true"/.test(studentPortal)
  && /aria-live="polite"/.test(leaderConsole)
  && /aria-live="polite"/.test(offlineBanner));
check('no screen-reader-only field is left unnamed in the flow it belongs to',
  /aria-label="Your candidate statement \(optional\)"/.test(studentPortal)
  && /aria-label="Why you want to move \(optional\)"/.test(studentPortal)
  && /aria-label="Election title \(optional\)"/.test(workspace));
check('focus is always visible inside the module, and motion can be turned off',
  /\.cgm-main :focus-visible/.test(src('src/index.css'))
  && /outline: 2px solid #059669/.test(src('src/index.css'))
  && /prefers-reduced-motion: reduce[\s\S]{0,120}\.cgm-skip-link/.test(src('src/index.css')));

// ===========================================================================
section('45. The workspace file stays workable');
// ===========================================================================
const workspaceLines = workspace.split('\n').length;
check('panels with no shared state live in their own files, not in the 5,000-line workspace',
  workspaceLines < 5000 && /export const ReportsArea/.test(reportsPanel)
  && /from '.\/ReportsArea'/.test(workspace) && /from '.\/tokens'/.test(workspace)
  && !/const card = 'rounded-2xl border border-emerald-100/.test(workspace),
  `workspace is ${workspaceLines} lines`);
check('the shared panel styles have exactly one definition',
  /export const card =/.test(src('src/components/ClassGroups/tokens.ts'))
  && /export const label =/.test(src('src/components/ClassGroups/tokens.ts'))
  && /export const inputClass =/.test(src('src/components/ClassGroups/tokens.ts')));

// ===========================================================================
section('46. The push keys are generated, and the secret path is safe');
// ===========================================================================
const vapidGen = src('scripts/generate-vapid-keys.mjs');
const vapidSet = src('scripts/set-vapid-secrets.mjs');
check('the pair is generated locally, not fetched from a service',
  /crypto\.subtle\.generateKey/.test(vapidGen) && /P-256/.test(vapidGen)
  && !/fetch\(/.test(vapidGen) && /never reach the frontend|must NEVER reach/.test(vapidGen));
check('the private key is never printed to the browser bundle or the client',
  !/VAPID_PRIVATE_KEY/.test(src('src/lib/cgmNotify.ts'))
  && !/VAPID_PRIVATE_KEY/.test(studentPortal)
  && /VAPID_PRIVATE_KEY\?: string/.test(src('functions/env.d.ts')));
check('setting the secrets goes through stdin, never a committed file or the shell history',
  /'wrangler', 'pages', 'secret', 'put'/.test(vapidSet)
  && /input: `\$\{value\}/.test(vapidSet) && /stdio: \['pipe'/.test(vapidSet)
  && /Nothing else was changed/.test(vapidSet)
  && /"vapid:generate"/.test(pkg) && /"vapid:set"/.test(pkg));
check('a malformed key is refused before anything reaches Cloudflare',
  /does not look like a base64url P-256 point/.test(vapidSet)
  && /does not look like a base64url P-256 scalar/.test(vapidSet)
  && /must be a mailto: or https:\/\//.test(vapidSet));

check('the secret goes to the project CI actually deploys, not the Workers name',
  /deploy\.yml/.test(vapidSet) && /pages deploy \\S\+ --project-name/.test(vapidSet)
  && /process\.env\.CLOUDFLARE_PAGES_PROJECT/.test(vapidSet)
  && !/--project-name', 'coderxsociety-api'/.test(vapidSet)
  && /wrangler pages deploy dist --project-name coderxsociety/.test(src('.github/workflows/deploy.yml')));
check('there is a command that proves it, not just a command that hopes',
  /api\/cgm\/student\/push\/public-key/.test(src('scripts/check-push-setup.mjs'))
  && /push is NOT enabled/.test(src('scripts/check-push-setup.mjs'))
  && /process\.exit\(1\)/.test(src('scripts/check-push-setup.mjs'))
  && /"vapid:status"/.test(pkg)
  && /The keys are missing, or were set on a different Pages project|different Pages project/.test(src('scripts/check-push-setup.mjs')));

// ===========================================================================
section('54. Student access to shared workspaces through the existing portal');
// ===========================================================================
check('student navigation groups original Classes and Original Groups separately from Shared Workspaces',
  /type Section = [^;]*'class-collections'[^;]*'group-collections'/.test(studentPortal)
  && /My Classes/.test(studentPortal) && /Original Groups/.test(studentPortal)
  && /Shared Workspaces/.test(studentPortal) && /Class Collections/.test(studentPortal)
  && /Group Collections/.test(studentPortal));
check('the existing signed-in StudentPortal mounts both student collection views without adding an auth screen',
  /section === 'class-collections' \|\| section === 'group-collections'/.test(studentPortal)
  && /<StudentCollectionsView/.test(studentPortal)
  && /const \[session, setSession\] = useState<CgmStudentSession \| null>\(\(\) => studentSession\.read\(\)\)/.test(studentPortal));
check('student collection reads use the existing student session client and backend-derived list/detail endpoints',
  /collections: \(\) => studentCall<any\[]>\('\/api\/cgm\/student\/collections'\)/.test(cgmClient)
  && /collection: \(collectionId: number\) => studentCall<any>\(`\/api\/cgm\/student\/collections\/\$\{collectionId\}`\)/.test(cgmClient)
  && /cgmStudent\.collections\(\)/.test(studentPortal) && /cgmStudent\.collection\(id\)/.test(studentPortal));
check('workspace overview explains current membership, source identity, distinct count, activities, announcements and deduplicated directory',
  /Why you can access this/.test(studentPortal) && /active source/.test(studentPortal)
  && /Combined students/.test(studentPortal) && /Available activities/.test(studentPortal)
  && /Announcements/.test(studentPortal) && /Deduplicated directory/.test(studentPortal)
  && /originalSources/.test(studentPortal) && /counted once each/.test(studentPortal));
check('source workspace content and attachment paths carry original class/group labels',
  /sourceLabel/.test(collectionEngine) && /attachmentUrl: row\.attachment_name/.test(collectionEngine)
  && /Original activity feeds/.test(studentPortal) && /Original source/.test(studentPortal));
check('student collection API calculates access from active class membership or active included-group assignment, and recomputes on every request',
  /resolveCollectionStudents\(db, Number\(collection\.id\)\)/.test(collectionEngine)
  && /const current = students\.find\(\(student\) => student\.studentId === studentId\)/.test(collectionEngine)
  && /if \(!current\) throw new CollectionError\('Collection not found\.', 404\)/.test(collectionEngine)
  && /cgm_class_members cm ON cm\.class_id = cc\.class_id AND cm\.status = 'active'/.test(collectionEngine)
  && /cgm_group_assignments ga ON ga\.group_id = g\.id AND ga\.activity_id = a\.id AND ga\.status = 'active'/.test(collectionEngine));
check('workspace access does not confer group leadership, create accounts, copy identities or add collection passwords',
  /class or group leader does not gain collection-wide authority/.test(studentPortal)
  && !/collection.{0,30}(leadership|leader role|passkey)/i.test(studentPortal)
  && /does not create a new class, group, leader role, or student account/.test(studentPortal));
check('shared workspace pages include mobile-responsive layouts, accessible loading/error feedback and empty states',
  /sm:flex-row/.test(studentPortal) && /sm:grid-cols-2/.test(studentPortal)
  && /2xl:grid-cols-3/.test(studentPortal) && /aria-busy="true"/.test(studentPortal)
  && /role="alert"/.test(studentPortal) && /No \{kind === 'classes' \? 'class' : 'group'\} collections available yet/.test(studentPortal));
check('organizers can preview a unique source-aware roster and choose one of the four explicit shared assignment strategies',
  /Preview eligible roster/.test(collectionsPanel) && /activityPreview\.students/.test(collectionsPanel)
  && /value="manual"/.test(collectionsPanel) && /value="balanced"/.test(collectionsPanel)
  && /value="randomized"/.test(collectionsPanel) && /value="equal_probability"/.test(collectionsPanel)
  && /Original memberships and assignments were not changed/.test(collectionsPanel));
check('collection activity APIs stay on the authenticated organizer client and student collection workspaces surface eligible shared activities',
  /collectionActivities: \(id: number\) => memberCall/.test(cgmClient)
  && /previewCollectionActivityParticipants/.test(cgmClient) && /createCollectionActivity/.test(cgmClient)
  && /student-shared-activity/.test(studentPortal) && /Open shared activity/.test(studentPortal)
  && /shared-activity-manager/.test(collectionsPanel) && /assignActivityStudent/.test(collectionsPanel));
check('Phase 6 organizer UI authors collection-only notices, opens eligible attendance rosters, and views consolidated reports',
  /collection-phase6-operations/.test(collectionsPanel) && /createCollectionAnnouncement/.test(collectionsPanel)
  && /collectionReport\(Number\(detail\.id\)\)/.test(collectionsPanel)
  && /createCollectionAttendanceSession/.test(collectionsPanel) && /recordCollectionAttendance/.test(collectionsPanel)
  && /Close session/.test(collectionsPanel) && /Enable separate collection attendance/.test(collectionsPanel)
  && /correctCollectionAttendance/.test(collectionsPanel) && /Attendance audit history/.test(collectionsPanel)
  && /original class feeds were not changed/.test(collectionsPanel));
check('Phase 6 student notices use the existing student-session namespace and visibly identify collection announcements',
  /collectionAnnouncements: \(collectionId: number\) => studentCall/.test(cgmClient)
  && /cgmStudent\.collectionAnnouncements\(id\)/.test(studentPortal)
  && /student-collection-announcement/.test(studentPortal)
  && /Collection announcement/.test(studentPortal));

console.log(`\nCGM UI TESTS: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
