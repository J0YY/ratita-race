import * as THREE from 'three';
import { Collider, bodyBox, boxOverlaps, v3, type V3 } from '../core/physics';
import { RAT_IDS, RAT_NAMES, type GameEvent, type GadgetId, type RatId } from '../core/types';
import { approach, clamp, round3 } from '../core/util';
import type { Rat } from '../sim/rat';
import { Entity, near, type GameAPI, type Interaction, type Speaker } from './entity';
import { basic, labelTexture, stickyNoteTexture, textSprite, toon, toonUnique } from '../render/materials';
import { worldBox, type Tuple3 } from './builder';
import { makeFizzCan, makeSriracha } from '../render/ratModel';

const ratOverlapsBox = (rat: Rat, min: V3, max: V3): boolean => boxOverlaps(bodyBox(rat.body), { min, max } as Collider);

// ---------------------------------------------------------------------------------------
// Mover: a box that slides between a closed and open position (doors, drawers, bridges).
// ---------------------------------------------------------------------------------------

export interface MoverOpts {
  speed?: number; // fraction of travel per second
  latch?: boolean; // once open, stays open
  mesh?: THREE.Object3D;
  mat?: THREE.Material;
  sound?: boolean;
  /** Initial state. */
  open?: boolean;
  oneWay?: boolean;
}

export class Mover extends Entity {
  t = 0;
  target = 0;
  private netT = 0;
  readonly collider: Collider;
  readonly visualObj: THREE.Object3D;
  private closedCenter: V3;
  private speed: number;
  private latch: boolean;
  private sound: boolean;
  private lastT = 0;

  constructor(
    id: string,
    min: Tuple3,
    max: Tuple3,
    readonly offset: Tuple3,
    opts: MoverOpts = {},
  ) {
    super(id);
    this.collider = new Collider(id, v3(...min), v3(...max), 'platform');
    this.collider.owner = this;
    this.collider.oneWay = !!opts.oneWay;
    this.colliders.push(this.collider);
    this.closedCenter = this.collider.center;
    this.speed = opts.speed ?? 0.8;
    this.latch = opts.latch ?? true;
    this.sound = opts.sound ?? true;
    if (opts.mesh) this.visualObj = opts.mesh;
    else {
      const m = new THREE.Mesh(worldBox(max[0] - min[0], max[1] - min[1], max[2] - min[2]), opts.mat ?? toon(0x999999));
      m.castShadow = m.receiveShadow = true;
      this.visualObj = m;
    }
    this.object.add(this.visualObj);
    if (opts.open) this.t = this.target = this.netT = 1;
    this.apply(false);
  }

  activate(on: boolean, g: GameAPI): void {
    if (this.latch && this.target === 1) return;
    const next = on ? 1 : 0;
    if (next !== this.target && this.sound) g.fx({ fx: 'sound', s: 'door', p: [this.closedCenter.x, this.closedCenter.y, this.closedCenter.z] });
    this.target = next;
  }

  private apply(countDelta: boolean): void {
    const c = v3(this.closedCenter.x + this.offset[0] * this.t, this.closedCenter.y + this.offset[1] * this.t, this.closedCenter.z + this.offset[2] * this.t);
    if (countDelta) this.collider.moveCenterTo(c);
    else this.collider.placeCenter(c);
    this.visualObj.position.set(c.x, c.y, c.z);
  }

  update(dt: number): void {
    this.t = approach(this.t, this.target, this.speed * dt);
    this.apply(true);
  }

  visual(dt: number, g: GameAPI): void {
    if (g.isHost) return;
    this.t = approach(this.t, this.netT, this.speed * dt * 1.1);
    if (this.t !== this.lastT) this.apply(true);
    this.lastT = this.t;
  }

  getState() {
    return { t: round3(this.t), g: this.target };
  }
  setState(s: { t: number; g: number }): void {
    this.netT = s.t;
    this.target = s.g;
    if (Math.abs(this.netT - this.t) > 0.3) this.t = this.netT;
  }
  presolve(): void {
    this.t = this.target = this.netT = 1;
    this.apply(false);
  }
}

// ---------------------------------------------------------------------------------------
// PathPlatform: ping-pongs between two points (ice cubes, the spice-rack lift).
// ---------------------------------------------------------------------------------------

export class PathPlatform extends Entity {
  t = 0;
  dir = 1;
  wait = 0;
  enabled: boolean;
  readonly collider: Collider;
  readonly mesh: THREE.Object3D;
  private a: V3;
  private b: V3;

  constructor(
    id: string,
    size: Tuple3,
    a: Tuple3,
    b: Tuple3,
    private travel: number, // seconds per leg
    private pause: number,
    opts: { enabled?: boolean; mesh?: THREE.Object3D; mat?: THREE.Material; phase?: number; tag?: string } = {},
  ) {
    super(id);
    this.a = v3(...a);
    this.b = v3(...b);
    this.enabled = opts.enabled ?? true;
    this.collider = Collider.fromCenter(id, this.a, v3(size[0] / 2, size[1] / 2, size[2] / 2), 'platform');
    this.collider.owner = this;
    this.collider.tag = opts.tag;
    this.colliders.push(this.collider);
    if (opts.mesh) this.mesh = opts.mesh;
    else {
      const m = new THREE.Mesh(worldBox(...size), opts.mat ?? toon(0xcccccc));
      m.castShadow = m.receiveShadow = true;
      this.mesh = m;
    }
    this.object.add(this.mesh);
    if (opts.phase) {
      this.t = opts.phase % 1;
    }
    this.place(false);
  }

