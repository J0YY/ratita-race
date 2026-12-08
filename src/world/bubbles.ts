import * as THREE from 'three';
import { Collider, v3, type V3 } from '../core/physics';
import type { GameEvent } from '../core/types';
import { round2 } from '../core/util';
import { Entity, type GameAPI } from './entity';

// Boba's fizz bubbles: floating one-way platforms.
// Unheated bubbles drift up a little and hover. Sourdough's sriracha heats them → they rise high.

const R = 0.85;
const MAX_BUBBLES = 3;
const LIFE = 9;
const HEATED_EXTRA = 5;
const LOW_RISE = 0.8;
const HIGH_RISE = 8.5;

interface Bubble {
  id: number;
  pos: V3;
  vel: V3;
  spawnY: number;
  age: number;
  life: number;
  heated: boolean;
  heat: number;
  collider: Collider;
  mesh: THREE.Mesh;
  /** guest-only: host position target for smoothing */
  net?: V3;
}

type BubbleNet = [number, number, number, number, number, number, number, number, number]; // id,x,y,z,vx,vy,vz,heated,age

export class BubbleSystem extends Entity {
  private bubbles: Bubble[] = [];
  private nextId = 1;
  private geo = new THREE.SphereGeometry(R, 28, 20);
  private g!: GameAPI;

  constructor() {
    super('bubbles');
  }

  init(g: GameAPI): void {
    this.g = g;
  }

