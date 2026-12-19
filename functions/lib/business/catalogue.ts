/**
 * CodeRx Business Solutions — the catalogue data layer.
 *
 * Two responsibilities, and the second is a security boundary rather than a
 * convenience:
 *
 *   1. **Loading the published catalogue.** Seeding is idempotent
 *      (`INSERT OR IGNORE` on a stable id), so it is safe on every cold start,
 *      and it never overwrites an administrator's edit.
 *
 *   2. **Serialising for the public.** `toPublicProduct` is the *only* shape a
 *      guest ever receives. It decides price visibility server-side:
 *
 *        a price is public  ⟺  price_minor IS NOT NULL AND price_confirmed_at IS NOT NULL
 *
 *      When that is false the field **does not exist** on the response — not
 *      null, not 0, not a string "on request", and above all not a value the
 *      client is trusted to hide. A client-side CSS hide would leave the number
 *      in the JSON, which is precisely what the brief forbids.
 *
 * Every internal column the catalogue holds (cost, created_by, price_confirmed_by,
 * retired_at) is absent from the public shape by construction: the shape is built
 * field by field from an allow-list, so adding an internal column later cannot
 * leak by accident.
 */

import type { Env } from '../../env';
import {
  BUSINESS_SCHEMA, BUSINESS_UNIT_ID, PUBLIC_PRODUCT_COLUMNS,
  BUSINESS_COLUMN_UPGRADES, BUSINESS_LIFECYCLE_BACKFILL,
} from './schema';
import { seedSystemRoles } from './grants';
import { SEED_CATEGORIES, SEED_PRODUCTS, SEED_COMPATIBILITY_RULES, SEED_MODULE } from './seed';

export interface ProductRow {
  public_id: string;
  unit_id: string;
  category_id: string;
  slug: string;
  sku: string | null;
  name: string;
  tagline: string | null;
  summary: string | null;
  description: string | null;
  outcomes_json: string | null;
  audience_json: string | null;
  status: string;
  media_kind: string | null;
  primary_media_id: string | null;
  sort_order: number;
  specs_json: string | null;
  features_json: string | null;
  warranty_text: string | null;
  lead_time_text: string | null;
  source_reference: string | null;
  price_minor: number | null;
  currency: string | null;
  price_confirmed_at: string | null;
  published_at: string | null;
  updated_at: string | null;
}

/** What a guest may see of a product. Note what is absent: no cost, no internal ids. */
export interface PublicProduct {
  publicId: string;
  categoryId: string;
  slug: string;
  sku: string | null;
  name: string;
  tagline: string | null;
  summary: string | null;
  description: string | null;
  outcomes: string[];
  audience: string[];
  mediaKind: string;
  primaryMediaId: string | null;
  /** Derived in SQL: the live photograph that represents this product. */
  stand_media_id?: string | null;
  specs: Record<string, string>;
  features: string[];
  /** Present **only** when a confirmed price exists. Otherwise the key is absent. */
  price?: { minor: number; currency: string; formatted: string };
  warranty: string | null;
  leadTime: string | null;
  sourceReference: string | null;
  status: 'published';
  updatedAt: string | null;
}

/** Parse a JSON column that must be a string array, tolerating an old shape. */
const parseList = (value: string | null): string[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

/** Parse a JSON column that must be a flat string→string map. */
const parseSpecs = (value: string | null): Record<string, string> => {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof entry === 'string' && entry.trim()) out[key] = entry;
    }
    return out;
  } catch {
    return {};
  }
};

/**
 * Format minor units as Ghana cedis.
 *
 * Lives here as well as in `src/data/business.ts` because the server must never
 * depend on the client to render money it sent. Two decimals, because the minor
 * unit is the pesewa; a thousands separator, because a quotation total is read
 * by a person.
 */
export const formatGhs = (minorUnits: number, currency: string = 'GHS'): string => {
  const whole = Math.trunc(minorUnits / 100);
  const minor = Math.abs(minorUnits % 100);
  const wholeText = whole.toLocaleString('en-GH');
  return `${currency} ${wholeText}.${String(minor).padStart(2, '0')}`;
};

