import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

/**
 * M15 — the small vocabulary the SAMPLING member dashboard is built from.
 *
 * Everything here is presentation only: no data, no permissions and no
 * decisions. A status colour can never imply a control the server would refuse,
 * so tones are attached to *states*, never to abilities.
 */

export const STATUS_TONE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600 ring-slate-200',
  active: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  paused: 'bg-amber-100 text-amber-800 ring-amber-200',
  completed: 'bg-teal-50 text-teal-700 ring-teal-200',
  ended: 'bg-slate-100 text-slate-600 ring-slate-200',
  pending: 'bg-amber-100 text-amber-800 ring-amber-200',
  approved: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  rejected: 'bg-rose-100 text-rose-700 ring-rose-200',
  removed: 'bg-slate-100 text-slate-600 ring-slate-200',
};

export const StatusPill = ({
  status,
  label,
  testId,
}: {
  status: string;
  label: string;
  testId?: string;
}) => (
  <span
    className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ring-1 ring-inset ${STATUS_TONE[status] || 'bg-slate-100 text-slate-600 ring-slate-200'}`}
    data-status={status}
    data-testid={testId}
  >
    {label}
  </span>
);

const parseStamp = (value: string | null | undefined): Date | null => {
  if (!value) return null;
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date;
};

/** "12 Mar" — a date a person reads, never a raw timestamp. */
export const formatDate = (value: string | null | undefined): string => {
  const date = parseStamp(value);
  if (!date) return '—';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

/** "3 hours ago" for anything recent, a plain date once it stops being news. */
export const formatWhen = (value: string | null | undefined): string => {
  const date = parseStamp(value);
  if (!date) return '—';
  const diff = Date.now() - date.getTime();
  if (diff < 0) return formatDate(value);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return formatDate(value);
};

export const SectionCard = ({
  title,
  subtitle,
  icon: Icon,
  action,
  children,
  testId,
  bodyClass = '',
}: {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
  bodyClass?: string;
}) => (
  <section
    className="overflow-hidden rounded-3xl border border-emerald-100/80 bg-white shadow-sm shadow-emerald-950/5"
    data-testid={testId}
  >
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-sm font-black tracking-wide text-slate-900">
          {Icon && <Icon className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />}
          {title}
        </h3>
        {subtitle && <p className="mt-1 text-[12px] font-semibold leading-5 text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </header>
    <div className={`px-5 py-4 sm:px-6 ${bodyClass}`}>{children}</div>
  </section>
);

export const EmptyState = ({
  icon: Icon,
  title,
  text,
  action,
  onAction,
  testId,
  compact,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  action?: string;
  onAction?: () => void;
  testId?: string;
  compact?: boolean;
}) => (
  <div
    className={`rounded-2xl border border-dashed border-emerald-200 bg-gradient-to-br from-emerald-50/70 to-white text-center ${compact ? 'px-4 py-6' : 'px-5 py-10'}`}
    data-testid={testId}
  >
    <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-white text-emerald-600 shadow-sm ring-1 ring-emerald-100">
      <Icon className="h-5 w-5" aria-hidden="true" />
    </span>
    <h4 className="mt-3 text-sm font-black text-slate-900">{title}</h4>
    <p className="mx-auto mt-1.5 max-w-md text-[12.5px] font-semibold leading-6 text-slate-500">{text}</p>
    {action && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3.5 py-2 text-[11px] font-black uppercase tracking-wider text-emerald-800 transition hover:border-emerald-300 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
      >
        {action}
      </button>
    )}
  </div>
);

export const StatCard = ({
  label,
  value,
  hint,
  icon: Icon,
  testId,
  tone = 'emerald',
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: LucideIcon;
  testId?: string;
  tone?: 'emerald' | 'sky' | 'amber' | 'violet';
}) => {
  const tones: Record<string, string> = {
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
    sky: 'bg-sky-50 text-sky-700 ring-sky-100',
    amber: 'bg-amber-50 text-amber-700 ring-amber-100',
    violet: 'bg-violet-50 text-violet-700 ring-violet-100',
  };
  return (
    <div
      className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm shadow-emerald-950/5 transition hover:border-emerald-200"
      data-testid={testId}
    >
      <span className={`inline-grid h-9 w-9 place-items-center rounded-xl ring-1 ring-inset ${tones[tone]}`}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <p className="mt-3 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-black leading-none text-slate-900" data-testid={testId ? `${testId}-value` : undefined}>
        {value}
      </p>
      {hint && <p className="mt-1.5 text-[11px] font-semibold text-slate-500">{hint}</p>}
    </div>
  );
};

export type CalloutTone = 'info' | 'success' | 'error';

export const Callout = ({
  tone,
  children,
  testId,
}: {
  tone: CalloutTone;
  children: ReactNode;
  testId?: string;
}) => {
  const styles: Record<CalloutTone, string> = {
    info: 'border-sky-200 bg-sky-50 text-sky-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    error: 'border-rose-200 bg-rose-50 text-rose-800',
  };
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'error' ? AlertCircle : Info;
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-[12.5px] font-semibold leading-6 ${styles[tone]}`}
      data-testid={testId}
      data-tone={tone}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
};

export const FilterChips = <T extends string>({
  options,
  value,
  onChange,
  label,
  testId,
}: {
  options: Array<{ id: T; label: string; count?: number }>;
  value: T;
  onChange: (next: T) => void;
  label: string;
  testId?: string;
}) => (
  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label} data-testid={testId}>
    {options.map((option) => {
      const active = option.id === value;
      return (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={active}
          data-testid={testId ? `${testId}-${option.id}` : undefined}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-black uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 ${
            active
              ? 'border-emerald-600 bg-emerald-700 text-white shadow-sm'
              : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:text-emerald-800'
          }`}
        >
          {option.label}
          {typeof option.count === 'number' && (
            <span className={`rounded-full px-1.5 text-[10px] ${active ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>
              {option.count}
            </span>
          )}
        </button>
      );
    })}
  </div>
);

export const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 placeholder:font-medium placeholder:text-slate-400 focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200';

export const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-[12px] font-black uppercase tracking-wider text-white shadow-sm transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-4 py-2.5 text-[12px] font-black uppercase tracking-wider text-emerald-800 transition hover:border-emerald-300 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60';

export const ghostButton =
  'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-black uppercase tracking-wider text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1';
