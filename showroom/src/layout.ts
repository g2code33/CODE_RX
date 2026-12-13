/**
 * The store's floor plan.
 *
 * One connected hall, 22 m × 14 m, with the entrance at the south and a central
 * overview island. Seven department zones are arranged around it with real
 * walking space between them — the paths are the gaps between zone footprints,
 * which is how a showroom is actually laid out and how a customer reads where
 * they may walk without being told.
 *
 * Why a plan rather than per-zone hard-coded positions
 * ---------------------------------------------------
 * The zone rectangles here are the single source of truth for three things: where
 * geometry is placed, where the camera stops for a department, and where the
 * overview camera can see. When those drift apart you get cameras pointed at
 * blank floor, which is the most common way a 3D showroom feels broken.
 *
 * Coordinates: +Z is toward the entrance (south), -Z is the back wall (north),
 * +X is east. Distances are metres.
 */

export type DepartmentId =
  | 'overview'
  | 'software'
  | 'pos'
  | 'computers'
  | 'printers'
  | 'networking'
  | 'packages'
  | 'services';

export interface Department {
  id: DepartmentId;
  /** The catalogue category this zone displays. `overview` has none. */
  categoryId: string | null;
  /** Short label for the floating category bar. */
  label: string;
  /** Zone footprint centre and size on the floor, in metres. */
  center: [number, number];
  size: [number, number];
  /**
   * Where the camera stands to view the zone, and what it looks at.
   *
   * The camera stands *outside* the footprint on the aisle side, so a zone is
   * always viewed from the walkway — never from on top of the display, which
   * would put the camera inside geometry.
   */
  view: {
    eye: [number, number, number];
    target: [number, number, number];
  };
  /**
   * How the zone presents its products.
   *
   *   counter  — a demonstration counter, for devices operated standing up
   *   desk     — a lower desk, for computers
   *   shelf    — wall/floor shelving, for stock-shaped goods
   *   panel    — a wall display panel, for networking and software
   *   station  — information stations, for services
   */
  fixture: 'counter' | 'desk' | 'shelf' | 'panel' | 'station';
}

export const ROOM = {
  width: 22,
  depth: 14,
  height: 3.6,
  /** The entrance side is open; the camera cannot go behind this plane. */
  entranceZ: 6.4,
} as const;

/**
 * The seven departments, clockwise from the entrance.
 *
 * Zone depth is 3.2 m and the aisle between the back zones and the central
 * island is 2.6 m, which is comfortable for one person looking and enough for
 * two to pass. The camera's fixed viewpoints sit inside those aisles.
 */
export const DEPARTMENTS: Department[] = [
  {
    id: 'software',
    categoryId: 'software',
    label: 'Software',
    center: [-7.4, -5.2],
    size: [5.4, 3.2],
    view: { eye: [-7.4, 1.62, -1.9], target: [-7.4, 1.15, -5.2] },
    fixture: 'panel',
  },
  {
    id: 'pos',
    categoryId: 'pos',
    label: 'POS Devices',
    center: [-2.6, -5.4],
    size: [5.6, 3.2],
    view: { eye: [-2.6, 1.58, -1.8], target: [-2.6, 1.0, -5.3] },
    fixture: 'counter',
  },
  {
    id: 'computers',
    categoryId: 'computers',
    label: 'Computers',
    center: [2.8, -5.3],
    size: [5.8, 3.4],
    view: { eye: [2.8, 1.62, -1.7], target: [2.8, 1.05, -5.2] },
    fixture: 'desk',
  },
  {
    id: 'printers',
    categoryId: 'printers',
    label: 'Printers',
    center: [8.1, -4.9],
    size: [4.2, 3.4],
    view: { eye: [8.1, 1.6, -1.4], target: [8.1, 1.05, -4.9] },
    fixture: 'shelf',
  },
  {
    id: 'networking',
    categoryId: 'networking',
    label: 'Networking',
    center: [8.3, 1.9],
    size: [4.4, 4.2],
    // Backed off and widened: the panel wall is 4.6 m wide, and at eye z 4.6 the
    // outermost placements fell outside the frustum (measured: the headset at
    // NDC x -1.15, one of twelve products off screen).
    view: { eye: [8.3, 1.62, 5.9], target: [8.3, 1.18, 1.9] },
    fixture: 'panel',
  },
  {
    id: 'packages',
    categoryId: 'packages',
    label: 'Packages',
    // Front-right, angled to the side of the entrance axis so the centre of the
    // hall stays open — this is the walking path from the door to the island.
    center: [5.4, 2.6],
    size: [4.6, 3.4],
    view: { eye: [5.4, 1.66, 5.6], target: [5.4, 1.0, 2.6] },
    fixture: 'counter',
  },
  {
    id: 'services',
    categoryId: 'services',
    label: 'Services',
    // Front-left, mirroring packages so the entrance aisle is flanked, not blocked.
    center: [-5.6, 2.7],
    size: [4.8, 3.2],
    // Further back than the counter zones, because there are two rows of
    // information stations here and the second was outside the frustum at z 5.7.
    // Hard limit at 6.0: the entrance wall's return spans z 6.29–6.51 at this x,
    // and a camera at 6.35 sat *inside* it — the whole viewport was wall.
    view: { eye: [-5.6, 1.66, 5.98], target: [-5.6, 1.15, 2.35] },
    fixture: 'station',
  },
];

