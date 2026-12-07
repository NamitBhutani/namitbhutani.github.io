// The profile photo as a comic-book print, reached through a short multiverse glitch.
//
// Hovering the photo (a tap on touch screens) glitches it into a four-colour print and
// leaves it there; leaving glitches it back. Built from the Spider-Verse comp breakdowns:
//  - the photo keeps its own tones and detail (flattening a real photo into comic colour
//    reads as an oil painting); the print is a texture over it: halftone dots through the
//    midtones, diagonal lines in the shadows;
//  - misregistration: red and blue sit off register, so edges pick up a coloured rim, as
//    on a misprinted page;
//  - the glitch, held on twos and threes like the films' animation: slices jump sideways
//    and cross from photo to print one by one, and the colour plates drift off register.
//    As in Imageworks' glitch (the same subject seen through other cameras, each with its
//    own look), a block (two near the peak) shows the face through another camera (in
//    close, turned, mirrored) in the other universe's look, sometimes through a single
//    colour plate. Now and then a slice flashes another palette.
//
// Nothing runs until the first hover or tap: then one WebGL2 context, one texture, and a
// frame drawn only for each glitch step. With reduced motion the photo switches with no
// glitch.

const VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D uImg;
uniform vec2 uRes;     // canvas size, device px
uniform vec4 uCrop;    // image uv = uCrop.xy + q * uCrop.zw (object-fit: cover)
uniform float uCell;   // halftone cell, device px
uniform float uPx;     // one CSS px in device px
uniform float uMix;    // 0 photo .. 1 print
uniform float uGlitch; // 0 .. 1
uniform float uSeed;   // changes each time the glitch pattern changes
out vec4 outColor;


