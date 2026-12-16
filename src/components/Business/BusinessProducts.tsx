/** Editorial product stories drawn only from the currently published PHANTOM catalogue. */
import { ArrowRight, Boxes, Loader2, RotateCcw } from 'lucide-react';
import type { PublicCategory, PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import {
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
} from './BizPrimitives';

export const BusinessProducts = ({
  products,
  categories,
  loading,
  error,
  onRetry,
  featuredId,
}: {
  products: PublicProduct[];
  categories: PublicCategory[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  featuredId?: string | null;
}) => {
  const stories = products.filter((product) => product.publicId !== featuredId).slice(0, 4);
  const categoryName = (id: string) => categories.find((category) => category.id === id)?.name || id;

  return (
    <BizSection tone="light" id="featured-products" label="Published product showcase" className="biz-home-products">
      <BizContainer>
        <div className="biz-home-products-heading">
          <div>
            <p className="biz-eyebrow">From the live catalogue</p>
            <h2 className="biz-h2 mt-3">Products worth a closer look.</h2>
          </div>
          <BizLinkButton to={businessPath('products')} variant="quiet" inline>
            Browse every product <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </BizLinkButton>
        </div>

        {loading ? (
          <p className="biz-body mt-8 flex items-center gap-2" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading the published catalogue…
          </p>
        ) : error ? (
          <div className="biz-home-catalogue-state mt-8" role="status">
            <h3 className="biz-h3">The catalogue could not be reached.</h3>
            <p className="biz-body mt-2">Reconnect and try again. We will not substitute sample products.</p>
            <button type="button" className="biz-btn biz-btn--secondary mt-5" onClick={onRetry}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Try again
            </button>
          </div>
        ) : products.length === 0 ? (
          <div className="biz-home-catalogue-state mt-8" role="status">
            <Boxes className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
            <h3 className="biz-h3 mt-3">No products are published yet.</h3>
            <p className="biz-body mt-2">This showcase updates when products go live in PHANTOM.</p>
          </div>
        ) : stories.length === 0 ? (
          <div className="biz-home-catalogue-state mt-8" role="status">
            <h3 className="biz-h3">More products are coming to this view.</h3>
            <p className="biz-body mt-2">Explore the published product above or open the full catalogue.</p>
          </div>
        ) : (
          <ul className="biz-home-product-grid mt-8">
            {stories.map((product, index) => {
              const photo = product.photos?.find((item) => item.isPrimary) || product.photos?.[0];
              const detailHref = `${businessPath('products')}/${product.publicId}`;
              return (
                <BizReveal as="li" key={product.publicId} delay={Math.min(index, 3) * 0.055}>
                  <article className={`biz-home-product-story${index === 0 ? ' is-featured' : ''}`}>
                    <a href={detailHref} className={`biz-home-product-art${photo ? ' has-photo' : ''}`} aria-label={`View ${product.name}`}>
                      {photo ? (
                        <img
                          src={photo.url}
                          alt={photo.altText || product.name}
                          loading="lazy"
                          decoding="async"
                          width={photo.width || undefined}
                          height={photo.height || undefined}
                        />
                      ) : (
                        <span className="biz-home-product-no-photo" role="img" aria-label={`No published photograph for ${product.name}`}>
                          <span className="biz-home-product-no-photo-index">{String(index + 1).padStart(2, '0')}</span>
                          <strong>{product.name}</strong>
                          <span>Product image not yet published</span>
                        </span>
                      )}
                      {product.modelUrl ? <span className="biz-home-model-note">3D preview</span> : null}
                    </a>
                    <div className="biz-home-product-copy">
                      <p className="biz-home-product-category">{categoryName(product.categoryId)}</p>
                      <h3><a href={detailHref}>{product.name}</a></h3>
                      {(product.tagline || product.summary) && <p className="biz-home-product-summary">{product.tagline || product.summary}</p>}
                      <div className="biz-home-product-footer">
                        <span className={`biz-product-price${product.price ? '' : ' biz-product-price--request'}`}>
                          {product.price?.formatted || 'Price on request'}
                        </span>
                        <a className="biz-home-product-link" href={detailHref}>
                          View details <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      </div>
                      <a className="biz-home-product-quote" href={`${businessPath('quotations')}#request`}>
                        Request a quotation
                      </a>
                    </div>
                  </article>
                </BizReveal>
              );
            })}
          </ul>
        )}
      </BizContainer>
    </BizSection>
  );
};
