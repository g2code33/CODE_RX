/** CodeRx Business Solutions — a six-scene story from the live PHANTOM catalogue. */
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, RotateCcw } from 'lucide-react';
import { BUSINESS_NAME, BUSINESS_OFFERINGS, BUSINESS_SLOGAN } from '../../data/business';
import { businessApi, type PublicCategory, type PublicPhoto, type PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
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
}: {
  photo: PublicPhoto | null;
  product: PublicProduct | null;
  loading?: 'eager' | 'lazy';
  className?: string;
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
          <small>{mediaFailed ? 'This published image could not be loaded.' : product ? 'No photograph is published for this product.' : 'A product image will appear here when published.'}</small>
        </div>
      )}
    </div>
  );
};

export const BusinessHome = () => {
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
        setCategories(result.data.categories);
        setError(null);
      } else {
        setError(result.error);
      }
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [attempt]);

  const retryCatalogue = () => {
    businessApi.clearCache();
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  };

  const story = useMemo(() => {
    const photoProduct = products.find((product) => product.photos?.length) || null;
    const modelProduct = products.find((product) => product.modelUrl) || null;
    const softwareCategory = categories.find((category) => category.slug === 'software' || category.id === 'software');
    const softwareProducts = softwareCategory
      ? products.filter((product) => product.categoryId === softwareCategory.id)
      : [];
    const softwareMediaProduct = softwareProducts.find((product) => product.photos?.length) || null;
    const hardwareCategories = categories.filter((category) =>
      ['pos', 'computers', 'printers', 'networking'].includes(category.slug) ||
      ['pos', 'computers', 'printers', 'networking'].includes(category.id));
    const audiences = categories
      .filter((category) => ['pos', 'computers', 'services', 'networking'].includes(category.slug)
        || ['pos', 'computers', 'services', 'networking'].includes(category.id))
      .flatMap((category) => (category.audience || []).slice(0, 2).map((audience) => ({
        category: category.name,
        audience,
      })))
      .slice(0, 4);
    const modelCount = products.filter((product) => Boolean(product.modelUrl)).length;
    return { photoProduct, modelProduct, softwareProducts, softwareMediaProduct, hardwareCategories, audiences, modelCount };
  }, [products, categories]);

  const featurePhoto = primaryPhoto(story.photoProduct);
  const alternatePhoto = story.photoProduct?.photos?.find((photo) => !photo.isPrimary)
    || story.photoProduct?.photos?.[1]
    || featurePhoto;
  const showroomProduct = story.modelProduct || story.photoProduct;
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
              <a className="crx-story-button crx-story-button--light" href="#featured-products">Explore the catalogue <ArrowDown aria-hidden="true" /></a>
              <BizLinkButton to={quotePath} variant="secondary" inline>Request a quotation <ArrowUpRight aria-hidden="true" /></BizLinkButton>
            </div>
            <div className="crx-story-indexline" aria-label="Live catalogue summary">
              <span><b>{loading ? '—' : products.length}</b> published products</span>
              <span><b>{loading ? '—' : categories.length}</b> categories</span>
              <span><b>{loading ? '—' : story.modelCount}</b> published 3D model{story.modelCount === 1 ? '' : 's'}</span>
            </div>
          </div>
          <div className="crx-story-opening-art">
            <div className="crx-story-photo-label"><span>01 / PHANTOM CATALOGUE</span><span>{story.photoProduct?.name || (loading ? 'Loading published media' : 'Media-led when available')}</span></div>
            <SceneImage photo={featurePhoto} product={story.photoProduct} loading="eager" className="crx-story-opening-image" />
            <div className="crx-story-orbit-note" aria-label="CodeRx business offerings">
              {BUSINESS_OFFERINGS.map((offering) => <span key={offering.id}>{offering.title}</span>)}
            </div>
          </div>
        </BizContainer>
        {error && <div className="crx-story-load-error" role="status"><span>The live catalogue could not be reached.</span><button type="button" onClick={retryCatalogue}><RotateCcw aria-hidden="true" /> Try again</button></div>}
      </BizSection>

      {/* 02 — Hardware: the only two approved product photographs stay at their native scale. */}
      <BizSection id="featured-products" tone="white" label="Scene 2: Published hardware" className="crx-story-scene crx-story-hardware">
        <BizContainer>
          <div className="crx-story-scene-heading crx-story-hardware-heading">
            <p className="crx-story-overline">02 <span>/</span> Hardware</p>
            <div><h2>The counter,<br /><em>in focus.</em></h2><p>Meet a real product from the current PHANTOM catalogue, in its published photography.</p></div>
          </div>
          <div className="crx-story-hardware-feature">
            <SceneImage photo={alternatePhoto} product={story.photoProduct} className="crx-story-hardware-photo" />
            <div className="crx-story-hardware-caption">
              <div className="crx-story-caption-number">PHANTOM / 01</div>
              <p className="crx-story-product-category">{story.photoProduct ? categories.find((category) => category.id === story.photoProduct?.categoryId)?.name : 'Published hardware'}</p>
              <h3>{story.photoProduct?.name || (loading ? 'Loading the published catalogue' : 'No product photograph published')}</h3>
              {story.photoProduct?.summary && <p className="crx-story-product-summary">{story.photoProduct.summary}</p>}
              {story.photoProduct && <a className="crx-story-text-link" href={productPath(story.photoProduct.publicId)}>Product details <ArrowRight aria-hidden="true" /></a>}
            </div>
          </div>
          <div className="crx-story-hardware-footer">
            <p>{story.photoProduct ? `${story.photoProduct.photos?.length || 0} published photographs of ${story.photoProduct.name}` : 'More product photography will appear here when published.'}</p>
            <a href={businessPath('products')}>View all products <ArrowUpRight aria-hidden="true" /></a>
          </div>
          <div className="crx-story-hardware-categories" aria-label="Published physical-product categories">
            {story.hardwareCategories.map((category, index) => <span key={category.id}><small>0{index + 1}</small>{category.name}</span>)}
          </div>
        </BizContainer>
      </BizSection>

      {/* 03 — Software: published editions, deliberately typographic because no screenshots are published. */}
      <BizSection id="software" tone="light" label="Scene 3: Published business software" className="crx-story-scene crx-story-software">
        <BizContainer className="crx-story-software-layout">
          <div className="crx-story-software-intro">
            <p className="crx-story-overline">03 <span>/</span> Business Software</p>
            <h2>Software,<br /><em>without theatre.</em></h2>
            <p>{story.softwareMediaProduct ? 'A published software image is shown alongside the real catalogue descriptions.' : 'The current public catalogue has no software images or interface screenshots. This scene stays with the published names and descriptions.'}</p>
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
              <div className="crx-story-text-state" role="status">{loading ? 'Loading published software…' : error ? 'Software catalogue unavailable.' : 'No software products are published yet.'}</div>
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
            <p>Contexts are drawn from published catalogue category descriptions—not customer deployments.</p>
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
            <p className="crx-story-text-state" role="status">{loading ? 'Loading published catalogue contexts…' : 'No business contexts are available in the published catalogue.'}</p>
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
              <span className="crx-story-showroom-stamp">{story.modelCount ? `${story.modelCount} PUBLISHED 3D MODEL` : 'PHANTOM / SHOWROOM'}</span>
            </div>
            <p className="crx-story-showroom-caption">A still preview from the published catalogue. The 3D room loads only when you enter.</p>
          </div>
          <div className="crx-story-showroom-copy">
            <p className="crx-story-overline">05 <span>/</span> Showroom</p>
            <h2>Take a closer<br /><em>look around.</em></h2>
            <p>Explore the current published product imagery and available 3D model in the CodeRx showroom.</p>
            <BizLinkButton to={businessPath('showroom')} variant="primary" inline>Enter the showroom <ArrowUpRight aria-hidden="true" /></BizLinkButton>
            <small>The separate showroom remains lazy-loaded; this homepage does not start a 3D engine.</small>
          </div>
        </BizContainer>
      </BizSection>

      {/* 06 — Quotation: an enquiry, not an order. */}
      <BizSection id="closing" tone="stage" label="Scene 6: Request a tailored quotation" className="crx-story-scene crx-story-quotation">
        <BizContainer className="crx-story-quotation-layout">
          <div>
            <p className="crx-story-overline">06 <span>/</span> Your next step</p>
            <h2>Let’s make a plan<br /><em>for your business.</em></h2>
            <p>Tell us what you need. The team will review your enquiry and prepare a written quotation.</p>
            <small>A selection is an enquiry, not an order. Prices are confirmed in writing.</small>
          </div>
          <div className="crx-story-quotation-actions">
            <BizLinkButton to={quotePath} variant="primary">Request a quotation <ArrowUpRight aria-hidden="true" /></BizLinkButton>
            <a className="crx-story-light-link" href={businessPath('setup')}>Plan a setup <ArrowRight aria-hidden="true" /></a>
          </div>
        </BizContainer>
      </BizSection>
    </div>
  );
};
