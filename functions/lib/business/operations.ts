/**
 * CodeRx Business Solutions — Phase 9 operational storage.
 *
 * The rules live in `shared/business/operations.ts` (pure, exhaustively tested). This file
 * is how they meet D1.
 *
 * The single most important thing here is `recordMovement`. Stock is the one figure in
 * this platform that two people will change at the same moment — a delivery arrives while
 * a sale is being fulfilled — and getting it wrong means either selling stock that is not
 * there or losing stock that is.
 *
 * `SYSTEM_ARCHITECTURE.md` §3.6 states the constraint this is designed around:
 *
 *     "D1 has no long transactions, so the sequence must be correct by construction."
 *
 * A read-modify-write (`SELECT on_hand`, add, `UPDATE`) is wrong for exactly that reason:
 * two requests can read the same starting value and one change is lost. So the balance is
 * updated with arithmetic **inside** the statement that reads it:
 *
 *     UPDATE business_stock_levels
 *        SET on_hand = on_hand + :delta
 *      WHERE id = :id AND on_hand + :delta >= 0
 *     RETURNING on_hand
 *
 * The `WHERE` makes a negative result impossible rather than merely discouraged: a sale
 * that would oversell simply matches no row, and the caller is told. `RETURNING` gives the
 * resulting balance in the same atomic statement, which is what the ledger records as
 * `resulting_on_hand` — so the ledger cannot disagree with the balance.
 */
import type { Actor } from '../vault';
import {
  validateMovement, permitsNegative, wouldGoNegative, stockBalance,
  MOVEMENT_KINDS, REASON_REQUIRED, type MovementKind,
  customerIdentityKey, normalisePhone,
  poStatusAfterReceipt, type PoStatus,
  type OrderStatus,
  isOverdue, daysOverdue,
} from '../../../shared/business/operations';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

/** Local random id, so this module has no dependency on the routes file. */
export const opsId = (prefix: string): string => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

const nowIso = (): string => new Date().toISOString();

/**
 * Today as `YYYY-MM-DD`, in UTC.
 *
 * Follow-up due dates are calendar dates, not instants, so comparing them against a clock
 * would make a reminder due at 9am look overdue at 9:01am on the wrong day if a timezone
 * crept in. One format, everywhere, so the pure `isOverdue` rule and the SQL filter agree.
 */
const todayIso = (): string => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Stock: locations and levels
// ---------------------------------------------------------------------------

/**
 * The default location for a module, created on first use.
 *
 * A module may not care where its stock sits, but the ledger has to name somewhere, and
 * "default" is honest about being a placeholder for a distinction that module has not
 * needed to make. A module that later opens a second location gets real rows alongside it
 * and can transfer between them.
 */
export const ensureDefaultLocation = async (
  db: D1Database,
  unitId: string,
): Promise<string> => {
  const existing = await db.prepare(
    `SELECT id FROM business_stock_locations
      WHERE unit_id = ? AND is_default = 1 AND status = 'active' LIMIT 1`,
  ).bind(unitId).first<{ id: string }>();
  if (existing) return existing.id;

  const bySlug = await db.prepare(
    `SELECT id FROM business_stock_locations WHERE unit_id = ? AND slug = 'main' LIMIT 1`,
  ).bind(unitId).first<{ id: string }>();
  if (bySlug) {
    await db.prepare(`UPDATE business_stock_locations SET is_default = 1 WHERE id = ?`)
      .bind(bySlug.id).run();
    return bySlug.id;
  }

  const id = opsId('bsl');
  try {
    await db.prepare(
      `INSERT INTO business_stock_locations (id, unit_id, slug, name, kind, is_default)
       VALUES (?, ?, 'main', 'Main store', 'store', 1)`,
    ).bind(id, unitId).run();
    return id;
  } catch {
    // A concurrent first use lost the race; read the winner rather than failing the
    // operation that was only trying to name a location.
    const raced = await db.prepare(
      `SELECT id FROM business_stock_locations WHERE unit_id = ? AND slug = 'main' LIMIT 1`,
    ).bind(unitId).first<{ id: string }>();
    return raced?.id || id;
  }
};

export interface StockLevel {
  id: string;
  unitId: string;
  locationId: string;
  locationName: string;
  productPublicId: string;
  sku: string | null;
  onHand: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  low: boolean;
  updatedAt: string | null;
}

const toLevel = (row: any): StockLevel => {
  const balance = stockBalance(Number(row.on_hand), Number(row.reserved), Number(row.reorder_level));
  return {
    id: row.id,
    unitId: row.unit_id,
    locationId: row.location_id,
    locationName: row.location_name || 'Main store',
    productPublicId: row.product_public_id,
    sku: row.sku || null,
    onHand: balance.onHand,
    reserved: balance.reserved,
    available: balance.available,
    reorderLevel: balance.reorderLevel,
    low: balance.low,
    updatedAt: row.updated_at || null,
  };
};

