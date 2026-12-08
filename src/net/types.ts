// What the game needs from an online connection. Two implementations:
//  - NetClient (net.ts): WebSocket to our own Node relay (local dev / self-hosting).
//  - P2PNet (p2p.ts): Supabase Realtime for rooms + WebRTC peer-to-peer for gameplay.

export type Role = 'host' | 'guest';

export interface GameNet {
  role: Role;
  room: string;
  peerHere: boolean;
  /** Connected to the room service. */
  readonly open: boolean;
  /** Smoothed round-trip time in ms. */
  rtt: number;
  /** Bytes sent in the last second (debug overlay). */
  bytesOut: number;
  /** How messages currently travel, for the HUD. */
  readonly link: string;
  /** Extra interpolation delay (ms) the game should add for this link's jitter. */
  readonly extraDelayMs: number;
  onRelay: (d: any) => void;
  onPeer: (on: boolean) => void;
  onRole: (r: Role) => void;
  onClose: () => void;
  connect(): Promise<void>;
  create(): Promise<string>;
  join(code: string): Promise<void>;
  send(d: unknown): void;
  close(): void;
}
