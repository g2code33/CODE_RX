/**
 * CodeRx Business Solutions — Ask Price, and follow one.
 *
 * Why this page exists
 * --------------------
 * The entire division has pointed at `${businessPath('quotations')}#request` since
 * Phase 5: the selection panel's primary button, the product page, the products,
 * the Setup Studio. And that address rendered `BusinessPlannedPage` — a page that
 * said price enquiry tracking was coming. So every "Ask Price" in the product
 * was a dead end, and the round-96 acceptance criterion (a customer completes the
 * journey *through the existing backend*) could not be met at all.
 *
 * This is not a new quotation system. It is the missing **client** for the routes
 * that already existed and are already tested end to end:
 *
 *   POST /api/business/requests          submit (guest, rate-limited, idempotent)
 *   POST /api/business/requests/lookup   ask for a one-time code
 *   POST /api/business/requests/verify   exchange the code for a tracking token
 *   GET  /api/business/requests/track    the verified view
 *   POST /api/business/requests/respond  accept or decline
 *
 * The server keeps the authority throughout: it resolves every line against its
 * own products, rebuilds the snapshot, allocates the reference, and refuses an
 * unknown line rather than dropping it. Nothing on this page prices anything.
 *
 * What this page refuses to be
 * ----------------------------
 * A checkout. There is no card field, no total to pay, no "confirm order". The
 * wording says what the thing is: an enquiry that a person answers with a written
 * quotation. `scripts/showroom-journey.mjs` asserts the vocabulary on the shipped
 * DOM, because a stray "Checkout" is exactly the kind of thing a redesign adds
 * back in.
 *
 * The selection is handed over by reference to `useSelection` — the same provider
 * the showroom, the Studio and the panel use — so the lines here are the lines the
 * customer assembled, at the quantities they chose, including services, notes and
 * choices. No second cart, no copying.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, ClipboardCheck, Loader2, ShieldCheck } from 'lucide-react';
import { businessPath } from '../../lib/business/routes';
import type { MediaAsset } from '../../data/editorSchema';
import { BusinessAdSlot } from './BusinessAdSlot';
import { businessApi, type QuotationRefusal, type QuotationReceipt, type TrackedRequest } from '../../lib/business/api';
import { useSelection } from '../../lib/business/useSelection';
import { useCataloguePrices } from './useCataloguePrices';
import {
  BizCard,
  BizChip,
  BizContainer,
  BizLinkButton,
  BizSection,
} from './BizPrimitives';

/* ------------------------------------------------------------------------- */
/* Small shared pieces                                                       */
/* ------------------------------------------------------------------------- */

const customerPriceCopy = (value: string | null | undefined): string => {
  if (!value) return '';
  return value
    .replace(/Submit\s+Quotation\s+Request/gi, 'Submit Enquiry')
    .replace(/Request\s+a\s+Quotation/gi, 'Ask Price')
    .replace(/Request\s+Quotation/gi, 'Ask Price')
    .replace(/Get\s+a\s+Quote/gi, 'Ask Price')
    .replace(/Quotation\s+Request/gi, 'Price Enquiry')
    .replace(/My\s+Quotations/gi, 'My Price Enquiries')
    .replace(/Quotation\s+Details/gi, 'Enquiry Details')
    .replace(/Quotation\s+Status/gi, 'Enquiry Status')
    .replace(/Quotation\s+History/gi, 'Enquiry History')
    .replace(/View\s+Quotation/gi, 'View Price Offer')
    .replace(/Quotation\s+Received/gi, 'Price Received')
    .replace(/quotation/gi, 'price offer');
};

const fieldClass =
  'biz-quote-input w-full min-h-[44px] rounded-xl border border-[var(--biz-line)] '
  + 'bg-[var(--biz-surface)] px-3 py-2 text-[0.9375rem] text-[var(--biz-text)]';

