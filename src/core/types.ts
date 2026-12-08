// Shared types used across simulation, networking, echoes and saves.

export type RatId = 'sourdough' | 'boba';
export const RAT_IDS: readonly RatId[] = ['sourdough', 'boba'] as const;
export const otherRat = (id: RatId): RatId => (id === 'sourdough' ? 'boba' : 'sourdough');
export const RAT_NAMES: Record<RatId, string> = { sourdough: 'Sourdough', boba: 'Boba' };

export type GadgetId = 'sriracha' | 'fizz';
export const GADGET_OF: Record<RatId, GadgetId> = { sourdough: 'sriracha', boba: 'fizz' };

export type Vec3T = [number, number, number];

/** What a controller wants a physics-driven rat to do this tick. */
export interface RatIntent {
  /** World-space desired horizontal movement, magnitude 0..1. */
  moveX: number;
  moveZ: number;
  jump: boolean; // pressed this tick
  jumpHeld: boolean;
  pound: boolean; // pressed this tick
  ability: boolean; // pressed this tick (chew / hack / boost)
  abilityHeld: boolean;
  interact: boolean; // pressed this tick (levers, grab partner, echo station)
  gadget: boolean; // pressed this tick
  gadgetHeld: boolean;
  gadget2: boolean;
  gadget2Held: boolean;
  /** Aim direction (usually the camera's). */
  aimYaw: number;
  aimPitch: number;
}

export const emptyIntent = (aimYaw = 0, aimPitch = 0): RatIntent => ({
  moveX: 0,
  moveZ: 0,
  jump: false,
  jumpHeld: false,
  pound: false,
  ability: false,
  abilityHeld: false,
  interact: false,
  gadget: false,
  gadgetHeld: false,
  gadget2: false,
  gadget2Held: false,
  aimYaw,
  aimPitch,
});

/** Bit flags packed into rat snapshots. */
export const RatFlag = {
  Grounded: 1 << 0,
  Gliding: 1 << 1,
  Firing: 1 << 2, // sriracha stream
  Spraying: 1 << 3, // fizz spray
  Chewing: 1 << 4,
  Knocked: 1 << 5,
  Carried: 1 << 6,
  Pounding: 1 << 7,
  Hacking: 1 << 8,
  Charging: 1 << 9, // shaking the fizz can
  Running: 1 << 10,
  HasGadget: 1 << 11,
  InTube: 1 << 12,
  Grabbing: 1 << 13,
} as const;

/**
 * Compact rat state. Used for: network sync, echo tapes, segment recordings.
 * Keep it small: it's sent 20x/second and stored in saves.
 */
export interface RatSnap {
  t: number; // ms (sender clock for net, tape-relative for echoes)
  p: Vec3T;
  v: Vec3T;
  yaw: number;
  aim: [number, number];
  f: number; // RatFlag bits
}

/** Gameplay events. Some go to the world authority (host), some to a rat's owner. */
export type GameEvent =
  | { k: 'chew'; rat: RatId; target: string }
  | { k: 'hack'; rat: RatId; target: string }
  | { k: 'interact'; rat: RatId; target: string }
  | { k: 'blowBubble'; rat: RatId; p: Vec3T; dir: Vec3T; charge: number }
  | { k: 'pound'; rat: RatId; p: Vec3T }
  | { k: 'checkpoint'; rat: RatId; id: string }
  | { k: 'pickup'; rat: RatId; target: string }
  /** Push (+1) / pull (-1) / hold (0) a grabbed crate along its track; `on: 0` lets go. */
  | { k: 'push'; rat: RatId; target: string; dir: number; on: number }
  /** Boba steering a hacked machine (stick x/y, quantized). */
  | { k: 'drive'; rat: RatId; target: string; x: number; y: number }
  // rat-targeted (routed to the owner of `target`)
  | { k: 'boost'; rat: RatId; target: RatId }
  | { k: 'grab'; rat: RatId; target: RatId }
  | { k: 'throw'; rat: RatId; target: RatId; dir: Vec3T }
  | { k: 'drop'; rat: RatId; target: RatId }
  // minigame
  | { k: 'mgJoin'; rat: RatId; mg: string; on: boolean };

export const RAT_TARGETED_EVENTS = new Set<GameEvent['k']>(['boost', 'grab', 'throw', 'drop']);

/** One-shot visual/audio effects broadcast by the host so both screens see them. */
export interface FxEvent {
  fx: string;
  p?: Vec3T;
  n?: number;
  s?: string;
}
