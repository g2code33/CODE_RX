/** A quiet map of how published products, services and a written price offer connect. */
import { ArrowRight, Check, Headset, Package, ReceiptText } from 'lucide-react';
import type { PublicCategory, PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import { BUSINESS_SERVICES } from '../../data/business';
import {
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
} from './BizPrimitives';

export const BusinessEcosystem = ({
  products,
  categories,
  loading,
  error,
}: {
  products: PublicProduct[];
  categories: PublicCategory[];
  loading: boolean;
  error: string | null;
}) => {
  const productCategories = Array.from(new Set(products.map((product) => product.categoryId))).slice(0, 4);
  const services = BUSINESS_SERVICES.slice(0, 4);
  const categoryName = (id: string) => categories.find((category) => category.id === id)?.name || id;

  return (
    <BizSection tone="white" id="ecosystem" label="The CodeRx business ecosystem" className="biz-home-ecosystem-section">
      <BizContainer>
        <div className="biz-home-ecosystem-intro">
          <div>
            <p className="biz-eyebrow">One connected service</p>
            <h2 className="biz-h2 mt-3">Products are the start. Support brings the setup together.</h2>
          </div>
          <p className="biz-body">Choose from the live products, talk through the installation, then receive a written price offer.</p>
        </div>

        <div className="biz-home-flow" aria-label="How a CodeRx business setup comes together">
          <BizReveal className="biz-home-flow-step" delay={0}>
            <div className="biz-home-flow-head">
              <span className="biz-home-flow-icon"><Package aria-hidden="true" /></span>
              <span className="biz-home-flow-number">01 / PRODUCTS</span>
            </div>
            <h3>Published products</h3>
            <p className="biz-home-flow-subtitle">Current products from PHANTOM.</p>
            {productCategories.length ? (
              <ul className="biz-home-flow-list">
                {productCategories.map((id) => <li key={id}>{categoryName(id)}</li>)}
              </ul>
            ) : (
              <p className="biz-home-flow-empty">
                {loading
                  ? 'Loading published categories…'
                  : error
                    ? 'The published products could not be reached.'
                    : 'No products are published yet.'}
              </p>
            )}
          </BizReveal>

          <span className="biz-home-flow-connector" aria-hidden="true"><ArrowRight /></span>

          <BizReveal className="biz-home-flow-step" delay={0.08}>
            <div className="biz-home-flow-head">
              <span className="biz-home-flow-icon"><Headset aria-hidden="true" /></span>
              <span className="biz-home-flow-number">02 / SERVICES</span>
            </div>
            <h3>Setup and support</h3>
            <p className="biz-home-flow-subtitle">People to help put each part into service.</p>
            <ul className="biz-home-flow-list">
              {services.map((service) => <li key={service.id}>{service.title}</li>)}
            </ul>
          </BizReveal>

          <span className="biz-home-flow-connector" aria-hidden="true"><ArrowRight /></span>

          <BizReveal className="biz-home-flow-step biz-home-flow-step--quote" delay={0.16}>
            <div className="biz-home-flow-head">
              <span className="biz-home-flow-icon"><ReceiptText aria-hidden="true" /></span>
              <span className="biz-home-flow-number">03 / NEXT STEP</span>
            </div>
            <h3>A written price offer</h3>
            <p className="biz-home-flow-subtitle">Details and confirmed prices reviewed before you decide.</p>
            <p className="biz-home-flow-honesty"><Check aria-hidden="true" /> An enquiry, not an order.</p>
            <BizLinkButton to={`${businessPath('quotations')}#request`} variant="secondary" inline className="mt-3">
              Start an enquiry <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </BizLinkButton>
          </BizReveal>
        </div>
      </BizContainer>
    </BizSection>
  );
};
