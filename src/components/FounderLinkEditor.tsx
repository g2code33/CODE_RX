import { useMemo, useState } from 'react';
import { Check, Copy, Link2, Plus, QrCode, Trash2 } from 'lucide-react';
import { encodeQr } from '../lib/qr';
import {
  FOUNDER_LINK_SPECS, founderLinkLabel, founderLinkSpec, linkHrefFor,
  type FounderLinkKind,
} from '../lib/founderLinks';

/**
 * Add and edit the links on a founding seat's page — with a QR for each one.
 *
 * Why the QR is here rather than only on the page: a founder is usually making
 * the link for somewhere else — a printed card, a story post, a slide. Building
 * the code at the moment they type the address is the only point where they can
 * see that it points where they meant.
 *
 * WhatsApp and the address field are the two things that used to be wrong. A
 * WhatsApp entry takes a number, not a URL, and is turned into `wa.me` as it is
 * typed; every other kind takes an address and is checked against the same rule
 * the server applies, so a link that shows a QR here is a link that will save.
 *
 * The markup is `data-*`-addressed because both editors (the member portal and
 * the public page) draw this component and both test suites reach into it.
 */

export interface FounderLinkRow {
  kind: string;
  label: string;
  handle: string;
  url: string;
}

const inputClass = 'mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100';

