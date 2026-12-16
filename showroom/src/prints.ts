/**
 * The photograph as an object in the room.
 *
 * The founder's requirement, in their words:
 *
 * > the actual uploaded image must be the one on the bench not the fake one
 *
 * Until now the room placed an *invented* three-dimensional model for every
 * record: a group of primitives that stood in for a till, a monitor, a laptop.
 * The real photograph of that product existed, but only in the side panel — so a
 * customer looking at the counter saw a shape we made up while the picture Phantom
 * actually uploaded sat beside it. Two different products, one of them fiction.
 *
 * There is no 3D scan of these products and there never was, so no honest
 * primitive can stand in for one. What *is* real is the photograph. So the
 * photograph is what goes on the display: a matted, mounted print standing on the
 * counter at the product's own slot, turned towards the aisle, in the product's
 * published order. Selecting one brings it forward and the panel pages through
 * that product's other frames — which is the 360°/multi-angle requirement met with
 * the only angles that genuinely exist.
 *
 * What this module deliberately does not do
 * -----------------------------------------
 *   · **It never invents a picture.** No photo means no print: `printFor` returns
 *     null and the slot stays empty. That is the founder's rule — "if no images are
 *     provided for an item show nothing" — and it is why the texture budget is a
 *     measurement of real uploads rather than of decoration.
 *   · **It never distorts a photograph.** The image is fitted to its mat by aspect
 *     ratio, so a 4:3 upload is not stretched to fill a square frame.
 *   · **It never leaks a texture.** Turning a photo off disposes the bitmap, its
 *     GPU copy and the material; `releasePrints` does the same for a whole zone.
 *     Without that, walking the room would climb the GPU budget one photograph at
 *     a time and never come down.
 */
import * as THREE from 'three';
import type { Department } from './layout';
import type { Palette } from './models';
import type { Placement } from './catalogue';

/** The mounting: a warm off-white board with a slim graphite edge. */
const BOARD_COLOR = 0xfaf9f6;
const EDGE_COLOR = 0x2a2c31;
/** A hair of clearance between the edge frame and the board, in metres. */
const LIP = 0.004;

/**
 * Printed size for a product's photograph, in metres.
 *
 * Chosen so eight prints fit a 5 m counter, and so the largest one stands about
 * as tall as a monitor: these are objects on a counter, not posters. A flat
 * photograph reads best when it is roughly the size of the thing it shows.
 */
export const PRINT_WIDTH = 0.46;
const PRINT_HEIGHT = PRINT_WIDTH * 0.75;
/** The board is the print plus a mat, bottom-weighted the way a real mount is. */
const MAT = 0.045;
const MAT_BOTTOM = 0.062;

export interface PhotoPrintParts {
  /** The product's photograph, matted and mounted — the object the room shows. */
  print: THREE.Group;
  /** The photograph's surface, for aspect fitting and for paging to another frame. */
  face: THREE.Mesh;
  /** Board and edge, positioned with the print. */
  mount: THREE.Group[];
}

/**
 * Build one mounted photograph.
 *
 * The image itself arrives later (see `applyPrintPhoto`): the room is built from
 * geometry it can produce immediately, and a bitmap it has to download is applied
 * when it lands. That is what keeps a slow photo from delaying the room.
 */
export const buildPhotoPrint = (palette: Palette): PhotoPrintParts => {
  const print = new THREE.Group();

  const boardWidth = PRINT_WIDTH + MAT * 2;
  const boardHeight = PRINT_HEIGHT + MAT + MAT_BOTTOM;

  // Edge: a slightly larger graphite slab behind the board, so the mount has an
  // outline from every angle instead of relying on a lit edge.
  const edge = new THREE.Mesh(
    new THREE.BoxGeometry(boardWidth + LIP * 2, boardHeight + LIP * 2, 0.018),
    new THREE.MeshStandardMaterial({ color: EDGE_COLOR, roughness: 0.5, metalness: 0.25 }),
  );
  edge.position.set(0, boardHeight / 2, 0);
  print.add(edge);

  const board = new THREE.Mesh(
    new THREE.BoxGeometry(boardWidth, boardHeight, 0.016),
    new THREE.MeshStandardMaterial({ color: BOARD_COLOR, roughness: 0.92, metalness: 0 }),
  );
  board.position.set(0, boardHeight / 2, 0.002);
  print.add(board);

  /*
   * The photograph's surface.
   *
   * Unit-sized geometry scaled to the fitted aspect, so one buffer serves every
   * print in the room however differently the uploads were cropped. The material is
   * per-print (each has its own bitmap), which is the one place the model cache's
   * sharing rule cannot apply.
   */
  const faceMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.74,
    metalness: 0,
    // A photograph is a print, not a lamp: no emissive lift, so it sits in the
    // room's key light like the furniture around it.
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), faceMaterial);
  // Mat-bottom weighted: photographs are hung with more board below than above.
  face.position.set(0, MAT_BOTTOM + PRINT_HEIGHT / 2, 0.011);
  face.scale.set(PRINT_WIDTH, PRINT_HEIGHT, 1);
  print.add(face);

  // `palette` is accepted for signature symmetry with the other builders and to
  // keep the mount's tones beside the room's own; it is unused by design — a
  // photograph is not tinted by the palette.
  void palette;

  // Hidden until a real photograph is on it. A blank mount is still an object on
  // a counter that is not the product, and the founder's rule is that nothing but
  // an actual upload appears — so the print arrives with its picture or not at all.
  print.visible = false;

  return { print, face, mount: [board, edge] };
};

