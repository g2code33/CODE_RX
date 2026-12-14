/**
 * Phase 8 — the module builder and the module management centre.
 *
 * This replaces Phase 7's single hardcoded Business Centre with a *switcher*: PHANTOM
 * sees every module, staff see the modules they hold grants in, and each module opens
 * its own management centre whose sections come from that module's declared capabilities.
 *
 * Two conventions are inherited deliberately from the Phase 7 panels and must be kept:
 *
 *   1. **Nothing is hidden on the client as a security measure.** The server answers 403
 *      with a reason when a capability is missing, and the panel renders that reason.
 *      Greying out a button is a courtesy; it is not the control.
 *   2. **No fabricated analytics.** The dashboard's financial section renders the
 *      server's `available: false` and its reason. There is no placeholder chart, no
 *      "coming soon" number, and no type in the client that could hold a revenue figure.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Archive, ArrowLeft, Boxes, Check, ChevronRight,
  LayoutDashboard, Loader2, Package, PauseCircle, PlayCircle, Plus, Scale, Settings,
  Store, Users, X,
} from 'lucide-react';
import { appDialog } from '../../AppDialog';
import {
  moduleApi,
  type BusinessModule,
  type CapabilityOption,
  type ModuleDashboard,
  type ModuleDetail,
  type ModuleLifecycle,
  type ModuleStaff,
} from '../../../lib/business/admin-api';
import {
  OperationsOverviewPanel,
  StockPanel,
  ProcurementPanel,
  FulfilmentPanel,
  AfterSalesPanel,
  CustomerOpsPanel,
  OperationsReportsPanel,
} from './OperationsPanels';
import {
  FinanceDashboardPanel,
  InvoicesPanel,
  PaymentsPanel,
  ExpensesPanel,
  ProfitAndLossPanel,
  ConsolidatedFinancePanel,
} from './FinancePanels';
import { CataloguePanel } from './CataloguePanel';
import { CategoryPanel } from './CategoryPanel';
import { MediaLibraryPanel } from './MediaLibraryPanel';
import { ProductModelsPanel } from './ProductModelsPanel';

/* ------------------------------------------------------------------------- */
/* Small shared pieces                                                        */
/* ------------------------------------------------------------------------- */

const LIFECYCLE_STYLES: Record<ModuleLifecycle, string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  draft: 'bg-slate-50 text-slate-600 border-slate-200',
  paused: 'bg-amber-50 text-amber-800 border-amber-200',
  archived: 'bg-slate-100 text-slate-500 border-slate-300',
};

