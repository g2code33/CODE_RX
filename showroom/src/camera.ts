/**
 * The camera: a fixed position with a controlled orbit, and transitions between
 * room and inspection that are always reversible.
 *
 * "Controlled limits" is the whole point. A free orbit lets a customer put the
 * camera through the back wall or under the floor, and then the room looks
 * broken rather than the control being wrong. So azimuth and elevation are
 * clamped, and the transitions are lerps between two known-good poses.
 *
 * Reduced motion does not remove the inspection view — it removes the *travel*
 * to it. The state change is the feature; the animation is decoration.
 */

import * as THREE from 'three';

export interface Pose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

/**
 * Where the camera stands when nobody has done anything.
 *
 * The first pass put the eye at 1.6 m looking at the counter from 4.3 m, which
 * left the top half of the frame empty wall and the wall display cropped. Eye
 * height of 1.45 m at 3.4 m, aimed slightly below the products, is the
 * composition a person actually sees walking up to a display counter.
 */
export const ROOM_POSE: Pose = {
  position: new THREE.Vector3(0.35, 1.42, 2.15),
  target: new THREE.Vector3(-0.15, 1.14, -1.5),
};

/** The natural viewing position, slightly off-centre so the room has depth. */
export const DEFAULT_LIMITS = {
  /** Horizontal swing, radians, either side of the room pose. */
  azimuth: 0.62,
  /** Vertical swing. Down is limited harder than up: the floor has no interest. */
  polar: { min: -0.18, max: 0.42 },
  /** How far the camera may travel forward/back, metres. */
  dolly: { min: -0.55, max: 0.65 },
} as const;

export type Easing = (t: number) => number;