const Field = ({
  id,
  label,
  hint,
  error,
  children,
  required,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  required?: boolean;
}) => (
  <div className="biz-quote-field">
    <label htmlFor={id} className="biz-quote-label">
      {label}
      {required ? <span aria-hidden="true"> *</span> : <span className="biz-quote-optional"> (optional)</span>}
    </label>
    {children}
    {hint && !error && <p className="biz-quote-hint">{hint}</p>}
    {error && (
      <p className="biz-quote-error" role="alert">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{customerPriceCopy(error)}</span>
      </p>
    )}
  </div>
);

/**
 * A stable idempotency key for one sitting.
 *
 * Generated once per page visit and kept for every retry of the *same* submission:
 * if the first attempt reached the server but the reply was lost, the retry gets
 * the same reference back instead of creating a second enquiry. A *new* key is
 * minted only when the customer edits the form after a failure, because at that
 * point it is genuinely a different request.
 */
const mintKey = (): string => {
  const bytes = new Uint32Array(4);
  if (typeof crypto !== 'undefined' && 'getRandomValues' in crypto) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 2 ** 32);
  return `crx-${Array.from(bytes, (n) => n.toString(36)).join('')}`;
};

/* ------------------------------------------------------------------------- */
/* 1. The request form                                                       */
/* ------------------------------------------------------------------------- */

