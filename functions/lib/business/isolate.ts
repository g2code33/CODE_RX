/**
 * CodeRx Business Solutions — unit scoping and capability enforcement.
 *
 * `SYSTEM_ARCHITECTURE.md` §5 is the specification, and this file is its
 * transcription. The chain is:
 *
 * ```
 * requireAuth → actorFromContext → resolve unit → hasBusinessCapability → handler → audit
 * ```
 *
 * Two decisions in it are easy to get wrong and are therefore stated as code:
 *
 * **1. A foreign unit is `404`, not `403`.**
 * A 403 confirms that the unit exists and that someone else may work on it, which is
 * itself a disclosure. A 404 says only "nothing here for you", which is true from the
 * actor's point of view. `SYSTEM_ARCHITECTURE.md` §5 and the Phase 7 acceptance
 * criteria both require this exact behaviour.
 *
 * **2. PHANTOM is allowed, and audited.**
 * The founder holds every capability. The audit is not a formality: the most powerful
 * actor's actions are the most important to be able to reconstruct later, so the
 * capability check reports `phantom: true` and the caller records it.
 *
 * There is no fourth permission system here. Grants are rows in `business_staff_grants`
 * keyed `(user, unit, capability)`, revoked rather than deleted, matching the pattern
 * the rest of the repository already uses.
 */
import type { Actor } from '../vault';

/** The unit that exists today. A future division is a row, not a migration. */
export const BUSINESS_UNIT_ID = 'business';

/**
 * The capability vocabulary.
 *
 * Named `business.<area>.<action>` so a grant reads as a sentence. `costs.view` is
 * deliberately separate from `catalogue.*`: editing the catalogue must not silently
 * expose supplier cost (Phase 7's acceptance criterion).
 */
export const BUSINESS_CAPABILITIES = [
  'business.requests.view',
  'business.requests.triage',
  'business.quotes.create',
  'business.quotes.view',
  'business.quotes.issue',
  'business.quotes.void',
  'business.catalogue.view',
  'business.catalogue.edit',
  'business.catalogue.publish',
  'business.compat.view',
  'business.compat.edit',
  'business.orders.confirm',
  'business.invoices.create',
  'business.payments.record',
  'business.costs.view',
  'business.reports.view',
  'business.grants.manage',

  // --- Phase 8: module administration and the granular permissions the brief names ---
  //
  // These are separate from their neighbours on purpose. "Change prices" is not the same
  // authority as "publish products", and "view financial reports" is not the same as
  // "export financial data" — an export leaves the building, so it is its own grant. The
  // brief requires granular permissions precisely so that broadening one does not
  // silently broaden another; collapsing these would defeat that.
  'business.module.view',
  'business.module.settings',
  'business.module.publish',
  'business.staff.manage',
  'business.customers.view',
  'business.customers.edit',
  'business.quotes.approve',
  'business.pricing.change',
  'business.inventory.manage',
  'business.expenses.record',
  'business.financials.view',
  'business.financials.export',

  // --- Phase 9: procurement, fulfilment, after-sales and customer records ---
  //
  // Raising a purchase request and approving one are separate grants. Together they would
  // let one officer commit company money alone, which is the control the brief's approval
  // workflow exists to provide; splitting them means the four-eyes rule is enforced by the
  // permission model rather than by good intentions.
  //
  // `customers.export` is separate from `customers.view` and `customers.edit` because an
  // export takes contact data out of the platform, and `customers.notes` is separate again
  // because internal notes are private even to colleagues who may edit the profile.
  'business.suppliers.view',
  'business.suppliers.manage',
  'business.procurement.request',
  'business.procurement.approve',
  'business.orders.fulfil',
  'business.stock.transfer',
  'business.aftersales.manage',
  'business.warranty.manage',
  'business.customers.notes',
  'business.customers.export',
] as const;

export type BusinessCapability = typeof BUSINESS_CAPABILITIES[number];

export interface CapabilityResult {
  allowed: boolean;
  /** True when PHANTOM short-circuited. The caller audits either way. */
  phantom: boolean;
  reason?: 'no_actor' | 'no_grant' | 'revoked' | 'missing_capability' | 'no_database';
}

/**
 * Resolve a capability for an actor in a unit.
 *
 * PHANTOM short-circuits **after** establishing that there is a database to work
 * against, so a broken D1 does not look like a permission decision.
 *
 * A grant that has been revoked is treated exactly like no grant, because the
 * distinction is internal bookkeeping and `revoked_at IS NULL` is the only filter
 * that matters to an authorization decision.
 */
