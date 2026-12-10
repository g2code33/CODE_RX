/**
 * The quotation workspace: requests on one side, the selected request on the other.
 *
 * The privacy rule this panel is built around is stated on screen, next to the notes
 * field, because an administrator typing a candid note needs to know who can read it:
 *
 *   · **Internal notes are never shown to a customer.** They live in
 *     `business_request_notes`, a table no guest route reads. The tracking page shows
 *     the customer's own note (`business_requests.notes`) and nothing else.
 *   · **Customer contact details are visible here because the actor is staff** and the
 *     capability was checked server-side. They are masked on the customer's own
 *     tracking page; that is not a contradiction, it is two audiences.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronRight, Clock, Lock, MessageSquarePlus } from 'lucide-react';
import {
  businessAdminApi,
  formatMinor,
  type AdminRequestDetail,
  type AdminRequestSummary,
} from '../../../lib/business/admin-api';
import { PanelState } from './BusinessCentre';

/** The legal moves, mirrored for the UI. The server validates independently. */
const NEXT_STATUSES: Record<string, Array<{ value: string; label: string }>> = {
  submitted: [{ value: 'under_review', label: 'Start review' }, { value: 'declined', label: 'Decline' }],
  under_review: [{ value: 'preparing_quotation', label: 'Start preparing quotation' }, { value: 'declined', label: 'Decline' }],
  preparing_quotation: [{ value: 'quotation_sent', label: 'Mark quotation sent' }, { value: 'declined', label: 'Decline' }],
  quotation_sent: [{ value: 'awaiting_customer_response', label: 'Mark awaiting response' }],
  awaiting_customer_response: [],
  accepted: [{ value: 'completed', label: 'Mark completed' }],
  declined: [{ value: 'under_review', label: 'Reopen for review' }],
  completed: [],
};

const STATUS_TONE: Record<string, string> = {
  submitted: 'border-sky-200 bg-sky-50 text-sky-800',
  under_review: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  preparing_quotation: 'border-amber-200 bg-amber-50 text-amber-900',
  quotation_sent: 'border-violet-200 bg-violet-50 text-violet-800',
  awaiting_customer_response: 'border-amber-200 bg-amber-50 text-amber-900',
  accepted: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  declined: 'border-rose-200 bg-rose-50 text-rose-700',
  completed: 'border-slate-200 bg-slate-100 text-slate-700',
};

