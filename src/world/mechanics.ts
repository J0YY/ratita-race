import * as THREE from 'three';
import { Collider, bodyBox, boxOverlaps, v3, type V3 } from '../core/physics';
import { RAT_IDS, otherRat, type GameEvent, type RatId } from '../core/types';
import { approach, clamp, round3 } from '../core/util';
import type { Rat } from '../sim/rat';
import { Entity, near, type GameAPI, type Interaction } from './entity';
import { basic, toon, toonUnique } from '../render/materials';
import { worldBox, type Tuple3 } from './builder';

// Co-op machinery for the Air Handler: fans, vents, tubes, timed buttons, crates you push
// together, and a crane Boba steers once she's hacked it.

const ratIn = (rat: Rat, min: V3, max: V3): boolean => boxOverlaps(bodyBox(rat.body), { min, max } as Collider);

/** A round fan: housing ring, hub and blades. The rotor spins around its local Y axis. */
export function fanModel(radius: number, blades = 5, color = 0xb8c0c8): { group: THREE.Group; rotor: THREE.Group } {
  const group = new THREE.Group();
  const rotor = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.08, 8, 40), toon(0x5b6270));
  ring.rotation.x = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.18, radius * 0.18, radius * 0.16, 16), toon(0x30343c));
  rotor.add(hub);
  const bladeMat = toon(color);
  for (let i = 0; i < blades; i++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.78, radius * 0.04, radius * 0.32), bladeMat);
    b.position.x = radius * 0.5;
    b.rotation.x = 0.35;
    const arm = new THREE.Group();
    arm.rotation.y = (i / blades) * Math.PI * 2;
    arm.add(b);
    rotor.add(arm);
  }
  // Grille spokes
  for (let i = 0; i < 8; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(radius * 2, radius * 0.025, radius * 0.025), toon(0x5b6270));
    s.rotation.y = (i / 8) * Math.PI;
    s.position.y = radius * 0.12;
    group.add(s);
  }
  group.add(ring, rotor);
  group.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  return { group, rotor };
}

// ---------------------------------------------------------------------------------------
// WindZone: a box of moving air. Updrafts lift (Boba floats higher), side winds shove.
// ---------------------------------------------------------------------------------------

export interface WindOpts {
  on?: boolean;
  /** State when starting from a later checkpoint. */
  solved?: boolean;
  /** Draw a fan at the upwind face. */
  fan?: { at: Tuple3; radius: number; facing: 'up' | '+x' | '-x' | '+z' | '-z' };
  streaks?: number;
}

export class WindZone extends Entity {
  on: boolean;
  readonly min: V3;
  readonly max: V3;
  readonly vel: V3;
  private solved: boolean | undefined;
  private lines: THREE.LineSegments;
  private pts: Float32Array;
  private seeds: { p: THREE.Vector3; len: number }[] = [];
  private mat: THREE.LineBasicMaterial;
  private fade = 0;
  private rotor: THREE.Group | null = null;
  private spin = 0;
  private dir: THREE.Vector3;
  private speed: number;

