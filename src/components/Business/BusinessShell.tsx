/**
 * CodeRx Business Solutions — the shell and the division's router.
 *
 * This is the one component `App.tsx` renders for any `/business` address. It
 * owns three things and nothing else:
 *
 *   1. **The address.** It keeps the current page in state, follows pushes and
 *      back/forward (`popstate`), and intercepts plain left-clicks on internal
 *      business links so navigation does not reload the whole single-file
 *      bundle. Modified clicks (new tab, new window, middle click) are left to
 *      the browser: those must keep working.
 *   2. **The document.** Title and description are updated per page, because a
 *      shared link should describe the page it opens.
 *   3. **The door.** `onOpenPortal` is passed straight through to the header.
 *      It is *the same* handler `App.tsx` gives the Society navbar, so the
 *      division opens the existing login dialog — it never mounts a second one.
 *      This is the regression the phase exists to prevent.
 *
 * There is no client-side catalogue fetch, no store and no data layer here.
 * Everything in this phase is content that ships with the bundle.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ShoppingBag } from 'lucide-react';
import {
  businessPage,
  businessPath,
  isBusinessAddress,
  resolveBusinessLocation,
  type BusinessPageId,
} from '../../lib/business/routes';
import { SelectionProvider, useSelection } from '../../lib/business/useSelection';
import { BizNav } from './BizNav';
import { BusinessSelectionPanel, MergeConflictPanel } from './BusinessSelectionPanel';
import { BusinessSetupStudio } from './BusinessSetupStudio';
import { BizFooter } from './BizFooter';
import { BusinessHome } from './BusinessHome';
import { BusinessCatalogue } from './BusinessCatalogue';
import { BusinessShowroom } from './BusinessShowroom';

/**
 * Change the address without reloading the single-file bundle.
 *
 * A full navigation here would re-download 2.3 MB to leave a room, so this
 * pushes instead — and only falls back to a real navigation where History is
 * unavailable.
 */
const pushBusinessAddress = (path: string): void => {
  try {
    window.history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  } catch {
    window.location.href = path;
  }
};
import { BusinessProductDetail } from './BusinessProductDetail';
import {
  BusinessAboutPage,
  BusinessBusinessesPage,
  BusinessContactPage,
  BusinessServicesPage,
  BusinessSolutionsPage,
} from './BusinessPages';
import { BusinessQuotationsPage } from './BusinessQuotations';

/**
 * Page titles come from the page table in `routes.ts` — one source, so a name
 * can never disagree between the header, the mobile sheet, the footer and the
 * browser tab. Only the root is special-cased, because "Business Solutions" is
 * a better tab title than the bare word "Home".
 */
const pageTitle = (page: BusinessPageId): string =>
  page === 'home' ? 'Business Solutions' : businessPage(page).label;

const PAGE_DESCRIPTIONS: Record<BusinessPageId, string> = {
  home: 'Business software, POS devices, computers, printers, networking and support from CodeRx Business Solutions — supplied, installed and supported, quoted in writing.',
  businesses: 'The kinds of business CodeRx Business Solutions sets up, and how a setup is planned.',
  solutions: 'The six categories CodeRx Business Solutions supplies: software, POS devices, computers, printers, networking, and installation and support.',
  products: 'Business software, POS devices, computers, printers and networking from CodeRx Business Solutions — with prices confirmed in your quotation.',
  setup: 'Build a business setup in six steps and ask for a written quotation — no checkout, no payment.',
  services: 'Computer setup, software deployment, networking, printer configuration, maintenance and backup from CodeRx Business Solutions.',
  quotations: 'Follow a quotation requested from CodeRx Business Solutions.',
  about: 'CodeRx Business Solutions is the business technology division of Code Rx Society.',
  contact: 'Contact CodeRx Business Solutions for a written quotation.',
  showroom: 'Walk through a 3D showroom of CodeRx Business Solutions products — the same catalogue, in one room.',
};

