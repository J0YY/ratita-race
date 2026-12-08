import type { RatId } from '../core/types';
import type { Speaker } from '../world/entity';
import type { Dir } from '../input/input';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', parent?: HTMLElement, html = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const SPEAKER: Record<Speaker, { name: string; cls: string }> = {
  sourdough: { name: 'Sourdough', cls: 'sp-sourdough' },
  boba: { name: 'Boba', cls: 'sp-boba' },
  optima: { name: 'OPTIMA ◉', cls: 'sp-optima' },
  brewno: { name: 'BREWNO', cls: 'sp-brewno' },
  sign: { name: '', cls: 'sp-sign' },
};

const ARROW: Record<Dir, string> = { up: '↑', down: '↓', left: '←', right: '→' };

export interface VpRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Per-viewport HUD (one per local player). */
export class ViewportHud {
  readonly root: HTMLDivElement;
  private chip: HTMLDivElement;
  private partner: HTMLDivElement;
  private prompt: HTMLDivElement;
  private promptKey: HTMLSpanElement;
  private promptText: HTMLSpanElement;
  private ring: SVGCircleElement;
  private hack: HTMLDivElement;
  private hackArrows: HTMLDivElement;
  private cross: HTMLDivElement;
  private status: HTMLDivElement;
  private senseTint: HTMLDivElement;
  private lastChip = '';
  private lastPartner = '';
  private lastPrompt = '';
  private lastStatus = '';

  constructor(parent: HTMLElement) {
    this.root = el('div', 'vp', parent);
    this.senseTint = el('div', 'sense-tint', this.root);
    this.chip = el('div', 'chip', this.root);
    this.partner = el('div', 'partner', this.root);
    this.status = el('div', 'vp-status', this.root);
    this.status.style.display = 'none';
    this.cross = el('div', 'crosshair', this.root);
    this.prompt = el('div', 'prompt', this.root);
    const ringWrap = el('span', 'ring-wrap', this.prompt);
    ringWrap.innerHTML = `<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" class="ring-bg"/><circle cx="18" cy="18" r="15" class="ring-fg"/></svg>`;
    this.ring = ringWrap.querySelector('.ring-fg')!;
    this.promptKey = el('span', 'key', ringWrap);
    this.promptText = el('span', 'ptext', this.prompt);
    this.prompt.style.display = 'none';
    this.hack = el('div', 'hack', this.root);
    el('div', 'hack-title', this.hack, 'HACKING… <small>enter the sequence</small>');
    this.hackArrows = el('div', 'hack-arrows', this.hack);
    el('div', 'hack-hint', this.hack, 'movement keys / stick · interact to cancel');
  }

  layout(r: VpRect): void {
    Object.assign(this.root.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  }

  setChip(rat: RatId, gadget: string, controlLabel: string): void {
    const html = `<span class="dot ${rat}"></span><b>${rat === 'sourdough' ? 'Sourdough' : 'Boba'}</b><span class="gadget">${esc(gadget)}</span><span class="ctl">${esc(controlLabel)}</span>`;
    if (html !== this.lastChip) {
      this.chip.innerHTML = html;
      this.lastChip = html;
    }
  }

  setPartner(text: string): void {
    if (text !== this.lastPartner) {
      this.partner.innerHTML = text;
      this.partner.style.display = text ? '' : 'none';
      this.lastPartner = text;
    }
  }

  setStatus(text: string): void {
    if (text !== this.lastStatus) {
      this.status.innerHTML = text;
      this.status.style.display = text ? '' : 'none';
      this.lastStatus = text;
    }
  }

  setPrompt(key: string | null, text = '', progress = 0): void {
    const sig = key ? `${key}|${text}` : '';
    if (sig !== this.lastPrompt) {
      this.prompt.style.display = key ? '' : 'none';
      if (key) {
        this.promptKey.textContent = key;
        this.promptText.textContent = text;
      }
      this.lastPrompt = sig;
    }
    const c = 2 * Math.PI * 15;
    this.ring.style.strokeDasharray = `${c}`;
    this.ring.style.strokeDashoffset = `${c * (1 - progress)}`;
  }

  setHack(seq: Dir[] | null, idx = 0, shake = false): void {
    this.hack.style.display = seq ? '' : 'none';
    if (!seq) return;
    this.hackArrows.innerHTML = seq.map((d, i) => `<span class="${i < idx ? 'ok' : i === idx ? 'cur' : ''}">${ARROW[d]}</span>`).join('');
    this.hack.classList.toggle('shake', shake);
  }

  setCrosshair(on: boolean): void {
    this.cross.style.display = on ? '' : 'none';
  }

  setSense(kind: 'scent' | 'signal' | null): void {
    this.senseTint.className = `sense-tint ${kind ?? ''}`;
  }

  destroy(): void {
    this.root.remove();
  }
}

/** Shared HUD (dialogue, toasts, objective, boss bar, big center text). */
export class Hud {
  readonly root: HTMLDivElement;
  private toasts: HTMLDivElement;
  private dialogue: HTMLDivElement;
  private objective: HTMLDivElement;
  private boss: HTMLDivElement;
  private bossFill: HTMLDivElement;
  private bossName: HTMLDivElement;
  private center: HTMLDivElement;
  private net: HTMLDivElement;
  private clickToPlay: HTMLDivElement;
  private divider: HTMLDivElement;
  private dialogQueue: { sp: Speaker; text: string; dur: number }[] = [];
  private dialogTimer = 0;
  private centerTimer = 0;
  readonly vps: ViewportHud[] = [];
  private lastObjective = '';

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud', parent);
    this.divider = el('div', 'split-divider', this.root);
    this.objective = el('div', 'objective', this.root);
    this.boss = el('div', 'bossbar', this.root);
    this.bossName = el('div', 'boss-name', this.boss);
    const track = el('div', 'boss-track', this.boss);
    this.bossFill = el('div', 'boss-fill', track);
    this.toasts = el('div', 'toasts', this.root);
    this.dialogue = el('div', 'dialogue', this.root);
    this.center = el('div', 'center-text', this.root);
    this.net = el('div', 'netinfo', this.root);
    this.clickToPlay = el('div', 'click-to-play', this.root, '<div>🐀 Click to play</div><small>Esc for menu</small>');
    this.boss.style.display = 'none';
    this.dialogue.style.display = 'none';
    this.clickToPlay.style.display = 'none';
  }