  constructor(id: string, min: Tuple3, max: Tuple3, vel: Tuple3, opts: WindOpts = {}) {
    super(id);
    this.min = v3(...min);
    this.max = v3(...max);
    this.vel = v3(...vel);
    this.on = opts.on ?? true;
    this.solved = opts.solved;
    this.speed = Math.hypot(...vel);
    this.dir = new THREE.Vector3(...vel).normalize();
    const n = opts.streaks ?? Math.round(clamp(((max[0] - min[0]) * (max[1] - min[1]) * (max[2] - min[2])) / 2.2, 14, 70));
    this.pts = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) this.seeds.push({ p: this.randomPoint(true), len: 0.5 + Math.random() * 0.7 });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pts, 3));
    this.mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
    this.lines = new THREE.LineSegments(geo, this.mat);
    this.lines.frustumCulled = false;
    this.object.add(this.lines);
    if (opts.fan) {
      const { group, rotor } = fanModel(opts.fan.radius);
      group.position.set(...opts.fan.at);
      const f = opts.fan.facing;
      if (f === '+x') group.rotation.z = -Math.PI / 2;
      else if (f === '-x') group.rotation.z = Math.PI / 2;
      else if (f === '+z') group.rotation.x = Math.PI / 2;
      else if (f === '-z') group.rotation.x = -Math.PI / 2;
      this.rotor = rotor;
      this.object.add(group);
    }
    this.fade = this.on ? 1 : 0;
  }

  /** Somewhere in the box; `anywhere=false` puts it on the upwind face so streaks flow through. */
  private randomPoint(anywhere: boolean): THREE.Vector3 {
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    const p = new THREE.Vector3(r(this.min.x, this.max.x), r(this.min.y, this.max.y), r(this.min.z, this.max.z));
    if (!anywhere) {
      if (Math.abs(this.dir.x) > 0.5) p.x = this.dir.x > 0 ? this.min.x : this.max.x;
      else if (Math.abs(this.dir.y) > 0.5) p.y = this.dir.y > 0 ? this.min.y : this.max.y;
      else p.z = this.dir.z > 0 ? this.min.z : this.max.z;
    }
    return p;
  }

  windAt(rat: Rat): V3 | null {
    if (!this.on || rat.knocked > 0) return null;
    return ratIn(rat, this.min, this.max) ? this.vel : null;
  }

  activate(on: boolean, g: GameAPI): void {
    if (on === this.on) return;
    this.on = on;
    g.fx({ fx: 'sound', s: on ? 'whoosh' : 'door', p: [(this.min.x + this.max.x) / 2, this.min.y, (this.min.z + this.max.z) / 2] });
  }

  visual(dt: number): void {
    this.fade = approach(this.fade, this.on ? 1 : 0, dt * 2);
    this.spin = approach(this.spin, this.on ? 18 : 0, dt * (this.on ? 14 : 5));
    if (this.rotor) this.rotor.rotation.y += this.spin * dt;
    this.mat.opacity = 0.45 * this.fade;
    this.lines.visible = this.fade > 0.01;
    if (!this.lines.visible) return;
    const step = this.speed * 1.2 * dt * this.fade;
    this.seeds.forEach((s, i) => {
      s.p.addScaledVector(this.dir, step);
      if (s.p.x < this.min.x || s.p.x > this.max.x || s.p.y < this.min.y || s.p.y > this.max.y || s.p.z < this.min.z || s.p.z > this.max.z) s.p.copy(this.randomPoint(false));
      const t = s.p.clone().addScaledVector(this.dir, -s.len);
      this.pts.set([s.p.x, s.p.y, s.p.z, t.x, t.y, t.z], i * 6);
    });
    (this.lines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  getState() {
    return this.on ? 1 : 0;
  }
  setState(s: number): void {
    this.on = !!s;
  }
  presolve(): void {
    if (this.solved !== undefined) this.on = this.solved;
  }
}

// ---------------------------------------------------------------------------------------
// SpinFan: a ceiling fan lying flat. Its blades are platforms you ride around and jump
// between. Each blade collides as a chain of small boxes that follow the rotation.
// ---------------------------------------------------------------------------------------

export class SpinFan extends Entity {
  angle: number;
  speed: number;
  private center: V3;
  private segs: { c: Collider; blade: number; r: number }[] = [];
  private rotor = new THREE.Group();
  private baseSpeed: number;
  /** How far the fan turned this tick (riders are rotated by exactly this). */
  private turned = 0;

  constructor(
    id: string,
    center: Tuple3,
    opts: { radius?: number; blades?: number; speed?: number; phase?: number; rod?: number; color?: number } = {},
  ) {
    super(id);
    this.center = v3(...center);
    const radius = opts.radius ?? 2.8;
    const blades = opts.blades ?? 4;
    this.speed = this.baseSpeed = opts.speed ?? 0.9;
    this.angle = opts.phase ?? 0;
    const hubR = 0.55;
    const seg = 0.72;
    const n = Math.max(1, Math.round((radius - hubR) / seg));
    for (let b = 0; b < blades; b++) {
      for (let k = 0; k < n; k++) {
        const r = hubR + (k + 0.5) * ((radius - hubR) / n);
        const c = Collider.fromCenter(`${id}:b${b}s${k}`, v3(), v3(seg * 0.62, 0.13, seg * 0.62), 'platform');
        c.owner = this;
        c.carryAt = (p) => this.carry(p);
        this.colliders.push(c);
        this.segs.push({ c, blade: b, r });
      }
    }
    const hub = Collider.fromCenter(`${id}:hub`, v3(this.center.x, this.center.y - 0.25, this.center.z), v3(hubR * 0.8, 0.25, hubR * 0.8), 'platform');
    this.colliders.push(hub);
    // Visuals: blades, hub, motor and a down-rod to the ceiling
    const bladeMat = toon(opts.color ?? 0xc98b4e);
    for (let b = 0; b < blades; b++) {
      const arm = new THREE.Group();
      arm.rotation.y = -(b / blades) * Math.PI * 2;
      const blade = new THREE.Mesh(worldBox(radius - hubR + 0.2, 0.18, 1.05, 2), bladeMat);
      blade.position.set(hubR + (radius - hubR) / 2, -0.09, 0);
      blade.castShadow = blade.receiveShadow = true;
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.18, 16), bladeMat);
      tip.position.set(radius, -0.09, 0);
      arm.add(blade, tip);
      this.rotor.add(arm);
    }
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(hubR, hubR * 0.8, 0.5, 20), toon(0x30343c));
    motor.position.y = -0.25;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), basic(0xfff3c4));
    cap.position.y = -0.55;
    this.rotor.add(motor, cap);
    this.rotor.position.set(this.center.x, this.center.y, this.center.z);
    const rodLen = opts.rod ?? 12;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, rodLen, 8), toon(0x30343c));
    rod.position.set(this.center.x, this.center.y + rodLen / 2, this.center.z);
    this.object.add(this.rotor, rod);
    this.place(false);
  }

  private place(countDelta: boolean): void {
    const blades = new Set(this.segs.map((s) => s.blade)).size;
    for (const s of this.segs) {
      const th = this.angle + (s.blade / blades) * Math.PI * 2;
      const p = v3(this.center.x + Math.cos(th) * s.r, this.center.y - 0.13, this.center.z + Math.sin(th) * s.r);
      if (countDelta) s.c.moveCenterTo(p);
      else s.c.placeCenter(p);
    }
    this.rotor.rotation.y = -this.angle;
  }

  /** Rotate a rider around the hub by this tick's turn (so they keep their spot on the blade). */
  private carry(p: V3): V3 {
    const a = this.turned;
    if (!a) return v3();
    const dx = p.x - this.center.x;
    const dz = p.z - this.center.z;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return v3(dx * c - dz * s - dx, 0, dx * s + dz * c - dz);
  }

  private sim(dt: number): void {
    this.turned = this.speed * dt;
    this.angle += this.turned;
    if (this.angle > Math.PI * 2) this.angle -= Math.PI * 2;
    else if (this.angle < 0) this.angle += Math.PI * 2;
    this.place(true);
  }

  /** Activated = slow down (a button or hack eases them off). */
  activate(on: boolean): void {
    this.speed = on ? this.baseSpeed * 0.45 : this.baseSpeed;
  }

  update(dt: number): void {
    this.sim(dt);
  }
  visual(dt: number, g: GameAPI): void {
    if (!g.isHost) this.sim(dt);
  }

  getState() {
    return { a: round3(this.angle), s: round3(this.speed) };
  }
  setState(s: { a: number; s: number }): void {
    this.speed = s.s;
    let d = s.a - this.angle;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) > 0.06) {
      this.angle = s.a;
      this.turned += d;
      this.place(true);
    }
  }
}