const RequestForm = () => {
  const selection = useSelection();
  const prices = useCataloguePrices();

  const [values, setValues] = useState({
    businessName: '',
    contactPerson: '',
    whatsapp: '',
    telephone: '',
    email: '',
    website: '', // honeypot
  });
  const [notes, setNotes] = useState('');
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<QuotationRefusal | null>(null);
  const [receipt, setReceipt] = useState<QuotationReceipt | null>(null);
  const idempotencyKey = useRef(mintKey());
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setValues((current) => ({ ...current, [key]: event.target.value }));
    // Editing after a refusal makes this a different submission, so it gets a new key.
    if (refusal) { idempotencyKey.current = mintKey(); setRefusal(null); }
  };

  const lines = selection.state.lines;

  /**
   * The selection as the endpoint takes it: ids and quantities, the customer's
   * per-line choices and notes, and nothing priced. The server re-resolves every
   * id against its own products; sending a price would be sending a claim.
   */
  const submissionLines = useMemo(
    () => lines.map((line) => ({
      publicId: line.publicId,
      quantity: line.quantity,
      ...(Object.keys(line.choices ?? {}).length ? { choices: line.choices } : {}),
      ...(line.note ? { note: line.note } : {}),
    })),
    [lines],
  );

  const submit = useCallback(async (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;

    // The client checks only what it can check honestly (an empty required field,
    // an unticked consent). Everything else — the phone number's shape, whether a
    // line is still published — is the server's call, and its refusal is shown
    // beside the field it names.
    if (submissionLines.length === 0) {
      setRefusal({ error: 'Add something to your selection before sending the request.', fields: { lines: 'Your selection is empty.' } });
      return;
    }
    if (!consent) {
      setRefusal({ error: 'Please confirm we may contact you about this request.', fields: { consent: 'This consent is needed before we can send the request.' } });
      return;
    }

    setSending(true);
    setRefusal(null);
    const result = await businessApi.submitQuotation({
      businessName: values.businessName.trim(),
      contactPerson: values.contactPerson.trim(),
      whatsapp: values.whatsapp.trim(),
      telephone: values.telephone.trim(),
      ...(values.email.trim() ? { email: values.email.trim() } : {}),
      businessType: selection.state.studio.businessType ?? null,
      lines: submissionLines,
      studioRequirements: selection.state.studio.requirements ?? {},
      consent: true,
      website: values.website,
      idempotencyKey: idempotencyKey.current,
      ...(notes.trim() ? { note: notes.trim() } : {}),
    // Typed as the refusal shape so a thrown failure reads like a server refusal
    // to the code below, rather than a third case every caller must handle.
    }).catch((): { ok: false } & QuotationRefusal => ({
      ok: false,
      error: 'We could not reach CodeRx. Check your connection and try again.',
    }));

    setSending(false);
    if (result.ok) {
      setReceipt(result.data);
      // The submission is complete; clear the local draft so the customer is not
      // invited to send the same setup twice. Their reference is the record now.
      selection.clear();
      requestAnimationFrame(() => headingRef.current?.focus());
      return;
    }
    setRefusal({ error: result.error, fields: result.fields, retryAfterSeconds: result.retryAfterSeconds });
  }, [consent, notes, selection, sending, submissionLines, values]);

  if (receipt) return <Receipt receipt={receipt} headingRef={headingRef} />;

  const fieldError = (key: string) => customerPriceCopy(refusal?.fields?.[key]) || undefined;
  const pricedCount = lines.filter((line) => Boolean(prices.forProduct(line.publicId))).length;

  return (
    <form className="biz-quote-form" onSubmit={submit} noValidate>
      {/* The selection being sent, stated plainly, above the form. */}
      <BizCard className="biz-quote-summary">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="biz-h3">Your price enquiry</h2>
          <span className="biz-small">
            {lines.length === 0
              ? 'Nothing selected'
              : `${lines.length} ${lines.length === 1 ? 'item' : 'items'} · ${selection.units} ${selection.units === 1 ? 'unit' : 'units'}`}
          </span>
        </div>

        {lines.length === 0 ? (
          <div className="mt-3">
            <p className="biz-small">
              Your selection is empty. Choose products, services or a setup first — they appear
              here automatically, and nothing is lost if you go back.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <BizLinkButton to={businessPath('products')} variant="secondary" inline>
                Browse products
              </BizLinkButton>
              <BizLinkButton to={businessPath('showroom')} variant="quiet" inline>
                Open the 3D showroom
              </BizLinkButton>
            </div>
          </div>
        ) : (
          <ul className="biz-quote-lines">
            {lines.map((line) => {
              const price = prices.forProduct(line.publicId);
              return (
                <li key={line.publicId} className="biz-quote-line">
                  <span className="biz-quote-line-qty" aria-label={`Quantity ${line.quantity}`}>{line.quantity}×</span>
                  <span className="biz-quote-line-name">
                    {line.name}
                    <span className="biz-quote-line-kind">
                      {line.kind === 'service' ? 'Service' : line.kind === 'package' ? 'Package' : 'Product'}
                    </span>
                    {line.note ? <span className="biz-quote-line-note">{line.note}</span> : null}
                  </span>
                  <span className={`biz-quote-line-price${price ? '' : ' is-request'}`}>
                    {price ? prices.format(price.minor) : prices.loading ? 'Checking…' : 'Price on request'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {selection.state.note ? (
          <p className="biz-small mt-3"><strong>Your note:</strong> {selection.state.note}</p>
        ) : null}
        {selection.state.studio.businessType ? (
          <p className="biz-small mt-1">
            <strong>Business type:</strong> {selection.state.studio.businessType}
          </p>
        ) : null}

        <p className="biz-small mt-3 flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {/*
              Three states, because "we could not load the prices" and "nothing has a
              confirmed price" are different facts and only one of them is ours to
              know. Claiming the second while the products is unreachable would be an
              invented statement about pricing.
            */}
            {prices.loading
              ? 'Checking the products for confirmed prices…'
              : prices.unavailable
                ? 'We could not load confirmed prices just now, so the figures below may be missing. Your request will be priced by a person either way.'
                : pricedCount > 0
                  ? 'Prices shown are the confirmed product prices. Anything marked “Price on request” is priced by a person before the price offer is sent.'
                  : 'Nothing in your selection has a confirmed public price yet, so every item will be priced by a person. We will not guess a figure.'}
          </span>
        </p>
      </BizCard>

      {refusal && Object.keys(refusal.fields ?? {}).length === 0 && (
        <p className="biz-quote-refusal" role="alert">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <span>{customerPriceCopy(refusal.error)}</span>
        </p>
      )}
      {refusal?.fields?.lines && (
        <p className="biz-quote-refusal" role="alert">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <span>{customerPriceCopy(refusal.fields.lines)}</span>
        </p>
      )}

      <div className="biz-quote-grid">
        <Field id="q-business" label="Business name" required error={fieldError('businessName')}>
          <input
            id="q-business" name="businessName" className={fieldClass} autoComplete="organization"
            required value={values.businessName} onChange={set('businessName')}
            aria-invalid={Boolean(fieldError('businessName'))}
          />
        </Field>

        <Field id="q-person" label="Who should we speak to" required error={fieldError('contactPerson')}>
          <input
            id="q-person" name="contactPerson" className={fieldClass} autoComplete="name"
            required value={values.contactPerson} onChange={set('contactPerson')}
            aria-invalid={Boolean(fieldError('contactPerson'))}
          />
        </Field>

        <Field
          id="q-whatsapp" label="WhatsApp number" required
          hint="This is how most price offers reach customers in Ghana."
          error={fieldError('whatsapp')}
        >
          <input
            id="q-whatsapp" name="whatsapp" className={fieldClass} type="tel" inputMode="tel"
            autoComplete="tel" placeholder="053 734 5524" required
            value={values.whatsapp} onChange={set('whatsapp')}
            aria-invalid={Boolean(fieldError('whatsapp'))}
          />
        </Field>

        <Field
          id="q-phone" label="Call number" required
          hint="Used only if WhatsApp fails."
          error={fieldError('telephone')}
        >
          <input
            id="q-phone" name="telephone" className={fieldClass} type="tel" inputMode="tel"
            autoComplete="tel-national" required
            value={values.telephone} onChange={set('telephone')}
            aria-invalid={Boolean(fieldError('telephone'))}
          />
        </Field>

        <Field id="q-email" label="Email" error={fieldError('email')}>
          <input
            id="q-email" name="email" className={fieldClass} type="email" inputMode="email"
            autoComplete="email" value={values.email} onChange={set('email')}
            aria-invalid={Boolean(fieldError('email'))}
          />
        </Field>

        <Field id="q-notes" label="Anything else we should know" error={fieldError('note')}>
          <textarea
            id="q-notes" name="note" className={`${fieldClass} min-h-[92px]`} rows={3}
            placeholder="The space, the counter, when you need it working — whatever helps us price the enquiry accurately."
            value={notes} onChange={(event) => setNotes(event.target.value)}
          />
        </Field>
      </div>

      {/* A field a person never fills in. Hidden from people and from assistive
          technology; the server answers a bot neutrally, so it learns nothing. */}
      <div className="biz-quote-honeypot" aria-hidden="true">
        <label htmlFor="q-website">Website</label>
        <input
          id="q-website" name="website" tabIndex={-1} autoComplete="off"
          value={values.website} onChange={set('website')}
        />
      </div>

      <label className="biz-quote-consent" htmlFor="q-consent">
        <input
          id="q-consent" name="consent" type="checkbox" checked={consent}
          onChange={(event) => { setConsent(event.target.checked); if (refusal) setRefusal(null); }}
          aria-invalid={Boolean(fieldError('consent'))}
        />
        <span>
          You may contact me about this request. This is an enquiry for a written price offer —
          not an order, and no payment is taken on this site.
        </span>
      </label>
      {fieldError('consent') && (
        <p className="biz-quote-error" role="alert">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{fieldError('consent')}</span>
        </p>
      )}

      <div className="biz-quote-actions">
        <button type="submit" className="biz-btn biz-btn--primary biz-btn--inline" disabled={sending}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
          {sending ? 'Sending your request…' : 'Submit Enquiry'}
        </button>
        <p className="biz-small">
          No account needed. Nothing is charged, and nothing is reserved or ordered.
        </p>
      </div>

      {refusal?.retryAfterSeconds ? (
        <p className="biz-small mt-2">
          You can try again in about {Math.ceil(refusal.retryAfterSeconds / 60)} minutes, or call
          053 734 5524 and we will take the request down directly.
        </p>
      ) : null}
    </form>
  );
};

/* ------------------------------------------------------------------------- */
/* 2. The receipt                                                            */
/* ------------------------------------------------------------------------- */

const Receipt = ({
  receipt,
  headingRef,
}: {
  receipt: QuotationReceipt;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) => (
  <div className="biz-quote-receipt" role="status">
    <div className="biz-quote-receipt-head">
      <span className="biz-quote-receipt-mark" aria-hidden="true"><Check className="h-5 w-5" /></span>
      <div>
        <h2 className="biz-h2" ref={headingRef} tabIndex={-1}>
          {receipt.duplicate ? 'That request was already received.' : 'Your request is with us.'}
        </h2>
        <p className="biz-body mt-2">
          Price Enquiry <strong className="biz-quote-reference">{receipt.reference}</strong>
        </p>
      </div>
    </div>

    <p className="biz-body mt-4">
      {receipt.tracking?.hint
        ?? 'Keep this reference. You can follow your price enquiry without an account.'}
    </p>
    <p className="biz-small mt-2">
      A person now reads the request, confirms what works together, prices it and sends you a
      written price offer. Until that price offer is sent, nothing here is a price or an order.
    </p>

    <div className="biz-quote-receipt-actions">
      <BizLinkButton to={`${businessPath('quotations')}#track`} variant="primary" inline>
        Follow Price Enquiry
      </BizLinkButton>
      <BizLinkButton to={businessPath('products')} variant="secondary" inline>
        Back to Products
      </BizLinkButton>
    </div>

    <p className="biz-small mt-4">
      <ClipboardCheck className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
      Nothing has been charged, and no order has been created. A price offer is a written offer
      for you to consider.
    </p>
  </div>
);

/* ------------------------------------------------------------------------- */
/* 3. Tracking, signed out                                                   */
/*                                                                            */
/* The server will not show a request to someone holding only a reference: a  */
/* reference is a label that appears in WhatsApp messages, so it proves        */
/* nothing. The customer asks for a one-time code, which is delivered to the   */
/* contact channel *on the request*, and exchanges it for a short-lived token. */
/* This page never sees, stores or displays that code beyond the exchange.     */
/* ------------------------------------------------------------------------- */

const TrackingSection = () => {
  const [reference, setReference] = useState('');
  const [stage, setStage] = useState<'reference' | 'code' | 'verified'>('reference');
  const [lookup, setLookup] = useState<{ hint: string | null; support: string | null; message: string } | null>(null);
  const [code, setCode] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [tracked, setTracked] = useState<TrackedRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Pre-fill from the address, so the receipt's "Follow Price Enquiry" lands with the
  // reference already in place. `#track=REQ-…` is read once and never pushed back.
  useEffect(() => {
    const hash = window.location.hash || '';
    const match = hash.match(/track=([A-Za-z0-9-]+)/);
    if (match) setReference(decodeURIComponent(match[1]));
  }, []);

  const requestCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!reference.trim()) { setError('Enter the reference we gave you.'); return; }
    setBusy(true); setError(null);
    const result = await businessApi.lookupRequest(reference.trim());
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setLookup({
      hint: result.data.hint ?? null,
      support: result.data.support ?? null,
      message: result.data.message,
    });
    setStage('code');
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the six digits from the message.'); return; }
    setBusy(true); setError(null);
    const verified = await businessApi.verifyRequest(reference.trim(), code.trim());
    if (!verified.ok) { setBusy(false); setError(verified.error); return; }
    const view = await businessApi.trackRequest(verified.data.token);
    setBusy(false);
    if (!view.ok) { setError(view.error); return; }
    setToken(verified.data.token);
    setTracked(view.data);
    setStage('verified');
  };

  const respond = async (decision: 'accept' | 'decline') => {
    if (!token || busy) return;
    setBusy(true); setError(null);
    const result = await businessApi.respondToQuotation(token, decision);
    if (!result.ok) { setBusy(false); setError(result.error); return; }
    const view = await businessApi.trackRequest(token);
    setBusy(false);
    if (view.ok) setTracked(view.data);
    setNotice(decision === 'accept'
      ? 'Thank you — we have your answer. No order has been placed and nothing has been charged; we will be in touch about what happens next.'
      : 'That price offer is declined. Nothing further will be supplied on it, and nothing has been charged.');
  };

  if (stage === 'verified' && tracked) {
    return (
      <div className="biz-quote-track" aria-live="polite">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="biz-h3">{tracked.reference}</h3>
          <BizChip>{customerPriceCopy(tracked.statusLabel)}</BizChip>
        </div>
        <p className="biz-body mt-2">{customerPriceCopy(tracked.statusDescription)}</p>
        {tracked.itemSummary && <p className="biz-small mt-1">{tracked.itemSummary}</p>}

        {notice && (
          <p className="biz-quote-track-notice" role="status">
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>{customerPriceCopy(notice)}</span>
          </p>
        )}
        {error && (
          <p className="biz-quote-refusal" role="alert">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>{customerPriceCopy(error)}</span>
          </p>
        )}

        {tracked.quotation && (
          <BizCard className="mt-4">
            <p className="biz-eyebrow">Price offer {tracked.quotation.reference}</p>
            <p className="biz-h2 mt-1">
              {new Intl.NumberFormat('en-GH', { style: 'currency', currency: tracked.quotation.currency })
                .format(tracked.quotation.totalMinor / 100)}
            </p>
            <p className="biz-small mt-1">
              Version {tracked.quotation.version}
              {tracked.quotation.validUntil ? ` · valid until ${new Date(tracked.quotation.validUntil).toLocaleDateString()}` : ''}
            </p>
            <p className="biz-small mt-3">
              Accepting a price offer means you want to proceed. It does not place an order, take a
              payment or create an invoice; a person confirms the next step with you.
            </p>
            {tracked.quotation.answerable && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="biz-btn biz-btn--primary biz-btn--inline" disabled={busy} onClick={() => void respond('accept')}>
                  Accept this price offer
                </button>
                <button type="button" className="biz-btn biz-btn--quiet biz-btn--inline" disabled={busy} onClick={() => void respond('decline')}>
                  Decline
                </button>
              </div>
            )}
          </BizCard>
        )}

        {tracked.lines.length > 0 && (
          <ul className="biz-quote-lines mt-4">
            {tracked.lines.map((line) => (
              <li key={`${line.name}-${line.quantity}`} className="biz-quote-line">
                <span className="biz-quote-line-qty">{line.quantity}×</span>
                <span className="biz-quote-line-name">
                  {line.name}
                  {line.note ? <span className="biz-quote-line-note">{line.note}</span> : null}
                </span>
                <span className={`biz-quote-line-price${line.priceStatus === 'confirmed' ? '' : ' is-request'}`}>
                  {line.priceStatus === 'confirmed' ? 'Priced' : 'Price on request'}
                </span>
              </li>
            ))}
          </ul>
        )}

        {tracked.history.length > 0 && (
          <ol className="biz-quote-history">
            {tracked.history.map((entry) => (
              <li key={`${entry.status}-${entry.at}`}>
                <span className="biz-quote-history-dot" aria-hidden="true" />
                <span className="biz-quote-history-label">{customerPriceCopy(entry.label)}</span>
                <time dateTime={entry.at} className="biz-small">
                  {new Date(entry.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }

  if (stage === 'code') {
    return (
      <form className="biz-quote-track" onSubmit={verify} noValidate>
        <h3 className="biz-h3">Enter the code we sent</h3>
        <p className="biz-body mt-2">
          {customerPriceCopy(lookup?.message) || 'Check the number or address on the request for a six-digit code.'}
          {lookup?.hint ? ` We sent it to ${lookup.hint}.` : ''}
        </p>
        {lookup?.support && <p className="biz-small mt-2">{lookup.support}</p>}
        <Field id="q-code" label="Six-digit code" required error={error ?? undefined}>
          <input
            id="q-code" name="code" className={fieldClass} inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setError(null); }}
            aria-invalid={Boolean(error)}
          />
        </Field>
        <div className="biz-quote-actions">
          <button type="submit" className="biz-btn biz-btn--primary biz-btn--inline" disabled={busy}>
            {busy ? 'Checking…' : 'Show my request'}
          </button>
          <button type="button" className="biz-btn biz-btn--quiet biz-btn--inline" onClick={() => { setStage('reference'); setCode(''); setError(null); }}>
            Use a different reference
          </button>
        </div>
        <p className="biz-small mt-3">
          <ShieldCheck className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          The code expires quickly and can only be tried a few times. It is never shown on screen.
        </p>
      </form>
    );
  }

  return (
    <form className="biz-quote-track" onSubmit={requestCode} noValidate>
      <h3 className="biz-h3">Follow a request</h3>
      <p className="biz-body mt-2">
        Enter the reference from your receipt. We will send a short code to the WhatsApp number or
        email on the request, so only you can open it — a reference on its own is not enough.
      </p>
      <Field id="q-reference" label="Reference" required error={error ?? undefined}>
        <input
          id="q-reference" name="reference" className={fieldClass} placeholder="REQ-BIZ-26-0001"
          autoComplete="off" value={reference}
          onChange={(event) => { setReference(event.target.value); setError(null); }}
          aria-invalid={Boolean(error)}
        />
      </Field>
      <div className="biz-quote-actions">
        <button type="submit" className="biz-btn biz-btn--primary biz-btn--inline" disabled={busy}>
          {busy ? 'Sending a code…' : 'Send me a code'}
        </button>
      </div>
      <p className="biz-small mt-3">
        No account needed. If the code does not arrive, call 053 734 5524 and we will confirm the
        reference with you directly.
      </p>
    </form>
  );
};

/* ------------------------------------------------------------------------- */
/* 4. The page                                                               */
/* ------------------------------------------------------------------------- */

export const BusinessQuotationsPage = ({ media, copy }: { media?: Record<string, MediaAsset>; copy?: Record<string, string> }) => {
  const selection = useSelection();

  return (
    <>
      <BizSection tone="light" wash label="Ask Price">
        <BizContainer>
          <div className="max-w-3xl">
            <p className="biz-eyebrow">Ask Price</p>
            <h1 className="biz-display mt-3">Tell us what you need. We will price it.</h1>
            <p className="biz-lead mt-5">
              Your selection comes with you. A person at CodeRx reads the request, confirms what
              works together, prices it and sends you a written price offer.
              {selection.empty ? '' : ' Nothing is ordered and nothing is charged — this is an enquiry.'}
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <BizChip>No account needed</BizChip>
              <BizChip>No online payment</BizChip>
              <BizChip>Written price offer by a person</BizChip>
            </div>
          </div>
        </BizContainer>
      </BizSection>
      <BusinessAdSlot placement="quotations" media={media} copy={copy} />

      <BizSection tone="white" label="Price Enquiry Details" id="request">
        <BizContainer>
          <div className="biz-quote-layout">
            <RequestForm />
          </div>
        </BizContainer>
      </BizSection>

      <BizSection tone="light" label="Enquiry Status" id="track">
        <BizContainer>
          <div className="biz-quote-layout">
            <TrackingSection />
          </div>
        </BizContainer>
      </BizSection>

      <BizSection tone="white" label="Price Enquiry Support">
        <BizContainer>
          <div className="biz-quote-support">
            <div>
              <p className="biz-eyebrow">Need a hand?</p>
              <h2 className="biz-h3 mt-2">We are here if you need us.</h2>
              <p className="biz-small mt-2">For help with a request or its reference, contact the CodeRx team.</p>
            </div>
            <BizLinkButton to={businessPath('contact')} variant="secondary" inline>
              Contact support
            </BizLinkButton>
          </div>
        </BizContainer>
      </BizSection>
      <BusinessAdSlot placement="quotations" position="lower" media={media} copy={copy} />
    </>
  );
};