  addViewport(): ViewportHud {
    const v = new ViewportHud(this.root);
    this.vps.push(v);
    return v;
  }

  setSplit(on: boolean): void {
    this.divider.style.display = on ? '' : 'none';
    this.root.classList.toggle('is-split', on);
  }

  toast(text: string, seconds = 3): void {
    const t = el('div', 'toast', this.toasts, esc(text));
    while (this.toasts.children.length > 4) this.toasts.firstChild?.remove();
    setTimeout(() => t.classList.add('out'), seconds * 1000);
    setTimeout(() => t.remove(), seconds * 1000 + 400);
  }

  say(sp: Speaker, text: string, dur = 3): void {
    // Drop duplicates already queued (both machines can trigger the same line)
    if (this.dialogQueue.some((d) => d.text === text)) return;
    this.dialogQueue.push({ sp, text, dur });
    if (this.dialogQueue.length === 1) this.showDialog();
  }

  private showDialog(): void {
    const d = this.dialogQueue[0];
    if (!d) {
      this.dialogue.style.display = 'none';
      return;
    }
    const s = SPEAKER[d.sp];
    this.dialogue.className = `dialogue ${s.cls}`;
    this.dialogue.innerHTML = `${s.name ? `<div class="sp">${s.name}</div>` : ''}<div class="line">${esc(d.text)}</div>`;
    this.dialogue.style.display = '';
    this.dialogTimer = d.dur;
  }

  setObjective(chapter: string, text: string): void {
    const html = `<div class="ch">${esc(chapter)}</div><div>${esc(text)}</div>`;
    if (html === this.lastObjective) return;
    this.lastObjective = html;
    this.objective.innerHTML = html;
    this.objective.classList.remove('flash');
    void this.objective.offsetWidth;
    this.objective.classList.add('flash');
  }

  setBoss(visible: boolean, name = '', frac = 1): void {
    this.boss.style.display = visible ? '' : 'none';
    this.root.classList.toggle('boss-on', visible);
    if (!visible) return;
    this.bossName.textContent = name;
    this.bossFill.style.width = `${Math.max(0, frac) * 100}%`;
  }

  bigText(html: string, seconds = 1.6): void {
    this.center.innerHTML = html;
    this.center.classList.remove('show');
    void this.center.offsetWidth;
    this.center.classList.add('show');
    this.centerTimer = seconds;
  }

  setNet(html: string): void {
    this.net.innerHTML = html;
    this.net.style.display = html ? '' : 'none';
  }

  setClickToPlay(on: boolean): void {
    this.clickToPlay.style.display = on ? '' : 'none';
  }

  update(dt: number): void {
    if (this.dialogQueue.length) {
      this.dialogTimer -= dt;
      if (this.dialogTimer <= 0) {
        this.dialogQueue.shift();
        this.showDialog();
      }
    }
    if (this.centerTimer > 0) {
      this.centerTimer -= dt;
      if (this.centerTimer <= 0) this.center.classList.remove('show');
    }
  }

  destroy(): void {
    this.root.remove();
  }
}
