import * as THREE from 'three';
import { v3, type V3 } from '../core/physics';
import { RAT_IDS, type RatId } from '../core/types';
import { clamp, round2, round3 } from '../core/util';
import type { Rat } from '../sim/rat';
import { Entity, type GameAPI } from './entity';
import { basic, labelTexture, toon, toonUnique } from '../render/materials';
import { worldBox } from './builder';

// BREWNO, Barista Unit Nine. A giant espresso machine with a robotic arm that slams its
// portafilter down on rats. Beat it by hacking open its three pressure valves (Boba) and
// overheating each one with sriracha (Sourdough).

export interface ArenaDef {
  min: V3; // arena volume (for engagement and targeting)
  max: V3;
  floorY: number;
  shoulder: V3;
  wand: V3; // steam wand origin
}

type BossState = 'dormant' | 'intro' | 'hunt' | 'windup' | 'slam' | 'stuck' | 'stagger' | 'defeated';

const L1 = 9.7;
const L2 = 9.7;
const HOVER = 3.6;
const SLAM_R = 1.8;
const PUDDLE_R = 1.35;
const PUDDLE_T = 4.5;
/** Steam beam reach — keep it short of the checkpoint spawn by the arena entrance. */
const BEAM_LEN = 12;

// ---------------------------------------------------------------------------------------

export class Valve extends Entity {
  state: 'closed' | 'open' | 'burst' = 'closed';
  heatLevel = 0;
  timer = 0;
  private cap: THREE.Group;
  private glow: THREE.Mesh;
  private ring: THREE.Mesh;
  private ringMat: THREE.MeshBasicMaterial;
  private t = 0;
  private ringF = -1;
  static OPEN_TIME = 10;
  static HEAT_NEEDED = 2.0;

