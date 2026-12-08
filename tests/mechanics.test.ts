import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Collider, PhysicsWorld, v3 } from '../src/core/physics';
import { emptyIntent, type RatId } from '../src/core/types';
import { Rat } from '../src/sim/rat';
import type { GameAPI } from '../src/world/entity';
import { AirTube, Crane, Crate, SpinFan, WindZone } from '../src/world/mechanics';
import { PressurePlate } from '../src/world/entities';

const STEP = 1 / 60;

const floorWorld = () => {
  const w = new PhysicsWorld();
  w.add(new Collider('floor', v3(-50, -1, -50), v3(50, 0, 50)));
  return w;
};

const fakeGame = (physics: PhysicsWorld, rats: Record<RatId, Rat>, opts: { following?: RatId } = {}) => {
  const noop = () => {};
  const g = {
    isHost: true,
    time: 0,
    physics,
    scene: new THREE.Scene(),
    rats,
    particles: { burst: noop, stream: noop, ring: noop },
    entity: () => undefined,
    activate: noop,
    sound: noop,
    fx: noop,
    say: noop,
    toast: noop,
    isLocalRat: () => true,
    isHumanRat: () => true,
    isFollowing: (id: RatId) => id === opts.following,
    isParked: (id: RatId) => id === opts.following,
    chapterComplete: noop,
    LAYER_SCENT: 1,
    LAYER_SIGNAL: 2,
  };
  return g as unknown as GameAPI & { time: number };
};

const ratsOn = (w: PhysicsWorld) => {
  const sourdough = new Rat('sourdough');
  const boba = new Rat('boba');
  w.add(sourdough.collider);
  w.add(boba.collider);
  sourdough.teleport(v3(-5, 0, 0));
  boba.teleport(v3(-5, 0, 3));
  return { sourdough, boba };
};

describe('updrafts', () => {
  const rise = (id: RatId, holdJump: boolean) => {
    const w = floorWorld();
    const r = new Rat(id);
    w.add(r.collider);
    r.teleport(v3(0, 0, 0));
    const zone = new WindZone('up', [-1, 0, -1], [1, 8, 1], [0, 9, 0]);
    let peak = 0;
    for (let i = 0; i < 240; i++) {
      w.beginTick();
      r.wind = zone.windAt(r) ?? v3();
      r.step(STEP, { ...emptyIntent(), jumpHeld: holdJump }, w, null);
      peak = Math.max(peak, r.pos.y);
    }
    return { peak, end: r.pos.y };
  };

  it('lift a rat standing on the fan to the top of the air column and hold it there', () => {
    const s = rise('sourdough', false);
    expect(s.peak).toBeGreaterThan(7.5);
    expect(s.end).toBeGreaterThan(6.5); // hovering, not falling back down
  });

  it('carry light Boba higher than Sourdough', () => {
    expect(rise('boba', true).peak).toBeGreaterThan(rise('sourdough', false).peak);
  });

  it('do nothing when switched off', () => {
    const zone = new WindZone('up', [-1, 0, -1], [1, 8, 1], [0, 9, 0], { on: false });
    const r = new Rat('boba');
    expect(zone.windAt(r)).toBeNull();
  });

  it('side winds shove a rat even while it walks against them', () => {
    const w = floorWorld();
    const r = new Rat('sourdough');
    w.add(r.collider);
    r.teleport(v3(0, 0, 0));
    const zone = new WindZone('side', [-20, 0, -20], [20, 4, 20], [0, 0, 11]);
    for (let i = 0; i < 60; i++) {
      w.beginTick();
      r.wind = zone.windAt(r) ?? v3();
      r.step(STEP, { ...emptyIntent(), moveZ: -1 }, w, null);
    }
    expect(r.pos.z).toBeGreaterThan(1.5);
  });
});

describe('ceiling fans', () => {
  it('carry a rider round in a circle without drifting towards the hub', () => {
    const w = new PhysicsWorld();
    const fan = new SpinFan('fan', [0, 10, 0], { radius: 2.8, speed: 0.9 });
    for (const c of fan.colliders) w.add(c);
    const r = new Rat('sourdough');
    w.add(r.collider);
    r.teleport(v3(2.2, 10.05, 0));
    const g = fakeGame(w, { sourdough: r, boba: new Rat('boba') });
    for (let i = 0; i < 5; i++) {
      w.beginTick();
      fan.update(STEP);
      r.step(STEP, emptyIntent(), w, null);
    }
    const r0 = Math.hypot(r.pos.x, r.pos.z);
    for (let i = 0; i < 180; i++) {
      w.beginTick();
      fan.update(STEP);
      r.step(STEP, emptyIntent(), w, null);
    }
    void g;
    expect(r.grounded).toBe(true);
    expect(Math.abs(Math.hypot(r.pos.x, r.pos.z) - r0)).toBeLessThan(0.1);
    // ...and it really went round (about 160°)
    expect(Math.atan2(r.pos.z, r.pos.x)).toBeGreaterThan(2);
  });
});

