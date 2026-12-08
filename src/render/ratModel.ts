import * as THREE from 'three';
import type { RatId } from '../core/types';
import { basic, labelTexture, toon } from './materials';
import { damp } from '../core/util';

export interface RatAnimState {
  speed: number; // horizontal speed (u/s)
  grounded: boolean;
  vy: number;
  gliding: boolean;
  firing: boolean;
  spraying: boolean;
  charging: boolean;
  chewing: boolean;
  hacking: boolean;
  knocked: boolean;
  pounding: boolean;
  carried: boolean;
  hasGadget: boolean;
}

interface Palette {
  fur: number;
  belly: number;
  ear: number;
  nose: number;
  tail: number;
  eye: number;
}

const PALETTES: Record<RatId, Palette> = {
  // Dock rat: warm brown-grey with a red bandana.
  sourdough: { fur: 0x8b735d, belly: 0xcbb59a, ear: 0xe8a0a0, nose: 0x3b2a2a, tail: 0xd99a94, eye: 0x161018 },
  // Lab rat: white with pink ears and a blue ear tag.
  boba: { fur: 0xf4f0ea, belly: 0xffffff, ear: 0xffb3c1, nose: 0xff8fa3, tail: 0xffc2cd, eye: 0x9b1d3a },
};

export class RatModel {
  readonly root = new THREE.Group();
  /** Everything that squashes/stretches. */
  private body = new THREE.Group();
  private head = new THREE.Group();
  private earL = new THREE.Group();
  private earR = new THREE.Group();
  private tailSegs: THREE.Group[] = [];
  private feet: THREE.Mesh[] = [];
  private eyes: THREE.Mesh[] = [];
  private hand = new THREE.Group();
  private gadget: THREE.Object3D;
  private stars: THREE.Group;
  private spinner: THREE.Group;
  private phase = 0;
  private t = 0;
  private blinkT = 2;
  private squash = 1;
  private wasGrounded = true;
  private ghost = false;
  private originalMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private ghostMat = new THREE.MeshBasicMaterial({ color: 0x7fe7ff, transparent: true, opacity: 0.45, depthWrite: false });

