/**
 * CODE Rx — the Splash a participant actually sees (M14).
 *
 * ONE renderer for every surface: the studio's preview, a team link, a share
 * link, the member portal and the public game page all mount this component
 * with the same server projection. That is what keeps four entry points from
 * slowly becoming four different games.
 *
 * Everything here is rendered from typed data: no component in this folder can
 * inject raw markup, and the document has no field that could carry any — the
 * server rejects one before it is ever stored.
 */

import type { SplashBlock, SplashView } from '../../lib/splash';

const when = (value: string | null): string => {
  if (!value) return '';
  const raw = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

const Countdown = ({ label, until }: { label: string; until: string }) => {
  const target = new Date(until).getTime();
  const remaining = Number.isFinite(target) ? target - Date.now() : 0;
  const started = remaining <= 0;
  const days = Math.floor(Math.max(0, remaining) / 86_400_000);
  const hours = Math.floor((Math.max(0, remaining) % 86_400_000) / 3_600_000);
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3" data-testid="splash-countdown">
      <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">{label}</p>
      <p className="mt-1 text-lg font-black text-amber-900">
        {started ? 'Under way' : days > 0 ? `${days}d ${hours}h to go` : `${hours}h to go`}
      </p>
      <p className="text-[11px] font-semibold text-amber-700">{when(until)}</p>
    </div>
  );
};

const Block = ({ block, index }: { block: SplashBlock; index: number }) => {
  switch (block.type) {
    case 'heading':
      return <h3 className="mt-6 text-xl font-black text-slate-900" data-testid={`splash-block-${index}`}>{block.text}</h3>;
    case 'paragraph':
      return <p className="mt-3 whitespace-pre-line text-sm leading-7 text-slate-600" data-testid={`splash-block-${index}`}>{block.text}</p>;
    case 'image':
      return (
        <figure className="mt-4" data-testid={`splash-block-${index}`}>
          <img
            src={`/api/storage/media/${block.objectId}`}
            alt={block.alt || 'Game image'}
            className="w-full rounded-2xl border border-slate-200 object-cover"
            loading="lazy"
          />
          {block.caption ? <figcaption className="mt-2 text-xs font-semibold text-slate-500">{block.caption}</figcaption> : null}
        </figure>
      );
    case 'divider':
      return <hr className="my-6 border-slate-200" data-testid={`splash-block-${index}`} />;
    case 'rules':
      return (
        <ol className="mt-4 space-y-2" data-testid={`splash-block-${index}`}>
          {block.items.map((item, position) => (
            <li key={`${position}-${item}`} className="flex gap-3 text-sm text-slate-700">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-100 text-[10px] font-black text-emerald-800">{position + 1}</span>
              <span className="leading-6">{item}</span>
            </li>
          ))}
        </ol>
      );
    case 'highlight':
      return (
        <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3" data-testid={`splash-block-${index}`}>
          <p className="text-sm font-black text-emerald-900">{block.title}</p>
          {block.detail ? <p className="mt-1 text-xs font-semibold leading-6 text-emerald-800">{block.detail}</p> : null}
        </div>
      );
    case 'countdown':
      return <div className="mt-4" data-testid={`splash-block-${index}`}><Countdown label={block.label} until={block.until} /></div>;
    default:
      return null;
  }
};