  constructor(
    id: string,
    readonly at: V3,
    readonly bossId: string,
  ) {
    super(id);
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 1.5, 18), toon(0xb87333));
    pipe.position.y = 0.75;
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.15, 18), toon(0x8a5a2b));
    flange.position.y = 1.45;
    this.cap = new THREE.Group();
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.08, 8, 20), toon(0xd8231f));
    wheel.rotation.x = Math.PI / 2;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.18, 18), toon(0x6b6f78));
    const spokes = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.08), toon(0xd8231f));
    const spokes2 = spokes.clone();
    spokes2.rotation.y = Math.PI / 2;
    this.cap.add(wheel, hub, spokes, spokes2);
    this.cap.position.y = 1.6;
    this.glow = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.05, 18), basic(0xff4b1f));
    this.glow.position.y = 1.53;
    this.ringMat = new THREE.MeshBasicMaterial({ color: 0xff8a1f, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.85, 40, 1, 0, 0.01), this.ringMat);
    this.ring.position.y = 2.6;
    this.object.add(pipe, flange, this.cap, this.glow, this.ring);
    this.object.position.set(at.x, at.y, at.z);
    this.object.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  }

  hitBox() {
    if (this.state !== 'open') return null;
    return { min: v3(this.at.x - 0.6, this.at.y, this.at.z - 0.6), max: v3(this.at.x + 0.6, this.at.y + 2.0, this.at.z + 0.6) };
  }

  activate(on: boolean, g: GameAPI): void {
    if (!on || this.state !== 'closed') return;
    this.state = 'open';
    this.timer = Valve.OPEN_TIME;
    this.heatLevel = 0;
    g.fx({ fx: 'burst', s: 'steam', p: [this.at.x, this.at.y + 1.8, this.at.z], n: 20 });
    g.fx({ fx: 'sound', s: 'steam', p: [this.at.x, this.at.y, this.at.z] });
    g.say('boba', 'Valve open! Sourdough — sauce it!', 2.2);
  }

  heat(amount: number, g: GameAPI): void {
    if (this.state !== 'open') return;
    this.heatLevel += amount;
    if (this.heatLevel >= Valve.HEAT_NEEDED) {
      this.state = 'burst';
      g.fx({ fx: 'burst', s: 'steam', p: [this.at.x, this.at.y + 1.6, this.at.z], n: 60 });
      g.fx({ fx: 'burst', s: 'coffee', p: [this.at.x, this.at.y + 1.6, this.at.z], n: 30 });
      g.fx({ fx: 'sound', s: 'bossHit', p: [this.at.x, this.at.y, this.at.z] });
      g.activate(`${this.id}:panel`, false);
      g.entity<Brewno>(this.bossId)?.valveBurst(g);
    }
  }

  update(dt: number, g: GameAPI): void {
    if (this.state === 'open') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'closed';
        this.heatLevel = 0;
        g.fx({ fx: 'sound', s: 'lever', p: [this.at.x, this.at.y, this.at.z] });
        // Re-enable its hack panel
        g.activate(`${this.id}:panel`, true);
      }
    }
  }

  visual(dt: number, g: GameAPI): void {
    this.t += dt;
    const open = this.state === 'open';
    const capY = open ? 2.3 : this.state === 'burst' ? 0 : 1.6;
    this.cap.position.y += (capY - this.cap.position.y) * Math.min(1, dt * 8);
    this.cap.rotation.y += dt * (open ? 8 : 0);
    this.cap.rotation.z = open ? 0.6 : 0;
    this.cap.visible = this.state !== 'burst';
    this.glow.visible = open;
    this.ring.visible = open;
    if (open) {
      const f = clamp(this.heatLevel / Valve.HEAT_NEEDED, 0, 1);
      if (Math.abs(f - this.ringF) > 0.01) {
        this.ringF = f;
        this.ring.geometry.dispose();
        this.ring.geometry = new THREE.RingGeometry(0.7, 0.85, 40, 1, Math.PI / 2, Math.max(0.01, f * Math.PI * 2));
      }
      const cams = g.scene.userData.mainCamera as THREE.Camera | undefined;
      if (cams) this.ring.quaternion.copy(cams.quaternion);
      this.ringMat.color.setHSL(0.08 - f * 0.08, 1, 0.55);
      if (Math.random() < 0.25) g.particles.burst('steam', v3(this.at.x, this.at.y + 1.7, this.at.z), 1, 0.5);
    }
    if (this.state === 'burst' && Math.random() < 0.5) g.particles.stream('steam', v3(this.at.x, this.at.y + 1.5, this.at.z), v3(0, 1, 0), 3, 0.5, 1);
  }

  getState() {
    return { s: this.state === 'closed' ? 0 : this.state === 'open' ? 1 : 2, h: round3(this.heatLevel), t: round2(this.timer) };
  }
  setState(s: { s: number; h: number; t: number }): void {
    this.state = s.s === 0 ? 'closed' : s.s === 1 ? 'open' : 'burst';
    this.heatLevel = s.h;
    this.timer = s.t;
  }
}

// ---------------------------------------------------------------------------------------

interface Puddle {
  x: number;
  z: number;
  t: number;
}

export class Brewno extends Entity {
  state: BossState = 'dormant';
  st = 0; // time in state
  phase = 1;
  hp: number;
  head: V3;
  private headTarget: V3;
  private targetRat: RatId | null = null;
  private lastTarget: RatId | null = null;
  private puddles: Puddle[] = [];
  private puddleMeshes: THREE.Mesh[] = [];
  sweepAngle: number | null = null;
  private sweepTimer = 6;
  private slamCount = 0;
  private impactPending = false;

  // visuals
  private upper: THREE.Mesh;
  private fore: THREE.Mesh;
  private elbowBall: THREE.Mesh;
  private portafilter: THREE.Group;
  private telegraph: THREE.Mesh;
  private telegraphMat: THREE.MeshBasicMaterial;
  private eye: THREE.Mesh;
  private eyeMat: THREE.MeshBasicMaterial;
  private beam: THREE.Mesh;
  private wandPivot: THREE.Group;
  private shockRing: THREE.Mesh;
  private t = 0;
  private netHead: V3 | null = null;