/** Internal links the shell should take over. */
const isInternalBusinessHref = (href: string): boolean =>
  href.startsWith('/business') && !href.startsWith('//');

export const BusinessShell = ({
  links,
  onOpenPortal,
  portalLabel,
  signedIn = false,
}: {
  /** The published site links, so contact details stay in one place. */
  links?: Record<string, string>;
  /** Opens the existing Society login dialog. */
  onOpenPortal?: () => void;
  portalLabel?: string;
  /**
   * Whether the existing CodeRx session is present. Used only to decide whether
   * the *optional* "keep it between devices" controls appear — never to gate the
   * selection itself, which works for a guest and always will.
   */
  signedIn?: boolean;
}) => {
  const [location, setLocation] = useState(() =>
    resolveBusinessLocation(window.location.pathname, window.location.hash));
  // The page as it was on the very first render, so a full reload is never
  // mistaken for a navigation and `scrollTo` does not fight the browser.
  const firstRender = useRef(true);

  const syncFromAddress = useCallback(() => {
    setLocation(resolveBusinessLocation(window.location.pathname, window.location.hash));
  }, []);

  // Back and forward. The app's own navigations push; the browser reports them
  // here. (`hashchange` cannot fire for a path change, which is why this
  // division listens to `popstate` and not to the hash.)
  useEffect(() => {
    window.addEventListener('popstate', syncFromAddress);
    return () => window.removeEventListener('popstate', syncFromAddress);
  }, [syncFromAddress]);

  // A business link that is a plain left-click becomes a push. Everything else
  // — ctrl/meta/shift clicks, other buttons, `target` — is the browser's.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as HTMLElement | null)?.closest?.('a');
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (!href || anchor.getAttribute('target')) return;
      if (!isInternalBusinessHref(href)) return;
      const url = new URL(href, window.location.origin);
      if (url.hash) return; // an in-page anchor stays an in-page anchor
      event.preventDefault();
      if (url.pathname !== window.location.pathname) {
        window.history.pushState(null, '', url.pathname);
      }
      syncFromAddress();
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [syncFromAddress]);

  // Title and description follow the page.
  useEffect(() => {
    document.title = `${pageTitle(location.page)} | CodeRx Business Solutions`;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', PAGE_DESCRIPTIONS[location.page]);
    if (!firstRender.current) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    firstRender.current = false;
  }, [location.page]);

  const body = useMemo(() => {
    switch (location.page) {
      case 'businesses': return <BusinessBusinessesPage />;
      case 'solutions': return <BusinessSolutionsPage />;
      case 'services': return <BusinessServicesPage />;
      case 'about': return <BusinessAboutPage />;
      case 'contact': return <BusinessContactPage links={links} />;
      // `/business/products/:publicId` — a product's own page.
      //
      // The segment is opaque (`biz-pos-terminal`), never a sequential id, so a
      // visitor cannot enumerate drafts by counting. Whether it exists is the
      // server's answer: the detail component renders a 404-shaped page for an
      // unknown or unpublished id, which is the same page either way.
      case 'products':
        return location.rest.length > 0
          ? <BusinessProductDetail publicId={location.rest[0]} />
          : <BusinessCatalogue />;
      // The Studio is real as of this phase. `quotations` is still the planned
      // screen: the request form ships with the next phase, and the panel's
      // button points at the section that will hold it.
      // `/business/showroom` — the 3D prototype.
      //
      // `fallback` is the ordinary catalogue, rendered by the same component the
      // catalogue page uses. That is what makes "the catalogue is never behind
      // the showroom" true rather than aspirational: if the device refuses, the
      // chunk fails, or the customer leaves, the list is already there.
      case 'showroom': return (
        <BusinessShowroom
          fallback={<BusinessCatalogue />}
          // Leaving goes back to the catalogue at its own address, so the
          // customer's Back button and a shared link both keep working. The
          // shell's click interception turns this into a history push.
          onExit={() => pushBusinessAddress(businessPath('products'))}
        />
      );
      case 'setup': return <BusinessSetupStudio />;
      // Phase 12: the real journey. Every "Request a quotation" in the division has
      // pointed here since Phase 5, at a page that said tracking was coming; the
      // routes behind it were live and tested the whole time.
      case 'quotations': return <BusinessQuotationsPage />;
      case 'home':
      default: return <BusinessHome />;
    }
  }, [location.page, location.rest, links]);

  return (
    <SelectionProvider signedIn={signedIn}>
      <ShellBody
        location={location}
        links={links}
        onOpenPortal={onOpenPortal}
        portalLabel={portalLabel}
        signedIn={signedIn}
        body={body}
      />
    </SelectionProvider>
  );
};

