import { Game, type CompleteStats, type GameConfig } from '../game/game';
import { ComboDevice, gamepadList, keyboard, padName, splitScreenDevices, watchGamepads } from '../input/input';
import { PadMenuNav } from '../input/padnav';
import { makeNet } from '../net/backend';
import { getNestCode, getPlayer, NestStore, setNestCode, setPlayerName, type Player } from '../save/nestStore';
import { type Nest, type PlayMode } from '../save/nestModel';
import { unpackTape } from '../sim/echo';
import { sfx } from '../audio/sfx';
import { RAT_NAMES, otherRat, type RatId } from '../core/types';
import { fmtTime } from '../core/util';

// The app shell: menus, lobby, pause and results screens around a running Game.

const CHECKPOINTS = [
  'Microkitchen Counter',
  'Snack Locker',
  'Cold Brew Station',
  'The Stove',
  'Toaster Alley',
  'The Back Bar',
  'Ice Machine',
  'The Air Handler',
  "BREWNO's Bar",
];

interface Settings {
  volume: number;
  music: number;
  sensitivity: number;
  invertY: boolean;
}
const LS_SETTINGS = 'ratrace.settings';
function loadSettings(): Settings {
  const d: Settings = { volume: 0.6, music: 0.22, sensitivity: 1, invertY: false };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(LS_SETTINGS) ?? '{}') };
  } catch {
    return d;
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const ago = (t: number) => {
  if (!t) return 'never';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

const RAT_CARD = (id: RatId, selected: boolean) => `
  <button class="rat-card ${id} ${selected ? 'sel' : ''}" data-rat="${id}">
    <div class="rat-portrait ${id}"></div>
    <div class="rat-name">${RAT_NAMES[id]}</div>
    <div class="rat-desc">${
      id === 'sourdough'
        ? 'Embarcadero dock rat. Strong, impulsive.<br><b>Chew</b> · <b>Ground pound</b> · carries Boba<br>Gadget: <b>Sriracha</b> (heat, rocket hop)'
        : 'Escaped lab rat B-0B4. Quick, clever.<br><b>Hack</b> · <b>Double jump</b> · <b>Glide</b> · fits in vents<br>Gadget: <b>Fizz Can</b> (bubbles, spray)'
    }</div>
  </button>`;

export class App {
  private menu: HTMLDivElement;
  private stage: HTMLDivElement;
  private game: Game | null = null;
  private store = new NestStore();
  private player: Player = getPlayer();
  private nest: Nest | null = null;
  private settings = loadSettings();
  private pauseOpen = false;
  private padNav: PadMenuNav;
  private padToast: HTMLDivElement;
  private padToastTimer: ReturnType<typeof setTimeout> | null = null;
  /** Screens that show controller info set this so they redraw when one connects. */
  private rerenderOnPads: (() => void) | null = null;

  constructor(root: HTMLElement) {
    this.stage = document.createElement('div');
    this.stage.className = 'stage';
    this.menu = document.createElement('div');
    this.menu.className = 'menu';
    this.padToast = document.createElement('div');
    this.padToast.className = 'pad-toast';
    root.append(this.stage, this.menu, this.padToast);
    this.padNav = new PadMenuNav({
      root: () => (this.menu.style.display === 'none' ? null : this.menu),
      back: () => this.padBack(),
      start: () => {
        if (this.pauseOpen) this.resume();
      },
    });
    watchGamepads((_pads, change) => {
      if (change) this.showPadToast(`🎮 ${padName(change.pad)} ${change.on ? 'connected' : 'disconnected'}${change.on && change.pad.mapping !== 'standard' ? ' · unusual button layout, some buttons may be swapped' : ''}`);
      this.rerenderOnPads?.();
    });
    sfx.setVolume(this.settings.volume);
    sfx.setMusicVolume(this.settings.music);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.game && this.pauseOpen) {
        e.preventDefault();
        this.resume();
      }
    });
    window.addEventListener('pointerdown', () => {
      sfx.unlock();
      sfx.startMusic();
    });
    void this.loadNest().then(() => {
      // Dev shortcuts: ?play=solo|split|host&cp=N&rat=boba, or ?play=join&room=ABCD.
      const q = new URLSearchParams(location.search);
      const play = import.meta.env.DEV ? q.get('play') : null;
      if (play === 'host') void this.host(q.get('rat') === 'boba' ? 'boba' : 'sourdough', Math.max(0, Math.min(5, Number(q.get('cp') ?? 0) || 0)));
      else if (play === 'join') void this.join(q.get('room') ?? '');
      else if (play === 'solo' || play === 'split') {
        const cp = Math.max(0, Math.min(5, Number(q.get('cp') ?? 0) || 0));
        const rat: RatId = q.get('rat') === 'boba' ? 'boba' : 'sourdough';
        this.startGame({ mode: play, startCp: cp, myRat: rat, devices: play === 'split' ? splitScreenDevices() : [new ComboDevice()] });
      } else this.title();
    });
  }

  private async loadNest(): Promise<void> {
    this.nest = await this.store.load(getNestCode());
  }

  private show(html: string, cls = ''): void {
    this.rerenderOnPads = null;
    this.menu.className = `menu ${cls}`;
    this.menu.innerHTML = html;
    this.menu.style.display = '';
    keyboard.suspended = false;
    this.menu.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => sfx.play('ui')));
    this.padNav.menuChanged();
  }

  /** Controller Ⓑ: the screen's Back/Done button, or resume from the pause menu. */
  private padBack(): void {
    const btn = this.menu.querySelector<HTMLElement>('#back, #done');
    if (btn) btn.click();
    else if (this.pauseOpen && this.menu.querySelector('#resume')) this.resume();
  }

  private showPadToast(text: string): void {
    this.padToast.textContent = text;
    this.padToast.classList.add('on');
    if (this.padToastTimer) clearTimeout(this.padToastTimer);
    this.padToastTimer = setTimeout(() => this.padToast.classList.remove('on'), 3500);
  }

  private hideMenu(): void {
    this.menu.style.display = 'none';
    this.menu.innerHTML = '';
  }

  private on(sel: string, fn: (el: HTMLElement) => void): void {
    this.menu.querySelectorAll<HTMLElement>(sel).forEach((el) => el.addEventListener('click', () => fn(el)));
  }

  // =====================================================================================
  // Title
  // =====================================================================================

  title(): void {
    const n = this.nest!;
    const furthest = n.furthest;
    this.show(
      `
      <div class="title-wrap">
        <div class="logo">RAT<span>RACE</span></div>
        <div class="tagline">two rats · one big tech campus · zero friction</div>
        <div class="chapter-pill">Chapter 2 · The Microkitchen</div>
        <label class="name-row">Your name <input id="name" maxlength="20" value="${esc(this.player.name)}"></label>
        <div class="btns">
          <button class="big primary" id="solo">▶ Play Solo <small>swap between rats any time</small></button>
          <button class="big" id="couch">👥 Couch Co-op <small>split-screen, one keyboard or gamepads</small></button>
          <button class="big" id="online">🌉 Online Co-op <small>host or join with a 4-letter code</small></button>
          <button class="big" id="nest">🪺 Your Nest <small>shared save · catch up on your partner's runs</small></button>
          <button id="how">How to play</button>
        </div>
        <div class="foot">Nest <b>${n.code}</b> · furthest: ${esc(CHECKPOINTS[furthest] ?? '—')} · ${this.store.serverOk ? 'synced ✓' : this.store.shared ? 'offline (saved on this device)' : 'saved on this device'}</div>
      </div>`,
      'title',
    );
    const name = this.menu.querySelector<HTMLInputElement>('#name')!;
    name.addEventListener('change', () => (this.player = setPlayerName(name.value)));
    this.on('#solo', () => this.soloSetup());
    this.on('#couch', () => this.couchSetup());
    this.on('#online', () => this.onlineSetup());
    this.on('#nest', () => this.nestScreen());
    this.on('#how', () => this.howTo());
  }

  private cpOptions(selected: number): string {
    const max = this.nest!.furthest;
    return CHECKPOINTS.map((t, i) => `<option value="${i}" ${i > max ? 'disabled' : ''} ${i === selected ? 'selected' : ''}>${i + 1}. ${esc(t)}${i > max ? ' 🔒' : ''}</option>`).join('');
  }

  // =====================================================================================
  // Solo
  // =====================================================================================

  private soloSetup(rat: RatId = this.nest?.members[this.player.id]?.rat ?? 'sourdough'): void {
    const start = this.nest!.furthest;
    this.show(`
      <h2>Play Solo</h2>
      <p class="sub">You control one rat at a time. <b>Tab</b> swaps; the other rat stays put (or follows with <b>G</b>). Puzzles that need both rats at once use <b>Echo Stations</b>.</p>
      <div class="rat-row">${RAT_CARD('sourdough', rat === 'sourdough')}${RAT_CARD('boba', rat === 'boba')}</div>
      <label class="row">Start from <select id="cp">${this.cpOptions(start)}</select></label>
      <div class="btns row-btns"><button id="back">Back</button><button class="primary" id="go">Start</button></div>`);
    this.on('.rat-card', (el) => this.soloSetup(el.dataset.rat as RatId));
    this.on('#back', () => this.title());
    this.on('#go', () => {
      const cp = Number(this.menu.querySelector<HTMLSelectElement>('#cp')!.value);
      this.startGame({ mode: 'solo', startCp: cp, myRat: rat, devices: [new ComboDevice()] });
    });
  }

  // =====================================================================================
  // Couch co-op
  // =====================================================================================

  private couchSetup(p1: RatId = 'sourdough'): void {
    const list = gamepadList();
    const pads = list.length;
    const names = list.map(padName);
    const devs = pads >= 2 ? [`🎮 ${names[0]}`, `🎮 ${names[1]}`] : pads === 1 ? ['Keyboard + mouse', `🎮 ${names[0]}`] : ['Keyboard — left side', 'Keyboard — right side'];
    const keepCp = this.menu.querySelector<HTMLSelectElement>('#cp')?.value;
    this.show(`
      <h2>Couch Co-op</h2>
      <p class="sub">Split-screen on one computer. ${
        pads
          ? `${pads} controller${pads > 1 ? 's' : ''} detected${pads === 1 ? ': connect another to give both players one' : ''}.`
          : 'No controllers detected. Connect one and <b>press any button on it</b> (browsers only see a controller after that).'
      }</p>
      <div class="couch-grid">
        <div class="couch-p"><div class="pl">PLAYER 1 · ${devs[0]}</div>${RAT_CARD(p1, true)}</div>
        <button class="swap-btn" id="swap">⇄</button>
        <div class="couch-p"><div class="pl">PLAYER 2 · ${devs[1]}</div>${RAT_CARD(otherRat(p1), true)}</div>
      </div>
      ${
        pads < 2
          ? `<div class="keys-help">
        <div><b>${pads ? 'P1' : 'Left'}:</b> ${pads ? 'WASD · mouse look · Space · E · F · LMB/RMB · C' : 'WASD move · Q/R camera · Space jump · E ability · F interact · G gadget · T gadget 2 · C pound · V sense'}</div>
        ${pads ? '' : `<div><b>Right:</b> Arrows move · [ ] camera · / jump · ; ability · . interact · ' gadget · L gadget 2 · , pound · P sense</div>`}
      </div>`
          : ''
      }
      <label class="row">Start from <select id="cp">${this.cpOptions(this.nest!.furthest)}</select></label>
      <div class="btns row-btns"><button id="back">Back</button><button class="primary" id="go">Start</button></div>`);
    if (keepCp) this.menu.querySelector<HTMLSelectElement>('#cp')!.value = keepCp;
    this.rerenderOnPads = () => this.couchSetup(p1);
    this.on('#swap', () => this.couchSetup(otherRat(p1)));
    this.on('#back', () => this.title());
    this.on('#go', () => {
      const cp = Number(this.menu.querySelector<HTMLSelectElement>('#cp')!.value);
      this.startGame({ mode: 'split', startCp: cp, myRat: p1, devices: splitScreenDevices() });
    });
  }

  // =====================================================================================
  // Online
  // =====================================================================================

  private onlineSetup(rat: RatId = 'sourdough', err = ''): void {
    this.show(`
      <h2>Online Co-op</h2>
      <p class="sub">One of you hosts; the other joins with the code. Each of you controls your own rat in real time. If someone drops, their rat follows the other player until they're back.</p>
      ${err ? `<div class="err">${esc(err)}</div>` : ''}
      <div class="online-grid">
        <div class="panel">
          <h3>Host</h3>
          <div class="rat-row small">${RAT_CARD('sourdough', rat === 'sourdough')}${RAT_CARD('boba', rat === 'boba')}</div>
          <label class="row">Start from <select id="cp">${this.cpOptions(this.nest!.furthest)}</select></label>
          <p class="hint">Progress saves to your Nest (<b>${this.nest!.code}</b>) for both of you.</p>
          <button class="primary" id="host">Host game</button>
        </div>
        <div class="panel">
          <h3>Join</h3>
          <input id="code" class="code-in" maxlength="4" placeholder="CODE" autocomplete="off">
          <p class="hint">You'll play whichever rat the host didn't pick, and share the host's Nest.</p>
          <button class="primary" id="join">Join game</button>
        </div>
      </div>
      <div class="btns row-btns"><button id="back">Back</button></div>`);
    this.on('.rat-card', (el) => this.onlineSetup(el.dataset.rat as RatId));
    this.on('#back', () => this.title());
    this.on('#host', () => void this.host(rat, Number(this.menu.querySelector<HTMLSelectElement>('#cp')!.value)));
    this.on('#join', () => void this.join(this.menu.querySelector<HTMLInputElement>('#code')!.value));
    const code = this.menu.querySelector<HTMLInputElement>('#code')!;
    code.addEventListener('input', () => (code.value = code.value.toUpperCase()));
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.join(code.value);
    });
  }

  private async host(rat: RatId, cp: number): Promise<void> {
    const net = makeNet();
    try {
      this.show('<h2>Connecting…</h2>');
      await net.connect();
      const room = await net.create();
      this.startGame({ mode: 'online', startCp: cp, myRat: rat, devices: [new ComboDevice()], net });
      this.game?.hud.bigText(`<div class="cp">ROOM CODE<b>${room}</b><small>Share it with your partner. Start exploring — they can join any time.</small></div>`, 6);
    } catch (e) {
      net.close();
      this.onlineSetup(rat, (e as Error).message);
    }
  }

  private async join(codeRaw: string): Promise<void> {
    const code = codeRaw.trim().toUpperCase();
    if (code.length !== 4) return this.onlineSetup('sourdough', 'Codes are 4 characters.');
    const net = makeNet();
    try {
      this.show(`<h2>Joining ${esc(code)}…</h2>`);
      await net.connect();
      await net.join(code);
      const setup = await new Promise<{ hostRat: RatId; cp: number; nest: string; name: string }>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('The host did not respond.')), 6000);
        net.onRelay = (d) => {
          if (d?.k === 'setup') {
            clearTimeout(t);
            resolve(d);
          }
        };
        net.send({ k: 'hello', name: this.player.name, pid: this.player.id });
      });
      // Share the host's Nest
      this.nest = await this.store.load(setNestCode(setup.nest));
      this.startGame({ mode: 'online', startCp: setup.cp, myRat: otherRat(setup.hostRat), devices: [new ComboDevice()], net, peerName: setup.name });
    } catch (e) {
      net.close();
      this.onlineSetup('sourdough', (e as Error).message);
    }
  }

  // =====================================================================================
  // Nest
  // =====================================================================================

  private async nestScreen(msg = ''): Promise<void> {
    await this.loadNest();
    const n = this.nest!;
    const members = Object.values(n.members).sort((a, b) => b.seen - a.seen);
    const rows = CHECKPOINTS.map((title, i) => {
      const clear = n.cleared[String(i)];
      const seg = n.segments[String(i)];
      const reached = i === 0 || !!clear;
      const status = i === 0 ? 'start' : clear ? `reached by <b>${esc(clear.by)}</b> · ${clear.mode} · ${ago(clear.at)}` : '<span class="dim">not yet</span>';
      const segInfo = seg ? `<div class="seg">🎞 ${esc(seg.by)}'s run to the next checkpoint · ${ago(seg.at)}</div>` : '';
      return `<div class="cp-row ${reached ? '' : 'locked'}">
        <div class="cp-i">${i + 1}</div>
        <div class="cp-t"><b>${esc(title)}</b><div class="cp-s">${status}</div>${segInfo}</div>
        <div class="cp-b">
          ${reached ? `<button data-play="${i}">Play from here</button>` : ''}
          ${seg ? `<button class="primary" data-catch="${i}">Catch up</button>` : ''}
        </div>
      </div>`;
    }).join('');
    this.show(`
      <h2>Your Nest 🪺</h2>
      <p class="sub">A Nest is a save you share with your partner. Either of you can play ahead solo. Your runs are recorded, so the other can <b>catch up</b> later by playing alongside the recording, or just jump to where you are.</p>
      ${msg ? `<div class="ok">${esc(msg)}</div>` : ''}
      <div class="nest-top">
        <div class="nest-code"><small>NEST CODE</small><b>${n.code}</b><button id="copy">Copy</button></div>
        <div class="nest-join"><input id="ncode" maxlength="8" placeholder="Partner's code"><button id="use">Use their Nest</button></div>
      </div>
      <div class="nest-cols">
        <div>
          <h3>Rats in this Nest</h3>
          ${members.length ? members.map((m) => `<div class="member"><span class="dot ${m.rat}"></span><b>${esc(m.name)}</b>${m.id === this.player.id ? ' (you)' : ''}<div class="dim">reached ${esc(CHECKPOINTS[m.last] ?? '—')} · ${m.badges.length}/3 badges · ${ago(m.seen)}</div></div>`).join('') : '<div class="dim">Nobody has played yet.</div>'}
          <h3>Wait for me</h3>
          <select id="wait">
            <option value="0" ${n.settings.waitForMe === 0 ? 'selected' : ''}>Off — anyone can play ahead</option>
            <option value="1" ${n.settings.waitForMe === 1 ? 'selected' : ''}>Don't get more than 1 checkpoint ahead of me</option>
            <option value="2" ${n.settings.waitForMe === 2 ? 'selected' : ''}>Don't get more than 2 checkpoints ahead</option>
          </select>
          <p class="dim">Applies to solo play. Online co-op is never capped.</p>
          <p class="dim">${
            !this.store.shared
              ? 'Sharing isn\'t set up on this copy of the game, so this Nest lives on this device only.'
              : this.store.serverOk
                ? 'Server: connected ✓'
                : 'Server: offline. Progress is saved on this device and syncs when the server is back.'
          }</p>
        </div>
        <div><h3>Checkpoints</h3>${rows}</div>
      </div>
      <div class="btns row-btns"><button id="back">Back</button></div>`);
    this.on('#back', () => this.title());
    this.on('#copy', () => void navigator.clipboard?.writeText(n.code));
    this.on('#use', () => {
      try {
        const c = setNestCode(this.menu.querySelector<HTMLInputElement>('#ncode')!.value);
        void this.nestScreen(`Now using Nest ${c}.`);
      } catch (e) {
        void this.nestScreen((e as Error).message);
      }
    });
    this.menu.querySelector<HTMLSelectElement>('#wait')!.addEventListener('change', async (e) => {
      n.settings.waitForMe = Number((e.target as HTMLSelectElement).value);
      this.nest = await this.store.save(n);
    });
    this.on('[data-play]', (el) => this.soloSetupFrom(Number(el.dataset.play)));
    this.on('[data-catch]', (el) => this.catchupSetup(Number(el.dataset.catch)));
  }

  private soloSetupFrom(cp: number): void {
    this.startGame({ mode: 'solo', startCp: cp, myRat: this.nest?.members[this.player.id]?.rat ?? 'sourdough', devices: [new ComboDevice()] });
  }

  private catchupSetup(cp: number, rat: RatId = 'boba'): void {
    const seg = this.nest!.segments[String(cp)];
    if (!seg) return;
    this.show(`
      <h2>Catch up: ${esc(CHECKPOINTS[cp])}</h2>
      <p class="sub"><b>${esc(seg.by)}</b> played this stretch ${seg.mode === 'solo' ? 'solo, swapping rats' : `in ${seg.mode} mode`}. Pick your rat. The other rat replays their actual run next to you. If you're not where the recording needs you yet, their rat waits (⟳ buffering).</p>
      <div class="rat-row">${RAT_CARD('sourdough', rat === 'sourdough')}${RAT_CARD('boba', rat === 'boba')}</div>
      <div class="btns row-btns"><button id="back">Back</button><button class="primary" id="go">Start catch-up</button></div>`);
    this.on('.rat-card', (el) => this.catchupSetup(cp, el.dataset.rat as RatId));
    this.on('#back', () => void this.nestScreen());
    this.on('#go', () => {
      const packed = seg.tapes[otherRat(rat)];
      this.startGame({
        mode: 'catchup',
        startCp: cp,
        myRat: rat,
        devices: [new ComboDevice()],
        catchupTape: packed ? unpackTape(packed) : undefined,
        catchupBy: seg.by,
      });
    });
  }

  // =====================================================================================
  // How to play
  // =====================================================================================

  private howTo(): void {
    this.show(`
      <h2>How to play</h2>
      <div class="how-grid">
        <div class="panel">
          <h3>Everyone</h3>
          <table>
            <tr><td>Move / look</td><td>WASD · mouse <span class="dim">(stick / right stick)</span></td></tr>
            <tr><td>Jump</td><td>Space <span class="dim">(Ⓐ)</span></td></tr>
            <tr><td>Ability</td><td>E <span class="dim">(Ⓨ)</span> chew / hack / boost</td></tr>
            <tr><td>Interact</td><td>F <span class="dim">(Ⓧ)</span> levers, buttons, pick up partner, echo station</td></tr>
            <tr><td>Crates &amp; plugs</td><td>F to grab, move to push or pull, F / jump to let go. <b>Heavy</b> ones need both rats heaving the same way.</td></tr>
            <tr><td>Fans &amp; vents</td><td>Updrafts lift you (Boba: hold jump to float higher) · side fans shove · ride ceiling-fan blades · step into mail tubes</td></tr>
            <tr><td>Gadget</td><td>LMB / RMB <span class="dim">(RT / LT)</span></td></tr>
            <tr><td>Sense view</td><td>V <span class="dim">(RB)</span> sniff trails / see signals</td></tr>
            <tr><td>Ground pound</td><td>C <span class="dim">(Ⓑ)</span> Sourdough only</td></tr>
            <tr><td>Menu</td><td>Esc <span class="dim">(Start)</span></td></tr>
            <tr><td>Menus on a controller</td><td><span class="dim">D-pad / stick to move · Ⓐ select · Ⓑ back</span></td></tr>
          </table>
        </div>
        <div class="panel">
          <h3>Solo</h3>
          <table>
            <tr><td>Swap rats</td><td>Tab <span class="dim">(LB)</span></td></tr>
            <tr><td>Partner follow / stay</td><td>tap G <span class="dim">(D-pad ↓)</span></td></tr>
            <tr><td>Call partner over</td><td>hold G</td></tr>
            <tr><td>Echo Station</td><td>F to record one rat for 20s, then play the other alongside the replay</td></tr>
          </table>
          <h3>Sourdough 🌶️</h3>
          <p>Strong single jump · <b>C</b> ground pound · <b>E</b> chew cardboard / boost Boba off your head · <b>F</b> pick up & throw Boba.<br>Sriracha: hold <b>LMB</b> to melt butter, wax, valves, and to <b>heat Boba's bubbles</b> so they rise. <b>RMB</b> in mid-air: rocket hop.</p>
          <h3>Boba 🫧</h3>
          <p>Double jump · hold Space to <b>glide</b> · fits through vents · <b>E</b> hack panels (type the arrows). Some hacks hand her a machine to <b>steer</b> while Sourdough rides it.<br>Fizz Can: hold and release <b>LMB</b> to blow a <b>bubble</b> you can stand on. <b>RMB</b> sprays to put out flames.</p>
        </div>
      </div>
      <div class="btns row-btns"><button id="back">Back</button></div>`);
    this.on('#back', () => this.title());
  }

  // =====================================================================================
  // Running a game
  // =====================================================================================

  private startGame(opts: Omit<GameConfig, 'nest' | 'nestStore' | 'player'>): void {
    this.game?.destroy();
    this.hideMenu();
    sfx.unlock();
    sfx.startMusic();
    const cfg: GameConfig = { ...opts, nest: this.nest!, nestStore: this.store, player: this.player };
    this.applyDeviceSettings(cfg);
    const g = new Game(this.stage, cfg);
    g.onPauseRequest = () => this.pause();
    g.onComplete = (s) => this.complete(s, cfg.mode);
    this.game = g;
    this.pauseOpen = false;
    g.start();
    g.saveNest();
  }

  private applyDeviceSettings(cfg: GameConfig): void {
    for (const d of cfg.devices) {
      // ComboDevice wraps a keyboard device; plain keyboard devices carry the fields themselves.
      const kb = ((d as unknown as { kb?: object }).kb ?? d) as { sensitivity?: number; invertY?: boolean };
      if ('sensitivity' in kb) {
        kb.sensitivity = 0.0026 * this.settings.sensitivity;
        kb.invertY = this.settings.invertY;
      }
    }
  }

  private pause(): void {
    if (!this.game || this.pauseOpen) return;
    this.pauseOpen = true;
    this.game.setPaused(true);
    const mode = this.game.cfg.mode;
    const swapLabel = mode === 'split' ? 'Switch rats (P1 ⇄ P2)' : mode === 'online' ? 'Ask partner to switch rats' : '';
    this.show(
      `
      <div class="pause">
        <h2>Paused</h2>
        ${mode === 'online' ? '<p class="sub">Online games keep running while this menu is open.</p>' : ''}
        <div class="btns">
          <button class="primary" id="resume">Resume</button>
          <button id="restart">Restart from checkpoint</button>
          ${swapLabel ? `<button id="swap">${swapLabel}</button>` : ''}
          <button id="settings">Settings</button>
          <button id="quit">Quit to title</button>
        </div>
      </div>`,
      'overlay',
    );
    this.on('#resume', () => this.resume());
    this.on('#restart', () => {
      this.game?.restartCheckpoint();
      this.resume();
    });
    this.on('#swap', () => {
      if (mode === 'split') this.game?.splitSwap();
      else this.game?.requestNetSwap();
      this.resume();
    });
    this.on('#settings', () => this.settingsScreen(true));
    this.on('#quit', () => this.quit());
  }

  private resume(): void {
    if (!this.game) return;
    this.pauseOpen = false;
    this.hideMenu();
    this.game.setPaused(false);
    if (this.game.cfg.mode !== 'split') {
      const canvas = this.stage.querySelector('canvas');
      // Refused when resuming from a controller (not a mouse/keyboard gesture): that's fine.
      try {
        const req = canvas?.requestPointerLock?.() as unknown as Promise<void> | undefined;
        req?.catch?.(() => {});
      } catch {
        /* no pointer lock here */
      }
    }
  }

  private quit(): void {
    this.game?.saveNest();
    this.game?.destroy();
    this.game = null;
    this.pauseOpen = false;
    void this.loadNest().then(() => this.title());
  }

  private settingsScreen(fromPause: boolean): void {
    const s = this.settings;
    this.show(
      `
      <div class="pause">
        <h2>Settings</h2>
        <label class="row">Volume <input type="range" id="vol" min="0" max="1" step="0.05" value="${s.volume}"></label>
        <label class="row">Music <input type="range" id="mus" min="0" max="0.6" step="0.02" value="${s.music}"></label>
        <label class="row">Mouse sensitivity <input type="range" id="sens" min="0.3" max="2.5" step="0.1" value="${s.sensitivity}"></label>
        <label class="row check"><input type="checkbox" id="inv" ${s.invertY ? 'checked' : ''}> Invert mouse Y</label>
        <div class="btns row-btns"><button class="primary" id="done">Done</button></div>
      </div>`,
      'overlay',
    );
    const save = () => {
      s.volume = Number(this.menu.querySelector<HTMLInputElement>('#vol')!.value);
      s.music = Number(this.menu.querySelector<HTMLInputElement>('#mus')!.value);
      s.sensitivity = Number(this.menu.querySelector<HTMLInputElement>('#sens')!.value);
      s.invertY = this.menu.querySelector<HTMLInputElement>('#inv')!.checked;
      localStorage.setItem(LS_SETTINGS, JSON.stringify(s));
      sfx.setVolume(s.volume);
      sfx.setMusicVolume(s.music);
      if (this.game) this.applyDeviceSettings(this.game.cfg);
    };
    this.menu.querySelectorAll('input').forEach((i) => i.addEventListener('input', save));
    this.on('#done', () => {
      save();
      if (fromPause) {
        this.pauseOpen = false;
        this.pause();
      } else this.title();
    });
  }

  private complete(s: CompleteStats, mode: PlayMode): void {
    this.pauseOpen = true;
    setTimeout(() => {
      this.show(
        `
        <div class="complete">
          <div class="confetti-bg"></div>
          <div class="ch-small">Chapter 2</div>
          <h1>The Microkitchen: Cleared!</h1>
          <div class="stats">
            <div><small>TIME</small><b>${fmtTime(s.timeMs)}</b></div>
            <div><small>SOURDOUGH KO'D</small><b>${s.deaths.sourdough}</b></div>
            <div><small>BOBA KO'D</small><b>${s.deaths.boba}</b></div>
            <div><small>RAT BADGES</small><b>${s.badges}/${s.totalBadges}</b></div>
          </div>
          <p class="story">BREWNO is down to a sad drip. OPTIMA's launch-day manifest is still on the server, and Boba's old lab cohort is on it.</p>
          <div class="next">Next: <b>Chapter 3: The Cloud</b> (server room). Coming soon.</div>
          <div class="btns row-btns"><button id="again">Play again</button><button class="primary" id="title">Back to title</button></div>
          <p class="dim">${mode === 'solo' ? 'Your run is saved to your Nest. Your partner can catch up on it.' : 'Saved to your Nest.'}</p>
        </div>`,
        'overlay',
      );
      this.on('#again', () => {
        const g = this.game!;
        const cfg = g.cfg;
        this.startGame({ mode: cfg.mode === 'split' ? 'split' : 'solo', startCp: 0, myRat: cfg.myRat, devices: cfg.devices });
      });
      this.on('#title', () => this.quit());
    }, 400);
  }
}
