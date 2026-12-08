// Input devices. Each local player is bound to one device; the device is polled once per sim tick.

export type Action =
  | 'jump'
  | 'pound'
  | 'ability'
  | 'interact'
  | 'gadget'
  | 'gadget2'
  | 'sense'
  | 'swap'
  | 'partner'
  | 'camLeft'
  | 'camRight'
  | 'menu';

export const ACTIONS: Action[] = [
  'jump',
  'pound',
  'ability',
  'interact',
  'gadget',
  'gadget2',
  'sense',
  'swap',
  'partner',
  'camLeft',
  'camRight',
  'menu',
];

export interface ButtonState {
  down: boolean;
  pressed: boolean; // went down since last poll
  released: boolean;
}

export type Dir = 'up' | 'down' | 'left' | 'right';

export interface DeviceState {
  /** Move stick: x right, y forward. */
  mx: number;
  my: number;
  /** Camera look delta (radians) since last poll. */
  lookX: number;
  lookY: number;
  b: Record<Action, ButtonState>;
  /** Discrete direction press (for hacking minigame / menus). */
  dir: Dir | null;
}

export interface InputDevice {
  readonly id: string;
  readonly name: string;
  readonly usesMouse: boolean;
  poll(): DeviceState;
  /** Human label for an action's binding, e.g. "E" or "Ⓧ". */
  label(a: Action): string;
  connected(): boolean;
}

const emptyButtons = (): Record<Action, ButtonState> =>
  Object.fromEntries(ACTIONS.map((a) => [a, { down: false, pressed: false, released: false }])) as Record<Action, ButtonState>;

// ---------------------------------------------------------------------------------------
// Keyboard hub: one global listener shared by every keyboard device.
// ---------------------------------------------------------------------------------------

class KeyboardHub {
  down = new Set<string>();
  pressCount = new Map<string, number>();
  releaseCount = new Map<string, number>();
  mouseDX = 0;
  mouseDY = 0;
  mouseButtons = new Set<number>();
  mousePress = new Map<number, number>();
  mouseRelease = new Map<number, number>();
  /** When true, keystrokes are left alone (e.g. typing in a menu input). */
  suspended = false;
  private installed = false;

  install(): void {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;
    window.addEventListener('keydown', (e) => {
      if (this.suspended || isTyping(e)) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressCount.set(e.code, (this.pressCount.get(e.code) ?? 0) + 1);
    });
    window.addEventListener('keyup', (e) => {
      if (!this.down.has(e.code)) return;
      this.down.delete(e.code);
      this.releaseCount.set(e.code, (this.releaseCount.get(e.code) ?? 0) + 1);
    });
    window.addEventListener('blur', () => {
      for (const k of this.down) this.releaseCount.set(k, (this.releaseCount.get(k) ?? 0) + 1);
      this.down.clear();
      this.mouseButtons.clear();
    });
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    window.addEventListener('mousedown', (e) => {
      if (!document.pointerLockElement) return;
      this.mouseButtons.add(e.button);
      this.mousePress.set(e.button, (this.mousePress.get(e.button) ?? 0) + 1);
    });
    window.addEventListener('mouseup', (e) => {
      if (!this.mouseButtons.has(e.button)) return;
      this.mouseButtons.delete(e.button);
      this.mouseRelease.set(e.button, (this.mouseRelease.get(e.button) ?? 0) + 1);
    });
    window.addEventListener('contextmenu', (e) => {
      if (document.pointerLockElement) e.preventDefault();
    });
  }

  consumeKey(code: string): ButtonState {
    const pressed = (this.pressCount.get(code) ?? 0) > 0;
    const released = (this.releaseCount.get(code) ?? 0) > 0;
    this.pressCount.delete(code);
    this.releaseCount.delete(code);
    return { down: this.down.has(code), pressed, released };
  }

  consumeMouse(btn: number): ButtonState {
    const pressed = (this.mousePress.get(btn) ?? 0) > 0;
    const released = (this.mouseRelease.get(btn) ?? 0) > 0;
    this.mousePress.delete(btn);
    this.mouseRelease.delete(btn);
    return { down: this.mouseButtons.has(btn), pressed, released };
  }