  private pos(): V3 {
    const u = (1 - Math.cos(this.t * Math.PI)) / 2; // ease in/out
    return v3(this.a.x + (this.b.x - this.a.x) * u, this.a.y + (this.b.y - this.a.y) * u, this.a.z + (this.b.z - this.a.z) * u);
  }

  private place(countDelta: boolean): void {
    const p = this.pos();
    if (countDelta) this.collider.moveCenterTo(p);
    else this.collider.placeCenter(p);
    this.mesh.position.set(p.x, p.y, p.z);
  }

  private sim(dt: number): void {
    if (!this.enabled) return;
    if (this.wait > 0) {
      this.wait -= dt;
      return;
    }
    this.t += (this.dir * dt) / this.travel;
    if (this.t >= 1) {
      this.t = 1;
      this.dir = -1;
      this.wait = this.pause;
    } else if (this.t <= 0) {
      this.t = 0;
      this.dir = 1;
      this.wait = this.pause;
    }
    this.place(true);
  }

  activate(on: boolean, g: GameAPI): void {
    if (on && !this.enabled) g.fx({ fx: 'sound', s: 'door', p: [this.a.x, this.a.y, this.a.z] });
    this.enabled = on;
  }

  update(dt: number): void {
    this.sim(dt);
  }

  // Guests run the same deterministic motion; host snapshots correct drift.
  visual(dt: number, g: GameAPI): void {
    if (!g.isHost) this.sim(dt);
  }

  getState() {
    return { t: round3(this.t), d: this.dir, w: round3(this.wait), e: this.enabled ? 1 : 0 };
  }
  setState(s: { t: number; d: number; w: number; e: number }): void {
    this.enabled = !!s.e;
    if (Math.abs(s.t - this.t) > 0.03 || s.d !== this.dir) {
      this.t = s.t;
      this.dir = s.d;
      this.wait = s.w;
      this.place(true);
    }
  }
  presolve(): void {
    this.enabled = true;
  }
}

// ---------------------------------------------------------------------------------------
// Lever
// ---------------------------------------------------------------------------------------

export class Lever extends Entity {
  on = false;
  pulledAt = -100;
  private handle = new THREE.Group();
  private angle = -0.6;
  private label: string;

  constructor(
    id: string,
    readonly at: Tuple3,
    readonly targets: string[],
    readonly mode: 'latch' | 'toggle' | 'momentary' = 'latch',
    opts: { yaw?: number; label?: string; color?: number; peek?: Tuple3 } = {},
  ) {
    super(id);
    this.label = opts.label ?? 'Pull lever';
    this.peekAt = opts.peek;
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.3, 0.5), toon(0x5b6270));
    base.position.y = 0.15;
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 8), toon(0xb8bec8));
    stick.position.y = 0.5;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), toon(opts.color ?? 0xe8443a));
    knob.position.y = 1.0;
    this.handle.add(stick, knob);
    this.handle.position.y = 0.25;
    this.object.add(base, this.handle);
    this.object.position.set(...at);
    this.object.rotation.y = opts.yaw ?? 0;
    this.object.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  }

  interactionFor(rat: Rat): Interaction | null {
    if (this.mode === 'latch' && this.on) return null;
    const d = near(rat, v3(...this.at), 1.4);
    if (d === null) return null;
    return { action: 'interact', kind: 'interact', label: this.label, target: this.id, dist: d, peek: this.peekAt };
  }
  private peekAt?: Tuple3;

  onEvent(ev: GameEvent, g: GameAPI): void {
    if (ev.k !== 'interact') return;
    const rat = g.rats[ev.rat];
    if (near(rat, v3(...this.at), 1.8) === null) return;
    if (this.mode === 'latch' && this.on) return;
    this.on = this.mode === 'toggle' ? !this.on : true;
    this.pulledAt = g.time;
    g.fx({ fx: 'sound', s: 'lever', p: this.at });
    for (const t of this.targets) g.activate(t, this.on, ev.rat);
  }

  update(_dt: number, g: GameAPI): void {
    if (this.mode === 'momentary' && this.on && g.time - this.pulledAt > 0.8) {
      this.on = false;
      for (const t of this.targets) g.activate(t, false);
    }
  }

  visual(dt: number): void {
    const target = this.on ? 0.6 : -0.6;
    this.angle += (target - this.angle) * Math.min(1, dt * 12);
    this.handle.rotation.x = this.angle;
  }

  getState() {
    return { on: this.on ? 1 : 0, p: round3(this.pulledAt) };
  }
  setState(s: { on: number; p: number }): void {
    this.on = !!s.on;
    this.pulledAt = s.p;
  }
  presolve(): void {
    if (this.mode !== 'momentary') this.on = true;
  }
}

// ---------------------------------------------------------------------------------------
// Pressure plate: pressed while any rat (human, parked or echo) stands on it.
// ---------------------------------------------------------------------------------------

export class PressurePlate extends Entity {
  pressed = false;
  private top: THREE.Mesh;
  private ring: THREE.Mesh;
  private depth = 0;
  private min: V3;
  private max: V3;

