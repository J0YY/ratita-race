import { Collider, PhysicsWorld, depenetrate, moveBody, v3, type Body, type V3 } from '../core/physics';
import { RatFlag, type RatId, type RatIntent, type RatSnap } from '../core/types';
import { approach, clamp, lerpAngle, round2, round3, wrapAngle } from '../core/util';

export interface RatStats {
  speed: number;
  accelGround: number;
  accelAir: number;
  jumpVel: number;
  airJumps: number;
  airJumpVel: number;
  canGlide: boolean;
  canPound: boolean;
  /** How strongly updrafts lift this rat (lighter rats fly higher). */
  lift: number;
  hx: number;
  h: number;
}

export const RAT_STATS: Record<RatId, RatStats> = {
  // Heavier: higher single jump, ground pound, can't fit in vents.
  sourdough: { speed: 6.2, accelGround: 55, accelAir: 24, jumpVel: 10.4, airJumps: 0, airJumpVel: 0, canGlide: false, canPound: true, lift: 0.8, hx: 0.36, h: 0.78 },
  // Lighter: double jump + glide, squeezes through 0.6-high gaps.
  boba: { speed: 6.8, accelGround: 60, accelAir: 30, jumpVel: 9.2, airJumps: 1, airJumpVel: 8.6, canGlide: true, canPound: false, lift: 1, hx: 0.28, h: 0.52 },
};

export const GRAVITY = 27;
const MAX_FALL = 22;
const GLIDE_FALL = 1.7;
const COYOTE = 0.11;
const JUMP_BUFFER = 0.13;
const POUND_VEL = -24;
export const KILL_Y = -14;

export type ControlKind = 'local' | 'remote' | 'parked' | 'echo';

export class Rat {
  readonly stats: RatStats;
  readonly body: Body;
  vel: V3 = v3();
  yaw = 0;
  aimYaw = 0;
  aimPitch = 0;
  grounded = false;
  ground: Collider | null = null;
  readonly collider: Collider;

  // movement state
  private coyote = 0;
  private jumpBuffer = 0;
  private jumpCut = false;
  airJumpsLeft = 0;
  gliding = false;
  pounding = false;
  /** Seconds of knock-out remaining (respawn when it hits 0). */
  knocked = 0;
  /** Seconds of invulnerability after respawn. */
  invuln = 0;
  /** Set for one tick when a ground pound lands. */
  poundLanded = false;
  /** Set for one tick when a jump starts (for sfx). */
  jumpedThisTick = false;
  landedThisTick = false;

  // gadget & ability state (owned by the rat's controller)
  hasGadget = false;
  firing = false;
  spraying = false;
  charge = 0; // fizz shake 0..1
  chewing: string | null = null;
  chewProgress = 0;
  hacking: string | null = null;
  /** Remaining sriracha air-boosts this airtime. */
  airBoosts = 1;
  sense = false;

  /** Air from fans and vents this tick (target velocity, m/s). Set by the game before step(). */
  wind: V3 = v3();
  /** Sideways speed the air is adding; it fades once out of the wind. */
  airPush: V3 = v3();
  /** Riding a pneumatic tube: entity id and distance travelled. */
  tube: { id: string; s: number } | null = null;
  /** Holding a crate: entity id, which face (-1/+1 along its track), sideways offset, current push dir. */
  grab: { id: string; side: number; lat: number; dir: number } | null = null;

  /** Rat that is carrying this one (Sourdough carries Boba). */
  carriedBy: RatId | null = null;

  /** How this rat is currently driven. */
  control: ControlKind = 'local';
  /** For remote/echo rats: last flags from snapshot. */
  remoteFlags = 0;

  deaths = 0;
  /** Where to respawn. */
  spawn: V3 = v3();

  constructor(readonly id: RatId) {
    this.stats = RAT_STATS[id];
    this.body = { pos: v3(), hx: this.stats.hx, hz: this.stats.hx, h: this.stats.h };
    this.collider = new Collider(`rat:${id}`, v3(), v3(), 'rat');
    this.collider.oneWay = true; // partners can stand on your head, but you don't block each other
    this.collider.owner = this;
    this.syncCollider(false);
  }

  get pos(): V3 {
    return this.body.pos;
  }

