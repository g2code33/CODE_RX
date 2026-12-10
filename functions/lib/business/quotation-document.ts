/**
 * CodeRx Business Solutions — the formal quotation document.
 *
 * Brief §12: professional document, CodeRx branding, business identity, customer
 * identity, reference, version, itemised contents, amounts, terms, validity, contact
 * details — using "only verified business identity and contact details".
 *
 * Rendered as **HTML**, served with a strict content type, and deliberately
 * self-contained: no external stylesheet, no font fetch, no image. A quotation
 * document will be opened on a phone with poor connectivity, saved as a file, and
 * printed; anything that depends on a network request fails in at least one of those.
 *
 * Security posture
 * ----------------
 * Every value interpolated here is escaped. Customer notes and product descriptions
 * are attacker-controlled text, and a quotation is exactly the kind of document
 * someone forwards to a colleague — so `escapeHtml` is applied at every insertion
 * point without exception, and there is no `dangerouslySetInnerHTML` anywhere in the
 * business surface (asserted by test).
 *
 * What the document must never contain
 * ------------------------------------
 *   · a total presented as payable — it is a quotation, and the footer says so
 *   · any payment instruction, account number, or "pay here"
 *   · any cost or margin
 *   · any compatibility claim beyond the pairs recorded at issue
 */

import { formatMoney, formatBasisPoints } from '../../../shared/business/money';
import type { QuotationVersionPayload } from './quotation-builder';

/** HTML-escape. Applied to every interpolated value, without exception. */
export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatDate = (value: string | null | undefined): string => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  // A date on a document is read by a human, so it is spelled out rather than
  // rendered as an ISO string.
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

export interface DocumentRenderOptions {
  /** Absolute URL of this document, so a printed copy carries its own address. */
  publicUrl?: string;
  /** Set when the document is being rendered for a customer (hides staff-only notes). */
  forCustomer?: boolean;
  /**
   * Set when this version has been replaced by a newer one.
   *
   * The document still renders its own original figures — that is the point of keeping
   * it — but it must say so loudly, because a customer holding a superseded price and
   * believing it is current is the failure this banner exists to prevent.
   */
  supersededBy?: { reference: string; version: number } | null;
  /** Injected for tests, so a date cannot depend on when the test ran. */
  now?: Date;
}

/**
 * Render the quotation as a complete HTML document.
 *
 * The layout is print-first: A4 margins, no fixed heights, no flex-only structure
 * that collapses in a print engine, and a page-break rule before the terms so a
 * signature block never splits.
 */