  constructor(
    id: string,
    readonly at: Tuple3,
    readonly size: number,
    readonly targets: string[] = [],
  ) {
    super(id);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.6, size * 0.62, 0.12, 24), toon(0x3a3f4a));
    base.position.y = 0.06;
    this.top = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.5, size * 0.52, 0.12, 24), toonUnique(0xf2b134));
    this.top.position.y = 0.16;
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(size * 0.56, 0.04, 6, 32), basic(0xffffff, { transparent: true, opacity: 0.4 }));
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.14;
    this.object.add(base, this.top, this.ring);
    this.object.position.set(...at);
    this.min = v3(at[0] - size * 0.5, at[1] - 0.1, at[2] - size * 0.5);
    this.max = v3(at[0] + size * 0.5, at[1] + 0.5, at[2] + size * 0.5);
  }

  update(_dt: number, g: GameAPI): void {
    let p = false;
    for (const id of RAT_IDS) {
      const r = g.rats[id];
      if (r.knocked > 0) continue;
      if (ratOverlapsBox(r, this.min, this.max)) p = true;
    }
    // Heavy things (crates) hold plates down too.
    if (!p && g.physics.query({ minX: this.min.x, minY: this.min.y, minZ: this.min.z, maxX: this.max.x, maxY: this.max.y, maxZ: this.max.z }, (c) => c.tag === 'heavy').length) p = true;
    if (p !== this.pressed) {
      this.pressed = p;
      g.fx({ fx: 'sound', s: 'lever', p: this.at });
      for (const t of this.targets) g.activate(t, p);
    }
  }

  visual(dt: number): void {
    this.depth += ((this.pressed ? -0.08 : 0) - this.depth) * Math.min(1, dt * 15);
    this.top.position.y = 0.16 + this.depth;
    (this.top.material as THREE.MeshToonMaterial).color.setHex(this.pressed ? 0x5ad17a : 0xf2b134);
    this.ring.visible = !this.pressed;
  }

  getState() {
    return this.pressed ? 1 : 0;
  }
  setState(s: number): void {
    this.pressed = !!s;
  }
}

// ---------------------------------------------------------------------------------------
// Hack panel: Boba's thing. Arrow-sequence minigame on her screen; on success → targets.
// ---------------------------------------------------------------------------------------

export class HackPanel extends Entity {
  done = false;
  enabled = true;
  private screen: THREE.Mesh;
  private screenMat: THREE.MeshBasicMaterial;
  private t = 0;

  constructor(
    id: string,
    readonly at: Tuple3,
    readonly targets: string[],
    opts: {
      yaw?: number;
      reusable?: boolean;
      length?: number;
      enabled?: boolean;
      /** Where the camera swings to show what the hack did. */
      peek?: Tuple3;
      /** Told to both players when it works. */
      message?: string;
      /** Hacking this panel hands Boba the controls of this machine. */
      drive?: string;
      driveLabel?: string;
    } = {},
  ) {
    super(id);
    this.peek = opts.peek;
    this.message = opts.message;
    this.drive = opts.drive;
    this.driveLabel = opts.driveLabel ?? 'Take the controls';
    this.reusable = opts.reusable ?? false;
    this.length = opts.length ?? 4;
    this.enabled = opts.enabled ?? true;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.25), toon(0x2b2f3a));
    box.position.y = 0.55;
    this.screenMat = new THREE.MeshBasicMaterial({ color: 0x46f0c8 });
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.5), this.screenMat);
    this.screen.position.set(0, 0.7, 0.13);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), basic(0xff4060));
    led.position.set(0.3, 0.25, 0.13);
    this.object.add(box, this.screen, led);
    this.object.position.set(...at);
    this.object.rotation.y = opts.yaw ?? 0;
    this.object.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  }
  readonly reusable: boolean;
  readonly length: number;
  readonly peek?: Tuple3;
  readonly message?: string;
  readonly drive?: string;
  private driveLabel: string;

  interactionFor(rat: Rat): Interaction | null {
    if (rat.id !== 'boba' || !this.enabled) return null;
    // Machines stay unlocked once hacked: after that it's just "take the controls".
    if (this.drive && this.done) {
      const d = near(rat, v3(...this.at), 1.5);
      return d === null ? null : { action: 'ability', kind: 'drive', label: this.driveLabel, target: this.id, drive: this.drive, dist: d };
    }
    if (this.done && !this.reusable) return null;
    const d = near(rat, v3(...this.at), 1.5);
    if (d === null) return null;
    return { action: 'ability', kind: 'hack', label: 'Hack', target: this.id, hackLength: this.length, dist: d, peek: this.peek, drive: this.drive };
  }

  onEvent(ev: GameEvent, g: GameAPI): void {
    if (ev.k !== 'hack' || !this.enabled || (this.done && !this.reusable)) return;
    this.done = true;
    g.fx({ fx: 'burst', s: 'hack', p: [this.at[0], this.at[1] + 0.8, this.at[2]], n: 24 });
    g.fx({ fx: 'sound', s: 'hackOk', p: this.at });
    if (this.message) g.fx({ fx: 'toast', s: this.message, n: 3.5 });
    for (const t of this.targets) g.activate(t, true, ev.rat);
  }

  activate(on: boolean): void {
    this.enabled = on;
    if (on && this.reusable) this.done = false;
  }

  visual(dt: number): void {
    this.t += dt;
    const ok = this.done && !this.reusable;
    const col = !this.enabled ? 0x444a55 : ok ? 0x5ad17a : 0x46f0c8;
    this.screenMat.color.setHex(col);
    if (this.enabled && !ok) this.screenMat.color.multiplyScalar(0.75 + Math.sin(this.t * 5) * 0.25);
  }

  getState() {
    return { d: this.done ? 1 : 0, e: this.enabled ? 1 : 0 };
  }
  setState(s: { d: number; e: number }): void {
    this.done = !!s.d;
    this.enabled = !!s.e;
  }
  presolve(): void {
    if (!this.reusable) this.done = true;
  }
}

