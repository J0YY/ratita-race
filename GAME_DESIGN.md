# RAT RACE — Game Design Doc (v0.1)

> A two-rat co-op adventure through a Bay Area big-tech campus, out along the Embarcadero, and up onto the Golden Gate Bridge.
> Play it together in real time, or on your own and swap between the rats whenever you want.

Working title: **Rat Race** (other options: *Two's a Colony*, *Cheese & Chips*, *Squeak to Scale*).

---

## 1. Pitch

Two rats from very different worlds get stuck together:

- **Sourdough** (he/him): an Embarcadero dock rat. He came into the city as a stowaway in a bread crate at the Ferry Building and now lives off the free snacks at **Omnivex**, a giant tech company (fictional). Street-smart, strong, impulsive, sure of himself. He doesn't trust technology.
- **Boba** (she/her): a former lab rat (tag **B-0B4**) who escaped Omnivex's "Wellness Biotech" floor. Book-smart, fast, light on her feet. She reads code the way Sourdough reads crowds. She doesn't trust *people*.

Omnivex's new facilities AI, **OPTIMA**, has one job before the company's big product launch: **"Zero Friction."** Its dashboard counts the rats in the walls as friction. It starts **Project Clean Slate**, which means sealing the walls, rounding up every rodent, and shipping the lab animals (Boba's old cohort) to a facility in Marin. **The truck crosses the Golden Gate Bridge at launch time.**

Sourdough wants to save his home. Boba wants to save her family. Neither can do it alone.

### Theme
**Two kinds of smart.** Every chapter is built so one rat's way of seeing the world fails without the other's. The satire is optimization culture (OKRs, "frictionless," free snacks as a leash) set against the messy, inefficient, real life of rats. OPTIMA isn't evil. It's a metric with too much power. **The ending doesn't destroy it. Boba changes what it's measuring.**

### Tone
Comedy first, heart second. Picture a nature documentary crossed with a workplace sitcom, where the cubicles are mountains.

---

## 2. Core pillars

1. **Asymmetric by design.** The two rats never have the same abilities. Each chapter hands out a *complementary gadget pair*, and puzzles need both.
2. **Rat's-eye scale.** At about 1:30 scale, a standing desk is an elevator, a cable tray is a highway, and a cold-brew tap is a waterfall.
3. **Together or apart, never stuck.** Real-time co-op, solo with character swapping, and async "catch-up" play all run on the same systems (§5).
4. **Bay Area love letter.** The places are real (fog, hills, piers, the bridge) and the companies are made up.

---

## 3. Characters & base moveset

| | **Sourdough** | **Boba** |
|---|---|---|
| Build | Heavy, strong | Light, quick |
| Jump | Single jump + **ground pound** | Double jump + short **glide** (tail-flick) |
| Signature | **Chew**: gnaws through cables, cardboard, zip-ties | **Hack**: short input-sequence minigame on badge readers, IoT devices, screens |
| Utility | **Carry/throw** objects *and Boba* | **Squeeze** through vents and gaps Sourdough can't fit |
| Sense | **Scent trail**: sees food trails and human paths | **Signal view**: sees Wi-Fi/Bluetooth lines and circuitry |
| Team move | **Boost**: Boba stands on his shoulders, he launches her | **Ride**: she steers while he runs (for chase sections) |

Their senses split the world on purpose. Some paths only show up in scent view, others only in signal view, so the players have to talk to each other ("there's a trail going left of the fridge").

---

## 4. Chapters

Each chapter has a gadget pair, a set piece, a boss, and 2–3 hidden competitive minigames. Between chapters is a hub, **The Drop Ceiling**, where the wall-rats run a parody startup ("RatCo: Disrupting Crumbs").

### Ch. 1: Onboarding (Floor 14, open-plan office)
- **Gadgets:** none (teaches the base kit and stacking).
- **Set pieces:** standing desks used as elevators (one rat holds the button while the other rides), cable-management trays, a desk-chair carousel, a nap-pod "dungeon."
- **Boss:** **SWEEP-3**, a security Roomba that maps the room as you fight it. Its vacuum pull is a hazard. Boba hacks its bumper sensors while Sourdough baits it into furniture.
- **Minigames:** office-chair jousting, sticky-note stacking.

### Ch. 2: The Microkitchen
- **Gadgets:** **Sourdough gets a Sriracha bottle** (heat blast: melts butter and wax, short backward jet boost). **Boba gets a sparkling-water can** (shake it to blow floating fizz bubbles that carry objects or rats and put out fires).
- **Combo:** heat Boba's bubbles and they rise fast, which makes a two-rat elevator.
- **Set pieces:** a cold-brew river, kombucha SCOBY bounce pads, a vertical climb up the snack wall, a vending-machine interior.
- **Co-op machinery (built, between Toaster Alley and the boss):**
  - *Back Bar:* one rat hits a 7-second floor-fan button while the other rides the updraft up the ice machine, then locks the fan on from the top.
  - *Ice Machine:* ride flat-spinning ceiling-fan blades over a drop and jump when the blades line up.
  - *Air Handler:* a side fan blows rats off a beam unless its plate is held down. Both rats pull a heavy oat-milk crate onto the plate, then push a couch-sized plug in to power a crane. Boba hacks the crane and steers it under a low duct while Sourdough rides; Sourdough switches on the interoffice mail tube to bring her over.
  - Hacks now show what they did (the camera swings to the door/bridge), and "drive" hacks hand Boba a machine to steer.
- **Boss:** **BREWNO**, a robotic barista arm. Phase 2 is latte-art platforms.
- **Minigames:** claw machine, oat-milk-carton bowling.

### Ch. 3: The Cloud (Server Room)
- **Gadgets:** **Boba can dive into an Ethernet port** and travel as a data packet (a top-down network maze). **Sourdough gets a patch-cable kit** and physically re-routes the patch panel in the real world to open her paths.
- **Set pieces:** hot aisle/cold aisle temperature puzzles, a raised-floor underworld, a ride on a tape-backup robot.
- **Boss:** OPTIMA's first appearance, a rack of blinking lights that talks only in KPIs.
- **Story beat:** Boba finds her cohort's transfer manifest. The truck leaves on launch day.

### Ch. 4: All-Hands (Auditorium / launch rehearsal)
- **Gadgets:** **Sourdough gets the presentation clicker** (advances slides on giant screens, and the slides are platforms). **Boba gets a laser pointer** (aims spotlights and distracts cats).
- **Set pieces:** a lighting-rig catwalk, a run across a keynote rehearsal in the middle of a talk, a crawl through the swag closet.
- **Boss:** **Series A**, the CEO's Bengal cat. Laser-pointer distraction plus a clicker-driven stage collapse.
- **Minigames:** hoodie T-shirt cannon, "Reply-All" dodgeball.

### Ch. 5: Embarcadero
- **Escape:** out of the building in a mail cart, then along the waterfront on a runaway e-scooter.
- **Gadgets:** **Sourdough gets a fishing hook-and-line** (grapple/swing from pier pilings). **Boba gets a jar of sourdough starter** (thrown blobs grow into squishy platforms that Sourdough can hook).
- **Set pieces:** the Ferry Building farmers market (Sourdough's origin story, an emotional mid-game beat), riding the roof of the historic streetcar, the Bay Bridge light show at night.
- **Boss:** a seagull gang, **Gull Ventures**, that steals everything shiny.
- **Minigames:** king of the hill on a pile of sleeping sea lions, scooter derby.

### Ch. 6: Karl (The Fog)
- **Gadgets:** **Sourdough gets a foghorn** (sound pulses that briefly clear fog in a cone). **Boba gets a kite** (rides wind currents and pulls Sourdough along).
- **Mechanic:** visibility is very low. Boba's signal view can see through the fog but not the terrain. Sourdough's horn reveals terrain for a moment. Call it out to each other or fall.
- **Set pieces:** Crissy Field, the Presidio woods, the Fort Point brick tunnels.
- **Boss:** a Presidio coyote chase. Sourdough rides while Boba steers.

### Ch. 7: The Bridge (Golden Gate)
- **Gadgets:** both rats keep a "best of" loadout picked from earlier chapters (the players choose).
- **Set pieces:** climbing the main cable through the fog, riding a painters' maintenance gantry in International Orange, dodging the moveable barrier machine, crosswinds that push the rats, and a jump onto the moving truck.
- **Final boss:** OPTIMA's drone swarm over the bridge. The last phase isn't a fight: Boba hacks while Sourdough physically protects the uplink. Together they rewrite OPTIMA's metric from *"rodents = 0"* to *"everyone fed."*
- **Ending:** OPTIMA reclassifies the rats as **employees**, complete with badges. The cohort is freed at the Marin Headlands. Epilogue: the two of them watching the sunset from a bridge tower.

**Secret chapter idea:** Alcatraz, a stealth level unlocked by collecting all the "Rat Badges."

---

## 5. Play modes: real-time and independent

This is the system that makes the project different from others in the genre, so it shapes the architecture from day one.

### 5.1 One abstraction: Controller Slots
Each rat is always driven by exactly one **controller**:

| Controller | Used when |
|---|---|
| `LocalInput` | You're playing this rat on this machine (keyboard/gamepad, or split-screen) |
| `NetworkRemote` | Your partner is playing this rat online |
| `Parked` | Nobody is controlling it right now: it holds position, follows, or holds an object/plate |
| `Echo` | It's replaying a recorded performance (yours or your partner's) |

**Every mode is just a different assignment of controllers:**
- **Online co-op:** Sourdough=`LocalInput`, Boba=`NetworkRemote` (and the reverse on the other machine).
- **Split-screen:** both `LocalInput`.
- **Solo swap:** active rat=`LocalInput`, other rat=`Parked`. Press **Swap** to trade them.
- **Async catch-up:** you=`LocalInput`, partner's rat=`Echo`.
- **Partner disconnects mid-session:** their rat goes `NetworkRemote` → `Parked`, and you're in solo swap with no loading screen. When they reconnect it flips back.

### 5.2 Solo swap: making co-op puzzles solvable alone
Every two-rat puzzle uses one of three patterns, which keeps all of them solvable solo:
1. **Hold puzzles** (persistent state): pressure plates, latching levers, carried objects. A parked rat can hold these.
2. **Command puzzles**: give the parked rat a simple order ("stay," "follow," "use gadget here"), shown as a pointer ping.
3. **Echo puzzles** (simultaneous/timed): see below.

### 5.3 Echoes: recorded co-op
For timing puzzles, record one rat and then play the other alongside the recording.

- **In-fiction:** Echo Stations are Omnivex's AI meeting recorders. *"This session is being recorded."* Step on one, perform up to ~20 seconds as Rat A, then swap to Rat B and play alongside A's Echo.
- **If the Echo gets stuck** because the world doesn't match (a platform it needs isn't there yet), it freezes with a **loading spinner over its head** and waits for you. It's a joke and a fix at the same time.
- **Technical:** record transforms + animation state at 30 Hz, plus *discrete interaction events* (pressed button, grabbed object, used gadget) with timestamps. Playback is kinematic and re-fires the events. Puzzle logic responds to **events**, not physics, so small differences don't break it.

### 5.4 The shared save ("Nest") and playing ahead
A **Nest** is a shared save between two players, or one person playing solo.

- World progress is a chain of **checkpoints**. Each one is tagged with who cleared it and how (`co-op`, `solo-as-Sourdough`, `solo-as-Boba`, `swap`).
- **Either player can play ahead** solo. Their runs through each segment are **saved as Echoes automatically**.
- When the partner comes back, they choose:
  - **"Jump to us":** both go to the furthest checkpoint, with a 20-second "previously on…" recap built from the Echoes, or
  - **"Catch up":** replay the missed segments as their rat, **next to their partner's real recorded run**. Your friend's actual performance becomes your companion. That's async co-op that still feels like co-op.
- **Switching characters:** the Nest isn't tied to a rat. In any session either player can take either rat, and solo players can swap whenever they want.
- **No spoilers:** a Nest option, **"Wait for me,"** caps how far ahead either player can go (for example, one chapter).
- **Collectibles and minigame scores** are per-player, so playing ahead doesn't take your partner's stuff.

---

## 6. Tech (as built)

The vertical slice is a **browser game**. Nothing to install for players, and a link is all it takes to invite your partner.

### Stack
- **TypeScript + Three.js**, bundled with **Vite**. Toon-shaded procedural art (no asset pipeline yet), WebAudio-synthesized sound and music.
- **Online backend, two options** (picked at build time, `src/net/backend.ts`):
  - **Supabase (hosted build):** Realtime presence + broadcast act as the lobby and WebRTC signaling (`src/net/signal.ts`). Gameplay runs over an ordered WebRTC data channel between the two browsers (`src/net/p2p.ts`). If ICE fails, it relays through broadcast, batched at 10 Hz (~20 msgs/s for a pair, well under the free tier's 100/s), and the renderer buffers an extra 100 ms. Nests live in Postgres behind `get_nest` / `save_nest` (`supabase/migrations/`), with compare-and-swap on a version number plus merge-and-retry. The site itself is static on GitHub Pages (`.github/workflows/deploy.yml`).
  - **Node server** (`server/server.ts`): a WebSocket relay for online rooms plus a tiny JSON API for Nests. In production it also serves the built game.
- **Custom physics**: axis-separated AABB collision with step-up, one-way platforms, moving-platform carry and raycasts. Fixed 60 Hz simulation with render interpolation.

### Controller slots (the core trick)
Each rat is driven by one slot: `local` (keyboard/mouse/gamepad), `remote` (online partner), `parked` (AI follow/stay) or `echo` (recorded tape). Solo swap, couch split-screen, online co-op, drop-in/drop-out, Echo Stations and Nest catch-up are all just different slot assignments.

### Camera & presentation
- Third-person camera with boom collision. Couch co-op uses a fixed vertical split-screen (two keyboard halves, or keyboard + gamepads). Online, each player gets the full screen.
- Sense view (V) reveals scent trails (Sourdough) and signal lines (Boba) on dedicated camera layers.

### Networking (real-time)
- **Host-authoritative world, owner-authoritative rats.** Each player simulates their own rat and streams snapshots at 20 Hz; the other side interpolates about 110 ms behind.
- **World entities** (doors, bubbles, valves, the boss) run only on the host and sync as 15 Hz deltas with a full snapshot every 2 s. Guests send gameplay events (hack, chew, blow bubble…) to the host.
- **Drop-in/drop-out:** if a partner disconnects, their rat becomes `parked: follow`. If the host leaves, the guest is promoted to host. Online rat swaps use a request/accept handshake.

### Nests (async save)
- One JSON document per Nest code on the server, **merged on every write** (furthest progress, earliest clears, newest segment recordings, union of badges). Writes fall back to localStorage when the server is unreachable.
- Each run between checkpoints records both rats as compact tapes (30 Hz frames + gameplay events). **Catch-up** replays your partner's tape as an Echo next to you; playback "buffers" when it needs ground that isn't there yet.

### Dev tools
- `?play=solo|split|host&cp=N&rat=boba` or `?play=join&room=CODE` jumps straight into the level (dev server only).
- `window.T` playtest harness in dev: `T.goto(x, z)`, `T.run(keys, ticks)`, `T.tap(key)`, `T.hack()`, `T.state()`. It drives the fixed-step simulation directly, so it also works in throttled background tabs.
- F3 toggles the debug readout.

### Later
- Steam/desktop builds could wrap the same code (Electron/Tauri) and swap the relay for Steam Networking Sockets.
- Replace procedural meshes with authored models and animation once the gameplay is locked.

---

## 7. Roadmap (scoped to be finishable)

The commercial games in this genre were built by large studios over years. The goal here is a **great one-chapter vertical slice first.**

| Phase | Goal | Done when |
|---|---|---|
| **0. Feel** | Two graybox rats, base movesets, dynamic split-screen | Running around a giant desk is fun on its own |
| **1. Controller Slots** | `LocalInput`/`Parked` + Swap + 3 Hold/Command puzzles | One person can solve every puzzle solo |
| **2. Vertical slice** | **Ch. 2 Microkitchen** graybox: Sriracha + fizz gadgets, BREWNO boss | 20–30 min playable start to finish, local co-op |
| **3. Online** | `NetworkRemote`, host/join, drop-in/drop-out → Parked | Two machines finish the slice with no desync breaks |
| **4. Echoes** | Recording/playback + Echo Stations + the loading-spinner gag | Timing puzzles work solo |
| **5. Nests** | Backend, play-ahead, catch-up with the partner's Echo | Async loop tested by two real people over several days |
| **6. Art pass** | Rat models/animations, kitchen art, audio | Shareable trailer clip |
| **7+** | Ch. 1, then 3 → 7 | — |

The Microkitchen goes first (instead of Ch. 1) because it shows off the gadget-pair idea. Onboarding is easier to build once you know what the game is teaching.

---

## 8. Open questions
- Platform target: PC/Steam first? Web? Console later?
- Art direction: toy-like low-poly, or something more painterly?
- How much romance between Sourdough and Boba: slow-burn, explicit, or ambiguous partners?
- Team size and timeline (solo hobby project, class project, or aiming to ship?).
