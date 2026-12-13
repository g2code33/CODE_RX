/**
 * The photograph gallery for the selected product.
 *
 * The founder's requirement, in their words:
 *
 * > Every product needs a 360° view, clear visibility, zoom on the selected
 * > product only, and several photos per product… make it lively and modernised.
 *
 * This module is the "several photos" and the "360°" half of that, and it is
 * deliberately built from photographs only:
 *
 *   · **The pictures are the product.** Each product's published photographs are
 *     paged through in the panel, one at a time, big enough to actually see. The
 *     one Phantom marked as *shows on the stand* is the first frame.
 *   · **Drag for 360°.** A horizontal drag walks through the photographs in order
 *     and wraps around, with a frame counter, so a set of turntable shots turns
 *     into a spin and a set of three photos turns into a flip-through. It is the
 *     same gesture either way, and it never invents an angle that was not
 *     photographed — which is the only honest way to show a product you have not
 *     scanned.
 *   · **Zoom, on this product only.** Scale is clamped, applied to this viewer
 *     alone, and reset when the selection changes. The rest of the room is
 *     untouched: no page zoom, no camera dolly, no second control that disagrees.
 *   · **Keyboard and buttons.** Every gesture has a control: previous, next,
 *     zoom in, zoom out, reset. A drag never moves the camera, because the viewer
 *     sits above the canvas and stops the pointer.
 */
import type { ProductPhoto } from './catalogue';

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;

export interface PhotoViewerActions {
  /** The photograph that stands for the product, so the stand and the panel agree. */
  onPrimary?: (photo: ProductPhoto) => void;
  /**
   * Every frame shown, not just the first.
   *
   * The room stands one print per product on its counter. Paging the panel has to
   * move that print too, or the customer reads frame 3 while the counter shows
   * frame 1 — the same product, two different pictures, in one view.
   */
  onFrame?: (publicId: string, photo: ProductPhoto) => void;
}

export class PhotoViewer {
  readonly root: HTMLElement;

  private readonly frame: HTMLElement;

  private readonly image: HTMLImageElement;

  private readonly counter: HTMLElement;

  private readonly caption: HTMLElement;

  private readonly strip: HTMLElement;

  private readonly zoomLabel: HTMLElement;

  private photos: ProductPhoto[] = [];

  private index = 0;

  private zoom = 1;

  private centred = false;

  /** Drag state. `startIndex` is the frame the drag began on, so it is reversible. */
  private dragging = false;

  private dragStartX = 0;

  private dragStartIndex = 0;

  private dragMoved = 0;

  /** Pixels of travel per photograph. A quarter of the frame feels like a spin. */
  private readonly perFrame = 44;

