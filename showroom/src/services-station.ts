/**
 * The services information station.
 *
 * The showroom's other departments are equipment: a machine you can walk up to and
 * look at. Services are the opposite — you cannot photograph "Networking", and an
 * object on a plinth would imply a thing you receive rather than work that is done
 * for you. So this department gets the treatment the medium actually supports: a
 * station beside the room that presents the six published services, and hands a
 * chosen one to the same inspection panel and the same selection as everything else.
 *
 * Four rules, and the first is the one this file exists to keep.
 *
 *  1. **Nothing here is written by this file.** Every sentence — the summary, the
 *     description, what it changes, who it is for, what it includes — is read from
 *     the published catalogue record (`services`, via `InspectionSource`). There is
 *     no local copy of the text to drift, and no fallback prose for a missing
 *     service: a service the catalogue does not publish is not shown.
 *  2. **No price, no promise.** The seed publishes no price, no warranty and no lead
 *     time for any service, so the station shows none — not "from GHS …", not "same
 *     day", not "free assessment". Where the catalogue has no answer, the station
 *     says a person will price it with the quotation.
 *  3. **It is a way in, not a second catalogue.** Choosing a service opens the real
 *     inspection panel on that service (`actions.inspect`); adding opens the real
 *     selection (`actions.add`). Nothing is stored here.
 *  4. **The room stays usable.** Like the bench, the station is a non-modal panel
 *     beside the room: the 3D scene keeps rendering, the category bar stays live,
 *     and the customer keeps their place.
 */
import type { ProductRecord } from './inspection-data';

export interface ServiceSummary {
  publicId: string;
  name: string;
  summary: string;
  audience: string[];
  price: { formatted: string } | null;
}

export type ServicesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
    status: 'ready';
    services: ServiceSummary[];
    total: number;
    /** Public ids already in the customer's selection, with their quantity. */
    selected: Record<string, number>;
  }
  | { status: 'offline' };

export interface ServicesActions {
  /** Leave for the division's own contact page. Support is a real page, not a phone number in a tooltip. */
  contact: () => void;
  /** Open the real inspection panel on this service. */
  inspect: (publicId: string) => void;
  /** Add one to the real selection. */
  add: (publicId: string) => void;
  /** Add and then leave for the quotation flow, if the customer asks for that. */
  openSelection: () => void;
  close: () => void;
}

