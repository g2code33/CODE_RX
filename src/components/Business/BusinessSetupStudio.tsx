/**
 * CodeRx Business Solutions — the Setup Studio.
 *
 * Six steps, and every one of them is *skippable forward and backward*. The brief
 * asks for clear progress and the ability to revise; it also asks not to make a
 * workflow unnecessarily long. So:
 *
 *   · the step list is visible and clickable, so a customer can jump back to any
 *     earlier step (and the review step) without walking the whole path again
 *   · nothing blocks on a required field except choosing a business type, which
 *     is the one answer that changes what is recommended
 *   · the selection is saved continuously, so closing the tab loses nothing
 *
 * Steps 2–6 write into the SAME selection the Quick Selection panel uses, so a
 * customer can add three items here, close the studio, and open the panel to find
 * exactly those three.
 */
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CircleHelp,
  Info,
  Loader2,
  Package,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';
import { businessApi, type CompatibilityAnswer, type PublicProduct } from '../../lib/business/api';
import { businessPath } from '../../lib/business/routes';
import { kindForCategory } from '../../lib/business/selection';
import { useSelection } from '../../lib/business/useSelection';
import {
  RECOMMENDATION_DISCLAIMER,
  STUDIO_BUSINESS_TYPES,
  businessTypeLabel,
  groupRecommendations,
  proposedPackages,
  recommendForBusinessType,
} from '../../lib/business/recommend';
import { BizCard, BizChip, BizContainer, BizLinkButton, BizSection } from './BizPrimitives';
import { useCataloguePrices } from './useCataloguePrices';

const STEPS = [
  { id: 1, label: 'Business type', short: 'Type' },
  { id: 2, label: 'Requirements', short: 'Needs' },
  { id: 3, label: 'Choose solutions', short: 'Choose' },
  { id: 4, label: 'Configure', short: 'Configure' },
  { id: 5, label: 'Review', short: 'Review' },
  { id: 6, label: 'Save or request', short: 'Save' },
] as const;

/** The questions that genuinely change a recommendation, and no others. */
const REQUIREMENTS = [
  {
    key: 'counters',
    label: 'How many counters or tills will be working at the same time?',
    help: 'This decides whether one till is enough or the software has to run several.',
    options: ['1', '2', '3 or more'],
  },
  {
    key: 'stock',
    label: 'Does the business need to track stock, or only record sales?',
    help: 'Stock control changes which software edition fits, and whether a scanner earns its place.',
    options: ['Sales only', 'Stock as well'],
  },
  {
    key: 'power',
    label: 'Does the power supply interrupt the working day?',
    help: 'If it does, backup power is part of the setup rather than an afterthought.',
    options: ['Rarely', 'Most weeks', 'Most days'],
  },
  {
    key: 'existing',
    label: 'Is there equipment already in use that has to keep working?',
    help: 'Records that already exist change the migration work, not the hardware.',
    options: ['Nothing yet', 'Some equipment', 'A whole system'],
  },
] as const;