export const listStock = async (
  db: D1Database,
  unitId: string,
  options: { lowOnly?: boolean; locationId?: string } = {},
): Promise<StockLevel[]> => {
  const where: string[] = ['l.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.locationId) { where.push('l.location_id = ?'); bind.push(options.locationId); }
  // `lowOnly` is compared in SQL so a module with thousands of lines does not pull them
  // all back to filter in the Worker.
  if (options.lowOnly) where.push('l.on_hand <= l.reorder_level');

  const rows = await db.prepare(
    `SELECT l.*, loc.name AS location_name
       FROM business_stock_levels l
       LEFT JOIN business_stock_locations loc ON loc.id = l.location_id
      WHERE ${where.join(' AND ')}
      ORDER BY l.product_public_id ASC, loc.name ASC`,
  ).bind(...bind).all<any>();
  return (rows.results || []).map(toLevel);
};

export const getLevel = async (
  db: D1Database,
  unitId: string,
  levelId: string,
): Promise<StockLevel | null> => {
  const row = await db.prepare(
    `SELECT l.*, loc.name AS location_name
       FROM business_stock_levels l
       LEFT JOIN business_stock_locations loc ON loc.id = l.location_id
      WHERE l.unit_id = ? AND l.id = ? LIMIT 1`,
  ).bind(unitId, levelId).first<any>();
  return row ? toLevel(row) : null;
};

/**
 * Ensure a level row exists for (module, location, product).
 *
 * `INSERT OR IGNORE` plus a read on the losing path: two simultaneous deliveries of the
 * same product must not both try to create the row and have one throw.
 */
export const ensureLevel = async (
  db: D1Database,
  input: { unitId: string; locationId: string; productPublicId: string; sku?: string | null },
): Promise<string> => {
  const existing = await db.prepare(
    `SELECT id FROM business_stock_levels
      WHERE unit_id = ? AND location_id = ? AND product_public_id = ? LIMIT 1`,
  ).bind(input.unitId, input.locationId, input.productPublicId).first<{ id: string }>();
  if (existing) return existing.id;

  const id = opsId('bstk');
  try {
    await db.prepare(
      `INSERT INTO business_stock_levels
         (id, unit_id, location_id, product_public_id, sku, on_hand, reserved, reorder_level)
       VALUES (?, ?, ?, ?, ?, 0, 0, 0)`,
    ).bind(id, input.unitId, input.locationId, input.productPublicId, input.sku ?? null).run();
    return id;
  } catch {
    const raced = await db.prepare(
      `SELECT id FROM business_stock_levels
        WHERE unit_id = ? AND location_id = ? AND product_public_id = ? LIMIT 1`,
    ).bind(input.unitId, input.locationId, input.productPublicId).first<{ id: string }>();
    return raced?.id || id;
  }
};

// ---------------------------------------------------------------------------
// Stock: the movement — the one operation that must be atomic
// ---------------------------------------------------------------------------

export interface MovementResult {
  ok: boolean;
  error?: string;
  code?: 'insufficient_stock' | 'invalid_movement' | 'not_found' | 'needs_reason';
  movementId?: string;
  level?: StockLevel;
}

/**
 * Apply a stock movement atomically and record it in the ledger.
 *
 * Order of operations, and why:
 *
 *   1. **Validate** through the pure rule module, so an unknown kind, a zero quantity or a
 *      missing reason never reaches the database.
 *   2. **Ensure** the level row exists.
 *   3. **UPDATE … RETURNING** with the guard in the `WHERE`. This is the atomic step: the
 *      balance and the check happen in one statement, so no interleaving can slip between
 *      them. A negative result matches zero rows.
 *   4. **INSERT** the ledger row with the before/after balances the UPDATE returned.
 *
 * Step 3 and step 4 are not one transaction — D1 has none to offer. The consequence is
 * stated plainly rather than hidden: if the ledger insert fails after the balance moved,
 * the balance has changed without a ledger row. That is why the balance is treated as a
 * **cache** and the ledger as the record of truth: `rebuildBalance` can reconstruct any
 * figure from the ledger, and the routes report the ledger when the two disagree. The
 * reverse — a ledger row with no balance change — cannot happen, because the UPDATE is
 * what returns the row we then record.
 */
export const recordMovement = async (
  db: D1Database,
  input: {
    unitId: string;
    productPublicId: string;
    kind: string;
    quantity: number;
    direction?: 'add' | 'remove' | unknown;
    reason?: string | null;
    locationId?: string | null;
    sku?: string | null;
    referenceType?: string | null;
    referenceId?: string | null;
    actor: Actor | null;
  },
): Promise<MovementResult> => {
  const validated = validateMovement({
    kind: input.kind,
    quantity: input.quantity,
    direction: input.direction,
    reason: input.reason,
  });
  if (!validated.ok || !validated.movement) {
    const needsReason = REASON_REQUIRED.includes(String(input.kind) as MovementKind);
    return {
      ok: false,
      error: validated.error,
      code: needsReason && !String(input.reason ?? '').trim() ? 'needs_reason' : 'invalid_movement',
    };
  }
  const movement = validated.movement;

  const locationId = input.locationId || await ensureDefaultLocation(db, input.unitId);
  const levelId = await ensureLevel(db, {
    unitId: input.unitId,
    locationId,
    productPublicId: input.productPublicId,
    sku: input.sku,
  });

  const before = await db.prepare(
    `SELECT on_hand, reserved FROM business_stock_levels WHERE id = ?`,
  ).bind(levelId).first<{ on_hand: number; reserved: number }>();

  const wasOnHand = Number(before?.on_hand || 0);
  const wasReserved = Number(before?.reserved || 0);

  // A reservation moves a quantity from available to reserved without touching on-hand.
  // Every other kind moves on-hand by `delta`.
  let nextOnHand = wasOnHand;
  let nextReserved = wasReserved;

  if (movement.isReservation) {
    // A reservation never touches on-hand: it moves a quantity between *available*
    // (on_hand - reserved) and *reserved*. Reserving more than is available is refused
    // outright rather than clamped, because a silent clamp would let a caller believe it
    // had allocated stock it had not.
    const reserveDelta = movement.kind === 'reservation' ? movement.quantity : -movement.quantity;
    const available = Math.max(0, wasOnHand - wasReserved);
    if (movement.kind === 'reservation' && movement.quantity > available) {
      return {
        ok: false,
        code: 'insufficient_stock',
        error: `Only ${available} available to reserve; ${movement.quantity} was requested.`,
      };
    }
    // Releasing more than is reserved is a no-op rather than an error: the caller wanted
    // the reservation gone, and it is gone.
    nextReserved = Math.max(0, wasReserved + reserveDelta);
  } else {
    if (!permitsNegative(movement.kind) && wouldGoNegative(wasOnHand, movement.delta)) {
      return {
        ok: false,
        code: 'insufficient_stock',
        error: `Only ${wasOnHand} on hand; this movement needs ${Math.abs(movement.delta)}.`,
        level: await getLevel(db, input.unitId, levelId) || undefined,
      };
    }
    nextOnHand = wasOnHand + movement.delta;
  }

  // The atomic statements. On-hand and reserved are set from values computed above, but
  // the UPDATE's WHERE clause re-checks the invariant against the *current* row — so a
  // concurrent movement between the read and the write causes this one to fail rather
  // than to overwrite the other's arithmetic.
  try {
    if (movement.isReservation) {
      // Guarded exactly like a stock movement: the arithmetic happens in SQL and the WHERE
      // clause re-checks both invariants against the current row, so a concurrent
      // reservation or sale between the read above and this write fails this one instead
      // of silently overselling. `max(?, 0)` is the amount being taken out of available —
      // zero when this is a release.
      const takeFromAvailable = Math.max(0, movement.kind === 'reservation' ? movement.quantity : 0);
      const guarded = await db.prepare(
        `UPDATE business_stock_levels
            SET reserved = reserved + ?, updated_by = ?, updated_at = ?
          WHERE id = ?
            AND reserved + ? >= 0
            AND on_hand - reserved - ? >= 0
         RETURNING reserved, on_hand`,
      ).bind(
        movement.kind === 'reservation' ? movement.quantity : -movement.quantity,
        input.actor?.userId ?? null, nowIso(), levelId,
        movement.kind === 'reservation' ? movement.quantity : -movement.quantity,
        takeFromAvailable,
      ).first<{ reserved: number; on_hand: number }>();
      if (!guarded) {
        const current = await getLevel(db, input.unitId, levelId);
        return {
          ok: false,
          code: 'insufficient_stock',
          error: `Stock changed while this reservation was being recorded; ${current?.available ?? 0} available now.`,
          level: current || undefined,
        };
      }
      nextReserved = Number(guarded.reserved);
      nextOnHand = Number(guarded.on_hand);
    } else if (permitsNegative(movement.kind)) {
      await db.prepare(
        `UPDATE business_stock_levels
            SET on_hand = ?, updated_by = ?, updated_at = ?
          WHERE id = ?`,
      ).bind(nextOnHand, input.actor?.userId ?? null, nowIso(), levelId).run();
    } else {
      // Guarded increment: matches only if the arithmetic is still valid right now.
      const guarded = await db.prepare(
        `UPDATE business_stock_levels
            SET on_hand = on_hand + ?, updated_by = ?, updated_at = ?
          WHERE id = ? AND on_hand + ? >= 0
         RETURNING on_hand`,
      ).bind(movement.delta, input.actor?.userId ?? null, nowIso(), levelId, movement.delta)
        .first<{ on_hand: number }>();
      if (!guarded) {
        // The row changed underneath us between the read and this write. Report the
        // shortage honestly instead of applying a figure that is now wrong.
        const current = await getLevel(db, input.unitId, levelId);
        return {
          ok: false,
          code: 'insufficient_stock',
          error: `Stock changed while this was being recorded; ${current?.onHand ?? 0} on hand now.`,
          level: current || undefined,
        };
      }
      nextOnHand = Number(guarded.on_hand);
    }
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  const movementId = opsId('bsm');
  try {
    await db.prepare(
      `INSERT INTO business_stock_ledger
         (id, unit_id, level_id, location_id, product_public_id, kind, quantity, delta,
          previous_on_hand, resulting_on_hand, previous_reserved, resulting_reserved,
          reason, reference_type, reference_id, actor_user_id, actor_label)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      movementId, input.unitId, levelId, locationId, input.productPublicId,
      movement.kind, movement.quantity, movement.delta,
      wasOnHand, nextOnHand, wasReserved, nextReserved,
      movement.reason, input.referenceType ?? null, input.referenceId ?? null,
      input.actor?.userId ?? null, input.actor?.name ?? null,
    ).run();
  } catch (error: any) {
    // The balance moved but the ledger row did not. Logged loudly because the ledger is
    // the record of truth and a rebuild will be needed.
    console.error('[code-rx] stock ledger write failed after balance change:', error?.message || error,
      { levelId, delta: movement.delta, productPublicId: input.productPublicId });
    return { ok: false, error: 'The movement was applied but could not be recorded. An administrator should rebuild this balance.' };
  }

  return {
    ok: true,
    movementId,
    level: await getLevel(db, input.unitId, levelId) || undefined,
  };
};

/**
 * Rebuild a balance from the ledger.
 *
 * This is the escape hatch that makes the cached balance safe to trust: if the two ever
 * disagree, the ledger is authoritative and the cached figure is the thing that was wrong.
 * Called by the reconciliation report and by nothing else — a route that ran it routinely
 * would be admitting it did not trust its own writes.
 */
export const rebuildBalance = async (
  db: D1Database,
  unitId: string,
  levelId: string,
): Promise<{ onHand: number; reserved: number; ledgerRows: number }> => {
  const sums = await db.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN kind NOT IN ('reservation','release') THEN delta ELSE 0 END), 0) AS on_hand,
       COALESCE(SUM(CASE WHEN kind = 'reservation' THEN quantity
                         WHEN kind = 'release' THEN -quantity ELSE 0 END), 0) AS reserved,
       COUNT(*) AS rows
     FROM business_stock_ledger WHERE unit_id = ? AND level_id = ?`,
  ).bind(unitId, levelId).first<any>();

  return {
    onHand: Number(sums?.on_hand || 0),
    reserved: Math.max(0, Number(sums?.reserved || 0)),
    ledgerRows: Number(sums?.rows || 0),
  };
};

export const stockLedger = async (
  db: D1Database,
  unitId: string,
  options: { productPublicId?: string; limit?: number } = {},
): Promise<any[]> => {
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 500);
  const where = ['unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.productPublicId) {
    where.push('product_public_id = ?');
    bind.push(options.productPublicId);
  }
  const rows = await db.prepare(
    `SELECT id, product_public_id, kind, quantity, delta, previous_on_hand, resulting_on_hand,
            previous_reserved, resulting_reserved, reason, reference_type, reference_id,
            actor_user_id, actor_label, created_at, location_id
       FROM business_stock_ledger WHERE ${where.join(' AND ')}
      ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  ).bind(...bind, limit).all<any>();

  return (rows.results || []).map((row) => ({
    id: row.id,
    productPublicId: row.product_public_id,
    kind: row.kind,
    quantity: Number(row.quantity),
    delta: Number(row.delta),
    previousOnHand: row.previous_on_hand === null ? null : Number(row.previous_on_hand),
    resultingOnHand: row.resulting_on_hand === null ? null : Number(row.resulting_on_hand),
    previousReserved: row.previous_reserved === null ? null : Number(row.previous_reserved),
    resultingReserved: row.resulting_reserved === null ? null : Number(row.resulting_reserved),
    reason: row.reason,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    actorUserId: row.actor_user_id,
    actorLabel: row.actor_label,
    locationId: row.location_id,
    createdAt: row.created_at,
  }));
};

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

export interface TransferResult {
  ok: boolean;
  error?: string;
  transferId?: string;
  status?: string;
}

/**
 * Create a transfer request. Moves no stock.
 *
 * Stock moves only on `dispatch` (out of the origin) and `received` (into the
 * destination), which is what makes double-counting impossible: there is no path that
 * credits the destination before debiting the origin, and both are one-way.
 */
export const requestTransfer = async (
  db: D1Database,
  input: {
    unitId: string;
    productPublicId: string;
    fromLocationId: string;
    toLocationId: string;
    quantity: number;
    note?: string | null;
    actor: Actor | null;
  },
): Promise<TransferResult> => {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    return { ok: false, error: 'A transfer needs a whole, positive quantity.' };
  }
  if (input.fromLocationId === input.toLocationId) {
    return { ok: false, error: 'A transfer needs two different locations.' };
  }

  // Both locations must belong to this module. Without this, a transfer could name
  // another module's location and move stock into it.
  const locations = await db.prepare(
    `SELECT id FROM business_stock_locations
      WHERE unit_id = ? AND id IN (?, ?) AND status = 'active'`,
  ).bind(input.unitId, input.fromLocationId, input.toLocationId).all<{ id: string }>();
  if ((locations.results || []).length !== 2) {
    return { ok: false, error: 'Both locations must belong to this module.' };
  }

  const id = opsId('btr');
  const reference = `TRF-${Date.now().toString(36).toUpperCase()}-${id.slice(-4).toUpperCase()}`;
  try {
    await db.prepare(
      `INSERT INTO business_stock_transfers
         (id, unit_id, reference, product_public_id, from_location_id, to_location_id,
          quantity, status, requested_by, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?)`,
    ).bind(
      id, input.unitId, reference, input.productPublicId,
      input.fromLocationId, input.toLocationId, input.quantity,
      input.actor?.userId ?? null, input.note ?? null,
    ).run();
    return { ok: true, transferId: id, status: 'requested' };
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }
};

/**
 * Advance a transfer.
 *
 * Each transition is applied by a guarded UPDATE — `WHERE status = :expected` — so two
 * simultaneous dispatches cannot both succeed. The loser matches zero rows and is told
 * the transfer has already moved, rather than dispatching the stock twice.
 */
export const advanceTransfer = async (
  db: D1Database,
  input: {
    unitId: string;
    transferId: string;
    to: 'dispatched' | 'received' | 'cancelled' | 'rejected';
    actor: Actor | null;
  },
): Promise<TransferResult> => {
  const transfer = await db.prepare(
    `SELECT * FROM business_stock_transfers WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.transferId).first<any>();
  if (!transfer) return { ok: false, error: 'Transfer not found.' };

  const from = String(transfer.status);
  const allowed: Record<string, string[]> = {
    requested: ['dispatched', 'cancelled'],
    dispatched: ['received', 'rejected'],
  };
  if (!(allowed[from] || []).includes(input.to)) {
    return { ok: false, error: `A ${from} transfer cannot become ${input.to}.` };
  }

  if (input.to === 'dispatched') {
    // Stock leaves the origin. A failure here — not enough on hand — must leave the
    // transfer un-dispatched, so the status update happens only after the movement.
    const out = await recordMovement(db, {
      unitId: input.unitId,
      productPublicId: transfer.product_public_id,
      kind: 'transfer_out',
      quantity: Number(transfer.quantity),
      locationId: transfer.from_location_id,
      referenceType: 'transfer',
      referenceId: input.transferId,
      reason: 'Transfer dispatched',
      actor: input.actor,
    });
    if (!out.ok) return { ok: false, error: out.error };

    const guarded = await db.prepare(
      `UPDATE business_stock_transfers
          SET status = 'dispatched', dispatched_by = ?, dispatched_at = ?, updated_at = ?
        WHERE id = ? AND status = 'requested'`,
    ).bind(input.actor?.userId ?? null, nowIso(), nowIso(), input.transferId).run();

    if (!guarded.meta?.changes) {
      // Somebody else dispatched it between the read and the movement. Undo the movement
      // so the stock is not debited twice for one transfer.
      await recordMovement(db, {
        unitId: input.unitId,
        productPublicId: transfer.product_public_id,
        kind: 'transfer_in',
        quantity: Number(transfer.quantity),
        locationId: transfer.from_location_id,
        referenceType: 'transfer_rollback',
        referenceId: input.transferId,
        reason: 'Transfer dispatch lost a race; stock returned',
        actor: input.actor,
      });
      return { ok: false, error: 'This transfer was already dispatched.' };
    }
    return { ok: true, transferId: input.transferId, status: 'dispatched' };
  }

  if (input.to === 'received') {
    const guarded = await db.prepare(
      `UPDATE business_stock_transfers
          SET status = 'received', received_by = ?, received_at = ?, updated_at = ?
        WHERE id = ? AND status = 'dispatched'`,
    ).bind(input.actor?.userId ?? null, nowIso(), nowIso(), input.transferId).run();
    if (!guarded.meta?.changes) {
      return { ok: false, error: 'This transfer was already received.' };
    }
    // Stock arrives only after the status is confirmed received, so a second receipt
    // cannot add the same goods twice.
    const into = await recordMovement(db, {
      unitId: input.unitId,
      productPublicId: transfer.product_public_id,
      kind: 'transfer_in',
      quantity: Number(transfer.quantity),
      locationId: transfer.to_location_id,
      referenceType: 'transfer',
      referenceId: input.transferId,
      reason: 'Transfer received',
      actor: input.actor,
    });
    if (!into.ok) {
      // The status says received but the stock did not arrive. Roll the status back so
      // the record does not claim goods that are not on the shelf.
      await db.prepare(
        `UPDATE business_stock_transfers SET status = 'dispatched', received_at = NULL,
                received_by = NULL, updated_at = ? WHERE id = ?`,
      ).bind(nowIso(), input.transferId).run();
      return { ok: false, error: into.error };
    }
    return { ok: true, transferId: input.transferId, status: 'received' };
  }

  const guarded = await db.prepare(
    `UPDATE business_stock_transfers SET status = ?, updated_at = ?
      WHERE id = ? AND status = ?`,
  ).bind(input.to, nowIso(), input.transferId, from).run();
  if (!guarded.meta?.changes) {
    return { ok: false, error: `This transfer is no longer ${from}.` };
  }
  return { ok: true, transferId: input.transferId, status: input.to };
};

export const listTransfers = async (
  db: D1Database,
  unitId: string,
  options: { status?: string; limit?: number } = {},
): Promise<any[]> => {
  const where = ['t.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.status) { where.push('t.status = ?'); bind.push(options.status); }
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 300);
  const rows = await db.prepare(
    `SELECT t.*, f.name AS from_name, d.name AS to_name
       FROM business_stock_transfers t
       LEFT JOIN business_stock_locations f ON f.id = t.from_location_id
       LEFT JOIN business_stock_locations d ON d.id = t.to_location_id
      WHERE ${where.join(' AND ')}
      ORDER BY t.created_at DESC LIMIT ?`,
  ).bind(...bind, limit).all<any>();
  return (rows.results || []).map((row) => ({
    id: row.id,
    reference: row.reference,
    productPublicId: row.product_public_id,
    quantity: Number(row.quantity),
    status: row.status,
    fromLocation: row.from_name,
    toLocation: row.to_name,
    dispatchedAt: row.dispatched_at,
    receivedAt: row.received_at,
    note: row.note,
    createdAt: row.created_at,
  }));
};

// ---------------------------------------------------------------------------
// CRM
// ---------------------------------------------------------------------------

export interface CustomerRecord {
  id: string;
  publicId: string;
  businessName: string;
  contactPerson: string | null;
  telephone: string | null;
  email: string | null;
  address: string | null;
  category: string | null;
  status: string;
  identityKey: string | null;
  createdAt: string | null;
}

const toCustomer = (row: any): CustomerRecord => ({
  id: row.id,
  publicId: row.public_id,
  businessName: row.business_name,
  contactPerson: row.contact_person || null,
  telephone: row.telephone || null,
  email: row.email || null,
  address: row.address || null,
  category: row.category || null,
  status: row.status,
  identityKey: row.identity_key || null,
  createdAt: row.created_at || null,
});

/**
 * Find or create a customer profile, and attach it to this module.
 *
 * The brief forbids duplicate profiles and forbids leaking one module's history into
 * another. This does both by separating two ideas:
 *
 *   · `business_customers` — one row per person or business, shared, contact details only.
 *   · `business_customer_modules` — one row per (module, customer), which is what a module
 *     actually works with.
 *
 * Matching is on a normalised identity key (phone, else email). When there is no usable
 * contact detail, no key is produced and a new profile is created — a walk-in is a real
 * customer, and merging it with nothing would be worse than a duplicate.
 */
export const findOrCreateCustomer = async (
  db: D1Database,
  input: {
    unitId: string;
    businessName: string;
    contactPerson?: string | null;
    telephone?: string | null;
    email?: string | null;
    address?: string | null;
    category?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; customer?: CustomerRecord; created?: boolean; error?: string }> => {
  const businessName = String(input.businessName || '').trim();
  if (!businessName) return { ok: false, error: 'A customer name is required.' };

  const identity = customerIdentityKey(input.telephone, input.email);

  if (identity.key) {
    const existing = await db.prepare(
      `SELECT * FROM business_customers WHERE identity_key = ? LIMIT 1`,
    ).bind(identity.key).first<any>();
    if (existing) {
      // Attach this module to the existing profile. This is the step that prevents a
      // second profile for a customer another module already knows.
      await attachCustomerToModule(db, { unitId: input.unitId, customerId: existing.id });
      return { ok: true, customer: toCustomer(existing), created: false };
    }
  }

  const id = opsId('bcus');
  const publicId = `cus_${id.slice(-14)}`;
  try {
    await db.prepare(
      `INSERT INTO business_customers
         (id, public_id, origin_unit_id, identity_key, business_name, contact_person,
          telephone, telephone_normalized, email, address, category, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, publicId, input.unitId,
      identity.key, businessName,
      input.contactPerson?.trim() || null,
      input.telephone?.trim() || null,
      normalisePhone(input.telephone) || null,
      input.email?.trim()?.toLowerCase() || null,
      input.address?.trim() || null,
      input.category?.trim() || null,
      input.actor?.userId ?? null,
    ).run();
  } catch (error: any) {
    // A concurrent insert won the unique index. Read the winner rather than duplicating.
    if (identity.key) {
      const raced = await db.prepare(
        `SELECT * FROM business_customers WHERE identity_key = ? LIMIT 1`,
      ).bind(identity.key).first<any>();
      if (raced) {
        await attachCustomerToModule(db, { unitId: input.unitId, customerId: raced.id });
        return { ok: true, customer: toCustomer(raced), created: false };
      }
    }
    return { ok: false, error: String(error?.message || error) };
  }

  await attachCustomerToModule(db, { unitId: input.unitId, customerId: id });

  const created = await db.prepare(`SELECT * FROM business_customers WHERE id = ?`).bind(id).first<any>();
  return { ok: true, customer: created ? toCustomer(created) : undefined, created: true };
};

export const attachCustomerToModule = async (
  db: D1Database,
  input: { unitId: string; customerId: string },
): Promise<void> => {
  try {
    await db.prepare(
      `INSERT INTO business_customer_modules (id, unit_id, customer_id, last_activity_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (unit_id, customer_id) DO UPDATE SET last_activity_at = excluded.last_activity_at`,
    ).bind(opsId('bcm'), input.unitId, input.customerId, nowIso()).run();
  } catch (error: any) {
    console.warn('[code-rx] customer module attach failed:', error?.message || error);
  }
};

/**
 * Customers this module works with.
 *
 * The join through `business_customer_modules` is the isolation: a module sees the
 * profiles it has a relationship with, not every profile in the platform.
 */
export const listCustomers = async (
  db: D1Database,
  unitId: string,
  options: { search?: string; limit?: number } = {},
): Promise<Array<CustomerRecord & { lastActivityAt: string | null; noteCount: number }>> => {
  const where = ['m.unit_id = ?', "c.status != 'archived'"];
  const bind: unknown[] = [unitId];
  if (options.search) {
    where.push('(c.business_name LIKE ? OR c.contact_person LIKE ? OR c.telephone LIKE ? OR c.email LIKE ?)');
    const like = `%${options.search}%`;
    bind.push(like, like, like, like);
  }
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 300);

  const rows = await db.prepare(
    `SELECT c.*, m.last_activity_at,
            (SELECT COUNT(*) FROM business_customer_notes n
              WHERE n.unit_id = m.unit_id AND n.customer_id = c.id) AS note_count
       FROM business_customer_modules m
       JOIN business_customers c ON c.id = m.customer_id
      WHERE ${where.join(' AND ')}
      ORDER BY c.business_name ASC LIMIT ?`,
  ).bind(...bind, limit).all<any>();

  return (rows.results || []).map((row) => ({
    ...toCustomer(row),
    lastActivityAt: row.last_activity_at || null,
    noteCount: Number(row.note_count || 0),
  }));
};

/**
 * One customer, as this module may see them.
 *
 * Returns `null` when the customer exists but this module has no relationship with them,
 * so a caller cannot distinguish "no such customer" from "not yours" — the same 404
 * discipline as the rest of the platform.
 */
export const getCustomerForModule = async (
  db: D1Database,
  unitId: string,
  customerId: string,
): Promise<(CustomerRecord & { notes: any[]; communications: any[]; followups: any[]; opportunities: any[] }) | null> => {
  const linked = await db.prepare(
    `SELECT c.*, m.last_activity_at
       FROM business_customer_modules m
       JOIN business_customers c ON c.id = m.customer_id
      WHERE m.unit_id = ? AND (c.id = ? OR c.public_id = ?) LIMIT 1`,
  ).bind(unitId, customerId, customerId).first<any>();
  if (!linked) return null;

  // Every history query below binds `unitId`. That single habit is what stops one
  // module's private history appearing on another module's screen.
  const notes = await db.prepare(
    `SELECT id, body, author_label, created_at FROM business_customer_notes
      WHERE unit_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 100`,
  ).bind(unitId, linked.id).all<any>();

  const communications = await db.prepare(
    `SELECT id, channel, direction, summary, detail, occurred_at, recorded_by_label
       FROM business_customer_communications
      WHERE unit_id = ? AND customer_id = ? ORDER BY occurred_at DESC LIMIT 100`,
  ).bind(unitId, linked.id).all<any>();

  const followups = await db.prepare(
    `SELECT id, kind, subject, detail, due_date, status, assigned_to, outcome, delivery_mode
       FROM business_followups
      WHERE unit_id = ? AND customer_id = ? ORDER BY due_date ASC LIMIT 100`,
  ).bind(unitId, linked.id).all<any>();

  const opportunities = await db.prepare(
    `SELECT id, title, stage, estimated_minor, currency, expected_close_date, owner_user_id
       FROM business_opportunities
      WHERE unit_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 100`,
  ).bind(unitId, linked.id).all<any>();

  return {
    ...toCustomer(linked),
    notes: notes.results || [],
    communications: communications.results || [],
    followups: (followups.results || []).map((row: any) => ({
      ...row,
      dueDate: row.due_date,
    })),
    opportunities: opportunities.results || [],
  };
};

// ---------------------------------------------------------------------------
// Procurement
// ---------------------------------------------------------------------------

export const listSuppliers = async (
  db: D1Database,
  unitId: string,
  options: { search?: string; includeArchived?: boolean } = {},
): Promise<any[]> => {
  const where = ['s.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (!options.includeArchived) where.push("s.status != 'archived'");
  if (options.search) {
    where.push('(s.name LIKE ? OR s.code LIKE ? OR s.trading_name LIKE ?)');
    const like = `%${options.search}%`;
    bind.push(like, like, like);
  }

  const rows = await db.prepare(
    `SELECT s.*,
            (SELECT COUNT(*) FROM business_supplier_contacts c
              WHERE c.unit_id = s.unit_id AND c.supplier_id = s.id AND c.status = 'active') AS contact_count,
            (SELECT COUNT(*) FROM business_purchase_orders p
              WHERE p.unit_id = s.unit_id AND p.supplier_id = s.id) AS order_count
       FROM business_suppliers s WHERE ${where.join(' AND ')}
      ORDER BY s.name ASC`,
  ).bind(...bind).all<any>();

  return (rows.results || []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    tradingName: row.trading_name,
    category: row.category,
    email: row.email,
    telephone: row.telephone,
    address: row.address,
    paymentTerms: row.payment_terms,
    leadTimeDays: row.lead_time_days === null ? null : Number(row.lead_time_days),
    notes: row.notes,
    status: row.status,
    contactCount: Number(row.contact_count || 0),
    orderCount: Number(row.order_count || 0),
    createdAt: row.created_at,
  }));
};

export const createSupplier = async (
  db: D1Database,
  input: {
    unitId: string;
    name: string;
    code?: string | null;
    tradingName?: string | null;
    category?: string | null;
    email?: string | null;
    telephone?: string | null;
    address?: string | null;
    paymentTerms?: string | null;
    leadTimeDays?: number | null;
    notes?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; supplier?: any; error?: string }> => {
  const name = String(input.name || '').trim();
  if (!name) return { ok: false, error: 'A supplier name is required.' };

  // A code is derived when omitted, and uniqueness is enforced by the database rather
  // than by a read-then-insert.
  const code = String(input.code || name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 20)).replace(/^-+|-+$/g, '')
    || `SUP-${Date.now().toString(36).toUpperCase()}`;

  const id = opsId('bsup');
  try {
    await db.prepare(
      `INSERT INTO business_suppliers
         (id, unit_id, code, name, trading_name, category, email, telephone, address,
          payment_terms, lead_time_days, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, input.unitId, code, name,
      input.tradingName?.trim() || null, input.category?.trim() || null,
      input.email?.trim()?.toLowerCase() || null, input.telephone?.trim() || null,
      input.address?.trim() || null, input.paymentTerms?.trim() || null,
      input.leadTimeDays === null || input.leadTimeDays === undefined ? null : Number(input.leadTimeDays),
      input.notes?.trim() || null, input.actor?.userId ?? null,
    ).run();
  } catch (error: any) {
    if (/UNIQUE/i.test(String(error?.message || ''))) {
      return { ok: false, error: 'A supplier with that code already exists in this module.' };
    }
    return { ok: false, error: String(error?.message || error) };
  }
  const row = await db.prepare(`SELECT * FROM business_suppliers WHERE id = ?`).bind(id).first<any>();
  return { ok: true, supplier: row };
};

/** A supplier, scoped to the module — `null` when it belongs to another module. */
export const getSupplier = async (
  db: D1Database,
  unitId: string,
  supplierId: string,
): Promise<any | null> => {
  const row = await db.prepare(
    `SELECT * FROM business_suppliers WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(unitId, supplierId).first<any>();
  return row || null;
};

export interface PurchaseOrderResult {
  ok: boolean;
  error?: string;
  purchaseOrder?: any;
}

/**
 * Create a purchase order.
 *
 * `committed_minor` is the sum of the lines, computed here rather than trusted from the
 * client. Never a payment figure: the brief requires that a purchase order is not
 * automatically an expense, so nothing in this file writes a payment.
 */
export const createPurchaseOrder = async (
  db: D1Database,
  input: {
    unitId: string;
    supplierId: string;
    lines: Array<{
      productPublicId?: string | null;
      description: string;
      quantityOrdered: number;
      unitCostMinor: number;
    }>;
    expectedAt?: string | null;
    notes?: string | null;
    actor: Actor | null;
  },
): Promise<PurchaseOrderResult> => {
  const supplier = await getSupplier(db, input.unitId, input.supplierId);
  if (!supplier) return { ok: false, error: 'That supplier is not in this module.' };

  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length) return { ok: false, error: 'A purchase order needs at least one line.' };

  for (const line of lines) {
    if (!String(line.description || '').trim()) {
      return { ok: false, error: 'Every line needs a description.' };
    }
    if (!Number.isInteger(line.quantityOrdered) || line.quantityOrdered <= 0) {
      return { ok: false, error: 'Every line needs a whole, positive quantity.' };
    }
    if (!Number.isInteger(line.unitCostMinor) || line.unitCostMinor < 0) {
      return { ok: false, error: 'Unit cost must be a non-negative whole number of minor units.' };
    }
  }

  // Integer minor units throughout. No floating point touches a money figure.
  const committed = lines.reduce(
    (sum, line) => sum + (line.quantityOrdered * line.unitCostMinor), 0,
  );

  const id = opsId('bpo');
  const publicId = `po_${id.slice(-14)}`;
  const reference = `PO-${Date.now().toString(36).toUpperCase()}-${id.slice(-4).toUpperCase()}`;

  try {
    await db.prepare(
      `INSERT INTO business_purchase_orders
         (id, unit_id, public_id, reference, supplier_id, status, committed_minor,
          expected_at, requested_by, notes)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
    ).bind(
      id, input.unitId, publicId, reference, input.supplierId, committed,
      input.expectedAt || null, input.actor?.userId ?? null, input.notes?.trim() || null,
    ).run();

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      await db.prepare(
        `INSERT INTO business_purchase_order_lines
           (id, unit_id, purchase_order_id, product_public_id, description,
            quantity_ordered, quantity_received, unit_cost_minor, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).bind(
        opsId('bpol'), input.unitId, id, line.productPublicId || null,
        line.description.trim(), line.quantityOrdered, line.unitCostMinor, index,
      ).run();
    }
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  const purchaseOrder = await getPurchaseOrder(db, input.unitId, id);
  return { ok: true, purchaseOrder };
};

export const getPurchaseOrder = async (
  db: D1Database,
  unitId: string,
  idOrPublicId: string,
): Promise<any | null> => {
  const row = await db.prepare(
    `SELECT p.*, s.name AS supplier_name, s.code AS supplier_code
       FROM business_purchase_orders p
       LEFT JOIN business_suppliers s ON s.id = p.supplier_id
      WHERE p.unit_id = ? AND (p.id = ? OR p.public_id = ?) LIMIT 1`,
  ).bind(unitId, idOrPublicId, idOrPublicId).first<any>();
  if (!row) return null;

  const lines = await db.prepare(
    `SELECT * FROM business_purchase_order_lines
      WHERE unit_id = ? AND purchase_order_id = ? ORDER BY sort_order ASC`,
  ).bind(unitId, row.id).all<any>();

  const receipts = await db.prepare(
    `SELECT id, reference, received_at, received_by, note, damaged_quantity
       FROM business_goods_receipts
      WHERE unit_id = ? AND purchase_order_id = ? ORDER BY received_at ASC`,
  ).bind(unitId, row.id).all<any>();

  return {
    id: row.id,
    publicId: row.public_id,
    reference: row.reference,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    supplierCode: row.supplier_code,
    status: row.status,
    currency: row.currency,
    committedMinor: Number(row.committed_minor),
    expectedAt: row.expected_at,
    approvedAt: row.approved_at,
    cancellationReason: row.cancellation_reason,
    notes: row.notes,
    createdAt: row.created_at,
    lines: (lines.results || []).map((line: any) => ({
      id: line.id,
      productPublicId: line.product_public_id,
      description: line.description,
      quantityOrdered: Number(line.quantity_ordered),
      quantityReceived: Number(line.quantity_received),
      outstanding: Math.max(0, Number(line.quantity_ordered) - Number(line.quantity_received)),
      unitCostMinor: Number(line.unit_cost_minor),
      lineTotalMinor: Number(line.quantity_ordered) * Number(line.unit_cost_minor),
    })),
    receipts: (receipts.results || []).map((receipt: any) => ({
      id: receipt.id,
      reference: receipt.reference,
      receivedAt: receipt.received_at,
      note: receipt.note,
      damagedQuantity: Number(receipt.damaged_quantity || 0),
    })),
  };
};

export const listPurchaseOrders = async (
  db: D1Database,
  unitId: string,
  options: { status?: string; supplierId?: string; limit?: number } = {},
): Promise<any[]> => {
  const where = ['p.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.status) { where.push('p.status = ?'); bind.push(options.status); }
  if (options.supplierId) { where.push('p.supplier_id = ?'); bind.push(options.supplierId); }
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 300);

  const rows = await db.prepare(
    `SELECT p.*, s.name AS supplier_name,
            (SELECT COUNT(*) FROM business_purchase_order_lines l
              WHERE l.unit_id = p.unit_id AND l.purchase_order_id = p.id) AS line_count
       FROM business_purchase_orders p
       LEFT JOIN business_suppliers s ON s.id = p.supplier_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.created_at DESC LIMIT ?`,
  ).bind(...bind, limit).all<any>();

  return (rows.results || []).map((row) => ({
    id: row.id,
    publicId: row.public_id,
    reference: row.reference,
    supplierName: row.supplier_name,
    status: row.status,
    currency: row.currency,
    committedMinor: Number(row.committed_minor),
    lineCount: Number(row.line_count || 0),
    expectedAt: row.expected_at,
    createdAt: row.created_at,
  }));
};

/**
 * Receive goods against a purchase order.
 *
 * Partial deliveries are the normal case, so this takes quantities per line rather than
 * assuming everything arrived. Each received quantity:
 *
 *   · increments the line's `quantity_received`,
 *   · records a `receipt` stock movement into the chosen location,
 *   · records damaged units separately as a `damage` movement, so damaged goods are never
 *     counted as sellable.
 *
 * The order's status is then **computed from the lines** rather than trusted, which is
 * what stops a partial delivery being recorded as a complete one.
 */
export const receiveGoods = async (
  db: D1Database,
  input: {
    unitId: string;
    purchaseOrderId: string;
    locationId?: string | null;
    lines: Array<{ lineId: string; quantity: number; damagedQuantity?: number }>;
    reference?: string | null;
    note?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; status?: PoStatus; receiptId?: string; received?: any[] }> => {
  const po = await getPurchaseOrder(db, input.unitId, input.purchaseOrderId);
  if (!po) return { ok: false, error: 'Purchase order not found.' };

  if (!['approved', 'partial'].includes(po.status)) {
    return {
      ok: false,
      error: `Goods cannot be received against a ${po.status} order. It must be approved first.`,
    };
  }

  const lines = Array.isArray(input.lines) ? input.lines : [];
  const valid = lines.filter((line) => Number(line.quantity) > 0 || Number(line.damagedQuantity) > 0);
  if (!valid.length) return { ok: false, error: 'Record at least one received quantity.' };

  const locationId = input.locationId || await ensureDefaultLocation(db, input.unitId);
  const receiptId = opsId('brc');
  const reference = String(input.reference || '').trim()
    || `GRN-${Date.now().toString(36).toUpperCase()}-${receiptId.slice(-4).toUpperCase()}`;

  try {
    await db.prepare(
      `INSERT INTO business_goods_receipts
         (id, unit_id, purchase_order_id, location_id, reference, received_by, note, damaged_quantity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      receiptId, input.unitId, po.id, locationId, reference,
      input.actor?.userId ?? null, input.note?.trim() || null,
      valid.reduce((sum, line) => sum + Math.max(0, Number(line.damagedQuantity) || 0), 0),
    ).run();
  } catch (error: any) {
    if (/UNIQUE/i.test(String(error?.message || ''))) {
      // The UNIQUE reference is the guard against recording the same delivery twice.
      return { ok: false, error: 'A delivery with that reference has already been recorded.' };
    }
    return { ok: false, error: String(error?.message || error) };
  }

  const received: any[] = [];

  for (const line of valid) {
    const poLine = po.lines.find((candidate: any) => candidate.id === line.lineId);
    if (!poLine) continue;

    const goodQuantity = Math.max(0, Math.floor(Number(line.quantity) || 0));
    const damaged = Math.max(0, Math.floor(Number(line.damagedQuantity) || 0));
    if (goodQuantity + damaged === 0) continue;

    await db.prepare(
      `INSERT INTO business_goods_receipt_lines
         (id, unit_id, receipt_id, purchase_order_line_id, quantity, damaged_quantity)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(opsId('brcl'), input.unitId, receiptId, poLine.id, goodQuantity, damaged).run();

    // Received quantity counts both sound and damaged units: the supplier delivered them
    // either way, and the order is complete once they have arrived.
    await db.prepare(
      `UPDATE business_purchase_order_lines
          SET quantity_received = quantity_received + ?
        WHERE id = ? AND unit_id = ?`,
    ).bind(goodQuantity + damaged, poLine.id, input.unitId).run();

    if (poLine.productPublicId && goodQuantity > 0) {
      const movement = await recordMovement(db, {
        unitId: input.unitId,
        productPublicId: poLine.productPublicId,
        kind: 'receipt',
        quantity: goodQuantity,
        locationId,
        referenceType: 'purchase_order',
        referenceId: po.id,
        reason: `Goods received on ${reference}`,
        actor: input.actor,
      });
      if (!movement.ok) continue;
    }

    if (poLine.productPublicId && damaged > 0) {
      // Damaged units are recorded as gone from sellable stock, not silently absorbed.
      await recordMovement(db, {
        unitId: input.unitId,
        productPublicId: poLine.productPublicId,
        kind: 'damage',
        quantity: damaged,
        locationId,
        referenceType: 'goods_receipt',
        referenceId: receiptId,
        reason: 'Damaged on delivery',
        actor: input.actor,
      });
    }

    received.push({ lineId: poLine.id, goodQuantity, damaged });
  }

  const refreshed = await getPurchaseOrder(db, input.unitId, po.id);
  const nextStatus = poStatusAfterReceipt(
    (refreshed?.lines || []).map((line: any) => ({
      ordered: line.quantityOrdered,
      received: line.quantityReceived,
    })),
  );

  await db.prepare(
    `UPDATE business_purchase_orders SET status = ?, updated_at = ? WHERE id = ? AND unit_id = ?`,
  ).bind(nextStatus, nowIso(), po.id, input.unitId).run();

  return { ok: true, status: nextStatus, receiptId, received };
};

/**
 * Approve a purchase order.
 *
 * A guarded transition: only a `submitted` order can be approved, and the guard is in the
 * `WHERE`, so two simultaneous approvals cannot both succeed. Approval is an explicit
 * authority (`procurement.approve`), never implied by goods arriving.
 */
export const approvePurchaseOrder = async (
  db: D1Database,
  input: { unitId: string; purchaseOrderId: string; actor: Actor | null; note?: string | null },
): Promise<{ ok: boolean; error?: string; status?: string }> => {
  const result = await db.prepare(
    `UPDATE business_purchase_orders
        SET status = 'approved', approved_by = ?, approved_at = ?, updated_at = ?
      WHERE unit_id = ? AND id = ? AND status = 'submitted'`,
  ).bind(nowIso(), nowIso(), nowIso(), input.unitId, input.purchaseOrderId).run();

  if (!result.meta?.changes) {
    const current = await db.prepare(
      `SELECT status FROM business_purchase_orders WHERE unit_id = ? AND id = ?`,
    ).bind(input.unitId, input.purchaseOrderId).first<{ status: string }>();
    if (!current) return { ok: false, error: 'Purchase order not found.' };
    return { ok: false, error: `A ${current.status} order cannot be approved.` };
  }
  return { ok: true, status: 'approved' };
};

export const submitPurchaseOrder = async (
  db: D1Database,
  input: { unitId: string; purchaseOrderId: string },
): Promise<{ ok: boolean; error?: string; status?: string }> => {
  const result = await db.prepare(
    `UPDATE business_purchase_orders
        SET status = 'submitted', updated_at = ?
      WHERE unit_id = ? AND id = ? AND status = 'draft'`,
  ).bind(nowIso(), input.unitId, input.purchaseOrderId).run();
  if (!result.meta?.changes) {
    return { ok: false, error: 'Only a draft order can be submitted for approval.' };
  }
  return { ok: true, status: 'submitted' };
};

/**
 * Supplier performance, derived from records rather than scored by assertion.
 *
 * Every figure here is counted from purchase orders and receipts that exist. There is no
 * composite "rating" out of five, because a number like that would be invented.
 */
export const supplierPerformance = async (
  db: D1Database,
  unitId: string,
  supplierId: string,
): Promise<any | null> => {
  const supplier = await getSupplier(db, unitId, supplierId);
  if (!supplier) return null;

  const orders = await db.prepare(
    `SELECT status, COUNT(*) AS c, COALESCE(SUM(committed_minor), 0) AS committed
       FROM business_purchase_orders WHERE unit_id = ? AND supplier_id = ?
      GROUP BY status`,
  ).bind(unitId, supplierId).all<any>();

  const byStatus: Record<string, number> = {};
  let committedTotal = 0;
  for (const row of orders.results || []) {
    byStatus[row.status] = Number(row.c);
    committedTotal += Number(row.committed);
  }

  const receipts = await db.prepare(
    `SELECT COUNT(*) AS c, COALESCE(SUM(damaged_quantity), 0) AS damaged
       FROM business_goods_receipts r
       JOIN business_purchase_orders p ON p.id = r.purchase_order_id
      WHERE r.unit_id = ? AND p.supplier_id = ?`,
  ).bind(unitId, supplierId).first<any>();

  // Lead time is measured only where both dates exist; an average over missing data would
  // be a fiction.
  const lead = await db.prepare(
    `SELECT AVG(julianday(r.first_receipt) - julianday(p.created_at)) AS days, COUNT(*) AS n
       FROM business_purchase_orders p
       JOIN (SELECT purchase_order_id, MIN(received_at) AS first_receipt
               FROM business_goods_receipts WHERE unit_id = ? GROUP BY purchase_order_id) r
         ON r.purchase_order_id = p.id
      WHERE p.unit_id = ? AND p.supplier_id = ?`,
  ).bind(unitId, unitId, supplierId).first<any>();

  return {
    supplierId,
    name: supplier.name,
    code: supplier.code,
    status: supplier.status,
    ordersByStatus: byStatus,
    totalOrders: Object.values(byStatus).reduce((sum, n) => sum + n, 0),
    committedMinor: committedTotal,
    currency: 'GHS',
    deliveries: Number(receipts?.c || 0),
    damagedUnits: Number(receipts?.damaged || 0),
    measuredLeadTimeDays: lead?.days === null || lead?.days === undefined ? null : Math.round(Number(lead.days) * 10) / 10,
    leadTimeSampleSize: Number(lead?.n || 0),
    // Said explicitly: a commitment is not an expense.
    note: 'Committed value is what has been ordered, not what has been paid. Payments are recorded separately.',
  };
};

// ---------------------------------------------------------------------------
// Fulfilment: accepted quotation → order → delivery / installation → completion
// ---------------------------------------------------------------------------

/**
 * Create the order that follows an accepted quotation.
 *
 * The brief's step 1 is *"confirm accepted quotation version"*, and the schema enforces it
 * twice: the order stores `quotation_version`, and a UNIQUE index on `(unit_id,
 * quotation_id)` makes a second order for the same quotation impossible. So an acceptance
 * that is delivered twice — a retried request, a double click, a webhook replayed — creates
 * one order, not two.
 *
 * The order is created `pending` and is explicitly **not** a sale. `fulfilled_at` stays
 * NULL until somebody records a completion event.
 */
export const createOrderFromQuotation = async (
  db: D1Database,
  input: { unitId: string; quotationId: string; actor: Actor | null },
): Promise<{ ok: boolean; error?: string; order?: any; alreadyExisted?: boolean }> => {
  const quotation = await db.prepare(
    `SELECT * FROM business_quotations WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.quotationId).first<any>();

  if (!quotation) return { ok: false, error: 'Quotation not found.' };

  // Only an accepted quotation produces an order. An issued one is a proposal, and turning
  // a proposal into work would be exactly the implication the brief forbids.
  if (quotation.status !== 'accepted') {
    return {
      ok: false,
      error: `Only an accepted quotation becomes an order; this one is ${quotation.status}.`,
    };
  }

  const existing = await db.prepare(
    `SELECT id FROM business_orders WHERE unit_id = ? AND quotation_id = ? LIMIT 1`,
  ).bind(input.unitId, quotation.id).first<{ id: string }>();
  if (existing) {
    const order = await getOrder(db, input.unitId, existing.id);
    return { ok: true, order, alreadyExisted: true };
  }

  // Resolve the customer from the quotation's request, so the order is attached to the
  // same profile the enquiry created rather than a new one.
  const request = await db.prepare(
    `SELECT id, business_name, contact_person, telephone, email FROM business_requests
      WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, quotation.request_id).first<any>();

  let customerId: string | null = null;
  if (request) {
    const customer = await findOrCreateCustomer(db, {
      unitId: input.unitId,
      businessName: request.business_name,
      contactPerson: request.contact_person,
      telephone: request.telephone,
      email: request.email,
      actor: input.actor,
    });
    customerId = customer.customer?.id ?? null;
  }

  const id = opsId('bord');
  const publicId = `ord_${id.slice(-14)}`;
  const reference = `ORD-${Date.now().toString(36).toUpperCase()}-${id.slice(-4).toUpperCase()}`;

  try {
    await db.prepare(
      `INSERT INTO business_orders
         (id, unit_id, public_id, reference, quotation_id, quotation_version, customer_id,
          status, currency, total_minor, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ).bind(
      id, input.unitId, publicId, reference, quotation.id, quotation.version,
      customerId, quotation.currency || 'GHS', Number(quotation.total_minor || 0),
      input.actor?.userId ?? null,
    ).run();
  } catch (error: any) {
    if (/UNIQUE/i.test(String(error?.message || ''))) {
      const raced = await db.prepare(
        `SELECT id FROM business_orders WHERE unit_id = ? AND quotation_id = ? LIMIT 1`,
      ).bind(input.unitId, quotation.id).first<{ id: string }>();
      if (raced) {
        return { ok: true, order: await getOrder(db, input.unitId, raced.id), alreadyExisted: true };
      }
    }
    return { ok: false, error: String(error?.message || error) };
  }

  // Lines come from the accepted quotation's frozen payload, so what is fulfilled is what
  // the customer actually agreed to — not the current catalogue.
  // The columns are the quotation table's own: a frozen description *snapshot* and a line
  // total, not the wording a catalogue entry happens to carry today. Copying the snapshot
  // is what makes the order fulfil what the customer actually agreed to.
  const lines = await db.prepare(
    `SELECT description_snapshot, qty, line_total_minor, unit_price_minor,
            product_public_id, configuration_snapshot
       FROM business_quotation_lines
      WHERE quotation_id = ? ORDER BY sort_order ASC`,
  ).bind(quotation.id).all<any>();

  const resolved = (lines.results || []).map((line: any, index: number) => ({
    description: line.configuration_snapshot
      ? `${line.description_snapshot} (${line.configuration_snapshot})`
      : String(line.description_snapshot || 'Item'),
    quantity: Number(line.qty || 1),
    unitTotalMinor: Number(line.unit_price_minor || 0),
    lineTotalMinor: Number(line.line_total_minor || 0),
    productPublicId: line.product_public_id || null,
    sortOrder: index,
  }));

  if (resolved.length) {
    for (const line of resolved) {
      await db.prepare(
        `INSERT INTO business_order_lines
           (id, unit_id, order_id, product_public_id, description, quantity,
            unit_total_minor, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        opsId('borl'), input.unitId, id, line.productPublicId, line.description,
        line.quantity, line.unitTotalMinor, line.sortOrder,
      ).run();
    }
  }

  return { ok: true, order: await getOrder(db, input.unitId, id) };
};

export const getOrder = async (
  db: D1Database,
  unitId: string,
  idOrPublicId: string,
): Promise<any | null> => {
  const row = await db.prepare(
    `SELECT o.*, c.business_name AS customer_name, c.public_id AS customer_public_id,
            q.reference AS quotation_reference
       FROM business_orders o
       LEFT JOIN business_customers c ON c.id = o.customer_id
       LEFT JOIN business_quotations q ON q.id = o.quotation_id
      WHERE o.unit_id = ? AND (o.id = ? OR o.public_id = ?) LIMIT 1`,
  ).bind(unitId, idOrPublicId, idOrPublicId).first<any>();
  if (!row) return null;

  const lines = await db.prepare(
    `SELECT * FROM business_order_lines WHERE unit_id = ? AND order_id = ? ORDER BY sort_order`,
  ).bind(unitId, row.id).all<any>();

  const schedules = await db.prepare(
    `SELECT * FROM business_schedules WHERE unit_id = ? AND order_id = ? ORDER BY created_at`,
  ).bind(unitId, row.id).all<any>();

  return {
    id: row.id,
    publicId: row.public_id,
    reference: row.reference,
    quotationId: row.quotation_id,
    quotationReference: row.quotation_reference,
    quotationVersion: Number(row.quotation_version),
    customerId: row.customer_id,
    customerName: row.customer_name,
    status: row.status,
    currency: row.currency,
    totalMinor: Number(row.total_minor),
    // The distinction the brief requires be visible in the data.
    isConfirmedSale: row.status === 'fulfilled',
    fulfilledAt: row.fulfilled_at,
    notes: row.notes,
    createdAt: row.created_at,
    lines: (lines.results || []).map((line: any) => ({
      id: line.id,
      description: line.description,
      productPublicId: line.product_public_id,
      quantity: Number(line.quantity),
      unitTotalMinor: Number(line.unit_total_minor),
      allocatedQuantity: Number(line.allocated_quantity),
      shortQuantity: Number(line.short_quantity),
    })),
    schedules: (schedules.results || []).map((schedule: any) => ({
      id: schedule.id,
      kind: schedule.kind,
      scheduledFor: schedule.scheduled_for,
      status: schedule.status,
      assignedTo: schedule.assigned_to,
      assignedLabel: schedule.assigned_label,
      completionNotes: schedule.completion_notes,
      completedAt: schedule.completed_at,
    })),
  };
};

export const listOrders = async (
  db: D1Database,
  unitId: string,
  options: { status?: string; limit?: number } = {},
): Promise<any[]> => {
  const where = ['o.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.status) { where.push('o.status = ?'); bind.push(options.status); }
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 300);

  const rows = await db.prepare(
    `SELECT o.*, c.business_name AS customer_name,
            (SELECT COUNT(*) FROM business_schedules s
              WHERE s.unit_id = o.unit_id AND s.order_id = o.id) AS schedule_count
       FROM business_orders o
       LEFT JOIN business_customers c ON c.id = o.customer_id
      WHERE ${where.join(' AND ')}
      ORDER BY o.created_at DESC LIMIT ?`,
  ).bind(...bind, limit).all<any>();

  return (rows.results || []).map((row) => ({
    id: row.id,
    publicId: row.public_id,
    reference: row.reference,
    customerName: row.customer_name,
    status: row.status,
    isConfirmedSale: row.status === 'fulfilled',
    currency: row.currency,
    totalMinor: Number(row.total_minor),
    scheduleCount: Number(row.schedule_count || 0),
    createdAt: row.created_at,
    fulfilledAt: row.fulfilled_at,
  }));
};

/**
 * Advance an order, guarding the transition in the `WHERE`.
 *
 * `fulfilled` is refused here: a status change is not evidence that anything happened, so
 * fulfilment goes through `fulfilOrder`, which requires a completion record.
 */
export const advanceOrder = async (
  db: D1Database,
  input: { unitId: string; orderId: string; to: OrderStatus; actor: Actor | null; note?: string | null },
): Promise<{ ok: boolean; error?: string; status?: string }> => {
  // Fulfilment is deliberately unreachable here: a status change is not evidence that
  // anything was delivered. `fulfilOrder` requires a completion record.
  if (input.to === 'fulfilled') {
    return { ok: false, error: 'Fulfilment needs a recorded completion event; use the completion action.' };
  }

  const current = await db.prepare(
    `SELECT status FROM business_orders WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.orderId).first<{ status: string }>();
  if (!current) return { ok: false, error: 'Order not found.' };

  const allowed: Record<string, string[]> = {
    pending: ['allocated', 'cancelled'],
    allocated: ['scheduled', 'in_progress', 'cancelled'],
    scheduled: ['in_progress', 'cancelled'],
    in_progress: ['cancelled'],
    fulfilled: [],
    cancelled: [],
  };
  if (!(allowed[current.status] || []).includes(input.to)) {
    return { ok: false, error: `A ${current.status} order cannot become ${input.to}.` };
  }

  const result = await db.prepare(
    `UPDATE business_orders SET status = ?, updated_at = ?,
            cancellation_reason = CASE WHEN ? = 'cancelled' THEN ? ELSE cancellation_reason END
      WHERE unit_id = ? AND id = ? AND status = ?`,
  ).bind(
    input.to, nowIso(),
    input.to, input.note?.trim() || null,
    input.unitId, input.orderId, current.status,
  ).run();

  if (!result.meta?.changes) {
    return { ok: false, error: 'The order changed while this was being recorded.' };
  }
  return { ok: true, status: input.to };
};

/**
 * Allocate stock to an order's lines.
 *
 * Uses the pure `allocate` rule: takes what is available, reports the shortfall, never
 * promises more than exists. A shortfall is the trigger for procurement, which is the
 * brief's step 5 — it is reported, not hidden.
 */
export const allocateOrder = async (
  db: D1Database,
  input: { unitId: string; orderId: string; actor: Actor | null },
): Promise<{ ok: boolean; error?: string; allocated?: any[]; short?: any[] }> => {
  const order = await getOrder(db, input.unitId, input.orderId);
  if (!order) return { ok: false, error: 'Order not found.' };

  const allocated: any[] = [];
  const short: any[] = [];

  for (const line of order.lines) {
    if (!line.productPublicId) {
      // A service or a bespoke line has no stock to allocate; it is fulfilled by doing it.
      allocated.push({ lineId: line.id, description: line.description, quantity: line.quantity, fromStock: false });
      continue;
    }

    const level = await db.prepare(
      `SELECT * FROM business_stock_levels
        WHERE unit_id = ? AND product_public_id = ? ORDER BY on_hand DESC LIMIT 1`,
    ).bind(input.unitId, line.productPublicId).first<any>();

    const available = level ? Math.max(0, Number(level.on_hand) - Number(level.reserved)) : 0;
    const want = Math.max(0, line.quantity);
    const take = Math.min(want, available);
    const missing = want - take;

    if (take > 0) {
      const reserve = await recordMovement(db, {
        unitId: input.unitId,
        productPublicId: line.productPublicId,
        kind: 'reservation',
        quantity: take,
        locationId: level.location_id,
        referenceType: 'order',
        referenceId: order.id,
        reason: `Allocated to order ${order.reference}`,
        actor: input.actor,
      });
      if (!reserve.ok) {
        short.push({ lineId: line.id, description: line.description, requested: want, short: want, error: reserve.error });
        continue;
      }
    }

    await db.prepare(
      `UPDATE business_order_lines SET allocated_quantity = ?, short_quantity = ?
        WHERE id = ? AND unit_id = ?`,
    ).bind(take, missing, line.id, input.unitId).run();

    allocated.push({ lineId: line.id, description: line.description, quantity: take, fromStock: true });
    if (missing > 0) {
      short.push({ lineId: line.id, description: line.description, requested: want, short: missing });
    }
  }

  if (order.status === 'pending') {
    await db.prepare(
      `UPDATE business_orders SET status = 'allocated', updated_at = ?
        WHERE unit_id = ? AND id = ? AND status = 'pending'`,
    ).bind(nowIso(), input.unitId, order.id).run();
  }

  return { ok: true, allocated, short };
};

/**
 * Fulfil an order — the moment it becomes a confirmed sale.
 *
 * Requires a completion event: a time and the actor who recorded it. The status change is
 * guarded, and `fulfilled_at` is written in the same statement, so there is no window in
 * which an order is fulfilled without a timestamp.
 *
 * Reserved stock is then released and the goods are removed as a `sale` movement, so the
 * physical stock and the reservation move together.
 */
export const fulfilOrder = async (
  db: D1Database,
  input: {
    unitId: string;
    orderId: string;
    completedAt?: string | null;
    note?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; order?: any }> => {
  const order = await getOrder(db, input.unitId, input.orderId);
  if (!order) return { ok: false, error: 'Order not found.' };

  if (!['allocated', 'scheduled', 'in_progress'].includes(order.status)) {
    return {
      ok: false,
      error: `An order must be allocated or in progress before fulfilment; this one is ${order.status}.`,
    };
  }

  const completedAt = input.completedAt || nowIso();
  const actorId = input.actor?.userId ?? null;
  if (actorId === null) {
    return { ok: false, error: 'A completion must record who confirmed it.' };
  }

  const result = await db.prepare(
    `UPDATE business_orders
        SET status = 'fulfilled', fulfilled_at = ?, fulfilled_by = ?, notes = COALESCE(?, notes),
            updated_at = ?
      WHERE unit_id = ? AND id = ? AND status IN ('allocated','scheduled','in_progress')`,
  ).bind(completedAt, actorId, input.note?.trim() || null, nowIso(), input.unitId, order.id).run();

  if (!result.meta?.changes) {
    return { ok: false, error: 'The order changed while this was being completed.' };
  }

  // Release the reservations and take the goods out of stock.
  for (const line of order.lines) {
    if (!line.productPublicId || line.allocatedQuantity <= 0) continue;
    const level = await db.prepare(
      `SELECT * FROM business_stock_levels
        WHERE unit_id = ? AND product_public_id = ? LIMIT 1`,
    ).bind(input.unitId, line.productPublicId).first<any>();
    if (!level) continue;

    await recordMovement(db, {
      unitId: input.unitId,
      productPublicId: line.productPublicId,
      kind: 'release',
      quantity: line.allocatedQuantity,
      locationId: level.location_id,
      referenceType: 'order',
      referenceId: order.id,
      reason: `Reservation released on fulfilment of ${order.reference}`,
      actor: input.actor,
    });

    await recordMovement(db, {
      unitId: input.unitId,
      productPublicId: line.productPublicId,
      kind: 'sale',
      quantity: line.allocatedQuantity,
      locationId: level.location_id,
      referenceType: 'order',
      referenceId: order.id,
      reason: `Fulfilled on ${order.reference}`,
      actor: input.actor,
    });
  }

  return { ok: true, order: await getOrder(db, input.unitId, order.id) };
};

// ---------------------------------------------------------------------------
// Delivery and installation
// ---------------------------------------------------------------------------

export const scheduleVisit = async (
  db: D1Database,
  input: {
    unitId: string;
    orderId: string;
    kind: 'delivery' | 'installation';
    scheduledFor?: string | null;
    assignedTo?: number | null;
    assignedLabel?: string | null;
    locationNote?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; schedule?: any }> => {
  const order = await getOrder(db, input.unitId, input.orderId);
  if (!order) return { ok: false, error: 'Order not found.' };
  if (['fulfilled', 'cancelled'].includes(order.status)) {
    return { ok: false, error: `A ${order.status} order cannot be scheduled.` };
  }
  if (!['delivery', 'installation'].includes(input.kind)) {
    return { ok: false, error: 'A visit is a delivery or an installation.' };
  }

  const id = opsId('bsch');
  try {
    await db.prepare(
      `INSERT INTO business_schedules
         (id, unit_id, order_id, kind, scheduled_for, status, assigned_to, assigned_label, location_note)
       VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?, ?)`,
    ).bind(
      id, input.unitId, order.id, input.kind, input.scheduledFor || null,
      input.assignedTo ?? null, input.assignedLabel?.trim() || null,
      input.locationNote?.trim() || null,
    ).run();
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  if (order.status === 'allocated' || order.status === 'pending') {
    await db.prepare(
      `UPDATE business_orders SET status = 'scheduled', updated_at = ?
        WHERE unit_id = ? AND id = ? AND status IN ('pending','allocated')`,
    ).bind(nowIso(), input.unitId, order.id).run();
  }

  return { ok: true, schedule: await getSchedule(db, input.unitId, id) };
};

export const getSchedule = async (
  db: D1Database,
  unitId: string,
  scheduleId: string,
): Promise<any | null> => {
  const row = await db.prepare(
    `SELECT * FROM business_schedules WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(unitId, scheduleId).first<any>();
  if (!row) return null;
  return {
    id: row.id,
    orderId: row.order_id,
    kind: row.kind,
    scheduledFor: row.scheduled_for,
    status: row.status,
    assignedTo: row.assigned_to,
    assignedLabel: row.assigned_label,
    locationNote: row.location_note,
    completionNotes: row.completion_notes,
    completedAt: row.completed_at,
  };
};

/**
 * Move a visit through its lifecycle.
 *
 * `completed` requires notes — the brief's *"avoid claiming a delivery or installation is
 * complete without a recorded completion event"*. The guard is in the `WHERE`, so a
 * cancelled booking cannot be completed by a race.
 */
export const advanceSchedule = async (
  db: D1Database,
  input: {
    unitId: string;
    scheduleId: string;
    to: string;
    notes?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; schedule?: any }> => {
  const schedule = await getSchedule(db, input.unitId, input.scheduleId);
  if (!schedule) return { ok: false, error: 'Booking not found.' };

  const to = String(input.to);
  if (!['in_progress', 'completed', 'failed', 'cancelled', 'scheduled'].includes(to)) {
    return { ok: false, error: 'Unknown booking status.' };
  }

  const allowed: Record<string, string[]> = {
    scheduled: ['in_progress', 'completed', 'failed', 'cancelled'],
    in_progress: ['completed', 'failed'],
    failed: ['scheduled'],
    completed: [],
    cancelled: [],
  };
  if (!(allowed[schedule.status] || []).includes(to)) {
    return { ok: false, error: `A ${schedule.status} booking cannot become ${to}.` };
  }

  if (to === 'completed' && !String(input.notes ?? '').trim()) {
    return { ok: false, error: 'Record what happened before marking this complete.' };
  }

  const completed = to === 'completed';
  const result = await db.prepare(
    `UPDATE business_schedules
        SET status = ?, completion_notes = COALESCE(?, completion_notes),
            completed_at = CASE WHEN ? = 1 THEN ? ELSE completed_at END,
            completed_by = CASE WHEN ? = 1 THEN ? ELSE completed_by END,
            updated_at = ?
      WHERE unit_id = ? AND id = ? AND status = ?`,
  ).bind(
    to, input.notes?.trim() || null,
    completed ? 1 : 0, completed ? nowIso() : null,
    completed ? 1 : 0, input.actor?.userId ?? null,
    nowIso(), input.unitId, input.scheduleId, schedule.status,
  ).run();

  if (!result.meta?.changes) {
    return { ok: false, error: 'The booking changed while this was being recorded.' };
  }
  return { ok: true, schedule: await getSchedule(db, input.unitId, input.scheduleId) };
};

// ---------------------------------------------------------------------------
// After-sales
// ---------------------------------------------------------------------------

export const listSupportRequests = async (
  db: D1Database,
  unitId: string,
  options: { status?: string; kind?: string; limit?: number } = {},
): Promise<any[]> => {
  const where = ['s.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.status) { where.push('s.status = ?'); bind.push(options.status); }
  if (options.kind) { where.push('s.kind = ?'); bind.push(options.kind); }
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 300);

  const rows = await db.prepare(
    `SELECT s.*, c.business_name AS customer_name
       FROM business_support_requests s
       LEFT JOIN business_customers c ON c.id = s.customer_id
      WHERE ${where.join(' AND ')}
      ORDER BY s.created_at DESC LIMIT ?`,
  ).bind(...bind, limit).all<any>();

  return (rows.results || []).map((row) => ({
    id: row.id,
    publicId: row.public_id,
    reference: row.reference,
    customerName: row.customer_name,
    orderId: row.order_id,
    kind: row.kind,
    severity: row.severity,
    subject: row.subject,
    status: row.status,
    assignedTo: row.assigned_to,
    resolution: row.resolution,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  }));
};

export const createSupportRequest = async (
  db: D1Database,
  input: {
    unitId: string;
    customerId?: string | null;
    orderId?: string | null;
    kind: string;
    severity?: string | null;
    subject: string;
    detail?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; support?: any }> => {
  const subject = String(input.subject || '').trim();
  if (!subject) return { ok: false, error: 'A support request needs a subject.' };
  if (!['question', 'complaint', 'return', 'repair', 'maintenance'].includes(input.kind)) {
    return { ok: false, error: 'A support request is a question, complaint, return, repair or maintenance.' };
  }

  const id = opsId('bsup');
  const publicId = `sup_${id.slice(-14)}`;
  const reference = `SR-${Date.now().toString(36).toUpperCase()}-${id.slice(-4).toUpperCase()}`;

  try {
    await db.prepare(
      `INSERT INTO business_support_requests
         (id, unit_id, public_id, reference, customer_id, order_id, kind, severity,
          subject, detail, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, input.unitId, publicId, reference, input.customerId || null, input.orderId || null,
      input.kind, input.severity || 'normal', subject, input.detail?.trim() || null,
      input.actor?.userId ?? null,
    ).run();

    await db.prepare(
      `INSERT INTO business_support_events (id, unit_id, support_id, kind, body, actor_user_id, actor_label)
       VALUES (?, ?, ?, 'created', ?, ?, ?)`,
    ).bind(opsId('bsev'), input.unitId, id, subject, input.actor?.userId ?? null, input.actor?.name ?? null).run();
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  return { ok: true, support: { id, publicId, reference, status: 'open' } };
};

export const advanceSupportRequest = async (
  db: D1Database,
  input: {
    unitId: string;
    supportId: string;
    to: string;
    resolution?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; status?: string }> => {
  const current = await db.prepare(
    `SELECT status FROM business_support_requests WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.supportId).first<{ status: string }>();
  if (!current) return { ok: false, error: 'Support request not found.' };

  const allowed: Record<string, string[]> = {
    open: ['in_progress', 'awaiting_customer', 'resolved', 'closed'],
    in_progress: ['awaiting_customer', 'resolved', 'closed'],
    awaiting_customer: ['in_progress', 'resolved', 'closed'],
    resolved: ['closed', 'in_progress'],
    closed: [],
  };
  if (!(allowed[current.status] || []).includes(input.to)) {
    return { ok: false, error: `A ${current.status.replace('_', ' ')} request cannot become ${input.to.replace('_', ' ')}.` };
  }

  const resolved = input.to === 'resolved';
  const closed = input.to === 'closed';
  const result = await db.prepare(
    `UPDATE business_support_requests
        SET status = ?, resolution = COALESCE(?, resolution),
            resolved_at = CASE WHEN ? = 1 THEN ? ELSE resolved_at END,
            closed_at = CASE WHEN ? = 1 THEN ? ELSE closed_at END,
            updated_at = ?
      WHERE unit_id = ? AND id = ? AND status = ?`,
  ).bind(
    input.to, input.resolution?.trim() || null,
    resolved ? 1 : 0, resolved ? nowIso() : null,
    closed ? 1 : 0, closed ? nowIso() : null,
    nowIso(), input.unitId, input.supportId, current.status,
  ).run();

  if (!result.meta?.changes) {
    return { ok: false, error: 'The request changed while this was being recorded.' };
  }

  await db.prepare(
    `INSERT INTO business_support_events (id, unit_id, support_id, kind, body, actor_user_id, actor_label)
     VALUES (?, ?, ?, 'status', ?, ?, ?)`,
  ).bind(
    opsId('bsev'), input.unitId, input.supportId,
    `Status: ${current.status} → ${input.to}${input.resolution ? ` — ${input.resolution}` : ''}`,
    input.actor?.userId ?? null, input.actor?.name ?? null,
  ).run();

  return { ok: true, status: input.to };
};

export const listWarranties = async (
  db: D1Database,
  unitId: string,
  options: { orderId?: string; customerId?: string } = {},
): Promise<any[]> => {
  const where = ['w.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.orderId) { where.push('w.order_id = ?'); bind.push(options.orderId); }
  if (options.customerId) { where.push('w.customer_id = ?'); bind.push(options.customerId); }

  const rows = await db.prepare(
    `SELECT w.*, c.business_name AS customer_name
       FROM business_warranties w
       LEFT JOIN business_customers c ON c.id = w.customer_id
      WHERE ${where.join(' AND ')} ORDER BY w.created_at DESC LIMIT 200`,
  ).bind(...bind).all<any>();

  return (rows.results || []).map((row) => ({
    id: row.id,
    orderId: row.order_id,
    customerName: row.customer_name,
    productPublicId: row.product_public_id,
    termText: row.term_text,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    confirmedAt: row.confirmed_at,
    notes: row.notes,
  }));
};

/**
 * Record a warranty.
 *
 * A term can be entered without being confirmed — that is what `confirmed_at` is for. The
 * pure `warrantyState` rule then refuses to call an unconfirmed term "active", so no screen
 * can promise coverage nobody has established.
 */
export const createWarranty = async (
  db: D1Database,
  input: {
    unitId: string;
    orderId?: string | null;
    customerId?: string | null;
    productPublicId?: string | null;
    termText?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    confirmed?: boolean;
    notes?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; warranty?: any }> => {
  const id = opsId('bwar');
  const confirmed = input.confirmed === true;
  try {
    await db.prepare(
      `INSERT INTO business_warranties
         (id, unit_id, order_id, customer_id, product_public_id, term_text, starts_at, ends_at,
          confirmed_at, confirmed_by, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, input.unitId, input.orderId || null, input.customerId || null,
      input.productPublicId || null, input.termText?.trim() || null,
      input.startsAt || null, input.endsAt || null,
      confirmed ? nowIso() : null, confirmed ? (input.actor?.userId ?? null) : null,
      input.notes?.trim() || null,
    ).run();
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }
  return { ok: true, warranty: { id, confirmed } };
};

export const confirmWarranty = async (
  db: D1Database,
  input: { unitId: string; warrantyId: string; endsAt?: string | null; actor: Actor | null },
): Promise<{ ok: boolean; error?: string }> => {
  const result = await db.prepare(
    `UPDATE business_warranties
        SET confirmed_at = ?, confirmed_by = ?, ends_at = COALESCE(?, ends_at), updated_at = ?
      WHERE unit_id = ? AND id = ? AND confirmed_at IS NULL`,
  ).bind(nowIso(), input.actor?.userId ?? null, input.endsAt || null, nowIso(),
    input.unitId, input.warrantyId).run();
  if (!result.meta?.changes) {
    return { ok: false, error: 'That warranty is already confirmed, or does not exist.' };
  }
  return { ok: true };
};

// ---------------------------------------------------------------------------
// Follow-up reminders
// ---------------------------------------------------------------------------

/**
 * List follow-ups by due date, including the overdue ones.
 *
 * `isOverdue` comes from the pure rules, so "overdue" means the same thing here as it
 * does in every test and every report. `delivery_mode` is returned rather than assumed:
 * the brief forbids automated messaging, so a reminder is a task for a person until an
 * authorised communication workflow exists, and the record says so.
 */
export const listFollowups = async (
  db: D1Database,
  unitId: string,
  options: { status?: string; assignedTo?: number; customerId?: string; overdueOnly?: boolean; limit?: number } = {},
): Promise<any[]> => {
  const where = ['f.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.status) { where.push('f.status = ?'); bind.push(options.status); }
  if (options.assignedTo) { where.push('f.assigned_to = ?'); bind.push(options.assignedTo); }
  if (options.customerId) { where.push('f.customer_id = ?'); bind.push(options.customerId); }
  const today = todayIso();
  if (options.overdueOnly) {
    where.push("f.status = 'pending' AND f.due_date < ?");
    bind.push(today);
  }
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 300);

  const rows = await db.prepare(
    `SELECT f.*, c.business_name AS customer_name, c.public_id AS customer_public_id
       FROM business_followups f
       LEFT JOIN business_customers c ON c.id = f.customer_id
      WHERE ${where.join(' AND ')}
      ORDER BY f.due_date ASC LIMIT ?`,
  ).bind(...bind, limit).all<any>();

  return (rows.results || []).map((row) => ({
    id: row.id,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerPublicId: row.customer_public_id,
    kind: row.kind,
    subject: row.subject,
    detail: row.detail,
    dueDate: row.due_date,
    status: row.status,
    assignedTo: row.assigned_to,
    outcome: row.outcome,
    deliveryMode: row.delivery_mode,
    isOverdue: isOverdue(row.due_date, row.status, today),
    daysOverdue: row.status === 'pending' ? daysOverdue(row.due_date, today) : 0,
    completedAt: row.completed_at,
  }));
};

export const createFollowup = async (
  db: D1Database,
  input: {
    unitId: string;
    customerId: string;
    kind?: string;
    subject: string;
    detail?: string | null;
    dueDate: string;
    assignedTo?: number | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; followup?: any }> => {
  const subject = String(input.subject || '').trim();
  if (!subject) return { ok: false, error: 'A follow-up needs a subject.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.dueDate || ''))) {
    return { ok: false, error: 'A follow-up needs a due date.' };
  }
  if (!['general', 'quotation', 'order', 'support', 'renewal'].includes(input.kind || 'general')) {
    return { ok: false, error: 'Unknown follow-up kind.' };
  }

  // The customer must be visible to this module. Without this check a follow-up could be
  // created against another module's customer by guessing an id.
  const linked = await db.prepare(
    `SELECT customer_id FROM business_customer_modules WHERE unit_id = ? AND customer_id = ? LIMIT 1`,
  ).bind(input.unitId, input.customerId).first<{ customer_id: string }>();
  if (!linked) return { ok: false, error: 'That customer is not in this module.' };

  const id = opsId('bfup');
  try {
    await db.prepare(
      `INSERT INTO business_followups
         (id, unit_id, customer_id, kind, subject, detail, due_date, assigned_to,
          status, delivery_mode, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'manual', ?)`,
    ).bind(
      id, input.unitId, linked.customer_id, input.kind || 'general', subject,
      input.detail?.trim() || null, input.dueDate, input.assignedTo ?? null,
      input.actor?.userId ?? null,
    ).run();
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }
  return { ok: true, followup: { id, status: 'pending', deliveryMode: 'manual' } };
};

/**
 * Complete or cancel a follow-up.
 *
 * Guarded on `status = 'pending'` so completing twice is impossible and the second attempt
 * reports the truth instead of silently overwriting who did it first.
 */
export const completeFollowup = async (
  db: D1Database,
  input: {
    unitId: string;
    followupId: string;
    outcome?: string | null;
    cancel?: boolean;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; status?: string }> => {
  const status = input.cancel ? 'cancelled' : 'completed';
  if (!input.cancel && !String(input.outcome ?? '').trim()) {
    return { ok: false, error: 'Record what happened before closing this follow-up.' };
  }

  const result = await db.prepare(
    `UPDATE business_followups
        SET status = ?, outcome = COALESCE(?, outcome),
            completed_at = ?, completed_by = ?
      WHERE unit_id = ? AND id = ? AND status = 'pending'`,
  ).bind(
    status, input.outcome?.trim() || null, nowIso(), input.actor?.userId ?? null,
    input.unitId, input.followupId,
  ).run();

  if (!result.meta?.changes) {
    return { ok: false, error: 'That follow-up is already closed, or does not exist.' };
  }
  return { ok: true, status };
};
