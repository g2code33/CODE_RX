/** CodeRx Business Solutions — a six-scene story from the live PHANTOM products. */
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, RotateCcw } from 'lucide-react';
import { BUSINESS_NAME, BUSINESS_SLOGAN } from '../../data/business';
import type { PublicPhoto, PublicProduct } from '../../lib/business/api';
import type { MediaAsset } from '../../data/editorSchema';
import { BusinessAdSlot } from './BusinessAdSlot';
import { businessPath } from '../../lib/business/routes';
import { usePublicCatalogue } from './usePublicCatalogue';
import { BizContainer, BizLinkButton, BizSection } from './BizPrimitives';

const quotePath = `${businessPath('quotations')}#request`;
const productPath = (publicId: string) => `${businessPath('products')}/${encodeURIComponent(publicId)}`;

const primaryPhoto = (product: PublicProduct | null | undefined): PublicPhoto | null => {
  if (!product?.photos?.length) return null;
  return product.photos.find((photo) => photo.isPrimary) || product.photos[0];
};

const SceneImage = ({
  photo,
  product,
  loading = 'lazy',
  className = '',
  mediaUnavailable = false,
  mediaLoading = false,
}: {
  photo: PublicPhoto | null;
  product: PublicProduct | null;
  loading?: 'eager' | 'lazy';
  className?: string;
  mediaUnavailable?: boolean;
  mediaLoading?: boolean;
}) => {
  const [mediaFailed, setMediaFailed] = useState(false);
  useEffect(() => { setMediaFailed(false); }, [photo?.id]);
  const showImage = Boolean(photo && product && !mediaFailed);
  return (
    <div className={`crx-story-image ${showImage ? 'has-image' : 'is-text-led'} ${className}`.trim()}>
      {showImage && photo && product ? (
        <img
          src={photo.url}
          alt={photo.altText || product.name}
          width={photo.width || undefined}
          height={photo.height || undefined}
          loading={loading}
          fetchPriority={loading === 'eager' ? 'high' : 'auto'}
          decoding="async"
          onError={() => setMediaFailed(true)}
        />
      ) : (
        <div className="crx-story-image-empty" role="status">
          <span>PHANTOM / PUBLIC MEDIA</span>
          <strong>{product?.name || 'Published product media'}</strong>
          <small>{mediaFailed ? 'This published image could not be loaded.' : mediaUnavailable ? 'Published media is temporarily unavailable. Please try again shortly.' : mediaLoading ? 'Loading this product’s published photographs…' : product ? (product.tagline || product.summary || 'No photograph is published for this product.') : 'A product image will appear here when published.'}</small>
        </div>
      )}
    </div>
  );
};

const FeaturedGallery = ({
  product,
  photos,
  mediaUnavailable,
  mediaLoading,
}: {
  product: PublicProduct | null;
  photos: PublicPhoto[];
  mediaUnavailable: boolean;
  mediaLoading: boolean;
}) => {
  const primary = photos.find((photo) => photo.isPrimary) || photos[0] || null;
  const [selectedId, setSelectedId] = useState<string | null>(primary?.id || null);
  const [failedThumbs, setFailedThumbs] = useState<string[]>([]);
  useEffect(() => {
    setSelectedId(primary?.id || null);
    setFailedThumbs([]);
  }, [product?.publicId, primary?.id]);
  const selected = photos.find((photo) => photo.id === selectedId) || primary;

  return (
    <div className="crx-story-gallery">
      <SceneImage photo={selected} product={product} mediaUnavailable={mediaUnavailable} mediaLoading={mediaLoading} className="crx-story-hardware-photo" />
      {photos.length > 1 && (
        <div className="crx-story-gallery-choices" aria-label={`Published photographs of ${product?.name || 'this product'}`}>
          {photos.map((photo, index) => (
            <button
              key={photo.id}
              type="button"
              aria-label={`Show photograph ${index + 1} of ${photos.length}`}
              aria-pressed={selected?.id === photo.id}
              onClick={() => setSelectedId(photo.id)}
            >
              {failedThumbs.includes(photo.id) ? (
                <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              ) : (
                <img
                  src={photo.url}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  decoding="async"
                  onError={() => setFailedThumbs((current) => [...current, photo.id])}
                />
              )}
            </button>
          ))}
          <span>{photos.length} published views</span>
        </div>
      )}
    </div>
  );
};

