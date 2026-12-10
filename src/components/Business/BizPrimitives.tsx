/**
 * CodeRx Business Solutions — shared presentation primitives.
 *
 * These are deliberately few. Each one exists because the landing page needs it
 * in more than one place, and each one takes a `tone` rather than an assumption
 * about the ground it sits on, so a component never hardcodes which section it
 * belongs to. Nothing here owns state, fetches data or animates on a timer.
 */
import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';
import { motion } from 'framer-motion';
// `ArrowRight` is used by `BizPageLink` below.
import { ArrowRight } from 'lucide-react';
import { bizRiseVariants, bizFadeVariants, useBusinessMotion } from '../../lib/business/motion';
import { businessPath, type BusinessPageId } from '../../lib/business/routes';

/** Which ground a band is painted on. Drives the ink and the button variants. */
/**
 * Which band a section sits on.
 *
 * The division is the Society website's own white/light language, so there are
 * now only three grounds:
 *
 *   white  the page itself
 *   light  one shade deeper (`--brand-deep`), for alternation
 *   stage  the single dark band — the hero's floating ecosystem
 *
 * `stage` is deliberately not called "dark": the parent uses #040704 for exactly
 * two panels, not as a theme, and the name should stop anyone reaching for it as
 * a general-purpose background.
 */
export type BizTone = 'white' | 'light' | 'stage';

/**
 * The reusable page container.
 *
 * Every band of every business page sits inside this, so the left and right
 * edges line up from the first screen to the last. The `<section>` decision is
 * left to `BizSection`; this is only the measure.
 */
export const BizContainer = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`biz-container ${className}`.trim()}>{children}</div>
);

/**
 * A band of the page with a ground.
 *
 * `id` is a real anchor so a link can point at a section. The optional light
 * wash is one static radial — see the note in `index.css`: a *moving* light is
 * a glow effect, which this division does not use.
 */
export const BizSection = ({
  id,
  tone = 'white',
  children,
  className = '',
  label,
  wash = false,
}: {
  id?: string;
  tone?: BizTone;
  children: ReactNode;
  className?: string;
  /** Accessible name for the band, when it has no visible heading of its own. */
  label?: string;
  wash?: boolean;
}) => (
  <section
    id={id}
    aria-label={label}
    className={`biz-section biz-section--${tone} ${className}`.trim()}
  >
    {wash && <div className="biz-light" aria-hidden="true" />}
    <div className="relative">{children}</div>
  </section>
);

/**
 * A section heading.
 *
 * `eyebrow`, heading and lead are optional individually: the Setup Studio band
 * has no eyebrow and the closing band has no lead, and forcing a placeholder
 * into either would be worse than letting it be absent. The heading level is a
 * prop because the same component is an `<h2>` on the landing page and could be
 * an `<h1>` on a standalone page.
 */
export const BizSectionHeading = ({
  eyebrow,
  title,
  lead,
  level = 2,
  align = 'left',
  id,
}: {
  eyebrow?: string;
  title: ReactNode;
  lead?: ReactNode;
  level?: 1 | 2 | 3;
  align?: 'left' | 'center';
  id?: string;
}) => {
  const Heading = `h${level}` as ElementType;
  const headingClass = level === 1 ? 'biz-display' : 'biz-h2';
  return (
    <div className={`${align === 'center' ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'}`}>
      {eyebrow && <p className="biz-eyebrow">{eyebrow}</p>}
      <Heading id={id} className={`${headingClass} ${eyebrow ? 'mt-3' : ''}`.trim()}>{title}</Heading>
      {lead && <p className="biz-lead mt-4">{lead}</p>}
    </div>
  );
};

/**
 * The reveal wrapper.
 *
 * One job: fade and rise the block once, 16px, when it comes into view — and do
 * nothing at all under `prefers-reduced-motion`. The element is always in the
 * DOM; only its opacity and transform are animated, so no content is ever gated
 * behind an animation finishing.
 */
