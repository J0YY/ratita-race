import * as THREE from 'three';
import type { PhysicsWorld, V3 } from '../core/physics';
import { clamp, damp, lerpAngle, wrapAngle } from '../core/util';

export interface LookInput {
  lookX: number;
  lookY: number;
  rotate: number; // -1..1 from camLeft/camRight buttons
  /** Device has a mouse (no auto-follow). */
  mouse: boolean;
  /** Movement intent (for auto-follow on pads/keyboards). */
  moving: boolean;
}

/** Third-person orbit camera that avoids clipping into the level. */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  yaw = Math.PI / 2;
  pitch = 0.32;
  distance = 6.2;
  private target = new THREE.Vector3();
  private curDist = 6.2;
  private idleLook = 10;
  private shakeAmt = 0;
  private initialized = false;
  /** Smoothly blends the focus point when switching rats. */
  private blend = 1;
  private blendFrom = new THREE.Vector3();

  constructor(fov = 60) {
    this.camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.05, 600);
  }

  forward(): V3 {
    return { x: Math.sin(this.yaw), y: 0, z: Math.cos(this.yaw) };
  }
  right(): V3 {
    return { x: -Math.cos(this.yaw), y: 0, z: Math.sin(this.yaw) };
  }

  shake(amount: number): void {
    this.shakeAmt = Math.max(this.shakeAmt, amount);
  }

  /** Temporarily look at something else: what a hack just opened, or a machine you're steering. */
  private view: { p: THREE.Vector3; t: number; dist: number; yaw?: number; pitch?: number } | null = null;

  /** Look at `p` for `seconds` (call every frame with a short time to hold the view). */
  peek(p: V3, seconds: number, opts: { dist?: number; yaw?: number; pitch?: number } = {}): void {
    const fresh = !this.view;
    this.view = { p: new THREE.Vector3(p.x, p.y, p.z), t: seconds, dist: opts.dist ?? 9, yaw: opts.yaw, pitch: opts.pitch };
    if (fresh) this.refocus();
  }

  endPeek(): void {
    if (!this.view) return;
    this.view = null;
    this.refocus();
  }

  get peeking(): boolean {
    return !!this.view;
  }

  /** Begin a smooth transition to a new focus (rat swap). */
  refocus(): void {
    this.blendFrom.copy(this.target);
    this.blend = 0;
  }

  snapTo(focus: V3, yaw?: number): void {
    this.target.set(focus.x, focus.y, focus.z);
    if (yaw !== undefined) this.yaw = yaw;
    this.initialized = true;
    this.blend = 1;
  }

  update(dt: number, focus: V3, look: LookInput, physics: PhysicsWorld, ratYaw: number, aspect: number): void {
    // Rotate
    this.yaw = wrapAngle(this.yaw - look.lookX - look.rotate * dt * 2.4);
    this.pitch = clamp(this.pitch + look.lookY, -0.45, 1.25);
    const manual = Math.abs(look.lookX) + Math.abs(look.lookY) + Math.abs(look.rotate) > 0.0001;
    this.idleLook = manual ? 0 : this.idleLook + dt;
    // Auto-follow behind the rat for players without a mouse
    if (!look.mouse && look.moving && this.idleLook > 0.8) this.yaw = lerpAngle(this.yaw, ratYaw, damp(1.2, dt));

    let f = new THREE.Vector3(focus.x, focus.y + 0.9, focus.z);
    let distance = this.distance;
    if (this.view) {
      this.view.t -= dt;
      if (this.view.t <= 0) this.endPeek();
      else {
        f = this.view.p.clone();
        distance = this.view.dist;
        if (this.view.yaw !== undefined && !manual) this.yaw = lerpAngle(this.yaw, this.view.yaw, damp(3, dt));
        if (this.view.pitch !== undefined && !manual) this.pitch += (this.view.pitch - this.pitch) * damp(3, dt);
      }
    }
    if (!this.initialized) {
      this.target.copy(f);
      this.initialized = true;
    }
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt * 2.5);
      const e = 1 - Math.pow(1 - this.blend, 3);
      this.target.lerpVectors(this.blendFrom, f, e);
    } else {
      // Snappy horizontally, a bit softer vertically (so jumps don't jerk the view)
      this.target.x += (f.x - this.target.x) * damp(14, dt);
      this.target.z += (f.z - this.target.z) * damp(14, dt);
      this.target.y += (f.y - this.target.y) * damp(7, dt);
    }

    const cp = Math.cos(this.pitch);
    const dir = new THREE.Vector3(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    // Collide the boom with level geometry
    let want = distance;
    const hit = physics.raycast(
      { x: this.target.x, y: this.target.y, z: this.target.z },
      { x: dir.x, y: dir.y, z: dir.z },
      distance + 0.3,
      (c) => (c.kind === 'static' || c.kind === 'platform') && !c.oneWay,
    );
    if (hit) want = Math.max(0.6, hit.dist - 0.3);
    this.curDist += (want - this.curDist) * (want < this.curDist ? 1 : damp(4, dt));

    const pos = this.target.clone().addScaledVector(dir, this.curDist);
    if (this.shakeAmt > 0.001) {
      pos.x += (Math.random() - 0.5) * this.shakeAmt;
      pos.y += (Math.random() - 0.5) * this.shakeAmt;
      pos.z += (Math.random() - 0.5) * this.shakeAmt;
      this.shakeAmt *= Math.exp(-8 * dt);
    }
    this.camera.position.copy(pos);
    this.camera.lookAt(this.target);
    if (Math.abs(this.camera.aspect - aspect) > 0.001) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Pitch used to aim gadgets (slightly above the camera's view so streams arc forward). */
  aimPitch(): number {
    return clamp(this.pitch - 0.3, -0.7, 0.9);
  }
}
