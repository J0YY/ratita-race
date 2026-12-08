// Online rooms over the in-process signal (relay path: Node has no WebRTC), and
// Supabase Nest saves against a fake of the two SQL functions.
import { afterEach, describe, expect, it } from 'vitest';
import { P2PNet } from '../src/net/p2p';
import { LocalSignal } from '../src/net/signal';
import { SupabaseNests } from '../src/save/nestStore';
import { newNest, type Nest } from '../src/save/nestModel';

const nets: P2PNet[] = [];
const mk = () => {
  const n = new P2PNet(() => new LocalSignal(), [], false);
  nets.push(n);
  return n;
};
const until = async (f: () => boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

afterEach(() => {
  for (const n of nets.splice(0)) n.close();
});

describe('P2P rooms (relay)', () => {
  it('host and guest find each other and exchange messages', async () => {
    const host = mk();
    const guest = mk();
    let hostPeer = false;
    host.onPeer = (on) => (hostPeer = on);
    const code = await host.create();
    expect(code).toMatch(/^[A-Z0-9]{4}$/);
    await guest.join(code.toLowerCase());
    expect(guest.role).toBe('guest');
    await until(() => hostPeer);

    const atGuest: unknown[] = [];
    const atHost: unknown[] = [];
    guest.onRelay = (d) => atGuest.push(d);
    host.onRelay = (d) => atHost.push(d);
    for (let i = 0; i < 5; i++) host.send({ t: 'world', i });
    guest.send({ t: 'rat', x: 1 });
    await until(() => atGuest.length === 5 && atHost.length === 1);
    expect(atGuest.map((d: any) => d.i)).toEqual([0, 1, 2, 3, 4]); // order kept
    expect(host.link).toBe('relay');
    expect(host.extraDelayMs).toBe(100);
    await until(() => host.rtt > 0, 4000); // pings round-trip
  }, 10000);

  it('refuses unknown codes and a third rat', async () => {
    await expect(mk().join('ZZZZ')).rejects.toThrow('No game with code ZZZZ');
    const host = mk();
    const code = await host.create();
    await mk().join(code);
    await expect(mk().join(code)).rejects.toThrow('already has two rats');
  }, 10000);

  it('promotes the guest when the host leaves', async () => {
    const host = mk();
    const guest = mk();
    const code = await host.create();
    await guest.join(code);
    let role = '';
    let peer: boolean | null = null;
    guest.onRole = (r) => (role = r);
    guest.onPeer = (on) => (peer = on);
    host.close();
    await until(() => role === 'host');
    expect(peer).toBe(false);
    expect(guest.role).toBe('host');
    // ...and the room stays joinable.
    const next = mk();
    await next.join(code);
    expect(next.role).toBe('guest');
  }, 10000);
});

/** In-memory stand-in for get_nest / save_nest with the same compare-and-swap rules. */
function fakeDb() {
  const rows = new Map<string, { data: Nest; ver: number }>();
  let interfere: (() => void) | null = null;
  const rpc = async (fn: string, a: Record<string, any>) => {
    const row = rows.get(a.p_code);
    if (fn === 'get_nest') return { data: row ? [{ nest: row.data, ver: row.ver }] : [], error: null };
    if (interfere) {
      const f = interfere;
      interfere = null;
      f();
    }
    const cur = rows.get(a.p_code);
    if ((cur?.ver ?? 0) !== a.p_version) return { data: [{ ok: false, nest: cur?.data ?? null, ver: cur?.ver ?? 0 }], error: null };
    const ver = (cur?.ver ?? 0) + 1;
    rows.set(a.p_code, { data: structuredClone(a.p_data), ver });
    return { data: [{ ok: true, nest: null, ver }], error: null };
  };
  return { rows, rpc, interfereOnce: (f: () => void) => (interfere = f) };
}

const member = (id: string, last: number) => ({ id, name: id, last, seen: last, badges: [], rat: 'boba' as const });

describe('Supabase Nest saves', () => {
  it('creates, reloads and keeps both players progress on conflict', async () => {
    const db = fakeDb();
    const a = new SupabaseNests(db.rpc);
    const b = new SupabaseNests(db.rpc);
    expect(await a.load('NEST1')).toBeNull();

    const na = newNest('NEST1');
    na.members.ann = member('ann', 3);
    na.furthest = 3;
    await a.save(na);
    expect(db.rows.get('NEST1')!.ver).toBe(1);

    const nb = (await b.load('NEST1'))!;
    expect(nb.members.ann.last).toBe(3);

    // Ann saves again while Bo is mid-save: Bo's write must not clobber Ann's.
    nb.members.bo = member('bo', 2);
    db.interfereOnce(() => {
      const cur = db.rows.get('NEST1')!;
      const d = structuredClone(cur.data);
      d.members.ann.last = 5;
      d.furthest = 5;
      db.rows.set('NEST1', { data: d, ver: cur.ver + 1 });
    });
    const merged = await b.save(nb);
    const stored = db.rows.get('NEST1')!;
    expect(stored.ver).toBe(3);
    expect(stored.data.members.ann.last).toBe(5);
    expect(stored.data.members.bo.last).toBe(2);
    expect(stored.data.furthest).toBe(5);
    expect(merged.members.ann.last).toBe(5);
  });

  it('surfaces database errors', async () => {
    const s = new SupabaseNests(async () => ({ data: null, error: { message: 'permission denied' } }));
    await expect(s.load('ABCD')).rejects.toThrow('permission denied');
  });
});