  private makeMesh(): THREE.Mesh {
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xe8f6ff,
      transparent: true,
      opacity: 0.35,
      roughness: 0.05,
      metalness: 0,
      iridescence: 1,
      iridescenceIOR: 1.4,
      clearcoat: 1,
      depthWrite: false,
    });
    const m = new THREE.Mesh(this.geo, mat);
    m.renderOrder = 4;
    const rim = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, side: THREE.BackSide, depthWrite: false }));
    rim.scale.setScalar(1.03);
    m.add(rim);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
    shine.position.set(-0.35, 0.4, 0.45);
    m.add(shine);
    return m;
  }

  private add(id: number, pos: V3, vel: V3, spawnY: number): Bubble {
    const collider = Collider.fromCenter(`bubble:${id}`, v3(pos.x, pos.y + R * 0.25, pos.z), v3(R * 0.75, R * 0.6, R * 0.75), 'bubble');
    collider.oneWay = true;
    collider.owner = this;
    this.g.physics.add(collider);
    const mesh = this.makeMesh();
    mesh.position.set(pos.x, pos.y, pos.z);
    this.object.add(mesh);
    const b: Bubble = { id, pos: { ...pos }, vel: { ...vel }, spawnY, age: 0, life: LIFE, heated: false, heat: 0, collider, mesh };
    this.bubbles.push(b);
    return b;
  }

  private remove(b: Bubble, fx: boolean): void {
    this.g.physics.remove(b.collider);
    this.object.remove(b.mesh);
    (b.mesh.material as THREE.Material).dispose();
    this.bubbles = this.bubbles.filter((x) => x !== b);
    if (fx && this.g.isHost) {
      this.g.fx({ fx: 'burst', s: 'pop', p: [b.pos.x, b.pos.y, b.pos.z], n: 26 });
      this.g.fx({ fx: 'sound', s: 'pop', p: [b.pos.x, b.pos.y, b.pos.z] });
    }
  }

  onEvent(ev: GameEvent, g: GameAPI): void {
    if (ev.k !== 'blowBubble') return;
    if (ev.charge < 0.35) {
      g.fx({ fx: 'burst', s: 'fizz', p: ev.p, n: 10 });
      return;
    }
    while (this.bubbles.length >= MAX_BUBBLES) this.remove(this.bubbles[0], true);
    const dir = v3(ev.dir[0], 0, ev.dir[2]);
    const len = Math.hypot(dir.x, dir.z) || 1;
    dir.x /= len;
    dir.z /= len;
    const start = v3(ev.p[0] + dir.x * 1.0, ev.p[1] + 0.95, ev.p[2] + dir.z * 1.0);
    const b = this.add(this.nextId++, start, v3(dir.x * 4.5, 0.4, dir.z * 4.5), start.y);
    // Don't spawn inside a wall
    if (!g.physics.isFree(this.box(b.pos), (c) => c.kind === 'static' || c.kind === 'platform')) {
      b.pos = v3(ev.p[0], ev.p[1] + 0.95, ev.p[2]);
      b.vel = v3(0, 0.4, 0);
    }
    g.fx({ fx: 'sound', s: 'blow', p: [start.x, start.y, start.z] });
  }

  private box(p: V3) {
    return { minX: p.x - R * 0.75, maxX: p.x + R * 0.75, minY: p.y - R * 0.45, maxY: p.y + R * 0.75, minZ: p.z - R * 0.75, maxZ: p.z + R * 0.75 };
  }

  streamHit(kind: 'heat' | 'wet', pts: V3[], amount: number, g: GameAPI): void {
    if (kind !== 'heat') return;
    for (const b of this.bubbles) {
      if (!pts.some((p) => Math.hypot(p.x - b.pos.x, p.y - b.pos.y, p.z - b.pos.z) < R + 0.45)) continue;
      b.heat += amount;
      if (!b.heated && b.heat > 0.35) {
        b.heated = true;
        b.life = Math.max(b.life, b.age + HEATED_EXTRA + 3);
        g.fx({ fx: 'burst', s: 'fire', p: [b.pos.x, b.pos.y - R, b.pos.z], n: 12 });
        g.fx({ fx: 'sound', s: 'boost', p: [b.pos.x, b.pos.y, b.pos.z] });
      }
    }
  }

  pounded(at: V3, _rat: string, _g: GameAPI): void {
    // A ground pound onto a bubble pops it.
    for (const b of [...this.bubbles]) {
      if (Math.abs(at.x - b.pos.x) < R && Math.abs(at.z - b.pos.z) < R && Math.abs(at.y - (b.pos.y + R * 0.85)) < 0.5) this.remove(b, true);
    }
  }

  private simulate(b: Bubble, dt: number, g: GameAPI): void {
    b.age += dt;
    // Horizontal drift decays quickly
    const drag = Math.exp(-3.5 * dt);
    b.vel.x *= drag;
    b.vel.z *= drag;
    const top = b.spawnY + (b.heated ? HIGH_RISE : LOW_RISE);
    // Ease into the hover height without overshooting (an overshoot can put it out of jump reach).
    const maxUp = b.heated ? 3.4 : 1.1;
    const targetVy = Math.max(-0.6, Math.min(maxUp, (top - b.pos.y) * 2.2));
    b.vel.y += (targetVy - b.vel.y) * Math.min(1, dt * 6);
    const next = v3(b.pos.x + b.vel.x * dt, b.pos.y + b.vel.y * dt, b.pos.z + b.vel.z * dt);
    // Blocked by solid geometry? (Rats and other bubbles don't block.)
    const solid = (c: Collider) => (c.kind === 'static' || c.kind === 'platform') && !c.oneWay;
    // Already overlapping something (spawned against a wall)? Let it drift free instead of sticking.
    const stuck = !g.physics.isFree(this.box(b.pos), solid);
    if (!stuck && !g.physics.isFree(this.box(v3(next.x, b.pos.y, next.z)), solid)) {
      next.x = b.pos.x;
      next.z = b.pos.z;
      b.vel.x = b.vel.z = 0;
    }
    if (!stuck && !g.physics.isFree(this.box(v3(next.x, next.y, next.z)), solid)) {
      next.y = b.pos.y;
      b.vel.y = 0;
    }
    // Hover bob
    const bob = b.vel.y === 0 || Math.abs(b.pos.y - top) < 0.1 ? Math.sin(b.age * 2.5) * 0.12 * dt : 0;
    next.y += bob;
    b.pos = next;
  }

  update(dt: number, g: GameAPI): void {
    for (const b of [...this.bubbles]) {
      this.simulate(b, dt, g);
      b.collider.moveCenterTo(v3(b.pos.x, b.pos.y + R * 0.25, b.pos.z));
      if (b.age > b.life) this.remove(b, true);
    }
  }

  visual(dt: number, g: GameAPI): void {
    if (!g.isHost) {
      // Predict like the host does (same horizontal drag), then ease toward the host's latest state.
      const drag = Math.exp(-3.5 * dt);
      for (const b of this.bubbles) {
        b.vel.x *= drag;
        b.vel.z *= drag;
        b.vel.y *= Math.exp(-1.5 * dt); // host eases into hover; don't let the guest drift up forever
        b.age += dt;
        b.pos.x += b.vel.x * dt;
        b.pos.y += b.vel.y * dt;
        b.pos.z += b.vel.z * dt;
        if (b.net) {
          const ex = b.net.x - b.pos.x;
          const ey = b.net.y - b.pos.y;
          const ez = b.net.z - b.pos.z;
          const k = Math.min(1, dt * 8);
          b.pos.x += ex * k;
          b.pos.y += ey * k;
          b.pos.z += ez * k;
          b.net.x += b.vel.x * dt;
          b.net.y += b.vel.y * dt;
          b.net.z += b.vel.z * dt;
        }
        b.collider.moveCenterTo(v3(b.pos.x, b.pos.y + R * 0.25, b.pos.z));
      }
    }
    for (const b of this.bubbles) {
      const wob = 1 + Math.sin(b.age * 6 + b.id) * 0.03;
      b.mesh.position.set(b.pos.x, b.pos.y, b.pos.z);
      b.mesh.scale.set(wob, 2 - wob, wob);
      const mat = b.mesh.material as THREE.MeshPhysicalMaterial;
      mat.color.setHex(b.heated ? 0xffc9a8 : 0xe8f6ff);
      // Flash before popping
      const left = b.life - b.age;
      mat.opacity = left < 1.5 ? 0.2 + Math.abs(Math.sin(left * 12)) * 0.3 : 0.35;
      if (b.heated && Math.random() < 0.25) g.particles.burst('fire', v3(b.pos.x, b.pos.y - R * 0.9, b.pos.z), 1, 0.5);
    }
  }

  getState(): { b: BubbleNet[] } {
    return {
      b: this.bubbles.map((b) => [b.id, round2(b.pos.x), round2(b.pos.y), round2(b.pos.z), round2(b.vel.x), round2(b.vel.y), round2(b.vel.z), b.heated ? 1 : 0, round2(b.age)] as BubbleNet),
    };
  }

  setState(s: { b: BubbleNet[] }): void {
    const seen = new Set<number>();
    for (const n of s.b) {
      const [id, x, y, z, vx, vy, vz, heated, age] = n;
      seen.add(id);
      let b = this.bubbles.find((q) => q.id === id);
      if (!b) b = this.add(id, v3(x, y, z), v3(vx, vy, vz), y);
      b.net = v3(x, y, z);
      if (Math.hypot(x - b.pos.x, y - b.pos.y, z - b.pos.z) > 1.5) b.pos = v3(x, y, z);
      b.vel = v3(vx, vy, vz);
      b.heated = !!heated;
      b.age = age;
      b.life = 1e9; // host decides when it pops
    }
    for (const b of [...this.bubbles]) if (!seen.has(b.id)) this.remove(b, false);
  }

  count(): number {
    return this.bubbles.length;
  }
}
