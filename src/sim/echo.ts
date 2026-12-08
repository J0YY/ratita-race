import type { GameEvent, RatId, RatSnap } from '../core/types';
import { lerpSnap } from './rat';

// Echoes: a recorded performance of one rat (transforms + flags + gameplay events).
// Playback is kinematic and re-fires the events at the right moments. Puzzles react to
// positions and events (not physics), so small differences don't break them. When the
// recording expects ground or open space that isn't there yet, playback pauses and the
// echo shows a "buffering" spinner until the world catches up.

export interface Tape {
  rat: RatId;
  frames: RatSnap[]; // t is ms since start of tape
  events: { t: number; e: GameEvent }[];
  duration: number; // ms
}

export class TapeRecorder {
  private frames: RatSnap[] = [];
  private events: { t: number; e: GameEvent }[] = [];
  private start = 0;
  private lastFrame = -Infinity;

  constructor(
    readonly rat: RatId,
    now: number,
    /** Frames per second to keep (echo stations use 30, segment recordings use 12). */
    readonly hz = 30,
    readonly maxMs = 20_000,
  ) {
    this.start = now;
  }

  elapsed(now: number): number {
    return now - this.start;
  }

  full(now: number): boolean {
    return this.elapsed(now) >= this.maxMs;
  }

  frame(now: number, snap: RatSnap): void {
    const t = now - this.start;
    if (t > this.maxMs) return;
    if (t - this.lastFrame < 1000 / this.hz - 0.5) return;
    this.lastFrame = t;
    this.frames.push({ ...snap, t: Math.round(t) });
  }

  event(now: number, e: GameEvent): void {
    const t = now - this.start;
    if (t > this.maxMs) return;
    this.events.push({ t: Math.round(t), e });
  }

  finish(now: number): Tape {
    return { rat: this.rat, frames: this.frames, events: this.events, duration: Math.min(this.maxMs, Math.round(now - this.start)) };
  }
}

export interface PlayStep {
  snap: RatSnap | null;
  events: GameEvent[];
  done: boolean;
}

export class TapePlayer {
  t = 0; // ms
  paused = false;
  /** Seconds spent stuck at the current spot. */
  stuckFor = 0;
  private frameIdx = 0;
  private eventIdx = 0;
  /** Countdown before playback starts (seconds). */
  delay: number;

  constructor(
    readonly tape: Tape,
    delay = 0,
  ) {
    this.delay = delay;
  }

  get done(): boolean {
    return this.t >= this.tape.duration;
  }

  /** Sample the tape at time t (ms). */
  sample(t: number): RatSnap | null {
    const f = this.tape.frames;
    if (!f.length) return null;
    if (t <= f[0].t) return f[0];
    if (t >= f[f.length - 1].t) return f[f.length - 1];
    while (this.frameIdx > 0 && f[this.frameIdx].t > t) this.frameIdx--;
    while (this.frameIdx < f.length - 2 && f[this.frameIdx + 1].t <= t) this.frameIdx++;
    const a = f[this.frameIdx];
    const b = f[this.frameIdx + 1];
    return lerpSnap(a, b, (t - a.t) / Math.max(1, b.t - a.t));
  }

  /**
   * Advance playback. `canProceed(next)` lets the game veto moving into a spot that isn't
   * valid yet (no ground / blocked); the echo then waits ("buffering").
   */
  advance(dtMs: number, canProceed: (next: RatSnap) => boolean): PlayStep {
    if (this.delay > 0) {
      this.delay -= dtMs / 1000;
      return { snap: this.sample(0), events: [], done: false };
    }
    const nextT = Math.min(this.tape.duration, this.t + dtMs);
    const next = this.sample(nextT);
    if (next && !canProceed(next)) {
      this.paused = true;
      this.stuckFor += dtMs / 1000;
      return { snap: this.sample(this.t), events: [], done: false };
    }
    this.paused = false;
    this.stuckFor = 0;
    this.t = nextT;
    const events: GameEvent[] = [];
    while (this.eventIdx < this.tape.events.length && this.tape.events[this.eventIdx].t <= this.t) {
      events.push(this.tape.events[this.eventIdx].e);
      this.eventIdx++;
    }
    return { snap: next, events, done: this.done };
  }
}

// ---------------------------------------------------------------------------------------
// Compact encoding for saves: frames → flat number arrays (much smaller JSON).
// ---------------------------------------------------------------------------------------

export interface PackedTape {
  r: RatId;
  d: number;
  /** [t, x, y, z, yaw, flags, vx, vy, vz, aimYaw, aimPitch] * n, rounded */
  f: number[];
  e: [number, GameEvent][];
}

const FIELDS = 11;
const r2 = (v: number) => Math.round(v * 100) / 100;

export function packTape(t: Tape): PackedTape {
  const f: number[] = [];
  for (const s of t.frames) f.push(s.t, r2(s.p[0]), r2(s.p[1]), r2(s.p[2]), r2(s.yaw), s.f, r2(s.v[0]), r2(s.v[1]), r2(s.v[2]), r2(s.aim[0]), r2(s.aim[1]));
  return { r: t.rat, d: t.duration, f, e: t.events.map((x) => [x.t, x.e]) };
}

export function unpackTape(p: PackedTape): Tape {
  const frames: RatSnap[] = [];
  for (let i = 0; i + FIELDS <= p.f.length; i += FIELDS) {
    const a = p.f;
    frames.push({ t: a[i], p: [a[i + 1], a[i + 2], a[i + 3]], yaw: a[i + 4], f: a[i + 5], v: [a[i + 6], a[i + 7], a[i + 8]], aim: [a[i + 9], a[i + 10]] });
  }
  return { rat: p.r, duration: p.d, frames, events: p.e.map(([t, e]) => ({ t, e })) };
}