/**
 * Put a photograph on a print, fitted to its own aspect ratio.
 *
 * Called once the bitmap has decoded. Until then the print is a blank mount, which
 * is what a frame with nothing in it honestly looks like — not a placeholder image.
 */
export const applyPrintPhoto = (
  parts: PhotoPrintParts,
  texture: THREE.Texture,
  width: number | null,
  height: number | null,
): void => {
  const aspect = width && height ? width / height : 4 / 3;
  // Fit inside the print area: the shorter dimension decides, so a portrait upload
  // and a wide one both sit whole within the mat.
  let faceWidth = PRINT_WIDTH;
  let faceHeight = PRINT_HEIGHT;
  if (aspect > PRINT_WIDTH / PRINT_HEIGHT) faceHeight = PRINT_WIDTH / aspect;
  else faceWidth = PRINT_HEIGHT * aspect;

  parts.face.scale.set(faceWidth, faceHeight, 1);
  /*
   * Visibility is deliberately NOT touched here. Whether the print may stand on
   * the counter is the stage's decision, because it alone knows whether a 3D
   * model has taken the print's place: paging the photo viewer re-enters this
   * function, and unconditionally showing the print put the photograph back on
   * the desk *behind* an already-placed model. The stage re-evaluates
   * `print.visible` every time a photograph is applied.
   */
  const material = parts.face.material as THREE.MeshStandardMaterial;
  // `colorSpace` must be set before the texture is first uploaded, or the
  // photograph renders washed out and there is no visual clue why.
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  material.map = texture;
  material.needsUpdate = true;
};

/** Dispose everything a print owns: bitmap, GPU copy, materials, geometry. */
export const releasePrint = (parts: PhotoPrintParts | null): void => {
  if (!parts) return;
  const faceMaterial = parts.face.material as THREE.MeshStandardMaterial;
  faceMaterial.map?.dispose();
  faceMaterial.dispose();
  parts.face.geometry.dispose();
  parts.mount.forEach((mesh) => {
    mesh.geometry.dispose();
    const material = mesh.material as THREE.Material;
    material.dispose();
  });
  parts.print.clear();
};

/**
 * Where a print stands, given a placement.
 *
 * A product's authored offset is where its *model* stood. A print is a different
 * object, so it is pulled slightly towards the aisle: the fixture's own depth means
 * a flat mount at the model's centre can sit half-swallowed by the counter behind
 * it. The `+0.2 m` is on top of the placement's own proud-of-the-counter offset.
 */
export const PRINT_AISLE_OFFSET = 0.2;

/**
 * How a print is turned to face the customer.
 *
 * The zone's group is not rotated (see `buildZone`), so world +Z is towards the
 * aisle for every department, and a plane's normal is +Z. A print therefore needs
 * only the placement's authored yaw, which keeps a row of them from reading as a
 * mechanical line.
 */
export const printYaw = (placement: Placement): number => placement.rotationY ?? 0;

/**
 * A print's own front, in zone-local space, for the selection lift.
 *
 * Selecting a product brings its print forward a few centimetres and lifts it —
 * small, physical, and reversible, so the room stays a room rather than becoming a
 * carousel.
 */
export const SELECTED_LIFT = 0.045;
export const SELECTED_ADVANCE = 0.05;

/** The unit normal a print faces, for any department's aisle. */
export const printFacing = (_department: Department): THREE.Vector3 => new THREE.Vector3(0, 0, 1);
