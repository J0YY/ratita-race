// Online co-op without a game server: rooms and handshakes go through a Signal (Supabase
// Realtime in production), and gameplay traffic flows peer-to-peer over a WebRTC data channel.
// If a direct connection can't be made (some strict NATs), messages fall back to a relay
// through the signal channel, batched at 10 Hz to stay inside Supabase's message quotas.
//
// Room semantics match the WebSocket server: the creator is host, one guest may join, and if
// the host leaves the guest is promoted.

import { randomCode } from '../core/util';
import type { Signal, SignalMsg } from './signal';
import type { GameNet, Role } from './types';

/** On-the-wire envelope: game payload, or a ping/pong. */
type Wire = { g: unknown } | { p: number } | { q: number };

const RELAY_HZ = 10;

export const DEFAULT_ICE: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];

export class P2PNet implements GameNet {
  role: Role = 'host';
  room = '';
  peerHere = false;
  rtt = 0;
  bytesOut = 0;
  onRelay: (d: any) => void = () => {};
  onPeer: (on: boolean) => void = () => {};
  onRole: (r: Role) => void = () => {};
  onClose: () => void = () => {};

  private sig: Signal | null = null;
  private peer: string | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private relayQueue: Wire[] = [];
  private timers: ReturnType<typeof setInterval>[] = [];
  private pingId = 0;
  private pingSent = new Map<number, number>();
  private byteWindow: number[] = [];
  private closed = false;

  constructor(
    private makeSignal: () => Signal,
    private ice: RTCIceServer[] = DEFAULT_ICE,
    /** Tests/environments without WebRTC: relay only. */
    private allowP2P = typeof RTCPeerConnection !== 'undefined',
  ) {}

  get open(): boolean {
    return !!this.sig && !this.closed;
  }

  get link(): string {
    if (!this.peerHere) return 'waiting';
    return this.dc?.readyState === 'open' ? 'direct' : 'relay';
  }

  get extraDelayMs(): number {
    // Relay batches at 10 Hz and goes through a server: buffer a bit more to stay smooth.
    return this.link === 'relay' ? 100 : 0;
  }

  async connect(): Promise<void> {
    // Nothing to do up front: each room is its own channel.
  }