export const hasBusinessCapability = async (
  db: D1Database | undefined,
  actor: Actor | null,
  capability: BusinessCapability,
  unitId: string = BUSINESS_UNIT_ID,
): Promise<CapabilityResult> => {
  if (!actor) return { allowed: false, phantom: false, reason: 'no_actor' };
  if (!db) return { allowed: false, phantom: false, reason: 'no_database' };
  if (actor.isPhantom) return { allowed: true, phantom: true };

  try {
    const row = await db.prepare(
      `SELECT capability FROM business_staff_grants
        WHERE user_id = ? AND unit_id = ? AND capability = ? AND revoked_at IS NULL
        LIMIT 1`,
    ).bind(actor.userId, unitId, capability).first<{ capability: string }>();
    if (row) return { allowed: true, phantom: false };
    return { allowed: false, phantom: false, reason: 'missing_capability' };
  } catch (error) {
    // A missing table during a cold start must deny, not allow. Failing closed on an
    // authorization check is the only safe direction.
    console.warn('[code-rx] business capability lookup failed:', error);
    return { allowed: false, phantom: false, reason: 'no_database' };
  }
};

/**
 * The response for a denied capability.
 *
 * Always a 404, always the same body, whether the unit exists or not — so a probing
 * actor cannot tell "not yours" from "not there".
 */
export const denyCapability = <T>(c: T & { json: (body: unknown, status: number) => Response }, capability: BusinessCapability): Response => {
  void capability;
  return (c as unknown as { json: (body: unknown, status: number) => Response })
    .json({ success: false, error: 'Not found' }, 404);
};

/**
 * The capability each admin route requires.
 *
 * Kept as a table rather than inline literals so the whole surface can be reviewed in
 * one place — which is how an accidental `business.costs.view` on a catalogue route
 * would be noticed.
 */
