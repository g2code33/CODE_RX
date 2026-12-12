/**
 * The floating technology ecosystem — the hero's centrepiece.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS ACTUALLY IS
 * ─────────────────────────────────────────────────────────────────────────────
 * **Layered visual inspection.** Twelve drawn objects, each stamped with a depth
 * band that sets its scale, blur and opacity, animated with transforms on a
 * compositor. It is not a 3D model and it is not a product photograph. The phase
 * forbids claiming otherwise, so the hero's copy says "drag to explore the
 * setup" and the caption names it as a composition.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE OBJECTS ARE DRAWN, NOT PHOTOGRAPHED
 * ─────────────────────────────────────────────────────────────────────────────
 * See `BUSINESS_ECOSYSTEM` in `src/data/business.ts`. Short version: no approved
 * product photography exists; the only candidate set is unlicensed material from
 * an unapproved draft; and a pile of mismatched stock cut-outs would misrepresent
 * both the equipment and the brand. A drawn glyph is honest; a borrowed photo is
 * not. `EcosystemObject.asset` already wins over the glyph when it is set, so
 * supplying real imagery needs no code change.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MOTION BUDGET
 * ─────────────────────────────────────────────────────────────────────────────
 *   float    one slow sine bob per object, phase-offset — never in step
 *   recede   scroll-linked drift outward + slight dim as the hero leaves
 *   inspect  drag lifts an object and names it; release settles it back
 *   reveal   one assembly on entry, in depth order
 *
 * No rotation, no orbit, no glow, no colour cycling, no looping background.
 * Under `prefers-reduced-motion` float and recede do not run at all; the objects
 * sit still in their final positions, still visible, still operable.
 */
import { useCallback, useState } from 'react';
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
import {
  BUSINESS_ECOSYSTEM,
  ECOSYSTEM_ASSET_COUNT,
  ECOSYSTEM_TOTAL,
  type EcosystemObject,
} from '../../data/business';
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

  const [inspected, setInspected] = useState<string | null>(null);
  const active = BUSINESS_ECOSYSTEM.find((object) => object.id === inspected) ?? null;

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
            {BUSINESS_ECOSYSTEM.map((object, index) => (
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
            <p className="biz-ecosystem-caption-title">A complete business setup</p>
            <p className="biz-ecosystem-caption-body">
              {ECOSYSTEM_ASSET_COUNT === 0
                ? 'Twelve drawn objects, not photographs — product photography is pending approval.'
                : `${ECOSYSTEM_TOTAL} objects in the setup.`}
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
              <p className="biz-body mt-1">{active.role}</p>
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
            Drag an object to inspect it, or select one from the list below.
          </p>
        )}
      </div>

      {/* The accessible, always-present equivalent of the composition. */}
      <ul className="biz-ecosystem-list">
        {BUSINESS_ECOSYSTEM.map((object) => (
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