// ---------------------------------------------------------------------------------------
// AirTube: a pneumatic office-mail tube. Step into the mouth and it whisks you along.
// ---------------------------------------------------------------------------------------

export class AirTube extends Entity {
  enabled: boolean;
  readonly curve: THREE.CatmullRomCurve3;
  readonly length: number;
  readonly mouth: V3;
  private glow: THREE.MeshBasicMaterial;
  private t = 0;
  private suction: THREE.Mesh;
  readonly speed: number;
  private exitVel: V3;

  constructor(id: string, points: Tuple3[], opts: { speed?: number; enabled?: boolean; exit?: Tuple3; radius?: number } = {}) {
    super(id);
    this.enabled = opts.enabled ?? true;
    this.speed = opts.speed ?? 13;
    this.curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    this.length = this.curve.getLength();
    this.mouth = v3(...points[0]);
    const radius = opts.radius ?? 0.8;
    const endTan = this.curve.getTangentAt(1);
    this.exitVel = opts.exit ? v3(...opts.exit) : v3(endTan.x * 8, Math.max(4, endTan.y * 8), endTan.z * 8);
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xcfefff, transparent: true, opacity: 0.28, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(this.curve, Math.max(24, Math.round(this.length * 3)), radius, 16, false), glass);
    tube.renderOrder = 2;
    this.object.add(tube);
    this.glow = new THREE.MeshBasicMaterial({ color: 0x46f0c8 });
    for (const u of [0, 1]) {
      const p = this.curve.getPointAt(u);
      const tan = this.curve.getTangentAt(u);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.06, 0.12, 8, 28), u === 0 ? this.glow : toon(0x5b6270));
      rim.position.copy(p);
      rim.lookAt(p.clone().add(tan));
      this.object.add(rim);
    }
    // Bands along the tube
    for (let u = 0.1; u < 0.95; u += 0.12) {
      const p = this.curve.getPointAt(u);
      const band = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.02, 0.05, 6, 24), toon(0x5b6270));
      band.position.copy(p);
      band.lookAt(p.clone().add(this.curve.getTangentAt(u)));
      this.object.add(band);
    }
    this.suction = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.95, 24), new THREE.MeshBasicMaterial({ color: 0x46f0c8, transparent: true, opacity: 0.3, side: THREE.DoubleSide }));
    const p0 = this.curve.getPointAt(0);
    this.suction.position.copy(p0);
    this.suction.lookAt(p0.clone().add(this.curve.getTangentAt(0)));
    this.object.add(this.suction);
  }

  canEnter(rat: Rat): boolean {
    if (!this.enabled) return false;
    const c = rat.center();
    return Math.hypot(c.x - this.mouth.x, c.y - this.mouth.y, c.z - this.mouth.z) < 1.0;
  }

  /** Move a rat along. Returns true when it pops out of the far end. */
  ride(rat: Rat, dt: number): boolean {
    if (!rat.tube) return true;
    rat.tube.s += this.speed * dt;
    const u = Math.min(1, rat.tube.s / this.length);
    const p = this.curve.getPointAt(u);
    const tan = this.curve.getTangentAt(u);
    rat.body.pos = v3(p.x, p.y - rat.body.h / 2, p.z);
    rat.vel = v3(tan.x * this.speed, tan.y * this.speed, tan.z * this.speed);
    if (Math.abs(tan.x) + Math.abs(tan.z) > 0.2) rat.yaw = Math.atan2(tan.x, tan.z);
    rat.grounded = false;
    rat.ground = null;
    if (u >= 1) {
      rat.tube = null;
      rat.vel = { ...this.exitVel };
      rat.airJumpsLeft = rat.stats.airJumps;
      return true;
    }
    return false;
  }

  activate(on: boolean, g: GameAPI): void {
    if (on && !this.enabled) g.fx({ fx: 'sound', s: 'whoosh', p: [this.mouth.x, this.mouth.y, this.mouth.z] });
    this.enabled = on;
  }

  visual(dt: number): void {
    this.t += dt;
    this.glow.color.setHex(this.enabled ? 0x46f0c8 : 0x444a55);
    this.suction.visible = this.enabled;
    const m = this.suction.material as THREE.MeshBasicMaterial;
    m.opacity = 0.18 + 0.14 * Math.sin(this.t * 8);
  }

  getState() {
    return this.enabled ? 1 : 0;
  }
  setState(s: number): void {
    this.enabled = !!s;
  }
  presolve(): void {
    this.enabled = true;
  }
}

