/**
 * CodeRx Business Solutions — address resolution.
 *
 * Pure functions with no React and no DOM, so the routing contract can be
 * tested directly instead of being inferred from what a page happens to render.
 *
 * Why a path and not a hash
 * -------------------------
 * The Society site routes on the fragment (`#about`). Business Solutions is a
 * *division with its own addresses*, so it is served from the path — `/business`,
 * `/business/solutions` — exactly the way the Client Portal's clean link
 * address `/l/<token>` already is. That precedent matters:
 *
 *   - `functions/[[path]].ts` already SPA-falls-back to `index.html` for any
 *     non-`/api` HTML navigation, so a deep link and a refresh both work with
 *     **no** `_redirects` change and no new backend route.
 *   - The address survives a refresh, a bookmark and a share, which is what a
 *     quotation link will need.
 *
 * Two address families are accepted for compatibility with the rest of the app:
 *   `/business/...`      the canonical form
 *   `/business#/...`     tolerated, so an older or hand-typed fragment still lands
 *
 * Nothing here decides access. It only says which screen an address names.
 */

/** The root of the division. Never a hash, always a path. */
export const BUSINESS_PATH = '/business';

/** The Society site, for the way back. */
export const SOCIETY_PATH = '/';

export type BusinessPageId =
  | 'home'
  | 'discover'
  | 'businesses'
  | 'solutions'
  | 'products'
  | 'setup'
  | 'services'
  | 'quotations'
  | 'about'
  | 'contact'
  /** The 3D showroom. A separate lazily-built artifact; see ADR-001. */
  | 'showroom';

export interface BusinessPageDefinition {
  id: BusinessPageId;
  /** Address segment after `/business`; empty string for the root. */
  segment: string;
  /** Navigation label, when the page has one. */
  label: string;
  /** True when the page is a placeholder in this phase (no feature behind it yet). */
  placeholder: boolean;
}

/**
 * The page table. `label` is the single source for the navigation: the header,
 * the mobile sheet and the footer all read this list, so a name can never drift
 * between them.
 *
 * `placeholder` is honest rather than decorative: those pages exist as a stated
 * plan, and the UI says so plainly instead of pretending a catalogue is coming
 * online. When a real feature lands, flip the flag and the page stops announcing
 * itself as forthcoming.
 */
export const BUSINESS_PAGES: BusinessPageDefinition[] = [
  { id: 'home', segment: '', label: 'Home', placeholder: false },
  { id: 'discover', segment: 'discover', label: 'Discover', placeholder: false },
  { id: 'businesses', segment: 'businesses', label: 'Businesses', placeholder: false },
  { id: 'solutions', segment: 'solutions', label: 'Solutions', placeholder: false },
  { id: 'products', segment: 'products', label: 'Products', placeholder: false },
  { id: 'setup', segment: 'setup', label: 'Build Your Setup', placeholder: false },
  { id: 'services', segment: 'services', label: 'Services', placeholder: false },
  { id: 'quotations', segment: 'quotations', label: 'My Price Enquiries', placeholder: false },
  { id: 'about', segment: 'about', label: 'About', placeholder: false },
  { id: 'contact', segment: 'contact', label: 'Contact', placeholder: false },
  // Listed last because it is a *feature of the catalogue*, not a seventh
  // division page: it appears in the nav where a customer would look for the
  // products, and it is absent from the main site's primary nav by design.
  { id: 'showroom', segment: 'showroom', label: '3D Showroom', placeholder: false },
];

export const businessPage = (id: BusinessPageId): BusinessPageDefinition =>
  BUSINESS_PAGES.find((page) => page.id === id) || BUSINESS_PAGES[0];

/** The address of a page, always absolute from the site root. */
export const businessPath = (id: BusinessPageId = 'home'): string => {
  const page = businessPage(id);
  return page.segment ? `${BUSINESS_PATH}/${page.segment}` : BUSINESS_PATH;
};

export interface BusinessLocation {
  /** The page the address names. */
  page: BusinessPageId;
  /** Set when the address named a page that does not exist (`/business/nope`). */
  unknown: boolean;
  /** Remaining segments, for the future `/business/products/:slug`. */
  rest: string[];
}

const decode = (value: string): string => {
  try { return decodeURIComponent(value); } catch { return value; }
};

const segmentsOf = (value: string): string[] =>
  value.split('/').map((part) => part.trim()).filter(Boolean);

/**
 * Resolve an address to a page.
 *
 * `pathname` is required; `hash` is optional and only consulted for the
 * `/business#/solutions` compatibility form. Trailing slashes, repeated
 * slashes, mixed case and percent-encoding are all normalised, because a
 * procurement officer pasting a link from an email will produce all of them.
 */
export const resolveBusinessLocation = (pathname: string, hash?: string | null): BusinessLocation => {
  const path = segmentsOf(String(pathname || ''));
  // Not a business address at all. (Callers guard on this first.)
  const rootless = path[0] === 'business' ? path.slice(1) : [];

  // `/business#/solutions` — the fragment form, tolerated.
  const hashSegments = segmentsOf(String(hash || '').replace(/^#\/?/, ''));
  const rest = rootless.length ? rootless : hashSegments;

  if (!rest.length) return { page: 'home', unknown: false, rest: [] };

  const wanted = decode(rest[0]).toLowerCase();
  const page = BUSINESS_PAGES.find((entry) => entry.segment && entry.segment === wanted);
  if (!page) return { page: 'home', unknown: true, rest };
  return { page: page.id, unknown: false, rest: rest.slice(1) };
};

/**
 * The request and tracking fragments are anchors owned by the Business
 * quotations page, not Society-wide destinations. The host app uses this
 * predicate only while deciding whether an authenticated admin should stay on
 * the public page; the BusinessShell itself still resolves the pathname.
 */
export const isBusinessQuotationAnchor = (pathname: string, hash: string): boolean => {
  if (!isBusinessAddress(pathname)) return false;
  const location = resolveBusinessLocation(pathname);
  const anchor = String(hash || '').replace(/^#\/?/, '').trim().toLowerCase();
  return !location.unknown
    && location.page === 'quotations'
    && location.rest.length === 0
    && (anchor === 'request' || anchor === 'track');
};

/** True when the address belongs to the Business Solutions division. */
export const isBusinessAddress = (pathname: string): boolean => {
  const path = segmentsOf(String(pathname || ''));
  return path[0] === 'business';
};

/**
 * The one address that returns to the Society website.
 *
 * It is the site root with no fragment, which is the same destination the
 * Client Portal and the founder pages already send people to. Going "home"
 * must never depend on a fragment being understood by the division's router.
 */
export const societyPath = (): string => SOCIETY_PATH;

/**
 * Whether a stored `returnTo` would create a loop.
 *
 * "Back to CodeRx Society" always points at `/`. If a future screen wants to
 * remember where the visitor came from, it must refuse to remember itself —
 * otherwise the back control bounces between two business addresses and the
 * visitor cannot leave.
 */
export const isSafeReturnAddress = (candidate: string | null | undefined): boolean => {
  const value = String(candidate || '').trim();
  if (!value || !value.startsWith('/')) return false;
  if (value.startsWith('//')) return false;
  return !isBusinessAddress(value);
};
