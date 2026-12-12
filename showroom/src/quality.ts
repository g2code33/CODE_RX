/**
 * Adaptive quality: measure the device, then spend what it can afford.
 *
 * A fixed guess ("phones get 1.5x") is wrong on both ends — it punishes a fast
 * phone and flatters a slow desktop. So the showroom starts at a deliberately
 * modest setting, watches its own frame time, and steps down when it cannot hold
 * the target. It steps *down* only: oscillating between quality levels is more
 * distracting than a slightly soft image, so recovery is not attempted within a
 * session.
 *
 * The ladder is ordered by cost per pixel, because fill rate is what actually
 * limits this scene: an untextured white room with one shadow map is almost
 * entirely fragment work.
 */

export interface QualityLevel {
  name: 'high' | 'balanced' | 'low' | 'minimal';
  /** Cap applied on top of `window.devicePixelRatio`. */
  pixelRatioCap: number;
  antialias: boolean;
  shadowMapSize: number;
  shadows: boolean;
}

/**
 * The ladder. `high` is not the default: a first frame at 2x with soft shadows
 * is what makes a device drop to 12 fps before it has a chance to step down.
 */
export const LADDER: QualityLevel[] = [
  { name: 'high', pixelRatioCap: 2, antialias: true, shadowMapSize: 2048, shadows: true },
  { name: 'balanced', pixelRatioCap: 1.5, antialias: true, shadowMapSize: 1024, shadows: true },
  { name: 'low', pixelRatioCap: 1.25, antialias: false, shadowMapSize: 512, shadows: true },
  { name: 'minimal', pixelRatioCap: 1, antialias: false, shadowMapSize: 0, shadows: false },
];

/** Start here. Fast devices climb the visual quality back through the retry. */
export const START_INDEX = 1;

export interface QualityControllerOptions {
  /** Called when the level changes, so the renderer can be reconfigured. */
  onChange: (level: QualityLevel, index: number) => void;
  /** Frames below which the level steps down. */
  targetFps?: number;
  /** How long to ignore frame data while shaders compile and textures upload. */
  warmupMs?: number;
}

/**
 * Watches frame time and steps the ladder down.
 *
 * `report` is fed one frame's duration every frame. It ignores the warmup
 * window, then needs a sustained shortfall — not one slow frame — before acting.
 * A single slow frame is a garbage collection or a tab regaining focus; a
 * sustained one is the device telling the truth.
 */
export class QualityController {
  private index: number;

  private elapsed = 0;

  private slowMs = 0;

  private settled = false;

  private readonly targetFps: number;

  private readonly warmupMs: number;

  private readonly onChange: (level: QualityLevel, index: number) => void;

  constructor(options: QualityControllerOptions, startIndex = START_INDEX) {
    this.index = Math.min(Math.max(startIndex, 0), LADDER.length - 1);
    this.targetFps = options.targetFps ?? 40;
    this.warmupMs = options.warmupMs ?? 1200;
    this.onChange = options.onChange;
  }

  get level(): QualityLevel {
    return LADDER[this.index];
  }

  /** True once the level has stopped changing (or hit the floor). */
  get isSettled(): boolean {
    return this.settled || this.index === LADDER.length - 1;
  }

  report(frameMs: number): void {
    this.elapsed += frameMs;
    if (this.elapsed < this.warmupMs) return;

    const budget = 1000 / this.targetFps;
    // 15% of headroom before acting, so a device hovering exactly at target does
    // not get punished for it.
    if (frameMs > budget * 1.15) {
      this.slowMs += frameMs;
    } else {
      // Decay rather than reset: an occasional spike should not erase a long
      // record of struggling.
      this.slowMs = Math.max(0, this.slowMs - frameMs * 0.5);
    }

    // 700 ms of sustained shortfall is long enough to be real and short enough
    // that the customer has not already given up.
    if (this.slowMs > 700) {
      if (this.index < LADDER.length - 1) {
        this.index += 1;
        this.slowMs = 0;
        this.onChange(this.level, this.index);
      } else {
        this.settled = true;
      }
    }
  }
}
