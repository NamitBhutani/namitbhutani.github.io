import cdt2d from "cdt2d";

// The names on the page (the header's, and the profile's on the home page) are made of
// triangles. Hover a letter and now and then one of its triangles chips out, hops and drops
// back into the gap it left (on phones, a couple chip out once when the name comes into view);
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
  grow: 2, // a flying triangle is this much larger again, so its shape reads
  free: 1.0, // s of flying before they return
  back: 0.65, // s to fly back
  stagger: 0.18, // s: the farthest triangles start back this much later
  crack: 0.14, // s the letter spends splitting along its seams before the pieces fly
  gap: 0.9, // units the seams open by in that time
};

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
    this.free = new Float32Array(T);
    this.back = new Float32Array(T);
    this.landed = new Uint8Array(T).fill(1);
    this.home = new Float32Array(T).fill(1);
    this.place();
  }

  /** The triangle nearest (x, y), rest coordinates, if (x, y) is on or right by it; or -1. */
  hit(x: number, y: number) {
    let best = -1, bestD = Infinity;
    for (let t = 0; t < this.T; t++) {
      const d = Math.hypot(this.c0[2 * t] - x, this.c0[2 * t + 1] - y) - this.r[t];
      if (d < bestD) (bestD = d), (best = t);
    }
    return bestD <= 1.5 ? best : -1;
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

  /** Pop one triangle out of its letter for a moment: a hint of what the letters are. */
  chip(t: number) {
    if (this.time[t] >= 0) return;
    const side = Math.random() < 0.5 ? -1 : 1;
    // Up and a little sideways, turning back at the top of its hop (vy / gravity) to drop
    // straight into its slot.
    const vy = -(115 + 20 * Math.random());
    this.launch(t, side * (6 + 8 * Math.random()), vy, side * (4 + 3 * Math.random()), -vy / this.s.gravity, 0.45);
  }

  private launch(t: number, vx: number, vy: number, spin: number, free: number, back: number, crack = 0) {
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
        g[t] = 1 + s.grow * Math.min(1, (time - this.crack[t]) / 0.2);
        v[2 * t + 1] += s.gravity * dt;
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
const EDGE = 3; // point spacing along the outlines, simulation units: chunky shards
const SPACING = 4.5; // and inside the letters
const PAD = 3; // simulation units of field around the text
const MARGIN = 48; // simulation units of canvas around the text: room to fly
const FILL = 0.14; // opacity of a flying triangle's fill, under its lines
const CHIP_EVERY = 0.75; // s between chips from the letter under the pointer
const CHIP_FIRST = 0.25; // s after the pointer arrives before the first chip
// The pointer over a name: a small wireframe triangle, light with a dark rim so it shows on
// both themes; its tip is the hot spot.
const CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path d="M3 2 L15 9 L6 15 Z M3 2 L9.5 9.5 M15 9 L9.5 9.5 L6 15" fill="none" stroke="#000" stroke-width="3" stroke-linejoin="round"/><path d="M3 2 L15 9 L6 15 Z M3 2 L9.5 9.5 M15 9 L9.5 9.5 L6 15" fill="none" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>',
)}") 3 2, pointer`;

// Squared Euclidean distance transform (Felzenszwalb and Huttenlocher), in place on rows/cols.
function edt(grid: Float32Array, w: number, h: number) {
  const f = new Float32Array(Math.max(w, h)), d = new Float32Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h)), z = new Float32Array(Math.max(w, h) + 1);
  const pass = (n: number, get: (i: number) => number, set: (i: number, x: number) => void) => {
    for (let i = 0; i < n; i++) f[i] = get(i);
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) ** 2 + f[v[k]];
    }
    for (let i = 0; i < n; i++) set(i, d[i]);
  };
  for (let x = 0; x < w; x++) pass(h, (y) => grid[y * w + x], (y, val) => (grid[y * w + x] = val));
  for (let y = 0; y < h; y++) pass(w, (x) => grid[y * w + x], (x, val) => (grid[y * w + x] = val));
}

/** Makes every [data-soft-name] element shatterable. Returns a cleanup function. */
export function setupSoftNames(): () => void {
  const cleanups = [...document.querySelectorAll<HTMLElement>("[data-soft-name]")].map(setupSoftName);
  return () => cleanups.forEach((c) => c());
}

type Letter = {
  ch: string;
  x: number; // where the page drew it, simulation units from the field's top-left
  y: number; // its baseline
  w: number; // its advance, simulation units
  pieces: number[];
};

