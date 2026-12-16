/** Homepage preview of the currently published PHANTOM catalogue. */
import { useEffect, useState } from 'react';
import { ArrowRight, Boxes, Loader2, RotateCcw } from 'lucide-react';
import { businessApi, type PublicCategory, type PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import {
  BizCard,
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
  BizSectionHeading,
} from './BizPrimitives';
import { PublicProductPhoto } from './PublicProductPhoto';

export const BusinessProducts = () => {
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void businessApi.publicCatalogue().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setProducts(result.data.products);
        const activeIds = new Set(result.data.products.map((product) => product.categoryId));
        setCategories(result.data.categories.filter((category) => activeIds.has(category.id)));
        setError(null);
      } else {
        setError(result.error);
      }
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [attempt]);

  const categoryName = (id: string) => categories.find((category) => category.id === id)?.name || id;

  return (
    <BizSection tone="white" id="featured-products" label="Published products">
      <BizContainer>
        <BizSectionHeading
          eyebrow="Published catalogue"
          title="Products selected for your business."
          lead="Browse products currently published by our team. Specifications, availability and any confirmed public price come directly from the catalogue."
        />

        {loading ? (
          <p className="biz-body mt-8 flex items-center gap-2" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading published products…
          </p>
        ) : error ? (
          <div className="biz-empty-state mt-8" role="status">
            <h3 className="biz-h3">Published products could not be loaded</h3>
            <p className="biz-body mt-2">{error}</p>
            <p className="biz-small mt-2">If you are offline, reconnect and try again. We will not substitute sample products.</p>
            <button type="button" className="biz-btn biz-btn--secondary mt-5" onClick={() => {
              businessApi.clearCache();
              setLoading(true);
              setAttempt((value) => value + 1);
            }}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Try again
            </button>
          </div>
        ) : products.length === 0 ? (
          <div className="biz-empty-state mt-8" role="status">
            <Boxes className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
            <h3 className="biz-h3 mt-3">No products are published yet</h3>
            <p className="biz-body mt-2">This section will show products after they are published in PHANTOM.</p>
          </div>
        ) : (
          <ul className="mt-8 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {products.slice(0, 6).map((product, index) => {
              const photo = product.photos?.find((item) => item.isPrimary) || product.photos?.[0];
              return (
                <BizReveal as="li" key={product.publicId} delay={Math.min(index, 5) * 0.04}>
                  <BizCard className="flex h-full flex-col">
                    <PublicProductPhoto
                      name={product.name}
                      photo={photo}
                      href={`${businessPath('products')}/${product.publicId}`}
                    />
                    <p className="biz-small mt-3 text-[0.66rem] font-extrabold uppercase tracking-[0.14em] text-[var(--biz-muted-text)]">{categoryName(product.categoryId)}</p>
                    <h3 className="biz-h3 mt-1">{product.name}</h3>
                    {(product.summary || product.tagline) && <p className="biz-body mt-1.5 flex-1">{product.summary || product.tagline}</p>}
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <span className={`biz-product-price${product.price ? '' : ' biz-product-price--request'}`}>{product.price?.formatted || 'Price on request'}</span>
                      <span className="biz-chip">{product.modelUrl ? '3D preview available' : 'No 3D model'}</span>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <a href={`${businessPath('products')}/${product.publicId}`} className="biz-btn biz-btn--secondary biz-btn--inline">
                        View details <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                      <BizLinkButton to={`${businessPath('quotations')}#request`} variant="quiet" inline className="!min-h-[38px] !px-3.5 !text-[0.8rem]">Request a quotation</BizLinkButton>
                    </div>
                  </BizCard>
                </BizReveal>
              );
            })}
          </ul>
        )}

        <div className="mt-7">
          <BizLinkButton to={businessPath('products')} variant="secondary">
            Browse the full catalogue <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </BizLinkButton>
        </div>
      </BizContainer>
    </BizSection>
  );
};
