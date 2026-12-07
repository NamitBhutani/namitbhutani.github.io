import cdt2d from "cdt2d";

// The names on the page (the header's, and the profile's on the home page) are made of
// triangles. Hover a letter and now and then one of its triangles chips out, hops and drops
// back into the gap it left; on a visit, a few letters chip in turn as the name comes into
// view (the hint phones get, having no hover);
// the pointer is a small wireframe triangle. Click a letter and
// it shatters into its triangles, drawn as wireframe: each is a rigid body that flies off,
// spins, falls and bounces, growing as it flies so its shape reads; then they stream back,
// turn solid and join up into the letter, which then shows as text again. Breaking is the
// same in reverse: the solid letter splits along its seams before the pieces fly.
//
// The triangulation comes from the text the browser drew, so it follows whatever font is in
// use: the name is rasterised at several times screen resolution, its distance field traced
// into outlines, and the outlines triangulated (constrained Delaunay).
//
// Drawing is a 2D canvas fixed over the name, on whole device pixels: the letters that aren't
// flying are drawn as text there, as sharp as the page's own; the real text comes back once
// everything has landed.

// ---------------------------------------------------------------------------------------------
// Mesh: the letters' own outlines, traced from the rasterised text, triangulated.
//
// The outline is the contour of the text's distance field a little outside the glyph edge (so
// the antialiased edge is covered), resampled at even spacing. Points on a hexagonal lattice
// fill the inside, and a constrained Delaunay triangulation joins them inside the outlines.

export type Mesh = {
  rest: Float32Array; // x, y per vertex, simulation units from the texture's top-left
  tris: Uint32Array; // a, b, c per triangle
  edges: Uint32Array; // a, b per unique triangle edge
};

/**
 * `field`: signed distance to the glyph edge in texels (+ outside), W x H texels at `k` texels
 * per simulation unit. `iso`: where the outline goes, texels. `edge`: point spacing along the
 * outlines and `spacing` inside, units: fine outlines keep the curves, coarse insides keep the
 * triangles big.
 */
export function meshFromField(field: Float32Array, W: number, H: number, k: number, iso: number, edge: number, spacing: number): Mesh {
  // Marching squares over texel centres; each crossing is named by the grid edge it lies on.
  const f = (i: number, j: number) => field[j * W + i] - iso;
  const pos = new Map<number, [number, number]>();
  const adj = new Map<number, number[]>();
  const hKey = (i: number, j: number) => (j * W + i) * 2; // between (i, j) and (i + 1, j)
  const vKey = (i: number, j: number) => (j * W + i) * 2 + 1; // between (i, j) and (i, j + 1)
  const cross = (key: number, i0: number, j0: number, i1: number, j1: number) => {
    if (!pos.has(key)) {
      const a = f(i0, j0), b = f(i1, j1);
      const t = a / (a - b);
      pos.set(key, [i0 + (i1 - i0) * t + 0.5, j0 + (j1 - j0) * t + 0.5]);
    }
    return key;
  };
  const link = (a: number, b: number) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let j = 0; j < H - 1; j++)
    for (let i = 0; i < W - 1; i++) {
      const tl = f(i, j) < 0, tr = f(i + 1, j) < 0, br = f(i + 1, j + 1) < 0, bl = f(i, j + 1) < 0;
      const c = (tl ? 1 : 0) | (tr ? 2 : 0) | (br ? 4 : 0) | (bl ? 8 : 0);
      if (c === 0 || c === 15) continue;
      const T = () => cross(hKey(i, j), i, j, i + 1, j);
      const B = () => cross(hKey(i, j + 1), i, j + 1, i + 1, j + 1);
      const L = () => cross(vKey(i, j), i, j, i, j + 1);
      const R = () => cross(vKey(i + 1, j), i + 1, j, i + 1, j + 1);
      const centre = f(i, j) + f(i + 1, j) + f(i + 1, j + 1) + f(i, j + 1) < 0;
      switch (c) {
        case 1: case 14: link(L(), T()); break;
        case 2: case 13: link(T(), R()); break;
        case 3: case 12: link(L(), R()); break;
        case 4: case 11: link(R(), B()); break;
        case 6: case 9: link(T(), B()); break;
        case 7: case 8: link(L(), B()); break;
        case 5:
          if (centre) (link(T(), R()), link(B(), L()));
          else (link(L(), T()), link(R(), B()));
          break;
        case 10:
          if (centre) (link(L(), T()), link(R(), B()));
          else (link(T(), R()), link(B(), L()));
          break;
      }
    }

  // Walk the crossings into closed outlines, and resample each at even spacing.
  const points: [number, number][] = [];
  const cons: [number, number][] = [];
  const seen = new Set<number>();
  const step = edge * k;
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: [number, number][] = [];
    let prev = -1, cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push(pos.get(cur)!);
      const next = adj.get(cur)!.find((n) => n !== prev && !seen.has(n));
      if (next === undefined) break;
      prev = cur;
      cur = next;
    }
    let length = 0;
    const cum = [0];
    for (let q = 0; q < loop.length; q++) {
      const a = loop[q], b = loop[(q + 1) % loop.length];
      length += Math.hypot(b[0] - a[0], b[1] - a[1]);
      cum.push(length);
    }
    if (length < 1.5 * k) continue; // a speck
    const n = Math.max(3, Math.round(length / step)); // small loops (the i's dot) keep a triangle
    const first = points.length;
    let q = 0;
    for (let s = 0; s < n; s++) {
      const t = (s / n) * length;
      while (cum[q + 1] < t) q++;
      const a = loop[q], b = loop[(q + 1) % loop.length];
      const u = (t - cum[q]) / (cum[q + 1] - cum[q] || 1);
      points.push([(a[0] + (b[0] - a[0]) * u) / k, (a[1] + (b[1] - a[1]) * u) / k]);
      cons.push([first + s, first + ((s + 1) % n)]);
    }
  }

  // Fill: a hexagonal lattice, kept clear of the outline.
  const row = (spacing * Math.sqrt(3)) / 2;
  for (let r = 0, y = row / 2; y * k < H; r++, y += row)
    for (let x = (r & 1 ? spacing / 2 : 0) + spacing / 4; x * k < W; x += spacing) {
      const i = Math.min(W - 1, Math.floor(x * k)), j = Math.min(H - 1, Math.floor(y * k));
      if (field[j * W + i] - iso < -0.5 * spacing * k) points.push([x, y]);
    }

  const tris = cdt2d(points, cons, { exterior: false }).flat();
  return finish(new Float32Array(points.flat()), new Uint32Array(tris));
}

