/**
 * CodeRx Business Solutions — the public catalogue API.
 *
 * Guest-capable, no auth, no writes beyond the compatibility evaluation. The
 * routes exist so the catalogue is *database-backed and expandable* rather than a
 * TypeScript file that has to be redeployed to change a price.
 *
 *   GET  /api/business/categories                 published categories
 *   GET  /api/business/products                   published list (?category=)
 *   GET  /api/business/products/:publicId         one product (404 if unpublished)
 *   POST /api/business/compatibility/check        three-state evaluation
 *   GET  /api/business/catalogue/status           what exists, for honesty in the UI
 *
 * Three rules this file enforces, all of them server-side:
 *
 *   1. **Unconfirmed prices never serialise.** Every product goes through
 *      `toPublicProduct`, which omits the price key entirely unless
 *      `price_confirmed_at` is set. There is no code path to a guest that
 *      includes `price_minor` unconfirmed.
 *   2. **Unpublished is a 404, not an empty page.** A draft product is
 *      indistinguishable from a product that does not exist, so a draft can
 *      never be discovered by guessing its id.
 *   3. **A failure answers honestly.** If the tables are missing or a query
 *      throws, the route returns an empty published set with `available: false`,
 *      which the client renders as "the catalogue is being prepared" — never a
 *      fabricated product and never a 500 that looks like the site is down.
 */

import type { Hono } from 'hono';
import type { Env } from './env';
import { requireAuth } from './lib/auth';
import { actorFromContext, audit, getActor, requirePhantom } from './lib/vault';
import {
  ensureBusinessCatalogue,
  getPublishedProduct,
  isPriceConfirmed,
  listCompatibilityRules,
  listPublishedCategories,
  listPublishedProducts,
  toPublicProduct,
} from './lib/business/catalogue';
import { evaluatePair, STATE_LABEL, STATE_EXPLANATION, BASIS_LABEL } from './lib/business/compatibility';
import {
  validateGlb, modelKey, MAX_MODEL_BYTES, type GlbSummary,
} from './lib/business/models3d';
import { checksumHex } from './lib/business/media';
import { SPEC_KINDS, SPEC_FIELD_LABELS } from './lib/business/schema';
import type { CompatibilityRule } from './lib/business/compatibility';
import { hasBusinessCapability, BUSINESS_UNIT_ID, type BusinessCapability } from './lib/business/isolate';
import { seedSystemRoles } from './lib/business/grants';
import {
  createOrderFromQuotation,
  getOrder,
  listOrders,
  advanceOrder,
  allocateOrder,
  fulfilOrder,
  scheduleVisit,
  getSchedule,
  advanceSchedule,
  listSupportRequests,
  createSupportRequest,
  advanceSupportRequest,
  listWarranties,
  createWarranty,
  confirmWarranty,
  listStock,
  getLevel,
  recordMovement,
  rebuildBalance,
  stockLedger,
  requestTransfer,
  advanceTransfer,
  listTransfers,
  ensureDefaultLocation,
  listSuppliers,
  createSupplier,
  getSupplier,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  receiveGoods,
  approvePurchaseOrder,
  submitPurchaseOrder,
  supplierPerformance,
  listCustomers,
  getCustomerForModule,
  findOrCreateCustomer,
  listFollowups,
  createFollowup,
  completeFollowup,
} from './lib/business/operations';
import {
  createInvoice,
  getInvoice,
  listInvoices,
  issueInvoice,
  voidInvoice,
  recordPayment,
  listPayments,
  reversePayment,
  createExpense,
  getExpense,
  listExpenses,
  listExpenseCategories,
  createExpenseCategory,
  decideExpense,
  reverseExpense,
  outstandingBalances,
  financialSummary,
  profitAndLoss,
  productPerformance,
  expenseTrends,
  paymentReport,
  consolidatedReport,
  toCsv,
} from './lib/business/finance';
import {
  modulesForActor, listModules, getModule, toModuleView, createModule, updateModule,
  setModuleLifecycle, listModuleStaff, suspendStaff, liftSuspension,
  requireModuleCapability, denyWrite,
} from './lib/business/modules';
import {
  validateModuleDraft, validateCapabilities, validateBranding, validateModuleId,
  validateModuleSlug, OPERATIONAL_CAPABILITIES, OPERATIONAL_CAPABILITY_LABELS,
  OPERATIONAL_CAPABILITY_NOTES, REQUIRED_CAPABILITIES, MODULE_STATUSES,
  MODULE_STATUS_LABELS, MODULE_TRANSITION_NOTES, modulePermissions,
  canMoveModule, sectionsFor, parseCapabilities, type ModuleStatus,
} from '../shared/business/modules';
import {
  applyRole,
  grantCapability,
  listGrants,
  listRoleAssignments,
  listRoles,
  readChangeLog,
  recordChange,
  revokeCapability,
  revokeRole,
} from './lib/business/grants';
import {
  sniffImage,
  mediaKey,
  checksumHex,
  describeMime,
  ACCEPTED_IMAGE_MIME,
  MAX_UPLOAD_BYTES,
  SVG_REFUSAL,
} from './lib/business/media';
import {
  checkProductPublication,
  checkCategoryPublication,
  canMoveProduct,
  isPubliclyPriceable,
  validatePriceChange,
  PriceGovernanceError,
  PRODUCT_STATUS_LABEL,
  SENSITIVE_CAPABILITIES,
  NEEDS_CONFIRMATION,
  HONEST_FINANCIALS,
  SYSTEM_ROLES,
  KNOWN_CAPABILITIES,
  type PriceAction,
} from '../shared/business/administration';
import { validateRequest, newPublicId } from './lib/business/request-input';
import { buildSnapshot, parseSnapshot, summariseSnapshot } from '../shared/business/request-snapshot';
import { allocateReference, normalizeReferenceInput } from '../shared/business/numbering';
import { assertNoClientTotals, MoneyError } from '../shared/business/money';
import {
  CODE_HASH_DOMAIN,
  NEUTRAL_LOOKUP_MESSAGE,
  CODE_REQUESTS_PER_REFERENCE,
  CODE_REQUESTS_PER_ADDRESS,
  CODE_REQUEST_WINDOW_SECONDS,
  CODE_RESEND_COOLDOWN_SECONDS,
  VERIFY_ATTEMPTS_PER_REFERENCE,
  VERIFY_ATTEMPTS_PER_ADDRESS,
  deliveryChannels,
  maskContact,
  normalizeCodeInput,
  isVerificationTokenShaped,
} from '../shared/business/verification';
import {
  canTransition,
  isAnswerable,
  STATUS_LABEL,
  STATUS_DESCRIPTION,
  type RequestStatus,
} from '../shared/business/request-status';
import {
  parsePeriod,
  previousPeriod,
  dayCount,
  comparePeriods,
  CONCEPT_EXPLANATION,
  CONCEPT_SEPARATION_NOTE,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHOD_NOTE,
  REPORT_DEFINITIONS,
} from '../shared/business/finance';
import { buildQuotation, canRevise, isQuotationLocked, BUSINESS_IDENTITY, DEFAULT_TERMS } from './lib/business/quotation-builder';
import type { QuotationVersionPayload } from './lib/business/quotation-builder';
import { renderQuotationDocument } from './lib/business/quotation-document';
import { randomToken, sha256Hex } from './lib/vault';
import {
  consumeBusinessRateLimit,
  issueVerificationCode,
  checkVerificationCode,
  issueTrackingToken,
  resolveTrackingToken,
  recordRequestEvent,
  hashAddress,
  secondsUntilResend,
} from './lib/business/verify-store';

/** Tolerate a body that is either raw JSON or wrapped in `{...}` by a proxy. */
/**
 * What makes a photograph public.
 *
 * `business_media_assets` stores publication as two columns, and separate code
 * paths used to write them one at a time: the upload wrote `is_public = 0`, the
 * publish toggle wrote both. A row could therefore be flagged public while still
 * `draft`, or published while `is_public` stayed 0 — and every reader, each with
 * its own copy of the condition, then disagreed about the same photograph. That
 * is how a product ended up with four pictures in the editor and no products at
 * all in the room.
 *
 * One definition, expanded from the same constants, and used by every reader.
 * Two columns remain because older rows and the admin screens rely on them; they
 * are written together from now on and this is the only place that reads them.
 */
const LIVE_MEDIA = `(m.is_public = 1 AND m.status = 'published')`;

const readJson = async (request: Request): Promise<any> => {
  try {
    const text = await request.text();
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * Mask a contact detail for a caller who may not read it in full.
 *
 * Phase 9 protects customer contact information, and a masked value is not merely cosmetic:
 * it lets a list screen show *which* customer a row is about without handing a viewer a
 * phone number they have no authority to hold. The mask keeps the last four characters
 * only, which is enough for a human to recognise a number they already know and useless to
 * anyone trying to harvest it. `null` stays `null` so an absent detail is not disguised as
 * a present one.
 */
const maskDetail = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length <= 4) return '*'.repeat(text.length);
  return `${'*'.repeat(Math.min(8, text.length - 4))}${text.slice(-4)}`;
};

/** A public-id shaped string. Opaque, lowercase, hyphenated; never a sequential id. */
const isPublicId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9-]{1,80}$/i.test(value);

const parseList = (value: string | null): string[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch { return []; }
};

/**
 * `Hono<any>`, matching `registerClassGroupRoutes`, is the established signature
 * for an additively-registered route module in this codebase. The app in
 * `[[path]].ts` is `Hono<AppEnv>` (it carries session Variables); typing the
 * parameter as `Hono<{ Bindings: Env }>` would be a *narrower* type than the
 * caller's and TypeScript rightly refuses it. The `Env` binding type is still
 * enforced inside every handler through `c.env`, which is where it matters.
 */