// ---------------------------------------------------------------------------------------
// Chewable: cardboard, zip ties, string. Sourdough holds ability to gnaw through.
// ---------------------------------------------------------------------------------------

export class Chewable extends Entity {
  gone = false;
  readonly collider: Collider;
  private mesh: THREE.Object3D;
  private center: V3;

  constructor(id: string, min: Tuple3, max: Tuple3, mesh?: THREE.Object3D, readonly label = 'Chew') {
    super(id);
    this.collider = new Collider(id, v3(...min), v3(...max));
    this.colliders.push(this.collider);
    this.center = this.collider.center;
    if (mesh) this.mesh = mesh;
    else {
      const m = new THREE.Mesh(worldBox(max[0] - min[0], max[1] - min[1], max[2] - min[2], 2), toon(0xc9a06a));
      m.position.set(this.center.x, this.center.y, this.center.z);
      m.castShadow = m.receiveShadow = true;
      this.mesh = m;
    }
    this.object.add(this.mesh);
  }

  interactionFor(rat: Rat): Interaction | null {
    if (this.gone || rat.id !== 'sourdough') return null;
    const c = this.collider;
    // Distance from rat to the box surface (xz)
    const dx = Math.max(c.min.x - rat.pos.x, 0, rat.pos.x - c.max.x);
    const dz = Math.max(c.min.z - rat.pos.z, 0, rat.pos.z - c.max.z);
    const d = Math.hypot(dx, dz);
    if (d > 1.2 || rat.pos.y > c.max.y || rat.pos.y + rat.body.h < c.min.y) return null;
    return { action: 'ability', kind: 'chew', label: this.label, target: this.id, hold: 0.9, dist: d };
  }

  onEvent(ev: GameEvent, g: GameAPI): void {
    if (ev.k !== 'chew' || this.gone) return;
    this.setGone(true);
    g.fx({ fx: 'burst', s: 'crumbs', p: [this.center.x, this.center.y, this.center.z], n: 40 });
    g.fx({ fx: 'sound', s: 'chewDone', p: [this.center.x, this.center.y, this.center.z] });
  }

  private setGone(v: boolean): void {
    this.gone = v;
    this.collider.enabled = !v;
    this.mesh.visible = !v;
  }

  getState() {
    return this.gone ? 1 : 0;
  }
  setState(s: number): void {
    if (!!s !== this.gone) this.setGone(!!s);
  }
  presolve(): void {
    this.setGone(true);
  }
}

// ---------------------------------------------------------------------------------------
// Meltable: butter, candle wax. Sriracha heat melts it.
// ---------------------------------------------------------------------------------------

export class Meltable extends Entity {
  heatLevel = 0;
  melted = false;
  readonly collider: Collider;
  private mesh: THREE.Mesh;
  private puddle: THREE.Mesh;
  private baseY: number;
  private h: number;

  constructor(
    id: string,
    min: Tuple3,
    max: Tuple3,
    color: number,
    private needed = 2.2, // seconds of heat
    private kind: 'butter' | 'wax' = 'butter',
  ) {
    super(id);
    this.collider = new Collider(id, v3(...min), v3(...max));
    this.colliders.push(this.collider);
    const w = max[0] - min[0];
    const d = max[2] - min[2];
    this.h = max[1] - min[1];
    this.baseY = min[1];
    this.mesh = new THREE.Mesh(worldBox(w, this.h, d, 2), toonUnique(color));
    this.mesh.position.set((min[0] + max[0]) / 2, min[1] + this.h / 2, (min[2] + max[2]) / 2);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.puddle = new THREE.Mesh(new THREE.CylinderGeometry(Math.max(w, d) * 0.7, Math.max(w, d) * 0.75, 0.05, 24), toon(color));
    this.puddle.position.set(this.mesh.position.x, min[1] + 0.03, this.mesh.position.z);
    this.puddle.visible = false;
    this.object.add(this.mesh, this.puddle);
  }

  hitBox() {
    return this.melted ? null : { min: this.collider.min, max: this.collider.max };
  }

  heat(amount: number, g: GameAPI): void {
    if (this.melted) return;
    this.heatLevel += amount;
    if (Math.random() < 0.3) {
      const c = this.collider.center;
      g.particles.burst(this.kind, v3(c.x + (Math.random() - 0.5), this.collider.max.y, c.z + (Math.random() - 0.5)), 2);
    }
    if (this.heatLevel >= this.needed) {
      this.melted = true;
      this.collider.enabled = false;
      const c = this.collider.center;
      g.fx({ fx: 'burst', s: this.kind, p: [c.x, c.y, c.z], n: 50 });
      g.fx({ fx: 'sound', s: 'melt', p: [c.x, c.y, c.z] });
    }
  }

  update(dt: number): void {
    if (!this.melted) this.heatLevel = Math.max(0, this.heatLevel - dt * 0.15); // cools slowly
  }

