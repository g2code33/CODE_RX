/**
 * CodeRx Business Solutions — the catalogue.
 *
 * One screen with two jobs:
 *
 *   1. **Category landing** (`/business/products`) — each of the six categories
 *      with what it covers, who needs it, and what to consider. This is the
 *      "expanded category experience" the brief asks for: discovery and
 *      education, not a wall of cards.
 *   2. **Browsing** — search, category filter, type filter and sort, over the
 *      real records.
 *
 * The filter rule from the brief, taken literally: **do not expose a filter that
 * does not correspond to real data.** Price and "has specifications" are the two
 * tempting ones, and both would be permanently empty today (no confirmed prices,
 * no verified specs). So they are not rendered — and the page says why in one
 * line rather than leaving the reader to wonder where they went.
 *
 * Everything here degrades honestly:
 *   · API unreachable  → "we could not load the catalogue", never "0 products"
 *   · genuinely empty  → a stated empty state naming the category
 *   · no price         → "Request price", never a number
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Boxes,
  Check,
  ChevronRight,
  Grid2X2,
  Info,
  Loader2,
  Monitor,
  Network,
  Printer,
  RotateCcw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Wrench,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { businessApi, type PublicCategory, type PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import { AddToSelectionButton } from './BusinessSelectionPanel';
import {
  BizCard,
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
  BizSectionHeading,
} from './BizPrimitives';

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  software: Boxes,
  pos: ShoppingBag,
  computers: Monitor,
  printers: Printer,
  networking: Network,
  packages: Boxes,
  services: Wrench,
};

/** The product's id prefix → a human "type", for the type filter. */
const TYPE_LABELS: Record<string, string> = {
  pos_device: 'POS device',
  computer: 'Computer',
  printer: 'Printer',
  consumable: 'Consumable',
  network: 'Networking',
  accessory: 'Accessory',
  software: 'Software',
  service: 'Service',
};

/**
 * A product's type is derived from its category and name, because the catalogue
 * row does not carry a `kind` column in the public shape. Until the admin
 * interface exists to set one, inference from the category is the only honest
 * source — and it is used for *labelling a filter*, never for a compatibility
 * claim, where it would be exactly the category inference the brief forbids.
 */
const typeOf = (product: PublicProduct): string => {
  if (product.categoryId === 'software' || product.categoryId === 'packages') return 'software';
  if (product.categoryId === 'services') return 'service';
  if (product.categoryId === 'pos') return 'pos_device';
  if (product.categoryId === 'computers') return 'computer';
  if (product.categoryId === 'printers') return 'consumable';
  return 'accessory';
};

const SORTS = [
  { id: 'recommended', label: 'Recommended order' },
  { id: 'name-asc', label: 'Name A–Z' },
  { id: 'name-desc', label: 'Name Z–A' },
] as const;
type SortId = typeof SORTS[number]['id'];

const Skeleton = ({ lines = 3 }: { lines?: number }) => (
  <div className="biz-skeleton" aria-hidden="true">
    {Array.from({ length: lines }).map((_, index) => (
      <span key={index} className="biz-skeleton-line" style={{ width: `${90 - index * 12}%` }} />
    ))}
  </div>
);

