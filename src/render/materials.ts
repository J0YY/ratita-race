import * as THREE from 'three';

// Cartoon shading: a 4-step gradient ramp shared by every toon material.
let ramp: THREE.DataTexture | null = null;
export function toonRamp(): THREE.DataTexture {
  if (ramp) return ramp;
  const steps = [90, 160, 215, 255];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  ramp = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  ramp.minFilter = THREE.NearestFilter;
  ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  return ramp;
}

const cache = new Map<string, THREE.Material>();

export function toon(color: number | string, opts: { emissive?: number; emissiveIntensity?: number; map?: THREE.Texture; transparent?: boolean; opacity?: number; side?: THREE.Side } = {}): THREE.MeshToonMaterial {
  const key = `toon:${color}:${opts.emissive ?? ''}:${opts.emissiveIntensity ?? ''}:${opts.map?.uuid ?? ''}:${opts.opacity ?? ''}:${opts.side ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit as THREE.MeshToonMaterial;
  // Only pass parameters that are set: three.js warns about explicit `undefined` values.
  const params: THREE.MeshToonMaterialParameters = {
    color: new THREE.Color(color),
    gradientMap: toonRamp(),
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
  };
  if (opts.emissive !== undefined) params.emissive = new THREE.Color(opts.emissive);
  if (opts.map) params.map = opts.map;
  const m = new THREE.MeshToonMaterial(params);
  cache.set(key, m);
  return m;
}

/** A fresh (uncached) toon material, for things that animate their own color/opacity. */
export function toonUnique(color: number | string, opts: { emissive?: number; transparent?: boolean; opacity?: number } = {}): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({
    color: new THREE.Color(color),
    gradientMap: toonRamp(),
    emissive: opts.emissive !== undefined ? new THREE.Color(opts.emissive) : new THREE.Color(0),
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
  });
}

export function basic(color: number | string, opts: { transparent?: boolean; opacity?: number; depthWrite?: boolean; side?: THREE.Side; blending?: THREE.Blending } = {}): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    depthWrite: opts.depthWrite ?? true,
    side: opts.side ?? THREE.FrontSide,
    blending: opts.blending ?? THREE.NormalBlending,
  });
}

// ---------------------------------------------------------------------------------------
// Canvas textures
// ---------------------------------------------------------------------------------------

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

const texCache = new Map<string, THREE.Texture>();
const cachedTex = (key: string, make: () => THREE.Texture): THREE.Texture => {
  let t = texCache.get(key);
  if (!t) {
    t = make();
    texCache.set(key, t);
  }
  return t;
};

export const woodTexture = () =>
  cachedTex('wood', () =>
    canvasTex(256, 256, (g) => {
      g.fillStyle = '#c99a63';
      g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 40; i++) {
        g.strokeStyle = `rgba(${120 + Math.random() * 30},${80 + Math.random() * 20},40,${0.15 + Math.random() * 0.2})`;
        g.lineWidth = 1 + Math.random() * 3;
        const y = Math.random() * 256;
        g.beginPath();
        g.moveTo(0, y);
        for (let x = 0; x <= 256; x += 32) g.lineTo(x, y + Math.sin(x / 40 + i) * 4);
        g.stroke();
      }
    }),
  );

export const tileTexture = () =>
  cachedTex('tile', () =>
    canvasTex(256, 256, (g) => {
      g.fillStyle = '#e9e4da';
      g.fillRect(0, 0, 256, 256);
      g.strokeStyle = '#b9b2a6';
      g.lineWidth = 4;
      for (let row = 0; row < 8; row++) {
        const y = row * 32;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(256, y);
        g.stroke();
        const off = row % 2 ? 32 : 0;
        for (let x = off; x < 256 + 64; x += 64) {
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x, y + 32);
          g.stroke();
        }
      }
    }),
  );

export const terrazzoTexture = () =>
  cachedTex('terrazzo', () =>
    canvasTex(256, 256, (g) => {
      g.fillStyle = '#f2efe8';
      g.fillRect(0, 0, 256, 256);
      const cols = ['#e46d4f', '#3a7bd5', '#f4c542', '#6bbf8a', '#2a2a2a'];
      for (let i = 0; i < 160; i++) {
        g.fillStyle = cols[i % cols.length];
        g.globalAlpha = 0.7;
        g.beginPath();
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        g.ellipse(x, y, 1 + Math.random() * 4, 1 + Math.random() * 3, Math.random() * 3, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }),
  );

export const stripeTexture = (a: string, b: string, n = 8) =>
  cachedTex(`stripe:${a}:${b}:${n}`, () =>
    canvasTex(128, 128, (g) => {
      for (let i = 0; i < n; i++) {
        g.fillStyle = i % 2 ? a : b;
        g.fillRect((i * 128) / n, 0, 128 / n, 128);
      }
    }),
  );

/** A label printed on a can/bottle/box. */
export const labelTexture = (text: string, bg: string, fg: string, sub = '') =>
  cachedTex(`label:${text}:${bg}:${fg}:${sub}`, () =>
    canvasTex(512, 256, (g) => {
      g.fillStyle = bg;
      g.fillRect(0, 0, 512, 256);
      g.fillStyle = fg;
      g.font = 'bold 84px "Arial Rounded MT Bold", "Helvetica Neue", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 256, sub ? 110 : 128);
      if (sub) {
        g.font = '36px "Helvetica Neue", sans-serif';
        g.fillText(sub, 256, 190);
      }
    }),
  );

/** A handwritten sticky note texture. */
export function stickyNoteTexture(lines: string[], color = '#ffe873'): THREE.CanvasTexture {
  return canvasTex(512, 512, (g) => {
    g.fillStyle = color;
    g.fillRect(0, 0, 512, 512);
    const grd = g.createLinearGradient(0, 0, 0, 80);
    grd.addColorStop(0, 'rgba(0,0,0,0.10)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 512, 80);
    g.fillStyle = '#2b2b3a';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const size = lines.length > 5 ? 40 : lines.length > 3 ? 48 : 58;
    g.font = `${size}px "Marker Felt", "Chalkboard SE", "Comic Sans MS", cursive`;
    const total = lines.length * size * 1.25;
    lines.forEach((l, i) => g.fillText(l, 256, 256 - total / 2 + size * 0.62 + i * size * 1.25, 480));
  });
}

/** Sky gradient with a hazy Bay Area skyline seen through the office window. */
export function windowViewTexture(): THREE.CanvasTexture {
  return canvasTex(1024, 512, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 512);
    sky.addColorStop(0, '#8ec5ff');
    sky.addColorStop(0.55, '#f6d7b8');
    sky.addColorStop(1, '#f3b48c');
    g.fillStyle = sky;
    g.fillRect(0, 0, 1024, 512);
    // Water
    g.fillStyle = '#5c87a8';
    g.fillRect(0, 380, 1024, 132);
    // Bridge (orange suspension, far right) — the destination!
    g.strokeStyle = '#c0362c';
    g.fillStyle = '#c0362c';
    g.lineWidth = 6;
    const towerX = [700, 900];
    for (const x of towerX) g.fillRect(x - 6, 220, 12, 165);
    g.beginPath();
    g.moveTo(600, 330);
    g.quadraticCurveTo(700, 210, 800, 320);
    g.quadraticCurveTo(900, 210, 1000, 330);
    g.lineWidth = 3;
    g.stroke();
    g.fillRect(560, 340, 470, 7);
    // Skyline silhouettes
    g.fillStyle = 'rgba(70, 80, 110, 0.75)';
    let x = 0;
    while (x < 560) {
      const w = 20 + Math.random() * 40;
      const h = 60 + Math.random() * 160;
      g.fillRect(x, 385 - h, w, h);
      x += w + 4;
    }
    // A pointy pyramid tower
    g.beginPath();
    g.moveTo(250, 385);
    g.lineTo(275, 120);
    g.lineTo(300, 385);
    g.fill();
    // Fog bank rolling in
    const fog = g.createLinearGradient(0, 250, 0, 420);
    fog.addColorStop(0, 'rgba(255,255,255,0)');
    fog.addColorStop(1, 'rgba(255,255,255,0.55)');
    g.fillStyle = fog;
    g.fillRect(0, 250, 1024, 170);
  });
}

/** Text sprite (for floating labels, nameplates). */
export function textSprite(text: string, opts: { color?: string; bg?: string; size?: number; scale?: number } = {}): THREE.Sprite {
  const size = opts.size ?? 48;
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  g.font = `bold ${size}px "Helvetica Neue", sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + 32;
  c.width = w;
  c.height = size + 24;
  g.font = `bold ${size}px "Helvetica Neue", sans-serif`;
  if (opts.bg) {
    g.fillStyle = opts.bg;
    g.beginPath();
    g.roundRect(0, 0, c.width, c.height, 16);
    g.fill();
  }
  g.fillStyle = opts.color ?? '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  const scale = opts.scale ?? 0.01;
  s.scale.set(c.width * scale, c.height * scale, 1);
  s.renderOrder = 10;
  return s;
}
