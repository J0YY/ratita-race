import * as THREE from 'three';
import type { Collider, PhysicsWorld, V3 } from '../core/physics';
import type { FxEvent, GameEvent, RatId } from '../core/types';
import type { Particles } from '../render/particles';
import type { Rat } from '../sim/rat';
import type { SfxName } from '../audio/sfx';

export type Speaker = RatId | 'optima' | 'brewno' | 'sign';

/** What a rat can do with an entity right now (shown as a prompt). */
export interface Interaction {
  /** Which button triggers it. */
  action: 'ability' | 'interact';
  kind: 'chew' | 'hack' | 'interact' | 'station' | 'boost' | 'grab' | 'throw' | 'minigame' | 'push' | 'drive';
  label: string;
  target: string;
  /** Hold duration (seconds) for chew. */
  hold?: number;
  /** Arrow count for hack. */
  hackLength?: number;
  /** Squared-ish distance used to pick the nearest interaction. */
  dist: number;
  /** After it works, swing the camera here for a moment so you can see what changed. */
  peek?: [number, number, number];
  /** For 'drive': the machine Boba takes control of once hacked. */
  drive?: string;
}

/** The part of the game that entities are allowed to use. */
export interface GameAPI {
  readonly isHost: boolean;
  /** Simulation time in seconds (host clock on the host; local clock on guests). */
  readonly time: number;
  readonly physics: PhysicsWorld;
  readonly scene: THREE.Scene;
  readonly rats: Record<RatId, Rat>;
  readonly particles: Particles;
  entity<T extends Entity>(id: string): T | undefined;
  /** Host only: turn an entity on/off (doors, lifts, valves...). */
  activate(id: string, on: boolean, by?: RatId): void;
  /** Play a sound locally, attenuated by distance to the nearest local camera. */
  sound(name: SfxName, at?: V3, vol?: number): void;
  /** Host: play an effect locally and on the guest. */
  fx(e: FxEvent): void;
  say(speaker: Speaker, text: string, seconds?: number): void;
  toast(text: string, seconds?: number): void;
  isLocalRat(id: RatId): boolean;
  /** Rats that a human (local or remote) is actively driving. */
  isHumanRat(id: RatId): boolean;
  /** A solo player's parked partner who is set to follow (they lend a paw with heavy things). */
  isFollowing?(id: RatId): boolean;
  /** A solo player's parked partner (either mode). */
  isParked?(id: RatId): boolean;
  /** Chapter-complete hook (host). */
  chapterComplete(): void;
  /** Scent/signal layer numbers for sense-only objects. */
  readonly LAYER_SCENT: number;
  readonly LAYER_SIGNAL: number;
}

export abstract class Entity {
  readonly object = new THREE.Group();
  readonly colliders: Collider[] = [];
  /** Checkpoint index this entity's puzzle belongs to; used to pre-solve when starting later. */
  section = 0;
  /** If set, entity is skipped by host sync (purely local/decorative). */
  localOnly = false;

  constructor(readonly id: string) {
    this.object.name = id;
  }

  /** Called once when added to the game. */
  init(_g: GameAPI): void {}

  /** Host-authoritative simulation. Runs on the host only. */
  update(_dt: number, _g: GameAPI): void {}

  /** Runs on every machine every tick (visuals, guest-side smoothing). */
  visual(_dt: number, _g: GameAPI): void {}

  /** Serializable state the host sends to the guest. `undefined` = nothing to sync. */
  getState(): unknown {
    return undefined;
  }
  setState(_s: unknown, _g: GameAPI): void {}

  /** Host: handle a gameplay event aimed at this entity. */
  onEvent(_ev: GameEvent, _g: GameAPI): void {}

  /** Host: toggled by another entity (lever → door, etc). */
  activate(_on: boolean, _g: GameAPI, _by?: RatId): void {}

  /** What can this rat do with me? (runs on the rat owner's machine) */
  interactionFor(_rat: Rat, _g: GameAPI): Interaction | null {
    return null;
  }

  /** Jump straight to the solved state (when starting from a later checkpoint). */
  presolve(_g: GameAPI): void {}

  /** Should this rat be knocked out? (checked by the rat owner's machine) */
  hurts(_rat: Rat, _g: GameAPI): boolean {
    return false;
  }

  /** Is this a bad place to drop a rat, even if it's harmless right now? (used by teleports/respawns) */
  unsafe(rat: Rat, g: GameAPI): boolean {
    return this.hurts(rat, g);
  }

  /** Air pushing on this rat (target velocity, m/s), or null. Runs on the rat owner's machine. */
  windAt(_rat: Rat): V3 | null {
    return null;
  }

  /** Gadget hit volume (min/max) or null. */
  hitBox(): { min: V3; max: V3 } | null {
    return null;
  }

  /** Host: sriracha heat applied (amount per second * dt). */
  heat(_amount: number, _g: GameAPI): void {}

  /** Host: fizz spray applied. */
  wet(_amount: number, _g: GameAPI): void {}

  /** Host: Sourdough's ground pound landed at a position. */
  pounded(_at: V3, _rat: RatId, _g: GameAPI): void {}

  /**
   * Host: a gadget stream (sriracha heat or fizz spray) passes through `pts` this tick.
   * Default: test against hitBox() and forward to heat()/wet().
   */
  streamHit(kind: 'heat' | 'wet', pts: V3[], amount: number, g: GameAPI): void {
    const hb = this.hitBox();
    if (!hb) return;
    const pad = 0.35;
    const hit = pts.some(
      (p) =>
        p.x > hb.min.x - pad && p.x < hb.max.x + pad && p.y > hb.min.y - pad && p.y < hb.max.y + pad && p.z > hb.min.z - pad && p.z < hb.max.z + pad,
    );
    if (!hit) return;
    if (kind === 'heat') this.heat(amount, g);
    else this.wet(amount, g);
  }
}

/** Helper for proximity checks against an entity's anchor point. */
export function near(rat: Rat, p: V3, r: number, dy = 1.4): number | null {
  const dx = rat.pos.x - p.x;
  const dz = rat.pos.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d > r || Math.abs(rat.pos.y - p.y) > dy) return null;
  return d;
}