export const BusinessCatalogue = () => {
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string>('all');
  const [type, setType] = useState<string>('all');
  const [sort, setSort] = useState<SortId>('recommended');
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [statusResult, categoryResult, productResult] = await Promise.all([
        businessApi.status(),
        businessApi.categories(),
        businessApi.products(),
      ]);
      if (cancelled) return;
      if (!productResult.ok) {
        setError(productResult.error);
        setLoading(false);
        return;
      }
      // `statusResult` is still consulted: a catalogue that reports
      // `available: false` while returning rows would be a server bug, and the
      // empty state below covers the case that matters to a reader.
      if (statusResult.ok && statusResult.data.products === 0) setProducts([]);
      if (categoryResult.ok) setCategories(categoryResult.data);
      setProducts(productResult.data);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  /** Which types actually exist in the data. Only these become filter chips. */
  const availableTypes = useMemo(() => {
    const present = new Set(products.map(typeOf));
    return Array.from(present).filter(Boolean);
  }, [products]);

  const categoryName = (id: string): string =>
    categories.find((category) => category.id === id)?.name
    ?? id.charAt(0).toUpperCase() + id.slice(1);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let list = products.filter((product) => {
      if (categoryId !== 'all' && product.categoryId !== categoryId) return false;
      if (type !== 'all' && typeOf(product) !== type) return false;
      if (!needle) return true;
      // Search covers what a person would type: the name, the summary, the
      // category, and the tagline. Not the specs — there are none to search.
      const haystack = [product.name, product.summary, product.tagline, categoryName(product.categoryId), product.description]
        .filter(Boolean).join(' ').toLowerCase();
      return needle.split(/\s+/).every((word) => haystack.includes(word));
    });
    if (sort === 'name-asc') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'name-desc') list = [...list].sort((a, b) => b.name.localeCompare(a.name));
    return list;
  }, [products, query, categoryId, type, sort, categories]);

  const activeFilters = (categoryId !== 'all' ? 1 : 0) + (type !== 'all' ? 1 : 0) + (query.trim() ? 1 : 0);
  const clearAll = () => { setQuery(''); setCategoryId('all'); setType('all'); setSort('recommended'); };

  // --- loading -----------------------------------------------------------
  if (loading) {
    return (
      <BizSection tone="light" label="Catalogue">
        <BizContainer>
          <div className="flex items-center gap-2 text-[var(--biz-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span className="biz-body">Loading the catalogue…</span>
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <BizCard key={index} className="h-full"><Skeleton /></BizCard>
            ))}
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  // --- the API could not be reached --------------------------------------
  if (error) {
    return (
      <BizSection tone="light" label="Catalogue">
        <BizContainer>
          <div className="biz-empty-state" role="status">
            <Info className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
            <h2 className="biz-h3 mt-3">The catalogue could not be loaded</h2>
            <p className="biz-body mt-2">{error}</p>
            <p className="biz-small mt-2">
              This is not an empty catalogue — it is a request that did not finish. Nothing has been changed.
            </p>
            <button type="button" className="biz-btn biz-btn--secondary mt-5" onClick={() => window.location.reload()}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  // --- the catalogue exists but has nothing published --------------------
  if (!products.length) {
    return (
      <BizSection tone="light" label="Catalogue">
        <BizContainer>
          <div className="biz-empty-state" role="status">
            <Boxes className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
            <h2 className="biz-h3 mt-3">The catalogue is being prepared</h2>
            <p className="biz-body mt-2">
              Nothing has been published yet. Rather than fill this page with placeholder
              products, it stays empty until there is something real to show.
            </p>
            <BizLinkButton to={businessPath('contact')} variant="primary" className="mt-5">
              Ask for a quotation
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </BizLinkButton>
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  const selectedCategory = categoryId === 'all' ? null : categories.find((c) => c.id === categoryId) || null;

  return (
    <>
      {/* --- category landing ------------------------------------------- */}
      <BizSection tone="light" label="What we supply">
        <BizContainer>
          <BizSectionHeading
            eyebrow="The catalogue"
            title="What we supply."
          />
          <ul className="mt-9 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((category, index) => {
              const Icon = CATEGORY_ICONS[category.id] ?? Boxes;
              const count = products.filter((product) => product.categoryId === category.id).length;
              return (
                <BizReveal as="li" key={category.id} delay={Math.min(index, 6) * 0.04}>
                  <BizCard interactive className="flex h-full flex-col" id={`cat-${category.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--biz-line)] bg-[var(--biz-band)]">
                        <Icon className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
                      </span>
                      <span className="biz-small shrink-0 tabular-nums">
                        {count} {count === 1 ? 'item' : 'items'}
                      </span>
                    </div>
                    <h3 className="biz-h3 mt-3">{category.name}</h3>
                    {/* A showcase, not an essay. The long category introduction is
                        still written — it lives on the category's own page, where
                        someone who chose that category can read it. Here the card
                        shows what is actually supplied, which is what a person
                        scanning the catalogue is looking for. Names only: no price,
                        no specification, nothing that would have to be verified. */}
                    <ul className="mt-3 flex flex-1 list-none flex-col gap-1.5 p-0">
                      {products
                        .filter((product) => product.categoryId === category.id)
                        .slice(0, 4)
                        .map((product) => (
                          <li key={product.publicId} className="biz-small flex items-center gap-2 text-[var(--biz-ink-soft)]">
                            <span aria-hidden="true" className="h-1 w-1 shrink-0 rounded-full bg-[var(--biz-accent)]" />
                            <span className="truncate">{product.name}</span>
                          </li>
                        ))}
                      {count > 4 && (
                        <li className="biz-small text-[var(--biz-muted)]">+{count - 4} more</li>
                      )}
                    </ul>
                    <button
                      type="button"
                      className="biz-cat-link mt-4"
                      onClick={() => {
                        setCategoryId(category.id);
                        setQuery('');
                        setType('all');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    >
                      Browse {category.name}
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </BizCard>
                </BizReveal>
              );
            })}
          </ul>
        </BizContainer>
      </BizSection>

      {/* --- the category's own introduction, when one is selected ------- */}
      {selectedCategory && (
        <BizSection tone="white" label={selectedCategory.name}>
          <BizContainer>
            <div className="grid gap-8 lg:grid-cols-[1fr_1fr] lg:gap-12">
              <div>
                <p className="biz-eyebrow">Category</p>
                <h2 className="biz-h2 mt-2">{selectedCategory.name}</h2>
                {selectedCategory.intro && <p className="biz-lead mt-3">{selectedCategory.intro}</p>}
                {selectedCategory.covers.length > 0 && (
                  <>
                    <p className="biz-eyebrow mt-6">What it covers</p>
                    <ul className="mt-2 list-none space-y-1.5 p-0">
                      {selectedCategory.covers.map((item) => (
                        <li key={item} className="biz-body flex gap-2">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--biz-accent)]" aria-hidden="true" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
              <div className="space-y-6">
                {selectedCategory.audience.length > 0 && (
                  <div>
                    <p className="biz-eyebrow">Who may need it</p>
                    <ul className="mt-2 list-none space-y-1.5 p-0">
                      {selectedCategory.audience.map((item) => (
                        <li key={item} className="biz-body flex gap-2">
                          <span aria-hidden="true" className="text-[var(--biz-accent)]">·</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {selectedCategory.considerations.length > 0 && (
                  <div className="biz-considerations">
                    <p className="biz-eyebrow">Before buying</p>
                    <ul className="mt-2 list-none space-y-1.5 p-0">
                      {selectedCategory.considerations.map((item) => (
                        <li key={item} className="biz-body flex gap-2">
                          <span aria-hidden="true" className="text-[var(--biz-accent)]">·</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="biz-small mt-3">General guidance, not a specification or a promise.</p>
                  </div>
                )}
              </div>
            </div>
          </BizContainer>
        </BizSection>
      )}

      {/* --- browsing --------------------------------------------------- */}
      <BizSection tone="white" id="browse" label="Browse products">
        <BizContainer>
          <div className="biz-catalogue-bar">
            {/* search */}
            <div className="biz-search">
              <Search className="biz-search-icon h-4 w-4" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search products by name or what they do"
                aria-label="Search the catalogue"
                className="biz-search-input"
              />
              {query && (
                <button type="button" className="biz-search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                className="biz-filter-toggle"
                aria-expanded={filtersOpen}
                aria-controls="biz-filters"
                onClick={() => setFiltersOpen((open) => !open)}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                Filters
                {activeFilters > 0 && <span className="biz-filter-count">{activeFilters}</span>}
              </button>
              <label className="biz-sort">
                <span className="sr-only">Sort products</span>
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortId)}
                  className="biz-sort-select"
                  aria-label="Sort products"
                >
                  {SORTS.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div id="biz-filters" className={`biz-filters ${filtersOpen ? 'is-open' : ''}`}>
            <div>
              <p className="biz-eyebrow">Category</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className="biz-chip-btn"
                  aria-pressed={categoryId === 'all'}
                  onClick={() => setCategoryId('all')}
                >
                  All categories
                </button>
                {categories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    className="biz-chip-btn"
                    aria-pressed={categoryId === category.id}
                    onClick={() => setCategoryId(category.id)}
                  >
                    {category.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Only real types appear. A chip that could never match is not a filter. */}
            {availableTypes.length > 1 && (
              <div>
                <p className="biz-eyebrow">Product type</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    className="biz-chip-btn"
                    aria-pressed={type === 'all'}
                    onClick={() => setType('all')}
                  >
                    All types
                  </button>
                  {availableTypes.map((entry) => (
                    <button
                      key={entry}
                      type="button"
                      className="biz-chip-btn"
                      aria-pressed={type === entry}
                      onClick={() => setType(entry)}
                    >
                      {TYPE_LABELS[entry] || entry}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeFilters > 0 && (
              <button type="button" className="biz-clear-filters" onClick={clearAll}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear all filters
              </button>
            )}

            {/* Stated, not silently omitted: the absence of these filters is a fact
                about the data, not a missing feature. Kept to one line so it explains
                the gap without becoming part of the noise. */}
            <p className="biz-small">
              No price or specification filters are offered yet: no product has a
              confirmed price or a verified specification.
            </p>
          </div>

          <p className="biz-small mt-5" role="status" aria-live="polite">
            {filtered.length === products.length
              ? `${products.length} products`
              : `${filtered.length} of ${products.length} products`}
            {activeFilters > 0 && ' — filtered'}
          </p>

          {filtered.length === 0 ? (
            <div className="biz-empty-state mt-6" role="status">
              <Search className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
              <h2 className="biz-h3 mt-3">Nothing matches that yet</h2>
              <p className="biz-body mt-2">
                {query.trim()
                  ? <>No product matches “{query.trim()}”{selectedCategory ? ` in ${selectedCategory.name}` : ''}.</>
                  : 'No product in this selection. Try a different category.'}
              </p>
              <p className="biz-small mt-2">
                What we stock is wide, and the catalogue lists the categories rather than every
                model. If you cannot find something, ask — we may supply it.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button type="button" className="biz-btn biz-btn--secondary" onClick={clearAll}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Clear filters
                </button>
                <BizLinkButton to={businessPath('contact')} variant="quiet" inline>
                  Ask us
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </BizLinkButton>
              </div>
            </div>
          ) : (
            <ul className="mt-6 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((product, index) => (
                <BizReveal as="li" key={product.publicId} delay={Math.min(index, 8) * 0.03}>
                  <ProductCard product={product} categoryName={categoryName(product.categoryId)} />
                </BizReveal>
              ))}
            </ul>
          )}
        </BizContainer>
      </BizSection>
    </>
  );
};

/**
 * A product card.
 *
 * Note the price slot: it renders `product.price.formatted` when the server sent
 * a confirmed price, and "Price on request" otherwise. There is no third branch
 * and no fallback number — the card cannot display a price the server withheld.
 */
const ProductCard = ({ product, categoryName }: { product: PublicProduct; categoryName: string }) => {
  const Icon = CATEGORY_ICONS[product.categoryId] ?? Grid2X2;
  const hasSpecs = Object.keys(product.specs).length > 0;
  return (
    <BizCard className="flex h-full flex-col">
      {/*
        The photograph, when there is one.

        This card used to draw an "image pending" plate unconditionally — it never
        asked whether a photograph existed, so a product with four published
        pictures still announced that none had been supplied. The plate is still
        here for the products that genuinely have no picture yet, because a card
        with an empty hole in it reads as a broken page.
      */}
      {product.primaryMediaId ? (
        <a
          href={`${businessPath('products')}/${product.publicId}`}
          className="biz-product-plate biz-product-plate--photo"
          aria-label={`${product.name}`}
        >
          <img
            src={`/api/business/products/photos/${product.primaryMediaId}`}
            alt={product.name}
            loading="lazy"
            decoding="async"
          />
        </a>
      ) : (
        <div className="biz-product-plate" role="img" aria-label={`Illustration placeholder for the ${product.name}. Product photograph not yet supplied.`}>
          <span className="biz-product-plate-grid" aria-hidden="true" />
          <Icon className="biz-product-plate-glyph" aria-hidden="true" />
          <span className="biz-product-plate-note">Image pending</span>
        </div>
      )}

      <p className="biz-small mt-3 text-[0.66rem] font-extrabold uppercase tracking-[0.14em] text-[var(--biz-muted-text)]">
        {categoryName}
      </p>
      <h3 className="biz-h3 mt-1">{product.name}</h3>
      {product.summary && <p className="biz-body mt-1.5 flex-1">{product.summary}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {product.price ? (
          <span className="biz-product-price">{product.price.formatted}</span>
        ) : (
          <span className="biz-product-price biz-product-price--request">Price on request</span>
        )}
        {!hasSpecs && <span className="biz-chip">Specs pending</span>}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a
          href={`${businessPath('products')}/${product.publicId}`}
          className="biz-btn biz-btn--secondary biz-btn--inline"
        >
          View details
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
        {/* Selection is offered here as well as on the product page, because
            comparing means adding from the grid. */}
        <AddToSelectionButton publicId={product.publicId} name={product.name} className="biz-btn--inline" />
      </div>
    </BizCard>
  );
};
