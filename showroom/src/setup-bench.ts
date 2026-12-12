/**
 * The setup bench.
 *
 * A connected configuration area beside the room: the customer assembles a working
 * business setup out of the catalogue, sees what is verified about the parts they
 * have chosen, and adds the whole thing to their selection in one action.
 *
 * Three rules shape every line of this file.
 *
 *  1. **It is not a cart.** `bench` lines carry the *same* public ids as the site's
 *     selection and are pushed through the same `addLine` / `setQuantity` /
 *     `removeLine`. What appears here is a filtered, grouped view of that one
 *     object. There is no storage key, no second state, nothing to reconcile.
 *  2. **Compatibility is quoted, never inferred.** If the server has a rule, its
 *     own label and caveat are shown. If it has no rule, the pairing is reported as
 *     not yet confirmed — not as incompatible, and never as compatible.
 *  3. **Prices are confirmed or absent.** A record without a price shows "Price on
 *     request". Nothing is estimated, summed and presented as a total that could be
 *     mistaken for a quote.
 */
import type { BenchProduct, PairingNote } from './setup-data';
import { BENCH_GROUPS, isBenchable } from './setup-data';

export interface BenchLine {
  publicId: string;
  name: string;
  categoryId: string;
  quantity: number;
  price: { formatted: string } | null;
}

export interface BenchState {
  /** Lines from the selection that belong on a bench, in selection order. */
  lines: BenchLine[];
  /** Everything in the selection that is not bench equipment (software, services). */
  otherCount: number;
  notes: PairingNote[];
  /** `null` while unknown: we have not asked yet, or the request failed. */
  notesState: 'idle' | 'loading' | 'ready' | 'failed';
  /** Catalogue records that can still be added, grouped by department. */
  available: BenchProduct[];
  loading: boolean;
  /** True when the catalogue could not be reached at all. */
  offline: boolean;
}

export interface BenchActions {
  add: (publicId: string) => void;
  remove: (publicId: string) => void;
  setQuantity: (publicId: string, quantity: number) => void;
  inspect: (publicId: string) => void;
  /** Add every non-equipment line (software, services) the setup still needs. */
  addSetupToSelection: () => void;
  close: () => void;
  openSelection: () => void;
}

const ICONS = {
  close: '<path d="M5 5l8 8M13 5l-8 8"/>',
  minus: '<path d="M4 9h10"/>',
  plus: '<path d="M9 4v10M4 9h10"/>',
  check: '<path d="M3.5 9.5l3.5 3.5 7.5-8"/>',
  warn: '<path d="M9 4.5v5M9 12.6v.4"/><circle cx="9" cy="9" r="7"/>',
  eye: '<circle cx="9" cy="9" r="2.2"/><path d="M1.8 9s2.6-4.4 7.2-4.4S16.2 9 16.2 9s-2.6 4.4-7.2 4.4S1.8 9 1.8 9z"/>',
  bench: '<path d="M2.5 7.5h13M4 7.5V13M14 7.5V13M2.5 4.5h13v3h-13z"/>',
  arrow: '<path d="M6 4.5L10.5 9 6 13.5"/>',
} as const;

const svg = (path: string, size = 16): SVGSVGElement => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 18 18');
  node.setAttribute('width', String(size));
  node.setAttribute('height', String(size));
  node.setAttribute('fill', 'none');
  node.setAttribute('stroke', 'currentColor');
  node.setAttribute('stroke-width', '1.6');
  node.setAttribute('stroke-linecap', 'round');
  node.setAttribute('stroke-linejoin', 'round');
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = path;
  return node;
};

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

export class SetupBench {
  private readonly root: HTMLElement;
  private readonly body: HTMLElement;
  private readonly frame: HTMLElement;

  private open = false;

  constructor(
    host: HTMLElement,
    private readonly actions: BenchActions,
  ) {
    this.frame = el('section', 'setup-bench');
    this.frame.id = 'showroom-setup';
    this.frame.hidden = true;
    this.frame.setAttribute('role', 'dialog');
    // Not modal. The room stays usable: the whole point of a bench beside a showroom
    // is that the customer keeps looking at the room while they assemble.
    this.frame.setAttribute('aria-modal', 'false');
    this.frame.setAttribute('aria-labelledby', 'setup-bench-title');
    this.frame.tabIndex = -1;

    const header = el('header', 'setup-bench-head');
    const heading = el('div', 'setup-bench-heading');
    const eyebrow = el('p', 'setup-bench-eyebrow', 'Setup bench');
    const title = el('h2', 'setup-bench-title', 'Build a setup');
    title.id = 'setup-bench-title';
    heading.append(eyebrow, title);

    const close = el('button', 'setup-bench-icon');
    close.type = 'button';
    close.dataset.action = 'close';
    close.setAttribute('aria-label', 'Close the setup bench');
    close.append(svg(ICONS.close));
    header.append(heading, close);

    this.body = el('div', 'setup-bench-body');

    // The primary action is the panel, because the lines are already in the
    // selection. The repeat lives under it, in a quiet button that says what it does.
    const footer = el('footer', 'setup-bench-foot');
    const review = el('button', 'setup-bench-primary');
    review.type = 'button';
    review.dataset.action = 'review-setup';
    review.append(svg(ICONS.check, 15), el('span', undefined, 'Review your setup'));
    const again = el('button', 'setup-bench-secondary');
    again.type = 'button';
    again.dataset.action = 'add-again';
    again.hidden = true;
    footer.append(review, again);

    this.frame.append(header, this.body, footer);
    this.root = this.frame;

    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('keydown', this.onKeyDown);
    host.appendChild(this.root);
  }