function finish(rest: Float32Array, tris: Uint32Array): Mesh {
  const n = rest.length / 2;
  const edgeSet = new Set<number>();
  const edges: number[] = [];
  const addEdge = (a: number, b: number) => {
    const key = a < b ? a * n + b : b * n + a;
    if (!edgeSet.has(key)) {
      edgeSet.add(key);
      edges.push(a, b);
    }
  };
  for (let t = 0; t < tris.length; t += 3) {
    addEdge(tris[t], tris[t + 1]);
    addEdge(tris[t + 1], tris[t + 2]);
    addEdge(tris[t + 2], tris[t]);
  }

  return { rest, tris, edges: new Uint32Array(edges) };
}

// ---------------------------------------------------------------------------------------------
// Shatter: every triangle is its own rigid body once its letter breaks. Units: simulation
// units (CSS px at the header name's size) and seconds; +y is down.

export const SHATTER = {
  kick: 130, // units/s: outward speed of the triangles nearest the click
  lift: 110, // units/s: extra upward speed, so the pieces arc
  spin: 12, // rad/s: largest spin
  gravity: 900, // units/s²
  bounce: 0.45, // of the speed kept off the floor
  floorBelow: 12, // units below the text where the floor is
  grow: 0.5, // a flying triangle is this much larger again, a touch over the size of its piece
  free: 1.0, // s of flying before they return
  back: 0.65, // s to fly back
  stagger: 0.18, // s: the farthest triangles start back this much later
  crack: 0.14, // s the letter spends splitting along its seams before the pieces fly
  gap: 0.9, // units the seams open by in that time
};

const TEASE_OPEN = 0.16; // s a teased letter takes to part along its seams
const TEASE_CLOSE = 0.28; // s it takes to close again
const CHIP_GRAVITY = 0.35; // a falling chip's share of gravity: floaty
const LANDS = 0.88; // of the way back, where a triangle counts as landed

type Piece = {
  first: number; // its triangles: first .. first + count - 1
  count: number;
};

export class Shatter {
  readonly T: number;
  readonly tris: Uint32Array; // the mesh's triangles, grouped by piece
  readonly pos: Float32Array; // x, y of each triangle's three corners, as drawn now
  readonly c0: Float32Array; // rest centroid of each triangle
  private r: Float32Array; // corner distance from the centroid, largest
  private c: Float32Array; // centroid now
  private v: Float32Array; // centroid velocity
  private a: Float32Array; // angle and spin
  private g: Float32Array; // size now, 1 at rest
  private from: Float32Array; // pose (x, y, angle, size) when it started back
  readonly time: Float32Array; // each triangle's own clock since it left, s; < 0 when in place
  private crack: Float32Array; // s it spends splitting from its neighbours before it flies
  private gs: Float32Array; // its share of gravity
  private grows: Uint8Array; // whether it grows in flight (chips stay the size of their gap)
  private free: Float32Array; // s it flies before it starts back
  private back: Float32Array; // s its way back takes
  readonly landed: Uint8Array; // back in place (its patch of the letter shows as text again)
  readonly home: Float32Array; // how far along its way back, 0 (flying) to 1
  readonly pieceOf: Int32Array;
  readonly pieces: Piece[] = [];

  constructor(readonly mesh: Mesh, private floor: number, private walls: [number, number], readonly s = SHATTER) {
    const { rest } = mesh;
    const T = (this.T = mesh.tris.length / 3);

    // Pieces: the letters' connected parts (an i is two: stem and dot).
    const n = rest.length / 2;
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let e = 0; e < mesh.edges.length; e += 2) parent[find(mesh.edges[e])] = find(mesh.edges[e + 1]);
    const order = [...Array(T).keys()].sort((x, y) => find(mesh.tris[3 * x]) - find(mesh.tris[3 * y]));
    this.tris = new Uint32Array(3 * T);
    this.pieceOf = new Int32Array(T);
    let root = -1;
    order.forEach((src, t) => {
      this.tris.set(mesh.tris.subarray(3 * src, 3 * src + 3), 3 * t);
      const r = find(mesh.tris[3 * src]);
      if (r !== root) {
        root = r;
        this.pieces.push({ first: t, count: 0 });
      }
      this.pieces[this.pieces.length - 1].count++;
      this.pieceOf[t] = this.pieces.length - 1;
    });