// ---------------------------------------------------------------------------------------
// TimedButton: press it and its targets switch on for a few seconds. Made for "I'll hold
// the door, you go" moments: one rat presses, the other one moves.
// ---------------------------------------------------------------------------------------

export class TimedButton extends Entity {
  on = false;
  remaining = 0;
  private cap: THREE.Mesh;
  private capMat: THREE.MeshToonMaterial;
  private dots: THREE.Mesh[] = [];
  private lastWhole = 0;
  private label: string;
  private peekAt?: Tuple3;

  constructor(
    id: string,
    readonly at: Tuple3,
    readonly targets: string[],
    readonly seconds: number,
    opts: { label?: string; color?: number; peek?: Tuple3 } = {},
  ) {
    super(id);
    this.label = opts.label ?? `Press (${seconds}s)`;
    this.peekAt = opts.peek;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.9, 16), toon(0x30343c));
    post.position.y = 0.45;
    this.capMat = toonUnique(opts.color ?? 0xe8443a);
    this.cap = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.18, 20), this.capMat);
    this.cap.position.y = 1.0;
    this.object.add(post, this.cap);
    for (let i = 0; i < 10; i++) {
      const d = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 4), basic(0x5ad17a));
      const a = (i / 10) * Math.PI * 2;
      d.position.set(Math.cos(a) * 0.5, 0.92, Math.sin(a) * 0.5);
      this.dots.push(d);
      this.object.add(d);
    }
    this.object.position.set(...at);
    this.object.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  }

  interactionFor(rat: Rat): Interaction | null {
    if (this.on) return null;
    const d = near(rat, v3(...this.at), 1.4);
    if (d === null) return null;
    return { action: 'interact', kind: 'interact', label: this.label, target: this.id, dist: d, peek: this.peekAt };
  }

  onEvent(ev: GameEvent, g: GameAPI): void {
    if (ev.k !== 'interact' || this.on) return;
    if (near(g.rats[ev.rat], v3(...this.at), 1.9) === null) return;
    this.on = true;
    this.remaining = this.seconds;
    g.fx({ fx: 'sound', s: 'lever', p: this.at });
    for (const t of this.targets) g.activate(t, true, ev.rat);
  }

  update(dt: number, g: GameAPI): void {
    if (!this.on) return;
    this.remaining -= dt;
    if (this.remaining <= 0) {
      this.on = false;
      this.remaining = 0;
      for (const t of this.targets) g.activate(t, false);
    }
  }

  visual(dt: number, g: GameAPI): void {
    if (!g.isHost && this.on) this.remaining = Math.max(0, this.remaining - dt);
    this.cap.position.y += ((this.on ? 0.9 : 1.0) - this.cap.position.y) * Math.min(1, dt * 15);
    this.capMat.color.setHex(this.on ? 0x5ad17a : 0xe8443a);
    const lit = this.on ? Math.ceil((this.remaining / this.seconds) * this.dots.length) : 0;
    this.dots.forEach((d, i) => (d.visible = i < lit));
    const whole = Math.ceil(this.remaining);
    if (this.on && whole !== this.lastWhole && whole <= 3) g.sound('tick', v3(...this.at), 0.7);
    this.lastWhole = whole;
  }

  getState() {
    return { o: this.on ? 1 : 0, r: round3(this.remaining) };
  }
  setState(s: { o: number; r: number }): void {
    this.on = !!s.o;
    if (Math.abs(s.r - this.remaining) > 0.25) this.remaining = s.r;
  }
}

