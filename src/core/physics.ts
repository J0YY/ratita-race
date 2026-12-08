// Tiny axis-aligned-box physics: deterministic, cheap, and easy to sync.
// Rats are boxes whose `pos` is the centre of their feet. The level is made of boxes.
// No dependency on three.js so it can be unit tested in node.

export interface V3 {
  x: number;
  y: number;
  z: number;
}
export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });

export type ColliderKind = 'static' | 'platform' | 'rat' | 'bubble';

const EPS = 1e-4;

export class Collider {
  min: V3;
  max: V3;
  enabled = true;
  solid = true;
  /** One-way platforms only block things landing on top of them. */
  oneWay = false;
  /** Displacement applied this tick (moving platforms carry their riders by this much). */
  delta: V3 = v3();
  /** For spinning platforms: how far a rider standing at `p` is carried this tick (overrides `delta`). */
  carryAt?: (p: V3) => V3;
  /** Surface tag: e.g. 'butter', 'ice', 'hot'. */
  tag?: string;
  /** Entity that owns this collider, if any. */
  owner?: unknown;

  constructor(
    public id: string,
    min: V3,
    max: V3,
    public kind: ColliderKind = 'static',
  ) {
    this.min = { ...min };
    this.max = { ...max };
  }

  static fromCenter(id: string, c: V3, half: V3, kind: ColliderKind = 'static'): Collider {
    return new Collider(
      id,
      v3(c.x - half.x, c.y - half.y, c.z - half.z),
      v3(c.x + half.x, c.y + half.y, c.z + half.z),
      kind,
    );
  }

  get center(): V3 {
    return v3((this.min.x + this.max.x) / 2, (this.min.y + this.max.y) / 2, (this.min.z + this.max.z) / 2);
  }
  get size(): V3 {
    return v3(this.max.x - this.min.x, this.max.y - this.min.y, this.max.z - this.min.z);
  }

  /** Move the collider and remember the displacement (for carrying riders). */
  translate(dx: number, dy: number, dz: number): void {
    this.min.x += dx;
    this.max.x += dx;
    this.min.y += dy;
    this.max.y += dy;
    this.min.z += dz;
    this.max.z += dz;
    this.delta.x += dx;
    this.delta.y += dy;
    this.delta.z += dz;
  }

  /** Teleport to a new center without counting it as carry motion. */
  placeCenter(c: V3): void {
    const s = this.size;
    this.min = v3(c.x - s.x / 2, c.y - s.y / 2, c.z - s.z / 2);
    this.max = v3(c.x + s.x / 2, c.y + s.y / 2, c.z + s.z / 2);
  }

  /** Move to a center, counting the movement as carry motion. */
  moveCenterTo(c: V3): void {
    const cur = this.center;
    this.translate(c.x - cur.x, c.y - cur.y, c.z - cur.z);
  }

  containsPoint(p: V3): boolean {
    return (
      p.x >= this.min.x && p.x <= this.max.x && p.y >= this.min.y && p.y <= this.max.y && p.z >= this.min.z && p.z <= this.max.z
    );
  }
}

export interface Box {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export const boxOverlaps = (b: Box, c: Collider): boolean =>
  b.minX < c.max.x && b.maxX > c.min.x && b.minY < c.max.y && b.maxY > c.min.y && b.minZ < c.max.z && b.maxZ > c.min.z;

export interface RayHit {
  dist: number;
  collider: Collider;
  normal: V3;
}

export type ColliderFilter = (c: Collider) => boolean;

export class PhysicsWorld {
  colliders: Collider[] = [];

  add<T extends Collider>(c: T): T {
    this.colliders.push(c);
    return c;
  }

  remove(c: Collider): void {
    const i = this.colliders.indexOf(c);
    if (i >= 0) this.colliders.splice(i, 1);
  }

  get(id: string): Collider | undefined {
    return this.colliders.find((c) => c.id === id);
  }

  /** Reset per-tick displacements. Call before moving platforms each tick. */
  beginTick(): void {
    for (const c of this.colliders) {
      c.delta.x = 0;
      c.delta.y = 0;
      c.delta.z = 0;
    }
  }

