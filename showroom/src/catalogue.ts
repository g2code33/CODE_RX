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

/**
 * Flat index, so a selection can find its placement without scanning the zones.
 *
 * Built lazily and rebuilt whenever the gallery changes, because the index has
 * to agree with `visibleZones()`: a product auto-placed from its category is a
 * real placement with a real model, and code that asks "how is this product
 * drawn?" must get the same answer as the code that drew it. A static index of
 * the authored list returned `undefined` for every newly photographed product,
 * which is how a photographed desktop ended up inspected as a bare default box.
 */
let placementIndex: Map<string, Placement> | null = null;

export const placementOf = (publicId: string): Placement | undefined => {
  if (!placementIndex) {
    placementIndex = new Map(
      visibleZones().flatMap((zone) => zone.placements.map((placement) => [placement.publicId, placement] as const)),
    );
  }
  return placementIndex.get(publicId);
};

/** Kept for the callers that want the whole map; same contents as `placementOf`. */
export const PLACEMENT_INDEX: ReadonlyMap<string, Placement> = {
  get: (key: string) => placementOf(key),
  has: (key: string) => placementOf(key) !== undefined,
  get size() { return visibleZones().reduce((n, zone) => n + zone.placements.length, 0); },
  forEach: (callback: (value: Placement, key: string, map: ReadonlyMap<string, Placement>) => void) => {
    visibleZones().forEach((zone) => zone.placements.forEach((placement) => callback(placement, placement.publicId, PLACEMENT_INDEX)));
  },
} as ReadonlyMap<string, Placement>;

/** Total placed records, asserted by the test suite against the catalogue's 44. */
export const PLACED_COUNT = ZONES.reduce((total, zone) => total + zone.placements.length, 0);

/**
 * Which products actually have a picture, and which picture is the primary one.
 *
 * The room is now built out of real photographs. The mapping above says where a
 * product *would* stand; this says which products may be shown at all, and it
 * comes from `GET /api/business/products/gallery` — published images only, for
 * published products.
 *
 * The rule is the founder's, verbatim: "if no images are provided for an item
 * show nothing… only real items uploaded by PHANTOM should show". So a product
 * with no published photograph is not placed and not listed. It is not drawn in
 * grey, it is not drawn as a box, and it is not offered as a chip in the
 * department bar — because all three of those are a product with no picture,
 * pretending to be one with a picture.
 */
export interface ProductPhoto {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
  altText: string;
  caption: string;
  isPrimary: boolean;
}

export interface GalleryEntry {
  publicId: string;
  photos: ProductPhoto[];
  primary: ProductPhoto;
}

/** Empty until the gallery arrives: an empty showroom is the honest first frame. */
let gallery = new Map<string, GalleryEntry>();

/** Replace the gallery. Called once, when the page has the server's answer. */
export const setGallery = (entries: GalleryEntry[]): void => {
  gallery = new Map(entries.map((entry) => [entry.publicId, entry]));
  placementIndex = null;
};

/** How many products the room may show right now. Zero is a valid answer. */
export const photographableCount = (): number =>
  [...gallery.values()].filter((entry) => entry.photos.length > 0).length;

/** The photographs for a product, or null when it has none. */
export const photosOf = (publicId: string): GalleryEntry | null => gallery.get(publicId) ?? null;

/**
 * The zones as they are actually shown: placements keep only the products that
 * have a published photograph.
 *
 * Computed rather than baked into `ZONES` so the same room can run before the
 * gallery arrives (empty, no products) and after (exactly the photographed ones)
 * without a second source of truth for "what is in the room".
 */
/** True when the product has at least one published photograph. */
export const hasPhoto = (publicId: string): boolean => {
  const entry = gallery.get(publicId);
  return Boolean(entry && entry.photos.length > 0);
};

/**
 * Which model stands for a product type.
 *
 * A category says what a product is about; it does not say what shape to build.
 * `PLACEMENT_INDEX` still wins wherever a product has been deliberately art
 * directed — a shelf of licence boxes for software, a wall panel for a service.
 * Everything else is derived from its category so that a product Phantom has
 * just photographed appears in the room without anybody editing this file.
 */
const MODEL_BY_CATEGORY: Record<string, ModelName> = {
  software: 'softwareBox',
  pos: 'posTerminal',
  computers: 'desktopComputer',
  printers: 'officePrinter',
  networking: 'router',
  packages: 'packageCrate',
  services: 'serviceStation',
};

/** Where a generated placement stands, per department, by slot index. */
const SLOTS: Array<[number, number]> = [
  [0, 0], [-1.0, 0.02], [1.0, 0.02], [-1.95, 0.06], [1.95, 0.06], [-2.6, -0.1], [2.6, -0.1],
];

