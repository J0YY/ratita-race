import * as THREE from 'three';
import { RAT_IDS, RAT_NAMES, type RatId } from '../core/types';
import { round2 } from '../core/util';
import { Entity, type GameAPI } from './entity';
import { toon } from '../render/materials';
import type { Tuple3 } from './builder';

// CRUMB RUSH — a 20-second competitive minigame hidden under the shelf.
// Both rats stand on their pads to start. Most crumbs wins bragging rights.

const ROUND = 20;
const MAX_CRUMBS = 7;

interface Crumb {
  id: number;
  x: number;
  z: number;
}

export class CrumbRush extends Entity {
  phase: 'idle' | 'count' | 'play' | 'done' = 'idle';
  t = 0;
  scores: Record<RatId, number> = { sourdough: 0, boba: 0 };
  crumbs: Crumb[] = [];
  private nextId = 1;
  private hold = 0;
  private crumbMeshes = new Map<number, THREE.Mesh>();
  private board: THREE.Mesh;
  private boardCanvas: HTMLCanvasElement;
  private boardTex: THREE.CanvasTexture;
  private lastBoard = '';
  private padMeshes: Record<RatId, THREE.Mesh>;
  private soloWarned = false;
  private lastCount = -1;

  constructor(
    id: string,
    readonly min: Tuple3, // tray area (x, y, z)
    readonly max: Tuple3,
    readonly pads: Record<RatId, Tuple3>,
  ) {
    super(id);
    const y = min[1];
    // Tray
    const tray = new THREE.Mesh(new THREE.BoxGeometry(max[0] - min[0] + 0.6, 0.12, max[2] - min[2] + 0.6), toon(0x3a6ea5));
    tray.position.set((min[0] + max[0]) / 2, y + 0.06, (min[2] + max[2]) / 2);
    tray.receiveShadow = true;
    this.object.add(tray);
    this.padMeshes = {} as Record<RatId, THREE.Mesh>;
    for (const r of RAT_IDS) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.1, 24), toon(r === 'sourdough' ? 0xd8342c : 0xff9ec7));
      pad.position.set(...pads[r]);
      pad.position.y += 0.05;
      this.padMeshes[r] = pad;
      this.object.add(pad);
    }
    this.boardCanvas = document.createElement('canvas');
    this.boardCanvas.width = 512;
    this.boardCanvas.height = 192;
    this.boardTex = new THREE.CanvasTexture(this.boardCanvas);
    this.boardTex.colorSpace = THREE.SRGBColorSpace;
    this.board = new THREE.Mesh(new THREE.PlaneGeometry(4, 1.5), new THREE.MeshBasicMaterial({ map: this.boardTex, transparent: true }));
    this.board.position.set((min[0] + max[0]) / 2, y + 3.2, min[2] - 0.4);
    this.object.add(this.board);
    this.drawBoard();
  }

  private onPad(g: GameAPI, r: RatId): boolean {
    const rat = g.rats[r];
    const p = this.pads[r];
    return Math.hypot(rat.pos.x - p[0], rat.pos.z - p[2]) < 0.7 && Math.abs(rat.pos.y - p[1]) < 0.5;
  }

  update(dt: number, g: GameAPI): void {
    this.t += dt;
    switch (this.phase) {
      case 'idle': {
        const both = RAT_IDS.every((r) => this.onPad(g, r));
        const humans = RAT_IDS.every((r) => g.isHumanRat(r));
        if (both && humans) {
          this.hold += dt;
          if (this.hold > 0.8) {
            this.phase = 'count';
            this.t = 0;
            this.scores = { sourdough: 0, boba: 0 };
          }
        } else this.hold = 0;
        if (!humans && RAT_IDS.some((r) => this.onPad(g, r) && g.isHumanRat(r))) {
          if (!this.soloWarned) g.toast('Crumb Rush needs two players — try Local or Online co-op!');
          this.soloWarned = true;
        } else if (!RAT_IDS.some((r) => this.onPad(g, r))) this.soloWarned = false;
        break;
      }
      case 'count':
        if (this.t >= 3) {
          this.phase = 'play';
          this.t = 0;
        }
        break;
      case 'play': {
        while (this.crumbs.length < MAX_CRUMBS) {
          this.crumbs.push({
            id: this.nextId++,
            x: this.min[0] + 0.4 + Math.random() * (this.max[0] - this.min[0] - 0.8),
            z: this.min[2] + 0.4 + Math.random() * (this.max[2] - this.min[2] - 0.8),
          });
        }
        for (const r of RAT_IDS) {
          const rat = g.rats[r];
          if (Math.abs(rat.pos.y - this.min[1]) > 1.2) continue;
          for (const c of [...this.crumbs]) {
            if (Math.hypot(rat.pos.x - c.x, rat.pos.z - c.z) < 0.75) {
              this.crumbs = this.crumbs.filter((q) => q !== c);
              this.scores[r]++;
              g.fx({ fx: 'burst', s: 'crumbs', p: [c.x, this.min[1] + 0.3, c.z], n: 8 });
              g.fx({ fx: 'sound', s: 'pickup', p: [c.x, this.min[1], c.z], n: 0.4 });
            }
          }
        }
        if (this.t >= ROUND) {
          this.phase = 'done';
          this.t = 0;
          this.crumbs = [];
          const { sourdough: s, boba: b } = this.scores;
          const msg = s === b ? `Tie! ${s}–${b}. Rematch?` : `${RAT_NAMES[s > b ? 'sourdough' : 'boba']} wins Crumb Rush, ${Math.max(s, b)}–${Math.min(s, b)}!`;
          g.fx({ fx: 'say', s: msg });
          g.fx({ fx: 'burst', s: 'confetti', p: [(this.min[0] + this.max[0]) / 2, this.min[1] + 1, (this.min[2] + this.max[2]) / 2], n: 60 });
          g.fx({ fx: 'sound', s: 'victory' });
        }
        break;
      }
      case 'done':
        if (this.t > 5) {
          this.phase = 'idle';
          this.t = 0;
        }
        break;
    }
  }

  visual(dt: number, g: GameAPI): void {
    if (!g.isHost) this.t += dt;
    // Countdown beeps (every machine)
    if (this.phase === 'count') {
      const c = 3 - Math.floor(this.t);
      if (c !== this.lastCount && c > 0) g.sound('countdown');
      this.lastCount = c;
    } else if (this.phase === 'play' && this.lastCount !== 0) {
      g.sound('go');
      this.lastCount = 0;
    } else if (this.phase === 'idle') this.lastCount = -1;

    const seen = new Set<number>();
    for (const c of this.crumbs) {
      seen.add(c.id);
      let m = this.crumbMeshes.get(c.id);
      if (!m) {
        m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), toon(0xd9a35f));
        m.castShadow = true;
        this.crumbMeshes.set(c.id, m);
        this.object.add(m);
      }
      m.position.set(c.x, this.min[1] + 0.3 + Math.sin(this.t * 4 + c.id) * 0.06, c.z);
      m.rotation.y += dt * 2;
    }
    for (const [id, m] of this.crumbMeshes) {
      if (!seen.has(id)) {
        this.object.remove(m);
        this.crumbMeshes.delete(id);
      }
    }
    for (const r of RAT_IDS) {
      const pulse = this.phase === 'idle' ? 0.5 + Math.sin(this.t * 4) * 0.5 : 0;
      (this.padMeshes[r].material as THREE.MeshToonMaterial).emissive?.setScalar(pulse * 0.3);
    }
    this.drawBoard();
  }

  private drawBoard(): void {
    const left = this.phase === 'play' ? Math.max(0, Math.ceil(ROUND - this.t)) : this.phase === 'count' ? Math.max(1, 3 - Math.floor(this.t)) : 0;
    const key = `${this.phase}:${this.scores.sourdough}:${this.scores.boba}:${left}`;
    if (key === this.lastBoard) return;
    this.lastBoard = key;
    const g = this.boardCanvas.getContext('2d')!;
    g.clearRect(0, 0, 512, 192);
    g.fillStyle = 'rgba(15,18,28,0.85)';
    g.beginPath();
    g.roundRect(0, 0, 512, 192, 24);
    g.fill();
    g.fillStyle = '#ffd166';
    g.font = 'bold 44px "Helvetica Neue", sans-serif';
    g.textAlign = 'center';
    g.fillText('CRUMB RUSH', 256, 54);
    g.font = 'bold 40px "Helvetica Neue", sans-serif';
    g.fillStyle = '#ff6b5e';
    g.fillText(`S ${this.scores.sourdough}`, 120, 128);
    g.fillStyle = '#ff9ec7';
    g.fillText(`B ${this.scores.boba}`, 392, 128);
    g.fillStyle = '#ffffff';
    const mid = this.phase === 'idle' ? 'stand on pads' : this.phase === 'count' ? `${left}…` : this.phase === 'play' ? `0:${String(left).padStart(2, '0')}` : 'GG!';
    g.font = this.phase === 'idle' ? '28px "Helvetica Neue", sans-serif' : 'bold 40px "Helvetica Neue", sans-serif';
    g.fillText(mid, 256, 128);
    g.font = '22px "Helvetica Neue", sans-serif';
    g.fillStyle = '#aab';
    g.fillText('a hidden minigame · 2 players', 256, 172);
    this.boardTex.needsUpdate = true;
  }

  getState() {
    return { p: this.phase, t: round2(this.t), s: [this.scores.sourdough, this.scores.boba], c: this.crumbs.map((c) => [c.id, round2(c.x), round2(c.z)]) };
  }

  setState(s: { p: CrumbRush['phase']; t: number; s: number[]; c: number[][] }): void {
    this.phase = s.p;
    if (Math.abs(s.t - this.t) > 0.2) this.t = s.t;
    this.scores = { sourdough: s.s[0], boba: s.s[1] };
    this.crumbs = s.c.map(([id, x, z]) => ({ id, x, z }));
  }
}

