// The Nest: a save shared by two players (or one, playing solo).
// Pure data + merge logic — imported by both the browser and the server.

import type { RatId } from '../core/types';
import type { PackedTape } from '../sim/echo';

export type PlayMode = 'solo' | 'split' | 'online' | 'catchup';

export interface NestMember {
  id: string;
  name: string;
  /** Furthest checkpoint index this player has personally reached. */
  last: number;
  /** Last time they played (ms epoch). */
  seen: number;
  badges: string[];
  rat: RatId;
}

export interface NestClear {
  by: string;
  pid: string;
  mode: PlayMode;
  at: number;
}

export interface NestSegment {
  by: string;
  pid: string;
  at: number;
  mode: PlayMode;
  /** Recorded runs of each rat from this checkpoint to the next. */
  tapes: Partial<Record<RatId, PackedTape>>;
}

export interface NestCompletion {
  by: string;
  pid: string;
  at: number;
  ms: number;
  mode: PlayMode;
}

export interface Nest {
  v: 1;
  code: string;
  created: number;
  updated: number;
  chapter: string;
  members: Record<string, NestMember>;
  furthest: number;
  /** cleared[i] = first time anyone reached checkpoint i. */
  cleared: Record<string, NestClear>;
  /** segments[i] = recording of the run from checkpoint i to i+1. */
  segments: Record<string, NestSegment>;
  settings: { waitForMe: number };
  completions: NestCompletion[];
  /** Level layout the checkpoint numbers refer to (missing = 1). */
  layout?: number;
}

/**
 * Layout 2 added the Back Bar, Ice Machine and Air Handler checkpoints before BREWNO, so the
 * boss moved from checkpoint 5 to 8. Checkpoint 5 is still the same spot (the top of the toast
 * stairs), so progress carries over; only the old boss-fight recording no longer fits.
 */
export const LAYOUT = 2;

export function upgradeNest(n: Nest): Nest {
  if ((n.layout ?? 1) >= LAYOUT) return n;
  const segments = { ...n.segments };
  delete segments['5'];
  return { ...n, layout: LAYOUT, segments };
}

export const NEST_CODE_RE = /^[A-Z0-9]{4,8}$/;
export const MAX_NEST_BYTES = 6 * 1024 * 1024;

export function newNest(code: string, chapter = 'microkitchen'): Nest {
  const now = Date.now();
  return { v: 1, code, created: now, updated: now, chapter, members: {}, furthest: 0, cleared: {}, segments: {}, settings: { waitForMe: 0 }, completions: [], layout: LAYOUT };
}

/** Merge two versions of a nest without losing anyone's progress. */
export function mergeNest(a0: Nest, b0: Nest): Nest {
  const a = upgradeNest(a0);
  const b = upgradeNest(b0);
  const out: Nest = {
    layout: LAYOUT,
    v: 1,
    code: a.code,
    created: Math.min(a.created, b.created),
    updated: Math.max(a.updated, b.updated),
    chapter: a.chapter,
    members: {},
    furthest: Math.max(a.furthest, b.furthest),
    cleared: { ...b.cleared },
    segments: { ...a.segments },
    settings: a.updated >= b.updated ? { ...a.settings } : { ...b.settings },
    completions: [],
  };
  // Members: keep the furthest progress and union badges.
  for (const id of new Set([...Object.keys(a.members), ...Object.keys(b.members)])) {
    const ma = a.members[id];
    const mb = b.members[id];
    if (!ma || !mb) {
      out.members[id] = { ...(ma ?? mb)! };
      continue;
    }
    const newer = ma.seen >= mb.seen ? ma : mb;
    out.members[id] = {
      id,
      name: newer.name,
      last: Math.max(ma.last, mb.last),
      seen: Math.max(ma.seen, mb.seen),
      badges: [...new Set([...ma.badges, ...mb.badges])],
      rat: newer.rat,
    };
  }
  // Cleared: keep the earliest clear per checkpoint.
  for (const [k, v] of Object.entries(a.cleared)) {
    const o = out.cleared[k];
    if (!o || v.at < o.at) out.cleared[k] = v;
  }
  // Segments: keep the newest recording per checkpoint.
  for (const [k, v] of Object.entries(b.segments)) {
    const o = out.segments[k];
    if (!o || v.at > o.at) out.segments[k] = v;
  }
  // Completions: union by (pid, at)
  const seen = new Set<string>();
  for (const c of [...a.completions, ...b.completions]) {
    const key = `${c.pid}:${c.at}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.completions.push(c);
  }
  out.completions.sort((x, y) => x.at - y.at);
  return out;
}

/** Light validation for data coming over the wire. */
export function isNest(x: unknown): x is Nest {
  if (!x || typeof x !== 'object') return false;
  const n = x as Nest;
  return (
    n.v === 1 &&
    typeof n.code === 'string' &&
    NEST_CODE_RE.test(n.code) &&
    typeof n.members === 'object' &&
    typeof n.cleared === 'object' &&
    typeof n.segments === 'object' &&
    typeof n.furthest === 'number' &&
    Array.isArray(n.completions)
  );
}

/** Highest checkpoint the given player may reach under the "wait for me" setting. */
export function progressCap(n: Nest, pid: string): number {
  const cap = n.settings.waitForMe;
  if (!cap) return Infinity;
  const others = Object.values(n.members).filter((m) => m.id !== pid);
  if (!others.length) return Infinity;
  const slowest = Math.min(...others.map((m) => m.last));
  return slowest + cap;
}

/** What happened since a player last visited (for the "previously on…" recap). */
export function recapFor(n: Nest, pid: string, checkpointTitles: string[]): string[] {
  const me = n.members[pid];
  const since = me?.seen ?? 0;
  const lines: string[] = [];
  const entries = Object.entries(n.cleared)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([, v]) => v.pid !== pid && v.at > since)
    .sort((x, y) => x[0] - y[0]);
  for (const [i, v] of entries) {
    const how = v.mode === 'solo' ? 'solo (swapping rats)' : v.mode === 'catchup' ? 'catching up' : v.mode === 'online' ? 'online co-op' : 'couch co-op';
    lines.push(`${v.by} reached “${checkpointTitles[i] ?? `checkpoint ${i}`}” — ${how}`);
  }
  for (const c of n.completions) if (c.pid !== pid && c.at > since) lines.push(`${c.by} beat BREWNO! (${Math.round(c.ms / 1000)}s)`);
  return lines;
}
