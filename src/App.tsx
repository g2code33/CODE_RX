import { useEffect, useRef, useState } from 'react';
import { Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { AdminPanel } from './components/AdminPanel';
import { AppDialogHost } from './components/AppDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Dashboard, isPortalView } from './components/Dashboard';
import { readQueryParam } from './lib/queryParam';
import { CodenameBallot } from './components/CodenameBallot';
import { Vault } from './components/Vault';
import { VaultSharedDocument } from './components/VaultSharedDocument';
import { ClientPortal } from './components/ClientPortal';
import { StudentPortal } from './components/ClassGroups/StudentPortal';
import { PasskeyLinkPage } from './components/ClassGroups/PasskeyLinkPage';
import { ClassGroupsWorkspace } from './components/ClassGroups/ClassGroupsWorkspace';
import { SamplingWorkspace } from './components/Sampling/SamplingWorkspace';
import { SamplingTeam } from './components/Sampling/SamplingTeam';
import { SamplingJoin } from './components/Sampling/SamplingJoin';
import { SamplingParticipant } from './components/Sampling/SamplingParticipant';
import { parseSamplingHash, type SamplingRoute } from './lib/sampling';
import { PhantomClassGroups } from './components/ClassGroups/PhantomClasses';
import { ResetPassword } from './components/ResetPassword';
import { ActivateAccount } from './components/ActivateAccount';
import { SiteFlow } from './components/SiteFlow';
import { FounderPage } from './components/FounderPage';
import { ConnectCardPage } from './components/ConnectCardPage';
import { Footer } from './components/Footer';
import { CommunityHub } from './components/CommunityHub';
import { BusinessShell, isBusinessEntryAddress } from './components/Business/BusinessShell';
import { isBusinessQuotationAnchor } from './lib/business/routes';
import { VisualEditorProvider } from './components/VisualEditorContext';
import { SiteEmojiProvider } from './components/SiteEmoji';
import { SECTION_MAP } from './data/mockData';
import { INITIAL_SITE_CONTENT, SiteContent, normalizeSiteContent } from './data/siteState';
import { auth, AuthUser, db, isAdminUser } from './lib/cloudflare';
import { isLinkAddress } from './lib/linkAccess';

type CommunityOrigin = 'public' | 'member' | 'phantom' | 'admin';

const PUBLIC_SITE_HASHES = new Set(['leadership', 'about', 'founders', 'team', 'home', 'values', 'news', 'what-we-do', 'extras', 'learn', 'projects', 'challenges', 'community', 'resources', 'terms', 'join']);

const isPublicSiteHash = (hash: string): boolean => {
  const id = hash.replace(/^#\/?/, '').split(/[/?]/)[0].trim().toLowerCase();
  if (!id || PUBLIC_SITE_HASHES.has(id)) return true;
  // A founding seat's own page is a public destination too.
  return /^founders$/.test(id) || hash.replace(/^#\/?/, '').startsWith('founders/');
};

/**
 * The quotation page owns two anchors that are intentionally not Society hashes.
 * Keep them public only when the path resolves to that Business Solutions page;
 * `#request` elsewhere must retain its existing meaning.
 */
/**
 * Where a hash says a signed-in administrator should be. `'site'` means a
 * public page, including a quotation anchor only in its Business URL context.
 */
const adminLocationFromHash = (hash: string): 'controller' | 'builder' | 'vault' | 'phantom' | 'site' => {
  const pathname = window.location.pathname;
  if (hash.startsWith('#builder')) return 'builder';
  // Explicit console addresses always win, including on a Business URL.
  if (hash.startsWith('#admin')) return 'controller';
  if (hash.startsWith('#vault')) return 'vault';
  if (hash.startsWith('#class-groups/phantom')) return 'phantom';
  if (hash.startsWith('#phantom')) return 'phantom';
  if (isBusinessQuotationAnchor(pathname, hash)) return 'site';
  if (isPublicSiteHash(hash)) return 'site';
  return 'controller';
};

const communityOriginFor = (currentUser: AuthUser | null): CommunityOrigin => {
  if (!currentUser) return 'public';
  if (isAdminUser(currentUser)) return currentUser.isPhantom || currentUser.role === 'phantom' ? 'phantom' : 'admin';
  return 'member';
};

function App() {
  const initialUser = auth.getUser();
  // M15 — a member who reloads or follows a link to a portal view (`?view=sampling`)
  // gets that view, not the public landing page. The parameter is only ever read
  // here; the portal writes it. Administrators keep their console behaviour.
  const [isDashboard, setIsDashboard] = useState(
    () => Boolean(initialUser) && !isAdminUser(initialUser) && isPortalView(readQueryParam('view')),
  );
  const [isMemberVault, setIsMemberVault] = useState(false);
  const [isCodenameBallotView, setIsCodenameBallotView] = useState(() => window.location.hash.startsWith('#codename-ballot'));
  const [ballotRequired, setBallotRequired] = useState(false);
  const [isAdmin, setIsAdmin] = useState(() => isAdminUser(initialUser));
  // `consoleWorkspace` is null while an administrator is simply reading the
  // public site. That is a real state, not a missing one: without it the
  // console has to be "on" for an admin at all times, and every public link
  // they follow opens the console instead of the page they asked for.
  const [consoleWorkspace, setConsoleWorkspace] = useState<'controller' | 'builder' | 'vault' | 'phantom' | null>(() => {
    if (!isAdminUser(initialUser)) return null;
    const location = adminLocationFromHash(window.location.hash);
    return location === 'site' ? null : location;
  });
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  // The tab a link lands on. A URL like `/#leadership` is a promise to show the
  // leadership section, so the first paint must already be the right tab —
  // deriving it from the hash rather than assuming Home. Opening on Home and
  // correcting afterwards is what made those links look like they "go to home".
  const tabFromHash = (hash: string) => {
    const id = hash.replace(/^#\/?/, '').trim() || 'home';
    if (/^founders\/[a-z]+/i.test(id)) return 'about';
    const known = SECTION_MAP[id];
    if (known) return known.tab;
    // Not every anchor is a section of its own. The six founding seats are always
    // on About now, so a link to `#leadership` — the older anchor for the same
    // roster — has to open About and then land on the seats. `#team` is the
    // editable roster beside them.
    if (id === 'founders' || id === 'team') return 'about';
    return 'home';
  };

  /**
   * Which on-page anchor a hash should scroll to once its tab has painted.
   *
   * `#leadership` used to be the leaders' own section. Those profiles only
   * render once real people are added to them, so on a new site the anchor
   * pointed at nothing and the link appeared to do nothing. The six founding
   * seats are always present on About and are the same thing the link is
   * asking for, so the old anchor resolves to them instead of to an empty space.
   */
  const anchorForHash = (hash: string) => {
    const id = hash.replace(/^#\/?/, '').trim();
    if (!id) return '';
    // `#leadership` means the founding seats, which live on the About tab.
    // When the anchor it asks for has not painted yet, About's own section is
    // the honest destination — it is the page the seats are on, and it is
    // always there. Without this fallback the link scrolled to nothing and
    // looked like it went "home" whenever the roster was slow to arrive.
    if (id === 'leadership') return 'founders';
    if (id === 'team') return 'team';
    return id;
  };

  /** The section that is allowed to stand in for an anchor that has not painted. */
  const fallbackAnchorFor = (target: string) =>
    target === 'founders' ? 'about' : target;
  const [activeTab, setActiveTab] = useState(() => tabFromHash(window.location.hash));
  const [isCommunityWorkspace, setIsCommunityWorkspace] = useState(() => window.location.hash.startsWith('#community'));
  const [communityOrigin, setCommunityOrigin] = useState<CommunityOrigin>(() => communityOriginFor(auth.getUser()));
  const [resumeCommunityAfterLogin, setResumeCommunityAfterLogin] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'join' | 'login'>('join');
  const [isResetView, setIsResetView] = useState(() => window.location.hash.startsWith('#reset'));
  const [isActivationView, setIsActivationView] = useState(() => window.location.hash.startsWith('#activate'));
  // A founding leader's own page: `#founders/<seat>`. Its own route, not a
  // section of the About tab, because it is a real destination people link to.
  const [founderSeat, setFounderSeat] = useState<string | null>(() => {
    const match = window.location.hash.match(/^#\/?founders\/([a-z]+)/i);
    return match ? match[1].toLowerCase() : null;
  });
  const [isSharedVaultView, setIsSharedVaultView] = useState(() => window.location.hash.startsWith('#vault-share'));
  // The client portal is its own workspace, like the shared Vault document: it
  // is reachable by hash and never renders inside the member shell.
  // Reachable two ways: the hash (`#client-portal`, `#client-portal/link/…`) and
  // a clean link address (`/l/<token>`) that the server serves the app for.
  const [isClientPortalView, setIsClientPortalView] = useState(
    () => window.location.hash.startsWith('#client-portal') || isLinkAddress(window.location.pathname),
  );
  // Class & Group Management is a family of standalone workspaces: the member
  // organizer workspace, the student portal (also the invitation landing page)
  // and the PHANTOM oversight area — each reachable by hash, never rendered
  // inside the member shell.
  // A one-time passkey link (#passkey-link/<code>) is its own page: it needs no
  // sign-in at all, because the organizer already granted the reset.
  const [passkeyLinkCode, setPasskeyLinkCode] = useState<string | null>(() => {
    const hash = window.location.hash;
    if (!hash.startsWith('#passkey-link/')) return null;
    return decodeURIComponent(hash.replace('#passkey-link/', '').trim()) || null;
  });
  // Sampling is its own workspace with its own three addresses:
  //   #sampling | #sampling/game/<id> | #sampling/team/<token>
  // A team link needs no account at all, so it is resolved before anything else.
  const [samplingRoute, setSamplingRoute] = useState<SamplingRoute | null>(() => parseSamplingHash(window.location.hash));
  const [classGroupsView, setClassGroupsView] = useState<null | 'workspace' | 'student' | 'phantom'>(() => {
    const hash = window.location.hash;
    if (hash.startsWith('#class-groups/phantom')) return 'phantom';
    if (hash.startsWith('#class-groups/student') || hash.startsWith('#class-invite/')) return 'student';
    if (hash.startsWith('#student-vote/') || hash.startsWith('#leader-apply/')) return 'student';
    if (hash.startsWith('#class-groups')) return 'workspace';
    return null;
  });
  const [classInviteCode, setClassInviteCode] = useState<string | null>(() => {
    const hash = window.location.hash;
    return hash.startsWith('#class-invite/') ? decodeURIComponent(hash.replace('#class-invite/', '').trim()) || null : null;
  });
  // A organizer-generated voting link (#student-vote/<id>) lands the student
  // straight on that election once they are signed in.
  const [studentVoteTarget, setStudentVoteTarget] = useState<number | null>(() => {
    const hash = window.location.hash;
    return hash.startsWith('#student-vote/') ? Number(decodeURIComponent(hash.replace('#student-vote/', '').trim())) || null : null;
  });
  // A organizer-generated leader link (#leader-apply/<electionId>) opens the
  // stand-for-leader form for that election in the student portal.
  const [studentLeaderTarget, setStudentLeaderTarget] = useState<number | null>(() => {
    const hash = window.location.hash;
    return hash.startsWith('#leader-apply/') ? Number(decodeURIComponent(hash.replace('#leader-apply/', '').trim())) || null : null;
  });

  // Auto-clear corrupted localStorage data. Schema gaps are repaired below.
  useEffect(() => {
    try {
      const saved = localStorage.getItem('codeRx_siteContent');
      if (saved) JSON.parse(saved);
    } catch {
      localStorage.removeItem('codeRx_siteContent');
    }
  }, []);

  const [siteContent, setSiteContent] = useState<SiteContent>(() => {
    try {
      const saved = localStorage.getItem('codeRx_siteContent');
      if (saved) return normalizeSiteContent(JSON.parse(saved));
    } catch (error) {
      console.error('Failed to load saved content:', error);
      localStorage.removeItem('codeRx_siteContent');
    }
    return INITIAL_SITE_CONTENT;
  });

  // Public visitors now load the same published D1 document as the builder.
  // A locally queued admin publish always wins until it has been retried.
  useEffect(() => {
    if (localStorage.getItem('codeRx_pendingSiteContent')) return;
    db.siteContent.get()
      .then((published) => {
        if (published) setSiteContent(normalizeSiteContent(published));
      })
      .catch((error) => console.warn('Unable to load published site content:', error));
  }, []);

  // All entry points—including the visual builder and legacy controller—pass
  // through the normalizer, so older D1 documents cannot crash public renders.
  const handleSetSiteContent: React.Dispatch<React.SetStateAction<SiteContent>> = (action) => {
    setSiteContent((previous) => normalizeSiteContent(
      typeof action === 'function' ? (action as (current: SiteContent) => SiteContent)(previous) : action,
    ));
  };

  const enforceCodenameBallot = async (authenticatedUser: AuthUser) => {
    if (isAdminUser(authenticatedUser)) {
      setBallotRequired(false);
      return;
    }
    try {
      const member = await db.member.me();
      const session = member?.codenameSession;
      // A direct PHANTOM assignment is final even if a browser still has an
      // older open-ballot view cached. Never send GHOST/NEXUS/etc. assignees
      // back into a comparison ballot.
      const directlyAssigned = member?.codenamePath === 'direct_founding' || session?.assignmentSource === 'phantom_direct' || Boolean(member?.codename);
      let required = !directlyAssigned
        && session?.status === 'open'
        && (session?.assignmentSource || 'ballot') === 'ballot';
      // An open ballot with nothing left to reveal cannot be completed, and
      // holding the member on it would trap them in the app with no way out.
      // The ballot only wins the screen when it has a choice to offer.
      if (required) {
        try {
          const ballot = await db.codenames.ballot();
          const exhausted = Boolean(ballot?.exhausted)
            || (Number(ballot?.reviewTarget ?? 0) === 0 && !(ballot?.revealedChoices || []).length);
          if (exhausted) required = false;
        } catch {
          // The ballot screen retries on its own; a failed probe must not be
          // read as "nothing left".
        }
      }
      setBallotRequired(required);
      if (required) {
        setIsCodenameBallotView(true);
        if (!window.location.hash.startsWith('#codename-ballot')) window.location.hash = 'codename-ballot';
      } else {
        setIsCodenameBallotView(false);
        if (window.location.hash.startsWith('#codename-ballot')) window.location.hash = '';
      }
    } catch {
      // The Dashboard will retry after its own real member-profile load.
    }
  };

  useEffect(() => {
    auth.me().then((authenticatedUser) => {
      if (!authenticatedUser) return;
      setUser(authenticatedUser);
      if (isCommunityWorkspace) setCommunityOrigin(communityOriginFor(authenticatedUser));
      if (isAdminUser(authenticatedUser)) {
        setIsAdmin(true);
        setIsDashboard(false);
        setIsMemberVault(false);
        // Restoring a session must not overwrite where the link asked to go.
        const restored = adminLocationFromHash(window.location.hash);
        setConsoleWorkspace(restored === 'site' ? null : restored);
      } else {
        setIsDashboard(true);
        setIsMemberVault(window.location.hash.startsWith('#member-vault'));
        setIsAdmin(false);
        void enforceCodenameBallot(authenticatedUser);
      }
    });
  }, []);

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const userRef = useRef(user);
  userRef.current = user;

  useEffect(() => {
    const idFromHash = () => window.location.hash.replace(/^#\/?/, '').trim() || 'home';
    const applyHash = () => {
      // `#builder` is how an administrator gets from anywhere in the console to
      // the live website builder. Without this the hash changed but the console
      // stayed put, so the link looked broken.
      if (window.location.hash.startsWith('#builder')) {
        setFounderSeat(null);
        setSamplingRoute(null);
        setIsCommunityWorkspace(false);
        setIsCodenameBallotView(false);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsActivationView(false);
        setIsResetView(false);
        setIsMemberVault(false);
        setClassGroupsView(null);
        setActiveTab('home');
        if (isAdminUser(userRef.current)) {
          setIsAdmin(true);
          setIsDashboard(false);
          setConsoleWorkspace('builder');
        } else {
          setAuthMode('login');
          setIsAuthOpen(true);
        }
        return;
      }
      // A founder page is a standalone destination: resolve it first so every
      // other branch below sees it as cleared.
      const founderMatch = window.location.hash.match(/^#\/?founders\/([a-z]+)/i);
      setFounderSeat(founderMatch ? founderMatch[1].toLowerCase() : null);
      if (founderMatch) {
        setIsCommunityWorkspace(false);
        setIsCodenameBallotView(false);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsActivationView(false);
        setIsResetView(false);
        setIsMemberVault(false);
        setClassGroupsView(null);
        setActiveTab('about');
        // A seat card can be tapped from far down the roster. Without this the
        // founder's page opens halfway down, below their own name.
        scrollToTop();
        return;
      }
      // One place decides where Sampling is: every hash change re-resolves it,
      // so leaving the workspace clears it and a reload restores it.
      setSamplingRoute(parseSamplingHash(window.location.hash));
      if (window.location.hash.startsWith('#sampling')) {
        setIsCommunityWorkspace(false);
        setIsCodenameBallotView(false);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsActivationView(false);
        setIsResetView(false);
        setIsMemberVault(false);
        setActiveTab('home');
        setClassGroupsView(null);
        return;
      }
      if (window.location.hash.startsWith('#phantom') || window.location.hash.startsWith('#phantom-applications')) {
        setIsCommunityWorkspace(false);
        setIsCodenameBallotView(false);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsActivationView(false);
        setIsResetView(false);
        setIsMemberVault(false);
        setActiveTab('home');
        const current = userRef.current;
        if (current?.isPhantom || current?.role === 'phantom') {
          setIsAdmin(true);
          setIsDashboard(false);
          setConsoleWorkspace('phantom');
        } else if (!current) {
          setAuthMode('login');
          setIsAuthOpen(true);
        }
        return;
      }
      if (window.location.hash.startsWith('#passkey-link/') || window.location.hash.startsWith('#class-groups') || window.location.hash.startsWith('#class-invite/') || window.location.hash.startsWith('#student-vote/') || window.location.hash.startsWith('#leader-apply/')) {
        setIsCommunityWorkspace(false);
        setIsCodenameBallotView(false);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsActivationView(false);
        setIsResetView(false);
        setIsMemberVault(false);
        setActiveTab('home');
        const hash = window.location.hash;
        // Leaving a one-time passkey link closes that page.
        if (!hash.startsWith('#passkey-link/')) setPasskeyLinkCode(null);
        if (hash.startsWith('#passkey-link/')) {
          setPasskeyLinkCode(decodeURIComponent(hash.replace('#passkey-link/', '').trim()) || null);
          setClassGroupsView(null);
          return;
        }
        if (hash.startsWith('#student-vote/')) {
          setClassInviteCode(null);
          setStudentVoteTarget(Number(decodeURIComponent(hash.replace('#student-vote/', '').trim())) || null);
          setClassGroupsView('student');
          return;
        }
        if (hash.startsWith('#class-invite/')) {
          setClassInviteCode(decodeURIComponent(hash.replace('#class-invite/', '').trim()) || null);
          setStudentVoteTarget(null);
          setClassGroupsView('student');
          return;
        }
        if (hash.startsWith('#class-groups/student')) {
          setClassInviteCode(null);
          setClassGroupsView('student');
          return;
        }
        if (hash.startsWith('#class-groups/phantom')) {
          const current = userRef.current;
          if (current?.isPhantom || current?.role === 'phantom') {
            setClassInviteCode(null);
            setClassGroupsView('phantom');
            return;
          }
          setClassGroupsView(null);
          setAuthMode('login');
          setIsAuthOpen(true);
          return;
        }
        // The organizer workspace needs a member session; everyone else gets
        // the student portal, which is where class life actually happens.
        setClassInviteCode(null);
        setClassGroupsView(userRef.current ? 'workspace' : 'student');
        return;
      }
      setClassGroupsView(null);
      if (window.location.hash.startsWith('#codename-ballot')) {
        setIsCommunityWorkspace(false);
        setIsCodenameBallotView(true);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsActivationView(false);
        setIsResetView(false);
        return;
      }
      if (window.location.hash.startsWith('#client-portal') || isLinkAddress(window.location.pathname)) {
        setIsCommunityWorkspace(false);
        setIsClientPortalView(true);
        setIsSharedVaultView(false);
        setIsCodenameBallotView(false);
        setIsActivationView(false);
        setIsResetView(false);
        return;
      }
      if (window.location.hash.startsWith('#vault-share')) {
        setIsCommunityWorkspace(false);
        setIsSharedVaultView(true);
        setIsClientPortalView(false);
        setIsCodenameBallotView(false);
        setIsActivationView(false);
        setIsResetView(false);
        return;
      }
      if (window.location.hash.startsWith('#member-vault')) {
        setIsCommunityWorkspace(false);
        setIsMemberVault(true);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsCodenameBallotView(false);
        setIsActivationView(false);
        setIsResetView(false);
        return;
      }
      if (window.location.hash.startsWith('#activate')) {
        setIsCommunityWorkspace(false);
        setIsActivationView(true);
        setIsResetView(false);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsCodenameBallotView(false);
        return;
      }
      if (window.location.hash.startsWith('#reset')) {
        setIsCommunityWorkspace(false);
        setIsResetView(true);
        setIsActivationView(false);
        setIsSharedVaultView(false);
        setIsClientPortalView(false);
        setIsCodenameBallotView(false);
        return;
      }
      setIsResetView(false);
      setIsActivationView(false);
      setIsSharedVaultView(false);
      setIsClientPortalView(false);
      setIsCodenameBallotView(false);
      setIsMemberVault(false);
      const id = idFromHash();
      // The same resolution the first paint uses, so a link behaves the same
      // whether it is opened cold or followed inside the running app.
      const section = SECTION_MAP[id];
      const tab = section ? section.tab : tabFromHash(window.location.hash);
      if (tab === 'community') {
        setCommunityOrigin(communityOriginFor(userRef.current));
        setIsCommunityWorkspace(true);
      } else {
        setIsCommunityWorkspace(false);
      }
      if (tab !== activeTabRef.current) {
        setActiveTab(tab);
        setIsDashboard(false);
      }
      const anchor = anchorForHash(window.location.hash);
      if (anchor === tab) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } else {
        const jump = (attempt: number) => {
          const element = document.getElementById(anchor);
          if (element) {
            // Guarded: not every environment implements it, and a throw inside
            // an effect would take the whole page down with it.
            element.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
            return;
          }
          // The tab has to paint before its sections exist; retry briefly
          // instead of giving up after one frame.
          if (attempt < 25) window.setTimeout(() => jump(attempt + 1), 120);
        };
        window.setTimeout(() => jump(0), 80);
      }
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, []);

  // A deep link on a cold load: the section it names only exists once its tab is
  // on screen, so the scroll has to wait for that paint. `applyHash` fires an
  // 80 ms timer immediately, which is too early on the very first render.
  useEffect(() => {
    const target = anchorForHash(window.location.hash);
    if (!target || /^founders\//i.test(target)) return;
    let attempts = 0;
    let usedFallback = false;
    const jump = () => {
      const wanted = usedFallback ? fallbackAnchorFor(target) : target;
      const element = document.getElementById(wanted);
      if (element) {
        element.scrollIntoView?.({ block: 'start', behavior: 'instant' });
        return true;
      }
      return false;
    };
    if (jump()) return;
    const timer = window.setInterval(() => {
      attempts += 1;
      // After a few seconds of waiting for a roster that has not arrived, land
      // on the section that owns it rather than leaving the visitor at the top.
      if (attempts === 25) usedFallback = true;
      if (jump() || attempts > 40) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!ballotRequired || isAdmin || !user) return;
    if (!window.location.hash.startsWith('#codename-ballot')) {
      setIsCodenameBallotView(true);
      window.location.hash = 'codename-ballot';
    }
  }, [ballotRequired, isAdmin, user]);

  const handleOpenJoin = () => {
    setAuthMode('join');
    setIsAuthOpen(true);
  };

  const clearAppHash = () => {
    if (window.location.hash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  };

  const scrollToTop = () => window.scrollTo({ top: 0, behavior: 'instant' });

  // Home always returns to the first workspace a signed-in person sees after
  // login: Member Portal overview for members and Admin Core for administrators.
  /**
   * Open the administrator console, and give it an address.
   *
   * This is the difference between "the console is open" and "the website has
   * gone". The console used to open with the hash CLEARED, so the address was
   * the site root and reloading it landed in Admin Core — with the front page
   * unreachable without knowing a hash. A console now always names itself in
   * the URL, which also means Back returns to the console instead of the site.
   */
  const openConsole = (workspace: 'controller' | 'builder' | 'phantom' | 'vault' = 'controller') => {
    setIsDashboard(false);
    setIsMemberVault(false);
    setIsCommunityWorkspace(false);
    setConsoleWorkspace(workspace);
    const hash = workspace === 'builder' ? '#builder'
      : workspace === 'phantom' ? '#phantom'
        : workspace === 'vault' ? '#vault'
          : '#admin';
    if (window.location.hash !== hash) {
      // `replaceState` does NOT fire `hashchange`, so the app is not re-routed
      // out of the console it was just told to open.
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    }
    scrollToTop();
  };

  const goToPostLoginHome = () => {
    if (isAdmin) {
      openConsole('controller');
      return;
    }
    setIsCommunityWorkspace(false);
    setIsMemberVault(false);
    setActiveTab('home');
    if (user) setIsDashboard(true);
    else setIsDashboard(false);
    clearAppHash();
    scrollToTop();
  };

  /**
   * Leave the console and read the website as a visitor does.
   *
   * Administrators are visitors too. Without a way back they had only "Sign
   * out", which is not the same thing, and a public address sent to them
   * opened the console instead of the page.
   */
  const returnToPublicSite = (tab = 'home') => {
    setIsCommunityWorkspace(false);
    setIsMemberVault(false);
    setIsDashboard(false);
    setConsoleWorkspace(null);
    setActiveTab(tab);
    clearAppHash();
    scrollToTop();
  };

  const signOut = () => {
    auth.logout();
    setUser(null);
    setIsDashboard(false);
    setIsMemberVault(false);
    setIsCommunityWorkspace(false);
    setIsAdmin(false);
    setConsoleWorkspace('controller');
    setActiveTab('home');
    clearAppHash();
    scrollToTop();
  };

  const toggleDashboard = () => {
    if (isAdmin) {
      goToPostLoginHome();
      return;
    }
    if (user) {
      setIsCommunityWorkspace(false);
      setIsMemberVault(false);
      setIsDashboard(true);
      setActiveTab('home');
      clearAppHash();
      scrollToTop();
      return;
    }
    setAuthMode('login');
    setIsAuthOpen(true);
  };

  /**
   * Where a person should be standing the moment they are signed in.
   *
   * The rule this replaces was "signing in sends you to the console", and it is
   * wrong twice over:
   *
   *   • An administrator who signs in from a public page (they usually do it on
   *     a phone, from the nav) was thrown into Admin Core — so the page they
   *     were reading, and the link they arrived on, vanished. `#leadership`
   *     then "leads to home" no matter what the URL said.
   *   • A member was dropped on the portal overview even when the link they
   *     followed named something specific.
   *
   * A hash that names a page is therefore followed, for everybody. Signing in
   * only decides what happens when the hash names nothing.
   */
  const settleAfterLogin = (authenticatedUser: AuthUser) => {
    const hash = window.location.hash;
    const id = hash.replace(/^#\/?/, '').split(/[/?]/)[0].trim().toLowerCase();

    if (hash.startsWith('#builder')) {
      setFounderSeat(null);
      setIsCommunityWorkspace(false);
      setIsMemberVault(false);
      setActiveTab('home');
      if (isAdminUser(authenticatedUser)) {
        setIsAdmin(true);
        setIsDashboard(false);
        setConsoleWorkspace('builder');
      } else {
        setIsAdmin(false);
        setIsDashboard(true);
      }
      return true;
    }

    if (hash.startsWith('#phantom') || hash.startsWith('#phantom-applications')) {
      setIsCommunityWorkspace(false);
      setIsMemberVault(false);
      setActiveTab('home');
      if (authenticatedUser.isPhantom || authenticatedUser.role === 'phantom') {
        setIsAdmin(true);
        setIsDashboard(false);
        setConsoleWorkspace('phantom');
      } else {
        setIsAdmin(false);
        setIsDashboard(true);
      }
      return true;
    }

    // An administrator who signs in from the bare root asked for the console.
    // There is no page in the address for them to be sent back to, and the
    // Console door they just used is the one control that should be rewarded
    // with the console rather than with the home page. Before this branch
    // existed the console was still reachable — the header keeps its door — but
    // the sign-in itself appeared to do nothing except change the button to
    // "Sign out". `return false` hands control to the caller, whose next step
    // for an administrator is `openConsole('controller')`.
    //
    // Only the bare root qualifies: `#home` and every other public hash are
    // deliberate destinations and must keep winning (a link someone sent must
    // not turn into the console).
    if (!hash || hash === '#') {
      if (isAdminUser(authenticatedUser)) return false;
    }

    // A public page — including `#leadership` and a seat's own `#founders/…`
    // page — is the destination, whoever just signed in.
    if (!hash || hash === '#' || isPublicSiteHash(hash) || isBusinessQuotationAnchor(window.location.pathname, hash)) {
      const seat = hash.match(/^#\/?founders\/([a-z]+)/i);
      // `#founders/<seat>` is a page of its own; landing on the roster instead
      // of the page the person was reading is the same bug in another costume.
      if (seat) {
        setFounderSeat(seat[1].toLowerCase());
        setIsCommunityWorkspace(false);
        setIsMemberVault(false);
        setActiveTab('about');
        if (isAdminUser(authenticatedUser)) {
          setIsAdmin(true);
          setIsDashboard(false);
          setConsoleWorkspace(null);
        } else {
          setIsAdmin(false);
          setIsDashboard(false);
        }
        return true;
      }
      setIsCommunityWorkspace(false);
      setIsMemberVault(false);
      setFounderSeat(null);
      setActiveTab(tabFromHash(hash));
      if (isAdminUser(authenticatedUser)) {
        // The console is still one click away; it is not the destination.
        setIsAdmin(true);
        setIsDashboard(false);
        setConsoleWorkspace(null);
      } else {
        setIsAdmin(false);
        // A member who asked for a page gets the page, not their dashboard.
        setIsDashboard(false);
      }
      return true;
    }

    if (id === 'member-vault') {
      setIsAdmin(isAdminUser(authenticatedUser));
      setIsCommunityWorkspace(false);
      setActiveTab('home');
      setIsMemberVault(true);
      setIsDashboard(!isAdminUser(authenticatedUser));
      return true;
    }

    return false;
  };

  const handleLoginSuccess = (authenticatedUser: AuthUser) => {
    const shouldResumeCommunity = resumeCommunityAfterLogin;
    setResumeCommunityAfterLogin(false);
    setUser(authenticatedUser);
    setIsAuthOpen(false);
    setIsAdmin(isAdminUser(authenticatedUser));

    if (shouldResumeCommunity) {
      setCommunityOrigin(communityOriginFor(authenticatedUser));
      setIsCommunityWorkspace(true);
      setActiveTab('community');
      setIsDashboard(false);
      setIsMemberVault(false);
      if (window.location.hash !== '#community') window.history.pushState(null, '', `${window.location.pathname}${window.location.search}#community`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // Follow the address they signed in on.
    if (settleAfterLogin(authenticatedUser)) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    // Nothing in the address to honour: administrators get their console, and
    // members get the portal they just asked for.
    if (isAdminUser(authenticatedUser)) {
      openConsole('controller');
    } else {
      setIsDashboard(true);
      setIsMemberVault(false);
      setIsCommunityWorkspace(false);
      void enforceCodenameBallot(authenticatedUser);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCommunityHub = (origin: CommunityOrigin = communityOriginFor(user)) => {
    setCommunityOrigin(origin);
    setIsCommunityWorkspace(true);
    setIsMemberVault(false);
    setIsDashboard(false);
    setActiveTab('community');
    if (window.location.hash !== '#community') window.location.hash = 'community';
    scrollToTop();
  };

  /**
   * A hash that names a page of the public website is followed as one, even by
   * an administrator sitting in the console. This is the case the user hit:
   * the address `https://coderxsociety.pages.dev/#leadership` is a link people
   * send each other, and the person sending it is usually PHANTOM.
   */
  useEffect(() => {
    const onHashChange = () => {
      const current = userRef.current;
      if (!current || !isAdminUser(current)) return;
      const hash = window.location.hash;
      if (!hash || hash === '#') return;
      if (!isPublicSiteHash(hash) && !isBusinessQuotationAnchor(window.location.pathname, hash)) return;
      if (hash.startsWith('#builder')) return;
      setConsoleWorkspace(null);
      setIsDashboard(false);
      // `#community` is the Community Hub — the same destination a visitor gets
      // — not a section of the public site that happens to be called Community.
      // Reading it as a plain page closed the hub on the very click that asked
      // for it, leaving the promo section behind (reported from the nav: the
      // Community tab "is not what was there earlier").
      if (tabFromHash(hash) === 'community') {
        setCommunityOrigin(communityOriginFor(current));
        setIsMemberVault(false);
        setIsCommunityWorkspace(true);
        setActiveTab('community');
        return;
      }
      setIsCommunityWorkspace(false);
      setActiveTab(tabFromHash(hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  /**
   * The Member Portal, from anywhere.
   *
   * It always means the login page for someone who is not signed in, whichever
   * page they are on — including the Community Hub, which is its own workspace
   * with no site navbar. Signing in then resumes what they were reading.
   */
  const requestCommunityLogin = () => {
    setResumeCommunityAfterLogin(true);
    setAuthMode('login');
    setIsAuthOpen(true);
  };

  const returnFromCommunity = () => {
    setIsCommunityWorkspace(false);
    setActiveTab('home');
    setIsMemberVault(false);
    if (communityOrigin === 'member') {
      setIsDashboard(true);
    } else if (communityOrigin === 'phantom') {
      setIsDashboard(false);
      setConsoleWorkspace('phantom');
    } else if (communityOrigin === 'admin') {
      setIsDashboard(false);
      setConsoleWorkspace('controller');
    } else {
      setIsDashboard(false);
    }
    clearAppHash();
    scrollToTop();
  };

  const handleTabChange = (tabId: string) => {
    const section = SECTION_MAP[tabId];
    const tab = section ? section.tab : tabId;
    const isBuilderPreview = isAdmin && consoleWorkspace === 'builder';
    // An administrator who picks a public section is asking for the website,
    // not for another panel of the console.
    if (isAdmin && !isBuilderPreview && isPublicSiteHash(`#${tabId}`)) setConsoleWorkspace(null);
    setActiveTab(tab);
    if (tab === 'community' && !isBuilderPreview) {
      setCommunityOrigin(communityOriginFor(user));
      setIsCommunityWorkspace(true);
    } else if (!isBuilderPreview) {
      setIsCommunityWorkspace(false);
    }
    setIsDashboard(false);
    // The visual Website Builder uses the same page tabs for its preview. Its
    // navigation should not replace the builder with the Community workspace.
    if (!isBuilderPreview && window.location.hash !== `#${tabId}`) window.location.hash = tabId;
    if (tabId === tab) {
      scrollToTop();
    } else {
      setTimeout(() => document.getElementById(tabId)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
    }
  };

  // Standalone workspaces (Class & Groups, Student Portal, PHANTOM) return
  // BEFORE the shell below, so they never mounted <AppDialogHost/>. Every
  // appDialog prompt or confirmation inside them therefore waited forever and
  // the buttons looked dead. Each standalone view mounts the dialog host too.
  const withDialogs = (node: React.ReactNode) => (<>{node}<AppDialogHost /></>);

  // CodeRx Business Solutions — the division's own addresses (`/business`,
  // `/business/solutions`, …).
  //
  // Placed first, because it is a PATH and every other branch below reads the
  // hash: without returning here, `/business` would fall through to whatever
  // `tabFromHash('')` decided and render the Society home page instead.
  //
  // Two things this branch must get right, and both have bitten this file
  // before:
  //
  //   1. It renders its own scaffold — header, footer, dialogs. It therefore
  //      mounts <AppDialogHost/> and its own <AuthModal> here, because this
  //      branch returns before `shell` is built. There is exactly ONE login
  //      dialog in the app; the division does not define a second one.
  //   2. The Member Portal must still open the login page from a business
  //      address. The division gets the very same two handlers the Society
  //      navbar's Member Portal uses — `goToPostLoginHome` for an
  //      administrator, `toggleDashboard` for everyone — so there is no second
  //      handler to drift out of step.
  // The division is a *path*, but the console is a *hash*. `/business/...` with
  // no console workspace means the visitor is reading the division and gets its
  // own shell. `consoleWorkspace !== null` means an administrator just asked for
  // the Console from inside the division: `openConsole` can only write
  // `#admin`/`#phantom`, so without this the early return re-rendered the
  // division and the Console door looked dead. The path is left alone (the
  // address stays inside `/business`), but the console is what gets rendered.
  if (isBusinessEntryAddress(window.location.pathname) && consoleWorkspace === null) {
    return withDialogs(
      <>
        <BusinessShell
          links={siteContent.links}
          media={siteContent.media}
          copy={siteContent.copy}
          // The same two handlers the Society navbar uses for its Member Portal
          // control: an administrator still reaches the console, and anyone else
          // gets the portal — or the login dialog when they are not signed in.
          // Reusing them is the whole point; a second handler would be a second
          // behaviour to keep in step.
          onOpenPortal={isAdmin ? goToPostLoginHome : toggleDashboard}
          portalLabel={isAdmin ? 'Console' : isDashboard ? 'Exit Portal' : 'Member Portal'}
          // Read-only: does an existing CodeRx session exist? This only decides
          // whether the *optional* cross-device controls appear. The selection
          // itself never requires an account.
          signedIn={Boolean(user)}
        />
        {/* The app's single sign-in dialog, in the same configuration the rest
            of App uses. Mounted here because this branch returns before
            `shell` exists — an early return without it would leave the
            division's Member Portal button looking dead. */}
        <AuthModal
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          onLoginSuccess={handleLoginSuccess}
          onGoToTerms={() => { setIsAuthOpen(false); handleTabChange('terms'); }}
          defaultMode={authMode}
        />
      </>,
    );
  }

  // A one-time passkey link stands alone: no member shell, no sign-in.
  if (passkeyLinkCode) {
    return withDialogs(<PasskeyLinkPage code={passkeyLinkCode} onExit={() => { window.location.hash = ''; setPasskeyLinkCode(null); }} />);
  }

  // Sampling — its own workspace, and each team's own stage. A team link
  // carries its whole credential, so it opens without any member session.
  if (samplingRoute?.page === 'team') {
    return withDialogs(<SamplingTeam token={samplingRoute.token} onExit={() => { window.location.hash = ''; setSamplingRoute(null); }} />);
  }
  // A share link may join; a participant link opens one person's own record.
  if (samplingRoute?.page === 'join') {
    return withDialogs(
      <SamplingJoin token={samplingRoute.token} onExit={() => { window.location.hash = ''; setSamplingRoute(null); }} />,
    );
  }
  if (samplingRoute?.page === 'me') {
    return withDialogs(
      <SamplingParticipant token={samplingRoute.token} onExit={() => { window.location.hash = ''; setSamplingRoute(null); }} />,
    );
  }
  if (samplingRoute) {
    return withDialogs(
      <SamplingWorkspace
        route={samplingRoute}
        onExit={() => { window.location.hash = '#class-groups'; }}
      />,
    );
  }

  // Class & Group Management workspaces: standalone, like the client portal.
  if (classGroupsView === 'student') {
    return withDialogs(
      <ErrorBoundary label="The student portal" onReset={() => { window.location.hash = '#class-groups/student'; }}>
        <StudentPortal inviteCode={classInviteCode} voteTarget={studentVoteTarget} leaderTarget={studentLeaderTarget} onExit={() => { window.location.hash = ''; setClassGroupsView(null); setClassInviteCode(null); setStudentVoteTarget(null); setStudentLeaderTarget(null); }} />
      </ErrorBoundary>,
    );
  }
  if (classGroupsView === 'phantom') {
    return withDialogs(
      <ErrorBoundary label="PHANTOM class oversight">
        <PhantomClassGroups onExit={() => { window.location.hash = ''; setClassGroupsView(null); }} />
      </ErrorBoundary>,
    );
  }
  if (classGroupsView === 'workspace' && user) {
    return withDialogs(
      <ErrorBoundary label="Class & Group Management" onReset={() => { window.location.hash = '#class-groups'; }}>
        <ClassGroupsWorkspace onExit={() => { window.location.hash = ''; setClassGroupsView(null); }} />
      </ErrorBoundary>,
    );
  }

  // A founding seat's page renders inside the public site shell (same navbar,
  // same footer), so it feels like part of the website rather than an app.
  //
  // It returns from here, which is why it needs its own <AuthModal>: the
  // navbar's Member Portal button opened nothing on this page, because the one
  // dialog in the app is mounted in the shell further down. Every page that
  // carries the navbar has to be able to sign someone in.
  if (founderSeat) {
    return (
      <div className="brand-app min-h-screen">
        <Navbar onDashboardToggle={isAdmin ? goToPostLoginHome : toggleDashboard} onSignOut={isAdmin ? signOut : undefined} isDashboard={isDashboard} isAdmin={isAdmin} activeTab={activeTab} setActiveTab={handleTabChange} copy={siteContent.copy} media={siteContent.media} />
        <AuthModal
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          onLoginSuccess={handleLoginSuccess}
          onGoToTerms={() => { setIsAuthOpen(false); handleTabChange('terms'); }}
          defaultMode={authMode}
        />
        <main>
          <ErrorBoundary label="This founder page" onReset={() => { window.location.hash = 'leadership'; }}>
            <FounderPage seat={founderSeat} />
          </ErrorBoundary>
        </main>
        <Footer links={siteContent.links} copy={siteContent.copy} media={siteContent.media} />
        <AppDialogHost />
      </div>
    );
  }

  // The client portal is a standalone workspace: no public navbar, no member
  // session, no dashboard chrome. A client is not a member of Code Rx Society.
  if (isClientPortalView) {
    return <ClientPortal links={siteContent.links} />;
  }

  if (isSharedVaultView) {
    return <VaultSharedDocument onClose={() => { window.location.hash = ''; setIsSharedVaultView(false); window.scrollTo({ top: 0, behavior: 'instant' }); }} />;
  }

  if (isResetView) {
    return <ResetPassword onDone={() => { window.location.hash = ''; setIsResetView(false); window.scrollTo({ top: 0, behavior: 'instant' }); }} />;
  }

  if (isActivationView) {
    return <ActivateAccount
      onDone={() => { window.location.hash = ''; setIsActivationView(false); }}
      onActivated={(activatedUser) => { setIsActivationView(false); handleLoginSuccess(activatedUser); }}
    />;
  }

  // The unfinished identity ballot is an enforced full-page workspace. A member
  // cannot accidentally navigate around it and abandon three revealed choices.
  if (!isAdmin && user && isCodenameBallotView) {
    return <CodenameBallot codenamePath={user.codenamePath} onClaimed={async () => {
      const refreshed = await auth.me();
      if (refreshed) setUser(refreshed);
      setBallotRequired(false);
      setIsCodenameBallotView(false);
      setIsDashboard(true);
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }} />;
  }

  // Member Vault is deliberately returned outside the public/dashboard shell.
  // No dashboard sidebar, public navbar, or constrained parent remains mounted.
  if (!isAdmin && isDashboard && isMemberVault) {
    return <Vault workspaceMode="member" onBack={() => { setIsMemberVault(false); if (window.location.hash.startsWith('#member-vault')) window.location.hash = ''; }} onHome={goToPostLoginHome} />;
  }

  // PHANTOM Vault already returns its standalone workspace from AdminPanel;
  // returning it directly here likewise removes the Admin shell completely.
  if (!isCommunityWorkspace && isAdmin && consoleWorkspace && (consoleWorkspace === 'vault' || consoleWorkspace === 'phantom')) {
    return <><AdminPanel siteContent={siteContent} setSiteContent={handleSetSiteContent} workspace={consoleWorkspace} onWorkspaceChange={setConsoleWorkspace} activeTab={activeTab} onNavigate={handleTabChange} onJoin={handleOpenJoin} onOpenCommunity={() => openCommunityHub('phantom')} onHome={goToPostLoginHome} onViewSite={returnToPublicSite} user={user} /><AppDialogHost /></>;
  }

  const inImmersiveWorkspace = isCommunityWorkspace || (isAdmin && Boolean(consoleWorkspace)) || (!isAdmin && isDashboard);
  const mainContent = isCommunityWorkspace
    ? <CommunityHub user={user} onLogin={requestCommunityLogin} onOpenPortal={user ? undefined : requestCommunityLogin} onBack={returnFromCommunity} onHome={goToPostLoginHome} initialArea={user ? 'private' : 'public'} standalone backLabel={communityOrigin === 'phantom' ? 'PHANTOM' : communityOrigin === 'member' ? 'Portal' : communityOrigin === 'admin' ? 'Admin' : 'Back'} />
    : isAdmin && consoleWorkspace
      ? <AdminPanel siteContent={siteContent} setSiteContent={handleSetSiteContent} workspace={consoleWorkspace} onWorkspaceChange={setConsoleWorkspace} activeTab={activeTab} onNavigate={handleTabChange} onJoin={handleOpenJoin} onOpenCommunity={() => openCommunityHub(user?.isPhantom ? 'phantom' : 'admin')} onHome={goToPostLoginHome} onViewSite={returnToPublicSite} user={user} />
      : isDashboard
        ? <Dashboard user={user} onOpenVault={() => { setIsMemberVault(true); window.location.hash = 'member-vault'; }} onOpenCommunity={() => openCommunityHub('member')} onBackToSite={returnToPublicSite} onSignOut={signOut} />
        : <SiteFlow siteContent={siteContent} activeTab={activeTab} onJoin={handleOpenJoin} includeFooter includeJoinCta />;

  const shell = (
    <div className="brand-app min-h-screen">
      {!inImmersiveWorkspace && <Navbar onDashboardToggle={isAdmin ? goToPostLoginHome : toggleDashboard} onSignOut={isAdmin ? signOut : undefined} isDashboard={isDashboard} isAdmin={isAdmin} activeTab={activeTab} setActiveTab={handleTabChange} copy={siteContent.copy} media={siteContent.media} />}
      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onLoginSuccess={handleLoginSuccess}
        onGoToTerms={() => { setIsAuthOpen(false); handleTabChange('terms'); }}
        defaultMode={authMode}
      />
      {!isDashboard && !isAdmin && <button onClick={handleOpenJoin} className="fixed bottom-6 right-5 z-50 grid h-14 w-14 place-items-center rounded-full border border-[#b8ff3d] bg-[#b8ff3d] text-[0.66rem] font-black uppercase tracking-wide text-[#020604] shadow-[0_0_24px_rgba(184,255,61,0.35)] transition-all hover:scale-110 active:scale-95 md:hidden"><span className="text-xl font-black leading-none uppercase">Join</span></button>}
      <main>{mainContent}</main>
      {/* The Connect Card is one page for the whole public site: the footer link
          and any other control open the same instance. */}
      <ConnectCardPage links={siteContent.links} />
      {/* One dialog surface for the whole app: the real replacement for the
          browser's alert/confirm/prompt boxes. */}
      <AppDialogHost />
    </div>
  );

  // One provider for the whole app: every screen reads the published emoji
  // replacements from the same media map the site content already carries.
  const withEmojis = <SiteEmojiProvider media={siteContent.media}>{shell}</SiteEmojiProvider>;

  // Public pages use the same design renderer as the live builder, without
  // any selectable outlines or editor controls.
  return !isAdmin && !isDashboard
    ? <VisualEditorProvider enabled={false} interactionMode="preview" selected={null} select={() => undefined} design={siteContent.design}>{withEmojis}</VisualEditorProvider>
    : withEmojis;
}

export default App;
