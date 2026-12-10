/**
 * The PHANTOM Business Centre.
 *
 * This is a section *inside* the existing PHANTOM Control Center, not a separate
 * administration site. It is imported by `PhantomControlCenter` and rendered in the
 * same `<main>` as every other tab, so:
 *
 *   · the session, the actor and the `audit_logs` ledger are the ones that already
 *     exist — there is no second login and no second identity
 *   · the surrounding layout, navigation and typography are inherited, so this reads
 *     as a part of PHANTOM rather than a bolt-on
 *
 * The section rail is horizontal on narrow screens and vertical from `lg` up, because
 * an administrator on a laptop has 16 sections to move between and a nested sidebar
 * inside PHANTOM's sidebar would leave the content column about 600 px wide.
 *
 * Permission handling, stated once so no panel has to re-decide: this component does
 * not hide sections based on a client-side guess. The server answers `404` for a
 * capability the actor lacks, each panel renders that as "Not available to you", and
 * the rail shows every section. Hiding a button is a courtesy; the server is the
 * control.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, BarChart3, Boxes, ChevronRight, ClipboardList, FileText,
  FolderTree, ImageIcon, Loader2, RefreshCw, ScrollText, ShieldCheck, Tag,
} from 'lucide-react';
import { businessAdminApi, type Dashboard } from '../../../lib/business/admin-api';
import { CataloguePanel } from './CataloguePanel';
import { RequestsPanel } from './RequestsPanel';
import { PermissionsPanel } from './PermissionsPanel';
import { AuditPanel } from './AuditPanel';
import { CategoryPanel } from './CategoryPanel';
import { MediaLibraryPanel } from './MediaLibraryPanel';

export type BusinessSection =
  | 'overview'
  | 'requests'
  | 'quotations'
  | 'catalogue'
  | 'categories'
  | 'media'
  | 'pricing'
  | 'permissions'
  | 'audit';

interface SectionDef {
  key: BusinessSection;
  label: string;
  hint: string;
  Icon: typeof BarChart3;
}

/**
 * The rail.
 *
 * Twelve destinations in the brief collapse to nine here, and the collapse is
 * deliberate rather than a shortcut:
 *
 *   · Products, Services and Packages are one catalogue table with a type filter —
 *     they differ by `kind`, not by workflow, and three near-identical tables is how
 *     an admin panel becomes unusable.
 *   · Pricing and Compatibility are properties of a product, edited on the product.
 *     A separate "Pricing" screen that lists products again would be a second place
 *     to change the same number.
 *   · "Business settings" is not built: there is one setting (catalogue visibility)
 *     and it belongs with the catalogue. A settings screen containing one switch
 *     would imply configuration that does not exist.
 */
const SECTIONS: SectionDef[] = [
  { key: 'overview', label: 'Overview', hint: 'What needs attention today', Icon: BarChart3 },
  { key: 'requests', label: 'Requests', hint: 'Enquiries and their status', Icon: ClipboardList },
  { key: 'quotations', label: 'Quotations', hint: 'Formal documents and versions', Icon: FileText },
  { key: 'catalogue', label: 'Catalogue', hint: 'Products, services and packages', Icon: Boxes },
  { key: 'categories', label: 'Categories', hint: 'How the catalogue is organised', Icon: FolderTree },
  { key: 'pricing', label: 'Pricing', hint: 'Public prices and their history', Icon: Tag },
  { key: 'media', label: 'Product media', hint: 'Images and their variants', Icon: ImageIcon },
  { key: 'permissions', label: 'Staff & permissions', hint: 'Roles and capabilities', Icon: ShieldCheck },
  { key: 'audit', label: 'Audit history', hint: 'What changed and who changed it', Icon: ScrollText },
];

const SectionIcon = ({ Icon }: { Icon: SectionDef['Icon'] }) => <Icon className="h-4 w-4" aria-hidden="true" />;