  async create(): Promise<string> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = randomCode(4);
      const sig = this.makeSignal();
      await sig.join(`ratrace:${code}`);
      if (sig.members().some((m) => m.key !== sig.me)) {
        sig.leave(); // code already in use
        continue;
      }
      this.attach(sig, code, 'host');
      await sig.track({ role: 'host', t: Date.now() });
      return code;
    }
    throw new Error('Could not find a free room code — try again.');
  }

  async join(raw: string): Promise<void> {
    const code = raw.toUpperCase().trim();
    const sig = this.makeSignal();
    await sig.join(`ratrace:${code}`);
    const others = sig.members().filter((m) => m.key !== sig.me);
    if (!others.length) {
      sig.leave();
      throw new Error(`No game with code ${code}.`);
    }
    if (others.length >= 2) {
      sig.leave();
      throw new Error('That game already has two rats.');
    }
    this.attach(sig, code, 'guest');
    await sig.track({ role: 'guest', t: Date.now() });
    this.peer = others[0].key;
    this.peerHere = true;
    this.startRtc(true);
  }

  send(d: unknown): void {
    this.sendWire({ g: d });
  }

  close(): void {
    this.closed = true;
    this.onClose = () => {};
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.closeRtc();
    this.sig?.leave();
    this.sig = null;
  }

  // -------------------------------------------------------------------------------------

  private attach(sig: Signal, code: string, role: Role): void {
    this.sig = sig;
    this.room = code;
    this.role = role;
    sig.onMembers = () => this.membersChanged();
    sig.onMessage = (m) => void this.onSignal(m);
    sig.onLost = () => {
      if (!this.closed) this.onClose();
    };
    this.timers.push(setInterval(() => this.flushRelay(), 1000 / RELAY_HZ));
    this.timers.push(setInterval(() => this.ping(), 2000));
  }

  private membersChanged(): void {
    const sig = this.sig;
    if (!sig) return;
    const others = sig.members().filter((m) => m.key !== sig.me);
    if (this.peer && !others.some((m) => m.key === this.peer)) {
      // Partner left.
      this.peer = null;
      this.peerHere = false;
      this.closeRtc();
      this.relayQueue = [];
      this.onPeer(false);
      if (this.role === 'guest') {
        this.role = 'host';
        void sig.track({ role: 'host', t: Date.now() });
        this.onRole('host');
      }
    }
    if (!this.peer && this.role === 'host') {
      const guest = others[0];
      if (guest) this.adoptPeer(guest.key);
    }
  }

  private adoptPeer(key: string): void {
    this.peer = key;
    this.peerHere = true;
    this.onPeer(true);
    // The guest makes the WebRTC offer; we answer when it arrives.
  }

  private async onSignal(m: SignalMsg): Promise<void> {
    if (!this.peer && this.role === 'host' && m.type === 'r') this.adoptPeer(m.from);
    if (m.from !== this.peer) return;
    switch (m.type) {
      case 'r':
        for (const w of m.data as Wire[]) this.receive(w);
        break;
      case 'sdp': {
        const desc = m.data as RTCSessionDescriptionInit;
        try {
          if (desc.type === 'offer') {
            this.startRtc(false);
            const pc = this.pc;
            if (!pc) return;
            await pc.setRemoteDescription(desc);
            await this.flushIce();
            await pc.setLocalDescription(await pc.createAnswer());
            this.sig?.send('sdp', pc.localDescription?.toJSON(), this.peer ?? undefined);
          } else if (desc.type === 'answer' && this.pc) {
            await this.pc.setRemoteDescription(desc);
            await this.flushIce();
          }
        } catch {
          this.closeRtc(); // stay on the relay
        }
        break;
      }
      case 'ice': {
        const c = m.data as RTCIceCandidateInit;
        if (this.pc?.remoteDescription) await this.pc.addIceCandidate(c).catch(() => {});
        else this.pendingIce.push(c);
        break;
      }
    }
  }

  private async flushIce(): Promise<void> {
    const list = this.pendingIce;
    this.pendingIce = [];
    for (const c of list) await this.pc?.addIceCandidate(c).catch(() => {});
  }

  private startRtc(initiator: boolean): void {
    if (!this.allowP2P) return;
    this.closeRtc();
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers: this.ice });
    } catch {
      return;
    }
    this.pc = pc;
    pc.onicecandidate = (e) => {
      if (e.candidate) this.sig?.send('ice', e.candidate.toJSON(), this.peer ?? undefined);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && this.pc === pc) this.closeRtc();
    };
    if (initiator) {
      this.bindDc(pc.createDataChannel('game', { ordered: true }));
      void pc
        .createOffer()
        .then((o) => pc.setLocalDescription(o))
        .then(() => this.sig?.send('sdp', pc.localDescription?.toJSON(), this.peer ?? undefined))
        .catch(() => this.closeRtc());
    } else pc.ondatachannel = (e) => this.bindDc(e.channel);
  }

  private bindDc(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.onopen = () => this.flushRelay(); // anything still queued goes out first
    dc.onmessage = (e) => {
      try {
        this.receive(JSON.parse(e.data as string) as Wire);
      } catch {
        /* ignore */
      }
    };
    dc.onclose = () => {
      if (this.dc === dc) this.dc = null;
    };
  }

  private closeRtc(): void {
    this.pendingIce = [];
    if (this.dc) {
      this.dc.onclose = null;
      this.dc.close();
    }
    this.dc = null;
    this.pc?.close();
    this.pc = null;
  }

  private sendWire(w: Wire): void {
    if (!this.peerHere) return;
    if (this.dc?.readyState === 'open') {
      const s = JSON.stringify(w);
      this.dc.send(s);
      this.countBytes(s.length);
    } else this.relayQueue.push(w);
  }

  private flushRelay(): void {
    if (!this.relayQueue.length) return;
    if (!this.peer || !this.sig) {
      this.relayQueue = [];
      return;
    }
    const batch = this.relayQueue;
    this.relayQueue = [];
    this.sig.send('r', batch, this.peer);
    this.countBytes(JSON.stringify(batch).length);
  }

  private receive(w: Wire): void {
    if ('g' in w) this.onRelay(w.g);
    else if ('p' in w) this.sendWire({ q: w.p });
    else if ('q' in w) {
      const sent = this.pingSent.get(w.q);
      if (sent !== undefined) {
        const sample = performance.now() - sent;
        this.rtt = this.rtt ? this.rtt * 0.7 + sample * 0.3 : sample;
        this.pingSent.delete(w.q);
      }
    }
  }

  private ping(): void {
    if (!this.peerHere) return;
    const id = ++this.pingId;
    this.pingSent.set(id, performance.now());
    if (this.pingSent.size > 20) this.pingSent.delete(this.pingSent.keys().next().value!);
    this.sendWire({ p: id });
  }

  private countBytes(n: number): void {
    const now = performance.now();
    this.byteWindow.push(now, n);
    while (this.byteWindow.length && this.byteWindow[0] < now - 1000) this.byteWindow.splice(0, 2);
    this.bytesOut = 0;
    for (let i = 1; i < this.byteWindow.length; i += 2) this.bytesOut += this.byteWindow[i];
  }
}
