/**
 * CodeRx Business Solutions — header.
 *
 * The division gets its own header rather than the Society navbar. It is not a
 * second website: the wordmark is the Society's own mark, unchanged, with the
 * division named underneath it, and there is one prominent control back to the
 * Society. What it does *not* do is re-implement the Society's Member Portal
 * door — that button is passed in by the host screen (`BusinessShell`) so the
 * division and the rest of the site open the *same* login dialog, never a copy.
 *
 * Movement: the mobile sheet opens with a short height/opacity transition and
 * closes the same way. There is no slide-across from the edge, no backdrop
 * blur animation and no bounce. Under `prefers-reduced-motion` it simply
 * appears (see the `.biz` block in `index.css`).
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowUpRight, Boxes, Building2, Home, Layers, Menu, MessageSquare, MessageSquareQuote,
  PanelsTopLeft, Sparkles, Store, Wrench, X } from 'lucide-react';
import { useOutsideDismiss } from '../../lib/useOutsideDismiss';
import { BIZ_DURATION, BIZ_EASE, useBusinessMotion } from '../../lib/business/motion';
import {
  BUSINESS_PAGES,
  businessPath,
  societyPath,
  type BusinessPageId,
} from '../../lib/business/routes';
import { BUSINESS_NAME, BUSINESS_PARENT } from '../../data/business';

/** The pages that appear in the header. */
/**
 * The division's own navigation — one list, so the rail, the mobile sheet and the
 * footer cannot disagree.
 *
 * The showroom is in this list for a reason worth stating plainly: it was not, and
 * so the whole 3D room was reachable only from one quiet button on the quotation
 * page. Everything about it was built and tested and none of that mattered, because
 * a customer landing on /business had no way in. A feature with no door is not a
 * feature. A suite asserts this list now, so it cannot happen again.
 */
const NAV_PAGES = BUSINESS_PAGES.filter((page) =>
  (['home', 'businesses', 'solutions', 'products', 'showroom', 'setup', 'services', 'quotations', 'contact'] as BusinessPageId[])
    .includes(page.id));

/**
 * The pages that appear in the footer's own column. Kept as its own list — the
 * footer is part of the division's scaffold even though nothing reads it from
 * here today — but the small-screen sheet no longer prints it underneath the
 * header list. Doing both is what made the sheet show Build Your Setup and
 * Contact twice.
 */
export const FOOTER_PAGES = BUSINESS_PAGES.filter((page) =>
  (['about', 'contact', 'setup'] as BusinessPageId[]).includes(page.id));

/**
 * The sheet is one list of places, grouped. The old sheet printed the header
 * pages and then the footer pages underneath, which listed Build Your Setup and
 * Contact twice — the same destination offered under two different headings,
 * which reads as a bug even when both links work. Each page appears once now.
 */
const EXPLORE_PAGES = NAV_PAGES.filter((page) =>
  (['home', 'businesses', 'solutions', 'products', 'showroom'] as BusinessPageId[]).includes(page.id));
const MORE_PAGES = NAV_PAGES.filter((page) =>
  (['setup', 'services', 'quotations', 'contact'] as BusinessPageId[]).includes(page.id));
const sheetPages = [...EXPLORE_PAGES, ...MORE_PAGES];

/** One icon per destination, so the sheet is scannable at a glance. */
const SHEET_ICONS: Partial<Record<BusinessPageId, typeof Home>> = {
  home: Home,
  businesses: Building2,
  solutions: Layers,
  products: Boxes,
  showroom: PanelsTopLeft,
  setup: Wrench,
  services: Sparkles,
  quotations: MessageSquareQuote,
  contact: MessageSquare,
};

