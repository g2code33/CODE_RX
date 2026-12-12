/**
 * Which real catalogue record is displayed where, and as what.
 *
 * Every `publicId` below is a seeded record from
 * `functions/lib/business/seed.ts` — verified against a live
 * `GET /api/business/products`, which returned 44 records across the seven
 * categories. Nothing here invents a product.
 *
 * The mapping is deliberately explicit rather than derived from the category.
 * A category tells you *what* a product is about; it does not tell you whether it
 * belongs on a counter, a shelf or a panel, and getting that wrong is what makes
 * a showroom look like a spreadsheet with perspective. So each entry names its
 * model, its fixture and its slot.
 *
 * Honest fallbacks
 * ----------------
 * Where a record has no distinct physical form — a software edition, a support
 * agreement, a consumable sold as a pack — the entry says so and the room shows
 * a *representational* object (a licence box, an information station, a ream of
 * paper). Those are labelled in `representational: true` so the UI can say as
 * much, and no entry pretends a support contract is a machine.
 */
import type { DepartmentId } from './layout';
import type { ModelName } from './models';

export interface Placement {
  /** Real catalogue record. */
  publicId: string;
  /** Which model builder stands for it. */
  model: ModelName;
  /** Where it sits, relative to the zone's own centre. Metres. */
  offset: [number, number, number];
  /** Facing, radians. */
  rotationY?: number;
  /**
   * True when the object is a *representation* of something that is not a
   * physical product (software, a service, a consumable pack). The UI must not
   * present these as equipment specifications.
   */
  representational?: boolean;
  /** Inspection framing overrides, where the default is wrong for the shape. */
  inspect?: { distance: number; pitchDeg?: number };
  /**
   * Display scale for the model.
   *
   * Only used where a 1:1 object is illegible from the zone's viewing distance —
   * a 22 cm router mounted on a 4.6 m panel seen from 4 m away. This is a
   * *display* enlargement on a display board, not a false dimension claim: the
   * inspection view exists to show the real proportions, and no specification is
   * shown in 3D.
   */
  scale?: number;
}

export interface ZoneContent {
  department: Exclude<DepartmentId, 'overview'>;
  placements: Placement[];
}

/**
 * All seven zones.
 *
 * Product counts per zone come from the catalogue itself: software 5, POS 6,
 * computers 8, printers 4, networking 12, packages 3, services 6. That is 44, and
 * every one is placed — a department that showed four of its eight products
 * would be a lie about what the business sells.
 */
