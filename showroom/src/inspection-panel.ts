/**
 * The product information panel.
 *
 * A compact white card that appears beside the composition when a product is
 * inspected. It is chrome, not a modal: the room stays live behind it, the camera
 * keeps working, and the customer can turn the product with the pointer while
 * reading. Nothing here overrides the page.
 *
 * The design constraint that shaped it
 * ------------------------------------
 * The live catalogue publishes **0 priced and 0 specified products** out of 44
 * (checked against `/api/business/catalogue/status`). A panel built around a price
 * and a spec table would therefore be empty for every product in the store. So the
 * panel is built around what every record *does* carry -- name, category, summary,
 * outcomes, features -- and treats price, specifications, warranty and lead time as
 * blocks that appear only when the server sends them.
 *
 * Absence is written in the customer's language, not left as a blank:
 *   "Price on request"   when `price` is absent (the site's own wording)
 *   no specification block at all when `specs` is empty, rather than an empty table
 *   "Details to be confirmed" for a value the record does not carry
 *
 * Everything rendered here comes from `InspectionData`. This file invents nothing.
 */

import type { InspectionData, CompatibilityNote } from './inspection-data';

export interface PanelActions {
  close: () => void;
  previous: () => void;
  next: () => void;
  backToDepartment: () => void;
  rotate: (yaw: number, pitch: number) => void;
  zoom: (delta: number) => void;
  resetView: () => void;
  add: (quantity: number) => void;
  /** Download this product's model so the room still works without a network. */
  saveModel: () => void;
  removeModel: () => void;
}

export interface PanelState {
  data: InspectionData | null;
  /** Catalogue reached successfully? Distinguishes "no details" from "no answer". */
  offline: boolean;
  loading: boolean;
  index: number;
  total: number;
  /** Quantity chosen in the panel, held per product so navigating keeps it. */
  quantity: number;
  /** The customer's line note for this product, if the selection already holds one. */
  addedQuantity: number;
  compatibility: CompatibilityNote[];
  compatibilityLoading: boolean;
  /**
   * The published model for this product, if it has one.
   *
   * Absent means "no 3D model" — the photograph stands, exactly as before. It does
   * not mean "still loading": the listing is fetched once with the catalogue, so by
   * the time a product is inspected the answer is already known.
   */
  model?: { url: string; byteSize: number } | null;
  modelStatus?: 'loading' | 'ready' | 'failed' | 'no-model' | 'unavailable';
  modelLoadError?: string | null;
  /** `unknown` until the worker has answered; never guessed from `navigator.onLine`. */
  modelSaved?: 'unknown' | 'saved' | 'not-saved';
  /** A save is in flight, so the button is busy rather than clickable twice. */
  modelSaving?: boolean;
  /** Why the last save did not work, in words a customer can act on. */
  modelError?: string | null;
}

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

const icon = (path: string, size = 16): SVGSVGElement => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  node.setAttribute('d', path);
  svg.appendChild(node);
  return svg;
};

const ICONS = {
  close: 'M6 6l12 12M18 6L6 18',
  previous: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  back: 'M4 12h15M11 5l-7 7 7 7',
  rotateLeft: 'M4 9a8 8 0 1 1 2 8M4 4v5h5',
  rotateRight: 'M20 9a8 8 0 1 0-2 8M20 4v5h-5',
  zoomIn: 'M11 5v12M5 11h12M20 20l-4.5-4.5',
  zoomOut: 'M5 11h12M20 20l-4.5-4.5',
  reset: 'M5 12a7 7 0 1 0 7-7M5 5v4h4',
  add: 'M12 5v14M5 12h14',
  check: 'M4 12.5l5 5L20 6.5',
} as const;

/**
 * Build the panel once and update it in place.
 *
 * Rebuilding the DOM on every change would drop focus and scroll position mid
 * interaction — the panel is keyboard operable, so that matters.
 */
export class InspectionPanel {
  readonly root: HTMLElement;

  private readonly actions: PanelActions;

  private readonly body: HTMLElement;

  private readonly header: HTMLElement;

  private readonly counter: HTMLElement;

  private readonly closeButton: HTMLButtonElement;

  private readonly prevButton: HTMLButtonElement;

  private readonly nextButton: HTMLButtonElement;

  private quantity = 1;

  private quantityLabel: HTMLElement | null = null;

  private addButton: HTMLButtonElement | null = null;

