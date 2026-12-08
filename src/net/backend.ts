// Which online backend this build uses:
//  - 'supabase': VITE_SUPABASE_URL + key are set (the hosted / GitHub Pages build).
//  - 'local':    dev only, ?net=local — rooms between tabs of this browser, no server needed.
//  - 'server':   our own Node server (npm run dev / npm start).
//  - 'none':     a static build (VITE_STATIC, e.g. GitHub Pages) with no Supabase settings:
//                solo and couch play only, saves stay on this device.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NetClient } from './net';
import { DEFAULT_ICE, P2PNet } from './p2p';
import { LocalSignal, SupabaseSignal } from './signal';
import type { GameNet } from './types';

export type Backend = 'supabase' | 'local' | 'server' | 'none';

const env = import.meta.env;
const SUPABASE_URL = (env.VITE_SUPABASE_URL as string | undefined)?.trim();
const SUPABASE_KEY = ((env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY) as string | undefined)?.trim();

let client: SupabaseClient | null | undefined;

export function supabase(): SupabaseClient | null {
  if (client === undefined) {
    client =
      SUPABASE_URL && SUPABASE_KEY
        ? createClient(SUPABASE_URL, SUPABASE_KEY, {
            auth: { persistSession: false, autoRefreshToken: false },
            // Heartbeats from a worker so a backgrounded tab isn't dropped from its room.
            realtime: { worker: true },
          })
        : null;
  }
  return client;
}

export function backend(): Backend {
  if (env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('net') === 'local') return 'local';
  if (supabase()) return 'supabase';
  if (env.VITE_STATIC) return 'none';
  return 'server';
}

/** Optional TURN/extra STUN servers: VITE_ICE_SERVERS='[{"urls":"turn:…","username":"…","credential":"…"}]' */
function iceServers(): RTCIceServer[] {
  const raw = env.VITE_ICE_SERVERS as string | undefined;
  if (!raw) return DEFAULT_ICE;
  try {
    return [...DEFAULT_ICE, ...(JSON.parse(raw) as RTCIceServer[])];
  } catch {
    return DEFAULT_ICE;
  }
}

export function makeNet(): GameNet {
  switch (backend()) {
    case 'supabase':
      return new P2PNet(() => new SupabaseSignal(supabase()!), iceServers());
    case 'local':
      return new P2PNet(() => new LocalSignal(), iceServers());
    case 'none':
      return new NoNet();
    default:
      return new NetClient();
  }
}

export const NO_ONLINE_MSG = "Online play isn't set up on this copy of the game yet (it needs Supabase; see the README). Solo and couch co-op still work.";

/** Stand-in when there's no online backend: every attempt explains why. */
class NoNet implements GameNet {
  role: GameNet['role'] = 'host';
  room = '';
  peerHere = false;
  readonly open = false;
  rtt = 0;
  bytesOut = 0;
  readonly link = 'offline';
  readonly extraDelayMs = 0;
  onRelay = () => {};
  onPeer = () => {};
  onRole = () => {};
  onClose = () => {};
  async connect(): Promise<void> {
    throw new Error(NO_ONLINE_MSG);
  }
  async create(): Promise<string> {
    throw new Error(NO_ONLINE_MSG);
  }
  async join(): Promise<void> {
    throw new Error(NO_ONLINE_MSG);
  }
  send(): void {}
  close(): void {}
}