export const ZONES: ZoneContent[] = [
  {
    department: 'software',
    // Software has no physical form, so it is presented as licence boxes on a
    // lit wall panel — the honest retail form for a licence, not a computer.
    placements: [
      { publicId: 'biz-sw-startup-a', model: 'softwareBox', offset: [-1.05, 0, 0.28], representational: true, inspect: { distance: 0.75 } },
      { publicId: 'biz-sw-startup-b', model: 'softwareBox', offset: [-0.55, 0, 0.3], representational: true, inspect: { distance: 0.75 } },
      { publicId: 'biz-sw-startup-c', model: 'softwareBox', offset: [-0.05, 0, 0.28], representational: true, inspect: { distance: 0.75 } },
      { publicId: 'biz-sw-master', model: 'softwareBox', offset: [0.9, 0, 0.3], representational: true, inspect: { distance: 0.78 } },
      { publicId: 'biz-sw-advanced', model: 'softwareBox', offset: [1.42, 0, 0.3], representational: true, inspect: { distance: 0.78 } },
    ],
  },
  {
    department: 'pos',
    // The demonstration counter from the brief: terminal, customer display,
    // receipt printer, scanner and cash drawer as one working till.
    placements: [
      { publicId: 'biz-pos-terminal', model: 'posTerminal', offset: [0, 0, 0.02], inspect: { distance: 1.5 } },
      { publicId: 'biz-pos-customer-display', model: 'customerDisplay', offset: [1.16, 0, 0.06], rotationY: -0.3, inspect: { distance: 1.15 } },
      { publicId: 'biz-pos-receipt-printer', model: 'receiptPrinter', offset: [-0.98, 0, -0.04], rotationY: 0.22, inspect: { distance: 1.1 } },
      { publicId: 'biz-pos-scanner', model: 'barcodeScanner', offset: [0.92, 0, -0.08], rotationY: -0.24, inspect: { distance: 1.0 } },
      { publicId: 'biz-pos-cash-drawer', model: 'cashDrawer', offset: [-1.78, 0, 0.04], inspect: { distance: 1.35 } },
      { publicId: 'biz-pos-hand-pos', model: 'handPos', offset: [1.88, 0, 0.02], rotationY: -0.15, inspect: { distance: 0.95 } },
    ],
  },
  {
    department: 'computers',
    // Desks and stands, per the brief: desktops on desks, monitors and laptops
    // on stands, peripherals laid out beside them.
    placements: [
      { publicId: 'biz-hw-business-desktop', model: 'desktopComputer', offset: [-1.85, 0, 0.02], rotationY: 0.34, inspect: { distance: 1.95 } },
      { publicId: 'biz-hw-touch-pos-terminal', model: 'posTerminal', offset: [-0.72, 0, 0.05], rotationY: 0.16, inspect: { distance: 1.4 } },
      { publicId: 'biz-hw-monitor', model: 'monitor', offset: [0.42, 0, -0.04], rotationY: -0.2, inspect: { distance: 1.75 } },
      { publicId: 'biz-hw-laptop', model: 'laptop', offset: [1.5, 0, -0.02], rotationY: -0.42, inspect: { distance: 1.25 } },
      { publicId: 'biz-hw-tablet', model: 'tablet', offset: [2.24, 0, 0.02], rotationY: -0.5, inspect: { distance: 1.0 } },
      { publicId: 'biz-hw-ups', model: 'ups', offset: [-1.9, 0, 0.1], inspect: { distance: 1.2 } },
      { publicId: 'biz-hw-keyboard-mouse', model: 'keyboardMouse', offset: [0.46, 0, 0.2], rotationY: -0.1, inspect: { distance: 1.15 } },
      { publicId: 'biz-hw-webcam', model: 'webcam', offset: [1.16, 0, -0.42], inspect: { distance: 0.8 } },
    ],
  },
  {
    department: 'printers',
    // Office printer on the floor display, receipt printers and consumables on
    // shelving — and only consumables that are actually catalogue records.
    placements: [
      { publicId: 'biz-pr-receipt-pos', model: 'receiptPrinter', offset: [-0.9, 0.9425, -0.1], rotationY: 0.12, inspect: { distance: 1.05 } },
      { publicId: 'biz-pr-ink-cartridges', model: 'inkCartridge', offset: [-0.15, 1.4825, -0.16], inspect: { distance: 0.8 } },
      { publicId: 'biz-pr-a4-paper', model: 'paperReam', offset: [0.5, 0.9425, -0.16], rotationY: 0.06, inspect: { distance: 1.1 } },
      { publicId: 'biz-pr-thermal-rolls', model: 'thermalRolls', offset: [0.5, 1.4825, -0.16], inspect: { distance: 0.85 } },
    ],
  },
  {
    department: 'networking',
    // Dedicated display panels, per the brief: hardware mounted on a wall panel,
    // small accessories on the shelf in front of it.
    placements: [
      { publicId: 'biz-net-router', scale: 1.9, model: 'router', offset: [-1.3, 1.545, 0.06], rotationY: 0.1, inspect: { distance: 1.0 } },
      { publicId: 'biz-net-switch', scale: 1.75, model: 'networkSwitch', offset: [-0.18, 1.545, 0.06], rotationY: 0.06, inspect: { distance: 1.15 } },
      { publicId: 'biz-net-access-point', scale: 2.1, model: 'accessPoint', offset: [0.92, 1.545, 0.06], inspect: { distance: 0.9 } },
      { publicId: 'biz-net-ethernet', scale: 1.8, model: 'cables', offset: [1.62, 1.545, 0.06], inspect: { distance: 0.9 } },
      { publicId: 'biz-acc-flash-drive', scale: 1.7, model: 'flashDrive', offset: [-1.55, 0.945, 0.24], rotationY: -0.3, inspect: { distance: 0.7 } },
      { publicId: 'biz-acc-external-hdd', model: 'externalHdd', offset: [-1.05, 0.945, 0.24], rotationY: -0.2, inspect: { distance: 0.85 } },
      { publicId: 'biz-acc-memory-card', scale: 1.7, model: 'memoryCard', offset: [-0.62, 0.945, 0.24], inspect: { distance: 0.65 } },
      { publicId: 'biz-acc-power-bank', model: 'powerBank', offset: [-0.18, 0.945, 0.24], rotationY: 0.25, inspect: { distance: 0.85 } },
      { publicId: 'biz-acc-extension-socket', model: 'extensionSocket', offset: [0.5, 0.945, 0.24], rotationY: 0.1, inspect: { distance: 1.15 } },
      { publicId: 'biz-acc-chargers', scale: 1.6, model: 'charger', offset: [1.1, 0.945, 0.24], inspect: { distance: 0.7 } },
      { publicId: 'biz-acc-headset', model: 'headset', offset: [1.62, 1.545, 0.06], rotationY: -0.35, inspect: { distance: 1.0 } },
      { publicId: 'biz-acc-keyboard-mouse', model: 'keyboardMouse', offset: [0.5, 1.545, 0.06], rotationY: 0.04, inspect: { distance: 1.1 } },
    ],
  },
  {
    department: 'packages',
    // Coordinated setups as one demonstration: the package crate behind, and its
    // constituent equipment laid out in front as a working arrangement.
    placements: [
      { publicId: 'biz-pkg-startup', model: 'packageCrate', offset: [-1.5, 0, 0.05], rotationY: 0.12, inspect: { distance: 1.55 } },
      { publicId: 'biz-pkg-master', model: 'packageCrate', offset: [0, 0, 0.05], rotationY: -0.04, inspect: { distance: 1.55 } },
      { publicId: 'biz-pkg-advanced', model: 'packageCrate', offset: [1.5, 0, 0.05], rotationY: -0.16, inspect: { distance: 1.55 } },
    ],
  },
  {
    department: 'services',
    // Information stations only. These are not products and are never modelled
    // as equipment; see `serviceStation` in models.ts.
    placements: [
      { publicId: 'biz-svc-computer-setup', model: 'serviceStation', offset: [-1.9, 0, 0], rotationY: 0.12, representational: true, inspect: { distance: 1.35 } },
      { publicId: 'biz-svc-software-deployment', model: 'serviceStation', offset: [-0.65, 0, 0], rotationY: 0.04, representational: true, inspect: { distance: 1.35 } },
      { publicId: 'biz-svc-networking', model: 'serviceStation', offset: [0.62, 0, 0], rotationY: -0.04, representational: true, inspect: { distance: 1.35 } },
      { publicId: 'biz-svc-printer-configuration', model: 'serviceStation', offset: [1.88, 0, 0], rotationY: -0.12, representational: true, inspect: { distance: 1.35 } },
      { publicId: 'biz-svc-maintenance', model: 'serviceStation', offset: [-1.28, 0, 0.02], rotationY: 0.08, representational: true, inspect: { distance: 1.35 } },
      { publicId: 'biz-svc-backup-migration', model: 'serviceStation', offset: [1.26, 0, 0.02], rotationY: -0.08, representational: true, inspect: { distance: 1.35 } },
    ],
  },
];

/** Flat index, so a selection can find its placement without scanning zones. */
export const PLACEMENT_INDEX = new Map<string, Placement>(
  ZONES.flatMap((zone) => zone.placements.map((placement) => [placement.publicId, placement] as const)),
);

/** Total placed records, asserted by the test suite against the catalogue's 44. */
export const PLACED_COUNT = ZONES.reduce((total, zone) => total + zone.placements.length, 0);

/**
 * The other products in a record's own department, in display order.
 *
 * Neighbouring products are *departmental* neighbours, not category neighbours:
 * the brief asks that "neighbouring products should be visually related to the
 * active department", and the department is what the customer is standing in.
 */
export const neighboursOf = (publicId: string): string[] => {
  const zone = ZONES.find((entry) => entry.placements.some((p) => p.publicId === publicId));
  return zone ? zone.placements.map((p) => p.publicId) : [];
};

/** The zone a record belongs to, for "take me to that product". */
export const zoneOf = (publicId: string): Exclude<DepartmentId, 'overview'> | null => {
  const zone = ZONES.find((entry) => entry.placements.some((p) => p.publicId === publicId));
  return zone?.department ?? null;
};
