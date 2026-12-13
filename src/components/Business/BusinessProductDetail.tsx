/**
 * CodeRx Business Solutions — one product, in full.
 *
 * The page the brief asks for, with the parts that cannot be honest left out
 * rather than faked:
 *
 *   · **Gallery** — a drawn plate today, because no approved photograph exists.
 *     It is labelled as a placeholder on the image itself, not only in a
 *     footnote. When `business_media` rows arrive the same component renders
 *     them; when `business_media_frames` frames arrive it offers drag-to-rotate.
 *   · **Specifications** — rendered only from `product.specs`, which the server
 *     populates only from admin-authored, sourced values. An empty map renders an
 *     explicit "not confirmed yet" panel naming what *would* appear, so the reader
 *     learns the difference between "no specs" and "no such product".
 *   · **Compatibility** — the three-state answer from the server, with the basis
 *     and the caveat. Never a green tick invented from matching categories.
 *   · **Price** — `product.price` or "Price on request". No third option.
 *   · **Add to selection** — present but disabled, because the selection system
 *     is Phase 5. A button that pretends to add something to a list that does
 *     not exist is worse than a button that says why it is not ready.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  Monitor,
  Network,
  Printer,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  ImageOff,
  Loader2,
  Minus,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Wrench,
  ZoomIn,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  businessApi,
  COMPATIBILITY_COPY,
  type CompatibilityState,
  type ProductDetail,
  type PublicProduct,
} from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import { kindForCategory } from '../../lib/business/selection';
import { AddToSelectionButton } from './BusinessSelectionPanel';
import {
  BizCard,
  BizChip,
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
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

const STATE_ICONS: Record<CompatibilityState, LucideIcon> = {
  confirmed: ShieldCheck,
  recommended: Sparkles,
  needs_verification: CircleHelp,
};

/**
 * The gallery.
 *
 * Four media states from `SYSTEM_ARCHITECTURE.md` §4: photograph, sequence,
 * model still, and none. Only "none" exists today. This component states which
 * state it is in rather than silently rendering an empty box.
 */
