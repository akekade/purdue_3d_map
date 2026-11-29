import * as THREE from 'three';
import { Data, groundAt, url } from './data';
/** Walking network from pipeline/walkgraph.py. Coordinates: decimetres from meta x0 / y0 (x east, y north). */
interface Walk { n: number[]; e: number[][]; p: number[]; d: Record<string, number[]> }
export interface Leg { pts: THREE.Vector3[]; len: number; min: number }
export const WALK_SPEED = 1.35; // m/s, an unhurried walk
export class Router {
  private g?: Promise<{ w: Walk; adj: number[][] }>;
  constructor(private d: Data) {}
  private load() {
    return this.g ??= fetch(url('walk.json')).then(r => { if (!r.ok) throw new Error('walk.json: HTTP ' + r.status); return r.json() as Promise<Walk>; }).then(w => {
      const adj: number[][] = Array.from({ length: w.n.length / 2 }, () => []); w.e.forEach((e, k) => { adj[e[0]].push(k); if (e[1] !== e[0]) adj[e[1]].push(k); }); return { w, adj };
    });
  }
  async routable(i: number) { return !!(await this.load()).w.d[i]; }
  /** Shortest walk between any door of building a and any door of building b. */
  async route(a: number, b: number): Promise<Leg | null> {
    const { w, adj } = await this.load(), src = w.d[a], dst = new Set(w.d[b] ?? []); if (!src || !dst.size) return null;
    if (a === b) return { pts: [], len: 0, min: 0 };
    const N = w.n.length / 2, dist = new Float64Array(N).fill(Infinity), via = new Int32Array(N).fill(-1), h = new Heap();
    for (const s of src) { dist[s] = 0; h.push(s, 0); }
    let end = -1;
    while (h.size) {
      const [u, du] = h.pop(); if (du > dist[u]) continue; if (dst.has(u)) { end = u; break; }
      for (const k of adj[u]) { const e = w.e[k], v = e[0] === u ? e[1] : e[0], nd = du + e[2]; if (nd < dist[v]) { dist[v] = nd; via[v] = k; h.push(v, nd); } }
    }
    if (end < 0) return null;
    // walk back, emitting each edge's polyline in travel order
    const m = this.d.meta, P = (x: number, y: number) => [x / 10 + m.x0, y / 10 + m.y0], flat: number[][] = []; let u = end, len = 0;
    flat.push(P(w.n[u * 2], w.n[u * 2 + 1]));
    while (via[u] >= 0) {
      const e = w.e[via[u]], fwd = e[1] === u, v = fwd ? e[0] : e[1], mid: number[][] = []; len += e[3] / 10;
      for (let j = 0; j < e[5]; j++) mid.push(P(w.p[(e[4] + j) * 2], w.p[(e[4] + j) * 2 + 1]));
      if (fwd) mid.reverse(); flat.push(...mid, P(w.n[v * 2], w.n[v * 2 + 1])); u = v;
    }
    flat.reverse();
    return { pts: drape(this.d, flat), len, min: len / WALK_SPEED / 60 };
  }
}
/** Resample to a few metres so the line follows the terrain; returns scene coordinates. */
function drape(d: Data, f: number[][]) {
  const o: THREE.Vector3[] = [], at = (x: number, y: number) => new THREE.Vector3(x, groundAt(d, x, -y) + .45, -y);
  for (let i = 0; i < f.length; i++) {
    const [x, y] = f[i]; if (i === 0) { o.push(at(x, y)); continue; }
    const [px, py] = f[i - 1], n = Math.ceil(Math.hypot(x - px, y - py) / 4); for (let k = 1; k <= n; k++) o.push(at(px + (x - px) * k / n, py + (y - py) * k / n));
  }
  return o;
}
class Heap {
  private k: number[] = []; private v: number[] = [];
  get size() { return this.k.length; }
  push(k: number, v: number) { const K = this.k, V = this.v; let i = K.length; K.push(k); V.push(v); while (i) { const p = (i - 1) >> 1; if (V[p] <= v) break; K[i] = K[p]; V[i] = V[p]; i = p; } K[i] = k; V[i] = v; }
  pop(): [number, number] {
    const K = this.k, V = this.v, r: [number, number] = [K[0], V[0]], lk = K.pop()!, lv = V.pop()!; if (!K.length) return r;
    let i = 0; const n = K.length; for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && V[c + 1] < V[c]) c++; if (V[c] >= lv) break; K[i] = K[c]; V[i] = V[c]; i = c; }
    K[i] = lk; V[i] = lv; return r;
  }
}
/** Route ribbons that keep a minimum on-screen width when zoomed out. */
export class RouteLayer {
  group = new THREE.Group();
  private mat = (c: number, w: number, far: number, o: number) => new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color(c) } }, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 * o,
    vertexShader: `attribute vec3 side;void main(){vec4 p=modelMatrix*vec4(position,1.);float d=distance(p.xyz,cameraPosition);p.xyz+=side*max(${w.toFixed(2)},d*${far.toFixed(5)});gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader: 'uniform vec3 uC;void main(){gl_FragColor=vec4(uC,1.);}',
  });
  // half-widths in metres up close, then a constant share of the view when far away
  private edge = this.mat(0x173a7a, .95, .0036, 1); private core = this.mat(0x4fa3ff, .62, .0022, 2);
  clear() { this.group.children.forEach(o => (o as THREE.Mesh).geometry.dispose()); this.group.clear(); }
  add(pts: THREE.Vector3[]) {
    if (pts.length < 2) return; const n = pts.length, pos = new Float32Array(n * 6), side = new Float32Array(n * 6), ix: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, sx = -dz / l, sz = dx / l;
      for (const s of [0, 1]) { const k = (i * 2 + s) * 3; pos.set([pts[i].x, pts[i].y, pts[i].z], k); side.set([s ? sx : -sx, 0, s ? sz : -sz], k); }
      if (i) ix.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('side', new THREE.BufferAttribute(side, 3)); g.setIndex(ix);
    for (const [m, r] of [[this.edge, 3], [this.core, 4]] as const) { const o = new THREE.Mesh(g, m); o.renderOrder = r; o.frustumCulled = false; this.group.add(o); }
  }
}
