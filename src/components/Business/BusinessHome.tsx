/**
 * CodeRx Business Solutions — the landing page.
 *
 * Six bands, in the order this phase specifies, with the content now drawn from
 * the booklet itself (`src/data/business.ts` names the page for every list).
 *
 * This is the foundation the cinematic pass will dress in Phase 3, so the
 * structure is deliberately plain: real headings, real links, real text, and one
 * reserved plate where the floating technology ecosystem will go. Nothing is a
 * stock photograph — the booklet's own image notes record that its photographs
 * are representative and not permission-checked, so the division does not ship
 * them yet.
 */
import {
  ArrowRight,
  Boxes,
  Check,
  Monitor,
  Network,
  Printer,
  ScanLine,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  BUSINESS_CLOSING,
  BUSINESS_ENQUIRY_NOTICE,
  BUSINESS_NAME,
  BUSINESS_OFFERINGS,
  BUSINESS_PACKAGES,
  BUSINESS_PARENT,
  BUSINESS_PROCESS,
  BUSINESS_PROMISES,
  BUSINESS_SEGMENTS,
  BUSINESS_SERVICES,
  BUSINESS_SETUP_INTRO,
  BUSINESS_SLOGAN,
  BUSINESS_SOFTWARE_EDITIONS,
} from '../../data/business';
import { businessPath } from '../../lib/business/routes';
import { BusinessEcosystem } from './BusinessEcosystem';
import { BusinessProducts } from './BusinessProducts';
import {
  BizCard,
  BizChip,
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
  BizSectionHeading,
} from './BizPrimitives';

/** One icon per offering, keyed by the ids in `business.ts`. */
const OFFERING_ICONS: Record<string, LucideIcon> = {
  software: Boxes,
  pos: ScanLine,
  computers: Monitor,
  printers: Printer,
  networking: Network,
  support: Wrench,
};

