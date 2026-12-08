import * as THREE from 'three';
import { PhysicsWorld, bodyBox, groundBelow, v3, type V3 } from '../core/physics';
import {
  GADGET_OF,
  RAT_IDS,
  RAT_NAMES,
  RAT_TARGETED_EVENTS,
  RatFlag,
  emptyIntent,
  otherRat,
  type FxEvent,
  type GameEvent,
  type RatId,
  type RatIntent,
  type RatSnap,
} from '../core/types';
import { clamp, dist2, dist3, fmtTime } from '../core/util';
import { Rat, KILL_Y, lerpSnap } from '../sim/rat';
import { TapePlayer, TapeRecorder, packTape, type Tape } from '../sim/echo';
import { RatModel } from '../render/ratModel';
import { Particles, type BurstKind } from '../render/particles';
import { CameraRig } from '../render/camera';
import { textSprite } from '../render/materials';
import { sfx, type SfxName } from '../audio/sfx';
import type { DeviceState, Dir, InputDevice } from '../input/input';
import { ComboDevice, keyboard } from '../input/input';
import { Builder } from '../world/builder';
import { Entity, type GameAPI, type Interaction, type Speaker } from '../world/entity';
import { Badge, Checkpoint, EchoStation, Flame, Hazard, Pedestal } from '../world/entities';
import { BubbleSystem } from '../world/bubbles';
import { AirTube, Crane, Crate } from '../world/mechanics';
import { Brewno } from '../world/boss';
import { buildMicrokitchen, type LevelInfo } from '../levels/microkitchen';
import { Hud, type ViewportHud } from '../ui/hud';
import type { GameNet } from '../net/types';
import { progressCap, recapFor, type Nest, type PlayMode } from '../save/nestModel';
import { touchMember, type NestStore, type Player } from '../save/nestStore';

const STEP = 1 / 60;
const NET_RAT_HZ = 20;
const NET_WORLD_HZ = 15;
const INTERP_MS = 110;
const LAYER_SCENT = 1;
const LAYER_SIGNAL = 2;

export interface GameConfig {
  mode: PlayMode;
  startCp: number;
  /** solo: rat you start as · online/catchup: your rat · split: player 1's rat. */
  myRat: RatId;
  /** One device per local viewport (split: two). */
  devices: InputDevice[];
  net?: GameNet;
  peerName?: string;
  nest: Nest;
  nestStore: NestStore;
  player: Player;
  /** catch-up: your partner's recorded run of the *other* rat. */
  catchupTape?: Tape;
  catchupBy?: string;
}

type Control =
  | { kind: 'local'; vp: number }
  | { kind: 'parked'; mode: 'follow' | 'stay' }
  | { kind: 'remote'; buf: { at: number; s: RatSnap }[]; offset: number | null }
  | { kind: 'echo'; player: TapePlayer; warned: boolean; source: 'station' | 'catchup' };

interface Viewport {
  rat: RatId;
  device: InputDevice;
  rig: CameraRig;
  hud: ViewportHud;
  sense: boolean;
  hackSeq: Dir[] | null;
  hackIdx: number;
  hackTarget: string;
  hackShake: number;
  /** What the hack in progress should show / hand over when it succeeds. */
  hackPeek: [number, number, number] | null;
  hackDrive: string | null;
  /** Steering a hacked machine. */
  driving: { id: string; x: number; y: number } | null;
  partnerHold: number;
  lookX: number;
  lookY: number;
  rotate: number;
  moving: boolean;
  camByRat: Partial<Record<RatId, { yaw: number; pitch: number }>>;
  lastInteraction: { ability: Interaction | null; interact: Interaction | null };
  gadgetHeld: boolean;
}

export interface CompleteStats {
  timeMs: number;
  deaths: Record<RatId, number>;
  badges: number;
  totalBadges: number;
  mode: PlayMode;
}

export class Game implements GameAPI {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly physics = new PhysicsWorld();
  readonly particles: Particles;
  readonly rats: Record<RatId, Rat>;
  readonly models: Record<RatId, RatModel>;
  readonly LAYER_SCENT = LAYER_SCENT;
  readonly LAYER_SIGNAL = LAYER_SIGNAL;
  readonly hud: Hud;
  readonly level: LevelInfo;
  readonly entities: Entity[] = [];
  private byId = new Map<string, Entity>();
  private control: Record<RatId, Control>;
  private vps: Viewport[] = [];
  private sun: THREE.DirectionalLight;
  private root = new THREE.Group();
  private markers: Record<RatId, { sprite: THREE.Sprite; label: string; px: THREE.Vector2 }>;
  private prevPos: Record<RatId, V3>;

  private simTime = 0;
  private hostOffset = 0;
  private acc = 0;
  private lastFrame = 0;
  private raf = 0;
  private running = false;
  paused = false;
  private destroyed = false;
  cpIndex = 0;
  private completed = false;

  // network
  private net?: GameNet;
  private host = true;
  private netRatTimer = 0;
  private netWorldTimer = 0;
  private lastWorldSent = new Map<string, string>();
  private fullWorldTimer = 0;
  private pendingSwap = 0;
  private peerName: string;

  // echoes & recordings
  private echoRec: { rat: RatId; rec: TapeRecorder; start: V3; yaw: number } | null = null;
  private segment: { from: number; recs: Record<RatId, TapeRecorder> } | null = null;
  private waitCap = Infinity;
  private waitToastAt = 0;

  // saving
  private saving: Promise<unknown> = Promise.resolve();
  private myBadges = new Set<string>();

  onExit: () => void = () => {};
  onComplete: (s: CompleteStats) => void = () => {};
  onPauseRequest: () => void = () => {};

