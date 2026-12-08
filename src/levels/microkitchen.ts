import * as THREE from 'three';
import { v3 } from '../core/physics';
import type { RatId } from '../core/types';
import { Builder, worldBox, type Tuple3 } from '../world/builder';
import type { Entity, GameAPI } from '../world/entity';
import {
  Badge,
  Checkpoint,
  Chewable,
  DialogueTrigger,
  EchoStation,
  Flame,
  HackPanel,
  Hazard,
  Lever,
  Logic,
  Meltable,
  Mover,
  PathPlatform,
  Pedestal,
  PressurePlate,
  senseTrail,
  signalLine,
  stickyNote,
} from '../world/entities';
import { Brewno, Valve } from '../world/boss';
import { CrumbRush } from '../world/minigame';
import { AirTube, Crane, Crate, Gate, SpinFan, TimedButton, WindZone } from '../world/mechanics';
import { basic, labelTexture, terrazzoTexture, tileTexture, toon, windowViewTexture, woodTexture, stripeTexture } from '../render/materials';

// CHAPTER 2 — THE MICROKITCHEN (Floor 14, Omnivex HQ)
// Layout runs along +x. Counter top is y = 0; the back wall is at z = -6; falling off the
// front edge (z > 5) is a long drop to the floor.
//
//  S0  x -16..17   Counter start: cereal box (chew), dish-rack vent (hack), snack locker, gadgets
//  S1  x  17..36   Butter wall (melt), shelf + lever + lift (bubble + heat), Crumb Rush
//  S2  x  36..58   Cold brew station: ice cubes, two pressure plates, valve gate      (y = 6)
//  S3  x  58..95   Stove burners, griddle flame wall (spray), wax vent (melt) + hack → sink bridge
//  S4  x  95..114  Toaster: two levers at once (echo station for solo players)
//  S5  x 114..124  Back bar: timed button + floor-fan updraft up the ice machine  (y = 5)
//  S6  x 124..151  Ice machine top: ride the ceiling fans across the gap          (y = 13)
//  S7  x 151..194  Air handler: pull a crate onto a plate (side fan off), push the plug,
//                  Boba hacks + steers the dish-rack crane, mail tube brings her over
//  S8  x 194..222  BREWNO boss arena on the espresso bar                          (y = 5)

export interface LevelInfo {
  id: string;
  chapter: string;
  title: string;
  checkpoints: Checkpoint[];
  objectives: string[];
  badgeIds: string[];
  bossId: string;
  /** Index of the checkpoint after which gadgets are already owned. */
  gadgetsFrom: number;
  sunTarget: Tuple3;
}