  get isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    this.frame.hidden = !open;
    this.frame.classList.toggle('is-open', open);
    if (open) this.frame.focus({ preventScroll: true });
  }

  focusIfOutside(): void {
    const active = document.activeElement;
    if (active && this.root.contains(active)) return;
    this.frame.focus({ preventScroll: true });
  }

  contains(node: Element | null): boolean {
    return Boolean(node && this.root.contains(node));
  }

  /** Width the bench occupies, so the room can compose around it. */
  bounds(): { width: number; height: number; left: number } {
    if (this.frame.hidden) return { width: 0, height: 0, left: 0 };
    const rect = this.frame.getBoundingClientRect();
    return { width: rect.width, height: rect.height, left: rect.left };
  }

  render(state: BenchState): void {
    this.body.replaceChildren();

    if (state.loading) {
      this.body.append(el('p', 'setup-bench-note', 'Reading the catalogue…'));
      this.syncFoot(state);
      return;
    }

    if (state.offline) {
      this.body.append(el(
        'p',
        'setup-bench-note',
        'The catalogue could not be reached, so the bench cannot offer equipment. Anything already in your selection is unaffected.',
      ));
      this.syncFoot(state);
      return;
    }

    this.body.append(this.renderAssembled(state));
    const compatibility = this.renderCompatibility(state);
    if (compatibility) this.body.append(compatibility);
    this.body.append(this.renderAvailable(state));
    this.syncFoot(state);
  }

  /* --------------------------------------------------------- assembled */

  private renderAssembled(state: BenchState): HTMLElement {
    const section = el('section', 'setup-bench-section');

    const head = el('div', 'setup-bench-section-head');
    const title = el('h3', 'setup-bench-section-title', 'Your setup');
    const units = state.lines.reduce((n, l) => n + l.quantity, 0);
    const count = el('span', 'setup-bench-count',
      units === 0 ? 'Empty' : `${units} ${units === 1 ? 'item' : 'items'}`);
    head.append(title, count);
    section.append(head);

    if (state.lines.length === 0) {
      section.append(el(
        'p',
        'setup-bench-note',
        'Nothing on the bench yet. Add equipment below, or select a product in the room and add it from the inspection panel.',
      ));
    } else {
      // Grouped by department so the customer can see the shape of the setup — two
      // printers, one till — rather than a flat list of names.
      for (const group of BENCH_GROUPS) {
        const rows = state.lines.filter((line) => line.categoryId === group.id);
        if (rows.length === 0) continue;

        const groupEl = el('div', 'setup-bench-group');
        groupEl.append(el('p', 'setup-bench-group-title', group.label));
        const list = el('ul', 'setup-bench-lines');

        rows.forEach((line) => {
          const item = el('li', 'setup-bench-line');
          item.dataset.publicId = line.publicId;

          const name = el('button', 'setup-bench-line-name', line.name);
          name.type = 'button';
          name.dataset.action = 'inspect';
          name.dataset.publicId = line.publicId;
          name.append(svg(ICONS.eye, 13));
          name.title = `Inspect ${line.name} in the room`;

          const stepper = el('div', 'setup-bench-stepper');
          stepper.setAttribute('role', 'group');
          stepper.setAttribute('aria-label', `Quantity for ${line.name}`);
          const less = el('button', 'setup-bench-step');
          less.type = 'button';
          less.dataset.action = 'less';
          less.dataset.publicId = line.publicId;
          less.setAttribute('aria-label', `One fewer ${line.name}`);
          less.append(svg(ICONS.minus, 13));
          const value = el('span', 'setup-bench-qty', String(line.quantity));
          value.setAttribute('aria-live', 'polite');
          const more = el('button', 'setup-bench-step');
          more.type = 'button';
          more.dataset.action = 'more';
          more.dataset.publicId = line.publicId;
          more.setAttribute('aria-label', `One more ${line.name}`);
          more.append(svg(ICONS.plus, 13));
          stepper.append(less, value, more);

          const remove = el('button', 'setup-bench-remove');
          remove.type = 'button';
          remove.dataset.action = 'remove';
          remove.dataset.publicId = line.publicId;
          remove.setAttribute('aria-label', `Remove ${line.name} from the setup`);
          remove.textContent = 'Remove';

          const price = el('span', 'setup-bench-price',
            line.price ? line.price.formatted : 'Price on request');
          if (!line.price) price.dataset.request = 'true';

          item.append(name, stepper, price, remove);
          list.append(item);
        });

        groupEl.append(list);
        section.append(groupEl);
      }

      // Software, packages and services are in the same selection but are not
      // equipment. Saying so is better than hiding them: a customer who added a
      // licence from the catalogue should be able to see it is still there.
      if (state.otherCount > 0) {
        section.append(el(
          'p',
          'setup-bench-note setup-bench-note--quiet',
          `${state.otherCount} other ${state.otherCount === 1 ? 'item is' : 'items are'} in your selection (software, packages or services). They are not equipment, so they are not on the bench.`,
        ));
      }
    }

    return section;
  }

  /* ------------------------------------------------------ compatibility */

  private renderCompatibility(state: BenchState): HTMLElement {
    const section = el('section', 'setup-bench-section setup-bench-compat');
    const head = el('div', 'setup-bench-section-head');
    head.append(el('h3', 'setup-bench-section-title', 'Does it work together?'));
    section.append(head);

    if (state.lines.length < 2) {
      section.append(el(
        'p',
        'setup-bench-note setup-bench-note--quiet',
        'Add a second piece of equipment and we will check the pairing against our supplier records.',
      ));
      return section;
    }

    if (state.notesState === 'loading' || state.notesState === 'idle') {
      section.append(el('p', 'setup-bench-note setup-bench-note--quiet', 'Checking pairings…'));
      return section;
    }

    if (state.notesState === 'failed') {
      section.append(el(
        'p',
        'setup-bench-note',
        'We could not check compatibility just now. Nothing here is confirmed or refused — ask us and we will verify before quoting.',
      ));
      return section;
    }

    const verified = state.notes.filter((note) => note.state !== 'needs_verification');
    const unknown = state.notes.filter((note) => note.state === 'needs_verification');
    const nameOf = (id: string) => state.lines.find((line) => line.publicId === id)?.name
      ?? state.available.find((product) => product.publicId === id)?.name
      ?? 'This item';

    if (verified.length > 0) {
      const list = el('ul', 'setup-bench-compat-list');
      verified.forEach((note) => {
        const item = el('li', 'setup-bench-compat-item');
        item.dataset.state = note.state;
        const badge = el('span', 'setup-bench-badge', note.label);
        badge.dataset.state = note.state;
        item.append(
          el('span', 'setup-bench-compat-pair', `${nameOf(note.a)} + ${nameOf(note.b)}`),
          badge,
        );
        if (note.detail) item.append(el('p', 'setup-bench-compat-detail', note.detail));
        list.append(item);
      });
      section.append(list);
    }

    if (unknown.length > 0) {
      const note = el('div', 'setup-bench-unknown');
      note.append(svg(ICONS.warn, 15));
      note.append(el(
        'p',
        'setup-bench-note',
        `${unknown.length} ${unknown.length === 1 ? 'pairing has' : 'pairings have'} not been confirmed by our supplier. `
        + 'That is not a claim that they are incompatible — we simply have no rule for '
        + `${unknown.length === 1 ? 'it' : 'them'}, so we will check before quoting.`,
      ));
      section.append(note);

      const details = el('details', 'setup-bench-disclosure');
      const summary = el('summary', undefined, 'Which pairings?');
      details.append(summary);
      const list = el('ul', 'setup-bench-compat-list');
      unknown.forEach((note2) => {
        const item = el('li', 'setup-bench-compat-item');
        item.dataset.state = 'needs_verification';
        item.append(el('span', 'setup-bench-compat-pair', `${nameOf(note2.a)} + ${nameOf(note2.b)}`));
        if (note2.detail) item.append(el('p', 'setup-bench-compat-detail', note2.detail));
        list.append(item);
      });
      details.append(list);
      section.append(details);
    }

    if (verified.length === 0 && unknown.length > 0) {
      // Worth stating plainly: nothing on this bench is a verified combination yet.
      section.append(el(
        'p',
        'setup-bench-note setup-bench-note--quiet',
        'No pairing on this bench is confirmed yet. Add it to your selection anyway — the team verifies the whole setup before quoting.',
      ));
    }

    return section;
  }

  /* --------------------------------------------------------- available */

  private renderAvailable(state: BenchState): HTMLElement {
    const section = el('section', 'setup-bench-section');

    const head = el('div', 'setup-bench-section-head');
    head.append(el('h3', 'setup-bench-section-title', 'Add equipment'));
    section.append(head);

    const benchable = state.available.filter(isBenchable);
    if (benchable.length === 0) {
      section.append(el('p', 'setup-bench-note', 'No equipment is available in the catalogue right now.'));
      return section;
    }

    const onBench = new Set(state.lines.map((line) => line.publicId));

    for (const group of BENCH_GROUPS) {
      const rows = benchable.filter((product) => product.categoryId === group.id);
      if (rows.length === 0) continue;

      const groupEl = el('div', 'setup-bench-group');
      groupEl.append(el('p', 'setup-bench-group-title', group.label));

      const list = el('ul', 'setup-bench-available');
      rows.forEach((product) => {
        const item = el('li', 'setup-bench-available-item');
        const add = el('button', 'setup-bench-add');
        add.type = 'button';
        add.dataset.action = 'add';
        add.dataset.publicId = product.publicId;
        add.disabled = onBench.has(product.publicId);
        add.append(svg(onBench.has(product.publicId) ? ICONS.check : ICONS.plus, 14));
        add.append(el('span', undefined, onBench.has(product.publicId) ? product.name : product.name));
        if (onBench.has(product.publicId)) add.setAttribute('aria-label', `${product.name} is already on the bench`);
        item.append(add);

        const price = el('span', 'setup-bench-available-price');
        if (product.price) {
          price.textContent = product.price.formatted
            ?? `${product.price.currency} ${(product.price.minor / 100).toFixed(2)}`;
        } else {
          price.textContent = 'Price on request';
          price.dataset.request = 'true';
        }
        item.append(price);
        list.append(item);
      });

      groupEl.append(list);
      section.append(groupEl);
    }

    return section;
  }

  /**
   * The foot.
   *
   * Adding a line to the bench already adds it to the selection — that is what
   * makes the bench and the site's panel show the same thing — so the foot must not
   * be a second "add". Pressing "add the setup" after assembling it doubled every
   * quantity, which is the one bug an integration like this cannot afford: it turns
   * a considered setup into a wrong quotation.
   *
   * So the primary action is the honest next step: the lines are in the selection,
   * here is the panel that shows what you have and starts the quotation. The repeat
   * is offered separately, in words that say exactly what it does.
   */
  private syncFoot(state: BenchState): void {
    const review = this.frame.querySelector<HTMLButtonElement>('[data-action="review-setup"]');
    if (review) {
      const units = state.lines.reduce((n, line) => n + line.quantity, 0);
      review.replaceChildren(
        el('span', undefined, units > 0 ? 'Review your setup' : 'Review your selection'),
      );
      review.disabled = false;
    }

    const again = this.frame.querySelector<HTMLButtonElement>('[data-action="add-again"]');
    if (!again) return;
    const units = state.lines.reduce((n, line) => n + line.quantity, 0);
    // Only offered when there is a setup to repeat. "Add everything again" with
    // nothing assembled would be a button that does nothing.
    again.hidden = units === 0;
    again.textContent = `Add everything again (+${units})`;
    again.setAttribute(
      'aria-label',
      `Add the ${units} ${units === 1 ? 'unit' : 'units'} on the bench to your selection again, doubling their quantity`,
    );
  }

  /* ---------------------------------------------------------- events */

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.actions.close();
  };

  private readonly onClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest<HTMLElement>('[data-action]');
    if (!button) return;

    const publicId = button.dataset.publicId ?? '';
    switch (button.dataset.action) {
      case 'close': this.actions.close(); break;
      case 'add': this.actions.add(publicId); break;
      case 'remove': this.actions.remove(publicId); break;
      case 'more': {
        const line = button.closest<HTMLElement>('.setup-bench-line');
        const current = Number(line?.querySelector('.setup-bench-qty')?.textContent ?? 1);
        this.actions.setQuantity(publicId, current + 1);
        break;
      }
      case 'less': {
        const line = button.closest<HTMLElement>('.setup-bench-line');
        const current = Number(line?.querySelector('.setup-bench-qty')?.textContent ?? 1);
        this.actions.setQuantity(publicId, current - 1);
        break;
      }
      case 'inspect': this.actions.inspect(publicId); break;
      case 'review-setup': this.actions.openSelection(); break;
      case 'add-again': this.actions.addSetupToSelection(); break;
      case 'open-selection': this.actions.openSelection(); break;
      default: break;
    }
  };

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }
}