float h1(float n) { return fract(sin(n * 127.1 + 0.37) * 43758.5453); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Where the face is in headshot.jpg (texture uv, y up): the other cameras look here.
const vec2 FACE = vec2(0.57, 0.58);

// The camera a glitch block is seen through; identity elsewhere. Dots and lines stay on the
// screen's own grid, as the films' halftones did; only the photo underneath moves.
vec2 gMid = vec2(0.5);
float gZoom = 1.0, gRot = 0.0, gFlip = 1.0;
vec2 cam(vec2 q) {
  vec2 d = q - gMid;
  d.x *= gFlip;
  float c = cos(gRot), s = sin(gRot);
  return gMid + mat2(c, s, -s, c) * d / gZoom;
}

vec3 src(vec2 q) { return texture(uImg, uCrop.xy + clamp(cam(q), 0.0, 1.0) * uCrop.zw).rgb; }
// The photo without its finest detail: comic tones are drawn from shapes, not pores.
vec3 soft(vec2 q) { return texture(uImg, uCrop.xy + clamp(cam(q), 0.0, 1.0) * uCrop.zw, 1.2).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

// Halftone dot coverage at pixel p: a grid at angle ang, each dot sized by the tone at its
// centre (dark between lo and hi), scaled by size.
float dots(vec2 p, float ang, float lo, float hi, float size) {
  float c = cos(ang), s = sin(ang);
  mat2 R = mat2(c, s, -s, c);
  vec2 g = R * p;
  float cell = uCell * size;
  vec2 centre = (floor(g / cell) + 0.5) * cell;
  float l = luma(soft(transpose(R) * centre / uRes));
  float r = sqrt(smoothstep(hi, lo, l)) * cell * 0.62;
  float aa = 0.6 * uPx;
  return 1.0 - smoothstep(r - aa, r + aa, length(g - centre));
}

// Parallel ink lines at angle ang, each as wide as amount (0..1) of the period.
float hatch(vec2 p, float ang, float per, float amount) {
  float t = dot(p, vec2(-sin(ang), cos(ang)));
  float d = abs(fract(t / per) - 0.5) * per;
  float w = amount * per * 0.5;
  float aa = 0.6 * uPx;
  return amount <= 0.0 ? 0.0 : 1.0 - smoothstep(w - aa, w + aa, d);
}

float edges(vec2 q) {
  vec2 e = vec2(1.3 * uPx) / uRes;
  float gx = luma(soft(q + vec2(e.x, 0.0))) - luma(soft(q - vec2(e.x, 0.0)));
  float gy = luma(soft(q + vec2(0.0, e.y))) - luma(soft(q - vec2(0.0, e.y)));
  return smoothstep(0.12, 0.26, length(vec2(gx, gy)));
}

// The photo with its red and blue plates off register by split CSS px.
vec3 misprint(vec2 q, float split) {
  vec2 off = vec2(1.0, -0.55) * uPx * split / uRes;
  return vec3(src(q + off).r, src(q).g, src(q - off).b);
}

// The held print: the real photo, a touch punchier, a little off register, with dots through
// the midtones and diagonal lines in the shadows.
vec3 print(vec2 q, float g) {
  vec2 p = q * uRes;
  vec3 col = misprint(q, 1.1 + g * 7.0);
  float l = luma(col);
  col = clamp(mix(vec3(l), col, 1.25) * 1.04, 0.0, 1.0);
  float d = dots(p, radians(22.0), 0.11, 0.66, 1.0);
  col = mix(col, col * 0.45, d * 0.65);
  float k = hatch(p, radians(45.0), uCell * 0.8, smoothstep(0.34, 0.06, luma(soft(q))) * 0.7);
  return mix(col, col * 0.3, k * 0.75);
}

void main() {
  vec2 q = gl_FragCoord.xy / uRes;
  float g = uGlitch;
  if (g <= 0.0) {
    outColor = vec4(uMix > 0.5 ? print(q, 0.0) : misprint(q, 0.0), 1.0);
    return;
  }

  // Slices of varying height jump sideways.
  float rows = 5.0 + floor(h1(uSeed) * 12.0);
  float band = floor(q.y * rows);
  if (h2(vec2(band, uSeed)) < g * 0.75)
    q.x += (h2(vec2(band, uSeed + 7.0)) - 0.5) * 0.3 * g;

  // Which universe each slice is in: slices cross over one by one as uMix rises.
  bool inPrint = h2(vec2(band, 0.5 + floor(uSeed * 0.5))) < uMix;

  // A block (two near the peak) is another camera on the same face, as in the films' glitch:
  // in close, turned or mirrored, and seen in the other universe's look, sometimes through
  // a single colour plate.
  float tint = 0.0;
  for (int i = 0; i < 2; i++) {
    float s = uSeed + float(i) * 17.0;
    if (g < (i == 0 ? 0.3 : 0.65)) break;
    vec2 lo = vec2(h1(s + 1.0), h1(s + 2.0)) * 0.65;
    vec2 size = 0.15 + vec2(h1(s + 3.0), h1(s + 4.0)) * (i == 0 ? 0.4 : 0.25);
    if (all(greaterThan(q, lo)) && all(lessThan(q, lo + size))) {
      gMid = FACE + (vec2(h1(s + 5.0), h1(s + 6.0)) - 0.5) * 0.2;
      gZoom = 1.0 + h1(s + 7.0) * 1.2;
      gRot = (h1(s + 8.0) - 0.5) * 0.4;
      gFlip = h1(s + 9.0) < 0.25 ? -1.0 : 1.0;
      inPrint = !inPrint;
      tint = h1(s + 10.0) < 0.4 ? (h1(s + 11.0) < 0.6 ? 1.0 : 2.0) : 0.0;
      band += 31.0 * float(i + 1);
    }
  }

  // The colour plates drift off register with the glitch.
  vec3 col = inPrint ? print(q, g) : misprint(q, g * 6.0);
  if (tint > 0.0)
    col = mix(col, (tint < 1.5 ? vec3(1.0, 0.24, 0.6) : vec3(0.2, 0.9, 1.0)) * luma(col) * 1.4, 0.6);

  // A few slices flash another universe's palette: magenta, or now and then cyan.
  float flash = h2(vec2(band, uSeed + 3.0));
  if (flash > 1.0 - g * 0.14) {
    float l = luma(col);
    col = h2(vec2(band, uSeed + 5.0)) < 0.7
      ? mix(vec3(0.16, 0.02, 0.32), vec3(1.0, 0.24, 0.6), smoothstep(0.15, 0.85, l))
      : mix(vec3(0.02, 0.06, 0.16), vec3(0.2, 0.9, 1.0), smoothstep(0.15, 0.85, l));
    col = mix(col, vec3(0.2, 0.95, 0.9), step(0.88, l));
  }
  outColor = vec4(col, 1.0);
}`;


const FRAME = 1 / 24; // the glitch is held on twos and threes of a 24 fps film
const IN = 0.85; // s, photo to print
const OUT = 0.55; // s, print to photo

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function setupComicPhoto(): () => void {
  const host = document.querySelector<HTMLElement>("[data-comic]");
  const img = host?.querySelector("img");
  if (!host || !img) return () => {};
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let canvas: HTMLCanvasElement | null = null;
  let gl: WebGL2RenderingContext | null = null;
  let u: Record<string, WebGLUniformLocation | null> = {};
  let failed = false;
  let target = 0; // where we're heading: 0 photo, 1 print
  let mix = 0;
  let from = 0, start = 0, timer = 0, seed = 1;

  const init = (): boolean => {
    if (gl) return true;
    if (failed || !img.complete || !img.naturalWidth) return false;
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.className = "comic-canvas";
    gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true });
    if (!gl) return !(failed = true);
    const shader = (type: number, code: string) => {
      const s = gl!.createShader(type)!;
      gl!.shaderSource(s, code);
      gl!.compileShader(s);
      if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) console.warn(gl!.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return !(failed = true);
    gl.useProgram(prog);
    for (const name of ["uImg", "uRes", "uCrop", "uCell", "uPx", "uMix", "uGlitch", "uSeed"])
      u[name] = gl.getUniformLocation(prog, name);
    gl.bindVertexArray(gl.createVertexArray());

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(u.uImg, 0);
    host.append(canvas);
    return true;
  };

  const draw = (glitch: number) => {
    if (!gl || !canvas) return;
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    const w = img.clientWidth, h = img.clientHeight;
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    // object-fit: cover, centred
    const ia = img.naturalWidth / img.naturalHeight, ba = w / h;
    const sx = ia > ba ? ba / ia : 1, sy = ia > ba ? 1 : ia / ba;
    gl.uniform2f(u.uRes, W, H);
    gl.uniform4f(u.uCrop, (1 - sx) / 2, (1 - sy) / 2, sx, sy);
    // About 60 dots across the photo, never under 3 CSS px.
    gl.uniform1f(u.uCell, Math.max(3, w / 60) * dpr);
    gl.uniform1f(u.uPx, dpr);
    gl.uniform1f(u.uMix, mix);
    gl.uniform1f(u.uGlitch, glitch);
    gl.uniform1f(u.uSeed, seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const show = (on: boolean) => {
    if (canvas) canvas.style.opacity = on ? "1" : "0";
  };

  const step = () => {
    timer = 0;
    const length = target ? IN : OUT;
    const t = (performance.now() - start) / 1000 / length;
    if (still || t >= 1) {
      mix = target;
      seed += 1;
      if (target) draw(0);
      show(target === 1);
      return;
    }
    // A new glitch pattern every two or three frames; it swells and dies away while the
    // slices cross over into the new state.
    mix = from + (target - from) * smooth(0.2, 0.8, t);
    seed = Math.floor(Math.random() * 1000) + 1;
    const swell = smooth(0, 0.25, t) * (1 - smooth(0.65, 1, t));
    draw((target ? 1 : 0.75) * swell * (0.8 + 0.2 * Math.random()));
    show(true);
    timer = window.setTimeout(step, (Math.random() < 0.6 ? 2 : 3) * FRAME * 1000);
  };

  const go = (to: number) => {
    if (to === target) return;
    if (!init()) return;
    target = to;
    from = mix;
    start = performance.now();
    if (!timer) step();
  };

  let lastPointer = "mouse";
  const onDown = (e: PointerEvent) => (lastPointer = e.pointerType);
  const onEnter = (e: PointerEvent) => e.pointerType === "mouse" && go(1);
  const onLeave = (e: PointerEvent) => e.pointerType === "mouse" && go(0);
  const onClick = () => lastPointer !== "mouse" && go(target ? 0 : 1);
  const onResize = () => target && !timer && draw(0);

  host.addEventListener("pointerdown", onDown);
  host.addEventListener("pointerenter", onEnter);
  host.addEventListener("pointerleave", onLeave);
  host.addEventListener("click", onClick);
  addEventListener("resize", onResize);
  return () => {
    clearTimeout(timer);
    host.removeEventListener("pointerdown", onDown);
    host.removeEventListener("pointerenter", onEnter);
    host.removeEventListener("pointerleave", onLeave);
    host.removeEventListener("click", onClick);
    removeEventListener("resize", onResize);
    canvas?.remove();
  };
}
