import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Check, ChevronLeft, ChevronRight, Eye, EyeOff, Layers,
  Lock, Plus, Sparkles, Trash2, Users, Wand2,
} from 'lucide-react';
import { appDialog } from '../AppDialog';
import {
  sampling,
  type BulkMode,
  type BulkPreview,
  type ConsignmentBoard,
  type ConsignmentDraft,
  type ConsignmentView,
  type ConsignmentVisibility,
  type OrganizerConsignmentView,
  type RevealAudience,
  type TeamConsignmentProjection,
} from '../../lib/sampling';

/**
 * CODE Rx — SAMPLING: the consignment studio.
 *
 * "Every number has a purpose." This is where a number gets one: individually,
 * in bulk, or a mixture of the two. Three rules shape the whole screen:
 *
 *   1. The SERVER decides the distribution. The bulk tab previews a stored plan
 *      and then applies exactly that plan; nothing here shuffles anything.
 *   2. The SERVER decides visibility. Each number's setting is saved per number;
 *      the participant preview is the real projection a team receives, so an
 *      organizer can see that a hidden consignment is genuinely absent.
 *   3. The board freezes. The moment the game starts, every control disappears
 *      behind an honest explanation instead of failing at the last click.
 */

const PAGE_SIZE = 60;

const VISIBILITY_LABEL: Record<ConsignmentVisibility, string> = {
  public: 'Public before drawing',
  hidden: 'Hidden until drawing',
  organizer: 'Organisers only',
};

const AUDIENCE_LABEL: Record<RevealAudience, string> = {
  everyone: 'Everyone',
  team: 'Only the team that drew it',
  organizer: 'Organisers only',
};

const emptyDraft = (visibility: ConsignmentVisibility): ConsignmentDraft => ({
  title: '',
  category: 'cash_reward',
  description: '',
  instructions: '',
  rewardValue: '',
  rewardPoints: 0,
  claimPolicy: 'claim',
  visibility,
  revealAudience: 'everyone',
  organizerNotes: '',
});

const draftFrom = (entry: OrganizerConsignmentView): ConsignmentDraft => ({
  title: entry.title,
  category: entry.category,
  categoryLabel: entry.categoryLabel,
  description: entry.description ?? '',
  instructions: entry.instructions ?? '',
  rewardValue: entry.rewardValue ?? '',
  rewardPoints: entry.rewardPoints,
  imageUrl: entry.imageUrl ?? '',
  documentUrl: entry.documentUrl ?? '',
  claimPolicy: entry.claimPolicy,
  fulfilmentRequirements: entry.fulfilmentRequirements ?? '',
  expiresAt: entry.expiresAt ?? '',
  organizerNotes: entry.organizerNotes ?? '',
  visibility: entry.visibility,
  revealAudience: entry.revealAudience,
});

const toneOf = (visibility: ConsignmentVisibility): string =>
  visibility === 'public' ? 'is-public' : visibility === 'organizer' ? 'is-organizer' : 'is-hidden';

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

const CoverageMeter = ({ coverage }: { coverage: ConsignmentBoard['coverage'] }) => {
  const percent = coverage.total ? Math.round((coverage.assigned / coverage.total) * 100) : 0;
  return (
    <div className="sampling-coverage" data-testid="sampling-consignment-coverage" data-assigned={coverage.assigned} data-total={coverage.total}>
      <div className="sampling-row">
        <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
          {coverage.assigned} of {coverage.total} numbers carry a consignment
        </span>
        <span className={`sampling-pill ${coverage.complete ? 'sampling-pill--active' : coverage.required ? 'sampling-pill--paused' : 'sampling-pill--draft'}`}>
          {coverage.complete ? 'Complete' : coverage.required ? 'Required' : 'Optional'}
        </span>
      </div>
      <div className="sampling-progress mt-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
        aria-label={`${coverage.assigned} of ${coverage.total} numbers carry a consignment`}>
        <i style={{ width: `${percent}%` }} />
      </div>
      {coverage.required && !coverage.complete && (
        <p className="mt-1.5 text-[11px] font-bold text-amber-700" data-testid="sampling-coverage-shortfall">
          {coverage.missing} number{coverage.missing === 1 ? '' : 's'} still bare. This game cannot go live until every number has a consignment.
        </p>
      )}
    </div>
  );
};

