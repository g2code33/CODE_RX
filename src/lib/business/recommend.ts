/**
 * CodeRx Business Solutions — recommendations for the Setup Studio.
 *
 * The distinction this file exists to protect
 * -------------------------------------------------
 * "Recommended for a pharmacy" and "confirmed compatible with the till" are two
 * different claims, and confusing them is how a catalogue starts misleading
 * people. This module only ever makes the **first** claim.
 *
 * Grounding, and what is deliberately absent
 * -----------------------------------------
 * A recommendation here comes from exactly three verified sources:
 *
 *   1. **The booklet's segment→category relationships** (`BUSINESS_SEGMENTS`
 *      `categories`), which are already used on the homepage and are verified
 *      against real category ids.
 *   2. **The catalogue's own category membership**, i.e. this product belongs to
 *      a category a business type draws on.
 *   3. **Stated compatibility records** — but only to *label* a pairing, never to
 *      promote a product into the recommendation list.
 *
 * What is NOT a source:
 *   · a package's contents (they are proposed, so they cannot ground a claim)
 *   · matching categories between two products (that is inference, and the
 *     compatibility engine forbids it — see `compatibility.ts`)
 *   · anything invented for a business type
 *
 * `compatibleWith` in the result is therefore always `null` until the caller
 * supplies an actual compatibility answer from the server. There is no code path
 * where "recommended for pharmacies" turns into a tick.
 */
import { BUSINESS_SEGMENTS } from '../../data/business';
import type { PublicProduct } from './api';

export interface RecommendationReason {
  /** Stable key, so the UI can group without parsing prose. */
  kind: 'business_type' | 'category' | 'package' | 'service' | 'compatibility';
  /** Customer-facing sentence. Never states or implies technical compatibility. */
  text: string;
}

export interface Recommendation {
  product: PublicProduct;
  reasons: RecommendationReason[];
  /** Always null here: compatibility is decided by the server, per pair. */
  compatibleWith: null;
}

/**
 * The ten booklet segments, for the Studio's first step.
 *
 * Label and blurb are **derived from `BUSINESS_SEGMENTS`** rather than written
 * again, for the same reason the categories are: a second hand-written copy is a
 * second thing that can drift, and prose invented here could describe a sector in
 * a way the verified data does not support. The blurb is the segment's own `need`
 * — the sentence the division already publishes about that kind of business.
 *
 * `STUDIO_LABELS` only shortens a plural label to something that reads correctly
 * after "What kind of business is this for?" ("Retail shop", not "Retail shops").
 */
const STUDIO_LABELS: Record<string, string> = {
  retail: 'Retail shop',
  pharmacies: 'Pharmacy',
  restaurants: 'Restaurant',
  schools: 'School',
  offices: 'Office',
  hotels: 'Hotel',
  supermarkets: 'Supermarket',
  clinics: 'Clinic',
  startups: 'Startup',
  companies: 'Company',
};

export const STUDIO_BUSINESS_TYPES = BUSINESS_SEGMENTS.map((segment) => ({
  id: segment.id,
  label: STUDIO_LABELS[segment.id] || segment.label,
  /** The published description of what that kind of business needs. */
  blurb: segment.need,
}));

export type BusinessTypeId = string;

export const businessTypeLabel = (id: string | null): string =>
  STUDIO_BUSINESS_TYPES.find((entry) => entry.id === id)?.label ?? '';

/**
 * Where the category relationships come from.
 *
 * They are **read from `BUSINESS_SEGMENTS`**, not restated here. That table is the
 * verified source the homepage and the Businesses page already use, so importing
 * it means a recommendation cannot drift from the relationship the rest of the
 * division shows. An earlier draft of this file duplicated the list, and it had
 * already drifted — retail gained `computers` and start-ups lost it. The Phase 5
 * suite asserts the two agree, but the real fix is not having two.
 *
 * Note the vocabulary: the booklet's `support` is the catalogue's
 * `services` category, because the seed uses `professional-services`.
 */
const CATEGORY_ALIASES: Record<string, string> = {
  support: 'services',
};

export const segmentCategoryIds = (businessType: string | null): string[] => {
  if (!businessType) return [];
  const segment = BUSINESS_SEGMENTS.find((entry) => entry.id === businessType);
  if (!segment) return [];
  return segment.categories.map((category) => CATEGORY_ALIASES[category] || category);
};