// ---------------------------------------------------------------------------------------
// Crate: slides along one axis when grabbed and pushed (or pulled). Heavy ones only move
// when both rats heave the same way. Crates also hold pressure plates down.
// ---------------------------------------------------------------------------------------

export interface CrateOpts {
  axis: 'x' | 'z';
  /** Track limits for the crate's center along the axis. */
  from: number;
  to: number;
  heavy?: boolean;
  speed?: number;
  mesh?: THREE.Object3D;
  mat?: THREE.Material;
  /** Which faces can be grabbed (-1 = the low side along the axis, +1 = the high side). */
  faces?: number[];
  /** Switched on when the crate reaches `to`. */
  targets?: string[];
  label?: string;
  name?: string;
}

export class Crate extends Entity {
  u: number;
  v = 0;
  readonly collider: Collider;
  readonly heavy: boolean;
  readonly axis: 'x' | 'z';
  private hands = new Map<RatId, number>();
  private helper: RatId | null = null;
  /** Hands on it (synced so guests can show "needs both of you"). */
  holders = 0;
  /** Seconds someone has been heaving alone on a heavy crate. */
  strain = 0;
  fired = false;
  private netU: number;
  private half: V3;
  private lateral: number;
  private floorY: number;
  private visualObj: THREE.Object3D;
  private wob = 0;
  private toldAt = -100;

  constructor(
    id: string,
    size: Tuple3,
    /** Bottom-center at the start. */
    at: Tuple3,
    readonly opts: CrateOpts,
  ) {
    super(id);
    this.axis = opts.axis;
    this.heavy = opts.heavy ?? false;
    this.half = v3(size[0] / 2, size[1] / 2, size[2] / 2);
    this.u = this.netU = opts.axis === 'x' ? at[0] : at[2];
    this.lateral = opts.axis === 'x' ? at[2] : at[0];
    this.floorY = at[1];
    this.collider = Collider.fromCenter(id, this.centerAt(this.u), this.half, 'platform');
    this.collider.owner = this;
    this.collider.tag = 'heavy';
    this.colliders.push(this.collider);
    if (opts.mesh) this.visualObj = opts.mesh;
    else {
      const m = new THREE.Mesh(worldBox(...size, 2), opts.mat ?? toon(0xc9a36b));
      m.castShadow = m.receiveShadow = true;
      this.visualObj = m;
    }
    this.object.add(this.visualObj);
    this.place(false);
  }

  private centerAt(u: number): V3 {
    return this.axis === 'x' ? v3(u, this.floorY + this.half.y, this.lateral) : v3(this.lateral, this.floorY + this.half.y, u);
  }

  private place(countDelta: boolean): void {
    const c = this.centerAt(this.u);
    if (countDelta) this.collider.moveCenterTo(c);
    else this.collider.placeCenter(c);
    this.visualObj.position.set(c.x, c.y, c.z);
    this.visualObj.rotation.z = this.axis === 'x' ? Math.sin(this.wob * 40) * 0.015 * Math.min(1, this.wob) : 0;
    this.visualObj.rotation.x = this.axis === 'z' ? Math.sin(this.wob * 40) * 0.015 * Math.min(1, this.wob) : 0;
  }

