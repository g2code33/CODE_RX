/**
 * CodeRx Business Solutions — division content.
 *
 * Provenance
 * ----------
 * Every list below is transcribed from **CodeRx_Society_Business_Booklet_v9.pdf**
 * (the 12-page "POS" edition, now available in Drive). Page numbers are named on
 * each block so a future reader can check the source in one step.
 *
 * What is deliberately NOT here
 * -----------------------------
 * The booklet is stamped **"QUOTATION DRAFT · PRICES & TERMS TO CONFIRM"** on
 * all twelve pages. It does not contain a single filled price — every figure is
 * a placeholder — and it marks packages "PROPOSED CONTENTS", with installation,
 * delivery and warranty as blank fields. So this file carries:
 *
 *   - category and product *names* (module, edition, device, service);
 *   - the booklet's own strap lines, which are descriptive, not promises;
 *   - **no prices**, no warranty, no delivery terms, no specifications;
 *   - package contents quoted verbatim as "proposed".
 *
 * The one place a price will ever be formatted is `formatCedis` at the bottom of
 * this file: integer minor units in, a readable cedi string out.
 */

/** The parent institution, spelled as the shipped site spells it. */
export const BUSINESS_PARENT = 'Code Rx Society';

/** The booklet's division name. */
export const BUSINESS_NAME = 'CodeRx Business Solutions';

/** Booklet page 1 (cover): "START SMART AND SIMPLE". */
export const BUSINESS_SLOGAN = 'Start smart and simple.';

/** Booklet page 1 sub-line: "PRICE & PACKAGE GUIDE". */
export const BUSINESS_GUIDE_LABEL = 'Price & package guide';

/**
 * The booklet's standing stamps, which the site must honour rather than
 * contradict. Page 1 and every page footer: "QUOTATION DRAFT · PRICES & TERMS
 * TO CONFIRM". Page 11: "Selection is an enquiry, not an order."
 */
export const BUSINESS_DRAFT_NOTICE = 'Price offer in preparation — prices and terms to be confirmed';
export const BUSINESS_ENQUIRY_NOTICE = 'Selection is an enquiry, not an order';

/**
 * Booklet page 2 — "WHAT WE OFFER" / "One partner. Software, hardware and
 * support." Six principal categories.
 */
export interface BusinessOffering {
  id: string;
  title: string;
  /** The category's own strap line from the booklet. */
  summary: string;
  /** Representative item names the booklet lists under this category. */
  includes: string[];
}

export const BUSINESS_OFFERINGS: BusinessOffering[] = [
  {
    id: 'software',
    title: 'Business Software',
    summary: 'Less paperwork. Better control. Smarter decisions.',
    includes: ['Start Up Business editions', 'Master Business', 'Advanced'],
  },
  {
    id: 'pos',
    title: 'POS Devices',
    summary: 'Everything for a fast, reliable checkout counter.',
    includes: ['Touch POS terminal', 'Receipt printer', 'Barcode scanner'],
  },
  {
    id: 'computers',
    title: 'Computers',
    summary: 'The right tools. Better performance.',
    includes: ['Desktops and laptops', 'Monitors and UPS backup', 'Keyboards and accessories'],
  },
  {
    id: 'printers',
    title: 'Printers',
    summary: 'Print smart. Work efficiently.',
    includes: ['Receipt and POS printers', 'Consumables and paper', 'Thermal paper rolls'],
  },
  {
    id: 'networking',
    title: 'Networking',
    summary: 'Connect. Power. Perform.',
    includes: ['Routers and switches', 'Access points and cabling', 'Storage and power'],
  },
  {
    id: 'support',
    title: 'Installation & Support',
    summary: 'We help you put your business technology to work.',
    includes: ['Installation and setup', 'Maintenance and support', 'Backup and migration'],
  },
];

/**
 * Booklet page 3 — "WHO WE SERVE" / "Technology built for every kind of
 * business." Ten segments, in the booklet's own grid order.
 *
 * No package, promise or price is attached to any segment. The booklet presents
 * these as the kinds of business served, and inventing a tailored offer for each
 * would be the fabrication this division must never do.
 */
export interface BusinessSegment {
  id: string;
  label: string;
  /**
   * What this kind of business actually needs from a technology setup.
   *
   * Every sentence here describes the *operational* reality of the sector — a
   * pharmacy dispenses against a record, a hotel checks a guest in and out. None
   * of them names a package, a price, a specification or an outcome, because the
   * booklet does not: it lists the ten sectors and stops. This is explanation,
   * not a claim.
   */
  need: string;
  /**
   * Which of the six catalogue categories this sector typically draws on.
   *
   * These are **verified relationships**: each value is an id from
   * `BUSINESS_OFFERINGS`, so the link always resolves to a category that really
   * exists. Nothing here invents a sector-specific bundle.
   */
  categories: Array<'software' | 'pos' | 'computers' | 'printers' | 'networking' | 'support'>;
}