export const ROUTE_CAPABILITIES = {
  'POST /api/business/admin/requests/:id/status': 'business.requests.triage',
  'GET /api/business/admin/requests': 'business.requests.view',
  'GET /api/business/admin/requests/:id': 'business.requests.view',
  'GET /api/business/admin/quotations/:id': 'business.quotes.view',
  'POST /api/business/admin/quotations': 'business.quotes.create',
  'POST /api/business/admin/quotations/:id/issue': 'business.quotes.issue',
  'POST /api/business/admin/quotations/:id/revise': 'business.quotes.create',

  // --- Phase 7: the Business Centre -----------------------------------------
  'GET /api/business/admin/dashboard': 'business.requests.view',
  'GET /api/business/admin/permissions': 'business.grants.manage',
  'GET /api/business/admin/audit': 'business.reports.view',
  'GET /api/business/admin/costs': 'business.costs.view',

  'GET /api/business/admin/requests/:publicId/notes': 'business.requests.view',
  'POST /api/business/admin/requests/:publicId/notes': 'business.requests.triage',
  'POST /api/business/admin/requests/:publicId/assign': 'business.requests.triage',

  'GET /api/business/admin/catalogue/products': 'business.catalogue.view',
  'GET /api/business/admin/catalogue/products/:publicId': 'business.catalogue.view',
  'PUT /api/business/admin/catalogue/products/:publicId': 'business.catalogue.edit',
  'POST /api/business/admin/catalogue/products/:publicId/status': 'business.catalogue.publish',
  // Setting a price is gated on `publish`, not `edit`: a price is a public commercial
  // statement, so it carries the same authority as putting the product on the site. An
  // editor can write a description without being able to quote a figure to the world.
  'POST /api/business/admin/catalogue/products/:publicId/price': 'business.catalogue.publish',
  'GET /api/business/admin/catalogue/products/:publicId/price-history': 'business.catalogue.view',
  // Restores a *seeded* product to the published state the seed wrote, so a test that
  // exercises the publication gate can leave the catalogue as it found it. Same
  // authority as publishing, because it is the one route that can put a product on the
  // public site without passing the gate — it refuses anything that was not seeded
  // published, and refuses any target other than that state.
  'POST /api/business/admin/catalogue/fixtures/:publicId/restore': 'business.catalogue.publish',

  'GET /api/business/admin/catalogue/categories': 'business.catalogue.view',
  'PUT /api/business/admin/catalogue/categories/:id': 'business.catalogue.edit',

  'POST /api/business/admin/catalogue/media': 'business.catalogue.edit',
  'PUT /api/business/admin/catalogue/media/:id': 'business.catalogue.edit',
  'POST /api/business/admin/catalogue/products/:publicId/primary-photo': 'business.catalogue.edit',
  'GET /api/business/admin/catalogue/media/:id/file': 'business.catalogue.view',
  'GET /api/business/admin/catalogue/products/:publicId/models': 'business.catalogue.view',
  'POST /api/business/admin/catalogue/products/:publicId/models': 'business.catalogue.edit',
  'POST /api/business/admin/catalogue/products/:publicId/models/:id/publish': 'business.catalogue.publish',
  'POST /api/business/admin/catalogue/products/:publicId/models/:id/status': 'business.catalogue.publish',
  'GET /api/business/admin/catalogue/products/:publicId/models/:id/file': 'business.catalogue.view',

  'POST /api/business/admin/permissions/grant': 'business.grants.manage',
  'POST /api/business/admin/permissions/revoke': 'business.grants.manage',
  'POST /api/business/admin/permissions/role': 'business.grants.manage',

  // --- Phase 8: business modules --------------------------------------------
  //
  // These are checked by `requireModuleCapability`, which resolves the module from the
  // path rather than binding the constant, so the capability is scoped to the module the
  // request names. `GET /api/business/modules` is the exception in kind, not in rigour:
  // it takes no capability at all because its whole job is to answer "what may *you*
  // reach", and the answer is derived from the caller's own grants.
  'GET /api/business/admin/modules/:moduleId': 'business.module.view',
  'PUT /api/business/admin/modules/:moduleId': 'business.module.settings',
  'POST /api/business/admin/modules/:moduleId/lifecycle': 'business.module.publish',
  'GET /api/business/admin/modules/:moduleId/dashboard': 'business.module.view',
  'GET /api/business/admin/modules/:moduleId/staff': 'business.staff.manage',
  'POST /api/business/admin/modules/:moduleId/staff': 'business.staff.manage',
  'DELETE /api/business/admin/modules/:moduleId/staff/:userId': 'business.staff.manage',
  'POST /api/business/admin/modules/:moduleId/staff/:userId/suspension': 'business.staff.manage',
  'GET /api/business/admin/modules/:moduleId/inventory': 'business.inventory.manage',
  'POST /api/business/admin/modules/:moduleId/inventory': 'business.inventory.manage',
  // PHANTOM-only (`requirePhantom`, not a capability): it serves the platform's own
  // vocabulary to the module builder, which no business role may rewrite.
  'GET /api/business/admin/module-capabilities': 'business.module.settings',

  // --- Phase 9: the operational surface --------------------------------------
  //
  // Grouped by the authority each route actually needs, not by the noun in its path. A
  // stock read sits under `inventory.manage` because knowing what is on hand is inventory
  // work; a *transfer* needs `stock.transfer` because moving stock between locations
  // changes two balances at once. Raising a purchase order and approving one are listed
  // under different capabilities on purpose — see `procurement.request` vs
  // `procurement.approve` — and the separation is the approval control.
  'GET /api/business/admin/modules/:moduleId/operations': 'business.module.view',

  'GET /api/business/admin/modules/:moduleId/stock': 'business.inventory.manage',
  'POST /api/business/admin/modules/:moduleId/stock/movements': 'business.inventory.manage',
  'POST /api/business/admin/modules/:moduleId/stock/locations': 'business.inventory.manage',
  // Listed before the `:productPublicId` route only for readability; Hono matches the
  // literal segment `transfers` first because it is registered first.
  'GET /api/business/admin/modules/:moduleId/stock/transfers': 'business.inventory.manage',
  'POST /api/business/admin/modules/:moduleId/stock/transfers': 'business.stock.transfer',
  'POST /api/business/admin/modules/:moduleId/stock/transfers/:transferId/advance': 'business.stock.transfer',
  'GET /api/business/admin/modules/:moduleId/stock/:productPublicId/ledger': 'business.inventory.manage',

  'GET /api/business/admin/modules/:moduleId/suppliers': 'business.suppliers.view',
  'POST /api/business/admin/modules/:moduleId/suppliers': 'business.suppliers.manage',
  'GET /api/business/admin/modules/:moduleId/suppliers/:supplierId': 'business.suppliers.view',

  'GET /api/business/admin/modules/:moduleId/purchase-orders': 'business.suppliers.view',
  'POST /api/business/admin/modules/:moduleId/purchase-orders': 'business.procurement.request',
  'GET /api/business/admin/modules/:moduleId/purchase-orders/:orderId': 'business.suppliers.view',
  'POST /api/business/admin/modules/:moduleId/purchase-orders/:orderId/submit': 'business.procurement.request',
  'POST /api/business/admin/modules/:moduleId/purchase-orders/:orderId/approve': 'business.procurement.approve',
  'POST /api/business/admin/modules/:moduleId/purchase-orders/:orderId/receive': 'business.inventory.manage',

  'GET /api/business/admin/modules/:moduleId/customers': 'business.customers.view',
  'POST /api/business/admin/modules/:moduleId/customers': 'business.customers.edit',
  'GET /api/business/admin/modules/:moduleId/customers/:customerId': 'business.customers.view',
  'POST /api/business/admin/modules/:moduleId/customers/:customerId/notes': 'business.customers.notes',

  'GET /api/business/admin/modules/:moduleId/followups': 'business.customers.view',
  'POST /api/business/admin/modules/:moduleId/followups': 'business.customers.edit',
  'POST /api/business/admin/modules/:moduleId/followups/:followupId/complete': 'business.customers.edit',

  'GET /api/business/admin/modules/:moduleId/orders': 'business.orders.confirm',
  'POST /api/business/admin/modules/:moduleId/orders': 'business.orders.confirm',
  'GET /api/business/admin/modules/:moduleId/orders/:orderId': 'business.orders.confirm',
  'POST /api/business/admin/modules/:moduleId/orders/:orderId/allocate': 'business.stock.transfer',
  'POST /api/business/admin/modules/:moduleId/orders/:orderId/status': 'business.orders.fulfil',
  'POST /api/business/admin/modules/:moduleId/orders/:orderId/fulfil': 'business.orders.fulfil',
  'POST /api/business/admin/modules/:moduleId/orders/:orderId/schedule': 'business.orders.fulfil',
  'POST /api/business/admin/modules/:moduleId/schedules/:scheduleId/advance': 'business.orders.fulfil',

  'GET /api/business/admin/modules/:moduleId/support': 'business.aftersales.manage',
  'POST /api/business/admin/modules/:moduleId/support': 'business.aftersales.manage',
  'POST /api/business/admin/modules/:moduleId/support/:supportId/status': 'business.aftersales.manage',
  'GET /api/business/admin/modules/:moduleId/warranties': 'business.aftersales.manage',
  // Recording a term is aftersales work; *confirming* coverage is `warranty.manage`,
  // which Technical Support does not hold. Promising cover is a commercial commitment.
  'POST /api/business/admin/modules/:moduleId/warranties': 'business.warranty.manage',
  'POST /api/business/admin/modules/:moduleId/warranties/:warrantyId/confirm': 'business.warranty.manage',

  'GET /api/business/admin/modules/:moduleId/reports/operations': 'business.reports.view',

  // --- Phase 10: financial management ---------------------------------------
  // The permission split is the audit control. Reading money, issuing a demand, recording a
  // receipt, recording a cost, deciding a cost and exporting data are five different
  // authorities, because they are five different acts with five different consequences.
  'GET /api/business/admin/modules/:moduleId/finance': 'business.financials.view',
  'GET /api/business/admin/modules/:moduleId/finance/profit-loss': 'business.financials.view',
  'GET /api/business/admin/modules/:moduleId/finance/period-comparison': 'business.financials.view',
  'GET /api/business/admin/modules/:moduleId/finance/reports/:kind': 'business.financials.view',
  // Taking financial records out of the building is a separate, sensitive grant.
  'GET /api/business/admin/modules/:moduleId/finance/export/:kind': 'business.financials.export',

  'GET /api/business/admin/modules/:moduleId/invoices': 'business.financials.view',
  'GET /api/business/admin/modules/:moduleId/invoices/:invoiceId': 'business.financials.view',
  // Issuing a demand for money carries `invoices.create`, not `financials.view`. Seeing a
  // figure and demanding it are different.
  'POST /api/business/admin/modules/:moduleId/invoices': 'business.invoices.create',
  'POST /api/business/admin/modules/:moduleId/invoices/:invoiceId/issue': 'business.invoices.create',
  'POST /api/business/admin/modules/:moduleId/invoices/:invoiceId/void': 'business.invoices.create',

  'GET /api/business/admin/modules/:moduleId/payments': 'business.financials.view',
  'POST /api/business/admin/modules/:moduleId/payments': 'business.payments.record',
  'POST /api/business/admin/modules/:moduleId/payments/:paymentId/reverse': 'business.payments.record',

  'GET /api/business/admin/modules/:moduleId/expenses': 'business.financials.view',
  'POST /api/business/admin/modules/:moduleId/expenses': 'business.expenses.record',
  'GET /api/business/admin/modules/:moduleId/expense-categories': 'business.financials.view',
  'POST /api/business/admin/modules/:moduleId/expense-categories': 'business.expenses.record',
  // Deciding whether a recorded cost is legitimate is oversight, so it sits behind
  // `financials.view` rather than `expenses.record`. Whoever entered it may not approve it.
  'POST /api/business/admin/modules/:moduleId/expenses/:expenseId/decision': 'business.financials.view',
  'POST /api/business/admin/modules/:moduleId/expenses/:expenseId/reverse': 'business.financials.view',

  'GET /api/business/admin/modules/:moduleId/outstanding': 'business.financials.view',

  // The consolidated view is not scoped to a module, so a per-module capability would be the
  // wrong shape: the whole point is that it spans them. It is gated by `requirePhantom`, an
  // identity check rather than a capability, which is the same posture as
  // `module-capabilities` above. The value here is therefore the closest capability a reader
  // can check against, and the centre suite lists this route among the identity-gated ones.
  'GET /api/business/admin/finance/consolidated': 'business.financials.view',
} as const satisfies Record<string, BusinessCapability>;