  private confirm: HTMLElement | null = null;
  private dock: HTMLElement | null = null;
  /** The "Save for offline" line. Rebuilt with the dock, so it holds no stale state. */
  private offlineRow: HTMLElement | null = null;
  private offlineButton: HTMLButtonElement | null = null;
  private offlineNote: HTMLElement | null = null;

  private lastFocused: HTMLElement | null = null;

  constructor(host: HTMLElement, actions: PanelActions) {
    this.actions = actions;
    this.root = el('aside', 'inspection-panel');
    this.root.id = 'showroom-inspection';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    // Not modal: the room stays usable behind the panel, and the brief is explicit
    // that this is not a modal over an unrelated image. Claiming `aria-modal`
    // while leaving the rest of the page interactive would be two lies at once.
    this.root.setAttribute('aria-modal', 'false');
    this.root.setAttribute('aria-labelledby', 'inspection-title');
    this.root.setAttribute('aria-describedby', 'inspection-price');
    // Focusable so the focus ring can be returned here when the panel opens, but
    // not in the tab order: the customer should reach the controls, not the card.
    this.root.tabIndex = -1;
    this.root.setAttribute('aria-labelledby', 'inspection-title');

    /* ------------------------------------------------------------- header */

    this.header = el('div', 'inspection-head');
    const heading = el('div', 'inspection-heading');
    const eyebrow = el('p', 'inspection-category');
    eyebrow.id = 'inspection-category';
    const title = el('h2', 'inspection-title');
    title.id = 'inspection-title';
    heading.append(eyebrow, title);

    this.closeButton = el('button', 'inspection-icon-button inspection-close');
    this.closeButton.type = 'button';
    this.closeButton.dataset.action = 'close';
    this.closeButton.setAttribute('aria-label', 'Close inspection');
    this.closeButton.append(icon(ICONS.close));

    this.header.append(heading, this.closeButton);

    // Previous/next live in their own bar under the title. Sharing one row with the
    // title squeezed it onto two lines at 320 px, which is the width the panel is
    // actually used at.
    const pager = el('div', 'inspection-pager');
    this.prevButton = el('button', 'inspection-pager-button');
    this.prevButton.type = 'button';
    this.prevButton.dataset.action = 'previous';
    this.prevButton.setAttribute('aria-label', 'Previous product');
    this.prevButton.append(icon(ICONS.previous, 14), el('span', undefined, 'Previous'));

    this.counter = el('span', 'inspection-counter');

    this.nextButton = el('button', 'inspection-pager-button');
    this.nextButton.type = 'button';
    this.nextButton.dataset.action = 'next';
    this.nextButton.setAttribute('aria-label', 'Next product');
    this.nextButton.append(el('span', undefined, 'Next'), icon(ICONS.next, 14));

    pager.append(this.prevButton, this.counter, this.nextButton);

    this.body = el('div', 'inspection-body');
    this.root.append(this.header, pager, this.body);

    this.root.addEventListener('click', this.onClick);
    // The panel is inside the canvas host, so the canvas's own key handler would
    // otherwise orbit the room while the customer is on the stepper or the Add
    // button. Page keys are navigation here, not camera.
    this.root.addEventListener('keydown', this.onKeyDown);
    host.appendChild(this.root);
  }

  /** Focus target for the panel's own keyboard loop. */
  get focusTarget(): HTMLElement {
    return this.closeButton;
  }

  show(): void {
    if (!this.root.hidden) return;
    this.lastFocused = document.activeElement as HTMLElement | null;
    this.root.hidden = false;
    this.root.classList.add('is-entering');
    // The class is removed on the next frame so the transition runs once.
    requestAnimationFrame(() => this.root.classList.remove('is-entering'));
  }

  hide(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    // Return focus to whatever opened the inspection, so a keyboard customer is
    // not dropped at the top of the document.
    this.lastFocused?.focus?.();
  }

  /** Place the panel: a right-hand card, or a bottom sheet on a small screen. */
  /**
   * The panel's own box, so the host can compose the product around it.
   *
   * The top and left edges matter, not just the size: on a phone the sheet floats
   * 96 px above the canvas's bottom edge (it sits above the category bar), so
   * "canvas bottom minus sheet height" leaves a band the sheet actually covers — and
   * the product was composed straight into it.
   */
  bounds(): { width: number; height: number; top: number; left: number; bottom: number; right: number } {
    if (this.root.hidden) {
      return { width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0 };
    }
    const rect = this.root.getBoundingClientRect();
    return {
      width: rect.width, height: rect.height,
      top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right,
    };
  }

