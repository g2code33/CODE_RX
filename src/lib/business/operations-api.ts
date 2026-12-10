/**
 * CodeRx Business Solutions — the Phase 9 operational client.
 *
 * Sibling to `./admin-api.ts` and built on the same `request` helper, so it inherits the
 * same two properties: it never decides permissions, and it has no type that could hold a
 * figure the server did not send.
 *
 * Three deliberate omissions, each matching a rule in the brief:
 *
 *   · **No `revenue` or `profit` field.** The operations dashboard returns counts and
 *     commitments. Money that has actually been received arrives in Phase 10 from
 *     recorded payments; there is nothing here to fill with an estimate.
 *   · **No automated-send method.** Follow-ups are `deliveryMode: 'manual'` and there is
 *     no function that would send one, so no panel can quietly add a "remind" button that
 *     messages a customer without an authorised workflow.
 *   · **No `paid` field on a purchase order.** The response carries `committedMinor` and a
 *     status; the distinction between an order, a delivery and a payment is structural.
 */
import { API_BASE, getToken } from '../cloudflare';

export type OpsResult<T> =
  | { ok: true; data: T; meta?: any }
  | { ok: false; error: string; status?: number; code?: string };

const opsRequest = async <T>(path: string, init?: RequestInit): Promise<OpsResult<T>> => {
  try {
    const token = getToken();
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {}),
      },
    });

    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }

    if (!response.ok || !json?.success) {
      return {
        ok: false,
        error: typeof json?.error === 'string' && json.error
          ? json.error
          : `That request could not be completed (${response.status}).`,
        status: response.status,
        code: typeof json?.code === 'string' ? json.code : undefined,
      };
    }
    return { ok: true, data: json.data as T, meta: json.meta };
  } catch {
    return { ok: false, error: 'We could not reach the server. Check your connection and try again.' };
  }
};

/* ------------------------------------------------------------------------- */
/* Shapes                                                                     */
/* ------------------------------------------------------------------------- */

export interface OpsInventorySummary {
  available?: false;
  reason?: string;
  locations?: number;
  productsTracked?: number;
  unitsOnHand?: number;
  unitsReserved?: number;
  lowStock?: number;
  transfersInFlight?: number;
}

export interface OpsProcurementSummary {
  suppliers: number;
  /** Draft orders: an intention, worth nothing yet. */
  contemplated: number;
  /** Submitted and waiting for somebody with approval authority. */
  awaitingApproval: number;
  /** Ordered and not yet received. A liability, not a payment. */
  committedMinor: number;
  /** Ordered, received and recorded. Still not a payment. */
  receivedMinor: number;
  note: string;
}

export interface OpsFulfilmentSummary {
  outstanding: number;
  fulfilled: number;
  /** Should always be zero; shown so it can never silently become non-zero. */
  fulfilledWithoutCompletionEvent: number;
  visitsScheduled: number;
}

export interface OpsAfterSalesSummary {
  openRequests: number;
  complaints: number;
  warrantiesConfirmed: number;
  /**
   * Terms entered but not confirmed. Reported separately because an unconfirmed term is
   * not coverage, and a screen that merged the two would invite someone to promise it.
   */
  warrantiesUnconfirmed: number;
}

export interface OpsCrmSummary {
  available?: false;
  reason?: string;
  customers?: number;
  overdueFollowups?: number;
  opportunitiesOpen?: number;
}

export interface OperationsDashboard {
  module: { id: string; name: string; lifecycle: string };
  capabilities: string[];
  inventory: OpsInventorySummary;
  procurement: OpsProcurementSummary;
  fulfilment: OpsFulfilmentSummary;
  afterSales: OpsAfterSalesSummary;
  crm: OpsCrmSummary;
}

export interface StockLocation { id: string; name: string; kind: string; address: string | null }

export interface StockLevel {
  id: string;
  locationId: string;
  locationName: string;
  productPublicId: string;
  sku: string | null;
  onHand: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  low: boolean;
}

export interface LedgerEntry {
  id: string;
  productPublicId: string;
  kind: string;
  quantity: number;
  delta: number;
  previousOnHand: number | null;
  resultingOnHand: number | null;
  previousReserved: number | null;
  resultingReserved: number | null;
  reason: string | null;
  locationId: string | null;
  actorLabel: string | null;
  createdAt: string | null;
}

