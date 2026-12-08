// Controller support for the HTML menus: D-pad / left stick moves a highlight between
// buttons and fields, Ⓐ activates, Ⓑ goes back, Start/Ⓑ resume from the pause menu, and
// left/right change a focused dropdown. Runs on its own animation-frame loop so it also
// works while the game is paused (the game stops reading devices then).

import { gamepadList } from './input';

const A = 0;
const B = 1;
const START = 9;
const UP = 12;
const DOWN = 13;
const LEFT = 14;
const RIGHT = 15;

type Dir = 'up' | 'down' | 'left' | 'right';

export interface PadNavHooks {
  /** The menu container, or null when no menu is showing (gameplay). */
  root(): HTMLElement | null;
  /** Ⓑ: go back / close. */
  back(): void;
  /** Start: e.g. resume from the pause menu. */
  start(): void;
}

const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), input:not([disabled]):not([type=hidden]), [data-pad]';

export class PadMenuNav {
  private prev = new Map<number, boolean[]>();
  private held: { dir: Dir; next: number } | null = null;
  private shownAt = 0;
  private lastRoot: HTMLElement | null = null;
  /** A controller has been used on the menus; keep a visible highlight. */
  active = false;
  private lastPadInput = -Infinity;

  constructor(private hooks: PadNavHooks) {
    const loop = () => {
      this.tick();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    // Mouse use hides the controller highlight again.
    window.addEventListener('mousemove', () => this.deactivate(), { passive: true });
  }

  /** Call whenever the menu content is replaced, so a stray held press can't click the new screen. */
  menuChanged(): void {
    this.shownAt = performance.now();
    // Opened from a controller (e.g. Start in game): highlight straight away.
    if (this.shownAt - this.lastPadInput < 1500) this.active = true;
    if (this.active) requestAnimationFrame(() => this.ensureFocus());
  }

  private deactivate(): void {
    if (!this.active) return;
    this.active = false;
    document.querySelectorAll('.pad-focus').forEach((el) => el.classList.remove('pad-focus'));
  }

  private tick(): void {
    const pads = gamepadList();
    const root = this.hooks.root();
    if (root !== this.lastRoot) {
      this.lastRoot = root;
      this.menuChanged();
    }
    let pressed: number[] = [];
    let stick: Dir | null = null;
    for (const p of pads) {
      const now = p.buttons.map((x) => x.pressed || x.value > 0.5);
      const prev = this.prev.get(p.index) ?? now; // first sight: nothing counts as a new press
      for (let i = 0; i < now.length; i++) if (now[i] && !prev[i]) pressed.push(i);
      this.prev.set(p.index, now);
      const x = p.axes[0] ?? 0;
      const y = p.axes[1] ?? 0;
      if (Math.hypot(x, y) > 0.6) stick ??= Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up';
      if (now[UP]) stick ??= 'up';
      if (now[DOWN]) stick ??= 'down';
      if (now[LEFT]) stick ??= 'left';
      if (now[RIGHT]) stick ??= 'right';
      if (now.some(Boolean) || Math.hypot(x, y) > 0.6) this.lastPadInput = performance.now();
    }
    if (!root) {
      this.held = null;
      return;
    }
    // Ignore presses for a moment after a screen appears (the press that opened it).
    if (performance.now() - this.shownAt < 180) pressed = [];

    // Directional repeat: first move at once, then every 140 ms after a 380 ms hold.
    const t = performance.now();
    let move: Dir | null = null;
    if (stick) {
      if (!this.held || this.held.dir !== stick) {
        move = stick;
        this.held = { dir: stick, next: t + 380 };
      } else if (t >= this.held.next) {
        move = stick;
        this.held.next = t + 140;
      }
    } else this.held = null;

    // Back and Start don't depend on the highlight.
    if (pressed.includes(B)) this.hooks.back();
    if (pressed.includes(START)) this.hooks.start();
    if (pressed.includes(B) || pressed.includes(START)) return;

    if (!this.active) {
      // The first touch just shows where the highlight is.
      if (move || pressed.includes(A)) {
        this.active = true;
        this.ensureFocus();
      }
      return;
    }

    const cur = this.ensureFocus();
    if (move && cur) {
      const sideways = move === 'left' || move === 'right';
      const sign = move === 'right' ? 1 : -1;
      if (sideways && cur instanceof HTMLSelectElement) this.cycleSelect(cur, sign);
      else if (sideways && cur instanceof HTMLInputElement && cur.type === 'range') this.nudgeRange(cur, sign);
      else this.moveFocus(cur, move);
    }
    if (pressed.includes(A) && cur) this.activate(cur);
  }

  private focusables(): HTMLElement[] {
    const root = this.hooks.root();
    if (!root) return [];
    return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }

  private ensureFocus(): HTMLElement | null {
    const list = this.focusables();
    if (!list.length) return null;
    let cur = document.activeElement as HTMLElement | null;
    if (!cur || !list.includes(cur)) {
      cur = list.find((el) => el.classList.contains('primary')) ?? list.find((el) => el.tagName === 'BUTTON') ?? list[0];
      this.focus(cur);
    } else if (!cur.classList.contains('pad-focus')) this.focus(cur);
    return cur;
  }

  private focus(el: HTMLElement): void {
    document.querySelectorAll('.pad-focus').forEach((e) => e.classList.remove('pad-focus'));
    el.classList.add('pad-focus');
    el.focus({ preventScroll: false });
    el.scrollIntoView({ block: 'nearest' });
  }

  /** Spatial navigation: the nearest element in that direction, favouring straight lines. */
  private moveFocus(cur: HTMLElement, dir: Dir): void {
    const from = cur.getBoundingClientRect();
    const cx = from.left + from.width / 2;
    const cy = from.top + from.height / 2;
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const el of this.focusables()) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const dx = x - cx;
      const dy = y - cy;
      const along = dir === 'up' ? -dy : dir === 'down' ? dy : dir === 'left' ? -dx : dx;
      const across = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
      if (along <= 4) continue;
      const score = along + across * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) this.focus(best);
  }

  private cycleSelect(sel: HTMLSelectElement, step: number): void {
    const opts = [...sel.options];
    let i = sel.selectedIndex;
    for (let n = 0; n < opts.length; n++) {
      i = (i + step + opts.length) % opts.length;
      if (!opts[i].disabled) break;
    }
    if (i === sel.selectedIndex) return;
    sel.selectedIndex = i;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  private nudgeRange(el: HTMLInputElement, sign: number): void {
    const before = el.value;
    if (sign > 0) el.stepUp();
    else el.stepDown();
    if (el.value === before) return;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  private activate(el: HTMLElement): void {
    if (el instanceof HTMLSelectElement) this.cycleSelect(el, 1);
    else if (el instanceof HTMLInputElement && el.type === 'range') this.nudgeRange(el, 1);
    else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) el.click();
    else if (el instanceof HTMLInputElement) el.focus();
    else el.click();
  }
}
