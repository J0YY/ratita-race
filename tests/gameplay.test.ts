import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Collider, PhysicsWorld, v3 } from '../src/core/physics';
import { emptyIntent } from '../src/core/types';
import { Rat } from '../src/sim/rat';
import { BubbleSystem } from '../src/world/bubbles';
import { Flame } from '../src/world/entities';
import type { GameAPI } from '../src/world/entity';

// Regression tests for puzzle tuning found while play-testing the Microkitchen.

const STEP = 1 / 60;

const floorWorld = () => {
  const w = new PhysicsWorld();
  w.add(new Collider('floor', v3(-50, -1, -50), v3(50, 0, 50)));
  return w;
};

/** Just enough of the game for entities to run headless. */
const fakeGame = (physics: PhysicsWorld) => {
  const noop = () => {};
  const g = {
    isHost: true,
    time: 0,
    physics,
    scene: new THREE.Scene(),
    rats: {},
    particles: { burst: noop, stream: noop, ring: noop },
    entity: () => undefined,
    activate: noop,
    sound: noop,
    fx: noop,
    say: noop,
    toast: noop,
    isLocalRat: () => true,
    isHumanRat: () => true,
    chapterComplete: noop,
    LAYER_SCENT: 1,
    LAYER_SIGNAL: 2,
  };
  return g as unknown as GameAPI & { time: number };
};

/** Boba's best jump: jump, then air-jump near the apex. Returns peak feet height. */
const bobaDoubleJumpPeak = (): number => {
  const w = floorWorld();
  const b = new Rat('boba');
  w.add(b.collider);
  b.teleport(v3(0, 0, 0));
  for (let i = 0; i < 5; i++) b.step(STEP, emptyIntent(), w, null);
  let peak = 0;
  for (let i = 0; i < 90; i++) {
    w.beginTick();
    b.step(STEP, { ...emptyIntent(), jump: i === 0 || i === 20, jumpHeld: i < 40 }, w, null);
    peak = Math.max(peak, b.pos.y);
  }
  return peak;
};

describe('fizz bubbles', () => {
  const blow = () => {
    const w = floorWorld();
    const g = fakeGame(w);
    const bubbles = new BubbleSystem();
    bubbles.init(g);
    bubbles.onEvent({ k: 'blowBubble', rat: 'boba', p: [0, 0, 0], dir: [1, 0, 0], charge: 1 }, g);
    const collider = () => w.colliders.find((c) => c.kind === 'bubble')!;
    const settle = (ticks: number) => {
      let maxTop = 0;
      for (let i = 0; i < ticks; i++) {
        w.beginTick();
        bubbles.update(STEP, g);
        maxTop = Math.max(maxTop, collider().max.y);
      }
      return maxTop;
    };
    return { w, g, bubbles, collider, settle };
  };

  it('an unheated bubble hovers low enough for Boba to double-jump onto', () => {
    const { settle } = blow();
    const highestTop = settle(5 * 60);
    expect(highestTop).toBeLessThan(bobaDoubleJumpPeak() - 0.15);
  });

  it('a heated bubble rises above the 6m shelf', () => {
    const { bubbles, collider, settle, g } = blow();
    settle(60);
    const c = collider();
    const center = v3((c.min.x + c.max.x) / 2, (c.min.y + c.max.y) / 2, (c.min.z + c.max.z) / 2);
    for (let i = 0; i < 30; i++) bubbles.streamHit('heat', [center], STEP, g);
    settle(6 * 60);
    expect(collider().max.y).toBeGreaterThan(6.5);
  });
});

describe('flame walls', () => {
  it('go out after about a second of fizz spray, then relight', () => {
    const g = fakeGame(floorWorld());
    const f = new Flame('wall', [0, 0, -2], [1, 3, 2], { kind: 'wall', relight: 5.5 });
    let t = 0;
    while (f.on && t < 3) {
      f.wet(STEP, g);
      f.update(STEP, g);
      t += STEP;
    }
    expect(f.on).toBe(false);
    expect(t).toBeLessThan(1.5);
    for (let i = 0; i < 6 * 60; i++) f.update(STEP, g);
    expect(f.on).toBe(true);
  });
});

describe('rats on the stove', () => {
  it('walk up the 0.3m stove lip without jumping', () => {
    const w = floorWorld();
    w.add(new Collider('stove', v3(1, 0, -5), v3(6, 0.3, 5)));
    const s = new Rat('sourdough');
    w.add(s.collider);
    s.teleport(v3(0, 0, 0));
    for (let i = 0; i < 60; i++) {
      w.beginTick();
      s.step(STEP, { ...emptyIntent(), moveX: 1 }, w, null);
    }
    expect(s.pos.x).toBeGreaterThan(2);
    expect(s.pos.y).toBeCloseTo(0.3, 2);
  });
});