export interface Supplier {
  id: string;
  code: string;
  name: string;
  category: string | null;
  telephone: string | null;
  email: string | null;
  contactCount?: number;
}

export interface PurchaseOrderLine {
  id: string;
  description: string;
  quantityOrdered: number;
  quantityReceived: number;
  unitCostMinor: number;
}

export interface PurchaseOrder {
  id: string;
  reference: string;
  supplierId: string;
  supplierName: string | null;
  status: string;
  currency: string;
  /** What has been ordered. Never what has been paid. */
  committedMinor: number;
  expectedAt: string | null;
  approvedAt: string | null;
  lines?: PurchaseOrderLine[];
}

export interface CustomerRecord {
  id: string;
  publicId: string;
  businessName: string;
  contactPerson: string | null;
  telephone: string | null;
  email: string | null;
  category: string | null;
  lastActivityAt: string | null;
  noteCount: number;
}

export interface CustomerDetail extends CustomerRecord {
  notes: Array<{ id: string; body: string; authorLabel: string | null; createdAt: string }>;
  communications: any[];
  followups: Followup[];
  opportunities: any[];
}

export interface Followup {
  id: string;
  customerId: string;
  customerName: string | null;
  kind: string;
  subject: string;
  detail: string | null;
  dueDate: string;
  status: string;
  assignedTo: number | null;
  outcome: string | null;
  /** Always 'manual' in this phase: a reminder is a task, not a message. */
  deliveryMode: string;
  isOverdue: boolean;
  daysOverdue: number;
}

export interface OrderLine {
  id: string;
  description: string;
  productPublicId: string | null;
  quantity: number;
  unitTotalMinor: number;
  allocatedQuantity: number;
  shortQuantity: number;
}

export interface Order {
  id: string;
  reference: string;
  quotationId: string;
  quotationVersion: number;
  customerName: string | null;
  status: string;
  currency: string;
  totalMinor: number;
  /** True only when the order has been fulfilled with a recorded completion event. */
  isConfirmedSale: boolean;
  fulfilledAt: string | null;
  createdAt: string;
  lines?: OrderLine[];
  schedules?: Schedule[];
}

export interface Schedule {
  id: string;
  kind: string;
  scheduledFor: string | null;
  status: string;
  assignedLabel: string | null;
  completionNotes: string | null;
  completedAt: string | null;
}

