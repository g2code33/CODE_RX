/**
 * Phase 9 — the operational panels: stock, procurement, fulfilment, after-sales, customers.
 *
 * These are the screens a person actually works in. Three conventions run through all of
 * them, and each is the visible half of a server rule rather than a UI preference:
 *
 *   1. **A figure is only shown if a record produces it.** Where there is nothing to
 *      count, the panel says so in words. There is no placeholder zero, because a zero
 *      looks like a measurement.
 *   2. **A refusal is rendered, not hidden.** If the server answers 403 or 409 the panel
 *      prints the reason. A button is never greyed out as a substitute for a permission:
 *      the server decides, and this code reports what it decided.
 *   3. **The distinctions the brief requires are visible.** A purchase order shows
 *      "committed, not paid". An order shows "commitment, not a sale" until it has a
 *      recorded completion. A warranty shows "unconfirmed — do not quote" until somebody
 *      confirms it. If those words were absent, the data would still be right and the
 *      screen would still mislead.
 */
import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { appDialog } from '../../AppDialog';
import {
  operationsApi,
  type CustomerRecord, type Followup, type LedgerEntry, type OperationsDashboard,
  type Order, type PurchaseOrder, type StockLevel, type Supplier, type SupportRequest,
  type Warranty,
} from '../../../lib/business/operations-api';

/* ------------------------------------------------------------------------- */
/* Small shared pieces                                                        */
/* ------------------------------------------------------------------------- */

const Notice = ({ tone, children }: { tone: 'error' | 'info' | 'warn'; children: React.ReactNode }) => {
  const styles = {
    error: 'border-rose-200 bg-rose-50 text-rose-800',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
  }[tone];
  return (
    <p role={tone === 'error' ? 'alert' : undefined}
      className={`rounded-lg border px-3 py-2 text-[12px] leading-snug ${styles}`}>
      {children}
    </p>
  );
};

const Card = ({ title, children, action }: {
  title: string; children: React.ReactNode; action?: React.ReactNode;
}) => (
  <section className="rounded-xl border border-slate-200 bg-white p-4">
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="text-[13px] font-bold text-slate-800">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);

const Stat = ({ label, value, note }: { label: string; value: number | string; note?: string }) => (
  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{value}</p>
    {note && <p className="mt-0.5 text-[10px] leading-tight text-slate-500">{note}</p>}
  </div>
);

/** Money in integer minor units. Never a float, never a rounded decimal. */
const money = (minor: number, currency = 'GHS'): string => {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  const major = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  return `${sign}${currency} ${major.toLocaleString('en-GB')}.${cents}`;
};

