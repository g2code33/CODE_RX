/**
 * CodeRx Business Solutions — the products.
 *
 * One concise product browser: search, filters and sorting over live published
 * records, with grid/list modes and cards that keep only the requested essentials.
 *
 * Filters are derived from the published PHANTOM records: price/specification
 * filters appear only when at least one published product has that verified data.
 * As PHANTOM publications change, the available filters change with them.
 *
 * Everything here degrades honestly:
 *   · API unreachable  → "we could not load the products", never "0 products"
 *   · genuinely empty  → a stated empty state naming the category
 *   · no price         → "Request price", never a number
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Boxes,
  ChevronDown,
  Grid2X2,
  Info,
  List,
  Loader2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { PublicProduct } from '../../lib/business/api';
import type { MediaAsset } from '../../data/editorSchema';
import { BusinessAdSlot } from './BusinessAdSlot';
import { usePublicCatalogue } from './usePublicCatalogue';
import { businessPath } from '../../lib/business/routes';
import { AddToSelectionButton } from './BusinessSelectionPanel';
import { PublicProductPhoto } from './PublicProductPhoto';
import {
  BizCard,
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
  BizSectionHeading,
} from './BizPrimitives';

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
 * A product's type is derived from its category and name, because the products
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

export const BusinessCatalogue = ({ media, copy }: { media?: Record<string, MediaAsset>; copy?: Record<string, string> }) => {
  const { categories: allCategories, products, loading, error, catalogue } = usePublicCatalogue();
  const galleryUnavailable = Boolean(catalogue && !catalogue.media.galleryAvailable);
  const productCategoryIds = new Set(products.map((product) => product.categoryId));
  const categories = allCategories.filter((category) => productCategoryIds.has(category.id));

  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string>('all');
  const [type, setType] = useState<string>('all');
  const [sort, setSort] = useState<SortId>('recommended');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const categoryFilterRef = useRef<HTMLDivElement>(null);
  const typeFilterRef = useRef<HTMLDivElement>(null);
  const [priceOnly, setPriceOnly] = useState(false);
  const [specsOnly, setSpecsOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  useEffect(() => {
    const closeMenus = () => {
      setCategoryOpen(false);
      setTypeOpen(false);
    };
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!categoryFilterRef.current?.contains(target)) setCategoryOpen(false);
      if (!typeFilterRef.current?.contains(target)) setTypeOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('scroll', closeMenus, true);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('scroll', closeMenus, true);
    };
  }, []);

  /** Filters are available only when there are published records to match them. */
  const availableTypes = useMemo(() => {
    const present = new Set(products.map(typeOf));
    return Array.from(present).filter(Boolean);
  }, [products]);
  const hasPublicPrices = products.some((product) => Boolean(product.price));
  const hasPublishedSpecs = products.some((product) => Object.keys(product.specs || {}).length > 0);

  const categoryName = (id: string): string =>
    categories.find((category) => category.id === id)?.name
    ?? id.charAt(0).toUpperCase() + id.slice(1);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let list = products.filter((product) => {
      if (categoryId !== 'all' && product.categoryId !== categoryId) return false;
      if (type !== 'all' && typeOf(product) !== type) return false;
      if (priceOnly && !product.price) return false;
      if (specsOnly && !Object.keys(product.specs || {}).length) return false;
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
  }, [products, query, categoryId, type, sort, categories, priceOnly, specsOnly]);

  const activeFilters = (categoryId !== 'all' ? 1 : 0) + (type !== 'all' ? 1 : 0)
    + (priceOnly ? 1 : 0) + (specsOnly ? 1 : 0) + (query.trim() ? 1 : 0);
  const clearAll = () => {
    setQuery(''); setCategoryId('all'); setType('all'); setPriceOnly(false); setSpecsOnly(false); setSort('recommended');
  };

  // --- loading -----------------------------------------------------------
  if (loading) {
    return (
      <BizSection tone="light" label="Products">
        <BizContainer>
          <div className="flex items-center gap-2 text-[var(--biz-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span className="biz-body">Loading products…</span>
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
      <BizSection tone="light" label="Products">
        <BizContainer>
          <div className="biz-empty-state" role="status">
            <Info className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
            <h2 className="biz-h3 mt-3">Products could not be loaded</h2>
            <p className="biz-body mt-2">{error}</p>
            <p className="biz-small mt-2">
              This is not an empty product range — the request did not finish. Nothing has been changed.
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

  // --- the product range exists but is empty --------------------
  if (!products.length) {
    return (
      <BizSection tone="light" label="Products">
        <BizContainer>
          <div className="biz-empty-state" role="status">
            <Boxes className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
            <h2 className="biz-h3 mt-3">Products are being prepared</h2>
            <p className="biz-body mt-2">
              Nothing has been published yet. Rather than fill this page with placeholder
              products, it stays empty until there is something real to show.
            </p>
            <BizLinkButton to={businessPath('contact')} variant="primary" className="mt-5">
              Ask Price
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </BizLinkButton>
          </div>
        </BizContainer>
      </BizSection>
    );
  }


  return (
    <>
      {/* --- browsing --------------------------------------------------- */}
      <BizSection tone="white" id="browse" label="Products" className="biz-products-page">
        <BizContainer>
          <BizSectionHeading eyebrow="PHANTOM live range" title="Products" level={1} />
          <div className="biz-products-bar">
            {/* search */}
            <div className="biz-search">
              <Search className="biz-search-icon h-4 w-4" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search products"
                aria-label="Search products"
                className="biz-search-input"
              />
              {query && (
                <button type="button" className="biz-search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="biz-products-controls">
              <div className="biz-facet-selectors">
                <div className="biz-facet-picker" ref={categoryFilterRef}>
                  <button
                    type="button"
                    className="biz-facet-toggle"
                    aria-label={`Category: ${categoryId === 'all' ? 'All products' : categoryName(categoryId)}`}
                    aria-expanded={categoryOpen}
                    aria-controls="biz-category-options"
                    onClick={() => { setCategoryOpen((open) => !open); setTypeOpen(false); }}
                  >
                    <span className="biz-facet-label">Category</span>
                    <span className="biz-facet-value">{categoryId === 'all' ? 'All products' : categoryName(categoryId)}</span>
                    <ChevronDown className="biz-facet-chevron" aria-hidden="true" />
                  </button>
                  <div id="biz-category-options" className="biz-facet-menu" role="group" aria-label="Choose a product category" hidden={!categoryOpen}>
                    <button type="button" className={`biz-facet-option ${categoryId === 'all' ? 'is-selected' : ''}`} aria-pressed={categoryId === 'all'} onClick={() => { setCategoryId('all'); setCategoryOpen(false); }}>All products</button>
                    {categories.map((category) => (
                      <button key={category.id} type="button" className={`biz-facet-option ${categoryId === category.id ? 'is-selected' : ''}`} aria-pressed={categoryId === category.id} onClick={() => { setCategoryId(category.id); setCategoryOpen(false); }}>{category.name}</button>
                    ))}
                  </div>
                </div>

                {availableTypes.length > 1 && (
                  <div className="biz-facet-picker" ref={typeFilterRef}>
                    <button
                      type="button"
                      className="biz-facet-toggle"
                      aria-label={`Product type: ${type === 'all' ? 'All types' : TYPE_LABELS[type] || type}`}
                      aria-expanded={typeOpen}
                      aria-controls="biz-type-options"
                      onClick={() => { setTypeOpen((open) => !open); setCategoryOpen(false); }}
                    >
                      <span className="biz-facet-label">Product type</span>
                      <span className="biz-facet-value">{type === 'all' ? 'All types' : TYPE_LABELS[type] || type}</span>
                      <ChevronDown className="biz-facet-chevron" aria-hidden="true" />
                    </button>
                    <div id="biz-type-options" className="biz-facet-menu" role="group" aria-label="Choose a product type" hidden={!typeOpen}>
                      <button type="button" className={`biz-facet-option ${type === 'all' ? 'is-selected' : ''}`} aria-pressed={type === 'all'} onClick={() => { setType('all'); setTypeOpen(false); }}>All types</button>
                      {availableTypes.map((entry) => (
                        <button key={entry} type="button" className={`biz-facet-option ${type === entry ? 'is-selected' : ''}`} aria-pressed={type === entry} onClick={() => { setType(entry); setTypeOpen(false); }}>{TYPE_LABELS[entry] || entry}</button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="biz-products-toolbar">
                <label className="biz-sort">
                  <span className="sr-only">Sort products</span>
                  <select value={sort} onChange={(event) => setSort(event.target.value as SortId)} className="biz-sort-select" aria-label="Sort products">
                    {SORTS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                  </select>
                </label>
                <div className="biz-product-view-switch" role="group" aria-label="Product layout">
                  <button type="button" aria-label="Grid view" aria-pressed={viewMode === 'grid'} onClick={() => setViewMode('grid')}>
                    <Grid2X2 aria-hidden="true" />
                  </button>
                  <button type="button" aria-label="List view" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}>
                    <List aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="biz-filter-toggle biz-advanced-filter-toggle"
            aria-expanded={filtersOpen}
            aria-controls="biz-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            More filters
            {(priceOnly || specsOnly) && <span className="biz-filter-count">{Number(priceOnly) + Number(specsOnly)}</span>}
          </button>
          <div id="biz-filters" className={`biz-filters ${filtersOpen ? 'is-open' : ''}`} hidden={!filtersOpen}>
            {!hasPublicPrices && !hasPublishedSpecs && (
              <p className="biz-small">Price and specification filters appear when PHANTOM publishes confirmed values.</p>
            )}
            {(hasPublicPrices || hasPublishedSpecs) && (
              <div>
                <p className="biz-eyebrow">Verified product information</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {hasPublicPrices && <button type="button" className="biz-chip-btn" aria-pressed={priceOnly} onClick={() => setPriceOnly((value) => !value)}>With confirmed price</button>}
                  {hasPublishedSpecs && <button type="button" className="biz-chip-btn" aria-pressed={specsOnly} onClick={() => setSpecsOnly((value) => !value)}>With specifications</button>}
                </div>
              </div>
            )}
            {activeFilters > 0 && (
              <button type="button" className="biz-clear-filters" onClick={clearAll}>
                <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear all filters
              </button>
            )}
          </div>

          <p className="biz-small mt-5" role="status" aria-live="polite">
            {filtered.length === products.length
              ? `${products.length} products`
              : `${filtered.length} of ${products.length} products`}
            {activeFilters > 0 && ' — filtered'}
          </p>
          <BusinessAdSlot placement="products" media={media} copy={copy} />

          {filtered.length === 0 ? (
            <div className="biz-empty-state mt-6" role="status">
              <Search className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
              <h2 className="biz-h3 mt-3">Nothing matches that yet</h2>
              <p className="biz-body mt-2">
                {query.trim()
                  ? <>No product matches “{query.trim()}”.</>
                  : 'No product in this selection. Try a different category.'}
              </p>
              <p className="biz-small mt-2">
                The product range is wide, and this page lists the categories rather than every
                model. If you cannot find something, ask us.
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
            <ul className={`biz-product-grid mt-6 list-none gap-3 p-0 ${viewMode === 'grid' ? 'is-grid' : 'is-list'}`}>
              {filtered.map((product, index) => (
                <BizReveal as="li" key={product.publicId} delay={Math.min(index, 8) * 0.03} className="biz-product-grid-item">
                  <ProductCard product={product} categoryName={categoryName(product.categoryId)} mediaUnavailable={galleryUnavailable} viewMode={viewMode} />
                </BizReveal>
              ))}
            </ul>
          )}
        </BizContainer>
      </BizSection>
      <BusinessAdSlot placement="products" position="lower" media={media} copy={copy} />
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
const ProductCard = ({ product, categoryName, mediaUnavailable, viewMode }: { product: PublicProduct; categoryName: string; mediaUnavailable: boolean; viewMode: 'grid' | 'list' }) => {
  const primaryPhoto = product.photos?.find((photo) => photo.isPrimary) || product.photos?.[0];
  return (
    <BizCard className={`biz-product-tile flex h-full ${viewMode === 'grid' ? 'is-grid' : 'is-list'}`}>
      <PublicProductPhoto
        name={product.name}
        photo={primaryPhoto}
        href={`${businessPath('products')}/${product.publicId}`}
        mediaUnavailable={mediaUnavailable}
        showNote={false}
      />
      <div className="biz-product-tile-copy">
        <p className="biz-small biz-product-tile-category">{categoryName}</p>
        <h2 className="biz-product-tile-name">{product.name}</h2>
        <p className={`biz-product-price ${product.price ? '' : 'biz-product-price--request'}`}>
          {product.price?.formatted || 'Price on request'}
        </p>
        <div className="biz-product-tile-actions">
          <a href={`${businessPath('products')}/${product.publicId}`} className="biz-btn biz-btn--secondary biz-btn--inline">
            View details <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <AddToSelectionButton publicId={product.publicId} name={product.name} className="biz-btn--inline" />
        </div>
      </div>
    </BizCard>
  );
};