    this.pos = new Float32Array(6 * T);
    this.c0 = new Float32Array(2 * T);
    this.r = new Float32Array(T);
    for (let t = 0; t < T; t++) {
      let cx = 0, cy = 0;
      for (let q = 0; q < 3; q++) {
        const i = this.tris[3 * t + q];
        cx += rest[2 * i] / 3;
        cy += rest[2 * i + 1] / 3;
      }
      this.c0[2 * t] = cx;
      this.c0[2 * t + 1] = cy;
      for (let q = 0; q < 3; q++) {
        const i = this.tris[3 * t + q];
        this.r[t] = Math.max(this.r[t], Math.hypot(rest[2 * i] - cx, rest[2 * i + 1] - cy));
      }
    }
    this.c = this.c0.slice();
    this.v = new Float32Array(2 * T);
    this.a = new Float32Array(2 * T);
    this.g = new Float32Array(T).fill(1);
    this.from = new Float32Array(4 * T);
    this.time = new Float32Array(T).fill(-1);
    this.crack = new Float32Array(T);
    this.gs = new Float32Array(T).fill(1);
    this.grows = new Uint8Array(T);
    this.free = new Float32Array(T);
    this.back = new Float32Array(T);
    this.landed = new Uint8Array(T).fill(1);
    this.home = new Float32Array(T).fill(1);
    this.place();
  }

  /** The triangle under (x, y) in rest coordinates, or within `slack` units of it; or -1. */
  hit(x: number, y: number, slack = 0.8) {
    const { rest } = this.mesh;
    let best = -1, bestD = Infinity;
    for (let t = 0; t < this.T; t++) {
      // Distance from the point to the triangle: 0 inside, else to its nearest side.
      let inside = true, d = Infinity, sign = 0;
      for (let q = 0; q < 3; q++) {
        const a = this.tris[3 * t + q], b = this.tris[3 * t + ((q + 1) % 3)];
        const ax = rest[2 * a], ay = rest[2 * a + 1], bx = rest[2 * b], by = rest[2 * b + 1];
        const ex = bx - ax, ey = by - ay;
        const cross = ex * (y - ay) - ey * (x - ax);
        if (sign === 0) sign = Math.sign(cross);
        else if (Math.sign(cross) !== sign && cross !== 0) inside = false;
        const u = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
        d = Math.min(d, Math.hypot(ax + ex * u - x, ay + ey * u - y));
      }
      if (inside) return t;
      if (d < bestD) (bestD = d), (best = t);
    }
    return bestD <= slack ? best : -1;
  }

  /** Break these pieces (one letter's), from a click at (x, y). */
  shatter(pieces: number[], x: number, y: number) {
    const { s } = this;
    const tris = pieces.flatMap((p) => {
      const { first, count } = this.pieces[p];
      return Array.from({ length: count }, (_, q) => first + q);
    });
    let far = 0;
    for (const t of tris) far = Math.max(far, Math.hypot(this.c0[2 * t] - x, this.c0[2 * t + 1] - y));
    for (const t of tris) {
      const dx = this.c0[2 * t] - x, dy = this.c0[2 * t + 1] - y;
      const d = Math.hypot(dx, dy) || 1;
      const near = 1 - d / (far + 1); // 1 at the click
      const speed = s.kick * (0.45 + 0.55 * near) * (0.8 + 0.4 * Math.random());
      this.launch(
        t,
        (dx / d) * speed + (Math.random() - 0.5) * 30,
        (dy / d) * speed - s.lift * (0.6 + 0.6 * Math.random()),
        (Math.random() * 2 - 1) * s.spin * (0.4 + 0.6 * near),
        s.free + (d / (far + 1)) * s.stagger,
        s.back,
        s.crack,
      );
    }
  }

  /**
   * A tease of the shatter: these triangles part along their seams by a hair, away from
   * (cx, cy), and close up again without flying.
   */
  tease(tris: number[], cx: number, cy: number) {
    for (const t of tris) {
      if (this.time[t] >= 0) continue;
      const dx = this.c0[2 * t] - cx, dy = this.c0[2 * t + 1] - cy;
      const d = Math.hypot(dx, dy) || 1;
      this.launch(t, dx / d, dy / d, 0, 0, TEASE_CLOSE, TEASE_OPEN, 1, false);
    }
  }

  /**
   * Pop one triangle out of its letter for a moment: a hint of what the letters are. A hop
   * is quick; a fall floats up and falls back down to its slot under a softer gravity, then
   * joins in.
   */
  chip(t: number, fall = false) {
    if (this.time[t] >= 0) return;
    const side = Math.random() < 0.5 ? -1 : 1;
    if (fall) {
      // Floaty: a third of the gravity, up about 10 units and back down to its own height
      // (2 vy / g later), then a short join into the slot.
      const vy = -(68 + 8 * Math.random());
      this.launch(t, side * (2 + 3 * Math.random()), vy, side * (3 + 3 * Math.random()), (-2 * vy) / (this.s.gravity * CHIP_GRAVITY), 0.3, 0, CHIP_GRAVITY, false);
      return;
    }
    // Up and a little sideways, turning back at the top of its hop (vy / gravity) to drop
    // straight into its slot.
    const vy = -(115 + 20 * Math.random());
    this.launch(t, side * (6 + 8 * Math.random()), vy, side * (4 + 3 * Math.random()), -vy / this.s.gravity, 0.45, 0, 1, false);
  }

  private launch(t: number, vx: number, vy: number, spin: number, free: number, back: number, crack = 0, gravity = 1, grows = true) {
    this.gs[t] = gravity;
    this.grows[t] = grows ? 1 : 0;
    // Already out (thrown again mid-flight): no splitting, it is apart already.
    if (this.time[t] >= 0) crack = 0;
    this.crack[t] = crack;
    this.v[2 * t] = vx;
    this.v[2 * t + 1] = vy;
    this.a[2 * t] = 0;
    this.a[2 * t + 1] = spin;
    this.time[t] = 0;
    this.free[t] = free + crack;
    this.back[t] = back;
    this.landed[t] = 0;
    this.home[t] = 0;
  }

  /** Everything back in place at once. */
  reset() {
    this.time.fill(-1);
    this.c.set(this.c0);
    this.a.fill(0);
    this.g.fill(1);
    this.landed.fill(1);
    this.home.fill(1);
    this.place();
  }

  /** How far triangle t is from its place, units. */
  away(t: number) {
    return Math.hypot(this.c[2 * t] - this.c0[2 * t], this.c[2 * t + 1] - this.c0[2 * t + 1]);
  }

  /** Whether triangle t is out of place. */
  out(t: number) {
    return this.time[t] >= 0;
  }

  get moving() {
    for (let t = 0; t < this.T; t++) if (this.time[t] >= 0) return true;
    return false;
  }

  step(dt: number) {
    const { s, c, v, a, g, c0 } = this;
    for (let t = 0; t < this.T; t++) {
      if (this.time[t] < 0) continue;
      const time = (this.time[t] += dt);
      const back = time - this.free[t];
      if (time < this.crack[t]) {
        // Splitting: it eases a hair away from its neighbours, the way it will fly.
        const sp = Math.hypot(v[2 * t], v[2 * t + 1]) || 1;
        const k = s.gap * Math.sin((time / this.crack[t]) * (Math.PI / 2));
        c[2 * t] = c0[2 * t] + (v[2 * t] / sp) * k;
        c[2 * t + 1] = c0[2 * t + 1] + (v[2 * t + 1] / sp) * k;
        this.from.set([c[2 * t], c[2 * t + 1], 0, 1], 4 * t);
        continue;
      }
      if (back <= 0) {
        // Flying: gravity, a floor below the name and walls at its sides.
        g[t] = this.grows[t] ? 1 + s.grow * Math.min(1, (time - this.crack[t]) / 0.2) : 1;
        v[2 * t + 1] += s.gravity * this.gs[t] * dt;
        c[2 * t] += v[2 * t] * dt;
        c[2 * t + 1] += v[2 * t + 1] * dt;
        a[2 * t] += a[2 * t + 1] * dt;
        const r = this.r[t] * g[t];
        if (c[2 * t + 1] + r > this.floor && v[2 * t + 1] > 0) {
          c[2 * t + 1] = this.floor - r;
          v[2 * t + 1] *= -s.bounce;
          v[2 * t] *= 0.75;
          a[2 * t + 1] *= 0.6;
        }
        for (const [wall, side] of [[this.walls[0], -1], [this.walls[1], 1]] as const)
          if ((c[2 * t] - wall) * side + r > 0 && v[2 * t] * side > 0) {
            c[2 * t] = wall - side * r;
            v[2 * t] *= -s.bounce;
          }
        this.from.set([c[2 * t], c[2 * t + 1], Math.atan2(Math.sin(a[2 * t]), Math.cos(a[2 * t])), g[t]], 4 * t);
        continue;
      }
      // Returning: ease from where it was to its place, the shortest way round, shrinking.
      const u = Math.min(1, back / this.back[t]);
      const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
      const f = this.from.subarray(4 * t, 4 * t + 4);
      c[2 * t] = f[0] + (c0[2 * t] - f[0]) * e;
      c[2 * t + 1] = f[1] + (c0[2 * t + 1] - f[1]) * e;
      a[2 * t] = f[2] * (1 - e);
      g[t] = f[3] + (1 - f[3]) * e;
      this.home[t] = u;
      if (u >= LANDS) this.landed[t] = 1;
      if (u >= 1) {
        this.time[t] = -1;
        c[2 * t] = c0[2 * t];
        c[2 * t + 1] = c0[2 * t + 1];
        a[2 * t] = 0;
        g[t] = 1;
      }
    }
    this.place();
  }

  // Corners: each triangle's rest corners, scaled, turned and moved with it.
  private place() {
    const { rest } = this.mesh;
    const { c, a, g, c0, tris } = this;
    for (let t = 0; t < this.T; t++) {
      const cos = Math.cos(a[2 * t]) * g[t], sin = Math.sin(a[2 * t]) * g[t];
      for (let q = 0; q < 3; q++) {
        const i = tris[3 * t + q];
        const x = rest[2 * i] - c0[2 * t], y = rest[2 * i + 1] - c0[2 * t + 1];
        this.pos[6 * t + 2 * q] = c[2 * t] + x * cos - y * sin;
        this.pos[6 * t + 2 * q + 1] = c[2 * t + 1] + x * sin + y * cos;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The page side. Every [data-soft-name] element behaves the same; a larger name is the same
// mesh and motion scaled up (the simulation works at the header name's size).

const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

const BASE_FONT = 17; // px: the size everything is tuned at
const EDGE = 3.6; // point spacing along the outlines, simulation units
const SPACING = 5.2; // and inside the letters
const PAD = 3; // simulation units of field around the text
const MARGIN = 48; // simulation units of canvas around the text: room to fly
const FILL = 0.14; // opacity of a flying triangle's fill, under its lines
const CHIP_EVERY = 0.75; // s between chips from the letter under the pointer
const CHIP_FIRST = 0.25; // s after the pointer arrives before the first chip
const INTRO_DELAY = 0.9; // s after load before the first teaser
const REPLAY_EVERY = 90; // s at least between teasers after that
const QUIET = 4; // s the reader must have been still (no scroll, click or key) for a replay
const INTRO_CHIPS = 5; // letters that chip in the intro
const INTRO_CHIPS_SHARED = 4; // each, when two names share the page
const INTRO_STEP = 0.42; // s between them: about half a chip's flight, so at most two are out
// The pointer over a name: a small wireframe triangle, light with a dark rim so it shows on
// both themes; its tip is the hot spot.
const CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path d="M3 2 L15 9 L6 15 Z M3 2 L9.5 9.5 M15 9 L9.5 9.5 L6 15" fill="none" stroke="#000" stroke-width="3" stroke-linejoin="round"/><path d="M3 2 L15 9 L6 15 Z M3 2 L9.5 9.5 M15 9 L9.5 9.5 L6 15" fill="none" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>',
)}") 3 2, pointer`;

// Squared Euclidean distance transform (Felzenszwalb and Huttenlocher), in place: columns,
// then rows. Tight loops over typed arrays; this runs on a few hundred thousand texels.
function edt(grid: Float32Array, w: number, h: number) {
  const m = Math.max(w, h);
  const f = new Float32Array(m), d = new Float32Array(m), v = new Int32Array(m), z = new Float32Array(m + 1);
  const pass = (n: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const dq = q - v[k];
      d[q] = dq * dq + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0, i = x; y < h; y++, i += w) f[y] = grid[i];
    pass(h);
    for (let y = 0, i = x; y < h; y++, i += w) grid[i] = d[y];
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) f[x] = grid[row + x];
    pass(w);
    for (let x = 0; x < w; x++) grid[row + x] = d[x];
  }
}

