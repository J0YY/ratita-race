import { randomCode } from '../core/util';
import type { RatId } from '../core/types';
import { isNest, mergeNest, newNest, NEST_CODE_RE, type Nest } from './nestModel';

// Client-side Nest storage: the server is the shared source of truth; localStorage is a
// cache + offline fallback. Every save merges, so nothing is ever clobbered.

const LS_PLAYER = 'ratrace.player';
const LS_NEST_CODE = 'ratrace.nestCode';
const lsNest = (code: string) => `ratrace.nest.${code}`;

export interface Player {
  id: string;
  name: string;
}

export function getPlayer(): Player {
  try {
    const raw = localStorage.getItem(LS_PLAYER);
    if (raw) {
      const p = JSON.parse(raw) as Player;
      if (p.id && p.name) return p;
    }
  } catch {
    /* ignore */
  }
  const p = { id: crypto.randomUUID(), name: `Rat ${randomCode(3)}` };
  localStorage.setItem(LS_PLAYER, JSON.stringify(p));
  return p;
}

export function setPlayerName(name: string): Player {
  const p = getPlayer();
  p.name = name.trim().slice(0, 20) || p.name;
  localStorage.setItem(LS_PLAYER, JSON.stringify(p));
  return p;
}

export function getNestCode(): string {
  let c = localStorage.getItem(LS_NEST_CODE);
  if (!c || !NEST_CODE_RE.test(c)) {
    c = randomCode(6);
    localStorage.setItem(LS_NEST_CODE, c);
  }
  return c;
}

export function setNestCode(code: string): string {
  const c = code.trim().toUpperCase();
  if (!NEST_CODE_RE.test(c)) throw new Error('Nest codes are 4–8 letters/numbers.');
  localStorage.setItem(LS_NEST_CODE, c);
  return c;
}

function readLocal(code: string): Nest | null {
  try {
    const raw = localStorage.getItem(lsNest(code));
    if (!raw) return null;
    const n = JSON.parse(raw);
    return isNest(n) ? n : null;
  } catch {
    return null;
  }
}

function writeLocal(n: Nest): void {
  try {
    localStorage.setItem(lsNest(n.code), JSON.stringify(n));
  } catch {
    // Quota exceeded: drop recordings (they're the big part) and keep progress.
    try {
      localStorage.setItem(lsNest(n.code), JSON.stringify({ ...n, segments: {} }));
    } catch {
      /* give up silently; the server copy still exists */
    }
  }
}

export class NestStore {
  serverOk = true;
  lastError = '';

  async load(code: string): Promise<Nest> {
    const local = readLocal(code);
    let remote: Nest | null = null;
    try {
      const r = await fetch(`/api/nest/${code}`);
      if (r.ok) {
        const j = await r.json();
        if (isNest(j)) remote = j;
      } else if (r.status !== 404) throw new Error(`HTTP ${r.status}`);
      this.serverOk = true;
    } catch (e) {
      this.serverOk = false;
      this.lastError = String(e);
    }
    let n = remote && local ? mergeNest(remote, local) : (remote ?? local ?? newNest(code));
    n = { ...n, code };
    writeLocal(n);
    return n;
  }

  /** Save (merging with whatever is on the server) and return the merged result. */
  async save(n: Nest): Promise<Nest> {
    n.updated = Date.now();
    writeLocal(n);
    try {
      const r = await fetch(`/api/nest/${n.code}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(n) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const merged = await r.json();
      this.serverOk = true;
      if (isNest(merged)) {
        writeLocal(merged);
        return merged;
      }
    } catch (e) {
      this.serverOk = false;
      this.lastError = String(e);
    }
    return n;
  }
}

export function touchMember(n: Nest, p: Player, rat: RatId): void {
  const m = n.members[p.id];
  if (m) {
    m.name = p.name;
    m.rat = rat;
  } else n.members[p.id] = { id: p.id, name: p.name, last: 0, seen: 0, badges: [], rat };
}
