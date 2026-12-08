// Note skin: the old-style Pump It Up arrows from sprite sheets (assets/notes/old) — 6 animation frames of
// a 256×256 tap sheet (the five arrows as on the pad: UL / UR at the top, the center, DL / DR at the
// bottom) and a 512×256 hold sheet (five columns DL, UL, C, UR, DR: head, body, tail), drawn on a green
// screen. The green is keyed out here and every arrow is cut out by finding its pixels, so the sheets can
// be swapped for others laid out the same way.
//
//   skin.ready                         true once the sheets are cut
//   skin.tap(g, kind, cx, cy, size, frame)        a tap note (kind: 0 DL, 1 UL, 2 C, 3 UR, 4 DR)
//   skin.hold(g, kind, cx, y0, y1, size, frame)   a hold's body from y0 to y1 and its tail at y1 (draw the
//                                                 head with tap() after)
//   skin.receptor(g, kind, cx, cy, size, glow, press)   the step zone arrow, monotone; glow 0..1 the beat flash
//                                                 (light, pale), press 0..1 the panel pressed (in colour)
//   skin.hit(g, kind, cx, cy, size, age)          a note hit on the lane age s ago: white flash, glow, rays
//   skin.frameAt(t)                               the animation frame for a time (s)
const BASE = new URL('./assets/notes/old/', import.meta.url).href;
const FRAMES = 6;

function load(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
}
// green screen → alpha (with the green spill taken off the edges)
function keyed(im) {
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], gr = p[i + 1], b = p[i + 2], m = Math.max(r, b);
    const greenness = gr - m;            // how much greener than the rest
    if (greenness > 90) p[i + 3] = 0;
    else if (greenness > 30) { p[i + 3] = Math.round(255 * (90 - greenness) / 60); p[i + 1] = m; }
    else if (greenness > 0) p[i + 1] = m + Math.round(greenness * 0.3);
  }
  g.putImageData(d, 0, 0);
  return { c, d };
}
// the solid pieces (4-connected, alpha > 128): their boxes and sizes
function pieces(d, w, h) {
  const lab = new Int32Array(w * h).fill(-1), out = [], st = [];
  for (let s = 0; s < w * h; s++) {
    if (lab[s] >= 0 || d.data[s * 4 + 3] < 128) continue;
    const id = out.length, box = { x0: w, y0: h, x1: 0, y1: 0, n: 0, sx: 0, sy: 0 };
    lab[s] = id; st.push(s);
    while (st.length) {
      const q = st.pop(), x = q % w, y = (q / w) | 0;
      box.n++; box.sx += x; box.sy += y;
      if (x < box.x0) box.x0 = x; if (x > box.x1) box.x1 = x; if (y < box.y0) box.y0 = y; if (y > box.y1) box.y1 = y;
      for (const nb of [q - 1, q + 1, q - w, q + w]) {
        if (nb < 0 || nb >= w * h || lab[nb] >= 0 || d.data[nb * 4 + 3] < 128) continue;
        if ((nb === q - 1 && x === 0) || (nb === q + 1 && x === w - 1)) continue;
        lab[nb] = id; st.push(nb);
      }
    }
    out.push(box);
  }
  return out;
}
// only the arrow itself: the square cut round an arrow takes in bits of the arrows next to it on the sheet
// (their corners reach into it) — every pixel not joined (8-connected, any alpha) to the biggest piece cleared
function isolate(c) {
  const w = c.width, h = c.height, g = c.getContext('2d'), d = g.getImageData(0, 0, w, h), p = d.data;
  const lab = new Int32Array(w * h).fill(-1), sizes = [], st = [];
  for (let s = 0; s < w * h; s++) {
    if (lab[s] >= 0 || !p[s * 4 + 3]) continue;
    const id = sizes.length; let n = 0; lab[s] = id; st.push(s);
    while (st.length) {
      const q = st.pop(), x = q % w, y = (q / w) | 0; n++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const nb = Y * w + X; if (lab[nb] >= 0 || !p[nb * 4 + 3]) continue;
        lab[nb] = id; st.push(nb);
      }
    }
    sizes.push(n);
  }
  if (sizes.length < 2) return c;
  const keep = sizes.indexOf(Math.max(...sizes));
  for (let i = 0; i < w * h; i++) if (lab[i] >= 0 && lab[i] !== keep) p[i * 4 + 3] = 0;
  g.putImageData(d, 0, 0);
  return c;
}
function cut(src, x, y, w, h) {
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  c.getContext('2d').drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return c;
}
// monotone, as the machine's step zone: the coloured body mid grey, the white rings and outline white
function gray(src) {
  const c = cut(src, 0, 0, src.width, src.height), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  // (by whiteness, not brightness: every coloured body the same grey whatever its hue, the white rings and
  // outline white, the dark edge dark)
  for (let i = 0; i < p.length; i += 4) {
    const mn = Math.min(p[i], p[i + 1], p[i + 2]) / 255, mx = Math.max(p[i], p[i + 1], p[i + 2]) / 255;
    const v = Math.min(88 + 167 * Math.pow(mn, 1.2), 255 * mx * 1.15);
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  g.putImageData(d, 0, 0);
  return c;
}
// pale and light: most of the way to white, a little of the colour left (the edge stays dark)
function pale(src, k = 0.62) {
  const c = cut(src, 0, 0, src.width, src.height), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const mx = Math.max(p[i], p[i + 1], p[i + 2]) / 255, kk = k * Math.min(1, mx * 1.6);
    for (let j = 0; j < 3; j++) p[i + j] = p[i + j] + (255 - p[i + j]) * kk;
  }
  g.putImageData(d, 0, 0);
  return c;
}
// the glow around a shape: its blur in blue-white, on a canvas larger by the blur (made with a shadow thrown
// from off the canvas, which every browser draws — ctx.filter isn't everywhere)
function glowOf(src) {
  const B = Math.round(src.width * 0.25), c = document.createElement('canvas');
  c.width = src.width + 4 * B; c.height = src.height + 4 * B;
  const g = c.getContext('2d'), off = c.width * 2;
  g.shadowColor = 'rgba(150,210,255,.9)'; g.shadowBlur = B; g.shadowOffsetX = off;
  g.drawImage(src, 2 * B - off, 2 * B);
  return c;
}
// the shape in white: every pixel nearly white (a trace of its colour), its alpha kept
function whiten(src, keep = 0.1) {
  const c = cut(src, 0, 0, src.width, src.height), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) for (let j = 0; j < 3; j++) p[i + j] = 255 - (255 - p[i + j]) * keep;
  g.putImageData(d, 0, 0);
  return c;
}

