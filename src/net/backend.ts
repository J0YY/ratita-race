// Which online backend this build uses:
//  - 'supabase': VITE_SUPABASE_URL + key are set (the hosted / GitHub Pages build).
//  - 'local':    dev only, ?net=local — rooms between tabs of this browser, no server needed.
//  - 'server':   our own Node server (npm run dev / npm start).

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NetClient } from './net';
import { DEFAULT_ICE, P2PNet } from './p2p';
import { LocalSignal, SupabaseSignal } from './signal';
import type { GameNet } from './types';

export type Backend = 'supabase' | 'local' | 'server';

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
    default:
      return new NetClient();
  }
}