  /** Is focus inside the panel right now? Used to decide where to return it. */
  contains(node: Element | null): boolean {
    return Boolean(node && this.root.contains(node));
  }

  /**
   * Move focus to the panel when it opens.
   *
   * Skipped when focus is already inside: a re-render caused by the site pushing a
   * new selection must not steal focus from the stepper the customer is using.
   */
  focusIfOutside(): void {
    const active = document.activeElement;
    if (active && this.root.contains(active)) return;
    this.root.focus({ preventScroll: true });
  }

  setLayout(mode: 'side' | 'sheet'): void {
    this.root.dataset.layout = mode;
  }

  setQuantity(quantity: number): void {
    this.quantity = Math.max(1, Math.min(99, Math.round(quantity)));
    if (this.quantityLabel) this.quantityLabel.textContent = String(this.quantity);
    this.updateAddLabel();
  }

  get chosenQuantity(): number {
    return this.quantity;
  }

  private appendModelStatus(state: PanelState): void {
    const status = state.modelStatus;
    if (!status) return;
    const copy = status === 'loading'
      ? 'Loading the published 3D model… The product photo remains available.'
      : status === 'ready'
        ? '3D model ready. Rotate and inspect the product in the showroom.'
        : status === 'failed'
          ? 'The published 3D model could not be loaded. The product photo remains available; select it again to retry.'
          : status === 'no-model'
            ? 'No 3D model is published for this product. The product photo remains available.'
            : state.modelLoadError || '3D model availability could not be checked. The product photo remains available.';
    const note = el('p', `inspection-model-status is-${status}`, copy);
    note.dataset.state = status;
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    this.body.append(note);
  }

