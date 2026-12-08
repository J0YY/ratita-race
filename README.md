# Rat Race

A two-rat co-op platformer set in a Bay Area big-tech office. This repo holds a playable vertical slice of **Chapter 2: The Microkitchen**, ending in the BREWNO espresso-machine boss. See [GAME_DESIGN.md](GAME_DESIGN.md) for the full design.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. `npm run dev` starts both the game (Vite, port 5173) and the room/Nest server (port 8787).

To deploy as one server:

```bash
npm run build && npm start
```

That serves the built game and the API together on `$PORT` (default 8787).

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
- The `T` object in the browser console drives the simulation directly, for scripted playtests: `T.goto(x, z)`, `T.run(['KeyJ'], 60)`, `T.tap('Tab')`, `T.hack()`, `T.state()`.
- F3 shows the debug readout.

Nest saves are stored as JSON files in `server/data/` (git-ignored).
