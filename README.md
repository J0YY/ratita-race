# Rat Race

A two-rat co-op platformer set in a Bay Area big-tech office. This repo holds a playable vertical slice of **Chapter 2: The Microkitchen**, ending in the BREWNO espresso-machine boss. See [GAME_DESIGN.md](GAME_DESIGN.md) for the full design.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. `npm run dev` starts both the game (Vite, port 5173) and the room/Nest server (port 8787).

## Play online: GitHub Pages + Supabase (no server to run)

The hosted build is a static site on GitHub Pages. [Supabase](https://supabase.com) handles everything shared:

- **Rooms:** Supabase Realtime (presence + broadcast) finds your partner and sets up a direct WebRTC connection between the two browsers. Gameplay then goes peer to peer. If a direct link can't be made (some strict networks), messages are relayed through Supabase instead, batched at 10 Hz to stay well inside the free tier.
- **Nests:** a `nests` table behind two SQL functions (`get_nest`, `save_nest`). Saves merge, and use a version number so two players saving at once never overwrite each other.

One-time setup:

1. Create a free project at [supabase.com](https://supabase.com).
2. In the dashboard's **SQL Editor**, run [`supabase/migrations/0001_nests.sql`](supabase/migrations/0001_nests.sql).
3. Copy the project URL and the **publishable** key, `sb_publishable_…` (dashboard **Connect** button, or **Project Settings → API Keys**; the legacy `anon` key also works). Both are safe to ship in the browser. Never use the secret / `service_role` key.
4. On GitHub, open the repo's **Settings → Secrets and variables → Actions → Variables**. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
5. Under **Settings → Pages**, set *Source* to **GitHub Actions**. Every push to `main` then tests, builds and deploys to `https://<user>.github.io/<repo>/`.

For local development against Supabase, put the same two values in `.env.local` (git-ignored):

```bash
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxx
```

Optional: a TURN server helps players on very strict networks connect directly instead of relayed. Set `VITE_ICE_SERVERS` to a JSON list, e.g. `[{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]`.

Without Supabase settings, the game falls back to the bundled Node server. To deploy that instead, run `npm run build && npm start`; it serves the game and the API together on `$PORT` (default 8787).

## Ways to play

- **Solo**: control one rat; `Tab` swaps to the other. `G` toggles follow/stay; hold `G` to call your partner over. Puzzles that need both rats at once use the **Echo Station**: record one rat, then play the other alongside the recording.
- **Couch co-op**: split-screen on one keyboard (WASD side + arrows side), or with gamepads.
- **Online co-op**: one player hosts and shares a 4-letter room code. If someone drops, their rat follows the other player until they're back.
- **Your Nest**: a shared save code. Play ahead on your own; your partner can **catch up** later by playing alongside a recording of your run, or just jump to where you are.

## Controls (solo, keyboard and mouse)

| | |
|---|---|
| Move / jump | WASD / Space (Boba: double jump, hold to glide) |
| Ability | E (Sourdough chews, Boba hacks) |
| Interact | F (levers, stations, pick up / throw Boba) |
| Gadget | LMB or J (Sriracha fire / hold-and-release fizz bubble) |
| Gadget 2 | RMB or K (Sriracha rocket hop in the air / fizz spray) |
| Ground pound | C (Sourdough) |
| Sense view | V |
| Camera | mouse, or Q / R |
| Menu | Esc |

## Develop

```bash
npm test
npm run typecheck
```

Dev-only shortcuts:

- `?play=solo&cp=3` (also `split`, `host`, `&rat=boba`) or `?play=join&room=ABCD` skips the menus.
- Add `&net=local` to test online play in two tabs of one browser with no server: rooms go over a `BroadcastChannel`, gameplay over WebRTC (or the relay).
- The `T` object in the browser console drives the simulation directly, for scripted playtests: `T.goto(x, z)`, `T.run(['KeyJ'], 60)`, `T.tap('Tab')`, `T.hack()`, `T.state()`.
- F3 shows the debug readout.

With the Node server, Nest saves are stored as JSON files in `server/data/` (git-ignored).