  get kinematic(): boolean {
    return this.control === 'remote' || this.control === 'echo';
  }

  /** Head-top position (where a partner rides). */
  headTop(): V3 {
    return v3(this.pos.x, this.pos.y + this.body.h, this.pos.z);
  }

  center(): V3 {
    return v3(this.pos.x, this.pos.y + this.body.h / 2, this.pos.z);
  }

  forward(): V3 {
    return v3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  aimDir(): V3 {
    const cp = Math.cos(this.aimPitch);
    return v3(Math.sin(this.aimYaw) * cp, -Math.sin(this.aimPitch), Math.cos(this.aimYaw) * cp);
  }

  syncCollider(countDelta = true): void {
    const p = this.body.pos;
    const c = v3(p.x, p.y + this.body.h / 2, p.z);
    if (countDelta) {
      this.collider.moveCenterTo(c);
      // keep size exact (moveCenterTo preserves size)
    } else {
      this.collider.min = v3(p.x - this.body.hx, p.y, p.z - this.body.hz);
      this.collider.max = v3(p.x + this.body.hx, p.y + this.body.h, p.z + this.body.hz);
    }
  }

  teleport(p: V3, yaw?: number): void {
    this.body.pos = { ...p };
    this.vel = v3();
    if (yaw !== undefined) this.yaw = yaw;
    this.grounded = false;
    this.ground = null;
    this.pounding = false;
    this.gliding = false;
    this.carriedBy = null;
    this.airPush = v3();
    this.tube = null;
    this.grab = null;
    this.syncCollider(false);
  }

  /** Physics-driven step for local/parked rats. */
  step(dt: number, intent: RatIntent, world: PhysicsWorld, carrier: Rat | null): void {
    this.jumpedThisTick = false;
    this.landedThisTick = false;
    this.poundLanded = false;
    this.aimYaw = intent.aimYaw;
    this.aimPitch = intent.aimPitch;
    if (this.invuln > 0) this.invuln -= dt;

    if (this.knocked > 0) {
      // Lie still (but keep falling so we don't hover).
      this.vel.x = approach(this.vel.x, 0, 30 * dt);
      this.vel.z = approach(this.vel.z, 0, 30 * dt);
      this.vel.y = Math.max(this.vel.y - GRAVITY * dt, -MAX_FALL);
      const r = moveBody(world, this.body, this.vel.x * dt, this.vel.y * dt, this.vel.z * dt, { ignore: this.ignoreFilter });
      if (r.grounded) this.vel.y = 0;
      this.syncCollider();
      return;
    }

    // Riding on Sourdough's head
    if (this.carriedBy && carrier) {
      const top = carrier.headTop();
      this.body.pos = v3(top.x, top.y + 0.02, top.z);
      this.vel = { ...carrier.vel };
      this.yaw = carrier.yaw;
      this.grounded = true;
      this.gliding = false;
      if (intent.jump) {
        // Hop off with a little extra (teamwork bonus)
        this.carriedBy = null;
        this.vel.y = this.stats.jumpVel * 1.15;
        this.grounded = false;
        this.jumpedThisTick = true;
        this.airJumpsLeft = this.stats.airJumps;
      }
      this.syncCollider();
      return;
    }
    this.carriedBy = null;

    // Carry by moving ground
    if (this.grounded && this.ground) {
      const d = this.ground.carryAt ? this.ground.carryAt(this.pos) : this.ground.delta;
      if (d.x || d.y || d.z) moveBody(world, this.body, d.x, d.y, d.z, { ignore: this.ignoreFilter });
    }

    const s = this.stats;
    const busy = !!this.hacking || !!this.chewing;
    const mx = busy ? 0 : intent.moveX;
    const mz = busy ? 0 : intent.moveZ;
    const mag = Math.min(1, Math.hypot(mx, mz));
    const slow = this.firing || this.spraying || this.charge > 0 ? 0.55 : 1;
    const targetVX = mx * s.speed * slow;
    const targetVZ = mz * s.speed * slow;
    const accel = (this.grounded ? s.accelGround : s.accelAir) * dt;
    this.vel.x = approach(this.vel.x, targetVX, accel);
    this.vel.z = approach(this.vel.z, targetVZ, accel);
    if (mag > 0.1) {
      const targetYaw = Math.atan2(mx, mz);
      this.yaw = lerpAngle(this.yaw, targetYaw, Math.min(1, dt * 14));
    } else if (this.firing || this.spraying || this.charge > 0) {
      this.yaw = lerpAngle(this.yaw, this.aimYaw, Math.min(1, dt * 14));
    }
    this.yaw = wrapAngle(this.yaw);

    // Jumping
    if (this.grounded) {
      this.coyote = COYOTE;
      this.airJumpsLeft = s.airJumps;
      this.airBoosts = 1;
    } else this.coyote -= dt;
    if (intent.jump) this.jumpBuffer = JUMP_BUFFER;
    else this.jumpBuffer -= dt;

    if (!busy && this.jumpBuffer > 0) {
      if (this.coyote > 0) {
        this.vel.y = s.jumpVel;
        this.coyote = 0;
        this.jumpBuffer = 0;
        this.jumpCut = false;
        this.grounded = false;
        this.jumpedThisTick = true;
      } else if (intent.jump && this.airJumpsLeft > 0 && !this.pounding) {
        this.vel.y = s.airJumpVel;
        this.airJumpsLeft--;
        this.jumpBuffer = 0;
        this.jumpCut = false;
        this.jumpedThisTick = true;
      }
    }
    const updraft = this.wind.y > 0 ? this.wind.y * s.lift * (s.canGlide && intent.jumpHeld ? 1.25 : 1) : 0;
    // Variable jump height
    if (!intent.jumpHeld && this.vel.y > 2 && !this.jumpCut && !this.grounded && !updraft) {
      this.vel.y *= 0.55;
      this.jumpCut = true;
    }

    // Ground pound
    if (s.canPound && intent.pound && !this.grounded && !this.pounding) {
      this.pounding = true;
      this.vel.x = 0;
      this.vel.z = 0;
      this.vel.y = 4; // tiny hang before slam
    }

    // Glide
    this.gliding = s.canGlide && !this.grounded && intent.jumpHeld && this.vel.y < 0 && !this.jumpedThisTick;

    // Gravity
    if (this.pounding) {
      this.vel.y = this.vel.y > 0 ? this.vel.y - GRAVITY * 3 * dt : POUND_VEL;
      this.vel.x = 0;
      this.vel.z = 0;
    } else {
      this.vel.y -= GRAVITY * dt;
      // Updrafts: accelerate up towards the air's speed (beats gravity, so you float up and hover at the top).
      if (updraft && this.vel.y < updraft) this.vel.y = Math.min(updraft, this.vel.y + (GRAVITY + 34) * dt);
      const cap = this.gliding ? GLIDE_FALL : MAX_FALL;
      if (this.vel.y < -cap) this.vel.y = this.gliding ? approach(this.vel.y, -cap, 60 * dt) : -cap;
    }

    // Sideways air: its own velocity on top of walking, so a headwind really holds you back.
    const pushAcc = (this.wind.x || this.wind.z ? 26 : this.grounded ? 40 : 10) * dt;
    this.airPush.x = approach(this.airPush.x, this.wind.x, pushAcc);
    this.airPush.z = approach(this.airPush.z, this.wind.z, pushAcc);
    if (this.pounding) this.airPush.x = this.airPush.z = 0;

    const wasGrounded = this.grounded;
    const r = moveBody(world, this.body, (this.vel.x + this.airPush.x) * dt, this.vel.y * dt, (this.vel.z + this.airPush.z) * dt, {
      ignore: this.ignoreFilter,
      stepHeight: 0.34,
      wasGrounded,
    });
    if (r.hitX) this.vel.x = this.airPush.x = 0;
    if (r.hitZ) this.vel.z = this.airPush.z = 0;
    if (r.hitCeiling && this.vel.y > 0) this.vel.y = 0;
    this.grounded = r.grounded;
    this.ground = r.ground;
    if (this.grounded) {
      if (!wasGrounded) this.landedThisTick = true;
      if (this.pounding) {
        this.poundLanded = true;
        this.pounding = false;
      }
      if (this.vel.y < 0) this.vel.y = 0;
    }
    depenetrate(world, this.body, this.ignoreFilter);
    this.syncCollider();
  }

  /** Don't collide with your own collider, or with your carrier. */
  ignoreFilter = (c: Collider): boolean => c !== this.collider && !(this.carriedBy && c.id === `rat:${this.carriedBy}`);

  flags(): number {
    let f = 0;
    if (this.kinematic) return this.remoteFlags;
    if (this.grounded) f |= RatFlag.Grounded;
    if (this.gliding) f |= RatFlag.Gliding;
    if (this.firing) f |= RatFlag.Firing;
    if (this.spraying) f |= RatFlag.Spraying;
    if (this.chewing) f |= RatFlag.Chewing;
    if (this.knocked > 0) f |= RatFlag.Knocked;
    if (this.carriedBy) f |= RatFlag.Carried;
    if (this.pounding) f |= RatFlag.Pounding;
    if (this.hacking) f |= RatFlag.Hacking;
    if (this.charge > 0) f |= RatFlag.Charging;
    if (Math.hypot(this.vel.x, this.vel.z) > 0.5) f |= RatFlag.Running;
    if (this.hasGadget) f |= RatFlag.HasGadget;
    if (this.tube) f |= RatFlag.InTube;
    if (this.grab) f |= RatFlag.Grabbing;
    return f;
  }

  snapshot(t: number): RatSnap {
    return {
      t: Math.round(t),
      p: [round3(this.pos.x), round3(this.pos.y), round3(this.pos.z)],
      v: [round2(this.vel.x), round2(this.vel.y), round2(this.vel.z)],
      yaw: round3(this.yaw),
      aim: [round3(this.aimYaw), round3(this.aimPitch)],
      f: this.flags(),
    };
  }

  /** Apply a (possibly interpolated) snapshot to a kinematic rat. */
  applySnap(s: RatSnap): void {
    this.body.pos = v3(s.p[0], s.p[1], s.p[2]);
    this.vel = v3(s.v[0], s.v[1], s.v[2]);
    this.yaw = s.yaw;
    this.aimYaw = s.aim[0];
    this.aimPitch = s.aim[1];
    this.remoteFlags = s.f;
    const has = (b: number) => (s.f & b) !== 0;
    this.grounded = has(RatFlag.Grounded);
    this.gliding = has(RatFlag.Gliding);
    this.firing = has(RatFlag.Firing);
    this.spraying = has(RatFlag.Spraying);
    this.knocked = has(RatFlag.Knocked) ? 1 : 0;
    this.pounding = has(RatFlag.Pounding);
    this.hasGadget = has(RatFlag.HasGadget);
    this.charge = has(RatFlag.Charging) ? 0.5 : 0;
    this.chewing = has(RatFlag.Chewing) ? 'remote' : null;
    this.hacking = has(RatFlag.Hacking) ? 'remote' : null;
    this.syncCollider();
  }

  /** Is `other` standing on this rat's head? (positional, works for remote rats too) */
  hasOnHead(other: Rat): boolean {
    const top = this.pos.y + this.body.h;
    return (
      Math.abs(other.pos.x - this.pos.x) < this.body.hx + other.body.hx - 0.05 &&
      Math.abs(other.pos.z - this.pos.z) < this.body.hz + other.body.hz - 0.05 &&
      Math.abs(other.pos.y - top) < 0.2
    );
  }

  speedXZ(): number {
    return Math.hypot(this.vel.x, this.vel.z);
  }
}

/** Interpolate between two snapshots (positions linear, angles shortest-path). */
export function lerpSnap(a: RatSnap, b: RatSnap, t: number): RatSnap {
  const u = clamp(t, 0, 1);
  const L = (x: number, y: number) => x + (y - x) * u;
  return {
    t: L(a.t, b.t),
    p: [L(a.p[0], b.p[0]), L(a.p[1], b.p[1]), L(a.p[2], b.p[2])],
    v: [L(a.v[0], b.v[0]), L(a.v[1], b.v[1]), L(a.v[2], b.v[2])],
    yaw: lerpAngle(a.yaw, b.yaw, u),
    aim: [lerpAngle(a.aim[0], b.aim[0], u), L(a.aim[1], b.aim[1])],
    f: u < 0.5 ? a.f : b.f,
  };
}
