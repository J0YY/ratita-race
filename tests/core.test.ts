import { describe, expect, it } from 'vitest';
import { Collider, PhysicsWorld, depenetrate, moveBody, v3, type Body } from '../src/core/physics';
import { Rat, RAT_STATS, GRAVITY } from '../src/sim/rat';
import { TapePlayer, TapeRecorder, packTape, unpackTape } from '../src/sim/echo';
import { emptyIntent, RatFlag } from '../src/core/types';
import { mergeNest, newNest, progressCap, recapFor } from '../src/save/nestModel';

const floor = () => {
  const w = new PhysicsWorld();
  w.add(new Collider('floor', v3(-50, -1, -50), v3(50, 0, 50)));
  return w;
};
const body = (x = 0, y = 0, z = 0): Body => ({ pos: v3(x, y, z), hx: 0.3, hz: 0.3, h: 0.6 });

describe('physics', () => {
  it('lands on the floor and reports ground', () => {
    const w = floor();
    const b = body(0, 2, 0);
    let r = moveBody(w, b, 0, -5, 0);
    expect(r.grounded).toBe(true);
    expect(r.ground?.id).toBe('floor');
    expect(b.pos.y).toBeCloseTo(0, 3);
    r = moveBody(w, b, 0, -0.1, 0, { wasGrounded: true });
    expect(r.grounded).toBe(true);
  });

  it('does not tunnel through a thin platform at high speed', () => {
    const w = new PhysicsWorld();
    w.add(new Collider('thin', v3(-5, 0, -5), v3(5, 0.1, 5)));
    const b = body(0, 10, 0);
    const r = moveBody(w, b, 0, -12, 0);
    expect(r.grounded).toBe(true);
    expect(b.pos.y).toBeCloseTo(0.1, 3);
  });

  it('blocks walls and steps up small ledges', () => {
    const w = floor();
    w.add(new Collider('wall', v3(1, 0, -5), v3(2, 3, 5)));
    w.add(new Collider('step', v3(-3, 0, -5), v3(-2, 0.2, 5)));
    const b = body(0, 0, 0);
    let r = moveBody(w, b, 2, -0.01, 0, { wasGrounded: true, stepHeight: 0.26 });
    expect(r.hitX?.id).toBe('wall');
    expect(b.pos.x).toBeCloseTo(0.7, 3);
    r = moveBody(w, b, -3, -0.01, 0, { wasGrounded: true, stepHeight: 0.26 });
    expect(b.pos.y).toBeGreaterThan(0.19);
    expect(r.hitX).toBeNull();
  });

  it('one-way platforms only block from above', () => {
    const w = new PhysicsWorld();
    const p = w.add(new Collider('oneway', v3(-2, 1, -2), v3(2, 1.2, 2)));
    p.oneWay = true;
    const b = body(0, 0.2, 0);
    moveBody(w, b, 0, 2, 0); // jump up through it
    expect(b.pos.y).toBeCloseTo(2.2, 3);
    const r = moveBody(w, b, 0, -2, 0); // fall back onto it
    expect(r.grounded).toBe(true);
    expect(b.pos.y).toBeCloseTo(1.2, 3);
  });

  it('raycasts hit the nearest box', () => {
    const w = floor();
    w.add(new Collider('box', v3(4, 0, -1), v3(5, 2, 1)));
    const hit = w.raycast(v3(0, 1, 0), v3(1, 0, 0), 20);
    expect(hit?.collider.id).toBe('box');
    expect(hit?.dist).toBeCloseTo(4, 3);
  });

  it('pushes bodies out of colliders that moved into them', () => {
    const w = floor();
    w.add(new Collider('crate', v3(-0.5, 0, -0.5), v3(0.5, 1, 0.5)));
    const b = body(0.6, 0, 0);
    expect(depenetrate(w, b)).toBe(true);
    expect(b.pos.x).toBeGreaterThan(0.79);
  });

  it('moving platforms carry riders', () => {
    const w = floor();
    const plat = w.add(new Collider('plat', v3(-2, 1, -2), v3(2, 1.2, 2), 'platform'));
    const rat = new Rat('boba');
    w.add(rat.collider);
    rat.teleport(v3(0, 1.3, 0));
    const idle = emptyIntent();
    for (let i = 0; i < 30; i++) {
      w.beginTick();
      plat.translate(0.05, 0, 0);
      rat.step(1 / 60, idle, w, null);
    }
    expect(rat.grounded).toBe(true);
    expect(rat.pos.x).toBeGreaterThan(1.2);
  });
});

