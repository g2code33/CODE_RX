/**
 * What stands in the room, and which real catalogue record it stands for.
 *
 * Every `publicId` here is a seeded record from `functions/lib/business/seed.ts`.
 * Nothing in this file invents a product, a price, a specification or a claim —
 * it only says *where a real record is displayed*. The name shown beside a
 * selected item is read from the API at selection time, not from this table, so
 * the two can never disagree about what a product is called.
 *
 * The geometry keys are names of builders in `props.ts`. A record with no
 * builder is simply not in the prototype room: absence is honest, and the
 * catalogue still lists it.
 */

export interface Fixture {
  /** Real catalogue record. */
  publicId: string;
  /** Which builder in `props.ts` constructs it. */
  model: 'posTerminal' | 'receiptPrinter' | 'barcodeScanner' | 'desktop' | 'wallDisplay';
  /** Where it stands, in metres. y is the resting surface. */
  position: [number, number, number];
  rotationY: number;
  /** Camera pose used for the inspection view, relative to the object. */
  inspect: {
    /** Orbit distance from the object's centre. */
    distance: number;
    /**
     * Elevation above the horizontal, in radians.
     *
     * Retained because it describes the intended viewing height, but the camera
     * derives its angle from the pitch rule in `CameraRig.fixtureInspectionPose`
     * — these values are checked against the room, not applied directly.
     */
    elevation: number;
    /** Point the camera looks at, offset from the object origin. */
    targetOffset: [number, number, number];
  };
  /** Shown while the model or the record is loading. */
  pendingLabel: string;
}

/**
 * Five products, which is what the prototype is for. The rest of the catalogue
 * (44 records) is deliberately absent — this room proves the direction, it does
 * not pretend to stock the showroom.
 */
export const FIXTURES: Fixture[] = [
  {
    publicId: 'biz-pos-terminal',
    model: 'posTerminal',
    // Centre of the counter: the till is the thing the counter is built around.
    position: [0, 0.92, -1.55],
    rotationY: 0,
    // Inspection is framed to show the whole object with air around it, at the
    // distance a person leans in from — not a macro shot of one face. The first
    // pass used ~0.95 m and filled the screen with a bezel.
    inspect: { distance: 1.62, elevation: 0.16, targetOffset: [0, 0.12, 0] },
    pendingLabel: 'Loading the till',
  },
  {
    publicId: 'biz-pos-receipt-printer',
    model: 'receiptPrinter',
    position: [-0.95, 0.92, -1.6],
    rotationY: 0.22,
    inspect: { distance: 1.15, elevation: 0.18, targetOffset: [0, 0.08, 0] },
    pendingLabel: 'Loading the printer',
  },
  {
    publicId: 'biz-pos-scanner',
    model: 'barcodeScanner',
    position: [0.92, 0.92, -1.62],
    rotationY: -0.24,
    inspect: { distance: 1.1, elevation: 0.16, targetOffset: [0, 0.08, 0] },
    pendingLabel: 'Loading the scanner',
  },
  {
    publicId: 'biz-hw-business-desktop',
    model: 'desktop',
    // On the side desk, which sits closer to the camera than the counter so the
    // room reads as a room rather than one flat display.
    position: [-2.15, 0.74, -0.75],
    // Turned to face into the room, so the monitor is legible from the camera
    // instead of edge-on.
    rotationY: 0.42,
    inspect: { distance: 2.05, elevation: 0.12, targetOffset: [0, 0.2, 0] },
    pendingLabel: 'Loading the desktop',
  },
  {
    publicId: 'biz-pos-terminal',
    model: 'wallDisplay',
    // The wall-mounted technology display behind the counter.
    position: [0, 2.12, -2.7],
    rotationY: 0,
    inspect: { distance: 2.35, elevation: 0.02, targetOffset: [0, 0, 0] },
    pendingLabel: 'Loading the display',
  },
];

/**
 * The wall display is architecture rather than a product on the counter, so it
 * reuses the till's record only for narration. It is named apart so a future
 * pass can point it at a real display record without touching the room.
 */
export const NAV_DEPARTMENTS = [
  { id: 'all', label: 'Showroom' },
] as const;

export type DepartmentId = (typeof NAV_DEPARTMENTS)[number]['id'];
