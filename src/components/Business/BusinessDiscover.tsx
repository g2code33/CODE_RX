import { Fragment, useEffect, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { ArrowDownRight } from 'lucide-react';
import type { MediaAsset } from '../../data/editorSchema';
import { BusinessAdSlot } from './BusinessAdSlot';
import { BUSINESS_NAME, BUSINESS_SEGMENTS, BUSINESS_SERVICES } from '../../data/business';
import { businessPath } from '../../lib/business/routes';
import type { PublicCategory, PublicProduct } from '../../lib/business/api';
import { EditableImage, useVisualEditor } from '../VisualEditorContext';
import { getPublishedDiscoverDestinations, resolveDiscoverImage, type DiscoverDestination, type DiscoverImage } from './discoverDestinations';
import { PublicProductPhoto } from './PublicProductPhoto';
import { usePublicCatalogue } from './usePublicCatalogue';

const DiscoverIntro = ({ destinations }: { destinations: DiscoverDestination[] }) => (
  <header className="biz-discover-intro">
    <div className="biz-discover-intro-copy">
      <p className="biz-discover-kicker">{BUSINESS_NAME}<span> / </span>DISCOVER</p>
      <h1 id="biz-discover-title">Three ways to <em>discover.</em></h1>
    </div>
    <nav className="biz-discover-shortcuts" aria-label="Discover sections">
      {destinations.map((destination, index) => (
        <a key={destination.id} href={`#discover-${destination.id}`}>
          <span>0{index + 1}</span>{destination.title}<ArrowDownRight aria-hidden="true" />
        </a>
      ))}
    </nav>
    <span className="biz-discover-intro-rule" aria-hidden="true" />
  </header>
);

type DiscoverSlide = DiscoverImage & { id: string; title: string };

const ShowcaseFrame = ({
  slide,
  image,
  destination,
  reducedMotion,
}: {
  slide: DiscoverSlide;
  image: DiscoverImage;
  destination: DiscoverDestination;
  reducedMotion: boolean;
}) => {
  const isPresent = useIsPresent();
  return (
    <motion.div
      className="biz-discover-showcase-frame"
      style={{ zIndex: isPresent ? 2 : 1 }}
      initial={reducedMotion ? false : { opacity: 0, scale: 1.035 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? undefined : { opacity: 0, scale: 0.985 }}
      transition={{ duration: reducedMotion ? 0 : 1.15, ease: [0.22, 1, 0.36, 1] }}
    >
      <EditableImage
        elementKey={`businessDiscover.${destination.id}.slide.${slide.id}`}
        mediaKey={image.mediaKey}
        label={`${destination.title}: ${slide.title}`}
        src={image.src}
        alt={image.alt}
        className="biz-discover-showcase-photo"
        loading="lazy"
        decoding="async"
      />
    </motion.div>
  );
};

const ListWithShowcase = ({

  destination,
  slides,
  media,
  emptyLabel,
  index,
  showList = true,
}: {
  destination: DiscoverDestination;
  slides: DiscoverSlide[];
  media?: Record<string, MediaAsset>;
  emptyLabel?: string;
  index: number;
  showList?: boolean;
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const editor = useVisualEditor();
  const slideIds = slides.map((slide) => slide.id).join('|');

  useEffect(() => {
    if (slides.length < 2 || editor.enabled) return undefined;
    const timer = window.setInterval(() => setActiveIndex((current) => (current + 1) % slides.length), 2000);
    return () => window.clearInterval(timer);
  }, [editor.enabled, slideIds, slides.length]);

  const activeSlide = slides[activeIndex];
  const image = activeSlide ? resolveDiscoverImage(activeSlide, media) : null;
  const reducedMotion = useReducedMotion() === true;

  return (
    <div className="biz-discover-list-layout">
      <div className="biz-discover-list-rail">
        <div className="biz-discover-scene-copy">
          <div className="biz-discover-scene-overline"><span>0{index + 1}</span><i aria-hidden="true" />{destination.eyebrow}</div>
          <h2 id={`discover-${destination.id}-title`}>{destination.title}</h2>
        </div>
        {showList && <ol className="biz-discover-name-list" aria-label={`${destination.title} list`}>
          {slides.map((slide, slideIndex) => (
            <li key={slide.id}>
              <button type="button" aria-pressed={activeIndex === slideIndex} onClick={() => setActiveIndex(slideIndex)}>
                <span>{String(slideIndex + 1).padStart(2, '0')}</span><strong>{slide.title}</strong>
              </button>
            </li>
          ))}
          {!slides.length && <li className="biz-discover-list-empty" role="status">{emptyLabel}</li>}
        </ol>}
      </div>
      <div className="biz-discover-showcase" role="group" aria-label={`${destination.title} photographs`}>
        {activeSlide && image ? (
          <div className="biz-discover-showcase-image">
            <AnimatePresence mode="sync" initial={false}>
              <ShowcaseFrame key={activeSlide.id} slide={activeSlide} image={image} destination={destination} reducedMotion={reducedMotion} />
            </AnimatePresence>
            <div className="biz-discover-showcase-caption" aria-live="off">
              <span className="biz-discover-showcase-count">{String(activeIndex + 1).padStart(2, '0')} <i>/</i> {String(slides.length).padStart(2, '0')}</span>
              <strong>{activeSlide.title}</strong>
            </div>
            {!editor.enabled && slides.length > 1 && <span key={`timer-${activeSlide.id}`} className="biz-discover-showcase-timer" aria-hidden="true" />}
          </div>
        ) : <div className="biz-discover-showcase-empty" role="status">{emptyLabel}</div>}
      </div>
    </div>
  );
};

const fallbackPhotos = [
  '/discover-businesses.jpg',
  '/discover-businesses-operations.jpg',
  '/discover-businesses-workspace.jpg',
  '/discover-solutions.jpg',
  '/discover-solutions-connectivity.jpg',
  '/discover-solutions-systems.jpg',
  '/discover-services.jpg',
  '/discover-services-setup.jpg',
  '/discover-services-support.jpg',
];

const businessSlides: DiscoverSlide[] = BUSINESS_SEGMENTS.map((segment, index) => ({
  id: segment.id,
  title: segment.label,
  src: fallbackPhotos[index % fallbackPhotos.length],
  alt: `Illustrative business scene for ${segment.label}.`,
  mediaKey: `businessDiscover.businesses.${String(index + 1).padStart(2, '0')}`,
}));

const serviceSlides: DiscoverSlide[] = BUSINESS_SERVICES.map((service, index) => ({
  id: service.id,
  title: service.title,
  src: fallbackPhotos[(index + 3) % fallbackPhotos.length],
  alt: `Illustrative scene for ${service.title}.`,
  mediaKey: `businessDiscover.services.${String(index + 1).padStart(2, '0')}`,
}));

const categorySlides = (categories: PublicCategory[], products: PublicProduct[]): DiscoverSlide[] => categories.map((category, index) => {
  const representative = products.find((product) => product.categoryId === category.id);
  const photo = representative?.photos?.find((entry) => entry.isPrimary) || representative?.photos?.[0];
  return {
    id: category.id,
    title: category.name,
    src: photo?.url || fallbackPhotos[(index + 3) % fallbackPhotos.length],
    alt: photo?.altText?.trim() || `Published solution category: ${category.name}.`,
    mediaKey: `businessDiscover.solutions.category.${category.id}`,
  };
});

const SolutionsDetails = ({
  products,
  categories,
  loading,
  error,
  mediaUnavailable,
  onRetry,
}: {
  products: PublicProduct[];
  categories: PublicCategory[];
  loading: boolean;
  error: string | null;
  mediaUnavailable: boolean;
  onRetry: () => void;
}) => {
  const [showAll, setShowAll] = useState(false);
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const featured = [...products]
    .sort((a, b) => Number(b.publicId === 'biz-hw-touch-pos-terminal') - Number(a.publicId === 'biz-hw-touch-pos-terminal'))
    .slice(0, 8);

  return (
    <div className="biz-discover-details biz-discover-details--solutions">
      <div className="biz-discover-details-heading">
        <div><p className="biz-discover-detail-kicker">PHANTOM products</p><h3>Published solutions.<br /><em>Product details.</em></h3></div>

      </div>
      {loading ? <p className="biz-discover-status" role="status">Loading solutions…</p> : error ? (
        <div className="biz-discover-status" role="status"><p>Solutions are temporarily unavailable.</p><button type="button" onClick={onRetry}>Retry</button></div>
      ) : products.length === 0 ? <p className="biz-discover-status" role="status">No published solutions yet.</p> : (
        <>
          <div className={`biz-discover-products${showAll ? ' biz-discover-products--photo-grid' : ''}`} aria-label={showAll ? 'All published solution photos' : 'Featured published solutions'}>
            {(showAll ? products : featured).map((product, index) => {
              const photo = product.photos?.find((entry) => entry.isPrimary) || product.photos?.[0];
              if (showAll) {
                return (
                  <a className="biz-discover-product-photo-card" key={product.publicId} href={`${businessPath('products')}/${encodeURIComponent(product.publicId)}`} aria-label={`View ${product.name}`}>
                    <EditableImage
                      elementKey={`businessDiscover.solutions.product-photo.${product.publicId}`}
                      mediaKey={`businessDiscover.solutions.${product.publicId}`}
                      label={`Solutions: ${product.name}`}
                      src={photo?.url || fallbackPhotos[(index + 3) % fallbackPhotos.length]}
                      alt={photo?.altText?.trim() || product.name}
                      className="biz-discover-product-grid-photo"
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="biz-discover-product-photo-caption">
                      <strong>{product.name}</strong>
                      <span>{product.price?.formatted || 'Price on request'}</span>
                    </span>
                  </a>
                );
              }
              return (
                <article className="biz-discover-product" key={product.publicId}>
                  <PublicProductPhoto name={product.name} photo={photo} mediaUnavailable={mediaUnavailable} />
                  <div className="biz-discover-product-copy">
                    <p className="biz-discover-detail-kicker">{categoryById.get(product.categoryId)?.name || 'Published product'}</p>
                    <h4>{product.name}</h4>
                    {product.summary && <p>{product.summary}</p>}
                  </div>
                  <p className={`biz-discover-product-price${product.price ? '' : ' is-request'}`}>{product.price?.formatted || 'Price on request'}</p>
                </article>
              );
            })}
            {products.length > featured.length && <button className="biz-discover-products-toggle" type="button" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>{showAll ? 'Show featured solutions' : `Show all ${products.length} solutions`}</button>}
          </div>
        </>
      )}
    </div>
  );
};

const DestinationScene = ({

  destination,
  index,
  slides,
  media,
  emptyLabel,
  showList = true,
}: {
  destination: DiscoverDestination;
  index: number;
  slides: DiscoverSlide[];
  media?: Record<string, MediaAsset>;
  emptyLabel?: string;
  showList?: boolean;
}) => (
  <section
    id={`discover-${destination.id}`}
    className={`biz-discover-scene biz-discover-scene--${destination.id}`}
    aria-labelledby={`discover-${destination.id}-title`}
  >
    <ListWithShowcase destination={destination} slides={slides} media={media} emptyLabel={emptyLabel} index={index} showList={showList} />
  </section>
);

export const BusinessDiscoverPage = ({ media, copy }: { media?: Record<string, MediaAsset>; copy?: Record<string, string> }) => {
  const destinations = getPublishedDiscoverDestinations();
  const { products, categories: allCategories, loading, error, catalogue, retry } = usePublicCatalogue();
  const productCategoryIds = new Set(products.map((product) => product.categoryId));
  const categories = allCategories.filter((category) => productCategoryIds.has(category.id));
  const solutions = categorySlides(categories, products);
  const mediaUnavailable = Boolean(catalogue && !catalogue.media.galleryAvailable);

  return (
    <div className="biz-discover" aria-labelledby="biz-discover-title">
      <DiscoverIntro destinations={destinations} />
      <BusinessAdSlot placement="discover" media={media} copy={copy} />
      <div className="biz-discover-scenes">
        {destinations.map((destination, index) => (
          <Fragment key={destination.id}>
            <DestinationScene
              destination={destination}
              index={index}
              media={media}
              slides={destination.id === 'businesses' ? businessSlides : destination.id === 'solutions' ? solutions : serviceSlides}
              showList
              emptyLabel={destination.id === 'solutions' ? loading ? 'Loading solutions…' : error ? 'Solutions are temporarily unavailable.' : 'No published solutions yet.' : 'No entries available.'}
            />
            {destination.id === 'solutions' && <SolutionsDetails products={products} categories={categories} loading={loading} error={error} mediaUnavailable={mediaUnavailable} onRetry={retry} />}
          </Fragment>
        ))}
        {!destinations.length && <p className="biz-discover-image-note" role="status">Discover destinations will appear here when published.</p>}
      </div>
      <BusinessAdSlot placement="discover" position="lower" media={media} copy={copy} />
    </div>
  );
};