/** Kept as a name because callers read better with it; one implementation. */
export const categoriesForType = segmentCategoryIds;

/**
 * Build the recommendation list for a business type.
 *
 * Ordering is deliberate and explainable:
 *   software → POS → computers → printers → networking → services
 * because a setup starts from what runs it, not from what sits on the counter.
 *
 * Packages are listed **separately and last**, and only as proposals: the booklet
 * marks their contents proposed, so presenting them as "recommended contents"
 * would upgrade a proposal into a claim.
 */
const CATEGORY_ORDER = ['software', 'pos', 'computers', 'printers', 'networking', 'services', 'packages'];

export interface RecommendInput {
  products: PublicProduct[];
  businessType: string | null;
  /** Requirements the customer gave, used only to explain, never to infer. */
  requirements?: Record<string, string>;
}

export const recommendForBusinessType = ({
  products,
  businessType,
}: RecommendInput): Recommendation[] => {
  const wanted = categoriesForType(businessType);
  if (!wanted.length) return [];

  const label = businessTypeLabel(businessType);
  const recommendations: Recommendation[] = [];

  for (const product of products) {
    // Packages are handled below, separately: they are proposals, not picks.
    if (product.categoryId === 'packages') continue;
    if (!wanted.includes(product.categoryId)) continue;
    if (product.status !== 'published') continue;

    recommendations.push({
      product,
      reasons: [
        {
          kind: 'business_type',
          text: product.categoryId === 'services'
            ? `A service businesses like this one usually need`
            : `A category a ${label.toLowerCase()} typically draws on`,
        },
      ],
      // Never set here. Only the server's evaluator may answer this.
      compatibleWith: null,
    });
  }

  // Stable, explainable ordering: by category first, then the catalogue's own order.
  recommendations.sort((a, b) => {
    const left = CATEGORY_ORDER.indexOf(a.product.categoryId);
    const right = CATEGORY_ORDER.indexOf(b.product.categoryId);
    if (left !== right) return left - right;
    return a.product.name.localeCompare(b.product.name);
  });

  return recommendations;
};

/** Packages, offered as proposals with their proposed status intact. */
export const proposedPackages = (products: PublicProduct[]): PublicProduct[] =>
  products.filter((product) => product.categoryId === 'packages' && product.status === 'published');

/**
 * Services that go with a chosen product.
 *
 * This is a category relationship — "a POS device is installed and supported" —
 * not a compatibility claim about hardware. The wording says so, and the result
 * carries `compatibleWith: null` like every other recommendation.
 */
export const relatedServices = (products: PublicProduct[], chosenCategoryIds: string[]): Recommendation[] => {
  const services = products.filter((product) => product.categoryId === 'services');
  if (!chosenCategoryIds.length) return [];
  return services.map((product) => ({
    product,
    reasons: [{
      kind: 'service' as const,
      text: 'Supplying a device is the easy part — this is the service that puts it into service',
    }],
    compatibleWith: null as null,
  }));
};

/**
 * Group recommendations for display, keeping the category vocabulary the
 * customer already saw in the catalogue.
 */
export const GROUP_LABELS: Record<string, string> = {
  software: 'Business software',
  pos: 'POS devices',
  computers: 'Computers & hardware',
  printers: 'Printers & printing',
  networking: 'Accessories & networking',
  services: 'Professional services',
  packages: 'Business packages',
};

export const groupRecommendations = (recommendations: Recommendation[]): Array<{ categoryId: string; label: string; items: Recommendation[] }> => {
  const groups = new Map<string, Recommendation[]>();
  for (const recommendation of recommendations) {
    const key = recommendation.product.categoryId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(recommendation);
  }
  return [...groups.entries()]
    .sort((a, b) => CATEGORY_ORDER.indexOf(a[0]) - CATEGORY_ORDER.indexOf(b[0]))
    .map(([categoryId, items]) => ({ categoryId, label: GROUP_LABELS[categoryId] || categoryId, items }));
};

/**
 * The copy that must appear wherever a recommendation is shown.
 *
 * Kept as a constant so it cannot be softened by a component: the sentence that
 * separates "recommended for your business type" from "confirmed compatible" is
 * the whole point of this module.
 */
export const RECOMMENDATION_DISCLAIMER =
  'A recommendation is based on the kind of business you run. It is not a statement that the items work together — compatibility is confirmed separately, and shown as its own state.';