describe('rats', () => {
  const run = (rat: Rat, w: PhysicsWorld, ticks: number, intent = emptyIntent()) => {
    let maxY = rat.pos.y;
    for (let i = 0; i < ticks; i++) {
      w.beginTick();
      rat.step(1 / 60, i === 0 ? intent : { ...intent, jump: false }, w, null);
      maxY = Math.max(maxY, rat.pos.y);
    }
    return maxY;
  };

  it("Sourdough's jump reaches ~2 units, and he can't double jump", () => {
    const w = floor();
    const s = new Rat('sourdough');
    w.add(s.collider);
    s.teleport(v3(0, 0, 0));
    run(s, w, 5);
    const peak = run(s, w, 60, { ...emptyIntent(), jump: true, jumpHeld: true });
    const expected = RAT_STATS.sourdough.jumpVel ** 2 / (2 * GRAVITY);
    expect(peak).toBeGreaterThan(expected * 0.9);
    expect(peak).toBeLessThan(expected * 1.1);
  });

  it('Boba double jumps higher than her single jump, and glides slowly', () => {
    const w = floor();
    const b = new Rat('boba');
    w.add(b.collider);
    b.teleport(v3(0, 0, 0));
    run(b, w, 5);
    const single = run(b, w, 60, { ...emptyIntent(), jump: true, jumpHeld: true });
    run(b, w, 30);
    // jump, then jump again at the apex
    let peak = 0;
    for (let i = 0; i < 90; i++) {
      w.beginTick();
      const jump = i === 0 || i === 20;
      b.step(1 / 60, { ...emptyIntent(), jump, jumpHeld: true }, w, null);
      peak = Math.max(peak, b.pos.y);
    }
    expect(peak).toBeGreaterThan(single + 0.8);
    // Glide: holding jump while falling caps fall speed
    b.teleport(v3(0, 10, 0));
    for (let i = 0; i < 60; i++) b.step(1 / 60, { ...emptyIntent(), jumpHeld: true }, w, null);
    expect(b.gliding).toBe(true);
    expect(b.vel.y).toBeGreaterThan(-2);
  });

  it('Boba fits under a 0.62 vent; Sourdough does not', () => {
    const w = floor();
    w.add(new Collider('vent-roof', v3(1, 0.62, -3), v3(3, 2, 3)));
    const s = new Rat('sourdough');
    const b = new Rat('boba');
    for (const r of [s, b]) {
      w.add(r.collider);
      r.teleport(v3(0, 0, 0));
    }
    const go = { ...emptyIntent(), moveX: 1 };
    for (let i = 0; i < 120; i++) {
      w.beginTick();
      s.step(1 / 60, go, w, null);
      b.step(1 / 60, go, w, null);
    }
    expect(b.pos.x).toBeGreaterThan(3);
    expect(s.pos.x).toBeLessThan(1);
  });

  it('snapshots round-trip flags', () => {
    const r = new Rat('sourdough');
    r.hasGadget = true;
    r.firing = true;
    const s = r.snapshot(123);
    expect(s.f & RatFlag.Firing).toBeTruthy();
    const k = new Rat('sourdough');
    k.control = 'remote';
    k.applySnap(s);
    expect(k.firing).toBe(true);
    expect(k.hasGadget).toBe(true);
  });
});

