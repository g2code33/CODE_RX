import { useState } from 'react';
import { useOutsideDismiss } from '../lib/useOutsideDismiss';
import { ArrowLeft, ArrowUpRight, Briefcase, Home, Menu, Users, X } from 'lucide-react';
import { NAV_LINKS } from '../data/mockData';
import { MediaAsset } from '../data/editorSchema';
import { getCopy, getMedia } from '../data/editorSchema';
import { EditableImage, EditableRegion, EditableText } from './VisualEditorContext';
import { ClientPortalEntry } from './ClientPortalEntry';
import { ClassGroupsEntry } from './ClassGroupsEntry';

export const Navbar = ({
  onDashboardToggle,
  onSignOut,
  isDashboard,
  isAdmin = false,
  activeTab,
  setActiveTab,
  copy,
  media,
}: {
  onDashboardToggle: () => void;
  /** Only an administrator reading the site needs a separate way out. */
  onSignOut?: () => void;
  isDashboard: boolean;
  isAdmin?: boolean;
  activeTab: string;
  setActiveTab: (id: string) => void;
  copy?: Record<string, string>;
  media?: Record<string, MediaAsset>;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  // Tapping anywhere off the mobile menu closes it (Escape too).
  useOutsideDismiss(isOpen, () => setIsOpen(false), '.brand-nav-dropdown, [aria-label="Close navigation"], [aria-label="Open navigation"]');
  const logo = getMedia(media, 'brand.logoSmall', { src: '/CODE%20RX11.png', alt: 'Code Rx Society' });

  const goHome = () => {
    setActiveTab('home');
    setIsOpen(false);
  };

  const goBack = () => {
    setIsOpen(false);
    if (window.history.length > 1) window.history.back();
    else goHome();
  };

  const navLabel = (id: string, fallback: string) => getCopy(copy, `nav.${id}`, fallback);
  // An administrator reading the website is a visitor like anyone else, and the
  // only control they used to get was "Sign out" — so the console was reachable
  // ONLY by signing out. Landing on the page you asked for after signing in was
  // therefore indistinguishable from "the admin panel did not open". The door
  // back is a first-class control now, beside Sign out rather than instead of it.
  const portalCopyKey = isAdmin ? 'nav.portal.console' : isDashboard ? 'nav.portal.exit' : 'nav.portal.enter';
  const portalLabel = isAdmin ? 'Console' : isDashboard ? 'Exit Portal' : 'Member Portal';

  return (
    <EditableRegion as="nav" elementKey="nav.section" label="Navigation bar" className="brand-nav fixed inset-x-0 top-0 z-50 backdrop-blur-xl">
      <div className="mx-auto flex h-[4.5rem] max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:px-10">
        <button
          type="button"
          onClick={goHome}
          className="group flex min-w-0 items-center gap-2.5 text-left"
          aria-label="Go to CODE Rx Society home"
        >
          <span className="brand-logo-plate relative grid h-12 w-12 shrink-0 place-items-center p-1 sm:h-14 sm:w-14">
            <EditableImage elementKey="nav.logo" mediaKey="brand.logoSmall" label="Navigation logo" src={logo.src} alt={logo.alt} className="h-full w-full object-contain" />
          </span>
          <span className="header-wordmark flex flex-col">
            <span className="header-wordmark-title"><EditableText elementKey="nav.brand.before" copyKey="nav.brand.before" label="Navigation brand">{getCopy(copy, 'nav.brand.before', 'CODE')}</EditableText> <span><EditableText elementKey="nav.brand.accent" copyKey="nav.brand.accent" label="Navigation brand accent">{getCopy(copy, 'nav.brand.accent', 'Rx')}</EditableText></span></span>
            <span className="header-wordmark-subtitle"><EditableText elementKey="nav.brand.subtitle" copyKey="nav.brand.subtitle" label="Navigation subtitle">{getCopy(copy, 'nav.brand.subtitle', 'Society')}</EditableText></span>
          </span>
        </button>

        <div className="hidden items-center gap-0.5 lg:flex">
          {!isDashboard && <button type="button" onClick={goBack} className="mr-1 grid h-9 w-9 place-items-center rounded-lg text-[#244f31] transition hover:bg-[#0f2a17]/5" aria-label="Go back" title="Back"><ArrowLeft className="h-4 w-4" /></button>}
          {!isDashboard && NAV_LINKS.map((link) => (
            <a
              key={link.id}
              href={`#${link.id}`}
              onClick={() => setActiveTab(link.id)}
              aria-current={activeTab === link.id ? 'page' : undefined}
              className={`brand-nav-link rounded-lg px-2.5 py-2.5 xl:px-3 ${activeTab === link.id ? 'is-active' : ''}`}
            >
              <EditableText elementKey={`nav.link.${link.id}`} copyKey={`nav.${link.id}`} label={`${link.label} navigation label`}>{navLabel(link.id, link.label)}</EditableText>
            </a>
          ))}
          {/* The dedicated Class & Group Management door: it lives right next
              to the client access door so a visitor can jump straight to the
              classes area — organizers land in their workspace, students in
              their portal. */}
          {!isDashboard && <span className="ml-3"><ClassGroupsEntry variant="icon" /></span>}
          {/* The client door. A client who was sent an access key has one
              question — where do I type it — so on wide screens the header says
              the words, and the key icon stays on narrow ones. */}
          {!isDashboard && <span className="ml-3"><ClientPortalEntry variant="icon" /></span>}
          {/* CodeRx Business Solutions — the commercial division's door.
              A plain path link, not a hash: the division has its own addresses
              (`/business`), which survive a refresh and can be shared. */}
          {!isDashboard && (
            <a
              href="/business"
              data-testid="nav-business-solutions"
              className="ml-3 hidden rounded-lg px-2.5 py-2 text-[0.72rem] font-black uppercase tracking-[0.1em] text-[#244f31] transition hover:bg-[#0f2a17]/5 xl:inline-flex"
              title="CodeRx Business Solutions — business technology, supplied and supported"
            >
              Business
            </a>
          )}
          <button
            type="button"
            onClick={onDashboardToggle}
            className={isDashboard ? 'brand-button brand-button--small ml-3' : 'brand-button brand-button--small ml-2'}
            data-testid="nav-console-door"
          >
            <EditableText elementKey="nav.portal" copyKey={portalCopyKey} label="Portal button label">{getCopy(copy, portalCopyKey, portalLabel)}</EditableText>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
          {isAdmin && onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              data-testid="nav-sign-out"
              className="ml-2 rounded-xl px-3 py-2 text-[0.68rem] font-black uppercase tracking-[0.12em] text-[#475569] transition hover:bg-[#0f172a]/5 hover:text-[#0f172a]"
            >
              Sign out
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsOpen((open) => !open)}
          className="grid h-10 w-10 place-items-center rounded-xl border border-[#06110a]/15 text-[#0f2a17] transition-colors hover:bg-[#0f2a17]/5 lg:hidden"
          aria-expanded={isOpen}
          aria-label={isOpen ? 'Close navigation' : 'Open navigation'}
        >
          {isOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {isOpen && (
        <div className="brand-nav-dropdown px-5 pb-5 pt-3 shadow-2xl backdrop-blur-xl lg:hidden">
          <div className="mx-auto max-w-[1440px] space-y-1">
            {!isDashboard && <div className="grid grid-cols-2 gap-2 pb-2">
              <button
                type="button"
                onClick={goBack}
                className="flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-xs font-black text-white hover:bg-white/15 transition-colors"
              >
                <ArrowLeft className="h-4 w-4 text-white" />
                Back
              </button>
              <button
                type="button"
                onClick={goHome}
                className="flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-xs font-black text-white hover:bg-white/15 transition-colors"
              >
                <Home className="h-4 w-4 text-white" />
                Home
              </button>
            </div>}
            {!isDashboard && NAV_LINKS.map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                onClick={() => {
                  setActiveTab(link.id);
                  setIsOpen(false);
                }}
                className={`brand-nav-link block rounded-xl px-4 py-3.5 ${activeTab === link.id ? 'is-active' : ''}`}
              >
                <EditableText elementKey={`nav.mobile.${link.id}`} copyKey={`nav.${link.id}`} label={`${link.label} mobile navigation label`}>{navLabel(link.id, link.label)}</EditableText>
              </a>
            ))}
            <a
              href="#class-groups"
              onClick={() => setIsOpen(false)}
              className="brand-nav-link mt-1 flex items-center gap-2 rounded-xl px-4 py-3.5"
              title="CODE Rx — Class & Group Management"
            >
              <Users className="h-4 w-4" />
              Classes &amp; Groups
            </a>
            {!isDashboard && (
              <a
                href="/business"
                onClick={() => setIsOpen(false)}
                className="brand-nav-link flex items-center gap-2 rounded-xl px-4 py-3.5"
                title="CodeRx Business Solutions — business technology, supplied and supported"
              >
                <Briefcase className="h-4 w-4" />
                Business Solutions
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                onDashboardToggle();
                setIsOpen(false);
              }}
              className="brand-button mt-3 w-full"
            >
              <EditableText elementKey="nav.mobile.portal" copyKey={portalCopyKey} label="Mobile portal button label">{getCopy(copy, portalCopyKey, portalLabel)}</EditableText>
              <ArrowUpRight className="h-4 w-4" />
            </button>
            {!isDashboard && <ClientPortalEntry variant="tile" className="mt-3" />}
          </div>
        </div>
      )}
    </EditableRegion>
  );
};