const LifecyclePill = ({ lifecycle, label }: { lifecycle: ModuleLifecycle; label: string }) => (
  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.1em] ${LIFECYCLE_STYLES[lifecycle]}`}>
    {label}
  </span>
);

const Notice = ({ tone, children }: { tone: 'error' | 'info' | 'warn'; children: React.ReactNode }) => {
  const styles = {
    error: 'border-rose-200 bg-rose-50 text-rose-800',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
  }[tone];
  return (
    <p role={tone === 'error' ? 'alert' : undefined} className={`rounded-lg border px-3 py-2 text-[12px] leading-snug ${styles}`}>
      {children}
    </p>
  );
};

/* ------------------------------------------------------------------------- */
/* The module switcher                                                        */
/* ------------------------------------------------------------------------- */

export const ModuleSwitchboard = ({ onBack }: { onBack: () => void }) => {
  const [modules, setModules] = useState<BusinessModule[] | null>(null);
  const [error, setError] = useState('');
  const [phantom, setPhantom] = useState(false);
  const [building, setBuilding] = useState(false);
  const [openModule, setOpenModule] = useState<string | null>(null);
  // The consolidated view spans modules, so it is a destination beside them rather than
  // inside one. PHANTOM-only, and the affordance follows the server's answer — the route
  // answers 404 to anyone else, so a non-PHANTOM clicking it gets the refusal rendered.
  const [consolidated, setConsolidated] = useState(false);

  const load = useCallback(async () => {
    setError('');
    const result = await moduleApi.list();
    if (!result.ok) { setError(result.error); setModules([]); return; }
    setModules(result.data || []);
    // PHANTOM is the only actor who can create modules; the create affordance follows
    // the server's answer rather than a local role guess.
    setPhantom(Boolean((result as any).meta?.phantom));
  }, []);

  useEffect(() => { void load(); }, [load]);

  // The capability endpoint is PHANTOM-only, so its success is the honest test.
  useEffect(() => {
    let cancelled = false;
    void moduleApi.capabilityOptions().then((result) => {
      if (!cancelled && result.ok) setPhantom(true);
    });
    return () => { cancelled = true; };
  }, []);

  if (openModule) {
    return (
      <ModuleManagementCentre
        moduleId={openModule}
        onBack={() => { setOpenModule(null); void load(); }}
      />
    );
  }

  if (consolidated) {
    return (
      <section id="phantom-business-consolidated" aria-labelledby="consolidated-heading" className="grid gap-4">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setConsolidated(false)}
            aria-label="Back to the module list"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <div>
            <h2 id="consolidated-heading" className="text-lg font-black text-slate-900">Consolidated finances</h2>
            <p className="text-[12px] text-slate-500">
              Every module that does money, with each figure traceable to the module that produced it.
            </p>
          </div>
        </div>
        <ConsolidatedFinancePanel />
      </section>
    );
  }

  return (
    <section id="phantom-business-modules" aria-labelledby="modules-heading" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack}
            aria-label="Back to the PHANTOM overview"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <div>
            <h2 id="modules-heading" className="text-lg font-black text-slate-900">Business modules</h2>
            <p className="text-[12px] text-slate-500">
              Each module is an independent operation with its own catalogue, staff and records.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {phantom && (
            <button type="button" onClick={() => setConsolidated(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
              <Scale className="h-4 w-4" aria-hidden="true" /> Consolidated finances
            </button>
          )}
          {phantom && (
            <button type="button" onClick={() => setBuilding(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">
              <Plus className="h-4 w-4" aria-hidden="true" /> New module
            </button>
          )}
        </div>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {modules === null && (
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading modules…
        </p>
      )}

      {modules !== null && modules.length === 0 && !error && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
          <Store className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-bold text-slate-700">You are not assigned to a business module.</p>
          <p className="mt-1 text-[12px] text-slate-500">
            Ask a Business Administrator to add you to one, or ask PHANTOM to create one.
          </p>
        </div>
      )}

      {modules !== null && modules.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {modules.map((module) => (
            <li key={module.id}>
              <button type="button" onClick={() => setOpenModule(module.id)}
                className="group flex h-full w-full flex-col items-start gap-2 rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
                <div className="flex w-full items-start justify-between gap-2">
                  <span
                    className="grid h-9 w-9 place-items-center rounded-lg text-white"
                    style={{ backgroundColor: module.branding.accent }}
                    aria-hidden="true"
                  >
                    <Store className="h-4 w-4" />
                  </span>
                  <LifecyclePill lifecycle={module.lifecycle} label={module.lifecycleLabel} />
                </div>
                <p className="text-sm font-black text-slate-900">{module.name}</p>
                <p className="line-clamp-2 text-[12px] leading-snug text-slate-500">
                  {module.branding.tagline || module.description || 'No description yet.'}
                </p>
                <span className="mt-auto inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                  Open centre <ChevronRight className="h-3 w-3" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {building && (
        <ModuleBuilder
          onClose={() => setBuilding(false)}
          onCreated={(id) => { setBuilding(false); setOpenModule(id); }}
        />
      )}
    </section>
  );
};

/* ------------------------------------------------------------------------- */
/* The builder                                                                */
/* ------------------------------------------------------------------------- */

const ModuleBuilder = ({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tagline, setTagline] = useState('');
  const [accent, setAccent] = useState('#0f766e');
  const [icon, setIcon] = useState('store');
  const [capabilities, setCapabilities] = useState<string[]>(['catalogue', 'quotations']);
  const [options, setOptions] = useState<CapabilityOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    void moduleApi.capabilityOptions().then((result) => {
      if (result.ok) setOptions(result.data || []);
    });
  }, []);

  const toggle = (key: string) => {
    setCapabilities((current) => (
      current.includes(key) ? current.filter((c) => c !== key) : [...current, key]
    ));
  };

  const submit = async () => {
    setBusy(true);
    setErrors([]);
    const result = await moduleApi.create({
      name,
      description,
      capabilities,
      branding: { displayName: name, tagline, accent, icon },
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(result.blockers?.length ? result.blockers : [result.error]);
      return;
    }
    onCreated(result.data.id);
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="builder-heading"
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="builder-heading" className="text-base font-black text-slate-900">New business module</h3>
            <p className="mt-0.5 text-[12px] text-slate-500">
              It is created as a draft, so nothing reaches the public site until you activate it.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close the module builder"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid gap-3">
          <label className="grid gap-1">
            <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Module name</span>
            <input value={name} onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Field Service"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600" />
            <span className="text-[11px] text-slate-400">
              The identifier and slug are derived from this and must be unique.
            </span>
          </label>

          <label className="grid gap-1">
            <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Description</span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600" />
          </label>

          <label className="grid gap-1">
            <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Tagline</span>
            <input value={tagline} onChange={(event) => setTagline(event.target.value)}
              placeholder="One line, shown on the module's own landing"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600" />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1">
              <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Accent colour</span>
              <input type="color" value={accent} onChange={(event) => setAccent(event.target.value)}
                className="h-9 w-full rounded-lg border border-slate-300" />
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Icon</span>
              <select value={icon} onChange={(event) => setIcon(event.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600">
                {['store', 'terminal', 'network', 'printer', 'shield', 'wrench', 'chart', 'package', 'support', 'education'].map((key) => (
                  <option key={key} value={key}>{key}</option>
                ))}
              </select>
            </label>
          </div>

          <fieldset className="grid gap-2">
            <legend className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">
              What this module does
            </legend>
            <p className="text-[11px] leading-snug text-slate-500">
              Only the sections you switch on appear in this module's management centre. A module that
              does not hold stock simply does not get an inventory panel.
            </p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {(options.length ? options : []).map((option) => {
                const on = capabilities.includes(option.key);
                return (
                  <label key={option.key}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-[12px] transition-colors ${
                      on ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-white hover:bg-slate-50'
                    } ${option.required ? 'opacity-100' : ''}`}>
                    <input type="checkbox" checked={on} disabled={option.required}
                      onChange={() => toggle(option.key)}
                      className="mt-0.5 h-3.5 w-3.5 accent-emerald-700" />
                    <span>
                      <span className="block font-bold text-slate-800">
                        {option.label}
                        {option.required && <span className="ml-1 text-[10px] font-black uppercase text-slate-400">required</span>}
                      </span>
                      <span className="block leading-snug text-slate-500">{option.note}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {errors.length > 0 && (
            <div role="alert" className="grid gap-1">
              {errors.map((message) => <Notice key={message} tone="error">{message}</Notice>)}
            </div>
          )}

          <div className="mt-1 flex justify-end gap-2">
            <button type="button" onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
              Cancel
            </button>
            <button type="button" onClick={() => void submit()} disabled={busy || name.trim().length < 2}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Create as draft
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * Sub-tabs inside a section.
 *
 * The rail deliberately stays short; a section that has grown two distinct jobs gets tabs
 * rather than two more entries. Each tab is announced with `aria-current`, so the state is
 * not carried by colour alone.
 */
