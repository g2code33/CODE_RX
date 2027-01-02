import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight, Compass, Dices, ExternalLink, KeyRound, Loader2, Plus, RefreshCw, Search, ShieldCheck, Sparkles,
  Ticket, Trophy, Users, X,
} from 'lucide-react';
import {
  goToSampling, sampling, SamplingError,
  type DiscoveredGame, type MyParticipation, type SamplingWorkspace,
} from '../../../lib/sampling';
import { readQueryParam, writeQueryParam } from '../../../lib/queryParam';
import { getToken } from '../../../lib/cloudflare';
import { studentSession } from '../../../lib/cgm';
import { SamplingSetup } from '../SamplingSetup';
import { SamplingSignIn } from './SamplingSignIn';
import { ActivitySection, DiscoverSection, InvitationsSection, JoinSection, MyGamesSection, type SamplingSection } from './SamplingSections';
import {
  Callout, EmptyState, SectionCard, StatCard, StatusPill, formatWhen, ghostButton,
  secondaryButton,
} from './PortalKit';

/**
 * M15 — the SAMPLING dashboard, shared by the member portal and the Student
 * Portal.
 *
 * One identity per door, and never a second account:
 *
 *   member   the member session the portal already has (`getToken()` →
 *            `Authorization: Bearer` → `memberFromRequest` on the server).
 *   student  the Class & Group Management session the student already signed in
 *            with (`studentSession` → `X-Code-Rx-Student-Session` →
 *            `studentFromRequest` on the server). They sign in once, in CGM, and
 *            SAMPLING opens directly — no member login, no passkey re-entry, no
 *            second credential of any kind.
 *
 * The server decides what the actor may do; this file only renders the states it
 * is told about. A student whose session ended is told so plainly and offered a
 * way back to their own sign-in — never a member sign-in form, never a silent
 * downgrade to a guest.
 *
 * One engine: every button here calls the same endpoints the standalone
 * workspace calls, and every game screen is reached through `goToSampling()` —
 * so a game created here is the same record the standalone SAMPLING shows.
 */

const SECTIONS: Array<{ id: SamplingSection; label: string; icon: typeof Dices }> = [
  { id: 'overview', label: 'Overview', icon: Sparkles },
  { id: 'games', label: 'My games', icon: Dices },
  { id: 'discover', label: 'Discover', icon: Search },
  { id: 'join', label: 'Join a game', icon: KeyRound },
  { id: 'invitations', label: 'Invitations', icon: Ticket },
  { id: 'activity', label: 'Activity & results', icon: Trophy },
];

const isSection = (value: string | null): value is SamplingSection =>
  Boolean(value) && SECTIONS.some((section) => section.id === value);

type SessionState = 'loading' | 'ready' | 'signed-out' | 'expired' | 'error';

/** Who is looking at the dashboard. Decided by the caller's verified session. */
export type SamplingActorView = 'member' | 'student';

const isAuthFailure = (failure: unknown): boolean =>
  failure instanceof SamplingError && failure.status === 401;

