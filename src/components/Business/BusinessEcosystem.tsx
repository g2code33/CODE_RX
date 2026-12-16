/**
 * A lightweight, layered preview of published PHANTOM products.
 *
 * Product names and descriptions are fetched from the same public catalogue as
 * the product grid; unpublished and sample records are never substituted. The
 * existing coordinates and glyphs are only an art-directed layout, not claims
 * about a product's appearance. Product photography appears on the product
 * cards/detail page through the public media endpoint.
 *
 * Motion stays compositor-driven and restrained: staggered entry, slow float,
 * optional scroll-linked drift, and drag-to-inspect. Reduced-motion preferences
 * leave every product still visible and operable.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import type { MotionValue, PanInfo } from 'framer-motion';
import {
  ArrowRight,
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
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { businessPath } from '../../lib/business/routes';
import { businessApi, type PublicCategory, type PublicProduct } from '../../lib/business/api';
import { BUSINESS_ECOSYSTEM, type EcosystemObject } from '../../data/business';
import {
  BIZ_DEPTH_BLUR,
  BIZ_DEPTH_OPACITY,
  BIZ_ECOSYSTEM_STAGGER,
  BIZ_FLOAT_AMPLITUDE,
  BIZ_FLOAT_DURATION,
  BIZ_RECEDE_OPACITY,
  BIZ_RECEDE_OFFSET,
  BIZ_RECEDE_SPREAD,
  useBusinessMotion,
} from '../../lib/business/motion';
import { useScrollLinkedMotion } from '../../lib/useScrollLinkedMotion';

const GLYPHS: Record<EcosystemObject['glyph'], LucideIcon> = {
  monitor: Monitor,
  laptop: Laptop,
  tablet: Tablet,
  printer: Printer,
  scan: ScanLine,
  wallet: Wallet,
  tv: Tv,
  smartphone: Smartphone,
  router: Router,
  wifi: Wifi,
  hardDrive: HardDrive,
  cpu: Cpu,
};

/**
 * One object in the composition.
 *
 * Split into its own component for one reason: the scroll-linked translate needs
 * `useTransform` per object, and a hook cannot be called inside the map's
 * conditional. Keeping it here means every hook in this file is unconditional and
 * therefore legal, and the parent stays readable.
 */
const EcoObject = ({
  object,
  index,
  reduced,
  live,
  spread,
  isActive,
  onInspect,
  onDragStart,
  onDragEnd,
}: {
  object: EcosystemObject;
  index: number;
  reduced: boolean;
  live: boolean;
  spread: MotionValue<number>;
  isActive: boolean;
  onInspect: () => void;
  onDragStart: () => void;
  onDragEnd: (info: PanInfo) => void;
}) => {
  const Icon = GLYPHS[object.glyph] ?? Monitor;
  const amplitude = BIZ_FLOAT_AMPLITUDE[object.depth];

  // Direction away from the composition's centre, so the cluster opens outward
  // rather than sliding sideways as one block.
  const dx = object.x - 50;
  const dy = object.y - 50;

  // Unconditional hooks; the values are simply not applied when `live` is false.
  const driftX = useTransform(spread, (value) => dx * (value - 1) * 0.5);
  const driftY = useTransform(spread, (value) => dy * (value - 1) * 0.5);

  const [dragging, setDragging] = useState(false);

  return (
    <motion.div
      className={`biz-eco-object biz-eco-object--${object.depth}${isActive ? ' is-active' : ''}`}
      style={{
        left: `${object.x}%`,
        top: `${object.y}%`,
        ['--eco-size' as string]: `${3.4 * object.scale}rem`,
      }}
      initial={reduced ? false : { opacity: 0, scale: 0.82, y: 14 }}
      animate={reduced ? undefined : { opacity: BIZ_DEPTH_OPACITY[object.depth], scale: 1, y: 0 }}
      transition={{
        duration: reduced ? 0 : 0.55,
        delay: reduced ? 0 : index * BIZ_ECOSYSTEM_STAGGER,
        ease: [0.16, 1, 0.3, 1],
      }}
    >
      <motion.button
        type="button"
        aria-label={`${object.label} — ${object.role}`}
        aria-pressed={isActive}
        className="biz-eco-button"
        onClick={onInspect}
        drag={!reduced}
        dragConstraints={{ left: -14, right: 14, top: -14, bottom: 14 }}
        dragElastic={0.16}
        dragMomentum={false}
        onDragStart={() => {
          setDragging(true);
          onDragStart();
        }}
        onDragEnd={(_, info) => {
          setDragging(false);
          onDragEnd(info);
        }}
        whileDrag={{ scale: 1.06, cursor: 'grabbing' }}
        whileHover={reduced ? undefined : { scale: 1.04 }}
        style={{
          filter: `blur(${BIZ_DEPTH_BLUR[object.depth]}px)`,
          ...(live ? { translateX: driftX, translateY: driftY } : {}),
        }}
        // The float: a slow sine bob, phase-offset per object. Running it on the
        // inner button keeps it independent of the drift and of the drag.
        animate={
          reduced || dragging
            ? undefined
            : {
                y: [0, -amplitude, 0],
                transition: {
                  duration: BIZ_FLOAT_DURATION,
                  repeat: Infinity,
                  ease: 'easeInOut',
                  delay: object.phase * 0.35,
                },
              }
        }
      >
        <span className="biz-eco-glyph" aria-hidden="true">
          <Icon className="biz-eco-icon" strokeWidth={1.4} />
        </span>
        <span className="biz-eco-label" aria-hidden="true">
          {object.label}
        </span>
        {isActive && <span className="biz-eco-marker" aria-hidden="true" />}
      </motion.button>
    </motion.div>
  );
};