/** A shared empty/error state, so every panel fails the same readable way. */
export const PanelState = ({
  tone, title, detail, onRetry,
}: {
  tone: 'loading' | 'error' | 'empty';
  title: string;
  detail?: string;
  onRetry?: () => void;
}) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={`rounded-xl border px-4 py-5 text-sm ${
      tone === 'error'
        ? 'border-rose-200 bg-rose-50 text-rose-800'
        : 'border-slate-200 bg-slate-50 text-slate-600'
    }`}
  >
    <div className="flex items-start gap-3">
      {tone === 'loading'
        ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        : tone === 'error'
          ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
      <div className="min-w-0">
        <p className="font-bold">{title}</p>
        {detail && <p className="mt-1 text-xs leading-relaxed opacity-80">{detail}</p>}
        {onRetry && tone === 'error' && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
          >
            Try again
          </button>
        )}
      </div>
    </div>
  </div>
);

/* ------------------------------------------------------------------------- */
/* Overview                                                                   */
/* ------------------------------------------------------------------------- */

const Stat = ({
  label, value, hint, tone = 'plain',
}: {
  label: string; value: number | string; hint?: string; tone?: 'plain' | 'wait' | 'good';
}) => (
  <div className={`rounded-xl border p-4 ${
    tone === 'wait' ? 'border-amber-200 bg-amber-50/60'
      : tone === 'good' ? 'border-emerald-200 bg-emerald-50/60'
        : 'border-slate-200 bg-white'
  }`}>
    <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">{label}</p>
    <p className="mt-1 text-2xl font-black tabular-nums text-slate-900">{value}</p>
    {hint && <p className="mt-1 text-[11px] leading-snug text-slate-500">{hint}</p>}
  </div>
);

