import { useEffect, useState } from 'react';
import { ArrowUpRight, BadgeCheck, Loader2, UsersRound } from 'lucide-react';
import { getCopy } from '../data/editorSchema';
import { Founder, foundersApi } from '../lib/founders';
import { SectionLink } from './SectionLink';
import { PharmacyBackground } from './PharmacyBackground';
import { EditableText } from './VisualEditorContext';
import { FounderShare } from './FounderShare';

/**
 * The six founding seats, on the About page.
 *
 * This section reads the live roster rather than the media library, because a
 * founder has to be able to change their own page without a deploy. It
 * degrades honestly: while the roster loads it shows nothing invented, and if
 * the API is unreachable it falls back to the seats' published remits so the
 * leadership section is never blank or wrong.
 */

const SEAT_LABELS = ['PHANTOM', 'NEXUS', 'GHOST', 'FALCON', 'QUANTUM', 'MATRIX'] as const;

/** Shown only if the API cannot answer at all. Remits are role descriptions,
 *  not personal claims, so they stay accurate offline. */
const FALLBACK: Founder[] = [
  { seat: 'phantom', codename: 'PHANTOM', roleLabel: 'PHANTOM', remit: 'Founder administration — the platform authority of CODE Rx Society.', headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: null, contact: [], editable: false, updatedAt: null },
  { seat: 'nexus', codename: 'NEXUS', roleLabel: 'NEXUS', remit: 'Coordination & Operations.', headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: null, contact: [], editable: false, updatedAt: null },
  { seat: 'ghost', codename: 'GHOST', roleLabel: 'GHOST', remit: 'Research & Intelligence.', headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: null, contact: [], editable: false, updatedAt: null },
  { seat: 'falcon', codename: 'FALCON', roleLabel: 'FALCON', remit: 'Community & Partnerships.', headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: null, contact: [], editable: false, updatedAt: null },
  { seat: 'quantum', codename: 'QUANTUM', roleLabel: 'QUANTUM', remit: 'Technology & Innovation.', headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: null, contact: [], editable: false, updatedAt: null },
  { seat: 'matrix', codename: 'MATRIX', roleLabel: 'MATRIX', remit: 'Systems & Knowledge.', headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: null, contact: [], editable: false, updatedAt: null },
];

/** The seat's initials, used when a founder has not uploaded a photograph. */
const initials = (label: string) => label.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'CR';

export const Founders = ({ copy }: { copy?: Record<string, string> }) => {
  const [founders, setFounders] = useState<Founder[] | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let alive = true;
    foundersApi.list()
      .then((rows) => { if (alive) setFounders(rows); })
      .catch(() => { if (alive) { setFounders(FALLBACK); setOffline(true); } });
    return () => { alive = false; };
  }, []);

  const roster = founders ?? [];
  const unknownSeats = SEAT_LABELS.filter((label) => !roster.some((row) => row.roleLabel === label || row.seat.toUpperCase() === label));

  return (
    <section id="founders" className="brand-section brand-section--alt py-28 sm:py-36">
      <PharmacyBackground layout="clinic" />
      <div className="relative z-10 mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-10">
        <div className="mb-14 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <div className="brand-eyebrow mb-5">
              <UsersRound className="h-3.5 w-3.5" />
              <EditableText elementKey="founders.eyebrow" copyKey="founders.eyebrow" label="Founders eyebrow">{getCopy(copy, 'founders.eyebrow', 'The six founding seats')}</EditableText>
            </div>
            <h2 className="brand-title text-4xl sm:text-5xl lg:text-6xl">
              <EditableText elementKey="founders.title" copyKey="founders.title" label="Founders heading">{getCopy(copy, 'founders.title', 'Six seats.')}</EditableText>
              <br />
              <span className="brand-gradient-text">
                <EditableText elementKey="founders.title-accent" copyKey="founders.titleAccent" label="Founders heading accent">{getCopy(copy, 'founders.titleAccent', 'One society.')}</EditableText>
              </span>
            </h2>
            <p className="brand-copy mt-6 max-w-2xl text-base">
              <EditableText elementKey="founders.description" copyKey="founders.description" label="Founders description">
                {getCopy(copy, 'founders.description', 'Each founding leader keeps their own page — their remit, their work, and the contact details they chose to publish.')}
              </EditableText>
            </p>
          </div>
          <SectionLink id="founders" />
        </div>

        {founders === null ? (
          <div className="brand-card flex items-center gap-3 p-6 text-sm text-[#475569]">
            <Loader2 className="h-4 w-4 animate-spin text-[#15803d]" />
            Loading the founding seats…
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {roster.map((founder, index) => (
              <a
                key={founder.seat}
                href={`#founders/${founder.seat}`}
                className="brand-card brand-card-hover group relative overflow-hidden p-6 sm:p-7"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-[#16a34a]/25 bg-[#15803d]/5">
                      {founder.photoUrl ? (
                        <img src={founder.photoUrl} alt={founder.codename} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                      ) : (
                        <span className="grid h-full w-full place-items-center text-lg font-black tracking-tight text-[#15803d]">
                          {initials(founder.roleLabel)}
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="brand-number brand-number--lime">0{index + 1} / FOUNDING SEAT</span>
                      <h3 className="mt-2 text-xl font-black tracking-tight text-[#0f172a]">{founder.roleLabel}</h3>
                    </div>
                  </div>
                  <ArrowUpRight className="h-5 w-5 shrink-0 text-[#15803d] transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                </div>
                <p className="mt-5 text-sm font-semibold leading-6 text-[#0f172a]">{founder.headline || founder.remit}</p>
                {founder.focusAreas.length > 0 && (
                  <p className="mt-3 text-xs font-black uppercase tracking-[0.16em] text-[#15803d]">
                    {founder.focusAreas.slice(0, 3).join(' · ')}
                  </p>
                )}
                {/* The seat's own QR, right on the roster card: someone can
                    scan a founder's page from the About page without opening
                    anything first. */}
                <div className="mt-5">
                  <FounderShare seat={founder.seat} label={founder.roleLabel} compact />
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-[#16a34a]/20 pt-4">
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#475569]">
                    {founder.contact.length ? `${founder.contact.length} contact ${founder.contact.length === 1 ? 'channel' : 'channels'}` : 'View profile'}
                  </span>
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d] group-hover:underline">Open page</span>
                </div>
              </a>
            ))}
            {/* A seat that does not exist as a row yet is still a real seat:
                showing it as "unpublished" is honest, hiding it is not. */}
            {unknownSeats.map((label) => (
              <div key={label} className="brand-card flex flex-col justify-between p-6 opacity-70 sm:p-7">
                <div>
                  <span className="brand-number">FOUNDING SEAT</span>
                  <h3 className="mt-3 text-xl font-black tracking-tight text-[#0f172a]">{label}</h3>
                </div>
                <p className="mt-4 flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-[#475569]">
                  <BadgeCheck className="h-4 w-4 text-[#15803d]" /> Profile being prepared
                </p>
              </div>
            ))}
          </div>
        )}

        {offline && (
          <p className="mt-6 text-xs font-semibold text-[#475569]">
            Showing each seat’s remit. The full profiles need a connection.
          </p>
        )}
      </div>
    </section>
  );
};