export const BUSINESS_SEGMENTS: BusinessSegment[] = [
  {
    id: 'retail',
    label: 'Retail shops',
    need: 'A counter that keeps selling when the queue is long: items priced consistently, stock that agrees with the shelf, and a receipt at the end of every sale.',
    categories: ['software', 'pos', 'printers', 'support'],
  },
  {
    id: 'pharmacies',
    label: 'Pharmacies',
    need: 'Every dispense recorded against the right item and the right record, with batch and expiry visible at the point of sale and a printed receipt the customer keeps.',
    categories: ['software', 'pos', 'printers', 'computers', 'support'],
  },
  {
    id: 'restaurants',
    label: 'Restaurants',
    need: 'Orders that reach the kitchen intact, tables that can be settled separately, and a till that survives a busy service without being restarted.',
    categories: ['software', 'pos', 'printers', 'support'],
  },
  {
    id: 'schools',
    label: 'Schools',
    need: 'Records for many people kept in order, and workstations that a class can use in turn without each one being re-set up.',
    categories: ['computers', 'networking', 'printers', 'support'],
  },
  {
    id: 'offices',
    label: 'Offices',
    need: 'Documents that print, files that are shared rather than copied onto sticks, and machines that reach the same network reliably.',
    categories: ['computers', 'networking', 'printers', 'support'],
  },
  {
    id: 'hotels',
    label: 'Hotels',
    need: 'Rooms booked and settled, charges posted to the right guest, and a front desk that keeps working while the building is full.',
    categories: ['software', 'pos', 'computers', 'networking', 'support'],
  },
  {
    id: 'supermarkets',
    label: 'Supermarkets',
    need: 'High-volume scanning across more than one till, prices that match head office, and a record of stock that reflects what actually left the shelf.',
    categories: ['software', 'pos', 'printers', 'networking', 'support'],
  },
  {
    id: 'clinics',
    label: 'Clinics',
    need: 'Patient records that stay with the patient, a reception desk that can find them quickly, and equipment that is ready when the clinic opens.',
    categories: ['software', 'computers', 'printers', 'support'],
  },
  {
    id: 'startups',
    label: 'Startups',
    need: 'The essentials working from day one: a way to sell, a way to record it, and room to add the rest as the business grows.',
    categories: ['software', 'computers', 'networking', 'support'],
  },
  {
    id: 'companies',
    label: 'Companies',
    need: 'Many people, many machines, one standard: a setup that can be rolled out across departments and supported as a whole.',
    categories: ['software', 'computers', 'networking', 'printers', 'support'],
  },
];

/**
 * Booklet page 4 — "BUSINESS SOFTWARE". The five named editions.
 *
 * The booklet shows an edition name and a "SOFTWARE PRICE GH₵" placeholder for
 * each. The names are reproduced; the prices are not, because they do not exist
 * yet. This is exactly the case the "Request Price" rule was designed for.
 */
export interface SoftwareEdition {
  id: string;
  name: string;
}

export const BUSINESS_SOFTWARE_EDITIONS: SoftwareEdition[] = [
  { id: 'startup-a', name: 'Start Up Business A' },
  { id: 'startup-b', name: 'Start Up Business B' },
  { id: 'startup-c', name: 'Start Up Business C' },
  { id: 'master', name: 'Master Business' },
  { id: 'advanced', name: 'Advanced' },
];

/**
 * Booklet page 5 — "POS DEVICES" / "Everything for a fast, reliable checkout
 * counter." The six device categories.
 */
export const BUSINESS_POS_DEVICES: string[] = [
  'Touch POS Terminal',
  'Receipt Printer',
  'Barcode Scanner',
  'Cash Drawer',
  'Customer Display',
  'Hand POS Device',
];

/**
 * Booklet page 9 — "BUSINESS PACKAGES" / "Everything your business needs. In
 * one place." The three packages, with the booklet's own "PROPOSED CONTENTS"
 * wording preserved.
 *
 * `contents` is quoted exactly; `proposed` is not a hedge invented here — the
 * booklet itself calls these proposed contents, and installation, delivery and
 * warranty are unfilled fields on its own page.
 */
