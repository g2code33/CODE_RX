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
import { ArrowLeft, Menu, X } from 'lucide-react';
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

/** The pages that appear in the footer's own column. */
export const FOOTER_PAGES = BUSINESS_PAGES.filter((page) =>
  (['about', 'contact', 'setup'] as BusinessPageId[]).includes(page.id));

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

  return (
    <header className="biz-nav">
      <div className="biz-container">
        <div className="biz-nav-inner">
          {/* Wordmark: the Society mark, unchanged, with the division named
              beneath. The parent name is text, not a second logo. */}
          <a
            href={businessPath('home')}
            className="flex min-w-0 items-center gap-2.5 no-underline"
            aria-label={`${BUSINESS_NAME} home`}
          >
            <img
              src="/CODE%20RX11.png"
              alt=""
              width={40}
              height={40}
              className="h-9 w-9 shrink-0 object-contain sm:h-10 sm:w-10"
              loading="eager"
              decoding="async"
            />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-[0.9rem] font-extrabold tracking-tight text-[var(--biz-text)]">
                {BUSINESS_PARENT}
              </span>
              <span className="truncate text-[0.62rem] font-bold uppercase tracking-[0.16em] text-[var(--biz-accent)]">
                Business Solutions
              </span>
            </span>
          </a>

          {/* Desktop rail. Hidden below 1024px, where the sheet takes over. */}
          <nav className="hidden items-center gap-0.5 lg:flex" aria-label="Business Solutions">
            {NAV_PAGES.map((page) => (
              <a
                key={page.id}
                href={businessPath(page.id)}
                className="biz-nav-link"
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
            <a href={societyPath()} className="biz-btn biz-btn--quiet biz-btn--inline">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Code Rx Society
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

          <button
            ref={toggleRef}
            type="button"
            onClick={() => setIsOpen((open) => !open)}
            className="biz-menu-toggle grid h-11 w-11 place-items-center rounded-xl border border-[var(--biz-accent-line)] text-[var(--biz-text)] transition-colors hover:border-[var(--biz-accent)] hover:text-[var(--biz-accent)] lg:hidden"
            aria-expanded={isOpen}
            aria-controls="biz-mobile-sheet"
            aria-label={isOpen ? 'Close navigation' : 'Open navigation'}
          >
            {isOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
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
              <nav className="py-2" aria-label="Business Solutions mobile">
                {NAV_PAGES.map((page) => (
                  <a
                    key={page.id}
                    href={businessPath(page.id)}
                    onClick={close}
                    className="biz-mobile-link"
                    aria-current={current === page.id ? 'page' : undefined}
                  >
                    <span>{page.label}</span>
                    {page.placeholder && <span className="biz-small text-[0.7rem]">Coming soon</span>}
                  </a>
                ))}
                {FOOTER_PAGES.map((page) => (
                  <a
                    key={page.id}
                    href={businessPath(page.id)}
                    onClick={close}
                    className="biz-mobile-link"
                    aria-current={current === page.id ? 'page' : undefined}
                  >
                    <span>{page.label}</span>
                  </a>
                ))}
                <a href={societyPath()} onClick={close} className="biz-mobile-link">
                  <span className="flex items-center gap-2">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    Back to Code Rx Society
                  </span>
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