const Badge = ({ tone, children }: { tone: 'green' | 'amber' | 'slate' | 'rose'; children: React.ReactNode }) => {
  const styles = {
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
    rose: 'bg-rose-50 text-rose-700 border-rose-200',
  }[tone];
  return (
    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${styles}`}>
      {children}
    </span>
  );
};

type Load<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: T };

const useLoad = <T,>(loader: () => Promise<{ ok: boolean; data?: T; error?: string }>, deps: unknown[]) => {
  const [value, setValue] = useState<Load<T>>({ state: 'loading' });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const result = await loader();
      if (!live) return;
      if (result.ok) setValue({ state: 'ready', data: (result.data ?? []) as T });
      else setValue({ state: 'error', message: result.error || 'That could not be loaded.' });
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  return { value, reload };
};

/* ------------------------------------------------------------------------- */
/* The operations overview                                                    */
/* ------------------------------------------------------------------------- */

export const OperationsOverviewPanel = ({ moduleId }: { moduleId: string }) => {
  const { value, reload } = useLoad<OperationsDashboard>(() => operationsApi.dashboard(moduleId), [moduleId]);

  if (value.state === 'loading') {
    return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading operations…</p>;
  }
  if (value.state === 'error') return <Notice tone="error">{value.message}</Notice>;

  const d = value.data;
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-slate-500">
          Every figure below is counted from stored records. Nothing is projected or estimated.
        </p>
        <button type="button" onClick={reload}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
          <RefreshCw className="h-3 w-3" /> Refresh
        </button>
      </div>

      {d.inventory.available === false ? (
        <Notice tone="info">{d.inventory.reason}</Notice>
      ) : (
        <Card title="Stock">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="On hand" value={d.inventory.unitsOnHand ?? 0} />
            <Stat label="Reserved" value={d.inventory.unitsReserved ?? 0} note="Held for an order, still on the shelf" />
            <Stat label="Low stock" value={d.inventory.lowStock ?? 0} note="At or below its own reorder level" />
            <Stat label="Transfers in flight" value={d.inventory.transfersInFlight ?? 0} />
          </div>
        </Card>
      )}

      <Card title="Procurement">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Suppliers" value={d.procurement.suppliers} />
          <Stat label="Awaiting approval" value={d.procurement.awaitingApproval} />
          <Stat label="Committed" value={money(d.procurement.committedMinor)} note="Ordered, not yet received" />
          <Stat label="Received" value={money(d.procurement.receivedMinor)} note="Arrived, still not a payment" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{d.procurement.note}</p>
      </Card>

      <Card title="Fulfilment">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Outstanding" value={d.fulfilment.outstanding} note="Not a sale yet" />
          <Stat label="Fulfilled" value={d.fulfilment.fulfilled} note="Confirmed sales" />
          <Stat label="Visits scheduled" value={d.fulfilment.visitsScheduled} />
          <Stat
            label="Fulfilled without event"
            value={d.fulfilment.fulfilledWithoutCompletionEvent}
            note="Should be zero. Shown so it can never hide."
          />
        </div>
        {d.fulfilment.fulfilledWithoutCompletionEvent > 0 && (
          <div className="mt-2">
            <Notice tone="warn">
              {d.fulfilment.fulfilledWithoutCompletionEvent} order(s) are marked fulfilled with no recorded
              completion time. That should be impossible through the app; it means a row was changed outside it.
            </Notice>
          </div>
        )}
      </Card>

      <Card title="After-sales">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Open requests" value={d.afterSales.openRequests} />
          <Stat label="Complaints" value={d.afterSales.complaints} />
          <Stat label="Warranties confirmed" value={d.afterSales.warrantiesConfirmed} note="May be quoted" />
          <Stat label="Warranties unconfirmed" value={d.afterSales.warrantiesUnconfirmed} note="Must not be quoted" />
        </div>
      </Card>

      {d.crm.available === false ? (
        <Notice tone="info">{d.crm.reason}</Notice>
      ) : (
        <Card title="Customers">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Customers" value={d.crm.customers ?? 0} />
            <Stat label="Overdue follow-ups" value={d.crm.overdueFollowups ?? 0} />
            <Stat label="Open opportunities" value={d.crm.opportunitiesOpen ?? 0} />
          </div>
        </Card>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Stock                                                                      */
/* ------------------------------------------------------------------------- */

export const StockPanel = ({ moduleId }: { moduleId: string }) => {
  const { value, reload } = useLoad<StockLevel[]>(() => operationsApi.stock(moduleId), [moduleId]);
  const [ledgerFor, setLedgerFor] = useState<string | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [ledgerError, setLedgerError] = useState('');
  const [busy, setBusy] = useState(false);

  const openLedger = async (productPublicId: string) => {
    setLedgerFor(productPublicId);
    setLedger(null);
    setLedgerError('');
    const result = await operationsApi.ledger(moduleId, productPublicId);
    if (result.ok) setLedger(result.data);
    else setLedgerError(result.error);
  };

  const postMovement = async (kind: string, quantity: number, direction?: 'add' | 'remove') => {
    if (!ledgerFor) return;
    // The application's own dialog rather than the browser's native box: the native one
    // cannot be styled, is announced inconsistently, and blocks the page. A required field
    // is enforced by the dialog itself, so an empty reason never reaches this code.
    const reason = await appDialog.prompt({
      title: kind === 'adjustment' ? 'Why is this being adjusted?' : `Reason for this ${kind}`,
      message: 'Every stock movement records why it happened. This is what makes the balance auditable later.',
      label: 'Reason',
      requiredMessage: 'A stock movement must state a reason.',
      multiline: true,
    });
    if (reason === null) return;
    setBusy(true);
    const result = await operationsApi.movement(moduleId, {
      productPublicId: ledgerFor, kind, quantity, reason: reason.trim(),
      ...(direction ? { direction } : {}),
    });
    setBusy(false);
    if (!result.ok) {
      appDialog.alert({ title: 'That could not be completed', message: result.error, tone: 'warning' });
      return;
    }
    reload();
    await openLedger(ledgerFor);
  };

  if (value.state === 'loading') return <p className="text-sm text-slate-500">Loading stock…</p>;
  if (value.state === 'error') return <Notice tone="error">{value.message}</Notice>;

  const levels = value.data;
  return (
    <div className="grid gap-3">
      {!levels.length ? (
        <Notice tone="info">
          No stock is tracked in this module yet. Inventory is switched on, so stock can be received — there
          simply is nothing on hand.
        </Notice>
      ) : (
        <Card title="Stock on hand">
          <ul className="grid gap-1.5">
            {levels.map((level) => (
              <li key={level.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-bold text-slate-800">{level.productPublicId}</span>
                  <div className="flex items-center gap-2 text-[11px] tabular-nums text-slate-600">
                    <span>{level.onHand} on hand</span>
                    {level.reserved > 0 && <span className="text-amber-700">{level.reserved} reserved</span>}
                    <span className="text-slate-900">{level.available} available</span>
                    {level.low && <Badge tone="amber">Low</Badge>}
                  </div>
                </div>
                <p className="mt-0.5 text-[10px] text-slate-500">{level.locationName}</p>
                <button type="button" onClick={() => void openLedger(level.productPublicId)}
                  className="mt-1.5 text-[11px] font-semibold text-sky-700 hover:underline">
                  View movement history
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {ledgerFor && (
        <Card
          title={`Movement history — ${ledgerFor}`}
          action={
            <div className="flex gap-1">
              <button type="button" disabled={busy} onClick={() => void postMovement('receipt', 1)}
                className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                + Receive
              </button>
              <button type="button" disabled={busy} onClick={() => void postMovement('adjustment', 1, 'add')}
                className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                Adjust
              </button>
              <button type="button" onClick={() => { setLedgerFor(null); setLedger(null); }}
                className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50">
                Close
              </button>
            </div>
          }
        >
          {ledgerError && <Notice tone="error">{ledgerError}</Notice>}
          {!ledger && !ledgerError && <p className="text-[12px] text-slate-500">Loading…</p>}
          {ledger && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="text-[10px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-1 pr-2">When</th>
                    <th className="py-1 pr-2">Movement</th>
                    <th className="py-1 pr-2 text-right">Change</th>
                    <th className="py-1 pr-2 text-right">Before</th>
                    <th className="py-1 pr-2 text-right">After</th>
                    <th className="py-1 pr-2">Reason</th>
                    <th className="py-1">By</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums text-slate-700">
                  {ledger.map((entry) => (
                    <tr key={entry.id} className="border-t border-slate-100">
                      <td className="py-1 pr-2 whitespace-nowrap text-slate-500">
                        {entry.createdAt ? new Date(entry.createdAt).toLocaleString('en-GB') : '—'}
                      </td>
                      <td className="py-1 pr-2 font-semibold">{entry.kind}</td>
                      <td className={`py-1 pr-2 text-right ${entry.delta > 0 ? 'text-emerald-700' : entry.delta < 0 ? 'text-rose-700' : 'text-slate-500'}`}>
                        {entry.delta > 0 ? `+${entry.delta}` : entry.delta === 0 ? '±0' : entry.delta}
                      </td>
                      <td className="py-1 pr-2 text-right">{entry.previousOnHand ?? '—'}</td>
                      <td className="py-1 pr-2 text-right font-semibold">{entry.resultingOnHand ?? '—'}</td>
                      <td className="py-1 pr-2 max-w-[18rem] truncate" title={entry.reason || ''}>{entry.reason || '—'}</td>
                      <td className="py-1 text-slate-500">{entry.actorLabel || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
                The ledger is the record of truth; the on-hand figure above is a cache of it. Every row states
                the balance before and after, so a discrepancy can be traced rather than guessed at.
              </p>
            </div>
          )}
        </Card>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Procurement                                                                */
/* ------------------------------------------------------------------------- */

export const ProcurementPanel = ({ moduleId }: { moduleId: string }) => {
  const orders = useLoad<PurchaseOrder[]>(() => operationsApi.purchaseOrders(moduleId), [moduleId]);
  const suppliers = useLoad<Supplier[]>(() => operationsApi.suppliers(moduleId), [moduleId]);
  const [busy, setBusy] = useState('');

  const act = async (label: string, run: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(label);
    const result = await run();
    setBusy('');
    if (!result.ok) { appDialog.alert({ title: 'That could not be completed', message: result.error || 'That could not be completed.', tone: 'warning' }); return; }
    orders.reload();
  };

  return (
    <div className="grid gap-3">
      <Notice tone="info">
        A purchase order is a commitment, not a payment. Approving one records what the company has agreed to
        buy; it records no invoice and no money leaving. Receiving goods records what arrived. A payment would
        be a separate record, and there is none here.
      </Notice>

      <Card title="Purchase orders">
        {orders.value.state === 'loading' && <p className="text-[12px] text-slate-500">Loading…</p>}
        {orders.value.state === 'error' && <Notice tone="error">{orders.value.message}</Notice>}
        {orders.value.state === 'ready' && !orders.value.data.length && (
          <p className="text-[12px] text-slate-500">No purchase orders exist in this module yet.</p>
        )}
        {orders.value.state === 'ready' && orders.value.data.length > 0 && (
          <ul className="grid gap-1.5">
            {orders.value.data.map((po) => (
              <li key={po.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12px] font-bold text-slate-800">{po.reference}</p>
                    <p className="text-[10px] text-slate-500">{po.supplierName || 'No supplier'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold tabular-nums text-slate-700">
                      {money(po.committedMinor, po.currency)}
                    </span>
                    <Badge tone={po.status === 'received' ? 'green' : po.status === 'cancelled' ? 'rose' : po.status === 'draft' ? 'slate' : 'amber'}>
                      {po.status}
                    </Badge>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {po.status === 'draft' && (
                    <button type="button" disabled={busy === po.id}
                      onClick={() => void act(po.id, () => operationsApi.submitPurchaseOrder(moduleId, po.id))}
                      className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                      Submit for approval
                    </button>
                  )}
                  {po.status === 'submitted' && (
                    <button type="button" disabled={busy === po.id}
                      onClick={() => void act(po.id, () => operationsApi.approvePurchaseOrder(moduleId, po.id, 'Approved'))}
                      className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
                      Approve
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Suppliers">
        {suppliers.value.state === 'loading' && <p className="text-[12px] text-slate-500">Loading…</p>}
        {suppliers.value.state === 'error' && <Notice tone="error">{suppliers.value.message}</Notice>}
        {suppliers.value.state === 'ready' && !suppliers.value.data.length && (
          <p className="text-[12px] text-slate-500">No suppliers are recorded in this module yet.</p>
        )}
        {suppliers.value.state === 'ready' && suppliers.value.data.length > 0 && (
          <ul className="grid gap-1.5">
            {suppliers.value.data.map((supplier) => (
              <li key={supplier.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 text-[11px]">
                <span className="font-semibold text-slate-800">{supplier.name}</span>
                <span className="text-slate-500">{supplier.code}{supplier.category ? ` · ${supplier.category}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Fulfilment                                                                 */
/* ------------------------------------------------------------------------- */

export const FulfilmentPanel = ({ moduleId }: { moduleId: string }) => {
  const { value, reload } = useLoad<Order[]>(() => operationsApi.orders(moduleId), [moduleId]);
  const [busy, setBusy] = useState('');

  const act = async (label: string, run: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(label);
    const result = await run();
    setBusy('');
    if (!result.ok) { appDialog.alert({ title: 'That could not be completed', message: result.error || 'That could not be completed.', tone: 'warning' }); return; }
    reload();
  };

  const fulfil = async (order: Order) => {
    // An order becomes a sale only through this record, so the note is required by the
    // dialog and by the server. Neither will accept an empty completion.
    const note = await appDialog.prompt({
      title: 'Record the completion',
      message: 'An order counts as a sale only when there is a record of what was completed.',
      label: 'What was completed?',
      requiredMessage: 'A completion must record what happened.',
      multiline: true,
    });
    if (note === null) return;
    await act(order.id, () => operationsApi.fulfilOrder(moduleId, order.id, note.trim()));
  };

  if (value.state === 'loading') return <p className="text-sm text-slate-500">Loading orders…</p>;
  if (value.state === 'error') return <Notice tone="error">{value.message}</Notice>;

  const orders = value.data;
  return (
    <div className="grid gap-3">
      <Notice tone="info">
        An order is work, not money. Only a fulfilled order with a recorded completion is a confirmed sale —
        and even then no invoice has been raised and no payment taken. Those are separate records.
      </Notice>

      {!orders.length ? (
        <Notice tone="info">
          No orders exist here yet. An order is created when a customer accepts an issued quotation.
        </Notice>
      ) : (
        <Card title="Orders">
          <ul className="grid gap-1.5">
            {orders.map((order) => (
              <li key={order.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12px] font-bold text-slate-800">{order.reference}</p>
                    <p className="text-[10px] text-slate-500">
                      {order.customerName || 'No customer'} · quotation v{order.quotationVersion}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold tabular-nums text-slate-700">
                      {money(order.totalMinor, order.currency)}
                    </span>
                    <Badge tone={order.isConfirmedSale ? 'green' : 'amber'}>{order.status}</Badge>
                  </div>
                </div>
                {order.isConfirmedSale && order.fulfilledAt && (
                  <p className="mt-1 text-[10px] text-emerald-700">
                    Confirmed sale — completed {new Date(order.fulfilledAt).toLocaleString('en-GB')}. No invoice or payment recorded.
                  </p>
                )}
                {!order.isConfirmedSale && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <button type="button" disabled={busy === order.id}
                      onClick={() => void act(order.id, () => operationsApi.allocateOrder(moduleId, order.id))}
                      className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                      Allocate stock
                    </button>
                    <button type="button" disabled={busy === order.id}
                      onClick={() => void act(order.id, () => operationsApi.scheduleVisit(moduleId, order.id, {
                        kind: 'delivery', scheduledFor: new Date(Date.now() + 3 * 86_400_000).toISOString(),
                      }).then((r) => r as { ok: boolean; error?: string }))}
                      className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                      Schedule delivery
                    </button>
                    <button type="button" disabled={busy === order.id}
                      onClick={() => void fulfil(order)}
                      className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
                      Record completion
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* After-sales                                                                */
/* ------------------------------------------------------------------------- */

export const AfterSalesPanel = ({ moduleId }: { moduleId: string }) => {
  const support = useLoad<SupportRequest[]>(() => operationsApi.supportRequests(moduleId), [moduleId]);
  const warranties = useLoad<Warranty[]>(() => operationsApi.warranties(moduleId), [moduleId]);
  const [busy, setBusy] = useState('');

  const act = async (label: string, run: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(label);
    const result = await run();
    setBusy('');
    if (!result.ok) { appDialog.alert({ title: 'That could not be completed', message: result.error || 'That could not be completed.', tone: 'warning' }); return; }
    support.reload();
    warranties.reload();
  };

  return (
    <div className="grid gap-3">
      <Card title="Support, complaints and returns">
        {support.value.state === 'loading' && <p className="text-[12px] text-slate-500">Loading…</p>}
        {support.value.state === 'error' && <Notice tone="error">{support.value.message}</Notice>}
        {support.value.state === 'ready' && !support.value.data.length && (
          <p className="text-[12px] text-slate-500">No support requests have been recorded in this module.</p>
        )}
        {support.value.state === 'ready' && support.value.data.length > 0 && (
          <ul className="grid gap-1.5">
            {support.value.data.map((request) => (
              <li key={request.id} className="rounded-lg border border-slate-200 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12px] font-semibold text-slate-800">{request.subject}</p>
                    <p className="text-[10px] text-slate-500">
                      {request.reference} · {request.kind} · {request.customerName || 'No customer'}
                    </p>
                  </div>
                  <Badge tone={request.status === 'closed' || request.status === 'resolved' ? 'green' : 'amber'}>
                    {request.status.replace('_', ' ')}
                  </Badge>
                </div>
                {request.status !== 'closed' && request.status !== 'resolved' && (
                  <button type="button" disabled={busy === request.id}
                    onClick={() => {
                      void appDialog.prompt({
                        title: 'Resolve this request',
                        label: 'What resolved it?',
                        requiredMessage: 'Say what resolved it, so the history is useful later.',
                        multiline: true,
                      }).then((resolution) => {
                        if (resolution === null) return;
                        void act(request.id, () => operationsApi.setSupportStatus(moduleId, request.id, 'resolved', resolution.trim()));
                      });
                    }}
                    className="mt-1.5 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                    Resolve
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Warranty records">
        <div className="mb-2">
          <Notice tone="warn">
            A term entered here is not coverage. Only a confirmed warranty may be quoted to a customer —
            the list below marks which is which, so an unconfirmed term cannot be mistaken for a promise.
          </Notice>
        </div>
        {warranties.value.state === 'loading' && <p className="text-[12px] text-slate-500">Loading…</p>}
        {warranties.value.state === 'error' && <Notice tone="error">{warranties.value.message}</Notice>}
        {warranties.value.state === 'ready' && !warranties.value.data.length && (
          <p className="text-[12px] text-slate-500">No warranty terms have been recorded in this module.</p>
        )}
        {warranties.value.state === 'ready' && warranties.value.data.length > 0 && (
          <ul className="grid gap-1.5">
            {warranties.value.data.map((warranty) => (
              <li key={warranty.id} className="rounded-lg border border-slate-200 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12px] text-slate-800">{warranty.termText || 'No term text recorded'}</p>
                    <p className="text-[10px] text-slate-500">
                      {warranty.customerName || 'No customer'}
                      {warranty.endsAt ? ` · ends ${warranty.endsAt}` : ''}
                    </p>
                  </div>
                  <Badge tone={warranty.quoteToCustomer ? 'green' : 'amber'}>
                    {warranty.quoteToCustomer ? 'Confirmed' : 'Unconfirmed'}
                  </Badge>
                </div>
                {!warranty.quoteToCustomer && (
                  <>
                    <p className="mt-1 text-[10px] font-semibold text-amber-800">Do not quote this as coverage.</p>
                    <button type="button" disabled={busy === warranty.id}
                      onClick={() => {
                        void appDialog.prompt({
                          title: 'Confirm warranty cover',
                          message: 'Confirming states that the company will honour this term. Only do it when the term is actually established.',
                          label: 'Confirmed end date (YYYY-MM-DD), if known',
                          placeholder: 'YYYY-MM-DD',
                        }).then((endsAt) => {
                          if (endsAt === null) return;
                          void act(warranty.id, () => operationsApi.confirmWarranty(moduleId, warranty.id, endsAt.trim() || undefined));
                        });
                      }}
                      className="mt-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
                      Confirm cover
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Customers and follow-ups                                                   */
/* ------------------------------------------------------------------------- */

export const CustomerOpsPanel = ({ moduleId }: { moduleId: string }) => {
  const customers = useLoad<CustomerRecord[]>(() => operationsApi.customers(moduleId), [moduleId]);
  const followups = useLoad<Followup[]>(() => operationsApi.followups(moduleId), [moduleId]);
  const [busy, setBusy] = useState('');

  const act = async (label: string, run: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(label);
    const result = await run();
    setBusy('');
    if (!result.ok) { appDialog.alert({ title: 'That could not be completed', message: result.error || 'That could not be completed.', tone: 'warning' }); return; }
    customers.reload();
    followups.reload();
  };

  return (
    <div className="grid gap-3">
      <Card title="Customers">
        {customers.value.state === 'loading' && <p className="text-[12px] text-slate-500">Loading…</p>}
        {customers.value.state === 'error' && <Notice tone="error">{customers.value.message}</Notice>}
        {customers.value.state === 'ready' && !customers.value.data.length && (
          <p className="text-[12px] text-slate-500">
            No customers are recorded in this module yet. One is created when an enquiry arrives, and a second
            customer with the same phone or email reuses the existing profile rather than duplicating it.
          </p>
        )}
        {customers.value.state === 'ready' && customers.value.data.length > 0 && (
          <ul className="grid gap-1.5">
            {customers.value.data.map((customer) => (
              <li key={customer.id} className="rounded-lg border border-slate-200 px-3 py-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-slate-800">{customer.businessName}</span>
                  <span className="text-[10px] text-slate-500">
                    {customer.category || 'Uncategorised'}
                    {customer.noteCount > 0 ? ` · ${customer.noteCount} note${customer.noteCount === 1 ? '' : 's'}` : ''}
                  </span>
                </div>
                <p className="text-[10px] text-slate-500">
                  {customer.contactPerson || 'No contact person'}
                  {/* Masked by the server when this role may not read contacts. */}
                  {customer.telephone ? ` · ${customer.telephone}` : ''}
                </p>
                <button type="button" disabled={busy === customer.id}
                  onClick={() => {
                    void (async () => {
                      const subject = await appDialog.prompt({
                        title: 'New follow-up',
                        label: 'What is the follow-up about?',
                        requiredMessage: 'A follow-up needs a subject.',
                      });
                      if (subject === null) return;
                      const dueDate = await appDialog.prompt({
                        title: 'When is it due?',
                        label: 'Due date (YYYY-MM-DD)',
                        initialValue: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
                        requiredMessage: 'A follow-up needs a due date.',
                      });
                      if (dueDate === null) return;
                      await act(customer.id, () => operationsApi.addFollowup(moduleId, {
                        customerId: customer.id, subject: subject.trim(), dueDate: dueDate.trim(),
                      }) as unknown as Promise<{ ok: boolean; error?: string }>);
                    })();
                  }}
                  className="mt-1 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                  Add follow-up
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Follow-ups">
        <p className="mb-2 text-[10px] leading-relaxed text-slate-500">
          A follow-up is a task for a person. This module sends no automated messages, so nothing here contacts
          a customer on its own.
        </p>
        {followups.value.state === 'loading' && <p className="text-[12px] text-slate-500">Loading…</p>}
        {followups.value.state === 'error' && <Notice tone="error">{followups.value.message}</Notice>}
        {followups.value.state === 'ready' && !followups.value.data.length && (
          <p className="text-[12px] text-slate-500">No follow-ups are outstanding in this module.</p>
        )}
        {followups.value.state === 'ready' && followups.value.data.length > 0 && (
          <ul className="grid gap-1.5">
            {followups.value.data.map((followup) => (
              <li key={followup.id} className="rounded-lg border border-slate-200 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12px] font-semibold text-slate-800">{followup.subject}</p>
                    <p className="text-[10px] text-slate-500">
                      {followup.customerName || 'No customer'} · due {followup.dueDate}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {followup.isOverdue && <Badge tone="rose">{followup.daysOverdue}d overdue</Badge>}
                    <Badge tone={followup.status === 'pending' ? 'amber' : 'green'}>{followup.status}</Badge>
                  </div>
                </div>
                {followup.status === 'pending' && (
                  <button type="button" disabled={busy === followup.id}
                    onClick={() => {
                      void appDialog.prompt({
                        title: 'Close this follow-up',
                        label: 'What happened?',
                        requiredMessage: 'Record what happened before closing it.',
                        multiline: true,
                      }).then((outcome) => {
                        if (outcome === null) return;
                        void act(followup.id, () => operationsApi.completeFollowup(moduleId, followup.id, outcome.trim()));
                      });
                    }}
                    className="mt-1.5 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 disabled:opacity-50">
                    Close with outcome
                  </button>
                )}
                {followup.status !== 'pending' && followup.outcome && (
                  <p className="mt-1 text-[10px] text-slate-600">Outcome: {followup.outcome}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Reports                                                                    */
/* ------------------------------------------------------------------------- */

const REPORT_KINDS = [
  { key: 'stock', label: 'Stock status' },
  { key: 'movements', label: 'Stock movements' },
  { key: 'low-stock', label: 'Low stock' },
  { key: 'procurement', label: 'Procurement' },
  { key: 'supplier-history', label: 'Supplier history' },
  { key: 'fulfilment', label: 'Outstanding fulfilment' },
  { key: 'visits', label: 'Delivery and installation' },
  { key: 'followups', label: 'Customer follow-ups' },
  { key: 'support', label: 'Support requests' },
];

export const OperationsReportsPanel = ({ moduleId }: { moduleId: string }) => {
  const [kind, setKind] = useState('stock');
  const { value } = useLoad<any[]>(() => operationsApi.report(moduleId, kind), [moduleId, kind]);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1">
        {REPORT_KINDS.map((report) => (
          <button key={report.key} type="button" onClick={() => setKind(report.key)}
            className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
              kind === report.key
                ? 'border-sky-300 bg-sky-50 text-sky-800'
                : 'border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}>
            {report.label}
          </button>
        ))}
      </div>

      <Card title={REPORT_KINDS.find((r) => r.key === kind)?.label || kind}>
        {value.state === 'loading' && <p className="text-[12px] text-slate-500">Loading…</p>}
        {value.state === 'error' && <Notice tone="error">{value.message}</Notice>}
        {value.state === 'ready' && !value.data.length && (
          <p className="text-[12px] text-slate-500">This report has no rows — there are no records of this kind yet.</p>
        )}
        {value.state === 'ready' && value.data.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  {Object.keys(value.data[0]).map((column) => (
                    <th key={column} className="py-1 pr-3 whitespace-nowrap">{column.replace(/_/g, ' ')}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums text-slate-700">
                {value.data.map((row, index) => (
                  <tr key={index} className="border-t border-slate-100">
                    {Object.keys(value.data[0]).map((column) => (
                      <td key={column} className="py-1 pr-3 whitespace-nowrap">
                        {row[column] === null || row[column] === undefined ? '—' : String(row[column])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[10px] text-slate-500">
              {value.data.length} row{value.data.length === 1 ? '' : 's'}, read directly from the records.
            </p>
          </div>
        )}
      </Card>
    </div>
  );
};
