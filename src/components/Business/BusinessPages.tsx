/**
 * CodeRx Business Solutions — the pages that are real in this phase.
 *
 * Content comes from `src/data/business.ts`, which names the booklet page for
 * every list. Nothing is invented, and nothing is priced: the booklet is stamped
 * "QUOTATION DRAFT · PRICES & TERMS TO CONFIRM" and contains no filled figure.
 *
 * The three pages whose *feature* does not exist yet — Products, Build Your
 * Setup, My Quotations — render `BusinessPlanned`, which states plainly what is
 * coming. A link that goes nowhere, or a stub that looks like a working product
 * list, would both be worse than an honest sign.
 */
import { ArrowRight, Boxes, Mail, Phone, ScanLine } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  BUSINESS_NAME,
  BUSINESS_OFFERINGS,
  BUSINESS_PACKAGES,
  BUSINESS_PARENT,
  BUSINESS_POS_DEVICES,
  BUSINESS_PROCESS,
  BUSINESS_PROMISES,
  BUSINESS_SEGMENTS,
  BUSINESS_SERVICES,
  BUSINESS_SETUP_INTRO,
  BUSINESS_SOFTWARE_EDITIONS,
} from '../../data/business';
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

const OFFERING_ICONS: Record<string, LucideIcon> = {
  software: Boxes,
  pos: ScanLine,
  computers: Boxes,
  printers: Boxes,
  networking: Boxes,
  support: Boxes,
};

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

/** ---------------------------------------------------------------------------
 * Solutions — the six categories (page 2), the software editions (page 4), the
 * POS devices (page 5) and the packages (page 9).
 * ------------------------------------------------------------------------- */
