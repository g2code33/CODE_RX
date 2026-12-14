/**
 * The preview chunk's entry point.
 *
 * This is the module the Business Centre imports at runtime, by URL, when an
 * operator previews a model. It deliberately exposes exactly one function and no
 * globals: the caller passes the element to draw into and the (already
 * authenticated) blob URL to draw, and gets back a handle it must dispose.
 *
 * Keeping the import surface this small is what makes the boundary safe — the host
 * page shares no types, no React context and no globals with this bundle, so a
 * change here cannot break the editor, and a change there cannot break the room.
 */
import { mountPreview, type PreviewHandle, type PreviewOptions } from './preview';

export type { PreviewHandle, PreviewOptions };

/**
 * Draw a GLB into an element.
 *
 * Called as `Window.__codeRxModelPreview.mount(element, url, options)`.
 */
export const mount = (
  element: HTMLElement,
  url: string,
  options?: PreviewOptions,
): PreviewHandle => mountPreview(element, url, options ?? {});

/** The version of this chunk, so the host can tell an old cached one from a new one. */
export const VERSION = 1;

// The host imports this file by URL, so its exports are read off the module
// namespace. Nothing is attached to `window` — a global would be a second API.
export default { mount, VERSION };
