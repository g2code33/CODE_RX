/**
 * Can this device run the showroom, and should it?
 *
 * "No" is not an error. It is the answer that keeps the catalogue working, so
 * every path here returns a *reason* the caller can show in one sentence rather
 * than a bare boolean the UI has to invent an explanation for.
 *
 * The order matters. Data cost is checked before capability because a capable
 * device on a metered 2G connection is worse served by a room than by a list,
 * and the user has already told the browser which they prefer.
 */

export type ShowroomRefusal =
  | 'reduced-data'
  | 'slow-network'
  | 'no-webgl'
  | 'lost-context'
  | 'engine-failed'
  | 'approved';

export interface CapabilityVerdict {
  ok: boolean;
  reason: ShowroomRefusal;
  /** One sentence for the customer. Written here so it cannot drift from the cause. */
  message: string;
}

const refuse = (reason: ShowroomRefusal, message: string): CapabilityVerdict => ({ ok: false, reason, message });
const allow = (): CapabilityVerdict => ({ ok: true, reason: 'approved', message: '' });

/** `navigator.connection` is not in every browser and is not in the TS DOM lib. */
interface NetworkHints {
  saveData?: boolean;
  effectiveType?: string;
}

const networkHints = (): NetworkHints => {
  const nav = navigator as Navigator & { connection?: NetworkHints };
  return nav.connection ?? {};
};

/**
 * Probe for WebGL without leaving a canvas or a lost context behind.
 *
 * A context created here and simply dropped is a context the browser counts
 * against its per-page limit, so it is explicitly lost. Browsers cap live
 * contexts (~8–16); leaking one on every capability check would eventually make
 * the *real* renderer fail to initialise, on the devices least able to spare it.
 */
export const probeWebGL = (): boolean => {
  if (typeof document === 'undefined') return false;
  let canvas: HTMLCanvasElement | null = null;
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    canvas = document.createElement('canvas');
    gl = (canvas.getContext('webgl2') as WebGL2RenderingContext | null)
      ?? (canvas.getContext('webgl') as WebGLRenderingContext | null);
    return Boolean(gl);
  } catch {
    // Some locked-down browsers throw from getContext rather than returning null.
    return false;
  } finally {
    try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* best effort */ }
    canvas = null;
  }
};

/**
 * The gate. Called on entering the showroom, before the engine is requested, so
 * a refusal costs zero bytes of engine download.
 */
export const assessCapability = (): CapabilityVerdict => {
  const hints = networkHints();
  if (hints.saveData) {
    return refuse('reduced-data', 'Data Saver is on, so the 3D showroom is paused. The catalogue below has the same products.');
  }
  if (hints.effectiveType === 'slow-2g' || hints.effectiveType === '2g') {
    return refuse('slow-network', 'This connection is too slow for the 3D showroom. The catalogue below has the same products.');
  }
  if (!probeWebGL()) {
    return refuse('no-webgl', 'This browser cannot display 3D graphics. The catalogue below has the same products.');
  }
  return allow();
};

/** The sentence for a failure that happened *after* the gate said yes. */
export const failureMessage = (reason: ShowroomRefusal): string => {
  switch (reason) {
    case 'lost-context':
      return 'The 3D view stopped responding and has been closed. Your selection is unchanged.';
    case 'engine-failed':
      return 'The 3D showroom could not download. The catalogue below has the same products.';
    default:
      return 'The 3D showroom is not available on this device. The catalogue below has the same products.';
  }
};