const VisibilityPicker = ({ value, audience, onChange, onChangeAudience, idPrefix, disabled }: {
  value: ConsignmentVisibility;
  audience: RevealAudience;
  onChange: (next: ConsignmentVisibility) => void;
  onChangeAudience: (next: RevealAudience) => void;
  idPrefix: string;
  disabled?: boolean;
}) => (
  <div className="grid gap-1.5">
    <span className="sampling-label" id={`${idPrefix}-visibility-label`}>Who can see it</span>
    <div className="sampling-segmented" role="radiogroup" aria-labelledby={`${idPrefix}-visibility-label`}>
      {(['hidden', 'public', 'organizer'] as ConsignmentVisibility[]).map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          className={`sampling-segment ${value === option ? 'is-on' : ''}`}
          onClick={() => onChange(option)}
          disabled={disabled}
          data-testid={`${idPrefix}-visibility-${option}`}
        >
          {option === 'hidden' ? <EyeOff className="h-3.5 w-3.5" /> : option === 'public' ? <Eye className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {VISIBILITY_LABEL[option]}
        </button>
      ))}
    </div>
    {value === 'hidden' && (
      <label className="mt-1 block">
        <span className="sampling-label">After it is drawn, who learns what it was?</span>
        <select
          className="sampling-input"
          value={audience}
          onChange={(event) => onChangeAudience(event.target.value as RevealAudience)}
          disabled={disabled}
          data-testid={`${idPrefix}-audience`}
        >
          {(Object.keys(AUDIENCE_LABEL) as RevealAudience[]).map((option) => (
            <option key={option} value={option}>{AUDIENCE_LABEL[option]}</option>
          ))}
        </select>
      </label>
    )}
  </div>
);

// ---------------------------------------------------------------------------
// The number grid
// ---------------------------------------------------------------------------