  constructor(
    readonly container: HTMLElement,
    readonly cfg: GameConfig,
  ) {
    this.net = cfg.net;
    this.host = !cfg.net || cfg.net.role === 'host';
    this.peerName = cfg.peerName ?? 'Partner';

    // ---------- renderer & scene ----------
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.className = 'game-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(0xf3e7d6);
    this.scene.fog = new THREE.Fog(0xf3e7d6, 70, 190);
    const hemi = new THREE.HemisphereLight(0xe8f0ff, 0x8a7a66, 1.25);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xfff0dc, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -28;
    sc.right = 28;
    sc.top = 28;
    sc.bottom = -28;
    sc.near = 1;
    sc.far = 120;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    const fill = new THREE.DirectionalLight(0xbfd8ff, 0.5);
    fill.position.set(-30, 20, 40);
    this.scene.add(fill);
    this.scene.add(this.root);
    this.particles = new Particles(this.scene);

    // ---------- rats ----------
    this.rats = { sourdough: new Rat('sourdough'), boba: new Rat('boba') };
    this.models = { sourdough: new RatModel('sourdough'), boba: new RatModel('boba') };
    this.markers = {} as Game['markers'];
    this.prevPos = {} as Game['prevPos'];
    for (const id of RAT_IDS) {
      this.physics.add(this.rats[id].collider);
      this.scene.add(this.models[id].root);
      const sprite = textSprite(RAT_NAMES[id], { bg: id === 'sourdough' ? 'rgba(216,52,44,0.85)' : 'rgba(255,120,170,0.85)', size: 34, scale: 0.012 });
      this.scene.add(sprite);
      this.markers[id] = { sprite, label: RAT_NAMES[id], px: markerPx(sprite) };
      this.prevPos[id] = v3();
    }

    // ---------- level ----------
    const builder = new Builder(this.root, this.physics);
    this.level = buildMicrokitchen(this.root, builder, (e) => this.addEntity(e), { scent: LAYER_SCENT, signal: LAYER_SIGNAL });
    this.addEntity(new BubbleSystem());

    // ---------- HUD & viewports ----------
    this.hud = new Hud(container);
    this.control = { sourdough: { kind: 'parked', mode: 'stay' }, boba: { kind: 'parked', mode: 'stay' } };
    const mk = (rat: RatId, device: InputDevice): Viewport => {
      const vp: Viewport = {
        rat,
        device,
        rig: new CameraRig(),
        hud: this.hud.addViewport(),
        sense: false,
        hackSeq: null,
        hackIdx: 0,
        hackTarget: '',
        hackShake: 0,
        hackPeek: null,
        hackDrive: null,
        driving: null,
        partnerHold: 0,
        lookX: 0,
        lookY: 0,
        rotate: 0,
        moving: false,
        camByRat: {},
        lastInteraction: { ability: null, interact: null },
        gadgetHeld: false,
      };
      this.vps.push(vp);
      return vp;
    };
    const me = cfg.myRat;
    const other = otherRat(me);
    switch (cfg.mode) {
      case 'split':
        mk(me, cfg.devices[0]);
        mk(other, cfg.devices[1]);
        this.control[me] = { kind: 'local', vp: 0 };
        this.control[other] = { kind: 'local', vp: 1 };
        break;
      case 'solo':
        mk(me, cfg.devices[0]);
        this.control[me] = { kind: 'local', vp: 0 };
        this.control[other] = { kind: 'parked', mode: 'follow' };
        break;
      case 'online':
        mk(me, cfg.devices[0]);
        this.control[me] = { kind: 'local', vp: 0 };
        this.control[other] = cfg.net?.peerHere ? { kind: 'remote', buf: [], offset: null } : { kind: 'parked', mode: 'follow' };
        break;
      case 'catchup':
        mk(me, cfg.devices[0]);
        this.control[me] = { kind: 'local', vp: 0 };
        this.control[other] = cfg.catchupTape ? { kind: 'echo', player: new TapePlayer(cfg.catchupTape, 2.5), warned: false, source: 'catchup' } : { kind: 'parked', mode: 'follow' };
        break;
    }
    this.hud.setSplit(this.vps.length > 1);
    this.scene.userData.mainCamera = this.vps[0].rig.camera;

    // ---------- starting state ----------
    this.cpIndex = clamp(cfg.startCp, 0, this.level.checkpoints.length - 1);
    for (const e of this.entities) if (e.section < this.cpIndex) e.presolve(this);
    for (const c of this.level.checkpoints) c.reached = c.index <= this.cpIndex;
    const cp = this.level.checkpoints[this.cpIndex];
    for (const id of RAT_IDS) {
      const r = this.rats[id];
      r.spawn = v3(...cp.spawns[id]);
      r.teleport(r.spawn, cp.spawnYaw);
      r.control = this.control[id].kind === 'local' ? 'local' : (this.control[id].kind as Rat['control']);
      if (this.cpIndex >= this.level.gadgetsFrom) r.hasGadget = true;
      this.prevPos[id] = { ...r.pos };
    }
    if (cfg.mode === 'catchup' && cfg.catchupTape) {
      const f0 = cfg.catchupTape.frames[0];
      if (f0) this.rats[other].teleport(v3(...f0.p), f0.yaw);
      this.models[other].setGhost(true);
    }
    for (const vp of this.vps) vp.rig.snapTo(this.rats[vp.rat].pos, cp.spawnYaw);

    // Nest bookkeeping
    const titles = this.level.checkpoints.map((c) => c.title);
    const recap = recapFor(cfg.nest, cfg.player.id, titles);
    touchMember(cfg.nest, cfg.player, me);
    this.myBadges = new Set(cfg.nest.members[cfg.player.id]?.badges ?? []);
    for (const e of this.entities) if (e instanceof Badge && this.myBadges.has(e.id)) e.setCollected(true);
    if (cfg.mode === 'solo' || cfg.mode === 'catchup') {
      this.waitCap = progressCap(cfg.nest, cfg.player.id);
      for (const c of this.level.checkpoints) c.setBlocked(c.index > this.waitCap);
    }
    if (recap.length) setTimeout(() => this.hud.bigText(`<div class="recap"><b>Previously in your Nest…</b>${recap.map((l) => `<div>• ${l}</div>`).join('')}</div>`, 7), 600);
    if (cfg.mode === 'catchup') this.toast(`Catching up: ${cfg.catchupBy ?? 'your partner'}'s recorded run plays as ${RAT_NAMES[other]}.`, 5);
    this.startSegment();

    // Network hookup
    if (this.net) this.hookNet(this.net);

    // Pointer lock for mouse players
    this.renderer.domElement.addEventListener('click', this.onCanvasClick);
    document.addEventListener('pointerlockchange', this.onLockChange);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onDebugKey);
    (window as unknown as { __game: Game; __kb: typeof keyboard }).__game = this;
    (window as unknown as { __kb: typeof keyboard }).__kb = keyboard;
    this.onResize();
  }

  // =====================================================================================
  // GameAPI
  // =====================================================================================

  get isHost(): boolean {
    return this.host;
  }
  get time(): number {
    return this.simTime + (this.host ? 0 : this.hostOffset);
  }

  entity<T extends Entity>(id: string): T | undefined {
    return this.byId.get(id) as T | undefined;
  }

  activate(id: string, on: boolean, by?: RatId): void {
    this.byId.get(id)?.activate(on, this, by);
  }

  sound(name: SfxName, at?: V3, vol = 1): void {
    let v = vol;
    if (at) {
      let d = Infinity;
      for (const vp of this.vps) d = Math.min(d, dist3(this.rats[vp.rat].pos, at));
      v *= clamp(1.25 - d / 28, 0.12, 1);
    }
    sfx.play(name, v);
  }

  fx(e: FxEvent): void {
    this.playFx(e);
    if (this.host && this.net?.peerHere) this.net.send({ k: 'fx', e });
  }

  say(sp: Speaker, text: string, seconds = 3): void {
    this.hud.say(sp, text, seconds);
  }

  toast(text: string, seconds = 3): void {
    this.hud.toast(text, seconds);
  }

  isLocalRat(id: RatId): boolean {
    return this.control[id].kind !== 'remote';
  }

  isHumanRat(id: RatId): boolean {
    const k = this.control[id].kind;
    return k === 'local' || k === 'remote';
  }

  isParked(id: RatId): boolean {
    return this.control[id].kind === 'parked';
  }

  isFollowing(id: RatId): boolean {
    const c = this.control[id];
    return c.kind === 'parked' && c.mode === 'follow';
  }

  chapterComplete(): void {
    if (this.completed) return;
    this.completed = true;
    const ms = this.simTime * 1000;
    if (this.net?.peerHere) this.net.send({ k: 'done', ms });
    this.finishChapter(ms);
  }

  // =====================================================================================
  // Setup helpers
  // =====================================================================================

  private addEntity(e: Entity): void {
    this.entities.push(e);
    this.byId.set(e.id, e);
    this.root.add(e.object);
    for (const c of e.colliders) this.physics.add(c);
    e.init(this);
  }

  start(): void {
    this.running = true;
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.hud.setObjective(`${this.level.chapter} · ${this.level.title}`, this.level.objectives[this.cpIndex]);
    if (this.usesMouse()) this.hud.setClickToPlay(!document.pointerLockElement);
  }

  destroy(): void {
    this.destroyed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    sfx.stopAllLoops();
    this.renderer.domElement.removeEventListener('click', this.onCanvasClick);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onDebugKey);
    if (document.pointerLockElement) document.exitPointerLock();
    this.net?.close();
    this.hud.destroy();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
    });
  }

  private usesMouse(): boolean {
    return this.vps.length === 1 && this.vps[0].device.usesMouse;
  }

  private onCanvasClick = (): void => {
    sfx.unlock();
    if (!this.usesMouse() || this.paused || document.pointerLockElement) return;
    // Some browsers/embeds refuse pointer lock: keep playing with keyboard + auto camera.
    const fallback = (): void => {
      if (!document.pointerLockElement && !this.paused) this.hud.setClickToPlay(false);
    };
    try {
      const req = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (req && typeof req.catch === 'function') req.catch(fallback);
    } catch {
      fallback();
    }
    setTimeout(fallback, 500);
  };

  private onLockChange = (): void => {
    const locked = !!document.pointerLockElement;
    if (this.usesMouse()) this.hud.setClickToPlay(!locked && !this.paused);
    if (!locked && this.usesMouse() && !this.paused && this.running && !this.completed) this.onPauseRequest();
  };

  private onResize = (): void => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    const rects = this.viewRects();
    this.vps.forEach((vp, i) => vp.hud.layout(rects[i]));
  };

  private viewRects(): { x: number; y: number; w: number; h: number }[] {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (this.vps.length === 1) return [{ x: 0, y: 0, w, h }];
    const half = Math.floor(w / 2);
    return [
      { x: 0, y: 0, w: half - 1, h },
      { x: half + 1, y: 0, w: w - half - 1, h },
    ];
  }

  private debug = false;
  private onDebugKey = (e: KeyboardEvent): void => {
    if (e.code === 'F3') {
      this.debug = !this.debug;
      e.preventDefault();
    }
  };

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      sfx.stopAllLoops();
      if (document.pointerLockElement) document.exitPointerLock();
    } else {
      // Buttons held while closing the menu (Ⓑ, Start) aren't fresh presses in game.
      for (const vp of this.vps) (vp.device as { primeEdges?: () => void }).primeEdges?.();
    }
    const padPlay = this.vps[0]?.device instanceof ComboDevice && this.vps[0].device.padRecentlyUsed();
    if (this.usesMouse()) this.hud.setClickToPlay(!p && !document.pointerLockElement && !padPlay);
  }

  // =====================================================================================
  // Main loop
  // =====================================================================================

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    // Online games keep simulating while the menu is open (the other player is still playing).
    const simulate = !this.paused || (this.cfg.mode === 'online' && this.net?.peerHere);
    if (simulate) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP && steps < 6) {
        this.tick(STEP);
        this.acc -= STEP;
        steps++;
      }
      if (steps === 6) this.acc = 0;
    }
    this.render(dt, this.acc / STEP);
  };

  /** One fixed simulation step. */
  tick(dt: number): void {
    this.simTime += dt;
    for (const id of RAT_IDS) this.prevPos[id] = { ...this.rats[id].pos };

    // 1) Input → camera look + per-player actions
    const states: (DeviceState | null)[] = this.vps.map((vp) => (this.paused ? null : this.pollDevice(vp, dt)));

    // 2) World (host authoritative) + visuals/kinematics everywhere
    this.physics.beginTick();
    if (this.host) for (const e of this.entities) e.update(dt, this);
    for (const e of this.entities) e.visual(dt, this);

    // 3) Kinematic rats: remote & echo
    for (const id of RAT_IDS) {
      const c = this.control[id];
      if (c.kind === 'remote') this.updateRemote(id, c);
      else if (c.kind === 'echo') this.updateEcho(id, c, dt);
    }

    // 4) Physics rats (local + parked), lowest first so riders get carried
    const order = RAT_IDS.filter((id) => this.control[id].kind === 'local' || this.control[id].kind === 'parked').sort(
      (a, b) => this.rats[a].pos.y - this.rats[b].pos.y,
    );
    for (const id of order) {
      const rat = this.rats[id];
      const c = this.control[id];
      let intent: RatIntent;
      if (c.kind === 'local') {
        const vp = this.vps[c.vp];
        intent = this.localIntent(vp, rat, states[c.vp], dt);
      } else intent = this.parkedIntent(rat, c as { kind: 'parked'; mode: 'follow' | 'stay' });
      const carrier = rat.carriedBy ? this.rats[rat.carriedBy] : null;
      if (carrier && carrier.knocked > 0) rat.carriedBy = null;
      const wasGrounded = rat.grounded;
      if (rat.tube) {
        this.rideTube(rat, dt);
        continue;
      }
      if (rat.grab && this.holdCrate(rat)) {
        this.afterStep(rat, wasGrounded);
        continue;
      }
      rat.wind = this.windFor(rat);
      rat.step(dt, intent, this.physics, rat.carriedBy ? carrier : null);
      this.afterStep(rat, wasGrounded);
      this.enterTubes(rat);
    }

    // 5) Gadget streams (visual everywhere; effects on the host)
    for (const id of RAT_IDS) this.gadgetStreams(this.rats[id], dt);

    // 6) Recording
    const ms = this.simTime * 1000;
    if (this.echoRec) {
      const r = this.rats[this.echoRec.rat];
      this.echoRec.rec.frame(ms, r.snapshot(ms));
      if (this.echoRec.rec.full(ms)) this.finishEchoRecording();
    }
    if (this.segment) for (const id of RAT_IDS) this.segment.recs[id].frame(ms, this.rats[id].snapshot(ms));

    // 7) Network
    if (this.net?.open) this.netTick(dt);
    if (this.pendingSwap > 0) this.pendingSwap -= dt;
  }

  // =====================================================================================
  // Input, intents, abilities
  // =====================================================================================

  private pollDevice(vp: Viewport, dt: number): DeviceState {
    const ds = (vp.device as InputDevice & { poll(dt?: number): DeviceState }).poll(dt);
    // Playing on a controller: no need to click for mouse look.
    if (vp.device instanceof ComboDevice && vp.device.padRecentlyUsed() && !document.pointerLockElement) this.hud.setClickToPlay(false);
    vp.lookX += ds.lookX;
    vp.lookY += ds.lookY;
    vp.rotate = (ds.b.camRight.down ? 1 : 0) - (ds.b.camLeft.down ? 1 : 0);
    vp.moving = Math.hypot(ds.mx, ds.my) > 0.2;

    if (ds.b.menu.pressed) this.onPauseRequest();
    if (ds.b.sense.pressed) {
      vp.sense = !vp.sense;
      this.sound(vp.sense ? 'echo' : 'ui');
    }
    // Swap (solo, or online while your partner is away, or accepting a partner's swap request)
    if (ds.b.swap.pressed) {
      if (this.pendingSwap > 0 && this.net?.peerHere) {
        this.net.send({ k: 'swapAck' });
        this.pendingSwap = 0;
        this.netSwap();
      } else if (this.canSoloSwap()) this.soloSwap(vp);
      else if (this.cfg.mode === 'online' && this.net?.peerHere) this.requestNetSwap();
    }
    // Partner commands (tap = follow/stay, hold = call to you)
    const partner = otherRat(vp.rat);
    const pc = this.control[partner];
    if (pc.kind === 'parked' || pc.kind === 'echo') {
      if (ds.b.partner.down) {
        vp.partnerHold += dt;
        if (vp.partnerHold > 0.7 && vp.partnerHold - dt <= 0.7) this.summonPartner(vp);
      }
      if (ds.b.partner.released) {
        if (vp.partnerHold <= 0.7 && pc.kind === 'parked') {
          pc.mode = pc.mode === 'follow' ? 'stay' : 'follow';
          this.toast(pc.mode === 'follow' ? `${RAT_NAMES[partner]} will follow you.` : `${RAT_NAMES[partner]} will stay put.`, 2);
          this.sound('ui');
        }
        vp.partnerHold = 0;
      }
    } else vp.partnerHold = 0;
    return ds;
  }

  private localIntent(vp: Viewport, rat: Rat, ds: DeviceState | null, dt: number): RatIntent {
    const intent = emptyIntent(vp.rig.yaw, vp.rig.aimPitch());
    if (!ds) {
      rat.firing = rat.spraying = false;
      return intent;
    }
    const f = vp.rig.forward();
    const r = vp.rig.right();
    intent.moveX = r.x * ds.mx + f.x * ds.my;
    intent.moveZ = r.z * ds.mx + f.z * ds.my;
    intent.jump = ds.b.jump.pressed;
    intent.jumpHeld = ds.b.jump.down;
    intent.pound = ds.b.pound.pressed;
    intent.ability = ds.b.ability.pressed;
    intent.abilityHeld = ds.b.ability.down;
    intent.interact = ds.b.interact.pressed;
    intent.gadget = ds.b.gadget.pressed;
    intent.gadgetHeld = ds.b.gadget.down;
    intent.gadget2 = ds.b.gadget2.pressed;
    intent.gadget2Held = ds.b.gadget2.down;
    this.abilities(vp, rat, ds, intent, dt);
    return intent;
  }

  /** Everything a controlled rat can *do*: chew, hack, levers, carry, gadgets. */
  private abilities(vp: Viewport, rat: Rat, ds: DeviceState, intent: RatIntent, dt: number): void {
    const knocked = rat.knocked > 0;
    // ---- Steering a hacked machine ----
    if (vp.driving) {
      intent.moveX = intent.moveZ = 0;
      intent.jump = intent.pound = false;
      const crane = this.byId.get(vp.driving.id) as Crane | undefined;
      if (!crane || knocked || ds.b.interact.pressed || ds.b.ability.pressed || ds.b.jump.pressed) {
        this.stopDriving(vp, rat);
        vp.hud.setPrompt(null);
        return; // the same press shouldn't re-take the controls
      } else {
        const q = (n: number) => Math.round(clamp(n, -1, 1) * 4) / 4;
        const x = q(ds.mx);
        const y = q(ds.my);
        if (x !== vp.driving.x || y !== vp.driving.y) {
          vp.driving.x = x;
          vp.driving.y = y;
          this.dispatch({ k: 'drive', rat: rat.id, target: vp.driving.id, x, y });
        }
        const c = crane.center();
        vp.rig.peek(v3(c.x, c.y + 1, c.z), 0.3, crane.cam);
        vp.hud.setHack(null);
        vp.hud.setPrompt(vp.device.label('interact'), 'Let go of the controls · move to steer', 0);
        return;
      }
    }
    // ---- Holding a crate ----
    if (rat.grab && this.control[rat.id].kind === 'local') {
      const crate = this.byId.get(rat.grab.id) as Crate | undefined;
      if (!crate || knocked || ds.b.interact.pressed || ds.b.jump.pressed) {
        this.letGo(rat, ds.b.jump.pressed && !knocked);
        vp.hud.setPrompt(null);
        return; // this press was the let-go; don't let it grab again
      } else {
        const along = crate.axis === 'x' ? intent.moveX : intent.moveZ;
        const dir = Math.abs(along) > 0.35 ? Math.sign(along) : 0;
        if (dir !== rat.grab.dir) {
          rat.grab.dir = dir;
          this.dispatch({ k: 'push', rat: rat.id, target: crate.id, dir, on: 1 });
        }
        const alone = crate.heavy && crate.holders < 2 && dir !== 0;
        vp.hud.setPrompt(vp.device.label('interact'), alone ? 'Too heavy alone — push together!' : 'Let go · move to push / pull', 0);
        vp.hud.setHack(null);
        rat.firing = rat.spraying = false;
        rat.charge = 0;
        return;
      }
    }
    // ---- Hacking minigame ----
    if (vp.hackSeq) {
      intent.moveX = intent.moveZ = 0;
      intent.jump = false;
      if (vp.hackShake > 0) vp.hackShake -= dt;
      if (ds.b.interact.pressed || knocked) {
        vp.hackSeq = null;
        rat.hacking = null;
      } else if (ds.dir) {
        if (ds.dir === vp.hackSeq[vp.hackIdx]) {
          vp.hackIdx++;
          this.sound('hackKey');
          this.particles.burst('hack', rat.center(), 3);
          if (vp.hackIdx >= vp.hackSeq.length) {
            this.dispatch({ k: 'hack', rat: rat.id, target: vp.hackTarget });
            vp.hackSeq = null;
            rat.hacking = null;
            // Show what the hack did (or hand over the machine it unlocked).
            if (vp.hackDrive) this.startDriving(vp, rat, vp.hackDrive);
            else if (vp.hackPeek) vp.rig.peek(v3(...vp.hackPeek), 2.6, { dist: 11 });
          }
        } else {
          vp.hackIdx = 0;
          vp.hackShake = 0.35;
          this.sound('hackFail');
        }
      }
      vp.hud.setHack(vp.hackSeq, vp.hackIdx, vp.hackShake > 0);
      vp.hud.setPrompt(null);
      return;
    }
    vp.hud.setHack(null);

    // ---- Find what we can interact with ----
    let bestAbility: Interaction | null = null;
    let bestInteract: Interaction | null = null;
    if (!knocked && !rat.carriedBy) {
      const consider = (i: Interaction | null) => {
        if (!i) return;
        if (i.action === 'ability' && (!bestAbility || i.dist < bestAbility.dist)) bestAbility = i;
        if (i.action === 'interact' && (!bestInteract || i.dist < bestInteract.dist)) bestInteract = i;
      };
      for (const e of this.entities) consider(e.interactionFor(rat, this));
      for (const i of this.partnerInteractions(rat)) consider(i);
    }
    vp.lastInteraction = { ability: bestAbility, interact: bestInteract };

    // ---- Chewing (hold) ----
    if (rat.chewing) {
      const target = rat.chewing;
      const still = bestAbility as Interaction | null;
      if (!ds.b.ability.down || !still || still.target !== target) {
        rat.chewing = null;
        rat.chewProgress = 0;
      } else {
        rat.chewProgress += dt;
        intent.moveX = intent.moveZ = 0;
        if (Math.floor(rat.chewProgress / 0.11) !== Math.floor((rat.chewProgress - dt) / 0.11)) {
          this.sound('chew', rat.pos, 0.8);
          const fw = rat.forward();
          this.particles.burst('crumbs', v3(rat.pos.x + fw.x * 0.5, rat.pos.y + 0.5, rat.pos.z + fw.z * 0.5), 2);
        }
        if (rat.chewProgress >= (still.hold ?? 1)) {
          this.dispatch({ k: 'chew', rat: rat.id, target });
          rat.chewing = null;
          rat.chewProgress = 0;
        }
      }
    }

    // ---- Ability button ----
    const ab = bestAbility as Interaction | null;
    if (ds.b.ability.pressed && ab && !rat.chewing) {
      if (ab.kind === 'chew') {
        rat.chewing = ab.target;
        rat.chewProgress = 0;
        // Face the thing we're chewing
      } else if (ab.kind === 'hack') {
        vp.hackSeq = randomSeq(ab.hackLength ?? 4);
        vp.hackIdx = 0;
        vp.hackTarget = ab.target;
        vp.hackPeek = ab.peek ?? null;
        vp.hackDrive = ab.drive ?? null;
        rat.hacking = ab.target;
        this.sound('hackKey');
      } else if (ab.kind === 'drive' && ab.drive) {
        this.startDriving(vp, rat, ab.drive);
      } else if (ab.kind === 'boost') {
        this.dispatch({ k: 'boost', rat: rat.id, target: ab.target as RatId });
        this.sound('boost', rat.pos);
      }
    }

    // ---- Interact button ----
    const it = bestInteract as Interaction | null;
    if (ds.b.interact.pressed && it) {
      if (it.kind === 'station') this.toggleEchoRecording(vp, rat);
      else if (it.kind === 'grab') this.dispatch({ k: 'grab', rat: rat.id, target: it.target as RatId });
      else if (it.kind === 'push') this.grabCrate(rat, it.target);
      else if (it.kind === 'throw') {
        const d = rat.aimDir();
        this.dispatch({ k: 'throw', rat: rat.id, target: it.target as RatId, dir: [d.x, 0, d.z] });
        this.sound('boost', rat.pos);
      } else {
        this.dispatch({ k: 'interact', rat: rat.id, target: it.target });
        if (it.peek) vp.rig.peek(v3(...it.peek), 2.4, { dist: 11 });
      }
    }

    // ---- Prompt ----
    if (rat.chewing && ab) vp.hud.setPrompt(vp.device.label('ability'), ab.label, clamp(rat.chewProgress / (ab.hold ?? 1), 0, 1));
    else if (ab) vp.hud.setPrompt(vp.device.label('ability'), ab.label + (ab.kind === 'chew' ? ' (hold)' : ''), 0);
    else if (it) vp.hud.setPrompt(vp.device.label('interact'), it.label, 0);
    else vp.hud.setPrompt(null);

    // ---- Gadgets ----
    rat.firing = false;
    rat.spraying = false;
    vp.gadgetHeld = ds.b.gadget.down || ds.b.gadget2.down;
    if (!rat.hasGadget || knocked || rat.carriedBy || rat.chewing) {
      rat.charge = 0;
      return;
    }
    if (GADGET_OF[rat.id] === 'sriracha') {
      rat.firing = ds.b.gadget.down;
      if (ds.b.gadget2.pressed && !rat.grounded && rat.airBoosts > 0) {
        rat.airBoosts--;
        const fw = rat.forward();
        rat.vel.x = fw.x * 9;
        rat.vel.z = fw.z * 9;
        rat.vel.y = 8;
        rat.pounding = false;
        this.particles.stream('fire', v3(rat.pos.x, rat.pos.y + 0.3, rat.pos.z), v3(-fw.x, -0.6, -fw.z), 6, 0.6, 18);
        this.sound('boost', rat.pos);
      }
    } else {
      if (ds.b.gadget.down) {
        rat.charge = Math.min(1, rat.charge + dt / 0.7);
        if (Math.random() < 0.3) this.particles.burst('fizz', this.models[rat.id].nozzleWorld() as unknown as V3, 1, 0.5);
      } else if (rat.charge > 0) {
        const d = rat.aimDir();
        this.dispatch({ k: 'blowBubble', rat: rat.id, p: [rat.pos.x, rat.pos.y, rat.pos.z], dir: [d.x, 0, d.z], charge: rat.charge });
        rat.charge = 0;
      }
      rat.spraying = ds.b.gadget2.down;
    }
  }

  // ----- Machines, crates, tubes, air -----

  private startDriving(vp: Viewport, rat: Rat, id: string): void {
    if (!(this.byId.get(id) instanceof Crane)) return;
    vp.driving = { id, x: 0, y: 0 };
    rat.hacking = id;
    this.sound('hackOk');
  }

  private stopDriving(vp: Viewport, rat: Rat): void {
    if (!vp.driving) return;
    this.dispatch({ k: 'drive', rat: rat.id, target: vp.driving.id, x: 0, y: 0 });
    vp.driving = null;
    rat.hacking = null;
    vp.rig.endPeek();
  }

  private grabCrate(rat: Rat, id: string): void {
    const crate = this.byId.get(id) as Crate | undefined;
    if (!crate) return;
    const side = crate.faceFor(rat);
    if (!side) return;
    rat.grab = { id, side, lat: crate.lateralOf(rat), dir: 0 };
    rat.vel = v3();
    this.sound('pickup', rat.pos, 0.5);
    this.dispatch({ k: 'push', rat: rat.id, target: id, dir: 0, on: 1 });
  }

  private letGo(rat: Rat, hop = false): void {
    if (!rat.grab) return;
    const id = rat.grab.id;
    rat.grab = null;
    if (this.isLocalRat(rat.id) && this.control[rat.id].kind !== 'echo') this.dispatch({ k: 'push', rat: rat.id, target: id, dir: 0, on: 0 });
    if (hop) {
      rat.vel.y = rat.stats.jumpVel * 0.7;
      rat.grounded = false;
    }
  }

  /** Keep a crate-holding rat at its handle. Returns false if it should go back to normal physics. */
  private holdCrate(rat: Rat): boolean {
    const crate = rat.grab ? (this.byId.get(rat.grab.id) as Crate | undefined) : undefined;
    if (!rat.grab || !crate || rat.knocked > 0) {
      rat.grab = null;
      return false;
    }
    rat.jumpedThisTick = rat.landedThisTick = rat.poundLanded = false;
    const p = crate.handlePos(rat, rat.grab.side, rat.grab.lat);
    rat.body.pos = p;
    rat.vel = crate.velocity();
    rat.airPush = v3();
    rat.grounded = true;
    rat.ground = null;
    const face = crate.axis === 'x' ? Math.atan2(-rat.grab.side, 0) : Math.atan2(0, -rat.grab.side);
    rat.yaw = face;
    rat.syncCollider();
    return true;
  }

  private windFor(rat: Rat): V3 {
    const w = v3();
    for (const e of this.entities) {
      const a = e.windAt(rat);
      if (!a) continue;
      w.x += a.x;
      w.z += a.z;
      w.y = Math.max(w.y, a.y);
    }
    return w;
  }

  private enterTubes(rat: Rat): void {
    if (rat.tube || rat.knocked > 0 || rat.carriedBy) return;
    for (const e of this.entities) {
      if (e instanceof AirTube && e.canEnter(rat)) {
        rat.tube = { id: e.id, s: 0 };
        rat.grab = null;
        rat.pounding = rat.gliding = false;
        this.sound('whoosh', rat.pos);
        this.particles.burst('dust', rat.center(), 10);
        return;
      }
    }
  }

  private rideTube(rat: Rat, dt: number): void {
    const tube = rat.tube ? (this.byId.get(rat.tube.id) as AirTube | undefined) : undefined;
    if (!tube) {
      rat.tube = null;
      return;
    }
    if (Math.random() < 0.35) this.particles.burst('sparkle', rat.center(), 1, 0.5);
    if (tube.ride(rat, dt)) {
      this.sound('boost', rat.pos);
      this.particles.burst('dust', rat.center(), 12);
    }
    rat.syncCollider(false);
  }

  private partnerInteractions(rat: Rat): Interaction[] {
    if (rat.id !== 'sourdough') return [];
    const partner = this.rats.boba;
    const pc = this.control.boba;
    if (pc.kind === 'echo' || partner.knocked > 0) return [];
    const carried = this.isCarried(partner);
    if (carried) return [{ action: 'interact', kind: 'throw', label: 'Throw Boba', target: 'boba', dist: 0 }];
    const out: Interaction[] = [];
    if (rat.hasOnHead(partner)) out.push({ action: 'ability', kind: 'boost', label: 'Boost Boba', target: 'boba', dist: 0.5 });
    const d = dist2(rat.pos, partner.pos);
    // Ranked behind any world interaction in range (levers, stations…), so F does what the sign says.
    if (d < 1.4 && Math.abs(rat.pos.y - partner.pos.y) < 0.6) out.push({ action: 'interact', kind: 'grab', label: 'Pick up Boba', target: 'boba', dist: d + 3 });
    return out;
  }

  private isCarried(r: Rat): boolean {
    return r.kinematic ? (r.remoteFlags & RatFlag.Carried) !== 0 : r.carriedBy !== null;
  }

  // ----- Parked partner AI -----
  private parkedIntent(rat: Rat, c: { kind: 'parked'; mode: 'follow' | 'stay' }): RatIntent {
    const leaderId = otherRat(rat.id);
    const leader = this.rats[leaderId];
    const intent = emptyIntent(rat.yaw, 0);
    rat.firing = rat.spraying = false;
    rat.charge = 0;
    if (c.mode === 'stay' || rat.knocked > 0 || leader.knocked > 0 || rat.carriedBy) return intent;
    const dx = leader.pos.x - rat.pos.x;
    const dz = leader.pos.z - rat.pos.z;
    const d = Math.hypot(dx, dz);
    const dy = leader.pos.y - rat.pos.y;
    // Too far away: catch up by teleporting behind the leader when there's room
    if ((d > 18 || Math.abs(dy) > 9) && leader.grounded) {
      if (this.teleportNear(rat, leader)) return intent;
    }
    // Perched on the leader's head (e.g. after a hop): step off behind them.
    if (leader.hasOnHead(rat)) {
      const fw = leader.forward();
      intent.moveX = -fw.x;
      intent.moveZ = -fw.z;
      return intent;
    }
    // Never idle inside a burner/flame footprint, even if it's off right now.
    const fake = { id: rat.id, body: rat.body, pos: rat.pos, invuln: 0, knocked: 0 } as unknown as Rat;
    const inDanger = this.entities.some((e) => e instanceof Flame && e.unsafe(fake));
    if (d < 1.6 && Math.abs(dy) < 1.2 && !inDanger) return intent;
    let mx = dx / (d || 1);
    let mz = dz / (d || 1);
    // Don't run off ledges unless the leader is below us
    const ahead = v3(rat.pos.x + mx * 0.9, rat.pos.y + 0.3, rat.pos.z + mz * 0.9);
    const ground = this.physics.raycast(ahead, v3(0, -1, 0), 3.5, (col) => col !== rat.collider);
    const cliff = !ground && dy > -1;
    if (cliff && d > 3.5) {
      mx = 0;
      mz = 0;
    }
    // Wait for active hazards (burners, flame walls) to clear instead of walking into them.
    let waiting = false;
    if (mx || mz) {
      const look = (k: number) => {
        const p = v3(rat.pos.x + mx * k, rat.pos.y, rat.pos.z + mz * k);
        return { id: rat.id, body: { ...rat.body, pos: p }, pos: p, invuln: 0, knocked: 0 } as unknown as Rat;
      };
      const here = this.entities.some((e) => e.hurts(look(0), this));
      waiting = !here && [0.5, 1.0].some((k) => this.entities.some((e) => !(e instanceof Brewno) && e.hurts(look(k), this)));
      if (waiting) mx = mz = 0;
    }
    intent.moveX = mx;
    intent.moveZ = mz;
    // Blocked by a wall (not by bumping into the leader) → hop.
    const blocked = !waiting && rat.grounded && rat.speedXZ() < 0.6 && d > 2.6;
    if (rat.grounded && ((dy > 0.9 && d < 4) || blocked || (cliff && d <= 3.5))) intent.jump = true;
    intent.jumpHeld = !rat.grounded && (rat.vel.y > 0 || dy > -0.5);
    if (!rat.grounded && rat.vel.y < 0 && dy > 0.6 && rat.airJumpsLeft > 0) intent.jump = true;
    return intent;
  }

  private teleportNear(rat: Rat, leader: Rat): boolean {
    const back = leader.forward();
    const tries: V3[] = [
      v3(leader.pos.x - back.x * 1.3, leader.pos.y + 0.05, leader.pos.z - back.z * 1.3),
      v3(leader.pos.x + back.z * 1.3, leader.pos.y + 0.05, leader.pos.z - back.x * 1.3),
      v3(leader.pos.x - back.z * 1.3, leader.pos.y + 0.05, leader.pos.z + back.x * 1.3),
      v3(leader.pos.x, leader.pos.y + leader.body.h + 0.1, leader.pos.z),
    ];
    for (const p of tries) {
      const box = bodyBox(rat.body, p);
      if (!this.physics.isFree(box, (c) => c !== rat.collider && c.kind !== 'rat')) continue;
      if (!groundBelow(this.physics, { ...rat.body, pos: p }, 3, (c) => c !== rat.collider)) continue;
      // Never drop a rat into a hazard
      const fakeRat = { id: rat.id, body: { ...rat.body, pos: p }, pos: p, invuln: 0, knocked: 0 } as unknown as Rat;
      if (this.entities.some((e) => e.unsafe(fakeRat, this))) continue;
      this.particles.burst('sparkle', rat.center(), 12);
      rat.teleport(p, leader.yaw);
      this.particles.burst('sparkle', v3(p.x, p.y + 0.4, p.z), 12);
      return true;
    }
    return false;
  }

  private summonPartner(vp: Viewport): void {
    const me = this.rats[vp.rat];
    const partnerId = otherRat(vp.rat);
    const c = this.control[partnerId];
    if (c.kind === 'echo') {
      this.toast(`${RAT_NAMES[partnerId]}'s echo is still playing. [${vp.device.label('swap')}] to take over.`);
      return;
    }
    if (c.kind !== 'parked') return;
    if (this.teleportNear(this.rats[partnerId], me)) {
      this.sound('swap');
      this.toast(`${RAT_NAMES[partnerId]} scurries over.`, 2);
    } else this.toast('No room here — try somewhere more open.', 2);
  }

  private canSoloSwap(): boolean {
    if (this.cfg.mode === 'solo' || this.cfg.mode === 'catchup') return true;
    if (this.cfg.mode === 'online') return !this.net?.peerHere;
    return false;
  }

  private soloSwap(vp: Viewport): void {
    const from = vp.rat;
    const to = otherRat(from);
    const c = this.control[to];
    if (c.kind === 'remote') return;
    if (c.kind === 'echo') this.models[to].setBuffering(false);
    const fr = this.rats[from];
    fr.firing = fr.spraying = false;
    fr.charge = 0;
    fr.chewing = null;
    fr.hacking = null;
    vp.hackSeq = null;
    this.stopDriving(vp, fr);
    vp.camByRat[from] = { yaw: vp.rig.yaw, pitch: vp.rig.pitch };
    this.control[from] = { kind: 'parked', mode: 'stay' };
    this.control[to] = { kind: 'local', vp: this.vps.indexOf(vp) };
    this.rats[from].control = 'parked';
    this.rats[to].control = 'local';
    this.models[to].setGhost(false);
    vp.rat = to;
    const saved = vp.camByRat[to];
    if (saved) {
      vp.rig.yaw = saved.yaw;
      vp.rig.pitch = saved.pitch;
    }
    vp.rig.refocus();
    this.sound('swap');
    this.toast(`Now playing as ${RAT_NAMES[to]} — ${RAT_NAMES[from]} will stay put. (${vp.device.label('partner')}: follow)`, 2.5);
  }

  // =====================================================================================
  // After-physics checks (owner side)
  // =====================================================================================

  private afterStep(rat: Rat, wasGrounded: boolean): void {
    if (rat.jumpedThisTick) this.sound(rat.airJumpsLeft < rat.stats.airJumps && !wasGrounded ? 'doubleJump' : 'jump', rat.pos, 0.8);
    if (rat.landedThisTick && !rat.poundLanded) this.sound('land', rat.pos, 0.6);
    if (rat.poundLanded) {
      this.sound('pound', rat.pos);
      this.particles.ring('dust', rat.pos, 1.5, 20);
      for (const vp of this.vps) if (vp.rat === rat.id) vp.rig.shake(0.25);
      this.dispatch({ k: 'pound', rat: rat.id, p: [rat.pos.x, rat.pos.y, rat.pos.z] });
    }
    // Kombucha SCOBY bounce
    if (rat.grounded && rat.ground?.tag === 'bouncy' && rat.knocked <= 0) {
      rat.vel.y = 15.5;
      rat.grounded = false;
      rat.ground = null;
      this.sound('boost', rat.pos);
      this.particles.burst('fizz', rat.pos, 14);
    }

    if (rat.knocked > 0) {
      rat.knocked -= STEP;
      if (rat.knocked <= 0) this.respawn(rat);
      return;
    }
    // Hazards & falling
    if (rat.pos.y < KILL_Y) return this.knock(rat, 'Too far down!');
    if (rat.invuln <= 0) {
      for (const e of this.entities) {
        if (e.hurts(rat, this)) {
          const msg = e instanceof Hazard ? e.message : e instanceof Brewno ? 'Espresso’d!' : 'Toasted!';
          return this.knock(rat, msg);
        }
      }
    }
    // Pickups, badges, checkpoints
    for (const e of this.entities) {
      if (e instanceof Pedestal && e.tryPickup(rat, this)) {
        this.dispatch({ k: 'pickup', rat: rat.id, target: e.id });
        this.toast(`${RAT_NAMES[rat.id]} got the ${rat.id === 'sourdough' ? 'Sriracha (hold LMB / RT · RMB in air: rocket hop)' : 'Fizz Can (hold & release LMB / RT: bubble · RMB / LT: spray)'}`, 5);
      } else if (e instanceof Badge && this.control[rat.id].kind === 'local' && e.tryCollect(rat)) this.collectBadge(e);
      else if (e instanceof Checkpoint) {
        if (e.blocked && e.contains(rat)) {
          if (this.simTime - this.waitToastAt > 4) {
            this.waitToastAt = this.simTime;
            this.toast('Your Nest is set to “wait for me” — your partner hasn’t caught up yet.', 3.5);
          }
        } else if (e.index > this.cpIndex && e.contains(rat)) this.dispatch({ k: 'checkpoint', rat: rat.id, id: e.id });
      }
    }
  }

  private knock(rat: Rat, why: string): void {
    if (rat.knocked > 0) return;
    rat.knocked = 1.3;
    rat.deaths++;
    rat.firing = rat.spraying = false;
    rat.chewing = null;
    rat.hacking = null;
    rat.carriedBy = null;
    rat.tube = null;
    this.letGo(rat);
    this.particles.burst('stars', rat.center(), 14);
    this.sound('knock', rat.pos);
    const c = this.control[rat.id];
    if (c.kind === 'local') {
      this.toast(`${RAT_NAMES[rat.id]}: ${why}`, 2);
      const vp = this.vps[c.vp];
      vp.hackSeq = null;
      this.stopDriving(vp, rat);
    }
  }

  private respawn(rat: Rat): void {
    const c = this.control[rat.id];
    const leader = this.rats[otherRat(rat.id)];
    rat.knocked = 0;
    rat.invuln = 1.5;
    if (c.kind === 'parked' && c.mode === 'follow' && leader.knocked <= 0 && leader.grounded && this.teleportNear(rat, leader)) return;
    const cp = this.level.checkpoints[this.cpIndex];
    rat.teleport(v3(...cp.spawns[rat.id]), cp.spawnYaw);
    this.particles.burst('sparkle', rat.center(), 16);
    const vp = this.vps.find((v) => v.rat === rat.id);
    if (vp) vp.rig.refocus();
  }

  private collectBadge(b: Badge): void {
    this.myBadges.add(b.id);
    this.sound('badge');
    this.particles.burst('sparkle', v3(...b.at), 30);
    const n = this.myBadges.size;
    this.hud.bigText(`<div class="badge-get">🐀 RAT BADGE<br><b>${b.title}</b><small>${n} / ${this.level.badgeIds.length}</small></div>`, 2.4);
    this.saveNest();
  }

  // =====================================================================================
  // Gadget streams
  // =====================================================================================

  private gadgetStreams(rat: Rat, dt: number): void {
    const key = `g:${rat.id}`;
    const active = rat.knocked <= 0 && (rat.firing || rat.spraying);
    const audible = this.vps.some((vp) => dist3(this.rats[vp.rat].pos, rat.pos) < 18);
    sfx.loop(key, active && audible && !this.paused, rat.firing ? 'sizzle' : 'spray');
    if (!active) return;
    const kind = rat.firing ? 'heat' : 'wet';
    const range = rat.firing ? 5.5 : 3.8;
    const nozzle = this.models[rat.id].nozzleWorld();
    const yaw = rat.kinematic ? rat.aimYaw : rat.aimYaw;
    const cp = Math.cos(rat.aimPitch);
    const dir = v3(Math.sin(yaw) * cp, -Math.sin(rat.aimPitch), Math.cos(yaw) * cp);
    const origin = v3(rat.pos.x + dir.x * 0.3, rat.pos.y + rat.body.h * 0.6, rat.pos.z + dir.z * 0.3);
    const hit = this.physics.raycast(origin, dir, range, (c) => (c.kind === 'static' || c.kind === 'platform') && !c.oneWay);
    const len = hit ? hit.dist + 0.3 : range;
    // Visual stream
    const pk: BurstKind = rat.firing ? 'fire' : 'fizz';
    this.particles.stream(pk, v3(nozzle.x, nozzle.y, nozzle.z), dir, rat.firing ? 10 : 8, 0.16, rat.firing ? 3 : 4);
    if (hit && Math.random() < 0.5) this.particles.burst(rat.firing ? 'smoke' : 'fizz', v3(origin.x + dir.x * hit.dist, origin.y + dir.y * hit.dist, origin.z + dir.z * hit.dist), 1, 0.5);
    if (!this.host) return;
    const pts: V3[] = [];
    for (let s = 0.4; s <= len; s += 0.35) pts.push(v3(origin.x + dir.x * s, origin.y + dir.y * s, origin.z + dir.z * s));
    for (const e of this.entities) e.streamHit(kind, pts, dt, this);
  }

  // =====================================================================================
  // Events
  // =====================================================================================

  /** Route a gameplay event to whoever is authoritative for it. */
  dispatch(ev: GameEvent, fromNet = false): void {
    if (!fromNet) {
      if (this.echoRec && this.echoRec.rat === ev.rat) this.echoRec.rec.event(this.simTime * 1000, ev);
      if (this.segment && this.isLocalRat(ev.rat)) this.segment.recs[ev.rat].event(this.simTime * 1000, ev);
    }
    if (RAT_TARGETED_EVENTS.has(ev.k)) {
      const target = (ev as { target: RatId }).target;
      const c = this.control[target];
      if (c.kind === 'remote') this.net?.send({ k: 'ev', e: ev });
      else if (c.kind !== 'echo') this.applyRatEvent(ev);
      return;
    }
    if (this.host) this.applyWorldEvent(ev);
    else this.net?.send({ k: 'ev', e: ev });
  }

  private applyRatEvent(ev: GameEvent): void {
    if (ev.k !== 'boost' && ev.k !== 'grab' && ev.k !== 'throw' && ev.k !== 'drop') return;
    const r = this.rats[ev.target];
    const carrier = this.rats[ev.rat];
    switch (ev.k) {
      case 'grab':
        if (r.knocked > 0 || r.carriedBy) return;
        r.carriedBy = ev.rat;
        r.chewing = null;
        r.hacking = null;
        this.sound('pickup', r.pos, 0.6);
        break;
      case 'throw':
        if (!r.carriedBy) return;
        r.carriedBy = null;
        r.body.pos.y = carrier.pos.y + carrier.body.h + 0.1;
        r.vel = v3(ev.dir[0] * 7.5, 9.5, ev.dir[2] * 7.5);
        r.grounded = false;
        r.airJumpsLeft = r.stats.airJumps;
        this.particles.burst('dust', r.pos, 8);
        break;
      case 'boost':
        if (!carrier.hasOnHead(r) && r.carriedBy !== ev.rat) return;
        r.carriedBy = null;
        r.vel.y = 14;
        r.grounded = false;
        r.airJumpsLeft = r.stats.airJumps;
        this.particles.burst('sparkle', r.pos, 14);
        break;
      case 'drop':
        r.carriedBy = null;
        break;
    }
  }

  private applyWorldEvent(ev: GameEvent): void {
    switch (ev.k) {
      case 'checkpoint': {
        const cp = this.level.checkpoints.find((c) => c.id === ev.id);
        if (cp) this.reachCheckpoint(cp.index);
        return;
      }
      case 'pound':
        for (const e of this.entities) e.pounded(v3(...ev.p), ev.rat, this);
        return;
      case 'blowBubble':
        this.byId.get('bubbles')?.onEvent(ev, this);
        return;
      case 'mgJoin':
        return;
      default: {
        const target = (ev as { target?: string }).target;
        if (target) this.byId.get(target)?.onEvent(ev, this);
      }
    }
  }

  // =====================================================================================
  // Checkpoints, saving, completion
  // =====================================================================================

  private reachCheckpoint(index: number): void {
    if (index <= this.cpIndex) return;
    const prev = this.cpIndex;
    this.cpIndex = index;
    this.onCheckpointChanged(prev);
  }

  /** Runs on every machine when the shared checkpoint advances. */
  private onCheckpointChanged(prev: number): void {
    const cp = this.level.checkpoints[this.cpIndex];
    for (const c of this.level.checkpoints) c.reached = c.index <= this.cpIndex;
    for (const id of RAT_IDS) this.rats[id].spawn = v3(...cp.spawns[id]);
    this.sound('checkpoint');
    this.hud.bigText(`<div class="cp">CHECKPOINT<b>${cp.title}</b></div>`, 2);
    this.hud.setObjective(`${this.level.chapter} · ${this.level.title}`, this.level.objectives[this.cpIndex]);
    this.particles.burst('confetti', v3(...cp.spawns.sourdough), 30);
    // Bring a parked partner along so solo players aren't stranded far behind.
    for (const id of RAT_IDS) {
      const c = this.control[id];
      if (c.kind === 'parked' && dist3(this.rats[id].pos, cp.spawns[id] ? v3(...cp.spawns[id]) : this.rats[id].pos) > 25) {
        this.rats[id].teleport(v3(...cp.spawns[id]), cp.spawnYaw);
      }
    }
    this.finishSegment(prev);
    this.startSegment();
    this.saveNest();
  }

  private startSegment(): void {
    const ms = this.simTime * 1000;
    this.segment = {
      from: this.cpIndex,
      recs: { sourdough: new TapeRecorder('sourdough', ms, 12, 6 * 60_000), boba: new TapeRecorder('boba', ms, 12, 6 * 60_000) },
    };
  }

  private finishSegment(from: number): void {
    const seg = this.segment;
    this.segment = null;
    if (!seg || seg.from !== from || this.cfg.mode === 'catchup') return;
    const ms = this.simTime * 1000;
    const n = this.cfg.nest;
    n.segments[String(from)] = {
      by: this.cfg.player.name,
      pid: this.cfg.player.id,
      at: Date.now(),
      mode: this.cfg.mode,
      tapes: { sourdough: packTape(seg.recs.sourdough.finish(ms)), boba: packTape(seg.recs.boba.finish(ms)) },
    };
  }

  saveNest(): void {
    const n = this.cfg.nest;
    const p = this.cfg.player;
    const me = n.members[p.id];
    if (me) {
      me.last = Math.max(me.last, this.cpIndex);
      me.seen = Date.now();
      me.badges = [...this.myBadges];
      me.name = p.name;
    }
    n.furthest = Math.max(n.furthest, this.cpIndex);
    for (let i = 1; i <= this.cpIndex; i++) {
      if (!n.cleared[String(i)]) n.cleared[String(i)] = { by: p.name, pid: p.id, mode: this.cfg.mode, at: Date.now() };
    }
    this.saving = this.saving.then(async () => {
      const merged = await this.cfg.nestStore.save(n);
      // keep our in-memory nest in sync with merges from the partner
      Object.assign(this.cfg.nest, merged);
    });
  }

  private finishChapter(ms: number): void {
    const n = this.cfg.nest;
    n.completions.push({ by: this.cfg.player.name, pid: this.cfg.player.id, at: Date.now(), ms: Math.round(ms), mode: this.cfg.mode });
    this.finishSegment(this.cpIndex);
    this.saveNest();
    sfx.stopAllLoops();
    if (document.pointerLockElement) document.exitPointerLock();
    this.onComplete({
      timeMs: ms,
      deaths: { sourdough: this.rats.sourdough.deaths, boba: this.rats.boba.deaths },
      badges: this.myBadges.size,
      totalBadges: this.level.badgeIds.length,
      mode: this.cfg.mode,
    });
  }

  /** Restart from the current checkpoint (both rats). */
  restartCheckpoint(): void {
    for (const id of RAT_IDS) {
      if (this.control[id].kind === 'remote') continue;
      const r = this.rats[id];
      r.knocked = 0;
      this.respawnAt(r);
    }
  }

  private respawnAt(r: Rat): void {
    const cp = this.level.checkpoints[this.cpIndex];
    r.teleport(v3(...cp.spawns[r.id]), cp.spawnYaw);
  }

  // =====================================================================================
  // Echo Station (solo): record one rat, then play alongside its echo
  // =====================================================================================

  private toggleEchoRecording(vp: Viewport, rat: Rat): void {
    const partner = otherRat(rat.id);
    if (this.echoRec) {
      if (this.echoRec.rat === rat.id) this.finishEchoRecording();
      return;
    }
    if (this.isHumanRat(partner)) {
      this.toast('Echoes are for solo play — your partner is right here! Pull the levers together.', 3.5);
      return;
    }
    this.echoRec = { rat: rat.id, rec: new TapeRecorder(rat.id, this.simTime * 1000, 30, 20_000), start: { ...rat.pos }, yaw: rat.yaw };
    // The partner holds still while you record (it's about to be your turn with them).
    const pc = this.control[partner];
    if (pc.kind === 'parked') pc.mode = 'stay';
    const st = this.entities.find((e) => e instanceof EchoStation) as EchoStation | undefined;
    if (st) st.recording = true;
    this.sound('echo');
    this.hud.bigText(`<div class="rec">● REC<small>Recording ${RAT_NAMES[rat.id]} · up to 20s · [${vp.device.label('interact')}] on the station to stop</small></div>`, 2.5);
  }

  private finishEchoRecording(): void {
    const er = this.echoRec;
    if (!er) return;
    this.echoRec = null;
    const st = this.entities.find((e) => e instanceof EchoStation) as EchoStation | undefined;
    if (st) st.recording = false;
    const tape = er.rec.finish(this.simTime * 1000);
    if (tape.frames.length < 5) {
      this.toast('Echo too short — try again.', 2);
      return;
    }
    const rat = this.rats[er.rat];
    rat.teleport(er.start, er.yaw);
    rat.firing = rat.spraying = false;
    const partner = otherRat(er.rat);
    const vp = this.vps.find((v) => v.rat === er.rat);
    if (vp) {
      // Hand control to the partner, and turn the recorded rat into an echo.
      vp.camByRat[er.rat] = { yaw: vp.rig.yaw, pitch: vp.rig.pitch };
      this.control[partner] = { kind: 'local', vp: this.vps.indexOf(vp) };
      this.rats[partner].control = 'local';
      vp.rat = partner;
      vp.rig.refocus();
    }
    this.control[er.rat] = { kind: 'echo', player: new TapePlayer(tape, 3), warned: false, source: 'station' };
    this.rats[er.rat].control = 'echo';
    this.models[er.rat].setGhost(true);
    this.sound('echo');
    let n = 3;
    const tick = () => {
      if (this.destroyed) return;
      if (n > 0) {
        this.hud.bigText(`<div class="count">${n}</div><small>${RAT_NAMES[partner]}, get ready!</small>`, 0.9);
        this.sound('countdown');
        n--;
        setTimeout(tick, 1000);
      } else {
        this.hud.bigText('<div class="count">GO!</div>', 0.8);
        this.sound('go');
      }
    };
    tick();
  }

  private updateEcho(id: RatId, c: Extract<Control, { kind: 'echo' }>, dt: number): void {
    const rat = this.rats[id];
    const step = c.player.advance(dt * 1000, (next) => this.echoCanProceed(rat, next));
    if (step.snap) rat.applySnap(step.snap);
    rat.remoteFlags &= ~RatFlag.Knocked;
    rat.knocked = 0;
    for (const e of step.events) this.dispatch({ ...e, rat: id } as GameEvent, true);
    const buffering = c.player.paused && c.player.stuckFor > 0.15;
    this.models[id].setBuffering(buffering);
    if (c.player.stuckFor > 6 && !c.warned) {
      c.warned = true;
      this.toast(`${RAT_NAMES[id]}'s echo is waiting for the world to catch up…`, 3);
    }
    if (step.done) {
      this.models[id].setBuffering(false);
      this.models[id].setGhost(false);
      this.control[id] = { kind: 'parked', mode: c.source === 'catchup' ? 'follow' : 'stay' };
      rat.control = 'parked';
      rat.vel = v3();
      if (c.source === 'catchup') this.toast(`End of the recording — ${RAT_NAMES[id]} is yours to command now. (${this.vps[0].device.label('swap')} swaps)`, 4);
    }
  }

  /** Echo playback pauses ("buffering") if the recording needs ground or space that isn't there. */
  private echoCanProceed(rat: Rat, next: RatSnap): boolean {
    const p = v3(next.p[0], next.p[1], next.p[2]);
    const solid = (c: { kind: string; oneWay: boolean }) => (c.kind === 'static' || c.kind === 'platform') && !c.oneWay;
    const box = bodyBox(rat.body, p);
    const shrunk = { ...box, minX: box.minX + 0.08, maxX: box.maxX - 0.08, minZ: box.minZ + 0.08, maxZ: box.maxZ - 0.08, minY: box.minY + 0.05 };
    if (!this.physics.isFree(shrunk, solid as never)) return false;
    if (next.f & RatFlag.Grounded) {
      const g = groundBelow(this.physics, { ...rat.body, pos: p }, 0.45, (c) => c !== rat.collider);
      if (!g) return false;
    }
    return true;
  }

  // =====================================================================================
  // Networking
  // =====================================================================================

  private hookNet(net: GameNet): void {
    net.onRelay = (d) => this.onNet(d);
    net.onPeer = (on) => {
      const other = otherRat(this.cfg.myRat);
      if (!on) {
        this.toast(`${this.peerName} disconnected — ${RAT_NAMES[other]} will follow you. [${this.vps[0].device.label('swap')}] swaps rats.`, 5);
        this.control[other] = { kind: 'parked', mode: 'follow' };
        this.rats[other].control = 'parked';
        this.rats[other].vel = v3();
      }
    };
    net.onRole = (role) => {
      if (role === 'host' && !this.host) {
        this.host = true;
        this.toast('You are now hosting the game.', 3);
      }
    };
    net.onClose = () => {
      this.toast('Lost connection to the server — continuing solo.', 4);
      this.host = true;
      const other = otherRat(this.cfg.myRat);
      if (this.control[other].kind === 'remote') this.control[other] = { kind: 'parked', mode: 'follow' };
      this.rats[other].control = 'parked';
    };
  }

  private onNet(d: { k: string; [x: string]: any }): void {
    switch (d.k) {
      case 'hello': {
        // A partner (re)joined mid-game: tell them where we are.
        this.peerName = String(d.name ?? 'Partner').slice(0, 20);
        const theirs = otherRat(this.vps[0].rat);
        this.net!.send({ k: 'setup', hostRat: this.vps[0].rat, cp: this.cpIndex, nest: this.cfg.nest.code, name: this.cfg.player.name });
        this.control[theirs] = { kind: 'remote', buf: [], offset: null };
        this.rats[theirs].control = 'remote';
        this.models[theirs].setGhost(false);
        this.lastWorldSent.clear();
        this.toast(`${this.peerName} joined as ${RAT_NAMES[theirs]}!`, 3);
        this.sound('pickup');
        break;
      }
      case 'rat': {
        const c = this.control[d.id as RatId];
        if (c?.kind !== 'remote') return;
        c.buf.push({ at: performance.now(), s: d.s as RatSnap });
        if (c.buf.length > 40) c.buf.splice(0, c.buf.length - 40);
        break;
      }
      case 'ev':
        this.dispatch(d.e as GameEvent, true);
        break;
      case 'world':
        if (!this.host) this.applyWorld(d as unknown as { s: Record<string, unknown>; cp: number; ht: number });
        break;
      case 'fx':
        this.playFx(d.e as FxEvent);
        break;
      case 'done':
        if (!this.completed) {
          this.completed = true;
          this.finishChapter(Number(d.ms) || this.simTime * 1000);
        }
        break;
      case 'swapReq':
        this.pendingSwap = 12;
        this.toast(`${this.peerName} wants to switch rats — press [${this.vps[0].device.label('swap')}] to accept.`, 6);
        this.sound('ui');
        break;
      case 'swapAck':
        this.netSwap();
        break;
    }
  }

  /** Ask your online partner to trade rats. */
  requestNetSwap(): void {
    if (!this.net?.peerHere) return;
    this.net.send({ k: 'swapReq' });
    this.toast(`Asked ${this.peerName} to switch rats…`, 3);
  }

  /** Split-screen: trade which rat each player controls. */
  splitSwap(): void {
    if (this.vps.length !== 2) return;
    const [a, b] = this.vps;
    for (const vp of this.vps) {
      const r = this.rats[vp.rat];
      vp.hackSeq = null;
      r.hacking = null;
      this.stopDriving(vp, r);
      this.letGo(r);
    }
    [a.rat, b.rat] = [b.rat, a.rat];
    this.control[a.rat] = { kind: 'local', vp: 0 };
    this.control[b.rat] = { kind: 'local', vp: 1 };
    a.rig.refocus();
    b.rig.refocus();
    this.sound('swap');
    this.toast('Switched rats!', 2);
  }

  private netSwap(): void {
    const vp = this.vps[0];
    const mine = vp.rat;
    const theirs = otherRat(mine);
    const r = this.rats[mine];
    r.firing = r.spraying = false;
    r.chewing = null;
    r.hacking = null;
    vp.hackSeq = null;
    this.stopDriving(vp, r);
    this.letGo(r);
    this.control[mine] = { kind: 'remote', buf: [], offset: null };
    this.rats[mine].control = 'remote';
    this.control[theirs] = { kind: 'local', vp: 0 };
    this.rats[theirs].control = 'local';
    this.rats[theirs].carriedBy = null;
    vp.rat = theirs;
    this.cfg.myRat = theirs;
    vp.rig.refocus();
    this.sound('swap');
    this.toast(`You're ${RAT_NAMES[theirs]} now!`, 2.5);
  }

  private updateRemote(id: RatId, c: Extract<Control, { kind: 'remote' }>): void {
    const rat = this.rats[id];
    if (!c.buf.length) return;
    // Map sender clock → local clock (keep the smallest observed offset ≈ least delayed packet)
    for (const b of c.buf) {
      const off = b.at - b.s.t;
      if (c.offset === null || off < c.offset) c.offset = off;
    }
    c.offset! += 0.02; // let it drift up slowly in case the minimum was a fluke
    const renderT = performance.now() - c.offset! - INTERP_MS - (this.net?.extraDelayMs ?? 0);
    const buf = c.buf;
    let snap: RatSnap;
    if (renderT <= buf[0].s.t) snap = buf[0].s;
    else if (renderT >= buf[buf.length - 1].s.t) {
      // Extrapolate briefly from the newest sample
      const last = buf[buf.length - 1].s;
      const ahead = Math.min(0.15, (renderT - last.t) / 1000);
      snap = { ...last, p: [last.p[0] + last.v[0] * ahead, last.p[1] + Math.max(-2, last.v[1]) * ahead, last.p[2] + last.v[2] * ahead] };
    } else {
      let i = 0;
      while (i < buf.length - 2 && buf[i + 1].s.t < renderT) i++;
      const a = buf[i].s;
      const b = buf[i + 1].s;
      snap = lerpSnap(a, b, (renderT - a.t) / Math.max(1, b.t - a.t));
      if (i > 2) buf.splice(0, i - 2);
    }
    rat.applySnap(snap);
    // A remote Boba riding on my Sourdough: pin her to his head so she doesn't lag behind.
    if (snap.f & RatFlag.Carried) {
      const carrier = this.rats[otherRat(id)];
      if (!carrier.kinematic) {
        const top = carrier.headTop();
        rat.body.pos = v3(top.x, top.y + 0.02, top.z);
        rat.yaw = carrier.yaw;
        rat.syncCollider();
      }
    }
  }

  private netTick(dt: number): void {
    const net = this.net!;
    if (!net.peerHere) return;
    this.netRatTimer -= dt;
    if (this.netRatTimer <= 0) {
      this.netRatTimer = 1 / NET_RAT_HZ;
      const t = performance.now();
      for (const id of RAT_IDS) if (this.control[id].kind !== 'remote') net.send({ k: 'rat', id, s: this.rats[id].snapshot(t) });
    }
    if (!this.host) return;
    this.netWorldTimer -= dt;
    this.fullWorldTimer -= dt;
    if (this.netWorldTimer <= 0) {
      this.netWorldTimer = 1 / NET_WORLD_HZ;
      const full = this.fullWorldTimer <= 0;
      if (full) this.fullWorldTimer = 2;
      const s: Record<string, unknown> = {};
      for (const e of this.entities) {
        if (e.localOnly) continue;
        const st = e.getState();
        if (st === undefined) continue;
        const js = JSON.stringify(st);
        if (!full && this.lastWorldSent.get(e.id) === js) continue;
        this.lastWorldSent.set(e.id, js);
        s[e.id] = st;
      }
      net.send({ k: 'world', s, cp: this.cpIndex, ht: this.simTime });
    }
  }

  private applyWorld(d: { s: Record<string, unknown>; cp: number; ht: number }): void {
    const latency = (this.net?.rtt ?? 0) / 2000;
    const offset = d.ht + latency - this.simTime;
    this.hostOffset = Math.abs(offset - this.hostOffset) > 1 ? offset : this.hostOffset + (offset - this.hostOffset) * 0.1;
    for (const [id, st] of Object.entries(d.s)) this.byId.get(id)?.setState(st, this);
    if (d.cp > this.cpIndex) {
      const prev = this.cpIndex;
      this.cpIndex = d.cp;
      this.onCheckpointChanged(prev);
    }
  }

  private playFx(e: FxEvent): void {
    switch (e.fx) {
      case 'sound':
        this.sound(e.s as SfxName, e.p ? v3(...e.p) : undefined, e.n ?? 1);
        break;
      case 'burst':
        if (e.p) this.particles.burst(e.s as BurstKind, v3(...e.p), e.n ?? 16);
        break;
      case 'say':
        this.hud.say('sign', e.s ?? '', 3);
        break;
      case 'toast':
        this.toast(e.s ?? '', e.n ?? 3);
        break;
      case 'shake':
        for (const vp of this.vps) vp.rig.shake(e.n ?? 0.4);
        break;
    }
  }

  // =====================================================================================
  // Rendering
  // =====================================================================================

  private render(dt: number, alpha: number): void {
    this.particles.update(dt);
    this.hud.update(dt);
    const rects = this.viewRects();
    const H = this.container.clientHeight;

    // Rat visuals (interpolated)
    const renderPos: Record<RatId, THREE.Vector3> = {} as Record<RatId, THREE.Vector3>;
    for (const id of RAT_IDS) {
      const r = this.rats[id];
      const p0 = this.prevPos[id];
      const p = new THREE.Vector3(p0.x + (r.pos.x - p0.x) * alpha, p0.y + (r.pos.y - p0.y) * alpha, p0.z + (r.pos.z - p0.z) * alpha);
      if (dist3(p0, r.pos) > 3) p.set(r.pos.x, r.pos.y, r.pos.z); // teleports
      renderPos[id] = p;
      const m = this.models[id];
      m.root.position.copy(p);
      m.root.rotation.y = r.yaw;
      m.update(
        dt,
        {
          speed: r.speedXZ(),
          grounded: r.grounded,
          vy: r.vel.y,
          gliding: r.gliding,
          firing: r.firing,
          spraying: r.spraying,
          charging: r.charge > 0,
          chewing: !!r.chewing,
          hacking: !!r.hacking,
          knocked: r.knocked > 0,
          pounding: r.pounding,
          carried: this.isCarried(r),
          hasGadget: r.hasGadget,
        },
        this.vps[0].rig.camera,
      );
    }

    // Sun follows the action
    const focus = this.vps.length === 1 ? renderPos[this.vps[0].rat] : renderPos.sourdough.clone().lerp(renderPos.boba, 0.5);
    this.sun.position.set(focus.x + 18, focus.y + 34, focus.z + 22);
    this.sun.target.position.copy(focus);
    const spread = this.vps.length > 1 ? Math.min(60, 26 + renderPos.sourdough.distanceTo(renderPos.boba) / 2) : 26;
    const sc = this.sun.shadow.camera;
    if (Math.abs(sc.right - spread) > 1) {
      sc.left = -spread;
      sc.right = spread;
      sc.top = spread;
      sc.bottom = -spread;
      sc.updateProjectionMatrix();
    }

    this.renderer.setScissorTest(this.vps.length > 1);
    this.vps.forEach((vp, i) => {
      const r = rects[i];
      const rat = this.rats[vp.rat];
      const look = { lookX: vp.lookX, lookY: vp.lookY, rotate: vp.rotate, mouse: vp.device.usesMouse && !!document.pointerLockElement, moving: vp.moving };
      vp.lookX = vp.lookY = 0;
      vp.rig.update(dt, renderPos[vp.rat], look, this.physics, rat.yaw, r.w / Math.max(1, r.h));
      // Sense layers
      const cam = vp.rig.camera;
      cam.layers.set(0);
      if (vp.sense) cam.layers.enable(vp.rat === 'sourdough' ? LAYER_SCENT : LAYER_SIGNAL);
      vp.hud.setSense(vp.sense ? (vp.rat === 'sourdough' ? 'scent' : 'signal') : null);
      // Partner markers: show the other rat's tag, hide your own
      for (const id of RAT_IDS) {
        const mk = this.markers[id];
        mk.sprite.visible = id !== vp.rat && !this.completed;
        mk.sprite.position.set(renderPos[id].x, renderPos[id].y + (id === 'sourdough' ? 1.45 : 1.15), renderPos[id].z);
        const d = renderPos[id].distanceTo(renderPos[vp.rat]);
        (mk.sprite.material as THREE.SpriteMaterial).opacity = clamp((d - 1.5) / 3, 0, 1);
        this.setMarkerLabel(id);
        // Constant on-screen size: scale with camera distance.
        const k = 0.00055 * cam.position.distanceTo(mk.sprite.position) * (768 / Math.max(300, r.h));
        mk.sprite.scale.set(mk.px.x * k, mk.px.y * k, 1);
      }
      this.renderer.setViewport(r.x, H - r.y - r.h, r.w, r.h);
      this.renderer.setScissor(r.x, H - r.y - r.h, r.w, r.h);
      this.renderer.render(this.scene, cam);
      this.updateVpHud(vp);
    });

    // Shared HUD
    const boss = this.byId.get(this.level.bossId) as Brewno | undefined;
    const bb = boss?.bossBar();
    this.hud.setBoss(!!bb?.visible, bb?.name, bb?.frac);
    if (this.net) {
      const link = this.net.link === 'relay' ? ' · relayed' : this.net.link === 'direct' ? ' · direct' : '';
      const peer = this.net.peerHere ? `${this.peerName} · ${Math.round(this.net.rtt)} ms${link}` : 'waiting for partner…';
      this.hud.setNet(`<b>ONLINE</b> ${this.net.room} · ${this.host ? 'host' : 'guest'} · ${peer}${this.debug ? ` · ${(this.net.bytesOut / 1024).toFixed(1)} KB/s` : ''}`);
    } else if (this.debug) {
      const p = this.rats[this.vps[0].rat].pos;
      this.hud.setNet(`x ${p.x.toFixed(1)} y ${p.y.toFixed(1)} z ${p.z.toFixed(1)} · cp ${this.cpIndex} · ${fmtTime(this.simTime * 1000)}`);
    } else this.hud.setNet('');
  }

  private setMarkerLabel(id: RatId): void {
    const c = this.control[id];
    let label = RAT_NAMES[id];
    if (c.kind === 'parked') label += c.mode === 'follow' ? ' · following' : ' · staying';
    else if (c.kind === 'echo') label += ' · echo';
    else if (c.kind === 'remote') label = `${RAT_NAMES[id]} (${this.peerName})`;
    const mk = this.markers[id];
    if (mk.label === label) return;
    mk.label = label;
    const fresh = textSprite(label, { bg: id === 'sourdough' ? 'rgba(216,52,44,0.85)' : 'rgba(255,120,170,0.85)', size: 34, scale: 0.012 });
    (mk.sprite.material as THREE.SpriteMaterial).map?.dispose();
    mk.sprite.material = fresh.material;
    mk.px = markerPx(fresh);
  }

  private updateVpHud(vp: Viewport): void {
    const rat = this.rats[vp.rat];
    const gadget = rat.hasGadget ? (rat.id === 'sourdough' ? '🌶️ Sriracha' : '🫧 Fizz Can') : '';
    const ctl = this.cfg.mode === 'split' ? vp.device.name : this.cfg.mode === 'online' ? 'online' : this.cfg.mode === 'catchup' ? 'catch-up' : 'solo';
    vp.hud.setChip(rat.id, gadget, ctl);
    const partner = otherRat(vp.rat);
    const pc = this.control[partner];
    let ptxt = '';
    if (pc.kind === 'parked')
      ptxt = `<span class="dot ${partner}"></span>${RAT_NAMES[partner]}: <b>${pc.mode === 'follow' ? 'following' : 'staying'}</b> <span class="k">${vp.device.label('swap')}</span> swap <span class="k">${vp.device.label('partner')}</span> ${pc.mode === 'follow' ? 'stay' : 'follow'} · hold to call`;
    else if (pc.kind === 'echo') {
      const left = Math.max(0, (pc.player.tape.duration - pc.player.t) / 1000);
      ptxt = `<span class="dot ${partner}"></span>${RAT_NAMES[partner]}: <b>echo ▶</b> ${pc.player.delay > 0 ? 'starting…' : pc.player.paused ? 'buffering…' : `${left.toFixed(1)}s`}`;
    } else if (pc.kind === 'remote') ptxt = `<span class="dot ${partner}"></span>${RAT_NAMES[partner]}: <b>${this.peerName}</b>`;
    vp.hud.setPartner(ptxt);
    let status = '';
    if (this.echoRec && this.echoRec.rat === vp.rat) status = `<span class="rec-dot">●</span> REC ${(this.echoRec.rec.elapsed(this.simTime * 1000) / 1000).toFixed(1)}s / 20s`;
    else if (this.pendingSwap > 0) status = `Partner wants to switch rats · <span class="k">${vp.device.label('swap')}</span> accept`;
    vp.hud.setStatus(status);
    vp.hud.setCrosshair(rat.hasGadget && vp.gadgetHeld && vp.device.usesMouse);
  }
}

function randomSeq(n: number): Dir[] {
  const dirs: Dir[] = ['up', 'down', 'left', 'right'];
  const out: Dir[] = [];
  for (let i = 0; i < n; i++) {
    let d: Dir;
    do d = dirs[Math.floor(Math.random() * 4)];
    while (out.length && d === out[out.length - 1]);
    out.push(d);
  }
  return out;
}

/** Canvas pixel size of a text sprite's texture. */
function markerPx(sprite: THREE.Sprite): THREE.Vector2 {
  const img = (sprite.material as THREE.SpriteMaterial).map?.image as HTMLCanvasElement | undefined;
  return new THREE.Vector2(img?.width ?? 100, img?.height ?? 58);
}