export const BusinessHome = ({ media, copy }: { media?: Record<string, MediaAsset>; copy?: Record<string, string> }) => {
  const { products, categories, catalogue, loading, enriching, error, retry: retryProducts } = usePublicCatalogue();
  const mediaUnavailable = Boolean(catalogue && !catalogue.media.galleryAvailable);
  const modelsUnavailable = Boolean(catalogue && !catalogue.media.modelsAvailable);
  const categoriesUnavailable = Boolean(catalogue && !catalogue.categoriesAvailable);
  const mediaLoading = loading || enriching;

  const story = useMemo(() => {
    const categoryById = new Map(categories.map((category) => [category.id, category]));
    const touchTerminal = products.find((product) => product.publicId === 'biz-hw-touch-pos-terminal') || null;
    const preferredPos = products.find((product) => /pos/.test(categoryById.get(product.categoryId)?.slug || '')) || null;
    // The Touch POS Terminal anchors the first integration whenever PHANTOM
    // publishes it. Later products flow in automatically without a curated ID list.
    const featuredProduct = touchTerminal || preferredPos || products[0] || null;
    const softwareCategory = categories.find((category) => category.id === 'software' || /(^|-)software($|-)/i.test(category.slug)) || null;
    const softwareProducts = softwareCategory
      ? products.filter((product) => product.categoryId === softwareCategory.id)
      : [];
    const softwareMediaProduct = softwareProducts.find((product) => product.photos?.length) || null;
    const physicalCategories = categories.filter((category) =>
      !/(software|service|package)/i.test(`${category.slug} ${category.id}`));
    const physicalCategoryIds = new Set(physicalCategories.map((category) => category.id));
    const physicalProducts = physicalCategoryIds.size
      ? products.filter((product) => physicalCategoryIds.has(product.categoryId))
      : products;
    const featuredHardware = featuredProduct && physicalProducts.some((product) => product.publicId === featuredProduct.publicId)
      ? featuredProduct
      : physicalProducts[0] || featuredProduct;
    const additionalProducts = physicalProducts
      .filter((product) => product.publicId !== featuredHardware?.publicId)
      .slice(0, 2);
    const audiences = categories
      .flatMap((category) => (category.audience || []).map((audience) => ({ category: category.name, audience })))
      .filter((item) => item.audience.trim())
      .slice(0, 4);
    const modelProduct = (featuredProduct?.modelUrl ? featuredProduct : null)
      || products.find((product) => product.modelUrl)
      || null;
    const modelCount = products.filter((product) => Boolean(product.modelUrl)).length;
    return {
      featuredProduct: featuredHardware,
      additionalProducts,
      modelProduct,
      softwareProducts,
      softwareMediaProduct,
      hardwareCategories: physicalCategories,
      audiences,
      modelCount,
    };
  }, [products, categories]);

  const featurePhoto = primaryPhoto(story.featuredProduct);
  const showroomProduct = story.modelProduct || story.featuredProduct;
  const showroomPhoto = primaryPhoto(showroomProduct);

  return (
    <div className="crx-story">
      {/* 01 — Ecosystem: one real published object, with the breadth carried by type. */}
      <BizSection id="ecosystem" tone="stage" label="Scene 1: CodeRx Business ecosystem" className="crx-story-scene crx-story-opening">
        <BizContainer className="crx-story-opening-layout">
          <div className="crx-story-opening-copy">
            <p className="crx-story-kicker"><span className="crx-story-kicker-mark" /> {BUSINESS_NAME} <span className="crx-story-slash">/</span> {BUSINESS_SLOGAN}</p>
            <h1>Technology<br /><em>for business.</em></h1>
            <p className="crx-story-lead">Software, devices and support—brought together through one clear conversation.</p>
            <div className="crx-story-actions">
              <a className="crx-story-button crx-story-button--light" href="#featured-products">Explore products <ArrowDown aria-hidden="true" /></a>
              <BizLinkButton to={quotePath} variant="secondary" inline>Ask Price <ArrowUpRight aria-hidden="true" /></BizLinkButton>
            </div>
            <div className="crx-story-indexline" aria-label="Live products summary">
              <span><b>{loading ? '—' : products.length}</b> published products</span>
              <span><b>{mediaLoading || categoriesUnavailable ? '—' : categories.length}</b> {categoriesUnavailable ? 'category listing unavailable' : 'categories'}</span>
              <span><b>{mediaLoading || modelsUnavailable ? '—' : story.modelCount}</b> {modelsUnavailable ? '3D model listing unavailable' : `published 3D model${story.modelCount === 1 ? '' : 's'}`}</span>
            </div>
          </div>
          <div className="crx-story-opening-art">
            <div className="crx-story-photo-label"><span>01 / PHANTOM PRODUCTS</span><span>{story.featuredProduct?.name || (loading ? 'Loading published media' : 'Media-led when available')}</span></div>
            <SceneImage photo={featurePhoto} product={story.featuredProduct} loading="eager" mediaUnavailable={mediaUnavailable} mediaLoading={mediaLoading} className="crx-story-opening-image" />
            <div className="crx-story-orbit-note" aria-label="Published PHANTOM categories">
              {categoriesUnavailable ? <span>Published categories could not be checked</span> : categories.map((category) => <span key={category.id}>{category.name}</span>)}
            </div>
          </div>
        </BizContainer>
        {error && <div className="crx-story-load-error" role="status"><span>The live products could not be reached.</span><button type="button" onClick={retryProducts}><RotateCcw aria-hidden="true" /> Try again</button></div>}
      </BizSection>
      <BusinessAdSlot placement="home" media={media} copy={copy} />

      {/* 02 — Hardware: the only two approved product photographs stay at their native scale. */}
      <BizSection id="featured-products" tone="white" label="Scene 2: Published hardware" className="crx-story-scene crx-story-hardware">
        <BizContainer>
          <div className="crx-story-scene-heading crx-story-hardware-heading">
            <p className="crx-story-overline">02 <span>/</span> Hardware</p>
            <div><h2>The counter,<br /><em>in focus.</em></h2><p>A product from the live PHANTOM products, presented with the product details and media PHANTOM has published.</p></div>
          </div>
          {story.featuredProduct ? (
            <>
              <div className="crx-story-hardware-feature">
                <FeaturedGallery
                  key={story.featuredProduct.publicId}
                  product={story.featuredProduct}
                  photos={story.featuredProduct.photos || []}
                  mediaUnavailable={mediaUnavailable}
                  mediaLoading={mediaLoading}
                />
                <div className="crx-story-hardware-caption">
                  <div className="crx-story-caption-number">PHANTOM / FEATURED</div>
                  <p className="crx-story-product-category">{categories.find((category) => category.id === story.featuredProduct?.categoryId)?.name || 'Published product'}</p>
                  <h3>{story.featuredProduct.name}</h3>
                  {story.featuredProduct.tagline && <p className="crx-story-product-tagline">{story.featuredProduct.tagline}</p>}
                  {story.featuredProduct.summary && <p className="crx-story-product-summary">{story.featuredProduct.summary}</p>}
                  {Object.entries(story.featuredProduct.specs || {}).length > 0 && (
                    <dl className="crx-story-product-specs">
                      {Object.entries(story.featuredProduct.specs).slice(0, 3).map(([label, value]) => (
                        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                      ))}
                    </dl>
                  )}
                  <a className="crx-story-text-link" href={productPath(story.featuredProduct.publicId)}>Product details <ArrowRight aria-hidden="true" /></a>
                  <a className="crx-story-quote-link" href={quotePath}>Ask Price <ArrowUpRight aria-hidden="true" /></a>
                </div>
              </div>
              <div className="crx-story-hardware-footer">
                <p>{story.featuredProduct.photos?.length ? `${story.featuredProduct.photos.length} published photographs of ${story.featuredProduct.name}` : mediaUnavailable ? 'Published photo listings are temporarily unavailable.' : mediaLoading ? `Loading published photographs for ${story.featuredProduct.name}…` : `No photograph is currently published for ${story.featuredProduct.name}.`}</p>
                <a href={businessPath('products')}>View all products <ArrowUpRight aria-hidden="true" /></a>
              </div>
              {story.additionalProducts.length > 0 && (
                <div className="crx-story-more-products" aria-label="More published products">
                  {story.additionalProducts.map((product) => (
                    <a href={productPath(product.publicId)} key={product.publicId}>
                      <span>{categories.find((category) => category.id === product.categoryId)?.name || 'Published product'}</span>
                      <strong>{product.name}</strong>
                      <small>{product.summary || product.tagline || 'View verified product details'}</small>
                      <ArrowUpRight aria-hidden="true" />
                    </a>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="crx-story-text-state" role="status">{loading ? 'Loading published products…' : error ? 'Published products could not be loaded.' : 'No products have been published yet.'}</p>
          )}
          <div className="crx-story-hardware-categories" aria-label="Published product categories">
            {story.hardwareCategories.map((category, index) => <span key={category.id}><small>{String(index + 1).padStart(2, '0')}</small>{category.name}</span>)}
          </div>
        </BizContainer>
      </BizSection>
      <BusinessAdSlot placement="home" position="lower" media={media} copy={copy} />

      {/* 03 — Software: published editions, deliberately typographic because no screenshots are published. */}
      <BizSection id="software" tone="light" label="Scene 3: Published business software" className="crx-story-scene crx-story-software">
        <BizContainer className="crx-story-software-layout">
          <div className="crx-story-software-intro">
            <p className="crx-story-overline">03 <span>/</span> Business Software</p>
            <h2>Software,<br /><em>without theatre.</em></h2>
            <p>{story.softwareMediaProduct ? 'Published product imagery appears alongside product descriptions.' : story.softwareProducts.length ? 'No product photograph is currently published for these software products, so this scene stays with their verified names and descriptions.' : mediaLoading ? 'Loading published software products and their media.' : 'No software products are currently published. This scene will adapt when PHANTOM publishes them.'}</p>
            <a className="crx-story-text-link" href={businessPath('products')}>Explore business software <ArrowRight aria-hidden="true" /></a>
          </div>
          <div className="crx-story-software-list" aria-label="Published software products">
            {story.softwareMediaProduct && <SceneImage photo={primaryPhoto(story.softwareMediaProduct)} product={story.softwareMediaProduct} className="crx-story-software-media" />}
            {story.softwareProducts.length ? story.softwareProducts.map((product, index) => (
              <a className="crx-story-edition" href={productPath(product.publicId)} key={product.publicId}>
                <span className="crx-story-edition-index">0{index + 1}</span>
                <span className="crx-story-edition-copy"><strong>{product.name}</strong><small>{product.summary || 'Published product details'}</small></span>
                <ArrowUpRight aria-hidden="true" />
              </a>
            )) : (
              <div className="crx-story-text-state" role="status">{mediaLoading ? 'Loading published software…' : error ? 'Software products unavailable.' : 'No software products are published yet.'}</div>
            )}
          </div>
        </BizContainer>
      </BizSection>

      {/* 04 — Environments: use the public category audience copy, not staged customer scenes. */}
      <BizSection id="business-environments" tone="stage" label="Scene 4: Business environments" className="crx-story-scene crx-story-environments">
        <BizContainer>
          <div className="crx-story-environments-intro">
            <p className="crx-story-overline">04 <span>/</span> Business environments</p>
            <h2>Different work.<br /><em>Relevant technology.</em></h2>
            <p>Contexts are drawn from published products category descriptions—not customer deployments.</p>
          </div>
          {story.audiences.length ? (
            <div className="crx-story-contexts">
              {story.audiences.map((item, index) => (
                <blockquote key={`${item.category}-${item.audience}`}>
                  <span>0{index + 1} <i>/</i> {item.category}</span>
                  <p>{item.audience}</p>
                </blockquote>
              ))}
            </div>
          ) : (
            <p className="crx-story-text-state" role="status">{mediaLoading ? 'Loading published products contexts…' : 'No business contexts are available in the published products.'}</p>
          )}
          <a className="crx-story-light-link" href={businessPath('businesses')}>Explore business contexts <ArrowRight aria-hidden="true" /></a>
        </BizContainer>
      </BizSection>

      {/* 05 — Showroom: a static published-media preview; the separate engine stays behind its existing route. */}
      <BizSection id="showroom-preview" tone="white" label="Scene 5: CodeRx showroom" className="crx-story-scene crx-story-showroom">
        <BizContainer className="crx-story-showroom-layout">
          <div className="crx-story-showroom-art">
            <div className="crx-story-showroom-frame">
              <SceneImage photo={showroomPhoto} product={showroomProduct} className="crx-story-showroom-photo" />
              <span className="crx-story-showroom-stamp">{story.modelProduct ? `${story.modelCount} PUBLISHED 3D MODEL${story.modelCount === 1 ? '' : 'S'}` : 'PHANTOM / SHOWROOM'}</span>
            </div>
            <p className="crx-story-showroom-caption">{story.modelProduct ? `Published model: ${story.modelProduct.name}. The 3D room loads only when you enter.` : 'A still product preview from the published products. The 3D room loads only when you enter.'}</p>
          </div>
          <div className="crx-story-showroom-copy">
            <p className="crx-story-overline">05 <span>/</span> Showroom</p>
            <h2>Take a closer<br /><em>look around.</em></h2>
            <p>{modelsUnavailable ? 'The published model listing could not be checked. Products remain available while the listing is rechecked.' : story.modelProduct ? `Explore ${story.modelCount} published product model${story.modelCount === 1 ? '' : 's'} in the CodeRx showroom.` : mediaLoading ? 'Checking which published products have 3D models.' : 'The CodeRx showroom opens when published 3D models are available; Products remain available meanwhile.'}</p>
            <BizLinkButton to={story.modelProduct ? `${businessPath('showroom')}?product=${encodeURIComponent(story.modelProduct.publicId)}` : businessPath('showroom')} variant="primary" inline>Enter the showroom <ArrowUpRight aria-hidden="true" /></BizLinkButton>
            <small>The separate showroom remains lazy-loaded; this homepage does not start a 3D engine.</small>
          </div>
        </BizContainer>
      </BizSection>

      {/* 06 — Quotation: an enquiry, not an order. */}
      <BizSection id="closing" tone="stage" label="Scene 6: Ask Price" className="crx-story-scene crx-story-quotation">
        <BizContainer className="crx-story-quotation-layout">
          <div>
            <p className="crx-story-overline">06 <span>/</span> Your next step</p>
            <h2>Let’s make a plan<br /><em>for your business.</em></h2>
            <p>Tell us what you need. The team will review your enquiry and prepare a written price offer.</p>
            <small>A selection is an enquiry, not an order. Prices are confirmed in writing.</small>
          </div>
          <div className="crx-story-quotation-actions">
            <BizLinkButton to={quotePath} variant="primary">Ask Price <ArrowUpRight aria-hidden="true" /></BizLinkButton>
            <a className="crx-story-light-link" href={businessPath('setup')}>Plan a setup <ArrowRight aria-hidden="true" /></a>
          </div>
        </BizContainer>
      </BizSection>
    </div>
  );
};
