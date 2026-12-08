// WebSocket client for online co-op. The server is a dumb relay with rooms; the host's
// browser is the authority for puzzles/boss, and each player is authoritative over the rat
// they control (so movement always feels instant).

import type { GameNet, Role } from './types';

export type { Role } from './types';

type ServerMsg =
  | { t: 'created'; room: string }
  | { t: 'joined'; room: string }
  | { t: 'error'; msg: string }
  | { t: 'peer'; on: boolean }
  | { t: 'role'; role: Role }
  | { t: 'relay'; d: unknown }
  | { t: 'pong'; id: number };

export class NetClient implements GameNet {
  readonly link = 'server';
  readonly extraDelayMs = 0;
  ws: WebSocket | null = null;
  role: Role = 'host';
  room = '';
  peerHere = false;
  rtt = 0;
  open = false;
  onRelay: (d: any) => void = () => {};
  onPeer: (on: boolean) => void = () => {};
  onRole: (r: Role) => void = () => {};
  onClose: () => void = () => {};
  private pending: ((m: ServerMsg) => boolean) | null = null;
  private pingTimer: number | null = null;
  private pingSent = new Map<number, number>();
  private pingId = 0;
  /** Bytes sent in the last second (debug overlay). */
  bytesOut = 0;
  private byteWindow: number[] = [];

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error('Could not reach the game server.')), 6000);
      ws.onopen = () => {
        clearTimeout(timer);
        this.open = true;
        this.pingTimer = window.setInterval(() => this.ping(), 2000);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Could not reach the game server. Is it running? (npm run dev)'));
      };
      ws.onclose = () => {
        this.open = false;
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.onClose();
      };
      ws.onmessage = (ev) => {
        let m: ServerMsg;
        try {
          m = JSON.parse(ev.data as string);
        } catch {
          return;
        }
        if (this.pending && this.pending(m)) {
          this.pending = null;
          return;
        }
        switch (m.t) {
          case 'relay':
            this.onRelay(m.d);
            break;
          case 'peer':
            this.peerHere = m.on;
            this.onPeer(m.on);
            break;
          case 'role':
            this.role = m.role;
            this.onRole(m.role);
            break;
          case 'pong': {
            const sent = this.pingSent.get(m.id);
            if (sent) {
              const sample = performance.now() - sent;
              this.rtt = this.rtt ? this.rtt * 0.7 + sample * 0.3 : sample;
              this.pingSent.delete(m.id);
            }
            break;
          }
        }
      };
    });
  }

  private request<T extends ServerMsg['t']>(msg: object, expect: T[]): Promise<Extract<ServerMsg, { t: T }>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The server did not answer.')), 5000);
      this.pending = (m) => {
        if (m.t === 'error') {
          clearTimeout(timer);
          reject(new Error(m.msg));
          return true;
        }
        if ((expect as string[]).includes(m.t)) {
          clearTimeout(timer);
          resolve(m as Extract<ServerMsg, { t: T }>);
          return true;
        }
        return false;
      };
      this.raw(msg);
    });
  }

  async create(): Promise<string> {
    const m = await this.request({ t: 'create' }, ['created']);
    this.role = 'host';
    this.room = m.room;
    return m.room;
  }

  async join(code: string): Promise<void> {
    const m = await this.request({ t: 'join', room: code.toUpperCase().trim() }, ['joined']);
    this.role = 'guest';
    this.room = m.room;
    this.peerHere = true;
  }

  send(d: unknown): void {
    this.raw({ t: 'relay', d });
  }

  private raw(m: object): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const s = JSON.stringify(m);
    this.ws.send(s);
    const now = performance.now();
    this.byteWindow.push(now, s.length);
    while (this.byteWindow.length && this.byteWindow[0] < now - 1000) this.byteWindow.splice(0, 2);
    this.bytesOut = 0;
    for (let i = 1; i < this.byteWindow.length; i += 2) this.bytesOut += this.byteWindow[i];
  }

  private ping(): void {
    const id = ++this.pingId;
    this.pingSent.set(id, performance.now());
    this.raw({ t: 'ping', id });
  }

  close(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.onClose = () => {};
    this.ws?.close();
    this.ws = null;
    this.open = false;
  }
}