/**
 * Is this price cleared for public display?
 *
 * Both halves are required. A number without a confirmation timestamp is an
 * administrator's working figure, not a price, and the brief forbids exposing an
 * unconfirmed price in any form — including one hidden only by CSS.
 */
export const isPriceConfirmed = (row: Pick<ProductRow, 'price_minor' | 'price_confirmed_at'>): boolean =>
  typeof row.price_minor === 'number'
  && Number.isFinite(row.price_minor)
  && row.price_minor >= 0
  && typeof row.price_confirmed_at === 'string'
  && row.price_confirmed_at.trim().length > 0;

/**
 * The one serialiser a public route may use.
 *
 * Written as field-by-field assignment rather than a spread, so a column added
 * to the table in future is invisible here until someone deliberately adds it.
 */
export const toPublicProduct = (row: ProductRow): PublicProduct => {
  const product: PublicProduct = {
    publicId: row.public_id,
    categoryId: row.category_id,
    slug: row.slug,
    sku: row.sku,
    name: row.name,
    tagline: row.tagline,
    summary: row.summary,
    description: row.description,
    outcomes: parseList(row.outcomes_json),
    audience: parseList(row.audience_json),
    mediaKind: row.media_kind || 'gallery',
    // Falls back to the media table: `primary_media_id` is legacy and empty on
    // every row, which is why no card ever had a photograph to draw.
    primaryMediaId: row.stand_media_id || row.primary_media_id,
    specs: parseSpecs(row.specs_json),
    features: parseList(row.features_json),
    warranty: row.warranty_text,
    leadTime: row.lead_time_text,
    sourceReference: row.source_reference,
    status: 'published',
    updatedAt: row.updated_at,
  };

  // The price key is *added*, never nulled. `'price' in product` is therefore a
  // reliable test client-side, and an absent key cannot be rendered by accident.
  if (isPriceConfirmed(row)) {
    const currency = row.currency || 'GHS';
    product.price = {
      minor: row.price_minor as number,
      currency,
      formatted: formatGhs(row.price_minor as number, currency),
    };
  }

  return product;
};

/** The column list a public read selects — named, so `*` can never widen it. */
const selectColumns = PUBLIC_PRODUCT_COLUMNS.join(', ');

/**
 * The photograph that stands for a product.
 *
 * A card, a search result and the 3D room all need one picture to represent a
 * product, and every one of them used to fall back to a drawn "image pending"
 * plate without ever asking whether a photograph existed. `primary_media_id` on
 * the product row is never populated, so the answer has to come from the media
 * itself: the one marked `is_primary`, else the earliest live one.
 *
 * Gated on the same definition of live as every other reader, so a product with
 * only private photographs correctly resolves to NULL and shows no picture.
 */
const STAND_MEDIA_SQL = `(
  SELECT m2.id FROM business_media_assets m2
   WHERE m2.owner_type = 'product'
     AND m2.owner_id = business_products.public_id
     AND m2.is_public = 1 AND m2.status = 'published'
   ORDER BY m2.is_primary DESC, m2.sort_order ASC, m2.created_at ASC
   LIMIT 1
)`;

let schemaApplied: WeakSet<object> | null = null;
let schemaApplying: WeakMap<object, Promise<boolean>> | null = null;

/**
 * Create the catalogue tables and seed them, once per isolate.
 *
 * `INSERT OR IGNORE` keyed on the stable `public_id` means:
 *   · first run inserts the seed
 *   · later runs insert nothing
 *   · an administrator's edit is never overwritten by a redeploy
 *
 * A failure is logged and swallowed: the catalogue routes then answer honestly
 * ("no products yet") rather than the whole API answering 500. That is the same
 * posture `ensureSchema` takes elsewhere in this codebase.
 */