export interface BusinessPackage {
  id: string;
  name: string;
  contents: string;
  /** Every package on page 9 is labelled "PROPOSED CONTENTS". */
  proposed: true;
}

export const BUSINESS_PACKAGES: BusinessPackage[] = [
  { id: 'startup', name: 'Startup Business Package', contents: 'POS software + devices + PC', proposed: true },
  { id: 'master', name: 'Master Package', contents: 'POS software + POS terminal + printer', proposed: true },
  { id: 'advanced-package', name: 'Advanced Package', contents: 'POS software + devices + scanner', proposed: true },
];

/**
 * Booklet page 10 — "PROFESSIONAL SERVICES" / "We help you put your business
 * technology to work." The six services.
 */
export interface BusinessService {
  id: string;
  title: string;
  summary: string;
}

export const BUSINESS_SERVICES: BusinessService[] = [
  { id: 'computer-setup', title: 'Computer Setup', summary: 'Machines prepared, updated and ready to work on the day they arrive.' },
  { id: 'software-deployment', title: 'Software Deployment', summary: 'Business software installed and configured for the way you trade.' },
  { id: 'networking', title: 'Networking', summary: 'A connection planned around your space, so every device reaches it.' },
  { id: 'printer-configuration', title: 'Printer Configuration', summary: 'Printers connected and set up to produce the documents you issue.' },
  { id: 'maintenance-support', title: 'Maintenance & Support', summary: 'Ongoing care so the system keeps working after the handover.' },
  { id: 'backup-migration', title: 'Backup & Migration', summary: 'Your records protected, and moved safely when equipment changes.' },
];

/**
 * Booklet page 10 — "HOW IT WORKS", four steps. The booklet's own labels are
 * "Tell us", "Choose", "Quotation", "Get equipped".
 */
export interface BusinessProcessStep {
  id: string;
  title: string;
  summary: string;
}

export const BUSINESS_PROCESS: BusinessProcessStep[] = [
  { id: 'tell-us', title: 'Tell us', summary: 'Tell us the business, the space and what you need it to do.' },
  { id: 'choose', title: 'Choose', summary: 'Choose the software, devices and services that fit. Nothing is ordered by choosing.' },
  { id: 'quotation', title: 'Price Offer', summary: 'You receive a written price offer. It is an offer, not an order.' },
  { id: 'get-equipped', title: 'Get equipped', summary: 'We supply, install and hand over the working system.' },
];

/**
 * Page 11 — "YOUR SELECTION SHEET". The booklet's own grouping of everything
 * that can be selected. Carried here as the shape the Setup Studio and the
 * future catalogue will follow, so the navigation and the studio do not have to
 * be redesigned when they are built.
 */
export interface SelectionGroup {
  id: string;
  title: string;
  items: string[];
}

export const BUSINESS_SELECTION_GROUPS: SelectionGroup[] = [
  {
    id: 'packages',
    title: 'Packages',
    items: ['Startup Business', 'Master Package', 'Advanced Package', 'Inventory & Operations', 'Custom Business'],
  },
  {
    id: 'software',
    title: 'Software',
    items: ['Start Up Business A / B / C', 'Master Business', 'Advanced'],
  },
  {
    id: 'pos',
    title: 'POS Devices',
    items: ['Touch POS Terminal', 'Barcode Scanner', 'Cash Drawer', 'Customer Display', 'Hand POS Device'],
  },
  {
    id: 'computers',
    title: 'Computers & Power',
    items: ['Desktop — Basic / Business / Pro', 'Laptop', 'Tablet', 'Monitor', 'UPS Power Backup', 'Keyboard & Mouse'],
  },
  {
    id: 'printers',
    title: 'Printers & Supplies',
    items: ['Receipt & POS Printer', 'Ink Cartridges', 'A4 Copy Paper', 'Thermal Paper Rolls'],
  },
  {
    id: 'network',
    title: 'Network & Services',
    items: ['Router / Switch / Access Point', 'Storage, Power & Accessories', 'Installation & Setup', 'Delivery', 'Warranty', 'Training & Support'],
  },
];

/**
 * The commercial promises the site makes in its own voice.
 *
 * Page 11 supplies the first one ("Selection is an enquiry, not an order"), and
 * the "QUOTATION DRAFT · PRICES & TERMS TO CONFIRM" stamp on every page supplies
 * the rest. These are constraints on the division, not marketing claims.
 */
export const BUSINESS_PROMISES: string[] = [
  BUSINESS_ENQUIRY_NOTICE + '.',
  'Every price offer is prepared by a person and sent to you in writing.',
  'No price is published until it has been confirmed.',
];