export const BusinessEcosystem = () => {
  const bizMotion = useBusinessMotion();
  const live = useScrollLinkedMotion();
  const { scrollYProgress } = useScroll({ offset: BIZ_RECEDE_OFFSET });

  // A MotionValue, so the cluster's dimming never re-renders React on scroll.
  const clusterOpacity = useTransform(scrollYProgress, [0, 1], [1, BIZ_RECEDE_OPACITY]);
  const spread = useTransform(scrollYProgress, [0, 1], [1, BIZ_RECEDE_SPREAD]);

  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [catalogueError, setCatalogueError] = useState(false);
  const [inspected, setInspected] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void businessApi.publicCatalogue().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setProducts(result.data.products);
        setCategories(result.data.categories);
        setCatalogueError(false);
      } else {
        setProducts([]);
        setCatalogueError(true);
      }
    });
    return () => { cancelled = true; };
  }, []);

  // The existing art-directed coordinates are presentation only. Every label
  // and description in this composition comes from published PHANTOM records.
  const objects = useMemo(() => products.slice(0, BUSINESS_ECOSYSTEM.length).map((product, index) => {
    const placement = BUSINESS_ECOSYSTEM[index];
    const category = categories.find((entry) => entry.id === product.categoryId);
    return {
      ...placement,
      id: product.publicId,
      label: product.name,
      role: product.summary || product.tagline || category?.name || '',
    };
  }), [products, categories]);
  const active = objects.find((object) => object.id === inspected) ?? null;

  const onDragEnd = useCallback(
    (object: EcosystemObject, info: PanInfo) => {
      // A gesture that actually moved is an inspection. Below this distance it
      // was a tap, and the click handler already owns that.
      if (Math.abs(info.offset.x) + Math.abs(info.offset.y) > 6) setInspected(object.id);
    },
    [],
  );

  return (
    <div className="biz-ecosystem">
      <div className="biz-plate biz-ecosystem-plate">
        <div className="biz-ecosystem-glow" aria-hidden="true" />
        {/* The composition is `aria-hidden`: it is a visual arrangement of a list
            that is also rendered as text below. Announcing twelve buttons before
            the heading would be noise, and the list gives the same facts. */}
        <div className="biz-ecosystem-stage" aria-hidden="true">
          <motion.div
            className="biz-ecosystem-cluster"
            style={live && !bizMotion.reduced ? { opacity: clusterOpacity } : undefined}
          >
            {objects.map((object, index) => (
              <EcoObject
                key={object.id}
                object={object}
                index={index}
                reduced={bizMotion.reduced}
                live={live && !bizMotion.reduced}
                spread={spread}
                isActive={inspected === object.id}
                onInspect={() => setInspected(inspected === object.id ? null : object.id)}
                onDragStart={() => undefined}
                onDragEnd={(info) => onDragEnd(object, info)}
              />
            ))}
          </motion.div>
        </div>

        <div className="biz-ecosystem-caption">
          <div className="min-w-0">
            <p className="biz-ecosystem-caption-title">Published products</p>
            <p className="biz-ecosystem-caption-body">
              {catalogueError
                ? 'The current catalogue could not be reached.'
                : products.length
                  ? `${products.length} product${products.length === 1 ? '' : 's'} published in PHANTOM.`
                  : 'No products are published yet. This space will update when items go live.'}
            </p>
          </div>
          {/* The door into the room.
              This panel is a diagram; it is not the showroom. Given how much the
              platform's launch material talks about walking the showroom, a customer
              arriving here had no way to reach it — so the panel now says, in its own
              footer, what it is not, and offers the way in. */}
          <a className="biz-ecosystem-enter" href={businessPath('showroom')}>
            Walk through it
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* The inspector: a real panel, keyboard-reachable, dismissible. */}
      <div className="biz-ecosystem-inspector" aria-live="polite">
        {active ? (
          <>
            <div className="min-w-0">
              <p className="biz-eyebrow">In this setup</p>
              <p className="biz-h3 mt-2">{active.label}</p>
              {active.role && <p className="biz-body mt-1">{active.role}</p>}
            </div>
            <button
              type="button"
              className="biz-eco-reset"
              onClick={() => setInspected(null)}
              aria-label="Return to the whole setup"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Whole setup
            </button>
          </>
        ) : (
          <p className="biz-small">
            {objects.length ? 'Drag a published product to inspect it, or select one from the list below.' : catalogueError ? 'Reconnect and reload to see the live published catalogue.' : 'Published products will appear here when PHANTOM has items to show.'}
          </p>
        )}
      </div>

      {/* The accessible, always-present equivalent of the composition. */}
      <ul className="biz-ecosystem-list">
        {objects.map((object) => (
          <li key={object.id}>
            <button
              type="button"
              className="biz-ecosystem-list-item"
              aria-pressed={inspected === object.id}
              onClick={() => setInspected(inspected === object.id ? null : object.id)}
            >
              {object.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