describe('heavy crates', () => {
  const setup = (following?: RatId) => {
    const w = floorWorld();
    const rats = ratsOn(w);
    const crate = new Crate('crate', [1.8, 1.6, 1.8], [0, 0, 0], { axis: 'x', from: 0, to: 4, heavy: true });
    for (const c of crate.colliders) w.add(c);
    const g = fakeGame(w, rats, { following });
    const run = (n: number) => {
      for (let i = 0; i < n; i++) {
        w.beginTick();
        crate.update(STEP, g);
      }
    };
    return { w, g, crate, run, rats };
  };

  it("won't budge for one rat", () => {
    const { g, crate, run } = setup();
    crate.onEvent({ k: 'push', rat: 'sourdough', target: 'crate', dir: 1, on: 1 }, g);
    run(120);
    expect(crate.u).toBe(0);
    expect(crate.strain).toBeGreaterThan(1);
  });

  it('slides when both rats heave the same way, and stops at the end of its track', () => {
    const { g, crate, run } = setup();
    crate.onEvent({ k: 'push', rat: 'sourdough', target: 'crate', dir: 1, on: 1 }, g);
    crate.onEvent({ k: 'push', rat: 'boba', target: 'crate', dir: 1, on: 1 }, g);
    run(60);
    expect(crate.u).toBeGreaterThan(1);
    run(400);
    expect(crate.u).toBe(4);
  });

  it("goes nowhere when they pull against each other", () => {
    const { g, crate, run } = setup();
    crate.onEvent({ k: 'push', rat: 'sourdough', target: 'crate', dir: 1, on: 1 }, g);
    crate.onEvent({ k: 'push', rat: 'boba', target: 'crate', dir: -1, on: 1 }, g);
    run(120);
    expect(crate.u).toBe(0);
  });

  it('gets help from a following partner in solo play', () => {
    const { g, crate, run, rats } = setup('boba');
    rats.sourdough.grab = { id: 'crate', side: -1, lat: 0, dir: 1 };
    crate.onEvent({ k: 'push', rat: 'sourdough', target: 'crate', dir: 1, on: 1 }, g);
    run(60);
    expect(crate.u).toBeGreaterThan(1);
    expect(rats.boba.grab?.id).toBe('crate');
    crate.onEvent({ k: 'push', rat: 'sourdough', target: 'crate', dir: 0, on: 0 }, g);
    run(2);
    expect(rats.boba.grab).toBeNull();
  });

  it('holds a pressure plate down', () => {
    const { w, g, crate, run } = setup();
    const plate = new PressurePlate('plate', [4, 0, 0], 1.6);
    crate.presolve();
    run(1);
    plate.update(STEP, g);
    expect(plate.pressed).toBe(true);
    void w;
  });
});

describe('the crane', () => {
  it('moves with Boba’s stick and stops at solid things instead of passing through', () => {
    const w = new PhysicsWorld();
    w.add(new Collider('duct', v3(5, -0.5, -3), v3(6, 10, 3)));
    const crane = new Crane('crane', [2, 0.4, 2], [0, 0, 0], { min: [0, -5, 0], max: [10, 5, 0] });
    for (const c of crane.colliders) w.add(c);
    const g = fakeGame(w, { sourdough: new Rat('sourdough'), boba: new Rat('boba') });
    crane.onEvent({ k: 'drive', rat: 'boba', target: 'crane', x: 1, y: 0 });
    for (let i = 0; i < 180; i++) crane.update(STEP, g);
    expect(crane.center().x).toBeLessThan(4.01); // blocked by the duct (its edge is at x=5)
    crane.onEvent({ k: 'drive', rat: 'boba', target: 'crane', x: 1, y: -1 });
    for (let i = 0; i < 240; i++) crane.update(STEP, g);
    expect(crane.center().x).toBeGreaterThan(9); // ducked under it
  });
});

describe('mail tubes', () => {
  it('carry a rat from mouth to exit and launch it out', () => {
    const tube = new AirTube('t', [
      [0, 1, 0],
      [0, 5, 0],
      [10, 5, 0],
    ]);
    const r = new Rat('boba');
    r.teleport(v3(0, 0.6, 0));
    expect(tube.canEnter(r)).toBe(true);
    r.tube = { id: 't', s: 0 };
    let done = false;
    for (let i = 0; i < 300 && !done; i++) done = tube.ride(r, STEP);
    expect(done).toBe(true);
    expect(r.tube).toBeNull();
    expect(r.pos.x).toBeGreaterThan(9);
    expect(r.vel.x).toBeGreaterThan(0);
  });
});

describe('old saves', () => {
  it('keep progress but drop the boss-fight recording that checkpoint 5 used to hold', async () => {
    const { newNest, upgradeNest, mergeNest } = await import('../src/save/nestModel');
    const old = { ...newNest('ABCD'), layout: undefined, furthest: 5 };
    old.segments = { '4': { at: 1 } as never, '5': { at: 2 } as never };
    const up = upgradeNest(old);
    expect(up.furthest).toBe(5);
    expect(Object.keys(up.segments)).toEqual(['4']);
    expect(up.layout).toBe(2);
    // A fresh save merged with an old one doesn't bring the stale recording back.
    const merged = mergeNest(newNest('ABCD'), old);
    expect(merged.segments['5']).toBeUndefined();
  });
});