  /** Debug/test hook: simulate a key. */
  simulate(code: string, down: boolean): void {
    if (down) {
      if (!this.down.has(code)) this.pressCount.set(code, (this.pressCount.get(code) ?? 0) + 1);
      this.down.add(code);
    } else if (this.down.has(code)) {
      this.down.delete(code);
      this.releaseCount.set(code, (this.releaseCount.get(code) ?? 0) + 1);
    }
  }
}

const isTyping = (e: KeyboardEvent): boolean => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
};

export const keyboard = new KeyboardHub();

type Binding = { keys: string[]; mouse?: number[] };
type Layout = { move: { up: string[]; down: string[]; left: string[]; right: string[] }; actions: Record<Action, Binding> };

const SOLO_LAYOUT: Layout = {
  move: { up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'] },
  actions: {
    jump: { keys: ['Space'] },
    pound: { keys: ['KeyC', 'ControlLeft'] },
    ability: { keys: ['KeyE'] },
    interact: { keys: ['KeyF'] },
    gadget: { keys: ['KeyJ'], mouse: [0] },
    gadget2: { keys: ['KeyK'], mouse: [2] },
    sense: { keys: ['KeyV'] },
    swap: { keys: ['Tab'] },
    partner: { keys: ['KeyG'] },
    camLeft: { keys: ['KeyQ'] },
    camRight: { keys: ['KeyR'] },
    menu: { keys: ['Escape', 'KeyP'] },
  },
};

const LEFT_LAYOUT: Layout = {
  move: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] },
  actions: {
    jump: { keys: ['Space'] },
    pound: { keys: ['KeyC'] },
    ability: { keys: ['KeyE'] },
    interact: { keys: ['KeyF'] },
    gadget: { keys: ['KeyG'] },
    gadget2: { keys: ['KeyT'] },
    sense: { keys: ['KeyV'] },
    swap: { keys: [] },
    partner: { keys: [] },
    camLeft: { keys: ['KeyQ'] },
    camRight: { keys: ['KeyR'] },
    menu: { keys: ['Escape'] },
  },
};

const RIGHT_LAYOUT: Layout = {
  move: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'] },
  actions: {
    jump: { keys: ['Slash', 'ShiftRight'] },
    pound: { keys: ['Comma'] },
    ability: { keys: ['Semicolon'] },
    interact: { keys: ['Period'] },
    gadget: { keys: ['Quote'] },
    gadget2: { keys: ['KeyL'] },
    sense: { keys: ['KeyP'] },
    swap: { keys: [] },
    partner: { keys: [] },
    camLeft: { keys: ['BracketLeft'] },
    camRight: { keys: ['BracketRight'] },
    menu: { keys: ['Backspace'] },
  },
};

const GAME_KEYS = new Set<string>(
  [SOLO_LAYOUT, LEFT_LAYOUT, RIGHT_LAYOUT].flatMap((l) => [
    ...Object.values(l.move).flat(),
    ...Object.values(l.actions).flatMap((b) => b.keys),
  ]),
);

const KEY_LABEL: Record<string, string> = {
  Space: 'Space',
  ShiftRight: 'R-Shift',
  ControlLeft: 'Ctrl',
  Slash: '/',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Escape: 'Esc',
  Backspace: 'Bksp',
  Tab: 'Tab',
};
const keyLabel = (code: string): string => KEY_LABEL[code] ?? code.replace(/^Key/, '').replace(/^Arrow/, '');

/** Tracks stick direction edges so a held stick doesn't repeat. */
class DirEdge {
  private last: Dir | null = null;
  update(x: number, y: number): Dir | null {
    let cur: Dir | null = null;
    if (Math.abs(x) > 0.6 || Math.abs(y) > 0.6) {
      cur = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'up' : 'down';
    } else if (Math.abs(x) > 0.3 || Math.abs(y) > 0.3) {
      cur = this.last; // hysteresis
    }
    const fired = cur !== null && cur !== this.last ? cur : null;
    this.last = cur;
    return fired;
  }
}