const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;

  private readonly base = new THREE.Spherical();

  private readonly origin = new THREE.Vector3();

  private azimuth = 0;

  private polar = 0;

  private dolly = 0;

  // Transition state.
  private from: Pose | null = null;

  private to: Pose | null = null;

  private elapsed = 0;

  private duration = 0;

  private readonly scratch = new THREE.Vector3();

  constructor(aspect: number, private readonly reducedMotion: boolean) {
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 60);
    this.camera.position.copy(ROOM_POSE.position);
    this.camera.lookAt(ROOM_POSE.target);
    this.computeBase();
  }

  /** The orbit is expressed relative to the room pose, not the inspection pose. */
  private computeBase(): void {
    this.scratch.copy(ROOM_POSE.position).sub(ROOM_POSE.target);
    this.base.setFromVector3(this.scratch);
    this.origin.copy(ROOM_POSE.target);
  }

  /** True while a scripted transition is still playing. */
  get moving(): boolean {
    return this.to !== null;
  }

  /**
   * Move the camera along the room's orbit. Input is normalised (-1…1) so the
   * same control works for a drag, a wheel, a two-finger pinch or a key.
   */
  orbit(azimuthDelta: number, polarDelta: number): void {
    // A scripted transition owns the camera while it runs; letting a drag fight
    // it produces a camera that neither the user nor the code is driving.
    if (this.to) return;
    this.azimuth = THREE.MathUtils.clamp(
      this.azimuth + azimuthDelta, -DEFAULT_LIMITS.azimuth, DEFAULT_LIMITS.azimuth,
    );
    this.polar = THREE.MathUtils.clamp(
      this.polar + polarDelta, DEFAULT_LIMITS.polar.min, DEFAULT_LIMITS.polar.max,
    );
    this.applyOrbit();
  }

  dollyBy(delta: number): void {
    if (this.to) return;
    this.dolly = THREE.MathUtils.clamp(
      this.dolly + delta, DEFAULT_LIMITS.dolly.min, DEFAULT_LIMITS.dolly.max,
    );
    this.applyOrbit();
  }

  private applyOrbit(): void {
    const spherical = new THREE.Spherical(
      // Narrow frames stand further back, so the whole counter survives.
      (this.base.radius - this.dolly) * this.narrowFactor,
      this.base.phi + this.polar,
      this.base.theta + this.azimuth,
    );
    this.camera.position.setFromSpherical(spherical).add(this.origin);
    this.camera.lookAt(this.origin);
  }

  /**
   * Start a transition. `durationMs` of 0 is taken at reduced motion — and is
   * also what a reduced-motion user gets for a shorter requested duration.
   */
  transitionTo(pose: Pose, durationMs: number): void {
    const ms = this.reducedMotion ? 0 : durationMs;
    if (ms <= 0) {
      this.applyPose(pose);
      this.to = null;
      this.azimuth = 0;
      this.polar = 0;
      this.dolly = 0;
      return;
    }
    this.from = {
      position: this.camera.position.clone(),
      target: this.origin.clone(),
    };
    this.to = { position: pose.position.clone(), target: pose.target.clone() };
    this.elapsed = 0;
    this.duration = ms;
  }

  /** Back to the room, resetting the orbit so the return pose is the known one. */
  returnToRoom(durationMs = 900): void {
    this.azimuth = 0;
    this.polar = 0;
    this.dolly = 0;
    this.transitionTo(ROOM_POSE, durationMs);
  }

  private applyPose(pose: Pose): void {
    this.camera.position.copy(pose.position);
    this.origin.copy(pose.target);
    this.camera.lookAt(pose.target);
  }

  /**
   * The inspection pose for an object: a fixed offset in front of it, elevated,
   * with the orbit reset so returning to the room needs no inverse maths.
   */
  static inspectPose(
    anchor: THREE.Vector3, distance: number, elevation: number, targetOffset: THREE.Vector3,
  ): Pose {
    const target = anchor.clone().add(targetOffset);
    // Come in from the room side (+Z) so the wall is never behind the lens.
    const position = new THREE.Vector3(
      target.x,
      target.y + Math.sin(elevation) * distance,
      target.z + Math.cos(elevation) * distance,
    );
    return { position, target };
  }

  /**
   * Inspection framing for an object standing on a surface.
   *
   * The object is pushed to the upper-middle of the frame rather than centred,
   * because the bottom third of a showroom viewport is occupied by the product
   * chips and the department pill. Centring the object puts it *behind* that
   * chrome, which is what the first pass did.
   *
   * `pitchDeg` tilts the camera down onto the object. Two other framings were
   * tried and rejected: centring the object (it lands behind the bottom chrome),
   * and lifting the aim point with the camera still low (the object moves down
   * but the room behind collapses to a flat wall). Pitching down from above keeps
   * the counter surface in frame and gives the shot depth.
   */
  static fixtureInspectionPose(
    anchor: THREE.Vector3,
    distance: number,
    targetOffset: THREE.Vector3,
    /** Degrees the camera is tilted *down* from its aim point. */
    pitchDeg = 9,
  ): Pose {
    const target = anchor.clone().add(targetOffset);
    const pitch = THREE.MathUtils.degToRad(pitchDeg);
    const yaw = 0;
    // The camera sits `distance` away along a ray that is pitched down by
    // `pitch`, so the object rises within the frame by exactly the amount the
    // bottom chrome needs — and the view angle onto the top face is the one that
    // makes a till read as a solid object.
    //
    const position = new THREE.Vector3(
      target.x - Math.sin(yaw) * Math.cos(pitch) * distance,
      // Never below the counter surface: an inspection from underneath is a bug
      // the customer cannot distinguish from a broken model.
      Math.max(target.y + Math.sin(pitch) * distance, 1.12),
      target.z + Math.cos(yaw) * Math.cos(pitch) * distance,
    );
    return { position, target };
  }

  /** Advance any running transition. Safe to call every frame. */
  update(deltaMs: number): void {
    if (this.to && this.from) {
      this.elapsed += deltaMs;
      const raw = Math.min(this.elapsed / this.duration, 1);
      const t = easeInOut(raw);
      this.camera.position.lerpVectors(this.from.position, this.to.position, t);
      this.scratch.lerpVectors(this.from.target, this.to.target, t);
      this.camera.lookAt(this.scratch);
      if (raw >= 1) {
        this.origin.copy(this.to.target);
        this.to = null;
        this.from = null;
        this.azimuth = 0;
        this.polar = 0;
        this.dolly = 0;
      }
    }
  }

  /**
   * Keep the composition across aspect ratios.
   *
   * A vertical FOV is only correct for landscape. On a portrait phone the
   * horizontal FOV collapses — the counter overflows both edges and the products
   * are cut off — so the field of view has to be derived from the *narrower*
   * axis. This is the standard "horizontal FOV lock": keep the horizontal angle
   * constant, and widen the vertical when the frame is taller than it is wide.
   */
  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    const baseVertical = 42;
    const referenceAspect = 16 / 9;
    if (aspect >= referenceAspect) {
      this.camera.fov = baseVertical;
    } else {
      // Convert the reference horizontal angle into the vertical angle this
      // frame actually needs, so the same width of room is visible.
      const referenceHorizontal = 2 * Math.atan(
        Math.tan(THREE.MathUtils.degToRad(baseVertical) / 2) * referenceAspect,
      );
      const needed = 2 * Math.atan(Math.tan(referenceHorizontal / 2) / aspect);
      // Capped: an uncapped widening on a very tall frame would show the ceiling
      // and floor to the point of distortion.
      this.camera.fov = Math.min(THREE.MathUtils.radToDeg(needed), 74);
    }
    // Pull back on narrow frames as well: widening the lens alone leaves the
    // counter filling the lower half, because the camera is still close.
    this.narrowFactor = aspect < 1 ? THREE.MathUtils.clamp(1 + (1 - aspect) * 0.55, 1, 1.5) : 1;
    this.applyOrbit();
    this.camera.updateProjectionMatrix();
  }

  /** >1 on portrait frames, applied as extra distance in `applyOrbit`. */
  private narrowFactor = 1;
}