  visual(dt: number): void {
    const f = this.melted ? 0 : 1 - clamp(this.heatLevel / this.needed, 0, 1) * 0.55;
    const cur = this.mesh.scale.y;
    const next = cur + (f - cur) * Math.min(1, dt * 6);
    this.mesh.scale.set(1, Math.max(0.001, next), 1);
    this.mesh.position.y = this.baseY + (this.h * next) / 2;
    this.mesh.visible = next > 0.02;
    this.puddle.visible = this.melted || this.heatLevel > 0.1;
    const glow = clamp(this.heatLevel / this.needed, 0, 1);
    (this.mesh.material as THREE.MeshToonMaterial).emissive.setRGB(glow * 0.5, glow * 0.15, 0);
    this.collider.enabled = !this.melted;
  }

  getState() {
    return { h: round3(this.heatLevel), m: this.melted ? 1 : 0 };
  }
  setState(s: { h: number; m: number }): void {
    this.heatLevel = s.h;
    this.melted = !!s.m;
  }
  presolve(): void {
    this.melted = true;
    this.heatLevel = this.needed;
    this.collider.enabled = false;
  }
}

// ---------------------------------------------------------------------------------------
// Pedestal: where each rat picks up their gadget.
// ---------------------------------------------------------------------------------------

export class Pedestal extends Entity {
  taken = false;
  private tag: THREE.Sprite;
  private prop: THREE.Object3D;
  private t = 0;

  constructor(
    id: string,
    readonly at: Tuple3,
    readonly forRat: RatId,
    readonly gadget: GadgetId,
  ) {
    super(id);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.7, 0.5, 20), toon(0xf0ece4));
    plinth.position.y = 0.25;
    plinth.receiveShadow = plinth.castShadow = true;
    this.prop = gadget === 'sriracha' ? makeSriracha() : makeFizzCan();
    this.prop.rotation.set(0, 0, 0);
    this.prop.position.y = 1.2;
    this.prop.scale.setScalar(1.3);
    this.tag = textSprite(`${RAT_NAMES[forRat]}'s`, { bg: 'rgba(20,20,30,0.75)', size: 40, scale: 0.005 });
    this.tag.position.y = 2.1;
    (this.tag.material as THREE.SpriteMaterial).depthTest = true;
    this.object.add(plinth, this.prop, this.tag);
    this.object.position.set(...at);
  }

  /** Owner side: a local rat walked into it. */
  tryPickup(rat: Rat, g: GameAPI): boolean {
    if (this.taken || rat.id !== this.forRat || rat.hasGadget) return false;
    if (near(rat, v3(...this.at), 1.1, 2) === null) return false;
    rat.hasGadget = true;
    this.taken = true; // optimistic; host confirms
    g.sound('pickup', rat.pos);
    return true;
  }

  onEvent(ev: GameEvent, g: GameAPI): void {
    if (ev.k !== 'pickup') return;
    this.taken = true;
    g.fx({ fx: 'burst', s: 'sparkle', p: [this.at[0], this.at[1] + 1.2, this.at[2]], n: 30 });
  }

  visual(dt: number): void {
    this.t += dt;
    this.prop.visible = !this.taken;
    this.tag.visible = !this.taken;
    this.prop.rotation.y += dt * 1.5;
    this.prop.position.y = 1.2 + Math.sin(this.t * 2) * 0.12;
  }

  getState() {
    return this.taken ? 1 : 0;
  }
  setState(s: number): void {
    this.taken = !!s;
  }
  presolve(): void {
    this.taken = true;
  }
}

// ---------------------------------------------------------------------------------------
// Hazard volume: cold brew, sink water, puddles. Knocks out rats that touch it.
// ---------------------------------------------------------------------------------------

export class Hazard extends Entity {
  enabled = true;
  readonly min: V3;
  readonly max: V3;
  private mesh: THREE.Mesh | null = null;
  private t = 0;

  constructor(
    id: string,
    min: Tuple3,
    max: Tuple3,
    readonly message: string,
    opts: { color?: number; opacity?: number; surface?: boolean; flow?: [number, number] } = {},
  ) {
    super(id);
    this.min = v3(...min);
    this.max = v3(...max);
    if (opts.color !== undefined) {
      const w = max[0] - min[0];
      const d = max[2] - min[2];
      const h = opts.surface ? 0.05 : max[1] - min[1];
      const tex = makeLiquidTexture(opts.color);
      tex.repeat.set(Math.max(1, w / 3), Math.max(1, d / 3));
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: opts.opacity ?? 0.92 });
      this.mesh = new THREE.Mesh(opts.surface ? new THREE.BoxGeometry(w, h, d) : worldBox(w, h, d), mat);
      this.mesh.position.set((min[0] + max[0]) / 2, opts.surface ? max[1] - 0.2 : (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
      this.mesh.receiveShadow = true;
      this.object.add(this.mesh);
      this.flow = opts.flow ?? [0, 0.3];
    }
  }
  private flow: [number, number] = [0, 0];

  hurts(rat: Rat): boolean {
    return this.enabled && ratOverlapsBox(rat, this.min, this.max);
  }

  unsafe(rat: Rat): boolean {
    return ratOverlapsBox(rat, this.min, this.max);
  }

  activate(on: boolean): void {
    this.enabled = on;
  }