  query(b: Box, filter?: ColliderFilter): Collider[] {
    const out: Collider[] = [];
    for (const c of this.colliders) {
      if (!c.enabled || !c.solid) continue;
      if (filter && !filter(c)) continue;
      if (boxOverlaps(b, c)) out.push(c);
    }
    return out;
  }

  /** True if nothing solid (non-one-way) overlaps the box. */
  isFree(b: Box, filter?: ColliderFilter): boolean {
    return this.query(b, (c) => !c.oneWay && (!filter || filter(c))).length === 0;
  }

  /** Ray vs every enabled solid collider (slab test). */
  raycast(o: V3, d: V3, maxDist: number, filter?: ColliderFilter): RayHit | null {
    let best: RayHit | null = null;
    for (const c of this.colliders) {
      if (!c.enabled || !c.solid) continue;
      if (filter && !filter(c)) continue;
      const hit = rayBox(o, d, c, maxDist);
      if (hit && (!best || hit.dist < best.dist)) best = { ...hit, collider: c };
    }
    return best;
  }
}

export function rayBox(o: V3, d: V3, c: Collider, maxDist: number): { dist: number; normal: V3 } | null {
  let tmin = 0;
  let tmax = maxDist;
  let normal = v3();
  const axes: (keyof V3)[] = ['x', 'y', 'z'];
  for (const a of axes) {
    if (Math.abs(d[a]) < 1e-9) {
      if (o[a] < c.min[a] || o[a] > c.max[a]) return null;
      continue;
    }
    const inv = 1 / d[a];
    let t1 = (c.min[a] - o[a]) * inv;
    let t2 = (c.max[a] - o[a]) * inv;
    let sign = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      normal = v3();
      normal[a] = sign;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  return { dist: tmin, normal };
}

// ---------------------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------------------

export interface Body {
  /** Centre of the feet. */
  pos: V3;
  /** Half-width on x and z, full height on y. */
  hx: number;
  hz: number;
  h: number;
}

export const bodyBox = (b: Body, pos: V3 = b.pos): Box => ({
  minX: pos.x - b.hx,
  minY: pos.y,
  minZ: pos.z - b.hz,
  maxX: pos.x + b.hx,
  maxY: pos.y + b.h,
  maxZ: pos.z + b.hz,
});

export interface MoveOptions {
  /** Colliders to ignore (e.g. the body's own collider). */
  ignore?: ColliderFilter;
  /** Max ledge height the body auto-climbs while walking. */
  stepHeight?: number;
  /** Whether the body was grounded last tick (enables step-up and snap-down). */
  wasGrounded?: boolean;
}

export interface MoveResult {
  grounded: boolean;
  ground: Collider | null;
  hitX: Collider | null;
  hitZ: Collider | null;
  hitCeiling: Collider | null;
  /** All colliders touched this move. */
  touched: Collider[];
}

/**
 * Move a body by (dx, dy, dz), resolving collisions one axis at a time.
 * Large moves are split into sub-steps so thin platforms can't be tunnelled through.
 */
export function moveBody(world: PhysicsWorld, body: Body, dx: number, dy: number, dz: number, opts: MoveOptions = {}): MoveResult {
  const res: MoveResult = { grounded: false, ground: null, hitX: null, hitZ: null, hitCeiling: null, touched: [] };
  const maxStep = Math.max(0.05, Math.min(body.hx, body.hz, body.h / 2) * 0.9);
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / maxStep));
  const sx = dx / steps;
  const sy = dy / steps;
  const sz = dz / steps;
  let grounded = !!opts.wasGrounded;
  for (let i = 0; i < steps; i++) {
    // Vertical first so walking on a platform resolves against the right floor.
    const y = sweepAxis(world, body, 'y', sy, opts);
    if (y) {
      res.touched.push(y);
      if (sy < 0) {
        res.grounded = true;
        res.ground = y;
        grounded = true;
      } else res.hitCeiling = y;
    } else if (sy < 0) grounded = false;
    for (const axis of ['x', 'z'] as const) {
      const amt = axis === 'x' ? sx : sz;
      if (amt === 0) continue;
      const before = { ...body.pos };
      const hit = sweepAxis(world, body, axis, amt, opts);
      if (!hit) continue;
      // Try to step up onto low ledges.
      if (opts.stepHeight && grounded && tryStepUp(world, body, before, axis, amt, opts)) continue;
      res.touched.push(hit);
      if (axis === 'x') res.hitX = hit;
      else res.hitZ = hit;
    }
  }
  // Snap down small steps so we don't "launch" off stairs.
  if (!res.grounded && opts.wasGrounded && dy <= 0 && opts.stepHeight) {
    const probe = groundBelow(world, body, opts.stepHeight + 0.02, opts.ignore);
    if (probe) {
      body.pos.y = probe.max.y + EPS;
      res.grounded = true;
      res.ground = probe;
    }
  }
  return res;
}