  render(state: PanelState): void {
    this.root.hidden = false;
    this.root.removeAttribute('aria-hidden');
    this.root.dataset.state = state.loading ? 'loading' : state.data ? 'ready' : 'unavailable';

    const { data } = state;
    // The position is stated even when it is the only one: "where am I in the
    // department" must be answerable with "1/1" for a department of one
    // photographed product. Hiding the counter there left the question
    // unanswered (the reference suite holds this).
    this.counter.textContent = state.total > 0 ? `${state.index + 1}/${state.total}` : '';
    this.prevButton.disabled = state.total < 2;
    this.nextButton.disabled = state.total < 2;
    this.body.replaceChildren();
    // The dock is rebuilt per render (its Add label and held quantity are
    // product-specific), so the previous one is removed first rather than stacked.
    this.dock?.remove();
    this.dock = null;
    this.offlineRow = null;
    this.offlineButton = null;
    this.offlineNote = null;
    this.confirm = null;
    this.quantityLabel = null;
    this.addButton = null;

    if (state.loading) {
      this.root.querySelector<HTMLElement>('#inspection-category')!.textContent = '';
      this.root.querySelector<HTMLElement>('#inspection-title')!.textContent = 'Loading product';
      this.body.append(el('p', 'inspection-note', 'Reading the catalogue…'));
      this.appendModelStatus(state);
      return;
    }

    if (!data) {
      this.root.querySelector<HTMLElement>('#inspection-category')!.textContent = '';
      this.root.querySelector<HTMLElement>('#inspection-title')!.textContent = 'Details unavailable';
      this.body.append(el(
        'p',
        'inspection-note',
        state.offline
          ? 'The catalogue could not be reached, so this product cannot be described. Pricing and details are confirmed by the team.'
          : 'This product is not in the public catalogue, so its details cannot be shown.',
      ));
      this.appendModelStatus(state);
      return;
    }

    const { product, category } = data;
    this.root.querySelector<HTMLElement>('#inspection-category')!.textContent =
      category?.name ?? product.categoryId;
    this.root.querySelector<HTMLElement>('#inspection-title')!.textContent = product.name;

    /* --------------------------------------------------------------- price */

    const priceRow = el('div', 'inspection-price');
    priceRow.id = 'inspection-price';
    if (data.price) {
      // The server's own formatted string. Never re-derived, never rounded here.
      priceRow.append(el('span', 'inspection-amount', data.price.formatted));
      priceRow.append(el('span', 'inspection-price-note', 'Confirmed price'));
    } else {
      priceRow.append(el('span', 'inspection-amount inspection-amount--request', 'Price on request'));
      priceRow.append(el('span', 'inspection-price-note', 'Confirmed by the team with your quotation'));
    }
    this.body.append(priceRow);

    /* ------------------------------------------------------------- summary */

    if (product.summary) this.body.append(el('p', 'inspection-summary', product.summary));
    this.appendModelStatus(state);

    /*
     * The record's own longer description.
     *
     * Every published record carries one, and it is the only place the catalogue says
     * what a service actually *is* — the summary is one sentence, and for a service
     * that sentence is the reason someone is reading the panel at all. It is shown
     * verbatim; the panel has never rewritten a record and does not start here.
     */
    const description = (product.description ?? '').trim();
    if (description && description !== (product.summary ?? '').trim()) {
      this.body.append(el('p', 'inspection-description', description));
    }

    /* ------------------------------------------------------ verified facts */

    const facts: Array<[string, string]> = [];
    if (data.warranty) facts.push(['Warranty', data.warranty]);
    if (data.leadTime) facts.push(['Lead time', data.leadTime]);
    if (product.sku) facts.push(['Model reference', product.sku]);
    if (facts.length) {
      const list = el('dl', 'inspection-facts');
      facts.forEach(([label, value]) => {
        list.append(el('dt', undefined, label), el('dd', undefined, value));
      });
      this.body.append(list);
    }

    /* ------------------------------------------------------- specification */

    // Rendered only when the record carries specs. An empty table with headings and
    // no values is worse than no table: it implies the data exists and is zero.
    if (data.specs.length) {
      const section = el('section', 'inspection-section');
      section.append(el('h3', 'inspection-section-title', 'Specifications'));
      const list = el('dl', 'inspection-specs');
      data.specs.forEach((spec) => {
        list.append(el('dt', undefined, spec.label), el('dd', undefined, spec.value));
      });
      section.append(list);
      this.body.append(section);
    }

    if (data.features.length) {
      const section = el('section', 'inspection-section');
      section.append(el('h3', 'inspection-section-title', 'What it does'));
      const list = el('ul', 'inspection-list');
      data.features.forEach((feature) => list.append(el('li', undefined, feature)));
      section.append(list);
      this.body.append(section);
    }

    if (data.outcomes.length) {
      const section = el('section', 'inspection-section');
      section.append(el('h3', 'inspection-section-title', 'What changes'));
      const list = el('ul', 'inspection-list');
      data.outcomes.forEach((outcome) => list.append(el('li', undefined, outcome)));
      section.append(list);
      this.body.append(section);
    }

    /* -------------------------------------------------------- compatibility */

    if (state.compatibilityLoading) {
      this.body.append(el('p', 'inspection-note', 'Checking compatibility…'));
    } else if (state.compatibility.length) {
      const section = el('section', 'inspection-section');
      section.append(el('h3', 'inspection-section-title', 'Verified to work with'));
      const list = el('ul', 'inspection-compat');
      state.compatibility.forEach((note) => {
        const item = el('li', 'inspection-compat-item');
        const line = el('span', 'inspection-compat-name', note.withName);
        const badge = el('span', 'inspection-badge', note.label);
        badge.dataset.state = note.state;
        item.append(line, badge);
        // The explanation is the claim's own wording — reproduced, not paraphrased.
        item.append(el('p', 'inspection-compat-detail', note.caveat || note.explanation));
        list.append(item);
      });
      section.append(list);
      this.body.append(section);
    }

    /* ------------------------------------------------------------ variants */

    // The brief allows configuration variants "where model assets support it" and
    // forbids pretending when they do not. No record in this catalogue carries a
    // variant field, and the 3D models have no alternate configurations, so the
    // block is not rendered at all — not rendered disabled, and not faked.
    this.root.dataset.variants = 'none';

    /* --------------------------------------------------------------- view */

    const view = el('section', 'inspection-section inspection-view');
    view.append(el('h3', 'inspection-section-title', 'View'));
    const viewRow = el('div', 'inspection-view-row');

    const viewButton = (
      action: string, label: string, path: string, disabled = false,
    ): HTMLButtonElement => {
      const button = el('button', 'inspection-icon-button');
      button.type = 'button';
      button.dataset.action = action;
      button.setAttribute('aria-label', label);
      button.title = label;
      button.disabled = disabled;
      button.append(icon(path));
      return button;
    };

    // Rotation is offered for every product: it is a real camera rotation, so it
    // works regardless of the model. Zoom likewise.
    viewRow.append(
      viewButton('rotate-left', 'Turn left', ICONS.rotateLeft),
      viewButton('rotate-right', 'Turn right', ICONS.rotateRight),
      viewButton('zoom-in', 'Zoom in', ICONS.zoomIn),
      viewButton('zoom-out', 'Zoom out', ICONS.zoomOut),
      viewButton('reset-view', 'Reset view', ICONS.reset),
    );
    view.append(viewRow);
    this.body.append(view);

    /* ------------------------------------------------------------- the dock */

    /**
     * The dock holds the primary action, and it does not scroll.
     *
     * The first build put the stepper and the Add button at the end of the
     * scrolling body, which meant the one control the panel exists for could be
     * below the fold on a tall product — measured at 1440x900 on the Master
     * Package, where "Add to selection" was cut off mid-label by the card's own
     * edge. A primary action the customer has to scroll to find is not an action.
     */
    const dock = el('div', 'inspection-dock');
    this.dock = dock;

    this.confirm = el('p', 'inspection-inline-confirm');
    this.confirm.setAttribute('role', 'status');
    this.confirm.setAttribute('aria-live', 'polite');
    this.confirm.hidden = true;

    const actions = el('div', 'inspection-actions');

    const stepper = el('div', 'inspection-stepper');
    const dec = el('button', 'inspection-step');
    dec.type = 'button';
    dec.dataset.action = 'quantity-less';
    dec.setAttribute('aria-label', 'Fewer');
    dec.textContent = '\u2212';
    this.quantityLabel = el('span', 'inspection-quantity');
    this.quantityLabel.setAttribute('aria-live', 'polite');
    // The stepper's value belongs to the panel, not to the render: a re-render
    // (which happens whenever the site pushes a new selection back) must not throw
    // away what the customer had dialled in. `setQuantity` is the only writer.
    this.quantityLabel.textContent = String(this.quantity);
    const inc = el('button', 'inspection-step');
    inc.type = 'button';
    inc.dataset.action = 'quantity-more';
    inc.setAttribute('aria-label', 'More');
    inc.textContent = '+';
    stepper.append(dec, this.quantityLabel, inc);

    this.addButton = el('button', 'inspection-add');
    this.addButton.type = 'button';
    this.addButton.dataset.action = 'add';
    this.addButton.append(icon(ICONS.add, 15));
    this.updateAddLabel();

    actions.append(stepper, this.addButton);

    const back = el('button', 'inspection-back');
    back.type = 'button';
    back.dataset.action = 'back';
    back.append(icon(ICONS.back, 14));
    back.append(el('span', undefined, 'Back to the department'));

    /*
     * Offline saving, stated plainly.
     *
     * The room is a 3D download; on a phone that is the difference between a working
     * showroom and a blank stand when the signal drops. This row is the only place
     * the customer can say "keep this one", and it is deliberately the *model* that
     * is saved rather than the page: the page is one file and is already cached.
     *
     * Both states are written out in words — "Available offline" and "Save for
     * offline" — because a download icon alone does not tell anyone whether the work
     * is already done, and this is exactly the sort of claim that is easy to make and
     * hard to verify. Nothing here says a model *is* available until the worker has
     * confirmed it is in the cache.
     */
    this.offlineRow = el('div', 'inspection-offline');
    this.offlineRow.hidden = true;
    this.offlineNote = el('p', 'inspection-offline-note');
    this.offlineNote.setAttribute('role', 'status');
    this.offlineNote.setAttribute('aria-live', 'polite');
    this.offlineButton = el('button', 'inspection-offline-button');
    this.offlineButton.type = 'button';
    this.offlineButton.dataset.action = 'save-model';
    this.offlineRow.append(this.offlineNote, this.offlineButton);

    dock.append(this.confirm, actions, back, this.offlineRow);

    this.root.append(dock);

    if (state.addedQuantity > 0) this.showHeldQuantity(state.addedQuantity);

    this.renderOffline(state);

    // Flag the body as scrollable once it has been laid out, so the fade only
    // appears when there is something below the fold.
    requestAnimationFrame(() => {
      if (this.body) this.body.classList.toggle('is-scrollable', this.body.scrollHeight > this.body.clientHeight + 2);
    });
  }