export const skin = {
  ready: false,
  taps: [],      // [frame][kind] canvases (square)
  bodies: [],    // [frame][kind] body tiles
  tails: [],     // [frame][kind] tail caps
  recept: [],    // [kind] gray
  lit: [],       // [kind] pale and light (the beat flash)
  white: [],     // [kind] the arrow's shape in white (the hit effect)
  glow: [],      // [kind] its blue-white glow, blurred once here (a shadow blur every frame is costly)
  frameAt: t => ((Math.floor(t * 12) % FRAMES) + FRAMES) % FRAMES,
  tap(g, kind, cx, cy, size, frame = 0) {
    if (!this.ready) return false;
    const im = this.taps[frame % FRAMES][kind];
    g.drawImage(im, cx - size / 2, cy - size / 2, size, size);
    return true;
  },
  hold(g, kind, cx, y0, y1, size, frame = 0) {
    if (!this.ready) return false;
    const f = frame % FRAMES, body = this.bodies[f][kind], tail = this.tails[f][kind];
    const bw = size * body.width / tail.width;   // (the body as wide as on the sheet, by the arrow's size)
    if (y1 > y0) {
      // the body: its tile repeated down (drawn upward from the tail so it meets the tail cleanly)
      const th = bw * body.height / body.width;
      g.save(); g.beginPath(); g.rect(cx - bw / 2, y0, bw, y1 - y0); g.clip();
      for (let y = y1; y > y0 - th; y -= th) g.drawImage(body, cx - bw / 2, y - th, bw, th + 0.5);
      g.restore();
    }
    const tw = size, thh = size * tail.height / tail.width;
    g.drawImage(tail, cx - tw / 2, y1 - thh / 2, tw, thh);
    return true;
  },
  receptor(g, kind, cx, cy, size, glow = 0, press = 0) {
    if (!this.ready) return false;
    const x = cx - size / 2, y = cy - size / 2;
    g.drawImage(this.recept[kind], x, y, size, size);
    g.save();
    if (glow > 0) { g.globalAlpha = Math.min(1, glow); g.drawImage(this.lit[kind], x, y, size, size); }   // the beat: light, pale
    if (press > 0) { g.globalAlpha = Math.min(1, press); g.globalCompositeOperation = 'lighter'; g.drawImage(this.taps[0][kind], x, y, size, size); }   // pressed: lit in colour
    g.restore();
    return true;
  },
  // a note hit on this lane `age` s ago (as on the machine: the arrow lit up white and a little larger, a
  // blue-white glow and a few light rays around it, all gone in HIT_S)
  hit(g, kind, cx, cy, size, age) {
    if (!this.ready || !(age >= 0) || age >= HIT_S) return false;
    const u = age / HIT_S, a = (1 - u) ** 1.6;
    g.save(); g.globalCompositeOperation = 'lighter';
    const R = size * (0.85 + 0.25 * u), halo = g.createRadialGradient(cx, cy, size * 0.15, cx, cy, R);
    halo.addColorStop(0, `rgba(210,240,255,${0.8 * a})`); halo.addColorStop(0.5, `rgba(120,190,255,${0.45 * a})`); halo.addColorStop(1, 'rgba(80,150,255,0)');
    g.fillStyle = halo; g.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    // the rays: thin streaks out from the middle, growing as they fade
    for (const [ang, len, w] of HIT_RAYS) {
      const L = size * len * (0.95 + 0.5 * u), W = size * w;
      g.save(); g.translate(cx, cy); g.rotate(ang);
      const gr = g.createLinearGradient(0, 0, L, 0);
      gr.addColorStop(0, `rgba(255,255,255,${0.95 * a})`); gr.addColorStop(0.4, `rgba(200,230,255,${0.6 * a})`); gr.addColorStop(1, 'rgba(150,200,255,0)');
      g.fillStyle = gr; g.beginPath(); g.moveTo(0, -W); g.lineTo(L, 0); g.lineTo(0, W); g.closePath(); g.fill();
      g.restore();
    }
    g.restore();
    // the arrow in white over the step zone, a little larger
    const s = size * (1.04 + 0.06 * (1 - u)), gl = this.glow[kind], gs = s * gl.width / this.white[kind].width;
    g.save(); g.globalAlpha = Math.min(1, a * 1.3);
    g.drawImage(gl, cx - gs / 2, cy - gs / 2, gs, gs); g.drawImage(this.white[kind], cx - s / 2, cy - s / 2, s, s);
    g.restore();
    return true;
  },
};
export const HIT_S = 0.3;
const HIT_RAYS = [[-0.6, 1.1, 0.04], [0.75, 0.9, 0.035], [2.45, 1.05, 0.04], [-2.3, 0.85, 0.035], [1.65, 0.7, 0.03], [-1.5, 0.75, 0.03]];