export function buildMicrokitchen(root: THREE.Group, b: Builder, add: (e: Entity) => void, layers: { scent: number; signal: number }): LevelInfo {
  const wood = toon(0xffffff, { map: woodTexture() });
  const tiles = toon(0xffffff, { map: tileTexture() });
  const counterEdge = toon(0x2f3640);
  const cabinet = toon(0x9fb8c9);
  const white = toon(0xf4f1ea);
  const chrome = toon(0xcfd6de);
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xcfefff, transparent: true, opacity: 0.25, roughness: 0.05, depthWrite: false });
  const butter = 0xffe27a;

  // ===================================================================================
  // Environment shell
  // ===================================================================================

  // Counters (top surface at y=0)
  b.solid('counter-a', [-16, -1.5, -6], [36, 0, 5], wood, { texScale: 6 });
  b.solid('counter-b', [36, -1.5, -6], [86, 0, 5], wood, { texScale: 6 });
  b.solid('counter-c', [94, -1.5, -6], [114, 0, 5], wood, { texScale: 6 });
  // Counter front edge trim + cabinets below (visual drop)
  root.add(b.boxMesh([-16, -1.9, 4.9], [114, -1.5, 5.2], counterEdge));
  root.add(b.boxMesh([-16, -32, 3.6], [222, -1.9, 4.9], cabinet, { texScale: 8 }));
  for (let x = -14; x < 220; x += 7) {
    root.add(b.boxMesh([x, -14, 4.9], [x + 6.6, -2.4, 5.05], toon(0xb2c8d6)));
    const handle = b.boxMesh([x + 2.8, -4, 5.05], [x + 3.8, -3.6, 5.3], chrome);
    root.add(handle);
  }
  // Kitchen floor, far below
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 120), toon(0xffffff, { map: terrazzoTexture() }));
  (floor.material as THREE.MeshToonMaterial).map!.repeat.set(40, 12);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(60, -32, 40);
  floor.receiveShadow = true;
  root.add(floor);

  // Back wall (tiled), built in pieces so the S3 vent can be carved out.
  b.solid('wall-a', [-16, 0, -7], [82.6, 13, -6], tiles);
  b.solid('wall-b', [84.6, 0, -7], [114, 13, -6], tiles);
  b.solid('wall-vent-top', [82.6, 0.62, -7], [84.6, 13, -6], tiles);
  b.solid('wall-vent-l', [82.6, 0, -7], [83.1, 0.62, -6], tiles);
  b.solid('wall-vent-r', [84.1, 0, -7], [84.6, 0.62, -6], tiles);
  b.solid('wall-vent-floor', [82.6, -1, -7], [84.6, 0, -6], tiles);
  b.solid('wall-arena', [114, 5, -8], [222, 13, -7], tiles);
  root.add(b.boxMesh([-16, 13, -7], [222, 36, -6.5], toon(0xece6dc)));
  b.wall('wall-upper', [114, 13, -8], [222, 40, -6.5]);
  // Big window with the Bay view (the bridge is out there…)
  const win = new THREE.Mesh(new THREE.PlaneGeometry(56, 15), new THREE.MeshBasicMaterial({ map: windowViewTexture() }));
  win.position.set(40, 22, -6.45);
  root.add(win);
  for (const x of [12, 26, 40, 54, 68]) root.add(b.boxMesh([x - 0.25, 14.4, -6.45], [x + 0.25, 29.6, -6.1], toon(0x30343c)));
  root.add(b.boxMesh([11.75, 14.2, -6.45], [68.25, 14.6, -5.9], toon(0x30343c)));
  root.add(b.boxMesh([11.75, 29.4, -6.45], [68.25, 29.8, -5.9], toon(0x30343c)));
  // Upper cabinets
  for (const [x0, x1] of [
    [-16, 10],
    [70, 112],
  ]) {
    root.add(b.boxMesh([x0, 15, -7], [x1, 24, -3.5], cabinet));
    root.add(b.boxMesh([x0, 14.6, -3.6], [x1, 15, -3.2], counterEdge));
  }
  // World bounds
  b.wall('bound-left', [-17, -2, -12], [-16, 40, 8]);
  b.wall('bound-right', [222, -2, -12], [223, 40, 8]);
  root.add(b.boxMesh([-17, -1.5, -7], [-16, 13, 5], tiles));
  root.add(b.boxMesh([222, -1.5, -8], [223, 18, 6], tiles));

  // ===================================================================================
  // S0 — Counter start
  // ===================================================================================
  const cps: Checkpoint[] = [];
  const cp = (c: Checkpoint) => {
    cps.push(c);
    add(c);
  };
  cp(new Checkpoint('cp0', 0, 'Microkitchen Counter', [-15, 0, -6], [-9, 6, 5], { sourdough: [-12.5, 0.05, 0.6], boba: [-12.5, 0.05, -1.6] }));

  // Sticky-note tutorial on the backsplash
  root.add(stickyNote(['WELCOME TO', 'OMNIVEX! 🐀', 'WASD move', 'Space jump', 'Mouse look'], [-12.5, 2.2, -5.98], 0, 2.4));
  root.add(stickyNote(['SOURDOUGH', 'E — chew', 'C — ground pound', 'F — grab/throw Boba'], [-9.2, 2.4, -5.98], 0, 2.4, '#ffb3a7'));
  root.add(stickyNote(['BOBA', 'Space ×2 — double jump', 'hold Space — glide', 'E — hack panels'], [-5.9, 5.5, -5.98], 0, 2.4, '#ffc8e1'));
  root.add(stickyNote(['PLAYING SOLO?', 'Tab — swap rats', 'G — follow / stay', 'hold G — call partner'], [-1.6, 2.2, -5.98], 0, 2.4, '#b8f0c8'));
  root.add(stickyNote(['V — sense view', '(sniff / scan)', 'Esc — menu'], [10.5, 4.2, -5.98], 0, 2, '#c8dcff'));
  root.add(stickyNote(['Please label', 'your oat milk.', '— Facilities'], [27, 9.5, -5.98], 0.05, 2));
  root.add(stickyNote(['OKR Q3:', 'ZERO CRUMBS', '(friction = 0)', '— OPTIMA'], [64, 5.5, -5.98], -0.05, 2.2, '#ff9e9e'));
  root.add(stickyNote(['who keeps eating', 'my sourdough??', '— Dan'], [100, 7, -5.98], 0.03, 2));

  // Giant company mug (badge on top, reached via the kombucha SCOBY bounce pad)
  const mug = b.cylinder('mug', [-6, 0, -4.1], 1.5, 3.2, toon(0xffffff, { map: labelTexture('OMNIVEX', '#ffffff', '#2f7fe0', 'move fast & fix things') }));
  const handleM = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.22, 10, 20), white);
  handleM.position.set(-4.4, 1.7, -4.1);
  root.add(handleM);
  void mug;
  const coffeeTop = new THREE.Mesh(new THREE.CircleGeometry(1.35, 24), toon(0x5a341c));
  coffeeTop.rotation.x = -Math.PI / 2;
  coffeeTop.position.set(-6, 3.05, -4.1);
  root.add(coffeeTop);
  b.solid('mug-top', [-7.3, 2.8, -5.4], [-4.7, 3.2, -2.8], null, { visible: false });
  // SCOBY bounce pad
  const scoby = b.solid('scoby', [-3.9, 0, -5.3], [-2.5, 0.25, -3.9], toon(0xe7c98a), { tag: 'bouncy' });
  void scoby;
  root.add(stickyNote(['kombucha SCOBY', '(it\'s alive)', 'boing →'], [-3.2, 1.6, -5.98], 0, 1.4, '#e7f5c8'));
  add(new Badge('badge-mug', [-6, 4.0, -4.1], 'Mug Summit'));

  // Napkin stack + sugar packet steps
  b.solid('napkins', [-1.8, 0, 1.2], [0.4, 1.1, 3.4], white);
  b.solid('sugar1', [-3.2, 0, 2.6], [-2.4, 0.45, 3.6], toon(0xff9ec7));
  b.solid('sugar2', [-3.0, 0, 0.6], [-2.2, 0.45, 1.6], toon(0x7fd1ff));

  // Cereal box wall with a chewable cardboard flap
  const cereal = toon(0xffffff, { map: labelTexture('OAT CRUNCH', '#f4a83a', '#7a2e12', 'now with 10% more crunch') });
  b.solid('cereal-l', [2, 0, -6], [2.8, 3.8, -1], cereal);
  b.solid('cereal-r', [2, 0, 1], [2.8, 3.8, 5], cereal);
  b.solid('cereal-top', [2, 1.7, -1], [2.8, 3.8, 1], cereal);
  const flap = new Chewable('cereal-flap', [2.05, 0, -1], [2.75, 1.7, 1], undefined, 'Chew through');
  flap.section = 0;
  add(flap);
  add(new DialogueTrigger('d-cereal', [-1, 0, -6], [2, 4, 5], [['sourdough', 'Cardboard? Oh, I was BORN for this.']]));

  // Dish rack with a Boba-sized vent leading to a hack panel
  const rack = toon(0x8fd1c2);
  b.solid('rack-l', [6, 0, -4], [7.7, 3, -2.5], rack);
  b.solid('rack-r', [8.8, 0, -4], [10.5, 3, -2.5], rack);
  b.solid('rack-tunnelroof', [7.7, 0.62, -4], [8.8, 3, -2.5], rack);
  b.solid('rack-roomroof', [6, 1.4, -6], [10.5, 3, -4], rack);
  b.solid('rack-room-l', [6, 0, -6], [6.5, 1.4, -4], rack);
  b.solid('rack-room-r', [10, 0, -6], [10.5, 1.4, -4], rack);
  for (let i = 0; i < 5; i++) root.add(b.boxMesh([6.2 + i * 0.9, 3, -3.6], [6.35 + i * 0.9, 5.2, -3.4], toon(0xeef4f2)));
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 0.12, 32), white);
  plate.rotation.x = Math.PI / 2;
  plate.position.set(8.2, 4.8, -4.6);
  root.add(plate);
  root.add(stickyNote(['vent →', '(Boba-sized)'], [8.25, 1.3, -2.48], 0, 0.9, '#ffc8e1'));
  const ventPanel = new HackPanel('vent-panel', [9.3, 0, -5.75], ['locker-door'], { peek: [12.8, 2.5, 0], message: '🔓 Hacked! The Smart Snack Locker door is opening.' });
  ventPanel.section = 0;
  add(ventPanel);
  add(new DialogueTrigger('d-vent', [4, 0, -6], [11, 3, 5], [['boba', 'A vent. Rat-sized. Well… Boba-sized.'], ['boba', "There's a panel inside. Give me a second."]]));

  // Snack locker: glass door that rises when hacked
  const lockerFrame = toon(0x30343c);
  b.solid('locker-frame-top', [12.2, 7, -6], [13.4, 7.6, 5], lockerFrame);
  const lockerDoor = new Mover('locker-door', [12.5, 0, -6], [13.1, 7, 5], [0, 7.4, 0], { mat: glass, speed: 0.7 });
  lockerDoor.section = 0;
  add(lockerDoor);
  const lockerSign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.9), new THREE.MeshBasicMaterial({ map: labelTexture('SMART SNACK LOCKER', '#30343c', '#46f0c8', 'badge required') }));
  lockerSign.position.set(12.1, 6.2, 0);
  lockerSign.rotation.y = -Math.PI / 2;
  root.add(lockerSign);
  root.add(signalLine([9.3, 0.8, -5.6], [12.8, 3, -4], layers.signal));
  const pedS = new Pedestal('ped-sourdough', [15.2, 0, -2.2], 'sourdough', 'sriracha');
  const pedB = new Pedestal('ped-boba', [15.2, 0, 2.2], 'boba', 'fizz');
  pedS.section = pedB.section = 0;
  add(pedS);
  add(pedB);
  add(
    new DialogueTrigger('d-gadgets', [13.5, 0, -6], [17, 4, 5], [
      ['boba', 'Gadgets! Sriracha for you, sparkling water for me.'],
      ['sourdough', 'Why do you get the fancy one?'],
      ['boba', "It's pamplemousse-ish. Hold LMB to fire, RMB for the trick shot."],
    ]),
  );
  // Scent trail: Sourdough sniffs out the weak spot in the cereal box
  root.add(senseTrail([[-10, 0.3, 0], [-4, 0.3, 0.2], [0, 0.3, -0.2], [1.8, 0.4, 0]], 0xffc04d, layers.scent));

  // ===================================================================================
  // S1 — Butter, bubbles, shelf
  // ===================================================================================
  cp(new Checkpoint('cp1', 1, 'Snack Locker', [16.8, 0, -6], [18.2, 6, 5], { sourdough: [17.5, 0.05, -1.2], boba: [17.5, 0.05, 1.2] }));

  // Butter dish: glass sides, a stick of butter in the middle, glass lid on top.
  b.solid('dish-l', [19, 0, -6], [20.2, 3.6, -1.8], glass, { castShadow: false });
  b.solid('dish-r', [19, 0, 1.8], [20.2, 3.6, 5], glass, { castShadow: false });
  b.solid('dish-lid', [18.8, 3.6, -6], [20.4, 3.95, 5], glass, { castShadow: false });
  const butterBlock = new Meltable('butter', [19.1, 0, -1.8], [20.1, 3.3, 1.8], butter, 2.0, 'butter');
  butterBlock.section = 1;
  add(butterBlock);
  b.wall('dish-gap', [19, 3.3, -1.8], [20.2, 3.6, 1.8]);
  add(new DialogueTrigger('d-butter', [17, 0, -6], [19, 4, 5], [['sourdough', 'A wall of butter. Stand back — this is a job for hot sauce.']]));

  // Snack jars along the wall (decor + obstacles) and a hidden scent badge behind them
  const jarCols = [0xff6b6b, 0xffd166, 0x06d6a0, 0x118ab2, 0xb388ff];
  for (let i = 0; i < 4; i++) {
    const x = 21.4 + i * 1.3;
    b.cylinder(`jar${i}`, [x, 0, -4.6], 0.6, 2.2 + (i % 2) * 0.6, glass, true);
    const fill = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 1.5 + (i % 2) * 0.4, 16), toon(jarCols[i]));
    fill.position.set(x, 0.8, -4.6);
    root.add(fill);
  }
  add(new Badge('badge-jars', [23.3, 0.8, -5.55], 'Scent of Sourdough', layers.scent));
  root.add(senseTrail([[18.5, 0.3, -0.5], [21, 0.3, -3.2], [23.3, 0.4, -5.3]], 0xffc04d, layers.scent));

  // Crumb Rush minigame tray
  add(new CrumbRush('crumb-rush', [21.2, 0, 1.6], [25.6, 0, 4.6], { sourdough: [20.9, 0, 0.5], boba: [25.9, 0, 0.5] }));

  // Shelf (top y=6) with a lever that powers the spice-rack lift
  b.solid('shelf', [28.1, 5.6, -6], [36, 6, -1], wood, { texScale: 3 });
  for (const x of [29, 35]) root.add(b.boxMesh([x - 0.15, 4.2, -6], [x + 0.15, 5.6, -5.2], chrome));
  const lift = new PathPlatform('lift', [1.6, 0.4, 4], [27.3, 0.2, -3.5], [27.3, 5.8, -3.5], 2.4, 1.6, { enabled: false, mat: toon(0xd8342c) });
  lift.section = 1;
  add(lift);
  // Lift rails (decor)
  root.add(b.boxMesh([26.3, 0, -5.9], [26.5, 7.5, -5.6], chrome));
  root.add(b.boxMesh([28.1, 0, -5.9], [28.3, 7.5, -5.6], chrome));
  const lever1 = new Lever('lift-lever', [33.5, 6, -4.2], ['lift'], 'latch', { yaw: Math.PI / 2, label: 'Power the lift', peek: [27.3, 3, -3.5] });
  lever1.section = 1;
  add(lever1);
  root.add(stickyNote(['Bubble +', 'hot sauce =', 'UP ↑'], [31, 3.6, -5.98], 0, 1.6));
  add(
    new DialogueTrigger('d-shelf', [24, 0, -6], [30, 6, 5], [
      ['boba', 'Too high. Unless… I blow a bubble, and you heat it up.'],
      ['sourdough', 'Hot air rises. Even I know that.'],
    ]),
  );
  add(new DialogueTrigger('d-lift', [30, 5.8, -6], [36, 9, -1], [['boba', "There's a lever up here — it'll power that lift for whoever's below."]]));

  // ===================================================================================
  // S2 — Cold brew station (top at y=6)
  // ===================================================================================
  const steel = toon(0x9aa3ad);
  b.solid('station-near', [36, 0, -6], [44, 6, 5], steel);
  b.solid('station-channel', [44, 0, -6], [51, 3.6, 5], toon(0x5a646f));
  b.solid('station-far', [51, 0, -6], [58, 6, 5], steel);
  b.solid('channel-glass', [44, 3.6, 5], [51, 6.8, 5.4], glass, { castShadow: false });
  root.add(b.boxMesh([36, 5.9, 4.95], [58, 6.05, 5.1], counterEdge));
  cp(new Checkpoint('cp2', 2, 'Cold Brew Station', [36.3, 6, -6], [38.3, 10, 5], { sourdough: [37.2, 6.05, -3.5], boba: [37.2, 6.05, -1.5] }, Math.PI / 2, [37.2, 6, 0]));

  const river = new Hazard('river', [44, 3.6, -6], [51, 5.5, 5], 'Swept away by cold brew!', { color: 0x4a2a17, opacity: 0.92, surface: true, flow: [0, 0.35] });
  river.section = 2;
  add(river);
  // Keg + tap pouring into the channel
  b.cylinder('keg', [47.5, 6, -5.2], 1.8, 5, chrome, false);
  root.add(b.boxMesh([47.2, 9, -4.2], [47.8, 9.4, -2.6], counterEdge));
  const pour = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3.6, 10), new THREE.MeshBasicMaterial({ color: 0x4a2a17, transparent: true, opacity: 0.85 }));
  pour.position.set(47.5, 7.4, -2.8);
  pour.name = 'pour';
  root.add(pour);
  const kegLabel = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), new THREE.MeshBasicMaterial({ map: labelTexture('COLD BREW', '#2a1a10', '#f6e3c5', 'on tap · 24/7') }));
  kegLabel.position.set(47.5, 9, -3.38);
  root.add(kegLabel);

  // Floating ice cubes ferry rats across the channel
  const ice = new THREE.MeshPhysicalMaterial({ color: 0xe6f7ff, transparent: true, opacity: 0.8, roughness: 0.1, transmission: 0.3 });
  add(new PathPlatform('ice-a', [1.8, 1.0, 1.8], [44.95, 5.3, -3.2], [50.05, 5.3, -3.2], 3.2, 0.9, { mat: ice, tag: 'ice' }));
  add(new PathPlatform('ice-b', [1.8, 1.0, 1.8], [44.95, 5.3, 1.6], [50.05, 5.3, 1.6], 3.2, 0.9, { mat: ice, phase: 0.5, tag: 'ice' }));

  const plateA = new PressurePlate('plate-a', [40.5, 6, 2.6], 1.6);
  const plateB = new PressurePlate('plate-b', [54, 6, -3.6], 1.6);
  add(plateA);
  add(plateB);
  const gate = new Mover('valve-gate', [55.6, 6, -6], [56.2, 12.6, 5], [0, 7.5, 0], { mat: glass, speed: 0.6 });
  gate.section = 2;
  add(gate);
  const valveLogic = new Logic(
    'valve-logic',
    (g: GameAPI) => !!g.entity<PressurePlate>('plate-a')?.pressed && !!g.entity<PressurePlate>('plate-b')?.pressed,
    ['valve-gate'],
    1.0,
    (g) => {
      g.activate('river', false);
      g.fx({ fx: 'sound', s: 'steam' });
      g.fx({ fx: 'say', s: 'Cold brew valve: CLOSED. (Somewhere, an engineer weeps.)' });
    },
  );
  valveLogic.section = 2;
  add(valveLogic);
  root.add(stickyNote(['COLD BREW VALVE', 'hold BOTH plates', '→ gate opens'], [53.5, 9, -5.98], 0, 2.2, '#c8dcff'));
  add(
    new DialogueTrigger('d-river', [38.5, 6, -6], [44, 9, 5], [
      ['boba', 'Cold brew. Do NOT fall in. You will be jittery for a week.'],
      ['sourdough', 'Two plates, one on each side. Classic.'],
    ]),
  );

  // ===================================================================================
  // S3 — Stove, griddle flame, wax vent, sink bridge
  // ===================================================================================
  cp(new Checkpoint('cp3', 3, 'The Stove', [58.5, 0, -6], [60.5, 6, 5], { sourdough: [59.5, 0.05, -1.2], boba: [59.5, 0.05, 1.2] }));
  // Stove top
  b.solid('stove', [62, 0, -6], [78, 0.3, 5], toon(0x1d2026));
  root.add(b.boxMesh([62, 0.3, 4.6], [78, 0.9, 5], toon(0x30343c)));
  const burnerXs = [64.5, 68, 71.5, 75];
  burnerXs.forEach((x, i) => {
    root.add(b.boxMesh([x - 0.8, 0.3, -5.9], [x + 0.8, 0.42, 4.8], toon(0x3c4049)));
    add(new Flame(`burner${i}`, [x - 0.7, 0.3, -5.8], [x + 0.7, 2.3, 4.7], { kind: 'cycle', period: 3.2, onFor: 1.6, offset: i * 0.8 }));
  });
  add(new DialogueTrigger('d-stove', [60.5, 0, -6], [63, 4, 5], [['sourdough', 'Burners. Watch the rhythm — go when they drop.']]));
  // Griddle flame wall (put out with the fizz spray)
  root.add(b.boxMesh([79.4, 0, -6], [81.8, 0.3, 5], toon(0x1d2026)));
  b.solid('griddle', [79.4, 0, -6], [81.8, 0.3, 5], null, { visible: false });
  const flameWall = new Flame('griddle-flame', [79.6, 0.3, -6], [81.6, 4.2, 5], { kind: 'wall', relight: 5.5 });
  add(flameWall);
  add(new DialogueTrigger('d-griddle', [76, 0, -6], [79, 4, 5], [['boba', 'Hold up — I can put that out. Spray it with RMB.']], 'boba'));
  add(new DialogueTrigger('d-griddle-s', [76, 0, -6], [79, 4, 5], [['sourdough', "Boba, you've got the sparkling water. Do the honors?"]], 'sourdough'));

  // Wax-sealed vent into the wall → hack panel → raises the sink bridge
  const wax = new Meltable('wax-seal', [82.9, 0, -6.15], [84.3, 1.0, -5.6], 0xf3e7c8, 1.6, 'wax');
  wax.section = 3;
  add(wax);
  b.solid('tunnel-l', [82.6, 0, -9], [83.1, 2, -7], tiles);
  b.solid('tunnel-r', [84.1, 0, -9], [84.6, 2, -7], tiles);
  b.solid('tunnel-roof', [83.1, 0.62, -9], [84.1, 2, -7], tiles);
  b.solid('tunnel-floor', [82.6, -1, -9], [84.6, 0, -7], wood);
  b.solid('room-floor', [81, -1, -11.5], [86.5, 0, -9], wood);
  b.solid('room-back', [81, 0, -11.8], [86.5, 2.2, -11.5], tiles);
  b.solid('room-l', [80.7, 0, -11.5], [81, 2.2, -9], tiles);
  b.solid('room-r', [86.5, 0, -11.5], [86.8, 2.2, -9], tiles);
  b.solid('room-front-l', [81, 0, -9.2], [82.6, 2.2, -9], tiles);
  b.solid('room-front-r', [84.6, 0, -9.2], [86.5, 2.2, -9], tiles);
  b.solid('room-roof', [80.7, 1.6, -11.8], [86.8, 2.2, -9], null, { visible: false });
  const roomLight = new THREE.PointLight(0x46f0c8, 3, 6);
  roomLight.position.set(83.8, 1.2, -10.2);
  root.add(roomLight);
  const sinkPanel = new HackPanel('sink-panel', [85.2, 0, -11.35], ['sink-bridge'], { peek: [90, -1, 0], message: '🔓 Hacked! The dish-rack bridge is rising out of the sink.' });
  sinkPanel.section = 3;
  add(sinkPanel);
  add(new Badge('badge-wall', [81.8, 0.8, -10.3], 'Signal in the Walls', layers.signal));
  root.add(signalLine([85.2, 0.8, -11.2], [90, -1, 0], layers.signal));
  root.add(stickyNote(['wax seal', '(melt me)'], [83.6, 1.8, -5.98], 0, 1, '#fff0c8'));
  add(new DialogueTrigger('d-sink', [82, 0, -6], [86, 4, 5], [['boba', "That's the sink. I am NOT swimming in someone's oat milk residue."], ['boba', 'That vent is sealed with candle wax… Sourdough?']]));

  // Sink: a gap in the counter with water at the bottom; a dish-rack bridge rises when hacked
  b.solid('sink-bottom', [86, -7, -6], [94, -5, 5], toon(0xb8c0c8));
  b.solid('sink-back', [86, -5, -6], [94, 0, -5.5], toon(0xb8c0c8));
  b.solid('sink-front', [86, -5, 4.5], [94, 0, 5], toon(0xb8c0c8));
  root.add(b.boxMesh([85.8, -0.05, -6], [94.2, 0.12, -5.5], chrome));
  add(new Hazard('sink-water', [86, -5, -5.5], [94, -3.2, 4.5], 'Splash! Sink water.', { color: 0x7fb8d6, opacity: 0.75, surface: true, flow: [0.05, 0.02] }));
  const faucet = new THREE.Group();
  const fBase = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 1, 16), chrome);
  fBase.position.set(90, 0.5, -5.2);
  const fNeck = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.25, 10, 24, Math.PI), chrome);
  fNeck.position.set(90, 3, -3);
  fNeck.rotation.y = Math.PI / 2;
  faucet.add(fBase, fNeck);
  root.add(faucet);
  const bridge = new Mover('sink-bridge', [85.9, -4, -1.2], [94.1, -3.6, 1.2], [0, 3.6, 0], { mat: toon(0x8fd1c2, { map: stripeTexture('#8fd1c2', '#7bbfb0', 12) }), speed: 0.5 });
  bridge.section = 3;
  add(bridge);

  // ===================================================================================
  // S4 — Toaster alley
  // ===================================================================================
  cp(new Checkpoint('cp4', 4, 'Toaster Alley', [95, 0, -6], [97, 6, 5], { sourdough: [96, 0.05, -1.2], boba: [96, 0.05, 1.2] }));
  const toasterMat = toon(0xd8dee6);
  b.solid('toaster', [101, 0, -5.5], [108, 4.2, -1.5], toasterMat);
  root.add(b.boxMesh([102, 4.2, -4.4], [107, 4.25, -3.9], toon(0x1d2026)));
  root.add(b.boxMesh([102, 4.2, -3.1], [107, 4.25, -2.6], toon(0x1d2026)));
  const toastLabel = new THREE.Mesh(new THREE.PlaneGeometry(4, 1.2), new THREE.MeshBasicMaterial({ map: labelTexture('TOASTMASTER 4000', '#d8dee6', '#30343c', 'synergy setting: HIGH') }));
  toastLabel.position.set(104.5, 2.4, -1.48);
  root.add(toastLabel);
  const levL = new Lever('toast-lever-l', [100.1, 0, -3.5], [], 'momentary', { yaw: -Math.PI / 2, label: 'Pull left lever', color: 0x2f7fe0 });
  const levR = new Lever('toast-lever-r', [108.9, 0, -3.5], [], 'momentary', { yaw: Math.PI / 2, label: 'Pull right lever', color: 0x2f7fe0 });
  levL.section = levR.section = 4;
  add(levL);
  add(levR);
  // Toast slices fly out and land as a staircase up to the espresso bar (y=5)
  const toast = toon(0xd9a35f);
  const steps: [Tuple3, Tuple3][] = [
    [[109.4, 1.5, -0.2], [111, 1.9, 2.6]],
    [[111.1, 3.1, -0.2], [112.7, 3.5, 2.6]],
    [[112.8, 4.6, -0.2], [114.3, 5.0, 2.6]],
  ];
  steps.forEach(([min, max], i) => {
    const start: Tuple3 = [102.6 + i * 1.6, 2.2, -3.5];
    const c: Tuple3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const h: Tuple3 = [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2];
    const m = new Mover(
      `toast${i}`,
      [start[0] - h[0], start[1] - h[1], start[2] - h[2]],
      [start[0] + h[0], start[1] + h[1], start[2] + h[2]],
      [c[0] - start[0], c[1] - start[1], c[2] - start[2]],
      { mat: toast, speed: 1.4 - i * 0.2, sound: i === 0 },
    );
    m.section = 4;
    add(m);
  });
  const twin = new Logic(
    'toast-logic',
    (g) => {
      const a = g.entity<Lever>('toast-lever-l')!;
      const c = g.entity<Lever>('toast-lever-r')!;
      return Math.abs(a.pulledAt - c.pulledAt) < 0.75 && g.time - Math.max(a.pulledAt, c.pulledAt) < 0.4;
    },
    ['toast0', 'toast1', 'toast2'],
    0,
    (g) => {
      g.fx({ fx: 'sound', s: 'boost' });
      g.fx({ fx: 'burst', s: 'crumbs', p: [104.5, 4.5, -3.5], n: 60 });
      g.fx({ fx: 'say', s: 'DING! Toast is served.' });
    },
  );
  twin.section = 4;
  add(twin);
  add(new EchoStation('echo-station', [97.8, 0, 2.8]));
  root.add(stickyNote(['TWO LEVERS', 'pull at the SAME time', 'alone? record an Echo ↓'], [98.5, 4.6, -5.98], 0, 2.4, '#c8f0ff'));
  add(
    new DialogueTrigger('d-toast', [97, 0, -6], [100, 4, 5], [
      ['boba', 'Two levers on opposite sides. We pull at the same time.'],
      ['sourdough', "And if one of us isn't around?"],
      ['boba', 'Then you record yourself. Like every meeting in this building.'],
    ]),
  );

  // ===================================================================================
  // S5 — The back bar: one rat presses the fan button, the other rides the updraft
  // ===================================================================================
  const metal = toon(0xb8c0c8);
  const dark = toon(0x30343c);
  const hvac = toon(0xffffff, { map: stripeTexture('#a9b4bf', '#9ba7b3', 10) });
  b.solid('backbar', [114, -1.5, -7], [132, 5, 6], toon(0x3b4a5a));
  root.add(b.boxMesh([114, 4.85, -7], [124, 5.02, 6], metal));
  root.add(b.boxMesh([114, 4.6, 5.9], [132, 5.1, 6.2], counterEdge));
  cp(new Checkpoint('cp5', 5, 'The Back Bar', [114.5, 5, -7], [116.5, 10, 6], { sourdough: [115.5, 5.05, -1.2], boba: [115.5, 5.05, 1.2] }));
  // Ice machine: 8m of stainless steel. The only way up is the floor fan's updraft.
  b.solid('icemaker', [124, 5, -7], [132, 13, 6], toon(0xdfe5ea));
  root.add(b.boxMesh([125.2, 6.2, 5.95], [130.8, 9.4, 6.15], dark));
  const iceLabel = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.2), new THREE.MeshBasicMaterial({ map: labelTexture('ICE-O-TRON', '#dfe5ea', '#30343c', 'now with fewer cubes') }));
  iceLabel.position.set(128, 11.2, 6.02);
  root.add(iceLabel);
  // Floor-fan grate and the air column above it
  root.add(b.boxMesh([119.8, 4.98, -1.5], [122.8, 5.04, 1.5], dark));
  const updraft = new WindZone('updraft', [119.9, 5, -1.4], [122.7, 15.4, 1.4], [0, 9, 0], {
    on: false,
    solved: true,
    fan: { at: [121.3, 5.08, 0], radius: 1.3, facing: 'up' },
  });
  updraft.section = 5;
  add(updraft);
  const fanBtn = new TimedButton('fan-button', [117.2, 5, -4.4], [], 7, { label: 'Press: floor fan on (7s)' });
  fanBtn.section = 5;
  add(fanBtn);
  const fanLock = new Lever('fan-lock', [126.6, 13, -5.2], [], 'latch', { label: 'Lock the floor fan on', peek: [121.3, 9, 0] });
  fanLock.section = 5;
  add(fanLock);
  add(new Gate('updraft-gate', (g) => !!g.entity<TimedButton>('fan-button')?.on || !!g.entity<Lever>('fan-lock')?.on, ['updraft']));
  root.add(stickyNote(['FLOOR FAN', 'one presses →', 'one rides ↑'], [118.6, 8, -6.95], 0, 2.2, '#c8f0ff'));
  add(
    new DialogueTrigger('d-icemaker', [114.5, 5, -7], [119, 10, 6], [
      ['sourdough', "There's an ice machine the size of a building in our way."],
      ['boba', 'See the floor fan? One of us hits the button, the other rides the air up.'],
      ['boba', "Whoever's on top: there's a switch up there to keep it running."],
    ]),
  );

  // ===================================================================================
  // S6 — Ceiling fans over the gap (ride the blades, jump when they line up)
  // ===================================================================================
  cp(new Checkpoint('cp6', 6, 'Ice Machine', [124.6, 13, -7], [126.4, 18, 6], { sourdough: [125.4, 13.05, -1.4], boba: [125.4, 13.05, 1.4] }));
  [135.6, 141.6, 147.6].forEach((x, i) => {
    const f = new SpinFan(`ceiling-fan${i}`, [x, i === 1 ? 13.6 : 13.2, 0], { radius: 2.8, speed: i % 2 ? -0.85 : 0.85, rod: 14 });
    f.section = 6;
    add(f);
  });
  root.add(stickyNote(['CEILING FANS', 'jump when the', 'blades line up'], [130.5, 15.5, -6.45], 0, 2.2, '#ffc8e1'));
  add(
    new DialogueTrigger('d-fans', [124.6, 13, -7], [131, 18, 6], [
      ['boba', 'Ceiling fans. Spinning ceiling fans. Over a very long drop.'],
      ['sourdough', 'Ride a blade, jump when the next one swings close. Easy.'],
      ['boba', "You've never once said 'easy' and been right."],
    ]),
  );

  // ===================================================================================
  // S7 — The air handler
  // ===================================================================================
  // Three big HVAC cabinets with pits between them.
  b.solid('ahu-a', [151, -1.5, -7], [157, 13, 6], hvac, { texScale: 6 });
  b.solid('ahu-b', [166, -1.5, -7], [174, 13, 6], hvac, { texScale: 6 });
  b.solid('ahu-c', [185, -1.5, -7], [194, 13, 6], hvac, { texScale: 6 });
  for (const [x0, x1] of [
    [151, 157],
    [166, 174],
    [185, 194],
  ])
    root.add(b.boxMesh([x0, 12.9, 5.9], [x1, 13.1, 6.15], dark));
  cp(new Checkpoint('cp7', 7, 'The Air Handler', [151.2, 13, -7], [153, 18, 6], { sourdough: [152.1, 13.05, -0.6], boba: [152.1, 13.05, 1.6] }));

  // (a) A side fan blows anyone off the joist — unless something heavy sits on its plate.
  b.solid('joist', [157, 12.6, -0.6], [166, 13, 0.6], metal);
  const sideFan = new WindZone('side-fan', [157, 12.4, -6.5], [166, 17, 6], [0, 0, 11], { fan: { at: [161.5, 15, -6.1], radius: 2.6, facing: '+z' } });
  sideFan.section = 7;
  add(sideFan);
  const fanPlate = new PressurePlate('fan-plate', [154.6, 13, 3.6], 1.6);
  fanPlate.section = 7;
  add(fanPlate);
  add(new Gate('side-fan-gate', (g) => !g.entity<PressurePlate>('fan-plate')?.pressed, ['side-fan']));
  const crateMesh = new THREE.Group();
  const crateBox = new THREE.Mesh(worldBox(1.8, 1.6, 1.8, 2), toon(0xc9a36b));
  crateBox.castShadow = crateBox.receiveShadow = true;
  const crateLabel = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.7), new THREE.MeshBasicMaterial({ map: labelTexture('OAT MILK', '#c9a36b', '#3b2a14', '48 ct · HEAVY') }));
  crateLabel.position.set(0, 0.2, 0.91);
  crateMesh.add(crateBox, crateLabel);
  const crate = new Crate('big-crate', [1.8, 1.6, 1.8], [154.6, 13, -6.1], {
    axis: 'z',
    from: -6.1,
    to: 3.6,
    heavy: true,
    faces: [1],
    mesh: crateMesh,
    label: 'Grab the crate (heavy: pull it together)',
  });
  crate.section = 7;
  add(crate);
  root.add(stickyNote(['SIDE FAN OFF', 'while the plate', 'is pressed'], [153.2, 15.6, -6.45], 0, 2, '#fff0c8'));
  add(
    new DialogueTrigger('d-ahu', [151.2, 13, -7], [156, 18, 6], [
      ['boba', "That fan will blow us straight off the beam."],
      ['sourdough', 'The plate switches it off. Something heavy could sit on it…'],
      ['boba', "That crate. It's jammed against the wall — we'll have to pull it out together."],
    ]),
  );

  // (b) A plug the size of a couch powers the crane. Push it in together.
  const plugMesh = new THREE.Group();
  const plugBody = new THREE.Mesh(worldBox(1.2, 1.1, 1.4, 2), toon(0xf4f1ea));
  plugBody.castShadow = plugBody.receiveShadow = true;
  plugMesh.add(plugBody);
  for (const dx of [-0.25, 0.25]) {
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.32, 0.6), chrome);
    prong.position.set(dx, 0.05, -0.95);
    plugMesh.add(prong);
  }
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.6, 8), toon(0xf4f1ea));
  cord.rotation.x = Math.PI / 2;
  cord.position.set(0, -0.35, 1.4);
  plugMesh.add(cord);
  const plug = new Crate('plug', [1.2, 1.1, 1.4], [170, 13, -0.8], {
    axis: 'z',
    from: -0.8,
    to: -6.3,
    heavy: true,
    faces: [1],
    mesh: plugMesh,
    targets: ['crane-panel'],
    label: 'Grab the plug (heavy: push it in together)',
  });
  plug.section = 7;
  add(plug);
  root.add(b.boxMesh([169.3, 13.2, -7], [170.7, 14.4, -6.9], dark));
  const plugged = new Logic('plug-logic', (g) => !!g.entity<Crate>('plug')?.fired, [], 0, (g) => {
    g.fx({ fx: 'sound', s: 'hackOk', p: [170, 13.5, -6.5] });
    g.fx({ fx: 'burst', s: 'hack', p: [170, 14, -6.3], n: 30 });
    g.fx({ fx: 'say', s: '⚡ Crane powered. Boba: hack the panel to drive it.' });
  });
  plugged.section = 7;
  add(plugged);
  const cranePanel = new HackPanel('crane-panel', [172.6, 13, -5.6], [], {
    drive: 'crane',
    driveLabel: 'Drive the crane',
    enabled: false,
    message: '🕹️ Boba has the crane! Steer it across, under the duct.',
  });
  cranePanel.section = 7;
  add(cranePanel);
  root.add(signalLine([172.6, 13.8, -5.5], [175.4, 16, 0], layers.signal));

  // (c) The dish-rack crane Boba steers across the gap, under a low duct.
  const crane = new Crane('crane', [2.4, 0.4, 2.4], [175.4, 12.8, 0], { min: [175.4, 10.4, 0], max: [183.6, 16.4, 0] }, { cam: { yaw: Math.PI, pitch: 0.12, dist: 15 } });
  crane.section = 7;
  add(crane);
  b.solid('duct-drop', [178.6, 13.7, -3], [180.6, 24, 3], hvac);
  root.add(b.boxMesh([178.4, 13.5, -3.2], [180.8, 13.7, 3.2], dark));
  root.add(stickyNote(['LOW DUCT', 'duck under it!'], [179.6, 15.5, 3.02], 0, 1.4, '#ffc8e1'));
  add(
    new DialogueTrigger('d-plug', [166.2, 13, -7], [170, 18, 6], [
      ['sourdough', 'A plug the size of a couch. And a crane.'],
      ['boba', "Push it in together. Then I'll hack the crane and drive you across."],
    ]),
  );

  // (d) Far side: Sourdough powers the pneumatic mail tube that brings Boba over.
  const tube = new AirTube(
    'air-tube',
    [
      [171.6, 13.85, 4.3],
      [170.2, 13.9, 4.3],
      [169.2, 15.8, 4.3],
      [170.4, 18.8, 4.3],
      [175, 20, 4.3],
      [184, 20, 4.3],
      [188.4, 18, 4.3],
      [189.6, 14.4, 4.3],
    ],
    { enabled: false, exit: [5, 3, 0] },
  );
  tube.section = 7;
  add(tube);
  const tubeLever = new Lever('tube-lever', [187.6, 13, -5.4], ['air-tube'], 'latch', { label: 'Power the mail tube', peek: [171, 14.5, 4.3] });
  tubeLever.section = 7;
  add(tubeLever);
  root.add(stickyNote(['INTEROFFICE', 'MAIL TUBE', 'switch on: far side'], [168, 15.6, -6.45], 0, 2, '#c8f0ff'));
  add(
    new DialogueTrigger('d-tube', [185.2, 13, -7], [189, 18, 6], [
      ['sourdough', "I'm across! How do you get over here?"],
      ['boba', 'The mail tube. Find its power switch on your side.'],
    ]),
  );

  // ===================================================================================
  // S8 — BREWNO's espresso bar (top at y=5)
  // ===================================================================================
  const BX = 80; // the bar used to start at x=114; everything here is shifted along by BX
  b.solid('bar', [114 + BX, -1.5, -7], [142 + BX, 5, 6], toon(0x3b4a5a));
  root.add(b.boxMesh([114 + BX, 4.85, -7], [142 + BX, 5.02, 6], toon(0xffffff, { map: woodTexture() }), { texScale: 6 }));
  root.add(b.boxMesh([114 + BX, 4.6, 5.9], [142 + BX, 5.1, 6.2], counterEdge));
  cp(new Checkpoint('cp8', 8, "BREWNO's Bar", [114.5 + BX, 4, -7], [119 + BX, 18, 6], { sourdough: [115.5 + BX, 5.05, -1.2], boba: [115.5 + BX, 5.05, 1.2] }));
  // Machine body (solid)
  root.add(Brewno.machineBody([124 + BX, 5, -7], [132 + BX, 11.5, -3]));
  b.solid('brewno-body', [124 + BX, 5, -7], [132 + BX, 11.5, -3], null, { visible: false });
  const valvePos = [v3(118.5 + BX, 5, -3.2), v3(137.5 + BX, 5, -3.2), v3(128 + BX, 5, 3.6)];
  const panelPos: [Tuple3, number][] = [
    [[118.5 + BX, 5, -6.2], 0],
    [[137.5 + BX, 5, -6.2], 0],
    [[130.6 + BX, 5, 4.6], Math.PI],
  ];
  const valveIds = valvePos.map((_, i) => `valve${i}`);
  valvePos.forEach((p, i) => {
    const v = new Valve(valveIds[i], p, 'brewno');
    v.section = 8;
    add(v);
    b.solid(`valve${i}-pipe`, [p.x - 0.45, p.y, p.z - 0.45], [p.x + 0.45, p.y + 1.45, p.z + 0.45], null, { visible: false });
    const panel = new HackPanel(`${valveIds[i]}:panel`, panelPos[i][0], [valveIds[i]], { yaw: panelPos[i][1], reusable: true, length: 5, enabled: false });
    panel.section = 8;
    add(panel);
    root.add(signalLine([panelPos[i][0][0], 5.8, panelPos[i][0][2]], [p.x, 6.4, p.z], layers.signal));
  });
  const boss = new Brewno(
    'brewno',
    { min: v3(116.8 + BX, 4, -7), max: v3(142 + BX, 14, 6), floorY: 5, shoulder: v3(128 + BX, 12.2, -5), wand: v3(128 + BX, 5.45, -2.7) },
    valveIds,
  );
  boss.section = 8;
  add(boss);
  // Tip jar + cups decor
  b.cylinder('tipjar', [139.5 + BX, 5, 4], 0.9, 2.2, glass, true);
  const tips = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.8, 16), toon(0x7bc67b));
  tips.position.set(139.5 + BX, 5.4, 4);
  root.add(tips);
  root.add(stickyNote(['TIPS', '(not for rats)'], [139.5 + BX, 6.2, 4.92], 0, 0.9));
  add(new DialogueTrigger('d-bar', [114.5 + BX, 5, -7], [117 + BX, 10, 6], [['sourdough', 'Is that… the espresso machine? Why is it looking at me?']]));

  // ===================================================================================
  // Misc set dressing: plants, a laptop, a fruit bowl, ceiling lights
  // ===================================================================================
  const plant = (x: number, y: number, z: number, s = 1) => {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.9 * s, 0.7 * s, 1.4 * s, 16), toon(0xe07a5f));
    pot.position.set(x, y + 0.7 * s, z);
    root.add(pot);
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.28 * s, 1.6 * s, 6), toon(0x4caf6a));
      leaf.position.set(x + Math.cos(i) * 0.35 * s, y + 1.9 * s, z + Math.sin(i) * 0.35 * s);
      leaf.rotation.set(Math.sin(i * 2) * 0.5, 0, Math.cos(i * 2) * 0.5);
      root.add(leaf);
    }
  };
  plant(-14, 0, -4.6, 1.2);
  b.wall('plant0', [-15.1, 0, -5.7], [-12.9, 2.5, -3.5]);
  plant(57, 6, -4.8, 1);
  b.wall('plant1', [56.1, 6, -5.7], [57.9, 8.5, -3.9]);
  plant(220.5, 5, -5.8, 1.1);
  // Laptop (generic) with stickers
  const laptopBase = b.solid('laptop', [30, 0, -0.4], [33.4, 0.18, 1.8], toon(0xbfc5cc)).mesh!;
  void laptopBase;
  const screen = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 0.08), toon(0xbfc5cc));
  screen.position.set(31.7, 1.2, -0.45);
  screen.rotation.x = -0.25;
  root.add(screen);
  const disp = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.9), new THREE.MeshBasicMaterial({ map: labelTexture('LAUNCH IN 3 DAYS', '#0e1726', '#46f0c8', 'Project Clean Slate ▸ on track') }));
  disp.position.set(31.7, 1.22, -0.4);
  disp.rotation.x = -0.25;
  root.add(disp);
  // Fruit bowl
  const bowl = new THREE.Mesh(new THREE.SphereGeometry(2.2, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), white);
  bowl.position.set(98, 2.0, -4.2);
  root.add(bowl);
  b.wall('bowl', [96.2, 0, -6], [99.8, 2, -2.4]);
  for (const [dx, dz, c] of [
    [-0.7, 0, 0xff9f1c],
    [0.6, 0.3, 0xff9f1c],
    [0, -0.6, 0xe63946],
  ] as const) {
    const o = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 12), toon(c));
    o.position.set(98 + dx, 2.3, -4.2 + dz);
    root.add(o);
  }
  // Pendant lights above the counter
  for (let x = -8; x < 220; x += 16) {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 8, 6), toon(0x222222));
    cord.position.set(x, 32, 0);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(1.4, 1.2, 20, 1, true), toon(0x2f3640, { side: THREE.DoubleSide }));
    shade.position.set(x, 27.6, 0);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 10), basic(0xfff3c4));
    bulb.position.set(x, 27.1, 0);
    root.add(cord, shade, bulb);
  }

  // Opening barks
  add(
    new DialogueTrigger('d-start', [-16, -2, -7], [-8, 8, 6], [
      ['sourdough', 'Free snacks on every floor. Boba, this place is paradise.'],
      ['boba', 'Paradise has cameras, Sourdough. And now it has OPTIMA.'],
      ['optima', 'Good morning, Omnivexers! Project Clean Slate begins at launch. Friction will be… removed.'],
      ['boba', "That's us. We're the friction."],
    ]),
  );

  return {
    id: 'microkitchen',
    chapter: 'Chapter 2',
    title: 'The Microkitchen',
    checkpoints: cps,
    objectives: [
      'Get past the cereal box and open the Smart Snack Locker.',
      'Melt the butter, then get up to the shelf and power the lift.',
      'Cross the cold brew and hold BOTH pressure plates.',
      'Cross the stove, put out the griddle, and raise the sink bridge.',
      'Pop the toaster: pull both levers at the same moment.',
      'Get up the ice machine: one rat presses the fan button, the other rides the updraft.',
      'Ride the ceiling fans across: jump when the blades line up.',
      'Pull the crate onto the plate, plug in the crane, then Boba drives Sourdough across.',
      'Defeat BREWNO: hack a valve open, then overheat it.',
    ],
    badgeIds: ['badge-mug', 'badge-jars', 'badge-wall'],
    bossId: 'brewno',
    gadgetsFrom: 1,
    sunTarget: [60, 0, 0],
  };
}

/** Which rat each spawn uses (helper for menus). */
export const SPAWN_ORDER: RatId[] = ['sourdough', 'boba'];