const Announcement = ({ entry }: { entry: SplashView['announcements'][number] }) => (
  <article
    className={`rounded-2xl border p-4 ${entry.pinned ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}
    data-testid={`splash-announcement-${entry.id}`}
  >
    <div className="flex flex-wrap items-center gap-2">
      {entry.pinned ? <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-amber-900">Pinned</span> : null}
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-slate-600">{entry.category}</span>
      {entry.publishedAt ? <span className="text-[11px] font-semibold text-slate-400">{when(entry.publishedAt)}</span> : null}
    </div>
    <h4 className="mt-2 text-base font-black text-slate-900">{entry.title}</h4>
    <p className="mt-1 whitespace-pre-line text-sm leading-7 text-slate-600">{entry.body}</p>
  </article>
);

export const SplashPreview = ({
  view,
  device = 'desktop',
  compact = false,
}: {
  view: SplashView | null;
  device?: 'desktop' | 'mobile';
  compact?: boolean;
}) => {
  if (!view) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center" data-testid="splash-preview-empty">
        <p className="text-sm font-black text-slate-700">Nothing published yet.</p>
        <p className="mt-1 text-xs font-semibold text-slate-500">
          Drafts are private. Participants see a Splash only after you publish one.
        </p>
      </div>
    );
  }

  const intro = view.intro;
  const width = device === 'mobile' ? 'max-w-[380px]' : 'max-w-none';

  return (
    <div
      className={`${width} overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ${compact ? '' : 'mx-auto'}`}
      data-testid={`splash-preview-${device}`}
      data-mode={view.mode}
    >
      <div className="bg-gradient-to-br from-emerald-600 via-emerald-700 to-slate-900 px-6 py-8 text-white">
        <p className="text-[10px] font-black uppercase tracking-[0.25em] text-emerald-200">{view.modeLabel}</p>
        <h2 className="mt-2 text-2xl font-black leading-tight" data-testid="splash-preview-title">
          {intro?.title || 'Untitled game'}
        </h2>
        {intro?.subtitle ? <p className="mt-1 text-sm font-bold text-emerald-100">{intro.subtitle}</p> : null}
        {intro?.organiserName ? <p className="mt-4 text-[11px] font-bold uppercase tracking-widest text-emerald-200">{intro.organiserName}</p> : null}
        <p className="mt-1 text-[10px] font-semibold text-emerald-300">Revision {view.revisionNo} · published {when(view.publishedAt)}</p>
      </div>

      <div className="space-y-4 px-6 py-6">
        {intro ? (
          <>
            {intro.welcome ? (
              <p className="text-base font-bold leading-7 text-slate-800" data-testid="splash-preview-welcome">{intro.welcome}</p>
            ) : null}
            {intro.description ? <p className="whitespace-pre-line text-sm leading-7 text-slate-600">{intro.description}</p> : null}

            {intro.highlights.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {intro.highlights.map((highlight, index) => (
                  <div key={`${index}-${highlight.title}`} className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <p className="text-sm font-black text-slate-900">{highlight.title}</p>
                    {highlight.detail ? <p className="mt-1 text-xs font-semibold leading-6 text-slate-600">{highlight.detail}</p> : null}
                  </div>
                ))}
              </div>
            ) : null}

            {intro.rules.length ? (
              <section data-testid="splash-preview-rules">
                <h3 className="text-sm font-black uppercase tracking-widest text-slate-500">Rules</h3>
                <ol className="mt-2 space-y-2">
                  {intro.rules.map((rule, index) => (
                    <li key={`${index}-${rule}`} className="flex gap-3 text-sm text-slate-700">
                      <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-slate-200 text-[10px] font-black text-slate-700">{index + 1}</span>
                      <span className="leading-6">{rule}</span>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}

            {intro.blocks.map((block, index) => <Block key={index} block={block} index={index} />)}

            {intro.instructions ? (
              <section className="rounded-2xl bg-slate-50 px-4 py-3" data-testid="splash-preview-instructions">
                <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500">Instructions</h3>
                <p className="mt-1 whitespace-pre-line text-sm leading-7 text-slate-700">{intro.instructions}</p>
              </section>
            ) : null}

            {intro.organiserContact ? (
              <p className="text-xs font-semibold text-slate-500">Questions? {intro.organiserContact}</p>
            ) : null}
          </>
        ) : null}

        {view.mode === 'both_separate' && view.announcements.length ? (
          <div className="border-t border-dashed border-slate-300 pt-4">
            <h3 className="text-sm font-black uppercase tracking-widest text-slate-500">{view.announcementHeading}</h3>
          </div>
        ) : null}

        {view.announcements.length ? (
          <section className={view.mode === 'merged' ? 'space-y-3' : 'space-y-3'} data-testid="splash-preview-announcements">
            {view.announcementIntro ? <p className="text-sm font-semibold text-slate-600">{view.announcementIntro}</p> : null}
            {view.announcements.map((entry) => <Announcement key={entry.id} entry={entry} />)}
          </section>
        ) : null}

        {view.mode !== 'intro_only' && !view.announcements.length ? (
          <p className="rounded-2xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs font-semibold text-slate-500">
            No announcements are visible right now.
          </p>
        ) : null}
      </div>
    </div>
  );
};

export default SplashPreview;