export const MemberSamplingDashboard = ({
  memberName,
  actor = 'member',
  studentName,
  onSessionExpired,
}: {
  memberName?: string;
  actor?: SamplingActorView;
  /** The verified student's own name, from the CGM session — never a raw token. */
  studentName?: string;
  /** Returns the student to the existing CGM sign-in; never to a member login. */
  onSessionExpired?: () => void;
}) => {
  const isStudent = actor === 'student';
  const [section, setSection] = useState<SamplingSection>(() => {
    const fromUrl = readQueryParam('sampling');
    return isSection(fromUrl) ? fromUrl : 'overview';
  });
  const [workspace, setWorkspace] = useState<SamplingWorkspace | null>(null);
  const [discover, setDiscover] = useState<{ games: DiscoveredGame[]; participations: MyParticipation[] } | null>(null);
  const [session, setSession] = useState<SessionState>('loading');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const [creating, setCreating] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    // Each door reads its own existing session. A student is never asked for a
    // member token, and a member is never given a student session.
    const hasSession = isStudent ? Boolean(studentSession.read()?.token) : Boolean(getToken());
    if (!hasSession) {
      setSession('signed-out');
      setWorkspace(null);
      setDiscover(null);
      return;
    }
    setSession((current) => (current === 'ready' ? current : 'loading'));
    setError(null);

    const [workspaceResult, discoverResult] = await Promise.allSettled([sampling.workspace(), sampling.discover()]);
    if (!mounted.current) return;

    // An expired or revoked member session is a state, not an error string.
    if (isAuthFailure(workspaceResult.status === 'rejected' ? workspaceResult.reason : null)
      || isAuthFailure(discoverResult.status === 'rejected' ? discoverResult.reason : null)) {
      setSession('expired');
      setWorkspace(null);
      setDiscover(null);
      return;
    }

    if (workspaceResult.status === 'fulfilled') setWorkspace(workspaceResult.value);
    if (discoverResult.status === 'fulfilled') setDiscover(discoverResult.value);

    if (workspaceResult.status === 'rejected' && discoverResult.status === 'rejected') {
      const reason = workspaceResult.reason;
      setError(reason instanceof Error ? reason.message : 'Sampling could not be loaded. Try again.');
      setSession('error');
      return;
    }
    if (discoverResult.status === 'rejected') {
      const reason = discoverResult.reason;
      setError(reason instanceof Error ? reason.message : 'Discovery could not be loaded.');
    }
    setSession('ready');
  }, [isStudent]);

  useEffect(() => { void load(); }, [load]);

  // The chosen section survives a refresh through the query string only.
  useEffect(() => {
    writeQueryParam('sampling', section === 'overview' ? null : section);
  }, [section]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setNotice({ message, tone });
  }, []);

  const openGame = useCallback((id: number) => {
    if (!id) { setSection('games'); return; }
    goToSampling({ page: 'game', id });
  }, []);

  const openInvitation = useCallback((token: string) => {
    if (!token) { notify('Paste an invitation link to open it.', 'error'); return; }
    goToSampling({ page: 'join', token });
  }, [notify]);

  const refresh = useCallback(() => { void load(); }, [load]);

  if (session === 'signed-out' || session === 'expired') {
    // A student never sees the member sign-in form, and is never quietly turned
    // into a guest: the session that ended is named, and the way back is the
    // Class & Group Management sign-in they already know.
    if (isStudent) {
      return (
        <div
          className="-mx-1 rounded-3xl border border-amber-200 bg-amber-50/70 p-6"
          data-testid="sampling-portal"
          data-state={session}
          data-actor="student"
        >
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-700">Session ended</p>
          <h2 className="mt-1 text-lg font-black text-slate-900">
            {session === 'expired' ? 'Your class session has expired' : 'Sign in to your class account'}
          </h2>
          <p className="mt-1.5 max-w-lg text-[13px] font-semibold leading-6 text-slate-700">
            SAMPLING uses the same Class &amp; Group Management sign-in you use everywhere else. Sign in there and
            come straight back — nothing else changes, and your games and places are still yours.
          </p>
          {onSessionExpired ? (
            <button
              type="button"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-[12px] font-black uppercase tracking-wider text-white shadow-sm transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              onClick={onSessionExpired}
              data-testid="sampling-portal-return-to-signin"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" /> Return to sign in
            </button>
          ) : (
            <p className="mt-3 text-[12px] font-bold text-slate-600">
              Use the Class &amp; Group Management tab to sign in again.
            </p>
          )}
        </div>
      );
    }
    return (
      <div className="-mx-1" data-testid="sampling-portal" data-state={session}>
        <SamplingSignIn
          mode={session}
          onSignedIn={() => { setSession('loading'); void load(); }}
        />
      </div>
    );
  }

  const owned = workspace?.myGames || [];
  const joined = workspace?.joined || [];
  const discovered = discover?.games || [];
  const displayName = isStudent
    ? (studentName || workspace?.organizer || 'student')
    : (memberName || workspace?.organizer || 'member');

  const ownedIds = new Set(owned.map((game) => Number(game.id)));
  const participatingOnly = joined.filter((entry) => !ownedIds.has(Number(entry.game.id)));
  const activeGames = [
    ...owned.filter((game) => ['draft', 'active', 'paused'].includes(String(game.status))),
    ...participatingOnly.filter((entry) => ['draft', 'active', 'paused'].includes(String(entry.game.status))),
  ];
  const awaitingApproval = participatingOnly.filter((entry) => entry.participant.status === 'pending');
  const finishedGames = [
    ...owned.filter((game) => ['completed', 'ended'].includes(String(game.status))),
    ...participatingOnly.filter((entry) => ['completed', 'ended'].includes(String(entry.game.status))),
  ];

  const recentlyPlayed = [
    ...owned.map((game) => ({
      id: Number(game.id),
      title: game.title,
      status: game.status,
      statusLabel: game.statusLabel,
      organizerLabel: game.organizer || 'You',
      detail: `${game.drawnCount}/${game.totalNumbers} drawn`,
      when: game.updatedAt || game.createdAt,
      isOwner: true,
    })),
    ...participatingOnly.map((entry) => ({
      id: Number(entry.game.id),
      title: entry.game.title,
      status: entry.game.status,
      statusLabel: entry.participant.statusLabel,
      organizerLabel: entry.game.organizerLabel,
      detail: `${entry.participant.teamName || 'no team'} · ${entry.game.drawnCount}/${entry.game.totalNumbers} drawn`,
      when: entry.participant.joinedAt,
      isOwner: false,
    })),
  ]
    .sort((a, b) => String(b.when || '').localeCompare(String(a.when || '')))
    .slice(0, 3);

  const sectionProps = {
    workspace,
    discover,
    loading: session === 'loading',
    onRefresh: refresh,
    onOpenSection: setSection,
    onOpenGame: openGame,
    onOpenInvitation: openInvitation,
    notify,
  };

  return (
    <div className="space-y-5" data-testid="sampling-portal" data-state={session}>
      {/* Hero ------------------------------------------------------------- */}
      <header
        className="relative overflow-hidden rounded-3xl border border-emerald-200/70 bg-gradient-to-br from-[#06381f] via-[#075e3a] to-[#0d8a52] px-5 py-6 text-white shadow-lg shadow-emerald-950/20 sm:px-8 sm:py-8"
        data-testid="sampling-hero"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-12 h-48 w-48 rounded-full bg-emerald-300/15 blur-2xl"
        />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25 backdrop-blur">
                <Dices className="h-6 w-6" aria-hidden="true" />
              </span>
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.28em] text-emerald-200/90">CodeRx</p>
                <h1 className="text-2xl font-black leading-none tracking-tight sm:text-3xl">SAMPLING</h1>
              </div>
            </div>
            <p className="mt-3 max-w-xl text-[13px] font-semibold leading-6 text-emerald-50/90">
              {isStudent
                ? 'Draw numbers across teams, one spin at a time. Create a game and run it end to end, or join one your class has opened — the draws, consignments, claims and results are the same engine everywhere.'
                : 'Draw numbers across teams, one spin at a time. Create a game and own it end to end, or join one another member has opened — the draws, consignments, claims and results are the same engine everywhere.'}
            </p>
            <p className="mt-1.5 max-w-xl text-[11.5px] font-bold text-emerald-100/80">
              {isStudent
                ? 'You are signed in with your class account. Your games are yours alone, and nothing here needs a Society membership.'
                : 'Creating a game is open to every CodeRx member: it is not a class, leader or executive privilege.'}
            </p>
            <p
              className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-emerald-50 ring-1 ring-white/15"
              data-testid="sampling-actor-badge"
              data-actor={actor}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {isStudent ? `Class student · ${displayName}` : `Signed in as ${displayName}`}
            </p>
          </div>

          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <button
              type="button"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#fff1ae] px-4 py-2.5 text-[12px] font-black uppercase tracking-wider text-[#3c2f00] shadow-sm transition hover:bg-[#ffe97f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-emerald-900 sm:flex-none"
              onClick={() => setCreating((current) => !current)}
              data-testid="sampling-portal-create"
            >
              {creating ? <X className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
              {creating ? 'Close' : 'Create a game'}
            </button>
            <button
              type="button"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-white/12 px-4 py-2.5 text-[12px] font-black uppercase tracking-wider text-white ring-1 ring-white/25 transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:flex-none"
              onClick={() => setSection('discover')}
              data-testid="sampling-portal-discover-cta"
            >
              <Compass className="h-4 w-4" aria-hidden="true" /> Discover games
            </button>
          </div>
        </div>
      </header>

      {notice && (
        <Callout tone={notice.tone} testId="sampling-portal-notice">{notice.message}</Callout>
      )}
      {error && (
        <Callout tone="error" testId="sampling-portal-error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" className={ghostButton} onClick={refresh} data-testid="sampling-portal-retry">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
            </button>
          </div>
        </Callout>
      )}

      {creating && (
        <section className="rounded-3xl border border-emerald-200 bg-white p-5 shadow-sm" data-testid="sampling-portal-setup">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-emerald-700">New game</p>
              <h2 className="text-lg font-black text-slate-900">Set up your game</h2>
            </div>
            <button type="button" className={ghostButton} onClick={() => setCreating(false)} aria-label="Close the create panel">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <SamplingSetup
            onCancel={() => setCreating(false)}
            onCreated={(bundle) => {
              setCreating(false);
              notify(`${bundle.game.title} is ready. Configure it, then publish when you are happy.`, 'success');
              refresh();
              goToSampling({ page: 'game', id: bundle.game.id });
            }}
          />
        </section>
      )}

      {/* Section navigation ----------------------------------------------- */}
      <nav
        className="flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-100 bg-white p-1.5 shadow-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        aria-label="Sampling sections"
        data-testid="sampling-section-nav"
      >
        {SECTIONS.map((item) => {
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              aria-current={active ? 'page' : undefined}
              data-testid={`sampling-section-${item.id}`}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[11.5px] font-black uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 ${
                active ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-500 hover:bg-emerald-50 hover:text-emerald-800'
              }`}
            >
              <item.icon className="h-4 w-4" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Landing ----------------------------------------------------------- */}
      {section === 'overview' && (
        <div className="space-y-5" data-testid="sampling-landing">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Games created"
              value={owned.length}
              hint={owned.length ? `${owned.filter((game) => ['active', 'paused'].includes(String(game.status))).length} running now` : 'None yet'}
              icon={Dices}
              tone="emerald"
              testId="sampling-stat-created"
            />
            <StatCard
              label="Games joined"
              value={participatingOnly.length}
              hint={participatingOnly.length ? `${joined.length} participation records in total` : 'Join one to appear here'}
              icon={Users}
              tone="sky"
              testId="sampling-stat-joined"
            />
            <StatCard
              label="Active games"
              value={activeGames.length}
              hint={activeGames.length ? 'In progress or awaiting setup' : 'Nothing running'}
              icon={Sparkles}
              tone="violet"
              testId="sampling-stat-active"
            />
            <StatCard
              label="Awaiting approval"
              value={awaitingApproval.length}
              hint={awaitingApproval.length ? 'An organiser is reviewing your request' : 'Nothing pending'}
              icon={Ticket}
              tone="amber"
              testId="sampling-stat-pending"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard
              title="Recently played"
              subtitle="Your own games and participations, most recent first."
              icon={Dices}
              testId="sampling-recent"
              action={
                <button type="button" className={ghostButton} onClick={() => setSection('games')} data-testid="sampling-recent-all">
                  All games <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              }
            >
              {session === 'loading' && !recentlyPlayed.length ? (
                <ul className="space-y-2" aria-hidden="true">
                  {[0, 1, 2].map((key) => <li key={key} className="h-14 animate-pulse rounded-xl bg-slate-100" />)}
                </ul>
              ) : recentlyPlayed.length ? (
                <ul className="space-y-2" data-testid="sampling-recent-list">
                  {recentlyPlayed.map((game) => (
                    <li key={game.id}>
                      <button
                        type="button"
                        onClick={() => openGame(game.id)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-100 px-3.5 py-2.5 text-left transition hover:border-emerald-200 hover:bg-emerald-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-black text-slate-900">{game.title}</span>
                          <span className="block truncate text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                            {game.organizerLabel} · {game.detail} · {formatWhen(game.when)}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <StatusPill status={game.status} label={game.statusLabel} />
                          <ExternalLink className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  compact
                  icon={Dices}
                  title="No games yet"
                  text="Create the first one and it appears here the moment it exists — with your real draw progress, not a sample."
                  action="Create a game"
                  onAction={() => setCreating(true)}
                  testId="sampling-recent-empty"
                />
              )}
            </SectionCard>

            <SectionCard
              title="Open to join"
              subtitle="Games their organisers opened to members. Private games never appear here."
              icon={Search}
              testId="sampling-open-games"
              action={
                <button type="button" className={ghostButton} onClick={() => setSection('discover')} data-testid="sampling-open-games-all">
                  Discover <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              }
            >
              {session === 'loading' && !discovered.length ? (
                <ul className="space-y-2" aria-hidden="true">
                  {[0, 1, 2].map((key) => <li key={key} className="h-16 animate-pulse rounded-xl bg-slate-100" />)}
                </ul>
              ) : discovered.length ? (
                <ul className="space-y-2" data-testid="sampling-open-games-list">
                  {discovered.slice(0, 3).map((game) => (
                    <li key={game.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-black text-slate-900">{game.title}</span>
                        <span className="block truncate text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                          {game.organizerLabel} · {game.teamCount} team{game.teamCount === 1 ? '' : 's'}
                          {game.seatsLeft !== null ? ` · ${game.seatsLeft} left` : ''}
                        </span>
                      </span>
                      <button type="button" className={secondaryButton} onClick={() => setSection('discover')}>
                        <Plus className="h-4 w-4" aria-hidden="true" /> View
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  compact
                  icon={Search}
                  title="Nothing open to discovery"
                  text="Discovery is opt-in per game. If an organiser sent you an invitation link, open it under Join a game — that works even while discovery is empty."
                  action="Join with a link"
                  onAction={() => setSection('join')}
                  testId="sampling-open-games-empty"
                />
              )}
            </SectionCard>
          </div>

          <SectionCard
            title="Quick actions"
            subtitle="Only what a CodeRx member may actually do. Nothing here needs a second sign-in."
            icon={KeyRound}
            testId="sampling-quick-actions"
          >
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { id: 'create', label: 'Create a game', detail: 'Numbers, teams, then invite', icon: Plus, run: () => setCreating(true) },
                { id: 'join', label: 'Join with code', detail: 'Use a code or invitation link', icon: KeyRound, run: () => setSection('join') },
                { id: 'my-games', label: 'My games', detail: `${owned.length + participatingOnly.length} game records`, icon: Dices, run: () => setSection('games') },
                { id: 'invitations', label: 'Invitations', detail: 'Open one, or issue yours', icon: Ticket, run: () => setSection('invitations') },
              ].map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={action.run}
                  data-testid={`sampling-quick-${action.id}`}
                  className="group flex items-center gap-3 rounded-2xl border border-slate-100 bg-white px-3.5 py-3 text-left transition hover:border-emerald-300 hover:bg-emerald-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-100 transition group-hover:bg-emerald-700 group-hover:text-white">
                    <action.icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12px] font-black text-slate-900">{action.label}</span>
                    <span className="block truncate text-[10.5px] font-bold uppercase tracking-wider text-slate-500">{action.detail}</span>
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f2fbf5] px-3.5 py-2.5 text-[11px] font-bold text-emerald-900">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> One engine: the same draws, consignments and claims as the standalone workspace.
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[10.5px] font-black uppercase tracking-wider text-emerald-800 hover:bg-emerald-50"
                onClick={() => goToSampling({ page: 'home' })}
                data-testid="sampling-portal-open-workspace"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Open the full workspace
              </button>
            </p>
          </SectionCard>

          {finishedGames.length > 0 && (
            <SectionCard title="Finished games" subtitle="Ended or completed games you can look back at." icon={Trophy} testId="sampling-finished">
              <ul className="space-y-2">
                {finishedGames.slice(0, 4).map((entry: any) => {
                  const game = entry.game ? entry.game : entry;
                  return (
                    <li key={game.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-black text-slate-900">{game.title}</span>
                        <span className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                          {game.drawnCount}/{game.totalNumbers} numbers drawn
                        </span>
                      </span>
                      <button type="button" className={ghostButton} onClick={() => setSection('activity')}>
                        Results <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </SectionCard>
          )}
        </div>
      )}

      {section === 'games' && <MyGamesSection {...sectionProps} />}
      {section === 'discover' && <DiscoverSection {...sectionProps} />}
      {section === 'join' && <JoinSection {...sectionProps} />}
      {section === 'invitations' && <InvitationsSection {...sectionProps} />}
      {section === 'activity' && <ActivitySection {...sectionProps} />}

      {session === 'error' && (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-700" aria-hidden="true" />
        </div>
      )}
    </div>
  );
};