/**
 * The zones the room actually shows.
 *
 * Two steps, and the order matters:
 *
 *   1. **Keep only photographed products.** No photograph, no product — the
 *      founder's instruction, and the only honest rule for a room that is
 *      supposed to be showing real stock.
 *   2. **Fill in the rest of the zone.** A department with eight photographed
 *      products must show eight, not the three that somebody once placed by
 *      hand. So any photographable product in that department which has no
 *      authored placement gets one, in a free slot, with a model chosen from
 *      its category.
 *
 * The result is that the room is a function of what has been uploaded. Upload a
 * photograph of a receipt printer and there is a receipt printer in the room on
 * the next load; upload nothing and the room is empty and says so.
 */
export const visibleZones = (): ZoneContent[] =>
  ZONES.map((zone) => {
    const authored = new Map(zone.placements.map((placement) => [placement.publicId, placement]));
    const placed: Placement[] = zone.placements.filter((placement) => hasPhoto(placement.publicId));

    let slot = 0;
    for (const publicId of gallery.keys()) {
      if (!hasPhoto(publicId)) continue;
      if (authored.has(publicId)) continue;
      const product = PRODUCTS_BY_DEPARTMENT.get(zone.department)?.get(publicId);
      if (!product) continue;
      const [x, z] = SLOTS[slot % SLOTS.length];
      slot += 1;
      placed.push({
        publicId,
        model: MODEL_BY_CATEGORY[product.categoryId] || 'packageCrate',
        offset: [x, 0, z],
        rotationY: slot % 2 ? -0.18 : 0.14,
      });
    }
    return { ...zone, placements: placed };
  });

/**
 * Products grouped by department, from the public catalogue.
 *
 * The showroom needs to know which department a product belongs to before it can
 * put it anywhere. Categories and departments are not the same list — a
 * "networking" category is one department, "packages" another — so the mapping is
 * explicit here rather than a string comparison at the call site.
 */
const DEPARTMENT_OF_CATEGORY: Record<string, Exclude<DepartmentId, 'overview'>> = {
  software: 'software',
  pos: 'pos',
  computers: 'computers',
  printers: 'printers',
  networking: 'networking',
  packages: 'packages',
  services: 'services',
};

/** Product names, as the catalogue spells them. Filled by `setProducts`. */
const NAMES = new Map<string, string>();

/** The catalogue's name for a product, falling back to its id. */
export const nameOfProduct = (publicId: string): string => NAMES.get(publicId) ?? publicId;

const PRODUCTS_BY_DEPARTMENT = new Map<
  Exclude<DepartmentId, 'overview'>,
  Map<string, { publicId: string; categoryId: string }>
>();

/** Register the catalogue's products so generated placements know where to go. */
export const setProducts = (
  products: Array<{ publicId: string; categoryId: string; name?: string }>,
): void => {
  PRODUCTS_BY_DEPARTMENT.clear();
  NAMES.clear();
  placementIndex = null;
  for (const product of products) {
    // The room's labels come from the catalogue, not from a hand-kept table.
    // They used to be a literal map in `main.ts`, which is why a product Phantom
    // uploaded appeared in the room labelled with its raw id.
    if (product.name) NAMES.set(product.publicId, product.name);
    const department = DEPARTMENT_OF_CATEGORY[product.categoryId];
    if (!department) continue;
    const bucket = PRODUCTS_BY_DEPARTMENT.get(department) || new Map();
    bucket.set(product.publicId, product);
    PRODUCTS_BY_DEPARTMENT.set(department, bucket);
  }
};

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
/**
 * Which department a product stands in.
 *
 * Asked of the *visible* placements, not the authored list. A product that was
 * auto-placed from its category — which is every product Phantom has not
 * hand-positioned, including everything newly photographed — exists only in
 * `visibleZones()`. Consulting `ZONES` alone made those chips inert: the chip was
 * in the row, and clicking it did nothing because its zone could not be found.
 */
export const zoneOf = (publicId: string): Exclude<DepartmentId, 'overview'> | null => {
  const visible = visibleZones().find((entry) => entry.placements.some((p) => p.publicId === publicId));
  if (visible) return visible.department;
  // A product with no photograph is not placed anywhere, but it still has a
  // department. Answering with it is what lets a deep link or a neighbour list
  // resolve without inventing a placement.
  const authored = ZONES.find((entry) => entry.placements.some((p) => p.publicId === publicId));
  return authored?.department ?? null;
};
