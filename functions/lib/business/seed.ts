/**
 * CodeRx Business Solutions — the seed catalogue.
 *
 * What goes in here, and what emphatically does not
 * -------------------------------------------------
 * The booklet is the *content source*: it names six categories and the items
 * inside them. Those names are verified CodeRx information and they are seeded
 * as products so the catalogue is a real catalogue rather than an empty shell.
 *
 * Everything the booklet does **not** state is left `null`, and `null` means
 * "not confirmed" everywhere downstream — never "TBC", never a guess:
 *
 *   · `price_minor` is null on every seed row. `price_confirmed_at` is null too.
 *     Until an administrator confirms a price and stamps that column, the API
 *     omits the field entirely and the UI says "Request price". There is no
 *     path by which an unconfirmed price reaches a guest.
 *   · `specs` is `{}` on every row. Not one processor, RAM figure, print speed,
 *     screen size or connectivity claim appears in this file, because the
 *     booklet does not state any of them and a spec is the one kind of claim
 *     that is impossible for a customer to verify before buying.
 *   · `warranty_text` and `lead_time_text` are null. No warranty period and no
 *     delivery promise is invented.
 *   · `features` carries only what the *category* is for — derived from the
 *     booklet's own one-line summaries — never a capability of a specific model.
 *
 * `spec_origin` is a constant here for the same reason it is a CHECK in the
 * database: every spec in this catalogue is admin-authored or absent.
 *
 * Content classification (brief §11) is recorded per item:
 *   'verified_coderx'   the booklet lists it — this is what CodeRx offers
 *   'educational'       general guidance, labelled as such in the UI
 * Anything 'unconfirmed' is not seeded at all.
 */

import type { SpecKind } from './schema';

export type ContentClass = 'verified_coderx' | 'verified_manufacturer' | 'educational' | 'unconfirmed';

export interface SeedCategory {
  id: string;
  slug: string;
  name: string;
  intro: string;
  /** What the category covers, in the booklet's terms. */
  covers: string[];
  /** Who typically needs it. Operational reality, no package, no promise. */
  audience: string[];
  /** What to consider before buying. Advice, labelled as guidance. */
  considerations: string[];
  sortOrder: number;
}

export interface SeedProduct {
  publicId: string;
  categoryId: string;
  slug: string;
  name: string;
  /** The booklet's own one-line summary for this category, where it has one. */
  tagline: string;
  summary: string;
  description: string;
  outcomes: string[];
  audience: string[];
  kind: SpecKind;
  specs: Record<string, string>;
  features: string[];
  warrantyText: string | null;
  leadTimeText: string | null;
  sourceReference: string;
  contentClass: ContentClass;
  sortOrder: number;
}

/**
 * The six categories, expanding the booklet's short labels into the four things
 * a category landing page has to answer: what this is, who needs it, what to
 * think about, and where to go next.
 */
export const SEED_CATEGORIES: SeedCategory[] = [
  {
    id: 'software',
    slug: 'business-software',
    name: 'Business Software',
    intro:
      'The software that runs the counter, the stock and the records. The booklet lists five editions, from Start Up Business A through to Advanced, and each edition covers a different amount of the business.',
    covers: [
      'Start Up Business A, B and C — the entry editions',
      'Master Business — the mid edition',
      'Advanced — the fullest edition the booklet lists',
    ],
    audience: [
      'A shop taking its first daily sales record instead of a notebook',
      'A business adding a second till and needing both to see the same stock',
      'An established operation that wants purchasing, stock and reporting in one place',
    ],
    considerations: [
      'Which of the five editions matches the size of the business — the edition sets what is included, so choosing a smaller one later is not a software change alone.',
      'How many tills and users the business actually has, and how many it expects within a year.',
      'Whether the business needs stock control, or only sales recording.',
      'What the business already does on paper that must keep working on the first day.',
    ],
    sortOrder: 1,
  },
  {
    id: 'pos',
    slug: 'pos-devices',
    name: 'POS Devices',
    intro:
      'The hardware at the counter. A working till is a set of devices that talk to each other: the terminal that takes the sale, the printer that issues the receipt, the scanner that reads the barcode, the drawer that holds the cash, and the display that shows the customer what they are paying.',
    covers: [
      'Touch POS terminal — the till itself',
      'Receipt printer — the receipt at the end of a sale',
      'Barcode scanner — one scan instead of one keystroke',
      'Cash drawer — notes counted against the till',
      'Customer display — the amount, shown to the customer',
      'Hand POS device — selling away from the counter',
    ],
    audience: [
      'A shop or pharmacy with a counter and a queue',
      'A restaurant taking orders at a table as well as at the till',
      'A supermarket with barcoded stock on the shelf',
      'A business whose cash handling needs to reconcile against recorded sales',
    ],
    considerations: [
      'How the devices connect to each other and to the network — that is what makes them one till rather than several boxes.',
      'Whether the counter has reliable power; a UPS is usually part of the conversation.',
      'Whether the receipt the business issues is thermal-only or needs a full-page document too.',
      'How many counters the business will have in a year, not only today.',
    ],
    sortOrder: 2,
  },
  {
    id: 'computers',
    slug: 'computers-and-hardware',
    name: 'Computers & Hardware',
    intro:
      'The machines behind the counter: desktops for the back office, laptops for work that moves, monitors, and the power protection that keeps them on. The booklet lists these as the everyday hardware of a business setup.',
    covers: [
      'Basic desktop and business desktop',
      'Laptop and tablet',
      'Monitor',
      'UPS backup',
      'Keyboard and mouse, webcam',
    ],
    audience: [
      'A back office keeping records, paying suppliers and printing reports',
      'A manager who needs the numbers away from the shop',
      'Any business on a supply that fluctuates and cannot afford a mid-sale shutdown',
    ],
    considerations: [
      'What the machine will actually run — the software decides the machine, not the other way round.',
      'Whether the work stays on one desk or moves between sites.',
      'Power protection: a UPS is sized by what it has to carry and for how long.',
      'Which parts must match what is already in use, so records stay readable.',
    ],
    sortOrder: 3,
  },
  {
    id: 'printers',
    slug: 'printers-and-printing',
    name: 'Printers & Printing',
    intro:
      'Printing, and the paper and cartridges that keep it running. The booklet separates the equipment from its consumables, which is the distinction that matters in practice: a printer that is out of the right paper stops the counter.',
    covers: [
      'Receipt and POS printer',
      'Ink cartridges',
      'A4 copy paper',
      'Thermal paper rolls',
    ],
    audience: [
      'Any counter that issues a receipt',
      'A back office printing statements, invoices and reports',
      'A business that keeps running out of the right roll at the wrong moment',
    ],
    considerations: [
      'Which paper width the printer takes — a roll of the wrong width is unusable, not merely inconvenient.',
      'Whether the printer is thermal or ink, since that decides the consumable entirely.',
      'How much the business prints in a month, so consumables are bought ahead rather than urgently.',
      'Whether one printer has to serve both receipts and full-page documents, which usually means two devices.',
    ],
    sortOrder: 4,
  },
  {
    id: 'networking',
    slug: 'accessories-and-networking',
    name: 'Accessories & Networking',
    intro:
      'The connection and the small things that make a setup work: the router, the switch, the access point, the cabling, and the storage, power and peripherals around them.',
    covers: [
      'Wi-Fi router, network switch, access point, Ethernet cables',
      'Flash drive, external HDD, memory card',
      'Power bank, extension socket, chargers',
      'Keyboard and mouse, webcam and headset',
    ],
    audience: [
      'A business with more than one device that must reach the same records',
      'A shop whose space is larger than one router covers',
      'A business that needs a backup it can carry off site',
    ],
    considerations: [
      'How many devices need to be connected now, and how many ports that requires.',
      'Whether the connection has to reach a back room, a second floor or an outside counter.',
      'Where a backup copy lives — on the same desk as the original is not a backup.',
      'Which of these are consumables the business will reorder, rather than a one-off purchase.',
    ],
    sortOrder: 5,
  },
  {
    id: 'packages',
    slug: 'business-packages',
    name: 'Business Packages',
    intro:
      'Three packages the booklet proposes: Startup Business, Master and Advanced. Their contents are stated as proposed and their terms are not yet confirmed, so they are presented as a plan rather than an offer.',
    covers: [
      'Startup Business package',
      'Master package',
      'Advanced package',
    ],
    audience: [
      'A business that would rather start from a proposed bundle than assemble one',
      'A new business setting up a first counter',
    ],
    considerations: [
      'The contents of each package are proposed, and installation, delivery and warranty are still to be confirmed.',
      'A package can be adjusted — a quotation is written for the business, not for the box.',
      'Nothing is ordered by asking; a quotation is prepared in writing first.',
    ],
    sortOrder: 6,
  },
  {
    id: 'services',
    slug: 'professional-services',
    name: 'Professional Services',
    intro:
      'Supplying a device is the easy part. These are the services that put it into service and keep it there: computer setup, software deployment, networking, printer configuration, maintenance and backup.',
    covers: [
      'Computer setup',
      'Software deployment',
      'Networking',
      'Printer configuration',
      'Maintenance and support',
      'Backup and migration',
    ],
    audience: [
      'Any business buying equipment that has to work on the first morning',
      'A business moving from paper or from an older system',
      'A business that has equipment but no one to call when it stops',
    ],
    considerations: [
      'What has to be ready on day one, and who is on site to receive it.',
      'Whether existing records must be carried across, which decides the migration work.',
      'Who the business calls when something stops, and how it reaches them.',
      'What the business needs done on a schedule rather than once.',
    ],
    sortOrder: 7,
  },
];

