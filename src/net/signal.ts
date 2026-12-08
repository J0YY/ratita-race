// Room "signaling": who is in a room (presence) plus small messages between members.
// Used to find your partner and set up the WebRTC link, and as a fallback relay.
//
//  - SupabaseSignal: Supabase Realtime channel (presence + broadcast). Works across the internet.
//  - LocalSignal: BroadcastChannel between tabs of the same browser. For dev/testing without
//    a Supabase project (?net=local), and for unit tests in Node.

import type { SupabaseClient, RealtimeChannel } from '@supabase/supabase-js';

export interface Member {
  key: string;
  role?: 'host' | 'guest';
  t?: number;
}

export interface SignalMsg {
  type: string;
  from: string;
  to?: string;
  data?: any;
}

export interface Signal {
  readonly me: string;
  /** Join the room topic; resolves once we know who else is there. */
  join(topic: string): Promise<void>;
  /** Everyone in the room, including us once we've tracked. */
  members(): Member[];
  /** Announce ourselves (role etc.) to the room. */
  track(meta: Omit<Member, 'key'>): Promise<void>;
  send(type: string, data?: unknown, to?: string): void;
  onMessage: (m: SignalMsg) => void;
  onMembers: () => void;
  /** The signaling connection dropped for good. */
  onLost: () => void;
  leave(): void;
}

const withTimeout = <T>(p: Promise<T>, ms: number, msg: string): Promise<T> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });

// ---------------------------------------------------------------------------------------

export class SupabaseSignal implements Signal {
  readonly me = crypto.randomUUID();
  onMessage: (m: SignalMsg) => void = () => {};
  onMembers: () => void = () => {};
  onLost: () => void = () => {};
  private ch: RealtimeChannel | null = null;
  private joined = false;
  private left = false;

  constructor(private client: SupabaseClient) {}

  async join(topic: string): Promise<void> {
    const ch = this.client.channel(topic, { config: { broadcast: { self: false, ack: false }, presence: { key: this.me, enabled: true } } });
    this.ch = ch;
    let firstSync: () => void = () => {};
    const synced = new Promise<void>((r) => (firstSync = r));
    ch.on('presence', { event: 'sync' }, () => {
      firstSync();
      this.onMembers();
    });
    ch.on('broadcast', { event: 'm' }, ({ payload }) => {
      const m = payload as SignalMsg;
      if (m.to && m.to !== this.me) return;
      this.onMessage(m);
    });
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        ch.subscribe((status, err) => {
          if (status === 'SUBSCRIBED') {
            this.joined = true;
            resolve();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (!this.joined) {
              if (err) console.warn('[online]', status, err);
              reject(new Error("Couldn't reach the online service. Check your connection and try again."));
            }
            else if (!this.left && status !== 'CHANNEL_ERROR') this.onLost();
          }
        });
      }),
      10_000,
      'Could not reach the online service.',
    );
    // Presence state arrives right after joining; don't wait forever on an empty room.
    await Promise.race([synced, new Promise((r) => setTimeout(r, 1500))]);
  }

  members(): Member[] {
    const st = (this.ch?.presenceState() ?? {}) as Record<string, Omit<Member, 'key'>[]>;
    return Object.entries(st).map(([key, metas]) => ({ key, ...(metas[metas.length - 1] ?? {}) }));
  }

  async track(meta: Omit<Member, 'key'>): Promise<void> {
    await this.ch?.track(meta);
  }

  send(type: string, data?: unknown, to?: string): void {
    void this.ch?.send({ type: 'broadcast', event: 'm', payload: { type, from: this.me, to, data } satisfies SignalMsg });
  }

  leave(): void {
    this.left = true;
    if (this.ch) void this.client.removeChannel(this.ch);
    this.ch = null;
  }
}

// ---------------------------------------------------------------------------------------

type LocalWire =
  | { k: 'hello'; from: string; meta: Omit<Member, 'key'> | null; reply?: boolean }
  | { k: 'bye'; from: string }
  | { k: 'msg'; m: SignalMsg };

/** Same-browser signaling over BroadcastChannel (with heartbeats standing in for presence). */
export class LocalSignal implements Signal {
  readonly me = crypto.randomUUID();
  onMessage: (m: SignalMsg) => void = () => {};
  onMembers: () => void = () => {};
  onLost: () => void = () => {};
  private bc: BroadcastChannel | null = null;
  private meta: Omit<Member, 'key'> | null = null;
  private others = new Map<string, { meta: Omit<Member, 'key'> | null; seen: number }>();
  private beat: ReturnType<typeof setInterval> | null = null;

  async join(topic: string): Promise<void> {
    const bc = new BroadcastChannel(`ratrace-sig:${topic}`);
    this.bc = bc;
    bc.onmessage = (ev: MessageEvent<LocalWire>) => this.onWire(ev.data);
    this.post({ k: 'hello', from: this.me, meta: null });
    this.beat = setInterval(() => {
      this.post({ k: 'hello', from: this.me, meta: this.meta });
      const now = Date.now();
      let changed = false;
      for (const [k, o] of this.others) if (now - o.seen > 12000) (this.others.delete(k), (changed = true));
      if (changed) this.onMembers();
    }, 1000);
    // Background tabs throttle timers, so pruning is lenient; a closing tab says bye at once.
    globalThis.addEventListener?.('pagehide', this.byeOnHide);
    await new Promise((r) => setTimeout(r, 400));
  }

  private byeOnHide = (): void => this.post({ k: 'bye', from: this.me });

  private onWire(w: LocalWire): void {
    if (w.k === 'hello') {
      const prev = this.others.get(w.from);
      this.others.set(w.from, { meta: w.meta, seen: Date.now() });
      if (!w.reply) this.post({ k: 'hello', from: this.me, meta: this.meta, reply: true });
      if (!prev || JSON.stringify(prev.meta) !== JSON.stringify(w.meta)) this.onMembers();
    } else if (w.k === 'bye') {
      if (this.others.delete(w.from)) this.onMembers();
    } else if (w.k === 'msg') {
      if (w.m.to && w.m.to !== this.me) return;
      this.onMessage(w.m);
    }
  }

  private post(w: LocalWire): void {
    this.bc?.postMessage(w);
  }

  members(): Member[] {
    // Like Supabase presence: only members that have tracked are listed.
    const out: Member[] = [];
    for (const [key, o] of this.others) if (o.meta) out.push({ key, ...o.meta });
    if (this.meta) out.push({ key: this.me, ...this.meta });
    return out;
  }

  async track(meta: Omit<Member, 'key'>): Promise<void> {
    this.meta = meta;
    this.post({ k: 'hello', from: this.me, meta });
    this.onMembers();
  }

  send(type: string, data?: unknown, to?: string): void {
    this.post({ k: 'msg', m: { type, from: this.me, to, data } });
  }

  leave(): void {
    this.post({ k: 'bye', from: this.me });
    globalThis.removeEventListener?.('pagehide', this.byeOnHide);
    if (this.beat) clearInterval(this.beat);
    this.bc?.close();
    this.bc = null;
  }
}