  private halfAlong(): number {
    return this.axis === 'x' ? this.half.x : this.half.z;
  }
  private halfAcross(): number {
    return this.axis === 'x' ? this.half.z : this.half.x;
  }

  /** Which face this rat is standing at, or 0. */
  faceFor(rat: Rat): number {
    if (Math.abs(rat.pos.y - this.floorY) > 0.5) return 0;
    const along = (this.axis === 'x' ? rat.pos.x : rat.pos.z) - this.u;
    const across = (this.axis === 'x' ? rat.pos.z : rat.pos.x) - this.lateral;
    if (Math.abs(across) > this.halfAcross() + 0.1) return 0;
    const gap = Math.abs(along) - this.halfAlong() - rat.body.hx;
    if (gap < -0.1 || gap > 0.75) return 0;
    const side = Math.sign(along);
    return (this.opts.faces ?? [-1, 1]).includes(side) ? side : 0;
  }

  /** Where a rat holding `side` at sideways offset `lat` stands right now. */
  handlePos(rat: Rat, side: number, lat: number): V3 {
    const along = this.u + side * (this.halfAlong() + rat.body.hx + 0.03);
    const across = this.lateral + clamp(lat, -this.halfAcross() + rat.body.hx, this.halfAcross() - rat.body.hx);
    return this.axis === 'x' ? v3(along, this.floorY, across) : v3(across, this.floorY, along);
  }

  lateralOf(rat: Rat): number {
    return (this.axis === 'x' ? rat.pos.z : rat.pos.x) - this.lateral;
  }

  velocity(): V3 {
    return this.axis === 'x' ? v3(this.v, 0, 0) : v3(0, 0, this.v);
  }

  interactionFor(rat: Rat): Interaction | null {
    if (rat.grab || rat.carriedBy) return null;
    const side = this.faceFor(rat);
    if (!side) return null;
    const label = this.opts.label ?? (this.heavy ? `Grab ${this.opts.name ?? 'crate'} (heavy)` : `Grab ${this.opts.name ?? 'crate'}`);
    return { action: 'interact', kind: 'push', label, target: this.id, dist: 0.2 };
  }

  onEvent(ev: GameEvent, g: GameAPI): void {
    if (ev.k !== 'push') return;
    if (ev.on) this.hands.set(ev.rat, clamp(Math.round(ev.dir), -1, 1));
    else {
      this.hands.delete(ev.rat);
      g.fx({ fx: 'sound', s: 'land', p: [this.collider.center.x, this.floorY, this.collider.center.z] });
    }
  }

  update(dt: number, g: GameAPI): void {
    // Drop hands whose rat got knocked out or let go without telling us
    for (const id of [...this.hands.keys()]) if (g.rats[id].knocked > 0) this.hands.delete(id);
    const dirs = [...this.hands.values()];
    let want = 0;
    if (!this.heavy) {
      const sum = dirs.reduce((a, b) => a + b, 0);
      want = Math.sign(sum);
    } else if (dirs.length >= 2) {
      if (dirs.every((d) => d === dirs[0])) want = dirs[0];
    } else if (dirs.length === 1) {
      // Solo players: a parked partner who is following you lends a paw.
      const [pusher] = [...this.hands.keys()];
      const other = otherRat(pusher);
      const o = g.rats[other];
      const canHelp = g.isFollowing?.(other) && o.knocked <= 0 && Math.hypot(o.pos.x - g.rats[pusher].pos.x, o.pos.z - g.rats[pusher].pos.z) < 9;
      if (canHelp) {
        want = dirs[0];
        this.attachHelper(g, pusher, other);
      }
    }
    if (this.helper && (dirs.length !== 1 || !g.isFollowing?.(this.helper))) this.detachHelper(g);
    const pushingAlone = this.heavy && dirs.length === 1 && dirs[0] !== 0 && !this.helper;
    this.strain = pushingAlone ? this.strain + dt : 0;
    if (this.strain > 0.6 && g.time - this.toldAt > 7) {
      this.toldAt = g.time;
      const [pusher] = [...this.hands.keys()];
      const other = otherRat(pusher);
      const name = other === 'sourdough' ? 'Sourdough' : 'Boba';
      g.fx({
        fx: 'toast',
        s: g.isParked?.(other) ? `Too heavy for one rat. Set ${name} to follow you (G) and they'll lend a paw.` : `Too heavy for one rat — ${name}, grab it too and heave the same way!`,
        n: 3.5,
      });
    }
    const speed = this.opts.speed ?? (this.heavy ? 1.7 : 2.4);
    this.v = approach(this.v, want * speed, 8 * dt);
    const lo = Math.min(this.opts.from, this.opts.to);
    const hi = Math.max(this.opts.from, this.opts.to);
    const next = clamp(this.u + this.v * dt, lo, hi);
    if (next === lo || next === hi) this.v = 0;
    this.u = next;
    this.holders = this.hands.size + (this.helper ? 1 : 0);
    this.wob = pushingAlone ? this.wob + dt : 0;
    this.place(true);
    if (!this.fired && this.opts.targets?.length && Math.abs(this.u - this.opts.to) < 0.05) {
      this.fired = true;
      for (const t of this.opts.targets) g.activate(t, true);
    }
  }

