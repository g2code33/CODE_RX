import { useCallback, useEffect, useState } from 'react';
import { Download, Globe, Loader2, Mail, MessageCircle, Phone, QrCode, Send, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { connectCardChannels, onOpenConnectCard, saveContactCard, type ContactChannel } from '../lib/connectCard';
import { getLink } from '../data/editorSchema';
import { ConnectCardAnimation } from './ConnectCardAnimation';

/**
 * The Connect Card, full page.
 *
 * Three deliberate choices:
 *
 *   • the two card faces are ordinary image files (`/connect-card-front.jpg`
 *     and `/connect-card-back.jpg`), so the page stays a few kilobytes and the
 *     faces are cached and reused instead of being re-sent as base64 on every
 *     visit;
 *   • the QR beside them is a real PNG that a phone camera decodes — a code
 *     painted into a JPEG is a picture of a QR code, not a scannable one;
 *   • the card does not turn over on its own. Tapping it flips it, because a
 *     card that moves before you have read it hides its own contents.
 */

const CHANNEL_ICONS: Record<ContactChannel['kind'], LucideIcon> = {
  phone: Phone,
  whatsapp: MessageCircle,
  email: Mail,
  website: Globe,
  telegram: Send,
};

const Row = ({ channel }: { channel: ContactChannel }) => {
  const Icon = CHANNEL_ICONS[channel.kind] || Globe;
  return (
    <a
      href={channel.href}
      {...(channel.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="group flex items-center gap-4 rounded-2xl border border-[#16a34a]/25 bg-white p-3.5 no-underline transition hover:-translate-y-0.5 hover:border-[#15803d]/60 hover:shadow-[0_8px_24px_rgba(21,128,61,0.12)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803d]"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#15803d] text-white">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="block text-[0.6rem] font-black uppercase tracking-[0.18em] text-[#15803d]">{channel.label}</span>
        <span className="block truncate text-sm font-bold text-[#0f172a]">{channel.display}</span>
      </span>
    </a>
  );
};

export const ConnectCardPage = ({ links }: { links?: Record<string, string> }) => {
  const [open, setOpen] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [backLoaded, setBackLoaded] = useState(false);
  const [qrLoaded, setQrLoaded] = useState(false);

  const openPage = useCallback(() => {
    setOpen(true);
    if (window.location.hash !== '#connect-card') window.history.pushState({ coderxConnectCard: true }, '', '#connect-card');
  }, []);

  const closePage = useCallback(() => {
    setOpen(false);
    if (window.history.state?.coderxConnectCard) window.history.back();
    else if (window.location.hash === '#connect-card') window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }, []);

  /**
   * Leaving the card FOR somewhere else.
   *
   * `closePage` goes back — which is right for a close button and wrong for a
   * link: the card was pushed onto the history, so going back landed on the
   * page the visitor came from and the destination in the link was never
   * visited. "Or reach a founding leader directly" therefore appeared to do
   * nothing, or returned to Home, no matter what its href said.
   */
  const leaveFor = useCallback((hash: string) => {
    setOpen(false);
    const target = hash.replace(/^#/, '');
    if (window.history.state?.coderxConnectCard) {
      // Replace the card's own entry so Back does not reopen it, then set the
      // hash — which is what the visitor actually asked for.
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
      // The history call above does not fire `hashchange` on its own, and the
      // app resolves its route from that event, so it is announced by hand.
      try {
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } catch {
        window.dispatchEvent(new Event('hashchange'));
      }
    } else if (window.location.hash !== hash) {
      window.location.hash = target;
    }
  }, []);

  // Opened from the footer, the hero or a direct link.
  useEffect(() => onOpenConnectCard(openPage), [openPage]);
  useEffect(() => {
    if (window.location.hash === '#connect-card') setOpen(true);
    const onPop = () => setOpen(window.location.hash === '#connect-card');
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('hashchange', onPop); };
  }, []);

  // The phone's Back button closes the page; Escape does the same on a desk.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closePage(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [open, closePage]);

  if (!open) return null;

  const channels = connectCardChannels(links);
  const title = getLink(links, 'connectCard.title', "Let's build a smarter, more innovative future together.");
  const tagline = getLink(links, 'connectCard.tagline', 'Connect · Collaborate · Grow. Coding the Future of Pharmacy.');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Contact Code Rx Society"
      className="fixed inset-0 z-[120] overflow-y-auto bg-[#f6fbf2] text-[#0f172a]"
    >
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(21,128,61,0.10),transparent_55%)]" />
      <div className="relative mx-auto flex min-h-full w-full max-w-5xl flex-col px-5 pb-14 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-8">
        <header className="flex items-center justify-between gap-4 py-2">
          <div className="flex items-center gap-3">
            <img src="/CODE%20RX11.png" alt="" width={40} height={40} loading="lazy" decoding="async" className="h-10 w-10 rounded-xl object-contain" />
            <div>
              <p className="text-lg font-black leading-none tracking-tight text-[#15803d]">CODE Rx</p>
              <p className="mt-1 text-[0.58rem] font-black uppercase tracking-[0.34em] text-[#64748b]">Society</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closePage}
            aria-label="Close the Connect Card"
            className="grid h-11 w-11 place-items-center rounded-full border border-[#16a34a]/30 bg-white text-[#0f172a] transition hover:border-[#15803d] hover:bg-[#15803d] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803d]"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="mt-6 grid items-start gap-8 lg:mt-10 lg:grid-cols-[minmax(0,420px)_1fr] lg:gap-12">
          {/* --- the card faces ------------------------------------------- */}
          <div className="mx-auto w-full max-w-[400px] lg:sticky lg:top-6">
            <button
              type="button"
              onClick={() => setFlipped((current) => !current)}
              aria-label={flipped ? 'Show the front of the card' : 'Show the back of the card'}
              aria-pressed={flipped}
              className="group relative block w-full cursor-pointer overflow-hidden rounded-2xl border border-[#16a34a]/25 bg-[#040704] shadow-[0_18px_50px_rgba(21,128,61,0.22)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#15803d]"
            >
              {/* Both faces are laid out; only one is visible, so the flip is a
                  transform and never a re-download. */}
              <img
                src="/connect-card-front.jpg"
                alt="Code Rx Society Connect Card — front"
                width={600}
                height={380}
                loading="lazy"
                decoding="async"
                className="block w-full transition-opacity duration-500"
                style={{ opacity: flipped ? 0 : 1 }}
              />
              <img
                src="/connect-card-back.jpg"
                alt="Code Rx Society Connect Card — back, with contact details and a QR code"
                width={600}
                height={380}
                loading="lazy"
                decoding="async"
                onLoad={() => setBackLoaded(true)}
                className="absolute inset-0 block h-full w-full transition-opacity duration-500"
                style={{ opacity: flipped && backLoaded ? 1 : 0 }}
              />
            </button>
            <p className="mt-3 text-center text-[0.62rem] font-black uppercase tracking-[0.16em] text-[#64748b]">
              {flipped ? 'Back — contact & QR' : 'Front — tap to turn the card'}
            </p>

            {/* The uploaded animation, running full time and directly BELOW the
                card that flips. It loops here on purpose: this is the page where
                the motion belongs, not the hero. */}
            <div className="mt-6 overflow-hidden rounded-2xl border border-[#16a34a]/25 bg-[#040704] p-3 shadow-[0_10px_30px_rgba(21,128,61,0.15)]">
              <ConnectCardAnimation />
            </div>
            <p className="mt-2 text-center text-[0.6rem] font-black uppercase tracking-[0.16em] text-[#64748b]">
              Neon · Stack · Flip · Hero — the card in motion
            </p>
          </div>

          {/* --- every detail, and the code to scan ----------------------- */}
          <div>
            <h1 className="text-3xl font-black leading-tight tracking-tight sm:text-4xl">
              {title}
            </h1>
            <p className="mt-3 text-sm font-semibold text-[#475569] sm:text-base">{tagline}</p>

            <div className="mt-7 grid gap-2.5 sm:grid-cols-2">
              {channels.map((channel) => <Row key={channel.id} channel={channel} />)}
            </div>

            <div className="mt-7 flex flex-col items-start gap-5 rounded-2xl border border-[#16a34a]/25 bg-white p-5 sm:flex-row sm:items-center">
              <div className="relative h-[132px] w-[132px] shrink-0 rounded-xl bg-white p-1">
                {!qrLoaded && (
                  <span className="absolute inset-0 grid place-items-center text-[#15803d]"><Loader2 className="h-5 w-5 animate-spin" /></span>
                )}
                <img
                  src="/coderx-qr.png"
                  alt="QR code — scan with a phone camera to message Code Rx Society on WhatsApp"
                  width={132}
                  height={132}
                  loading="lazy"
                  decoding="async"
                  onLoad={() => setQrLoaded(true)}
                  className="h-full w-full object-contain"
                />
              </div>
              <div>
                <p className="flex items-center gap-2 text-base font-black text-[#0f172a]">
                  <QrCode className="h-4 w-4 text-[#15803d]" /> Scan to connect
                </p>
                <p className="mt-1 text-sm leading-6 text-[#475569]">
                  Point a phone camera at the code to open our WhatsApp directly — this is the same code printed on the card.
                </p>
                <button
                  type="button"
                  onClick={() => saveContactCard(links)}
                  className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#15803d] px-5 py-2.5 text-sm font-black text-white transition hover:bg-[#166534] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803d]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" /> Save contact
                </button>
              </div>
            </div>

            <a
              href="#leadership"
              onClick={(event) => {
                // A plain modifier-click (new tab, new window) is the browser's
                // business, not ours.
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                leaveFor('#leadership');
              }}
              data-testid="connect-card-leadership"
              className="mt-6 inline-flex items-center gap-2 text-[0.68rem] font-black uppercase tracking-[0.16em] text-[#15803d] hover:underline"
            >
              Or reach a founding leader directly →
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