export const BusinessSolutionsPage = () => (
  <>
    <BizSection tone="light" wash label="Solutions">
      <BizContainer>
        <BizSectionHeading
          level={1}
          eyebrow="Solutions"
          title="What we offer, and what we do with it."
          lead="One partner for software, hardware and support. Each category is supplied, configured and supported by the same team."
        />
      </BizContainer>
    </BizSection>

    <BizSection tone="white" label="Categories">
      <BizContainer>
        <ul className="grid list-none gap-4 p-0 sm:grid-cols-2">
          {BUSINESS_OFFERINGS.map((offering, index) => {
            const Icon = OFFERING_ICONS[offering.id] ?? Boxes;
            return (
              <BizReveal as="li" key={offering.id} delay={Math.min(index, 6) * 0.05}>
                <BizCard interactive className="h-full">
                  <span className="grid h-11 w-11 place-items-center rounded-xl border border-[var(--biz-line)] bg-[var(--biz-band)]">
                    <Icon className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
                  </span>
                  <h2 className="biz-h3 mt-4">{offering.title}</h2>
                  <p className="biz-body mt-2">{offering.summary}</p>
                  <ul className="mt-3 list-none space-y-1 p-0">
                    {offering.includes.map((item) => (
                      <li key={item} className="biz-small flex gap-2">
                        <span aria-hidden="true" className="text-[var(--biz-accent)]">·</span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </BizCard>
              </BizReveal>
            );
          })}
        </ul>
        <p className="biz-small mt-6">
          Product models, prices and availability are confirmed in your quotation. We do not publish
          a price, a specification or a compatibility claim we have not confirmed.
        </p>
      </BizContainer>
    </BizSection>

    {/* Page 4 — the five software editions, names only. */}
    <BizSection tone="light" label="Business software editions">
      <BizContainer>
        <BizSectionHeading
          eyebrow="Business software"
          title="Less paperwork. Better control. Smarter decisions."
          lead="Five editions are being prepared. They are named here; their prices are confirmed in your quotation."
        />
        <ul className="mt-7 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_SOFTWARE_EDITIONS.map((edition) => (
            <li
              key={edition.id}
              className="flex items-center justify-between rounded-xl border border-[var(--biz-line)] bg-[var(--biz-surface)] px-4 py-3"
            >
              <span className="text-[0.9rem] font-semibold text-[var(--biz-text)]">{edition.name}</span>
              <span className="biz-small text-[0.72rem] uppercase tracking-[0.1em]">Request price</span>
            </li>
          ))}
        </ul>
      </BizContainer>
    </BizSection>

    {/* Page 5 — the six POS device categories. */}
    <BizSection tone="white" label="POS devices">
      <BizContainer>
        <BizSectionHeading
          eyebrow="POS devices"
          title="Everything for a fast, reliable checkout counter."
          lead="The devices a counter needs, from till to receipt."
        />
        <ul className="mt-7 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_POS_DEVICES.map((device) => (
            <li
              key={device}
              className="flex items-center justify-between rounded-xl border border-[var(--biz-line)] bg-[var(--biz-band)] px-4 py-3"
            >
              <span className="text-[0.9rem] font-semibold text-[var(--biz-text)]">{device}</span>
              <span className="biz-small text-[0.72rem] uppercase tracking-[0.1em]">Request price</span>
            </li>
          ))}
        </ul>
      </BizContainer>
    </BizSection>

    {/* Page 9 — the three packages, labelled proposed exactly as the booklet
        labels them. */}
    <BizSection tone="light" label="Business packages">
      <BizContainer>
        <BizSectionHeading
          eyebrow="Business packages"
          title="Everything your business needs. In one place."
          lead="Three packages are being prepared. Their contents are proposed and their terms are still to be confirmed."
        />
        <ul className="mt-7 grid list-none gap-4 p-0 sm:grid-cols-3">
          {BUSINESS_PACKAGES.map((pack) => (
            <BizCard key={pack.id} className="h-full">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="biz-h3">{pack.name}</h3>
                <BizChip>Proposed</BizChip>
              </div>
              <p className="biz-body mt-3">{pack.contents}</p>
              <p className="biz-small mt-3">Package price, installation, delivery and warranty: to be confirmed.</p>
            </BizCard>
          ))}
        </ul>
        <div className="mt-8">
          <BizPageLink page="contact" variant="primary">
            Request a quotation
          </BizPageLink>
        </div>
      </BizContainer>
    </BizSection>
  </>
);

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
          title="Tell us, choose, quotation, get equipped."
          lead="Nothing is ordered by clicking. A selection is an enquiry, and every quotation is prepared and sent in writing."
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
          <h2 className="biz-h2">Why the quotation comes first</h2>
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
 * It carries no form yet: the quotation request form is Phase 5 work, and a form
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
          <BizSectionHeading
            level={1}
            eyebrow="Contact"
            title="Let's get your business ready for more."
            lead="Tell us about the business, the space and what you need it to do. We will come back with a proposed setup and a written quotation."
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
              A request for a quotation is an enquiry, not an order. Nothing is charged here, and no
              card details are ever collected.
            </p>
          </div>
        </BizContainer>
      </BizSection>
    </>
  );
};

/** ---------------------------------------------------------------------------
 * Planned pages — Products, Build Your Setup, My Quotations.
 *
 * Their feature does not exist yet. Rather than hiding the navigation entry or
 * faking the screen, the page states what it will do and offers the route that
 * works today. When the feature lands this component is replaced; no navigation
 * change is needed.
 * ------------------------------------------------------------------------- */
const PLANNED_COPY: Partial<Record<BusinessPageId, { title: string; body: string; willDo: string[] }>> = {
  products: {
    title: 'The catalogue is being prepared.',
    body: 'This is where the product catalogue will live: the software editions, POS devices, computers, printers and networking the booklet lists, each with only the specifications and compatibility we have confirmed.',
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
    title: 'Quotation tracking is coming.',
    body: 'Once you have asked for a quotation, this is where you will follow it: what was quoted, what it is waiting on, and what happens next. Requesting a quotation never needs an account.',
    willDo: [
      'Follow a quotation from request to answer',
      'Open a quotation sent to you by link',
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
            <p className="biz-h3">In the meantime, we can quote your setup directly.</p>
            <BizLinkButton to={businessPath('contact')} variant="primary" inline={false}>
              Request a quotation
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </BizLinkButton>
          </div>
        </BizContainer>
      </BizSection>
    </>
  );
};