  private attachHelper(g: GameAPI, pusher: RatId, helper: RatId): void {
    const h = g.rats[helper];
    const p = g.rats[pusher];
    if (this.helper === helper && h.grab) {
      h.grab.dir = this.hands.get(pusher) ?? 0;
      return;
    }
    const side = p.grab?.side ?? -1;
    const myLat = p.grab?.lat ?? 0;
    const lat = myLat > 0 ? myLat - 0.9 : myLat + 0.9;
    h.teleport(this.handlePos(h, side, lat));
    h.grab = { id: this.id, side, lat, dir: this.hands.get(pusher) ?? 0 };
    this.helper = helper;
    g.fx({ fx: 'burst', s: 'dust', p: [h.pos.x, h.pos.y, h.pos.z], n: 8 });
  }

  private detachHelper(g: GameAPI): void {
    if (!this.helper) return;
    const h = g.rats[this.helper];
    if (h.grab?.id === this.id) h.grab = null;
    this.helper = null;
  }

  visual(dt: number, g: GameAPI): void {
    if (g.isHost) return;
    const before = this.u;
    this.u = approach(this.u, this.netU, Math.max(Math.abs(this.v), 0.5) * dt * 1.2);
    if (Math.abs(this.netU - this.u) > 0.6) this.u = this.netU;
    if (this.u !== before) this.place(true);
  }

  getState() {
    return { u: round3(this.u), v: round3(this.v), n: this.holders, s: this.strain > 0.3 ? 1 : 0, f: this.fired ? 1 : 0 };
  }
  setState(s: { u: number; v: number; n: number; s: number; f: number }): void {
    this.netU = s.u;
    this.v = s.v;
    this.holders = s.n;
    this.strain = s.s ? 1 : 0;
    this.fired = !!s.f;
  }
  presolve(): void {
    this.u = this.netU = this.opts.to;
    this.fired = true;
    this.place(false);
  }
}

// ---------------------------------------------------------------------------------------
// Crane: a machine Boba drives after hacking its panel. The other rat rides it.
// ---------------------------------------------------------------------------------------

export class Crane extends Entity {
  readonly collider: Collider;
  input = { x: 0, y: 0 };
  driver: RatId | null = null;
  private pos: V3;
  private netPos: V3;
  private min: V3;
  private max: V3;
  private speed: number;
  private tray: THREE.Group;
  private trolley: THREE.Mesh;
  private cables: THREE.Mesh[] = [];
  private railY: number;
  private beacon: THREE.MeshBasicMaterial;
  private t = 0;
  readonly cam: { yaw: number; pitch: number; dist: number };