/**
 * The shell's own markup.
 *
 * Split out so it can call `useSelection()` — a component cannot read a context it
 * is itself providing. Everything below is the original shell, unchanged apart
 * from the added selection trigger and the mounted panel.
 */
const ShellBody = ({
  location,
  links,
  onOpenPortal,
  portalLabel,
  signedIn,
  body,
}: {
  location: ReturnType<typeof resolveBusinessLocation>;
  links?: Record<string, string>;
  onOpenPortal?: () => void;
  portalLabel?: string;
  signedIn: boolean;
  body: ReactNode;
}) => {
  const selection = useSelection();

  return (
    <div className="biz brand-app">
      <a href="#biz-main" className="biz-skip">Skip to content</a>
      <BizNav current={location.page} onOpenPortal={onOpenPortal} portalLabel={portalLabel} />
      <main id="biz-main" tabIndex={-1}>
        {/* An unknown address is not a dead end and not a redirect that hides
            the mistake: the visitor is told, and given the way back. */}
        {location.unknown && (
          <div className="biz-section biz-section--light" role="status">
            <div className="biz-container">
              <p className="biz-body">
                There is no page at that address. You are on the Business Solutions home page.
              </p>
            </div>
          </div>
        )}
        {body}
        <MergeConflictPanel />
      </main>
      {/* The room is the whole page: a footer underneath it would only be
          reachable by scrolling past a canvas that never scrolls. */}
      {location.page !== 'showroom' && <BizFooter links={links} />}

      {/* The one selection panel, mounted once for the whole division, so a
          customer never meets two lists that disagree. */}
      <BusinessSelectionPanel signedIn={signedIn} />

      {/* The floating trigger. Present on every page except the Studio, which
          already shows the selection in its own summary column. */}
      {location.page !== 'setup' && !selection.panelOpen && (
        <button
          type="button"
          className="biz-sel-trigger"
          /*
           * Marked so the stylesheet can move it out of the room's way on a short
           * screen, where the fixed bottom-right corner lands on the showroom's
           * department bar. Everywhere else this attribute changes nothing.
           */
          data-showroom={location.page === 'showroom' ? 'true' : undefined}
          onClick={selection.openPanel}
          aria-label={`Open your selection${selection.empty ? '' : ` — ${selection.count} ${selection.count === 1 ? 'item' : 'items'}`}`}
        >
          <span className="biz-sel-trigger-icon" aria-hidden="true">
            <ShoppingBag className="h-4 w-4" />
          </span>
          {/* The badge *is* the count. Repeating it in the text made the button read
              "Your selection · 11" to anyone copying it or listening to it, and the
              visible badge said 1 — two numbers for one fact. */}
          <span className="biz-sel-trigger-text">Your selection</span>
          {!selection.empty && (
            <span className="biz-sel-trigger-count" aria-hidden="true">{selection.count}</span>
          )}
        </button>
      )}
    </div>
  );
};

/**
 * Whether `App.tsx` should hand the screen to the division.
 *
 * Exported so the host decision is testable on its own, and so the shell never
 * has to guess. It is intentionally narrow: only `/business` and its children.
 * `/l/<token>` is the Client Portal's address and must not match here.
 */
export const isBusinessEntryAddress = (pathname: string): boolean => isBusinessAddress(pathname);