export const BusinessHome = () => (
  <>
    {/* 1 — Hero. Booklet page 1: "START SMART AND SIMPLE", the division name,
        and the five cover words POS · COMPUTERS · PRINTERS · NETWORK · SUPPORT.
        The plate is the reserved region for the Phase 3 ecosystem. */}
    <BizSection tone="light" wash label="Introduction">
      <BizContainer>
        <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
          <div>
            {/* The booklet's own cover line, kept: it is content, not decoration. */}
            <p className="biz-eyebrow">
              {BUSINESS_NAME} · {BUSINESS_SLOGAN}
            </p>
            {/* The headline says what the division actually is. No promise of
                profit, no "guaranteed" anything — just the scope of the work. */}
            <h1 className="biz-display mt-3">
              Every piece of technology a business runs on.
            </h1>
            <p className="biz-lead mt-5">
              Software, tills, computers, printing and the network that carries
              them — supplied, installed and supported as one working setup. As
              the commercial division of {BUSINESS_PARENT}, we quote every setup
              in writing before anything is agreed.
            </p>
            {/* The routes into the offer: the departments, the 3D room, and the
                studio. All are enquiry paths — nothing here buys anything.

                The showroom is *first*, because it is the thing the division is
                selling by showing. It was previously absent from this hero and from
                the navigation entirely, which left the whole room reachable only from
                one quiet button on the quotation page. */}
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <BizLinkButton to={businessPath('showroom')} variant="primary">
                Enter the showroom
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </BizLinkButton>
              <BizLinkButton to={businessPath('solutions')} variant="secondary">
                Explore solutions
              </BizLinkButton>
              <BizLinkButton to={businessPath('setup')} variant="quiet" inline>
                Build your setup
              </BizLinkButton>
            </div>
            <p className="biz-small mt-5">
              No account needed to browse or to ask for a quotation. Nothing on
              this site is purchased online.
            </p>
          </div>

          {/* The ecosystem. The one dark surface in the whole division: a
              counter of the twelve devices a complete setup is made of, on the
              same #040704 ground the Society hero uses for its brand panel. */}
          <BusinessEcosystem />
        </div>
      </BizContainer>
    </BizSection>

    {/* 2 — Discover by business type. Booklet page 3, ten segments. Stated as
        who is served; no package and no promise per segment. */}
    <BizSection tone="white" id="businesses" label="Discover by business type">
      <BizContainer>
        <BizSectionHeading
          eyebrow="Who we serve"
          title="Technology built for every kind of business."
          lead="The same discipline applies whatever the counter sells. These are the kinds of business we set up for."
        />
        {/* Each segment carries what that kind of business actually needs, and
            the categories it draws on. The category chips are links into
            Solutions with an anchor, so "Pharmacy" leads somewhere real rather
            than to a page that says "coming soon". No sector gets its own
            invented package — the booklet does not define one. */}
        <ul className="mt-9 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_SEGMENTS.map((segment, index) => (
            <BizReveal as="li" key={segment.id} delay={Math.min(index, 6) * 0.04}>
              <BizCard interactive className="flex h-full flex-col">
                <h3 className="biz-h3">{segment.label}</h3>
                <p className="biz-body mt-2 flex-1">{segment.need}</p>
                <ul className="mt-3 flex list-none flex-wrap gap-1.5 p-0">
                  {segment.categories.map((categoryId) => {
                    const offering = BUSINESS_OFFERINGS.find((entry) => entry.id === categoryId);
                    if (!offering) return null;
                    return (
                      <li key={categoryId}>
                        <a
                          href={`${businessPath('solutions')}#${offering.id}`}
                          className="biz-segment-chip"
                        >
                          {offering.title}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </BizCard>
            </BizReveal>
          ))}
        </ul>
      </BizContainer>
    </BizSection>

    {/* 3 — Explore solutions. Booklet page 2: six categories, each with the
        booklet's own strap line. */}
    <BizSection tone="light" id="solutions">
      <BizContainer>
        <BizSectionHeading
          eyebrow="What we offer"
          title="One partner. Software, hardware and support."
          lead="Each category is supplied, configured and supported by the same team, so the pieces are expected to work together."
        />
        <ul className="mt-9 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_OFFERINGS.map((offering, index) => {
            const Icon = OFFERING_ICONS[offering.id] ?? Boxes;
            return (
              <BizReveal as="li" key={offering.id} delay={Math.min(index, 6) * 0.05}>
                {/* The id is the anchor every segment chip links to, so
                    "Pharmacy → POS Devices" lands on the POS Devices card. */}
                <BizCard interactive className="h-full" id={offering.id}>
                  <span className="grid h-11 w-11 place-items-center rounded-xl border border-[var(--biz-line)] bg-[var(--biz-band)]">
                    <Icon className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
                  </span>
                  <h3 className="biz-h3 mt-4">{offering.title}</h3>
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

        {/* The five software editions the booklet names (page 4), shown as names
            only. Their prices on page 4 are placeholders, so the only honest
            label is the one below. */}
        <div className="mt-8">
          <p className="biz-eyebrow">Business software editions</p>
          <ul className="mt-3 flex flex-wrap list-none gap-2 p-0">
            {BUSINESS_SOFTWARE_EDITIONS.map((edition) => (
              <li
                key={edition.id}
                className="rounded-full border border-[var(--biz-line)] bg-[var(--biz-band)] px-3.5 py-1.5 text-[0.8125rem] font-semibold text-[var(--biz-text)]"
              >
                {edition.name}
              </li>
            ))}
          </ul>
          <p className="biz-small mt-3">
            Specific models, prices and availability are confirmed in your quotation —
            we do not publish a price we have not confirmed.
          </p>
        </div>

        <hr className="biz-rule my-9" />

        {/* Booklet page 9. Every package there is labelled "PROPOSED CONTENTS"
            with installation, delivery and warranty left blank, so the card says
            exactly that. This is why `proposed: true` exists in the data: the
            label cannot be forgotten. */}
        <BizSectionHeading
          eyebrow="Business packages"
          title="Everything your business needs. In one place."
          lead="Three packages are being prepared. Their contents are proposed and their terms are still to be confirmed, so they are shown here as a plan rather than an offer."
        />
        <ul className="mt-8 grid list-none gap-4 p-0 sm:grid-cols-3">
          {BUSINESS_PACKAGES.map((pack, index) => (
            <BizReveal as="li" key={pack.id} delay={Math.min(index, 6) * 0.05}>
              <BizCard className="h-full">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="biz-h3">{pack.name}</h3>
                  <BizChip>Proposed</BizChip>
                </div>
                <p className="biz-small mt-3 text-[0.66rem] font-extrabold uppercase tracking-[0.16em] text-[var(--biz-muted-text)]">
                  Proposed contents
                </p>
                <p className="biz-body mt-1">{pack.contents}</p>
                <ul className="mt-3 list-none space-y-1 p-0">
                  {['Package price', 'Installation', 'Delivery', 'Warranty'].map((field) => (
                    <li key={field} className="biz-small flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-[var(--biz-accent)]" aria-hidden="true" />
                      <span>{field}: to be confirmed</span>
                    </li>
                  ))}
                </ul>
              </BizCard>
            </BizReveal>
          ))}
        </ul>
      </BizContainer>
    </BizSection>

    {/* C — Featured products. The counter, piece by piece, with drawn plates
        because no approved photography exists. */}
    <BusinessProducts />

    {/* 4 — Business Setup Studio introduction. Not built; the band reserves its
        place and says so rather than shipping a fake configurator. */}
    <BizSection tone="light" id="setup" label="Business Setup Studio">
      <BizContainer>
        <div className="grid gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:items-center lg:gap-14">
          <div>
            <p className="biz-eyebrow">{BUSINESS_SETUP_INTRO.eyebrow}</p>
            <h2 className="biz-h2 mt-3">{BUSINESS_SETUP_INTRO.title}</h2>
            <p className="biz-lead mt-4">{BUSINESS_SETUP_INTRO.body}</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <BizChip>{BUSINESS_SETUP_INTRO.status}</BizChip>
              <BizLinkButton to={businessPath('contact')} variant="quiet" inline>
                Ask us to plan it with you
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </BizLinkButton>
            </div>
          </div>
          <ol className="list-none space-y-3 p-0">
            {BUSINESS_SETUP_INTRO.steps.map((step, index) => (
              <BizReveal as="li" key={step} delay={index * 0.05}>
                <div className="flex items-start gap-4 rounded-xl border border-[var(--biz-line)] bg-[var(--biz-surface)] p-4">
                  <span className="biz-num grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--biz-accent-line)] text-[0.8rem] font-extrabold text-[var(--biz-accent)]">
                    {index + 1}
                  </span>
                  <span className="biz-body pt-1">{step}</span>
                </div>
              </BizReveal>
            ))}
          </ol>
        </div>
      </BizContainer>
    </BizSection>

    {/* 5 — Professional services. Booklet page 10: the six services and the
        four-step "HOW IT WORKS" (Tell us · Choose · Quotation · Get equipped). */}
    <BizSection tone="white" id="services" label="Professional services">
      <BizContainer>
        <BizSectionHeading
          eyebrow="Professional services"
          title="We help you put your business technology to work."
          lead="Supplying a device is the easy part. These are the services that put it into service and keep it there."
        />
        <ul className="mt-9 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_SERVICES.map((service, index) => (
            <BizReveal as="li" key={service.id} delay={Math.min(index, 6) * 0.05}>
              <div className="h-full rounded-xl border border-[var(--biz-line)] bg-[var(--biz-surface)] p-4">
                <h3 className="biz-h3">{service.title}</h3>
                <p className="biz-body mt-2">{service.summary}</p>
              </div>
            </BizReveal>
          ))}
        </ul>

        {/* Section F — the four steps, and the distinction that makes them safe:
            choosing things asks for a quotation, it does not buy anything. */}
        <div className="mt-10" id="how-it-works">
          <p className="biz-eyebrow">How it works</p>
          <ol className="biz-process mt-4 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-4">
            {BUSINESS_PROCESS.map((step, index) => (
              <li key={step.id} className="relative rounded-xl border border-[var(--biz-line)] p-4">
                <span className="biz-num text-[0.7rem] font-extrabold tracking-[0.18em] text-[var(--biz-accent)]">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h3 className="biz-h3 mt-2">{step.title}</h3>
                <p className="biz-body mt-1">{step.summary}</p>
              </li>
            ))}
          </ol>
          <p className="biz-enquiry-note mt-4">
            <strong>Choosing is an enquiry, not a purchase.</strong> Nothing is
            ordered, reserved or charged by selecting it — you receive a written
            quotation first, and you decide from there.
          </p>
        </div>
      </BizContainer>
    </BizSection>

    {/* 6 — Closing call to action. Booklet page 12's four actions are routed to
        the screens that exist; no price, no guarantee, no delivery promise. */}
    <BizSection tone="light" id="closing" label="Next step">
      <BizContainer>
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="biz-h2">{BUSINESS_CLOSING.title}</h2>
          <p className="biz-lead mx-auto mt-4">{BUSINESS_CLOSING.body}</p>
          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <BizLinkButton to={businessPath('contact')} variant="primary">
              {BUSINESS_CLOSING.ctaPrimary}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </BizLinkButton>
            <BizLinkButton to={businessPath('setup')} variant="secondary" inline={false}>
              {BUSINESS_CLOSING.ctaSecondary}
            </BizLinkButton>
          </div>
          <p className="mt-5">
            <a
              href={businessPath('solutions')}
              className="biz-small font-semibold text-[var(--biz-accent)] underline underline-offset-4"
            >
              {BUSINESS_CLOSING.ctaTertiary}
            </a>
          </p>
          {/* The enquiry-versus-purchase distinction, stated where the reader is
              most likely to be about to act. */}
          <p className="biz-small mx-auto mt-4 max-w-xl">{BUSINESS_ENQUIRY_NOTICE}.</p>
        </div>

        <ul className="mx-auto mt-10 grid max-w-4xl list-none gap-3 p-0 sm:grid-cols-3">
          {BUSINESS_PROMISES.map((promise) => (
            <li
              key={promise}
              className="rounded-xl border border-[var(--biz-line)] bg-[var(--biz-surface)] p-4"
            >
              <p className="biz-small">{promise}</p>
            </li>
          ))}
        </ul>
      </BizContainer>
    </BizSection>
  </>
);