const SectionTabs = ({ tabs }: {
  tabs: Array<{ key: string; label: string; render: () => React.ReactNode }>;
}) => {
  const [active, setActive] = useState(tabs[0]?.key || '');
  const current = tabs.find((tab) => tab.key === active) || tabs[0];
  if (!current) return null;

  return (
    <div className="grid gap-3">
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Section views" className="flex flex-wrap gap-1 border-b border-slate-200 pb-2">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={tab.key === current.key}
              aria-current={tab.key === current.key ? 'page' : undefined}
              onClick={() => setActive(tab.key)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                tab.key === current.key
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <div role="tabpanel">{current.render()}</div>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* One module's management centre                                             */
/* ------------------------------------------------------------------------- */

const SECTION_META: Record<string, { label: string; icon: typeof LayoutDashboard }> = {
  dashboard: { label: 'Dashboard', icon: LayoutDashboard },
  staff: { label: 'Staff & permissions', icon: Users },
  catalogue: { label: 'Catalogue', icon: Package },
  inventory: { label: 'Inventory', icon: Boxes },
  quotations: { label: 'Quotations', icon: Package },
  // Phase 9: `sales` is the order-and-fulfilment surface, and `customers` is the real CRM
  // rather than a notice. The keys are unchanged so an existing module's sections do not
  // move under an operator who is used to them.
  sales: { label: 'Orders & fulfilment', icon: Store },
  customers: { label: 'Customers', icon: Users },
  financials: { label: 'Financial management', icon: Check },
  reports: { label: 'Reports', icon: LayoutDashboard },
  settings: { label: 'Settings & branding', icon: Settings },
};

const ModuleManagementCentre = ({ moduleId, onBack }: { moduleId: string; onBack: () => void }) => {
  const [detail, setDetail] = useState<ModuleDetail | null>(null);
  const [error, setError] = useState('');
  const [section, setSection] = useState('dashboard');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    const result = await moduleApi.detail(moduleId);
    if (!result.ok) { setError(result.error); return; }
    setDetail(result.data);
  }, [moduleId]);

  useEffect(() => { void load(); }, [load]);

  /**
   * Move the module. `confirm: true` is always sent for the consequential moves because
   * the user has already seen the confirmation dialog below; the server's own requirement
   * is a second line of defence, not the only one.
   */
  const move = async (to: ModuleLifecycle) => {
    if (to === 'active' || to === 'archived') {
      const ok = await appDialog.confirm({
        title: to === 'active' ? `Activate ${detail?.name}?` : `Archive ${detail?.name}?`,
        message: to === 'active'
          ? 'The module becomes purchasable and its published catalogue appears on the public site.'
          : 'The module is retired. Its records become read-only and stay readable forever. Nothing is deleted.',
        confirmLabel: to === 'active' ? 'Activate it' : 'Archive it',
        tone: 'warning',
      });
      if (!ok) return;
    }
    setBusy(true);
    setError('');
    const result = await moduleApi.lifecycle(moduleId, to, { confirm: true });
    setBusy(false);
    if (result.ok) await load();
    else setError(result.error);
  };

  if (error && !detail) {
    return (
      <section className="grid gap-3">
        <button type="button" onClick={onBack}
          className="inline-flex w-fit items-center gap-1.5 text-[12px] font-bold text-slate-600 hover:text-slate-900">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All modules
        </button>
        <Notice tone="error">{error}</Notice>
      </section>
    );
  }

  if (!detail) {
    return (
      <p className="flex items-center gap-2 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Opening the module…
      </p>
    );
  }

  // Phase 9 adds no rail entries. Procurement is a tab inside Inventory and after-sales a
  // tab inside Orders, because the rail is a list of places a person goes — eight is
  // already many — and a menu of every surface would be a wall, not a navigation.
  const sections = detail.sections.length ? detail.sections : ['dashboard', 'staff', 'settings'];

  return (
    <section id={`phantom-module-${detail.id}`} aria-labelledby="module-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <button type="button" onClick={onBack} aria-label="Back to all modules"
            className="mt-0.5 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="module-heading" className="text-lg font-black text-slate-900">{detail.name}</h2>
              <LifecyclePill lifecycle={detail.lifecycle} label={detail.lifecycleLabel} />
            </div>
            <p className="text-[12px] text-slate-500">
              {detail.branding.tagline || detail.description || 'No description yet.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {detail.lifecycle === 'draft' && (
            <button type="button" disabled={busy} onClick={() => void move('active')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-[12px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
              <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" /> Activate
            </button>
          )}
          {detail.lifecycle === 'active' && (
            <button type="button" disabled={busy} onClick={() => void move('paused')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50">
              <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" /> Pause
            </button>
          )}
          {(detail.lifecycle === 'paused' || detail.lifecycle === 'archived') && (
            <button type="button" disabled={busy} onClick={() => void move('active')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-[12px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
              <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" /> {detail.lifecycle === 'archived' ? 'Restore to paused' : 'Reactivate'}
            </button>
          )}
          {detail.lifecycle !== 'archived' && (
            <button type="button" disabled={busy} onClick={() => void move('archived')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-[12px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Archive
            </button>
          )}
        </div>
      </div>

      {detail.readOnly && (
        <Notice tone="warn">
          This module is archived. Its records stay readable forever, but nothing in it can be
          changed. Restore it to paused to make edits.
        </Notice>
      )}
      {detail.lifecycle === 'paused' && (
        <Notice tone="info">
          This module is paused: it is off the public site and cannot take new quotations, but its
          catalogue and records are untouched and editable.
        </Notice>
      )}
      {detail.lifecycle === 'draft' && (
        <Notice tone="info">
          This module is a draft. Staff can prepare it; customers cannot see it until it is activated.
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid gap-4 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Module sections" className="h-fit rounded-xl border border-slate-200 bg-slate-50 p-2">
          <ul className="grid gap-0.5">
            {sections.map((key) => {
              const meta = SECTION_META[key] || { label: key, icon: Settings };
              const Icon = meta.icon;
              const active = section === key;
              return (
                <li key={key}>
                  <button type="button" onClick={() => setSection(key)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                      active ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-white'
                    }`}>
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {meta.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0">
          {section === 'dashboard' && (
            <div className="grid gap-3">
              <ModuleDashboardPanel moduleId={detail.id} />
              {/* The operational overview sits under the dashboard rather than in its own
                  section: it is the first thing an operator wants, and a separate tab for
                  counts they need every morning would be a click for nothing. */}
              <OperationsOverviewPanel moduleId={detail.id} />
            </div>
          )}
          {section === 'staff' && <ModuleStaffPanel moduleId={detail.id} />}
          {section === 'settings' && <ModuleSettingsPanel detail={detail} onSaved={load} />}
          {/* A module's own catalogue section is the real catalogue. It used to
              render a capability notice instead — the panel existed and the API
              existed, but nothing mounted it, so a module with a full catalogue
              told the operator it had none. */}
          {section === 'catalogue' && (
            <CataloguePanel onChanged={() => { void load(); }} />
          )}
          {section === 'quotations' && (
            <CapabilityNotice section={section} capabilities={detail.capabilities} />
          )}
          {/* Phase 10: the financial centre. Four sub-views inside the existing section, so the
              rail stays at eight entries — the same decision Phase 9 made for Procurement and
              After-sales, and for the same reason: a rail long enough to scroll is a rail nobody
              reads. */}
          {section === 'financials' && (
            <SectionTabs
              tabs={[
                { key: 'overview', label: 'Money overview', render: () => <FinanceDashboardPanel moduleId={detail.id} /> },
                { key: 'invoices', label: 'Invoices', render: () => <InvoicesPanel moduleId={detail.id} /> },
                { key: 'payments', label: 'Payments', render: () => <PaymentsPanel moduleId={detail.id} /> },
                { key: 'expenses', label: 'Expenses', render: () => <ExpensesPanel moduleId={detail.id} /> },
                { key: 'pnl', label: 'Profit & loss', render: () => <ProfitAndLossPanel moduleId={detail.id} /> },
              ]}
            />
          )}
          {section === 'inventory' && (
            <SectionTabs
              tabs={[
                // The catalogue is the product the module sells, so it belongs here with
                // the money and stock rather than only in a separate admin screen.
                // These three panels were written in Phase 4 and then left unreachable
                // when Phase 8 replaced the single Business Centre with this switchboard:
                // the components existed, the API existed, but nothing rendered them.
                { key: 'catalogue', label: 'Products & catalogue', render: () => <CataloguePanel onChanged={() => { void load(); }} /> },
                { key: 'pricing', label: 'Prices', render: () => <CataloguePanel onChanged={() => { void load(); }} priceFocus /> },
                { key: 'media', label: 'Pictures', render: () => <MediaLibraryPanel onChanged={() => { void load(); }} /> },
                /*
                 * 3D models sit beside Pictures, because they are the same kind of
                 * thing: an asset attached to an existing product, uploaded by hand,
                 * private until published. A separate top-level section would imply
                 * a separate workflow, and it is not one — the showroom reads both.
                 */
                { key: 'models', label: '3D models', render: () => <ProductModelsPanel onChanged={() => { void load(); }} /> },
                { key: 'categories', label: 'Categories', render: () => <CategoryPanel onChanged={() => { void load(); }} /> },
                { key: 'stock', label: 'Stock', render: () => <StockPanel moduleId={detail.id} /> },
                { key: 'procurement', label: 'Procurement', render: () => <ProcurementPanel moduleId={detail.id} /> },
              ]}
            />
          )}
          {section === 'sales' && (
            <SectionTabs
              tabs={[
                { key: 'orders', label: 'Orders & fulfilment', render: () => <FulfilmentPanel moduleId={detail.id} /> },
                { key: 'aftersales', label: 'After-sales & warranty', render: () => <AfterSalesPanel moduleId={detail.id} /> },
              ]}
            />
          )}
          {section === 'customers' && <CustomerOpsPanel moduleId={detail.id} />}
          {section === 'reports' && <OperationsReportsPanel moduleId={detail.id} />}
        </div>
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------------- */
/* Dashboard                                                                  */
/* ------------------------------------------------------------------------- */

const ModuleDashboardPanel = ({ moduleId }: { moduleId: string }) => {
  const [data, setData] = useState<ModuleDashboard | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void moduleApi.dashboard(moduleId).then((result) => {
      if (result.ok) setData(result.data);
      else setError(result.error);
    });
  }, [moduleId]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) {
    return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…</p>;
  }

  const stats = [
    { label: 'New enquiries', value: data.counts.newEnquiries },
    { label: 'Open requests', value: data.counts.openRequests },
    { label: 'Quotations', value: data.counts.quotations },
    { label: 'Staff', value: data.counts.staff },
    { label: 'Published products', value: data.counts.publishedProducts },
    { label: 'Draft products', value: data.counts.draftProducts },
  ];

  return (
    <div className="grid gap-3">
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {stats.map((stat) => (
          <li key={stat.label} className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">{stat.label}</p>
            <p className="mt-0.5 text-xl font-black tabular-nums text-slate-900">{stat.value}</p>
          </li>
        ))}
      </ul>

      {data.inventory && (
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Inventory</p>
          <p className="mt-1 text-[12px] text-slate-700">
            {data.inventory.tracked} tracked item{data.inventory.tracked === 1 ? '' : 's'}
            {data.inventory.belowReorder > 0 && (
              <span className="ml-1 font-bold text-amber-800">
                · {data.inventory.belowReorder} at or below the reorder level
              </span>
            )}
          </p>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Money</p>
        <p className="mt-1 flex items-start gap-1.5 text-[11px] leading-snug text-slate-600">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" aria-hidden="true" />
          {/* Phase 10 replaced the "not built yet" boundary with a pointer at the financial
              centre. It still carries no amount: the figures live behind `financials.view` at
              `/finance`, and summarising money here would widen what this permission reaches. */}
          {data.financials.available ? data.financials.note : data.financials.reason}
        </p>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Staff                                                                      */
/* ------------------------------------------------------------------------- */

const ModuleStaffPanel = ({ moduleId }: { moduleId: string }) => {
  const [staff, setStaff] = useState<ModuleStaff[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await moduleApi.staff(moduleId);
    if (result.ok) setStaff(result.data || []);
    else { setError(result.error); setStaff([]); }
  }, [moduleId]);

  useEffect(() => { void load(); }, [load]);

  const act = async (label: string, run: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    setError('');
    const result = await run();
    setBusy(false);
    if (!result.ok) setError(result.error || 'That did not work.');
    else await load();
    void label;
  };

  if (staff === null) {
    return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading staff…</p>;
  }

  return (
    <div className="grid gap-3">
      {error && <Notice tone="error">{error}</Notice>}
      {staff.length === 0 ? (
        <Notice tone="info">
          Nobody holds access to this module yet. Add an existing platform user below — this never
          creates a second account.
        </Notice>
      ) : (
        <ul className="grid gap-2">
          {staff.map((person) => (
            <li key={person.userId} className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">
                    {person.name || `User ${person.userId}`}
                    {person.suspended && (
                      <span className="ml-2 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-black uppercase text-amber-900">
                        suspended
                      </span>
                    )}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">{person.email || '—'}</p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {person.roles.length ? person.roles.join(', ') : 'no role'} · {person.capabilities.length} capabilities
                  </p>
                  {person.suspendedReason && (
                    <p className="mt-0.5 text-[11px] italic text-amber-800">“{person.suspendedReason}”</p>
                  )}
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <button type="button" disabled={busy}
                    onClick={() => void act('suspend', () => moduleApi.setSuspension(moduleId, person.userId, !person.suspended))}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    {person.suspended ? 'Restore' : 'Suspend'}
                  </button>
                  <button type="button" disabled={busy}
                    onClick={async () => {
                      const ok = await appDialog.confirm({
                        title: `Remove access to this module?`,
                        message: `${person.name || `User ${person.userId}`} will lose access here. Their grant history is kept, and they keep access to any other module.`,
                        confirmLabel: 'Remove access',
                        tone: 'warning',
                      });
                      if (!ok) return;
                      await act('remove', () => moduleApi.removeStaff(moduleId, person.userId));
                    }}
                    className="rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                    Remove
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] leading-snug text-slate-500">
        Suspending keeps every grant and blocks the person at the door — use it for leave or an
        investigation. Removing revokes the grants; the history of what they held is kept either way.
      </p>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Settings & branding                                                        */
/* ------------------------------------------------------------------------- */

const ModuleSettingsPanel = ({ detail, onSaved }: { detail: ModuleDetail; onSaved: () => Promise<void> }) => {
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.description);
  const [tagline, setTagline] = useState(detail.branding.tagline);
  const [accent, setAccent] = useState(detail.branding.accent);
  const [capabilities, setCapabilities] = useState<string[]>(detail.capabilities);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const options = detail.capabilityLabels || [];

  const save = async () => {
    setBusy(true);
    setErrors([]);
    setSaved(false);
    const result = await moduleApi.update(detail.id, {
      name, description, capabilities,
      branding: { displayName: name, tagline, accent, icon: detail.branding.icon },
    });
    setBusy(false);
    if (!result.ok) { setErrors(result.blockers?.length ? result.blockers : [result.error]); return; }
    setSaved(true);
    await onSaved();
  };

  return (
    <div className="grid gap-3">
      {detail.readOnly && <Notice tone="warn">This module is archived, so its settings cannot be changed.</Notice>}
      <label className="grid gap-1">
        <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Name</span>
        <input value={name} onChange={(event) => setName(event.target.value)} disabled={detail.readOnly}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600" />
      </label>
      <label className="grid gap-1">
        <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Description</span>
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} disabled={detail.readOnly}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1">
          <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Tagline</span>
          <input value={tagline} onChange={(event) => setTagline(event.target.value)} disabled={detail.readOnly}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600" />
        </label>
        <label className="grid gap-1">
          <span className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Accent</span>
          <input type="color" value={accent} onChange={(event) => setAccent(event.target.value)} disabled={detail.readOnly}
            className="h-9 w-full rounded-lg border border-slate-300 disabled:opacity-50" />
        </label>
      </div>

      <fieldset className="grid gap-1.5">
        <legend className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Sections</legend>
        {options.map((option) => {
          const on = capabilities.includes(option.key);
          return (
            <label key={option.key} className="flex items-start gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12px]">
              <input type="checkbox" checked={on} disabled={option.required || detail.readOnly}
                onChange={() => setCapabilities((current) => (
                  on ? current.filter((c) => c !== option.key) : [...current, option.key]
                ))}
                className="mt-0.5 h-3.5 w-3.5 accent-emerald-700" />
              <span>
                <span className="font-bold text-slate-800">{option.label}</span>
                {option.required && <span className="ml-1 text-[10px] font-black uppercase text-slate-400">required</span>}
                <span className="block leading-snug text-slate-500">{option.note}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {errors.map((message) => <Notice key={message} tone="error">{message}</Notice>)}
      {saved && <Notice tone="info">Settings saved.</Notice>}

      <div className="flex justify-end">
        <button type="button" onClick={() => void save()} disabled={busy || detail.readOnly}
          className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Sections that Phase 8 wires but Phase 9 will populate                      */
/* ------------------------------------------------------------------------- */

const CapabilityNotice = ({ section, capabilities }: { section: string; capabilities: string[] }) => {
  const meta = SECTION_META[section];
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <p className="text-sm font-bold text-slate-800">{meta?.label || section}</p>
      <p className="mt-1 text-[12px] leading-relaxed text-slate-600">
        This section is enabled for the module and its permissions are enforced, but the screens for
        it arrive with the next phase. Nothing is shown here rather than a placeholder figure,
        because a number with no records behind it would be invented.
      </p>
      <p className="mt-2 text-[11px] text-slate-500">
        Module capabilities: {capabilities.join(', ')}
      </p>
    </div>
  );
};