  /** "2 in your selection", stated quietly above the Add button. */
  private showHeldQuantity(total: number): void {
    if (!this.confirm) return;
    this.confirm.hidden = total <= 0;
    this.confirm.classList.remove('is-confirming');
    this.confirm.replaceChildren(
      el('span', undefined, `${total} in your selection`),
    );
  }

  /** Announce an addition without moving the customer anywhere. */
  confirmAdded(name: string, quantity: number, total: number): void {
    if (!this.confirm) return;
    this.confirm.hidden = false;
    this.confirm.classList.add('is-confirming');
    this.confirm.replaceChildren(
      icon(ICONS.check, 13),
      el('span', undefined, `Added ${quantity} \u00d7 ${name} \u2014 ${total} in your selection`),
    );
    this.confirm.classList.add('is-visible');
    window.setTimeout(() => this.confirm?.classList.remove('is-visible'), 3200);
  }

  private updateAddLabel(): void {
    if (!this.addButton) return;
    const label = this.quantity === 1 ? 'Add to selection' : `Add ${this.quantity} to selection`;
    this.addButton.replaceChildren(icon(ICONS.add, 15), el('span', undefined, label));
  }

  /**
   * Keyboard inside the panel.
   *
   * The panel lives inside the canvas host, so the canvas's own handler would
   * otherwise orbit the room while the customer is on the stepper. Page Up / Page
   * Down page the department from here too, so browsing never requires moving
   * focus; Escape closes. Both are stopped so the canvas does not also act.
   */
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      event.stopPropagation();
      this.actions[event.key === 'PageUp' ? 'previous' : 'next']();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.actions.close();
    }
  };

  private readonly onClick = (event: MouseEvent): void => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
    const action = button?.dataset.action;
    if (!action) return;
    switch (action) {
      case 'close': this.actions.close(); break;
      case 'previous': this.actions.previous(); break;
      case 'next': this.actions.next(); break;
      case 'back': this.actions.backToDepartment(); break;
      case 'rotate-left': this.actions.rotate(-0.16, 0); break;
      case 'rotate-right': this.actions.rotate(0.16, 0); break;
      case 'zoom-in': this.actions.zoom(0.08); break;
      case 'zoom-out': this.actions.zoom(-0.08); break;
      case 'reset-view': this.actions.resetView(); break;
      case 'quantity-less': this.setQuantity(this.quantity - 1); break;
      case 'quantity-more': this.setQuantity(this.quantity + 1); break;
      case 'add': this.actions.add(this.quantity); break;
      case 'save-model': this.actions.saveModel(); break;
      case 'remove-model': this.actions.removeModel(); break;
      default: break;
    }
  };

  /**
   * The offline row.
   *
   * Four honest states, no fifth:
   *
   *   · no model          — the row is hidden entirely. A product without a 3D model
   *                         has nothing to download, and offering the button would
   *                         be offering to cache a photograph the page already has.
   *   · unknown           — the worker has not answered yet; the row shows the button
   *                         and no claim either way.
   *   · not-saved         — "Save for offline", with the size, so the customer knows
   *                         what the download costs before tapping it on a metered
   *                         connection.
   *   · saved             — "Available offline", with a way to remove it.
   *
   * A save in flight says so on the button itself, and a refused save says why in
   * words — a full device is a real outcome, not an edge case.
   */
  private renderOffline(state: PanelState): void {
    const row = this.offlineRow;
    const button = this.offlineButton;
    const note = this.offlineNote;
    if (!row || !button || !note) return;

    if (!state.model) {
      row.hidden = true;
      return;
    }
    row.hidden = false;

    /*
     * "0.0 MB" is worse than saying nothing: a customer reads it as a broken label,
     * not as a small file. Below a megabyte the size is given in kilobytes, and a
     * real model is always megabytes, so this only ever rescues the tiny fixtures.
     */
    const size = state.model.byteSize >= 1024 * 1024
      ? `${(state.model.byteSize / 1024 / 1024).toFixed(1)} MB`
      : state.model.byteSize >= 1024
        ? `${Math.round(state.model.byteSize / 1024)} KB`
        : state.model.byteSize > 0
          ? `${state.model.byteSize} bytes`
          : null;
    const saved = state.modelSaved === 'saved';

    if (state.modelError) {
      note.textContent = state.modelError;
      note.classList.add('is-error');
    } else if (state.modelSaving) {
      note.textContent = 'Saving this model for offline use…';
      note.classList.remove('is-error');
    } else if (saved) {
      note.textContent = size ? `Available offline · ${size}` : 'Available offline';
      note.classList.remove('is-error');
    } else {
      note.textContent = size ? `3D model · ${size}` : '3D model';
      note.classList.remove('is-error');
    }

    button.disabled = Boolean(state.modelSaving);
    button.dataset.action = saved ? 'remove-model' : 'save-model';
    button.textContent = state.modelSaving
      ? 'Saving…'
      : saved
        ? 'Remove download'
        : 'Save for offline';
    button.setAttribute('aria-label', saved
      ? 'Remove this model from this device'
      : 'Save this model on this device so the showroom works without a connection');
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }
}
