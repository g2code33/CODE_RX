/** A compact cinematic window into the live PHANTOM catalogue. */
import { useEffect, useState } from 'react';
import { ArrowDownRight, ArrowRight, Box, RotateCcw } from 'lucide-react';
import type { PublicCategory, PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import { useBusinessMotion } from '../../lib/business/motion';

export const BusinessHeroStage = ({
  products,
  categories,
  loading,
  error,
  onRetry,
}: {
  products: PublicProduct[];
  categories: PublicCategory[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) => {
  const motion = useBusinessMotion();
  const featured = products.find((product) => product.photos?.length) || products[0] || null;
  const [activeId, setActiveId] = useState<string | null>(featured?.publicId ?? null);

  useEffect(() => {
    if (!products.some((product) => product.publicId === activeId)) {
      setActiveId(featured?.publicId ?? null);
    }
  }, [activeId, featured?.publicId, products]);

  const active = products.find((product) => product.publicId === activeId) || featured;
  const categoryName = (id: string) => categories.find((category) => category.id === id)?.name || id;
  const selectors = featured
    ? [featured, ...products.filter((product) => product.publicId !== featured.publicId)].slice(0, 3)
    : [];
  const photo = active?.photos?.find((item) => item.isPrimary) || active?.photos?.[0];

  return (
    <div className="biz-home-visual" aria-label="Published CodeRx products">
      <div className={`biz-home-stage${photo ? ' has-photo' : ''}${!active ? ' is-empty' : ''}`}>
        <div className="biz-home-stage-light" aria-hidden="true" />
        <div className="biz-home-stage-meta">
          <span className="biz-home-stage-index">CODERX / BUSINESS</span>
          <span className="biz-home-stage-live"><i aria-hidden="true" /> Live catalogue</span>
        </div>

        {loading ? (
          <div className="biz-home-stage-empty" role="status">
            <span className="biz-home-stage-kicker">A current view</span>
            <span className="biz-home-stage-wait">Loading published products…</span>
          </div>
        ) : active ? (
          <div
            key={active.publicId}
            className={`biz-home-stage-product${motion.reduced ? ' motion-reduced' : ''}`}
            aria-live="polite"
          >
            {photo ? (
              <img
                className="biz-home-stage-image"
                src={photo.url}
                alt={photo.altText || active.name}
                loading="eager"
                fetchPriority="high"
                decoding="async"
                width={photo.width || undefined}
                height={photo.height || undefined}
              />
            ) : (
              <div className="biz-home-stage-no-photo" role="img" aria-label={`No published photograph for ${active.name}`}>
                <Box className="biz-home-stage-mark" strokeWidth={1.1} aria-hidden="true" />
                <span className="biz-home-stage-no-photo-label">No published product photograph</span>
              </div>
            )}
            <div className="biz-home-stage-caption">
              <div className="min-w-0">
                <span className="biz-home-stage-category">{categoryName(active.categoryId)}</span>
                <h2>{active.name}</h2>
                {active.tagline || active.summary ? <p>{active.tagline || active.summary}</p> : null}
              </div>
              <a href={`${businessPath('products')}/${active.publicId}`} aria-label={`View ${active.name}`}>
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </a>
            </div>
          </div>
        ) : error ? (
          <div className="biz-home-stage-empty" role="status">
            <span className="biz-home-stage-kicker">Catalogue unavailable</span>
            <span className="biz-home-stage-wait">We could not reach the published catalogue.</span>
            <button type="button" onClick={onRetry}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
            </button>
          </div>
        ) : (
          <div className="biz-home-stage-empty" role="status">
            <span className="biz-home-stage-kicker">Awaiting publication</span>
            <span className="biz-home-stage-wait">Published product photography will appear here.</span>
          </div>
        )}

        {selectors.length > 1 && !loading && (
          <div className="biz-home-stage-rail" aria-label="Choose a published product">
            {selectors.map((product, index) => (
              <button
                key={product.publicId}
                type="button"
                aria-pressed={product.publicId === active?.publicId}
                onClick={() => setActiveId(product.publicId)}
              >
                <span>{String(index + 1).padStart(2, '0')}</span>
                <span>{product.name}</span>
                <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="biz-home-visual-note">
        <span>Real products</span>
        {active?.modelUrl ? <span>Published 3D preview on product detail</span> : <span>Published directly from PHANTOM</span>}
      </p>
    </div>
  );
};