/** The QR for one link, drawn from the same encoder the share card uses. */
const LinkQr = ({ href, label }: { href: string; label: string }) => {
  const [note, setNote] = useState('');
  const qr = useMemo(() => {
    if (!href) return null;
    try { return encodeQr(href); } catch { return null; }
  }, [href]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(href); setNote('Copied'); }
    catch { setNote('Press and hold to copy'); }
    window.setTimeout(() => setNote(''), 2200);
  };

  if (!href) {
    return (
      <p className="mt-2 flex items-center gap-1.5 text-[0.6rem] font-semibold text-slate-400">
        <QrCode className="h-3.5 w-3.5" /> Add the address and its QR appears here.
      </p>
    );
  }

  const dim = (qr?.size || 21) + 8;

  return (
    <div className="mt-2 flex items-start gap-3 rounded-xl border border-emerald-100 bg-emerald-50/40 p-2.5" data-founder-link-qr>
      {qr ? (
        <svg
          viewBox={`0 0 ${dim} ${dim}`}
          className="h-20 w-20 shrink-0 rounded-lg bg-white p-1"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`QR code for ${label}`}
        >
          <rect width={dim} height={dim} fill="#ffffff" />
          {qr.dark.flatMap((rowCells, row) => rowCells.map((cell, col) => (cell ? (
            <rect key={`${row}-${col}`} x={4 + col} y={4 + row} width={1} height={1} fill="#000000" />
          ) : null)))}
        </svg>
      ) : (
        <span className="grid h-20 w-20 shrink-0 place-items-center rounded-lg bg-white text-[0.58rem] font-semibold text-slate-400">Too long for a QR</span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[0.55rem] font-black uppercase tracking-[0.14em] text-emerald-800">Scan to open this {label.toLowerCase()}</p>
        <p className="mt-0.5 break-all text-[0.6rem] font-semibold leading-4 text-slate-600">{href}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1 text-[0.58rem] font-black uppercase tracking-[0.1em] text-emerald-700 hover:underline">
            {note === 'Copied' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {note || 'Copy link'}
          </button>
          <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[0.58rem] font-black uppercase tracking-[0.1em] text-slate-500 hover:underline">
            <Link2 className="h-3 w-3" /> Test it
          </a>
        </div>
      </div>
    </div>
  );
};

export const FounderLinkEditor = ({
  links,
  onChange,
  max = 8,
  tone = 'emerald',
}: {
  links: FounderLinkRow[];
  onChange: (links: FounderLinkRow[]) => void;
  max?: number;
  /** `page` matches the public page's paler styles; `emerald` the portal's. */
  tone?: 'emerald' | 'page';
}) => {
  const rows = links || [];
  const fieldClass = tone === 'page' ? 'brand-input mt-1.5 px-3 py-2 text-xs' : `${inputClass} text-xs`;
  const selectClass = tone === 'page' ? 'brand-input px-2 py-1.5 text-xs' : 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700';

  const update = (index: number, patch: Partial<FounderLinkRow>) => {
    const next = rows.map((row, position) => (position === index ? { ...row, ...patch } : row));
    onChange(next);
  };

  const changeKind = (index: number, kind: string) => {
    const spec = founderLinkSpec(kind);
    update(index, {
      kind,
      // The label follows the kind unless the founder has chosen their own
      // words for a catch-all entry, which is the whole point of "Other".
      label: spec.rename ? rows[index].label || '' : spec.label,
    });
  };

  return (
    <div className="space-y-3" data-founder-links>
      {rows.length === 0 && (
        <p className="text-[0.66rem] font-semibold leading-5 text-slate-500">
          No links yet. Add WhatsApp, a site, a profile — each one gets its own QR code.
        </p>
      )}

      {rows.map((link, index) => {
        const spec = founderLinkSpec(link.kind);
        const href = linkHrefFor(link.kind, link.url);
        return (
          <div key={index} className="rounded-xl border border-slate-200 p-3" data-founder-link-row>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={FOUNDER_LINK_SPECS.some((entry) => entry.kind === link.kind) ? link.kind : 'other'}
                onChange={(event) => changeKind(index, event.target.value)}
                aria-label="Link type"
                className={selectClass}
              >
                {FOUNDER_LINK_SPECS.map((entry) => <option key={entry.kind} value={entry.kind}>{entry.label}</option>)}
              </select>
              <button
                type="button"
                onClick={() => onChange(rows.filter((_, position) => position !== index))}
                className="ml-auto inline-flex items-center gap-1 text-[0.6rem] font-black uppercase tracking-[0.14em] text-red-700 hover:underline"
                aria-label={`Remove the ${founderLinkLabel(link.kind, link.label)} link`}
              >
                <Trash2 className="h-3 w-3" /> Remove
              </button>
            </div>

            {/* "Other…" is the escape hatch: the founder names the channel. */}
            {spec.rename && (
              <input
                value={link.label}
                onChange={(event) => update(index, { label: event.target.value.slice(0, 40) })}
                placeholder="What to call it — e.g. ResearchGate"
                className={fieldClass}
                aria-label="Link name"
              />
            )}

            <input
              value={link.url}
              onChange={(event) => update(index, { url: event.target.value })}
              placeholder={spec.placeholder}
              inputMode={spec.numeric || link.kind === 'email' ? 'tel' : 'url'}
              className={fieldClass}
              aria-label={`${founderLinkLabel(link.kind, link.label)} address`}
            />

            <input
              value={link.handle}
              onChange={(event) => update(index, { handle: event.target.value.slice(0, 60) })}
              placeholder="Shown text (optional) — e.g. @phantom"
              className={fieldClass}
              aria-label="Shown text"
            />

            <LinkQr href={href} label={founderLinkLabel(link.kind, link.label)} />

            {Boolean(link.url) && !href && (
              <p className="mt-1.5 text-[0.6rem] font-semibold text-amber-700">
                {link.kind === 'whatsapp'
                  ? 'That does not look like a phone number yet — include the country code.'
                  : 'That does not look like a web address yet. It will not be saved until it does.'}
              </p>
            )}
          </div>
        );
      })}

      {rows.length < max && (
        <button
          type="button"
          onClick={() => onChange([...rows, { kind: 'website', label: 'Website', handle: '', url: '' }])}
          className="inline-flex items-center gap-1.5 text-[0.66rem] font-black uppercase tracking-[0.16em] text-emerald-700 hover:underline"
          data-founder-link-add
        >
          <Plus className="h-3.5 w-3.5" /> Add a link
        </button>
      )}

      {rows.length > 0 && (
        <p className="flex items-start gap-1.5 text-[0.6rem] font-semibold leading-4 text-slate-500">
          <QrCode className="mt-0.5 h-3 w-3 shrink-0" />
          Every link gets a QR code, so it can go on a printed card or a slide. WhatsApp takes a number; everything
          else takes a web address.
        </p>
      )}
    </div>
  );
};

export const founderLinkKindOrOther = (kind: string): FounderLinkKind =>
  (FOUNDER_LINK_SPECS.some((entry) => entry.kind === kind) ? kind : 'other') as FounderLinkKind;

export default FounderLinkEditor;