  constructor(
    id: string,
    size: Tuple3,
    start: Tuple3,
    bounds: { min: Tuple3; max: Tuple3 },
    opts: { speed?: number; cam?: { yaw: number; pitch: number; dist: number } } = {},
  ) {
    super(id);
    this.pos = v3(...start);
    this.netPos = v3(...start);
    this.min = v3(...bounds.min);
    this.max = v3(...bounds.max);
    this.speed = opts.speed ?? 3.4;
    this.cam = opts.cam ?? { yaw: Math.PI, pitch: 0.18, dist: 13 };
    this.collider = Collider.fromCenter(id, this.pos, v3(size[0] / 2, size[1] / 2, size[2] / 2), 'platform');
    this.collider.owner = this;
    this.colliders.push(this.collider);
    // Dish-rack tray
    this.tray = new THREE.Group();
    const rack = toon(0x8fd1c2);
    const base = new THREE.Mesh(worldBox(...size, 1), rack);
    base.castShadow = base.receiveShadow = true;
    this.tray.add(base);
    for (let i = -2; i <= 2; i++) {
      const tine = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, size[2] * 0.9), toon(0xeef4f2));
      tine.position.set((i / 2.2) * (size[0] / 2), 0.35, 0);
      if (Math.abs(i) === 2) this.tray.add(tine);
    }
    this.beacon = new THREE.MeshBasicMaterial({ color: 0x46f0c8 });
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), this.beacon);
    light.position.set(0, 0.2, size[2] / 2 + 0.05);
    this.tray.add(light);
    this.railY = this.max.y + 3.2;
    const rail = new THREE.Mesh(worldBox(this.max.x - this.min.x + 4, 0.3, 0.5), toon(0x30343c));
    rail.position.set((this.min.x + this.max.x) / 2, this.railY + 0.4, this.pos.z);
    this.trolley = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.5, 0.9), toon(0xf2b134));
    for (const dx of [-1, 1]) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 6), toon(0x222222));
      c.userData.dx = dx * (size[0] / 2 - 0.1);
      this.cables.push(c);
      this.object.add(c);
    }
    this.object.add(this.tray, rail, this.trolley);
    this.place(false);
  }

  center(): V3 {
    return { ...this.pos };
  }

  private place(countDelta: boolean): void {
    if (countDelta) this.collider.moveCenterTo(this.pos);
    else this.collider.placeCenter(this.pos);
    this.tray.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.trolley.position.set(this.pos.x, this.railY, this.pos.z);
    for (const c of this.cables) {
      const len = this.railY - this.pos.y;
      c.scale.y = len;
      c.position.set(this.pos.x + c.userData.dx, this.pos.y + len / 2, this.pos.z);
    }
  }

  onEvent(ev: GameEvent): void {
    if (ev.k !== 'drive') return;
    this.input = { x: clamp(ev.x, -1, 1), y: clamp(ev.y, -1, 1) };
    this.driver = ev.x || ev.y ? ev.rat : this.driver;
  }

  update(dt: number, g: GameAPI): void {
    if (this.driver && g.rats[this.driver].knocked > 0) this.input = { x: 0, y: 0 };
    const tryMove = (dx: number, dy: number): boolean => {
      const nx = clamp(this.pos.x + dx, this.min.x, this.max.x);
      const ny = clamp(this.pos.y + dy, this.min.y, this.max.y);
      const c = this.collider;
      const hx = (c.max.x - c.min.x) / 2;
      const hy = (c.max.y - c.min.y) / 2;
      const hz = (c.max.z - c.min.z) / 2;
      const box = { minX: nx - hx, minY: ny - hy, minZ: this.pos.z - hz, maxX: nx + hx, maxY: ny + hy, maxZ: this.pos.z + hz };
      if (!g.physics.isFree(box, (o) => o.kind === 'static')) return false;
      this.pos = v3(nx, ny, this.pos.z);
      return true;
    };
    const dx = this.input.x * this.speed * dt;
    const dy = this.input.y * this.speed * dt;
    if (dx || dy) {
      if (!tryMove(dx, dy)) {
        tryMove(dx, 0);
        tryMove(0, dy);
      }
    }
    this.place(true);
  }

  visual(dt: number, g: GameAPI): void {
    this.t += dt;
    const moving = !!(this.input.x || this.input.y);
    this.beacon.color.setHex(moving ? (Math.sin(this.t * 12) > 0 ? 0xf2b134 : 0x46f0c8) : 0x46f0c8);
    if (g.isHost) return;
    const k = Math.min(1, dt * 10);
    const d = Math.hypot(this.netPos.x - this.pos.x, this.netPos.y - this.pos.y);
    if (d > 2.5) this.pos = { ...this.netPos };
    else this.pos = v3(this.pos.x + (this.netPos.x - this.pos.x) * k, this.pos.y + (this.netPos.y - this.pos.y) * k, this.pos.z);
    this.place(true);
  }

  getState() {
    return { p: [round3(this.pos.x), round3(this.pos.y)], i: [this.input.x, this.input.y] };
  }
  setState(s: { p: [number, number]; i: [number, number] }): void {
    this.netPos = v3(s.p[0], s.p[1], this.pos.z);
    this.input = { x: s.i[0], y: s.i[1] };
  }
}

/** Is any rat standing inside this box? (helper for level logic) */
export function anyRatIn(g: GameAPI, min: Tuple3, max: Tuple3): boolean {
  return RAT_IDS.some((id) => g.rats[id].knocked <= 0 && ratIn(g.rats[id], v3(...min), v3(...max)));
}

/** Keeps targets switched to whatever `check` says, every tick (e.g. fan on = button OR lever). */
export class Gate extends Entity {
  private value: boolean | null = null;
  constructor(
    id: string,
    readonly check: (g: GameAPI) => boolean,
    readonly targets: string[],
  ) {
    super(id);
  }
  update(_dt: number, g: GameAPI): void {
    const v = this.check(g);
    if (v === this.value) return;
    this.value = v;
    for (const t of this.targets) g.activate(t, v);
  }
}