/**
 * The Setup Studio is not built yet. This phase reserves its place on the page
 * and says so — a fake configurator would be exactly the misleading interface
 * this phase forbids.
 */
export const BUSINESS_SETUP_INTRO = {
  eyebrow: 'The Setup Studio',
  title: 'Build your setup, one decision at a time.',
  body: 'The Setup Studio will let you describe your business, choose from the software, devices and services the booklet lists, and see what works together before you ask us for a price offer. It is being built now — nothing here is a price, and nothing is ordered.',
  steps: [
    'Describe the business and the space.',
    'Choose software, devices and services.',
    'We confirm what is compatible.',
    'Ask for a written price offer.',
  ],
  status: 'In development',
} as const;

/**
 * Page 12 — "STAY CONNECTED" / "LET'S GET YOUR BUSINESS READY FOR MORE."
 *
 * The four cover actions are the booklet's: BUY SOFTWARE, BUY HARDWARE,
 * COMPLETE PACKAGE, REQUEST SUPPORT. The division's site routes them to the two
 * screens that exist today (Solutions and Contact) rather than to a checkout.
 *
 * Contact details are NOT hardcoded here: the footer passes the published site
 * links (`links.footer.*`), whose defaults already carry the same address and
 * phone number the booklet prints (053 734 5524).
 */
export const BUSINESS_CLOSING = {
  /** Page 12's own closing line, given to the section as its headline. */
  title: "Let's get your business ready for more.",
  body: `${BUSINESS_NAME} is the business technology division of ${BUSINESS_PARENT}. The same people who build the Society's software and systems supply, install and support the businesses it serves.`,
  ctaPrimary: 'Ask Price',
  ctaSecondary: 'Build your setup',
  ctaTertiary: 'See what we supply',
  /** Booklet page 12 actions, in the booklet's order. */
  actions: ['Buy software', 'Buy hardware', 'Complete package', 'Request support'],
} as const;

/**
 * Currency formatting for the whole division.
 *
 * The booklet quotes in Ghana cedis. No price exists in this phase, so this is
 * the single place a price will ever be rendered: integer **minor units**
 * (pesewas) in, a readable string out. Never a float — money in this platform is
 * integer minor units everywhere, precisely so a total cannot drift.
 */
export const GHS_CURRENCY = 'GHS';

