/**
 * Section C — the featured products showcase.
 *
 * The honest problem this component solves: **no approved product photography
 * exists.** The booklet's own image notes call its photographs representative
 * and not permission-checked, and the Drive folder supplied with it belongs to
 * an unapproved draft. Phase 3's instruction is explicit — do not invent
 * missing assets, and where an image is unavailable design a graceful
 * placeholder and document it.
 *
 * So a card here is built from what is actually known:
 *
 *   name        from `BUSINESS_POS_DEVICES` / the ecosystem labels — the
 *               devices the booklet itself lists
 *   description from the object's `role` in `BUSINESS_ECOSYSTEM`
 *   price       **never**. There is no admin-confirmed price for anything, and
 *               the standing rule is that public prices appear only when
 *               confirmed. The button reads "Request price" and is a real route
 *               to the quotation enquiry.
 *   image       a drawn plate — a hairline grid on the band colour, with the
 *               device glyph and a caption naming what is missing. It is
 *               deliberate, captioned, and cannot be mistaken for a photograph.
 *
 * "Add to selection" is deliberately absent: the selection system is Phase 5.
 * Phase 3's brief allows it "only when the selection system exists", and it
 * does not.
 *
 * The entrance is a stagger on `whileInView`, `once: true`. Products enter as
 * you reach them and stay put — nothing re-animates as you scroll back up, and
 * nothing is hidden behind an animation the reader has to wait out.
 */
import { ArrowRight, ImageOff } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  Cpu,
  HardDrive,
  Laptop,
  Monitor,
  Printer,
  Router,
  ScanLine,
  Smartphone,
  Tablet,
  Tv,
  Wallet,
  Wifi,
} from 'lucide-react';
import { BUSINESS_ECOSYSTEM } from '../../data/business';
import type { EcosystemObject } from '../../data/business';
import { businessPath } from '../../lib/business/routes';
import {
  BizCard,
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
  BizSectionHeading,
} from './BizPrimitives';

const GLYPHS: Record<EcosystemObject['glyph'], LucideIcon> = {
  monitor: Monitor,
  cpu: Cpu,
  laptop: Laptop,
  printer: Printer,
  scan: ScanLine,
  wallet: Wallet,
  tv: Tv,
  tablet: Tablet,
  smartphone: Smartphone,
  router: Router,
  wifi: Wifi,
  hardDrive: HardDrive,
};

/** The six devices a counter is actually built from, in the booklet's order. */
const FEATURED_IDS = [
  'pos-terminal',
  'receipt-printer',
  'scanner',
  'cash-drawer',
  'customer-display',
  'hand-pos',
] as const;

export const BusinessProducts = () => {
  const featured = FEATURED_IDS.map((id) =>
    BUSINESS_ECOSYSTEM.find((object) => object.id === id),
  ).filter((object): object is EcosystemObject => Boolean(object));

  return (
    <BizSection tone="white" id="featured-products" label="Featured products">
      <BizContainer>
        <BizSectionHeading
          eyebrow="Featured hardware"
          title="The counter, piece by piece."
          lead="The devices most setups start from. These are the categories the booklet lists — specific models, specifications and prices are confirmed in your quotation, never guessed at here."
        />

        <ul className="mt-9 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {featured.map((object, index) => {
            const Icon = GLYPHS[object.glyph] ?? Monitor;
            return (
              <BizReveal as="li" key={object.id} delay={Math.min(index, 5) * 0.06}>
                <BizCard className="flex h-full flex-col">
                  {/* The plate. Deliberately not a photograph: a drawn surface
                      with a caption saying the image is not yet supplied. */}
                  <div className="biz-product-plate" role="img" aria-label={`Illustration placeholder for the ${object.label}. Product photograph not yet supplied.`}>
                    <span className="biz-product-plate-grid" aria-hidden="true" />
                    <Icon className="biz-product-plate-glyph" aria-hidden="true" />
                    <span className="biz-product-plate-note">
                      <ImageOff className="h-3 w-3" aria-hidden="true" />
                      Image pending
                    </span>
                  </div>

                  <h3 className="biz-h3 mt-4">{object.label}</h3>
                  <p className="biz-body mt-1.5 flex-1">{object.role}.</p>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    {/* No price exists, so the card says so in the place a price
                        would go, rather than leaving a gap that reads like one. */}
                    <span className="biz-product-price">Price on request</span>
                    <span className="biz-chip">Model to confirm</span>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <BizLinkButton
                      to={businessPath('products')}
                      variant="secondary"
                      inline
                      className="!min-h-[38px] !px-3.5 !text-[0.8rem]"
                    >
                      View details
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </BizLinkButton>
                    <BizLinkButton
                      to={`${businessPath('quotations')}#request`}
                      variant="quiet"
                      inline
                      className="!min-h-[38px] !px-3.5 !text-[0.8rem]"
                    >
                      Request price
                    </BizLinkButton>
                  </div>
                </BizCard>
              </BizReveal>
            );
          })}
        </ul>

        <p className="biz-small mt-6">
          Photographs of individual devices have not been supplied yet, so each
          card carries a drawn placeholder rather than a stock picture of
          something we do not sell.
        </p>
      </BizContainer>
    </BizSection>
  );
};