export class KeyboardDevice implements InputDevice {
  /** Mouse sensitivity (radians per pixel). */
  sensitivity = 0.0026;
  invertY = false;
  constructor(
    readonly id: string,
    readonly name: string,
    private layout: Layout,
    readonly usesMouse: boolean,
  ) {
    keyboard.install();
  }

  connected(): boolean {
    return true;
  }

  poll(): DeviceState {
    const k = keyboard;
    const anyDown = (codes: string[]) => codes.some((c) => k.down.has(c));
    const mx = (anyDown(this.layout.move.right) ? 1 : 0) - (anyDown(this.layout.move.left) ? 1 : 0);
    const my = (anyDown(this.layout.move.up) ? 1 : 0) - (anyDown(this.layout.move.down) ? 1 : 0);
    const len = Math.hypot(mx, my) || 1;
    const b = emptyButtons();
    for (const a of ACTIONS) {
      const bind = this.layout.actions[a];
      for (const code of bind.keys) merge(b[a], k.consumeKey(code));
      // Mouse buttons only count while the pointer is captured (a click otherwise just captures it).
      if (this.usesMouse)
        for (const m of bind.mouse ?? []) {
          const st = k.consumeMouse(m);
          if (document.pointerLockElement) merge(b[a], st);
        }
    }
    // Movement-key presses also count as directional presses (for hacking).
    let dir: Dir | null = null;
    const dirs: [Dir, string[]][] = [
      ['up', this.layout.move.up],
      ['down', this.layout.move.down],
      ['left', this.layout.move.left],
      ['right', this.layout.move.right],
    ];
    for (const [d, codes] of dirs) {
      for (const c of codes) {
        if ((k.pressCount.get(c) ?? 0) > 0) dir = d;
        k.pressCount.delete(c);
        k.releaseCount.delete(c);
      }
    }
    let lookX = 0;
    let lookY = 0;
    if (this.usesMouse) {
      lookX = k.mouseDX * this.sensitivity;
      lookY = k.mouseDY * this.sensitivity * (this.invertY ? -1 : 1);
      k.mouseDX = 0;
      k.mouseDY = 0;
    }
    return { mx: mx / len, my: my / len, lookX, lookY, b, dir };
  }

  label(a: Action): string {
    const bind = this.layout.actions[a];
    if (this.usesMouse && bind.mouse?.length) return bind.mouse[0] === 0 ? 'LMB' : 'RMB';
    return bind.keys.length ? keyLabel(bind.keys[0]) : '—';
  }
}

const merge = (into: ButtonState, s: ButtonState) => {
  into.down ||= s.down;
  into.pressed ||= s.pressed;
  into.released ||= s.released;
};

// ---------------------------------------------------------------------------------------
// Gamepads (standard mapping)
// ---------------------------------------------------------------------------------------

const PAD_MAP: Record<Action, number[]> = {
  jump: [0],
  pound: [1],
  interact: [2],
  ability: [3],
  gadget: [7],
  gadget2: [6],
  sense: [5],
  swap: [4],
  partner: [13],
  camLeft: [14],
  camRight: [15],
  menu: [9],
};
const PAD_LABEL: Record<Action, string> = {
  jump: 'Ⓐ',
  pound: 'Ⓑ',
  interact: 'Ⓧ',
  ability: 'Ⓨ',
  gadget: 'RT',
  gadget2: 'LT',
  sense: 'RB',
  swap: 'LB',
  partner: 'D↓',
  camLeft: 'D←',
  camRight: 'D→',
  menu: 'Start',
};

export class GamepadDevice implements InputDevice {
  readonly usesMouse = false;
  private prev: boolean[] | null = null;
  private dirEdge = new DirEdge();
  lookSpeed = 3.2; // rad/s at full deflection
  constructor(
    readonly id: string,
    readonly name: string,
    public index: number,
  ) {}

  private pad(): Gamepad | null {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    return navigator.getGamepads()[this.index] ?? null;
  }

  connected(): boolean {
    return !!this.pad();
  }

  /** Forget button history: whatever is held on the next poll doesn't count as a press. */
  primeEdges(): void {
    this.prev = null;
  }