const ICONS = {
  close: '<path d="M5 5l8 8M13 5l-8 8"/>',
  check: '<path d="M3.5 9.5l3.5 3.5 7.5-8"/>',
  arrow: '<path d="M6 4.5L10.5 9 6 13.5"/>',
  plus: '<path d="M9 4v10M4 9h10"/>',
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

/** Build the station's view of a catalogue record. Absent fields stay absent. */
export const toServiceSummary = (record: ProductRecord): ServiceSummary | null => {
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const summary = typeof record.summary === 'string' ? record.summary.trim() : '';
  if (!name || !summary) return null;
  return {
    publicId: record.publicId,
    name,
    summary,
    audience: Array.isArray(record.audience)
      ? record.audience.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
      : [],
    price: record.price
      ? { formatted: String((record.price as { formatted?: unknown }).formatted ?? '') }
      : null,
  };
};

export class ServicesStation {
  private readonly root: HTMLElement;

  private readonly body: HTMLElement;

  private readonly count: HTMLElement;

  private isOpen = false;

  constructor(
    host: HTMLElement,
    private readonly actions: ServicesActions,
  ) {
    this.root = el('section', 'services-station');
    this.root.id = 'showroom-services';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    // Not modal, for the same reason as the bench: the room behind it is the point.
    this.root.setAttribute('aria-modal', 'false');
    this.root.setAttribute('aria-labelledby', 'services-station-title');
    this.root.tabIndex = -1;

    const header = el('header', 'services-station-head');
    const heading = el('div', 'services-station-heading');
    heading.append(
      el('p', 'services-station-eyebrow', 'Professional services'),
      Object.assign(el('h2', 'services-station-title', 'What we do for you'), { id: 'services-station-title' }),
    );
    this.count = el('span', 'services-station-count', '');

    const close = el('button', 'services-station-icon');
    close.type = 'button';
    close.dataset.action = 'close';
    close.setAttribute('aria-label', 'Close the services station');
    close.append(svg(ICONS.close));
    header.append(heading, this.count, close);

    this.body = el('div', 'services-station-body');

    const footer = el('footer', 'services-station-foot');
    const review = el('button', 'services-station-primary');
    review.type = 'button';
    review.dataset.action = 'review-selection';
    review.append(el('span', undefined, 'Review your selection'));
    // Support sits beside the selection action because the two questions a services
    // department gets are "what does this cost" and "who do I ask".
    const contact = el('button', 'services-station-secondary');
    contact.type = 'button';
    contact.dataset.action = 'contact';
    contact.append(el('span', undefined, 'Contact and support'));
    footer.append(review, contact);

    this.root.append(header, this.body, footer);
    this.root.addEventListener('click', this.onClick);
    host.appendChild(this.root);
  }

  get open(): boolean {
    return this.isOpen;
  }

  setOpen(open: boolean): void {
    if (this.isOpen === open) return;
    this.isOpen = open;
    this.root.hidden = !open;
    this.root.classList.toggle('is-open', open);
    if (open) this.root.focus({ preventScroll: true });
  }

  focusIfOutside(): void {
    const active = document.activeElement;
    if (active && this.root.contains(active)) return;
    this.root.focus({ preventScroll: true });
  }

  contains(node: Element | null): boolean {
    return Boolean(node && this.root.contains(node));
  }

  /** Space the station occupies, so the stage can reframe around it. */
  bounds(): { width: number; height: number } {
    if (this.root.hidden) return { width: 0, height: 0 };
    const rect = this.root.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }

  render(state: ServicesState): void {
    this.body.replaceChildren();

    if (state.status === 'idle' || state.status === 'loading') {
      this.count.textContent = '';
      this.body.append(el('p', 'services-station-note', 'Reading the published services…'));
      return;
    }

    if (state.status === 'offline') {
      this.count.textContent = '';
      // An unreachable catalogue is not an empty department. Saying "we could not
      // reach the list" and pointing at the phone is honest; showing nothing would
      // imply we published no services.
      this.body.append(
        el('p', 'services-station-note', 'The service list could not be reached just now.'),
        el('p', 'services-station-note',
          'You can still ask us about any of this work — call 053 734 5524 or use Contact and support, and a person will go through it with you.'),
      );
      return;
    }

    const chosen = Object.values(state.selected).reduce((n, q) => n + q, 0);
    this.count.textContent = state.total === state.services.length
      ? `${state.services.length} services`
      : `${state.services.length} of ${state.total} services`;

    if (state.services.length === 0) {
      this.body.append(el('p', 'services-station-note',
        'No services are published at the moment. Nothing here is hidden — the catalogue has none to show.'));
      return;
    }

    const list = el('ul', 'services-station-list');
    state.services.forEach((service) => {
      list.append(this.renderService(service, state.selected[service.publicId] ?? 0));
    });
    this.body.append(list);

    if (chosen > 0) {
      this.body.append(el('p', 'services-station-note',
        `${chosen} ${chosen === 1 ? 'service is' : 'services are'} in your selection. Services are priced by a person, with the rest of your request.`));
    }
  }

  private renderService(service: ServiceSummary, inSelection: number): HTMLElement {
    const item = el('li', 'services-station-card');
    item.dataset.publicId = service.publicId;
    if (inSelection > 0) item.dataset.selected = 'true';

    const head = el('div', 'services-station-card-head');
    const title = el('h3', 'services-station-card-title');
    // The title is the way into the full record: the panel is where the real
    // description lives, and it is the same panel every product uses.
    const open = el('button', 'services-station-open');
    open.type = 'button';
    open.dataset.action = 'inspect';
    open.dataset.publicId = service.publicId;
    open.append(el('span', undefined, service.name), svg(ICONS.arrow, 14));
    open.setAttribute('aria-label', `${service.name} — open the full description`);
    title.append(open);
    head.append(title);

    if (inSelection > 0) {
      const badge = el('span', 'services-station-badge');
      badge.append(svg(ICONS.check, 12), el('span', undefined, inSelection === 1 ? 'In selection' : `In selection × ${inSelection}`));
      head.append(badge);
    }
    item.append(head);

    item.append(el('p', 'services-station-summary', service.summary));

    if (service.audience.length > 0) {
      const who = el('p', 'services-station-who');
      // The record's own audience line, front-loaded, because "is this for me?" is
      // the question a service has to answer before anything else.
      who.textContent = `For: ${service.audience[0]}`;
      item.append(who);
    }

    const price = el('span', `services-station-price${service.price ? '' : ' is-request'}`,
      service.price ? service.price.formatted : 'Price on request');
    item.append(price);

    const add = el('button', 'services-station-add');
    add.type = 'button';
    add.dataset.action = 'add';
    add.dataset.publicId = service.publicId;
    add.append(svg(ICONS.plus, 14), el('span', undefined, inSelection > 0 ? 'Add again' : 'Add to selection'));
    add.disabled = false;
    item.append(add);

    return item;
  }

  private readonly onClick = (event: Event): void => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
    if (!target || !this.root.contains(target)) return;
    switch (target.dataset.action) {
      case 'close': this.actions.close(); break;
      case 'inspect': {
        const id = target.dataset.publicId;
        if (id) this.actions.inspect(id);
        break;
      }
      case 'add': {
        const id = target.dataset.publicId;
        if (id) this.actions.add(id);
        break;
      }
      case 'review-selection': this.actions.openSelection(); break;
      case 'contact': this.actions.contact(); break;
      default: break;
    }
  };
}