  constructor(readonly id: RatId) {
    const pal = PALETTES[id];
    const s = id === 'sourdough' ? 1 : 0.8;
    this.root.add(this.body);
    this.body.scale.setScalar(s);

    const fur = toon(pal.fur);
    const belly = toon(pal.belly);
    const ear = toon(pal.ear);
    const tail = toon(pal.tail);

    // Torso: a stretched sphere, slightly pear-shaped by overlapping two.
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 14), fur);
    torso.scale.set(0.95, 0.85, 1.35);
    torso.position.set(0, 0.36, -0.05);
    torso.castShadow = true;
    const hips = new THREE.Mesh(new THREE.SphereGeometry(0.33, 18, 12), fur);
    hips.position.set(0, 0.33, -0.25);
    hips.castShadow = true;
    const tummy = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 10), belly);
    tummy.scale.set(0.85, 0.7, 1.2);
    tummy.position.set(0, 0.26, 0.02);
    this.body.add(torso, hips, tummy);

    // Head
    this.head.position.set(0, 0.5, 0.38);
    this.body.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 14), fur);
    skull.scale.set(1, 0.92, 1.05);
    skull.castShadow = true;
    const snout = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.34, 16), fur);
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, -0.04, 0.26);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), toon(pal.nose));
    nose.position.set(0, -0.03, 0.43);
    this.head.add(skull, snout, nose);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), toon(pal.eye));
      eye.position.set(0.11 * side, 0.06, 0.17);
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), basic(0xffffff));
      glint.position.set(0.015 * side, 0.025, 0.045);
      eye.add(glint);
      this.eyes.push(eye);
      this.head.add(eye);
      const earG = side < 0 ? this.earL : this.earR;
      earG.position.set(0.16 * side, 0.2, -0.02);
      earG.rotation.z = -0.35 * side;
      const outer = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10), fur);
      outer.scale.set(1, 1, 0.3);
      const inner = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), ear);
      inner.scale.set(1, 1, 0.25);
      inner.position.z = 0.02;
      earG.add(outer, inner);
      this.head.add(earG);
      // Whiskers
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < 3; i++) {
        pts.push(new THREE.Vector3(0.08 * side, -0.04, 0.36), new THREE.Vector3(0.34 * side, -0.02 + (i - 1) * 0.06, 0.3 + i * 0.02));
      }
      const wg = new THREE.BufferGeometry().setFromPoints(pts);
      this.head.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: id === 'boba' ? 0xbbbbbb : 0x2a2018 })));
    }

    // Tail: chain of segments so it can wave.
    let parent: THREE.Object3D = this.body;
    const segN = 9;
    for (let i = 0; i < segN; i++) {
      const g = new THREE.Group();
      const r = 0.055 * (1 - i / (segN + 2));
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.8, r, 0.13, 8), tail);
      seg.rotation.x = Math.PI / 2;
      seg.position.z = -0.065;
      g.add(seg);
      if (i === 0) g.position.set(0, 0.3, -0.52);
      else g.position.z = -0.12;
      parent.add(g);
      parent = g;
      this.tailSegs.push(g);
    }

    // Feet
    const footGeo = new THREE.SphereGeometry(0.075, 10, 8);
    for (const [x, z] of [
      [-0.18, 0.22],
      [0.18, 0.22],
      [-0.2, -0.3],
      [0.2, -0.3],
    ]) {
      const f = new THREE.Mesh(footGeo, ear);
      f.scale.set(1, 0.6, 1.4);
      f.position.set(x, 0.05, z);
      this.feet.push(f);
      this.body.add(f);
    }

    // Accessories
    if (id === 'sourdough') {
      const bandana = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.05, 8, 20), toon(0xd8342c));
      bandana.rotation.x = Math.PI / 2 - 0.2;
      bandana.position.set(0, 0.48, 0.25);
      bandana.scale.set(1.1, 1, 1);
      const knot = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.16, 6), toon(0xd8342c));
      knot.position.set(0, 0.52, 0.08);
      knot.rotation.x = -2.2;
      this.body.add(bandana, knot);
      // A nick in his right ear from a pier fight.
      const nick = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), basic(0x000000));
      nick.position.set(0.1, 0.1, 0);
      this.earR.add(nick);
      nick.visible = false;
    } else {
      const tag = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.02), toon(0x2f7fe0));
      tag.position.set(0.06, -0.12, 0.04);
      this.earL.add(tag);
      // Tiny backpack (she's always carrying something she "borrowed").
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.26), toon(0x6d5ce8));
      pack.position.set(0, 0.62, -0.12);
      pack.rotation.x = 0.15;
      this.body.add(pack);
    }

    // Gadget held near the right front paw.
    this.hand.position.set(0.26, 0.38, 0.28);
    this.body.add(this.hand);
    this.gadget = id === 'sourdough' ? makeSriracha() : makeFizzCan();
    this.gadget.scale.setScalar(0.55);
    this.hand.add(this.gadget);
    this.gadget.visible = false;

    // Knock-out stars & echo "buffering" spinner
    this.stars = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const st = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), basic(0xffe14d));
      st.position.set(Math.cos((i / 3) * Math.PI * 2) * 0.3, 0, Math.sin((i / 3) * Math.PI * 2) * 0.3);
      this.stars.add(st);
    }
    this.stars.position.y = 1.0 * s;
    this.stars.visible = false;
    this.root.add(this.stars);

    this.spinner = new THREE.Group();
    for (let i = 0; i < 8; i++) {
      const d = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), basic(0xffffff, { transparent: true, opacity: 0.2 + (i / 8) * 0.8 }));
      d.position.set(Math.cos((i / 8) * Math.PI * 2) * 0.22, Math.sin((i / 8) * Math.PI * 2) * 0.22, 0);
      this.spinner.add(d);
    }
    this.spinner.position.y = 1.25 * s;
    this.spinner.visible = false;
    this.root.add(this.spinner);

    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true;
    });
  }

  /** World position of the gadget nozzle. */
  nozzleWorld(out = new THREE.Vector3()): THREE.Vector3 {
    return this.hand.localToWorld(out.set(0, 0.1, 0.35));
  }

  setGhost(on: boolean): void {
    if (on === this.ghost) return;
    this.ghost = on;
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || o.parent === this.spinner) return;
      if (on) {
        this.originalMats.set(m, m.material);
        m.material = this.ghostMat;
        m.castShadow = false;
      } else {
        const orig = this.originalMats.get(m);
        if (orig) m.material = orig;
        m.castShadow = true;
      }
    });
  }

  setBuffering(on: boolean): void {
    this.spinner.visible = on;
  }

  update(dt: number, a: RatAnimState, camera?: THREE.Camera): void {
    this.t += dt;
    const k = damp(12, dt);
    this.gadget.visible = a.hasGadget;

    // Landing squash
    if (a.grounded && !this.wasGrounded) this.squash = a.pounding ? 0.55 : 0.75;
    this.wasGrounded = a.grounded;
    this.squash += (1 - this.squash) * damp(10, dt);

    let sy = this.squash;
    let sxz = 1 / Math.sqrt(sy);
    if (!a.grounded && !a.gliding) {
      const stretch = 1 + Math.min(0.18, Math.abs(a.vy) * 0.02);
      sy *= stretch;
      sxz /= Math.sqrt(stretch);
    }
    if (a.gliding) {
      sy *= 0.8;
      sxz *= 1.15;
    }
    const base = this.id === 'sourdough' ? 1 : 0.8;
    this.body.scale.set(base * sxz, base * sy, base * sxz);

    // Running gait
    const running = a.grounded && a.speed > 0.4;
    this.phase += dt * (running ? 6 + a.speed * 1.6 : 0);
    const bob = running ? Math.abs(Math.sin(this.phase)) * 0.06 : Math.sin(this.t * 2.2) * 0.008;
    this.body.position.y = bob;
    this.feet.forEach((f, i) => {
      const off = i === 0 || i === 3 ? 0 : Math.PI;
      const sw = running ? Math.sin(this.phase + off) * 0.12 : 0;
      f.position.z = (i < 2 ? 0.22 : -0.3) + sw;
      f.position.y = 0.05 + (running ? Math.max(0, Math.cos(this.phase + off)) * 0.06 : 0);
    });

    // Head
    let headPitch = 0;
    let headYaw = Math.sin(this.t * 0.7) * 0.08;
    if (a.chewing) headPitch = 0.35 + Math.sin(this.t * 30) * 0.12;
    if (a.hacking) {
      headPitch = 0.3;
      headYaw = Math.sin(this.t * 9) * 0.1;
    }
    if (!a.grounded) headPitch = a.vy > 0 ? -0.2 : 0.2;
    this.head.rotation.x += (headPitch - this.head.rotation.x) * k;
    this.head.rotation.y += (headYaw - this.head.rotation.y) * k;

    // Ears flap while gliding
    const earFlap = a.gliding ? Math.sin(this.t * 22) * 0.6 - 0.9 : running ? Math.sin(this.phase * 2) * 0.1 : 0;
    this.earL.rotation.z = 0.35 - earFlap;
    this.earR.rotation.z = -0.35 + earFlap;

    // Tail wave
    const wag = a.gliding ? 0.05 : running ? 0.35 : 0.18;
    this.tailSegs.forEach((s, i) => {
      s.rotation.y = Math.sin(this.t * (running ? 9 : 2.5) - i * 0.6) * wag;
      s.rotation.x = i === 0 ? (a.gliding ? 0 : 0.35) : -0.07;
    });

    // Blink
    this.blinkT -= dt;
    const blinking = this.blinkT < 0.12;
    if (this.blinkT < 0) this.blinkT = 2 + Math.random() * 3;
    for (const e of this.eyes) e.scale.y = blinking || a.knocked ? 0.15 : 1;

    // Gadget animations
    this.hand.rotation.set(0, 0, 0);
    this.hand.position.set(0.26, 0.38, 0.28);
    if (a.charging) this.hand.position.y += Math.sin(this.t * 60) * 0.06;
    if (a.firing || a.spraying) {
      this.hand.position.z += Math.sin(this.t * 50) * 0.015;
      this.hand.rotation.x = -0.2;
    }

    // Knocked out: flop over, stars circle
    const roll = a.knocked ? Math.PI / 2 : 0;
    this.body.rotation.z += (roll - this.body.rotation.z) * k;
    this.stars.visible = a.knocked;
    if (a.knocked) this.stars.rotation.y += dt * 5;

    // Pound: tuck & spin
    this.body.rotation.x = a.pounding && !a.grounded ? this.body.rotation.x + dt * 25 : 0;

    if (this.spinner.visible) {
      this.spinner.rotation.z -= dt * 6;
      if (camera) this.spinner.quaternion.copy(camera.quaternion);
    }
  }
}

function makeSriracha(): THREE.Group {
  const g = new THREE.Group();
  const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.7, 16), toon(0xd8231f));
  const label = new THREE.Mesh(
    new THREE.CylinderGeometry(0.225, 0.255, 0.3, 16, 1, true),
    toon(0xffffff, { map: labelTexture('HOT', '#f6f1e6', '#d8231f', 'extra extra') }),
  );
  const shoulder = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.2, 16), toon(0xd8231f));
  shoulder.position.y = 0.45;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.22, 12), toon(0x2fa84f));
  cap.position.y = 0.62;
  g.add(bottle, label, shoulder, cap);
  g.rotation.x = Math.PI / 2.4;
  return g;
}

function makeFizzCan(): THREE.Group {
  const g = new THREE.Group();
  const can = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.6, 18),
    toon(0xffffff, { map: labelTexture('SPRITZ', '#ff9ec7', '#ffffff', 'pamplemousse-ish') }),
  );
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.22, 0.05, 18), toon(0xd7dde2));
  top.position.y = 0.32;
  g.add(can, top);
  g.rotation.x = Math.PI / 2.4;
  return g;
}

export { makeSriracha, makeFizzCan };