  visual(dt: number): void {
    this.t += dt;
    if (!this.mesh) return;
    const tex = (this.mesh.material as THREE.MeshBasicMaterial).map!;
    tex.offset.x += this.flow[0] * dt;
    tex.offset.y += this.flow[1] * dt;
    const targetY = this.enabled ? 1 : 0.02;
    this.mesh.scale.y += (targetY - this.mesh.scale.y) * Math.min(1, dt * 2);
    this.mesh.visible = this.mesh.scale.y > 0.05;
  }

  getState() {
    return this.enabled ? 1 : 0;
  }
  setState(s: number): void {
    this.enabled = !!s;
  }
}

function makeLiquidTexture(color: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const col = new THREE.Color(color);
  g.fillStyle = `#${col.getHexString()}`;
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 30; i++) {
    g.strokeStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.12})`;
    g.lineWidth = 2;
    g.beginPath();
    const y = Math.random() * 128;
    g.moveTo(0, y);
    g.bezierCurveTo(40, y - 8, 80, y + 8, 128, y);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------------------
// Flame: stove burners (timed) or a flame wall (put out with fizz spray).
// ---------------------------------------------------------------------------------------

export class Flame extends Entity {
  on = true;
  wetTimer = 0;
  private flames: THREE.Mesh[] = [];
  private light: THREE.PointLight;
  readonly min: V3;
  readonly max: V3;
  private t = 0;
  private scale = 1;

  constructor(
    id: string,
    min: Tuple3,
    max: Tuple3,
    readonly mode: { kind: 'cycle'; period: number; onFor: number; offset: number } | { kind: 'wall'; relight: number },
  ) {
    super(id);
    this.min = v3(...min);
    this.max = v3(...max);
    const w = max[0] - min[0];
    const d = max[2] - min[2];
    const h = max[1] - min[1];
    const n = Math.max(2, Math.round((w * d) / 0.8));
    const outer = toon(0xff6a1f, { emissive: 0xff3a00, emissiveIntensity: 0.9 });
    const inner = toon(0xffd34f, { emissive: 0xffb000, emissiveIntensity: 1 });
    for (let i = 0; i < n; i++) {
      const fx = min[0] + Math.random() * w;
      const fz = min[2] + Math.random() * d;
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.28, h, 8), i % 3 === 0 ? inner : outer);
      f.position.set(fx, min[1] + h / 2, fz);
      f.userData.phase = Math.random() * 10;
      f.userData.h = h;
      this.flames.push(f);
      this.object.add(f);
    }
    this.light = new THREE.PointLight(0xff7a2a, 4, 6, 1.5);
    this.light.position.set((min[0] + max[0]) / 2, min[1] + h * 0.6, (min[2] + max[2]) / 2);
    this.object.add(this.light);
  }

  hitBox() {
    return this.mode.kind === 'wall' && this.on ? { min: this.min, max: this.max } : null;
  }

  wet(amount: number, g: GameAPI): void {
    if (this.mode.kind !== 'wall') return;
    if (this.on) {
      this.wetTimer += amount;
      if (this.wetTimer > 0.6) {
        this.on = false;
        this.wetTimer = this.mode.relight;
        const c = v3((this.min.x + this.max.x) / 2, this.min.y + 0.5, (this.min.z + this.max.z) / 2);
        g.fx({ fx: 'burst', s: 'steam', p: [c.x, c.y, c.z], n: 40 });
        g.fx({ fx: 'sound', s: 'steam', p: [c.x, c.y, c.z] });
      }
    } else this.wetTimer = Math.max(this.wetTimer, this.mode.relight * 0.6);
  }

  update(dt: number, g: GameAPI): void {
    if (this.mode.kind === 'cycle') {
      const ph = (g.time + this.mode.offset) % this.mode.period;
      this.on = ph < this.mode.onFor;
    } else if (!this.on) {
      this.wetTimer -= dt;
      if (this.wetTimer <= 0) {
        this.on = true;
        this.wetTimer = 0;
      }
    } else this.wetTimer = Math.max(0, this.wetTimer - dt * 0.4); // dries slower than the spray soaks
  }

  unsafe(rat: Rat): boolean {
    // Cycling burners and relighting walls: never drop a rat in the flame volume.
    return ratOverlapsBox(rat, v3(this.min.x - 0.3, this.min.y - 0.4, this.min.z - 0.3), v3(this.max.x + 0.3, this.max.y, this.max.z + 0.3));
  }

  hurts(rat: Rat): boolean {
    if (!this.on || this.scale < 0.6) return false;
    return ratOverlapsBox(rat, this.min, v3(this.max.x, this.min.y + (this.max.y - this.min.y) * this.scale, this.max.z));
  }

  visual(dt: number, g: GameAPI): void {
    this.t += dt;
    // Guests predict cycle burners locally from the shared schedule.
    if (!g.isHost && this.mode.kind === 'cycle') {
      const ph = (g.time + this.mode.offset) % this.mode.period;
      this.on = ph < this.mode.onFor;
    }
    // Warning flicker shortly before a cycle burner ignites
    let warn = false;
    if (this.mode.kind === 'cycle') {
      const ph = (g.time + this.mode.offset) % this.mode.period;
      warn = !this.on && ph > this.mode.period - 0.5;
    }
    const target = this.on ? 1 : warn ? 0.18 : 0;
    this.scale += (target - this.scale) * Math.min(1, dt * (this.on ? 14 : 8));
    for (const f of this.flames) {
      const flick = 0.85 + Math.sin(this.t * 18 + f.userData.phase) * 0.15;
      const s = Math.max(0.001, this.scale * flick);
      f.scale.set(s * 0.9 + 0.1 * this.scale, s, s * 0.9 + 0.1 * this.scale);
      f.position.y = this.min.y + (f.userData.h * s) / 2;
      f.visible = s > 0.02;
    }
    this.light.intensity = this.scale * 4;
    if (this.on && Math.random() < 0.3) {
      const p = v3(this.min.x + Math.random() * (this.max.x - this.min.x), this.min.y + 0.3, this.min.z + Math.random() * (this.max.z - this.min.z));
      g.particles.burst('fire', p, 1);
    }
  }

  getState() {
    return { on: this.on ? 1 : 0, w: round3(this.wetTimer) };
  }
  setState(s: { on: number; w: number }): void {
    if (this.mode.kind === 'wall') this.on = !!s.on;
    this.wetTimer = s.w;
  }
}

// ---------------------------------------------------------------------------------------
// Checkpoint: a toothpick flag. Reaching it saves progress to the Nest.
// ---------------------------------------------------------------------------------------

export class Checkpoint extends Entity {
  reached = false;
  /** When the "wait for me" cap is hit, the checkpoint becomes a wall. */
  blocked = false;
  readonly min: V3;
  readonly max: V3;
  readonly blocker: Collider;
  private flag: THREE.Mesh;
  private flagMat: THREE.MeshToonMaterial;
  private wave = 0;
  private barrier: THREE.Mesh;

  constructor(
    id: string,
    readonly index: number,
    readonly title: string,
    min: Tuple3,
    max: Tuple3,
    readonly spawns: Record<RatId, Tuple3>,
    readonly spawnYaw = Math.PI / 2,
    flagAt?: Tuple3,
  ) {
    super(id);
    this.min = v3(...min);
    this.max = v3(...max);
    this.blocker = new Collider(`${id}:blocker`, v3(...min), v3(...max));
    this.blocker.enabled = false;
    this.colliders.push(this.blocker);
    const pick = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6), toon(0xe3c48f));
    pick.position.y = 1.3;
    this.flagMat = toonUnique(0xff5d73);
    this.flagMat.side = THREE.DoubleSide;
    this.flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.55, 6, 1), this.flagMat);
    this.flag.position.set(0.47, 2.25, 0);
    const g = new THREE.Group();
    g.add(pick, this.flag);
    const f = flagAt ?? spawns.sourdough;
    g.position.set(f[0], f[1], f[2] - 1.2);
    this.object.add(g);
    this.barrier = new THREE.Mesh(
      worldBox(max[0] - min[0], max[1] - min[1], max[2] - min[2]),
      new THREE.MeshBasicMaterial({ color: 0x9ef0ff, transparent: true, opacity: 0.18, depthWrite: false }),
    );
    this.barrier.position.copy(new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2));
    this.barrier.visible = false;
    this.object.add(this.barrier);
  }

  setBlocked(on: boolean): void {
    this.blocked = on;
    this.blocker.enabled = on;
    this.barrier.visible = on;
  }

  contains(rat: Rat): boolean {
    return ratOverlapsBox(rat, this.min, this.max);
  }

  visual(dt: number): void {
    this.wave += dt * 4;
    const pos = this.flag.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + 0.45;
      pos.setZ(i, Math.sin(this.wave + x * 5) * 0.08 * x);
    }
    pos.needsUpdate = true;
    this.flagMat.color.setHex(this.reached ? 0x5ad17a : 0xff5d73);
  }
}

// ---------------------------------------------------------------------------------------
// Badge: per-player collectible ("Rat Badges"). Some are only visible in sense view.
// ---------------------------------------------------------------------------------------

export class Badge extends Entity {
  collected = false;
  private card: THREE.Group;
  private t = Math.random() * 10;

  constructor(
    id: string,
    readonly at: Tuple3,
    readonly title: string,
    readonly layer = 0,
  ) {
    super(id);
    this.localOnly = true;
    this.card = new THREE.Group();
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.75, 0.05), toon(0xffffff, { map: labelTexture('🐀', '#2f7fe0', '#ffffff', 'OMNIVEX') }));
    const clip = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.025, 6, 12), toon(0xcccccc));
    clip.position.y = 0.42;
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 10), basic(0x9ef0ff, { transparent: true, opacity: 0.18, depthWrite: false }));
    this.card.add(front, clip, glow);
    this.card.position.set(...at);
    this.object.add(this.card);
    if (layer) this.card.traverse((o) => o.layers.set(layer));
  }

  tryCollect(rat: Rat): boolean {
    if (this.collected) return false;
    if (near(rat, v3(this.at[0], this.at[1] - 0.6, this.at[2]), 0.9, 1.2) === null) return false;
    this.setCollected(true);
    return true;
  }

  setCollected(v: boolean): void {
    this.collected = v;
    this.card.visible = !v;
  }

  visual(dt: number): void {
    this.t += dt;
    this.card.rotation.y += dt * 2;
    this.card.position.y = this.at[1] + Math.sin(this.t * 2.5) * 0.15;
  }
}

// ---------------------------------------------------------------------------------------
// Logic gates: combine inputs (plates, levers) into one output.
// ---------------------------------------------------------------------------------------

export class Logic extends Entity {
  fired = false;
  private held = 0;
  progress = 0;

  constructor(
    id: string,
    readonly check: (g: GameAPI) => boolean,
    readonly targets: string[],
    readonly holdTime = 0,
    readonly onFire?: (g: GameAPI) => void,
  ) {
    super(id);
  }

  update(dt: number, g: GameAPI): void {
    if (this.fired) return;
    if (this.check(g)) {
      this.held += dt;
      if (this.held >= this.holdTime) {
        this.fired = true;
        for (const t of this.targets) g.activate(t, true);
        this.onFire?.(g);
      }
    } else this.held = 0;
    this.progress = this.holdTime ? clamp(this.held / this.holdTime, 0, 1) : 0;
  }

  getState() {
    return { f: this.fired ? 1 : 0, p: round3(this.progress) };
  }
  setState(s: { f: number; p: number }): void {
    this.fired = !!s.f;
    this.progress = s.p;
  }
  presolve(): void {
    this.fired = true;
  }
}

// ---------------------------------------------------------------------------------------
// Dialogue trigger: plays lines once when any rat enters. Evaluated on every machine.
// ---------------------------------------------------------------------------------------

export class DialogueTrigger extends Entity {
  done = false;
  constructor(
    id: string,
    readonly min: Tuple3,
    readonly max: Tuple3,
    readonly lines: [Speaker, string][],
    readonly onlyRat?: RatId,
  ) {
    super(id);
    this.localOnly = true;
  }

  visual(_dt: number, g: GameAPI): void {
    if (this.done) return;
    for (const id of RAT_IDS) {
      if (this.onlyRat && id !== this.onlyRat) continue;
      if (ratOverlapsBox(g.rats[id], v3(...this.min), v3(...this.max))) {
        this.done = true;
        let delay = 0;
        for (const [sp, text] of this.lines) {
          const dur = Math.max(2.2, text.length * 0.055);
          setTimeout(() => g.say(sp, text, dur), delay * 1000);
          delay += dur + 0.15;
        }
        return;
      }
    }
  }

  presolve(): void {
    this.done = true;
  }
}

// ---------------------------------------------------------------------------------------
// Echo Station: "This session is being recorded." Record one rat, replay alongside it.
// ---------------------------------------------------------------------------------------

export class EchoStation extends Entity {
  recording = false;
  private light: THREE.Mesh;
  private t = 0;
  constructor(
    id: string,
    readonly at: Tuple3,
  ) {
    super(id);
    this.localOnly = true;
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 0.12, 32), toon(0x2b2f3a));
    pad.position.y = 0.06;
    pad.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.05, 8, 40), basic(0x7fe7ff));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.14;
    // A little meeting-room recorder puck on a stalk
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 8), toon(0x8a919c));
    stalk.position.set(-1.25, 0.8, 0);
    const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.18, 20), toon(0x1e2229));
    puck.position.set(-1.25, 1.65, 0);
    this.light = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), basic(0xff3b3b));
    this.light.position.set(-1.25, 1.78, 0);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshBasicMaterial({ map: labelTexture('● REC', '#1e2229', '#ff4b4b', 'This session is being recorded'), transparent: true }));
    sign.position.set(0, 2.5, -0.6);
    this.object.add(pad, ring, stalk, puck, this.light, sign);
    this.object.position.set(...at);
  }

  interactionFor(rat: Rat): Interaction | null {
    const d = near(rat, v3(...this.at), 1.2);
    if (d === null) return null;
    return { action: 'interact', kind: 'station', label: this.recording ? 'Stop recording' : 'Record Echo', target: this.id, dist: d };
  }

  visual(dt: number): void {
    this.t += dt;
    this.light.visible = this.recording ? Math.sin(this.t * 8) > 0 : true;
    (this.light.material as THREE.MeshBasicMaterial).color.setHex(this.recording ? 0xff2020 : 0x7a2020);
  }
}

// ---------------------------------------------------------------------------------------
// Decor helpers
// ---------------------------------------------------------------------------------------

/** A sticky note on a wall. */
export function stickyNote(lines: string[], pos: Tuple3, yaw = 0, size = 2.2, color?: string): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: stickyNoteTexture(lines, color) }));
  m.position.set(...pos);
  m.rotation.set(0, yaw, (Math.random() - 0.5) * 0.08);
  return m;
}

/** A dotted trail only visible in a rat's sense view. */
export function senseTrail(points: Tuple3[], color: number, layer: number): THREE.Group {
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const len = curve.getLength();
  const n = Math.ceil(len / 0.6);
  const mat = basic(color, { transparent: true, opacity: 0.85, depthWrite: false });
  const geo = new THREE.SphereGeometry(0.09, 8, 6);
  for (let i = 0; i <= n; i++) {
    const p = curve.getPoint(i / n);
    const d = new THREE.Mesh(geo, mat);
    d.position.copy(p);
    d.layers.set(layer);
    g.add(d);
  }
  return g;
}

/** A glowing signal line (Boba's sense) from a panel to the thing it controls. */
export function signalLine(from: Tuple3, to: Tuple3, layer: number): THREE.Group {
  const g = new THREE.Group();
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3(0, 2, 0));
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.05, 6), basic(0x46f0c8, { transparent: true, opacity: 0.8 }));
  tube.layers.set(layer);
  g.add(tube);
  return g;
}

export const ratName = (id: RatId) => RAT_NAMES[id];