const OverviewPanel = ({
  dashboard, onOpen,
}: {
  dashboard: Dashboard;
  onOpen: (section: BusinessSection) => void;
}) => {
  const { counts, catalogue, acceptedValue, alerts, financials } = dashboard;

  return (
    <div className="space-y-6">
      {/* Alerts come first: a dashboard whose top row is a number is a dashboard nobody
          acts on. Each of these is derived from a fact, not a threshold invented for
          the occasion. */}
      {alerts.length > 0 && (
        <section aria-labelledby="alerts-heading" className="space-y-2">
          <h3 id="alerts-heading" className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">
            Needs attention
          </h3>
          {alerts.map((alert) => (
            <div
              key={alert.key}
              className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${
                alert.severity === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-sky-200 bg-sky-50 text-sky-900'
              }`}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-bold">{alert.label}</p>
                <p className="mt-0.5 text-xs opacity-80">{alert.detail}</p>
              </div>
            </div>
          ))}
        </section>
      )}

      <section aria-labelledby="pipeline-heading">
        <h3 id="pipeline-heading" className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-slate-500">
          The enquiry pipeline
        </h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <Stat label="New enquiries" value={counts.newEnquiries} tone={counts.newEnquiries > 0 ? 'wait' : 'plain'}
            hint="Submitted and not yet reviewed" />
          <Stat label="Open requests" value={counts.openRequests} hint="Everything not yet decided" />
          <Stat label="Preparing quotation" value={counts.preparingQuotations} />
          <Stat label="Awaiting customer" value={counts.awaitingCustomer} tone={counts.awaitingCustomer > 0 ? 'wait' : 'plain'}
            hint="Sent, not yet answered" />
          <Stat label="Accepted" value={counts.accepted} tone={counts.accepted > 0 ? 'good' : 'plain'} />
          <Stat label="Completed" value={counts.completed} />
          <Stat label="Declined" value={counts.declined} />
        </div>
      </section>

      <section aria-labelledby="catalogue-heading">
        <h3 id="catalogue-heading" className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-slate-500">
          Catalogue
        </h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <Stat label="Published" value={catalogue.published} />
          <Stat label="Draft" value={catalogue.draft} hint="Not visible to the public" />
          <Stat label="Unpublished" value={catalogue.unpublished} />
          <Stat label="Archived" value={catalogue.archived} hint="Kept for history, off the site" />
          <Stat label="Confirmed prices" value={catalogue.confirmedPrices} tone="good" />
          <Stat label="Price on request" value={catalogue.priceOnRequest}
            hint="Published with no price — an honest state, not a gap" />
        </div>
      </section>

      {/* The financial boundary, stated on the dashboard rather than buried in a doc. */}
      <section aria-labelledby="money-heading" className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <h3 id="money-heading" className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">
          Money
        </h3>
        <div className="mt-2 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">
            Accepted quotations — value
          </p>
          {acceptedValue.withheld ? (
            <p className="mt-1 text-sm font-bold text-slate-500">Withheld for this role</p>
          ) : (
            <p className="mt-1 text-xl font-black tabular-nums text-slate-900">
              ₵{((acceptedValue.minor ?? 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}
            </p>
          )}
          <p className="mt-1 flex items-start gap-1.5 text-[11px] leading-snug text-amber-800">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            {acceptedValue.note}
          </p>
        </div>
        {/* Phase 10 replaced "not built yet" with a pointer at the financial centre. The note
            is rendered rather than a reason because there is now somewhere to point at — and
            it still carries no amount, since this page does not require `financials.view`. */}
        <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
          {financials.note || financials.reason}
        </p>
      </section>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onOpen('requests')}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-800">
          <ClipboardList className="h-4 w-4" aria-hidden="true" /> Open requests
        </button>
        <button type="button" onClick={() => onOpen('catalogue')}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
          <Boxes className="h-4 w-4" aria-hidden="true" /> Manage the catalogue
        </button>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Shell                                                                      */
/* ------------------------------------------------------------------------- */

export const BusinessCentre = ({ onBack, initialSection }: { onBack?: () => void; initialSection?: BusinessSection }) => {
  const [section, setSection] = useState<BusinessSection>(initialSection || 'overview');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    const result = await businessAdminApi.dashboard();
    if (result.ok) { setDashboard(result.data); setError(null); }
    else setError(result.error);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  // The section lives in the URL hash so a refresh keeps the administrator where they
  // were, and so a link to "the pricing panel" works.
  useEffect(() => {
    const next = `#phantom-business-${section}`;
    if (window.location.hash !== next) window.history.replaceState(null, '', next);
  }, [section]);

  const active = useMemo(() => SECTIONS.find((entry) => entry.key === section) || SECTIONS[0], [section]);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {onBack && (
              <button type="button" onClick={onBack}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Back to PHANTOM controls">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-700">PHANTOM · Business Solutions</p>
          </div>
          <h2 className="mt-1 text-lg font-black text-slate-900">{active.label}</h2>
          <p className="text-xs text-slate-500">{active.hint}</p>
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </header>

      <div className="grid gap-4 lg:grid-cols-[190px_minmax(0,1fr)]">
        {/* The rail. `aria-current` rather than a colour alone, so the active section is
            announced and not merely tinted. */}
        <nav aria-label="Business Centre sections" className="min-w-0">
          <ul className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            {SECTIONS.map((entry) => {
              const isActive = entry.key === section;
              return (
                <li key={entry.key} className="shrink-0 lg:shrink">
                  <button
                    type="button"
                    onClick={() => setSection(entry.key)}
                    aria-current={isActive ? 'page' : undefined}
                    data-testid={`business-centre-${entry.key}`}
                    className={`flex w-full items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-left text-xs font-bold transition ${
                      isActive
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 shadow-sm'
                        : 'border border-transparent text-slate-600 hover:bg-slate-50 hover:text-emerald-700'
                    }`}
                  >
                    <SectionIcon Icon={entry.Icon} />
                    <span className="min-w-0 truncate">{entry.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0">
          {loading && !dashboard && <PanelState tone="loading" title="Opening the Business Centre…" />}

          {!loading && error && !dashboard && (
            <PanelState tone="error" title="The Business Centre could not be opened"
              detail={error} onRetry={() => void load()} />
          )}

          {dashboard && section === 'overview' && (
            <OverviewPanel dashboard={dashboard} onOpen={setSection} />
          )}
          {dashboard && section === 'requests' && (
            <RequestsPanel mode="requests" onChanged={() => void load(true)} />
          )}
          {dashboard && section === 'quotations' && (
            <RequestsPanel mode="quotations" onChanged={() => void load(true)} />
          )}
          {dashboard && section === 'catalogue' && (
            <CataloguePanel onChanged={() => void load(true)} />
          )}
          {dashboard && section === 'categories' && (
            <CategoryPanel onChanged={() => void load(true)} />
          )}
          {dashboard && section === 'pricing' && (
            <CataloguePanel onChanged={() => void load(true)} priceFocus />
          )}
          {dashboard && section === 'media' && (
            <MediaLibraryPanel onChanged={() => void load(true)} />
          )}
          {dashboard && section === 'permissions' && <PermissionsPanel />}
          {dashboard && section === 'audit' && <AuditPanel />}
        </div>
      </div>
    </div>
  );
};