const Pill = ({ status, label }: { status: string; label: string }) => (
  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${STATUS_TONE[status] || STATUS_TONE.completed}`}>
    {label}
  </span>
);

/* ------------------------------------------------------------------------- */
/* Detail                                                                     */
/* ------------------------------------------------------------------------- */

const RequestDetail = ({
  publicId, onChanged, onBack, mode,
}: {
  publicId: string;
  onChanged: () => void;
  onBack: () => void;
  mode: 'requests' | 'quotations';
}) => {
  const [detail, setDetail] = useState<AdminRequestDetail | null>(null);
  const [notes, setNotes] = useState<Array<{ id: string; body: string; authorLabel: string | null; createdAt: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [request, noteList] = await Promise.all([
      businessAdminApi.request(publicId),
      businessAdminApi.notes(publicId),
    ]);
    if (request.ok) setDetail(request.data); else setError(request.error);
    if (noteList.ok) setNotes(noteList.data);
  }, [publicId]);

  useEffect(() => { void load(); }, [load]);

  const move = async (status: string): Promise<void> => {
    setBusy(true); setMessage(null);
    const result = await businessAdminApi.setRequestStatus(publicId, status);
    if (result.ok) { setMessage(`Moved to ${result.data.statusLabel}.`); await load(); onChanged(); }
    else setMessage(result.error);
    setBusy(false);
  };

  const addNote = async (): Promise<void> => {
    if (noteDraft.trim().length < 2) return;
    setBusy(true);
    const result = await businessAdminApi.addNote(publicId, noteDraft);
    if (result.ok) { setNoteDraft(''); await load(); }
    else setMessage(result.error);
    setBusy(false);
  };

  if (error && !detail) return <PanelState tone="error" title="That request could not be loaded" detail={error} onRetry={() => void load()} />;
  if (!detail) return <PanelState tone="loading" title="Loading the request…" />;

  const snapshotLines = (() => {
    const snapshot = detail.snapshot as { lines?: Array<{ name?: string; quantity?: number; priceStatus?: string; note?: string }> } | null;
    return snapshot?.lines || [];
  })();

  const next = NEXT_STATUSES[detail.status] || [];

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:underline">
        <ChevronRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" /> Back
      </button>

      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      )}

      <header className="rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <Pill status={detail.status} label={detail.statusLabel} />
            <p className="mt-1 text-sm font-black text-slate-900">{detail.businessName}</p>
            <p className="text-[11px] text-slate-500">{detail.reference} · {detail.contactPerson}</p>
          </div>
          <dl className="text-right text-[11px] text-slate-600">
            <dt className="sr-only">Contact</dt>
            <dd className="tabular-nums">{detail.whatsapp}</dd>
            <dd className="tabular-nums">{detail.telephone}</dd>
            {detail.email && <dd>{detail.email}</dd>}
          </dl>
        </div>

        {next.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {next.map((option) => (
              <button key={option.value} type="button" onClick={() => void move(option.value)} disabled={busy}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-60 ${
                  option.value === 'declined'
                    ? 'border border-rose-300 bg-white text-rose-700 hover:bg-rose-50'
                    : 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                }`}>
                {option.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* What the customer selected. Prices are absent unless the catalogue confirmed
          one at submission — the snapshot is the record, not a fresh lookup. */}
      <section className="rounded-xl border border-slate-200 p-3">
        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
          What they selected ({snapshotLines.length})
        </p>
        {snapshotLines.length === 0
          ? <p className="mt-1 text-xs text-slate-500">The snapshot carries no line items.</p>
          : (
            <ul className="mt-2 space-y-1">
              {snapshotLines.map((line, index) => (
                <li key={index} className="flex items-baseline justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5 text-[11px]">
                  <span className="min-w-0 truncate font-bold text-slate-700">
                    {line.name || 'Item'}
                    {line.note && <span className="ml-1 font-normal text-slate-500">— {line.note}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums text-slate-600">
                    ×{line.quantity || 1}
                    <span className="ml-2 text-[10px] uppercase tracking-wide text-slate-400">
                      {line.priceStatus === 'confirmed' ? 'priced' : 'on request'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        {detail.specialRequests && (
          <p className="mt-2 rounded-lg bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600">
            <span className="font-bold">Their special request:</span> {detail.specialRequests}
          </p>
        )}
      </section>

      {/* Quotations on this request. */}
      {mode === 'quotations' && (
        <section className="rounded-xl border border-slate-200 p-3">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
            Quotations ({detail.quotations.length})
          </p>
          {detail.quotations.length === 0
            ? <p className="mt-1 text-xs text-slate-500">No quotation has been prepared yet.</p>
            : (
              <ul className="mt-2 space-y-1.5">
                {detail.quotations.map((quote) => (
                  <li key={quote.publicId} className="flex flex-wrap items-baseline justify-between gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px]">
                    <span className="font-bold text-slate-700">{quote.reference} · v{quote.version}</span>
                    <span className="tabular-nums text-slate-600">{formatMinor(quote.totalMinor, quote.currency)}</span>
                    <Pill status={quote.status === 'issued' ? 'quotation_sent' : quote.status} label={quote.status} />
                  </li>
                ))}
              </ul>
            )}
          <p className="mt-2 text-[10px] text-slate-500">
            An issued quotation is frozen. A revision creates a new version; it never rewrites the one the customer has.
          </p>
        </section>
      )}

      {/* Internal notes — the privacy statement is part of the UI, not only the docs. */}
      <section className="rounded-xl border border-slate-200 p-3">
        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
          <Lock className="h-3 w-3" aria-hidden="true" /> Internal notes — staff only
        </p>
        <p className="mt-1 text-[11px] text-slate-500">
          Never shown to the customer, on the tracking page or anywhere else.
        </p>
        <ul className="mt-2 space-y-1.5">
          {notes.map((note) => (
            <li key={note.id} className="rounded-lg bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-slate-700">
              <p>{note.body}</p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                {note.authorLabel || 'Staff'} · {new Date(note.createdAt).toLocaleString('en-GB')}
              </p>
            </li>
          ))}
          {notes.length === 0 && <li className="text-[11px] text-slate-500">No internal notes yet.</li>}
        </ul>
        <div className="mt-2 flex gap-1.5">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Add an internal note</span>
            <textarea value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} rows={2}
              placeholder="Called them back; they want delivery before the 20th."
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none" />
          </label>
          <button type="button" onClick={() => void addNote()} disabled={busy || noteDraft.trim().length < 2}
            className="self-end rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-900 disabled:opacity-50">
            <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Save note</span>
          </button>
        </div>
      </section>

      {/* History — every transition with its actor. */}
      <section className="rounded-xl border border-slate-200 p-3">
        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
          <Clock className="h-3 w-3" aria-hidden="true" /> Status history
        </p>
        <ol className="mt-2 space-y-1">
          {detail.history.map((entry, index) => (
            <li key={index} className="flex items-baseline gap-2 text-[11px] text-slate-600">
              <span className="w-32 shrink-0 text-[10px] tabular-nums text-slate-400">
                {new Date(entry.created_at).toLocaleString('en-GB')}
              </span>
              <span className="min-w-0">
                <strong className="text-slate-800">{entry.to_status.replace(/_/g, ' ')}</strong>
                {' · '}
                <span className={entry.actor === 'customer' ? 'font-bold text-emerald-700' : ''}>{entry.actor}</span>
                {entry.actor_label && <span className="text-slate-500"> ({entry.actor_label})</span>}
                {entry.reason && <span className="block text-slate-500">{entry.reason}</span>}
              </span>
            </li>
          ))}
          {detail.history.length === 0 && <li className="text-[11px] text-slate-500">No transitions recorded.</li>}
        </ol>
      </section>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Panel                                                                      */
/* ------------------------------------------------------------------------- */

export const RequestsPanel = ({
  mode, onChanged,
}: {
  mode: 'requests' | 'quotations';
  onChanged: () => void;
}) => {
  const [rows, setRows] = useState<AdminRequestSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(null); setError(null);
    const result = await businessAdminApi.requests({ status, limit: 100 });
    if (result.ok) setRows(result.data); else setError(result.error);
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  if (selected) {
    return (
      <RequestDetail
        publicId={selected}
        mode={mode}
        onChanged={onChanged}
        onBack={() => { setSelected(null); void load(); }}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-bold text-slate-600">
          <span className="sr-only">Filter by status</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}
            className="rounded-xl border border-slate-300 px-2.5 py-2 text-xs focus:border-emerald-500 focus:outline-none">
            <option value="">All statuses</option>
            <option value="submitted">Submitted</option>
            <option value="under_review">Under review</option>
            <option value="preparing_quotation">Preparing quotation</option>
            <option value="quotation_sent">Quotation sent</option>
            <option value="awaiting_customer_response">Awaiting response</option>
            <option value="accepted">Accepted</option>
            <option value="declined">Declined</option>
            <option value="completed">Completed</option>
          </select>
        </label>
        <p className="text-[11px] text-slate-500">
          {rows ? `${rows.length} ${rows.length === 1 ? 'request' : 'requests'}` : ''}
        </p>
      </div>

      {error && <PanelState tone="error" title="Requests could not be loaded" detail={error} onRetry={() => void load()} />}
      {!error && rows === null && <PanelState tone="loading" title="Loading requests…" />}
      {!error && rows?.length === 0 && (
        <PanelState tone="empty" title="No requests here"
          detail="Nothing matches this filter. Enquiries arrive from the public catalogue." />
      )}

      {rows && rows.length > 0 && (
        <ul className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.publicId}>
              <button type="button" onClick={() => setSelected(row.publicId)}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-left hover:border-emerald-200 hover:bg-emerald-50/40">
                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    <Pill status={row.status} label={row.statusLabel} />
                    <span className="truncate text-xs font-bold text-slate-800">{row.businessName}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                    {row.reference} · {row.summary}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[10px] text-slate-400">
                  {row.unpricedLines > 0 && (
                    <span className="flex items-center gap-0.5 text-amber-700">
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      {row.unpricedLines} unpriced
                    </span>
                  )}
                  {row.lineCount} items
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
