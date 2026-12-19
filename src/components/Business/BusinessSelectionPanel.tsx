/**
 * CodeRx Business Solutions — the Quick Selection panel.
 *
 * A side panel rather than a page, because selecting is something you do *while*
 * browsing: a customer who has to leave the products to look at their list loses
 * the thread. The panel is reachable from every products and product page, and
 * from the Studio.
 *
 * Language, taken literally from the brief:
 *   · it is a **selection**, never a cart or a checkout
 *   · there is **no payment field** of any kind
 *   · selecting creates **no order** — the only thing a customer can do from here
 *     is ask for a quotation
 *
 * Prices:
 *   · a confirmed public price is shown from the products data the server sent
 *   · an item without one is listed as "Price on request" and is **excluded** from
 *     the confirmed subtotal, which is labelled as a subtotal of confirmed prices
 *     only — never as a total, because it is not one.
 */
import { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  CloudOff,
  Info,
  Loader2,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { businessPath } from '../../lib/business/routes';
import { useSelection } from '../../lib/business/useSelection';
import { useReducedMotion } from 'framer-motion';
import { BizLinkButton } from './BizPrimitives';
import { useCataloguePrices } from './useCataloguePrices';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export const BusinessSelectionPanel = ({ signedIn }: { signedIn: boolean }) => {
  const selection = useSelection();
  const reduce = useReducedMotion() === true;
  const prices = useCataloguePrices();

  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  /**
   * Escape closes, and focus goes back where it came from.
   *
   * Focus is *moved* into the panel on open and *restored* on close, because a
   * panel that swallows focus leaves a keyboard user stranded behind it.
   */
  useEffect(() => {
    if (!selection.panelOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        selection.closePanel();
        return;
      }
      // A light trap: Tab cycles within the panel while it is open as a modal on
      // narrow screens. On wide screens the panel is non-modal and Tab may leave.
      if (event.key !== 'Tab') return;
      if (window.innerWidth >= 1024) return;
      const focusables = panelRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, textarea, select, [tabindex]:not([tabindex="-1"])',
      );
      if (!focusables || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [selection.panelOpen, selection]);

  const pricing = useMemo(() => {
    let confirmedMinor = 0;
    let confirmedCount = 0;
    let unpricedCount = 0;
    for (const line of selection.state.lines) {
      const price = prices.forProduct(line.publicId);
      if (price) {
        confirmedMinor += price.minor * line.quantity;
        confirmedCount += 1;
      } else {
        unpricedCount += 1;
      }
    }
    return { confirmedMinor, confirmedCount, unpricedCount, currency: prices.currency };
  }, [selection.state.lines, prices]);

  const formatted = prices.format(pricing.confirmedMinor);

  return (
    <>
      {/* The scrim: only on narrow screens, where the panel is a sheet. */}
      <AnimatePresence>
        {selection.panelOpen && (
          <motion.div
            key="scrim"
            className="biz-sel-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.18 }}
            onClick={selection.closePanel}
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selection.panelOpen && (
          <motion.aside
            key="panel"
            ref={panelRef}
            className="biz-sel-panel"
            aria-label="Your selection"
            initial={reduce ? { opacity: 0 } : { x: '100%', opacity: 0 }}
            animate={reduce ? { opacity: 1 } : { x: 0, opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { x: '100%', opacity: 0 }}
            transition={reduce ? { duration: 0 } : { type: 'tween', ease: [0.22, 1, 0.36, 1], duration: 0.32 }}
          >
            <header className="biz-sel-head">
              <div>
                <p className="biz-eyebrow">Your selection</p>
                <p className="biz-sel-count">
                  {selection.empty
                    ? 'Nothing selected yet'
                    : `${plural(selection.count, 'item', 'items')} · ${plural(selection.units, 'unit', 'units')}`}
                </p>
              </div>
              <button
                ref={closeRef}
                type="button"
                className="biz-sel-close"
                onClick={selection.closePanel}
                aria-label="Close your selection"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </header>

            {/* Storage problems, stated where the customer is working. */}
            {selection.notices.length > 0 && (
              <div className="biz-sel-notices">
                {selection.notices.map((notice, index) => (
                  <div key={`${notice.message}-${index}`} className={`biz-sel-notice biz-sel-notice--${notice.kind}`}>
                    <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <p className="biz-sel-notice-text">{notice.message}</p>
                    <button
                      type="button"
                      className="biz-sel-notice-dismiss"
                      onClick={() => selection.dismissNotice(index)}
                      aria-label="Dismiss this message"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="biz-sel-body">
              {!selection.ready ? (
                <p className="biz-small">Reading your saved selection…</p>
              ) : selection.empty ? (
                <div className="biz-sel-empty">
                  <Info className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
                  <p className="biz-h3 mt-3">Nothing selected yet</p>
                  <p className="biz-body mt-2">
                    Add products and services from Products, or build a whole setup in the
                    Setup Studio. Nothing is ordered by selecting it — you receive a written
                    price offer first.
                  </p>
                  <div className="mt-5 flex flex-col gap-2">
                    <BizLinkButton to={businessPath('products')} variant="primary" onClick={selection.closePanel}>
                      Browse products
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </BizLinkButton>
                    <BizLinkButton to={businessPath('setup')} variant="secondary">
                      Build your setup
                    </BizLinkButton>
                  </div>
                </div>
              ) : (
                <>
                  <ul className="biz-sel-lines">
                    {selection.state.lines.map((line) => (
                      <li key={line.publicId} className="biz-sel-line">
                        <div className="biz-sel-line-head">
                          <div className="min-w-0">
                            <p className="biz-sel-line-name">{line.name}</p>
                            <p className="biz-sel-line-kind">
                              {line.kind === 'service' ? 'Service' : line.kind === 'package' ? 'Package' : 'Product'}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="biz-sel-remove"
                            onClick={() => selection.remove(line.publicId)}
                            aria-label={`Remove ${line.name} from your selection`}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="biz-sel-line-foot">
                          <div className="biz-stepper" role="group" aria-label={`Quantity for ${line.name}`}>
                            <button
                              type="button"
                              className="biz-stepper-btn"
                              onClick={() => selection.setQty(line.publicId, line.quantity - 1)}
                              aria-label={`One fewer ${line.name}`}
                            >
                              <Minus className="h-3 w-3" aria-hidden="true" />
                            </button>
                            <span className="biz-stepper-value" aria-live="polite">{line.quantity}</span>
                            <button
                              type="button"
                              className="biz-stepper-btn"
                              onClick={() => selection.setQty(line.publicId, line.quantity + 1)}
                              aria-label={`One more ${line.name}`}
                            >
                              <Plus className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>

                          {prices.forProduct(line.publicId) ? (
                            <span className="biz-sel-price">
                              {prices.format((prices.forProduct(line.publicId)?.minor || 0) * line.quantity)}
                            </span>
                          ) : (
                            <span className="biz-sel-price biz-sel-price--request">Price on request</span>
                          )}
                        </div>

                        <label className="biz-sel-note">
                          <span className="sr-only">Note for {line.name}</span>
                          <input
                            type="text"
                            value={line.note}
                            onChange={(event) => selection.noteFor(line.publicId, event.target.value)}
                            placeholder="Add a note for this item"
                            className="biz-sel-note-input"
                          />
                        </label>
                      </li>
                    ))}
                  </ul>

                  <label className="biz-sel-overall">
                    <span className="biz-eyebrow">Anything else we should know?</span>
                    <textarea
                      value={selection.state.note}
                      onChange={(event) => selection.setOverallNote(event.target.value)}
                      rows={2}
                      placeholder="Two counters, a back office, and the stockroom needs to reach the same records."
                      className="biz-sel-textarea"
                    />
                  </label>

                  {/* The subtotal is explicitly a subtotal of CONFIRMED prices. */}
                  <div className="biz-sel-totals">
                    <div className="biz-sel-total-row">
                      <span>Confirmed prices subtotal</span>
                      <span className="biz-sel-total-value">{formatted}</span>
                    </div>
                    {/* Exactly one explanation. When nothing is confirmed, saying both
                        "these items are excluded" and "nothing is confirmed" is the same
                        fact twice, and two notes read as two problems. */}
                    {pricing.confirmedCount === 0 ? (
                      <p className="biz-sel-excluded">
                        No item in this selection has a confirmed public price yet, so the subtotal
                        is GHS 0.00. Every price will be confirmed in writing before your price offer is sent.
                        This is an estimate of confirmed prices only. This is not a total or a final price offer.
                      </p>
                    ) : pricing.unpricedCount > 0 ? (
                      <p className="biz-sel-excluded">
                        {plural(pricing.unpricedCount, 'item is', 'items are')} excluded from this
                        subtotal because {pricing.unpricedCount === 1 ? 'its price needs' : 'their prices need'} a
                        price offer. This is an estimate of confirmed prices only. This is not a total or a final price offer.
                      </p>
                    ) : null}
                  </div>
                </>
              )}
            </div>

            {!selection.empty && (
              <footer className="biz-sel-foot">
                {/* The ONLY forward action. It starts an enquiry, not an order. */}
                <BizLinkButton
                  to={`${businessPath('quotations')}#request`}
                  variant="primary"
                  onClick={selection.closePanel}
                >
                  Start Price Enquiry
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </BizLinkButton>
                <p className="biz-sel-disclaimer">
                  Submitting a selection is an enquiry, not a purchase. Nothing is ordered,
                  reserved or charged. There is no payment step on this site.
                </p>

                <div className="biz-sel-secondary">
                  <a href={businessPath('products')} className="biz-sel-link" onClick={selection.closePanel}>
                    Continue exploring products
                  </a>
                  <button type="button" className="biz-sel-link biz-sel-link--danger" onClick={selection.clear}>
                    Clear selection
                  </button>
                </div>

                {/* Optional account sync. Hidden entirely when signed out — no
                    prompt, no nag, no "sign in to continue". */}
                {signedIn && (
                  <div className="biz-sel-sync">
                    <p className="biz-eyebrow">Keep it between devices</p>
                    {selection.syncMessage && (
                      <p className="biz-small mt-1 flex items-start gap-1.5">
                        {selection.syncState === 'saving'
                          ? <Loader2 className="mt-0.5 h-3 w-3 animate-spin" aria-hidden="true" />
                          : selection.syncState === 'saved'
                            ? <Check className="mt-0.5 h-3 w-3 text-[var(--biz-accent)]" aria-hidden="true" />
                            : <Info className="mt-0.5 h-3 w-3" aria-hidden="true" />}
                        <span>{selection.syncMessage}</span>
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="biz-btn biz-btn--secondary biz-btn--inline !min-h-[34px] !px-3 !text-[0.75rem]"
                        onClick={selection.saveToAccount}
                        disabled={selection.syncState === 'saving'}
                      >
                        Save to my account
                      </button>
                      <button
                        type="button"
                        className="biz-btn biz-btn--quiet biz-btn--inline !min-h-[34px] !px-3 !text-[0.75rem]"
                        onClick={selection.restoreFromAccount}
                        disabled={selection.syncState === 'saving'}
                      >
                        Load my account selection
                      </button>
                    </div>
                    <p className="biz-small mt-2">
                      Optional. Your selection is already saved in this browser and works without
                      an account.
                    </p>
                  </div>
                )}
              </footer>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
};

/**
 * Merge conflicts, presented for the customer to settle.
 *
 * Rendered as a separate block rather than inside the panel so it can be shown
 * wherever the merge happened, and so a conflict is never hidden below a
 * scroll fold in a long list. Nothing is auto-resolved: each row names both
 * values and asks.
 */
export const MergeConflictPanel = () => {
  const selection = useSelection();
  if (selection.mergeConflicts.length === 0) return null;

  return (
    <div className="biz-merge" role="region" aria-label="Selection merge decisions">
      <div className="biz-merge-head">
        <h2 className="biz-h3">Two devices, two versions</h2>
        <button type="button" className="biz-sel-link" onClick={selection.dismissMergeConflicts}>
          Keep what is shown
        </button>
      </div>
      <p className="biz-body mt-1">
        Your selection was combined rather than replaced, so nothing was lost. These are the
        points where the two versions disagreed — you decide each one.
      </p>
      <ul className="mt-3 list-none space-y-2 p-0">
        {selection.mergeConflicts.map((conflict, index) => (
          <li key={`${conflict.publicId}-${conflict.choiceKey || index}`} className="biz-merge-row">
            <p className="biz-body">
              <strong>{conflict.name}</strong>
              {conflict.choiceKey ? ` — ${conflict.choiceKey}` : conflict.guestNote !== undefined ? ' — note' : ' — quantity'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="biz-btn biz-btn--secondary biz-btn--inline !min-h-[34px] !px-3 !text-[0.75rem]"
                onClick={() => selection.resolveMergeConflict(conflict, 'guest')}
              >
                Use this device
                {' '}
                <span className="biz-small">
                  ({String(conflict.guestChoice ?? conflict.guestNote ?? conflict.guestQuantity)})
                </span>
              </button>
              <button
                type="button"
                className="biz-btn biz-btn--quiet biz-btn--inline !min-h-[34px] !px-3 !text-[0.75rem]"
                onClick={() => selection.resolveMergeConflict(conflict, 'account')}
              >
                Use my account
                {' '}
                <span className="biz-small">
                  ({String(conflict.accountChoice ?? conflict.accountNote ?? conflict.accountQuantity)})
                </span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

/**
 * "Add to selection", for a products card or a product page.
 *
 * Deliberately does **not** open the panel: a customer browsing a grid who adds
 * three items should not have a sheet thrown over the products after each one.
 * The button confirms in place, and the floating trigger updates its count.
 *
 * Adding the same product again raises the quantity rather than making a second
 * line — that rule lives in `selection.ts`, not here, so the panel and the Studio
 * and this button cannot disagree about it.
 */
export const AddToSelectionButton = ({
  publicId,
  kind = 'product',
  name,
  variant = 'secondary',
  className = '',
}: {
  publicId: string;
  kind?: 'product' | 'service' | 'package';
  name: string;
  variant?: 'primary' | 'secondary';
  className?: string;
}) => {
  const selection = useSelection();
  const line = selection.state.lines.find((entry) => entry.publicId === publicId);

  return (
    <button
      type="button"
      className={`biz-btn biz-btn--${variant} ${className}`}
      onClick={() => (line ? selection.openPanel() : selection.add({ publicId, kind, name }))}
      aria-label={line
        ? `${name} is in your selection — open your selection`
        : `Add ${name} to your selection`}
    >
      {line ? <Check className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
      {line ? `In your selection · ${line.quantity}` : 'Add to selection'}
    </button>
  );
};
