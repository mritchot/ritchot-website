/**
 * Suminagashi hero island — real-time ink dissolution.
 * Handwritten WebGL2 stable-fluids sim (no dependencies): a velocity field
 * and a dye field; semi-Lagrangian advection, Jacobi pressure projection,
 * gaussian splats for pours and pointer traces, slow wandering stirrers for
 * the ambient current. Dye composites as PIGMENT, not light: Beer–Lambert
 * absorption over the washi ground in light mode, matte screen-blend of pale
 * ink over sumi in dark — the difference between ink and neon smoke.
 *
 * Idle loop: autonomous pours every 1.8–4.6 s, uniformly anywhere in the
 * field (the content panels alone carry legibility), multi-hue from live
 * tokens via a shuffle bag. Taps pour; pointer traces pour ink and impart
 * velocity; both push the scheduler back. On coarse-pointer devices the
 * dye dissolves more slowly — no hover exists to stir the water, so the
 * pours carry the life. Theme changes retint the existing dye in a single
 * frame via a least-squares matrix in density space.
 *
 * Display: the composite pass draws the field as text. Each fragment finds
 * its character cell, reads the dye once at the cell's centre, and keeps
 * the pixel of a symbol (space . : - = + * # % @, by ink density) taken
 * from a glyph texture drawn once from the site's mono face. The symbol
 * carries the cell's own pigment colour. No readback, no extra canvas.
 *
 * Discipline: mount after load+idle, crossfade in over the plain ground,
 * DPR ≤ 2, pause when hidden or off-view (wake() recomputes visibility),
 * adaptive degrade for slow renderers, aria-hidden canvas. No-JS, reduced
 * motion, script failure, missing float-render support, and lost GL
 * contexts all simply keep the typographic page.
 */

interface Palette {
  dark: boolean;
  ground: [number, number, number];
  inks: Array<{ vec: [number, number, number] }>;
}

const VERT = `#version 300 es
layout(location=0) in vec2 p;
out vec2 uv;
void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = {
  advect: `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D u_src; uniform sampler2D u_vel;
uniform float u_dt; uniform float u_diss;
void main(){
  vec2 back = uv - u_dt * texture(u_vel, uv).xy;
  o = texture(u_src, back) * u_diss;
}`,
  splat: `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D u_src;
uniform vec2 u_point; uniform vec3 u_value; uniform float u_radius; uniform float u_aspect;
void main(){
  vec2 d = uv - u_point; d.x *= u_aspect;
  vec3 base = texture(u_src, uv).xyz;
  o = vec4(base + u_value * exp(-dot(d, d) / u_radius), 1.0);
}`,
  divergence: `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D u_vel; uniform vec2 u_texel;
void main(){
  float l = texture(u_vel, uv - vec2(u_texel.x, 0.0)).x;
  float r = texture(u_vel, uv + vec2(u_texel.x, 0.0)).x;
  float b = texture(u_vel, uv - vec2(0.0, u_texel.y)).y;
  float t = texture(u_vel, uv + vec2(0.0, u_texel.y)).y;
  o = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}`,
  pressure: `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D u_prs; uniform sampler2D u_div; uniform vec2 u_texel;
void main(){
  float l = texture(u_prs, uv - vec2(u_texel.x, 0.0)).x;
  float r = texture(u_prs, uv + vec2(u_texel.x, 0.0)).x;
  float b = texture(u_prs, uv - vec2(0.0, u_texel.y)).x;
  float t = texture(u_prs, uv + vec2(0.0, u_texel.y)).x;
  float d = texture(u_div, uv).x;
  o = vec4((l + r + b + t - d) * 0.25, 0.0, 0.0, 1.0);
}`,
  gradient: `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D u_prs; uniform sampler2D u_vel; uniform vec2 u_texel;
void main(){
  float l = texture(u_prs, uv - vec2(u_texel.x, 0.0)).x;
  float r = texture(u_prs, uv + vec2(u_texel.x, 0.0)).x;
  float b = texture(u_prs, uv - vec2(0.0, u_texel.y)).x;
  float t = texture(u_prs, uv + vec2(0.0, u_texel.y)).x;
  vec2 v = texture(u_vel, uv).xy - 0.5 * vec2(r - l, t - b);
  o = vec4(v, 0.0, 1.0);
}`,
  composite: `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D u_dye; uniform sampler2D u_glyphs;
