/**
 * CodeRx Business Solutions — the pages that are real in this phase.
 *
 * Content comes from `src/data/business.ts`, which names the booklet page for
 * every list. Nothing is invented, and nothing is priced: the booklet is stamped
 * "QUOTATION DRAFT · PRICES & TERMS TO CONFIRM" and contains no filled figure.
 *
 * The three pages whose *feature* does not exist yet — Products, Build Your
 * Setup, My Price Enquiries — render `BusinessPlanned`, which states plainly what is
 * coming. A link that goes nowhere, or a stub that looks like a working product
 * list, would both be worse than an honest sign.
 */
import { ArrowLeft, ArrowRight, Boxes, Loader2, Mail, Monitor, Network, Phone, Printer, RotateCcw, ScanLine, Wrench } from 'lucide-react';
import { useMemo } from 'react';
import {
  BUSINESS_NAME,
  BUSINESS_PARENT,
  BUSINESS_PROCESS,
  BUSINESS_PROMISES,
  BUSINESS_SEGMENTS,
  BUSINESS_SERVICES,
  BUSINESS_SETUP_INTRO,
} from '../../data/business';
import type { PublicCategory } from '../../lib/business/api';
import { PublicProductPhoto } from './PublicProductPhoto';
import { usePublicCatalogue } from './usePublicCatalogue';
import { getLink } from '../../data/editorSchema';
import { businessPath, businessPage, type BusinessPageId } from '../../lib/business/routes';
import {
  BizCard,
  BizChip,
  BizContainer,
  BizLinkButton,
  BizPageLink,
  BizReveal,
  BizSection,
  BizSectionHeading,
} from './BizPrimitives';

const CATEGORY_ICONS: Record<string, typeof Boxes> = {
  software: Boxes,
  pos: ScanLine,
  computers: Monitor,
  printers: Printer,
  networking: Network,
  packages: Boxes,
  services: Wrench,
};

const categoryIcon = (category: PublicCategory) => CATEGORY_ICONS[category.slug] || Boxes;

/** ---------------------------------------------------------------------------
 * Businesses — the ten segments (booklet page 3).
 * ------------------------------------------------------------------------- */
export const BusinessBusinessesPage = () => (
  <>
    <BizSection tone="light" wash label="Businesses we serve">
      <BizContainer>
        <BizSectionHeading
          level={1}
          eyebrow="Businesses"
          title="Technology built for every kind of business."
          lead={`${BUSINESS_NAME} sets up businesses that cannot afford to be offline: a counter that stops is a queue, and a pharmacy that stops is worse.`}
        />
      </BizContainer>
    </BizSection>

    <BizSection tone="white" label="Sectors">
      <BizContainer>
        <ul className="grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_SEGMENTS.map((segment, index) => (
            <BizReveal as="li" key={segment.id} delay={Math.min(index, 6) * 0.04}>
              <BizCard className="h-full">
                <h2 className="biz-h3">{segment.label}</h2>
                <p className="biz-body mt-2">
                  Software, devices, printing and network, set up and supported as one system.
                </p>
              </BizCard>
            </BizReveal>
          ))}
        </ul>
        <p className="biz-small mt-6">
          We do not publish a standard package per sector. What a business needs depends on its
          size, its space and the way it trades, so the setup is planned with you and then quoted.
        </p>
      </BizContainer>
    </BizSection>

    <BizSection tone="light" label="Next step">
      <BizContainer>
        <div className="flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
          <p className="biz-h3">Tell us about your business and we will plan the setup with you.</p>
          <BizPageLink page="contact" variant="primary" inline={false}>
            Contact us
          </BizPageLink>
        </div>
      </BizContainer>
    </BizSection>
  </>
);

/**
 * Solutions — category and product content comes from the same public PHANTOM
 * products as the homepage and product browser. The page intentionally contains
 * no local list of software editions, POS models, packages, or product counts.
 */