describe('echoes', () => {
  const tape = () => {
    const rec = new TapeRecorder('boba', 0, 30, 20_000);
    for (let t = 0; t <= 2000; t += 1000 / 60) {
      rec.frame(t, { t, p: [t / 1000, 0, 0], v: [1, 0, 0], yaw: 0, aim: [0, 0], f: RatFlag.Grounded });
    }
    rec.event(1000, { k: 'interact', rat: 'boba', target: 'lever' });
    return rec.finish(2000);
  };

  it('records at the requested rate and replays events on time', () => {
    const t = tape();
    expect(t.frames.length).toBeGreaterThan(55);
    expect(t.frames.length).toBeLessThan(65);
    const p = new TapePlayer(t);
    const fired: string[] = [];
    for (let i = 0; i < 90; i++) {
      const step = p.advance(1000 / 60, () => true);
      for (const e of step.events) fired.push(`${Math.round(p.t)}:${e.k}`);
    }
    expect(fired.length).toBe(1);
    expect(Number(fired[0].split(':')[0])).toBeGreaterThanOrEqual(1000);
    expect(Number(fired[0].split(':')[0])).toBeLessThan(1040);
  });

  it('pauses ("buffering") while the world is not ready, then resumes', () => {
    const p = new TapePlayer(tape());
    let blocked = true;
    for (let i = 0; i < 30; i++) p.advance(1000 / 60, (s) => !blocked || s.p[0] < 0.25);
    expect(p.paused).toBe(true);
    expect(p.t).toBeLessThan(260);
    blocked = false;
    for (let i = 0; i < 200; i++) p.advance(1000 / 60, () => true);
    expect(p.done).toBe(true);
  });

  it('packs and unpacks tapes losslessly enough', () => {
    const t = tape();
    const u = unpackTape(JSON.parse(JSON.stringify(packTape(t))));
    expect(u.frames.length).toBe(t.frames.length);
    expect(u.frames[10].p[0]).toBeCloseTo(t.frames[10].p[0], 2);
    expect(u.events[0].e.k).toBe('interact');
  });
});

describe('nest', () => {
  it('merges two players progress without losing anything', () => {
    const a = newNest('ABCD');
    const b = newNest('ABCD');
    a.members.p1 = { id: 'p1', name: 'Joy', last: 3, seen: 100, badges: ['x'], rat: 'boba' };
    b.members.p1 = { id: 'p1', name: 'Joy', last: 1, seen: 50, badges: ['y'], rat: 'boba' };
    b.members.p2 = { id: 'p2', name: 'Sam', last: 2, seen: 80, badges: [], rat: 'sourdough' };
    a.furthest = 3;
    b.furthest = 2;
    a.cleared['2'] = { by: 'Joy', pid: 'p1', mode: 'solo', at: 90 };
    b.cleared['2'] = { by: 'Sam', pid: 'p2', mode: 'solo', at: 70 };
    a.segments['1'] = { by: 'Joy', pid: 'p1', at: 10, mode: 'solo', tapes: {} };
    b.segments['1'] = { by: 'Sam', pid: 'p2', at: 20, mode: 'solo', tapes: {} };
    const m = mergeNest(a, b);
    expect(m.furthest).toBe(3);
    expect(m.members.p1.last).toBe(3);
    expect(m.members.p1.badges.sort()).toEqual(['x', 'y']);
    expect(m.members.p2.name).toBe('Sam');
    expect(m.cleared['2'].by).toBe('Sam'); // earliest wins
    expect(m.segments['1'].by).toBe('Sam'); // newest wins
    expect(mergeNest(m, m)).toEqual(m);
  });

  it('wait-for-me caps progress relative to the slowest partner', () => {
    const n = newNest('ABCD');
    n.members.me = { id: 'me', name: 'A', last: 4, seen: 0, badges: [], rat: 'boba' };
    n.members.you = { id: 'you', name: 'B', last: 1, seen: 0, badges: [], rat: 'sourdough' };
    expect(progressCap(n, 'me')).toBe(Infinity);
    n.settings.waitForMe = 1;
    expect(progressCap(n, 'me')).toBe(2);
  });

  it('recaps what a partner did while you were away', () => {
    const n = newNest('ABCD');
    n.members.me = { id: 'me', name: 'A', last: 1, seen: 1000, badges: [], rat: 'boba' };
    n.cleared['2'] = { by: 'Sam', pid: 'you', mode: 'solo', at: 2000 };
    n.cleared['1'] = { by: 'Sam', pid: 'you', mode: 'solo', at: 500 };
    const lines = recapFor(n, 'me', ['a', 'b', 'Cold Brew']);
    expect(lines.length).toBe(1);
    expect(lines[0]).toContain('Cold Brew');
  });
});
