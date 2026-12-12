/**
 * The camera: a viewpoint on rails, not a body with legs.
 *
 * The brief is explicit that customers must never get lost: "avoid uncontrolled
 * first-person movement". So this is a *dolly*, not a walk. The camera has a set
 * of authored viewpoints (one per department plus the overview), it travels
 * between them on a curved path, and free movement is a small clamped orbit
 * around whichever viewpoint is current.
 *
 * Why a curved path and not a straight lerp
 * -----------------------------------------
 * A straight line between two departments at opposite ends of a 22 m hall drives
 * the camera *through* the central island and through other zones. The path here
 * is a quadratic Bézier whose control point is pushed away from the island, so
 * the camera arcs around the middle of the room the way a person would walk.
 *
 * Returning always restores the exact prior view, so "where am I" and "how do I
 * get back" both have one answer.
 */

import * as THREE from 'three';
import { CAMERA_BOUNDS } from './layout';

export interface Pose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

const easeInOutCubic = (t: number): number =>
  (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);

/**
 * Orbit limits around a viewpoint.
 *
 * Tight on purpose. This is enough to look around a display case and not enough
 * to end up facing a blank wall — the difference between a showroom camera and a
 * game camera is that the showroom camera has been to the room.
 */
export const ORBIT_LIMITS = {
  azimuth: 0.42,
  polar: { min: -0.12, max: 0.3 },
  dolly: { min: -0.7, max: 0.5 },
  /**
   * Inspection rotation.
   *
   * 60° each way is enough to see the side and back of a counter device without
   * presenting a silhouette the customer cannot interpret. Pitch is tighter still:
   * looking at the underside of a till teaches nothing and puts the camera under
   * the counter.
   */
  inspectYaw: 1.05,
  inspectPitch: { min: -0.28, max: 0.34 },
  /** Fraction of the view distance. Never more than 40 % closer: that clips. */
  inspectZoom: { min: -0.4, max: 0.22 },
} as const;

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;

  /** The pose the customer is nominally standing at. */
  private anchor: Pose;

  private azimuth = 0;

  private polar = 0;

  private dolly = 0;

  private path: {
    from: Pose;
    to: Pose;
    control: THREE.Vector3;
    elapsed: number;
    duration: number;
  } | null = null;

  /** >1 on portrait frames, applied as extra distance. */
  private narrowFactor = 1;

  /**
   * Wall-clock start of the current travel.
   *
   * Transitions are timed in *milliseconds of real time*, not by summing clamped
   * frame deltas. The renderer caps its per-frame delta at 100 ms so a stalled tab
   * cannot teleport the camera, but that cap also stretched a 1.1 s transition to
   * three or four seconds on a software rasteriser — and every screenshot taken
   * after a fixed 1.5 s wait caught the camera mid-flight, half way between two
   * departments. A customer on a weak GPU would have seen the same thing: a
   * journey that ignores the time it was promised.
   */
  private travelStartedAt = 0;

  private readonly scratch = new THREE.Vector3();

  constructor(aspect: number, start: Pose, private readonly reducedMotion: boolean) {
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 90);
    this.anchor = { position: start.position.clone(), target: start.target.clone() };
    this.applyPose(this.anchor);
    this.setAspect(aspect);
  }

  get currentAnchor(): Pose {
    return { position: this.anchor.position.clone(), target: this.anchor.target.clone() };
  }

  get moving(): boolean {
    return this.path !== null;
  }

  /**
   * Travel to a viewpoint.
   *
   * `travelMs` of 0 (or reduced motion) arrives immediately. Reduced motion does
   * not remove the *destination* — it removes the journey, which is the part that
   * makes some customers unwell.
   */
  travelTo(pose: Pose, travelMs = 1100): void {
    // Any travel that is not `travelToInspection` leaves inspection mode: the
    // customer is going back to a room viewpoint, so the room's own orbit rules
    // must come back with it.
    this.clearInspection();
    const ms = this.reducedMotion ? 0 : travelMs;
    // Orbit offsets belong to the viewpoint being left.
    this.azimuth = 0;
    this.polar = 0;
    this.dolly = 0;

    if (ms <= 0) {
      this.anchor = { position: pose.position.clone(), target: pose.target.clone() };
      this.applyPose(this.anchor);
      this.path = null;
      return;
    }

    const from = {
      position: this.camera.position.clone(),
      target: this.lookTarget(this.anchor),
    };
    const to = { position: pose.position.clone(), target: pose.target.clone() };

    // Arc the path away from the room's centre so it does not cut through the
    // island or another zone.
    const midpoint = from.position.clone().add(to.position).multiplyScalar(0.5);
    const radial = new THREE.Vector3(midpoint.x, 0, midpoint.z);
    if (radial.lengthSq() < 0.01) radial.set(0, 0, 1);
    radial.normalize().multiplyScalar(2.4);
    const control = new THREE.Vector3(
      midpoint.x + radial.x,
      // Rise slightly over the middle of the room, which keeps the camera above
      // the furniture it passes.
      Math.max(midpoint.y, 1.7),
      midpoint.z + radial.z,
    );

    this.path = { from, to, control, elapsed: 0, duration: ms };
    this.travelStartedAt = performance.now();
  }

  /** Small orbit around the current viewpoint, from a normalised drag. */
  orbit(azimuthDelta: number, polarDelta: number): void {
    if (this.path) return;
    // While inspecting, a drag turns the *product*, not the room. Same gesture,
    // and the customer never has to learn a second one.
    if (this.inspectBase) {
      this.rotateInspection(azimuthDelta * 1.6, polarDelta * 0.9);
      return;
    }
    this.azimuth = THREE.MathUtils.clamp(
      this.azimuth + azimuthDelta, -ORBIT_LIMITS.azimuth, ORBIT_LIMITS.azimuth,
    );
    this.polar = THREE.MathUtils.clamp(
      this.polar + polarDelta, ORBIT_LIMITS.polar.min, ORBIT_LIMITS.polar.max,
    );
    this.applyOrbit();
  }

  dollyBy(delta: number): void {
    if (this.path) return;
    if (this.inspectBase) {
      this.zoomInspection(delta * 0.8);
      return;
    }
    this.dolly = THREE.MathUtils.clamp(
      this.dolly + delta, ORBIT_LIMITS.dolly.min, ORBIT_LIMITS.dolly.max,
    );
    this.applyOrbit();
  }

  /**
   * Frame a single product standing at `anchor`.
   *
   * The camera pitches down from above rather than looking up, because the bottom
   * third of a showroom viewport is occupied by the category bar and the product
   * chips — centring the object puts it behind the chrome.
   */
  static inspectPose(
    anchor: THREE.Vector3,
    distance: number,
    pitchDeg = 10,
    targetLift = 0,
  ): Pose {
    const target = anchor.clone().add(new THREE.Vector3(0, targetLift, 0));
    const pitch = THREE.MathUtils.degToRad(pitchDeg);
    return {
      target,
      position: new THREE.Vector3(
        target.x,
        Math.max(target.y + Math.sin(pitch) * distance, 1.12),
        target.z + Math.cos(pitch) * distance,
      ),
    };
  }

  /**
   * Frame a product for *inspection*, given the space the chrome leaves.
   *
   * Two compositions in one: the product is placed in the viewport's free area
   * rather than at its centre, so the information panel never covers it, and the
   * camera keeps enough of the room in frame for the customer to know they are
   * still standing in the showroom.
   *
   * `side` is the axis the camera looks along — products on a back wall are viewed
   * from +Z, products on a side wall from +X. `shift` is a fraction of the frame
   * the subject is displaced by: positive pushes the product left (leaving the
   * right for the panel). It is applied by rotating the camera slightly off the
   * product, not by moving the product, so the composition stays a real camera.
   */
  static inspectionComposition(options: {
    anchor: THREE.Vector3;
    distance: number;
    pitchDeg?: number;
    /** Unit vector, horizontal, pointing from the product toward the viewer. */
    side: THREE.Vector3;
    /** 0..0.4 of the half-frame. Positive puts the product left of centre. */
    shift?: number;
    /**
     * Vertical composition, same units as `shift`. Positive raises the subject in
     * the frame by aiming below it — which is how a product is kept clear of the
     * chip row and the category bar along the bottom of the viewport.
     */
    lift?: number;
    /** Height of the floor, to stop the camera drifting below eye level. */
    minEyeY?: number;
  }): Pose {
    const {
      anchor, distance, pitchDeg = 9, side, shift = 0, lift = 0, minEyeY = 1.12,
    } = options;
    const pitch = THREE.MathUtils.degToRad(pitchDeg);
    const target = anchor.clone();
    const position = new THREE.Vector3(
      anchor.x + side.x * Math.cos(pitch) * distance,
      Math.max(anchor.y + Math.sin(pitch) * distance, minEyeY),
      anchor.z + side.z * Math.cos(pitch) * distance,
    );

    // Displace the subject across the frame by aiming to one side of it.
    //
    // The camera's right vector for a view direction of `-side` is
    // `up × (-side)`, i.e. `(side.z, 0, -side.x)`. Getting this backwards — which
    // the first version did — pushed the product *toward* the panel instead of away
    // from it, and the panel then covered the thing it was describing.
    if (shift !== 0) {
      const right = new THREE.Vector3(side.z, 0, -side.x).normalize();
      target.addScaledVector(right, shift * distance);
    }
    // Aiming below the subject raises it in the frame. The camera height is fixed
    // by the pitch, so this moves the aim rather than the eye — the view stays the
    // same distance from the product.
    target.y -= lift * distance;
    return { target, position };
  }

  /**
   * Turn the camera around the subject without moving it.
   *
   * Inspection rotation is deliberately *not* the orbit used in the room: the room
   * orbit shifts the camera sideways within a small range, while inspection turns
   * the view of the object through a full axis. Both are clamped; neither allows
   * uncontrolled movement. Bounds are set by the caller so a flat wall-mounted
   * object is not turned past its own silhouette.
   */
  rotateInspection(yawDelta: number, pitchDelta: number): void {
    this.inspectYaw = THREE.MathUtils.clamp(
      this.inspectYaw + yawDelta, -ORBIT_LIMITS.inspectYaw, ORBIT_LIMITS.inspectYaw,
    );
    this.inspectPitch = THREE.MathUtils.clamp(
      this.inspectPitch + pitchDelta, ORBIT_LIMITS.inspectPitch.min, ORBIT_LIMITS.inspectPitch.max,
    );
    this.applyInspection();
  }

  /** Zoom the inspection view by moving along the view axis. Clamped, always. */
  zoomInspection(delta: number): void {
    this.inspectZoom = THREE.MathUtils.clamp(
      this.inspectZoom + delta, ORBIT_LIMITS.inspectZoom.min, ORBIT_LIMITS.inspectZoom.max,
    );
    this.applyInspection();
  }

  /** Reset rotation and zoom to the composed view, keeping the customer in place. */
  resetInspection(): void {
    this.inspectYaw = 0;
    this.inspectPitch = 0;
    this.inspectZoom = 0;
    this.applyInspection();
  }

  /** True when the inspection view has been turned or zoomed from its composition. */
  get inspectionMoved(): boolean {
    return this.inspectYaw !== 0 || this.inspectPitch !== 0 || this.inspectZoom !== 0;
  }

  private applyInspection(): void {
    if (!this.inspectBase) return;
    const { position, target } = this.inspectBase;
    // Spherical offset around the target: yaw about the vertical axis through the
    // subject, pitch about its horizontal axis, zoom along the radius.
    const radius = position.distanceTo(target) * (1 - this.inspectZoom);
    const current = position.clone().sub(target).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(current, up).normalize();
    const pitchAxis = right.lengthSq() > 0.0001 ? right : new THREE.Vector3(1, 0, 0);

    const direction = current.clone()
      .applyAxisAngle(up, this.inspectYaw)
      .applyAxisAngle(pitchAxis, this.inspectPitch)
      .normalize();

    this.camera.position.copy(target).addScaledVector(direction, Math.max(radius, 0.25));
    this.camera.lookAt(target);
  }

  /** Hold the composed inspection pose so rotation and zoom have a stable base. */
  private inspectBase: Pose | null = null;

  private inspectYaw = 0;

  private inspectPitch = 0;

  private inspectZoom = 0;

  /**
   * Travel to an inspection composition.
   *
   * The composition is remembered as the base that rotation and zoom work from, so
   * turning the product and then letting go does not drift the view.
   */
  travelToInspection(pose: Pose, travelMs = 700): void {
    // `travelTo` clears inspection state, so the composition has to be set up
    // *after* it, not before.
    this.travelTo(pose, travelMs);
    this.inspectBase = { position: pose.position.clone(), target: pose.target.clone() };
  }

  /** Leave inspection: the base is dropped so room orbit resumes normally. */
  clearInspection(): void {
    this.inspectBase = null;
    this.inspectYaw = 0;
    this.inspectPitch = 0;
    this.inspectZoom = 0;
  }

  private lookTarget(anchor: Pose): THREE.Vector3 {
    return anchor.target.clone();
  }

  private applyPose(pose: Pose): void {
    this.camera.position.copy(pose.position);
    this.camera.lookAt(pose.target);
  }

  private applyOrbit(): void {
    // Orbit is applied in the camera's own basis rather than in world spherical
    // coordinates, so a viewpoint aimed diagonally down an aisle still orbits
    // around what it is looking at instead of around the room's origin.
    const forward = this.scratch.copy(this.anchor.target).sub(this.anchor.position).normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    const position = this.anchor.position.clone()
      .addScaledVector(right, this.azimuth * 2.2)
      .addScaledVector(new THREE.Vector3(0, 1, 0), this.polar * 1.4)
      .addScaledVector(forward, -this.dolly * 1.4 * this.narrowFactor);

    position.x = THREE.MathUtils.clamp(position.x, CAMERA_BOUNDS.minX, CAMERA_BOUNDS.maxX);
    position.z = THREE.MathUtils.clamp(position.z, CAMERA_BOUNDS.minZ, CAMERA_BOUNDS.maxZ);
    position.y = THREE.MathUtils.clamp(position.y, CAMERA_BOUNDS.minY, CAMERA_BOUNDS.maxY);

    this.camera.position.copy(position);
    this.camera.lookAt(this.anchor.target);
  }

  update(deltaMs: number): void {
    if (!this.path) return;
    // Real elapsed time since the journey began, so the duration is the duration
    // regardless of frame rate. `deltaMs` is only a fallback for a clock that is
    // unavailable (it never is in a browser, but a test harness may stub time).
    this.path.elapsed = this.travelStartedAt > 0
      ? performance.now() - this.travelStartedAt
      : this.path.elapsed + deltaMs;
    const raw = Math.min(this.path.elapsed / this.path.duration, 1);
    const t = easeInOutCubic(raw);

    // Quadratic Bézier: (1-t)²P0 + 2(1-t)tC + t²P1.
    const { from, to, control } = this.path;
    const inv = 1 - t;
    this.camera.position.set(
      inv * inv * from.position.x + 2 * inv * t * control.x + t * t * to.position.x,
      inv * inv * from.position.y + 2 * inv * t * control.y + t * t * to.position.y,
      inv * inv * from.position.z + 2 * inv * t * control.z + t * t * to.position.z,
    );
    // Aim interpolates straight, which keeps the subject centred throughout the
    // arc instead of swinging wide with the path.
    this.scratch.lerpVectors(from.target, to.target, t);
    this.camera.lookAt(this.scratch);

    if (raw >= 1) {
      this.anchor = { position: to.position.clone(), target: to.target.clone() };
      this.path = null;
      this.azimuth = 0;
      this.polar = 0;
      this.dolly = 0;
    }
  }

  /**
   * Keep the composition across aspect ratios.
   *
   * A vertical FOV is only correct for landscape. On a portrait phone the
   * horizontal FOV collapses and a department's display runs off both edges, so
   * the vertical angle is derived from the narrower axis and the camera stands
   * further back.
   */
  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    const baseVertical = 42;
    const reference = 16 / 9;
    if (aspect >= reference) {
      this.camera.fov = baseVertical;
    } else {
      const referenceHorizontal = 2 * Math.atan(
        Math.tan(THREE.MathUtils.degToRad(baseVertical) / 2) * reference,
      );
      const needed = 2 * Math.atan(Math.tan(referenceHorizontal / 2) / aspect);
      this.camera.fov = Math.min(THREE.MathUtils.radToDeg(needed), 76);
    }
    this.narrowFactor = aspect < 1 ? THREE.MathUtils.clamp(1 + (1 - aspect) * 0.5, 1, 1.45) : 1;
    this.camera.updateProjectionMatrix();
  }
}