function tryStepUp(world: PhysicsWorld, body: Body, before: V3, axis: 'x' | 'z', amt: number, opts: MoveOptions): boolean {
  const step = opts.stepHeight!;
  const raised = { ...before, y: before.y + step };
  if (!world.isFree(bodyBox(body, raised), opts.ignore)) return false;
  const moved = { ...raised };
  moved[axis] += amt;
  if (!world.isFree(bodyBox(body, moved), opts.ignore)) return false;
  // Settle down onto the ledge.
  body.pos = moved;
  const g = groundBelow(world, body, step + 0.02, opts.ignore);
  if (g) body.pos.y = g.max.y + EPS;
  return true;
}

/** Find the collider directly under the body within `dist`. */
export function groundBelow(world: PhysicsWorld, body: Body, dist: number, ignore?: ColliderFilter): Collider | null {
  const b = bodyBox(body);
  const probe: Box = { ...b, minY: b.minY - dist, maxY: b.minY + 0.01 };
  let best: Collider | null = null;
  for (const c of world.colliders) {
    if (!c.enabled || !c.solid) continue;
    if (ignore && !ignore(c)) continue;
    if (!boxOverlaps(probe, c)) continue;
    if (c.max.y > b.minY + 0.02) continue; // must be below our feet
    if (!best || c.max.y > best.max.y) best = c;
  }
  return best;
}

function sweepAxis(world: PhysicsWorld, body: Body, axis: 'x' | 'y' | 'z', amount: number, opts: MoveOptions): Collider | null {
  if (amount === 0) return null;
  const prevBottom = body.pos.y;
  body.pos[axis] += amount;
  let hit: Collider | null = null;
  for (const c of world.colliders) {
    if (!c.enabled || !c.solid) continue;
    if (opts.ignore && !opts.ignore(c)) continue;
    if (!boxOverlaps(bodyBox(body), c)) continue;
    if (c.oneWay) {
      // Only land on top, and only if we were above it before this move.
      if (!(axis === 'y' && amount < 0 && prevBottom >= c.max.y - 0.06)) continue;
    }
    if (axis === 'y') {
      body.pos.y = amount > 0 ? c.min.y - body.h - EPS : c.max.y + EPS;
    } else {
      const half = axis === 'x' ? body.hx : body.hz;
      body.pos[axis] = amount > 0 ? c.min[axis] - half - EPS : c.max[axis] + half + EPS;
    }
    hit = c;
  }
  return hit;
}

/**
 * Push a body out of anything solid it overlaps (e.g. a platform moved into it).
 * Returns false if it couldn't be freed (i.e. it's being crushed).
 */
export function depenetrate(world: PhysicsWorld, body: Body, ignore?: ColliderFilter): boolean {
  for (let iter = 0; iter < 4; iter++) {
    const b = bodyBox(body);
    const hits = world.query(b, (c) => !c.oneWay && (!ignore || ignore(c)));
    if (hits.length === 0) return true;
    const c = hits[0];
    const pushes: [keyof V3, number][] = [
      ['x', c.max.x - b.minX + EPS],
      ['x', -(b.maxX - c.min.x + EPS)],
      ['y', c.max.y - b.minY + EPS],
      ['y', -(b.maxY - c.min.y + EPS)],
      ['z', c.max.z - b.minZ + EPS],
      ['z', -(b.maxZ - c.min.z + EPS)],
    ];
    pushes.sort((a, b2) => Math.abs(a[1]) - Math.abs(b2[1]));
    // Prefer pushing up when roughly tied (feels better than being shoved sideways).
    const [axis, amt] = pushes[0];
    body.pos[axis] += amt;
  }
  return world.query(bodyBox(body), (c) => !c.oneWay && (!ignore || ignore(c))).length === 0;
}
