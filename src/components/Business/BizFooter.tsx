/**
 * CodeRx Business Solutions — footer band.
 *
 * Deliberately short and quiet: the division's footer is the end of a business
 * page, not a second site map. It carries the pages the header does not, the
 * way back to the Society, and the Society's own published contact email.
 *
 * Contact details are read from the published site content (`links`) rather
 * than written here, so changing the address in the website editor changes it
 * in the division too — a buyer is never given an address nobody watches.
 */
import { ArrowLeft, Mail } from 'lucide-react';
import { getLink } from '../../data/editorSchema';
import { BUSINESS_NAME, BUSINESS_PARENT, BUSINESS_SLOGAN } from '../../data/business';
import { businessPage, businessPath, societyPath, type BusinessPageId } from '../../lib/business/routes';

/**
 * The footer's pages, derived from the shared page table.
 *
 * It carries the pages the header's primary row does not show, so nothing is
 * listed twice on one screen and no label is re-typed here. `routes.ts` stays
 * the only place a page name is written down.
 */
const FOOTER_NAV = ['products', 'businesses', 'about', 'contact'].map((id) =>
  businessPage(id as BusinessPageId),
);

export const BizFooter = ({ links }: { links?: Record<string, string> }) => {
  const email = getLink(links, 'footer.email', 'coderxsociety@gmail.com');
  return (
    <footer className="biz-footer">
      <div className="biz-container py-10">
        <div className="grid gap-8 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <p className="text-[0.95rem] font-extrabold tracking-tight text-[var(--biz-text)]">
              {BUSINESS_NAME}
            </p>
            <p className="biz-small mt-2 max-w-xs">{BUSINESS_SLOGAN}</p>
            <p className="biz-small mt-3 max-w-sm">
              The business technology division of {BUSINESS_PARENT}.
            </p>
          </div>

          <nav aria-label="Business Solutions footer">
            <p className="biz-eyebrow">Explore</p>
            <ul className="mt-2 list-none p-0">
              {FOOTER_NAV.map((page) => (
                <li key={page.id}>
                  <a href={businessPath(page.id)} className="biz-footer-link">
                    {page.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div>
            <p className="biz-eyebrow">Contact</p>
            <ul className="mt-2 list-none p-0">
              <li>
                <a href={`mailto:${email}`} className="biz-footer-link gap-2">
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  {email}
                </a>
              </li>
              <li>
                <a href={societyPath()} className="biz-footer-link gap-2">
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Code Rx Society
                </a>
              </li>
            </ul>
          </div>
        </div>

        <hr className="biz-rule my-7" />

        <p className="biz-small">
          {BUSINESS_NAME} prepares every quotation individually. Nothing on this
          site is an order, and no prices are published until they are confirmed.
        </p>
      </div>
    </footer>
  );
};
