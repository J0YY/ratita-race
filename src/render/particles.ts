import * as THREE from 'three';
import type { V3 } from '../core/physics';

interface P {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  size: number;
  grow: number;
  g: number;
  drag: number;
  r: number;
  gg: number;
  b: number;
}

export type BurstKind =
  | 'crumbs'
  | 'fire'
  | 'fizz'
  | 'steam'
  | 'pop'
  | 'sparkle'
  | 'coffee'
  | 'butter'
  | 'dust'
  | 'confetti'
  | 'smoke'
  | 'wax'
  | 'hack'
  | 'stars';

interface Preset {
  colors: number[];
  speed: [number, number];
  up: number;
  life: [number, number];
  size: [number, number];
  grow: number;
  g: number;
  drag: number;
  spread: number;
}

const PRESETS: Record<BurstKind, Preset> = {
  crumbs: { colors: [0xc8955a, 0xa0703c, 0xe0b98a], speed: [2, 5], up: 4, life: [0.5, 1], size: [0.06, 0.12], grow: 0, g: 18, drag: 1, spread: 1 },
  fire: { colors: [0xff3b1f, 0xff8a1f, 0xffd23f], speed: [0.5, 1.5], up: 2, life: [0.25, 0.5], size: [0.14, 0.24], grow: -0.3, g: -3, drag: 2, spread: 1 },
  fizz: { colors: [0xffffff, 0xd8f3ff, 0xffd6ea], speed: [1, 3], up: 2, life: [0.4, 0.9], size: [0.05, 0.1], grow: 0, g: -2, drag: 2, spread: 1 },
  steam: { colors: [0xffffff, 0xeef2f5], speed: [0.5, 2], up: 3, life: [0.8, 1.6], size: [0.3, 0.5], grow: 0.6, g: -1.5, drag: 1.5, spread: 1 },
  pop: { colors: [0xe3f6ff, 0xffffff], speed: [3, 5], up: 0, life: [0.2, 0.35], size: [0.06, 0.1], grow: 0, g: 0, drag: 4, spread: 1 },
  sparkle: { colors: [0xfff27a, 0xffffff, 0x9ef0ff], speed: [1, 3], up: 3, life: [0.5, 1], size: [0.06, 0.12], grow: -0.1, g: 2, drag: 1, spread: 1 },
  coffee: { colors: [0x4a2c1a, 0x6b3f22, 0x3a2012], speed: [2, 6], up: 5, life: [0.4, 0.8], size: [0.08, 0.16], grow: 0, g: 20, drag: 0.5, spread: 1 },
  butter: { colors: [0xffe680, 0xfff2b0, 0xf5d453], speed: [0.5, 2], up: 1, life: [0.6, 1], size: [0.1, 0.18], grow: -0.1, g: 6, drag: 1, spread: 1 },
  dust: { colors: [0xd9d2c5, 0xbfb6a6], speed: [2, 4], up: 0.5, life: [0.3, 0.6], size: [0.12, 0.2], grow: 0.4, g: 0, drag: 4, spread: 1 },
  confetti: { colors: [0xff5d73, 0x4cc9f0, 0xffd166, 0x06d6a0, 0xb388ff], speed: [3, 7], up: 7, life: [1.2, 2], size: [0.07, 0.12], grow: 0, g: 9, drag: 1.2, spread: 1 },
  smoke: { colors: [0x6b6b6b, 0x8a8a8a], speed: [0.3, 1], up: 2, life: [1, 1.8], size: [0.2, 0.35], grow: 0.5, g: -1, drag: 1, spread: 1 },
  wax: { colors: [0xf3e7c8, 0xe9d9ad], speed: [0.5, 2], up: 1, life: [0.6, 1], size: [0.08, 0.14], grow: 0, g: 8, drag: 1, spread: 1 },
  hack: { colors: [0x46f0c8, 0x2fb8ff, 0xffffff], speed: [1, 3], up: 2, life: [0.4, 0.8], size: [0.05, 0.09], grow: 0, g: 0, drag: 2, spread: 1 },
  stars: { colors: [0xffe14d, 0xffffff], speed: [2, 4], up: 3, life: [0.5, 0.8], size: [0.08, 0.12], grow: 0, g: 6, drag: 1, spread: 1 },
};

const MAX = 2400;

export class Particles {
  readonly mesh: THREE.InstancedMesh;
  private ps: P[] = [];
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  private spawn(kind: BurstKind, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    if (this.ps.length >= MAX) this.ps.shift();
    const pr = PRESETS[kind];
    const col = pr.colors[Math.floor(Math.random() * pr.colors.length)];
    this.c.setHex(col);
    const life = pr.life[0] + Math.random() * (pr.life[1] - pr.life[0]);
    this.ps.push({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      life,
      max: life,
      size: pr.size[0] + Math.random() * (pr.size[1] - pr.size[0]),
      grow: pr.grow,
      g: pr.g,
      drag: pr.drag,
      r: this.c.r,
      gg: this.c.g,
      b: this.c.b,
    });
  }

  burst(kind: BurstKind, at: V3, n = 16, scale = 1): void {
    const pr = PRESETS[kind];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * 2 - 1;
      const sp = (pr.speed[0] + Math.random() * (pr.speed[1] - pr.speed[0])) * scale;
      const h = Math.sqrt(1 - e * e);
      this.spawn(kind, at.x, at.y, at.z, Math.cos(a) * h * sp, e * sp * 0.5 + pr.up * (0.5 + Math.random() * 0.5) * scale, Math.sin(a) * h * sp);
    }
  }

  /** Continuous emission along a direction (sauce stream, spray, steam jet). */
  stream(kind: BurstKind, from: V3, dir: V3, speed: number, spread: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const jx = (Math.random() - 0.5) * spread;
      const jy = (Math.random() - 0.5) * spread;
      const jz = (Math.random() - 0.5) * spread;
      const sp = speed * (0.8 + Math.random() * 0.4);
      this.spawn(kind, from.x, from.y, from.z, (dir.x + jx) * sp, (dir.y + jy) * sp, (dir.z + jz) * sp);
    }
  }

  /** A ring on the ground (landing / slam telegraphs). */
  ring(kind: BurstKind, at: V3, radius: number, n = 24): void {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.spawn(kind, at.x + Math.cos(a) * radius * 0.3, at.y, at.z + Math.sin(a) * radius * 0.3, Math.cos(a) * radius * 3, 0.5, Math.sin(a) * radius * 3);
    }
  }

  update(dt: number): void {
    let n = 0;
    const alive: P[] = [];
    for (const p of this.ps) {
      p.life -= dt;
      if (p.life <= 0) continue;
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr;
      p.vy = p.vy * dr - p.g * dt;
      p.vz *= dr;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.size = Math.max(0.005, p.size + p.grow * dt);
      alive.push(p);
      const f = Math.min(1, p.life / (p.max * 0.4));
      this.s.setScalar(p.size * f);
      this.p.set(p.x, p.y, p.z);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.c.setRGB(p.r, p.gg, p.b);
      this.mesh.setColorAt(n, this.c);
      n++;
    }
    this.ps = alive;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