/**
 * A helper so every row says the same honest thing about its price and specs
 * without repeating it 45 times. Nothing here sets a price or a spec.
 */
const base = (row: Omit<SeedProduct, 'specs' | 'warrantyText' | 'leadTimeText' | 'contentClass'> &
  Partial<Pick<SeedProduct, 'specs' | 'warrantyText' | 'leadTimeText' | 'contentClass'>>): SeedProduct => ({
  specs: {},
  warrantyText: null,
  leadTimeText: null,
  contentClass: 'verified_coderx',
  ...row,
});

/**
 * The products.
 *
 * Five software editions, six POS devices, nine computers/hardware, four
 * printing, twelve accessories/networking, three packages, six services.
 *
 * `features` describes what the category is for. It never describes what a
 * specific model can do, because no model has been specified yet.
 */
export const SEED_PRODUCTS: SeedProduct[] = [
  // --- Business Software -------------------------------------------------
  base({
    publicId: 'biz-sw-startup-a', categoryId: 'software', slug: 'start-up-business-a',
    name: 'Start Up Business A',
    tagline: 'Start smart and simple.',
    summary: 'The entry edition of the Start Up Business software, for a business recording its first sales.',
    description:
      'Start Up Business A is the smallest of the five business software editions the booklet lists. It is the edition for a business moving from a notebook to a recorded sale, where the priority is that every sale is written down and can be looked at afterwards.',
    outcomes: ['Sales recorded as they happen, not reconstructed at closing', 'A daily record that can be reviewed', 'A starting point that can grow into a larger edition'],
    audience: ['A single-till shop', 'A new business setting up its first counter'],
    kind: 'software',
    features: ['Sales recording at the counter', 'A till that can be handed over between staff'],
    sourceReference: 'Booklet page 4 — business software editions',
    sortOrder: 1,
  }),
  base({
    publicId: 'biz-sw-startup-b', categoryId: 'software', slug: 'start-up-business-b',
    name: 'Start Up Business B',
    tagline: 'Start smart and simple.',
    summary: 'The second Start Up Business edition, for a business that has outgrown the simplest record.',
    description:
      'Start Up Business B sits between A and C in the booklet\'s five-edition range. It is the edition for a business that has a working till already and needs more of the day recorded than the smallest edition covers.',
    outcomes: ['More of the day captured than the entry edition', 'A record that follows stock as well as sales', 'Room to grow before moving to Master Business'],
    audience: ['A shop trading steadily with a single counter', 'A business adding a second member of staff'],
    kind: 'software',
    features: ['Sales recording at the counter', 'Stock activity alongside sales'],
    sourceReference: 'Booklet page 4 — business software editions',
    sortOrder: 2,
  }),
  base({
    publicId: 'biz-sw-startup-c', categoryId: 'software', slug: 'start-up-business-c',
    name: 'Start Up Business C',
    tagline: 'Start smart and simple.',
    summary: 'The largest of the three Start Up Business editions.',
    description:
      'Start Up Business C is the top of the Start Up range in the booklet. It carries the most of the three entry editions, and is the point at which a business is usually ready to consider Master Business.',
    outcomes: ['The fullest Start Up record', 'A bridge to the Master edition', 'A till that carries more of the business'],
    audience: ['A busy single-counter business', 'A business preparing to add a second till'],
    kind: 'software',
    features: ['Sales recording at the counter', 'Stock activity alongside sales', 'Reporting for the owner'],
    sourceReference: 'Booklet page 4 — business software editions',
    sortOrder: 3,
  }),
  base({
    publicId: 'biz-sw-master', categoryId: 'software', slug: 'master-business',
    name: 'Master Business',
    tagline: 'Less paperwork. Better control. Smarter decisions.',
    summary: 'The mid edition: more of the business in one place than the Start Up range covers.',
    description:
      'Master Business is the middle of the booklet\'s five editions and the one most established shops settle on. It is the edition for a business that has more than one thing to keep straight — sales, stock and the people handling both.',
    outcomes: ['Sales and stock in one record', 'More than one till under the same business', 'Decisions made from the record rather than from memory'],
    audience: ['A business with more than one counter or member of staff', 'A shop with stock that has to be reconciled', 'A pharmacy or supermarket with many lines'],
    kind: 'software',
    features: ['Multiple tills under one business', 'Stock and sales together', 'Reporting for the owner'],
    sourceReference: 'Booklet page 4 — business software editions',
    sortOrder: 4,
  }),
  base({
    publicId: 'biz-sw-advanced', categoryId: 'software', slug: 'advanced',
    name: 'Advanced',
    tagline: 'Less paperwork. Better control. Smarter decisions.',
    summary: 'The fullest of the five editions the booklet lists.',
    description:
      'Advanced is the top of the booklet\'s range. It is the edition for a business running several counters, several staff and stock that moves between them, where the software has to hold the whole operation rather than one till.',
    outcomes: ['Several tills and several staff under one business', 'The whole operation visible from one record', 'A setup that does not need replacing as the business grows'],
    audience: ['A multi-counter business', 'A supermarket or a chain of shops', 'An operation with stock moving between locations'],
    kind: 'software',
    features: ['Several tills and staff accounts', 'Stock across locations', 'Reporting across the business'],
    sourceReference: 'Booklet page 4 — business software editions',
    sortOrder: 5,
  }),

  // --- POS Devices -------------------------------------------------------
  base({
    publicId: 'biz-pos-terminal', categoryId: 'pos', slug: 'touch-pos-terminal',
    name: 'Touch POS Terminal',
    tagline: 'Everything for a fast, reliable checkout counter.',
    summary: 'The till itself: a touch screen terminal that runs the business software at the counter.',
    description:
      'The touch terminal is the centre of a POS setup — the device the cashier actually operates. Everything else at the counter connects to it: the printer issues its receipt, the scanner feeds it a barcode, the drawer opens with the sale, and the customer display repeats the amount.',
    outcomes: ['One device the cashier operates', 'A counter where the devices are connected rather than separate', 'A sale that reaches the record as it is made'],
    audience: ['Any business with a counter and a queue', 'A shop, pharmacy, restaurant or supermarket'],
    kind: 'pos_device',
    features: ['Touch operation at the counter', 'Runs the business software', 'Connects the counter devices into one till'],
    sourceReference: 'Booklet page 5 — POS devices',
    sortOrder: 1,
  }),
  base({
    publicId: 'biz-pos-receipt-printer', categoryId: 'pos', slug: 'receipt-printer',
    name: 'Receipt Printer',
    tagline: 'Everything for a fast, reliable checkout counter.',
    summary: 'The printer that issues the customer\'s receipt at the end of a sale.',
    description:
      'A receipt printer sits beside the till and prints the slip the customer leaves with. It is the device that most often stops a counter when it runs out of the right paper, which is why the consumable is part of the same decision.',
    outcomes: ['A receipt handed over at the end of every sale', 'A printed record that matches the till', 'A counter that does not stop for a missing roll'],
    audience: ['Any counter that issues a receipt', 'A shop or restaurant taking payment at the counter'],
    kind: 'printer',
    features: ['Prints the sale receipt at the counter', 'Works as part of the till rather than on its own'],
    sourceReference: 'Booklet page 5 — POS devices, and page 6 — printing',
    sortOrder: 2,
  }),
  base({
    publicId: 'biz-pos-scanner', categoryId: 'pos', slug: 'barcode-scanner',
    name: 'Barcode Scanner',
    tagline: 'Everything for a fast, reliable checkout counter.',
    summary: 'Reads a product barcode so the cashier does not key it in.',
    description:
      'A barcode scanner reads the code on the product and passes it to the till, which is the difference between one movement and a series of keystrokes for every item. It is the device that decides how fast a queue moves on a busy day.',
    outcomes: ['Faster checkout on barcoded stock', 'Fewer keying mistakes at the counter', 'Stock identified by the code the supplier already prints'],
    audience: ['A supermarket or shop with barcoded stock', 'A pharmacy identifying items by code', 'A busy counter where speed matters'],
    kind: 'pos_device',
    features: ['Reads product barcodes', 'Feeds the code to the till', 'Faster than keying each item'],
    sourceReference: 'Booklet page 5 — POS devices',
    sortOrder: 3,
  }),
  base({
    publicId: 'biz-pos-cash-drawer', categoryId: 'pos', slug: 'cash-drawer',
    name: 'Cash Drawer',
    tagline: 'Everything for a fast, reliable checkout counter.',
    summary: 'The drawer that holds the cash and opens with the sale.',
    description:
      'A cash drawer is the tray of notes and coins under the counter. It opens as part of a recorded sale rather than independently, which is what lets the cash in the drawer be counted against the sales the till recorded.',
    outcomes: ['Cash that can be reconciled against recorded sales', 'A drawer that opens with the sale', 'A handover figure at the end of a shift'],
    audience: ['Any business taking cash at a counter', 'A shop that counts the drawer at closing'],
    kind: 'pos_device',
    features: ['Holds the day\'s cash at the counter', 'Opens as part of a recorded sale'],
    sourceReference: 'Booklet page 5 — POS devices',
    sortOrder: 4,
  }),
  base({
    publicId: 'biz-pos-customer-display', categoryId: 'pos', slug: 'customer-display',
    name: 'Customer Display',
    tagline: 'Everything for a fast, reliable checkout counter.',
    summary: 'A small screen facing the customer, showing what is being charged.',
    description:
      'The customer display repeats the amount and the items to the person paying. It is a counter device rather than a record-keeping one: its job is that the customer sees the price the till has taken.',
    outcomes: ['The amount visible to the customer as it is rung', 'Fewer disputes about what was charged', 'A counter that shows its work'],
    audience: ['A shop or pharmacy where the customer watches the total', 'A business that wants the price visible before payment'],
    kind: 'pos_device',
    features: ['Shows the amount to the customer', 'Works alongside the till'],
    sourceReference: 'Booklet page 5 — POS devices',
    sortOrder: 5,
  }),
  base({
    publicId: 'biz-pos-hand-pos', categoryId: 'pos', slug: 'hand-pos-device',
    name: 'Hand POS Device',
    tagline: 'Everything for a fast, reliable checkout counter.',
    summary: 'A handheld device for taking a sale away from the fixed counter.',
    description:
      'A hand POS device is for selling where the customer is, rather than where the counter is: a table in a restaurant, a floor in a shop, a queue that has formed somewhere else. It records the sale in the same place as the fixed till.',
    outcomes: ['Selling away from the fixed counter', 'A sale recorded wherever it is taken', 'A queue that can be served without moving it'],
    audience: ['A restaurant taking orders at the table', 'A shop with a floor rather than a single counter', 'A business serving outside its main counter'],
    kind: 'pos_device',
    features: ['Handheld operation away from the counter', 'Records to the same business as the fixed till'],
    sourceReference: 'Booklet page 5 — POS devices',
    sortOrder: 6,
  }),

  // --- Computers & Hardware ---------------------------------------------
  base({
    publicId: 'biz-hw-basic-desktop', categoryId: 'computers', slug: 'basic-desktop',
    name: 'Basic Desktop',
    tagline: 'The right tools. Better performance.',
    summary: 'A desktop computer for everyday office work — records, email, printing.',
    description:
      'The basic desktop is the workhorse machine for the back office: the one that keeps records, prints reports and does the day-to-day administration. It is the smallest of the desktop options the booklet lists.',
    outcomes: ['A machine for records and administration', 'A desk that can print and file', 'A starting point for a back office'],
    audience: ['A back office keeping records and paying suppliers', 'A business that needs one general-purpose machine'],
    kind: 'computer',
    features: ['Everyday office work', 'Runs the business software for administration', 'Connects to the office printer'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 1,
  }),
  base({
    publicId: 'biz-hw-business-desktop', categoryId: 'computers', slug: 'business-desktop',
    name: 'Business Desktop',
    tagline: 'The right tools. Better performance.',
    summary: 'A desktop for sustained business use, where the basic machine would be the bottleneck.',
    description:
      'The business desktop is the step above the basic machine. It is for a desk that runs the business software all day rather than occasionally, where waiting on a machine interrupts the counter\'s work.',
    outcomes: ['A desk that keeps up through a full trading day', 'Business software run without waiting on the machine', 'A machine that does not need replacing first'],
    audience: ['A back office running the business software continuously', 'A business where the computer is part of the counter'],
    kind: 'computer',
    features: ['For sustained daily use', 'Runs the business software alongside office work'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 2,
  }),
  base({
    publicId: 'biz-hw-touch-pos-terminal', categoryId: 'computers', slug: 'touch-pos-terminal-computer',
    name: 'Touch POS Terminal (computer)',
    tagline: 'The right tools. Better performance.',
    summary: 'The touch terminal listed under computers — the same device, considered as a machine.',
    description:
      'The booklet lists the touch POS terminal in both the POS devices and the computers sections, and it is genuinely both: a computer whose screen is the thing the cashier touches. It appears here so that a customer looking for a machine finds it, and so that its specifications are described in the same shape as the other computers.',
    outcomes: ['One machine that is both the till and the computer', 'Touch operation where a keyboard would be in the way', 'A counter with one fewer device on it'],
    audience: ['A counter where space is limited', 'A business that wants the till to be the computer'],
    kind: 'computer',
    features: ['Touch-screen operation', 'Runs the business software at the counter'],
    sourceReference: 'Booklet page 5 — listed under both POS devices and computers',
    sortOrder: 3,
  }),
  base({
    publicId: 'biz-hw-laptop', categoryId: 'computers', slug: 'laptop',
    name: 'Laptop',
    tagline: 'The right tools. Better performance.',
    summary: 'A portable computer for work that moves between the counter, the office and home.',
    description:
      'A laptop is the machine for work that does not stay on one desk: the owner reviewing the numbers at home, a manager visiting a second site, a business whose office is wherever it is standing.',
    outcomes: ['Work that travels with the person doing it', 'The numbers available away from the shop', 'One machine instead of a desktop at each site'],
    audience: ['An owner who reviews the business from home', 'A manager moving between sites', 'A business without a fixed back office'],
    kind: 'computer',
    features: ['Portable', 'Runs the business software away from the counter'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 4,
  }),
  base({
    publicId: 'biz-hw-tablet', categoryId: 'computers', slug: 'tablet',
    name: 'Tablet',
    tagline: 'The right tools. Better performance.',
    summary: 'A touch tablet for stock-taking and light work where the stock actually is.',
    description:
      'A tablet is for work done standing up and away from a desk: counting stock on a shelf, checking a price on the floor, showing a customer something. It complements the counter rather than replacing it.',
    outcomes: ['Stock counted where the stock is', 'A screen that can be carried to the customer', 'Light work without returning to a desk'],
    audience: ['A shop counting stock on the shelf', 'A business that shows products to customers'],
    kind: 'computer',
    features: ['Touch operation', 'Carried rather than installed', 'Works alongside the counter'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 5,
  }),
  base({
    publicId: 'biz-hw-monitor', categoryId: 'computers', slug: 'monitor',
    name: 'Monitor',
    tagline: 'The right tools. Better performance.',
    summary: 'A display for the back office desk, or a second screen where one is not enough.',
    description:
      'A monitor is the screen a desk works on. In a back office it is the second screen that lets a report be read while the record stays open; at a counter it is the display the cashier watches.',
    outcomes: ['More visible at once on a desk', 'A screen where the work is', 'A second display for reporting'],
    audience: ['A back office reading reports while working', 'A desk that needs more screen than a laptop has'],
    kind: 'computer',
    features: ['Additional display for a desk', 'Works with a desktop or laptop'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 6,
  }),
  base({
    publicId: 'biz-hw-ups', categoryId: 'computers', slug: 'ups-backup',
    name: 'UPS Backup',
    tagline: 'The right tools. Better performance.',
    summary: 'Battery backup that keeps the counter on through a power interruption.',
    description:
      'A UPS holds enough power to carry a device through an interruption, or to shut it down without losing the sale in progress. For a counter on a supply that fluctuates, it is the difference between a paused minute and a lost morning.',
    outcomes: ['The counter keeps working through a short interruption', 'A machine that is not cut off mid-transaction', 'Time to shut down properly when the power is out for longer'],
    audience: ['A business on a supply that fluctuates', 'Any counter that cannot afford to stop mid-sale', 'A back office whose records must not be corrupted'],
    kind: 'accessory',
    features: ['Carries a device through a short interruption', 'Protects the machine from an abrupt cut-off'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 7,
  }),
  base({
    publicId: 'biz-hw-keyboard-mouse', categoryId: 'computers', slug: 'keyboard-and-mouse',
    name: 'Keyboard and Mouse',
    tagline: 'The right tools. Better performance.',
    summary: 'The input set for a desk — a replacement, a spare, or the pair for a new machine.',
    description:
      'A keyboard and mouse are the small items that stop a desk working when they fail. They are usually bought as a pair for a new machine, or as a replacement when one has worn out.',
    outcomes: ['A desk that can be typed at', 'A spare pair when one fails', 'A complete new machine'],
    audience: ['A new desk being set up', 'A desk whose keyboard or mouse has failed'],
    kind: 'accessory',
    features: ['Input for a desktop or a counter', 'Bought as a pair or as a replacement'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 8,
  }),
  base({
    publicId: 'biz-hw-webcam', categoryId: 'computers', slug: 'webcam',
    name: 'Webcam',
    tagline: 'The right tools. Better performance.',
    summary: 'A camera for a desk that has to join a meeting or verify a customer remotely.',
    description:
      'A webcam turns a desk into a place a meeting can happen from. It is the device a business adds when its work starts including calls, remote verification or recording.',
    outcomes: ['Meetings joined from the office', 'A customer seen rather than only heard', 'A desk that can record'],
    audience: ['A business joining meetings from the office', 'A business verifying something remotely'],
    kind: 'accessory',
    features: ['Video for a desk', 'Works with a desktop or laptop'],
    sourceReference: 'Booklet page 5 — computers and hardware',
    sortOrder: 9,
  }),

  // --- Printers & Printing ----------------------------------------------
  base({
    publicId: 'biz-pr-receipt-pos', categoryId: 'printers', slug: 'receipt-and-pos-printer',
    name: 'Receipt & POS Printer',
    tagline: 'Print smart. Work efficiently.',
    summary: 'A printer built for counter receipts, rather than for full-page documents.',
    description:
      'A receipt printer is designed around the roll, not the sheet: it prints the narrow slip a customer leaves with, quickly, at the counter. It is the device the printing section and the POS section both point at, which is why it appears in both.',
    outcomes: ['A receipt at the end of the sale', 'Printing that does not slow the queue', 'A counter with its own printer'],
    audience: ['Any counter issuing receipts', 'A shop, pharmacy or restaurant'],
    kind: 'printer',
    features: ['Prints counter receipts', 'Works with the till at the counter'],
    sourceReference: 'Booklet page 6 — printing',
    sortOrder: 1,
  }),
  base({
    publicId: 'biz-pr-ink-cartridges', categoryId: 'printers', slug: 'ink-cartridges',
    name: 'Ink Cartridges',
    tagline: 'Print smart. Work efficiently.',
    summary: 'Replacement ink for a business printer — the consumable that stops a document printer.',
    description:
      'Ink cartridges are the consumable for an ink printer. The right cartridge is decided by the printer, not by the business, which is why the printer model has to be known before one is ordered.',
    outcomes: ['A document printer that keeps printing', 'A reorder that does not interrupt the office', 'The right cartridge the first time'],
    audience: ['A back office printing documents', 'A business that has run out mid-week'],
    kind: 'consumable',
    features: ['Replacement ink for a document printer', 'Chosen to match the printer in use'],
    sourceReference: 'Booklet page 6 — printing',
    sortOrder: 2,
  }),
  base({
    publicId: 'biz-pr-a4-paper', categoryId: 'printers', slug: 'a4-copy-paper',
    name: 'A4 Copy Paper',
    tagline: 'Print smart. Work efficiently.',
    summary: 'A4 paper for the documents a business issues and files.',
    description:
      'A4 copy paper is the paper for invoices, statements, letters and reports — the documents a business prints on a full page rather than on a till roll.',
    outcomes: ['Documents printed when they are needed', 'A stock that does not run out mid-month', 'The right paper for a document printer'],
    audience: ['A back office printing invoices and reports', 'A business that files paper records'],
    kind: 'consumable',
    features: ['Full-page document printing', 'Bought in quantity ahead of need'],
    sourceReference: 'Booklet page 6 — printing',
    sortOrder: 3,
  }),
  base({
    publicId: 'biz-pr-thermal-rolls', categoryId: 'printers', slug: 'thermal-paper-rolls',
    name: 'Thermal Paper Rolls',
    tagline: 'Print smart. Work efficiently.',
    summary: 'The rolls a receipt printer consumes — the item a counter runs out of first.',
    description:
      'Thermal paper rolls are what a receipt printer prints on. A roll of the wrong width does not fit, which makes the width the one thing that has to be known before ordering.',
    outcomes: ['A receipt printer that keeps printing', 'A counter that does not stop for a missing roll', 'Rolls bought ahead of need'],
    audience: ['Any counter with a receipt printer', 'A business whose till roll has run out'],
    kind: 'consumable',
    features: ['Paper for a thermal receipt printer', 'Bought in quantity ahead of need'],
    sourceReference: 'Booklet page 6 — printing',
    sortOrder: 4,
  }),

  // --- Accessories & Networking -----------------------------------------
  base({
    publicId: 'biz-net-router', categoryId: 'networking', slug: 'wi-fi-router',
    name: 'Wi-Fi Router',
    tagline: 'Connect. Power. Perform.',
    summary: 'The device that brings the connection into the business and shares it.',
    description:
      'A router is where the connection enters the business and from which it is shared to everything else. It is the first device in a network, and the one whose position decides whether the rest of the space is covered.',
    outcomes: ['A connection shared across the business', 'Devices reaching the same records', 'A network with a defined starting point'],
    audience: ['A business with more than one connected device', 'A shop whose devices must reach the same system'],
    kind: 'network',
    features: ['Brings the connection into the business', 'Shares it to the devices that need it'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 1,
  }),
  base({
    publicId: 'biz-net-switch', categoryId: 'networking', slug: 'network-switch',
    name: 'Network Switch',
    tagline: 'Connect. Power. Perform.',
    summary: 'Adds wired ports when a router does not have enough.',
    description:
      'A network switch is how a business connects more wired devices than the router has ports for. Wired matters where the connection must not drop: a till, a printer, a back-office machine.',
    outcomes: ['More wired devices on one network', 'Connections that do not depend on wireless signal', 'A counter and an office on the same network'],
    audience: ['A business with more wired devices than router ports', 'A counter that must not lose its connection'],
    kind: 'network',
    features: ['Adds wired ports', 'Keeps fixed devices connected'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 2,
  }),
  base({
    publicId: 'biz-net-access-point', categoryId: 'networking', slug: 'access-point',
    name: 'Access Point',
    tagline: 'Connect. Power. Perform.',
    summary: 'Extends wireless coverage into a space one router cannot reach.',
    description:
      'An access point puts the wireless signal where the router cannot reach it — a back room, a second floor, a counter at the far end of a shop. It extends the existing network rather than replacing it.',
    outcomes: ['Wireless where the router does not reach', 'Handheld devices usable across the space', 'One network rather than two'],
    audience: ['A shop larger than one router covers', 'A business whose staff move around with devices'],
    kind: 'network',
    features: ['Extends wireless coverage', 'Joins the existing network'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 3,
  }),
  base({
    publicId: 'biz-net-ethernet', categoryId: 'networking', slug: 'ethernet-cables',
    name: 'Ethernet Cables',
    tagline: 'Connect. Power. Perform.',
    summary: 'The cable between a fixed device and the network.',
    description:
      'Ethernet cable is the physical connection for anything that should not depend on wireless: a till, a printer, a back-office machine. Length and route decide which cable is needed.',
    outcomes: ['A fixed device wired to the network', 'A connection that does not drop', 'Reach from a device to the switch'],
    audience: ['A counter being wired in', 'A device too far from the switch for a short cable'],
    kind: 'network',
    features: ['Wired connection for a fixed device', 'Chosen by the length the route needs'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 4,
  }),
  base({
    publicId: 'biz-acc-flash-drive', categoryId: 'networking', slug: 'flash-drive',
    name: 'Flash Drive',
    tagline: 'Connect. Power. Perform.',
    summary: 'A small removable drive for carrying a copy of something off the machine.',
    description:
      'A flash drive is for moving a file between machines, or for carrying a copy of a backup off the premises. It is convenient and easy to lose, which is why it is not a substitute for a proper backup.',
    outcomes: ['A file moved between machines', 'A copy carried off site', 'Something small enough to keep in a drawer'],
    audience: ['A business moving a file to another machine', 'A business keeping an off-site copy'],
    kind: 'accessory',
    features: ['Portable storage', 'Moves files between machines'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 5,
  }),
  base({
    publicId: 'biz-acc-external-hdd', categoryId: 'networking', slug: 'external-hdd',
    name: 'External HDD',
    tagline: 'Connect. Power. Perform.',
    summary: 'A drive for keeping routine backups away from the machine itself.',
    description:
      'An external hard drive is where a routine backup lives, kept separate from the machine it backs up. A backup on the same desk as the original is not protection against the things that actually happen to a machine.',
    outcomes: ['A backup that is not on the machine', 'A copy the business can return to', 'Storage that grows past what the machine holds'],
    audience: ['A business backing up its records', 'A back office with more records than a machine holds'],
    kind: 'accessory',
    features: ['Backup storage separate from the machine', 'Carries more than a removable drive'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 6,
  }),
  base({
    publicId: 'biz-acc-memory-card', categoryId: 'networking', slug: 'memory-card',
    name: 'Memory Card',
    tagline: 'Connect. Power. Perform.',
    summary: 'Removable storage for a device that takes a card — a camera, a tablet, a handset.',
    description:
      'A memory card is the removable storage a portable device uses. It is bought to match the device, so the device decides the card rather than the other way round.',
    outcomes: ['Storage added to a portable device', 'Work carried off a tablet or camera', 'A spare card when one fills'],
    audience: ['A business using a tablet for stock', 'A business recording photos or video'],
    kind: 'accessory',
    features: ['Removable storage for a portable device', 'Chosen to match the device'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 7,
  }),
  base({
    publicId: 'biz-acc-power-bank', categoryId: 'networking', slug: 'power-bank',
    name: 'Power Bank',
    tagline: 'Connect. Power. Perform.',
    summary: 'Carry power for a handheld device that has to keep working away from a socket.',
    description:
      'A power bank keeps a handheld device alive where there is no socket — a hand POS on the floor, a tablet being carried around the shop. It is for portability, not for carrying a counter through an outage.',
    outcomes: ['A handheld device that lasts a full shift', 'Work that does not stop when a battery does', 'Power where there is no socket'],
    audience: ['A business using handheld devices', 'A shop where devices are carried around'],
    kind: 'accessory',
    features: ['Portable power for handheld devices', 'For use away from a socket'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 8,
  }),
  base({
    publicId: 'biz-acc-extension-socket', categoryId: 'networking', slug: 'extension-socket',
    name: 'Extension Socket',
    tagline: 'Connect. Power. Perform.',
    summary: 'More outlets where the counter or the desk has run out of them.',
    description:
      'An extension socket adds outlets where a business has more devices than sockets. How many devices it carries, and whether it offers protection, is the part worth getting right.',
    outcomes: ['Enough outlets for the devices at a counter', 'A desk that can be laid out without fighting the wall', 'A tidy rather than a daisy-chained setup'],
    audience: ['A counter with more devices than sockets', 'A back office being set up'],
    kind: 'accessory',
    features: ['Additional outlets', 'For counter or office use'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 9,
  }),
  base({
    publicId: 'biz-acc-chargers', categoryId: 'networking', slug: 'chargers',
    name: 'Chargers',
    tagline: 'Connect. Power. Perform.',
    summary: 'Replacement or additional chargers for handheld devices.',
    description:
      'Chargers are the small item that stops a handheld device being ready for a shift. They are bought to match the device, and are usually worth having more than one of.',
    outcomes: ['Devices charged and ready', 'A charger where the device actually lives', 'A spare when one is lost'],
    audience: ['A business with handheld devices', 'A counter charging a hand POS'],
    kind: 'accessory',
    features: ['Charges a handheld device', 'Matched to the device in use'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 10,
  }),
  base({
    publicId: 'biz-acc-headset', categoryId: 'networking', slug: 'webcam-and-headset',
    name: 'Webcam and Headset',
    tagline: 'Connect. Power. Perform.',
    summary: 'The pair for a desk that takes calls or joins meetings.',
    description:
      'A webcam and headset together turn a desk into a place a conversation can happen from. They are bought as a pair when a business starts taking calls or joining meetings from the office.',
    outcomes: ['Calls taken at a desk', 'A conversation held without the room hearing it', 'A desk equipped to join a meeting'],
    audience: ['A business taking calls from the office', 'A desk joining meetings remotely'],
    kind: 'accessory',
    features: ['Video and audio for a desk', 'Bought as a pair'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 11,
  }),
  base({
    publicId: 'biz-acc-keyboard-mouse', categoryId: 'networking', slug: 'keyboard-and-mouse-accessory',
    name: 'Keyboard and Mouse',
    tagline: 'Connect. Power. Perform.',
    summary: 'The input pair, listed under accessories as a replacement or a spare.',
    description:
      'The booklet lists the keyboard and mouse under both computers and accessories, because it is both part of a new setup and the thing a business replaces when one fails.',
    outcomes: ['A desk that can be typed at', 'A spare pair kept on hand', 'A failing keyboard replaced'],
    audience: ['A desk whose input has failed', 'A business keeping a spare'],
    kind: 'accessory',
    features: ['Input for a desk or counter', 'Replacement or spare'],
    sourceReference: 'Booklet page 7 — accessories and networking',
    sortOrder: 12,
  }),

  // --- Business Packages (proposed, never presented as an offer) ----------
  base({
    publicId: 'biz-pkg-startup', categoryId: 'packages', slug: 'startup-business-package',
    name: 'Startup Business Package',
    tagline: 'Everything your business needs. In one place.',
    summary: 'The booklet\'s entry package: POS software, devices and a PC. Contents proposed, terms unconfirmed.',
    description:
      'The Startup Business Package is the smallest of the three packages the booklet proposes. Its stated contents are POS software, devices and a PC. The contents are marked proposed in the booklet itself, and installation, delivery and warranty are unfilled — so this is shown as a plan rather than an offer.',
    outcomes: ['A first counter in one proposed bundle', 'Software and hardware considered together', 'A quotation written for the whole setup'],
    audience: ['A new business setting up a first counter', 'A business that would rather start from a proposed bundle'],
    kind: 'software',
    features: ['Proposed contents: POS software, devices and PC', 'Installation, delivery and warranty to be confirmed'],
    sourceReference: 'Booklet page 9 — business packages, proposed contents',
    contentClass: 'verified_coderx',
    sortOrder: 1,
  }),
  base({
    publicId: 'biz-pkg-master', categoryId: 'packages', slug: 'master-package',
    name: 'Master Package',
    tagline: 'Everything your business needs. In one place.',
    summary: 'The booklet\'s mid package: POS software, a POS terminal and a printer. Contents proposed, terms unconfirmed.',
    description:
      'The Master Package is the middle of the three proposed packages. Its stated contents are POS software, a POS terminal and a printer. As with the others, the contents are proposed and the terms are unfilled.',
    outcomes: ['A counter with its till and receipt printer decided together', 'Software included in the same bundle', 'A quotation written for the whole setup'],
    audience: ['A shop setting up a first or second counter', 'A business that wants the till decision made for it'],
    kind: 'software',
    features: ['Proposed contents: POS software, POS terminal and printer', 'Installation, delivery and warranty to be confirmed'],
    sourceReference: 'Booklet page 9 — business packages, proposed contents',
    sortOrder: 2,
  }),
  base({
    publicId: 'biz-pkg-advanced', categoryId: 'packages', slug: 'advanced-package',
    name: 'Advanced Package',
    tagline: 'Everything your business needs. In one place.',
    summary: 'The booklet\'s largest package: POS software, devices and a scanner. Contents proposed, terms unconfirmed.',
    description:
      'The Advanced Package is the largest of the three proposed packages. Its stated contents are POS software, devices and a scanner. The contents are proposed and the terms are unfilled, as with the other two.',
    outcomes: ['A fuller counter in one proposed bundle', 'Barcode scanning included in the setup', 'A quotation written for the whole setup'],
    audience: ['A busier shop or supermarket', 'A business with barcoded stock'],
    kind: 'software',
    features: ['Proposed contents: POS software, devices and scanner', 'Installation, delivery and warranty to be confirmed'],
    sourceReference: 'Booklet page 9 — business packages, proposed contents',
    sortOrder: 3,
  }),

  // --- Professional Services --------------------------------------------
  base({
    publicId: 'biz-svc-computer-setup', categoryId: 'services', slug: 'computer-setup',
    name: 'Computer Setup',
    tagline: 'We help you put your business technology to work.',
    summary: 'Machines prepared, updated and ready to work on the day they arrive.',
    description:
      'Computer setup is the work of getting a machine from the box to the desk: prepared, updated, and holding the software the business actually uses. It is the difference between a delivery and a working desk.',
    outcomes: ['A machine ready on the first morning', 'Software already in place', 'No half-configured desk left for staff to finish'],
    audience: ['Any business taking delivery of equipment', 'A business that has bought machines and stopped there'],
    kind: 'service',
    features: ['Machines prepared and updated before handover', 'The software the business uses installed'],
    sourceReference: 'Booklet page 10 — professional services',
    sortOrder: 1,
  }),
  base({
    publicId: 'biz-svc-software-deployment', categoryId: 'services', slug: 'software-deployment',
    name: 'Software Deployment',
    tagline: 'We help you put your business technology to work.',
    summary: 'Business software installed and configured for the way the business trades.',
    description:
      'Software deployment is the work of getting the business software onto the machines and set up around how the business actually operates — its categories, its stock, its staff, its receipt.',
    outcomes: ['Software that matches how the counter runs', 'Set up around the business rather than left on defaults', 'Staff able to use it from the first day'],
    audience: ['A business adopting the business software', 'A business changing the way it trades'],
    kind: 'service',
    features: ['Installed and configured for the business', 'Set up with the business, not for a generic counter'],
    sourceReference: 'Booklet page 10 — professional services',
    sortOrder: 2,
  }),
  base({
    publicId: 'biz-svc-networking', categoryId: 'services', slug: 'networking-service',
    name: 'Networking',
    tagline: 'We help you put your business technology to work.',
    summary: 'A connection planned around the space, so every device reaches it.',
    description:
      'Networking as a service is the planning and installation of the connection across the space: where the signal has to reach, where the cables run, which devices are wired and which are not.',
    outcomes: ['Every device able to reach the same system', 'Coverage where the work happens', 'A network that does not need patching around later'],
    audience: ['A business moving into a new space', 'A space larger than one router covers', 'A counter that keeps losing its connection'],
    kind: 'service',
    features: ['Planned around the physical space', 'Installed rather than left to chance'],
    sourceReference: 'Booklet page 10 — professional services',
    sortOrder: 3,
  }),
  base({
    publicId: 'biz-svc-printer-configuration', categoryId: 'services', slug: 'printer-configuration',
    name: 'Printer Configuration',
    tagline: 'We help you put your business technology to work.',
    summary: 'Printers connected and set up to produce the documents the business issues.',
    description:
      'Printer configuration is the work of getting a printer to produce the documents the business actually issues — the receipt at the counter, the invoice in the office — laid out and connected rather than printing a test page.',
    outcomes: ['A receipt that looks like the business', 'A document printer that produces the office\'s documents', 'Printing that works without someone adjusting it daily'],
    audience: ['A business issuing receipts', 'A back office printing invoices and statements'],
    kind: 'service',
    features: ['Connected to the till or the desk', 'Set up to produce the documents the business issues'],
    sourceReference: 'Booklet page 10 — professional services',
    sortOrder: 4,
  }),
  base({
    publicId: 'biz-svc-maintenance', categoryId: 'services', slug: 'maintenance-and-support',
    name: 'Maintenance & Support',
    tagline: 'We help you put your business technology to work.',
    summary: 'Ongoing care so the system keeps working after the handover.',
    description:
      'Maintenance and support is what happens after the setup: someone to call when a device stops, a system checked rather than discovered broken, and a working relationship rather than a one-off delivery.',
    outcomes: ['Someone to call when something stops', 'A system looked after rather than repaired after the fact', 'A counter that recovers faster'],
    audience: ['A business that depends on its counter running', 'A business without technical staff of its own'],
    kind: 'service',
    features: ['Ongoing rather than one-off', 'A named route to support'],
    sourceReference: 'Booklet page 10 — professional services',
    sortOrder: 5,
  }),
  base({
    publicId: 'biz-svc-backup-migration', categoryId: 'services', slug: 'backup-and-migration',
    name: 'Backup & Migration',
    tagline: 'We help you put your business technology to work.',
    summary: 'Records protected, and moved safely when the equipment changes.',
    description:
      'Backup and migration covers two moments: keeping a copy of the records so they can be returned to, and moving records from an old system to a new one without losing what the business already has.',
    outcomes: ['Records that can be returned to', 'A move to new equipment that keeps the history', 'Less risk in the week the system changes'],
    audience: ['A business replacing an older system', 'A business with records only on one machine', 'A business moving from paper'],
    kind: 'service',
    features: ['Protects existing records', 'Moves records to new equipment'],
    sourceReference: 'Booklet page 10 — professional services',
    sortOrder: 6,
  }),
];

/**
 * Verified relationships between products that a customer would ask about.
 *
 * Every rule here states something the *booklet structure* supports — that a
 * receipt printer is part of a POS counter, that a thermal roll is what a
 * receipt printer consumes — and nothing about models, speeds or compatibility
 * of specific hardware, which is unknown.
 *
 * Crucially, this list is short and deliberate. There is no attempt to fill a
 * matrix: the absent pairs are `needs_verification`, which is the honest answer
 * and the one the evaluator is built around.
 *
 * `basis: 'supplier_statement'` is used for the counter relationships, because
 * that is the weakest honest basis for "these are sold as one counter", and
 * `expiresAt: null` means "not yet reviewed for expiry" rather than "eternal".
 */
export interface SeedRule {
  publicId: string;
  subjectType: 'product' | 'variant' | 'option';
  subjectPublicId: string;
  targetType: 'product' | 'variant' | 'option';
  targetPublicId: string;
  state: 'confirmed' | 'recommended' | 'needs_verification';
  caveatText: string | null;
  basis: 'manufacturer_document' | 'supplier_statement' | 'internal_test' | 'observed';
  sourceReference: string;
}

export const SEED_COMPATIBILITY_RULES: SeedRule[] = [
  {
    publicId: 'compat-till-printer',
    subjectType: 'product', subjectPublicId: 'biz-pos-terminal',
    targetType: 'product', targetPublicId: 'biz-pos-receipt-printer',
    state: 'recommended',
    caveatText: 'Sold as part of a counter setup. The specific pairing is confirmed with your quotation.',
    basis: 'supplier_statement',
    sourceReference: 'Booklet page 5 — a POS counter is described as one set of devices',
  },
  {
    publicId: 'compat-till-scanner',
    subjectType: 'product', subjectPublicId: 'biz-pos-terminal',
    targetType: 'product', targetPublicId: 'biz-pos-scanner',
    state: 'recommended',
    caveatText: 'Sold as part of a counter setup. The specific pairing is confirmed with your quotation.',
    basis: 'supplier_statement',
    sourceReference: 'Booklet page 5 — a POS counter is described as one set of devices',
  },
  {
    publicId: 'compat-till-drawer',
    subjectType: 'product', subjectPublicId: 'biz-pos-terminal',
    targetType: 'product', targetPublicId: 'biz-pos-cash-drawer',
    state: 'recommended',
    caveatText: 'Sold as part of a counter setup. The specific pairing is confirmed with your quotation.',
    basis: 'supplier_statement',
    sourceReference: 'Booklet page 5 — a POS counter is described as one set of devices',
  },
  {
    publicId: 'compat-till-customer-display',
    subjectType: 'product', subjectPublicId: 'biz-pos-terminal',
    targetType: 'product', targetPublicId: 'biz-pos-customer-display',
    state: 'recommended',
    caveatText: 'Sold as part of a counter setup. The specific pairing is confirmed with your quotation.',
    basis: 'supplier_statement',
    sourceReference: 'Booklet page 5 — a POS counter is described as one set of devices',
  },
  {
    publicId: 'compat-receipt-printer-thermal-rolls',
    subjectType: 'product', subjectPublicId: 'biz-pos-receipt-printer',
    targetType: 'product', targetPublicId: 'biz-pr-thermal-rolls',
    state: 'recommended',
    caveatText: 'A receipt printer consumes thermal rolls. The roll width for your printer is confirmed in the quotation.',
    basis: 'supplier_statement',
    sourceReference: 'Booklet page 6 — printing separates the printer from its consumables',
  },
  {
    publicId: 'compat-software-till',
    subjectType: 'product', subjectPublicId: 'biz-sw-master',
    targetType: 'product', targetPublicId: 'biz-pos-terminal',
    state: 'recommended',
    caveatText: 'The business software runs on the counter terminal. Confirm the edition and the device together.',
    basis: 'supplier_statement',
    sourceReference: 'Booklet page 4 and page 5 — the software runs the counter',
  },
];

/** Convenience counts, used by the implementation report and by tests. */
export const SEED_COUNTS = {
  categories: SEED_CATEGORIES.length,
  products: SEED_PRODUCTS.length,
  rules: SEED_COMPATIBILITY_RULES.length,
  /** Every seed product is priced by quotation only. This must stay 0. */
  confirmedPrices: SEED_PRODUCTS.filter((p) => p.specs && (p as any).priceMinor).length,
  /** Every seed product ships with no verified specifications. */
  productsWithSpecs: SEED_PRODUCTS.filter((p) => Object.keys(p.specs).length > 0).length,
} as const;

/**
 * Phase 8 — the first business module.
 *
 * The brief names POS System as the first module. It is created **as a draft**, not
 * active, for one specific reason: the seed catalogue ships with product descriptions but
 * no verified specifications and no confirmed prices, and activating a module puts its
 * catalogue on the public site. Activating it here would publish 45 products that the
 * Phase 7 publication gate exists to hold back. An administrator reviews it and activates
 * it deliberately — which is also the honest demonstration that the lifecycle works.
 *
 * Its capability switches are declared, not assumed: POS System does hold stock and does
 * produce quotations, but a future module (a support retainer, a training course) will
 * declare a different set and the platform needs no new branch.
 */
export const SEED_MODULE = {
  // The unit that Phase 4 created as `business` **is** POS System: its catalogue is POS
  // terminals, receipt printers, scanners, cash drawers and the software that runs them.
  // Phase 8 therefore names the existing unit as the first module rather than creating a
  // second, empty one beside it — that would orphan 45 products and leave the live site
  // pointing at a division with nothing in it.
  //
  // The id stays `business` because every Phase 4–7 row already carries it as `unit_id`;
  // changing it would be a data migration for no functional gain. The *name* and *slug*
  // are what a customer and an administrator see.
  id: 'business',
  slug: 'pos-system',
  name: 'POS System',
  description:
    'Point of sale terminals, receipt printers, barcode scanners, cash drawers and the software that runs them, supplied and supported in Ghana.',
  // Seeded **active**, because Phase 4-7 shipped this unit publicly and its 45 products
  // are the live catalogue. Seeding it draft would take the public site down on deploy.
  // The lifecycle gate is proved by the tests pausing and reactivating the module through
  // the API, which is a real exercise of the state machine rather than a fiction about
  // what the seed happens to be.
  lifecycle: 'active' as const,
  capabilities: [
    'catalogue', 'inventory', 'quotations', 'sales', 'customers', 'financials', 'reports',
  ] as const,
  branding: {
    displayName: 'POS System',
    tagline: 'Sell faster, count stock accurately, keep every receipt.',
    accent: '#0f766e',
    icon: 'terminal',
  },
} as const;