export const BizReveal = ({
  children,
  delay = 0,
  as = 'div',
  className = '',
}: {
  children: ReactNode;
  /** Stagger offset in seconds. Callers cap their own list length. */
  delay?: number;
  as?: 'div' | 'li';
  className?: string;
}) => {
  const bizMotion = useBusinessMotion();
  const Component = as === 'li' ? motion.li : motion.div;
  return (
    <Component
      className={className}
      variants={bizRiseVariants}
      initial={bizMotion.entrance.initial}
      whileInView="visible"
      viewport={{ once: true, amount: 0.2 }}
      transition={bizMotion.reduced ? { duration: 0 } : { delay }}
    >
      {children}
    </Component>
  );
};

/** A media swap: opacity only, never a scale or a slide. */
export const BizFade = ({ children, className = '' }: { children: ReactNode; className?: string }) => {
  const bizMotion = useBusinessMotion();
  return (
    <motion.div
      className={className}
      variants={bizFadeVariants}
      initial={bizMotion.entrance.initial}
      animate="visible"
    >
      {children}
    </motion.div>
  );
};

/** A surface. `interactive` adds the hover lift and the focus-within border. */
export const BizCard = ({
  children,
  interactive = false,
  plain = false,
  className = '',
  as = 'div',
  id,
}: {
  children: ReactNode;
  interactive?: boolean;
  plain?: boolean;
  className?: string;
  as?: 'div' | 'article' | 'li';
  /** Anchor target, so a link elsewhere on the page can land on this card. */
  id?: string;
}) => {
  const Component = as;
  return (
    <Component
      id={id}
      className={[
        'biz-card',
        plain ? 'biz-card--plain' : '',
        interactive ? 'biz-card--interactive' : '',
        className,
      ].filter(Boolean).join(' ')}
    >
      {children}
    </Component>
  );
};

type ButtonVariant = 'primary' | 'secondary' | 'quiet';

/**
 * A link that looks like a button.
 *
 * It is an `<a>`, not a `<button>` with an onClick that pushes state: these are
 * navigations, so they must work with ctrl-click, "open in new tab" and a
 * screen reader announcing a link. Internal addresses are plain paths served by
 * the same app; nothing here relies on a fragment being interpreted.
 */
export const BizLinkButton = ({
  to,
  variant = 'primary',
  children,
  inline = false,
  className = '',
  external = false,
  ...rest
}: {
  to: string;
  variant?: ButtonVariant;
  children: ReactNode;
  /** Opt out of the full-width button on 364 px screens. */
  inline?: boolean;
  className?: string;
  external?: boolean;
} & Omit<ComponentPropsWithoutRef<'a'>, 'href' | 'className' | 'children'>) => (
  <a
    href={to}
    className={[
      'biz-btn',
      `biz-btn--${variant}`,
      inline ? 'biz-btn--inline' : '',
      className,
    ].filter(Boolean).join(' ')}
    {...(external ? { rel: 'noopener noreferrer' } : {})}
    {...rest}
  >
    {children}
  </a>
);

/** Convenience for the most common internal link on the page. */
export const BizPageLink = ({
  page,
  variant = 'secondary',
  children,
  inline = true,
  className = '',
}: {
  page: BusinessPageId;
  variant?: ButtonVariant;
  children: ReactNode;
  inline?: boolean;
  className?: string;
}) => (
  <BizLinkButton to={businessPath(page)} variant={variant} inline={inline} className={className}>
    {children}
    <ArrowRight className="h-4 w-4" aria-hidden="true" />
  </BizLinkButton>
);

/**
 * A status chip. Used for the "In development" state, and later for the three
 * compatibility states — which is why it carries a word and not just a colour.
 */
export const BizChip = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <span className={`biz-chip ${className}`.trim()}>{children}</span>
);

/**
 * Loading and empty presentation.
 *
 * Both exist now, before there is anything to load, because the catalogue
 * screens in Phase 4 must not each invent their own spinner and their own way
 * of saying "nothing here yet".
 */
export const BizLoading = ({ label = 'Loading' }: { label?: string }) => (
  <div className="flex items-center gap-3 py-8" role="status" aria-live="polite">
    <span className="biz-spinner" aria-hidden="true" />
    <span className="biz-small">{label}</span>
  </div>
);

export const BizEmpty = ({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) => (
  <div className="biz-empty">
    <p className="biz-h3">{title}</p>
    {children && <p className="biz-body mt-2">{children}</p>}
  </div>
);