  constructor(
    id: string,
    readonly arena: ArenaDef,
    readonly valveIds: string[],
  ) {
    super(id);
    this.hp = valveIds.length;
    const s = arena.shoulder;
    this.head = v3(s.x, arena.floorY + HOVER + 2, s.z + 5);
    this.headTarget = { ...this.head };

    const chrome = toon(0xcfd6de);
    const dark = toon(0x2a2d35);
    const red = toon(0xd8342c);
    // Shoulder turret
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 1.0, 20), dark);
    turret.position.set(s.x, s.y - 0.3, s.z);
    const shoulderBall = new THREE.Mesh(new THREE.SphereGeometry(0.8, 18, 14), red);
    shoulderBall.position.copy(new THREE.Vector3(s.x, s.y, s.z));
    this.upper = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, 1, 14), chrome);
    this.fore = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 1, 14), chrome);
    this.elbowBall = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 12), red);
    // Portafilter: the hammer
    this.portafilter = new THREE.Group();
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.1, 0.7, 28), chrome);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.1, 8, 28), dark);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.3;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.3, 2.2), dark);
    handle.position.set(0, 0.1, 1.9);
    const spout = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.4, 10), chrome);
    spout.position.y = -0.5;
    spout.rotation.x = Math.PI;
    this.portafilter.add(basket, rim, handle, spout);
    // Face on the machine
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0x46f0c8 });
    this.eye = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), this.eyeMat);
    // Telegraph ring on the floor
    this.telegraphMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b, transparent: true, opacity: 0.5, depthWrite: false });
    this.telegraph = new THREE.Mesh(new THREE.RingGeometry(SLAM_R - 0.25, SLAM_R, 40), this.telegraphMat);
    this.telegraph.rotation.x = -Math.PI / 2;
    this.telegraph.visible = false;
    this.shockRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }));
    this.shockRing.rotation.x = -Math.PI / 2;
    this.shockRing.visible = false;
    // Steam wand + beam
    this.wandPivot = new THREE.Group();
    this.wandPivot.position.set(arena.wand.x, arena.wand.y, arena.wand.z);
    const wand = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.4, 8), chrome);
    wand.rotation.x = Math.PI / 2;
    wand.position.z = 0.7;
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.5, BEAM_LEN - 1.4, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.beam.rotation.x = Math.PI / 2;
    this.beam.position.z = 1.4 + (BEAM_LEN - 1.4) / 2;
    this.beam.visible = false;
    this.wandPivot.add(wand, this.beam);
    this.object.add(turret, shoulderBall, this.upper, this.fore, this.elbowBall, this.portafilter, this.eye, this.telegraph, this.shockRing, this.wandPivot);
    this.object.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o !== this.telegraph && o !== this.beam && o !== this.shockRing) (o as THREE.Mesh).castShadow = true;
    });
  }

  /** Build the machine body (static). Called by the level. */
  static machineBody(min: [number, number, number], max: [number, number, number]): THREE.Group {
    const g = new THREE.Group();
    const w = max[0] - min[0];
    const h = max[1] - min[1];
    const d = max[2] - min[2];
    const body = new THREE.Mesh(worldBox(w, h, d), toon(0xcfd6de));
    body.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05, 0.8, d + 0.05), toon(0xd8342c));
    band.position.set(body.position.x, max[1] - 1.2, body.position.z);
    const brand = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.7, 1.1), new THREE.MeshBasicMaterial({ map: labelTexture('BREWNO 9', '#22252c', '#cfd6de', 'Barista Unit Nine') }));
    brand.position.set(body.position.x, min[1] + h * 0.55, max[2] + 0.03);
    // Pressure gauge
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.15, 24), toon(0xffffff));
    gauge.rotation.x = Math.PI / 2;
    gauge.position.set(body.position.x + w * 0.3, min[1] + h * 0.8, max[2] + 0.08);
    const needle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.5, 0.02), basic(0xd8231f));
    needle.position.set(gauge.position.x, gauge.position.y + 0.15, max[2] + 0.17);
    needle.rotation.z = -0.8;
    // Drip tray
    const tray = new THREE.Mesh(worldBox(w * 0.6, 0.3, 1.4), toon(0x2a2d35));
    tray.position.set(body.position.x, min[1] + 0.15, max[2] + 0.7);
    g.add(body, band, brand, gauge, needle, tray);
    g.traverse((o) => {
      (o as THREE.Mesh).castShadow = true;
      (o as THREE.Mesh).receiveShadow = true;
    });
    return g;
  }

  private inArena(r: Rat): boolean {
    const a = this.arena;
    return r.pos.x > a.min.x && r.pos.x < a.max.x && r.pos.z > a.min.z && r.pos.z < a.max.z && r.pos.y > a.min.y && r.pos.y < a.max.y;
  }

  private pickTarget(g: GameAPI): RatId | null {
    const options = RAT_IDS.filter((id) => g.isHumanRat(id) && g.rats[id].knocked <= 0 && this.inArena(g.rats[id]));
    if (!options.length) return null;
    if (options.length === 1) return options[0];
    const next = options.find((o) => o !== this.lastTarget) ?? options[0];
    this.lastTarget = next;
    return next;
  }

  valveBurst(g: GameAPI): void {
    this.hp--;
    this.go('stagger');
    if (this.hp <= 0) {
      this.go('defeated');
      g.fx({ fx: 'sound', s: 'victory' });
      g.fx({ fx: 'burst', s: 'confetti', p: [this.arena.shoulder.x, this.arena.floorY + 3, this.arena.shoulder.z + 6], n: 120 });
      g.say('brewno', 'ORDER… CANCELLED…', 2.5);
      setTimeout(() => g.say('sourdough', 'One espresso. Extra defeated.', 2.6), 2700);
      setTimeout(() => g.say('boba', 'OPTIMA ships the cohort at launch. We need to get to the server room.', 3.6), 5600);
      setTimeout(() => g.chapterComplete(), 9600);
      return;
    }
    this.phase = 1 + (this.valveIds.length - this.hp);
    const lines: [string, string][] = [
      ['brewno', 'PRESSURE… IRREGULAR. INCREASING SHOT SPEED.'],
      ['brewno', 'STEAM WAND: ENGAGED. NO MILK, ONLY PAIN.'],
    ];
    const l = lines[Math.min(lines.length - 1, this.phase - 2)];
    g.say(l[0] as 'brewno', l[1], 2.8);
  }

  private go(s: BossState): void {
    this.state = s;
    this.st = 0;
  }

  update(dt: number, g: GameAPI): void {
    this.st += dt;
    const floor = this.arena.floorY;
    switch (this.state) {
      case 'dormant': {
        if (RAT_IDS.some((id) => g.isHumanRat(id) && this.inArena(g.rats[id]))) {
          this.go('intro');
          g.say('optima', 'Rodent friction detected in Microkitchen 14. Deploying BREWNO.', 3.2);
          setTimeout(() => g.say('brewno', 'ORDER UP.', 1.8), 3400);
          setTimeout(() => g.say('boba', "Its valves! I hack them open, you overheat them!", 3), 5400);
          for (const v of this.valveIds) g.activate(`${v}:panel`, true);
        }
        this.headTarget = v3(this.arena.shoulder.x, floor + HOVER + 3, this.arena.shoulder.z + 6);
        break;
      }
      case 'intro':
        this.headTarget = v3(this.arena.shoulder.x + Math.sin(this.st * 3) * 3, floor + HOVER + 2, this.arena.shoulder.z + 7);
        if (this.st > 5) this.go('hunt');
        break;
      case 'hunt': {
        if (!this.targetRat || this.st < dt * 1.5) this.targetRat = this.pickTarget(g);
        const tr = this.targetRat ? g.rats[this.targetRat] : null;
        if (tr && this.inArena(tr)) this.headTarget = v3(tr.pos.x, floor + HOVER, tr.pos.z);
        else this.headTarget = v3(this.arena.shoulder.x, floor + HOVER + 1.5, this.arena.shoulder.z + 7);
        const huntTime = [1.6, 1.3, 1.1][this.phase - 1] ?? 1.1;
        if (this.st > huntTime && tr) this.go('windup');
        else if (this.st > 3 && !tr) this.go('hunt');
        break;
      }
      case 'windup': {
        this.headTarget = v3(this.head.x, floor + HOVER + 1.0, this.head.z);
        const wind = [0.8, 0.7, 0.6][this.phase - 1] ?? 0.6;
        if (this.st > wind) {
          this.go('slam');
          this.impactPending = true;
        }
        break;
      }
      case 'slam':
        this.headTarget = v3(this.head.x, floor + 0.36, this.head.z);
        if (this.head.y <= floor + 0.6 || this.st > 0.3) {
          this.head.y = floor + 0.36;
          if (this.impactPending) {
            this.impactPending = false;
            this.puddles.push({ x: this.head.x, z: this.head.z, t: PUDDLE_T });
            g.fx({ fx: 'burst', s: 'coffee', p: [this.head.x, floor + 0.3, this.head.z], n: 40 });
            g.fx({ fx: 'burst', s: 'dust', p: [this.head.x, floor + 0.2, this.head.z], n: 20 });
            g.fx({ fx: 'sound', s: 'slam', p: [this.head.x, floor, this.head.z] });
            g.fx({ fx: 'shake', n: 0.5 });
          }
          this.go('stuck');
          this.slamCount++;
        }
        break;
      case 'stuck': {
        this.headTarget = v3(this.head.x, floor + 0.36, this.head.z);
        const stuck = this.phase >= 3 && this.slamCount % 2 === 1 ? 0.35 : [1.1, 0.9, 0.8][this.phase - 1] ?? 0.8;
        if (this.st > stuck) {
          this.targetRat = null;
          this.go('hunt');
        }
        break;
      }
      case 'stagger':
        this.headTarget = v3(this.arena.shoulder.x + Math.sin(this.st * 9) * 1.5, floor + HOVER + 3.5, this.arena.shoulder.z + 4);
        if (this.st > 2.6) this.go('hunt');
        break;
      case 'defeated':
        this.headTarget = v3(this.arena.shoulder.x + 2, floor + 1.2, this.arena.shoulder.z + 4);
        this.sweepAngle = null;
        break;
    }

    // Move head toward target (fast when slamming)
    const speed = this.state === 'slam' ? 40 : this.state === 'hunt' ? 7 + this.phase * 1.5 : 6;
    const dx = this.headTarget.x - this.head.x;
    const dy = this.headTarget.y - this.head.y;
    const dz = this.headTarget.z - this.head.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > 0.001) {
      const step = Math.min(d, speed * dt);
      this.head.x += (dx / d) * step;
      this.head.y += (dy / d) * step;
      this.head.z += (dz / d) * step;
    }
    this.clampReach();

    // Puddles evaporate
    for (const p of this.puddles) p.t -= dt;
    this.puddles = this.puddles.filter((p) => p.t > 0);

    // Steam sweep (phase 2+)
    if (this.phase >= 2 && this.state !== 'defeated' && this.state !== 'dormant' && this.state !== 'intro') {
      this.sweepTimer -= dt;
      if (this.sweepTimer <= 0 && this.sweepAngle === null) {
        this.sweepAngle = -1.25;
        g.fx({ fx: 'sound', s: 'steam', p: [this.arena.wand.x, this.arena.wand.y, this.arena.wand.z] });
      }
      if (this.sweepAngle !== null) {
        this.sweepAngle += dt * (this.phase >= 3 ? 1.1 : 0.85);
        if (this.sweepAngle > 1.25) {
          this.sweepAngle = null;
          this.sweepTimer = this.phase >= 3 ? 5 : 7;
        }
      }
    }
  }

  private clampReach(): void {
    const s = this.arena.shoulder;
    const dx = this.head.x - s.x;
    const dy = this.head.y - s.y;
    const dz = this.head.z - s.z;
    const d = Math.hypot(dx, dy, dz);
    const max = (L1 + L2) * 0.985;
    if (d > max) {
      this.head.x = s.x + (dx / d) * max;
      this.head.y = s.y + (dy / d) * max;
      this.head.z = s.z + (dz / d) * max;
    }
  }

  hurts(rat: Rat): boolean {
    if (rat.invuln > 0) return false;
    const floor = this.arena.floorY;
    const low = rat.pos.y < floor + 0.9;
    // Shockwave right after impact
    if (this.state === 'stuck' && this.st < 0.22 && low && Math.hypot(rat.pos.x - this.head.x, rat.pos.z - this.head.z) < SLAM_R) return true;
    // Being directly under the falling portafilter
    if (this.state === 'slam' && Math.hypot(rat.pos.x - this.head.x, rat.pos.z - this.head.z) < 1.2 && rat.pos.y < this.head.y) return true;
    // Hot coffee puddles
    if (rat.pos.y < floor + 0.25) for (const p of this.puddles) if (p.t > 0.3 && Math.hypot(rat.pos.x - p.x, rat.pos.z - p.z) < PUDDLE_R * 0.85) return true;
    // Steam beam (jump over it!)
    if (this.sweepAngle !== null && rat.pos.y < floor + 0.55) {
      const w = this.arena.wand;
      const dir = v3(Math.sin(this.sweepAngle), 0, Math.cos(this.sweepAngle));
      const rx = rat.pos.x - w.x;
      const rz = rat.pos.z - w.z;
      const along = rx * dir.x + rz * dir.z;
      const perp = Math.abs(rx * dir.z - rz * dir.x);
      if (along > 1.2 && along < BEAM_LEN && perp < 0.55) return true;
    }
    return false;
  }

  visual(dt: number, g: GameAPI): void {
    this.t += dt;
    const floor = this.arena.floorY;
    if (!g.isHost && this.netHead) {
      const k = Math.min(1, dt * (this.state === 'slam' ? 30 : 12));
      this.head.x += (this.netHead.x - this.head.x) * k;
      this.head.y += (this.netHead.y - this.head.y) * k;
      this.head.z += (this.netHead.z - this.head.z) * k;
      this.st += dt;
    }
    // --- Two-bone IK in the vertical plane through shoulder and head ---
    const s = this.arena.shoulder;
    const hx = this.head.x - s.x;
    const hz = this.head.z - s.z;
    const horiz = Math.hypot(hx, hz) || 0.0001;
    const hy = this.head.y + 0.9 - s.y; // wrist sits above the basket
    const d = Math.min(Math.hypot(horiz, hy), (L1 + L2) * 0.999);
    const base = Math.atan2(hy, horiz);
    const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const a1 = base + Math.acos(cosA); // elbow up
    const ux = hx / horiz;
    const uz = hz / horiz;
    const elbow = new THREE.Vector3(s.x + ux * Math.cos(a1) * L1, s.y + Math.sin(a1) * L1, s.z + uz * Math.cos(a1) * L1);
    const wrist = new THREE.Vector3(this.head.x, this.head.y + 0.9, this.head.z);
    placeSegment(this.upper, new THREE.Vector3(s.x, s.y, s.z), elbow);
    placeSegment(this.fore, elbow, wrist);
    this.elbowBall.position.copy(elbow);
    this.portafilter.position.set(this.head.x, this.head.y, this.head.z);
    this.portafilter.rotation.y = Math.atan2(hx, hz) + Math.PI;
    if (this.state === 'stagger' || this.state === 'defeated') this.portafilter.rotation.z = Math.sin(this.t * 10) * 0.3;
    else this.portafilter.rotation.z = 0;

    // Face
    this.eye.position.set(s.x, floor + 3.8, s.z + 1.95 + 0.04);
    const angry = this.state === 'windup' || this.state === 'slam';
    this.eyeMat.color.setHex(this.state === 'defeated' ? 0x333333 : angry ? 0xff3b3b : this.state === 'stagger' ? 0xffd166 : 0x46f0c8);
    this.eye.scale.y = this.state === 'stagger' ? 0.3 : 1;

    // Telegraph ring
    this.telegraph.visible = this.state === 'windup' || (this.state === 'hunt' && this.st > 0.5);
    this.telegraph.position.set(this.head.x, floor + 0.05, this.head.z);
    this.telegraphMat.opacity = this.state === 'windup' ? 0.5 + Math.sin(this.t * 30) * 0.3 : 0.2;

    // Shockwave
    if (this.state === 'stuck' && this.st < 0.35) {
      this.shockRing.visible = true;
      const r = 0.5 + (this.st / 0.35) * SLAM_R * 1.2;
      this.shockRing.scale.setScalar(r);
      this.shockRing.position.set(this.head.x, floor + 0.08, this.head.z);
      (this.shockRing.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - this.st / 0.35);
    } else this.shockRing.visible = false;

    // Puddles
    while (this.puddleMeshes.length < this.puddles.length) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(PUDDLE_R, 24), toonUnique(0x3d2314));
      m.rotation.x = -Math.PI / 2;
      m.receiveShadow = true;
      this.object.add(m);
      this.puddleMeshes.push(m);
    }
    this.puddleMeshes.forEach((m, i) => {
      const p = this.puddles[i];
      m.visible = !!p;
      if (!p) return;
      m.position.set(p.x, floor + 0.03, p.z);
      const grow = Math.min(1, (PUDDLE_T - p.t) * 5);
      const fade = Math.min(1, p.t * 1.5);
      m.scale.setScalar(Math.max(0.01, grow * fade));
      if (Math.random() < 0.05) g.particles.burst('steam', v3(p.x, floor + 0.1, p.z), 1, 0.3);
    });

    // Steam beam
    this.beam.visible = this.sweepAngle !== null;
    if (this.sweepAngle !== null) {
      this.wandPivot.rotation.y = this.sweepAngle;
      const dir = v3(Math.sin(this.sweepAngle), 0, Math.cos(this.sweepAngle));
      if (Math.random() < 0.9) g.particles.stream('steam', v3(this.arena.wand.x + dir.x * 1.6, this.arena.wand.y, this.arena.wand.z + dir.z * 1.6), dir, 10, 0.25, 2);
    }
    if (this.state === 'defeated' && Math.random() < 0.15) g.particles.burst('smoke', v3(s.x, s.y + 0.5, s.z), 1);
  }

  /** For the HUD boss bar. */
  bossBar(): { name: string; frac: number; visible: boolean } {
    return { name: 'BREWNO — Barista Unit Nine', frac: this.hp / this.valveIds.length, visible: this.state !== 'dormant' && this.state !== 'defeated' };
  }

  getState() {
    return {
      s: this.state,
      st: round2(this.st),
      ph: this.phase,
      hp: this.hp,
      h: [round2(this.head.x), round2(this.head.y), round2(this.head.z)],
      pu: this.puddles.map((p) => [round2(p.x), round2(p.z), round2(p.t)]),
      sw: this.sweepAngle === null ? null : round3(this.sweepAngle),
    };
  }

  setState(s: { s: BossState; st: number; ph: number; hp: number; h: number[]; pu: number[][]; sw: number | null }): void {
    if (s.s !== this.state) this.st = s.st;
    else if (Math.abs(this.st - s.st) > 0.15) this.st = s.st;
    this.state = s.s;
    this.phase = s.ph;
    this.hp = s.hp;
    this.netHead = v3(s.h[0], s.h[1], s.h[2]);
    this.puddles = s.pu.map(([x, z, t]) => ({ x, z, t }));
    this.sweepAngle = s.sw;
  }

  presolve(): void {
    /* boss is the end of the chapter */
  }
}

function placeSegment(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  const dir = b.clone().sub(a);
  const len = dir.length();
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
}
