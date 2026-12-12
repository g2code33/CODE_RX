/**
 * Load the showroom's stylesheet from inside the chunk.
 *
 * Why this exists
 * ---------------
 * Vite emits the CSS as a `<link>` in the HTML of *its own* entry point. When the
 * showroom is loaded as a chunk on the Society site there is no such HTML — the
 * chunk is imported by the main bundle — so the stylesheet was never requested.
 * The room rendered, but its chrome was unstyled: the product chips had no
 * appearance and the host page's own text showed through the overlay.
 *
 * So the chunk injects its own `<link>` on boot. It is idempotent, it is removed
 * again on dispose (a disposed showroom should not leave a stylesheet applying to
 * a page it has left), and it tolerates the stylesheet already being present from
 * the standalone build.
 *
 * The imported URL is resolved by the *showroom's* Vite build, so the filename
 * stays in step with whatever it emits.
 */
import cssUrl from './showroom.css?url';

const LINK_ID = 'showroom-styles';

export interface StyleHandle {
  /** True when this module actually added the link, rather than finding one. */
  added: boolean;
  /**
   * Removes the link again, but only if nobody else is using the stylesheet.
   * Returns true when it was removed.
   */
  release: () => boolean;
}

export const ensureStyles = (): StyleHandle => {
  if (typeof document === 'undefined') return { added: false, release: () => false };

  const existing = document.getElementById(LINK_ID) as HTMLLinkElement | null;
  if (existing) {
    const users = Number(existing.dataset.users ?? '1') + 1;
    existing.dataset.users = String(users);
    return {
      added: false,
      release: () => {
        const count = Number(existing.dataset.users ?? '1') - 1;
        if (count > 0) {
          existing.dataset.users = String(count);
          return false;
        }
        existing.remove();
        return true;
      },
    };
  }

  const link = document.createElement('link');
  link.id = LINK_ID;
  link.rel = 'stylesheet';
  link.href = cssUrl;
  // Not `blocking=render`: the room's first frame must not wait on the chrome's
  // stylesheet, and an unscoped flash is not a reason to delay the canvas.
  link.dataset.users = '1';
  document.head.appendChild(link);

  return {
    added: true,
    release: () => {
      const current = document.getElementById(LINK_ID) as HTMLLinkElement | null;
      if (!current) return false;
      const count = Number(current.dataset.users ?? '1') - 1;
      if (count > 0) {
        current.dataset.users = String(count);
        return false;
      }
      current.remove();
      return true;
    },
  };
};