export const renderQuotationDocument = (
  payload: QuotationVersionPayload,
  options: DocumentRenderOptions = {},
): string => {
  const currency = payload.currency || 'GHS';
  const money = (minor: number) => formatMoney(minor, currency);
  const identity = payload.businessIdentity;
  const customer = payload.customer;
  const figures = payload.figures;

  const lineRows = payload.lines.map((line, index) => `
      <tr>
        <td class="num">${index + 1}</td>
        <td>
          <span class="desc">${escapeHtml(line.description)}</span>
          ${line.configuration ? `<span class="config">${escapeHtml(line.configuration)}</span>` : ''}
          ${line.notes ? `<span class="linenote">${escapeHtml(line.notes)}</span>` : ''}
          ${line.compatibilityState ? `<span class="compat">${escapeHtml(line.compatibilityState)}</span>` : ''}
        </td>
        <td class="num">${line.qty}</td>
        <td class="num">${escapeHtml(money(line.unitPriceMinor))}</td>
        <td class="num">${escapeHtml(money(line.lineTotalMinor))}</td>
      </tr>`).join('');

  // Only the figures that exist. A zero delivery charge is not printed, because a
  // line reading "Delivery  ₵0.00" invites the question of whether it was meant.
  const adjustmentRows = [
    figures.discountMinor > 0
      ? `<tr><td>Discount</td><td class="num">−${escapeHtml(money(figures.discountMinor))}</td></tr>`
      : '',
    figures.deliveryMinor > 0
      ? `<tr><td>Delivery</td><td class="num">${escapeHtml(money(figures.deliveryMinor))}</td></tr>`
      : '',
    figures.installationMinor > 0
      ? `<tr><td>Installation</td><td class="num">${escapeHtml(money(figures.installationMinor))}</td></tr>`
      : '',
    figures.taxMinor > 0 && figures.taxLabel
      ? `<tr><td>${escapeHtml(figures.taxLabel)}${figures.taxRateBasisPoints ? ` (${escapeHtml(formatBasisPoints(figures.taxRateBasisPoints))}${figures.taxMode === 'inclusive' ? ', included' : ''})` : ''}</td><td class="num">${escapeHtml(money(figures.taxMinor))}</td></tr>`
      : '',
  ].filter(Boolean).join('');

  const unpriced = payload.lines.filter((line) => line.unitPriceMinor === 0 && line.qty > 0).length;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Quotation ${escapeHtml(payload.reference)} · ${escapeHtml(identity.name)} ${escapeHtml(identity.division)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 32px 24px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 13px; line-height: 1.5; color: #101418; background: #f4f6f8;
  }
  .sheet { max-width: 820px; margin: 0 auto; background: #fff; padding: 40px 44px; border: 1px solid #dfe4ea; }
  header { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start;
           border-bottom: 2px solid #101418; padding-bottom: 18px; }
  .brand-name { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; margin: 0; }
  .brand-div { font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: #5b6672; margin: 2px 0 0; }
  .brand-contact { font-size: 11.5px; color: #5b6672; margin-top: 8px; }
  .doc-label { text-align: right; }
  .doc-label h1 { font-size: 15px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; margin: 0; }
  .doc-ref { font-size: 13px; font-weight: 700; margin-top: 6px; font-variant-numeric: tabular-nums; }
  .doc-meta { font-size: 11.5px; color: #5b6672; margin-top: 3px; }
  .parties { display: flex; gap: 40px; margin: 24px 0 8px; flex-wrap: wrap; }
  .party { flex: 1 1 240px; }
  .party h2 { font-size: 10px; font-weight: 800; letter-spacing: 0.16em; text-transform: uppercase;
              color: #5b6672; margin: 0 0 6px; }
  .party p { margin: 1px 0; }
  .party .strong { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin-top: 22px; }
  thead th { font-size: 10px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase;
             color: #5b6672; text-align: left; border-bottom: 1px solid #c9d1d9; padding: 0 8px 7px; }
  tbody td { padding: 9px 8px; border-bottom: 1px solid #e8ecf0; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  thead .num { text-align: right; }
  .desc { display: block; font-weight: 600; }
  .config, .linenote, .compat { display: block; font-size: 11.5px; color: #5b6672; margin-top: 2px; }
  .compat { font-style: italic; }
  .totals { margin-top: 18px; margin-left: auto; width: min(340px, 100%); }
  .totals table { margin-top: 0; }
  .totals td { padding: 5px 8px; border-bottom: 1px solid #e8ecf0; }
  .totals tr.grand td { border-top: 2px solid #101418; border-bottom: none; padding-top: 9px;
                        font-size: 16px; font-weight: 800; }
  .totals tr.sub td { font-weight: 700; }
  .terms { margin-top: 30px; page-break-before: auto; }
  .terms h2 { font-size: 10px; font-weight: 800; letter-spacing: 0.16em; text-transform: uppercase;
              color: #5b6672; margin: 0 0 8px; }
  .terms p, .terms li { font-size: 11.5px; color: #39434d; }
  .terms ul { margin: 0; padding-left: 18px; }
  .superseded {
    border: 2px solid #b3261e;
    background: #fdf0ef;
    color: #5c1512;
    padding: 12px 14px;
    margin: 0 0 18px;
    page-break-inside: avoid;
  }
  .superseded strong { display: block; margin-bottom: 4px; }
  .superseded p { margin: 0; font-size: 12px; }
  .notice { margin-top: 22px; padding: 12px 14px; border: 1px solid #c9d1d9; background: #f7f9fa; }
  .notice strong { display: block; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 4px; }
  .notice p { margin: 0; font-size: 11.5px; color: #39434d; }
  footer { margin-top: 26px; padding-top: 14px; border-top: 1px solid #dfe4ea;
           font-size: 10.5px; color: #6b7682; display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  .unpriced { color: #8a5a00; font-weight: 700; }
  @media print {
    body { background: #fff; padding: 0; font-size: 11px; }
    .sheet { border: none; padding: 0; max-width: none; }
    .no-print { display: none; }
  }
  @media (max-width: 640px) {
    body { padding: 12px; }
    .sheet { padding: 22px 18px; }
    header { flex-direction: column; }
    .doc-label { text-align: left; }
    .parties { gap: 18px; }
    thead th:nth-child(4), tbody td:nth-child(4) { display: none; }
  }
</style>
</head>
<body>
  ${options.supersededBy ? `<div class="superseded" role="alert">
    <strong>This quotation has been replaced</strong>
    <p>
      Version ${escapeHtml(String(payload.version))} shown here was superseded by version
      ${escapeHtml(String(options.supersededBy.version))} of ${escapeHtml(options.supersededBy.reference)}.
      The prices below are the ones originally offered and are no longer current.
      Please ask us for the latest version before acting on this one.
    </p>
  </div>` : ''}
<div class="sheet">
  <header>
    <div>
      <p class="brand-name">${escapeHtml(identity.name)}</p>
      <p class="brand-div">${escapeHtml(identity.division)}</p>
      <p class="brand-contact">${escapeHtml(identity.phone)} · ${escapeHtml(identity.email)}</p>
    </div>
    <div class="doc-label">
      <h1>Quotation</h1>
      <p class="doc-ref">${escapeHtml(payload.reference)}</p>
      <p class="doc-meta">Version ${payload.version}</p>
      <p class="doc-meta">Issued ${escapeHtml(formatDate(payload.issuedAt))}</p>
      <p class="doc-meta">Valid until ${escapeHtml(formatDate(payload.validUntil))}</p>
    </div>
  </header>

  <div class="parties">
    <div class="party">
      <h2>Prepared for</h2>
      <p class="strong">${escapeHtml(customer.businessName)}</p>
      <p>${escapeHtml(customer.contactPerson)}</p>
      <p>${escapeHtml(customer.whatsapp)}</p>
      <p>${escapeHtml(customer.telephone)}</p>
      ${customer.email ? `<p>${escapeHtml(customer.email)}</p>` : ''}
    </div>
    <div class="party">
      <h2>From</h2>
      <p class="strong">${escapeHtml(identity.name)} — ${escapeHtml(identity.division)}</p>
      <p>${escapeHtml(identity.phone)}</p>
      <p>${escapeHtml(identity.email)}</p>
      ${payload.preparedBy ? `<p>Prepared by ${escapeHtml(payload.preparedBy)}</p>` : ''}
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:34px">#</th>
        <th>Description</th>
        <th style="width:56px">Qty</th>
        <th style="width:110px">Unit price</th>
        <th style="width:110px">Amount</th>
      </tr>
    </thead>
    <tbody>${lineRows}
    </tbody>
  </table>

  <div class="totals">
    <table>
      <tr><td>Subtotal</td><td class="num">${escapeHtml(money(figures.subtotalMinor))}</td></tr>
      ${adjustmentRows}
      <tr class="grand"><td>Total</td><td class="num">${escapeHtml(money(figures.totalMinor))}</td></tr>
    </table>
  </div>

  ${unpriced > 0 ? `<div class="notice" role="note">
    <strong>Some items are not yet priced</strong>
    <p class="unpriced">${unpriced} ${unpriced === 1 ? 'line is' : 'lines are'} not included in this total and will be confirmed in a revised quotation.</p>
  </div>` : ''}

  <div class="terms">
    <h2>Terms</h2>
    <ul>
      ${(payload.terms || '').split('\n').filter(Boolean).map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
    </ul>
  </div>

  ${payload.notes ? `<div class="terms">
    <h2>Notes</h2>
    <p>${escapeHtml(payload.notes)}</p>
  </div>` : ''}

  <div class="notice">
    <strong>This is a quotation, not an invoice</strong>
    <p>
      No payment is taken on this website and no payment details are collected here.
      This document is an offer to supply. Accepting it confirms the scope and the price
      shown above; it does not create an invoice, a payment or a debt.
    </p>
  </div>

  <footer>
    <span>${escapeHtml(payload.reference)} · version ${payload.version}</span>
    <span>${escapeHtml(identity.name)} ${escapeHtml(identity.division)} · ${escapeHtml(identity.phone)}</span>
    ${options.publicUrl ? `<span>${escapeHtml(options.publicUrl)}</span>` : ''}
  </footer>
</div>
</body>
</html>`;
};