export interface SupportRequest {
  id: string;
  reference: string;
  customerName: string | null;
  kind: string;
  severity: string;
  subject: string;
  status: string;
  resolution: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface Warranty {
  id: string;
  orderId: string | null;
  customerName: string | null;
  termText: string | null;
  startsAt: string | null;
  endsAt: string | null;
  confirmedAt: string | null;
  state: 'confirmed' | 'unconfirmed';
  /** False for an unconfirmed term: it must not be quoted to a customer as coverage. */
  quoteToCustomer: boolean;
}

/* ------------------------------------------------------------------------- */
/* The client                                                                 */
/* ------------------------------------------------------------------------- */

const base = (moduleId: string) => `/api/business/admin/modules/${encodeURIComponent(moduleId)}`;
const json = (method: string, body?: unknown): RequestInit =>
  ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const operationsApi = {
  dashboard: (moduleId: string) =>
    opsRequest<OperationsDashboard>(`${base(moduleId)}/operations`),

  /* --- stock ------------------------------------------------------------- */
  stock: (moduleId: string, query: { low?: boolean; location?: string } = {}) => {
    const params = new URLSearchParams();
    if (query.low) params.set('low', '1');
    if (query.location) params.set('location', query.location);
    const suffix = params.toString() ? `?${params}` : '';
    return opsRequest<StockLevel[]>(`${base(moduleId)}/stock${suffix}`);
  },

  ledger: (moduleId: string, productPublicId: string) =>
    opsRequest<LedgerEntry[]>(
      `${base(moduleId)}/stock/${encodeURIComponent(productPublicId)}/ledger`,
    ),

  movement: (moduleId: string, input: {
    productPublicId: string;
    kind: string;
    quantity: number;
    direction?: 'add' | 'remove';
    reason?: string;
    locationId?: string;
  }) => opsRequest<StockLevel>(`${base(moduleId)}/stock/movements`, json('POST', input)),

  addLocation: (moduleId: string, input: { name: string; kind?: string; address?: string }) =>
    opsRequest<StockLocation>(`${base(moduleId)}/stock/locations`, json('POST', input)),

  transfers: (moduleId: string) => opsRequest<any[]>(`${base(moduleId)}/stock/transfers`),

  requestTransfer: (moduleId: string, input: {
    productPublicId: string;
    quantity: number;
    fromLocationId: string;
    toLocationId: string;
    note?: string;
  }) => opsRequest<{ id: string; status: string }>(`${base(moduleId)}/stock/transfers`, json('POST', input)),

  advanceTransfer: (moduleId: string, transferId: string, to: string) =>
    opsRequest<{ id: string; status: string }>(
      `${base(moduleId)}/stock/transfers/${encodeURIComponent(transferId)}/advance`,
      json('POST', { to }),
    ),

  /* --- procurement ------------------------------------------------------- */
  suppliers: (moduleId: string) => opsRequest<Supplier[]>(`${base(moduleId)}/suppliers`),

  supplier: (moduleId: string, supplierId: string) =>
    opsRequest<any>(`${base(moduleId)}/suppliers/${encodeURIComponent(supplierId)}`),

  addSupplier: (moduleId: string, input: {
    name: string; code?: string; category?: string; telephone?: string; email?: string;
  }) => opsRequest<Supplier>(`${base(moduleId)}/suppliers`, json('POST', input)),

  purchaseOrders: (moduleId: string, status?: string) =>
    opsRequest<PurchaseOrder[]>(
      `${base(moduleId)}/purchase-orders${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),

  purchaseOrder: (moduleId: string, orderId: string) =>
    opsRequest<PurchaseOrder>(`${base(moduleId)}/purchase-orders/${encodeURIComponent(orderId)}`),

  createPurchaseOrder: (moduleId: string, input: {
    supplierId: string;
    expectedAt?: string;
    notes?: string;
    lines: Array<{ productPublicId?: string; description: string; quantityOrdered: number; unitCostMinor: number }>;
  }) => opsRequest<PurchaseOrder>(`${base(moduleId)}/purchase-orders`, json('POST', input)),

  submitPurchaseOrder: (moduleId: string, orderId: string) =>
    opsRequest<{ status: string }>(
      `${base(moduleId)}/purchase-orders/${encodeURIComponent(orderId)}/submit`, json('POST', {}),
    ),

  approvePurchaseOrder: (moduleId: string, orderId: string, note?: string) =>
    opsRequest<{ status: string }>(
      `${base(moduleId)}/purchase-orders/${encodeURIComponent(orderId)}/approve`, json('POST', { note }),
    ),

  receiveGoods: (moduleId: string, orderId: string, input: {
    locationId?: string;
    reference?: string;
    note?: string;
    lines: Array<{ lineId: string; quantityReceived: number; quantityDamaged?: number }>;
  }) => opsRequest<any>(
    `${base(moduleId)}/purchase-orders/${encodeURIComponent(orderId)}/receive`, json('POST', input),
  ),

  /* --- customers --------------------------------------------------------- */
  customers: (moduleId: string, query: { q?: string } = {}) => {
    const suffix = query.q ? `?q=${encodeURIComponent(query.q)}` : '';
    return opsRequest<CustomerRecord[]>(`${base(moduleId)}/customers${suffix}`);
  },

  customer: (moduleId: string, customerId: string) =>
    opsRequest<CustomerDetail>(`${base(moduleId)}/customers/${encodeURIComponent(customerId)}`),

  addCustomer: (moduleId: string, input: {
    businessName: string; contactPerson?: string; telephone?: string; email?: string; category?: string;
  }) => opsRequest<CustomerRecord>(`${base(moduleId)}/customers`, json('POST', input)),

  addNote: (moduleId: string, customerId: string, body: string) =>
    opsRequest<{ id: string }>(
      `${base(moduleId)}/customers/${encodeURIComponent(customerId)}/notes`, json('POST', { body }),
    ),

  followups: (moduleId: string, query: { overdue?: boolean } = {}) =>
    opsRequest<Followup[]>(`${base(moduleId)}/followups${query.overdue ? '?overdue=1' : ''}`),

  addFollowup: (moduleId: string, input: {
    customerId: string; subject: string; dueDate: string; kind?: string; detail?: string;
  }) => opsRequest<Followup>(`${base(moduleId)}/followups`, json('POST', input)),

  completeFollowup: (moduleId: string, followupId: string, outcome: string) =>
    opsRequest<{ status: string }>(
      `${base(moduleId)}/followups/${encodeURIComponent(followupId)}/complete`, json('POST', { outcome }),
    ),

  /* --- orders ------------------------------------------------------------ */
  orders: (moduleId: string, status?: string) =>
    opsRequest<Order[]>(
      `${base(moduleId)}/orders${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),

  order: (moduleId: string, orderId: string) =>
    opsRequest<Order>(`${base(moduleId)}/orders/${encodeURIComponent(orderId)}`),

  createOrder: (moduleId: string, quotationId: string) =>
    opsRequest<Order>(`${base(moduleId)}/orders`, json('POST', { quotationId })),

  allocateOrder: (moduleId: string, orderId: string) =>
    opsRequest<{ allocated: any[]; short: any[] }>(
      `${base(moduleId)}/orders/${encodeURIComponent(orderId)}/allocate`, json('POST', {}),
    ),

  setOrderStatus: (moduleId: string, orderId: string, to: string, note?: string) =>
    opsRequest<{ status: string }>(
      `${base(moduleId)}/orders/${encodeURIComponent(orderId)}/status`, json('POST', { to, note }),
    ),

  /**
   * Record fulfilment. This is the only call that makes an order a confirmed sale, and it
   * always carries a note because the server refuses a completion with no record of what
   * happened.
   */
  fulfilOrder: (moduleId: string, orderId: string, note: string) =>
    opsRequest<Order>(
      `${base(moduleId)}/orders/${encodeURIComponent(orderId)}/fulfil`,
      json('POST', { note, completedAt: new Date().toISOString() }),
    ),

  scheduleVisit: (moduleId: string, orderId: string, input: {
    kind: 'delivery' | 'installation'; scheduledFor?: string; assignedLabel?: string; locationNote?: string;
  }) => opsRequest<Schedule>(
    `${base(moduleId)}/orders/${encodeURIComponent(orderId)}/schedule`, json('POST', input),
  ),

  advanceSchedule: (moduleId: string, scheduleId: string, to: string, notes?: string) =>
    opsRequest<Schedule>(
      `${base(moduleId)}/schedules/${encodeURIComponent(scheduleId)}/advance`, json('POST', { to, notes }),
    ),

  /* --- after-sales ------------------------------------------------------- */
  supportRequests: (moduleId: string) => opsRequest<SupportRequest[]>(`${base(moduleId)}/support`),

  addSupportRequest: (moduleId: string, input: {
    customerId?: string; orderId?: string; kind: string; subject: string; detail?: string; severity?: string;
  }) => opsRequest<SupportRequest>(`${base(moduleId)}/support`, json('POST', input)),

  setSupportStatus: (moduleId: string, supportId: string, to: string, resolution?: string) =>
    opsRequest<{ status: string }>(
      `${base(moduleId)}/support/${encodeURIComponent(supportId)}/status`, json('POST', { to, resolution }),
    ),

  warranties: (moduleId: string) => opsRequest<Warranty[]>(`${base(moduleId)}/warranties`),

  addWarranty: (moduleId: string, input: {
    customerId?: string; orderId?: string; productPublicId?: string;
    termText?: string; startsAt?: string; endsAt?: string; notes?: string;
    /** Recording a term and confirming cover are separate acts. */
    confirmed?: boolean;
  }) => opsRequest<{ id: string; confirmed: boolean }>(`${base(moduleId)}/warranties`, json('POST', input)),

  confirmWarranty: (moduleId: string, warrantyId: string, endsAt?: string) =>
    opsRequest<{ confirmed: boolean }>(
      `${base(moduleId)}/warranties/${encodeURIComponent(warrantyId)}/confirm`, json('POST', { endsAt }),
    ),

  /* --- reports ----------------------------------------------------------- */
  report: (moduleId: string, kind: string) =>
    opsRequest<any[]>(`${base(moduleId)}/reports/operations?kind=${encodeURIComponent(kind)}`),
};