  constructor(private readonly actions: PhotoViewerActions = {}) {
    this.root = el('section', 'photo-viewer');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Product photographs');

    const head = el('div', 'photo-viewer-head');
    const title = el('p', 'photo-viewer-title', 'Photographs');
    this.counter = el('span', 'photo-viewer-counter');
    this.counter.setAttribute('aria-live', 'polite');
    head.append(title, this.counter);

    this.frame = el('div', 'photo-viewer-frame');
    this.frame.tabIndex = 0;
    this.frame.setAttribute('role', 'group');
    this.frame.setAttribute('aria-label', 'Drag to turn the product, or use the arrow keys');
    this.image = el('img', 'photo-viewer-image');
    this.image.alt = '';
    this.image.draggable = false;
    this.frame.append(this.image);

    this.caption = el('p', 'photo-viewer-caption');
    this.caption.setAttribute('aria-live', 'polite');

    const controls = el('div', 'photo-viewer-controls');
    const previous = this.button('Previous photograph', '‹', () => this.step(-1));
    const next = this.button('Next photograph', '›', () => this.step(1));
    const out = this.button('Zoom out', '−', () => this.setZoom(this.zoom - ZOOM_STEP));
    this.zoomLabel = el('span', 'photo-viewer-zoom', '100%');
    const reset = this.button('Reset zoom', '⤢', () => this.setZoom(1));
    const zin = this.button('Zoom in', '+', () => this.setZoom(this.zoom + ZOOM_STEP));
    controls.append(previous, next, out, this.zoomLabel, reset, zin);

    this.strip = el('div', 'photo-viewer-strip');
    this.strip.setAttribute('role', 'group');
    this.strip.setAttribute('aria-label', 'All photographs');

    this.root.append(head, this.frame, this.caption, controls, this.strip);

    this.frame.addEventListener('pointerdown', this.onPointerDown);
    this.frame.addEventListener('pointermove', this.onPointerMove);
    this.frame.addEventListener('pointerup', this.onPointerUp);
    this.frame.addEventListener('pointercancel', this.onPointerUp);
    this.frame.addEventListener('pointerleave', this.onPointerUp);
    this.frame.addEventListener('wheel', this.onWheel, { passive: false });
    this.frame.addEventListener('keydown', this.onKeyDown);
    // The viewer owns the pointer and the wheel; the room's canvas must not also
    // orbit or dolly while somebody is turning a product.
    this.root.addEventListener('pointerdown', (event) => event.stopPropagation());
    this.root.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });
  }

  private button(label: string, glyph: string, onClick: () => void): HTMLButtonElement {
    const node = el('button', 'photo-viewer-button', glyph);
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.title = label;
    node.addEventListener('click', onClick);
    return node;
  }

  /** Show a product's photographs. An empty list hides the viewer entirely. */
  setPhotos(publicId: string, photos: ProductPhoto[]): void {
    const sameProduct = this.root.dataset.publicId === publicId;
    this.photos = photos;
    this.root.dataset.publicId = publicId;

    if (!photos.length) {
      this.root.hidden = true;
      this.image.removeAttribute('src');
      return;
    }

    // Keep the customer's place when the same product re-renders (a repaint must
    // not throw them back to frame one), and start at the stand photograph when
    // the selection changes.
    if (!sameProduct) {
      this.index = Math.max(0, photos.findIndex((photo) => photo.isPrimary));
      this.setZoom(1);
    }
    this.index = Math.min(this.index, photos.length - 1);
    this.root.hidden = false;
    this.strip.replaceChildren();
    if (photos.length > 1) {
      photos.forEach((photo, i) => {
        const dot = el('button', 'photo-viewer-thumb');
        dot.type = 'button';
        dot.dataset.index = String(i);
        dot.setAttribute('aria-label', `Photograph ${i + 1}${photo.isPrimary ? ' — shows on the stand' : ''}`);
        dot.addEventListener('click', () => { this.index = i; this.sync(); });
        this.strip.append(dot);
      });
    }
    this.strip.hidden = photos.length < 2;
    this.sync();
  }

  /** Everything the panel needs to know about the current frame. */
  get current(): ProductPhoto | null {
    return this.photos[this.index] ?? null;
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  private step(delta: number): void {
    if (this.photos.length < 2) return;
    // Wrap: a drag at the last frame continues into the first, which is what makes
    // a 24-frame turntable sequence feel like turning the object rather than
    // scrubbing a slider that runs out.
    this.index = (this.index + delta + this.photos.length) % this.photos.length;
    this.sync();
  }

  private setZoom(next: number): void {
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(next * 100) / 100));
    this.image.style.transform = `scale(${this.zoom})`;
    this.image.style.cursor = this.zoom > 1 ? 'grab' : 'default';
    this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    // Panning only makes sense when there is something to pan to.
    this.image.style.transformOrigin = this.centred ? 'center center' : '50% 50%';
  }

  private sync(): void {
    const photo = this.current;
    if (!photo) return;
    this.image.src = photo.url;
    this.image.alt = photo.altText || 'Product photograph';
    this.counter.textContent = this.photos.length > 1 ? `${this.index + 1} / ${this.photos.length}` : '1 photograph';
    this.caption.textContent = photo.caption || photo.altText || '';
    this.caption.hidden = !this.caption.textContent;
    this.strip.querySelectorAll<HTMLElement>('.photo-viewer-thumb').forEach((dot) => {
      const on = Number(dot.dataset.index) === this.index;
      dot.dataset.active = on ? 'true' : 'false';
      dot.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    this.actions.onFrame?.(this.root.dataset.publicId ?? '', photo);
    if (photo.isPrimary) this.actions.onPrimary?.(photo);
  }

  /* --------------------------------------------------------------- gestures */

  private onPointerDown = (event: PointerEvent): void => {
    if (this.photos.length < 2) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    this.dragging = true;
    this.dragMoved = 0;
    this.dragStartX = event.clientX;
    this.dragStartIndex = this.index;
    this.frame.setPointerCapture(event.pointerId);
    this.frame.dataset.dragging = 'true';
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.dragging) return;
    const travelled = event.clientX - this.dragStartX;
    this.dragMoved = Math.abs(travelled);
    const steps = Math.round(travelled / this.perFrame);
    const count = this.photos.length;
    const next = ((this.dragStartIndex - steps) % count + count) % count;
    if (next !== this.index) {
      this.index = next;
      this.sync();
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    delete this.frame.dataset.dragging;
    try { this.frame.releasePointerCapture(event.pointerId); } catch { /* not captured */ }
    // A short drag is a click, and a click on the frame is not the room's.
    if (this.dragMoved < 4) this.centred = false;
  };

  private onWheel = (event: WheelEvent): void => {
    // Alt/Option zooms, plain scroll pages. A wheel that zooms by default takes the
    // page's own scrolling away from anyone scrolling past the room.
    if (!event.altKey) return;
    event.preventDefault();
    this.setZoom(this.zoom + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); this.step(-1); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); this.step(1); return; }
    if (event.key === '+' || event.key === '=') { event.preventDefault(); this.setZoom(this.zoom + ZOOM_STEP); return; }
    if (event.key === '-' || event.key === '_') { event.preventDefault(); this.setZoom(this.zoom - ZOOM_STEP); return; }
    if (event.key === '0') { event.preventDefault(); this.setZoom(1); }
  };

  focus(): void {
    this.frame.focus({ preventScroll: true });
  }
}