  poll(dt = 1 / 60): DeviceState {
    const p = this.pad();
    const b = emptyButtons();
    if (!p) return { mx: 0, my: 0, lookX: 0, lookY: 0, b, dir: null };
    const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
    const mx = dz(p.axes[0] ?? 0);
    const my = -dz(p.axes[1] ?? 0);
    const lx = dz(p.axes[2] ?? 0);
    const ly = dz(p.axes[3] ?? 0);
    const now = p.buttons.map((x) => x.pressed || x.value > 0.4);
    // First read: treat whatever is already held (e.g. Ⓐ from the menu) as old news.
    if (!this.prev) this.prev = now;
    const prev = this.prev;
    for (const a of ACTIONS) {
      for (const i of PAD_MAP[a]) {
        const d = !!now[i];
        const was = !!prev[i];
        b[a].down ||= d;
        b[a].pressed ||= d && !was;
        b[a].released ||= !d && was;
      }
    }
    // D-pad up/down also act as directional presses.
    let dir = this.dirEdge.update(mx, my);
    if (!dir) {
      if (now[12] && !prev[12]) dir = 'up';
      else if (now[13] && !prev[13]) dir = 'down';
      else if (now[14] && !prev[14]) dir = 'left';
      else if (now[15] && !prev[15]) dir = 'right';
    }
    this.prev = now;
    const mag = Math.min(1, Math.hypot(mx, my));
    const ang = Math.atan2(my, mx);
    return {
      mx: mag ? Math.cos(ang) * mag : 0,
      my: mag ? Math.sin(ang) * mag : 0,
      lookX: lx * this.lookSpeed * dt,
      lookY: ly * this.lookSpeed * dt,
      b,
      dir,
    };
  }

  label(a: Action): string {
    return PAD_LABEL[a];
  }
}

/** A device that never does anything (for parked/remote rats). */
export class NullDevice implements InputDevice {
  readonly id = 'null';
  readonly name = 'none';
  readonly usesMouse = false;
  poll(): DeviceState {
    return { mx: 0, my: 0, lookX: 0, lookY: 0, b: emptyButtons(), dir: null };
  }
  label(): string {
    return '—';
  }
  connected(): boolean {
    return true;
  }
}

export const makeSoloKeyboard = () => new KeyboardDevice('kbm', 'Keyboard + Mouse', SOLO_LAYOUT, true);
export const makeLeftKeyboard = () => new KeyboardDevice('kb-left', 'Keyboard (left side)', LEFT_LAYOUT, false);
export const makeRightKeyboard = () => new KeyboardDevice('kb-right', 'Keyboard (right side)', RIGHT_LAYOUT, false);

export function gamepadList(): Gamepad[] {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return [];
  let list: (Gamepad | null)[];
  try {
    list = [...navigator.getGamepads()];
  } catch {
    return []; // e.g. blocked by a permissions policy
  }
  return list
    .filter((p): p is Gamepad => !!p && p.connected !== false && p.buttons.length > 0)
    .sort((a, b) => Number(b.mapping === 'standard') - Number(a.mapping === 'standard') || a.index - b.index);
}

/** Indices of usable controllers, standard-mapped ones first. */
export function connectedGamepads(): number[] {
  return gamepadList().map((p) => p.index);
}