export const BusinessSetupStudio = () => {
  const selection = useSelection();
  const prices = useCataloguePrices();
  const reduce = useReducedMotion() === true;

  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState(1);
  const [compat, setCompat] = useState<Record<string, CompatibilityAnswer>>({});

  const { state, setBusinessType, setRequirement, add, remove, setQty, noteFor } = selection;
  const businessType = state.studio.businessType;

  // Resume where the customer left off: if they already chose a type, start at the
  // step after it rather than making them re-answer a question they answered.
  useEffect(() => {
    if (businessType && step === 1) setStep(2);
    // Deliberately only on first read of a restored business type.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await businessApi.products();
      if (cancelled) return;
      if (result.ok) setProducts(result.data);
      else setLoadError(result.error);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const recommendations = useMemo(
    () => recommendForBusinessType({ products, businessType }),
    [products, businessType],
  );
  const groups = useMemo(() => groupRecommendations(recommendations), [recommendations]);
  const packages = useMemo(() => proposedPackages(products), [products]);

  /** Compatibility for the chosen lines, asked of the server, never inferred. */
  useEffect(() => {
    const ids = state.lines.filter((line) => line.kind !== 'service').map((line) => line.publicId);
    if (ids.length < 2) { setCompat({}); return; }
    let cancelled = false;
    (async () => {
      const anchor = ids[0];
      const result = await businessApi.checkCompatibility(
        ids.slice(1).map((id) => ({ a: { type: 'product', id: anchor }, b: { type: 'product', id } })),
      );
      if (cancelled || !result.ok) return;
      const map: Record<string, CompatibilityAnswer> = {};
      ids.slice(1).forEach((id, index) => {
        const answer = result.data.results[index];
        if (answer) map[id] = answer;
      });
      setCompat(map);
    })();
    return () => { cancelled = true; };
  }, [state.lines]);

  const chosenIds = new Set(state.lines.map((line) => line.publicId));
  const categoryIdsChosen = [...new Set(state.lines.map((line) => {
    const product = products.find((entry) => entry.publicId === line.publicId);
    return product?.categoryId || '';
  }).filter(Boolean))];

  // --- readiness ---------------------------------------------------------
  // The roadmap is explicit: name the exact missing things, never "please fill
  // all fields".
  const missing = useMemo(() => {
    const gaps: string[] = [];
    if (!businessType) gaps.push('business type');
    if (!state.lines.some((line) => line.kind !== 'service')) gaps.push('at least one product');
    if (!state.studio.requirements.counters) gaps.push('how many counters');
    return gaps;
  }, [businessType, state.lines, state.studio.requirements.counters]);
  const conflicts = Object.values(compat).filter((answer) => answer.state === 'needs_verification');
  const ready = missing.length === 0;

  const canGoTo = (target: number): boolean => target < step || ready || target <= 2;

  const goNext = () => setStep((current) => Math.min(current + 1, 6));
  const goBack = () => setStep((current) => Math.max(current - 1, 1));

  if (loading) {
    return (
      <BizSection tone="white" label="Setup Studio">
        <BizContainer>
          <div className="flex items-center gap-2 text-[var(--biz-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span className="biz-body">Preparing the studio…</span>
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  if (loadError) {
    return (
      <BizSection tone="white" label="Setup Studio">
        <BizContainer>
          <div className="biz-empty-state" role="status">
            <Info className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
            <h1 className="biz-h2 mt-3">The studio could not load the catalogue</h1>
            <p className="biz-body mt-2">{loadError}</p>
            <p className="biz-small mt-2">This is not an empty catalogue — it is a request that did not finish.</p>
            <BizLinkButton to={businessPath('contact')} variant="primary" className="mt-5">
              Ask us instead
            </BizLinkButton>
          </div>
        </BizContainer>
      </BizSection>
    );
  }

  return (
    <>
      <BizSection tone="white" label="Setup Studio">
        <BizContainer>
          <div className="biz-studio">
            {/* --- progress ------------------------------------------------ */}
            <nav className="biz-studio-progress" aria-label="Setup steps">
              <ol className="biz-studio-steps">
                {STEPS.map((entry) => {
                  const complete = entry.id < step;
                  const current = entry.id === step;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className={`biz-studio-step ${current ? 'is-current' : ''} ${complete ? 'is-complete' : ''}`}
                        aria-current={current ? 'step' : undefined}
                        disabled={!canGoTo(entry.id)}
                        onClick={() => canGoTo(entry.id) && setStep(entry.id)}
                      >
                        <span className="biz-studio-step-num">
                          {complete ? <Check className="h-3 w-3" aria-hidden="true" /> : entry.id}
                        </span>
                        <span className="biz-studio-step-label">{entry.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              <p className="biz-small mt-3">
                Step {step} of 6
                {missing.length > 0 ? ` · still needed: ${missing.join(', ')}` : ' · ready to review'}
              </p>
            </nav>

            <div className="biz-studio-main">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={step}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8 }}
                  transition={reduce ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                >
                  {/* ---------------- 1. business type ------------------ */}
                  {step === 1 && (
                    <div>
                      <h1 className="biz-h2">What kind of business is this for?</h1>
                      <p className="biz-lead mt-2">
                        This is the only answer that changes what we suggest. It is about the kind of
                        business, not about a package — we do not have a pre-made package per sector.
                      </p>
                      <ul className="mt-6 grid list-none gap-2 p-0 sm:grid-cols-2">
                        {STUDIO_BUSINESS_TYPES.map((type) => (
                          <li key={type.id}>
                            <button
                              type="button"
                              className={`biz-studio-type ${businessType === type.id ? 'is-selected' : ''}`}
                              aria-pressed={businessType === type.id}
                              onClick={() => setBusinessType(type.id)}
                            >
                              <span className="biz-studio-type-label">{type.label}</span>
                              <span className="biz-studio-type-blurb">{type.blurb}</span>
                              {businessType === type.id && (
                                <Check className="biz-studio-type-tick h-4 w-4" aria-hidden="true" />
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                      <p className="biz-small mt-4">
                        Not sure? Choose the closest — you can change it at any point, and nothing is
                        fixed by answering.
                      </p>
                    </div>
                  )}

                  {/* ---------------- 2. requirements ------------------- */}
                  {step === 2 && (
                    <div>
                      <h2 className="biz-h2">What does the business need it to do?</h2>
                      <p className="biz-lead mt-2">
                        Four questions, and only because each one changes what fits. Skip any you
                        would rather answer with us.
                      </p>
                      <div className="mt-6 space-y-5">
                        {REQUIREMENTS.map((question) => (
                          <fieldset key={question.key} className="biz-studio-q">
                            <legend className="biz-body font-semibold">{question.label}</legend>
                            <p className="biz-small mt-0.5">{question.help}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {question.options.map((option) => {
                                const chosen = state.studio.requirements[question.key] === option;
                                return (
                                  <button
                                    key={option}
                                    type="button"
                                    className="biz-chip-btn"
                                    aria-pressed={chosen}
                                    onClick={() => setRequirement(question.key, chosen ? '' : option)}
                                  >
                                    {option}
                                  </button>
                                );
                              })}
                            </div>
                          </fieldset>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ---------------- 3. choose ------------------------- */}
                  {step === 3 && (
                    <div>
                      <h2 className="biz-h2">
                        {businessType ? `What a ${businessTypeLabel(businessType).toLowerCase()} usually needs` : 'Choose what fits'}
                      </h2>
                      <p className="biz-lead mt-2">
                        Grouped by category, in the order a setup is usually planned. Add what applies
                        — you can adjust quantities and remove anything later.
                      </p>
                      <p className="biz-studio-disclaimer">{RECOMMENDATION_DISCLAIMER}</p>

                      {groups.length === 0 ? (
                        <div className="biz-empty-state mt-6">
                          <Boxes className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
                          <p className="biz-h3 mt-3">Nothing to show for that yet</p>
                          <p className="biz-body mt-2">
                            No published products are associated with this business type. You can
                            still browse the whole catalogue.
                          </p>
                          <BizLinkButton to={businessPath('products')} variant="secondary" className="mt-4">
                            Browse the catalogue
                          </BizLinkButton>
                        </div>
                      ) : (
                        groups.map((group) => (
                          <div key={group.categoryId} className="mt-6">
                            <h3 className="biz-h3">{group.label}</h3>
                            <ul className="mt-2 grid list-none gap-2 p-0 sm:grid-cols-2">
                              {group.items.map((entry) => (
                                <li key={entry.product.publicId}>
                                  <ChoosableProduct
                                    product={entry.product}
                                    reason={entry.reasons[0]?.text}
                                    chosen={chosenIds.has(entry.product.publicId)}
                                    onAdd={() => add({
                                      publicId: entry.product.publicId,
                                      kind: kindForCategory(entry.product.categoryId),
                                      name: entry.product.name,
                                    })}
                                    price={prices.forProduct(entry.product.publicId)}
                                    formatPrice={prices.format}
                                  />
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))
                      )}

                      {/* Packages: proposals, clearly labelled as such. */}
                      {packages.length > 0 && (
                        <div className="mt-8">
                          <h3 className="biz-h3">Business packages</h3>
                          <p className="biz-small mt-1">
                            The booklet proposes these. Their contents are proposed and their terms
                            are still to be confirmed, so they are shown as a plan rather than an
                            offer — not as a recommended set.
                          </p>
                          <ul className="mt-2 grid list-none gap-2 p-0 sm:grid-cols-2">
                            {packages.map((product) => (
                              <li key={product.publicId}>
                                <ChoosableProduct
                                  product={product}
                                  reason="Proposed contents; terms to be confirmed"
                                  chosen={chosenIds.has(product.publicId)}
                                  onAdd={() => add({
                                    publicId: product.publicId,
                                    kind: kindForCategory(product.categoryId),
                                    name: product.name,
                                  })}
                                  price={prices.forProduct(product.publicId)}
                                  formatPrice={prices.format}
                                  proposed
                                />
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ---------------- 4. configure ----------------------- */}
                  {step === 4 && (
                    <div>
                      <h2 className="biz-h2">Adjust the setup</h2>
                      <p className="biz-lead mt-2">
                        Quantities, notes, and what we know about how the pieces sit together.
                      </p>

                      {state.lines.length === 0 ? (
                        <div className="biz-empty-state mt-6">
                          <Boxes className="h-6 w-6 text-[var(--biz-accent)]" aria-hidden="true" />
                          <p className="biz-h3 mt-3">Nothing chosen yet</p>
                          <p className="biz-body mt-2">Go back a step to add the first item.</p>
                          <button type="button" className="biz-btn biz-btn--secondary mt-4" onClick={() => setStep(3)}>
                            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                            Choose solutions
                          </button>
                        </div>
                      ) : (
                        <ul className="mt-6 list-none space-y-2 p-0">
                          {state.lines.map((line) => {
                            const answer = compat[line.publicId];
                            return (
                              <li key={line.publicId} className="biz-studio-line">
                                <div className="biz-studio-line-main">
                                  <div className="min-w-0">
                                    <p className="biz-body font-semibold">{line.name}</p>
                                    <p className="biz-small">
                                      {line.kind === 'service' ? 'Service' : line.kind === 'package' ? 'Package — proposed contents' : 'Product'}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <div className="biz-stepper" role="group" aria-label={`Quantity for ${line.name}`}>
                                      <button
                                        type="button"
                                        className="biz-stepper-btn"
                                        onClick={() => setQty(line.publicId, line.quantity - 1)}
                                        aria-label={`One fewer ${line.name}`}
                                      >−</button>
                                      <span className="biz-stepper-value">{line.quantity}</span>
                                      <button
                                        type="button"
                                        className="biz-stepper-btn"
                                        onClick={() => setQty(line.publicId, line.quantity + 1)}
                                        aria-label={`One more ${line.name}`}
                                      >+</button>
                                    </div>
                                    <button
                                      type="button"
                                      className="biz-sel-remove"
                                      onClick={() => remove(line.publicId)}
                                      aria-label={`Remove ${line.name}`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>

                                <input
                                  type="text"
                                  className="biz-sel-note-input mt-2"
                                  value={line.note}
                                  onChange={(event) => noteFor(line.publicId, event.target.value)}
                                  placeholder="A note about this item"
                                  aria-label={`Note about ${line.name}`}
                                />

                                {/* Compatibility, when the server has an answer. */}
                                {answer && (
                                  <p className={`biz-studio-compat biz-studio-compat--${answer.state}`}>
                                    {answer.state === 'confirmed' ? <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                      : answer.state === 'recommended' ? <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                                        : <CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />}
                                    <span>
                                      <strong>{answer.label}</strong>
                                      {' — '}
                                      {answer.explanation}
                                      {answer.basisLabel ? ` ${answer.basisLabel}.` : ''}
                                    </span>
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {categoryIdsChosen.length > 0 && state.lines.length > 0 && (
                        <div className="mt-6">
                          <p className="biz-eyebrow">Services that go with this</p>
                          <ul className="mt-2 grid list-none gap-2 p-0 sm:grid-cols-2">
                            {products
                              .filter((product) => product.categoryId === 'services' && !chosenIds.has(product.publicId))
                              .slice(0, 4)
                              .map((product) => (
                                <li key={product.publicId}>
                                  <ChoosableProduct
                                    product={product}
                                    reason="Puts the equipment into service and keeps it there"
                                    chosen={false}
                                    onAdd={() => add({ publicId: product.publicId, kind: 'service', name: product.name })}
                                    price={prices.forProduct(product.publicId)}
                                    formatPrice={prices.format}
                                  />
                                </li>
                              ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ---------------- 5. review ------------------------- */}
                  {step === 5 && (
                    <div>
                      <h2 className="biz-h2">Your proposed setup</h2>
                      <p className="biz-lead mt-2">
                        Everything you have chosen, with what is confirmed and what is not.
                      </p>

                      {state.studio.requirements && Object.keys(state.studio.requirements).length > 0 && (
                        <div className="biz-studio-summary-block mt-5">
                          <p className="biz-eyebrow">What you told us</p>
                          <ul className="mt-1 list-none space-y-1 p-0">
                            {REQUIREMENTS.map((question) => {
                              const answer = state.studio.requirements[question.key];
                              if (!answer) return null;
                              return (
                                <li key={question.key} className="biz-small">
                                  <span className="text-[var(--biz-text)]">{question.label}</span>{' '}
                                  <strong>{answer}</strong>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}

                      {state.lines.length === 0 ? (
                        <p className="biz-body mt-5">Nothing is selected, so there is nothing to review yet.</p>
                      ) : (
                        <ul className="mt-5 list-none space-y-2 p-0">
                          {state.lines.map((line) => (
                            <li key={line.publicId} className="biz-studio-review-line">
                              <span className="biz-body">
                                {line.quantity} × <strong>{line.name}</strong>
                              </span>
                              {prices.forProduct(line.publicId)
                                ? <span className="biz-sel-price">{prices.format((prices.forProduct(line.publicId)?.minor || 0) * line.quantity)}</span>
                                : <span className="biz-sel-price biz-sel-price--request">Price on request</span>}
                            </li>
                          ))}
                        </ul>
                      )}

                      {conflicts.length > 0 && (
                        <div className="biz-studio-caveat mt-5">
                          <p className="biz-body font-semibold">
                            {conflicts.length} {conflicts.length === 1 ? 'pairing needs' : 'pairings need'} verification
                          </p>
                          <p className="biz-small mt-1">
                            These are not known to be incompatible — we simply have not confirmed
                            them. We will check before anything is quoted.
                          </p>
                        </div>
                      )}

                      {missing.length > 0 && (
                        <div className="biz-studio-caveat mt-4">
                          <p className="biz-body font-semibold">Still needed</p>
                          <p className="biz-small mt-1">
                            {missing.join(', ')}. You can still save and come back to it.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ---------------- 6. save / request ---------------- */}
                  {step === 6 && (
                    <div>
                      <h2 className="biz-h2">Keep it, or ask for a quotation</h2>
                      <p className="biz-lead mt-2">
                        Your setup is already saved in this browser. Nothing is submitted unless you
                        choose to, and nothing is ordered by saving it.
                      </p>

                      <div className="mt-6 grid gap-3 sm:grid-cols-2">
                        <BizCard className="h-full">
                          <Trophy className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
                          <h3 className="biz-h3 mt-2">Saved here</h3>
                          <p className="biz-body mt-1.5">
                            {selection.empty
                              ? 'There is nothing in your selection yet.'
                              : `${selection.count} ${selection.count === 1 ? 'item' : 'items'} saved in this browser. It will be here when you come back on this device.`}
                          </p>
                          <button
                            type="button"
                            className="biz-btn biz-btn--secondary biz-btn--inline mt-3 !min-h-[36px] !px-3 !text-[0.8rem]"
                            onClick={selection.flush}
                          >
                            Save now
                          </button>
                        </BizCard>

                        <BizCard className="h-full">
                          <Package className="h-5 w-5 text-[var(--biz-accent)]" aria-hidden="true" />
                          <h3 className="biz-h3 mt-2">Ask for a quotation</h3>
                          <p className="biz-body mt-1.5">
                            Your setup is sent to us as an enquiry. A person prepares a written
                            quotation — this is not an order and there is no payment step.
                          </p>
                          <BizLinkButton
                            to={`${businessPath('quotations')}#request`}
                            variant="secondary"
                            inline
                            className="mt-3 !min-h-[36px] !px-3 !text-[0.8rem]"
                          >
                            Request a quotation
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </BizLinkButton>
                        </BizCard>
                      </div>

                      <p className="biz-small mt-4">
                        The quotation request form arrives with the next phase. Your setup is ready
                        for it, and nothing you have chosen is lost in the meantime.
                      </p>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>

              {/* --- controls ---------------------------------------------- */}
              <div className="biz-studio-controls">
                <button
                  type="button"
                  className="biz-btn biz-btn--quiet"
                  onClick={goBack}
                  disabled={step === 1}
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </button>
                {step < 6 ? (
                  <button
                    type="button"
                    className="biz-btn biz-btn--primary"
                    onClick={goNext}
                    disabled={step === 1 && !businessType}
                  >
                    {step === 1 && !businessType ? 'Choose a business type to continue' : 'Continue'}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button type="button" className="biz-btn biz-btn--secondary" onClick={() => { selection.openPanel(); }}>
                    View your selection
                  </button>
                )}
              </div>
            </div>

            {/* --- the live summary ---------------------------------------- */}
            <aside className="biz-studio-summary" aria-label="Your setup so far">
              <p className="biz-eyebrow">Your setup</p>
              {selection.empty ? (
                <p className="biz-small mt-2">Nothing chosen yet. Your setup appears here as you add it.</p>
              ) : (
                <>
                  <p className="biz-body mt-2">
                    {selection.count} {selection.count === 1 ? 'item' : 'items'} ·{' '}
                    {selection.units} {selection.units === 1 ? 'unit' : 'units'}
                  </p>
                  <ul className="mt-2 list-none space-y-1 p-0">
                    {state.lines.slice(0, 6).map((line) => (
                      <li key={line.publicId} className="biz-small truncate">
                        {line.quantity} × {line.name}
                      </li>
                    ))}
                    {state.lines.length > 6 && (
                      <li className="biz-small">and {state.lines.length - 6} more…</li>
                    )}
                  </ul>
                </>
              )}
              <div className="mt-3">
                <BizChip>{businessType ? businessTypeLabel(businessType) : 'No business type yet'}</BizChip>
              </div>
              {missing.length > 0 && (
                <p className="biz-small mt-2">Still needed: {missing.join(', ')}.</p>
              )}
              {!selection.empty && (
                <button
                  type="button"
                  className="biz-cat-link mt-3"
                  onClick={selection.openPanel}
                >
                  Open the full selection
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </aside>
          </div>
        </BizContainer>
      </BizSection>
    </>
  );
};

/**
 * A product with an add control.
 *
 * Shows the confirmed price when there is one and "Price on request" when there is
 * not — never a number that the server did not confirm.
 */
const ChoosableProduct = ({
  product,
  reason,
  chosen,
  onAdd,
  price,
  formatPrice,
  proposed = false,
}: {
  product: PublicProduct;
  reason?: string;
  chosen: boolean;
  onAdd: () => void;
  price?: { minor: number; currency: string };
  formatPrice: (minor: number) => string;
  proposed?: boolean;
}) => (
  <div className={`biz-studio-choice ${chosen ? 'is-chosen' : ''}`}>
    <div className="min-w-0 flex-1">
      <p className="biz-body font-semibold">{product.name}</p>
      {reason && <p className="biz-small mt-0.5">{reason}</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {price
          ? <span className="biz-sel-price">{formatPrice(price.minor)}</span>
          : <span className="biz-sel-price biz-sel-price--request">Price on request</span>}
        {proposed && <span className="biz-chip">Proposed</span>}
        {Object.keys(product.specs).length === 0 && <span className="biz-chip">Specs pending</span>}
      </div>
    </div>
    <button
      type="button"
      className={`biz-studio-add ${chosen ? 'is-chosen' : ''}`}
      onClick={onAdd}
      aria-label={chosen ? `Add another ${product.name}` : `Add ${product.name} to your setup`}
    >
      {chosen ? <Check className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
    </button>
  </div>
);
