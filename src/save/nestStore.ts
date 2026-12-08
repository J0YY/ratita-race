import { randomCode } from '../core/util';
import type { RatId } from '../core/types';
import { isNest, MAX_NEST_BYTES, mergeNest, newNest, NEST_CODE_RE, upgradeNest, type Nest } from './nestModel';
import { backend, supabase } from '../net/backend';

// Client-side Nest storage: the server (our Node server or Supabase) is the shared source of
// truth; localStorage is a cache + offline fallback. Every save merges, so nothing is clobbered.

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

/** Where shared Nests live: our Node server, or Supabase (two SQL functions; see supabase/migrations). */
interface RemoteNests {
  load(code: string): Promise<Nest | null>;
  /** Save, merging with whatever is stored; returns the merged result. */
  save(n: Nest): Promise<Nest>;
}

class ServerNests implements RemoteNests {
  async load(code: string): Promise<Nest | null> {
    const r = await fetch(`/api/nest/${code}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    return isNest(j) ? j : null;
  }

  async save(n: Nest): Promise<Nest> {
    const r = await fetch(`/api/nest/${n.code}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(n) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const merged = await r.json();
    return isNest(merged) ? merged : n;
  }
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** Supabase: compare-and-swap on a version number, merging and retrying on conflict. */
export class SupabaseNests implements RemoteNests {
  private versions = new Map<string, { ver: number; nest: Nest | null }>();

  constructor(private rpc: Rpc) {}

  async load(code: string): Promise<Nest | null> {
    const { data, error } = await this.rpc('get_nest', { p_code: code });
    if (error) throw new Error(error.message);
    const row = (data as { nest: unknown; ver: number }[] | null)?.[0];
    const nest = row && isNest(row.nest) ? row.nest : null;
    this.versions.set(code, { ver: nest ? row!.ver : 0, nest });
    return nest;
  }

  async save(n: Nest): Promise<Nest> {
    if (!this.versions.has(n.code)) await this.load(n.code);
    for (let attempt = 0; attempt < 5; attempt++) {
      const known = this.versions.get(n.code)!;
      const merged = known.nest ? { ...mergeNest(known.nest, n), code: n.code } : n;
      if (JSON.stringify(merged).length > MAX_NEST_BYTES) throw new Error('Nest too large');
      const { data, error } = await this.rpc('save_nest', { p_code: n.code, p_data: merged, p_version: known.ver });
      if (error) throw new Error(error.message);
      const row = (data as { ok: boolean; nest: unknown; ver: number }[] | null)?.[0];
      if (!row) throw new Error('No answer from save_nest');
      if (row.ok) {
        this.versions.set(n.code, { ver: row.ver, nest: merged });
        return merged;
      }
      // Someone saved in between: merge with their copy and try again.
      this.versions.set(n.code, { ver: row.ver, nest: isNest(row.nest) ? row.nest : null });
    }
    throw new Error('Nest is busy — try again');
  }
}

export class NestStore {
  serverOk = true;
  lastError = '';
  /** False when this build has nowhere to share Nests (saves stay on this device). */
  readonly shared: boolean;

  constructor(private remote: RemoteNests | null = defaultRemote()) {
    this.shared = !!remote;
    if (!remote) this.serverOk = false;
  }

  async load(code: string): Promise<Nest> {
    const local = readLocal(code);
    let remote: Nest | null = null;
    try {
      if (!this.remote) throw new Error('no shared storage');
      remote = await this.remote.load(code);
      this.serverOk = true;
    } catch (e) {
      this.serverOk = false;
      this.lastError = String(e);
    }
    let n = remote && local ? mergeNest(remote, local) : (remote ?? local ?? newNest(code));
    n = { ...upgradeNest(n), code };
    writeLocal(n);
    return n;
  }

  /** Save (merging with whatever is stored remotely) and return the merged result. */
  async save(n: Nest): Promise<Nest> {
    n.updated = Date.now();
    writeLocal(n);
    if (!this.remote) return n;
    try {
      const merged = await this.remote.save(n);
      this.serverOk = true;
      writeLocal(merged);
      return merged;
    } catch (e) {
      this.serverOk = false;
      this.lastError = String(e);
    }
    return n;
  }
}

function defaultRemote(): RemoteNests | null {
  const sb = supabase();
  if (sb) return new SupabaseNests((fn, args) => sb.rpc(fn, args));
  return backend() === 'none' ? null : new ServerNests();
}

export function touchMember(n: Nest, p: Player, rat: RatId): void {
  const m = n.members[p.id];
  if (m) {
    m.name = p.name;
    m.rat = rat;
  } else n.members[p.id] = { id: p.id, name: p.name, last: 0, seen: 0, badges: [], rat };
}