export const BizNav = ({
  current,
  onOpenPortal,
  portalLabel = 'Member Portal',
}: {
  current: BusinessPageId;
  /**
   * Opens the *existing* Society login dialog. Optional: the harnesses that
   * render the header in isolation do not have one, and a header that throws
   * without a host would be a worse default than a header without the door.
   */
  onOpenPortal?: () => void;
  portalLabel?: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const bizMotion = useBusinessMotion();

  // Tapping anywhere else closes the sheet; so does Escape.
  useOutsideDismiss(isOpen, () => setIsOpen(false), '.biz-sheet, .biz-menu-toggle');

  // A sheet that covers the page should also hold focus until it closes, and
  // hand focus back to the control that opened it. Without this the next Tab
  // walks invisibly behind the panel.
  useEffect(() => {
    if (!isOpen) return;
    const first = panelRef.current?.querySelector<HTMLElement>('a, button');
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll<HTMLElement>('a, button')]
        .filter((element) => !element.hasAttribute('disabled'));
      if (!focusable.length) return;
      const firstElement = focusable[0];
      const lastElement = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      toggleRef.current?.focus();
    };
  }, [isOpen]);

  // Following a link closes the sheet on the same tap. The address change is
  // handled by the shell, not here.
  const close = () => setIsOpen(false);

  // While the sheet is open the floating "Your selection" trigger sits on top of
  // its last row — on a 390px screen it covered the Member Portal button. The
  // sheet is the only thing being read at that moment, so the trigger steps
  // aside; the class is removed the moment the sheet closes, and it is scoped
  // to the trigger alone.
  useEffect(() => {
    document.body.classList.toggle('biz-nav-open', isOpen);
    return () => document.body.classList.remove('biz-nav-open');
  }, [isOpen]);

  return (
    <header className="biz-nav">
      <div className="biz-container">
        <div className="biz-nav-inner">
          {/* Wordmark: the Society mark, unchanged, with the division named
              beneath. The parent name is text, not a second logo. */}
          <a
            href={businessPath('home')}
            className="flex min-w-0 shrink-0 items-center gap-2.5 overflow-hidden no-underline lg:max-w-[11.5rem]"
            aria-label={`${BUSINESS_NAME} home`}
          >
            <img
              src="/CODE%20RX11.png"
              alt=""
              width={40}
              height={40}
              className="h-8 w-8 shrink-0 object-contain"
              loading="eager"
              decoding="async"
            />
            {/* The wordmark keeps its full name on a phone, where there is room,
                and shortens to "Business Solutions" on one line once the link
                rail appears — nine destinations plus a full brand leaves the
                brand about 100px, which is how "Code Rx Soc…" over "BUSI…"
                ended up clipped on every wide screen. The full name is still in
                the link's accessible label, so nothing is lost to a screen
                reader. */}
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-[0.9rem] font-extrabold tracking-tight text-[var(--biz-text)] lg:hidden">
                {BUSINESS_PARENT}
              </span>
              <span className="truncate text-[0.62rem] font-bold uppercase tracking-[0.16em] text-[var(--biz-accent)] lg:hidden">
                Business Solutions
              </span>
              <span className="hidden truncate text-[0.82rem] font-extrabold tracking-tight text-[var(--biz-text)] lg:block">
                Business <span className="text-[var(--biz-accent)]">Solutions</span>
              </span>
            </span>
          </a>

          {/* Desktop rail. Hidden below 1024px, where the sheet takes over. */}
          <nav className="hidden min-w-0 items-center gap-0.5 lg:flex" aria-label="Business Solutions">
            {NAV_PAGES.map((page) => (
              <a
                key={page.id}
                href={businessPath(page.id)}
                className="biz-nav-link"
                /* The label is the control; below `xl` the rail is already at
                   full width, and the twenty pixels a letter-spacing tweak buys
                   is the difference between "Build Your Setup" and "Build Your
                   Setu…". */
                aria-current={current === page.id ? 'page' : undefined}
              >
                {page.label}
                {page.placeholder && <span className="biz-sr-only"> (coming soon)</span>}
              </a>
            ))}
          </nav>

          <div className="hidden items-center gap-2 lg:flex">
            {/* The way back to the institution. Always present, always the same
                destination: the site root. */}
            {/* Icon-only from `lg`, where the rail needs every pixel; the label is
                still the link's accessible name and still visible in the phone sheet. */}
            <a href={societyPath()} className="biz-btn biz-btn--quiet biz-btn--inline whitespace-nowrap" aria-label="Back to Code Rx Society" title="Back to Code Rx Society">
              <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden 2xl:inline">Code Rx Society</span>
            </a>
            {onOpenPortal && (
              <button
                type="button"
                onClick={onOpenPortal}
                data-testid="biz-member-portal"
                className="biz-btn biz-btn--quiet biz-btn--inline"
              >
                {portalLabel}
              </button>
            )}
          </div>

          {/* The small-screen menu control. Solid, labelled and counted, so it
              reads as a door with a number on it rather than three hairlines
              in a box. `aria-label` still carries the count for a screen
              reader; the badge is decoration for everyone else. */}
          <button
            ref={toggleRef}
            type="button"
            onClick={() => setIsOpen((open) => !open)}
            className="biz-menu-toggle grid lg:hidden"
            aria-expanded={isOpen}
            aria-controls="biz-mobile-sheet"
            aria-label={isOpen
              ? 'Close navigation'
              : `Open navigation — ${sheetPages.length} sections`}
            data-testid="biz-menu-toggle"
          >
            {isOpen
              ? <X aria-hidden="true" />
              : <Menu aria-hidden="true" />}
            {!isOpen && (
              <span className="biz-menu-count" aria-hidden="true">{sheetPages.length}</span>
            )}
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            id="biz-mobile-sheet"
            ref={panelRef}
            className="biz-mobile-sheet biz-sheet lg:hidden"
            initial={bizMotion.reduced ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={bizMotion.reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: bizMotion.reduced ? 0 : BIZ_DURATION.slow, ease: BIZ_EASE.out }}
            style={{ overflow: 'hidden' }}
          >
            <div className="biz-container">
              <nav className="pb-2 pt-1" aria-label="Business Solutions mobile">
                <p className="biz-mobile-group">Explore</p>
                {EXPLORE_PAGES.map((page) => {
                  const Icon = SHEET_ICONS[page.id] || Store;
                  return (
                    <a
                      key={page.id}
                      href={businessPath(page.id)}
                      onClick={close}
                      className="biz-mobile-link"
                      aria-current={current === page.id ? 'page' : undefined}
                    >
                      <Icon aria-hidden="true" />
                      <span>{page.label}</span>
                      {page.placeholder && <span className="biz-small ml-auto text-[0.7rem]">Coming soon</span>}
                    </a>
                  );
                })}
                <p className="biz-mobile-group">More</p>
                {MORE_PAGES.map((page) => {
                  const Icon = SHEET_ICONS[page.id] || Sparkles;
                  return (
                    <a
                      key={page.id}
                      href={businessPath(page.id)}
                      onClick={close}
                      className="biz-mobile-link"
                      aria-current={current === page.id ? 'page' : undefined}
                    >
                      <Icon aria-hidden="true" />
                      <span>{page.label}</span>
                    </a>
                  );
                })}
                <a href={societyPath()} onClick={close} className="biz-mobile-link">
                  <ArrowLeft aria-hidden="true" />
                  <span>Back to Code Rx Society</span>
                  <ArrowUpRight className="!ml-auto !h-3.5 !w-3.5" aria-hidden="true" />
                </a>
              </nav>
              {onOpenPortal && (
                <div className="pb-4">
                  <button
                    type="button"
                    onClick={() => { close(); onOpenPortal(); }}
                    data-testid="biz-member-portal-mobile"
                    className="biz-btn biz-btn--secondary w-full"
                  >
                    {portalLabel}
                  </button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};
