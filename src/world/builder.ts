import * as THREE from 'three';
import { Collider, PhysicsWorld, v3 } from '../core/physics';

export type Tuple3 = [number, number, number];

/** Box geometry whose UVs repeat by world size, so textures don't stretch. */
export function worldBox(w: number, h: number, d: number, texScale = 4): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // Face order: +x, -x, +y, -y, +z, -z (4 verts each)
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * (dims[f][0] / texScale), uv.getY(idx) * (dims[f][1] / texScale));
    }
  }
  uv.needsUpdate = true;
  return g;
}

export interface SolidOpts {
  visible?: boolean;
  tag?: string;
  oneWay?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  texScale?: number;
  /** Visual-only inset/outset (e.g. to round the look); collider keeps exact size. */
  pad?: number;
}

/** Builds static level geometry: meshes + colliders in one call. */
export class Builder {
  constructor(
    readonly root: THREE.Group,
    readonly physics: PhysicsWorld,
  ) {}

  solid(id: string, min: Tuple3, max: Tuple3, mat: THREE.Material | null, opts: SolidOpts = {}): { mesh: THREE.Mesh | null; collider: Collider } {
    const c = new Collider(id, v3(...min), v3(...max), 'static');
    c.tag = opts.tag;
    c.oneWay = !!opts.oneWay;
    this.physics.add(c);
    let mesh: THREE.Mesh | null = null;
    if (mat && opts.visible !== false) {
      mesh = this.boxMesh(min, max, mat, opts);
      this.root.add(mesh);
    }
    return { mesh, collider: c };
  }

  boxMesh(min: Tuple3, max: Tuple3, mat: THREE.Material, opts: SolidOpts = {}): THREE.Mesh {
    const pad = opts.pad ?? 0;
    const w = max[0] - min[0] + pad * 2;
    const h = max[1] - min[1] + pad * 2;
    const d = max[2] - min[2] + pad * 2;
    const mesh = new THREE.Mesh(worldBox(w, h, d, opts.texScale ?? 4), mat);
    mesh.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    return mesh;
  }

  /** Purely visual mesh. */
  decor(geo: THREE.BufferGeometry, mat: THREE.Material, pos: Tuple3, rot: Tuple3 = [0, 0, 0], scale: Tuple3 = [1, 1, 1]): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.scale.set(...scale);
    m.castShadow = true;
    m.receiveShadow = true;
    this.root.add(m);
    return m;
  }

  /** Invisible blocker (keeps rats out of places that only look open). */
  wall(id: string, min: Tuple3, max: Tuple3): Collider {
    return this.solid(id, min, max, null, { visible: false }).collider;
  }

  /** A cylinder that collides as its bounding box (fine for mugs, cans, jars). */
  cylinder(id: string, center: Tuple3, radius: number, height: number, mat: THREE.Material, collide = true, segments = 28): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, segments), mat);
    m.position.set(center[0], center[1] + height / 2, center[2]);
    m.castShadow = true;
    m.receiveShadow = true;
    this.root.add(m);
    if (collide) {
      const r = radius * 0.86; // a bit inside so corners don't feel like invisible walls
      this.physics.add(new Collider(id, v3(center[0] - r, center[1], center[2] - r), v3(center[0] + r, center[1] + height, center[2] + r)));
    }
    return m;
  }
}