function setupSoftName(el: HTMLElement): () => void {
  const canvas = document.createElement("canvas");
  canvas.ariaHidden = "true";
  Object.assign(canvas.style, { position: "fixed", pointerEvents: "none", zIndex: "60", display: "none" });
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  document.body.append(canvas);

  let shatter: Shatter | null = null;
  let letters: Letter[] = [];
  let scale = 1; // CSS px per simulation unit
  let dpr = 1;
  let origin = { x: 0, y: 0 }; // the field's top-left, viewport CSS px
  let font = "";
  let ink = "";
  let textBox = { l: 0, r: 0, bottom: 0 }; // the text, simulation units
  let hover = false;
  let pointerX = 0; // simulation units
  let nextChip = 0; // s until the next chip while hovering
  let frame = 0, last = 0;

  // Rasterise the name where the page placed each letter, trace and triangulate it.
  const build = () => {
    const text = el.firstChild;
    if (!(text instanceof Text) || !text.data) return false;
    dpr = devicePixelRatio || 1;
    const range = document.createRange();
    range.selectNodeContents(text);
    const box = range.getBoundingClientRect();
    if (!box.width) return false;
    const cs = getComputedStyle(el);
    scale = parseFloat(cs.fontSize) / BASE_FONT;
    font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ink = cs.color;

    // The canvas on whole device pixels, so its text and lines land where the page's would.
    const left = Math.round((box.left - (PAD + MARGIN) * scale) * dpr) / dpr;
    const top = Math.round((box.top - (PAD + MARGIN) * scale) * dpr) / dpr;
    origin = { x: left + MARGIN * scale, y: top + MARGIN * scale };
    const tw = box.width / scale + 2 * PAD, th = box.height / scale + 2 * PAD; // simulation units
    canvas.width = Math.round((tw + 2 * MARGIN) * scale * dpr);
    canvas.height = Math.round((th + 2 * MARGIN) * scale * dpr);
    Object.assign(canvas.style, { left: `${left}px`, top: `${top}px`, width: `${canvas.width / dpr}px`, height: `${canvas.height / dpr}px` });
    textBox = { l: PAD, r: tw - PAD, bottom: th - PAD };

    // Field resolution: 8 texels per simulation unit, enough to trace the outlines finely.
    const k = Math.min(8, 4096 / tw);
    const W = Math.ceil(tw * k), H = Math.ceil(th * k);
    const img = document.createElement("canvas");
    img.width = W;
    img.height = H;
    const raster = img.getContext("2d", { willReadFrequently: true })!;
    raster.scale(k, k); // simulation units in
    raster.font = font;
    raster.scale(1 / scale, 1 / scale); // the font is in CSS px
    const ascent = raster.measureText(text.data).fontBoundingBoxAscent;
    letters = [];
    for (let i = 0; i < text.data.length; i++) {
      if (text.data[i] === " ") continue;
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const r = range.getBoundingClientRect();
      const x = r.left - origin.x, y = r.top - origin.y + ascent; // CSS px
      raster.fillText(text.data[i], x, y);
      letters.push({ ch: text.data[i], x: x / scale, y: y / scale, w: r.width / scale, pieces: [] });
    }
    const alpha = raster.getImageData(0, 0, W, H).data;

    // Signed distance to the 50% coverage edge, in texels (+ outside).
    const INF = 1e20;
    const outside = new Float32Array(W * H), inside = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const isIn = alpha[4 * i + 3] >= 128;
      outside[i] = isIn ? 0 : INF;
      inside[i] = isIn ? INF : 0;
    }
    edt(outside, W, H);
    edt(inside, W, H);
    const sdf = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) sdf[i] = outside[i] > 0 ? Math.sqrt(outside[i]) - 0.5 : 0.5 - Math.sqrt(inside[i]);

    const mesh = meshFromField(sdf, W, H, k, 0, EDGE, SPACING);
    if (!mesh.tris.length) return false;
    shatter = new Shatter(mesh, textBox.bottom + SHATTER.floorBelow, [-MARGIN * 0.6, tw + MARGIN * 0.6]);

    // Each piece belongs to the letter it sits in (the i's dot to its i).
    shatter.pieces.forEach((p, n) => {
      const cx = shatter!.c0[2 * p.first];
      let best = 0;
      letters.forEach((l, j) => {
        if (l.x <= cx + 0.5) best = j;
      });
      letters[best].pieces.push(n);
    });
    canvas.style.display = "block";
    return true;
  };

  const trisOf = (l: Letter) =>
    l.pieces.flatMap((p) => {
      const { first, count } = shatter!.pieces[p];
      return Array.from({ length: count }, (_, q) => first + q);
    });
  const broken = (l: Letter) => trisOf(l).some((t) => shatter!.out(t));

  // One triangle out of a letter, picked from its upper half so it hops clear of the text.
  const chip = (l: Letter) => {
    const s = shatter!;
    const tris = trisOf(l).filter((t) => !s.out(t));
    if (!tris.length) return;
    const top = Math.min(...tris.map((t) => s.c0[2 * t + 1]));
    const bottom = Math.max(...tris.map((t) => s.c0[2 * t + 1]));
    const upper = tris.filter((t) => s.c0[2 * t + 1] <= (top + bottom) / 2);
    const pool = upper.length ? upper : tris;
    s.chip(pool[Math.floor(Math.random() * pool.length)]);
  };

  const draw = () => {
    if (!shatter) return;
    const s = scale * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s, 0, 0, s, MARGIN * s, MARGIN * s);
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    ctx.font = font;
    const pos = shatter.pos, rest = shatter.mesh.rest, tris = shatter.tris, c0 = shatter.c0;

    for (const l of letters) {
      const text = () => {
        ctx.save();
        ctx.scale(1 / scale, 1 / scale); // the font is in CSS px
        ctx.fillText(l.ch, l.x * scale, l.y * scale);
        ctx.restore();
      };
      if (!broken(l)) {
        text();
        continue;
      }
      // Broken: its text only where its triangles have landed, each patch grown a hair so
      // neighbouring patches meet without a seam...
      ctx.save();
      ctx.beginPath();
      for (const p of l.pieces) {
        const { first, count } = shatter.pieces[p];
        for (let t = first; t < first + count; t++) {
          if (!shatter.landed[t]) continue;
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
      ctx.lineWidth = 1 / s; // one device pixel
      ctx.lineJoin = "round";
      for (const p of l.pieces) {
        const { first, count } = shatter.pieces[p];
        for (let t = first; t < first + count; t++) {
          if (shatter.landed[t]) continue;
          const time = shatter.time[t], home = shatter.home[t];
          const solid = home > 0 ? smooth(0.3, 0.8, home) : 1 - smooth(SHATTER.crack, SHATTER.crack + 0.12, time);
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
    }
  };

  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    shatter = null;
    letters = [];
    canvas.style.display = "none";
    el.style.color = "";
  };

  const tick = (t: number) => {
    if (!shatter) return;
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
  const run = () => {
    if (!shatter && !build()) return false;
    // The canvas draws the name now. Transparent, not hidden: hidden text stops taking the
    // pointer, and the name would lose its own hover.
    el.style.color = "transparent";
    if (!frame) {
      last = 0;
      frame = requestAnimationFrame(tick);
    }
    return true;
  };

  const onEnter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    hover = true;
    nextChip = CHIP_FIRST;
    if (run()) pointerX = (e.clientX - origin.x) / scale;
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && shatter) pointerX = (e.clientX - origin.x) / scale;
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse") hover = false;
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !run()) return;
    const s = shatter!;
    const x = (e.clientX - origin.x) / scale, y = (e.clientY - origin.y) / scale;
    const t = s.hit(x, y);
    if (t < 0) return;
    const letter = letters.find((l) => l.pieces.includes(s.pieceOf[t]));
    if (letter) s.shatter(letter.pieces, x, y); // mid-flight too: they're thrown again
  };

  // Where there's no hover (phones), a couple of chips once, when the name comes into view.
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting || matchMedia("(hover: hover)").matches) return;
      seen.disconnect();
      setTimeout(() => {
        if (!run()) return;
        const pick = () => letters[Math.floor(Math.random() * letters.length)];
        chip(pick());
        setTimeout(() => shatter && chip(pick()), 350);
      }, 1200);
    },
    { threshold: 1 },
  );
  seen.observe(el);

  el.classList.add("select-none");
  el.style.cursor = CURSOR;
  el.style.touchAction = "manipulation";
  el.addEventListener("pointerenter", onEnter);
  el.addEventListener("pointerleave", onLeave);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerdown", onDown);
  addEventListener("resize", stop);
  addEventListener("scroll", stop, { passive: true });

  return () => {
    stop();
    seen.disconnect();
    el.removeEventListener("pointerenter", onEnter);
    el.removeEventListener("pointerleave", onLeave);
    el.removeEventListener("pointermove", onMove);
    el.removeEventListener("pointerdown", onDown);
    removeEventListener("resize", stop);
    removeEventListener("scroll", stop);
    canvas.remove();
  };
}