const NumberGrid = ({ board, page, onPage, onSelect, selected }: {
  board: ConsignmentBoard;
  page: number;
  onPage: (next: number) => void;
  onSelect: (number: number) => void;
  selected: number | null;
}) => {
  const byNumber = useMemo(() => {
    const map = new Map<number, OrganizerConsignmentView>();
    for (const entry of board.consignments) map.set(entry.number, entry);
    return map;
  }, [board.consignments]);

  const total = board.coverage.total;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(pages, Math.max(1, page));
  const start = (current - 1) * PAGE_SIZE + 1;
  const end = Math.min(total, start + PAGE_SIZE - 1);
  const cells: number[] = [];
  for (let number = start; number <= end; number += 1) cells.push(number);

  return (
    <div data-testid="sampling-number-grid">
      <div className="sampling-row">
        <p className="text-xs font-bold text-slate-500">Numbers {start}–{end} of {total}</p>
        <div className="flex items-center gap-1.5">
          <button type="button" className="sampling-button" onClick={() => onPage(current - 1)} disabled={current <= 1}
            aria-label="Previous numbers" data-testid="sampling-grid-prev">
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="text-[11px] font-black text-slate-500">{current} / {pages}</span>
          <button type="button" className="sampling-button" onClick={() => onPage(current + 1)} disabled={current >= pages}
            aria-label="More numbers" data-testid="sampling-grid-next">
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="sampling-number-grid mt-2">
        {cells.map((number) => {
          const entry = byNumber.get(number);
          return (
            <button
              key={number}
              type="button"
              className={`sampling-number-cell ${entry ? `has-consignment ${toneOf(entry.visibility)}` : ''} ${selected === number ? 'is-selected' : ''}`}
              onClick={() => onSelect(number)}
              data-testid={`sampling-number-cell-${number}`}
              data-consigned={entry ? 'true' : 'false'}
              data-visibility={entry?.visibility || ''}
              aria-label={`Number ${number}${entry ? `, ${entry.title}, ${VISIBILITY_LABEL[entry.visibility]}` : ', no consignment'}`}
            >
              <strong>{number}</strong>
              {entry ? <span className="sampling-number-cell-title">{entry.title}</span> : <span className="sampling-number-cell-add">+</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// The per-number editor
// ---------------------------------------------------------------------------

const ConsignmentEditor = ({ board, number, onClose, onBoard }: {
  board: ConsignmentBoard;
  number: number;
  onClose: () => void;
  onBoard: (next: ConsignmentBoard) => void;
}) => {
  const existing = board.consignments.find((entry) => entry.number === number) || null;
  const [draft, setDraft] = useState<ConsignmentDraft>(() =>
    existing ? draftFrom(existing) : emptyDraft(board.game.defaultConsignmentVisibility || 'hidden'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = board.locked;

  const patch = (next: Partial<ConsignmentDraft>) => setDraft((current) => ({ ...current, ...next }));

  const save = async () => {
    if (!draft.title.trim()) { setError('Give the consignment a title first.'); return; }
    setBusy(true); setError(null);
    try {
      const result = await sampling.saveConsignment(board.game.id, number, draft);
      onBoard(result.board);
      onClose();
    } catch (failure: any) {
      setError(failure?.message || 'That consignment could not be saved.');
    } finally { setBusy(false); }
  };

  const remove = async () => {
    const confirmed = await appDialog.confirm({
      title: `Remove number ${number}'s consignment?`,
      message: 'The number stays on the board, but it will have no consignment. This is only possible before the game starts.',
      confirmLabel: 'Remove it',
      tone: 'danger',
    });
    if (!confirmed) return;
    setBusy(true); setError(null);
    try {
      const result = await sampling.removeConsignment(board.game.id, number);
      onBoard(result.board);
      onClose();
    } catch (failure: any) {
      setError(failure?.message || 'That consignment could not be removed.');
    } finally { setBusy(false); }
  };

  return (
    <section className="sampling-card sampling-editor" data-testid="sampling-consignment-editor" data-number={number}>
      <div className="sampling-row">
        <div>
          <span className="sampling-kicker bg-emerald-50 text-emerald-800">Number {number}</span>
          <h3 className="mt-1 text-base font-black text-slate-900">
            {existing ? 'Edit this consignment' : 'Give this number a purpose'}
          </h3>
        </div>
        <button type="button" className="sampling-button sampling-button--ghost" onClick={onClose} data-testid="sampling-editor-close">
          Close
        </button>
      </div>

      {locked && (
        <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800">
          {board.lockReason}
        </p>
      )}

      <fieldset className="mt-3 grid gap-2.5" disabled={locked || busy}>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="sampling-label">Title</span>
            <input className="sampling-input" value={draft.title} maxLength={board.limits.maxTitle}
              placeholder="Cash reward" onChange={(event) => patch({ title: event.target.value })}
              data-testid="sampling-consignment-title" />
          </label>
          <label className="block">
            <span className="sampling-label">Category</span>
            <select className="sampling-input" value={draft.category}
              onChange={(event) => patch({ category: event.target.value })}
              data-testid="sampling-consignment-category">
              {board.categories.map((category) => (
                <option key={category.id} value={category.id}>{category.label}</option>
              ))}
            </select>
          </label>
          {draft.category === 'custom' && (
            <label className="block">
              <span className="sampling-label">Custom category name</span>
              <input className="sampling-input" value={draft.categoryLabel || ''} maxLength={board.limits.maxCustomLabel}
                onChange={(event) => patch({ categoryLabel: event.target.value })} />
            </label>
          )}
          <label className="block">
            <span className="sampling-label">Reward value <span className="font-semibold normal-case tracking-normal text-slate-400">(optional)</span></span>
            <input className="sampling-input" value={draft.rewardValue || ''} maxLength={board.limits.maxRewardValue}
              placeholder="GHS 50 · +5 points" onChange={(event) => patch({ rewardValue: event.target.value })}
              data-testid="sampling-consignment-reward" />
          </label>
          <label className="block">
            <span className="sampling-label">Points <span className="font-semibold normal-case tracking-normal text-slate-400">(optional)</span></span>
            <input className="sampling-input" type="number" value={String(draft.rewardPoints ?? 0)}
              onChange={(event) => patch({ rewardPoints: Number(event.target.value) || 0 })} />
          </label>
        </div>

        <label className="block">
          <span className="sampling-label">Description</span>
          <textarea className="sampling-input" rows={2} maxLength={board.limits.maxDescription}
            value={draft.description || ''} onChange={(event) => patch({ description: event.target.value })}
            data-testid="sampling-consignment-description" />
        </label>

        <label className="block">
          <span className="sampling-label">Instructions for the team</span>
          <textarea className="sampling-input" rows={2} maxLength={board.limits.maxInstructions}
            value={draft.instructions || ''} placeholder="Collect from the Pharmacy Week desk before 4pm."
            onChange={(event) => patch({ instructions: event.target.value })} />
        </label>

        <VisibilityPicker
          idPrefix="sampling-consignment"
          value={draft.visibility || 'hidden'}
          audience={draft.revealAudience || 'everyone'}
          onChange={(next) => patch({ visibility: next })}
          onChangeAudience={(next) => patch({ revealAudience: next })}
          disabled={locked}
        />

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="sampling-label">Claim policy</span>
            <select className="sampling-input" value={draft.claimPolicy || 'claim'}
              onChange={(event) => patch({ claimPolicy: event.target.value as ConsignmentDraft['claimPolicy'] })}>
              <option value="claim">A claim is opened when drawn</option>
              <option value="verify">Needs organiser verification</option>
              <option value="none">No claim — information only</option>
            </select>
            <span className="mt-1 block text-[10px] font-semibold text-slate-400">
              The claim opens with the draw itself. Marking it fulfilled is recorded in the claims workspace.
            </span>
          </label>
          <label className="block">
            <span className="sampling-label">Expires <span className="font-semibold normal-case tracking-normal text-slate-400">(optional)</span></span>
            <input className="sampling-input" type="date" value={(draft.expiresAt || '').slice(0, 10)}
              onChange={(event) => patch({ expiresAt: event.target.value })} />
          </label>
        </div>

        <label className="block">
          <span className="sampling-label">Organiser notes <span className="font-semibold normal-case tracking-normal text-slate-400">(never shown to teams)</span></span>
          <textarea className="sampling-input" rows={2} maxLength={board.limits.maxNotes}
            value={draft.organizerNotes || ''} onChange={(event) => patch({ organizerNotes: event.target.value })}
            data-testid="sampling-consignment-notes" />
        </label>

        {error && <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700" data-testid="sampling-editor-error">{error}</p>}

        <div className="flex flex-wrap gap-2">
          <button type="button" className="sampling-button sampling-button--primary" onClick={() => void save()} disabled={busy || locked}
            data-testid="sampling-consignment-save">
            <Check className="h-3.5 w-3.5" /> {busy ? 'Saving…' : existing ? 'Save changes' : 'Assign to this number'}
          </button>
          {existing && (
            <button type="button" className="sampling-button sampling-button--danger" onClick={() => void remove()} disabled={busy || locked}
              data-testid="sampling-consignment-remove">
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </button>
          )}
        </div>
      </fieldset>
    </section>
  );
};

// ---------------------------------------------------------------------------
// Bulk assignment
// ---------------------------------------------------------------------------

interface BulkRow extends ConsignmentDraft { quantity: number; key: string }

const newBulkRow = (index: number, visibility: ConsignmentVisibility): BulkRow => ({
  ...emptyDraft(visibility),
  category: 'bonus_points',
  quantity: 1,
  key: `row-${index}-${Date.now().toString(36)}`,
});

const BulkTab = ({ board, onBoard }: { board: ConsignmentBoard; onBoard: (next: ConsignmentBoard) => void }) => {
  const defaultVisibility = board.game.defaultConsignmentVisibility || 'hidden';
  const [rows, setRows] = useState<BulkRow[]>([newBulkRow(1, defaultVisibility)]);
  const [mode, setMode] = useState<BulkMode>('random');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const locked = board.locked;
  const totalQuantity = rows.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
  const free = Math.max(0, board.coverage.total - board.coverage.assigned);

  const patchRow = (key: string, next: Partial<BulkRow>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...next } : row)));

  const addRow = () => setRows((current) => [...current, newBulkRow(current.length + 1, defaultVisibility)]);
  const removeRow = (key: string) => setRows((current) => (current.length <= 1 ? current : current.filter((row) => row.key !== key)));

  const buildBody = () => ({
    definitions: rows.map((row) => ({
      sourceKey: row.key,
      title: row.title.trim(),
      category: row.category,
      categoryLabel: row.categoryLabel || undefined,
      description: row.description || undefined,
      instructions: row.instructions || undefined,
      rewardValue: row.rewardValue || undefined,
      rewardPoints: row.rewardPoints || 0,
      claimPolicy: row.claimPolicy,
      visibility: row.visibility,
      revealAudience: row.revealAudience,
      quantity: Math.max(1, Math.floor(Number(row.quantity) || 1)),
    })),
    mode,
    replaceExisting,
  });

  const runPreview = async () => {
    const missingTitle = rows.find((row) => !row.title.trim());
    if (missingTitle) { setError('Every consignment needs a title before it can be distributed.'); return; }
    setBusy('preview'); setError(null);
    try {
      const result = await sampling.bulkPreview(board.game.id, buildBody());
      setPreview(result);
    } catch (failure: any) {
      setPreview(null);
      setError(failure?.message || 'The distribution could not be previewed.');
    } finally { setBusy(null); }
  };

  const apply = async () => {
    if (!preview) return;
    const confirmed = await appDialog.confirm({
      title: 'Apply this distribution?',
      message: `${preview.required} consignment${preview.required === 1 ? '' : 's'} will be written onto the numbers shown. You can still edit any number afterwards, until the game starts.`,
      confirmLabel: 'Apply distribution',
    });
    if (!confirmed) return;
    setBusy('apply'); setError(null);
    try {
      const result = await sampling.bulkApply(board.game.id, preview.planToken);
      onBoard(result.board);
      setPreview(null);
    } catch (failure: any) {
      setError(failure?.message || 'The distribution could not be applied.');
    } finally { setBusy(null); }
  };

  return (
    <div className="grid gap-3" data-testid="sampling-bulk-tab">
      <section className="sampling-card">
        <div className="sampling-row">
          <div>
            <p className="text-sm font-black text-slate-900">Prepare the consignments</p>
            <p className="text-[11px] font-semibold text-slate-500">
              Give each one the quantity you need. The totals must fit the numbers on the board.
            </p>
          </div>
          <span className={`sampling-pill ${totalQuantity > (replaceExisting ? board.coverage.total : free) ? 'sampling-pill--ended' : 'sampling-pill--draft'}`}
            data-testid="sampling-bulk-total">
            {totalQuantity} to distribute · {replaceExisting ? board.coverage.total : free} free
          </span>
        </div>

        <div className="mt-3 grid gap-2">
          {rows.map((row, index) => (
            <div key={row.key} className="sampling-bulk-row" data-testid={`sampling-bulk-definition-${index}`}>
              <div className="grid gap-1.5 sm:grid-cols-[1.4fr_1fr_0.6fr_auto] sm:items-end">
                <label className="block">
                  <span className="sampling-label">Consignment</span>
                  <input className="sampling-input" value={row.title} maxLength={board.limits.maxTitle}
                    placeholder={index === 0 ? 'Cash reward' : 'Bonus points'}
                    onChange={(event) => patchRow(row.key, { title: event.target.value })}
                    disabled={locked} />
                </label>
                <label className="block">
                  <span className="sampling-label">Category</span>
                  <select className="sampling-input" value={row.category}
                    onChange={(event) => patchRow(row.key, { category: event.target.value })} disabled={locked}>
                    {board.categories.map((category) => (
                      <option key={category.id} value={category.id}>{category.label}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="sampling-label">Qty</span>
                  <input className="sampling-input" type="number" min={1} max={board.limits.maxQuantity}
                    value={String(row.quantity)} onChange={(event) => patchRow(row.key, { quantity: Number(event.target.value) || 1 })}
                    disabled={locked} />
                </label>
                <button type="button" className="sampling-button sampling-button--ghost" onClick={() => removeRow(row.key)}
                  disabled={locked || rows.length <= 1} aria-label={`Remove consignment ${index + 1}`}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                <label className="block">
                  <span className="sampling-label">Visibility</span>
                  <select className="sampling-input" value={row.visibility}
                    onChange={(event) => patchRow(row.key, { visibility: event.target.value as ConsignmentVisibility })} disabled={locked}>
                    {(Object.keys(VISIBILITY_LABEL) as ConsignmentVisibility[]).map((option) => (
                      <option key={option} value={option}>{VISIBILITY_LABEL[option]}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="sampling-label">Reward value</span>
                  <input className="sampling-input" value={row.rewardValue || ''} maxLength={board.limits.maxRewardValue}
                    onChange={(event) => patchRow(row.key, { rewardValue: event.target.value })} disabled={locked} />
                </label>
              </div>
            </div>
          ))}
          <button type="button" className="sampling-button" onClick={addRow} disabled={locked || rows.length >= board.limits.maxDefinitions}
            data-testid="sampling-bulk-add">
            <Plus className="h-3.5 w-3.5" /> Add another
          </button>
        </div>
      </section>

      <section className="sampling-card">
        <p className="text-sm font-black text-slate-900">How should they land?</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <button type="button" className={`sampling-choice ${mode === 'random' ? 'is-on' : ''}`}
            onClick={() => setMode('random')} aria-pressed={mode === 'random'} disabled={locked}
            data-testid="sampling-bulk-mode-random">
            <Wand2 className="h-4 w-4" />
            <span>
              <strong>Random distribution</strong>
              <span>The server shuffles the free numbers with its secure generator, then fills the quantities.</span>
            </span>
          </button>
          <button type="button" className={`sampling-choice ${mode === 'controlled' ? 'is-on' : ''}`}
            onClick={() => setMode('controlled')} aria-pressed={mode === 'controlled'} disabled={locked}
            data-testid="sampling-bulk-mode-controlled">
            <Layers className="h-4 w-4" />
            <span>
              <strong>Controlled distribution</strong>
              <span>Numbers keep their order: the first consignment takes the lowest numbers.</span>
            </span>
          </button>
        </div>
        <label className="mt-2 flex items-start gap-2 text-[11px] font-semibold text-slate-600">
          <input type="checkbox" checked={replaceExisting} onChange={(event) => setReplaceExisting(event.target.checked)}
            disabled={locked} data-testid="sampling-bulk-replace" />
          Replace consignments already on the target numbers (manually edited numbers are kept).
        </label>

        {error && <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700" data-testid="sampling-bulk-error">{error}</p>}

        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="sampling-button sampling-button--primary" onClick={() => void runPreview()}
            disabled={locked || busy === 'preview'} data-testid="sampling-bulk-preview">
            <Sparkles className="h-3.5 w-3.5" /> {busy === 'preview' ? 'Distributing…' : preview ? 'Preview again' : 'Preview distribution'}
          </button>
          {preview && (
            <button type="button" className="sampling-button sampling-button--gold" onClick={() => void apply()}
              disabled={locked || busy === 'apply'} data-testid="sampling-bulk-apply">
              <Check className="h-3.5 w-3.5" /> {busy === 'apply' ? 'Applying…' : `Apply to ${preview.required} numbers`}
            </button>
          )}
        </div>
      </section>

      {preview && (
        <section className="sampling-card" data-testid="sampling-bulk-result">
          <div className="sampling-row">
            <p className="text-sm font-black text-slate-900">Preview — nothing has been written yet</p>
            <span className="sampling-pill sampling-pill--draft">{preview.mode === 'random' ? 'Random' : 'Controlled'}</span>
          </div>
          <p className="mt-1 text-[11px] font-semibold text-slate-500">
            {preview.required} consignment{preview.required === 1 ? '' : 's'} across {preview.rows.length} number{preview.rows.length === 1 ? '' : 's'}.
            Applying writes exactly this table — the browser does not decide any of it.
          </p>
          <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {preview.rows.map((row) => (
              <div key={row.number} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="sampling-chip">{row.number}</span>
                  <span className="truncate text-xs font-bold text-slate-700">{row.title}</span>
                </span>
                <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-slate-400">{row.categoryLabel}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Participant preview
// ---------------------------------------------------------------------------

const PreviewTab = ({ board }: { board: ConsignmentBoard }) => {
  const [projection, setProjection] = useState<TeamConsignmentProjection | null>(null);
  const [teamName, setTeamName] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      const result = await sampling.participantPreview(board.game.id);
      setProjection(result.projection);
      setTeamName(result.team?.name || '');
    } catch (failure: any) {
      setError(failure?.message || 'The participant preview is not available yet.');
    } finally { setBusy(false); }
  }, [board.game.id]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="sampling-card" data-testid="sampling-participant-preview">
      <div className="sampling-row">
        <div>
          <p className="text-sm font-black text-slate-900">What a team actually receives</p>
          <p className="text-[11px] font-semibold text-slate-500">
            This is the real payload for {teamName || 'the first team'} — built by the same server rule the team
            screen uses. A hidden consignment is not in it at all.
          </p>
        </div>
        <button type="button" className="sampling-button" onClick={() => void load()} disabled={busy} data-testid="sampling-preview-refresh">
          Refresh
        </button>
      </div>

      {error && <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800">{error}</p>}

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div>
          <p className="sampling-label">Revealed — numbers already drawn</p>
          <div className="mt-1 grid gap-1.5" data-testid="sampling-preview-revealed">
            {projection?.revealed.length ? projection.revealed.map((entry: ConsignmentView) => (
              <div key={entry.number} className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-2.5 py-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <span className="sampling-chip sampling-chip--gold">{entry.number}</span>
                    <strong className="truncate text-xs font-black text-slate-800">{entry.title}</strong>
                  </span>
                  <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-emerald-700">{entry.categoryLabel}</span>
                </div>
                {entry.rewardValue && <p className="mt-0.5 text-[11px] font-bold text-emerald-800">{entry.rewardValue}</p>}
                {entry.instructions && <p className="text-[11px] font-semibold text-slate-500">{entry.instructions}</p>}
              </div>
            )) : <p className="text-[11px] font-semibold text-slate-400">Nothing revealed yet — no number has been drawn.</p>}
          </div>
        </div>
        <div>
          <p className="sampling-label">Visible before drawing — public consignments</p>
          <div className="mt-1 grid gap-1.5" data-testid="sampling-preview-upcoming">
            {projection?.upcoming.length ? projection.upcoming.map((entry) => (
              <div key={entry.number} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="sampling-chip">{entry.number}</span>
                  <strong className="truncate text-xs font-bold text-slate-700">{entry.title}</strong>
                </span>
                <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-slate-400">{entry.categoryLabel}</span>
              </div>
            )) : <p className="text-[11px] font-semibold text-slate-400">No public consignments. Hidden ones stay hidden until their number is drawn.</p>}
            {projection?.capped && <p className="text-[10px] font-bold text-amber-700">The list is capped on huge boards; draws still reveal in full.</p>}
          </div>
        </div>
      </div>
    </section>
  );
};

// ---------------------------------------------------------------------------
// The studio
// ---------------------------------------------------------------------------

export const SamplingConsignments = ({ gameId, onBack, onOpenMonitor }: {
  gameId: number;
  onBack: () => void;
  onOpenMonitor: () => void;
}) => {
  const [board, setBoard] = useState<ConsignmentBoard | null>(null);
  const [tab, setTab] = useState<'individual' | 'bulk' | 'preview'>('individual');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [allVisibility, setAllVisibility] = useState<ConsignmentVisibility>('hidden');
  const [allAudience, setAllAudience] = useState<RevealAudience>('everyone');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const flash = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await sampling.consignmentBoard(gameId);
      setBoard(next);
      setAllVisibility(next.game.defaultConsignmentVisibility || 'hidden');
      setError(null);
    } catch (failure: any) {
      setError(failure?.message || 'The consignment board could not be loaded.');
    }
  }, [gameId]);

  useEffect(() => { void load(); }, [load]);

  const applyAll = async () => {
    if (!board) return;
    setBusy('all'); setError(null);
    try {
      const result = await sampling.setVisibility(board.game.id, {
        visibility: allVisibility,
        revealAudience: allAudience,
      });
      setBoard(result.board);
      flash(`Visibility set on ${result.updated} number${result.updated === 1 ? '' : 's'}.`);
    } catch (failure: any) {
      setError(failure?.message || 'That visibility change was refused.');
    } finally { setBusy(null); }
  };

  const saveDefault = async (next: ConsignmentVisibility) => {
    if (!board) return;
    setAllVisibility(next);
    setBusy('default'); setError(null);
    try {
      const bundle = await sampling.settings(board.game.id, { defaultConsignmentVisibility: next });
      setBoard((current) => (current ? { ...current, game: bundle.game } : current));
      flash('Default visibility saved for new consignments.');
    } catch (failure: any) {
      setError(failure?.message || 'The default could not be saved.');
    } finally { setBusy(null); }
  };

  const toggleRequirement = async (required: boolean) => {
    if (!board) return;
    setBusy('require'); setError(null);
    try {
      const bundle = await sampling.settings(board.game.id, { requireConsignments: required });
      setBoard((current) => (current ? { ...current, game: bundle.game } : current));
      await load();
      flash(required
        ? 'Every number must now carry a consignment before the game can go live.'
        : 'Consignments are optional for this game.');
    } catch (failure: any) {
      setError(failure?.message || 'That rule could not be changed.');
    } finally { setBusy(null); }
  };

  const publish = async () => {
    if (!board) return;
    setBusy('publish'); setError(null);
    try {
      await sampling.publish(board.game.id);
      await load();
      flash('Game published. Team links are ready and the board is locked for play.');
    } catch (failure: any) {
      setError(failure?.message || 'This game could not be published yet.');
    } finally { setBusy(null); }
  };

  if (error && !board) {
    return (
      <div className="sampling-card mt-4" data-testid="sampling-consignments-error">
        <p className="text-sm font-black text-slate-900">{error}</p>
        <div className="mt-3 flex gap-2">
          <button type="button" className="sampling-button" onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" /> Back</button>
          <button type="button" className="sampling-button sampling-button--primary" onClick={() => void load()}>Try again</button>
        </div>
      </div>
    );
  }

  if (!board) {
    return (
      <div className="sampling-card mt-4 text-sm font-semibold text-slate-500" data-testid="sampling-consignments-loading">
        Loading the consignment board…
      </div>
    );
  }

  const locked = board.locked;

  return (
    <div data-testid="sampling-consignments" data-game-id={board.game.id} data-locked={locked ? 'true' : 'false'}>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="sampling-button sampling-button--ghost" onClick={onBack} data-testid="sampling-consignments-back">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to the game
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className="sampling-button sampling-button--ghost" onClick={onOpenMonitor}>
            Live control
          </button>
          {board.game.status === 'draft' && (
            <button type="button" className="sampling-button sampling-button--primary" disabled={busy === 'publish'}
              onClick={() => void publish()} data-testid="sampling-publish">
              <Check className="h-3.5 w-3.5" /> {busy === 'publish' ? 'Publishing…' : 'Publish game'}
            </button>
          )}
        </div>
      </div>

      <section className="sampling-hero mt-3 sampling-hero--consignments">
        <span className="sampling-kicker"><Layers className="h-3 w-3" /> Consignments · {board.game.title}</span>
        <h1>Every number has a purpose</h1>
        <p>
          Attach a reward, task, question or penalty to a number — one at a time, or distribute a whole list
          in a single pass. Then choose what each number shows, and to whom.
        </p>
        <div className="mt-4 max-w-xl"><CoverageMeter coverage={board.coverage} /></div>
      </section>

      {toast && <div className="sampling-toast" role="status" data-testid="sampling-consignments-toast">{toast}</div>}

      {locked && (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800"
          data-testid="sampling-consignment-lock">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {board.lockReason}
        </p>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-[1.25fr_0.75fr]">
        <section className="sampling-card">
          <div className="sampling-row">
            <div>
              <p className="text-sm font-black text-slate-900">The rules for this board</p>
              <p className="text-[11px] font-semibold text-slate-500">
                A game can demand a consignment on every number, or leave some bare. Both are valid; the choice is yours.
              </p>
            </div>
          </div>
          <label className="mt-2 flex items-start gap-2 text-[11px] font-semibold text-slate-700">
            <input type="checkbox" checked={Boolean(board.game.requireConsignments)}
              onChange={(event) => void toggleRequirement(event.target.checked)}
              disabled={locked || busy === 'require'} data-testid="sampling-require-consignments" />
            Require a consignment on all {board.coverage.total} numbers before publishing.
          </label>
          <div className="mt-3">
            <span className="sampling-label">Default visibility for new consignments</span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {(['hidden', 'public', 'organizer'] as ConsignmentVisibility[]).map((option) => (
                <button key={option} type="button"
                  className={`sampling-button ${board.game.defaultConsignmentVisibility === option ? 'sampling-button--primary' : ''}`}
                  onClick={() => void saveDefault(option)} disabled={locked || busy === 'default'}
                  data-testid={`sampling-default-visibility-${option}`}>
                  {VISIBILITY_LABEL[option]}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[10px] font-semibold text-slate-400">
              Hidden until drawing is the default: nothing leaks before the number is drawn.
            </p>
          </div>
        </section>

        <section className="sampling-card" data-testid="sampling-visibility-all">
          <p className="text-sm font-black text-slate-900">Set all numbers at once</p>
          <p className="text-[11px] font-semibold text-slate-500">
            Applies to every number that already carries a consignment. Individual settings can override it afterwards.
          </p>
          <div className="mt-2">
            <VisibilityPicker
              idPrefix="sampling-all"
              value={allVisibility}
              audience={allAudience}
              onChange={setAllVisibility}
              onChangeAudience={setAllAudience}
              disabled={locked || busy === 'all'}
            />
          </div>
          <button type="button" className="sampling-button sampling-button--primary mt-2" onClick={() => void applyAll()}
            disabled={locked || busy === 'all' || board.coverage.assigned === 0} data-testid="sampling-visibility-apply-all">
            {busy === 'all' ? 'Applying…' : `Apply to ${board.coverage.assigned} number${board.coverage.assigned === 1 ? '' : 's'}`}
          </button>
        </section>
      </div>

      {error && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700" data-testid="sampling-consignments-notice">{error}</p>}

      <div className="sampling-section-title mt-4"><Layers className="h-3.5 w-3.5" /> Assign</div>
      <div className="sampling-tabbar" role="tablist" aria-label="Consignment assignment">
        {([
          ['individual', 'One at a time', Users],
          ['bulk', 'In bulk', Layers],
          ['preview', 'Participant preview', Eye],
        ] as const).map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id}
            className={`sampling-tab ${tab === id ? 'is-on' : ''}`} onClick={() => setTab(id)}
            data-testid={`sampling-consignment-tab-${id}`}>
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </div>

      <div className="mt-3">
        {tab === 'individual' && (
          <div className="grid gap-3 lg:grid-cols-[1.1fr_0.9fr]">
            <section className="sampling-card">
              <NumberGrid board={board} page={page} onPage={setPage}
                selected={selected} onSelect={(number) => setSelected(number)} />
              <p className="mt-2 text-[10px] font-semibold text-slate-400">
                Select a number to assign, edit or clear its consignment. Numbers without one still draw — they simply have no outcome attached.
              </p>
            </section>
            {selected ? (
              <ConsignmentEditor
                board={board}
                number={selected}
                onClose={() => setSelected(null)}
                onBoard={(next) => { setBoard(next); flash(`Number ${selected} saved.`); }}
              />
            ) : (
              <section className="sampling-card sampling-empty-editor" data-testid="sampling-editor-empty">
                <AlertTriangle className="h-4 w-4 text-slate-300" />
                <p className="text-sm font-black text-slate-700">No number selected</p>
                <p className="mt-1 text-[11px] font-semibold text-slate-500">
                  Pick a number on the board to give it a reward, task or consequence.
                </p>
              </section>
            )}
          </div>
        )}

        {tab === 'bulk' && <BulkTab board={board} onBoard={(next) => { setBoard(next); flash('Distribution applied.'); }} />}
        {tab === 'preview' && <PreviewTab board={board} />}
      </div>
    </div>
  );
};

export default SamplingConsignments;