/** Short, friendly controller name from the browser's id string. */
export function padName(p: Gamepad): string {
  const id = p.id.toLowerCase();
  if (/xbox|xinput|045e/.test(id)) return 'Xbox controller';
  if (/dualsense|0ce6/.test(id)) return 'DualSense';
  if (/dualshock|playstation|054c/.test(id)) return 'PlayStation controller';
  if (/pro controller|057e/.test(id)) return 'Switch Pro Controller';
  if (/8bitdo|2dc8/.test(id)) return '8BitDo controller';
  const clean = p.id.replace(/\(.*?\)/g, '').replace(/[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim();
  return clean.slice(0, 32) || 'Controller';
}

type PadListener = (pads: Gamepad[], change: { pad: Gamepad; on: boolean } | null) => void;
const padListeners = new Set<PadListener>();
let padWatchOn = false;
let lastPadIds = '';

/**
 * Tell me when controllers come and go. Browsers only reveal a controller after a button
 * press while the page is focused, so we listen for the events and also poll as a fallback
 * (some browsers are unreliable about firing them).
 */
export function watchGamepads(fn: PadListener): () => void {
  padListeners.add(fn);
  if (!padWatchOn && typeof window !== 'undefined') {
    padWatchOn = true;
    const fire = (change: { pad: Gamepad; on: boolean } | null) => {
      const pads = gamepadList();
      lastPadIds = pads.map((p) => `${p.index}:${p.id}`).join('|');
      for (const l of padListeners) l(pads, change);
    };
    window.addEventListener('gamepadconnected', (e) => fire({ pad: (e as GamepadEvent).gamepad, on: true }));
    window.addEventListener('gamepaddisconnected', (e) => fire({ pad: (e as GamepadEvent).gamepad, on: false }));
    setInterval(() => {
      const pads = gamepadList();
      const ids = pads.map((p) => `${p.index}:${p.id}`).join('|');
      if (ids !== lastPadIds) fire(null);
    }, 500);
  }
  return () => padListeners.delete(fn);
}

/** Pick devices for local split-screen: gamepads first, then keyboard halves. */
export function splitScreenDevices(): [InputDevice, InputDevice] {
  const pads = connectedGamepads();
  if (pads.length >= 2) return [new GamepadDevice('pad0', 'Gamepad 1', pads[0]), new GamepadDevice('pad1', 'Gamepad 2', pads[1])];
  if (pads.length === 1) return [makeSoloKeyboard(), new GamepadDevice('pad0', 'Gamepad 1', pads[0])];
  return [makeLeftKeyboard(), makeRightKeyboard()];
}

/** Keyboard+mouse that also listens to every connected gamepad (for solo / online). */
export class ComboDevice implements InputDevice {
  readonly id = 'combo';
  readonly name = 'Keyboard/Mouse or Gamepad';
  readonly usesMouse = true;
  private kb = makeSoloKeyboard();
  private pads = new Map<number, GamepadDevice>();
  private lastPad: GamepadDevice | null = null;
  private lastPadUse = -Infinity;

  connected(): boolean {
    return true;
  }

  poll(dt = 1 / 60): DeviceState {
    const k = this.kb.poll();
    const live = new Set(connectedGamepads());
    for (const i of live) if (!this.pads.has(i)) this.pads.set(i, new GamepadDevice(`pad${i}`, `Gamepad ${i + 1}`, i));
    for (const i of [...this.pads.keys()]) if (!live.has(i)) this.pads.delete(i);
    if (!this.pads.size) return k;

    const b = emptyButtons();
    for (const a of ACTIONS) merge(b[a], k.b[a]);
    let mx = 0;
    let my = 0;
    let lookX = k.lookX;
    let lookY = k.lookY;
    let dir = k.dir;
    for (const pad of this.pads.values()) {
      const g = pad.poll(dt);
      const active = Math.hypot(g.mx, g.my) > 0 || Math.hypot(g.lookX, g.lookY) > 0 || ACTIONS.some((a) => g.b[a].down) || !!g.dir;
      if (active) {
        this.lastPadUse = performance.now();
        this.lastPad = pad;
      }
      for (const a of ACTIONS) merge(b[a], g.b[a]);
      if (Math.hypot(g.mx, g.my) > Math.hypot(mx, my)) {
        mx = g.mx;
        my = g.my;
      }
      lookX += g.lookX;
      lookY += g.lookY;
      dir ??= g.dir;
    }
    const useKeys = Math.hypot(k.mx, k.my) > 0;
    return { mx: useKeys ? k.mx : mx, my: useKeys ? k.my : my, lookX, lookY, b, dir };
  }

  primeEdges(): void {
    for (const p of this.pads.values()) p.primeEdges();
  }

  /** True if a gamepad was used in the last few seconds (to pick prompt labels). */
  padRecentlyUsed(): boolean {
    return performance.now() - this.lastPadUse < 4000;
  }

  label(a: Action): string {
    return this.padRecentlyUsed() && this.lastPad ? this.lastPad.label(a) : this.kb.label(a);
  }
}
