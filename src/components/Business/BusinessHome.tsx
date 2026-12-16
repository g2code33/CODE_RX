/** CodeRx Business Solutions — an editorial, catalogue-led homepage. */
import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  Boxes,
  Check,
  Computer,
  Network,
  Printer,
  ScanLine,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  BUSINESS_NAME,
  BUSINESS_OFFERINGS,
  BUSINESS_PARENT,
  BUSINESS_SEGMENTS,
  BUSINESS_SERVICES,
  BUSINESS_SLOGAN,
} from '../../data/business';
import { businessApi, type PublicCategory, type PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import { BusinessEcosystem } from './BusinessEcosystem';
import { BusinessHeroStage } from './BusinessHeroStage';
import { BusinessProducts } from './BusinessProducts';
import {
  BizContainer,
  BizLinkButton,
  BizReveal,
  BizSection,
} from './BizPrimitives';

const OFFERING_ICONS: Record<string, LucideIcon> = {
  software: Boxes,
  pos: ScanLine,
  computers: Computer,
  printers: Printer,
  networking: Network,
  support: Wrench,
};

const SERVICE_ICONS: Record<string, LucideIcon> = {
  'computer-setup': Computer,
  'software-deployment': Boxes,
  networking: Network,
  'printer-configuration': Printer,
  'maintenance-support': Wrench,
  'backup-migration': Boxes,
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
  const featured = products.find((product) => product.photos?.length) || products[0] || null;

  return (
    <>
      {/* Opening scene: CodeRx copy on a light ground, actual published catalogue media on a contained stage. */}
      <BizSection tone="white" label="CodeRx Business Solutions introduction" className="biz-home-hero">
        <BizContainer>
          <div className="biz-home-hero-grid">
            <div className="biz-home-hero-copy">
              <p className="biz-eyebrow">{BUSINESS_NAME} <span>·</span> {BUSINESS_SLOGAN}</p>
              <h1 className="biz-home-title">Technology, ready for the work ahead.</h1>
              <p className="biz-home-subtitle">
                Software, devices and support from {BUSINESS_PARENT} — brought together around your business.
              </p>
              <div className="biz-home-hero-actions">
                <BizLinkButton to={`${businessPath('quotations')}#request`} variant="primary">
                  Request a quotation <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </BizLinkButton>
                <a className="biz-home-scroll-link" href="#featured-products">
                  Explore products <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
              <p className="biz-home-proof"><Check aria-hidden="true" /> No online checkout. Prices confirmed in writing.</p>
            </div>
            <BizReveal className="biz-home-hero-visual" delay={0.08}>
              <BusinessHeroStage
                products={products}
                categories={categories}
                loading={loading}
                error={error}
                onRetry={retryCatalogue}
              />
            </BizReveal>
          </div>

          <div className="biz-home-sector-line">
            <span>For</span>
            {BUSINESS_SEGMENTS.slice(0, 5).map((segment) => <span key={segment.id}>{segment.label}</span>)}
            <a href={businessPath('businesses')}>And more <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></a>
          </div>
        </BizContainer>
      </BizSection>

      <BusinessProducts
        products={products}
        categories={categories}
        loading={loading}
        error={error}
        onRetry={retryCatalogue}
        featuredId={featured?.publicId}
      />

      <BusinessEcosystem products={products} categories={categories} loading={loading} error={error} />

      {/* Distinct service composition: a quiet editorial list, not another grid of marketing cards. */}
      <BizSection tone="light" id="services" label="Professional services" className="biz-home-services">
        <BizContainer>
          <div className="biz-home-services-layout">
            <div className="biz-home-services-intro">
              <p className="biz-eyebrow">Professional services</p>
              <h2 className="biz-h2 mt-3">From delivery to day-to-day support.</h2>
              <p className="biz-body mt-4">A real person to plan the setup, install the equipment and help keep it working.</p>
              <BizLinkButton to={`${businessPath('quotations')}#request`} variant="secondary" className="mt-6">
                Ask about a service <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </BizLinkButton>
            </div>
            <ul className="biz-home-services-list">
              {BUSINESS_SERVICES.map((service, index) => {
                const Icon = SERVICE_ICONS[service.id] || Wrench;
                return (
                  <BizReveal as="li" key={service.id} delay={Math.min(index, 4) * 0.04}>
                    <a href={`${businessPath('quotations')}#request`} className="biz-home-service-row">
                      <span className="biz-home-service-icon"><Icon aria-hidden="true" /></span>
                      <span className="biz-home-service-copy">
                        <strong>{service.title}</strong>
                        <span>{service.summary}</span>
                      </span>
                      <ArrowRight className="biz-home-service-arrow" aria-hidden="true" />
                    </a>
                  </BizReveal>
                );
              })}
            </ul>
          </div>
        </BizContainer>
      </BizSection>

      {/* A concise route into the existing setup planner and category pages. */}
      <BizSection tone="white" id="solutions" label="Explore CodeRx solutions" className="biz-home-solutions">
        <BizContainer>
          <div className="biz-home-solutions-head">
            <div>
              <p className="biz-eyebrow">The ecosystem</p>
              <h2 className="biz-h2 mt-3">One conversation. The right pieces.</h2>
            </div>
            <BizLinkButton to={businessPath('setup')} variant="quiet" inline>
              Plan a setup <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </BizLinkButton>
          </div>
          <ul className="biz-home-offerings">
            {BUSINESS_OFFERINGS.map((offering, index) => {
              const Icon = OFFERING_ICONS[offering.id] || Boxes;
              return (
                <BizReveal as="li" key={offering.id} delay={Math.min(index, 5) * 0.035}>
                  <a href={`${businessPath('solutions')}#${offering.id}`}>
                    <span className="biz-home-offering-icon"><Icon aria-hidden="true" /></span>
                    <span>{offering.title}</span>
                    <ArrowRight className="biz-home-offering-arrow" aria-hidden="true" />
                  </a>
                </BizReveal>
              );
            })}
          </ul>
        </BizContainer>
      </BizSection>

      <BizSection tone="light" id="closing" label="Request a quotation" className="biz-home-closing">
        <BizContainer>
          <div className="biz-home-closing-panel">
            <div>
              <p className="biz-eyebrow">Your next step</p>
              <h2 className="biz-h2 mt-3">Let’s plan what your business needs.</h2>
              <p className="biz-body mt-3">Tell us what you are looking for. We’ll review it and respond with a written quotation.</p>
              <p className="biz-home-quote-note">An enquiry is not an order. Nothing is charged online.</p>
            </div>
            <div className="biz-home-closing-actions">
              <BizLinkButton to={`${businessPath('quotations')}#request`} variant="primary">
                Request a quotation <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </BizLinkButton>
              <BizLinkButton to={businessPath('showroom')} variant="secondary">
                Enter the showroom <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </BizLinkButton>
            </div>
          </div>
        </BizContainer>
      </BizSection>
    </>
  );
};