const Gallery = ({ product }: { product: ProductDetail }) => {
  const [zoom, setZoom] = useState(false);
  const hasMedia = Boolean(product.primaryMediaId);
  const label = `Illustration placeholder for the ${product.name}. Product photograph not yet supplied.`;

  return (
    <div className="biz-detail-gallery">
      <div
        className={`biz-detail-plate ${hasMedia ? 'is-photo' : ''} ${zoom ? 'is-zoomed' : ''}`}
        role={hasMedia ? undefined : 'img'}
        aria-label={hasMedia ? undefined : label}
      >
        {hasMedia ? (
          // The product's own photograph — the live one the card showed. This
          // plate drew a placeholder over products that had pictures, so the
          // detail page looked exactly as empty as the catalogue card did.
          <img
            className="biz-detail-photo"
            src={`/api/business/products/photos/${product.primaryMediaId}`}
            alt={product.name}
            decoding="async"
          />
        ) : (
          <>
            <span className="biz-product-plate-grid" aria-hidden="true" />
            <Boxes className="biz-detail-plate-glyph" aria-hidden="true" />
            <span className="biz-product-plate-note">
              <ImageOff className="h-3 w-3" aria-hidden="true" />
              Image pending
            </span>
          </>
        )}
        {/* Zoom is offered only when there is a real image to zoom into. */}
        {hasMedia && (
          <button
            type="button"
            className="biz-detail-zoom"
            onClick={() => setZoom((value) => !value)}
            aria-pressed={zoom}
          >
            {zoom ? <Minus className="h-3.5 w-3.5" aria-hidden="true" /> : <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="sr-only">{zoom ? 'Zoom out' : 'Zoom in'}</span>
          </button>
        )}
      </div>

      <div className="biz-detail-thumbs">
        {hasMedia ? (
          <span className="biz-detail-thumb is-active" aria-current="true">
            <img src={`/api/business/products/photos/${product.primaryMediaId}`} alt="" aria-hidden="true" decoding="async" />
          </span>
        ) : (
          <span className="biz-detail-thumb is-active" aria-current="true">
            <Boxes className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">Placeholder image, selected</span>
          </span>
        )}
        <p className="biz-small">
          {hasMedia
            ? 'The photograph supplied for this product. Ask us for close-ups of any part of it.'
            : 'One drawn placeholder. No approved product photography exists for this item yet, so none is shown — and no stock picture stands in for it.'}
        </p>
      </div>
    </div>
  );
};

export const BusinessProductDetail = ({ publicId }: { publicId: string }) => {
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [allProducts, setAllProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [compat, setCompat] = useState<Array<{ name: string; state: CompatibilityState; label: string; explanation: string; basisLabel?: string; caveat?: string }>>([]);
  const [compatLoading, setCompatLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const [result, listResult] = await Promise.all([
        businessApi.product(publicId),
        businessApi.products(),
      ]);
      if (cancelled) return;
      if (listResult.ok) setAllProducts(listResult.data);
      if (!result.ok) {
        // A 404 is a real answer: either the product does not exist or it is not
        // published. Both read the same to a visitor, deliberately.
        if (result.status === 404) setNotFound(true);
        else setError(result.error);
        setLoading(false);
        return;
      }
      setProduct(result.data);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [publicId]);

  /**
   * Ask the server what this product pairs with.
   *
   * The pairs are built from the product's own category siblings, and the
   * *server* decides each state. The client never infers: it asks, and renders
   * the answer. A pair the server has no rule for comes back
   * `needs_verification`, which is exactly what should be shown.
   */
  useEffect(() => {
    if (!product || !allProducts.length) return;
    const siblings = allProducts
      .filter((entry) => entry.publicId !== product.publicId)
      .filter((entry) => entry.categoryId === product.categoryId
        || ['pos', 'software', 'printers'].includes(entry.categoryId))
      .slice(0, 4);
    if (!siblings.length) { setCompatLoading(false); return; }

    let cancelled = false;
    (async () => {
      const result = await businessApi.checkCompatibility(
        siblings.map((entry) => ({
          a: { type: 'product', id: product.publicId },
          b: { type: 'product', id: entry.publicId },
        })),
      );
      if (cancelled) return;
      if (result.ok) {
        setCompat(siblings.map((entry, index) => {
          const answer = result.data.results[index];
          return {
            name: entry.name,
            state: answer?.state || 'needs_verification',
            label: answer?.label || COMPATIBILITY_COPY.needs_verification.label,
            explanation: answer?.explanation || COMPATIBILITY_COPY.needs_verification.short,
            basisLabel: answer?.basisLabel,
            caveat: answer?.caveat,
          };
        }));
      }
      setCompatLoading(false);
    })();
    return () => { cancelled = true; };
  }, [product, allProducts]);

  const related = useMemo(
    () => (product ? allProducts.filter((entry) => entry.categoryId === product.categoryId && entry.publicId !== product.publicId).slice(0, 3) : []),
    [product, allProducts],
  );

  const services = useMemo(
    () => allProducts.filter((entry) => entry.categoryId === 'services').slice(0, 3),
    [allProducts],
  );

  if (loading) {
    return (
      <BizSection tone="white" label="Product">
        <BizContainer>
          <div className="flex items-center gap-2 text-[var(--biz-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span className="biz-body">Loading this product…</span>
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  if (notFound) {
    return (
      <BizSection tone="white" label="Product not found">
        <BizContainer>
          <div className="biz-empty-state">
            <CircleAlert className="h-7 w-7 text-[var(--biz-accent)]" aria-hidden="true" />
            <h1 className="biz-h2 mt-4">That product is not available</h1>
            <p className="biz-body mt-3">
              It may have been renamed, or it may not be published yet. Nothing is wrong with
              your connection.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <BizLinkButton to={businessPath('products')} variant="primary">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to the catalogue
              </BizLinkButton>
              <BizLinkButton to={businessPath('contact')} variant="secondary" inline>
                Ask us about it
              </BizLinkButton>
            </div>
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  if (error || !product) {
    return (
      <BizSection tone="white" label="Product">
        <BizContainer>
          <div className="biz-empty-state" role="status">
            <CircleAlert className="h-7 w-7 text-[var(--biz-accent)]" aria-hidden="true" />
            <h1 className="biz-h2 mt-4">This product could not be loaded</h1>
            <p className="biz-body mt-3">{error || 'The request did not finish.'}</p>
            <p className="biz-small mt-2">This is not a missing product — it is a request that did not complete.</p>
            <button type="button" className="biz-btn biz-btn--secondary mt-5" onClick={() => window.location.reload()}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  const hasSpecs = product.specFields.length > 0;
  const Icon = CATEGORY_ICONS[product.categoryId] ?? Boxes;

  return (
    <>
      {/* --- the product itself ----------------------------------------- */}
      <BizSection tone="white" label="Product">
        <BizContainer>
          <nav aria-label="Breadcrumb" className="biz-small mb-5">
            <a href={businessPath('products')} className="text-[var(--biz-accent)] underline underline-offset-4">
              Catalogue
            </a>
            <span aria-hidden="true" className="mx-2">/</span>
            <span>{product.name}</span>
          </nav>

          <div className="grid gap-8 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12">
            <Gallery product={product} />

            <div>
              {product.tagline && <p className="biz-eyebrow">{product.tagline}</p>}
              <h1 className="biz-h1 mt-2">{product.name}</h1>
              {product.summary && <p className="biz-lead mt-3">{product.summary}</p>}

              <div className="mt-5 flex flex-wrap items-center gap-2">
                {product.price ? (
                  <span className="biz-detail-price">{product.price.formatted}</span>
                ) : (
                  <span className="biz-detail-price biz-detail-price--request">Price on request</span>
                )}
                <BizChip>{hasSpecs ? 'Specifications confirmed' : 'Specifications pending'}</BizChip>
              </div>

              {/* The two actions the brief names, both live as of this phase. */}
              <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
                <BizLinkButton to={`${businessPath('quotations')}#request`} variant="primary">
                  Request a quotation
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </BizLinkButton>
                <AddToSelectionButton
                  publicId={product.publicId}
                  kind={kindForCategory(product.categoryId)}
                  name={product.name}
                />
              </div>
              <p className="biz-small mt-2">
                Selecting an item adds it to your selection so you can build a setup and ask
                for one written quotation. Nothing is ordered, and there is no payment step.
              </p>

              {product.warranty && (
                <p className="biz-body mt-4 flex gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--biz-accent)]" aria-hidden="true" />
                  <span><strong>Warranty:</strong> {product.warranty}</span>
                </p>
              )}
              {product.leadTime && (
                <p className="biz-body mt-2"><strong>Availability:</strong> {product.leadTime}</p>
              )}

              {product.description && (
                <div className="biz-detail-prose mt-6">
                  <p className="biz-body">{product.description}</p>
                </div>
              )}
            </div>
          </div>
        </BizContainer>
      </BizSection>

      {/* --- description, uses, specs, features ------------------------- */}
      <BizSection tone="light" label="Details">
        <BizContainer>
          <div className="grid gap-8 lg:grid-cols-[1fr_1fr] lg:gap-12">
            <div>
              {product.outcomes.length > 0 && (
                <>
                  <h2 className="biz-h3">What it is for</h2>
                  <ul className="mt-3 list-none space-y-2 p-0">
                    {product.outcomes.map((item) => (
                      <li key={item} className="biz-body flex gap-2">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--biz-accent)]" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {product.audience.length > 0 && (
                <>
                  <h2 className="biz-h3 mt-7">Who it suits</h2>
                  <ul className="mt-3 list-none space-y-2 p-0">
                    {product.audience.map((item) => (
                      <li key={item} className="biz-body flex gap-2">
                        <span aria-hidden="true" className="text-[var(--biz-accent)]">·</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {product.features.length > 0 && (
                <>
                  <h2 className="biz-h3 mt-7">Features</h2>
                  <ul className="mt-3 list-none space-y-2 p-0">
                    {product.features.map((item) => (
                      <li key={item} className="biz-body flex gap-2">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--biz-accent)]" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            {/* --- specifications -------------------------------------- */}
            <div>
              <h2 className="biz-h3">Technical specifications</h2>
              {hasSpecs ? (
                <div className="biz-spec-table mt-3">
                  <table>
                    <caption className="sr-only">Verified technical specifications for {product.name}</caption>
                    <tbody>
                      {product.specFields.map((field) => (
                        <tr key={field.key}>
                          <th scope="row">{field.label}</th>
                          <td>{field.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {product.sourceReference && (
                    <p className="biz-small mt-3">Source: {product.sourceReference}</p>
                  )}
                </div>
              ) : (
                <div className="biz-spec-pending mt-3">
                  <p className="biz-body">
                    <strong>No specifications are confirmed for this product yet.</strong>
                  </p>
                  <p className="biz-small mt-2">
                    Processor, memory, storage, connectivity, print speed, screen size and
                    compatibility are statements a customer cannot check before buying, so this
                    page does not guess at any of them. They appear once CodeRx has a sourced
                    figure for the actual model supplied.
                  </p>
                  <p className="biz-small mt-2">
                    Ask us for the specification of what would be supplied, and it will be put in
                    writing with your quotation.
                  </p>
                </div>
              )}

              {/* --- compatibility ------------------------------------- */}
              <h2 className="biz-h3 mt-7">Compatibility</h2>
              <p className="biz-small mt-1">
                Decided by CodeRx against a stored rule — not inferred from what category
                something is in.
              </p>
              {compatLoading ? (
                <p className="biz-small mt-3 flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Checking stated pairings…
                </p>
              ) : compat.length === 0 ? (
                <p className="biz-small mt-3">
                  No pairings have been stated for this product. Ask us and we will confirm what
                  works with it before anything is quoted.
                </p>
              ) : (
                <ul className="mt-3 list-none space-y-2 p-0">
                  {compat.map((entry) => {
                    const StateIcon = STATE_ICONS[entry.state];
                    return (
                      <li key={entry.name} className={`biz-compat biz-compat--${entry.state}`}>
                        <div className="flex items-start gap-2">
                          <StateIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <div>
                            <p className="biz-body">
                              <strong>{entry.name}</strong> — {entry.label}
                            </p>
                            <p className="biz-small mt-0.5">{entry.explanation}</p>
                            {entry.basisLabel && <p className="biz-small mt-0.5 italic">{entry.basisLabel}.</p>}
                            {entry.caveat && <p className="biz-small mt-0.5">{entry.caveat}</p>}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </BizContainer>
      </BizSection>

      {/* --- related ---------------------------------------------------- */}
      {(related.length > 0 || services.length > 0) && (
        <BizSection tone="white" label="Related">
          <BizContainer>
            {related.length > 0 && (
              <>
                <h2 className="biz-h2">From the same category</h2>
                <ul className="mt-6 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
                  {related.map((entry, index) => (
                    <BizReveal as="li" key={entry.publicId} delay={index * 0.04}>
                      <BizCard interactive className="flex h-full flex-col">
                        {entry.primaryMediaId ? (
                          <div className="biz-product-plate biz-product-plate--photo">
                            <img
                              src={`/api/business/products/photos/${entry.primaryMediaId}`}
                              alt={entry.name}
                              loading="lazy"
                              decoding="async"
                            />
                          </div>
                        ) : (
                          <div className="biz-product-plate" role="img" aria-label={`Illustration placeholder for the ${entry.name}.`}>
                            <span className="biz-product-plate-grid" aria-hidden="true" />
                            <Icon className="biz-product-plate-glyph" aria-hidden="true" />
                            <span className="biz-product-plate-note">Image pending</span>
                          </div>
                        )}
                        <h3 className="biz-h3 mt-3">{entry.name}</h3>
                        {entry.summary && <p className="biz-body mt-1.5 flex-1">{entry.summary}</p>}
                        <a href={`${businessPath('products')}/${entry.publicId}`} className="biz-cat-link mt-3">
                          View details
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </a>
                      </BizCard>
                    </BizReveal>
                  ))}
                </ul>
              </>
            )}

            {services.length > 0 && (
              <>
                <h2 className="biz-h2 mt-10">Services that go with it</h2>
                <p className="biz-body mt-2">
                  Supplying a device is the easy part. These are the services that put it into
                  service and keep it there.
                </p>
                <ul className="mt-5 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
                  {services.map((entry) => (
                    <li key={entry.publicId}>
                      <BizCard interactive className="h-full">
                        <div className="flex items-start gap-2">
                          <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-[var(--biz-accent)]" aria-hidden="true" />
                          <h3 className="biz-h3">{entry.name}</h3>
                        </div>
                        {entry.summary && <p className="biz-body mt-1.5">{entry.summary}</p>}
                        <a href={`${businessPath('products')}/${entry.publicId}`} className="biz-cat-link mt-3">
                          About this service
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </a>
                      </BizCard>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </BizContainer>
        </BizSection>
      )}
    </>
  );
};