// Hand the main thread back between the slow steps of a build, so a build never blocks
// scrolling or a tap for long.
const yieldToMain = () => new Promise<void>((r) => setTimeout(r, 0));

/** Makes every [data-soft-name] element shatterable. Returns a cleanup function. */
export function setupSoftNames(): () => void {
  const names = [...document.querySelectorAll<HTMLElement>("[data-soft-name]")].map(setupSoftName);
  if (!names.length || matchMedia("(prefers-reduced-motion: reduce)").matches)
    return () => names.forEach((n) => n.cleanup());

  // The teaser plays on the names one after another (header first), a few letters each, so at
  // most two triangles are ever out: once soon after load, then again every couple of
  // minutes, but only while the page is quietly being looked at.
  const chips = names.length > 1 ? INTRO_CHIPS_SHARED : INTRO_CHIPS;
  let busyUntil = 0;
  const sequence = (which: typeof names) => {
    let after = 0;
    for (const n of which) {
      const delay = after;
      timers.push(window.setTimeout(() => n.play(chips), delay * 1000));
      after += chips * INTRO_STEP;
    }
    busyUntil = performance.now() + (after + 1) * 1000;
  };
  const timers: number[] = [];

  // The first play: on a fresh visit or a reload; moving between the site's own pages only
  // replays it for a name not seen yet this visit.
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const reload = nav?.type === "reload";
  const key = (n: Name, i: number) => `trinames-intro:${n.header ? "header" : `page:${location.pathname}:${i}`}`;
  const fresh = names.filter((n, i) => reload || !sessionStorage.getItem(key(n, i)));
  // Marked as seen only once it plays: if this setup is torn down first (a remount), the
  // next one still plays it.
  // Build the names' geometry ahead, while the page is idle, so the teaser and the first
  // hover or click start at once.
  const idle = (f: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(f, { timeout: 1500 }) : setTimeout(f, 200));
  document.fonts.ready.then(() => idle(() => names.reduce((p, n) => p.then(() => n.prepare()), Promise.resolve(true))));
  document.fonts.ready.then(() =>
    timers.push(
      window.setTimeout(() => {
        const now = fresh.filter((n) => n.inView());
        now.forEach((n) => sessionStorage.setItem(key(n, names.indexOf(n)), "1"));
        sequence(now);
      }, INTRO_DELAY * 1000),
    ),
  );

  // Replays: every REPLAY_EVERY seconds at most, when the tab is visible, a name is on screen
  // and the reader has been still for a few seconds (not mid-scroll, mid-click or typing).
  let lastActive = performance.now();
  let lastPlay = performance.now();
  const active = () => (lastActive = performance.now());
  const events = ["scroll", "wheel", "pointerdown", "keydown", "touchstart"] as const;
  for (const e of events) addEventListener(e, active, { passive: true, capture: true });
  const check = window.setInterval(() => {
    const now = performance.now();
    if (now - lastPlay < REPLAY_EVERY * 1000 || now < busyUntil || document.hidden) return;
    if (now - lastActive < QUIET * 1000 || names.some((n) => n.hovered())) return;
    const shown = names.filter((n) => n.inView());
    if (!shown.length) return;
    lastPlay = now;
    sequence(shown);
  }, 2000);

  return () => {
    timers.forEach(clearTimeout);
    clearInterval(check);
    for (const e of events) removeEventListener(e, active, { capture: true });
    names.forEach((n) => n.cleanup());
  };
}