uniform vec3 u_ground; uniform int u_dark;
uniform vec2 u_cell; uniform vec2 u_res; uniform float u_count;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 pigment(vec3 D){
  return u_dark == 1 ? 1.0 - (1.0 - u_ground) * exp(-D) : u_ground * exp(-D);
}
void main(){
  // the dye is read once per character cell, at the cell's centre
  vec2 cell = floor(gl_FragCoord.xy / u_cell);
  vec3 ink = pigment(max(texture(u_dye, (cell + 0.5) * u_cell / u_res).rgb, 0.0));
  vec3 d = abs(ink - u_ground);
  float amount = clamp(max(d.r, max(d.g, d.b)) * 1.3, 0.0, 1.0);
  // ramp position: 0 is a blank cell; any visible ink gets at least a dot
  float g = amount < 0.06 ? 0.0 : max(1.0, floor(amount * (u_count - 1.0) + 0.5));
  vec2 f = fract(gl_FragCoord.xy / u_cell);
  float mask = texture(u_glyphs, vec2((g + f.x) / u_count, 1.0 - f.y)).a;
  // the symbol carries the cell's ink, deepened so thin washes still read
  vec3 col = mix(u_ground, clamp(u_ground + (ink - u_ground) * 1.7, 0.0, 1.0), mask);
  col += (hash(gl_FragCoord.xy * 0.7) - 0.5) * 0.012; // paper grain, matte
  o = vec4(col, 1.0);
}`,
  retint: `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D u_dye; uniform mat3 u_m;