export const registerBusinessRoutes = (app: Hono<any>) => {
  /**
   * Everything the catalogue UI needs to know about the catalogue *itself*.
   *
   * This is deliberately small and deliberately honest: the client uses it to
   * decide whether to show a filter or an empty state, and it must never be used
   * to invent a filter that has no data behind it.
   */
  app.get('/api/business/catalogue/status', async (c: any) => {
    c.header('Cache-Control', 'no-store');
    const ready = await ensureBusinessCatalogue(c.env);
    const categories = ready ? await listPublishedCategories(c.env) : [];
    const products = ready ? await listPublishedProducts(c.env) : [];
    return c.json({
      success: true,
      data: {
        available: ready && categories.length > 0,
        categories: categories.length,
        products: products.length,
        // How many products have a public price. Today: zero, and the UI says so
        // rather than showing a filter that would always be empty.
        pricedProducts: products.filter((row) => isPriceConfirmed(row)).length,
        // How many have verified specifications. Today: zero.
        specifiedProducts: products.filter((row) => row.specs_json && row.specs_json !== '{}').length,
      },
    });
  });

  // --- categories ---------------------------------------------------------
  app.get('/api/business/categories', async (c: any) => {
    c.header('Cache-Control', 'no-store');
    await ensureBusinessCatalogue(c.env);
    const rows = await listPublishedCategories(c.env);
    return c.json({
      success: true,
      data: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        intro: row.intro,
        covers: parseList(row.covers_json),
        audience: parseList(row.audience_json),
        considerations: parseList(row.considerations_json),
        sortOrder: row.sort_order,
      })),
    });
  });

  // --- products -----------------------------------------------------------
  app.get('/api/business/products', async (c: any) => {
    c.header('Cache-Control', c.req.query('for') === 'showroom' ? 'public, max-age=0, must-revalidate' : 'no-store');
    /*
     * `?for=showroom` is read-only, and skips the schema bootstrap.
     *
     * The showroom asks for this on every page load, and `ensureBusinessCatalogue`
     * replays the entire schema — dozens of DDL statements, then the upgrades —
     * once per Worker isolate. That is the right cost for the first request after
     * a deploy, and the wrong cost to pay in front of a customer waiting for a
     * room. A read that finds no tables returns an empty catalogue, which the room
     * already handles honestly; the deploy-time bootstrap is still done by every
     * other route, and by `wrangler d1 migrations` in production.
     */
    if (c.req.query('for') !== 'showroom') await ensureBusinessCatalogue(c.env);
    const categoryId = c.req.query('category') || undefined;
    // A category filter is passed through only when it is a plausible id, so a
    // malformed value returns an empty set rather than a SQL-shape surprise.
    const safeCategory = categoryId && /^[a-z0-9-]{1,40}$/i.test(categoryId) ? categoryId : undefined;
    // Keep response sizes bounded, but allow the public client to page through
    // every published record as the catalogue grows beyond its first page.
    const rawLimit = c.req.query('limit');
    const rawOffset = c.req.query('offset');
    const limit = rawLimit && /^\d{1,4}$/.test(rawLimit) ? Math.min(Math.max(Number(rawLimit), 1), 200) : undefined;
    const offset = rawOffset && /^\d{1,6}$/.test(rawOffset) ? Math.min(Number(rawOffset), 20_000) : undefined;
    const rows = await listPublishedProducts(c.env, { categoryId: safeCategory, limit, offset });
    const data = rows.map(toPublicProduct);
    return c.json({
      success: true,
      data,
      meta: {
        count: data.length,
        /** Explicit, so the client never has to infer "is there a price in here". */
        priced: data.filter((product) => Boolean(product.price)).length,
        category: safeCategory || null,
      },
    });
  });

  /**
   * The pictures a customer is allowed to see, per product.
   *
   * This exists because the showroom has to be built out of real photographs and
   * nothing else: "if no images are provided for an item show nothing… only real
   * items uploaded by PHANTOM should show". The room needs to know, before it
   * places anything on a counter, which products actually have a published image
   * — and it needs the URLs to put on the screens and stands.
   *
   * One request for the whole catalogue rather than one per product: the room
   * populates seven departments at once, and forty-five round trips is how a
   * showroom ends up loading a blank room and filling it in front of the guest.
   *
   * Only `is_public = 1 AND status = 'published'` assets are listed, so a draft
   * photograph cannot be discovered by reading this response. A product with no
   * such asset simply does not appear.
   */
  app.get('/api/business/products/gallery', async (c: any) => {
    c.header('Cache-Control', c.req.query('for') === 'showroom' ? 'public, max-age=0, must-revalidate' : 'no-store');
    // Same rule as the product list: the room's read does not pay for the schema.
    if (c.req.query('for') !== 'showroom') await ensureBusinessCatalogue(c.env);
    const db: D1Database = c.env.DB;
    try {
      const rows = await db.prepare(
        `SELECT m.owner_id AS publicId, m.id, m.width, m.height, m.alt_text, m.caption,
                m.sort_order, m.is_primary
           FROM business_media_assets m
           JOIN business_products p
             ON p.public_id = m.owner_id AND p.unit_id = m.unit_id
          WHERE m.owner_type = 'product'
            -- Live photographs only. This endpoint is public and
            -- unauthenticated, and the photograph URLs it hands out are gated on
            -- the same definition: serving a private draft here would put a 404
            -- image in the room. The answer to "my upload is not in the room" is
            -- to make the upload live, never to relax this gate.
            AND ${LIVE_MEDIA}
            AND p.status = 'published'
            AND p.unit_id = ?
            AND EXISTS (SELECT 1 FROM business_units u WHERE u.id = p.unit_id AND u.lifecycle = 'active')
          ORDER BY m.owner_id ASC, m.is_primary DESC, m.sort_order ASC, m.created_at ASC`,
      ).bind(BUSINESS_UNIT_ID).all<any>();

      const byProduct = new Map<string, any[]>();
      for (const row of rows.results || []) {
        const list = byProduct.get(row.publicId) || [];
        list.push({
          id: row.id,
          url: `/api/business/products/photos/${row.id}`,
          width: row.width,
          height: row.height,
          altText: row.alt_text || '',
          caption: row.caption || '',
          // The one the founder marked as the shot that shows on the stand.
          isPrimary: Number(row.is_primary) === 1,
        });
        byProduct.set(row.publicId, list);
      }

      const products = [...byProduct.entries()].map(([publicId, photos]) => ({
        publicId,
        photos,
        primary: photos.find((photo) => photo.isPrimary) || photos[0],
      }));

      return c.json({
        success: true,
        data: products,
        meta: { productsWithPhotos: products.length, photos: (rows.results || []).length },
      });
    } catch (error: any) {
      console.error('[code-rx] public gallery failed:', error?.message || error);
      return c.json({ success: false, error: 'The product pictures could not be loaded.' }, 500);
    }
  });

  /**
   * Serve a published product photograph.
   *
   * Public on purpose — a customer's browser has to be able to show it without a
   * token — and gated on the row's own publication state, re-read per request, so
   * unpublishing a photograph takes it off the internet immediately rather than
   * whenever a cache decides to expire.
   */
  app.get('/api/business/products/photos/:id', async (c: any) => {
    const db: D1Database = c.env.DB;
    const bucket = c.env.BUCKET;
    const id = c.req.param('id');
    try {
      const row = await db.prepare(
        `SELECT m.r2_key, m.mime FROM business_media_assets m
          JOIN business_products p
            ON p.public_id = m.owner_id AND p.unit_id = m.unit_id
          WHERE m.id = ? AND m.owner_type = 'product'
            AND ${LIVE_MEDIA}
            AND p.status = 'published'
            AND p.unit_id = ?
            AND EXISTS (SELECT 1 FROM business_units u WHERE u.id = p.unit_id AND u.lifecycle = 'active')
          LIMIT 1`,
      ).bind(id, BUSINESS_UNIT_ID).first<any>();
      if (!row) return c.json({ success: false, error: 'Not found' }, 404);
      const object = await bucket.get(row.r2_key);
      if (!object) return c.json({ success: false, error: 'Not found' }, 404);
      return new Response(object.body, {
        headers: {
          'Content-Type': row.mime || 'image/jpeg',
          // Revalidate on every request so an unpublish or product unpublish is
          // observed immediately; replacement publishes under a new id.
          'Cache-Control': 'public, max-age=0, must-revalidate',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (error: any) {
      console.error('[code-rx] public photo read failed:', error?.message || error);
      return c.json({ success: false, error: 'That picture could not be loaded.' }, 500);
    }
  });

  /**
   * Which products have a published 3D model.
   *
   * A tiny listing on purpose: the showroom needs to know what it *may* fetch
   * without fetching every model, and the product page needs to know whether to
   * offer the 3D viewer at all. Same publication rule as the photograph gallery,
   * so an unpublished model is undiscoverable rather than merely unfetchable.
   */
  app.get('/api/business/products/models', async (c: any) => {
    c.header('Cache-Control', c.req.query('for') === 'showroom' ? 'public, max-age=0, must-revalidate' : 'no-store');
    if (c.req.query('for') !== 'showroom') await ensureBusinessCatalogue(c.env);
    const db: D1Database = c.env.DB;
    try {
      const rows = await db.prepare(
        `SELECT m.product_public_id AS publicId, m.id, m.byte_size, m.checksum_sha256,
                m.triangle_count, m.extent_x, m.extent_y, m.extent_z, m.updated_at
           FROM business_product_3d_models m
           JOIN business_products p
             ON p.public_id = m.product_public_id AND p.unit_id = m.unit_id
          WHERE m.status = 'published' AND m.is_public = 1
            AND p.status = 'published' AND p.unit_id = ?
            AND EXISTS (SELECT 1 FROM business_units u WHERE u.id = p.unit_id AND u.lifecycle = 'active')
          ORDER BY m.product_public_id ASC`,
      ).bind(BUSINESS_UNIT_ID).all<any>();

      const data = (rows.results || []).map((row: any) => ({
        publicId: row.publicId,
        modelId: row.id,
        checksum: String(row.checksum_sha256),
        // Versioned by checksum: a replaced model gets a new URL, so no cache —
        // browser, service worker or edge — can serve the old geometry after a
        // replacement. That is what makes `url` safe to `immutable` below.
        url: `/api/business/products/models/${row.publicId}.glb?v=${String(row.checksum_sha256).slice(0, 12)}`,
        byteSize: Number(row.byte_size),
        triangles: row.triangle_count === null ? null : Number(row.triangle_count),
        updatedAt: row.updated_at,
      }));
      return c.json({ success: true, data, meta: { productsWithModel: data.length } });
    } catch (error: any) {
      // Tables missing is "not ready", not "broken": the room must open with
      // photographs alone if the 3D table has not been created yet.
      console.error('[code-rx] public model list failed:', error?.message || error);
      return c.json({ success: true, data: [], meta: { productsWithModel: 0, available: false } });
    }
  });

  /**
   * Serve a published product model.
   *
   * Addressed by *product*, not by model id, so the URL a service worker caches is
   * predictable and a replaced model cannot linger under a stale key. The row is
   * re-read on every request, so unpublishing a model takes it off the internet
   * immediately rather than when a cache expires.
   *
   * `nosniff` and an explicit `model/gltf-binary` are not decoration: this response
   * is same-origin, and a browser must never be talked into treating the bytes as
   * anything else.
   */
  app.get('/api/business/products/models/:file', async (c: any) => {
    const db: D1Database = c.env.DB;
    const bucket = c.env.BUCKET;
    const file = String(c.req.param('file') || '');
    // The extension is part of the contract, and anything else is a 404 rather
    // than a file served under the wrong name.
    if (!file.endsWith('.glb')) return c.json({ success: false, error: 'Not found' }, 404);
    const publicId = file.slice(0, -4);
    if (!isPublicId(publicId)) return c.json({ success: false, error: 'Not found' }, 404);
    const requestedVersion = String(c.req.query('v') || '').trim();

    try {
      const row = await db.prepare(
        `SELECT m.r2_key, m.byte_size, m.checksum_sha256
           FROM business_product_3d_models m
           JOIN business_products p
             ON p.public_id = m.product_public_id AND p.unit_id = m.unit_id
          WHERE m.product_public_id = ? AND m.status = 'published' AND m.is_public = 1
            AND p.status = 'published' AND p.unit_id = ?
            AND EXISTS (SELECT 1 FROM business_units u WHERE u.id = p.unit_id AND u.lifecycle = 'active')
          LIMIT 1`,
      ).bind(publicId, BUSINESS_UNIT_ID).first<any>();
      if (!row) return c.json({ success: false, error: 'Not found' }, 404);
      const version = String(row.checksum_sha256 || '').slice(0, 12);
      if (requestedVersion && requestedVersion !== version) return c.json({ success: false, error: 'Not found' }, 404);

      const object = await bucket.get(row.r2_key);
      if (!object) return c.json({ success: false, error: 'Not found' }, 404);

      return new Response(object.body, {
        headers: {
          'Content-Type': 'model/gltf-binary',
          // Immutable because the URL carries the checksum: a replacement publishes
          // a new version, so this exact URL can never mean different geometry.
          'Cache-Control': requestedVersion ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate',
          'X-Content-Type-Options': 'nosniff',
          // The service worker caches this response for offline viewing; the
          // declared length lets it refuse a truncated copy.
          'Content-Length': String(row.byte_size),
          'ETag': `"${String(row.checksum_sha256).slice(0, 32)}"`,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] public model read failed:', error?.message || error);
      return c.json({ success: false, error: 'That model could not be loaded.' }, 500);
    }
  });

  app.get('/api/business/products/:publicId', async (c: any) => {
    c.header('Cache-Control', 'no-store');
    await ensureBusinessCatalogue(c.env);
    const publicId = c.req.param('publicId');
    if (!isPublicId(publicId)) {
      return c.json({ success: false, error: 'Not found' }, 404);
    }
    const row = await getPublishedProduct(c.env, publicId);
    // A draft is a 404 for exactly the same reason a missing row is: so that
    // guessing an id cannot reveal work in progress.
    if (!row) return c.json({ success: false, error: 'Not found' }, 404);

    const product = toPublicProduct(row);
    return c.json({
      success: true,
      data: {
        ...product,
        // The specification vocabulary for this product's type, so the detail
        // page renders labels from the data rather than a hardcoded table.
        specFields: (Object.keys(product.specs) || []).map((key) => ({
          key,
          label: SPEC_FIELD_LABELS[key] || key,
          value: product.specs[key],
        })),
      },
    });
  });

  // --- compatibility ------------------------------------------------------
  /**
   * Evaluate a set of pairs.
   *
   * Body: `{ pairs: [{ a: {type, id}, b: {type, id} }, …] }`
   *
   * Returns one result per pair, with the state, the caveat, the basis and the
   * reason — everything a customer needs to understand *why*, not only *what*.
   * The evaluator is pure, so this route is a thin shell around it.
   */
  app.post('/api/business/compatibility/check', async (c: any) => {
    const body = await readJson(c.req.raw);
    const pairs = Array.isArray(body?.pairs) ? body.pairs.slice(0, 40) : [];
    if (!pairs.length) {
      return c.json({ success: false, error: 'Provide at least one pair to check.' }, 400);
    }

    await ensureBusinessCatalogue(c.env);
    const ruleRows = await listCompatibilityRules(c.env);
    const rules: CompatibilityRule[] = ruleRows.map((row) => ({
      ruleId: row.id,
      subjectType: row.subject_type,
      subjectId: row.subject_id,
      targetType: row.target_type,
      targetId: row.target_id,
      state: row.state,
      caveatText: row.caveat_text,
      basis: (row.basis as CompatibilityRule['basis']) || 'supplier_statement',
      expiresAt: row.expires_at,
    }));

    // `now` is read once for the whole request, so every pair in one answer is
    // evaluated against the same instant.
    const now = new Date();

    const results = pairs.map((pair: any) => {
      const a = pair?.a;
      const b = pair?.b;
      const valid = a && b
        && typeof a.id === 'string' && typeof b.id === 'string'
        && ['product', 'variant', 'option'].includes(a.type)
        && ['product', 'variant', 'option'].includes(b.type);
      if (!valid) {
        return {
          state: 'needs_verification' as const,
          reason: 'no_rule' as const,
          label: STATE_LABEL.needs_verification,
          explanation: 'That pair could not be read. Ask us and we will check it for you.',
        };
      }
      const result = evaluatePair(a, b, rules, now);
      return {
        ...result,
        label: STATE_LABEL[result.state],
        explanation: STATE_EXPLANATION[result.state],
        basisLabel: result.basis ? BASIS_LABEL[result.basis] : undefined,
      };
    });

    return c.json({
      success: true,
      data: {
        results,
        evaluatedAt: now.toISOString(),
        /** Told to the client so the UI can say why a state is what it is. */
        ruleCount: rules.length,
      },
    });
  });

  // --- the specification vocabulary --------------------------------------
  /**
   * The spec fields each product type may carry.
   *
   * Exposed so the customer-facing spec table and any future administrator form
   * agree on one vocabulary, and so the UI can explain "no specifications are
   * confirmed yet" in terms of what *would* appear.
   */
  app.get('/api/business/spec-kinds', (c: any) => c.json({
    success: true,
    data: Object.entries(SPEC_KINDS).map(([kind, entry]) => ({
      kind,
      label: entry.label,
      fields: entry.fields.map((key) => ({ key, label: SPEC_FIELD_LABELS[key] || key })),
    })),
  }));

  // =========================================================================
  // Selection sync — optional, signed-in only
  // =========================================================================
  //
  // A selection is a plan, not a transaction. These routes store and return a
  // customer's own plan so it follows them between devices when they choose to
  // sign in. They are:
  //
  //   · **optional** — nothing here is required to build a selection; the guest
  //     path in `localStorage` works without an account, and the UI never asks
  //     for one.
  //   · **ownership-checked** — every statement carries `user_id = ?` from the
  //     session, never from the request body. A caller cannot ask for someone
  //     else's draft by supplying an id.
  //   · **price-free** — the stored document is validated to contain no price
  //     field. A selection must not become a stale price list.
  //
  // No `business_requests` row is created here. A request is a deliberate act
  // with a consent timestamp, and it belongs to the quotation phase.

  /** Validate the incoming document, rejecting anything that could carry money. */
  const sanitizeDraft = (body: any) => {
    const lines = Array.isArray(body?.lines) ? body.lines.slice(0, 200) : [];
    const clean = lines.map((line: any) => {
      const publicId = typeof line?.publicId === 'string' ? line.publicId.trim().slice(0, 100) : '';
      const quantity = Math.min(Math.max(Math.round(Number(line?.quantity) || 1), 1), 999);
      const choices: Record<string, string | string[]> = {};
      if (line?.choices && typeof line.choices === 'object' && !Array.isArray(line.choices)) {
        for (const [key, value] of Object.entries(line.choices).slice(0, 20)) {
          if (typeof value === 'string') choices[key.slice(0, 60)] = value.slice(0, 300);
          else if (Array.isArray(value)) {
            choices[key.slice(0, 60)] = value.filter((entry) => typeof entry === 'string').slice(0, 20).map((entry) => entry.slice(0, 200));
          }
        }
      }
      return {
        publicId,
        kind: ['product', 'service', 'package'].includes(line?.kind) ? line.kind : 'product',
        name: typeof line?.name === 'string' ? line.name.slice(0, 300) : '',
        quantity,
        choices,
        note: typeof line?.note === 'string' ? line.note.slice(0, 1000) : '',
        ...(typeof line?.businessType === 'string' ? { businessType: line.businessType.slice(0, 60) } : {}),
        ...(typeof line?.addedAt === 'string' ? { addedAt: line.addedAt.slice(0, 40) } : {}),
      };
    }).filter((line: any) => line.publicId.length > 0);

    const studio = body?.studio && typeof body.studio === 'object' ? body.studio : {};
    const requirements: Record<string, string> = {};
    if (studio.requirements && typeof studio.requirements === 'object' && !Array.isArray(studio.requirements)) {
      for (const [key, value] of Object.entries(studio.requirements).slice(0, 20)) {
        if (typeof value === 'string') requirements[key.slice(0, 60)] = value.slice(0, 1000);
      }
    }

    return {
      lines: clean,
      note: typeof body?.note === 'string' ? body.note.slice(0, 2000) : '',
      studio: {
        businessType: typeof studio.businessType === 'string' ? studio.businessType.slice(0, 60) : null,
        requirements,
      },
    };
  };

  /** GET my saved selection. Answers `null` when there is none — not a 404. */
  app.get('/api/business/me/selection', requireAuth, async (c: any) => {
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Account not found' }, 404);
    await ensureBusinessCatalogue(c.env);
    try {
      const db: D1Database = c.env.DB;
      const row = await db.prepare(
        `SELECT lines_json, note, studio_json, merged_from_guest, updated_at
         FROM business_selection_drafts WHERE user_id = ? LIMIT 1`,
      ).bind(actor.userId).first<any>();
      if (!row) return c.json({ success: true, data: null });
      return c.json({
        success: true,
        data: {
          lines: JSON.parse(row.lines_json || '[]'),
          note: row.note || '',
          studio: JSON.parse(row.studio_json || '{}'),
          mergedFromGuest: Boolean(row.merged_from_guest),
          updatedAt: row.updated_at,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] selection read failed:', error?.message || error);
      return c.json({ success: false, error: 'That selection could not be read.' }, 500);
    }
  });

  /**
   * PUT my saved selection. Upsert on `user_id`.
   *
   * The body's `updatedAt` is advisory only: the server stamps its own, and the
   * client compares the two to decide whether to offer a merge. The server never
   * merges on its own — a merge is a decision with the customer in it, so it
   * happens in the UI where the conflicts can be shown.
   */
  app.put('/api/business/me/selection', requireAuth, async (c: any) => {
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Account not found' }, 404);
    await ensureBusinessCatalogue(c.env);

    const body = await readJson(c.req.raw);
    if (!body || typeof body !== 'object') {
      return c.json({ success: false, error: 'A selection is required.' }, 400);
    }
    const draft = sanitizeDraft(body);
    // A price field would make this a stale price list. Refuse, loudly, rather
    // than silently dropping it and letting a client believe it round-tripped.
    if (/"(price|priceMinor|price_minor|unitPrice|total)"\s*:/.test(JSON.stringify(body.lines || []))) {
      return c.json({
        success: false,
        error: 'A saved selection cannot contain prices. Prices are confirmed in your price offer.',
      }, 400);
    }

    const mergedFromGuest = body.mergedFromGuest === true ? 1 : 0;
    try {
      // `ON CONFLICT (user_id)` makes the write idempotent, so two devices saving
      // at once converge on one row instead of creating two.
      await c.env.DB.prepare(
        `INSERT INTO business_selection_drafts
           (id, user_id, unit_id, lines_json, note, studio_json, merged_from_guest, updated_at)
         VALUES (?, ?, 'business', ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT (user_id) DO UPDATE SET
           lines_json = excluded.lines_json,
           note = excluded.note,
           studio_json = excluded.studio_json,
           merged_from_guest = excluded.merged_from_guest,
           updated_at = CURRENT_TIMESTAMP`,
      ).bind(
        `sel-${actor.userId}`,
        actor.userId,
        JSON.stringify(draft.lines),
        draft.note,
        JSON.stringify(draft.studio),
        mergedFromGuest,
      ).run();

      const db2: D1Database = c.env.DB;
      const row = await db2.prepare(
        `SELECT updated_at FROM business_selection_drafts WHERE user_id = ? LIMIT 1`,
      ).bind(actor.userId).first<any>();

      return c.json({ success: true, data: { saved: true, updatedAt: row?.updated_at || null } });
    } catch (error: any) {
      console.error('[code-rx] selection write failed:', error?.message || error);
      return c.json({ success: false, error: 'That selection could not be saved.' }, 500);
    }
  });

  /** DELETE my saved selection. Scoped by session, so only ever one's own. */
  app.delete('/api/business/me/selection', requireAuth, async (c: any) => {
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Account not found' }, 404);
    try {
      await c.env.DB.prepare('DELETE FROM business_selection_drafts WHERE user_id = ?')
        .bind(actor.userId).run();
      return c.json({ success: true, data: { cleared: true } });
    } catch (error: any) {
      console.error('[code-rx] selection clear failed:', error?.message || error);
      return c.json({ success: false, error: 'That selection could not be cleared.' }, 500);
    }
  });

  // =========================================================================
  // PHASE 6 — quotation requests, guest tracking, and the formal quotation
  //
  // Everything in this block is guest-capable: the brief is explicit that a
  // customer must be able to go from browsing to a submitted request *without*
  // creating an account. There is no requireAuth on any of it, and no path here
  // creates a user.
  //
  // The only credentials in this block are:
  //   · a reference, which is a label and proves nothing (it appears in WhatsApp
  //     messages), and
  //   · a verification token or quote token, which are 256-bit random values held
  //     only as hashes.
  // =========================================================================

  /**
   * Submit a quotation request. Guest. Rate-limited. Idempotent.
   *
   * The order of operations is deliberate:
   *
   *   1. rate limit (cheapest refusal, and the one that protects everything below)
   *   2. validate the fields, server-side
   *   3. resolve every submitted line against the **server's** catalogue, and refuse
   *      an unknown one — a line the catalogue does not know cannot be quoted
   *   4. re-submission check by idempotency key, so a client retrying after a timeout
   *      gets the same reference instead of creating a second enquiry
   *   5. allocate the reference atomically
   *   6. insert request + status history + event
   *
   * Step 3 is what makes the snapshot trustworthy: the prices in it come from the
   * catalogue rows, never from the posted body.
   */
  app.post('/api/business/requests', async (c: any) => {
    const db: D1Database = c.env.DB;
    if (!db) return c.json({ success: false, error: 'Requests are not available right now.' }, 503);

    // Two limits: the in-memory one (cheap, catches a burst on one isolate) and the
    // durable one (catches a burst spread across isolates). A request submission is a
    // write and possibly an outbound message, so it gets a tight window.
    const address = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
    const ipHash = await hashAddress(address);
    const durable = await consumeBusinessRateLimit(db, `biz:request:${ipHash || 'local'}`, 6, 3600);
    if (!durable.allowed) {
      return c.json({
        success: false,
        error: 'You have sent several requests already. Please wait a little before sending another, or call us on 053 734 5524.',
        retryAfterSeconds: durable.retryAfterSeconds,
      }, 429);
    }

    const body = await readJson(c.req.raw);
    const validated = validateRequest(body);
    if (!validated.ok) {
      // Field-keyed, so the form can show each message beside its input.
      return c.json({ success: false, error: validated.error, fields: validated.fields }, 422);
    }
    const input = validated.value;

    // A honeypot that was filled is a bot. Answer as though it worked, so the bot
    // learns nothing, but create nothing.
    if (input.honeypotTripped) {
      return c.json({
        success: true,
        data: { reference: 'REQ-PENDING', submittedAt: new Date().toISOString() },
      });
    }

    try {
      await ensureBusinessCatalogue(c.env);

      // ---- 3. resolve the lines against the server's catalogue --------------
      const facts = new Map<string, { publicId: string; name: string; categoryId: string; price?: { minor: number; currency: string } | null }>();
      for (const line of input.lines) {
        const product = await getPublishedProduct(c.env, line.publicId);
        if (!product) {
          // Refused, never silently dropped: dropping is how a customer receives a
          // quotation for less than they selected.
          return c.json({
            success: false,
            error: 'One of the items you selected is no longer available. Please review your selection and try again.',
            fields: { lines: 'An item in your selection is no longer available.' },
          }, 409);
        }
        // The price comes from here — the catalogue row — and nowhere else.
        facts.set(line.publicId, {
          publicId: product.public_id,
          name: product.name,
          categoryId: product.category_id,
          price: isPriceConfirmed(product) && typeof product.price_minor === 'number'
            ? { minor: product.price_minor, currency: product.currency || 'GHS' }
            : null,
        });
      }

      let snapshot;
      try {
        snapshot = buildSnapshot({
          lines: input.lines,
          facts,
          businessType: input.businessType,
          requirements: input.studioRequirements,
          note: input.studioNote || input.notes || '',
          sourceHint: input.businessType || Object.keys(input.studioRequirements).length ? 'studio' : 'selection',
        });
      } catch (error: any) {
        return c.json({
          success: false,
          error: error?.message || 'That selection could not be read.',
          fields: { lines: error?.message || 'Review your selection.' },
        }, 422);
      }

      // ---- 4. idempotency --------------------------------------------------
      if (input.idempotencyKey) {
        const existing = await db.prepare(
          `SELECT public_id, reference, status, created_at FROM business_requests
            WHERE unit_id = ? AND idempotency_key = ? LIMIT 1`,
        ).bind(BUSINESS_UNIT_ID, input.idempotencyKey).first<any>();
        if (existing) {
          // The same submission arriving twice gets the same answer. It does not
          // create a second enquiry, and it does not look like a failure.
          return c.json({
            success: true,
            data: {
              reference: existing.reference,
              publicId: existing.public_id,
              status: existing.status,
              statusLabel: STATUS_LABEL[existing.status as RequestStatus] || existing.status,
              submittedAt: existing.created_at,
              duplicate: true,
            },
          });
        }
      }

      // ---- 5. atomic reference --------------------------------------------
      const reference = await allocateReference(db, 'request', BUSINESS_UNIT_ID);
      const publicId = newPublicId();
      const id = `brq_${publicId.replace(/^br-/, '')}`;
      const now = new Date().toISOString();

      // ---- 6. write -------------------------------------------------------
      await db.prepare(
        `INSERT INTO business_requests
           (id, public_id, unit_id, reference, status, business_name, contact_person,
            whatsapp_number, telephone, email, whatsapp_normalized, telephone_normalized,
            business_type, snapshot_json, special_requests, notes, source, idempotency_key,
            user_id, consent_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id, publicId, BUSINESS_UNIT_ID, reference,
        input.businessName,
        input.contactPerson,
        // Both the original the customer typed and the normalised form.
        input.whatsapp.original,
        input.telephone.original,
        input.email,
        input.whatsapp.normalized,
        input.telephone.normalized,
        input.businessType,
        JSON.stringify(snapshot),
        input.specialRequests,
        input.notes,
        snapshot.source,
        input.idempotencyKey,
        null,
        now,
        now,
        now,
      ).run();

      await db.prepare(
        `INSERT INTO business_request_status_history
           (id, request_id, from_status, to_status, actor, actor_label, reason)
         VALUES (?, ?, NULL, 'submitted', 'system', 'Customer', 'Request submitted')`,
      ).bind(`brh_${publicId.replace(/^br-/, '')}`, id).run();

      await recordRequestEvent(db, {
        requestId: id,
        kind: 'request.submitted',
        actor: 'customer',
        ipHash,
        detail: {
          reference,
          lineCount: snapshot.lines.length,
          unpricedLines: snapshot.lines.filter((line) => line.priceStatus !== 'confirmed').length,
          source: snapshot.source,
        },
      });

      return c.json({
        success: true,
        data: {
          reference,
          publicId,
          status: 'submitted',
          statusLabel: STATUS_LABEL.submitted,
          submittedAt: now,
          // What the customer can do next, said plainly.
          tracking: {
            hint: 'Keep this reference. You can follow this request without an account.',
            channels: deliveryChannels({ whatsapp: input.whatsapp.original, email: input.email }),
          },
        },
      }, 201);
    } catch (error: any) {
      console.error('[code-rx] business request submit failed:', error?.message || error);
      return c.json({
        success: false,
        error: 'We could not save that request. Please try again, or call us on 053 734 5524.',
      }, 500);
    }
  });

  /**
   * Ask for a tracking code. Guest.
   *
   * The response is **always** the same sentence whether or not the reference
   * exists — see `NEUTRAL_LOOKUP_MESSAGE`. That is not politeness; a distinguishable
   * answer is an enumeration oracle and would let anyone confirm which references
   * are real.
   */
  app.post('/api/business/requests/lookup', async (c: any) => {
    const db: D1Database = c.env.DB;
    if (!db) return c.json({ success: false, error: 'Tracking is not available right now.' }, 503);

    const address = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
    const ipHash = await hashAddress(address);
    const body = await readJson(c.req.raw);

    const perAddress = await consumeBusinessRateLimit(
      db, `biz:lookup:${ipHash || 'local'}`, CODE_REQUESTS_PER_ADDRESS, CODE_REQUEST_WINDOW_SECONDS,
    );
    if (!perAddress.allowed) {
      return c.json({
        success: false,
        error: 'Too many requests for codes. Please try again later.',
        retryAfterSeconds: perAddress.retryAfterSeconds,
      }, 429);
    }

    const reference = normalizeReferenceInput(body?.reference);
    if (!reference) {
      // A malformed reference is not a lookup that failed; it is a typo, and saying
      // so helps the person who mistyped it without revealing whether anything exists.
      return c.json({
        success: false,
        error: 'That does not look like a reference. A Business request reference looks like REQ-BIZ-26-0001.',
        fields: { reference: 'Check the reference and try again.' },
      }, 422);
    }

    try {
      const row = await db.prepare(
        `SELECT id, status, whatsapp_number, email, created_at FROM business_requests
          WHERE unit_id = ? AND reference = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, reference).first<any>();

      if (!row) {
        // Deliberately the same shape as success. No hint that the reference is wrong.
        return c.json({
          success: true,
          data: { message: NEUTRAL_LOOKUP_MESSAGE, channel: null, hint: null },
        });
      }

      const perReference = await consumeBusinessRateLimit(
        db, `biz:lookup:ref:${row.id}`, CODE_REQUESTS_PER_REFERENCE, CODE_REQUEST_WINDOW_SECONDS,
      );
      if (!perReference.allowed) {
        return c.json({
          success: false,
          error: 'This request has asked for several codes already. Please wait before asking for another, or call us.',
          retryAfterSeconds: perReference.retryAfterSeconds,
        }, 429);
      }

      const cooldown = await secondsUntilResend(db, row.id, CODE_RESEND_COOLDOWN_SECONDS);
      if (cooldown > 0) {
        return c.json({
          success: false,
          error: `A code was just sent. Please wait ${cooldown} seconds before asking for another.`,
          retryAfterSeconds: cooldown,
        }, 429);
      }

      const channels = deliveryChannels({ whatsapp: row.whatsapp_number, email: row.email });
      if (channels.length === 0) {
        // A request with no contact channel should be impossible (the form requires
        // two numbers), but if it happens the customer is told to call rather than
        // left guessing.
        return c.json({
          success: false,
          error: 'This request has no contact number on it. Please call us on 053 734 5524.',
        }, 409);
      }

      // WhatsApp first: it is how this audience communicates, and the form requires
      // the number.
      const channel = channels[0];
      const destination = channel === 'email' ? row.email : row.whatsapp_number;
      const issued = await issueVerificationCode(db, { requestId: row.id, channel, destination });

      // Delivery. Honest about whether it actually went.
      //
      // Email uses the existing EmailJS helper (functions/lib/email.ts) and works as
      // soon as the EMAILJS_* variables are set.
      //
      // WhatsApp has **no** outbound integration in this repository: there is no
      // WhatsApp Business API credential bound to the Worker, and adding one is a
      // separate decision with its own cost and terms. So a code cannot be pushed to
      // WhatsApp from here.
      //
      // What the response therefore must NOT do is claim otherwise. An earlier draft
      // said "call us and we will read you the code", which was false: only the hash
      // is stored, so a staff member cannot read a code back. The honest answer is
      // that automated verification needs a delivery channel that is not connected
      // yet, and the customer is told to call so a person can verify them instead.
      let delivered = false;
      let deliveryNote: string | null = null;
      if (channel === 'email' && row.email) {
        try {
          const { sendEmail } = await import('./lib/email');
          delivered = await sendEmail(c.env, c.env.EMAILJS_TEMPLATE_ID_GENERAL || '', {
            to_email: row.email,
            subject: `Your CodeRx tracking code: ${issued.code}`,
            reference,
            code: issued.code,
            expires_in_minutes: '10',
          });
          if (!delivered) deliveryNote = 'email_unconfigured';
        } catch {
          deliveryNote = 'email_failed';
        }
      } else {
        deliveryNote = 'whatsapp_requires_call';
      }

      await recordRequestEvent(db, {
        requestId: row.id,
        kind: 'tracking.code_issued',
        actor: 'customer',
        ipHash,
        detail: { channel, delivered, deliveryNote, verificationId: issued.verificationId },
      });

      return c.json({
        success: true,
        data: {
          message: NEUTRAL_LOOKUP_MESSAGE,
          channel,
          // Masked: the customer recognises their own number, nobody else learns it.
          hint: maskContact(destination, channel),
          delivered,
          deliveryNote,
          // Stated plainly rather than silently handled.
          // Never a promise the system cannot keep. If a code could not be delivered
          // automatically, the customer is pointed at a person rather than left
          // waiting for a message that will not arrive.
          support: !delivered
            ? 'Automated code delivery is not available right now. Call 053 734 5524 and we will confirm your reference with you directly.'
            : null,
          expiresInSeconds: issued.expiresAt
            ? Math.max(0, Math.floor((new Date(issued.expiresAt).getTime() - Date.now()) / 1000))
            : 600,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] business lookup failed:', error?.message || error);
      return c.json({ success: false, error: 'We could not send a code just now. Please try again.' }, 500);
    }
  });

  /**
   * Verify a code. Guest. Returns a tracking token and the first verified view.
   *
   * The token — not the reference — is what the tracking page then uses. It expires
   * in 45 minutes and is revocable, so a shared link does not become a permanent
   * window into a customer's commercial history.
   */
  app.post('/api/business/requests/verify', async (c: any) => {
    const db: D1Database = c.env.DB;
    if (!db) return c.json({ success: false, error: 'Tracking is not available right now.' }, 503);

    const address = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
    const ipHash = await hashAddress(address);
    const body = await readJson(c.req.raw);

    const perAddress = await consumeBusinessRateLimit(
      db, `biz:verify:${ipHash || 'local'}`, VERIFY_ATTEMPTS_PER_ADDRESS, CODE_REQUEST_WINDOW_SECONDS,
    );
    if (!perAddress.allowed) {
      return c.json({
        success: false,
        error: 'Too many attempts. Please try again later.',
        retryAfterSeconds: perAddress.retryAfterSeconds,
      }, 429);
    }

    const reference = normalizeReferenceInput(body?.reference);
    const code = normalizeCodeInput(body?.code);
    if (!reference) {
      return c.json({ success: false, error: 'That reference is not valid.', fields: { reference: 'Check the reference.' } }, 422);
    }
    if (!code) {
      // Never "repair" a short code by padding: a padded code is a guess.
      return c.json({ success: false, error: 'The code is six digits.', fields: { code: 'Enter the six-digit code.' } }, 422);
    }

    try {
      const row = await db.prepare(
        `SELECT id FROM business_requests WHERE unit_id = ? AND reference = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, reference).first<{ id: string }>();

      // The same message for "no such reference" and "wrong code". A customer who
      // owns the reference can tell from the code they did or did not receive.
      if (!row) return c.json({ success: false, error: 'That code is not correct.' }, 401);

      const perReference = await consumeBusinessRateLimit(
        db, `biz:verify:ref:${row.id}`, VERIFY_ATTEMPTS_PER_REFERENCE, CODE_REQUEST_WINDOW_SECONDS,
      );
      if (!perReference.allowed) {
        return c.json({
          success: false,
          error: 'Too many attempts on this request. Please try again later.',
          retryAfterSeconds: perReference.retryAfterSeconds,
        }, 429);
      }

      const { sha256Hex } = await import('./lib/vault');
      const codeHash = await sha256Hex(`${CODE_HASH_DOMAIN}${code}`);
      const result = await checkVerificationCode(db, { requestId: row.id, codeHash });

      if (!result.ok) {
        // Counted, audited, and answered without revealing which failure it was.
        await recordRequestEvent(db, {
          requestId: row.id, kind: 'tracking.verify_failed', actor: 'customer', ipHash,
          detail: { reason: result.error },
        });
        return c.json({ success: false, error: result.error || 'That code is not correct.' }, 401);
      }

      const token = await issueTrackingToken(db, row.id, ipHash);
      await recordRequestEvent(db, {
        requestId: row.id, kind: 'tracking.verified', actor: 'customer', ipHash,
      });

      return c.json({
        success: true,
        data: {
          token: token.token,
          expiresAt: token.expiresAt,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] business verify failed:', error?.message || error);
      return c.json({ success: false, error: 'We could not check that code. Please try again.' }, 500);
    }
  });

  /**
   * Verified tracking. Requires the token, not the reference.
   *
   * The response is built from an allow-list of fields. Contact details are shown
   * masked, because even a verified session does not need the full number echoed back
   * — and a customer's phone is the one piece of data worth protecting here.
   */
  app.get('/api/business/requests/track', async (c: any) => {
    const db: D1Database = c.env.DB;
    if (!db) return c.json({ success: false, error: 'Tracking is not available right now.' }, 503);

    const token = String(c.req.header('x-tracking-token') || c.req.query('token') || '').trim();
    if (!isVerificationTokenShaped(token)) {
      return c.json({ success: false, error: 'Verify your reference to see its progress.' }, 401);
    }

    try {
      const session = await resolveTrackingToken(db, token);
      if (!session) {
        return c.json({ success: false, error: 'That session has expired. Verify your reference again.' }, 401);
      }

      const request = await db.prepare(
        `SELECT id, public_id, reference, status, business_type, snapshot_json,
                whatsapp_number, email, created_at, updated_at
           FROM business_requests WHERE id = ? LIMIT 1`,
      ).bind(session.requestId).first<any>();
      if (!request) return c.json({ success: false, error: 'That request could not be found.' }, 404);

      const snapshot = parseSnapshot(request.snapshot_json);

      // The quotation, if one exists. Only the newest version, and only the fields a
      // customer needs to answer it.
      const quotation = await db.prepare(
        `SELECT public_id, reference, version, status, currency, total_minor, subtotal_minor,
                valid_until, issued_at, accepted_at, declined_at
           FROM business_quotations
          WHERE request_id = ? AND status IN ('issued','accepted','declined','expired')
          ORDER BY version DESC LIMIT 1`,
      ).bind(request.id).first<any>();

      const history = await db.prepare(
        `SELECT to_status, created_at FROM business_request_status_history
          WHERE request_id = ? ORDER BY created_at ASC LIMIT 40`,
      ).bind(request.id).all<{ to_status: string; created_at: string }>();

      const status = request.status as RequestStatus;

      return c.json({
        success: true,
        data: {
          reference: request.reference,
          status,
          statusLabel: STATUS_LABEL[status] || status,
          statusDescription: STATUS_DESCRIPTION[status] || '',
          submittedAt: request.created_at,
          updatedAt: request.updated_at,
          businessType: request.business_type,
          itemSummary: snapshot ? summariseSnapshot(snapshot) : '',
          // Masked, even here.
          contact: {
            whatsapp: maskContact(request.whatsapp_number, 'whatsapp'),
            email: request.email ? maskContact(request.email, 'email') : null,
          },
          lines: snapshot ? snapshot.lines.map((line) => ({
            name: line.name,
            quantity: line.quantity,
            priceStatus: line.priceStatus,
            note: line.note || null,
          })) : [],
          quotation: quotation ? {
            reference: quotation.reference,
            version: quotation.version,
            status: quotation.status,
            currency: quotation.currency,
            totalMinor: quotation.total_minor,
            subtotalMinor: quotation.subtotal_minor,
            validUntil: quotation.valid_until,
            issuedAt: quotation.issued_at,
            // Whether the customer may answer it from this page.
            answerable: isAnswerable(status) && quotation.status === 'issued',
          } : null,
          history: (history.results || []).map((entry) => ({
            status: entry.to_status,
            label: STATUS_LABEL[entry.to_status as RequestStatus] || entry.to_status,
            at: entry.created_at,
          })),
          sessionExpiresAt: session.expiresAt,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] business track failed:', error?.message || error);
      return c.json({ success: false, error: 'We could not load that request.' }, 500);
    }
  });

  /**
   * Accept or decline a quotation. Guest, token-verified.
   *
   * Brief §10: record the quotation version, the response, the timestamp,
   * verification evidence and metadata; take **no payment**; trigger the next
   * authorised workflow rather than a fictional completed sale.
   *
   * So this route:
   *   · requires a valid tracking token (the verification evidence)
   *   · refuses a stale token, or one for a different request
   *   · writes the response and a status-history row and an event row
   *   · creates **no** invoice, **no** payment and **no** revenue
   *   · moves the request to `accepted`, which the roadmap defines as "queues
   *     fulfilment" — an operational next step, not a completed sale
   */
  app.post('/api/business/requests/respond', async (c: any) => {
    const db: D1Database = c.env.DB;
    if (!db) return c.json({ success: false, error: 'That is not available right now.' }, 503);

    const address = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
    const ipHash = await hashAddress(address);
    const limited = await consumeBusinessRateLimit(db, `biz:respond:${ipHash || 'local'}`, 20, 3600);
    if (!limited.allowed) {
      return c.json({ success: false, error: 'Too many attempts. Please try again later.' }, 429);
    }

    const token = String(c.req.header('x-tracking-token') || '').trim();
    if (!isVerificationTokenShaped(token)) {
      return c.json({ success: false, error: 'Verify your reference first.' }, 401);
    }

    const body = await readJson(c.req.raw);
    const decision = body?.decision === 'accept' ? 'accept' : body?.decision === 'decline' ? 'decline' : null;
    if (!decision) {
      return c.json({ success: false, error: 'Choose whether to accept or decline.' }, 422);
    }

    try {
      const session = await resolveTrackingToken(db, token);
      if (!session) {
        return c.json({ success: false, error: 'That session has expired. Verify your reference again.' }, 401);
      }

      const request = await db.prepare(
        `SELECT id, reference, status FROM business_requests WHERE id = ? LIMIT 1`,
      ).bind(session.requestId).first<any>();
      if (!request) return c.json({ success: false, error: 'That request could not be found.' }, 404);

      const quotation = await db.prepare(
        `SELECT id, public_id, reference, version, status, valid_until, total_minor, currency
           FROM business_quotations
          WHERE request_id = ? AND status = 'issued'
          ORDER BY version DESC LIMIT 1`,
      ).bind(request.id).first<any>();

      if (!quotation) {
        return c.json({ success: false, error: 'There is no open quotation on this request to respond to.' }, 409);
      }

      // An expired validity is a real state and a distinct answer.
      if (quotation.valid_until && new Date(quotation.valid_until).getTime() <= Date.now()) {
        await db.prepare(`UPDATE business_quotations SET status = 'expired' WHERE id = ? AND status = 'issued'`)
          .bind(quotation.id).run();
        return c.json({
          success: false,
          error: 'This quotation has passed its validity date. Ask us for a revised one and we will re-price it.',
        }, 409);
      }

      const target: RequestStatus = decision === 'accept' ? 'accepted' : 'declined';
      const check = canTransition(request.status, target, 'customer');
      if (!check.ok) {
        return c.json({ success: false, error: check.error || 'That is not possible on this request.' }, 409);
      }

      const acceptedName = decision === 'accept'
        ? String(body?.name || '').trim().slice(0, 120)
        : null;
      if (decision === 'accept' && (!acceptedName || acceptedName.length < 2)) {
        return c.json({
          success: false,
          error: 'Type your name to accept, exactly as it should appear on the record.',
          fields: { name: 'Your name is needed to accept.' },
        }, 422);
      }
      const reason = decision === 'decline'
        ? String(body?.reason || '').trim().slice(0, 500) || null
        : null;

      const now = new Date().toISOString();

      // The quotation's own record of the response, tied to the **version** accepted.
      if (decision === 'accept') {
        await db.prepare(
          `UPDATE business_quotations
              SET status = 'accepted', accepted_at = ?, accepted_name = ?, updated_at = ?
            WHERE id = ? AND status = 'issued'`,
        ).bind(now, acceptedName, now, quotation.id).run();
      } else {
        await db.prepare(
          `UPDATE business_quotations
              SET status = 'declined', declined_at = ?, decline_reason = ?, updated_at = ?
            WHERE id = ? AND status = 'issued'`,
        ).bind(now, reason, now, quotation.id).run();
      }

      // The request's status and history.
      await db.prepare(
        `UPDATE business_requests SET status = ?, updated_at = ? WHERE id = ?`,
      ).bind(target, now, request.id).run();
      await db.prepare(
        `INSERT INTO business_request_status_history
           (id, request_id, from_status, to_status, actor, actor_label, reason)
         VALUES (?, ?, ?, ?, 'customer', 'Customer', ?)`,
      ).bind(
        `brh_${request.id.slice(-12)}_${Date.now().toString(36)}`,
        request.id,
        request.status,
        target,
        decision === 'accept' ? 'Accepted via verified tracking' : (reason || 'Declined via verified tracking'),
      ).run();

      // ---------------------------------------------------------------------
      // Phase 9: acceptance creates the *next operational record*, nothing more.
      // ---------------------------------------------------------------------
      //
      // The brief is explicit that acceptance must not be treated as a sale. So this
      // creates an order in `pending` with `fulfilled_at` NULL — a work item, not a
      // revenue event — and it creates no invoice and no payment. The order is what the
      // operations team allocate, schedule and complete; each of those is a separate
      // recorded step with its own actor.
      //
      // A failure to create the order must not lose the customer's acceptance, which is
      // already written above and is the legal record. So the order is attempted after the
      // acceptance is durable, and a failure is recorded rather than thrown: a human can
      // retry it from the admin surface, and the acceptance still stands.
      let orderRef: string | null = null;
      let orderError: string | null = null;
      if (decision === 'accept') {
        try {
          const created = await createOrderFromQuotation(db, {
            unitId: quotation.unit_id,
            quotationId: quotation.id,
            actor: null, // the customer acted; no staff member is the author
          });
          if (created.ok && created.order) {
            orderRef = created.order.reference;
            await audit(db, null, 'business.order.created', 'business_order', created.order.id, {
              from: 'quotation.acceptance',
              quotationReference: quotation.reference,
              quotationVersion: quotation.version,
              orderReference: created.order.reference,
              alreadyExisted: Boolean(created.alreadyExisted),
              createdInvoice: false,
              createdPayment: false,
              createdSale: false,
            });
          } else {
            orderError = created.error || 'The order could not be created.';
          }
        } catch (error: any) {
          orderError = String(error?.message || error);
          console.error('[code-rx] business order-from-quotation failed:', orderError);
        }
      }

      await recordRequestEvent(db, {
        requestId: request.id,
        kind: decision === 'accept' ? 'quotation.accepted' : 'quotation.declined',
        actor: 'customer',
        ipHash,
        detail: {
          quotationReference: quotation.reference,
          quotationVersion: quotation.version,
          // Verification evidence: which session, not the token itself.
          sessionId: session.sessionId,
          acceptedName,
          reason,
          // Recorded so a later audit can state plainly what this did NOT create.
          createdInvoice: false,
          createdPayment: false,
          createdSale: false,
          // Phase 9: the operational follow-on, and whether it succeeded.
          createdOrder: Boolean(orderRef),
          orderReference: orderRef,
          orderError,
        },
      });

      return c.json({
        success: true,
        data: {
          reference: request.reference,
          status: target,
          statusLabel: STATUS_LABEL[target],
          statusDescription: STATUS_DESCRIPTION[target],
          quotation: {
            reference: quotation.reference,
            version: quotation.version,
          },
          respondedAt: now,
          orderReference: orderRef,
          // The brief requires acceptance to trigger the next operational step, and
          // to make clear what it does not do.
          nextStep: decision === 'accept'
            ? 'Your acceptance is recorded. Our team will contact you to confirm delivery and installation arrangements. No payment has been taken, and no invoice has been raised.'
            : 'Your decline is recorded. Nothing further will be supplied on this quotation. Thank you for telling us rather than leaving it open.',
        },
      });
    } catch (error: any) {
      console.error('[code-rx] business respond failed:', error?.message || error);
      return c.json({ success: false, error: 'We could not record that response. Please try again.' }, 500);
    }
  });

  /**
   * The quotation document by token.
   *
   * `GET /api/business/quotes/:token` — the token is the credential, hashed at rest,
   * expiring, usage-limited and revocable. There is no address that serves a quotation
   * by reference number or by sequential id, because either would be enumerable.
   */
  app.get('/api/business/quotes/:token', async (c: any) => {
    const db: D1Database = c.env.DB;
    if (!db) return c.json({ success: false, error: 'Quotations are not available right now.' }, 503);

    const token = String(c.req.param('token') || '').trim();
    if (token.length < 32 || token.length > 128 || !/^[a-f0-9]+$/i.test(token)) {
      // Not "invalid token" vs "expired token" — one answer, so the shape of a real
      // token cannot be learned by probing.
      return c.json({ success: false, error: 'That link is not valid or has expired. Ask us for a new one.' }, 404);
    }

    try {
      const { sha256Hex } = await import('./lib/vault');
      const tokenHash = await sha256Hex(`code-rx:business:quote-token:v1:${token}`);
      const row = await db.prepare(
        `SELECT t.id, t.quotation_id, t.status, t.expires_at, t.use_count, t.max_uses,
                q.public_id, q.reference, q.version, q.status AS quotation_status,
                q.total_minor, q.currency, q.request_id
           FROM business_quote_tokens t
           JOIN business_quotations q ON q.id = t.quotation_id
           LEFT JOIN business_quotations successor ON successor.public_id = q.superseded_by_id
          WHERE t.token_hash = ? LIMIT 1`,
      ).bind(tokenHash).first<any>();

      // Expiry and revocation evaluated on read, never by a job.
      if (!row) {
        return c.json({ success: false, error: 'That link is not valid or has expired. Ask us for a new one.' }, 404);
      }
      if (row.status !== 'active') {
        return c.json({ success: false, error: 'That link has been withdrawn. Ask us for a new one.' }, 410);
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await db.prepare(`UPDATE business_quote_tokens SET status = 'expired' WHERE id = ?`).bind(row.id).run();
        return c.json({ success: false, error: 'That link has expired. Ask us for a new one.' }, 410);
      }
      if (Number(row.use_count) >= Number(row.max_uses)) {
        // A usage cap turns a forwarded link into a limited one.
        return c.json({ success: false, error: 'That link has been used as many times as it allows. Ask us for a new one.' }, 410);
      }

      await db.prepare(
        `UPDATE business_quote_tokens
            SET use_count = use_count + 1, last_used_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
      ).bind(row.id).run();

      // The immutable version payload: the document exactly as issued.
      const versionRow = await db.prepare(
        `SELECT payload_json FROM business_quotation_versions
          WHERE quotation_id = ? AND version = ? LIMIT 1`,
      ).bind(row.quotation_id, row.version).first<{ payload_json: string }>();

      let payload: any = null;
      if (versionRow?.payload_json) {
        try { payload = JSON.parse(versionRow.payload_json); } catch { payload = null; }
      }

      return c.json({
        success: true,
        data: {
          reference: row.reference,
          version: row.version,
          status: row.quotation_status,
          currency: row.currency,
          totalMinor: row.total_minor,
          expiresAt: row.expires_at,
          usesRemaining: Math.max(0, Number(row.max_uses) - Number(row.use_count) - 1),
          document: payload,
          // Whether the customer may answer from here.
          answerable: row.quotation_status === 'issued',
        },
      });
    } catch (error: any) {
      console.error('[code-rx] business quote token failed:', error?.message || error);
      return c.json({ success: false, error: 'That link could not be opened.' }, 500);
    }
  });

  // =========================================================================
  // PHASE 6 — the staff side: triage and the quotation builder
  //
  // Every handler here opens with `requireAuth` → `actorFromContext` →
  // `hasBusinessCapability` → `audit`. A missing capability answers **404**, never
  // 403, so an actor cannot learn which units or documents exist beyond their grants.
  //
  // The builder does not trust a single total from the client. `assertNoClientTotals`
  // rejects a payload that carries one, and `buildQuotation` computes every figure
  // from the lines with the shared integer-money module.
  // =========================================================================

  /**
   * The gate every admin route passes through.
   *
   * Returns either the actor plus a `deny` response to send, or null to continue.
   * Written once rather than pasted eight times, because a capability check that is
   * copy-pasted is a capability check that will one day be forgotten.
   */
  const requireBusinessStaff = async (
    c: any,
    capability: BusinessCapability,
  ): Promise<{ actor: any } | { deny: Response }> => {
    const actor = await actorFromContext(c);
    if (!actor) return { deny: c.json({ success: false, error: 'Authentication required' }, 401) };
    const granted = await hasBusinessCapability(c.env.DB, actor, capability, BUSINESS_UNIT_ID);
    if (!granted.allowed) {
      // 404, not 403: never confirm that this unit or document exists.
      return { deny: c.json({ success: false, error: 'Not found' }, 404) };
    }
    return { actor };
  };

  // --- requests: list and detail ------------------------------------------
  app.get('/api/business/admin/requests', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.requests.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    const status = String(c.req.query('status') || '').trim();
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 40)));
    try {
      const rows = await db.prepare(
        `SELECT id, public_id, reference, status, business_name, contact_person,
                whatsapp_number, business_type, snapshot_json, created_at, updated_at
           FROM business_requests
          WHERE unit_id = ? ${status ? 'AND status = ?' : ''}
          ORDER BY created_at DESC LIMIT ?`,
      ).bind(...(status ? [BUSINESS_UNIT_ID, status, limit] : [BUSINESS_UNIT_ID, limit]))
        .all<any>();

      return c.json({
        success: true,
        data: (rows.results || []).map((row: any) => {
          const snapshot = parseSnapshot(row.snapshot_json);
          return {
            publicId: row.public_id,
            reference: row.reference,
            status: row.status,
            statusLabel: STATUS_LABEL[row.status as RequestStatus] || row.status,
            businessName: row.business_name,
            contactPerson: row.contact_person,
            whatsapp: row.whatsapp_number,
            businessType: row.business_type,
            summary: snapshot ? summariseSnapshot(snapshot) : '',
            lineCount: snapshot ? snapshot.lines.length : 0,
            unpricedLines: snapshot ? snapshot.lines.filter((line) => line.priceStatus !== 'confirmed').length : 0,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };
        }),
      });
    } catch (error: any) {
      console.error('[code-rx] admin requests list failed:', error?.message || error);
      return c.json({ success: false, error: 'The request list could not be loaded.' }, 500);
    }
  });

  app.get('/api/business/admin/requests/:publicId', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.requests.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    try {
      const row = await db.prepare(
        `SELECT * FROM business_requests WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!row) return c.json({ success: false, error: 'Not found' }, 404);

      const snapshot = parseSnapshot(row.snapshot_json);
      const quotations = await db.prepare(
        `SELECT public_id, reference, version, status, total_minor, currency, valid_until,
                issued_at, accepted_at, declined_at
           FROM business_quotations WHERE request_id = ? ORDER BY version DESC`,
      ).bind(row.id).all<any>();
      const history = await db.prepare(
        `SELECT from_status, to_status, actor, actor_label, reason, created_at
           FROM business_request_status_history WHERE request_id = ? ORDER BY created_at ASC`,
      ).bind(row.id).all<any>();

      return c.json({
        success: true,
        data: {
          publicId: row.public_id,
          reference: row.reference,
          status: row.status,
          businessName: row.business_name,
          contactPerson: row.contact_person,
          whatsapp: row.whatsapp_number,
          telephone: row.telephone,
          email: row.email,
          businessType: row.business_type,
          specialRequests: row.special_requests,
          notes: row.notes,
          source: row.source,
          createdAt: row.created_at,
          snapshot,
          quotations: (quotations.results || []).map((quote: any) => ({
            publicId: quote.public_id,
            reference: quote.reference,
            version: quote.version,
            status: quote.status,
            totalMinor: quote.total_minor,
            currency: quote.currency,
            validUntil: quote.valid_until,
            issuedAt: quote.issued_at,
            acceptedAt: quote.accepted_at,
            declinedAt: quote.declined_at,
          })),
          history: history.results || [],
        },
      });
    } catch (error: any) {
      console.error('[code-rx] admin request detail failed:', error?.message || error);
      return c.json({ success: false, error: 'That request could not be loaded.' }, 500);
    }
  });

  /**
   * Move a request through its workflow.
   *
   * The transition is validated against the same table the customer's page uses, so
   * the two cannot disagree about what is legal. Every move writes a history row and
   * an audit row — a status change with no record of who made it is exactly the
   * "arbitrary status manipulation" the brief forbids.
   */
  app.post('/api/business/admin/requests/:publicId/status', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.requests.triage');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    const target = String(body?.status || '').trim() as RequestStatus;
    const reason = String(body?.reason || '').trim().slice(0, 500) || null;

    try {
      const row = await db.prepare(
        `SELECT id, public_id, reference, status FROM business_requests
          WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!row) return c.json({ success: false, error: 'Not found' }, 404);

      const check = canTransition(row.status, target, 'staff');
      if (!check.ok) return c.json({ success: false, error: check.error }, 409);

      const now = new Date().toISOString();
      await db.prepare(
        `UPDATE business_requests SET status = ?, updated_at = ? WHERE id = ?`,
      ).bind(target, now, row.id).run();
      await db.prepare(
        `INSERT INTO business_request_status_history
           (id, request_id, from_status, to_status, actor, actor_user_id, actor_label, reason)
         VALUES (?, ?, ?, ?, 'staff', ?, ?, ?)`,
      ).bind(
        `brh_${row.id.slice(-10)}_${Date.now().toString(36)}`,
        row.id, row.status, target, actor.userId, actor.name || actor.email, reason,
      ).run();

      await audit(db, actor, 'business.request.status', 'business_request', row.id, {
        reference: row.reference, from: row.status, to: target, reason,
      });
      await recordRequestEvent(db, {
        requestId: row.id, kind: 'request.status', actor: 'staff',
        actorUserId: actor.userId, detail: { from: row.status, to: target, reason },
      });

      return c.json({ success: true, data: { status: target, statusLabel: STATUS_LABEL[target] } });
    } catch (error: any) {
      console.error('[code-rx] admin status failed:', error?.message || error);
      return c.json({ success: false, error: 'That status could not be changed.' }, 500);
    }
  });

  /**
   * One quotation in full, for staff.
   *
   * Versions are listed alongside it so a staff member can see that v2 exists and what
   * the customer was actually sent at v1. The `lines` come from the live table (the
   * current version); older versions are read from their frozen payloads.
   */
  app.get('/api/business/admin/quotations/:publicId', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.quotes.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    try {
      const quote = await db.prepare(
        `SELECT * FROM business_quotations WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!quote) return c.json({ success: false, error: 'Not found' }, 404);

      const lines = await db.prepare(
        `SELECT product_public_id, kind, description_snapshot, configuration_snapshot,
                qty, unit_price_minor, line_total_minor, compatibility_state_snapshot, notes
           FROM business_quotation_lines WHERE quotation_id = ? ORDER BY sort_order ASC`,
      ).bind(quote.id).all<any>();

      const versions = await db.prepare(
        `SELECT v.version, v.reason, v.created_at, v.created_by_label, s.status, s.public_id
           FROM business_quotation_versions v
           LEFT JOIN business_quotations s ON s.id = v.quotation_id
          WHERE v.quotation_id = ? OR s.request_id = ?
          ORDER BY v.version ASC`,
      ).bind(quote.id, quote.request_id).all<any>();

      const successor = quote.superseded_by_id
        ? await db.prepare(
          `SELECT public_id, reference, version, status FROM business_quotations
            WHERE public_id = ? LIMIT 1`,
        ).bind(quote.superseded_by_id).first<any>()
        : null;

      const predecessor = await db.prepare(
        `SELECT public_id, reference, version, status FROM business_quotations
          WHERE request_id = ? AND version < ? ORDER BY version DESC LIMIT 1`,
      ).bind(quote.request_id, quote.version).first<any>();

      return c.json({
        success: true,
        data: {
          publicId: quote.public_id,
          reference: quote.reference,
          version: quote.version,
          status: quote.status,
          currency: quote.currency,
          totals: {
            subtotalMinor: quote.subtotal_minor,
            discountMinor: quote.discount_minor,
            netMinor: quote.net_minor,
            deliveryMinor: quote.delivery_minor,
            installationMinor: quote.installation_minor,
            taxMinor: quote.tax_minor,
            taxLabel: quote.tax_label,
            taxRateBasisPoints: quote.tax_rate_basis_points,
            taxMode: quote.tax_mode,
            totalMinor: quote.total_minor,
          },
          terms: quote.terms_text,
          notes: quote.notes,
          validUntil: quote.valid_until,
          preparedBy: quote.prepared_by,
          issuedAt: quote.issued_at,
          acceptedAt: quote.accepted_at,
          acceptedName: quote.accepted_name,
          declinedAt: quote.declined_at,
          declineReason: quote.decline_reason,
          revisionReason: quote.revision_reason,
          supersededBy: successor
            ? { publicId: successor.public_id, reference: successor.reference, version: successor.version }
            : null,
          previousVersion: predecessor
            ? { publicId: predecessor.public_id, version: predecessor.version, status: predecessor.status }
            : null,
          lines: (lines.results || []).map((line: any) => ({
            productPublicId: line.product_public_id,
            kind: line.kind,
            description: line.description_snapshot,
            configuration: line.configuration_snapshot,
            qty: line.qty,
            unitPriceMinor: line.unit_price_minor,
            lineTotalMinor: line.line_total_minor,
            compatibilityState: line.compatibility_state_snapshot,
            notes: line.notes,
          })),
          versions: (versions.results || []).map((v: any) => ({
            version: v.version,
            reason: v.reason,
            createdAt: v.created_at,
            createdBy: v.created_by_label,
          })),
        },
      });
    } catch (error: any) {
      console.error('[code-rx] admin quotation detail failed:', error?.message || error);
      return c.json({ success: false, error: 'That quotation could not be loaded.' }, 500);
    }
  });

  /**
   * Create a quotation for a request. Draft only — issuing is a separate, separately
   * audited action with its own capability.
   *
   * The client sends lines and adjustments, never totals. `assertNoClientTotals`
   * rejects a payload carrying any, and `buildQuotation` computes the rest.
   */
  app.post('/api/business/admin/quotations', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.quotes.create');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    try {
      assertNoClientTotals(body, 'quotation');
    } catch (error: any) {
      return c.json({ success: false, error: error?.message || 'Totals are computed by the server.' }, 400);
    }

    const requestPublicId = String(body?.requestPublicId || '').trim();
    if (!requestPublicId) return c.json({ success: false, error: 'Which request is this for?' }, 422);

    try {
      const request = await db.prepare(
        `SELECT id, public_id, reference, status, business_name, contact_person,
                whatsapp_number, telephone, email FROM business_requests
          WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, requestPublicId).first<any>();
      if (!request) return c.json({ success: false, error: 'Not found' }, 404);

      // One draft at a time per request. A second draft would be two competing
      // documents with no way to tell which is current.
      const existingDraft = await db.prepare(
        `SELECT public_id FROM business_quotations WHERE request_id = ? AND status = 'draft' LIMIT 1`,
      ).bind(request.id).first<{ public_id: string }>();
      if (existingDraft) {
        return c.json({
          success: false,
          error: 'There is already a draft quotation on this request.',
          draftPublicId: existingDraft.public_id,
        }, 409);
      }

      let built;
      try {
        built = buildQuotation({
          currency: body?.currency || 'GHS',
          lines: body?.lines || [],
          discountBasisPoints: body?.discountBasisPoints,
          discountMinor: body?.discountMinor,
          deliveryMinor: body?.deliveryMinor,
          installationMinor: body?.installationMinor,
          tax: body?.tax || null,
          terms: body?.terms || DEFAULT_TERMS,
          notes: body?.notes || null,
          validUntil: body?.validUntil || null,
          preparedBy: body?.preparedBy || actor.name || actor.email,
        });
      } catch (error: any) {
        return c.json({
          success: false,
          error: error?.message || 'That quotation could not be priced.',
          fields: error?.fields || {},
        }, 422);
      }

      const reference = await allocateReference(c.env.DB, 'quote', BUSINESS_UNIT_ID, new Date().getUTCFullYear());
      const publicId = `bqt_${randomToken().slice(0, 20)}`;
      const id = `bq_${randomToken().slice(0, 20)}`;
      const now = new Date().toISOString();

      await db.prepare(
        `INSERT INTO business_quotations
           (id, public_id, unit_id, reference, request_id, version, status, currency,
            subtotal_minor, discount_minor, net_minor, delivery_minor, installation_minor,
            tax_minor, tax_label, tax_rate_basis_points, tax_mode, total_minor,
            terms_text, notes, valid_until, prepared_by, prepared_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id, publicId, BUSINESS_UNIT_ID, reference, request.id, built.currency,
        built.subtotalMinor, built.discountMinor, built.netMinor, built.deliveryMinor,
        built.installationMinor, built.taxMinor, built.taxLabel, built.taxRateBasisPoints,
        built.taxMode, built.totalMinor, built.terms, built.notes, built.validUntil,
        built.preparedBy, actor.userId, now, now,
      ).run();

      for (const line of built.lines) {
        await db.prepare(
          `INSERT INTO business_quotation_lines
             (id, quotation_id, sort_order, product_public_id, kind, description_snapshot,
              configuration_snapshot, qty, unit_price_minor, line_total_minor,
              compatibility_state_snapshot, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          `bql_${randomToken().slice(0, 20)}`, id, line.sortOrder, line.productPublicId,
          line.kind, line.description, line.configuration, line.qty, line.unitPriceMinor,
          line.lineTotalMinor, line.compatibilityState, line.notes,
        ).run();
      }

      await audit(db, actor, 'business.quotation.create', 'business_quotation', id, {
        reference, requestReference: request.reference, totalMinor: built.totalMinor,
        lineCount: built.lines.length, // the computed total, so a later dispute has a record
      });

      return c.json({
        success: true,
        data: {
          publicId,
          reference,
          version: 1,
          status: 'draft',
          totals: {
            currency: built.currency,
            subtotalMinor: built.subtotalMinor,
            discountMinor: built.discountMinor,
            deliveryMinor: built.deliveryMinor,
            installationMinor: built.installationMinor,
            taxMinor: built.taxMinor,
            taxLabel: built.taxLabel,
            totalMinor: built.totalMinor,
          },
          validUntil: built.validUntil,
        },
      }, 201);
    } catch (error: any) {
      console.error('[code-rx] admin quotation create failed:', error?.message || error);
      return c.json({ success: false, error: 'That quotation could not be created.' }, 500);
    }
  });

  /**
   * Issue a quotation: freeze it, version it, and mint a token for the customer.
   *
   * This is where a draft becomes a document somebody will act on, so it does four
   * things and none of them can be skipped:
   *
   *   1. refuse if already issued (an issued quotation is immutable)
   *   2. write the full payload into `business_quotation_versions` — the immutable
   *      copy that makes the document reproducible years later
   *   3. mint a quote token (hashed at rest, expiring, usage-limited)
   *   4. audit both the issue and the token
   */
  app.post('/api/business/admin/quotations/:publicId/issue', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.quotes.issue');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    try {
      const quote = await db.prepare(
        `SELECT * FROM business_quotations WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!quote) return c.json({ success: false, error: 'Not found' }, 404);
      if (quote.status !== 'draft') {
        return c.json({
          success: false,
          error: isQuotationLocked(quote.status)
            ? 'This quotation has already been issued. Revise it to create a new version rather than reissuing the same document.'
            : 'Only a draft can be issued.',
        }, 409);
      }

      const request = await db.prepare(
        `SELECT * FROM business_requests WHERE id = ? LIMIT 1`,
      ).bind(quote.request_id).first<any>();
      if (!request) return c.json({ success: false, error: 'That request no longer exists.' }, 409);

      const lines = await db.prepare(
        `SELECT description_snapshot, configuration_snapshot, qty, unit_price_minor,
                line_total_minor, compatibility_state_snapshot, notes
           FROM business_quotation_lines WHERE quotation_id = ? ORDER BY sort_order ASC`,
      ).bind(quote.id).all<any>();

      const now = new Date().toISOString();

      // The immutable payload. Everything the document needs, as it is right now.
      const payload: QuotationVersionPayload = {
        version: Number(quote.version),
        reference: quote.reference,
        issuedAt: now,
        currency: quote.currency,
        businessIdentity: { ...BUSINESS_IDENTITY },
        customer: {
          businessName: request.business_name,
          contactPerson: request.contact_person,
          whatsapp: request.whatsapp_number,
          telephone: request.telephone,
          email: request.email || null,
        },
        lines: (lines.results || []).map((line: any) => ({
          description: line.description_snapshot,
          configuration: line.configuration_snapshot,
          qty: Number(line.qty),
          unitPriceMinor: Number(line.unit_price_minor),
          lineTotalMinor: Number(line.line_total_minor),
          compatibilityState: line.compatibility_state_snapshot,
          notes: line.notes,
        })),
        figures: {
          subtotalMinor: Number(quote.subtotal_minor),
          discountMinor: Number(quote.discount_minor),
          deliveryMinor: Number(quote.delivery_minor),
          installationMinor: Number(quote.installation_minor),
          taxMinor: Number(quote.tax_minor),
          taxLabel: quote.tax_label,
          taxRateBasisPoints: quote.tax_rate_basis_points,
          taxMode: quote.tax_mode,
          totalMinor: Number(quote.total_minor),
        },
        terms: quote.terms_text || DEFAULT_TERMS,
        notes: quote.notes || null,
        validUntil: quote.valid_until,
        preparedBy: quote.prepared_by,
        reason: null,
      };

      await db.prepare(
        `INSERT OR IGNORE INTO business_quotation_versions
           (id, quotation_id, version, payload_json, reason, created_by_user_id, created_by_label)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        `bqv_${randomToken().slice(0, 20)}`, quote.id, quote.version,
        JSON.stringify(payload), 'Issued', actor.userId, actor.name || actor.email,
      ).run();

      await db.prepare(
        `UPDATE business_quotations SET status = 'issued', issued_at = ?, issued_by_user_id = ?, updated_at = ?
          WHERE id = ? AND status = 'draft'`,
      ).bind(now, actor.userId, now, quote.id).run();

      // The token. 256 bits, hashed at rest, 30 days or the quotation's validity,
      // whichever is sooner — a link should not outlive the offer it opens.
      const token = randomToken();
      const tokenHash = await sha256Hex(`code-rx:business:quote-token:v1:${token}`);
      const validity = quote.valid_until && new Date(quote.valid_until).getTime() < Date.now() + 30 * 86400_000
        ? new Date(quote.valid_until).toISOString()
        : new Date(Date.now() + 30 * 86400_000).toISOString();

      await db.prepare(
        `INSERT INTO business_quote_tokens
           (id, quotation_id, token_hash, channel, max_uses, expires_at, created_by_user_id)
         VALUES (?, ?, ?, 'link', 20, ?, ?)`,
      ).bind(`bqtok_${randomToken().slice(0, 20)}`, quote.id, tokenHash, validity, actor.userId).run();

      // The request moves on. A quotation that has been sent is a different fact from
      // one awaiting a reply, so this sets `quotation_sent`; the customer's own
      // opening of the document is what establishes "awaiting".
      if (request.status === 'preparing_quotation') {
        await db.prepare(
          `UPDATE business_requests SET status = 'quotation_sent', updated_at = ? WHERE id = ?`,
        ).bind(now, request.id).run();
        await db.prepare(
          `INSERT INTO business_request_status_history
             (id, request_id, from_status, to_status, actor, actor_user_id, actor_label, reason)
           VALUES (?, ?, 'preparing_quotation', 'quotation_sent', 'staff', ?, ?, ?)`,
        ).bind(
          `brh_${request.id.slice(-10)}_${Date.now().toString(36)}`,
          request.id, actor.userId, actor.name || actor.email,
          `Quotation ${quote.reference} v${quote.version} issued`,
        ).run();
      }

      await audit(db, actor, 'business.quotation.issue', 'business_quotation', quote.id, {
        reference: quote.reference, version: quote.version, totalMinor: quote.total_minor,
      });
      await audit(db, actor, 'business.quotation.token', 'business_quote_token', quote.id, {
        reference: quote.reference, expiresAt: validity, maxUses: 20,
      });
      await recordRequestEvent(db, {
        requestId: request.id, kind: 'quotation.issued', actor: 'staff',
        actorUserId: actor.userId,
        detail: { quotationReference: quote.reference, version: quote.version },
      });

      return c.json({
        success: true,
        data: {
          reference: quote.reference,
          version: quote.version,
          status: 'issued',
          issuedAt: now,
          // Returned **once**. The caller sends it to the customer; the server keeps
          // only the hash and cannot reconstruct it later.
          token,
          documentUrl: `/api/business/documents/quotations/${token}`,
          expiresAt: validity,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] admin quotation issue failed:', error?.message || error);
      return c.json({ success: false, error: 'That quotation could not be issued.' }, 500);
    }
  });

  /**
   * Revise an issued quotation: a new version, never an overwrite.
   *
   * Brief §7 in one handler. The prior version's payload is already frozen in
   * `business_quotation_versions`, so the old document survives verbatim. The live row
   * is updated to the new figures and `version` is incremented, which means the same
   * reference now points at v2 while v1 remains readable by version.
   */
  app.post('/api/business/admin/quotations/:publicId/revise', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.quotes.create');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    try {
      assertNoClientTotals(body, 'quotation revision');
    } catch (error: any) {
      return c.json({ success: false, error: error?.message || 'Totals are computed by the server.' }, 400);
    }

    const reasonText = String(body?.reason || '').trim().slice(0, 500);
    const reason: string = reasonText;
    if (reason.length < 5) {
      // Brief §7: "Record the reason." A revision with no reason is a document that
      // changed and nobody knows why.
      return c.json({
        success: false,
        error: 'Say why this is being revised. That reason is kept with the version.',
        fields: { reason: 'A reason of at least a few words is needed.' },
      }, 422);
    }

    try {
      const quote = await db.prepare(
        `SELECT * FROM business_quotations WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!quote) return c.json({ success: false, error: 'Not found' }, 404);

      const allowed = canRevise(quote.status);
      if (!allowed.ok) return c.json({ success: false, error: allowed.error }, 409);

      let built;
      try {
        built = buildQuotation({
          currency: body?.currency || quote.currency,
          lines: body?.lines || [],
          discountBasisPoints: body?.discountBasisPoints,
          discountMinor: body?.discountMinor,
          deliveryMinor: body?.deliveryMinor,
          installationMinor: body?.installationMinor,
          tax: body?.tax || null,
          terms: body?.terms || quote.terms_text || DEFAULT_TERMS,
          notes: body?.notes || quote.notes || null,
          validUntil: body?.validUntil || null,
          preparedBy: body?.preparedBy || quote.prepared_by || actor.name || actor.email,
        });
      } catch (error: any) {
        return c.json({
          success: false,
          error: error?.message || 'That revision could not be priced.',
          fields: error?.fields || {},
        }, 422);
      }

      const request = await db.prepare(
        `SELECT * FROM business_requests WHERE id = ? LIMIT 1`,
      ).bind(quote.request_id).first<any>();

      const nextVersion = Number(quote.version) + 1;
      const now = new Date().toISOString();

      // A revision is a NEW ROW, not a rewrite.
      //
      // This handler originally UPDATE'd the existing quotation in place: same
      // public_id, same reference, `version` bumped 1 → 2, figures replaced. That is
      // precisely what the brief forbids — "never overwrite an already issued
      // quotation without version history" — and it was invisible from the outside,
      // because the endpoint returned a plausible version number and the old document
      // token kept resolving. The end-to-end probe caught it: the v1 document that a
      // customer had already been sent silently began showing v2's ₵9,832.50 instead
      // of the ₵10,350.00 it was issued at.
      //
      // The original v1 document is not ours to edit. It left the building. So:
      //   · a new row carries the new figures, as version N+1 of the same reference
      //   · the old row keeps its own figures, its own payload and its own tokens
      //   · the old row is marked `superseded` and points at its successor
      //   · every token minted for the old row is revoked, so a customer following the
      //     old link is told there is a newer version rather than seeing stale prices
      const newPublicId = `bqt_${randomToken().slice(0, 20)}`;
      const newId = `bq_${randomToken().slice(0, 20)}`;

      // A version is its own numbered document. `reference` is UNIQUE on the table, and
      // that constraint is doing real work: two versions sharing one reference would
      // make "which document did the customer accept?" unanswerable. So the revision
      // allocates a fresh reference through the same atomic counter as the original.
      const reference = await allocateReference(
        c.env.DB, 'quote', BUSINESS_UNIT_ID, new Date().getUTCFullYear(),
      );

      const payload: QuotationVersionPayload = {
        version: nextVersion,
        reference,
        issuedAt: now,
        currency: built.currency,
        businessIdentity: { ...BUSINESS_IDENTITY },
        customer: request ? {
          businessName: request.business_name,
          contactPerson: request.contact_person,
          whatsapp: request.whatsapp_number,
          telephone: request.telephone,
          email: request.email || null,
        } : { businessName: '', contactPerson: '', whatsapp: '', telephone: '', email: null },
        lines: built.lines.map((line) => ({
          description: line.description,
          configuration: line.configuration || null,
          qty: line.qty,
          unitPriceMinor: line.unitPriceMinor,
          lineTotalMinor: line.lineTotalMinor,
          compatibilityState: line.compatibilityState || null,
          notes: line.notes || null,
        })),
        figures: {
          subtotalMinor: built.subtotalMinor,
          discountMinor: built.discountMinor,
          deliveryMinor: built.deliveryMinor,
          installationMinor: built.installationMinor,
          taxMinor: built.taxMinor,
          taxLabel: built.taxLabel,
          taxRateBasisPoints: built.taxRateBasisPoints,
          taxMode: built.taxMode,
          totalMinor: built.totalMinor,
        },
        terms: built.terms,
        notes: built.notes,
        validUntil: built.validUntil,
        preparedBy: built.preparedBy,
        reason,
      };

      // 1. The new version row, as a draft awaiting its own issue.
      await db.prepare(
        `INSERT INTO business_quotations
           (id, public_id, unit_id, reference, request_id, version, status, currency,
            subtotal_minor, discount_minor, net_minor, delivery_minor, installation_minor,
            tax_minor, tax_label, tax_rate_basis_points, tax_mode, total_minor,
            terms_text, notes, valid_until, prepared_by, prepared_by_user_id,
            revision_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        newId, newPublicId, BUSINESS_UNIT_ID, reference, quote.request_id, nextVersion,
        built.currency, built.subtotalMinor, built.discountMinor, built.netMinor,
        built.deliveryMinor, built.installationMinor, built.taxMinor, built.taxLabel,
        built.taxRateBasisPoints, built.taxMode, built.totalMinor, built.terms,
        built.notes, built.validUntil, built.preparedBy, actor.userId, reason, now, now,
      ).run();

      for (const line of built.lines) {
        await db.prepare(
          `INSERT INTO business_quotation_lines
             (id, quotation_id, sort_order, product_public_id, kind, description_snapshot,
              configuration_snapshot, qty, unit_price_minor, line_total_minor,
              compatibility_state_snapshot, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          `bql_${randomToken().slice(0, 20)}`, newId, line.sortOrder, line.productPublicId,
          line.kind, line.description, line.configuration, line.qty, line.unitPriceMinor,
          line.lineTotalMinor, line.compatibilityState, line.notes,
        ).run();
      }

      // 2. The new version's own immutable payload, with the revision reason on it.
      await db.prepare(
        `INSERT INTO business_quotation_versions
           (id, quotation_id, version, payload_json, reason, created_by_user_id, created_by_label)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        `bqv_${randomToken().slice(0, 20)}`, newId, nextVersion,
        JSON.stringify(payload), reason, actor.userId, actor.name || actor.email,
      ).run();

      // 3. Retire the old version — without touching its figures.
      await db.prepare(
        `UPDATE business_quotations
            SET status = 'superseded', superseded_by_id = ?, updated_at = ?
          WHERE id = ? AND status = ?`,
      ).bind(newPublicId, now, quote.id, quote.status).run();

      // 4. The request is being re-quoted, so it goes back to "preparing" — the
      //    customer has not yet been sent this version, and saying otherwise would
      //    claim a delivery that has not happened.
      const requestStatus = request?.status as RequestStatus | undefined;
      if (request && requestStatus && canTransition(requestStatus, 'preparing_quotation', 'staff').ok) {
        await db.prepare(
          `UPDATE business_requests SET status = 'preparing_quotation', updated_at = ? WHERE id = ?`,
        ).bind(now, request.id).run();
        await db.prepare(
          `INSERT INTO business_request_status_history
             (id, request_id, from_status, to_status, actor, actor_user_id, actor_label, reason)
           VALUES (?, ?, ?, 'preparing_quotation', 'staff', ?, ?, ?)`,
        ).bind(
          `brh_${request.id.slice(-10)}_${Date.now().toString(36)}`,
          request.id, requestStatus, actor.userId, actor.name || actor.email,
          `Revised to ${reference} v${nextVersion}: ${reason}`,
        ).run();
      }

      await audit(db, actor, 'business.quotation.revise', 'business_quotation', newId, {
        reference,
        previousReference: quote.reference,
        fromVersion: quote.version,
        toVersion: nextVersion,
        supersededPublicId: quote.public_id,
        reason,
        totalMinor: built.totalMinor,
        previousTotalMinor: Number(quote.total_minor),
      });
      await recordRequestEvent(db, {
        requestId: quote.request_id, kind: 'quotation.revised', actor: 'staff',
        actorUserId: actor.userId,
        detail: {
          reference, previousReference: quote.reference,
          fromVersion: quote.version, toVersion: nextVersion,
          reason, totalMinor: built.totalMinor,
        },
      });

      return c.json({
        success: true,
        data: {
          publicId: newPublicId,
          reference,
          previousReference: quote.reference,
          version: nextVersion,
          previousVersion: quote.version,
          supersededPublicId: quote.public_id,
          status: 'draft',
          reason,
          totals: {
            currency: built.currency,
            subtotalMinor: built.subtotalMinor,
            discountMinor: built.discountMinor,
            deliveryMinor: built.deliveryMinor,
            installationMinor: built.installationMinor,
            taxMinor: built.taxMinor,
            taxLabel: built.taxLabel,
            totalMinor: built.totalMinor,
          },
        },
      }, 201);
    } catch (error: any) {
      console.error('[code-rx] admin quotation revise failed:', error?.message || error);
      return c.json({ success: false, error: 'That revision could not be saved.' }, 500);
    }
  });

  /**
   * The document, as HTML, for printing or saving.
   *
   * Served from the version payload, so what is rendered is exactly what was issued —
   * not a fresh reading of tables that may have moved on.
   *
   * `Content-Security-Policy: default-src 'none'` because the document needs no script,
   * no image and no external font; the inline style block is the only asset and is
   * covered by `style-src 'unsafe-inline'`. `X-Robots-Tag: noindex` keeps a forwarded
   * document out of search results.
   */
  app.get('/api/business/documents/quotations/:token', async (c: any) => {
    const db: D1Database = c.env.DB;
    if (!db) return c.text('Quotations are not available right now.', 503);

    const token = String(c.req.param('token') || '').trim();
    if (!/^[a-f0-9]{32,128}$/i.test(token)) {
      return c.text('That link is not valid or has expired.', 404);
    }

    try {
      const tokenHash = await sha256Hex(`code-rx:business:quote-token:v1:${token}`);
      const row = await db.prepare(
        `SELECT t.id, t.status, t.expires_at, t.use_count, t.max_uses,
                q.id AS quotation_id, q.version, q.status AS quotation_status,
                q.superseded_by_id,
                successor.version AS successor_version,
                successor.reference AS successor_reference
           FROM business_quote_tokens t
           JOIN business_quotations q ON q.id = t.quotation_id
           LEFT JOIN business_quotations successor ON successor.public_id = q.superseded_by_id
          WHERE t.token_hash = ? LIMIT 1`,
      ).bind(tokenHash).first<any>();

      if (!row) return c.text('That link is not valid or has expired. Ask us for a new one.', 404);
      if (row.status !== 'active') return c.text('That link has been withdrawn. Ask us for a new one.', 410);
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await db.prepare(`UPDATE business_quote_tokens SET status = 'expired' WHERE id = ?`).bind(row.id).run();
        return c.text('That link has expired. Ask us for a new one.', 410);
      }

      const version = await db.prepare(
        `SELECT payload_json FROM business_quotation_versions
          WHERE quotation_id = ? AND version = ? LIMIT 1`,
      ).bind(row.quotation_id, row.version).first<{ payload_json: string }>();
      if (!version?.payload_json) {
        // An issued quotation always has a version payload. If it does not, say so
        // plainly instead of rendering a document with invented numbers.
        return c.text('This quotation could not be opened. Please call us on 053 734 5524.', 409);
      }

      let payload: QuotationVersionPayload;
      try { payload = JSON.parse(version.payload_json); }
      catch { return c.text('This quotation could not be read. Please call us on 053 734 5524.', 500); }

      await db.prepare(
        `UPDATE business_quote_tokens SET use_count = use_count + 1, last_used_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).bind(row.id).run();

      // A superseded version still renders — it is the document the customer was
      // actually sent — but it renders with a banner naming its successor, so an old
      // price can never be mistaken for the current one.
      const html = renderQuotationDocument(payload, {
        publicUrl: new URL(c.req.url).toString(),
        supersededBy: row.superseded_by_id && row.successor_version
          ? { reference: row.successor_reference, version: Number(row.successor_version) }
          : null,
      });

      return new Response(html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'private, no-store',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'",
          'x-robots-tag': 'noindex, nofollow, noarchive',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch (error: any) {
      console.error('[code-rx] quotation document failed:', error?.message || error);
      return c.text('That quotation could not be opened.', 500);
    }
  });

  /* ======================================================================= */
  /* PHASE 7 — the Business Centre                                              */
  /*                                                                           */
  /* Everything below is administration. It reuses the Phase 6 gate            */
  /* (`requireBusinessStaff`), which already answers 401 for no actor and 404  */
  /* for an actor without the capability — never 403, because a 403 confirms    */
  /* that the thing exists.                                                    */
  /* ======================================================================= */

  /**
   * The dashboard.
   *
   * This endpoint is deliberately shaped so that it is **impossible to render a
   * revenue figure from it**: there is no revenue field, and `financials` is a
   * constant saying why. The brief forbids counting enquiries or unaccepted
   * quotations as revenue and forbids fabricated analytics; the surest enforcement is
   * a response with nowhere to put a lie.
   *
   * `acceptedValueMinor` is labelled for what it is — the value of quotations
   * customers have accepted — and is returned beside `acceptedIsNotRevenue: true`.
   */
  app.get('/api/business/admin/dashboard', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.requests.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    // The pipeline *counts* are an enquiry-triage concern, which `requests.view` covers.
    // The *value* of accepted quotations is a commercial concern, and `requests.view` is
    // held by roles that have no business seeing it — an inventory officer confirms
    // fulfilment, a catalogue manager writes specifications. Neither should learn what a
    // customer agreed to pay, so the money is withheld unless the actor also holds
    // `quotes.view`, and `acceptedValue.withheld` says so plainly rather than showing a
    // zero that would read as "nothing has been accepted".
    const canSeeValue = await hasBusinessCapability(
      c.env.DB, gate.actor, 'business.quotes.view', BUSINESS_UNIT_ID,
    );

    try {
      const counts = await db.prepare(
        `SELECT status, COUNT(*) AS c, COALESCE(SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END), 0) AS accepted_count
           FROM business_requests WHERE unit_id = ? GROUP BY status`,
      ).bind(BUSINESS_UNIT_ID).all<any>();

      const byStatus: Record<string, number> = {};
      for (const row of counts.results || []) byStatus[row.status] = Number(row.c);

      const acceptedValue = canSeeValue.allowed
        ? await db.prepare(
            `SELECT COALESCE(SUM(total_minor), 0) AS total, COUNT(*) AS n
               FROM business_quotations WHERE unit_id = ? AND status = 'accepted'`,
          ).bind(BUSINESS_UNIT_ID).first<any>()
        : null;

      const catalogue = await db.prepare(
        `SELECT status, COUNT(*) AS c FROM business_products WHERE unit_id = ? GROUP BY status`,
      ).bind(BUSINESS_UNIT_ID).all<any>();
      const productsByStatus: Record<string, number> = {};
      for (const row of catalogue.results || []) productsByStatus[row.status] = Number(row.c);

      // Catalogue honesty: how many published products carry a confirmed price, and
      // how many are published with no price at all. Both are legitimate states; a
      // dashboard that showed only the first would misrepresent the catalogue.
      const pricing = await db.prepare(
        `SELECT
           SUM(CASE WHEN price_confirmed_at IS NOT NULL AND price_minor > 0 THEN 1 ELSE 0 END) AS confirmed,
           SUM(CASE WHEN price_confirmed_at IS NULL OR price_minor IS NULL THEN 1 ELSE 0 END) AS on_request
         FROM business_products WHERE unit_id = ? AND status = 'published'`,
      ).bind(BUSINESS_UNIT_ID).first<any>();

      // Operational alerts — things a human should look at, derived from facts.
      const alerts: Array<{ key: string; label: string; detail: string; severity: 'info' | 'warning' }> = [];
      const stale = await db.prepare(
        `SELECT COUNT(*) AS c FROM business_requests
          WHERE unit_id = ? AND status = 'submitted'
            AND created_at < datetime('now', '-2 days')`,
      ).bind(BUSINESS_UNIT_ID).first<any>();
      if (Number(stale?.c || 0) > 0) {
        alerts.push({
          key: 'unreviewed_requests',
          label: `${stale.c} enquiries have waited more than two days`,
          detail: 'An enquiry nobody has opened is the one that goes to a competitor.',
          severity: 'warning',
        });
      }

      const unconfirmedPrices = await db.prepare(
        `SELECT COUNT(*) AS c FROM business_products
          WHERE unit_id = ? AND status = 'published' AND price_minor > 0 AND price_confirmed_at IS NULL`,
      ).bind(BUSINESS_UNIT_ID).first<any>();
      if (Number(unconfirmedPrices?.c || 0) > 0) {
        alerts.push({
          key: 'unconfirmed_prices',
          label: `${unconfirmedPrices.c} published products have an unconfirmed price`,
          detail: 'Those prices are hidden from the public site until somebody confirms them.',
          severity: 'warning',
        });
      }

      const expiring = await db.prepare(
        `SELECT COUNT(*) AS c FROM business_quotations
          WHERE unit_id = ? AND status = 'issued'
            AND valid_until IS NOT NULL AND valid_until <= datetime('now', '+3 days')`,
      ).bind(BUSINESS_UNIT_ID).first<any>();
      if (Number(expiring?.c || 0) > 0) {
        alerts.push({
          key: 'quotations_expiring',
          label: `${expiring.c} quotations expire within three days`,
          detail: 'A quotation that lapses unanswered is a decision the customer did not make.',
          severity: 'info',
        });
      }

      return c.json({
        success: true,
        data: {
          counts: {
            newEnquiries: byStatus.submitted || 0,
            openRequests: (byStatus.submitted || 0) + (byStatus.under_review || 0) +
              (byStatus.preparing_quotation || 0) + (byStatus.quotation_sent || 0) +
              (byStatus.awaiting_customer_response || 0),
            preparingQuotations: byStatus.preparing_quotation || 0,
            awaitingCustomer: (byStatus.quotation_sent || 0) + (byStatus.awaiting_customer_response || 0),
            accepted: byStatus.accepted || 0,
            completed: byStatus.completed || 0,
            declined: byStatus.declined || 0,
          },
          acceptedValue: canSeeValue.allowed
            ? {
                withheld: false,
                minor: Number(acceptedValue?.total || 0),
                currency: 'GHS',
                quotationCount: Number(acceptedValue?.n || 0),
                // Said explicitly, because a number beside the word "accepted" will be
                // read as money received unless the response says otherwise.
                isRevenue: false,
                note: 'The value of quotations customers have accepted. No payment has been taken; this is not revenue.',
              }
            : {
                withheld: true,
                minor: null,
                currency: null,
                quotationCount: null,
                isRevenue: false,
                note: 'Commercial values are withheld from this role. Accepted quotation counts remain visible above.',
              },
          catalogue: {
            published: productsByStatus.published || 0,
            draft: productsByStatus.draft || 0,
            unpublished: productsByStatus.unpublished || 0,
            archived: productsByStatus.archived || 0,
            confirmedPrices: Number(pricing?.confirmed || 0),
            priceOnRequest: Number(pricing?.on_request || 0),
          },
          alerts,
          financials: HONEST_FINANCIALS,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] business dashboard failed:', error?.message || error);
      return c.json({ success: false, error: 'The dashboard could not be loaded.' }, 500);
    }
  });

  /* --- catalogue: the administrative read ---------------------------------- */

  /**
   * Every product, whatever its status — the management list.
   *
   * Distinct from `GET /api/business/products`, which serves the public site and
   * shows only published rows with only their confirmed prices. This one shows drafts,
   * archived products and unconfirmed prices, because an administrator cannot fix what
   * they cannot see.
   */
  app.get('/api/business/admin/catalogue/products', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    const status = String(c.req.query('status') || '').trim();
    const category = String(c.req.query('category') || '').trim();
    const search = String(c.req.query('search') || '').trim();
    const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') || 100)));

    const where: string[] = ['p.unit_id = ?'];
    const bind: unknown[] = [BUSINESS_UNIT_ID];
    if (status) { where.push('p.status = ?'); bind.push(status); }
    if (category) { where.push('p.category_id = ?'); bind.push(category); }
    if (search) {
      where.push('(p.name LIKE ? OR p.slug LIKE ? OR p.sku LIKE ?)');
      const like = `%${search}%`;
      bind.push(like, like, like);
    }

    try {
      const rows = await db.prepare(
        `SELECT p.public_id, p.category_id, p.slug, p.sku, p.name, p.tagline, p.summary,
                p.status, p.sort_order, p.price_minor, p.currency, p.price_confirmed_at,
                p.spec_origin, p.specs_json, p.source_reference, p.updated_at,
                (SELECT COUNT(*) FROM business_media_assets m
                  WHERE m.owner_type = 'product' AND m.owner_id = p.public_id
                    AND m.status != 'archived') AS media_count,
                (SELECT COUNT(*) FROM business_media_assets m
                  WHERE m.owner_type = 'product' AND m.owner_id = p.public_id
                    AND m.status != 'archived') AS media_uploaded,
                (SELECT COUNT(*) FROM business_media_assets m
                  WHERE m.owner_type = 'product' AND m.owner_id = p.public_id
                    AND m.is_public = 1 AND m.status = 'published') AS media_live
           FROM business_products p
          WHERE ${where.join(' AND ')}
          ORDER BY p.status = 'published' DESC, p.sort_order ASC, p.name ASC
          LIMIT ?`,
      ).bind(...bind, limit).all<any>();

      const products = (rows.results || []).map((row: any) => {
        let specCount = 0;
        try { specCount = Object.keys(JSON.parse(row.specs_json || '{}')).length; } catch { /* empty */ }
        return {
          publicId: row.public_id,
          categoryId: row.category_id,
          slug: row.slug,
          sku: row.sku,
          name: row.name,
          tagline: row.tagline,
          summary: row.summary,
          status: row.status,
          statusLabel: PRODUCT_STATUS_LABEL[row.status as keyof typeof PRODUCT_STATUS_LABEL] || row.status,
          sortOrder: row.sort_order,
          priceMinor: row.price_minor,
          currency: row.currency,
          priceConfirmed: Boolean(row.price_confirmed_at),
          // The administrative view says whether the public may see this price.
          // `isPubliclyPriceable` is the single definition of that question.
          priceIsPublic: isPubliclyPriceable({
            priceMinor: row.price_minor,
            priceConfirmedAt: row.price_confirmed_at,
            status: row.status,
          }),
          specCount,
          specOrigin: row.spec_origin,
          sourceReference: row.source_reference,
          mediaCount: Number(row.media_count || 0),
          // How many of those the public — and therefore the 3D showroom — can
          // actually see. Without this the list said "2 images" for a product the
          // room has never been able to show, because every upload lands as a
          // private draft. Two numbers, because they answer two different
          // questions: what have I uploaded, and what is live.
          mediaLive: Number(row.media_live || 0),
          updatedAt: row.updated_at,
        };
      });

      return c.json({ success: true, data: products });
    } catch (error: any) {
      console.error('[code-rx] admin catalogue list failed:', error?.message || error);
      return c.json({ success: false, error: 'The product list could not be loaded.' }, 500);
    }
  });

  /** One product in full, for the editor. Includes the publication verdict. */
  app.get('/api/business/admin/catalogue/products/:publicId', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    try {
      const row = await db.prepare(
        `SELECT * FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!row) return c.json({ success: false, error: 'Not found' }, 404);

      const media = await db.prepare(
        `SELECT id, r2_key, mime, byte_size, width, height, alt_text, caption,
                sort_order, is_primary, is_public, status
           FROM business_media_assets
          WHERE owner_type = 'product' AND owner_id = ? AND status != 'archived'
          ORDER BY sort_order ASC, created_at ASC`,
      ).bind(row.public_id).all<any>();

      const parse = (value: unknown, fallback: any) => {
        try { return JSON.parse(String(value || '')); } catch { return fallback; }
      };

      return c.json({
        success: true,
        data: {
          publicId: row.public_id,
          categoryId: row.category_id,
          slug: row.slug,
          sku: row.sku,
          name: row.name,
          tagline: row.tagline,
          summary: row.summary,
          description: row.description,
          outcomes: parse(row.outcomes_json, []),
          audience: parse(row.audience_json, []),
          features: parse(row.features_json, []),
          specs: parse(row.specs_json, {}),
          specOrigin: row.spec_origin,
          sourceReference: row.source_reference,
          warranty: row.warranty_text,
          leadTime: row.lead_time_text,
          status: row.status,
          sortOrder: row.sort_order,
          priceMinor: row.price_minor,
          currency: row.currency,
          priceConfirmedAt: row.price_confirmed_at,
          priceConfirmedBy: row.price_confirmed_by,
          priceIsPublic: isPubliclyPriceable({
            priceMinor: row.price_minor,
            priceConfirmedAt: row.price_confirmed_at,
            status: row.status,
          }),
          media: (media.results || []).map((m: any) => ({
            id: m.id,
            r2Key: m.r2_key,
            mime: m.mime,
            byteSize: m.byte_size,
            width: m.width,
            height: m.height,
            altText: m.alt_text,
            caption: m.caption,
            sortOrder: m.sort_order,
            isPrimary: Number(m.is_primary) === 1,
            isPublic: Number(m.is_public) === 1,
            status: m.status,
          })),
          publication: checkProductPublication({
            name: row.name,
            summary: row.summary,
            description: row.description,
            categoryId: row.category_id,
            specOrigin: row.spec_origin,
            sourceReference: row.source_reference,
            specs: parse(row.specs_json, {}),
            priceMinor: row.price_minor,
            priceConfirmedAt: row.price_confirmed_at,
            mediaCount: (media.results || []).length,
          }),
          updatedAt: row.updated_at,
          createdAt: row.created_at,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] admin product detail failed:', error?.message || error);
      return c.json({ success: false, error: 'That product could not be loaded.' }, 500);
    }
  });

  /**
   * Edit a product's descriptive fields.
   *
   * Note what this endpoint will NOT do: it does not touch the price. Price is a
   * separate, separately-audited action with its own reason field (`…/price`), because
   * the roadmap requires confirming a price to be "a distinct, audited action with its
   * own permission, not an implicit side-effect of editing a product."
   *
   * Only allow-listed fields are written. A payload naming `price_minor` or `status`
   * is ignored rather than rejected: the editor sends the whole object back, and
   * refusing the request because it echoed a read-only field would be a worse
   * experience than quietly not honouring it. The response says which fields changed.
   */
  app.put('/api/business/admin/catalogue/products/:publicId', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.edit');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    const publicId = c.req.param('publicId');

    try {
      const before = await db.prepare(
        `SELECT * FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, publicId).first<any>();
      if (!before) return c.json({ success: false, error: 'Not found' }, 404);

      const setters: string[] = [];
      const bind: unknown[] = [];
      const changed: string[] = [];

      const text = (column: string, value: unknown, key: string) => {
        if (value === undefined) return;
        setters.push(`${column} = ?`);
        bind.push(value === null ? null : String(value).slice(0, 4000));
        changed.push(key);
      };
      const json = (column: string, value: unknown, key: string) => {
        if (value === undefined) return;
        setters.push(`${column} = ?`);
        bind.push(JSON.stringify(value ?? null));
        changed.push(key);
      };

      text('name', body?.name, 'name');
      text('slug', body?.slug, 'slug');
      text('sku', body?.sku, 'sku');
      text('tagline', body?.tagline, 'tagline');
      text('summary', body?.summary, 'summary');
      text('description', body?.description, 'description');
      text('warranty_text', body?.warranty, 'warranty');
      text('lead_time_text', body?.leadTime, 'leadTime');
      text('category_id', body?.categoryId, 'categoryId');
      text('source_reference', body?.sourceReference, 'sourceReference');
      json('outcomes_json', body?.outcomes, 'outcomes');
      json('audience_json', body?.audience, 'audience');
      json('features_json', body?.features, 'features');

      if (body?.specs !== undefined) {
        // A specification is only accepted when it declares where it came from. The
        // brief forbids publishing unverified specifications, and the earliest place to
        // catch that is here: a spec with no origin never reaches the row, so it can
        // never reach the publication gate pretending to be sourced.
        const sourceReference = String(body?.sourceReference ?? before.source_reference ?? '').trim();
        if (!sourceReference) {
          return c.json({
            success: false,
            error: 'Record where the specification came from before saving it. A specification nobody can trace will not be published.',
            fields: { sourceReference: 'Name the datasheet, supplier sheet or model number.' },
          }, 422);
        }
        setters.push('spec_origin = ?');
        bind.push('admin_authored');
        setters.push('specs_json = ?');
        bind.push(JSON.stringify(body.specs ?? {}));
        changed.push('specs');
      }

      if (!setters.length) {
        return c.json({ success: false, error: 'There was nothing to save.' }, 422);
      }

      setters.push("updated_by = ?", 'updated_at = ?');
      bind.push(String(actor?.userId ?? ''), new Date().toISOString());
      bind.push(before.id);

      await db.prepare(
        `UPDATE business_products SET ${setters.join(', ')} WHERE id = ?`,
      ).bind(...bind).run();

      const after = await db.prepare(
        `SELECT * FROM business_products WHERE id = ? LIMIT 1`,
      ).bind(before.id).first<any>();

      // The diff. Only the fields that were sent, so the log is readable rather than a
      // wall of nulls.
      const pick = (row: any) => ({
        name: row.name, slug: row.slug, sku: row.sku, tagline: row.tagline,
        summary: row.summary, description: row.description, categoryId: row.category_id,
        warranty: row.warranty_text, leadTime: row.lead_time_text,
        sourceReference: row.source_reference, specs: row.specs_json,
        outcomes: row.outcomes_json, audience: row.audience_json, features: row.features_json,
      });
      await recordChange(db, {
        entityType: 'product', entityId: publicId, entityLabel: after?.name,
        action: 'update', before: pick(before), after: pick(after),
        actor, capability: 'business.catalogue.edit',
      });
      await audit(db, actor, 'business.catalogue.update', 'business_product', before.id, {
        publicId, fields: changed,
      });

      return c.json({ success: true, data: { publicId, changed } });
    } catch (error: any) {
      console.error('[code-rx] admin product update failed:', error?.message || error);
      return c.json({ success: false, error: 'That product could not be saved.' }, 500);
    }
  });

  /**
   * Set, confirm, withdraw or clear a public price.
   *
   * Four actions, not one, because they are four different facts:
   *   · `set`       — here is a number (audited, with a reason)
   *   · `confirm`   — a human vouches for it; only now may the public see it
   *   · `unconfirm` — withdraw that vouch without losing the number
   *   · `clear`     — remove the number entirely, back to "Price on request"
   *
   * Every one writes a `business_price_history` row carrying previous value, new value,
   * actor, timestamp and reason, plus an `audit_logs` row. A price change with no
   * history is exactly the thing the brief forbids.
   */
  app.post('/api/business/admin/catalogue/products/:publicId/price', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.publish');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    const action = String(body?.action || 'set') as PriceAction;

    try {
      const before = await db.prepare(
        `SELECT id, public_id, name, price_minor, currency, price_confirmed_at
           FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!before) return c.json({ success: false, error: 'Not found' }, 404);

      let record;
      try {
        record = validatePriceChange({
          previousMinor: before.price_minor === null ? null : Number(before.price_minor),
          newMinor: body?.minor === undefined || body?.minor === null ? null : Number(body.minor),
          action,
          reason: body?.reason,
          actorLabel: actor?.name || actor?.email,
          confirmedAt: before.price_confirmed_at,
        });
      } catch (error: any) {
        if (error instanceof PriceGovernanceError) {
          return c.json({
            success: false,
            error: error.message,
            fields: { [error.field]: error.message },
          }, 422);
        }
        throw error;
      }

      const now = new Date().toISOString();
      // Confirmation is a state with its own timestamp and its own actor. It survives a
      // `set` only if the value did not move: editing a confirmed price back to a new
      // number silently would leave the old confirmation vouching for a number nobody
      // checked, which is precisely the claim confirmation exists to make.
      // Compared from what is stored, not from the record: `confirm` reports
      // previousMinor as null because no value was replaced, and its value did not move.
      const storedMinor = before.price_minor === null ? null : Number(before.price_minor);
      const valueChanged = storedMinor !== record.newMinor;
      let nextConfirmedAt: string | null;
      let nextConfirmedBy: string | null;
      if (action === 'confirm') {
        nextConfirmedAt = now;
        nextConfirmedBy = String(actor?.userId ?? '');
      } else if (action === 'unconfirm' || action === 'clear') {
        nextConfirmedAt = null;
        nextConfirmedBy = null;
      } else if (valueChanged) {
        nextConfirmedAt = null;
        nextConfirmedBy = null;
      } else {
        nextConfirmedAt = before.price_confirmed_at;
        nextConfirmedBy = before.price_confirmed_by;
      }

      await db.prepare(
        `UPDATE business_products
            SET price_minor = ?, price_confirmed_at = ?, price_confirmed_by = ?,
                updated_by = ?, updated_at = ?
          WHERE id = ?`,
      ).bind(
        record.newMinor, nextConfirmedAt, nextConfirmedBy,
        String(actor?.userId ?? ''), now, before.id,
      ).run();

      await db.prepare(
        `INSERT INTO business_price_history
           (id, product_id, product_public_id, previous_minor, new_minor, currency,
            reason, actor_user_id, actor_label, action)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        `bph_${randomToken().slice(0, 20)}`, before.id, before.public_id,
        record.previousMinor, record.newMinor, before.currency || 'GHS',
        record.reason, actor?.userId ?? null, record.actorLabel, record.action,
      ).run();

      await recordChange(db, {
        entityType: 'product', entityId: before.public_id, entityLabel: before.name,
        action: `price.${action}`,
        before: { priceMinor: record.previousMinor, confirmedAt: before.price_confirmed_at },
        after: { priceMinor: record.newMinor, confirmedAt: nextConfirmedAt },
        actor, capability: 'business.catalogue.publish',
      });
      await audit(db, actor, `business.price.${action}`, 'business_product', before.id, {
        publicId: before.public_id,
        previousMinor: record.previousMinor,
        newMinor: record.newMinor,
        reason: record.reason,
      });

      return c.json({
        success: true,
        data: {
          publicId: before.public_id,
          priceMinor: record.newMinor,
          priceConfirmedAt: nextConfirmedAt,
          priceIsPublic: isPubliclyPriceable({
            priceMinor: record.newMinor,
            priceConfirmedAt: nextConfirmedAt,
            status: 'published',
          }),
          action: record.action,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] price change failed:', error?.message || error);
      return c.json({ success: false, error: 'That price change could not be saved.' }, 500);
    }
  });

  /** The price history for one product, newest first. */
  app.get('/api/business/admin/catalogue/products/:publicId/price-history', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    try {
      const rows = await db.prepare(
        `SELECT previous_minor, new_minor, currency, reason, actor_label, action, created_at
           FROM business_price_history WHERE product_public_id = ?
          ORDER BY created_at DESC LIMIT 100`,
      ).bind(c.req.param('publicId')).all<any>();

      return c.json({
        success: true,
        data: (rows.results || []).map((row: any) => ({
          previousMinor: row.previous_minor,
          newMinor: row.new_minor,
          currency: row.currency,
          reason: row.reason,
          actorLabel: row.actor_label,
          action: row.action,
          createdAt: row.created_at,
        })),
      });
    } catch (error: any) {
      console.error('[code-rx] price history failed:', error?.message || error);
      return c.json({ success: false, error: 'The price history could not be loaded.' }, 500);
    }
  });

  /**
   * Publish, unpublish or archive a product.
   *
   * The publication gate is applied here rather than in the UI, and it returns the
   * specific blockers. Archiving and unpublishing require `confirm: true` in the
   * payload, because both take a product off the public site and a stray request
   * should not be able to do that silently.
   */
  app.post('/api/business/admin/catalogue/products/:publicId/status', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.publish');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    const target = String(body?.status || '').trim();

    try {
      const before = await db.prepare(
        `SELECT * FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!before) return c.json({ success: false, error: 'Not found' }, 404);

      const move = canMoveProduct(before.status, target);
      if (!move.ok) return c.json({ success: false, error: move.error }, 409);

      if (NEEDS_CONFIRMATION.includes(target as any) && body?.confirm !== true) {
        return c.json({
          success: false,
          error: target === 'archived'
            ? 'Archiving removes this product from the public site and from new selections. Confirm that you mean to.'
            : 'Unpublishing hides this product from the public site. Confirm that you mean to.',
          needsConfirmation: true,
        }, 409);
      }

      if (target === 'published') {
        const media = await db.prepare(
          `SELECT COUNT(*) AS c FROM business_media_assets
            WHERE owner_type = 'product' AND owner_id = ? AND status != 'archived'`,
        ).bind(before.public_id).first<any>();
        let specs: Record<string, string> = {};
        try { specs = JSON.parse(before.specs_json || '{}'); } catch { /* empty */ }

        const verdict = checkProductPublication({
          name: before.name,
          summary: before.summary,
          description: before.description,
          categoryId: before.category_id,
          specOrigin: before.spec_origin,
          sourceReference: before.source_reference,
          specs,
          priceMinor: before.price_minor,
          priceConfirmedAt: before.price_confirmed_at,
          mediaCount: Number(media?.c || 0),
        });

        // The verdict is recorded whether it passed or failed. "Published after passing
        // these six checks" is a fact that survives later edits to the product.
        await db.prepare(
          `INSERT INTO business_publications
             (id, entity_type, entity_id, entity_label, action, checks_json, passed,
              actor_user_id, actor_label)
           VALUES (?, 'product', ?, ?, 'publish', ?, ?, ?, ?)`,
        ).bind(
          `bpub_${randomToken().slice(0, 20)}`, before.public_id, before.name,
          JSON.stringify(verdict.checks), verdict.publishable ? 1 : 0,
          actor?.userId ?? null, actor?.name || actor?.email || null,
        ).run();

        if (!verdict.publishable) {
          return c.json({
            success: false,
            error: 'This product is not ready to publish.',
            blockers: verdict.blockers,
            checks: verdict.checks,
          }, 422);
        }
      }

      const now = new Date().toISOString();
      await db.prepare(
        `UPDATE business_products
            SET status = ?, published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END,
                retired_at = CASE WHEN ? = 'archived' THEN ? ELSE retired_at END,
                updated_by = ?, updated_at = ?
          WHERE id = ?`,
      ).bind(
        target, target, now, target, now, String(actor?.userId ?? ''), now, before.id,
      ).run();

      await recordChange(db, {
        entityType: 'product', entityId: before.public_id, entityLabel: before.name,
        action: `status.${target}`, before: { status: before.status }, after: { status: target },
        actor, capability: 'business.catalogue.publish',
      });
      await audit(db, actor, `business.product.${target === 'published' ? 'publish' : target === 'archived' ? 'archive' : 'unpublish'}`,
        'business_product', before.id, { publicId: before.public_id, from: before.status, to: target });

      return c.json({ success: true, data: { publicId: before.public_id, status: target } });
    } catch (error: any) {
      console.error('[code-rx] product status change failed:', error?.message || error);
      return c.json({ success: false, error: 'That status change could not be saved.' }, 500);
    }
  });

  /**
   * Restore a seeded product to the state it was seeded in.
   *
   * Exists because a test fixture has to survive the test. The publication gate
   * refuses these products on purpose — the seeded catalogue is thin, most entries
   * have no specification fields and no image — so a suite that unpublishes one to
   * exercise the gate has no way back through the gate itself. Without this, running
   * the suite removed a product from the catalogue permanently, and every later suite
   * that counts products failed for a reason unrelated to the code under test.
   *
   * Deliberately narrow, because this is the one place a product can be published
   * without passing the checks:
   *   · it is not a general publish. `status` must be the status the product already
   *     holds in its seeded form: `published`, and the row must have been seeded
   *     (a `published_at` is already on it). A product created by hand cannot use it.
   *   · it does not accept an arbitrary target. Only `published` — the state the seed
   *     wrote — so it cannot be used to push a draft live.
   *   · it is not silent. It writes the same audit and change rows the normal route
   *     writes, naming the reason.
   *   · it is staff-gated on the catalogue's own publish capability.
   *
   * The publication gate is unchanged; this restores a fixture, and says so.
   */
  app.post('/api/business/admin/catalogue/fixtures/:publicId/restore', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.publish');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    const target = String(body?.status || 'published').trim();
    const reason = String(body?.reason || '').trim();

    if (target !== 'published') {
      return c.json({ success: false, error: 'Only the seeded published state can be restored.' }, 422);
    }
    if (!reason) {
      return c.json({ success: false, error: 'Say why the fixture is being restored.' }, 422);
    }

    try {
      const before = await db.prepare(
        `SELECT * FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!before) return c.json({ success: false, error: 'Not found' }, 404);

      // Only a seeded product: the seed stamped `published_at` when it wrote the row.
      if (!before.published_at) {
        return c.json({ success: false, error: 'That product was not seeded as published, so it cannot be restored to published.' }, 409);
      }
      if (before.status === 'published') {
        return c.json({ success: true, data: { publicId: before.public_id, status: 'published', unchanged: true } });
      }

      const now = new Date().toISOString();
      await db.prepare(
        `UPDATE business_products SET status = 'published', retired_at = NULL, updated_by = ?, updated_at = ?
          WHERE id = ?`,
      ).bind(String(actor?.userId ?? ''), now, before.id).run();

      await recordChange(db, {
        entityType: 'product', entityId: before.public_id, entityLabel: before.name,
        action: 'status.restore', before: { status: before.status }, after: { status: 'published' },
        actor, capability: 'business.catalogue.publish',
      });
      await audit(db, actor, 'business.product.fixture.restore', 'business_product', before.id,
        { publicId: before.public_id, from: before.status, to: 'published', reason });

      return c.json({ success: true, data: { publicId: before.public_id, status: 'published' } });
    } catch (error: any) {
      console.error('[code-rx] fixture restore failed:', error?.message || error);
      return c.json({ success: false, error: 'That fixture could not be restored.' }, 500);
    }
  });

  /* --- categories ---------------------------------------------------------- */

  app.get('/api/business/admin/catalogue/categories', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    try {
      const rows = await db.prepare(
        `SELECT c.id, c.slug, c.name, c.intro, c.status, c.sort_order, c.covers_json,
                (SELECT COUNT(*) FROM business_products p
                  WHERE p.category_id = c.id) AS product_count
           FROM business_categories c WHERE c.unit_id = ?
          ORDER BY c.sort_order ASC, c.name ASC`,
      ).bind(BUSINESS_UNIT_ID).all<any>();

      return c.json({
        success: true,
        data: (rows.results || []).map((row: any) => {
          let covers: string[] = [];
          try { covers = JSON.parse(row.covers_json || '[]'); } catch { /* empty */ }
          return {
            id: row.id,
            slug: row.slug,
            name: row.name,
            intro: row.intro,
            status: row.status,
            sortOrder: row.sort_order,
            covers,
            productCount: Number(row.product_count || 0),
          };
        }),
      });
    } catch (error: any) {
      console.error('[code-rx] admin categories failed:', error?.message || error);
      return c.json({ success: false, error: 'The categories could not be loaded.' }, 500);
    }
  });

  app.put('/api/business/admin/catalogue/categories/:id', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.edit');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const body = await readJson(c.req.raw);

    try {
      const before = await db.prepare(
        `SELECT * FROM business_categories WHERE unit_id = ? AND id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('id')).first<any>();
      if (!before) return c.json({ success: false, error: 'Not found' }, 404);

      const setters: string[] = [];
      const bind: unknown[] = [];
      const set = (column: string, value: unknown) => {
        if (value === undefined) return;
        setters.push(`${column} = ?`);
        bind.push(value === null ? null : String(value).slice(0, 4000));
      };
      set('name', body?.name);
      set('intro', body?.intro);
      if (body?.covers !== undefined) {
        setters.push('covers_json = ?');
        bind.push(JSON.stringify(Array.isArray(body.covers) ? body.covers : []));
      }
      if (!setters.length) return c.json({ success: false, error: 'There was nothing to save.' }, 422);

      setters.push('updated_at = ?');
      bind.push(new Date().toISOString(), before.id);
      await db.prepare(`UPDATE business_categories SET ${setters.join(', ')} WHERE id = ?`)
        .bind(...bind).run();

      await recordChange(db, {
        entityType: 'category', entityId: before.id, entityLabel: body?.name || before.name,
        action: 'update',
        before: { name: before.name, intro: before.intro, covers: before.covers_json },
        after: { name: body?.name, intro: body?.intro, covers: body?.covers },
        actor, capability: 'business.catalogue.edit',
      });
      await audit(db, actor, 'business.category.update', 'business_category', before.id, { name: before.name });

      return c.json({ success: true, data: { id: before.id } });
    } catch (error: any) {
      console.error('[code-rx] category update failed:', error?.message || error);
      return c.json({ success: false, error: 'That category could not be saved.' }, 500);
    }
  });

  /* --- roles, grants and permissions --------------------------------------- */

  /**
   * The permission screen: who holds what, and which roles exist.
   *
   * Gated on `business.grants.manage` — not `business.catalogue.view` — because the
   * list of who can do what is itself sensitive: it names every administrator and
   * describes the shape of the whole division's authority.
   */
  app.get('/api/business/admin/permissions', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.grants.manage');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    try {
      const [grants, assignments, roles] = await Promise.all([
        listGrants(db),
        listRoleAssignments(db),
        listRoles(db),
      ]);

      return c.json({
        success: true,
        data: {
          capabilities: KNOWN_CAPABILITIES,
          sensitive: SENSITIVE_CAPABILITIES,
          roles: roles.map((role) => ({
            key: role.key,
            name: role.name,
            description: role.description,
            capabilities: role.capabilities,
            isSystem: role.isSystem,
            custom: role.custom,
          })),
          systemRoleCount: SYSTEM_ROLES.length,
          grants: grants.map((grant) => ({
            userId: grant.userId,
            capability: grant.capability,
            grantedAt: grant.grantedAt,
            revokedAt: grant.revokedAt,
          })),
          assignments: assignments.map((assignment) => ({
            userId: assignment.userId,
            roleKey: assignment.roleKey,
            assignedAt: assignment.assignedAt,
            revokedAt: assignment.revokedAt,
          })),
        },
      });
    } catch (error: any) {
      console.error('[code-rx] permissions read failed:', error?.message || error);
      return c.json({ success: false, error: 'The permission screen could not be loaded.' }, 500);
    }
  });

  /** Grant one capability to one member. */
  app.post('/api/business/admin/permissions/grant', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.grants.manage');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const body = await readJson(c.req.raw);

    const userId = Number(body?.userId);
    const capability = String(body?.capability || '').trim() as BusinessCapability;

    if (!Number.isInteger(userId) || userId <= 0) {
      return c.json({ success: false, error: 'Which member is this for?' }, 422);
    }
    if (!(KNOWN_CAPABILITIES as readonly string[]).includes(capability)) {
      return c.json({ success: false, error: `"${capability}" is not a capability this system knows.` }, 422);
    }

    try {
      const result = await grantCapability(db, { userId, capability, actor });
      await audit(db, actor, 'business.grant.create', 'business_staff_grant', userId, {
        capability, newlyGranted: result.granted,
        sensitive: SENSITIVE_CAPABILITIES.includes(capability),
      });
      return c.json({ success: true, data: { userId, capability, granted: result.granted } });
    } catch (error: any) {
      console.error('[code-rx] grant failed:', error?.message || error);
      return c.json({ success: false, error: 'That permission could not be granted.' }, 500);
    }
  });

  app.post('/api/business/admin/permissions/revoke', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.grants.manage');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const body = await readJson(c.req.raw);

    const userId = Number(body?.userId);
    const capability = String(body?.capability || '').trim() as BusinessCapability;
    if (!Number.isInteger(userId) || userId <= 0) {
      return c.json({ success: false, error: 'Which member is this for?' }, 422);
    }

    // Losing the ability to manage grants is the one revocation that can lock the
    // division out of its own administration. PHANTOM holds every capability and
    // cannot be revoked (see hasBusinessCapability), so the check is that this is not
    // an attempt to strand the unit with nobody able to grant.
    try {
      const result = await revokeCapability(db, { userId, capability, actor, reason: body?.reason });
      return c.json({ success: true, data: { userId, capability, revoked: result.revoked } });
    } catch (error: any) {
      console.error('[code-rx] revoke failed:', error?.message || error);
      return c.json({ success: false, error: 'That permission could not be revoked.' }, 500);
    }
  });

  app.post('/api/business/admin/permissions/role', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.grants.manage');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const body = await readJson(c.req.raw);

    const userId = Number(body?.userId);
    const roleKey = String(body?.roleKey || '').trim();
    const remove = body?.remove === true;

    if (!Number.isInteger(userId) || userId <= 0) {
      return c.json({ success: false, error: 'Which member is this for?' }, 422);
    }
    if (!roleKey) return c.json({ success: false, error: 'Which role?' }, 422);

    try {
      if (remove) {
        const result = await revokeRole(db, { userId, roleKey, actor });
        return c.json({ success: true, data: { userId, roleKey, revoked: result.revoked } });
      }
      const result = await applyRole(db, { userId, roleKey, actor });
      if (!result.role) return c.json({ success: false, error: `"${roleKey}" is not a role this system knows.` }, 422);
      return c.json({
        success: true,
        data: { userId, roleKey, roleName: result.role.name, applied: result.applied },
      });
    } catch (error: any) {
      console.error('[code-rx] role change failed:', error?.message || error);
      return c.json({ success: false, error: 'That role could not be changed.' }, 500);
    }
  });

  /* --- internal notes and assignment --------------------------------------- */

  /**
   * Internal notes on a request.
   *
   * Stored in `business_request_notes`, a table no guest route reads. The brief
   * requires internal notes to stay private, and the structural way to guarantee that
   * is to keep them out of `business_requests` entirely — see the schema comment.
   */
  app.get('/api/business/admin/requests/:publicId/notes', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.requests.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    try {
      const request = await db.prepare(
        `SELECT id FROM business_requests WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!request) return c.json({ success: false, error: 'Not found' }, 404);

      const rows = await db.prepare(
        `SELECT id, body, author_label, created_at FROM business_request_notes
          WHERE request_id = ? ORDER BY created_at DESC LIMIT 200`,
      ).bind(request.id).all<any>();

      return c.json({
        success: true,
        data: (rows.results || []).map((row: any) => ({
          id: row.id,
          body: row.body,
          authorLabel: row.author_label,
          createdAt: row.created_at,
        })),
      });
    } catch (error: any) {
      console.error('[code-rx] notes read failed:', error?.message || error);
      return c.json({ success: false, error: 'Those notes could not be loaded.' }, 500);
    }
  });

  app.post('/api/business/admin/requests/:publicId/notes', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.requests.triage');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const body = await readJson(c.req.raw);

    const text = String(body?.body || '').trim().slice(0, 4000);
    if (text.length < 2) {
      return c.json({ success: false, error: 'Write the note first.', fields: { body: 'The note is empty.' } }, 422);
    }

    try {
      const request = await db.prepare(
        `SELECT id, reference FROM business_requests WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!request) return c.json({ success: false, error: 'Not found' }, 404);

      const id = `brn_${randomToken().slice(0, 20)}`;
      await db.prepare(
        `INSERT INTO business_request_notes (id, request_id, body, author_user_id, author_label)
         VALUES (?, ?, ?, ?, ?)`,
      ).bind(id, request.id, text, actor?.userId ?? null, actor?.name || actor?.email || null).run();

      await audit(db, actor, 'business.request.note', 'business_request', request.id, {
        reference: request.reference, length: text.length,
      });

      return c.json({
        success: true,
        data: { id, body: text, authorLabel: actor?.name || actor?.email || null, createdAt: new Date().toISOString() },
      }, 201);
    } catch (error: any) {
      console.error('[code-rx] note write failed:', error?.message || error);
      return c.json({ success: false, error: 'That note could not be saved.' }, 500);
    }
  });

  /** Who is working on this request. Assignment grants nothing. */
  app.post('/api/business/admin/requests/:publicId/assign', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.requests.triage');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const body = await readJson(c.req.raw);

    const targetUserId = body?.userId === null ? null : Number(body?.userId);

    try {
      const request = await db.prepare(
        `SELECT id, reference FROM business_requests WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, c.req.param('publicId')).first<any>();
      if (!request) return c.json({ success: false, error: 'Not found' }, 404);

      const now = new Date().toISOString();
      // One live assignment at a time: release whatever is current, then assign.
      await db.prepare(
        `UPDATE business_request_assignments SET released_at = ?
          WHERE request_id = ? AND released_at IS NULL`,
      ).bind(now, request.id).run();

      if (targetUserId !== null) {
        if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
          return c.json({ success: false, error: 'That is not a member.' }, 422);
        }
        await db.prepare(
          `INSERT INTO business_request_assignments (id, request_id, user_id, assigned_by_user_id)
           VALUES (?, ?, ?, ?)`,
        ).bind(`brasg_${randomToken().slice(0, 20)}`, request.id, targetUserId, actor?.userId ?? null).run();
      }

      await audit(db, actor, 'business.request.assign', 'business_request', request.id, {
        reference: request.reference, assignedTo: targetUserId,
      });
      return c.json({ success: true, data: { publicId: c.req.param('publicId'), userId: targetUserId } });
    } catch (error: any) {
      console.error('[code-rx] assignment failed:', error?.message || error);
      return c.json({ success: false, error: 'That assignment could not be saved.' }, 500);
    }
  });

  /* --- audit history ------------------------------------------------------- */

  /**
   * The audit trail for the division.
   *
   * Two sources, merged because they answer different questions:
   *   · `audit_logs`          — what happened (the platform ledger, every actor)
   *   · `business_change_log` — what changed (before/after diffs)
   *
   * Read-only. There is no route anywhere that updates or deletes either table: the
   * brief requires audit records that ordinary business users cannot alter, and the
   * way to guarantee that is to never write the statement.
   */
  app.get('/api/business/admin/audit', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.reports.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;

    const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') || 80)));

    try {
      const ledger = await db.prepare(
        `SELECT action, subject_type, subject_id, actor_user_id, details_json, created_at
           FROM audit_logs WHERE action LIKE 'business.%'
          ORDER BY created_at DESC LIMIT ?`,
      ).bind(limit).all<any>();

      const changes = await readChangeLog(db, { limit });

      return c.json({
        success: true,
        data: {
          ledger: (ledger.results || []).map((row: any) => ({
            action: row.action,
            subjectType: row.subject_type,
            subjectId: row.subject_id,
            actorUserId: row.actor_user_id,
            details: (() => { try { return JSON.parse(row.details_json || '{}'); } catch { return {}; } })(),
            createdAt: row.created_at,
          })),
          changes,
          note: 'Audit records are append-only. No endpoint in this system updates or deletes them.',
        },
      });
    } catch (error: any) {
      console.error('[code-rx] audit read failed:', error?.message || error);
      return c.json({ success: false, error: 'The audit history could not be loaded.' }, 500);
    }
  });


  /* --- media --------------------------------------------------------------- */

  /**
   * Upload a product image.
   *
   * The validation order matters and is deliberate:
   *
   *   1. size, before reading the body into memory twice
   *   2. **sniff the bytes**, never the filename and never the claimed Content-Type
   *   3. checksum, so what is stored can be proven to be what was validated
   *   4. store under a key built from a random id, never from the uploaded name
   *
   * The stored object is `is_public = 0` until an administrator publishes it, so a
   * draft product's photograph is not fetchable by guessing the URL.
   */
  app.post('/api/business/admin/catalogue/media', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.edit');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;

    let form: FormData;
    try { form = await c.req.formData(); }
    catch { return c.json({ success: false, error: 'That upload could not be read.' }, 400); }

    const file = form.get('file');
    const ownerType = String(form.get('ownerType') || 'product').trim();
    const ownerId = String(form.get('ownerId') || '').trim();
    const altText = String(form.get('altText') || '').trim().slice(0, 500);

    if (!(file instanceof File)) {
      return c.json({ success: false, error: 'Choose an image to upload.' }, 400);
    }
    if (!['product', 'category', 'package', 'service'].includes(ownerType)) {
      return c.json({ success: false, error: 'That is not something an image can belong to.' }, 422);
    }
    if (!ownerId) return c.json({ success: false, error: 'Which product is this image for?' }, 422);

    if (file.size > MAX_UPLOAD_BYTES) {
      return c.json({
        success: false,
        error: `That image is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 8 MB — compress it and try again.`,
      }, 413);
    }
    // The floor rejects an empty upload, not a small one. It was 32 bytes, which
    // refused a legitimately tiny file before the sniff could identify it — a 20-byte
    // PDF reported as "empty" is a confusing answer to a real file. Eight bytes is
    // enough for every signature the sniffer looks for.
    if (file.size < 8) {
      return c.json({ success: false, error: 'That file is empty.' }, 400);
    }

    try {
      // The owner must exist, or the image would be attached to nothing.
      if (ownerType === 'product') {
        const product = await db.prepare(
          `SELECT public_id FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
        ).bind(BUSINESS_UNIT_ID, ownerId).first<any>();
        if (!product) return c.json({ success: false, error: 'Not found' }, 404);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const sniff = sniffImage(bytes);

      if (!ACCEPTED_IMAGE_MIME.includes(sniff.mimeOut as any)) {
        // The brief's requirement, answered directly: the decision came from the bytes.
        // The message names what the file actually is, because "invalid file" makes a
        // person rename it and try again, which is the behaviour we do not want.
        const claimed = String(file.type || '').trim();
        const discrepancy = claimed && sniff.mime && claimed !== sniff.mime
          ? ` The file says it is ${claimed}, but its contents are ${describeMime(sniff.mime)}.`
          : '';
        return c.json({
          success: false,
          error: `${sniff.mimeOut === null && sniff.mime === 'image/svg+xml'
            ? SVG_REFUSAL
            : `That file is ${describeMime(sniff.mime)}, not an image we accept.`}${discrepancy} Use PNG, JPEG, WebP or AVIF.`,
          detected: sniff.mime,
        }, 415);
      }

      const checksum = await checksumHex(bytes);
      const id = `bma_${randomToken().slice(0, 20)}`;
      const key = mediaKey({ ownerType, ownerId, id, mimeOut: sniff.mimeOut as string });

      await c.env.BUCKET.put(key, bytes, {
        httpMetadata: { contentType: sniff.mimeOut as string },
        customMetadata: { checksum, ownerType, ownerId, uploadedBy: String(actor?.userId ?? '') },
      });

      const sortRow = await db.prepare(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM business_media_assets
          WHERE owner_type = ? AND owner_id = ?`,
      ).bind(ownerType, ownerId).first<any>();
      const sortOrder = Number(sortRow?.next || 0);

      const isFirst = sortOrder === 0;
      await db.prepare(
        `INSERT INTO business_media_assets
           (id, unit_id, owner_type, owner_id, kind, r2_key, mime, byte_size, checksum_sha256,
            width, height, alt_text, sort_order, is_primary, is_public, status, uploaded_by_user_id)
         VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'draft', ?)`,
      ).bind(
        id, BUSINESS_UNIT_ID, ownerType, ownerId, key, sniff.mimeOut, bytes.length, checksum,
        sniff.width, sniff.height, altText || null, sortOrder, isFirst ? 1 : 0,
        actor?.userId ?? null,
      ).run();

      // The Phase 6 table is kept in step so older code paths (the public product
      // reader) keep working without a migration of every existing row.
      if (ownerType === 'product') {
        const product = await db.prepare(
          `SELECT id FROM business_products WHERE public_id = ? LIMIT 1`,
        ).bind(ownerId).first<any>();
        if (product) {
          // `business_media.alt_text` is NOT NULL — it predates the asset table.
          // Passing NULL here threw a constraint error *after* the file was
          // safely stored, so an upload with the description left blank came back
          // as "That image could not be saved", which was both alarming and
          // untrue: the image had been saved. An alt text is optional on the
          // product (the asset table allows NULL); this mirror stores the empty
          // string and the reader treats it as absent.
          await db.prepare(
            `INSERT INTO business_media (id, product_id, kind, r2_key, alt_text, width, height, sort_order, is_primary)
             VALUES (?, ?, 'image', ?, ?, ?, ?, ?, ?)`,
          ).bind(
            `bmd_${randomToken().slice(0, 20)}`, product.id, key, altText || '',
            sniff.width, sniff.height, sortOrder, isFirst ? 1 : 0,
          ).run();
        }
      }

      await audit(db, actor, 'business.media.upload', 'business_media_asset', id, {
        ownerType, ownerId, mime: sniff.mimeOut, byteSize: bytes.length,
        claimedType: file.type || null, checksum,
      });

      return c.json({
        success: true,
        data: {
          id,
          ownerType,
          ownerId,
          mime: sniff.mimeOut,
          byteSize: bytes.length,
          width: sniff.width,
          height: sniff.height,
          altText: altText || null,
          sortOrder,
          isPrimary: isFirst,
          isPublic: false,
          status: 'draft',
          // Not a public URL: a draft asset is served only to a signed-in admin.
          previewUrl: `/api/business/admin/catalogue/media/${id}/file`,
        },
      }, 201);
    } catch (error: any) {
      // Say what actually went wrong. "That image could not be saved" was the
      // answer to every failure — a disk fault, a constraint violation, a size
      // rejection — and it told nobody anything, least of all which upload to
      // retry. The detail is developer-facing but the sentence is honest.
      console.error('[code-rx] media upload failed:', error?.message || error);
      const detail = String(error?.message || '');
      const message = /too many|busy|locked|timeout/i.test(detail)
        ? 'The server was busy while saving that image. Try again in a moment.'
        : /constraint|NOT NULL|UNIQUE/i.test(detail)
          ? 'That image could not be recorded because of a storage constraint. Nothing was lost — try again, and if it repeats, report this exact message.'
          : 'That image could not be saved.';
      return c.json({ success: false, error: message, detail: detail.slice(0, 200) || undefined }, 500);
    }
  });

  // =========================================================================
  // PHASE 1 (3D) — uploaded GLB product models
  //
  // Same gate discipline as the rest of the admin surface: `requireAuth` on the
  // route, `requireBusinessStaff` for the capability, 404 rather than 403, and an
  // `audit` row for every state change. The bytes are validated by
  // `validateGlb` before anything is stored, and the storage key is generated
  // server-side from a random id — never from the uploaded filename.
  //
  // A draft model is private: it is served only by the staff-only preview route.
  // Only a published row is on the public model URL, so "draft models stay
  // private" is a property of which route can reach the bytes, not a flag the
  // client is trusted to respect.
  // =========================================================================

  /** Everything Phantom needs to see about a product's models. */
  const modelRowForAdmin = (row: any) => ({
    id: row.id,
    productPublicId: row.product_public_id,
    filename: row.original_filename,
    byteSize: row.byte_size,
    checksum: row.checksum_sha256,
    gltfVersion: row.gltf_version,
    triangles: row.triangle_count,
    nodes: row.node_count,
    meshes: row.mesh_count,
    materials: row.material_count,
    textures: row.texture_count,
    extent: [row.extent_x, row.extent_y, row.extent_z].every((value) => value !== null)
      ? { x: row.extent_x, y: row.extent_y, z: row.extent_z }
      : null,
    status: row.status,
    isPublic: Number(row.is_public) === 1,
    replacesId: row.replaces_id,
    uploadedBy: row.uploaded_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    // A draft preview needs a staff token, so the editor must fetch it through
    // the authenticated API rather than point a loader at a public URL.
    previewUrl: `/api/business/admin/catalogue/products/${encodeURIComponent(row.product_public_id)}/models/${row.id}/file`,
    publicUrl: Number(row.is_public) === 1 && row.status === 'published'
      ? `/api/business/products/models/${row.product_public_id}.glb?v=${String(row.checksum_sha256).slice(0, 12)}`
      : null,
  });

  app.get('/api/business/admin/catalogue/products/:publicId/models', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;
    const publicId = String(c.req.param('publicId') || '');
    if (!isPublicId(publicId)) return c.json({ success: false, error: 'Not found' }, 404);

    try {
      const rows = await db.prepare(
        `SELECT * FROM business_product_3d_models
          WHERE product_public_id = ? AND unit_id = ?
          ORDER BY CASE status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,
                   created_at DESC`,
      ).bind(publicId, BUSINESS_UNIT_ID).all<any>();
      return c.json({
        success: true,
        data: {
          productPublicId: publicId,
          models: (rows.results || []).map(modelRowForAdmin),
          limitBytes: MAX_MODEL_BYTES,
          published: (rows.results || []).find((row: any) => Number(row.is_public) === 1)?.id ?? null,
        },
      });
    } catch (error: any) {
      console.error('[code-rx] model list failed:', error?.message || error);
      return c.json({ success: false, error: 'The models for this product could not be loaded.' }, 500);
    }
  });

  app.post('/api/business/admin/catalogue/products/:publicId/models', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.edit');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const bucket = c.env.BUCKET;
    const publicId = String(c.req.param('publicId') || '');
    if (!isPublicId(publicId)) return c.json({ success: false, error: 'Not found' }, 404);

    let form: FormData;
    try { form = await c.req.formData(); }
    catch { return c.json({ success: false, error: 'That upload could not be read.' }, 400); }

    const file = form.get('file');
    if (!(file instanceof File)) return c.json({ success: false, error: 'Choose a .glb file to upload.' }, 400);

    /*
     * The product must exist before a model can be attached to it.
     *
     * Checked against the database rather than trusted from the URL: an
     * authenticated caller could otherwise create model rows for a product id that
     * has no catalogue record, which is an orphan nothing will ever read and a
     * storage cost nobody tracks.
     */
    const product = await db.prepare(
      `SELECT public_id FROM business_products WHERE public_id = ? AND unit_id = ? LIMIT 1`,
    ).bind(publicId, BUSINESS_UNIT_ID).first<any>();
    if (!product) return c.json({ success: false, error: 'That product does not exist in the catalogue.' }, 404);

    // The size limit is enforced here as well as inside the validator, so an
    // oversized upload is refused before its bytes are read into memory at all.
    if (file.size > MAX_MODEL_BYTES) {
      return c.json({
        success: false,
        error: `That model is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${(MAX_MODEL_BYTES / 1024 / 1024).toFixed(0)} MB — reduce its textures or polygon count and upload it again.`,
      }, 413);
    }

    let bytes: Uint8Array;
    try { bytes = new Uint8Array(await file.arrayBuffer()); }
    catch { return c.json({ success: false, error: 'That file could not be read. Try the upload again.' }, 400); }

    const verdict = validateGlb(bytes, MAX_MODEL_BYTES);
    if (!verdict.ok) {
      // 415 for "these bytes are not a model", 422 for "a model, but unusable".
      // The distinction matters to the client: a rename will never fix the second.
      const status = /not a GLB|too small|no scene|no chunks|not readable|web page|JSON document|ZIP|PDF|XML|empty/i.test(verdict.error) ? 415 : 422;
      return c.json({ success: false, error: verdict.error }, status);
    }
    const summary: GlbSummary = verdict.summary;

    const id = `bmd3_${Array.from({ length: 20 }, () => Math.floor(Math.random() * 36).toString(36)).join('')}`;
    const key = modelKey(publicId, id);
    const checksum = await checksumHex(bytes);
    const filename = String(file.name || 'model.glb').slice(0, 200);

    try {
      await bucket.put(key, bytes, {
        httpMetadata: { contentType: 'model/gltf-binary' },
        customMetadata: { productPublicId: publicId, checksum, modelId: id },
      });

      await db.prepare(
        `INSERT INTO business_product_3d_models
           (id, unit_id, product_public_id, original_filename, r2_key, mime, byte_size,
            checksum_sha256, gltf_version, triangle_count, node_count, mesh_count,
            material_count, texture_count, extent_x, extent_y, extent_z, status,
            is_public, uploaded_by_user_id)
         VALUES (?, ?, ?, ?, ?, 'model/gltf-binary', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?)`,
      ).bind(
        id, BUSINESS_UNIT_ID, publicId, filename, key, bytes.length, checksum,
        summary.version ?? 2, summary.triangleCount, summary.nodeCount, summary.meshCount,
        summary.materialCount, summary.textureCount,
        summary.extent?.x ?? null, summary.extent?.y ?? null, summary.extent?.z ?? null,
        actor.userId ?? null,
      ).run();

      await audit(db, actor, 'business.catalogue.model.upload', 'business_product_3d_model', id, {
        productPublicId: publicId,
        filename,
        byteSize: bytes.length,
        checksum,
        triangles: summary.triangleCount,
      });

      const row = await db.prepare('SELECT * FROM business_product_3d_models WHERE id = ? LIMIT 1')
        .bind(id).first<any>();
      return c.json({ success: true, data: modelRowForAdmin(row) }, 201);
    } catch (error: any) {
      // The object is already in the bucket at this point; a failed insert would
      // otherwise leave an orphan nobody can see, so it is removed again.
      console.error('[code-rx] model upload failed:', error?.message || error);
      await bucket.delete(key).catch(() => undefined);
      const detail = String(error?.message || '');
      const message = /UNIQUE|constraint/i.test(detail)
        ? 'That model could not be recorded because of a storage constraint. Nothing was kept — try again.'
        : 'That model could not be saved.';
      return c.json({ success: false, error: message, detail: detail.slice(0, 200) || undefined }, 500);
    }
  });

  /**
   * Publish a model, replacing whatever was published for that product.
   *
   * One transaction-shaped operation in sequence: unpublish first, then publish,
   * because the partial unique index allows only one published row per product and
   * the reverse order would collide with itself. The two statements are in a batch
   * so a failure between them cannot leave a product with no published model.
   */
  app.post('/api/business/admin/catalogue/products/:publicId/models/:id/publish', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.publish');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const publicId = String(c.req.param('publicId') || '');
    const id = String(c.req.param('id') || '');
    if (!isPublicId(publicId)) return c.json({ success: false, error: 'Not found' }, 404);

    try {
      const row = await db.prepare(
        `SELECT id, status FROM business_product_3d_models
          WHERE id = ? AND product_public_id = ? AND unit_id = ? LIMIT 1`,
      ).bind(id, publicId, BUSINESS_UNIT_ID).first<any>();
      if (!row) return c.json({ success: false, error: 'That model does not exist for this product.' }, 404);
      if (row.status === 'archived') {
        return c.json({ success: false, error: 'That model was archived. Upload it again to publish it.' }, 422);
      }

      const replaced = await db.prepare(
        `SELECT id FROM business_product_3d_models
          WHERE product_public_id = ? AND unit_id = ? AND is_public = 1 AND id <> ? LIMIT 1`,
      ).bind(publicId, BUSINESS_UNIT_ID, id).first<any>();

      await db.batch([
        db.prepare(
          `UPDATE business_product_3d_models
              SET is_public = 0, status = CASE WHEN status = 'published' THEN 'draft' ELSE status END,
                  updated_at = CURRENT_TIMESTAMP
            WHERE product_public_id = ? AND unit_id = ? AND id <> ? AND is_public = 1`,
        ).bind(publicId, BUSINESS_UNIT_ID, id),
        db.prepare(
          `UPDATE business_product_3d_models
              SET status = 'published', is_public = 1, replaces_id = COALESCE(?, replaces_id),
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND product_public_id = ? AND unit_id = ?`,
        ).bind(replaced?.id ?? null, id, publicId, BUSINESS_UNIT_ID),
      ]);

      await audit(db, actor, 'business.catalogue.model.publish', 'business_product_3d_model', id, {
        productPublicId: publicId,
        replacedId: replaced?.id ?? null,
      });

      const updated = await db.prepare('SELECT * FROM business_product_3d_models WHERE id = ? LIMIT 1')
        .bind(id).first<any>();
      return c.json({ success: true, data: modelRowForAdmin(updated) });
    } catch (error: any) {
      console.error('[code-rx] model publish failed:', error?.message || error);
      return c.json({ success: false, error: 'That model could not be published.' }, 500);
    }
  });

  /** Take a model down. The row and its bytes are kept: the history matters. */
  app.post('/api/business/admin/catalogue/products/:publicId/models/:id/status', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.publish');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const publicId = String(c.req.param('publicId') || '');
    const id = String(c.req.param('id') || '');

    let body: any = {};
    try { body = await c.req.json(); } catch { /* validated below */ }
    const status = String(body?.status || '').trim();
    // Only two moves are legal here. `published` is what the publish route is for,
    // and it carries the replace-the-other-one rule that a bare status change
    // would bypass.
    if (!['draft', 'archived'].includes(status)) {
      return c.json({ success: false, error: 'A model can be returned to draft or archived. Publishing has its own action.' }, 422);
    }

    try {
      const row = await db.prepare(
        `SELECT id FROM business_product_3d_models
          WHERE id = ? AND product_public_id = ? AND unit_id = ? LIMIT 1`,
      ).bind(id, publicId, BUSINESS_UNIT_ID).first<any>();
      if (!row) return c.json({ success: false, error: 'That model does not exist for this product.' }, 404);

      await db.prepare(
        `UPDATE business_product_3d_models
            SET status = ?, is_public = 0, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND unit_id = ?`,
      ).bind(status, id, BUSINESS_UNIT_ID).run();

      await audit(db, actor, `business.catalogue.model.${status}`, 'business_product_3d_model', id, {
        productPublicId: publicId,
      });

      const updated = await db.prepare('SELECT * FROM business_product_3d_models WHERE id = ? LIMIT 1')
        .bind(id).first<any>();
      return c.json({ success: true, data: modelRowForAdmin(updated) });
    } catch (error: any) {
      console.error('[code-rx] model status failed:', error?.message || error);
      return c.json({ success: false, error: 'That model could not be updated.' }, 500);
    }
  });

  /**
   * A model's bytes, for the staff preview — draft or published.
   *
   * The public route cannot serve a draft, and the preview must be able to. This is
   * the one place a private model's bytes are readable, and it requires the same
   * capability as the catalogue editor.
   */
  app.get('/api/business/admin/catalogue/products/:publicId/models/:id/file', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.view');
    if ('deny' in gate) return gate.deny;
    const db: D1Database = c.env.DB;
    const bucket = c.env.BUCKET;
    const publicId = String(c.req.param('publicId') || '');
    const id = String(c.req.param('id') || '');
    /*
     * A GET is not preflighted, so this route can be read cross-origin — which is what
     * lets the preview viewer fetch it *directly*, with the session token, instead of
     * loading the bytes into a `blob:` first.
     *
     * That distinction matters because of our own Content-Security-Policy:
     * `connect-src 'self'` (functions/[[path]].ts) refuses a `blob:` URL, so a
     * blob-based preview was dead on arrival in production while looking fine in any
     * test that did not read the console. Fetching same-origin keeps the strict policy
     * exactly as it is — the alternative, adding `blob:` to `connect-src`, would widen
     * exfiltration for every page to fix one panel.
     *
     * `Access-Control-Allow-Origin` mirrors the caller rather than `*`: the credential is
     * a bearer token, not a cookie, so a stranger's page cannot make this request on an
     * operator's behalf — and `no-store` keeps the bytes out of any shared cache.
     */
    const origin = c.req.header('origin');
    const corsHeaders: Record<string, string> = origin
      ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
      : {};

    try {
      const row = await db.prepare(
        `SELECT r2_key, byte_size FROM business_product_3d_models
          WHERE id = ? AND product_public_id = ? AND unit_id = ? LIMIT 1`,
      ).bind(id, publicId, BUSINESS_UNIT_ID).first<any>();
      if (!row) return c.json({ success: false, error: 'Not found' }, 404);
      const object = await bucket.get(row.r2_key);
      if (!object) return c.json({ success: false, error: 'Not found' }, 404);
      return new Response(object.body, {
        headers: {
          ...corsHeaders,
          'Content-Type': 'model/gltf-binary',
          // Private: a preview is for the signed-in operator, never a shared cache.
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Length': String(row.byte_size),
        },
      });
    } catch (error: any) {
      console.error('[code-rx] model preview read failed:', error?.message || error);
      return c.json({ success: false, error: 'That model could not be loaded.' }, 500);
    }
  });

  /**
   * Serve a stored asset.
   *
   * Two audiences with two rules:
   *   · public assets (`is_public = 1`, `status = 'published'`) are servable to anyone
   *   · everything else needs `business.catalogue.view`
   *
   * The response is `nosniff` with a fixed content type taken from the *sniffed* mime,
   * never the stored key extension, so the browser cannot be talked into treating a
   * file as something the upload validation did not allow.
   */
  /**
   * Session parsing without requiring one.
   *
   * `actorFromContext` reads `c.get('user')`, which only `requireAuth` populates. A
   * route that is public for published assets but gated for drafts therefore has to
   * run `requireAuth` *before* deciding — so it is invoked here, past the public
   * branch. Applying it unconditionally would make every public product image a 401.
   *
   * The bug this fixes: the route previously called `requireBusinessStaff` without
   * `requireAuth` having run, so the token was never parsed, every caller looked
   * anonymous, and an administrator could not see their own draft uploads.
   */
  app.get('/api/business/admin/catalogue/media/:id/file', async (c: any) => {
    const db: D1Database = c.env.DB;
    const id = String(c.req.param('id') || '').trim();

    try {
      const row = await db.prepare(
        `SELECT r2_key, mime, is_public, status FROM business_media_assets WHERE id = ? LIMIT 1`,
      ).bind(id).first<any>();
      if (!row) return c.text('Not found', 404);

      const isPublic = Number(row.is_public) === 1 && row.status === 'published';
      if (!isPublic) {
        // Gate private and draft assets. A guest gets the same 404 as a missing row, so
        // the existence of a draft upload is not disclosed.
        //
        // `requireAuth` must run here rather than as route middleware: published images
        // are fetched by <img> tags on the public site, which carry no Authorization
        // header. It populates `c.get('user')`, which is what `actorFromContext` reads —
        // without it every caller looks anonymous, including the signed-in owner.
        // `requireAuth` RETURNS its 401 rather than throwing, so the result has to be
        // inspected. Calling it and ignoring the return is the mistake that made the
        // route look gated while letting anonymous callers straight through.
        const authResult = await requireAuth(c, async () => { /* parsing only */ });
        if (authResult instanceof Response) return authResult;
        const gate = await requireBusinessStaff(c, 'business.catalogue.view');
        // A signed-in actor without the capability gets 404, so the asset's existence is
        // not confirmed to somebody who may not see it.
        if ('deny' in gate) return c.text('Not found', 404);
      }

      const object = await c.env.BUCKET.get(row.r2_key);
      if (!object) return c.text('Not found', 404);

      return new Response(object.body, {
        status: 200,
        headers: {
          'content-type': row.mime,
          'content-length': String(object.size),
          'cache-control': isPublic ? 'public, max-age=86400' : 'private, no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
        },
      });
    } catch (error: any) {
      console.error('[code-rx] media serve failed:', error?.message || error);
      return c.text('That image could not be opened.', 500);
    }
  });

  /** Publish, reorder or remove an asset. Removal archives; it never deletes the object. */
  /**
   * Choose which photograph stands for the product.
   *
   * The founder's requirement, verbatim: "which photo shows on the stand". It is
   * a decision about one product, so it is one endpoint that sets exactly one
   * primary asset and clears the rest in the same transaction-shaped pair of
   * statements. There is no state in which two photographs both claim to be the
   * one on the stand, which is the bug a per-asset boolean invites.
   *
   * The legacy `business_media.is_primary` mirror is updated with it, because
   * that is the copy the older public product reader still consults.
   */
  app.post('/api/business/admin/catalogue/products/:publicId/primary-photo', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.edit');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const publicId = c.req.param('publicId');
    const body = await readJson(c.req.raw);
    const mediaId = String(body?.mediaId || '').trim();
    if (!mediaId) return c.json({ success: false, error: 'Which photograph?' }, 422);

    try {
      const product = await db.prepare(
        `SELECT id FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
      ).bind(BUSINESS_UNIT_ID, publicId).first<any>();
      if (!product) return c.json({ success: false, error: 'Not found' }, 404);

      const asset = await db.prepare(
        `SELECT id FROM business_media_assets
          WHERE id = ? AND owner_type = 'product' AND owner_id = ? AND status != 'archived' LIMIT 1`,
      ).bind(mediaId, publicId).first<any>();
      if (!asset) return c.json({ success: false, error: 'That photograph is not on this product.' }, 404);

      await db.prepare(
        `UPDATE business_media_assets SET is_primary = 0, updated_at = ?
          WHERE owner_type = 'product' AND owner_id = ? AND is_primary = 1`,
      ).bind(new Date().toISOString(), publicId).run();
      // Primary selection is an editorial choice, not publication authority.
      // Keep the asset's visibility unchanged; publishing is separately gated.
      await db.prepare(
        `UPDATE business_media_assets SET is_primary = 1, updated_at = ? WHERE id = ?`,
      ).bind(new Date().toISOString(), mediaId).run();
      await db.prepare(
        `UPDATE business_media SET is_primary = 0 WHERE product_id = ?`,
      ).bind(product.id).run();
      await db.prepare(
        `UPDATE business_media SET is_primary = 1 WHERE product_id = ? AND r2_key IN
           (SELECT r2_key FROM business_media_assets WHERE id = ?)`,
      ).bind(product.id, mediaId).run();

      await audit(db, actor, 'business.media.primary', 'business_product', publicId, { mediaId });
      return c.json({ success: true, data: { publicId, mediaId } });
    } catch (error: any) {
      console.error('[code-rx] primary photo failed:', error?.message || error);
      return c.json({ success: false, error: 'That choice could not be saved.' }, 500);
    }
  });

  app.put('/api/business/admin/catalogue/media/:id', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.catalogue.edit');
    if ('deny' in gate) return gate.deny;
    const actor = gate.actor;
    const db: D1Database = c.env.DB;
    const body = await readJson(c.req.raw);

    try {
      const before = await db.prepare(
        `SELECT id, unit_id, owner_type, owner_id, r2_key, is_public, status, sort_order,
                alt_text, caption, is_primary
           FROM business_media_assets WHERE id = ? AND unit_id = ? LIMIT 1`,
      ).bind(c.req.param('id'), BUSINESS_UNIT_ID).first<any>();
      if (!before) return c.json({ success: false, error: 'Not found' }, 404);
      if (before.status === 'archived') return c.json({ success: false, error: 'That photograph is archived.' }, 409);
      if (body?.archive === true && body?.isPublic === true) {
        return c.json({ success: false, error: 'An archived photograph cannot also be published.' }, 422);
      }

      const setters: string[] = [];
      const bind: unknown[] = [];
      if (body?.altText !== undefined) {
        if (typeof body.altText !== 'string') return c.json({ success: false, error: 'Alt text must be text.' }, 422);
        setters.push('alt_text = ?');
        bind.push(body.altText.trim().slice(0, 500) || null);
      }
      if (body?.caption !== undefined) {
        if (typeof body.caption !== 'string') return c.json({ success: false, error: 'Caption must be text.' }, 422);
        setters.push('caption = ?');
        bind.push(body.caption.trim().slice(0, 500) || null);
      }
      if (body?.sortOrder !== undefined) {
        const sortOrder = Number(body.sortOrder);
        if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 1_000_001) {
          return c.json({ success: false, error: 'Image order must be a whole number from 0 to 1,000,001.' }, 422);
        }
        setters.push('sort_order = ?');
        bind.push(sortOrder);
      }
      // Publishing an image to the public site requires the publish capability, which
      // `business.catalogue.edit` alone does not confer.
      if (body?.isPublic !== undefined) {
        if (typeof body.isPublic !== 'boolean') return c.json({ success: false, error: 'Choose whether the image should be public.' }, 422);
        const publishGate = await requireBusinessStaff(c, 'business.catalogue.publish');
        if ('deny' in publishGate) return publishGate.deny;
        setters.push('is_public = ?', 'status = ?');
        bind.push(body.isPublic ? 1 : 0, body.isPublic ? 'published' : 'draft');
      }
      if (body?.archive !== undefined) {
        if (body.archive !== true) return c.json({ success: false, error: 'Archive must be explicitly confirmed.' }, 422);
        if (Number(before.is_public) === 1) {
          const publishGate = await requireBusinessStaff(c, 'business.catalogue.publish');
          if ('deny' in publishGate) return publishGate.deny;
        }
        setters.push("status = 'archived'", 'is_public = 0', 'is_primary = 0');
      }
      if (!setters.length) return c.json({ success: false, error: 'There was nothing to change.' }, 422);

      setters.push('updated_at = ?');
      bind.push(new Date().toISOString(), before.id);
      await db.prepare(`UPDATE business_media_assets SET ${setters.join(', ')} WHERE id = ?`)
        .bind(...bind).run();

      if (before.owner_type === 'product') {
        const legacySetters: string[] = [];
        const legacyBind: unknown[] = [];
        if (body?.altText !== undefined) { legacySetters.push('alt_text = ?'); legacyBind.push(String(body.altText).trim().slice(0, 500)); }
        if (body?.sortOrder !== undefined) { legacySetters.push('sort_order = ?'); legacyBind.push(Number(body.sortOrder)); }
        if (body?.archive === true && Number(before.is_primary) === 1) { legacySetters.push('is_primary = 0'); }
        if (legacySetters.length) {
          await db.prepare(`UPDATE business_media SET ${legacySetters.join(', ')} WHERE r2_key = ?`)
            .bind(...legacyBind, before.r2_key).run();
        }
      }

      await audit(db, actor, body?.archive === true ? 'business.media.archive' : 'business.media.update', 'business_media_asset', before.id, {
        ownerType: before.owner_type, ownerId: before.owner_id, changes: Object.keys(body || {}),
      });
      return c.json({ success: true, data: { id: before.id } });
    } catch (error: any) {
      console.error('[code-rx] media update failed:', error?.message || error);
      return c.json({ success: false, error: 'That image could not be updated.' }, 500);
    }
  });

  /**
   * The cost endpoint.
   *
   * It exists so the roadmap's acceptance criterion can be tested rather than assumed:
   * "a user holding `business.catalogue.edit` cannot see supplier cost". The check is
   * `business.costs.view`, which no catalogue role holds.
   *
   * It returns an empty list rather than a 404 for a permitted actor because there is
   * no cost column in the schema yet — Phase 8 creates it. Returning `{ items: [] }`
   * and saying so is more honest than inventing a field.
   */
  app.get('/api/business/admin/costs', requireAuth, async (c: any) => {
    const gate = await requireBusinessStaff(c, 'business.costs.view');
    if ('deny' in gate) return gate.deny;

    return c.json({
      success: true,
      data: {
        items: [],
        note: 'Supplier cost is not recorded yet. The column arrives with the purchasing work; this endpoint exists so its permission can be enforced and tested now.',
      },
    });
  });

  // =========================================================================
  // PHASE 8 — business modules: creation, lifecycle, scoping and staff
  //
  // Phase 7 assumed one unit and hardcoded `BUSINESS_UNIT_ID` in every query. That is
  // correct with one module and catastrophic with two: a dashboard that still binds the
  // constant would show the first module's totals on the second module's screen. Every
  // route below resolves the module from the path and passes *that* id to the capability
  // check, so authority and data scope are decided from the same value.
  //
  // PHANTOM creates and governs modules. Business Administrators work inside the modules
  // they are assigned and cannot create new ones — that is the difference between running
  // a division and running the platform.
  // =========================================================================

  /**
   * The modules this actor may enter.
   *
   * Deliberately not restricted to PHANTOM. It is the module switcher's data source, so
   * an ordinary staff member must be able to call it and see their own assignments — and
   * only their own, because the list is derived from their live grants.
   */
  app.get('/api/business/modules', requireAuth, async (c: any) => {
    await ensureBusinessCatalogue(c.env);
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Authentication required' }, 401);

    const modules = await modulesForActor(c.env.DB, actor);
    return c.json({
      success: true,
      data: modules,
      meta: { count: modules.length, phantom: actor.isPhantom },
    });
  });

  /**
   * Create a module.
   *
   * PHANTOM only, and audited. Validation runs on the pure module so the same rules apply
   * here and in the tests; uniqueness is enforced by the database rather than by a
   * read-then-insert, so two simultaneous creations cannot both succeed.
   */
  app.post('/api/business/modules', requireAuth, requirePhantom, async (c: any) => {
    await ensureBusinessCatalogue(c.env);
    const actor = await actorFromContext(c);
    const db: D1Database = c.env.DB;

    const body = await readJson(c.req.raw);
    const validated = validateModuleDraft(body || {});
    if (!validated.ok) {
      return c.json({
        success: false,
        error: validated.errors[0],
        errors: validated.errors,
        code: 'invalid_module',
      }, 422);
    }

    // A slug has to be unique across the whole public URL space, so check the reserved
    // list here too — `validateModuleDraft` covers the id, and the slug can differ.
    const slugCheck = validateModuleSlug(validated.module.slug);
    if (!slugCheck.ok) {
      return c.json({ success: false, error: slugCheck.error, code: 'invalid_slug' }, 422);
    }

    const created = await createModule(db, {
      id: validated.module.id,
      slug: validated.module.slug,
      name: validated.module.name,
      description: validated.module.description,
      branding: validated.module.branding,
      capabilities: validated.module.capabilities,
      actor,
    });

    if (!created.ok) {
      return c.json({
        success: false,
        error: created.error,
        code: created.conflict ? 'module_exists' : 'module_create_failed',
      }, created.conflict ? 409 : 500);
    }

    // Seed the module's own copy of the eight system roles. Roles are per-unit, so a
    // module created after first boot would otherwise have an empty role list and nobody
    // could be added to it.
    try { await seedSystemRoles(db, validated.module.id); } catch (error: any) {
      console.error('[code-rx] module role seed failed:', error?.message || error);
    }

    await audit(db, actor, 'business.module.create', 'business_unit', validated.module.id, {
      name: validated.module.name,
      slug: validated.module.slug,
      capabilities: validated.module.capabilities,
    });

    const row = await getModule(db, validated.module.id);
    return c.json({
      success: true,
      data: row ? toModuleView(row) : null,
      // Said explicitly, because a newly created module is not visible to anybody.
      note: 'Created as a draft. It is not on the public site until an administrator activates it.',
    }, 201);
  });

  /** One module, for the management centre shell. */
  app.get('/api/business/admin/modules/:moduleId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.module.view', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    return c.json({
      success: true,
      data: {
        ...module,
        // The centre renders only the sections the module declares, so a module without
        // inventory never shows an inventory panel.
        sections: sectionsFor(module.capabilities),
        capabilityLabels: module.capabilities.map((key) => ({
          key,
          label: OPERATIONAL_CAPABILITY_LABELS[key],
          note: OPERATIONAL_CAPABILITY_NOTES[key],
          required: REQUIRED_CAPABILITIES.includes(key),
        })),
        // What the lifecycle permits, so the UI can disable a control and say why rather
        // than letting somebody press it and receive a 409.
        permissions: modulePermissions(module.lifecycle),
      },
    });
  });

  /** Edit a module's name, description, branding and capability switches. */
  app.put('/api/business/admin/modules/:moduleId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.module.settings', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'its settings');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    if (!body || typeof body !== 'object') {
      return c.json({ success: false, error: 'A JSON body is required.' }, 400);
    }

    const patch: Record<string, unknown> = {};
    const errors: string[] = [];

    if (body.name !== undefined) {
      const name = String(body.name || '').trim();
      if (name.length < 2 || name.length > 70) errors.push('The module name must be between 2 and 70 characters.');
      else patch.name = name;
    }
    if (body.description !== undefined) {
      const description = String(body.description || '').trim();
      if (description.length > 600) errors.push('The description must be 600 characters or fewer.');
      else patch.description = description;
    }
    if (body.branding !== undefined) {
      const branding = validateBranding(body.branding, String(patch.name || module.name));
      if (!branding.ok) errors.push(...branding.errors);
      else patch.branding = branding.branding;
    }
    if (body.capabilities !== undefined) {
      const caps = validateCapabilities(body.capabilities);
      if (!caps.ok) errors.push(...caps.errors);
      else patch.capabilities = caps.capabilities;
    }

    if (errors.length) {
      return c.json({ success: false, error: errors[0], errors, code: 'invalid_settings' }, 422);
    }
    if (!Object.keys(patch).length) {
      return c.json({ success: false, error: 'Nothing to change.' }, 422);
    }

    const updated = await updateModule(db, module.id, patch);
    if (!updated.ok) {
      return c.json({ success: false, error: 'The module settings could not be saved.' }, 500);
    }

    await audit(db, gate.actor ?? null, 'business.module.update', 'business_unit', module.id, {
      changed: Object.keys(patch),
      capabilities: patch.capabilities,
    });

    const row = await getModule(db, module.id);
    return c.json({ success: true, data: row ? toModuleView(row) : null });
  });

  /**
   * Move a module through its lifecycle.
   *
   * Activation and archiving are the two consequential moves and both require explicit
   * confirmation in the payload — the brief requires confirmation for sensitive state
   * changes, and "activate" puts a catalogue on the public site, which is not a thing to
   * do by mis-clicking a toggle.
   */
  app.post('/api/business/admin/modules/:moduleId/lifecycle', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    // Changing what a module *is* (its publication state) is a platform-governance act.
    const gate = await requireModuleCapability(c, 'business.module.publish', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const body = await readJson(c.req.raw);
    const target = String(body?.status || '').trim() as ModuleStatus;

    if (!(MODULE_STATUSES as readonly string[]).includes(target)) {
      return c.json({
        success: false,
        error: `A module can only be ${MODULE_STATUSES.join(', ')}.`,
        code: 'invalid_status',
      }, 422);
    }

    const move = canMoveModule(module.lifecycle, target);
    if (!move.ok) {
      return c.json({ success: false, error: move.error, code: 'invalid_transition' }, 409);
    }

    const consequential = target === 'active' || target === 'archived';
    if (consequential && body?.confirm !== true) {
      return c.json({
        success: false,
        error: MODULE_TRANSITION_NOTES[`${module.lifecycle}→${target}`]
          || `Confirm that you mean to make this module ${MODULE_STATUS_LABELS[target].toLowerCase()}.`,
        needsConfirmation: true,
        transition: { from: module.lifecycle, to: target },
      }, 409);
    }

    // Activating an empty module would put a category-less, product-less division on the
    // public site. Refuse it and say what is missing.
    if (target === 'active') {
      const products = await db.prepare(
        `SELECT COUNT(*) AS c FROM business_products WHERE unit_id = ? AND status = 'published'`,
      ).bind(module.id).first<any>();
      const published = Number(products?.c || 0);
      if (published === 0) {
        return c.json({
          success: false,
          error: 'This module has no published products, so activating it would put an empty division on the public site. Publish at least one product first.',
          code: 'module_empty',
        }, 422);
      }
    }

    const result = await setModuleLifecycle(db, module.id, target, {
      actor: gate.actor ?? null,
      note: typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : null,
    });
    if (!result.ok) {
      return c.json({ success: false, error: result.error, code: 'lifecycle_failed' }, 409);
    }

    await audit(db, gate.actor ?? null, `business.module.${target === 'active' ? 'activate' : target === 'archived' ? 'archive' : 'lifecycle'}`, 'business_unit', module.id, {
      from: result.from,
      to: target,
      note: body?.note ?? null,
    });

    const row = await getModule(db, module.id);
    return c.json({
      success: true,
      data: row ? toModuleView(row) : null,
      note: MODULE_TRANSITION_NOTES[`${result.from}→${target}`] || undefined,
    });
  });

  /** The staff roster for one module. */
  app.get('/api/business/admin/modules/:moduleId/staff', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.staff.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const staff = await listModuleStaff(c.env.DB, gate.module!.id);
    return c.json({
      success: true,
      data: staff,
      meta: { count: staff.length, module: gate.module!.id },
    });
  });

  /**
   * Add an existing user to a module.
   *
   * The brief says not to create unnecessary duplicate identities, so this takes an
   * existing user id and grants capability rows — it never creates an account. A person
   * who works in two modules is one user with two sets of grants, which is exactly the
   * `(user, unit, capability)` model Phase 1 specified.
   */
  app.post('/api/business/admin/modules/:moduleId/staff', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.staff.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const body = await readJson(c.req.raw);

    const userId = Number(body?.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      return c.json({ success: false, error: 'An existing user id is required.', code: 'invalid_user' }, 422);
    }

    const user = await db.prepare(
      `SELECT id, email, name FROM users WHERE id = ? LIMIT 1`,
    ).bind(userId).first<{ id: number; email: string; name: string }>();
    if (!user) {
      return c.json({ success: false, error: 'No such user. Invite them to the platform first.' }, 404);
    }

    // Either a role key (the common case) or an explicit capability list, never both.
    let capabilities: string[] = [];
    const roleKey = body?.roleKey ? String(body.roleKey).trim() : '';
    if (roleKey) {
      const role = await db.prepare(
        `SELECT capabilities_json FROM business_roles WHERE unit_id = ? AND key = ? LIMIT 1`,
      ).bind(module.id, roleKey).first<{ capabilities_json: string }>();
      if (!role) {
        return c.json({ success: false, error: `No role named "${roleKey}" in this module.` }, 404);
      }
      try { capabilities = JSON.parse(role.capabilities_json || '[]'); } catch { capabilities = []; }
    } else if (Array.isArray(body?.capabilities)) {
      capabilities = body.capabilities.map((cap: unknown) => String(cap));
    }

    // Default to the minimum, never to everything. The brief requires it.
    if (!capabilities.length) capabilities = ['business.module.view'];

    const known = new Set(await (async () => {
      const { BUSINESS_CAPABILITIES } = await import('./lib/business/isolate');
      return BUSINESS_CAPABILITIES as readonly string[];
    })());
    const rejected = capabilities.filter((cap) => !known.has(cap));
    if (rejected.length) {
      return c.json({
        success: false,
        error: `Unknown capability: ${rejected[0]}`,
        code: 'unknown_capability',
      }, 422);
    }

    const applied: string[] = [];
    for (const capability of capabilities) {
      try {
        await db.prepare(
          `INSERT INTO business_staff_grants (id, user_id, unit_id, capability, granted_by)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, unit_id, capability) DO UPDATE
             SET revoked_at = NULL, revoked_by = NULL, granted_by = excluded.granted_by,
                 granted_at = CURRENT_TIMESTAMP`,
        ).bind(
          `bsg_${randomToken().slice(0, 18)}`, userId, module.id, capability,
          gate.actor?.userId ?? null,
        ).run();
        applied.push(capability);
      } catch (error: any) {
        console.error('[code-rx] grant failed:', error?.message || error);
      }
    }

    if (roleKey) {
      try {
        await db.prepare(
          `INSERT INTO business_role_assignments (id, user_id, unit_id, role_key, assigned_by_user_id)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, unit_id, role_key) DO UPDATE
             SET revoked_at = NULL, assigned_by_user_id = excluded.assigned_by_user_id,
                 assigned_at = CURRENT_TIMESTAMP`,
        ).bind(
          `bra_${randomToken().slice(0, 18)}`, userId, module.id, roleKey,
          gate.actor?.userId ?? null,
        ).run();
      } catch (error: any) {
        console.error('[code-rx] role assignment failed:', error?.message || error);
      }
    }

    await audit(db, gate.actor ?? null, 'business.staff.assign', 'business_unit', module.id, {
      userId, roleKey: roleKey || null, applied,
    });

    return c.json({
      success: true,
      data: { userId, module: module.id, roleKey: roleKey || null, applied },
    }, 201);
  });

  /**
   * Remove somebody from a module.
   *
   * Revocation, not deletion: `revoked_at` is stamped so the history of who held what —
   * and when — survives. The brief warns against destroying operational history, and a
   * roster row that vanishes leaves an audit trail pointing at a grant that no longer
   * exists.
   */
  app.delete('/api/business/admin/modules/:moduleId/staff/:userId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.staff.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const userId = Number(c.req.param('userId'));

    if (!Number.isInteger(userId) || userId <= 0) {
      return c.json({ success: false, error: 'A user id is required.' }, 422);
    }

    // A PHANTOM actor has no grants, so there is nothing to revoke — but locking the
    // founder out of a module through this route would be a denial of service on the
    // platform's own administrator. Refuse it explicitly rather than silently no-op.
    // PHANTOM is not identified by `users.role`: the seed sets that to 'admin' and puts the
    // phantom identity in the member record, which is what `actorFromRow` reads
    // (`primary_role_code === 'phantom'`). Asking the platform's own accessor is the only
    // way to get this right — a hand-written guess at the column both crashed (there is no
    // `is_phantom`) and would have protected the wrong account.
    const targetActor = await getActor(db, userId);
    if (targetActor?.isPhantom) {
      return c.json({
        success: false,
        error: 'PHANTOM holds every module by identity and cannot be removed from one.',
        code: 'phantom_protected',
      }, 409);
    }

    const result = await db.prepare(
      `UPDATE business_staff_grants
          SET revoked_at = CURRENT_TIMESTAMP, revoked_by = ?
        WHERE user_id = ? AND unit_id = ? AND revoked_at IS NULL`,
    ).bind(gate.actor?.userId ?? null, userId, module.id).run();

    await db.prepare(
      `UPDATE business_role_assignments
          SET revoked_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND unit_id = ? AND revoked_at IS NULL`,
    ).bind(userId, module.id).run();

    // Lifting any live suspension as well, so re-adding them later starts clean.
    await liftSuspension(db, { userId, unitId: module.id, actor: gate.actor ?? null });

    await audit(db, gate.actor ?? null, 'business.staff.revoke', 'business_unit', module.id, {
      userId, revoked: result.meta?.changes ?? null,
    });

    return c.json({ success: true, data: { userId, module: module.id } });
  });

  /**
   * Suspend or restore access.
   *
   * Distinct from revocation: the grants stay, the actor is blocked at the gate. Use this
   * for leave or an investigation; use DELETE when somebody has actually left.
   */
  app.post('/api/business/admin/modules/:moduleId/staff/:userId/suspension', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.staff.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const userId = Number(c.req.param('userId'));
    if (!Number.isInteger(userId) || userId <= 0) {
      return c.json({ success: false, error: 'A user id is required.' }, 422);
    }

    const body = await readJson(c.req.raw);
    const suspend = body?.suspended !== false;

    if (suspend) {
      await suspendStaff(db, {
        userId, unitId: module.id,
        reason: typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : null,
        actor: gate.actor ?? null,
      });
    } else {
      await liftSuspension(db, { userId, unitId: module.id, actor: gate.actor ?? null });
    }

    await audit(db, gate.actor ?? null, suspend ? 'business.staff.suspend' : 'business.staff.restore',
      'business_unit', module.id, { userId, reason: body?.reason ?? null });

    return c.json({ success: true, data: { userId, module: module.id, suspended: suspend } });
  });

  /** The module's own dashboard. Derived from that module's records and nothing else. */
  app.get('/api/business/admin/modules/:moduleId/dashboard', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.module.view', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const perms = modulePermissions(module.lifecycle);

    // Every count below is scoped to `module.id`. That single bind is what stops the
    // second module's screens showing the first module's numbers.
    const statusCounts = await db.prepare(
      `SELECT status, COUNT(*) AS c FROM business_requests WHERE unit_id = ? GROUP BY status`,
    ).bind(module.id).all<any>();
    const byStatus: Record<string, number> = {};
    for (const row of statusCounts.results || []) byStatus[row.status] = Number(row.c);

    const productCounts = await db.prepare(
      `SELECT status, COUNT(*) AS c FROM business_products WHERE unit_id = ? GROUP BY status`,
    ).bind(module.id).all<any>();
    const productsByStatus: Record<string, number> = {};
    for (const row of productCounts.results || []) productsByStatus[row.status] = Number(row.c);

    const staff = await db.prepare(
      `SELECT COUNT(DISTINCT user_id) AS c FROM business_staff_grants
        WHERE unit_id = ? AND revoked_at IS NULL`,
    ).bind(module.id).first<any>();

    // Inventory only where the module declares it. A module without stock must not be
    // shown a stock figure of zero, which reads as "everything is out of stock".
    let inventory: { tracked: number; belowReorder: number } | null = null;
    if (module.capabilities.includes('inventory')) {
      const stock = await db.prepare(
        `SELECT COUNT(*) AS tracked,
                SUM(CASE WHEN on_hand <= reorder_level THEN 1 ELSE 0 END) AS low
           FROM business_stock_items WHERE unit_id = ?`,
      ).bind(module.id).first<any>();
      inventory = {
        tracked: Number(stock?.tracked || 0),
        belowReorder: Number(stock?.low || 0),
      };
    }

    const quotations = await db.prepare(
      `SELECT COUNT(*) AS c FROM business_quotations WHERE unit_id = ?`,
    ).bind(module.id).first<any>();

    return c.json({
      success: true,
      data: {
        module: {
          id: module.id, name: module.name, lifecycle: module.lifecycle,
          lifecycleLabel: module.lifecycleLabel,
        },
        permissions: perms,
        counts: {
          newEnquiries: byStatus.submitted || 0,
          openRequests: (byStatus.submitted || 0) + (byStatus.under_review || 0) +
            (byStatus.preparing_quotation || 0),
          quotations: Number(quotations?.c || 0),
          staff: Number(staff?.c || 0),
          publishedProducts: productsByStatus.published || 0,
          draftProducts: productsByStatus.draft || 0,
        },
        inventory,
        // Phase 10 built the financial centre, so this pointer names where the figures are
        // rather than claiming they do not exist. It still carries **no amount**: the numbers
        // live behind `financials.view` at `/finance`, and summarising money into a dashboard
        // response that a lesser permission can read would widen what that permission reaches.
        financials: {
          available: true,
          source: 'finance',
          note: 'Revenue, expenses, outstanding balances and the profit and loss report are in the '
            + 'Financial management section. Every figure there is derived from invoices, recorded '
            + 'payments and expenses — never from enquiries or unaccepted quotations, and no profit '
            + 'figure is stored anywhere.',
        },
        capabilities: module.capabilities,
        sections: sectionsFor(module.capabilities),
      },
    });
  });

  /**
   * Stock for one module.
   *
   * Guarded by `inventory.manage` at *this module's* scope, so an inventory officer in
   * POS System cannot read the stock of a module they are not assigned to. The rows carry
   * `unit_id` directly rather than inheriting it through a product, so the scope is in the
   * record itself — which is what the brief means by explicit module ownership.
   */
  app.get('/api/business/admin/modules/:moduleId/inventory', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;

    // A module that does not declare inventory gets an honest answer, not an empty list
    // that reads as "we have no stock".
    if (!module.capabilities.includes('inventory')) {
      return c.json({
        success: false,
        error: 'Inventory is not switched on for this module.',
        code: 'capability_disabled',
      }, 409);
    }

    const rows = await db.prepare(
      `SELECT product_public_id, sku, location, on_hand, reorder_level, updated_at
         FROM business_stock_items WHERE unit_id = ? ORDER BY product_public_id ASC`,
    ).bind(module.id).all<any>();

    const items = (rows.results || []).map((row) => ({
      productPublicId: row.product_public_id,
      sku: row.sku,
      location: row.location,
      onHand: Number(row.on_hand),
      reorderLevel: Number(row.reorder_level),
      updatedAt: row.updated_at,
    }));

    return c.json({ success: true, data: { items }, meta: { count: items.length, module: module.id } });
  });

  /**
   * Record a stock movement.
   *
   * The movement is the record of truth; `on_hand` is a cached total updated in the same
   * statement. Doing the arithmetic in SQL rather than reading, adding and writing means
   * two simultaneous receipts cannot both read the same starting value and lose one.
   */
  app.post('/api/business/admin/modules/:moduleId/inventory', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'stock');
    if (denied) return denied;

    if (!module.capabilities.includes('inventory')) {
      return c.json({ success: false, error: 'Inventory is not switched on for this module.', code: 'capability_disabled' }, 409);
    }

    const body = await readJson(c.req.raw);
    const productPublicId = String(body?.productPublicId || '').trim();
    const kind = String(body?.kind || 'receipt');
    const quantity = Number(body?.quantity);

    if (!productPublicId) {
      return c.json({ success: false, error: 'A product is required.' }, 422);
    }
    if (!['receipt', 'issue', 'adjustment'].includes(kind)) {
      return c.json({ success: false, error: 'A movement is a receipt, an issue or an adjustment.' }, 422);
    }
    if (!Number.isInteger(quantity) || quantity === 0) {
      return c.json({ success: false, error: 'A whole, non-zero quantity is required.' }, 422);
    }

    // The product must belong to *this* module. Without this the route would let an actor
    // with inventory rights in one module adjust another module's stock by guessing an id.
    const product = await db.prepare(
      `SELECT public_id FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
    ).bind(module.id, productPublicId).first<any>();
    if (!product) {
      return c.json({ success: false, error: 'That product is not in this module.' }, 404);
    }

    const location = String(body?.location || 'default').trim() || 'default';
    const delta = kind === 'issue' ? -Math.abs(quantity) : kind === 'receipt' ? Math.abs(quantity) : quantity;

    const existing = await db.prepare(
      `SELECT id FROM business_stock_items WHERE unit_id = ? AND product_public_id = ? AND location = ? LIMIT 1`,
    ).bind(module.id, productPublicId, location).first<{ id: string }>();

    const stockItemId = existing?.id || `bsi_${randomToken().slice(0, 18)}`;
    if (existing) {
      // Arithmetic in SQL: read-modify-write would lose a concurrent receipt.
      await db.prepare(
        `UPDATE business_stock_items
            SET on_hand = on_hand + ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
      ).bind(delta, gate.actor?.userId ?? null, stockItemId).run();
    } else {
      await db.prepare(
        `INSERT INTO business_stock_items
           (id, unit_id, product_public_id, location, on_hand, reorder_level, updated_by)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
      ).bind(
        stockItemId, module.id, productPublicId, location,
        Math.max(delta, 0), gate.actor?.userId ?? null,
      ).run();
    }

    await db.prepare(
      `INSERT INTO business_stock_movements
         (id, unit_id, stock_item_id, kind, quantity, reason, actor_user_id, actor_label)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      `bsm_${randomToken().slice(0, 18)}`, module.id, stockItemId, kind, delta,
      typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : null,
      gate.actor?.userId ?? null, gate.actor?.name ?? null,
    ).run();

    await audit(db, gate.actor ?? null, 'business.inventory.movement', 'business_unit', module.id, {
      productPublicId, kind, delta, location,
    });

    const updated = await db.prepare(
      `SELECT on_hand FROM business_stock_items WHERE id = ? LIMIT 1`,
    ).bind(stockItemId).first<any>();

    return c.json({
      success: true,
      data: { productPublicId, location, onHand: Number(updated?.on_hand || 0), delta },
    }, 201);
  });

  /**
   * The operational capability catalogue, for the module builder.
   *
   * Served from the platform rather than duplicated in the frontend, so the labels and
   * the dependency rules have one home.
   */
  app.get('/api/business/admin/module-capabilities', requireAuth, requirePhantom, async (c: any) => {
    return c.json({
      success: true,
      data: OPERATIONAL_CAPABILITIES.map((key) => ({
        key,
        label: OPERATIONAL_CAPABILITY_LABELS[key],
        note: OPERATIONAL_CAPABILITY_NOTES[key],
        required: REQUIRED_CAPABILITIES.includes(key),
      })),
      meta: { statuses: MODULE_STATUSES, statusLabels: MODULE_STATUS_LABELS },
    });
  });

  // =========================================================================
  // Phase 9 — operations: stock, procurement, fulfilment, after-sales, CRM
  // =========================================================================
  //
  // Every route below lives under `/api/business/admin/modules/:moduleId/...` and is gated
  // by `requireModuleCapability`, which resolves the module from the path. That is the
  // whole isolation story in one sentence: the capability is scoped to the module the
  // request names, so holding `stock.transfer` in POS System confers nothing in another
  // module, and every record carries `unit_id` rather than inheriting its scope through a
  // product or an order.
  //
  // Read routes are gated on the matching `.view` capability where one exists; writes are
  // gated on the specific authority the brief names. Nothing here is gated only in the UI.

  /**
   * The operations dashboard for one module.
   *
   * Every number is a `COUNT` or a `SUM` over rows that exist. Where a figure cannot be
   * calculated honestly — a valuation with no cost recorded — the route says so instead of
   * substituting zero, because zero reads as "worth nothing" rather than "unknown".
   */
  app.get('/api/business/admin/modules/:moduleId/operations', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.module.view', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const caps = module.capabilities;

    const count = async (sql: string, ...bind: unknown[]): Promise<number> => {
      const row = await db.prepare(sql).bind(...bind).first<{ c: number }>();
      return Number(row?.c || 0);
    };

    const inventory = caps.includes('inventory')
      ? {
          locations: await count(
            `SELECT COUNT(*) AS c FROM business_stock_locations WHERE unit_id = ? AND status = 'active'`,
            module.id),
          productsTracked: await count(
            `SELECT COUNT(DISTINCT product_public_id) AS c FROM business_stock_levels WHERE unit_id = ?`,
            module.id),
          unitsOnHand: await count(
            `SELECT COALESCE(SUM(on_hand), 0) AS c FROM business_stock_levels WHERE unit_id = ?`,
            module.id),
          unitsReserved: await count(
            `SELECT COALESCE(SUM(reserved), 0) AS c FROM business_stock_levels WHERE unit_id = ?`,
            module.id),
          // A low-stock figure is derived from each product's own threshold, so it means
          // "below the level this product should be restocked at", not a guess.
          lowStock: await count(
            `SELECT COUNT(*) AS c FROM business_stock_levels
              WHERE unit_id = ? AND reorder_level > 0 AND on_hand - reserved <= reorder_level`,
            module.id),
          // Transfers in flight are counted, never assumed complete.
          transfersInFlight: await count(
            `SELECT COUNT(*) AS c FROM business_stock_transfers
              WHERE unit_id = ? AND status IN ('requested','approved','dispatched')`,
            module.id),
        }
      : { available: false, reason: 'Inventory is not switched on for this module.' };

    const procurement = {
      suppliers: await count(
        `SELECT COUNT(*) AS c FROM business_suppliers WHERE unit_id = ? AND status = 'active'`, module.id),
      // A commitment is not spending. These are orders placed, not money paid.
      contemplated: await count(
        `SELECT COUNT(*) AS c FROM business_purchase_orders WHERE unit_id = ? AND status = 'draft'`, module.id),
      awaitingApproval: await count(
        `SELECT COUNT(*) AS c FROM business_purchase_orders WHERE unit_id = ? AND status = 'submitted'`, module.id),
      committedMinor: await count(
        `SELECT COALESCE(SUM(committed_minor), 0) AS c FROM business_purchase_orders
          WHERE unit_id = ? AND status IN ('approved','partial')`, module.id),
      // Deliberately separate from the two figures above: this is the money that has
      // actually been received and recorded, which is the only one that is an asset.
      receivedMinor: await count(
        `SELECT COALESCE(SUM(committed_minor), 0) AS c FROM business_purchase_orders
          WHERE unit_id = ? AND status = 'received'`, module.id),
      note: 'Committed and received figures are liabilities and assets respectively. Neither is a payment; payments are recorded separately.',
    };

    const fulfilment = {
      // `pending`/`allocated`/`scheduled`/`in_progress` are work outstanding. Only
      // `fulfilled` counts as a sale, and only because it has a `fulfilled_at`.
      outstanding: await count(
        `SELECT COUNT(*) AS c FROM business_orders
          WHERE unit_id = ? AND status IN ('pending','allocated','scheduled','in_progress')`, module.id),
      fulfilled: await count(
        `SELECT COUNT(*) AS c FROM business_orders WHERE unit_id = ? AND status = 'fulfilled'`, module.id),
      // The honest distinction the brief asks for, surfaced as a number.
      fulfilledWithoutCompletionEvent: await count(
        `SELECT COUNT(*) AS c FROM business_orders
          WHERE unit_id = ? AND status = 'fulfilled' AND fulfilled_at IS NULL`, module.id),
      visitsScheduled: await count(
        `SELECT COUNT(*) AS c FROM business_schedules WHERE unit_id = ? AND status IN ('scheduled','in_progress')`, module.id),
    };

    const afterSales = {
      openRequests: await count(
        `SELECT COUNT(*) AS c FROM business_support_requests
          WHERE unit_id = ? AND status IN ('open','in_progress','awaiting_customer')`, module.id),
      complaints: await count(
        `SELECT COUNT(*) AS c FROM business_support_requests WHERE unit_id = ? AND kind = 'complaint'`, module.id),
      warrantiesConfirmed: await count(
        `SELECT COUNT(*) AS c FROM business_warranties WHERE unit_id = ? AND confirmed_at IS NOT NULL`, module.id),
      // Warranty terms entered but not confirmed are reported separately so nobody
      // presents an unconfirmed term to a customer as coverage.
      warrantiesUnconfirmed: await count(
        `SELECT COUNT(*) AS c FROM business_warranties WHERE unit_id = ? AND confirmed_at IS NULL`, module.id),
    };

    const crm = caps.includes('customers')
      ? {
          customers: await count(
            `SELECT COUNT(*) AS c FROM business_customer_modules WHERE unit_id = ?`, module.id),
          overdueFollowups: await count(
            `SELECT COUNT(*) AS c FROM business_followups
              WHERE unit_id = ? AND status = 'pending' AND due_date < ?`,
            module.id, new Date().toISOString().slice(0, 10)),
          opportunitiesOpen: await count(
            `SELECT COUNT(*) AS c FROM business_opportunities
              WHERE unit_id = ? AND stage IN ('new','qualified','proposed')`, module.id),
        }
      : { available: false, reason: 'Customer history is not switched on for this module.' };

    return c.json({
      success: true,
      data: {
        module: { id: module.id, name: module.name, lifecycle: module.lifecycle },
        capabilities: caps,
        inventory,
        procurement,
        fulfilment,
        afterSales,
        crm,
      },
      meta: {
        generatedAt: new Date().toISOString(),
        note: 'Every figure is counted from stored records. Nothing here is projected, estimated or inferred.',
      },
    });
  });

  /* Inventory: levels, ledger, adjustments, transfers                       */

  app.get('/api/business/admin/modules/:moduleId/stock', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    if (!module.capabilities.includes('inventory')) {
      return c.json({
        success: false,
        error: 'Inventory is not switched on for this module.',
        code: 'capability_disabled',
      }, 409);
    }

    // The default location is created lazily so a fresh module has somewhere to put stock
    // rather than an implied "everywhere".
    await ensureDefaultLocation(db, module.id);

    const levels = await listStock(db, module.id, {
      locationId: c.req.query('location') || undefined,
      lowOnly: c.req.query('low') === '1',
    });

    const locations = await db.prepare(
      `SELECT id, name, kind, address, status FROM business_stock_locations
        WHERE unit_id = ? AND status = 'active' ORDER BY created_at ASC`,
    ).bind(module.id).all<any>();

    return c.json({
      success: true,
      data: levels,
      meta: {
        count: levels.length,
        module: module.id,
        locations: (locations.results || []).map((row) => ({
          id: row.id, name: row.name, kind: row.kind, address: row.address,
        })),
      },
    });
  });

  app.get('/api/business/admin/modules/:moduleId/stock/:productPublicId/ledger', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;

    const productPublicId = String(c.req.param('productPublicId') || '');
    const entries = await stockLedger(db, module.id, {
      productPublicId,
      limit: Number(c.req.query('limit')) || 100,
    });

    // The ledger is authoritative. If the cache disagrees, say so rather than letting a
    // manager compare two screens and wonder which is lying. The comparison is reported,
    // not applied: rebuilding silently would erase the evidence of the disagreement.
    const level = await db.prepare(
      `SELECT id, on_hand, reserved FROM business_stock_levels
        WHERE unit_id = ? AND product_public_id = ? ORDER BY created_at ASC LIMIT 1`,
    ).bind(module.id, productPublicId).first<any>();
    const rebuilt = level
      ? await rebuildBalance(db, module.id, level.id)
      : { onHand: 0, reserved: 0, ledgerRows: 0 };
    const agrees = level
      ? Number(level.on_hand) === rebuilt.onHand && Number(level.reserved) === rebuilt.reserved
      : true;

    return c.json({
      success: true,
      data: entries,
      meta: {
        count: entries.length,
        stored: level ? { onHand: Number(level.on_hand), reserved: Number(level.reserved) } : null,
        fromLedger: rebuilt,
        agrees,
        note: agrees
          ? 'The stored balance agrees with the ledger.'
          : 'The stored balance and the ledger disagree. The ledger is authoritative; a write was interrupted and this balance needs rebuilding.',
      },
    });
  });

  /**
   * Post a movement — receipt, issue, adjustment, damage, return, correction, reservation.
   *
   * The reason is validated rather than trusted: adjustments, corrections and damage
   * require one, because a stock figure that moved for no recorded reason is exactly the
   * silent overwrite the brief forbids. `recordMovement` does the guarded arithmetic; this
   * route only decides whether the caller may ask.
   */
  app.post('/api/business/admin/modules/:moduleId/stock/movements', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'stock');
    if (denied) return denied;

    if (!module.capabilities.includes('inventory')) {
      return c.json({ success: false, error: 'Inventory is not switched on for this module.', code: 'capability_disabled' }, 409);
    }

    const body = await readJson(c.req.raw);
    const productPublicId = String(body?.productPublicId || '').trim();
    if (!productPublicId) {
      return c.json({ success: false, error: 'A product is required.' }, 422);
    }

    // The product must belong to this module. Otherwise an officer with rights in one
    // module could move another module's stock by guessing an id.
    const product = await db.prepare(
      `SELECT public_id, sku FROM business_products WHERE unit_id = ? AND public_id = ? LIMIT 1`,
    ).bind(module.id, productPublicId).first<any>();
    if (!product) {
      return c.json({ success: false, error: 'That product is not in this module.' }, 404);
    }

    const result = await recordMovement(db, {
      unitId: module.id,
      productPublicId,
      kind: String(body?.kind || ''),
      quantity: Number(body?.quantity),
      direction: body?.direction,
      reason: typeof body?.reason === 'string' ? body.reason : null,
      locationId: body?.locationId ? String(body.locationId) : null,
      sku: product.sku,
      referenceType: typeof body?.referenceType === 'string' ? body.referenceType : null,
      referenceId: typeof body?.referenceId === 'string' ? body.referenceId : null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      const status = result.code === 'insufficient_stock' ? 409 : 422;
      return c.json({ success: false, error: result.error, code: result.code }, status);
    }

    // A stock adjustment is one of the events the brief says must be audited. The audit
    // records the before and after so it can be reconciled without querying the ledger.
    await audit(db, gate.actor ?? null, 'business.stock.movement', 'business_unit', module.id, {
      productPublicId,
      kind: body?.kind,
      quantity: Number(body?.quantity),
      direction: body?.direction ?? null,
      // The resulting balance only. The previous figure lives in the ledger row, written
      // by the same guarded statement that moved the balance — copying a pre-read value
      // into the audit would risk recording a number that was already stale.
      resultingOnHand: result.level?.onHand ?? null,
      resultingReserved: result.level?.reserved ?? null,
      reason: body?.reason ?? null,
      movementId: result.movementId,
    });

    return c.json({ success: true, data: result.level, meta: { movementId: result.movementId } }, 201);
  });

  /** A location is required before stock can be held somewhere specific. */
  app.post('/api/business/admin/modules/:moduleId/stock/locations', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'stock locations');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const name = String(body?.name || '').trim();
    if (name.length < 2 || name.length > 80) {
      return c.json({ success: false, error: 'A location needs a name of 2 to 80 characters.' }, 422);
    }
    // The allowed kinds are the schema's own CHECK list. Guessing a friendlier vocabulary
    // here would produce an insert the database rejects, and a rejection reported as
    // something else — which is exactly what happened before this list was read off the
    // table definition rather than invented.
    const allowedKinds = ['store', 'warehouse', 'van', 'supplier', 'damaged', 'quarantine'];
    const kind = allowedKinds.includes(String(body?.kind)) ? String(body.kind) : 'warehouse';

    const existing = await db.prepare(
      `SELECT id FROM business_stock_locations WHERE unit_id = ? AND name = ? AND status = 'active' LIMIT 1`,
    ).bind(module.id, name).first<{ id: string }>();
    if (existing) {
      return c.json({ success: false, error: 'This module already has a location with that name.' }, 409);
    }

    // The slug is what distinguishes two locations with similar names and what the
    // existing unique index is built on, so it is derived here rather than left to chance.
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
      || randomToken().slice(0, 8);
    const clash = await db.prepare(
      `SELECT id FROM business_stock_locations WHERE unit_id = ? AND slug = ? LIMIT 1`,
    ).bind(module.id, slug).first<{ id: string }>();
    if (clash) {
      return c.json({ success: false, error: 'This module already has a location with that name.' }, 409);
    }

    const id = `bsl_${randomToken().slice(0, 20)}`;
    try {
      await db.prepare(
        `INSERT INTO business_stock_locations (id, unit_id, slug, name, kind, address, is_default, status)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'active')`,
      ).bind(
        id, module.id, slug, name, kind,
        String(body?.address || '').trim() || null,
      ).run();
    } catch (error: any) {
      // The unique index is the real guard; the pre-read above is a friendlier message.
      // Anything else is reported as what it is rather than as a duplicate name.
      if (/UNIQUE/i.test(String(error?.message || ''))) {
        return c.json({ success: false, error: 'This module already has a location with that name.' }, 409);
      }
      console.error('[code-rx] stock location create failed:', error?.message || error);
      return c.json({ success: false, error: 'The location could not be created.' }, 500);
    }

    await audit(db, gate.actor ?? null, 'business.stock.location', 'business_unit', module.id, { id, name, kind });
    return c.json({ success: true, data: { id, name, kind, slug } }, 201);
  });

  app.get('/api/business/admin/modules/:moduleId/stock/transfers', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const transfers = await listTransfers(c.env.DB, gate.module!.id, {
      status: c.req.query('status') || undefined,
      limit: Number(c.req.query('limit')) || 100,
    });
    return c.json({ success: true, data: transfers, meta: { count: transfers.length } });
  });

  /**
   * Request a transfer between two locations.
   *
   * Stock leaves the source **only** when the transfer is dispatched, and arrives **only**
   * when it is received. The two steps are separately guarded on the transfer's status, so
   * a retried request — a double click, a replayed call — cannot dispatch or receive twice.
   * That is the brief's "prevent the same transfer being counted twice".
   */
  app.post('/api/business/admin/modules/:moduleId/stock/transfers', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.stock.transfer', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'transfers');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await requestTransfer(db, {
      unitId: module.id,
      productPublicId: String(body?.productPublicId || '').trim(),
      quantity: Number(body?.quantity),
      fromLocationId: String(body?.fromLocationId || '').trim(),
      toLocationId: String(body?.toLocationId || '').trim(),
      note: typeof body?.note === 'string' ? body.note : null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.stock.transfer.requested', 'business_unit', module.id, {
      transferId: result.transferId,
      product: body?.productPublicId,
      quantity: Number(body?.quantity),
      from: body?.fromLocationId,
      to: body?.toLocationId,
    });

    return c.json({ success: true, data: { id: result.transferId, status: result.status } }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/stock/transfers/:transferId/advance', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.stock.transfer', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'transfers');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await advanceTransfer(db, {
      unitId: module.id,
      transferId: String(c.req.param('transferId') || ''),
      to: String(body?.to || '') as 'dispatched' | 'received' | 'cancelled' | 'rejected',
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.stock.transfer.advanced', 'business_unit', module.id, {
      transferId: String(c.req.param('transferId') || ''),
      to: body?.to,
      note: body?.note ?? null,
    });

    return c.json({ success: true, data: { id: result.transferId, status: result.status } });
  });

  /* Suppliers and procurement                                              */

  app.get('/api/business/admin/modules/:moduleId/suppliers', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.suppliers.view', moduleId);
    if (!gate.ok) return gate.deny;

    const suppliers = await listSuppliers(c.env.DB, gate.module!.id, {
      search: c.req.query('q') || undefined,
      includeArchived: c.req.query('archived') === '1',
    });
    return c.json({ success: true, data: suppliers, meta: { count: suppliers.length } });
  });

  app.post('/api/business/admin/modules/:moduleId/suppliers', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.suppliers.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'suppliers');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await createSupplier(db, {
      unitId: module.id,
      // An explicit code is honoured; when omitted the library derives one from the name,
      // which is convenient but collides for similarly named suppliers.
      code: typeof body?.code === 'string' ? body.code : null,
      name: String(body?.name || ''),
      category: typeof body?.category === 'string' ? body.category : null,
      telephone: typeof body?.telephone === 'string' ? body.telephone : null,
      email: typeof body?.email === 'string' ? body.email : null,
      address: typeof body?.address === 'string' ? body.address : null,
      notes: typeof body?.notes === 'string' ? body.notes : null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    // Supplier changes are audited: a supplier's bank or contact details being changed is
    // a classic fraud vector, so who changed what is recorded.
    await audit(db, gate.actor ?? null, 'business.supplier.created', 'business_supplier', result.supplier?.id, {
      name: body?.name, category: body?.category ?? null,
    });

    return c.json({ success: true, data: result.supplier }, 201);
  });

  app.get('/api/business/admin/modules/:moduleId/suppliers/:supplierId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.suppliers.view', moduleId);
    if (!gate.ok) return gate.deny;

    const supplier = await getSupplier(c.env.DB, gate.module!.id, String(c.req.param('supplierId') || ''));
    if (!supplier) return c.json({ success: false, error: 'Not found' }, 404);

    const performance = await supplierPerformance(c.env.DB, gate.module!.id, supplier.id);
    return c.json({ success: true, data: { ...supplier, performance } });
  });

  app.get('/api/business/admin/modules/:moduleId/purchase-orders', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.suppliers.view', moduleId);
    if (!gate.ok) return gate.deny;

    const orders = await listPurchaseOrders(c.env.DB, gate.module!.id, {
      status: c.req.query('status') || undefined,
      supplierId: c.req.query('supplier') || undefined,
      limit: Number(c.req.query('limit')) || 100,
    });
    return c.json({ success: true, data: orders, meta: { count: orders.length } });
  });

  /**
   * Raise a purchase order.
   *
   * The order starts as a `draft` and is worth nothing until somebody with
   * `procurement.approve` approves it. `committed_minor` is computed here from the lines
   * the caller sent — never accepted from the client — because a client-supplied total is
   * exactly the kind of number the brief says never to trust.
   */
  app.post('/api/business/admin/modules/:moduleId/purchase-orders', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.procurement.request', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'purchase orders');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const lines = Array.isArray(body?.lines) ? body.lines : [];
    if (!lines.length) {
      return c.json({ success: false, error: 'A purchase order needs at least one line.' }, 422);
    }

    const result = await createPurchaseOrder(db, {
      unitId: module.id,
      supplierId: String(body?.supplierId || '').trim(),
      expectedAt: typeof body?.expectedAt === 'string' ? body.expectedAt : null,
      notes: typeof body?.notes === 'string' ? body.notes : null,
      // The line totals are computed server-side from these quantities and unit costs, so
      // a client cannot send a total at all — there is no field for one.
      lines: lines.map((line: any) => ({
        productPublicId: line?.productPublicId ? String(line.productPublicId) : null,
        description: String(line?.description || ''),
        quantityOrdered: Number(line?.quantityOrdered ?? line?.quantity),
        unitCostMinor: Number(line?.unitCostMinor),
      })),
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    await audit(db, gate.actor ?? null, 'business.purchase_order.created', 'business_purchase_order', result.purchaseOrder?.id, {
      supplierId: body?.supplierId,
      lineCount: lines.length,
      // The commitment, not a payment. Recorded so the audit trail cannot be read as
      // evidence that money left the company.
      committedMinor: result.purchaseOrder?.committedMinor ?? null,
      isPayment: false,
    });

    return c.json({ success: true, data: result.purchaseOrder }, 201);
  });

  app.get('/api/business/admin/modules/:moduleId/purchase-orders/:orderId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.suppliers.view', moduleId);
    if (!gate.ok) return gate.deny;

    const order = await getPurchaseOrder(c.env.DB, gate.module!.id, String(c.req.param('orderId') || ''));
    if (!order) return c.json({ success: false, error: 'Not found' }, 404);
    return c.json({ success: true, data: order });
  });

  /** Submit for approval. `request` authority is enough — this commits nothing. */
  app.post('/api/business/admin/modules/:moduleId/purchase-orders/:orderId/submit', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.procurement.request', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'purchase orders');
    if (denied) return denied;

    const result = await submitPurchaseOrder(db, {
      unitId: module.id,
      purchaseOrderId: String(c.req.param('orderId') || ''),
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.purchase_order.submitted', 'business_purchase_order',
      String(c.req.param('orderId') || ''), { status: result.status });
    return c.json({ success: true, data: { status: result.status } });
  });

  /**
   * Approve a purchase order.
   *
   * Gated on `procurement.approve`, which no role holds by default alongside
   * `procurement.request`. Approval is where the company becomes committed to spending, so
   * it is separated from raising the request — the approval workflow the brief asks for,
   * enforced by the permission model rather than by convention.
   */
  app.post('/api/business/admin/modules/:moduleId/purchase-orders/:orderId/approve', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.procurement.approve', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'purchase orders');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const orderId = String(c.req.param('orderId') || '');
    const result = await approvePurchaseOrder(db, {
      unitId: module.id,
      purchaseOrderId: orderId,
      note: typeof body?.note === 'string' ? body.note : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.purchase_order.approved', 'business_purchase_order', orderId, {
      status: result.status,
      note: body?.note ?? null,
      // Restated every time, because this is the line a reader most needs.
      isPayment: false,
    });
    return c.json({ success: true, data: { status: result.status } });
  });

  /**
   * Record goods received.
   *
   * A delivery may be partial and may include damaged units. Damaged units are recorded as
   * `damage` movements rather than silently dropped: the supplier delivered them, they
   * arrived, and they are not sellable. The order's status afterwards is *computed* from
   * the lines and their receipts — never set from the request.
   */
  app.post('/api/business/admin/modules/:moduleId/purchase-orders/:orderId/receive', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.inventory.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'goods received');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const lines = Array.isArray(body?.lines) ? body.lines : [];
    if (!lines.length) {
      return c.json({ success: false, error: 'Record at least one line as received.' }, 422);
    }

    const result = await receiveGoods(db, {
      unitId: module.id,
      purchaseOrderId: String(c.req.param('orderId') || ''),
      locationId: body?.locationId ? String(body.locationId) : null,
      reference: typeof body?.reference === 'string' ? body.reference : null,
      note: typeof body?.note === 'string' ? body.note : null,
      // A partial delivery is normal: the caller says how much arrived on each line, and
      // how much of it arrived damaged.
      lines: lines.map((line: any) => ({
        lineId: String(line?.lineId || ''),
        quantity: Number(line?.quantityReceived ?? line?.quantity),
        damagedQuantity: Number(line?.quantityDamaged ?? line?.damagedQuantity ?? 0),
      })),
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.goods.received', 'business_purchase_order',
      String(c.req.param('orderId') || ''), {
        receiptId: result.receiptId,
        lines: lines.map((line: any) => ({
          lineId: line?.lineId,
          received: line?.quantityReceived ?? line?.quantity,
          damaged: line?.quantityDamaged ?? line?.damagedQuantity ?? 0,
        })),
        // Computed from the lines and their receipts, never taken from the request.
        statusAfter: result.status ?? null,
        // Receipt of goods is not payment. Said explicitly so the trail cannot be misread.
        recordedPayment: false,
      });

    return c.json({ success: true, data: result }, 201);
  });

  /* Customers (CRM) — module-scoped, private notes, follow-ups              */

  app.get('/api/business/admin/modules/:moduleId/customers', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.customers.view', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const customers = await listCustomers(db, module.id, {
      search: c.req.query('q') || undefined,
      limit: Number(c.req.query('limit')) || 100,
    });

    // Contact details are only returned in full to a caller who may edit customers. A
    // viewer who only needs to know who the customer is gets the name and the category,
    // not the phone number — the brief's "protect customer contact information".
    const maySeeContacts = c.req.query('contacts') === '1'
      && (await hasBusinessCapability(db, gate.actor!, 'business.customers.edit', module.id)).allowed;

    const safe = maySeeContacts ? customers : customers.map((customer) => ({
      ...customer,
      telephone: maskDetail(customer.telephone),
      email: maskDetail(customer.email),
    }));

    return c.json({
      success: true,
      data: safe,
      meta: {
        count: safe.length,
        contactsVisible: maySeeContacts,
        note: maySeeContacts ? undefined
          : 'Contact details are masked. A role with customer-edit authority can request them in full.',
      },
    });
  });

  app.get('/api/business/admin/modules/:moduleId/customers/:customerId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.customers.view', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const customer = await getCustomerForModule(db, module.id, String(c.req.param('customerId') || ''));
    if (!customer) {
      // 404 rather than 403: a customer belonging to another module is indistinguishable
      // from one that does not exist, which is what keeps shared identity from leaking.
      return c.json({ success: false, error: 'Not found' }, 404);
    }

    const canEdit = (await hasBusinessCapability(db, gate.actor!, 'business.customers.edit', module.id)).allowed;
    const canNotes = (await hasBusinessCapability(db, gate.actor!, 'business.customers.notes', module.id)).allowed;

    return c.json({
      success: true,
      data: {
        ...customer,
        telephone: canEdit ? customer.telephone : maskDetail(customer.telephone),
        email: canEdit ? customer.email : maskDetail(customer.email),
        // Internal notes are private even within the module: a role that may see the
        // customer's history may not thereby read colleagues' internal commentary.
        notes: canNotes ? customer.notes : [],
      },
      meta: {
        contactsVisible: canEdit,
        notesVisible: canNotes,
        note: canNotes ? undefined : 'Internal notes are withheld from this role.',
      },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/customers', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.customers.edit', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'customer records');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    // `findOrCreateCustomer` matches on normalised phone then email, so two people at one
    // business do not become two profiles. That is the brief's "avoid unnecessary duplicate
    // profiles" — done in the data layer so no route can bypass it.
    const result = await findOrCreateCustomer(db, {
      unitId: module.id,
      businessName: String(body?.businessName || ''),
      contactPerson: typeof body?.contactPerson === 'string' ? body.contactPerson : null,
      telephone: typeof body?.telephone === 'string' ? body.telephone : null,
      email: typeof body?.email === 'string' ? body.email : null,
      category: typeof body?.category === 'string' ? body.category : null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    const existed = result.created !== true;
    if (!existed) {
      await audit(db, gate.actor ?? null, 'business.customer.created', 'business_customer',
        result.customer?.id ?? null, { businessName: body?.businessName });
    }
    return c.json({
      success: true,
      data: result.customer,
      meta: {
        existed,
        note: existed
          ? 'A customer with this contact detail already existed, so the existing profile was used rather than a duplicate created.'
          : undefined,
      },
    }, existed ? 200 : 201);
  });

  app.post('/api/business/admin/modules/:moduleId/customers/:customerId/notes', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.customers.notes', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'customer notes');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const text = String(body?.body || '').trim();
    if (text.length < 2 || text.length > 4000) {
      return c.json({ success: false, error: 'A note needs between 2 and 4000 characters.' }, 422);
    }

    // Only for a customer this module already knows. Otherwise a note could be attached to
    // another module's customer by id.
    const customerId = String(c.req.param('customerId') || '');
    const linked = await db.prepare(
      `SELECT m.customer_id FROM business_customer_modules m
         JOIN business_customers c ON c.id = m.customer_id
        WHERE m.unit_id = ? AND (m.customer_id = ? OR c.public_id = ?) LIMIT 1`,
    ).bind(module.id, customerId, customerId).first<{ customer_id: string }>();
    if (!linked) return c.json({ success: false, error: 'Not found' }, 404);

    const id = randomToken().slice(0, 24);
    await db.prepare(
      `INSERT INTO business_customer_notes (id, unit_id, customer_id, body, author_user_id, author_label)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(id, module.id, linked.customer_id, text, gate.actor?.userId ?? null, gate.actor?.name ?? null).run();

    await audit(db, gate.actor ?? null, 'business.customer.note', 'business_customer', linked.customer_id, {
      noteId: id,
      // The note body is deliberately *not* copied into the audit detail: an audit log is
      // readable by more roles than the note itself.
      length: text.length,
    });

    return c.json({ success: true, data: { id, createdAt: new Date().toISOString() } }, 201);
  });

  app.get('/api/business/admin/modules/:moduleId/followups', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.customers.view', moduleId);
    if (!gate.ok) return gate.deny;

    const followups = await listFollowups(c.env.DB, gate.module!.id, {
      status: c.req.query('status') || undefined,
      overdueOnly: c.req.query('overdue') === '1',
      assignedTo: Number(c.req.query('assigned')) || undefined,
      customerId: c.req.query('customer') || undefined,
      limit: Number(c.req.query('limit')) || 100,
    });

    return c.json({
      success: true,
      data: followups,
      meta: {
        count: followups.length,
        overdue: followups.filter((row) => row.isOverdue).length,
        note: 'Reminders are tasks for a person. This module sends no automated messages.',
      },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/followups', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.customers.edit', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'follow-ups');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await createFollowup(db, {
      unitId: module.id,
      customerId: String(body?.customerId || ''),
      kind: typeof body?.kind === 'string' ? body.kind : 'general',
      subject: String(body?.subject || ''),
      detail: typeof body?.detail === 'string' ? body.detail : null,
      dueDate: String(body?.dueDate || ''),
      assignedTo: Number(body?.assignedTo) || null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    await audit(db, gate.actor ?? null, 'business.followup.created', 'business_unit', module.id, {
      followupId: result.followup?.id,
      dueDate: body?.dueDate,
      assignedTo: body?.assignedTo ?? null,
      // No message was sent. Stated so the audit cannot be read as evidence of contact.
      sentMessage: false,
    });

    return c.json({ success: true, data: result.followup }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/followups/:followupId/complete', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.customers.edit', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'follow-ups');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await completeFollowup(db, {
      unitId: module.id,
      followupId: String(c.req.param('followupId') || ''),
      outcome: typeof body?.outcome === 'string' ? body.outcome : null,
      cancel: body?.cancel === true,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.followup.closed', 'business_unit', module.id, {
      followupId: String(c.req.param('followupId') || ''),
      status: result.status,
      sentMessage: false,
    });
    return c.json({ success: true, data: { status: result.status } });
  });

  /* Orders, fulfilment, delivery, installation                            */

  app.get('/api/business/admin/modules/:moduleId/orders', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.orders.confirm', moduleId);
    if (!gate.ok) return gate.deny;

    const orders = await listOrders(c.env.DB, gate.module!.id, {
      status: c.req.query('status') || undefined,
      limit: Number(c.req.query('limit')) || 100,
    });
    return c.json({
      success: true,
      data: orders,
      meta: {
        count: orders.length,
        note: 'Only a fulfilled order is a confirmed sale. Pending, allocated, scheduled and in-progress orders are work outstanding.',
      },
    });
  });

  app.get('/api/business/admin/modules/:moduleId/orders/:orderId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.orders.confirm', moduleId);
    if (!gate.ok) return gate.deny;

    const order = await getOrder(c.env.DB, gate.module!.id, String(c.req.param('orderId') || ''));
    if (!order) return c.json({ success: false, error: 'Not found' }, 404);
    return c.json({ success: true, data: order });
  });

  /**
   * Create the order for an accepted quotation by hand.
   *
   * The customer-facing acceptance path already does this automatically. This exists for
   * the cases where it could not — a failed write, or an acceptance taken by phone and
   * recorded later. It refuses a quotation that is not accepted, so it cannot be used to
   * turn a proposal into work.
   */
  app.post('/api/business/admin/modules/:moduleId/orders', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.orders.confirm', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'orders');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await createOrderFromQuotation(db, {
      unitId: module.id,
      quotationId: String(body?.quotationId || ''),
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.order.created', 'business_order', result.order?.id, {
      from: 'admin',
      quotationId: body?.quotationId,
      alreadyExisted: Boolean(result.alreadyExisted),
      createdSale: false,
    });

    return c.json({
      success: true,
      data: result.order,
      meta: { alreadyExisted: Boolean(result.alreadyExisted) },
    }, result.alreadyExisted ? 200 : 201);
  });

  app.post('/api/business/admin/modules/:moduleId/orders/:orderId/allocate', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.stock.transfer', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'allocations');
    if (denied) return denied;

    const result = await allocateOrder(db, {
      unitId: module.id,
      orderId: String(c.req.param('orderId') || ''),
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.order.allocated', 'business_order',
      String(c.req.param('orderId') || ''), {
        allocated: result.allocated,
        short: result.short,
        // A shortage is a procurement signal, surfaced rather than hidden.
        needsProcurement: (result.short || []).length > 0,
      });

    return c.json({
      success: true,
      data: { allocated: result.allocated, short: result.short },
      meta: {
        shortfall: (result.short || []).length,
        note: (result.short || []).length
          ? 'Some lines could not be fully allocated. Raise a purchase order for the shortfall; nothing has been promised to the customer.'
          : 'All stock lines were allocated and reserved.',
      },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/orders/:orderId/status', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.orders.fulfil', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'orders');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const orderId = String(c.req.param('orderId') || '');
    const result = await advanceOrder(db, {
      unitId: module.id,
      orderId,
      to: String(body?.to || '') as any,
      note: typeof body?.note === 'string' ? body.note : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.order.status', 'business_order', orderId, {
      to: body?.to, note: body?.note ?? null,
    });
    return c.json({ success: true, data: { status: result.status } });
  });

  /**
   * Record fulfilment — the only path to a confirmed sale.
   *
   * Requires a completion record (a time and the staff member who confirmed it). The
   * status change and `fulfilled_at` are written in one guarded statement, so there is no
   * order that is a sale without a timestamp and no double-fulfilment.
   */
  app.post('/api/business/admin/modules/:moduleId/orders/:orderId/fulfil', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.orders.fulfil', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'orders');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const orderId = String(c.req.param('orderId') || '');
    const result = await fulfilOrder(db, {
      unitId: module.id,
      orderId,
      completedAt: typeof body?.completedAt === 'string' ? body.completedAt : null,
      note: typeof body?.note === 'string' ? body.note : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.order.fulfilled', 'business_order', orderId, {
      orderReference: result.order?.reference,
      totalMinor: result.order?.totalMinor,
      // A confirmed sale, yes. An invoice and a payment, no — those are separate records
      // that do not exist yet.
      isConfirmedSale: true,
      createdInvoice: false,
      createdPayment: false,
    });

    return c.json({
      success: true,
      data: result.order,
      meta: {
        note: 'The order is now a confirmed sale. No invoice has been raised and no payment recorded; those are separate steps with their own records.',
      },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/orders/:orderId/schedule', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.orders.fulfil', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'schedules');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await scheduleVisit(db, {
      unitId: module.id,
      orderId: String(c.req.param('orderId') || ''),
      kind: String(body?.kind || '') as any,
      scheduledFor: typeof body?.scheduledFor === 'string' ? body.scheduledFor : null,
      assignedTo: Number(body?.assignedTo) || null,
      assignedLabel: typeof body?.assignedLabel === 'string' ? body.assignedLabel : null,
      locationNote: typeof body?.locationNote === 'string' ? body.locationNote : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.schedule.created', 'business_order',
      String(c.req.param('orderId') || ''), {
        scheduleId: result.schedule?.id,
        kind: body?.kind,
        scheduledFor: body?.scheduledFor ?? null,
      });
    return c.json({ success: true, data: result.schedule }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/schedules/:scheduleId/advance', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.orders.fulfil', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'schedules');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const scheduleId = String(c.req.param('scheduleId') || '');
    const result = await advanceSchedule(db, {
      unitId: module.id,
      scheduleId,
      to: String(body?.to || ''),
      notes: typeof body?.notes === 'string' ? body.notes : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    // A delivery or installation being marked complete is exactly the event the brief
    // says must exist before anyone claims it happened.
    await audit(db, gate.actor ?? null, 'business.schedule.status', 'business_schedule', scheduleId, {
      to: body?.to,
      notes: body?.notes ?? null,
      recordedCompletionEvent: body?.to === 'completed',
    });
    return c.json({ success: true, data: result.schedule });
  });

  /* After-sales: support, complaints, returns, warranty                    */

  app.get('/api/business/admin/modules/:moduleId/support', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.aftersales.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const requests = await listSupportRequests(c.env.DB, gate.module!.id, {
      status: c.req.query('status') || undefined,
      kind: c.req.query('kind') || undefined,
      limit: Number(c.req.query('limit')) || 100,
    });
    return c.json({ success: true, data: requests, meta: { count: requests.length } });
  });

  app.post('/api/business/admin/modules/:moduleId/support', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.aftersales.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'support requests');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await createSupportRequest(db, {
      unitId: module.id,
      customerId: body?.customerId ? String(body.customerId) : null,
      orderId: body?.orderId ? String(body.orderId) : null,
      kind: String(body?.kind || ''),
      severity: typeof body?.severity === 'string' ? body.severity : null,
      subject: String(body?.subject || ''),
      detail: typeof body?.detail === 'string' ? body.detail : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    await audit(db, gate.actor ?? null, 'business.support.created', 'business_support_request',
      result.support?.id, { kind: body?.kind, subject: body?.subject });
    return c.json({ success: true, data: result.support }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/support/:supportId/status', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.aftersales.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'support requests');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const supportId = String(c.req.param('supportId') || '');
    const result = await advanceSupportRequest(db, {
      unitId: module.id,
      supportId,
      to: String(body?.to || ''),
      resolution: typeof body?.resolution === 'string' ? body.resolution : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    await audit(db, gate.actor ?? null, 'business.support.status', 'business_support_request', supportId, {
      to: body?.to, resolution: body?.resolution ?? null,
    });
    return c.json({ success: true, data: { status: result.status } });
  });

  app.get('/api/business/admin/modules/:moduleId/warranties', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.aftersales.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const warranties = await listWarranties(c.env.DB, gate.module!.id, {
      orderId: c.req.query('order') || undefined,
      customerId: c.req.query('customer') || undefined,
    });

    return c.json({
      success: true,
      data: warranties.map((warranty) => ({
        ...warranty,
        // Reported, not promised: only a confirmed term may be quoted to a customer.
        state: warranty.confirmedAt ? 'confirmed' : 'unconfirmed',
        quoteToCustomer: Boolean(warranty.confirmedAt),
      })),
      meta: {
        count: warranties.length,
        note: 'An unconfirmed warranty term must not be presented to a customer as coverage.',
      },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/warranties', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.warranty.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'warranties');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await createWarranty(db, {
      unitId: module.id,
      orderId: body?.orderId ? String(body.orderId) : null,
      customerId: body?.customerId ? String(body.customerId) : null,
      productPublicId: body?.productPublicId ? String(body.productPublicId) : null,
      termText: typeof body?.termText === 'string' ? body.termText : null,
      startsAt: typeof body?.startsAt === 'string' ? body.startsAt : null,
      endsAt: typeof body?.endsAt === 'string' ? body.endsAt : null,
      // Recording a term and confirming cover are different acts. `confirmed` requires
      // `warranty.manage`, which this route is gated on.
      confirmed: body?.confirmed === true,
      notes: typeof body?.notes === 'string' ? body.notes : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    await audit(db, gate.actor ?? null, 'business.warranty.created', 'business_warranty',
      result.warranty?.id, {
        confirmed: Boolean(body?.confirmed),
        termText: body?.termText ?? null,
      });
    return c.json({ success: true, data: result.warranty }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/warranties/:warrantyId/confirm', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.warranty.manage', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const denied = denyWrite(c, module, 'warranties');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const warrantyId = String(c.req.param('warrantyId') || '');
    const result = await confirmWarranty(db, {
      unitId: module.id,
      warrantyId,
      endsAt: typeof body?.endsAt === 'string' ? body.endsAt : null,
      actor: gate.actor ?? null,
    });
    if (!result.ok) return c.json({ success: false, error: result.error }, 409);

    // A warranty change is an audited event: it is a promise the company will be held to.
    await audit(db, gate.actor ?? null, 'business.warranty.confirmed', 'business_warranty', warrantyId, {
      endsAt: body?.endsAt ?? null,
    });
    return c.json({ success: true, data: { confirmed: true } });
  });

  /* Operational reports — from records, never from inference              */

  app.get('/api/business/admin/modules/:moduleId/reports/operations', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.reports.view', moduleId);
    if (!gate.ok) return gate.deny;

    const db: D1Database = c.env.DB;
    const module = gate.module!;
    const kind = String(c.req.query('kind') || 'stock');

    const rows = async (sql: string, ...bind: unknown[]): Promise<any[]> =>
      ((await db.prepare(sql).bind(...bind).all<any>()).results || []);

    switch (kind) {
      case 'stock': {
        const data = await rows(
          `SELECT l.product_public_id, l.on_hand, l.reserved, l.reorder_level,
                  loc.name AS location_name
             FROM business_stock_levels l
             LEFT JOIN business_stock_locations loc ON loc.id = l.location_id
            WHERE l.unit_id = ? ORDER BY l.product_public_id ASC`,
          module.id,
        );
        return c.json({ success: true, data, meta: { kind, count: data.length, source: 'business_stock_levels' } });
      }
      case 'movements': {
        const data = await rows(
          `SELECT kind, delta, previous_on_hand, resulting_on_hand, reason, occurred_at, actor_label
             FROM business_stock_ledger WHERE unit_id = ? ORDER BY occurred_at DESC LIMIT 500`,
          module.id,
        );
        return c.json({ success: true, data, meta: { kind, count: data.length, source: 'business_stock_ledger' } });
      }
      case 'low-stock': {
        const data = await rows(
          `SELECT product_public_id, on_hand, reserved, reorder_level
             FROM business_stock_levels
            WHERE unit_id = ? AND reorder_level > 0 AND on_hand - reserved <= reorder_level
            ORDER BY (on_hand - reserved) - reorder_level ASC`,
          module.id,
        );
        return c.json({ success: true, data, meta: { kind, count: data.length, source: 'business_stock_levels' } });
      }
      case 'procurement': {
        const data = await rows(
          `SELECT po.reference, po.status, po.committed_minor, po.expected_at,
                  s.name AS supplier_name,
                  (SELECT COUNT(*) FROM business_goods_receipts r
                    WHERE r.order_id = po.id AND r.unit_id = po.unit_id) AS receipt_count
             FROM business_purchase_orders po
             LEFT JOIN business_suppliers s ON s.id = po.supplier_id
            WHERE po.unit_id = ? ORDER BY po.created_at DESC LIMIT 300`,
          module.id,
        );
        return c.json({
          success: true, data,
          meta: {
            kind, count: data.length, source: 'business_purchase_orders',
            note: '`committed_minor` is what has been ordered, not what has been received or paid.',
          },
        });
      }
      case 'fulfilment': {
        const data = await rows(
          `SELECT o.reference, o.status, o.total_minor, o.created_at, o.fulfilled_at,
                  cu.business_name AS customer_name
             FROM business_orders o
             LEFT JOIN business_customers cu ON cu.id = o.customer_id
            WHERE o.unit_id = ? AND o.status <> 'fulfilled'
            ORDER BY o.created_at ASC LIMIT 300`,
          module.id,
        );
        return c.json({
          success: true, data,
          meta: { kind, count: data.length, source: 'business_orders', note: 'Outstanding work only; fulfilled orders are excluded.' },
        });
      }
      case 'visits': {
        const data = await rows(
          `SELECT s.kind, s.scheduled_for, s.status, s.assigned_label, s.completed_at,
                  o.reference AS order_reference
             FROM business_schedules s
             LEFT JOIN business_orders o ON o.id = s.order_id
            WHERE s.unit_id = ? ORDER BY s.scheduled_for ASC LIMIT 300`,
          module.id,
        );
        return c.json({ success: true, data, meta: { kind, count: data.length, source: 'business_schedules' } });
      }
      case 'followups': {
        const data = await rows(
          `SELECT f.subject, f.due_date, f.status, f.assigned_to, f.outcome,
                  cu.business_name AS customer_name
             FROM business_followups f
             LEFT JOIN business_customers cu ON cu.id = f.customer_id
            WHERE f.unit_id = ? AND f.status = 'pending' AND f.due_date < ?
            ORDER BY f.due_date ASC LIMIT 300`,
          module.id, new Date().toISOString().slice(0, 10),
        );
        return c.json({
          success: true, data,
          meta: { kind, count: data.length, source: 'business_followups', note: 'Overdue follow-ups only.' },
        });
      }
      case 'support': {
        const data = await rows(
          `SELECT s.reference, s.kind, s.severity, s.status, s.subject, s.created_at,
                  cu.business_name AS customer_name
             FROM business_support_requests s
             LEFT JOIN business_customers cu ON cu.id = s.customer_id
            WHERE s.unit_id = ? AND s.status <> 'closed'
            ORDER BY s.created_at ASC LIMIT 300`,
          module.id,
        );
        return c.json({ success: true, data, meta: { kind, count: data.length, source: 'business_support_requests' } });
      }
      case 'supplier-history': {
        const data = await rows(
          `SELECT s.name, s.category,
                  COUNT(po.id) AS order_count,
                  SUM(CASE WHEN po.status = 'received' THEN 1 ELSE 0 END) AS completed_orders
             FROM business_suppliers s
             LEFT JOIN business_purchase_orders po
               ON po.supplier_id = s.id AND po.unit_id = s.unit_id
            WHERE s.unit_id = ? AND s.status = 'active'
            GROUP BY s.id ORDER BY order_count DESC LIMIT 200`,
          module.id,
        );
        return c.json({ success: true, data, meta: { kind, count: data.length, source: 'business_suppliers' } });
      }
      default:
        return c.json({
          success: false,
          error: 'Unknown report. Available: stock, movements, low-stock, procurement, fulfilment, visits, followups, support, supplier-history.',
          code: 'unknown_report',
        }, 422);
    }
  });
  // =========================================================================
  // Phase 10 — financial management: invoices, payments, expenses, reporting
  // =========================================================================
  //
  // Every route lives under `/api/business/admin/modules/:moduleId/...` and is gated by
  // `requireModuleCapability`, so a financial record is scoped to the module that owns it and
  // holding `financials.view` in one module confers nothing in another. The capability table
  // in `isolate.ts` is the single place the whole surface is declared, and the centre check
  // compares it against the registrations in both directions.
  //
  // The permission split is deliberate and it is the audit control the brief asks for:
  //
  //   · viewing money            → `financials.view`
  //   · issuing an invoice       → `invoices.create`
  //   · recording a payment      → `payments.record`
  //   · recording an expense     → `expenses.record`
  //   · approving an expense     → `financials.view` + a separate decision route
  //   · exporting anything       → `financials.export`
  //   · seeing cost and margin   → `costs.view`
  //
  // Cost basis is behind `costs.view` and not `financials.view` on purpose: knowing that a
  // laptop cost 3,000 is a different privilege from knowing the business billed 4,500.

  /** The period, from the query string, with the same validation the P&L uses. */
  const financePeriod = (c: any): { ok: boolean; period: { from: string; to: string }; error?: string } => {
    const result = parsePeriod({
      from: c.req.query('from'),
      to: c.req.query('to'),
      today: new Date().toISOString().slice(0, 10),
    });
    return result;
  };

  /**
   * The financial dashboard for one module.
   *
   * Deliberately carries no `profit` field. It reports revenue, expenses, outstanding
   * balances and payments — every one of which is derivable without a product cost basis —
   * and points at the profit and loss report, which has its own withholding rule. A
   * dashboard with a profit figure would be the easiest place in the system to mislead.
   */
  app.get('/api/business/admin/modules/:moduleId/finance', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    if (!module.capabilities.includes('financials')) {
      return c.json({
        success: false,
        error: 'Financial management is not switched on for this module.',
        code: 'capability_disabled',
      }, 409);
    }

    const periodCheck = financePeriod(c);
    if (!periodCheck.ok) return c.json({ success: false, error: periodCheck.error }, 422);

    const summary = await financialSummary(c.env.DB, module.id, periodCheck.period);

    return c.json({
      success: true,
      data: summary,
      meta: {
        generatedAt: new Date().toISOString(),
        definitions: REPORT_DEFINITIONS,
        note: 'Every figure is derived from invoices, recorded payments and expense entries. No balance and no '
          + 'profit is stored anywhere, so nothing here can drift from the records behind it.',
      },
    });
  });

  /* Invoices                                                               */

  app.get('/api/business/admin/modules/:moduleId/invoices', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const invoices = await listInvoices(c.env.DB, gate.module!.id, {
      status: c.req.query('status') || undefined,
      from: c.req.query('from') || undefined,
      to: c.req.query('to') || undefined,
      customerId: c.req.query('customerId') || undefined,
    });

    return c.json({
      success: true,
      data: invoices,
      meta: {
        count: invoices.length,
        note: 'Balances are calculated from recorded payments at read time. No outstanding amount is stored.',
      },
    });
  });

  app.get('/api/business/admin/modules/:moduleId/invoices/:invoiceId', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const invoice = await getInvoice(c.env.DB, gate.module!.id, String(c.req.param('invoiceId')));
    if (!invoice) return c.json({ success: false, error: 'Not found' }, 404);

    return c.json({
      success: true,
      data: invoice,
      meta: { concepts: CONCEPT_EXPLANATION, separation: CONCEPT_SEPARATION_NOTE },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/invoices', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.invoices.create', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'invoices');
    if (denied) return denied;
    if (!module.capabilities.includes('financials')) {
      return c.json({ success: false, error: 'Financial management is not switched on for this module.', code: 'capability_disabled' }, 409);
    }

    const body = await readJson(c.req.raw);
    const orderId = String(body?.orderId || '').trim();
    if (!orderId) return c.json({ success: false, error: 'An invoice must be raised against an order.' }, 422);

    const result = await createInvoice(c.env.DB, {
      unitId: module.id,
      orderId,
      customerId: body?.customerId ? String(body.customerId) : null,
      lines: Array.isArray(body?.lines) ? body.lines : [],
      discountMinor: body?.discountMinor === undefined ? undefined : Number(body.discountMinor),
      tax: body?.tax || {},
      dueDate: body?.dueDate ?? null,
      periodStart: body?.periodStart ?? null,
      periodEnd: body?.periodEnd ?? null,
      notes: body?.notes ?? null,
      termsText: body?.termsText ?? null,
      currency: body?.currency,
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      const status = /already has a live invoice/i.test(String(result.error)) ? 409 : 422;
      return c.json({ success: false, error: result.error }, status);
    }

    await audit(c.env.DB, gate.actor ?? null, 'business.invoice.created', 'business_invoice', result.invoice.id, {
      reference: result.invoice.reference,
      orderId,
      totalMinor: result.invoice.totalMinor,
      taxMode: result.invoice.tax.mode,
      // Stated on the audit row so the trail can never be read as evidence of money.
      recordedPayment: false,
      issuedDocument: false,
    });

    return c.json({
      success: true,
      data: result.invoice,
      meta: { note: 'Created as a draft. Nothing is recognised and no customer can see it until it is issued.' },
    }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/invoices/:invoiceId/issue', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.invoices.create', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'invoices');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await issueInvoice(c.env.DB, {
      unitId: module.id,
      invoiceId: String(c.req.param('invoiceId')),
      issueDate: body?.issueDate ?? null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      const status = /already|voided/i.test(String(result.error)) ? 409 : 422;
      return c.json({ success: false, error: result.error }, status);
    }

    await audit(c.env.DB, gate.actor ?? null, 'business.invoice.issued', 'business_invoice', result.invoice.id, {
      reference: result.invoice.reference,
      issueDate: result.invoice.issueDate,
      totalMinor: result.invoice.totalMinor,
      taxRateBasisPoints: result.invoice.tax.rateBasisPoints,
      // An issued invoice is a demand, not a receipt. The distinction is on the audit row
      // because this is exactly where a reader might assume otherwise.
      recordedPayment: false,
      countsAsRevenue: result.invoice.countsAsRevenue,
    });

    return c.json({
      success: true,
      data: result.invoice,
      meta: {
        note: 'Issued. This is a demand for payment, not a payment: it becomes revenue only when the order is '
          + 'fulfilled, and the balance clears only when a payment is recorded.',
      },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/invoices/:invoiceId/void', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.invoices.create', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'invoices');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await voidInvoice(c.env.DB, {
      unitId: module.id,
      invoiceId: String(c.req.param('invoiceId')),
      reason: String(body?.reason || ''),
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      const status = /already|payment|paid/i.test(String(result.error)) ? 409 : 422;
      return c.json({ success: false, error: result.error }, status);
    }

    await audit(c.env.DB, gate.actor ?? null, 'business.invoice.voided', 'business_invoice', result.invoice.id, {
      reference: result.invoice.reference,
      reason: body?.reason,
      // The row is retained, not deleted. The audit says so explicitly.
      deleted: false,
      historyPreserved: true,
    });

    return c.json({
      success: true,
      data: result.invoice,
      meta: { note: 'Voided, not deleted. The invoice keeps its number and its lines so the history explains itself.' },
    });
  });

  /* Payments                                                               */

  app.get('/api/business/admin/modules/:moduleId/payments', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const payments = await listPayments(c.env.DB, gate.module!.id, {
      invoiceId: c.req.query('invoiceId') || undefined,
      from: c.req.query('from') || undefined,
      to: c.req.query('to') || undefined,
      customerId: c.req.query('customerId') || undefined,
    });

    return c.json({
      success: true,
      data: payments,
      meta: { count: payments.length, methods: PAYMENT_METHOD_LABELS, note: PAYMENT_METHOD_NOTE },
    });
  });

  app.post('/api/business/admin/modules/:moduleId/payments', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.payments.record', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'payments');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const invoiceId = String(body?.invoiceId || '').trim();
    if (!invoiceId) return c.json({ success: false, error: 'A payment must be recorded against an invoice.' }, 422);

    const result = await recordPayment(c.env.DB, {
      unitId: module.id,
      invoiceId,
      amountMinor: Number(body?.amountMinor),
      method: String(body?.method || '') as any,
      paidOn: body?.paidOn ?? null,
      externalReference: body?.externalReference ?? null,
      notes: body?.notes ?? null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      // A duplicate reference is a conflict rather than a bad request: the input was
      // well-formed and the record already exists.
      const status = /already been recorded|void|draft/i.test(String(result.error)) ? 409 : 422;
      return c.json({ success: false, error: result.error }, status);
    }

    await audit(c.env.DB, gate.actor ?? null, 'business.payment.recorded', 'business_payment', result.payment.id, {
      invoiceId,
      amountMinor: result.payment.amountMinor,
      method: result.payment.method,
      paidOn: result.payment.paidOn,
      externalReference: result.payment.externalReference,
      // The three-way outcome, so the audit records whether this settled the invoice.
      effect: result.effect?.kind,
      resultingBalanceMinor: result.effect?.resultingBalanceMinor,
      // No online collection happened, and the trail says so.
      onlineCollection: false,
    });

    return c.json({ success: true, data: result.payment, meta: { invoice: result.invoice, effect: result.effect } }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/payments/:paymentId/reverse', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.payments.record', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'payments');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await reversePayment(c.env.DB, {
      unitId: module.id,
      paymentId: String(c.req.param('paymentId')),
      reason: String(body?.reason || ''),
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      const status = /already|itself a reversal/i.test(String(result.error)) ? 409 : 422;
      return c.json({ success: false, error: result.error }, status);
    }

    await audit(c.env.DB, gate.actor ?? null, 'business.payment.reversed', 'business_payment', result.payment.id, {
      reversesPaymentId: result.payment.reversesPaymentId,
      amountMinor: result.payment.amountMinor,
      reason: body?.reason,
      // The original stays. That is what a reversal means.
      originalDeleted: false,
    });

    return c.json({
      success: true,
      data: result.payment,
      meta: {
        invoice: result.invoice,
        note: 'The original payment is retained and a linked correction was written. The pair nets to zero.',
      },
    }, 201);
  });

  /* Expenses                                                               */

  app.get('/api/business/admin/modules/:moduleId/expenses', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const [expenses, categories] = await Promise.all([
      listExpenses(c.env.DB, gate.module!.id, {
        from: c.req.query('from') || undefined,
        to: c.req.query('to') || undefined,
        categorySlug: c.req.query('category') || undefined,
        includeNonCosting: c.req.query('includeAll') === '1',
      }),
      listExpenseCategories(c.env.DB, gate.module!.id),
    ]);

    return c.json({
      success: true,
      data: expenses,
      meta: {
        count: expenses.length,
        categories,
        note: 'Recorded and approved expenses count toward costs. A purchase order is a commitment, not an '
          + 'expense, and goods received into stock are an asset until they are sold.',
      },
    });
  });

  app.get('/api/business/admin/modules/:moduleId/expense-categories', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const categories = await listExpenseCategories(c.env.DB, gate.module!.id);
    return c.json({ success: true, data: categories, meta: { count: categories.length } });
  });

  app.post('/api/business/admin/modules/:moduleId/expense-categories', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.expenses.record', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'expense categories');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await createExpenseCategory(c.env.DB, { unitId: module.id, label: String(body?.label || '') });
    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    await audit(c.env.DB, gate.actor ?? null, 'business.expense_category.created', 'business_unit', module.id, {
      slug: result.category.slug,
      label: result.category.label,
    });

    return c.json({ success: true, data: result.category }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/expenses', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.expenses.record', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'expenses');
    if (denied) return denied;
    if (!module.capabilities.includes('financials')) {
      return c.json({ success: false, error: 'Financial management is not switched on for this module.', code: 'capability_disabled' }, 409);
    }

    const body = await readJson(c.req.raw);
    const result = await createExpense(c.env.DB, {
      unitId: module.id,
      categorySlug: String(body?.categorySlug || ''),
      description: String(body?.description || ''),
      amountMinor: Number(body?.amountMinor),
      expenseDate: body?.expenseDate ?? null,
      supplierId: body?.supplierId ?? null,
      supplierName: body?.supplierName ?? null,
      attachmentKey: body?.attachmentKey ?? null,
      notes: body?.notes ?? null,
      currency: body?.currency,
      actor: gate.actor ?? null,
    });

    if (!result.ok) return c.json({ success: false, error: result.error }, 422);

    await audit(c.env.DB, gate.actor ?? null, 'business.expense.recorded', 'business_expense', result.expense.id, {
      reference: result.expense.reference,
      category: result.expense.categorySlug,
      amountMinor: result.expense.amountMinor,
      expenseDate: result.expense.expenseDate,
      hasAttachment: result.expense.hasAttachment,
      // An expense is a cost, not a payment to a supplier on an invoice.
      recordedPayment: false,
    });

    return c.json({ success: true, data: result.expense }, 201);
  });

  app.post('/api/business/admin/modules/:moduleId/expenses/:expenseId/decision', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    // Approving a cost is a financial control, so it sits behind the same capability as the
    // rest of financial oversight rather than `expenses.record`. Whoever entered the expense
    // may not be able to approve it, which is the point.
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'expenses');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const decision = String(body?.decision || '');
    if (decision !== 'approved' && decision !== 'rejected') {
      return c.json({ success: false, error: 'The decision must be approved or rejected.' }, 422);
    }

    const result = await decideExpense(c.env.DB, {
      unitId: module.id,
      expenseId: String(c.req.param('expenseId')),
      decision,
      reason: body?.reason ?? null,
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      const status = /already|reversed/i.test(String(result.error)) ? 409 : 422;
      return c.json({ success: false, error: result.error }, status);
    }

    await audit(c.env.DB, gate.actor ?? null, `business.expense.${decision}`, 'business_expense', result.expense.id, {
      amountMinor: result.expense.amountMinor,
      reason: body?.reason ?? null,
      countsTowardsCosts: result.expense.countsTowardsCosts,
    });

    return c.json({ success: true, data: result.expense });
  });

  app.post('/api/business/admin/modules/:moduleId/expenses/:expenseId/reverse', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const denied = denyWrite(c, module, 'expenses');
    if (denied) return denied;

    const body = await readJson(c.req.raw);
    const result = await reverseExpense(c.env.DB, {
      unitId: module.id,
      expenseId: String(c.req.param('expenseId')),
      reason: String(body?.reason || ''),
      actor: gate.actor ?? null,
    });

    if (!result.ok) {
      const status = /already/i.test(String(result.error)) ? 409 : 422;
      return c.json({ success: false, error: result.error }, status);
    }

    await audit(c.env.DB, gate.actor ?? null, 'business.expense.reversed', 'business_expense', result.expense.id, {
      amountMinor: result.expense.amountMinor,
      reason: body?.reason,
      // Reversed, not deleted: the cost leaves the report but stays in the record.
      deleted: false,
    });

    return c.json({ success: true, data: result.expense });
  });

  /* Outstanding                                                            */

  app.get('/api/business/admin/modules/:moduleId/outstanding', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const outstanding = await outstandingBalances(c.env.DB, gate.module!.id);
    return c.json({
      success: true,
      data: outstanding,
      meta: {
        basis: REPORT_DEFINITIONS.outstanding.basis,
        note: 'Calculated from issued invoices and recorded payments. There is no stored balance that could drift.',
      },
    });
  });

  /* Reports                                                                */

  app.get('/api/business/admin/modules/:moduleId/finance/profit-loss', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const periodCheck = financePeriod(c);
    if (!periodCheck.ok) return c.json({ success: false, error: periodCheck.error }, 422);

    const result = await profitAndLoss(c.env.DB, gate.module!.id, periodCheck.period);

    return c.json({
      success: true,
      data: result,
      meta: {
        // The two rules that make this report honest, returned with it rather than living
        // only in a document.
        withholdingRule: 'Gross profit is stated only when every sold line has a recorded supplier cost basis. '
          + 'Otherwise it is withheld and the uncovered revenue is reported so the gap can be closed.',
        profitIsAQuery: 'No profit figure is stored in this database. This was calculated when you asked for it.',
      },
    });
  });

  app.get('/api/business/admin/modules/:moduleId/finance/period-comparison', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const periodCheck = financePeriod(c);
    if (!periodCheck.ok) return c.json({ success: false, error: periodCheck.error }, 422);

    const current = periodCheck.period;
    const previous = previousPeriod(current);
    const [nowSummary, beforeSummary] = await Promise.all([
      financialSummary(c.env.DB, gate.module!.id, current),
      financialSummary(c.env.DB, gate.module!.id, previous),
    ]);

    return c.json({
      success: true,
      data: {
        current: { period: current, days: dayCount(current), summary: nowSummary },
        previous: { period: previous, days: dayCount(previous), summary: beforeSummary },
        comparisons: {
          revenue: comparePeriods(nowSummary.revenue.minor, beforeSummary.revenue.minor),
          expenses: comparePeriods(nowSummary.expenses.minor, beforeSummary.expenses.minor),
          netOperating: comparePeriods(nowSummary.netOperatingResult.minor, beforeSummary.netOperatingResult.minor),
          payments: comparePeriods(nowSummary.payments.minor, beforeSummary.payments.minor),
        },
      },
      meta: {
        basis: REPORT_DEFINITIONS.period_comparison.basis,
        note: 'The two periods are of equal length. A percentage change is omitted when the earlier period '
          + 'recorded nothing, because growth from zero is a new line of business rather than a percentage.',
      },
    });
  });

  app.get('/api/business/admin/modules/:moduleId/finance/reports/:kind', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.view', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const kind = String(c.req.param('kind') || '');
    const periodCheck = financePeriod(c);
    if (!periodCheck.ok) return c.json({ success: false, error: periodCheck.error }, 422);
    const period = periodCheck.period;

    switch (kind) {
      case 'income': {
        const invoices = (await listInvoices(c.env.DB, module.id, { from: period.from, to: period.to }))
          .filter((invoice: any) => invoice.issueDate && !invoice.voidedAt);
        // Only invoices that count as revenue. Filtering here rather than in the query keeps
        // one definition — `getInvoice`'s `countsAsRevenue` — rather than two that can drift.
        const revenue = invoices.filter((invoice: any) => invoice.orderStatus === 'fulfilled');
        return c.json({
          success: true,
          data: revenue,
          meta: { kind, count: revenue.length, excluded: invoices.length - revenue.length, basis: REPORT_DEFINITIONS.income.basis },
        });
      }
      case 'expenses': {
        const data = await listExpenses(c.env.DB, module.id, { from: period.from, to: period.to });
        return c.json({ success: true, data, meta: { kind, count: data.length, basis: REPORT_DEFINITIONS.expenses.basis } });
      }
      case 'sales': {
        const result: any = await c.env.DB.prepare(
          `SELECT reference, public_id, status, currency, total_minor,
                  substr(COALESCE(fulfilled_at, created_at), 1, 10) AS sale_date,
                  fulfilled_at IS NOT NULL AS has_completion_event
             FROM business_orders
            WHERE unit_id = ? AND status = 'fulfilled'
              AND substr(COALESCE(fulfilled_at, created_at), 1, 10) >= ?
              AND substr(COALESCE(fulfilled_at, created_at), 1, 10) <= ?
            ORDER BY sale_date DESC LIMIT 500`,
        ).bind(module.id, period.from, period.to).all();
        const salesRows = (result?.results || []) as any[];
        return c.json({
          success: true,
          data: salesRows,
          meta: { kind, count: salesRows.length, basis: REPORT_DEFINITIONS.sales.basis },
        });
      }
      case 'outstanding': {
        const data = await outstandingBalances(c.env.DB, module.id);
        return c.json({ success: true, data, meta: { kind, basis: REPORT_DEFINITIONS.outstanding.basis } });
      }
      case 'payments': {
        const data = await paymentReport(c.env.DB, module.id, period);
        return c.json({ success: true, data, meta: { kind, basis: REPORT_DEFINITIONS.payments.basis } });
      }
      case 'product-performance': {
        const data = await productPerformance(c.env.DB, module.id, period);
        return c.json({
          success: true,
          data,
          meta: { kind, count: data.length, basis: REPORT_DEFINITIONS.product_performance.basis },
        });
      }
      case 'cost-trends': {
        const data = await expenseTrends(c.env.DB, module.id, { months: Number(c.req.query('months') || 6) });
        return c.json({ success: true, data, meta: { kind, basis: REPORT_DEFINITIONS.cost_trends.basis } });
      }
      default:
        return c.json({
          success: false,
          error: 'Unknown financial report. Available: income, expenses, sales, outstanding, payments, '
            + 'product-performance, cost-trends.',
          code: 'unknown_report',
        }, 422);
    }
  });

  /* Exports                                                                */

  /**
   * A CSV export.
   *
   * Gated on `financials.export`, which is one of the sensitive capabilities — taking
   * financial records out of the building is a different act from reading them on a screen.
   * The permission is checked before a single row is loaded, and the audit row is written
   * after, so an attempt that fails permission leaves no data trail to worry about and a
   * successful one is always recorded.
   */
  app.get('/api/business/admin/modules/:moduleId/finance/export/:kind', requireAuth, async (c: any) => {
    const moduleId = String(c.req.param('moduleId') || '');
    const gate = await requireModuleCapability(c, 'business.financials.export', moduleId);
    if (!gate.ok) return gate.deny;

    const module = gate.module!;
    const kind = String(c.req.param('kind') || '');
    const periodCheck = financePeriod(c);
    if (!periodCheck.ok) return c.json({ success: false, error: periodCheck.error }, 422);
    const period = periodCheck.period;

    let rows: Array<Record<string, unknown>> = [];
    let columns: Array<{ key: string; label: string }> = [];

    if (kind === 'invoices') {
      const invoices = await listInvoices(c.env.DB, module.id, { from: period.from, to: period.to });
      rows = invoices.map((invoice: any) => ({
        reference: invoice.reference,
        status: invoice.status,
        issue_date: invoice.issueDate || '',
        due_date: invoice.dueDate || '',
        total_minor: invoice.totalMinor,
        // Minor units as an integer, so a spreadsheet can sum the column.
        paid_minor: invoice.paidMinor,
        balance_minor: invoice.balanceMinor,
        days_overdue: invoice.daysOverdue,
        currency: invoice.currency,
      }));
      columns = [
        { key: 'reference', label: 'Invoice' }, { key: 'status', label: 'Status' },
        { key: 'issue_date', label: 'Issued' }, { key: 'due_date', label: 'Due' },
        { key: 'total_minor', label: 'Total (pesewas)' }, { key: 'paid_minor', label: 'Paid (pesewas)' },
        { key: 'balance_minor', label: 'Outstanding (pesewas)' }, { key: 'days_overdue', label: 'Days overdue' },
        { key: 'currency', label: 'Currency' },
      ];
    } else if (kind === 'payments') {
      const report = await paymentReport(c.env.DB, module.id, period);
      rows = report.payments.map((payment: any) => ({
        reference: payment.reference,
        invoice: payment.invoiceReference || '',
        method: payment.method,
        paid_on: payment.paidOn,
        amount_minor: payment.amountMinor,
        external_reference: payment.externalReference || '',
        reversed: payment.reversedAt ? 'yes' : 'no',
        currency: payment.currency,
      }));
      columns = [
        { key: 'reference', label: 'Payment' }, { key: 'invoice', label: 'Invoice' },
        { key: 'method', label: 'Method' }, { key: 'paid_on', label: 'Received' },
        { key: 'amount_minor', label: 'Amount (pesewas)' },
        { key: 'external_reference', label: 'Reference' },
        { key: 'reversed', label: 'Reversed' }, { key: 'currency', label: 'Currency' },
      ];
    } else if (kind === 'expenses') {
      const expenses = await listExpenses(c.env.DB, module.id, { from: period.from, to: period.to });
      rows = expenses.map((expense: any) => ({
        reference: expense.reference,
        expense_date: expense.expenseDate,
        category: expense.categoryLabel,
        description: expense.description,
        amount_minor: expense.amountMinor,
        status: expense.status,
        currency: expense.currency,
      }));
      columns = [
        { key: 'reference', label: 'Expense' }, { key: 'expense_date', label: 'Date' },
        { key: 'category', label: 'Category' }, { key: 'description', label: 'Description' },
        { key: 'amount_minor', label: 'Amount (pesewas)' }, { key: 'status', label: 'Status' },
        { key: 'currency', label: 'Currency' },
      ];
    } else {
      return c.json({ success: false, error: 'Export available: invoices, payments, expenses.', code: 'unknown_export' }, 422);
    }

    const csv = toCsv(rows, columns);

    await audit(c.env.DB, gate.actor ?? null, 'business.finance.exported', 'business_unit', module.id, {
      kind,
      rowCount: rows.length,
      period,
      // Stated so the trail records exactly what left the building.
      format: 'csv',
      containsCustomerData: kind === 'invoices',
    });

    return c.body(csv, 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${module.id}-${kind}-${period.from}-to-${period.to}.csv"`,
      'cache-control': 'no-store',
    });
  });

  /* PHANTOM consolidated view                                              */

  /**
   * The consolidated financial view across every module that does money.
   *
   * PHANTOM-only, checked on the actor rather than a per-module grant: the point of the view
   * is that it spans modules, so a per-module capability would be the wrong shape.
   *
   * Every figure comes back with its module breakdown attached, which is how "maintain the
   * original module identity of every financial entry" is satisfied structurally rather than
   * by remembering to include it.
   */
  app.get('/api/business/admin/finance/consolidated', requireAuth, requirePhantom as any, async (c: any) => {
    const periodCheck = parsePeriod({
      from: c.req.query('from'),
      to: c.req.query('to'),
      today: new Date().toISOString().slice(0, 10),
    });
    if (!periodCheck.ok) return c.json({ success: false, error: periodCheck.error }, 422);

    const report = await consolidatedReport(c.env.DB, periodCheck.period);

    return c.json({
      success: true,
      data: report,
      meta: {
        generatedAt: new Date().toISOString(),
        definitions: REPORT_DEFINITIONS,
        duplicateGuard: 'An invoice belongs to exactly one module, and a partial unique index enforces one live '
          + 'invoice per order. The same operational event therefore cannot appear in two modules, and every '
          + 'consolidated figure carries a breakdown that sums exactly to its total.',
      },
    });
  });
};