export const formatCedis = (minorUnits: number, currency: string = GHS_CURRENCY): string => {
  const value = Math.round(Number(minorUnits) || 0) / 100;
  const formatted = value.toLocaleString('en-GH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === GHS_CURRENCY ? `GH\u20B5 ${formatted}` : `${currency} ${formatted}`;
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FLOATING TECHNOLOGY ECOSYSTEM
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The twelve objects that make up the hero composition, drawn from the
 * booklet's device pages (p5 POS devices, p6 computers, p7 printers, p8 network).
 *
 * ## Asset status — read this before adding a photograph
 *
 * **Every object currently renders as an illustrated silhouette, not a
 * photograph.** That is a deliberate, documented decision, not an oversight:
 *
 * The phase requires product imagery with *consistent lighting, isolated
 * backgrounds, correct proportions, no mismatched equipment and no inaccurate
 * branding*. No such imagery exists in this repository or in the approved Drive
 * material. The only candidate folder (`pictures pos system`) is explicitly the
 * **unapproved** draft's asset set: its own notes record that the photographs are
 * representative stock with unverified permissions and that the cover is an
 * AI-generated illustration.
 *
 * Shipping that material would mean putting unlicensed stock on a commercial
 * page and implying we photographed equipment we have not photographed. So each
 * object is a drawn glyph on the ecosystem stage, which is honest about being a
 * diagram of a *complete setup* rather than a product photograph.
 *
 * `asset: null` is the machine-readable record of that. When real, approved
 * photography arrives, set `asset` to the path and `ART_DIRECTION` below is the
 * checklist the image must meet. **No code change is needed** — the component
 * already prefers `asset` when it is present.
 */
export type EcosystemAsset = string | null;

export interface EcosystemObject {
  id: string;
  /** The booklet's own name for the device. */
  label: string;
  /** One short line: what role it plays in a complete setup. */
  role: string;
  /** A lucide icon name, resolved in the component. */
  glyph:
    | 'monitor'
    | 'laptop'
    | 'tablet'
    | 'printer'
    | 'scan'
    | 'wallet'
    | 'tv'
    | 'smartphone'
    | 'router'
    | 'hardDrive'
    | 'cpu'
    | 'wifi';
  /**
   * Position on the stage, in percent of the composition box.
   *
   * These are art-directed, not random: three depth bands (far / mid / near),
   * each object placed so that no two overlap at any viewport the hero supports,
   * and the tallest objects sit toward the centre so the composition reads as a
   * coherent cluster rather than a scattered field.
   */
  x: number;
  y: number;
  /** Relative visual scale, which is what creates the depth illusion. */
  scale: number;
  /** Depth band. Drives blur, opacity and the speed of the float. */
  depth: 'far' | 'mid' | 'near';
  /** Float phase offset in radians, so no two objects bob in step. */
  phase: number;
  /** Approved, art-directed product image. `null` = illustrated placeholder. */
  asset: EcosystemAsset;
}

/**
 * The art-direction contract for a future photograph.
 *
 * Kept next to the data so that whoever supplies the images has the acceptance
 * criteria in front of them, rather than in a document nobody opens.
 */
export const ART_DIRECTION = [
  'Isolated on a transparent or plain white background — no room, no desk, no hand.',
  'Lit from the front-left at roughly 30°, so the whole set shares one light.',
  'Same camera elevation across the set; a laptop shot from above next to a till shot head-on reads as two catalogues.',
  'Correct proportions relative to each other — a receipt printer is not half the height of a POS terminal.',
  'No visible third-party branding we do not have permission to show.',
  'No features the product does not have: no invented ports, screens or accessories.',
  'Export at 2× the largest rendered size, WebP or AVIF, with an alpha channel.',
] as const;

export const BUSINESS_ECOSYSTEM: EcosystemObject[] = [
  { id: 'pos-terminal', label: 'Touch POS Terminal', role: 'The till everything else hangs off', glyph: 'monitor', x: 50, y: 42, scale: 1.0, depth: 'mid', phase: 0, asset: null },
  { id: 'desktop', label: 'Desktop & Monitor', role: 'Back-office records and reporting', glyph: 'cpu', x: 20, y: 30, scale: 0.86, depth: 'far', phase: 1.2, asset: null },
  { id: 'laptop', label: 'Laptop', role: 'Work that leaves the counter', glyph: 'laptop', x: 79, y: 33, scale: 0.9, depth: 'mid', phase: 2.1, asset: null },
  { id: 'receipt-printer', label: 'Receipt Printer', role: 'A receipt at the end of every sale', glyph: 'printer', x: 33, y: 70, scale: 0.82, depth: 'mid', phase: 0.7, asset: null },
  { id: 'scanner', label: 'Barcode Scanner', role: 'One scan instead of one keystroke', glyph: 'scan', x: 63, y: 73, scale: 0.74, depth: 'near', phase: 2.8, asset: null },
  { id: 'cash-drawer', label: 'Cash Drawer', role: 'Notes counted against the till', glyph: 'wallet', x: 84, y: 71, scale: 0.72, depth: 'near', phase: 1.6, asset: null },
  { id: 'customer-display', label: 'Customer Display', role: 'The price, shown to the customer', glyph: 'tv', x: 11, y: 60, scale: 0.7, depth: 'far', phase: 3.2, asset: null },
  { id: 'tablet', label: 'Tablet', role: 'Stock taken where the stock is', glyph: 'tablet', x: 89, y: 52, scale: 0.66, depth: 'far', phase: 0.4, asset: null },
  { id: 'hand-pos', label: 'Hand POS Device', role: 'Selling away from the counter', glyph: 'smartphone', x: 44, y: 20, scale: 0.62, depth: 'far', phase: 2.4, asset: null },
  { id: 'router', label: 'Router', role: 'Every device reaching the same network', glyph: 'router', x: 27, y: 17, scale: 0.6, depth: 'far', phase: 1.9, asset: null },
  { id: 'network-switch', label: 'Network Switch', role: 'More ports than a router alone', glyph: 'wifi', x: 70, y: 18, scale: 0.56, depth: 'far', phase: 3.6, asset: null },
  { id: 'ups', label: 'UPS Backup', role: 'Power that outlasts the outage', glyph: 'hardDrive', x: 50, y: 84, scale: 0.68, depth: 'near', phase: 5.0, asset: null },
];

/** How many of the ecosystem's objects have real product imagery. */
export const ECOSYSTEM_ASSET_COUNT = BUSINESS_ECOSYSTEM.filter((o) => o.asset).length;
export const ECOSYSTEM_TOTAL = BUSINESS_ECOSYSTEM.length;