export const skinReady = (async () => {
  try {
    const tapIms = await Promise.all(Array.from({ length: FRAMES }, (_, i) => load(BASE + `tap_${i + 1}.png`)));
    const longIms = await Promise.all(Array.from({ length: FRAMES }, (_, i) => load(BASE + `long_${i + 1}.png`)));
    // where each arrow is, from the first frame (every frame is laid out the same)
    const t0 = keyed(tapIms[0]), W = t0.c.width, H = t0.c.height;
    const big = pieces(t0.d, W, H).sort((a, b) => b.n - a.n).slice(0, 5);
    const boxes = new Array(5);
    for (const p of big) {
      const cx = p.sx / p.n, cy = p.sy / p.n;
      const center = Math.hypot(cx - W / 2, cy - H / 2) < W * 0.15;
      const kind = center ? 2 : cy < H / 2 ? (cx < W / 2 ? 1 : 3) : (cx < W / 2 ? 0 : 4);
      const s = Math.max(p.x1 - p.x0, p.y1 - p.y0) + 4;
      boxes[kind] = { x: (p.x0 + p.x1) / 2 - s / 2, y: (p.y0 + p.y1) / 2 - s / 2, s };
    }
    // the center is smaller than the arrows on the sheet: all cut at the arrows' size so they line up
    const S = Math.max(...boxes.map(b => b.s));
    // (on whole pixels: a cut at a fraction of a pixel is resampled, smearing the edge)
    boxes.forEach(b => { const c = b.x + b.s / 2, d = b.y + b.s / 2; b.x = Math.round(c - S / 2); b.y = Math.round(d - S / 2); b.s = Math.round(S); });
    // the hold columns: runs of solid pixels across the sheet
    const l0 = keyed(longIms[0]), LW = l0.c.width, LH = l0.c.height, colN = new Array(LW).fill(0);
    for (let x = 0; x < LW; x++) for (let y = 0; y < LH; y++) if (l0.d.data[(y * LW + x) * 4 + 3] > 128) colN[x]++;
    let runs = [], inRun = false;
    for (let x = 0; x < LW; x++) {
      if (colN[x] > 6 && !inRun) { runs.push({ x0: x }); inRun = true; }
      else if (colN[x] <= 6 && inRun) { runs[runs.length - 1].x1 = x - 1; inRun = false; }
    }
    if (inRun) runs[runs.length - 1].x1 = LW - 1;
    runs = runs.filter(r => r.x1 - r.x0 > 20).slice(0, 5);
    for (const r of runs) {
      let y0 = LH, y1 = 0;
      for (let y = 0; y < LH; y++) for (let x = r.x0; x <= r.x1; x++) if (l0.d.data[(y * LW + x) * 4 + 3] > 128) { if (y < y0) y0 = y; if (y > y1) y1 = y; break; }
      Object.assign(r, { y0, y1, w: r.x1 - r.x0 + 1 });
    }
    for (let f = 0; f < FRAMES; f++) {
      const t = f === 0 ? t0 : keyed(tapIms[f]), l = f === 0 ? l0 : keyed(longIms[f]);
      skin.taps[f] = boxes.map(b => isolate(cut(t.c, b.x, b.y, b.s, b.s)));
      skin.bodies[f] = runs.map(r => { const mid = (r.y0 + r.y1) / 2; return cut(l.c, r.x0, mid - 6, r.w, 12); });
      skin.tails[f] = runs.map(r => cut(l.c, r.x0, r.y1 - r.w + 1, r.w, r.w));
    }
    skin.recept = skin.taps[0].map(c => gray(c));
    skin.lit = skin.taps[0].map(c => pale(c));
    skin.white = skin.taps[0].map(c => whiten(c));
    skin.glow = skin.white.map(c => glowOf(c));
    skin.ready = runs.length === 5 && boxes.every(Boolean);
    return skin.ready;
  } catch (e) { console.warn('note skin', e); return false; }
})();