type Letter = {
  ch: string;
  x: number; // where the page drew it, simulation units from the field's top-left
  y: number; // its baseline
  w: number; // its advance, simulation units
  pieces: number[];
};

type Name = {
  cleanup: () => void;
  play: (chips: number) => void;
  prepare: () => Promise<boolean>;
  inView: () => boolean;
  hovered: () => boolean;
  header: boolean;
};

function setupSoftName(el: HTMLElement): Name {
  const canvas = document.createElement("canvas");
  canvas.ariaHidden = "true";
  Object.assign(canvas.style, { position: "fixed", pointerEvents: "none", zIndex: "60", display: "none" });
  const ctx = canvas.getContext("2d");
  const none = { cleanup: () => {}, play: () => {}, prepare: () => Promise.resolve(false), inView: () => false, hovered: () => false, header: false };
  if (!ctx) return none;
  document.body.append(canvas);

  // The name's geometry: built once (rasterise, distance field, outlines, triangulation) and
  // kept until the text's size, font or the screen's pixel density changes. Coordinates are
  // simulation units from `box`, the text's box less PAD.
  type Geometry = { key: string; shatter: Shatter; letters: Letter[]; textBox: { l: number; r: number; bottom: number }; tw: number; th: number };
  let geo: Geometry | null = null;
  let building: Promise<boolean> | null = null;
  let shatter: Shatter | null = null;
  let letters: Letter[] = [];
  let textBox = { l: 0, r: 0, bottom: 0 };
  let scale = 1; // CSS px per simulation unit
  let dpr = 1;
  let box = { x: 0, y: 0 }; // the geometry's origin, viewport CSS px
  let canvasAt = { x: 0, y: 0 }; // the canvas's top-left, viewport CSS px
  let font = "";
  let ink = "";
  let active = false;
  let hover = false;
  let pointerX = 0; // simulation units
  let nextChip = 0; // s until the next chip while hovering
  let frame = 0, last = 0;

  // Where the page has the text now, and the key its geometry depends on.
  const measure = () => {
    const text = el.firstChild;
    if (!(text instanceof Text) || !text.data) return null;
    const range = document.createRange();
    range.selectNodeContents(text);
    const r = range.getBoundingClientRect();
    if (!r.width) return null;
    const cs = getComputedStyle(el);
    const sc = parseFloat(cs.fontSize) / BASE_FONT;
    const f = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const d = devicePixelRatio || 1;
    return { text, range, r, cs, scale: sc, font: f, dpr: d, key: `${text.data}|${f}|${d}|${r.width.toFixed(2)}x${r.height.toFixed(2)}` };
  };

  // Build the geometry, a slow step at a time with the main thread handed back in between.
  const prepare = (): Promise<boolean> => {
    const m = measure();
    if (!m) return Promise.resolve(false);
    if (geo && geo.key === m.key) return Promise.resolve(true);
    if (building) return building;
    building = (async () => {
      const { text, range, r, scale: sc, font: f, key } = m;
      const ox = r.left - PAD * sc, oy = r.top - PAD * sc; // CSS px
      const tw = r.width / sc + 2 * PAD, th = r.height / sc + 2 * PAD; // simulation units

      // Field resolution: 8 texels per simulation unit, enough to trace the outlines finely.
      const k = Math.min(8, 4096 / tw);
      const W = Math.ceil(tw * k), H = Math.ceil(th * k);
      const img = document.createElement("canvas");
      img.width = W;
      img.height = H;
      const raster = img.getContext("2d", { willReadFrequently: true })!;
      raster.scale(k, k); // simulation units in
      raster.font = f;
      raster.scale(1 / sc, 1 / sc); // the font is in CSS px
      const ascent = raster.measureText(text.data).fontBoundingBoxAscent;
      const ls: Letter[] = [];
      for (let i = 0; i < text.data.length; i++) {
        if (text.data[i] === " ") continue;
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const q = range.getBoundingClientRect();
        const x = q.left - ox, y = q.top - oy + ascent; // CSS px
        raster.fillText(text.data[i], x, y);
        ls.push({ ch: text.data[i], x: x / sc, y: y / sc, w: q.width / sc, pieces: [] });
      }
      const alpha = raster.getImageData(0, 0, W, H).data;
      await yieldToMain();

      // Signed distance to the 50% coverage edge, in texels (+ outside).
      const INF = 1e20;
      const outside = new Float32Array(W * H), inside = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) {
        const isIn = alpha[4 * i + 3] >= 128;
        outside[i] = isIn ? 0 : INF;
        inside[i] = isIn ? INF : 0;
      }
      edt(outside, W, H);
      await yieldToMain();
      edt(inside, W, H);
      await yieldToMain();
      const sdf = outside; // reused in place
      for (let i = 0; i < W * H; i++) sdf[i] = outside[i] > 0 ? Math.sqrt(outside[i]) - 0.5 : 0.5 - Math.sqrt(inside[i]);

      const mesh = meshFromField(sdf, W, H, k, 0, EDGE, SPACING);
      if (!mesh.tris.length) return false;
      const tb = { l: PAD, r: tw - PAD, bottom: th - PAD };
      const sh = new Shatter(mesh, tb.bottom + SHATTER.floorBelow, [-MARGIN * 0.6, tw + MARGIN * 0.6]);
      // Each piece belongs to the letter it sits in (the i's dot to its i).
      sh.pieces.forEach((p, n) => {
        const cx = sh.c0[2 * p.first];
        let best = 0;
        ls.forEach((l, j) => {
          if (l.x <= cx + 0.5) best = j;
        });
        ls[best].pieces.push(n);
      });
      if (active) stop(); // (a stale build was showing)
      geo = { key, shatter: sh, letters: ls, textBox: tb, tw, th };
      shatter = sh;
      letters = ls;
      textBox = tb;
      bitmaps.clear();
      return true;
    })().finally(() => (building = null));
    return building;
  };

  // Place the canvas over the text as it is now (cheap: no rebuild unless the key changed).
  const place = () => {
    const m = measure();
    if (!m || !geo || geo.key !== m.key) return false;
    scale = m.scale;
    dpr = m.dpr;
    font = m.font;
    ink = m.cs.color;
    box = { x: m.r.left - PAD * scale, y: m.r.top - PAD * scale };
    // The canvas on whole device pixels.
    canvasAt = {
      x: Math.round((box.x - MARGIN * scale) * dpr) / dpr,
      y: Math.round((box.y - MARGIN * scale) * dpr) / dpr,
    };
    const w = Math.round((geo.tw + 2 * MARGIN) * scale * dpr), h = Math.round((geo.th + 2 * MARGIN) * scale * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    Object.assign(canvas.style, { left: `${canvasAt.x}px`, top: `${canvasAt.y}px`, width: `${w / dpr}px`, height: `${h / dpr}px` });
    return true;
  };

  // Resting letters, each drawn once into its own bitmap at the same sub-pixel position the
  // text would have, then copied each frame (pixel for pixel what fillText would draw).
  const bitmaps = new Map<number, { key: string; c: HTMLCanvasElement; x: number; y: number }>();
  const letterBitmap = (j: number) => {
    const l = letters[j];
    const dx = (box.x - canvasAt.x + l.x * scale) * dpr, dy = (box.y - canvasAt.y + l.y * scale) * dpr; // device px
    const ix = Math.floor(dx), iy = Math.floor(dy);
    const fx = dx - ix, fy = dy - iy;
    const key = `${ink}|${font}|${dpr}|${fx.toFixed(3)}|${fy.toFixed(3)}`;
    const have = bitmaps.get(j);
    const pad = Math.ceil(4 * scale * dpr);
    if (have && have.key === key) return { c: have.c, x: ix - pad, y: iy - Math.ceil(textBox.bottom * scale * dpr) - pad };
    const c = have?.c ?? document.createElement("canvas");
    const above = Math.ceil(textBox.bottom * scale * dpr); // room above the baseline
    c.width = Math.ceil((l.w + 8) * scale * dpr) + 2 * pad;
    c.height = above + Math.ceil(PAD * 2 * scale * dpr) + 2 * pad;
    const b = c.getContext("2d")!;
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.font = font;
    b.fillStyle = ink;
    b.fillText(l.ch, (pad + fx) / dpr, (pad + above + fy) / dpr);
    bitmaps.set(j, { key, c, x: 0, y: 0 });
    return { c, x: ix - pad, y: iy - above - pad };
  };

  const trisOf = (l: Letter) =>
    l.pieces.flatMap((p) => {
      const { first, count } = shatter!.pieces[p];
      return Array.from({ length: count }, (_, q) => first + q);
    });
  const broken = (l: Letter) => trisOf(l).some((t) => shatter!.out(t));

  // One triangle out of a letter, picked from its upper half so it hops clear of the text.
  const chip = (l: Letter, fall = false) => {
    const s = shatter!;
    const tris = trisOf(l).filter((t) => !s.out(t));
    if (!tris.length) return;
    const top = Math.min(...tris.map((t) => s.c0[2 * t + 1]));
    const bottom = Math.max(...tris.map((t) => s.c0[2 * t + 1]));
    const upper = tris.filter((t) => s.c0[2 * t + 1] <= (top + bottom) / 2);
    const pool = upper.length ? upper : tris;
    s.chip(pool[Math.floor(Math.random() * pool.length)], fall);
  };

  const draw = () => {
    if (!shatter) return;
    const s = scale * dpr;
    const toUnits = () => ctx.setTransform(s, 0, 0, s, (box.x - canvasAt.x) * dpr, (box.y - canvasAt.y) * dpr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    const pos = shatter.pos, rest = shatter.mesh.rest, tris = shatter.tris, c0 = shatter.c0;

    letters.forEach((l, j) => {
      const text = () => {
        const bm = letterBitmap(j);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(bm.c, bm.x, bm.y);
      };
      if (!broken(l)) {
        text();
        return;
      }
      // Broken: its text only where its triangles have landed, each patch grown a hair so
      // neighbouring patches meet without a seam...
      ctx.save();
      toUnits();
      ctx.beginPath();
      for (const p of l.pieces) {
        const { first, count } = shatter!.pieces[p];
        for (let t = first; t < first + count; t++) {
          if (!shatter!.landed[t]) continue;
          const cx = c0[2 * t], cy = c0[2 * t + 1];
          for (let q = 0; q < 3; q++) {
            const i = tris[3 * t + q];
            const x = rest[2 * i], y = rest[2 * i + 1];
            const d = Math.hypot(x - cx, y - cy) || 1, grow = (d + 0.6) / d;
            const px = cx + (x - cx) * grow, py = cy + (y - cy) * grow;
            if (q) ctx.lineTo(px, py);
            else ctx.moveTo(px, py);
          }
          ctx.closePath();
        }
      }
      ctx.clip();
      text();
      ctx.restore();

      // ...and the triangles still out. Apart, they are wireframe; together (splitting off,
      // or nearly home) they are solid, so you see them part from, and join up into, the
      // letter along their seams.
      toUnits();
      ctx.lineWidth = 1 / s; // one device pixel
      ctx.lineJoin = "round";
      for (const p of l.pieces) {
        const { first, count } = shatter!.pieces[p];
        for (let t = first; t < first + count; t++) {
          if (shatter!.landed[t]) continue;
          // Solid near its place (splitting off, teased, nearly home), wireframe once well away.
          const solid = 1 - smooth(1.2, 5, shatter!.away(t));
          ctx.beginPath();
          ctx.moveTo(pos[6 * t], pos[6 * t + 1]);
          ctx.lineTo(pos[6 * t + 2], pos[6 * t + 3]);
          ctx.lineTo(pos[6 * t + 4], pos[6 * t + 5]);
          ctx.closePath();
          ctx.globalAlpha = FILL + (1 - FILL) * solid;
          ctx.fill();
          if (solid < 0.99) {
            ctx.globalAlpha = 1 - solid;
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    });
  };

  // Hand the name back to the page. The geometry stays for next time.
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    active = false;
    shatter?.reset();
    canvas.style.display = "none";
    el.style.color = "";
  };

  const tick = (t: number) => {
    if (!active || !shatter) return;
    const dt = last ? Math.min(1 / 30, Math.max(1 / 240, (t - last) / 1000)) : 1 / 60;
    last = t;
    shatter.step(dt);
    // Now and then a chip from the letter under the pointer.
    if (hover && (nextChip -= dt) <= 0) {
      nextChip = CHIP_EVERY * (0.8 + 0.4 * Math.random());
      const l = letters.find((l) => pointerX >= l.x && pointerX < l.x + l.w);
      if (l) chip(l);
    }
    draw();
    if (!hover && !shatter.moving) stop();
    else frame = requestAnimationFrame(tick);
  };
  // Take the name over from the page, if its geometry is ready (else start building it).
  const run = () => {
    if (!active) {
      if (!place()) {
        prepare();
        return false;
      }
      active = true;
      canvas.style.display = "block";
      // The canvas draws the name now. Transparent, not hidden: hidden text stops taking the
      // pointer, and the name would lose its own hover.
      el.style.color = "transparent";
    }
    if (!frame) {
      last = 0;
      frame = requestAnimationFrame(tick);
    }
    return true;
  };
  // Run now, or as soon as the geometry is ready.
  const whenReady = (then: () => void) => {
    if (run()) then();
    else prepare().then((ok) => ok && run() && then());
  };

  const onEnter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    hover = true;
    nextChip = CHIP_FIRST;
    const x = e.clientX;
    whenReady(() => hover && (pointerX = (x - box.x) / scale));
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && active) pointerX = (e.clientX - box.x) / scale;
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse") hover = false;
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const cx = e.clientX, cy = e.clientY;
    whenReady(() => {
      const s = shatter!;
      const x = (cx - box.x) / scale, y = (cy - box.y) / scale;
      const t = s.hit(x, y);
      if (t < 0) return;
      const letter = letters.find((l) => l.pieces.includes(s.pieceOf[t]));
      if (letter) s.shatter(letter.pieces, x, y); // mid-flight too: they're thrown again
    });
  };

  // A teaser of a letter: it cracks along its seams for a moment while one of its triangles
  // hops out and falls back in, as if it were loose. Played on a few letters in turn by the
  // page's schedule (setupSoftNames).
  const teaseTimers: number[] = [];
  const play = (chips: number) =>
    whenReady(() => {
      const n = letters.length, k = Math.min(chips, n);
      for (let j = 0; j < k; j++) {
        const at = Math.round(((j + 0.5) * n) / k - 0.5);
        teaseTimers.push(
          window.setTimeout(() => {
            if (!run()) return;
            const l = letters[at];
            if (!l || broken(l)) return;
            chip(l, true);
            const s = shatter!;
            const tris = trisOf(l).filter((t) => !s.out(t));
            const cx = tris.reduce((a, t) => a + s.c0[2 * t], 0) / tris.length;
            const cy = tris.reduce((a, t) => a + s.c0[2 * t + 1], 0) / tris.length;
            s.tease(tris, cx, cy);
          }, j * INTRO_STEP * 1000),
        );
      }
    });
  let inView = false;
  const seen = new IntersectionObserver(([entry]) => (inView = entry.isIntersecting), { threshold: 1 });
  seen.observe(el);

  el.title = "Click a letter";
  el.classList.add("select-none");
  el.style.cursor = CURSOR;
  el.style.touchAction = "manipulation";
  el.addEventListener("pointerenter", onEnter);
  el.addEventListener("pointerleave", onLeave);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerdown", onDown);
  // Scrolling moves the text under a fixed canvas: hand it back. A resize may change the
  // text's size: the next run rebuilds if so.
  const onScroll = () => active && stop();
  addEventListener("resize", onScroll);
  addEventListener("scroll", onScroll, { passive: true });

  const cleanup = () => {
    stop();
    seen.disconnect();
    teaseTimers.forEach(clearTimeout);
    el.removeEventListener("pointerenter", onEnter);
    el.removeEventListener("pointerleave", onLeave);
    el.removeEventListener("pointermove", onMove);
    el.removeEventListener("pointerdown", onDown);
    removeEventListener("resize", onScroll);
    removeEventListener("scroll", onScroll);
    canvas.remove();
  };
  return { cleanup, play, prepare, inView: () => inView, hovered: () => hover, header: !!el.closest("header") };
}
