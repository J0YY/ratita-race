/**
 * Dev-only playtest harness (loaded by main.ts when import.meta.env.DEV).
 * Drives the fixed-step simulation directly from the console, so it works even
 * when the tab is throttled:
 *
 *   T.goto(18, 0)            walk the controlled rat to (x, z)
 *   T.run(['KeyJ'], 60)      hold keys for 60 ticks
 *   T.tap('Tab')             press a key once
 *   T.hack()                 solve an open hack minigame
 *   T.state()                compact summary
 */
import { keyboard } from '../input/input';
import type { Game } from '../game/game';

type Dir = 'up' | 'down' | 'left' | 'right';
const DIR_KEY: Record<Dir, string> = { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' };
const STEP = 1 / 60;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const game = (): any => (window as unknown as { __game?: Game }).__game;

const T = {
  cur() {
    const g = game();
    return g.rats[g.vps[0].rat];
  },
  pos() {
    const r = T.cur();
    return { rat: r.id, x: +r.pos.x.toFixed(2), y: +r.pos.y.toFixed(2), z: +r.pos.z.toFixed(2), grounded: r.grounded };
  },
  run(keys: string[], n: number) {
    const g = game();
    for (const k of keys) keyboard.simulate(k, true);
    for (let i = 0; i < n; i++) g.tick(STEP);
    for (const k of keys) keyboard.simulate(k, false);
    g.tick(STEP);
    return T.pos();
  },
  tap(k: string) {
    return T.run([k], 2);
  },
  /** Face a world yaw (0 = +z, π/2 = +x) with a given camera pitch. */
  face(yaw: number, pitch = 0.3) {
    const rig = game().vps[0].rig;
    rig.yaw = yaw;
    rig.pitch = pitch;
  },
  goto(x: number, z: number, max = 600, extra: string[] = []) {
    const g = game();
    const held = new Set<string>();
    const set = (k: string, on: boolean) => {
      if (on && !held.has(k)) (keyboard.simulate(k, true), held.add(k));
      if (!on && held.has(k)) (keyboard.simulate(k, false), held.delete(k));
    };
    for (const k of extra) set(k, true);
    let i = 0;
    for (; i < max; i++) {
      const r = T.cur();
      const dx = x - r.pos.x;
      const dz = z - r.pos.z;
      if (Math.hypot(dx, dz) < 0.3) break;
      const rig = g.vps[0].rig;
      const f = rig.forward();
      const rt = rig.right();
      const a = dx * f.x + dz * f.z;
      const b = dx * rt.x + dz * rt.z;
      const L = Math.hypot(a, b);
      set('KeyW', a / L > 0.38);
      set('KeyS', a / L < -0.38);
      set('KeyD', b / L > 0.38);
      set('KeyA', b / L < -0.38);
      g.tick(STEP);
    }
    for (const k of [...held]) set(k, false);
    g.tick(STEP);
    return { ticks: i, ...T.pos() };
  },
  hack() {
    const vp = game().vps[0];
    const seq: Dir[] | null = vp.hackSeq ? [...vp.hackSeq] : null;
    for (const d of seq ?? []) T.tap(DIR_KEY[d]);
    return seq;
  },
  ent(id: string) {
    return game().entities.find((e: { id: string }) => e.id === id);
  },
  state() {
    const g = game();
    const ctl: Record<string, string> = {};
    for (const [k, v] of Object.entries(g.control) as [string, { kind: string; mode?: string }][]) ctl[k] = v.kind + (v.mode ? ':' + v.mode : '');
    const rats: Record<string, string> = {};
    for (const id of ['sourdough', 'boba']) {
      const r = g.rats[id];
      rats[id] = `${r.pos.x.toFixed(1)},${r.pos.y.toFixed(1)},${r.pos.z.toFixed(1)}${r.knocked > 0 ? ' KO' : ''}`;
    }
    const prompt = document.querySelector<HTMLElement>('.prompt');
    return {
      cp: g.cpIndex,
      ctl,
      rats,
      prompt: prompt && prompt.style.display !== 'none' ? prompt.textContent : '',
      toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent).slice(-3),
    };
  },
};

(window as unknown as { T: typeof T }).T = T;