const initializeBusinessCatalogue = async (env: Env): Promise<boolean> => {
  const db = env?.DB;
  if (!db) return false;

  schemaApplied = schemaApplied || new WeakSet<object>();
  if (schemaApplied.has(db as unknown as object)) return true;

  try {
    // DDL first: one statement at a time, so a single unsupported syntax does
    // not hide the rest.
    const statements = BUSINESS_SCHEMA
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean);
    for (const statement of statements) {
      try { await db.prepare(statement).run(); } catch (error: any) {
        console.error('[code-rx] business schema statement skipped:', error?.message || error);
      }
    }

    // Upgrades to tables that already existed. A database created before Phase 8 has a
    // `business_units` with no `lifecycle` column, and `CREATE TABLE IF NOT EXISTS` will
    // not add one. Each ALTER is attempted and a "duplicate column name" is expected on
    // every run after the first, so the failure is not logged — logging it would fill
    // the console with a line per column per boot and hide a real one.
    for (const upgrade of BUSINESS_COLUMN_UPGRADES) {
      try { await db.prepare(upgrade).run(); } catch { /* already present */ }
    }
    try { await db.prepare(BUSINESS_LIFECYCLE_BACKFILL).run(); } catch (error: any) {
      console.error('[code-rx] business lifecycle backfill skipped:', error?.message || error);
    }

    // The unit — Phase 8 names it as the first business module.
    //
    // `INSERT OR IGNORE` keeps an existing unit untouched, and the follow-up UPDATE only
    // fills columns that are still empty. An administrator who renamed the module or
    // changed its capabilities must not have that edit reverted by the next deploy, which
    // is the same rule Phase 4 established for the catalogue itself.
    // `status` and `lifecycle` must agree, because Phase 4-7 queries read `status` and
    // Phase 8 reads `lifecycle`. Inserting 'published' beside 'draft' would leave the two
    // disagreeing from the first boot, and the public catalogue would read as available
    // while the module gate said otherwise.
    await db.prepare(
      `INSERT OR IGNORE INTO business_units
         (id, slug, name, intro, description, status, lifecycle, branding_json,
          capabilities_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      BUSINESS_UNIT_ID,
      SEED_MODULE.slug,
      SEED_MODULE.name,
      SEED_MODULE.description,
      SEED_MODULE.description,
      SEED_MODULE.lifecycle === 'active' ? 'published' : 'hidden',
      SEED_MODULE.lifecycle,
      JSON.stringify(SEED_MODULE.branding),
      JSON.stringify(SEED_MODULE.capabilities),
    ).run();

    // Backfill for a unit created before Phase 8: give it the module's name and switches
    // only where nothing has been chosen. `lifecycle` is left to the backfill statement,
    // which derives it from the legacy `status` so a paused unit is not silently activated.
    await db.prepare(
      `UPDATE business_units
          SET slug = CASE WHEN slug = '' OR slug IS NULL THEN ? ELSE slug END,
              name = CASE WHEN name = '' OR name IS NULL THEN ? ELSE name END,
              description = COALESCE(description, ?),
              branding_json = COALESCE(branding_json, ?),
              capabilities_json = COALESCE(capabilities_json, ?),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
    ).bind(
      SEED_MODULE.slug, SEED_MODULE.name, SEED_MODULE.description,
      JSON.stringify(SEED_MODULE.branding), JSON.stringify(SEED_MODULE.capabilities),
      BUSINESS_UNIT_ID,
    ).run();

    // Categories.
    for (const category of SEED_CATEGORIES) {
      await db.prepare(
        `INSERT OR IGNORE INTO business_categories
         (id, unit_id, slug, name, intro, content_class, covers_json, audience_json,
          considerations_json, sort_order, status)
         VALUES (?, ?, ?, ?, ?, 'verified_coderx', ?, ?, ?, ?, 'published')`,
      ).bind(
        category.id,
        BUSINESS_UNIT_ID,
        category.slug,
        category.name,
        category.intro,
        JSON.stringify(category.covers),
        JSON.stringify(category.audience),
        JSON.stringify(category.considerations),
        category.sortOrder,
      ).run();
    }

    // Products. Note the columns that are deliberately *not* supplied: every
    // price column stays NULL, so nothing is publishable as a price.
    for (const product of SEED_PRODUCTS) {
      const id = `bus-${product.publicId}`;
      await db.prepare(
        `INSERT OR IGNORE INTO business_products
         (id, public_id, unit_id, category_id, slug, name, tagline, summary, description,
          outcomes_json, audience_json, status, media_kind, sort_order, spec_origin,
          specs_json, features_json, warranty_text, lead_time_text, source_reference,
          currency, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'gallery', ?, 'admin_authored',
                 ?, ?, ?, ?, ?, 'GHS', CURRENT_TIMESTAMP)`,
      ).bind(
        id,
        product.publicId,
        BUSINESS_UNIT_ID,
        product.categoryId,
        product.slug,
        product.name,
        product.tagline,
        product.summary,
        product.description,
        JSON.stringify(product.outcomes),
        JSON.stringify(product.audience),
        product.sortOrder,
        // An empty object, not a fabricated spec table. `specs_json` is only
        // ever populated by an administrator writing a sourced specification.
        JSON.stringify(product.specs),
        JSON.stringify(product.features),
        product.warrantyText,
        product.leadTimeText,
        product.sourceReference,
      ).run();
    }

    // Compatibility rules. `public_id` → the real row id, which the seeds refer
    // to by public id so the file stays readable.
    for (const rule of SEED_COMPATIBILITY_RULES) {
      await db.prepare(
        `INSERT OR IGNORE INTO business_compatibility_rules
         (id, public_id, unit_id, subject_type, subject_id, target_type, target_id,
          state, caveat_text, basis, source_reference, reviewed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      ).bind(
        `rule-${rule.publicId}`,
        rule.publicId,
        BUSINESS_UNIT_ID,
        rule.subjectType,
        rule.subjectPublicId,
        rule.targetType,
        rule.targetPublicId,
        rule.state,
        rule.caveatText,
        rule.basis,
        rule.sourceReference,
      ).run();
    }

    // Roles. Seeded here rather than in the dashboard route so the vocabulary exists
    // on the first cold start that creates the schema — a permission screen that opens
    // before the roles were seeded would offer an empty list and look broken.
    // Idempotent, and it updates an existing system role whose bundle has changed.
    try {
      await seedSystemRoles(db);
    } catch (error: any) {
      console.error('[code-rx] business role seed skipped:', error?.message || error);
    }

    schemaApplied.add(db as unknown as object);
    return true;
  } catch (error: any) {
    console.error('[code-rx] business catalogue seed failed (routes answer honestly):', error?.message || error);
    return false;
  }
};

/**
 * Share the first catalogue bootstrap across concurrent public requests in a
 * cold Worker isolate. The homepage asks for products, categories, photos, and
 * models together; running the full idempotent DDL/seed sequence four times at
 * once made the product list wait behind its own duplicate setup work.
 */
export const ensureBusinessCatalogue = async (env: Env): Promise<boolean> => {
  const db = env?.DB;
  if (!db) return false;
  const key = db as unknown as object;
  schemaApplied = schemaApplied || new WeakSet<object>();
  if (schemaApplied.has(key)) return true;

  schemaApplying = schemaApplying || new WeakMap<object, Promise<boolean>>();
  const active = schemaApplying.get(key);
  if (active) return active;

  const initialization = initializeBusinessCatalogue(env);
  schemaApplying.set(key, initialization);
  try {
    return await initialization;
  } finally {
    if (schemaApplying.get(key) === initialization) schemaApplying.delete(key);
  }
};

/** Published products, optionally narrowed to one category. Public safe by construction. */
export const listPublishedProducts = async (
  env: Env,
  options: { categoryId?: string; limit?: number; offset?: number } = {},
): Promise<ProductRow[]> => {
  const db = env?.DB;
  if (!db) return [];
  const bind: unknown[] = [BUSINESS_UNIT_ID];
  // Phase 8: a product is publicly visible only if its *module* is active. Product
  // status alone was sufficient while there was one unit; with several, pausing a module
  // has to hide its whole catalogue, and this join is what does it. Written as a
  // subquery rather than a join so the shape of the row does not change.
  let where = `unit_id = ? AND status = 'published'
    AND EXISTS (SELECT 1 FROM business_units u WHERE u.id = business_products.unit_id AND u.lifecycle = 'active')`;
  if (options.categoryId) {
    where += ' AND category_id = ?';
    bind.push(options.categoryId);
  }
  const limit = Math.min(Math.max(Number(options.limit) || 200, 1), 200);
  const offset = Math.max(Number(options.offset) || 0, 0);
  try {
    const result = await db.prepare(
      `SELECT ${selectColumns}, ${STAND_MEDIA_SQL} AS stand_media_id
         FROM business_products WHERE ${where}
       ORDER BY sort_order ASC, name ASC LIMIT ? OFFSET ?`,
    ).bind(...bind, limit, offset).all<ProductRow>();
    return result.results || [];
  } catch (error: any) {
    console.error('[code-rx] business product list failed:', error?.message || error);
    return [];
  }
};

/** One published product by its opaque public id. Unpublished is a 404, never a draft. */
export const getPublishedProduct = async (env: Env, publicId: string): Promise<ProductRow | null> => {
  const db = env?.DB;
  if (!db) return null;
  try {
    const row = await db.prepare(
      `SELECT ${selectColumns}, ${STAND_MEDIA_SQL} AS stand_media_id
         FROM business_products
       WHERE unit_id = ? AND public_id = ? AND status = 'published'
         AND EXISTS (SELECT 1 FROM business_units u WHERE u.id = business_products.unit_id AND u.lifecycle = 'active')
       LIMIT 1`,
    ).bind(BUSINESS_UNIT_ID, publicId).first<ProductRow>();
    return row || null;
  } catch (error: any) {
    console.error('[code-rx] business product read failed:', error?.message || error);
    return null;
  }
};

export interface CategoryRow {
  id: string;
  slug: string;
  name: string;
  intro: string | null;
  covers_json: string | null;
  audience_json: string | null;
  considerations_json: string | null;
  sort_order: number;
}

export const listPublishedCategories = async (env: Env): Promise<CategoryRow[]> => {
  const db = env?.DB;
  if (!db) return [];
  try {
    const result = await db.prepare(
      `SELECT id, slug, name, intro, covers_json, audience_json, considerations_json, sort_order
       FROM business_categories WHERE unit_id = ? AND status = 'published'
       ORDER BY sort_order ASC, name ASC`,
    ).bind(BUSINESS_UNIT_ID).all<CategoryRow>();
    return result.results || [];
  } catch (error: any) {
    console.error('[code-rx] business category list failed:', error?.message || error);
    return [];
  }
};

export interface RuleRow {
  id: string;
  public_id: string;
  subject_type: 'product' | 'variant' | 'option';
  subject_id: string;
  target_type: 'product' | 'variant' | 'option';
  target_id: string;
  state: 'confirmed' | 'recommended' | 'needs_verification';
  caveat_text: string | null;
  basis: string;
  expires_at: string | null;
}

export const listCompatibilityRules = async (env: Env): Promise<RuleRow[]> => {
  const db = env?.DB;
  if (!db) return [];
  try {
    const result = await db.prepare(
      `SELECT id, public_id, subject_type, subject_id, target_type, target_id,
              state, caveat_text, basis, expires_at
       FROM business_compatibility_rules WHERE unit_id = ?`,
    ).bind(BUSINESS_UNIT_ID).all<RuleRow>();
    return result.results || [];
  } catch (error: any) {
    console.error('[code-rx] business compatibility list failed:', error?.message || error);
    return [];
  }
};