/** The overview: standing just inside the entrance, looking down the hall. */
export const OVERVIEW: Department = {
  id: 'overview',
  categoryId: null,
  label: 'Showroom',
  center: [0, 0],
  size: [ROOM.width, ROOM.depth],
  /**
   * The entrance view.
   *
   * Eye height 2.05 m at the entrance, aimed slightly down the hall. The higher
   * eye is deliberate: at 1.75 m the central island filled the middle of the
   * frame and the departments were only visible over its top edge. From 2.05 m
   * the island reads as a feature in the foreground and the zones behind it are
   * laid out as a room rather than a horizon.
   */
  // Eye 2.2 m, aimed at 0.85 m four metres back: a slightly steeper downward
  // pitch than the earlier 1.05 m target, which put the ceiling in the top 40 % of
  // the frame and left the hall reading as empty space above the displays.
  //
  // Retuned again for a full-screen canvas: at 1440x844 the old eye (2.30 m at
  // 1.55 m in) put the counter's top edge across the lower third and left the
  // upper half of the frame as empty white wall. The room now reads as a room —
  // horizon near the upper third, a row of displays at eye level, the island in
  // the foreground — because the camera sits lower and further in.
  view: { eye: [0, 1.72, 3.10], target: [0, 1.02, -2.60] },
  fixture: 'counter',
};

export const departmentById = (id: DepartmentId): Department =>
  id === 'overview' ? OVERVIEW : DEPARTMENTS.find((d) => d.id === id) ?? OVERVIEW;

/** The central island's footprint, kept clear so the walkway reads as a loop. */
export const ISLAND = {
  // Pulled back from the entrance so the walkway in front of it is open, and
  // centred between the front and back department rows.
  center: [0, -2.4] as [number, number],
  size: [4.4, 1.6] as [number, number],
};

/**
 * Bounds the camera may never leave.
 *
 * The camera is a *controlled* viewpoint, not a walk. Clamping it to the interior
 * with a margin keeps it out of walls, and stops a drag from putting the customer
 * behind the architecture — which is the failure that makes a 3D space feel like
 * a bug rather than a room.
 */
export const CAMERA_BOUNDS = {
  minX: -ROOM.width / 2 + 1.1,
  maxX: ROOM.width / 2 - 1.1,
  minZ: -ROOM.depth / 2 + 1.4,
  maxZ: ROOM.entranceZ - 0.3,
  minY: 1.05,
  maxY: 2.35,
} as const;

/** Department ids in the order the category bar shows them. */
export const BAR_ORDER: DepartmentId[] = [
  'overview', 'software', 'pos', 'computers', 'printers', 'networking', 'packages', 'services',
];