export const BusinessSolutionsPage = () => {
  const { products, categories: allCategories, loading, enriching, error, catalogue } = usePublicCatalogue();
  const galleryUnavailable = Boolean(catalogue && !catalogue.media.galleryAvailable);
  const productCategoryIds = new Set(products.map((product) => product.categoryId));
  const categories = allCategories.filter((category) => productCategoryIds.has(category.id));
  const featuredProducts = useMemo(() => [...products]
    .sort((a, b) => Number(b.publicId === 'biz-hw-touch-pos-terminal') - Number(a.publicId === 'biz-hw-touch-pos-terminal'))
    .slice(0, 8), [products]);

  const productCounts = useMemo(() => products.reduce<Record<string, number>>((counts, product) => {
    counts[product.categoryId] = (counts[product.categoryId] || 0) + 1;
    return counts;
  }, {}), [products]);

  return (
    <>
      <BizSection tone="light" wash label="Solutions">
        <BizContainer>
          <BizSectionHeading
            level={1}
            eyebrow="Solutions · PHANTOM products"
            title="Explore what is published."
            lead="Categories, product details, photographs, specifications and confirmed prices are read from PHANTOM. New publications appear here automatically."
          />
          {!loading && !error && <p className="biz-small mt-5">{products.length} published products{enriching ? ' · Loading category and media details…' : ` across ${categories.length} active product categories.`}</p>}
        </BizContainer>
      </BizSection>

      {error ? (
        <BizSection tone="white" label="Published products unavailable">
          <BizContainer>
            <div className="biz-empty-state" role="status">
              <h2 className="biz-h3">The published products could not be reached.</h2>
              <p className="biz-body mt-2">{error}</p>
              <button type="button" className="biz-btn biz-btn--secondary mt-5" onClick={() => window.location.reload()}><RotateCcw aria-hidden="true" /> Try again</button>
            </div>
          </BizContainer>
        </BizSection>
      ) : loading ? (
        <BizSection tone="white" label="Loading published products">
          <BizContainer><p className="biz-body flex items-center gap-2" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading PHANTOM publications…</p></BizContainer>
        </BizSection>
      ) : products.length === 0 ? (
        <BizSection tone="white" label="No published products">
          <BizContainer><p className="biz-body" role="status">No products are currently published. This page will fill in as products are published in PHANTOM.</p></BizContainer>
        </BizSection>
      ) : (
        <>
          <BizSection tone="white" label="Published categories">
            <BizContainer>
              {enriching && categories.length === 0 ? (
                <p className="biz-body" role="status">Products are ready. Loading their category details…</p>
              ) : <ul className="grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
                {categories.map((category, index) => {
                  const Icon = categoryIcon(category);
                  return (
                    <BizReveal as="li" key={category.id} delay={Math.min(index, 6) * 0.04}>
                      <BizCard interactive className="h-full" id={`solution-${category.id}`}>
                        <span className="grid h-11 w-11 place-items-center rounded-xl border border-[var(--biz-line)] bg-[var(--biz-band)]"><Icon className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" /></span>
                        <h2 className="biz-h3 mt-4">{category.name}</h2>
                        {category.intro && <p className="biz-body mt-2">{category.intro}</p>}
                        <p className="biz-small mt-3">{productCounts[category.id]} published product{productCounts[category.id] === 1 ? '' : 's'}</p>
                        <a className="biz-home-product-link mt-3 inline-flex" href={`${businessPath('products')}#cat-${encodeURIComponent(category.id)}`}>Explore category <ArrowRight aria-hidden="true" /></a>
                      </BizCard>
                    </BizReveal>
                  );
                })}
              </ul>}
            </BizContainer>
          </BizSection>

          <BizSection tone="light" label="Published products">
            <BizContainer>
              <BizSectionHeading eyebrow="From PHANTOM" title="Products with their verified details." lead="Each item links to its published detail page. Media and specifications appear only when PHANTOM has published them." />
              <ul className="biz-solutions-products mt-8">
                {featuredProducts.map((product) => {
                  const category = categories.find((entry) => entry.id === product.categoryId);
                  const photo = product.photos?.find((entry) => entry.isPrimary) || product.photos?.[0];
                  return (
                    <li key={product.publicId}>
                      <PublicProductPhoto name={product.name} photo={photo} href={`${businessPath('products')}/${encodeURIComponent(product.publicId)}`} mediaUnavailable={galleryUnavailable} />
                      <div><p className="biz-eyebrow">{category?.name || 'Published product'}</p><h2 className="biz-h3 mt-1"><a href={`${businessPath('products')}/${encodeURIComponent(product.publicId)}`}>{product.name}</a></h2>{product.summary && <p className="biz-body mt-2">{product.summary}</p>}</div>
                      <span className={`biz-product-price${product.price ? '' : ' biz-product-price--request'}`}>{product.price?.formatted || 'Price on request'}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-7"><BizLinkButton to={businessPath('products')} variant="primary">Browse all {products.length} published products <ArrowRight aria-hidden="true" /></BizLinkButton></div>
            </BizContainer>
          </BizSection>
        </>
      )}
    </>
  );
};

/** ---------------------------------------------------------------------------
 * Services — the six services and the four-step process (page 10).
 * ------------------------------------------------------------------------- */
export const BusinessServicesPage = () => (
  <>
    <BizSection tone="light" wash label="Professional services">
      <BizContainer>
        <BizSectionHeading
          level={1}
          eyebrow="Services"
          title="We help you put your business technology to work."
          lead="These are the services that put equipment into service and keep it there."
        />
      </BizContainer>
    </BizSection>

    <BizSection tone="white" label="The six services">
      <BizContainer>
        <ol className="grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_SERVICES.map((service, index) => (
            <BizReveal as="li" key={service.id} delay={Math.min(index, 6) * 0.05}>
              <BizCard className="h-full">
                <span className="biz-num text-[0.7rem] font-extrabold tracking-[0.18em] text-[var(--biz-accent)]">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h2 className="biz-h3 mt-2">{service.title}</h2>
                <p className="biz-body mt-2">{service.summary}</p>
              </BizCard>
            </BizReveal>
          ))}
        </ol>
      </BizContainer>
    </BizSection>

    <BizSection tone="light" label="The four-step process">
      <BizContainer>
        <BizSectionHeading
          eyebrow="How it works"
          title="Tell us, choose, receive a price offer, get equipped."
          lead="Nothing is ordered by clicking. A selection is an enquiry, and every price offer is prepared and sent in writing."
        />
        <ol className="mt-8 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-4">
          {BUSINESS_PROCESS.map((step, index) => (
            <li key={step.id} className="rounded-xl border border-[var(--biz-line)] p-4">
              <span className="biz-num text-[0.7rem] font-extrabold tracking-[0.18em] text-[var(--biz-accent)]">
                {String(index + 1).padStart(2, '0')}
              </span>
              <h3 className="biz-h3 mt-2">{step.title}</h3>
              <p className="biz-body mt-1">{step.summary}</p>
            </li>
          ))}
        </ol>
      </BizContainer>
    </BizSection>
  </>
);

/** ---------------------------------------------------------------------------
 * About — the division and its parent.
 * ------------------------------------------------------------------------- */
export const BusinessAboutPage = () => (
  <>
    <BizSection tone="light" wash label="About the division">
      <BizContainer>
        <div className="max-w-3xl">
          <p className="biz-eyebrow">About</p>
          <h1 className="biz-display mt-3">One organisation, a dedicated commercial division.</h1>
          <p className="biz-lead mt-5">
            {BUSINESS_NAME} is the business technology division of {BUSINESS_PARENT}. The Society
            builds software and systems; the division puts them into businesses — supplied,
            installed and supported.
          </p>
        </div>
      </BizContainer>
    </BizSection>

    <BizSection tone="white" label="How the division works">
      <BizContainer>
        <div className="grid gap-4 sm:grid-cols-3">
          {BUSINESS_PROMISES.map((promise) => (
            <BizCard key={promise} className="h-full">
              <p className="biz-body">{promise}</p>
            </BizCard>
          ))}
        </div>

        <div className="mt-10 max-w-3xl">
          <h2 className="biz-h2">Why the price review comes first</h2>
          <p className="biz-body mt-3">
            A business setup is not a product on a shelf. The right devices depend on the space, the
            software depends on how the business trades, and the network depends on both. Publishing
            a price before any of that is known would either be wrong or be a guess dressed as a
            fact — so the division quotes each setup individually, in writing, and confirms what is
            compatible before anything is agreed.
          </p>
          <div className="mt-6">
            <BizPageLink page="contact" variant="primary">
              Talk to us about your business
            </BizPageLink>
          </div>
        </div>
      </BizContainer>
    </BizSection>
  </>
);

/** ---------------------------------------------------------------------------
 * Contact — a real route to the Society's published channels.
 *
 * It carries no form yet: the price enquiry form is Phase 5 work, and a form
 * that posts nowhere is exactly the misleading interface this phase forbids. The
 * address and phone number are the same ones the booklet prints (053 734 5524),
 * read from the published site content so they only live in one place.
 * ------------------------------------------------------------------------- */
export const BusinessContactPage = ({ links }: { links?: Record<string, string> }) => {
  const email = getLink(links, 'footer.email', 'coderxsociety@gmail.com');
  const phoneOne = getLink(links, 'footer.phoneOne', '');
  const phoneTwo = getLink(links, 'footer.phoneTwo', '');
  const whatsapp = getLink(links, 'footer.whatsapp', '');

  return (
    <>
      <BizSection tone="light" wash label="Contact">
        <BizContainer>
          <BizLinkButton to={businessPath('home')} variant="quiet" inline className="mb-5">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Business Home
          </BizLinkButton>
          <BizSectionHeading
            level={1}
            eyebrow="Contact"
            title="Let's get your business ready for more."
            lead="Tell us about the business, the space and what you need it to do. We will come back with a proposed setup and a written price offer."
          />
        </BizContainer>
      </BizSection>

      <BizSection tone="white" label="Ways to reach us">
        <BizContainer>
          <div className="grid gap-4 sm:grid-cols-2">
            <BizCard className="h-full">
              <Mail className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
              <h2 className="biz-h3 mt-3">Email</h2>
              <p className="biz-body mt-2">
                The most reliable way to send a requirement, a plan or a photograph of the space.
              </p>
              <div className="mt-4">
                <BizLinkButton
                  to={`mailto:${email}?subject=${encodeURIComponent('Business Solutions enquiry')}`}
                  variant="secondary"
                  inline
                >
                  {email}
                </BizLinkButton>
              </div>
            </BizCard>

            <BizCard className="h-full">
              <Phone className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
              <h2 className="biz-h3 mt-3">Phone and WhatsApp</h2>
              <p className="biz-body mt-2">
                For a quick conversation about what a setup would involve.
              </p>
              <ul className="mt-4 list-none space-y-2 p-0">
                {[phoneOne, phoneTwo].filter(Boolean).map((phone) => (
                  <li key={phone}>
                    <a
                      className="biz-body underline decoration-[var(--biz-accent)] underline-offset-4"
                      href={`tel:${phone.replace(/[^\d+]/g, '')}`}
                    >
                      {phone}
                    </a>
                  </li>
                ))}
                {whatsapp && (
                  <li>
                    <a
                      className="biz-body underline decoration-[var(--biz-accent)] underline-offset-4"
                      href={whatsapp}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Message on WhatsApp
                    </a>
                  </li>
                )}
                {!phoneOne && !phoneTwo && !whatsapp && (
                  <li className="biz-small">Phone numbers are published in the site footer.</li>
                )}
              </ul>
            </BizCard>
          </div>

          <div className="mt-8">
            <BizChip>No payment is ever taken on this site</BizChip>
            <p className="biz-small mt-3 max-w-2xl">
              Asking Price is an enquiry, not an order. Nothing is charged here, and no
              card details are ever collected.
            </p>
          </div>
        </BizContainer>
      </BizSection>
    </>
  );
};

/** ---------------------------------------------------------------------------
 * Planned pages — Products, Build Your Setup, My Price Enquiries.
 *
 * Their feature does not exist yet. Rather than hiding the navigation entry or
 * faking the screen, the page states what it will do and offers the route that
 * works today. When the feature lands this component is replaced; no navigation
 * change is needed.
 * ------------------------------------------------------------------------- */
const PLANNED_COPY: Partial<Record<BusinessPageId, { title: string; body: string; willDo: string[] }>> = {
  products: {
    title: 'Products are being prepared.',
    body: 'This is where the products will live: the software editions, POS devices, computers, printers and networking the booklet lists, each with only the specifications and compatibility we have confirmed.',
    willDo: [
      'Browse confirmed products and variants',
      'See compatibility we have verified, never a guess',
      'Request a price for anything not published',
    ],
  },
  setup: {
    title: 'The Setup Studio is in development.',
    body: BUSINESS_SETUP_INTRO.body,
    willDo: [...BUSINESS_SETUP_INTRO.steps],
  },
  quotations: {
    title: 'Price enquiry tracking is coming.',
    body: 'Once you have sent a price enquiry, follow its status and next steps here. Asking Price never needs an account.',
    willDo: [
      'Follow a price enquiry from request to answer',
      'View a price offer sent to you by link',
      'Accept or decline without any online payment',
    ],
  },
};

export const BusinessPlannedPage = ({ page }: { page: BusinessPageId }) => {
  const definition = businessPage(page);
  const copy = PLANNED_COPY[page] ?? {
    title: 'This page is being prepared.',
    body: 'This part of the division is not open yet.',
    willDo: [],
  };
  return (
    <>
      <BizSection tone="light" wash label={definition.label}>
        <BizContainer>
          <div className="max-w-3xl">
            <p className="biz-eyebrow">{definition.label}</p>
            <h1 className="biz-display mt-3">{copy.title}</h1>
            <p className="biz-lead mt-5">{copy.body}</p>
            <div className="mt-5">
              <BizChip>Not yet open</BizChip>
            </div>
          </div>
        </BizContainer>
      </BizSection>

      <BizSection tone="white" label="What this page will do">
        <BizContainer>
          {copy.willDo.length > 0 && (
            <>
              <h2 className="biz-h2">What it will do</h2>
              <ul className="mt-5 list-none space-y-2 p-0">
                {copy.willDo.map((item) => (
                  <li key={item} className="biz-body flex gap-3">
                    <span aria-hidden="true" className="text-[var(--biz-accent)]">—</span>
                    {item}
                  </li>
                ))}
              </ul>
            </>
          )}

          <hr className="biz-rule my-8" />

          <div className="flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
            <p className="biz-h3">In the meantime, we can price your setup directly.</p>
            <BizLinkButton to={businessPath('contact')} variant="primary" inline={false}>
              Ask Price
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </BizLinkButton>
          </div>
        </BizContainer>
      </BizSection>
    </>
  );
};