void main(){
  o = vec4(max(u_m * texture(u_dye, uv).rgb, 0.0), 1.0);
}`,
};

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function cssColor(v: string): [number, number, number] {
  const m = v.trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return [0.5, 0.5, 0.5];
  const n = parseInt(m[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** optical density so that full-strength dye alone reads as the ink color */
function absorbance(c: [number, number, number], dark: boolean): [number, number, number] {
  const f = (x: number): number =>
    dark ? -Math.log(1 - clamp01(x) * 0.92) : -Math.log(Math.max(x, 0.03));
  // in light mode a channel the ink reflects fully should not absorb at all
  return [f(c[0]), f(c[1]), f(c[2])];
}

type Vec3 = [number, number, number];

/**
 * Least-squares 3×3 matrix mapping the old palette's five pigment density
 * vectors onto the new palette's. Dye mixes additively in density space,
 * so the same matrix retints any mixture consistently — the field can
 * change modes in a single frame without losing its composition.
 * Returns a column-major mat3, or null if the fit is degenerate.
 */
function retintMatrix(from: Vec3[], to: Vec3[]): Float32Array | null {
  const G: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const B: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < from.length; i++) {
    const f = from[i]!;
    const t = to[i]!;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) G[r]![c] += f[r]! * f[c]!;
      B[r]![0] += f[r]! * t[0]!;
      B[r]![1] += f[r]! * t[1]!;
      B[r]![2] += f[r]! * t[2]!;
    }
  }
  const det = (m: number[][]): number =>
    m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) -
    m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) +
    m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!);
  const d = det(G);
  if (Math.abs(d) < 1e-9) return null;

  // solve G·w = b per output channel via Cramer's rule; rows of M are the w's
  const m = new Float32Array(9);
  for (let ch = 0; ch < 3; ch++) {
    const b = [B[0]![ch]!, B[1]![ch]!, B[2]![ch]!];
    for (let k = 0; k < 3; k++) {
      const Gk = G.map((row, r) => row.map((v, c) => (c === k ? b[r]! : v)));
      // column-major: element (row=ch, col=k) lands at k*3 + ch
      m[k * 3 + ch] = det(Gk) / d;
    }
  }
  return m;
}

export function mountSuminagashi(host: HTMLElement): void {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  if (still.matches) return; // turned on while this module was loading
  const canvas = document.createElement('canvas');
  canvas.className = 'sumi';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
  });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return; // the plain page remains

  // --- tiny GL toolkit ---
  const quad = gl.createVertexArray();
  gl.bindVertexArray(quad);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function program(fs: string): WebGLProgram {
    const compile = (type: number, src: string): WebGLShader => {
      const sh = gl!.createShader(type)!;
      gl!.shaderSource(sh, src);
      gl!.compileShader(sh);
      if (!gl!.getShaderParameter(sh, gl!.COMPILE_STATUS)) {
        throw new Error(gl!.getShaderInfoLog(sh) ?? 'shader');
      }
      return sh;
    };
    const p = gl!.createProgram()!;
    gl!.attachShader(p, compile(gl!.VERTEX_SHADER, VERT));
    gl!.attachShader(p, compile(gl!.FRAGMENT_SHADER, fs));
    gl!.linkProgram(p);
    if (!gl!.getProgramParameter(p, gl!.LINK_STATUS)) throw new Error('link');
    return p;
  }

  interface Field {
    tex: WebGLTexture;
    fbo: WebGLFramebuffer;
    w: number;
    h: number;
  }

  function field(w: number, h: number, internal: number): Field {
    const tex = gl!.createTexture()!;
    gl!.bindTexture(gl!.TEXTURE_2D, tex);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    gl!.texStorage2D(gl!.TEXTURE_2D, 1, internal, w, h);
    const fbo = gl!.createFramebuffer()!;
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo);
    gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  function drop(f: Field): void {
    gl!.deleteTexture(f.tex);
    gl!.deleteFramebuffer(f.fbo);
  }

  const P = {
    advect: program(FRAG.advect),
    splat: program(FRAG.splat),
    divergence: program(FRAG.divergence),
    pressure: program(FRAG.pressure),
    gradient: program(FRAG.gradient),
    composite: program(FRAG.composite),
    retint: program(FRAG.retint),
  };
  // uniform locations are fixed after link: resolve each (program, name) once,
  // not per frame
  const uloc = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  const U = (p: WebGLProgram, n: string): WebGLUniformLocation | null => {
    let locs = uloc.get(p);
    if (!locs) {
      locs = new Map();
      uloc.set(p, locs);
    }
    let loc = locs.get(n);
    if (loc === undefined) {
      loc = gl!.getUniformLocation(p, n);
      locs.set(n, loc);
    }
    return loc;
  };

  function draw(target: Field | null): void {
    if (target) {
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, target.fbo);
      gl!.viewport(0, 0, target.w, target.h);
    } else {
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
      gl!.viewport(0, 0, canvas.width, canvas.height);
    }
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  function bind(unit: number, tex: WebGLTexture): void {
    gl!.activeTexture(gl!.TEXTURE0 + unit);
    gl!.bindTexture(gl!.TEXTURE_2D, tex);
  }

  // --- fields (sim resolution independent of display resolution) ---
  // touch devices have no hover trace to keep the water alive, so the
  // autonomous pours dissolve more slowly there
  const COARSE = matchMedia('(pointer: coarse)').matches;
  const DYE_DISS = COARSE ? 0.9992 : 0.998;

  let jacobiN = 20;
  let simW = 176;
  let simH = 104;
  let dyeW = 416;
  let dyeH = 248;
  let vel0 = field(simW, simH, gl.RG16F);
  let vel1 = field(simW, simH, gl.RG16F);
  let prs0 = field(simW, simH, gl.R16F);
  let prs1 = field(simW, simH, gl.R16F);
  let div = field(simW, simH, gl.R16F);
  let dye0 = field(dyeW, dyeH, gl.RGBA16F);
  let dye1 = field(dyeW, dyeH, gl.RGBA16F);

  const swapV = (): void => { const t = vel0; vel0 = vel1; vel1 = t; };
  const swapP = (): void => { const t = prs0; prs0 = prs1; prs1 = t; };
  const swapD = (): void => { const t = dye0; dye0 = dye1; dye1 = t; };

  // --- palette from live tokens: five pigments per mode, drawn evenly ---
  function readPalette(): Palette {
    const cs = getComputedStyle(host);
    // a forced theme overrides the system preference
    const forced = document.documentElement.dataset.theme;
    const dark = forced
      ? forced === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    const v = (name: string): [number, number, number] =>
      cssColor(cs.getPropertyValue(name).trim());
    const pigment = (token: string): Palette['inks'][number] => ({
      vec: absorbance(v(token), dark),
    });
    // the hero's accent flips with the mode; the opposite accent and
    // murasaki (hero pigment only) round out the set
    return {
      dark,
      ground: v('--ground'),
      inks: [
        pigment('--ink'),
        pigment('--hero-accent'),
        pigment(dark ? '--ai' : '--vermilion'),
        pigment('--signal'),
        pigment('--murasaki'),
      ],
    };
  }
  let palette = readPalette();

  // shuffle-bag: every five pours use each pigment exactly once — even by
  // construction, never streaky
  let bag: number[] = [];
  function pickInk(): [number, number, number] {
    if (bag.length === 0) {
      bag = [0, 1, 2, 3, 4];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = bag[i]!; bag[i] = bag[j]!; bag[j] = t;
      }
    }
    return palette.inks[bag.pop()!]!.vec;
  }

  // --- state ---
  let width = 0;
  let height = 0;
  let aspect = 1;
  let raf = 0;
  let active = true;
  let dead = false; // set by stop(): the sim never restarts
  let onScreen = true;
  let last = 0;
  let frameEma = 16;
  let degraded = 0;
  let ready = false;
  let pointer: { id: number; x: number; y: number; t: number } | null = null;
  let nextPourAt = 0;

  interface ActivePour {
    x: number;
    y: number;
    r: number;
    vec: [number, number, number];
    until: number;
    life: number;
    spin: number;
    step: number;
  }
  const activePours: ActivePour[] = [];

  function resize(): void {
    const rect = host.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    aspect = width / Math.max(height, 1);
    buildGlyphs(dpr);
    // a new size clears the canvas to opaque black, and the observer runs
    // after the frame's draw, so draw again before the frame paints
    compositeNow();
  }

  // --- glyphs: the ramp drawn once into a texture, one cell per symbol, at
  // device pixels so each fragment maps to exactly one texel ---
  const RAMP = ' .:-=+*#%@';
  const glyphTex = gl.createTexture()!;
  let cellW = 1;
  let cellH = 1;
  function buildGlyphs(dpr: number): void {
    // one fine grid at every width, the density ScholaVal's hero uses
    const fontPx = 7;
    cellW = Math.max(4, Math.round(fontPx * 0.6 * dpr));
    cellH = Math.max(8, Math.round(fontPx * 1.2 * dpr));
    const c = document.createElement('canvas');
    c.width = cellW * RAMP.length;
    c.height = cellH;
    const x = c.getContext('2d');
    if (!x) return;
    x.font = `400 ${fontPx * dpr}px 'IBM Plex Mono', ui-monospace, Menlo, monospace`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillStyle = '#fff';
    for (let i = 0; i < RAMP.length; i++) x.fillText(RAMP[i]!, (i + 0.5) * cellW, cellH / 2);
    gl!.bindTexture(gl!.TEXTURE_2D, glyphTex);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.NEAREST);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.NEAREST);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, c);
  }

  // --- passes ---
  function splat(target0: Field, target1: Field, x: number, y: number, vec: [number, number, number], radius: number): Field {
    gl!.useProgram(P.splat);
    bind(0, target0.tex);
    gl!.uniform1i(U(P.splat, 'u_src'), 0);
    gl!.uniform2f(U(P.splat, 'u_point'), x, y);
    gl!.uniform3f(U(P.splat, 'u_value'), vec[0], vec[1], vec[2]);
    gl!.uniform1f(U(P.splat, 'u_radius'), radius);
    gl!.uniform1f(U(P.splat, 'u_aspect'), aspect);
    draw(target1);
    return target1;
  }

  const splatV = (x: number, y: number, fx: number, fy: number, radius: number): void => {
    splat(vel0, vel1, x, y, [fx, fy, 0], radius);
    swapV();
  };
  const splatD = (x: number, y: number, vec: [number, number, number], radius: number): void => {
    splat(dye0, dye1, x, y, vec, radius);
    swapD();
  };

  function step(dt: number, now: number): void {
    // ambient current: three slow wandering stirrers (invisible) — enough
    // circulation to stretch blooms into tendrils over tens of seconds
    const t = now * 0.001;
    for (let i = 0; i < 3; i++) {
      const ph = i * 2.1;
      const sx = 0.5 + 0.36 * Math.sin(t * 0.065 + ph) * Math.cos(t * 0.041 + ph * 1.7);
      const sy = 0.5 + 0.32 * Math.cos(t * 0.053 + ph * 0.6);
      const dir = t * (0.16 + i * 0.03) + ph;
      const cur = 0.28 * dt;
      splatV(sx, sy, Math.cos(dir) * cur, Math.sin(dir) * cur, 0.05);
    }

    // ramping pours: dye plus a billow — outward push and a slight swirl so
    // the bloom enters the water like ink, not like an airbrush
    for (let i = activePours.length - 1; i >= 0; i--) {
      const p = activePours[i]!;
      const k = p.step * dt * 60;
      splatD(p.x, p.y, [p.vec[0] * k, p.vec[1] * k, p.vec[2] * k], p.r);
      const age = 1 - Math.max(0, (p.until - now) / p.life);
      const push = 0.4 * dt * (1 - age); // strongest at first contact
      const a = p.spin + age * 2.1;
      splatV(
        p.x + Math.cos(a) * 0.01,
        p.y + Math.sin(a) * 0.01,
        Math.cos(a + 1.7) * push,
        Math.sin(a + 1.7) * push,
        p.r * 3.2,
      );
      if (now > p.until) activePours.splice(i, 1);
    }

    // velocity advection
    gl!.useProgram(P.advect);
    bind(0, vel0.tex); bind(1, vel0.tex);
    gl!.uniform1i(U(P.advect, 'u_src'), 0);
    gl!.uniform1i(U(P.advect, 'u_vel'), 1);
    gl!.uniform1f(U(P.advect, 'u_dt'), dt);
    gl!.uniform1f(U(P.advect, 'u_diss'), Math.pow(0.997, dt * 60));
    draw(vel1); swapV();

    // projection
    gl!.useProgram(P.divergence);
    bind(0, vel0.tex);
    gl!.uniform1i(U(P.divergence, 'u_vel'), 0);
    gl!.uniform2f(U(P.divergence, 'u_texel'), 1 / simW, 1 / simH);
    draw(div);

    gl!.bindFramebuffer(gl!.FRAMEBUFFER, prs0.fbo);
    gl!.clearColor(0, 0, 0, 1); gl!.clear(gl!.COLOR_BUFFER_BIT);
    gl!.useProgram(P.pressure);
    gl!.uniform2f(U(P.pressure, 'u_texel'), 1 / simW, 1 / simH);
    // sampler indices and the div texture are loop-invariant; only the
    // ping-ponged pressure source rebinds per iteration
    gl!.uniform1i(U(P.pressure, 'u_prs'), 0);
    gl!.uniform1i(U(P.pressure, 'u_div'), 1);
    bind(1, div.tex);
    for (let i = 0; i < jacobiN; i++) {
      bind(0, prs0.tex);
      draw(prs1); swapP();
    }

    gl!.useProgram(P.gradient);
    bind(0, prs0.tex); bind(1, vel0.tex);
    gl!.uniform1i(U(P.gradient, 'u_prs'), 0);
    gl!.uniform1i(U(P.gradient, 'u_vel'), 1);
    gl!.uniform2f(U(P.gradient, 'u_texel'), 1 / simW, 1 / simH);
    draw(vel1); swapV();

    // dye advection + dissolution
    gl!.useProgram(P.advect);
    bind(0, dye0.tex); bind(1, vel0.tex);
    gl!.uniform1i(U(P.advect, 'u_src'), 0);
    gl!.uniform1i(U(P.advect, 'u_vel'), 1);
    gl!.uniform1f(U(P.advect, 'u_dt'), dt);
    gl!.uniform1f(U(P.advect, 'u_diss'), Math.pow(DYE_DISS, dt * 60));
    draw(dye1); swapD();

    compositeNow();
  }

  // composite to screen; also called directly on a theme flip so the field
  // changes clothes in the same frame as the page, even between rAF ticks
  function compositeNow(): void {
    if (canvas.width === 0 || canvas.height === 0) return;
    gl!.useProgram(P.composite);
    bind(0, dye0.tex);
    bind(1, glyphTex);
    gl!.uniform1i(U(P.composite, 'u_dye'), 0);
    gl!.uniform1i(U(P.composite, 'u_glyphs'), 1);
    gl!.uniform3f(U(P.composite, 'u_ground'), palette.ground[0], palette.ground[1], palette.ground[2]);
    gl!.uniform1i(U(P.composite, 'u_dark'), palette.dark ? 1 : 0);
    gl!.uniform2f(U(P.composite, 'u_cell'), cellW, cellH);
    gl!.uniform2f(U(P.composite, 'u_res'), canvas.width, canvas.height);
    gl!.uniform1f(U(P.composite, 'u_count'), RAMP.length);
    draw(null);
  }

  // --- pour scheduler: the field is never still ---
  let groundSeen = '';
  function schedulePour(now: number): void {
    // belt to the media-listener's braces: some environments swap the color
    // scheme without dispatching the change event
    const g = getComputedStyle(host).getPropertyValue('--ground').trim();
    if (groundSeen && g !== groundSeen) refreshPalette();
    groundSeen = g;
    // pours land anywhere — including directly behind the content panels
    // (the panels alone carry legibility)
    pourAt(Math.random(), Math.random(), now);
    nextPourAt = now + 1800 + Math.random() * 2800;
  }

  function pourAt(x: number, y: number, now: number): void {
    const strength = (1 + Math.random()) * 0.065;
    const vec = pickInk();
    const life = 1100 + Math.random() * 1100;
    activePours.push({
      x, y,
      r: 0.0022 + Math.random() * 0.005, // dense core; advection does the spreading
      vec: [vec[0] * strength, vec[1] * strength, vec[2] * strength],
      until: now + life,
      life,
      spin: Math.random() * Math.PI * 2,
      step: 1,
    });
  }

  // --- loop ---
  function loop(now: number): void {
    raf = 0;
    if (!active) return;
    const dt = Math.min(Math.max((now - last) / 1000, 0.006), 0.033);
    last = now;

    frameEma = frameEma * 0.95 + Math.min(now - (loopPrev || now), 50) * 0.05;
    loopPrev = now;
    if (frameEma > 24 && degraded < 2) degrade();

    if (now >= nextPourAt) schedulePour(now);
    step(dt, now);

    if (!ready && activePours.length > 0) {
      ready = true;
      canvas.classList.add('ready');
    }
    raf = requestAnimationFrame(loop);
  }
  let loopPrev = 0;

  function degrade(): void {
    // step the WHOLE pipeline down, not just the dye: software renderers
    // (no real GPU) must reach sub-50ms frames quickly or the page pays
    // for the art in main-thread time
    degraded++;
    frameEma = 16;
    jacobiN = degraded >= 2 ? 8 : 12;
    dyeW = Math.max(104, dyeW >> 1);
    dyeH = Math.max(62, dyeH >> 1);
    const nd0 = field(dyeW, dyeH, gl!.RGBA16F);
    const nd1 = field(dyeW, dyeH, gl!.RGBA16F);
    // carry the current dye across
    gl!.useProgram(P.splat);
    bind(0, dye0.tex);
    gl!.uniform1i(U(P.splat, 'u_src'), 0);
    gl!.uniform2f(U(P.splat, 'u_point'), -9, -9);
    gl!.uniform3f(U(P.splat, 'u_value'), 0, 0, 0);
    gl!.uniform1f(U(P.splat, 'u_radius'), 1);
    gl!.uniform1f(U(P.splat, 'u_aspect'), 1);
    draw(nd0);
    // free the replaced GPU allocations now — GC of the JS wrappers is too
    // late for exactly the machines that reach this path
    drop(dye0); drop(dye1);
    dye0 = nd0; dye1 = nd1;
    if (degraded >= 2) {
      // velocity re-establishes from the stirrers within a couple of pours
      for (const f of [vel0, vel1, prs0, prs1, div]) drop(f);
      simW = Math.max(88, simW >> 1);
      simH = Math.max(52, simH >> 1);
      vel0 = field(simW, simH, gl!.RG16F);
      vel1 = field(simW, simH, gl!.RG16F);
      prs0 = field(simW, simH, gl!.R16F);
      prs1 = field(simW, simH, gl!.R16F);
      div = field(simW, simH, gl!.R16F);
    }
  }

  function wake(): void {
    if (dead) return;
    if (document.visibilityState === 'visible' && onScreen) {
      active = true;
      if (!raf) {
        last = performance.now();
        loopPrev = 0;
        raf = requestAnimationFrame(loop);
      }
    }
  }
  function sleep(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  // --- interaction: taps pour, traces pour and stir ---
  let strokeInk = palette.inks[0]!.vec;
  host.addEventListener(
    'pointerdown',
    (e) => {
      if (dead) return;
      const rect = host.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = 1 - (e.clientY - rect.top) / rect.height;
      const now = performance.now();
      pourAt(x, y, now);
      nextPourAt = Math.max(nextPourAt, now + 2600);
      wake();
    },
    { passive: true },
  );
  host.addEventListener(
    'pointermove',
    (e) => {
      if (dead) return;
      const rect = host.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = 1 - (e.clientY - rect.top) / rect.height;
      const now = performance.now();
      if (pointer && (now - pointer.t > 400 || e.pointerId !== pointer.id)) {
        strokeInk = pickInk(); // a new stroke draws the next pigment from the bag
        pointer = null; // and is measured from its own first position
      }
      if (pointer) {
        const dx = x - pointer.x;
        const dy = y - pointer.y;
        const speed = Math.hypot(dx, dy);
        if (speed > 0.001) {
          // brush width sits between a thin stream and a pour's core
          splatD(x, y, [strokeInk[0] * 0.13, strokeInk[1] * 0.13, strokeInk[2] * 0.13], 0.0018);
          splatV(x, y, dx * 2.2, dy * 2.2, 0.006);
          nextPourAt = Math.max(nextPourAt, now + 2600);
        }
      }
      pointer = { id: e.pointerId, x, y, t: now };
      wake();
    },
    { passive: true },
  );
  // leaving the hero, or lifting the finger, ends a stroke however soon the
  // next one starts
  host.addEventListener('pointerleave', () => {
    if (pointer) pointer.t = -Infinity;
  });

  // --- dye reset: degenerate-fit fallback for refreshPalette's retint ---
  function clearDye(): void {
    for (const f of [dye0, dye1]) {
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, f.fbo);
      gl!.clearColor(0, 0, 0, 1);
      gl!.clear(gl!.COLOR_BUFFER_BIT);
    }
    wake();
  }

  // --- lifecycle ---
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && onScreen) wake();
    else { active = false; sleep(); }
  });
  const io = new IntersectionObserver((entries) => {
    // batched transitions arrive oldest-first; only the last reflects now
    onScreen = entries.at(-1)?.isIntersecting ?? true;
    if (onScreen && document.visibilityState === 'visible') wake();
    else { active = false; sleep(); }
  });
  io.observe(host);

  new ResizeObserver(() => { if (!dead) resize(); }).observe(host);

  function refreshPalette(): void {
    if (dead) return;
    const prev = palette;
    palette = readPalette();
    strokeInk = palette.inks[0]!.vec;
    bag = [];
    groundSeen = getComputedStyle(host).getPropertyValue('--ground').trim();

    // instant flip: remap the existing dye into the new
    // palette's density space — the composition survives, recolored, in the
    // same frame the page flips. clearDye stays only as a degenerate-fit
    // fallback.
    const changed = prev.inks.some((ink, i) =>
      ink.vec.some((v, c) => Math.abs(v - palette.inks[i]!.vec[c]!) > 1e-4),
    );
    if (changed) {
      const m = retintMatrix(
        prev.inks.map((ink) => ink.vec),
        palette.inks.map((ink) => ink.vec),
      );
      if (m) {
        gl!.useProgram(P.retint);
        bind(0, dye0.tex);
        gl!.uniform1i(U(P.retint, 'u_dye'), 0);
        gl!.uniformMatrix3fv(U(P.retint, 'u_m'), false, m);
        draw(dye1);
        swapD();
        // a pour still running goes on in the ink it has just been retinted to
        for (const p of activePours) {
          const [a, b, c] = p.vec;
          const at = (ch: number): number =>
            Math.max(0, m[ch]! * a + m[ch + 3]! * b + m[ch + 6]! * c);
          p.vec = [at(0), at(1), at(2)];
        }
      } else {
        activePours.length = 0;
        clearDye();
      }
      compositeNow();
    }
    wake();
  }
  // both flip paths, immediately: the system preference and the theme control
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refreshPalette);
  new MutationObserver(() => refreshPalette()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });

  function stop(): void {
    dead = true; // every wake path checks this: no restart
    active = false;
    io.disconnect();
    sleep();
    canvas.remove(); // the plain page is the resting state
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    stop();
  });
  still.addEventListener('change', () => { if (still.matches) stop(); });

  // --- go ---
  resize();
  // the glyphs are drawn from the site's mono face; redraw them if it was
  // still loading at mount
  if (!document.fonts.check("12px 'IBM Plex Mono'")) {
    document.fonts.load("12px 'IBM Plex Mono'").then(() => { if (!dead) resize(); }, () => {});
  }
  host.appendChild(canvas);
  const t0 = performance.now();
  // seed the field with two quick pours so the reveal is already alive
  schedulePour(t0);
  activePours[0]!.x = 0.42; activePours[0]!.y = 0.55;
  nextPourAt = t0 + 900;
  wake();
}
