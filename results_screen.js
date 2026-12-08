// Pump It Up's life gauge and result screen, drawn on a canvas (the viewer's results, the recording).
//
// Gauge (numbers as given): 1000 visible + a hidden part of 3 × level² above it; starts at 500.
// PERFECT (and GREAT — the gain for GREAT isn't known, taken the same) adds by the combo it makes:
// ⌈combo / 4⌉ up to 24, then 6 (25), 7 (26–29), 8 (30–33), 9 from 34. GOOD leaves it (and the combo).
// BAD takes 50, MISS (100 + the gauge) / 4, at most 275.
// Result (PHOENIX): score = 995,000 × (P + 0.6 G + 0.2 Go + 0.1 B) / total + 5,000 × max combo / total;
// the rank by score (PHOENIX 2 table); the plate (~Game) by misses when the gauge never ran out (break on).

// ---------- the level ball (PHOENIX 2 art: assets/levelball/single|double/s<n>.png, d<n>.png; ? past 30) ----------
const BALLS = new Map();
const ballSrc = (mode, level) => {
  const d = mode === 'DOUBLE', n = Math.round(+level);
  const name = Number.isFinite(n) && n >= 0 && n <= 30 ? `${d ? 'd' : 's'}${n}` : `${d ? 'd' : 's'}_q`;
  return new URL(`./assets/levelball/${d ? 'double' : 'single'}/${name}.png`, import.meta.url).href;
};
export function levelBall(mode, level) {   // the image once loaded (null until then; loading starts here)
  const src = ballSrc(mode, level);
  let e = BALLS.get(src);
  if (!e) {
    e = { img: new Image(), ok: false }; BALLS.set(src, e);
    e.p = new Promise(r => { e.img.onload = () => { e.ok = true; r(e.img); }; e.img.onerror = () => r(null); });
    e.img.src = src;
  }
  return e.ok ? e.img : null;
}
export function preloadLevelBall(mode, level) { levelBall(mode, level); return BALLS.get(ballSrc(mode, level)).p; }
// the ball centred at (cx, cy), `size` across (a drawn circle while the image loads)
function drawBall(g, cx, cy, size, mode, level) {
  const im = levelBall(mode, level);
  if (im) { const h = size * im.height / im.width; g.drawImage(im, cx - size / 2, cy - h / 2, size, h); return; }
  const dbl = mode === 'DOUBLE', r = size * 0.4;
  g.save(); g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = dbl ? '#2fbf62' : '#ff5a3c'; g.fill(); g.lineWidth = r * 0.1; g.strokeStyle = '#fff'; g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
  g.font = `italic 900 ${Math.round(r * 0.31)}px "Arial Black", system-ui`; g.fillText(dbl ? 'DOUBLE' : 'SINGLE', cx, cy - r * 0.43);
  g.font = `italic 900 ${Math.round(r * 0.86)}px "Arial Black", system-ui`; g.fillText(String(level || '?').padStart(2, '0'), cx, cy + r * 0.26);
  g.restore();
}

export const GAUGE = { full: 1000, start: 500, bad: 50, missBase: 100, missMax: 275 };
export const gaugeMax = level => GAUGE.full + 3 * Math.max(1, level || 1) ** 2;
export const perfectGain = c => (c <= 24 ? Math.ceil(c / 4) : c === 25 ? 6 : c <= 29 ? 7 : c <= 33 ? 8 : 9);

// the gauge through the judged rows (events in time order, each with j and combo after it): e.life set
export function runGauge(events, level) {
  const max = gaugeMax(level);
  let life = GAUGE.start, broke = false, hiddenFull = false;
  for (const e of events) {
    if (e.j === 'PERFECT' || e.j === 'GREAT') life += perfectGain(Math.max(1, e.combo));
    else if (e.j === 'BAD') life -= GAUGE.bad;
    else if (e.j === 'MISS') life -= Math.min(GAUGE.missMax, (GAUGE.missBase + life) / 4);
    life = Math.max(0, Math.min(max, life));
    if (life <= 0) broke = true;
    if (life >= max) hiddenFull = true;
    e.life = life;
  }
  return { max, broke, hiddenFull, end: life };
}

const RANKS = [['SSS+', 995000], ['SSS', 990000], ['SS+', 985000], ['SS', 980000], ['S+', 975000], ['S', 970000],
  ['AAA+', 960000], ['AAA', 950000], ['AA+', 940000], ['AA', 920000], ['A+', 900000], ['A', 800000],
  ['B', 700000], ['C', 600000], ['D', 500000], ['F', -Infinity]];
export function computeResult(judge, info) {
  const E = judge.events, C = judge.count, total = Math.max(1, E.length);
  const score = Math.floor(995000 * (C.PERFECT + 0.6 * C.GREAT + 0.2 * C.GOOD + 0.1 * C.BAD) / total + 5000 * judge.maxCombo / total);
  const rank = RANKS.find(([, s]) => score >= s)[0];
  const breakOff = !!judge.gauge?.broke;
  let plate = null;
  if (!breakOff) {
    if (C.GREAT + C.GOOD + C.BAD + C.MISS === 0) plate = 'PERFECT GAME';
    else if (C.GOOD + C.BAD + C.MISS === 0) plate = 'ULTIMATE GAME';
    else if (C.BAD + C.MISS === 0) plate = 'EXTREME GAME';
    else if (C.MISS === 0) plate = 'SUPERB GAME';
    else if (C.MISS <= 5) plate = 'MARVELOUS GAME';
    else if (C.MISS <= 10) plate = 'TALENTED GAME';
    else if (C.MISS <= 20) plate = 'FAIR GAME';
    else plate = 'ROUGH GAME';
  }
  const el = j => ({ e: E.filter(x => x.j === j && x.el === 'EARLY').length, l: E.filter(x => x.j === j && x.el === 'LATE').length });
  // calories: a rough figure from the presses (the machine's own is a guess too)
  const kcal = (judge.presses?.length || 0) * 0.052;
  return { ...info, count: C, total, maxCombo: judge.maxCombo, score, rank, plate, breakOff, kcal,
    el: { GREAT: el('GREAT'), GOOD: el('GOOD'), BAD: el('BAD') }, events: E, gauge: judge.gauge };
}

// ---------- the gauge ----------
// a segmented bar, red to cyan; full: it shimmers; the hidden part full: the frame glows; empty: dark
export function drawGauge(g, x, y, w, h, life, max, t = 0) {
  const f = Math.max(0, Math.min(1, life / GAUGE.full)), empty = life <= 0, hidden = life >= max - 1e-6;
  const o = Math.max(2, h * 0.16), r = h * 0.22;   // the frame's width, the corners
  g.save();
  const rr = (X, Y, W, H, R) => { g.beginPath(); g.moveTo(X + R, Y); g.arcTo(X + W, Y, X + W, Y + H, R); g.arcTo(X + W, Y + H, X, Y + H, R); g.arcTo(X, Y + H, X, Y, R); g.arcTo(X, Y, X + W, Y, R); g.closePath(); };
  // the frame: a teal rim with a thin bright line inside (glowing when the hidden part is full)
  const pulse = 0.55 + 0.45 * Math.sin(t * 7);
  if (hidden) { g.shadowColor = `rgba(150,255,255,${0.95 * pulse})`; g.shadowBlur = h * 0.8 * pulse + 6; }
  rr(x - o, y - o, w + 2 * o, h + 2 * o, r + o); g.fillStyle = '#041014'; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = Math.max(1.5, o * 0.55);
  g.strokeStyle = hidden ? `rgba(${170 + 85 * pulse},255,255,1)` : '#139a9c'; g.stroke();
  rr(x - o * 0.35, y - o * 0.35, w + o * 0.7, h + o * 0.7, r + o * 0.35);
  g.lineWidth = Math.max(1, o * 0.3); g.strokeStyle = hidden ? '#ffffff' : '#36d6d2'; g.stroke();
  // the bar: the whole rainbow across, shown up to the life
  rr(x, y, w, h, r); g.save(); g.clip();
  g.fillStyle = '#06080b'; g.fillRect(x, y, w, h);
  if (f > 0) {
    const grd = g.createLinearGradient(x, 0, x + w, 0);
    [['#ff1e00', 0], ['#ff7a00', 0.14], ['#ffd400', 0.3], ['#2fd02a', 0.47], ['#00c8e8', 0.64], ['#1d4dff', 0.82], ['#a818ff', 1]].forEach(([c, k]) => grd.addColorStop(k, c));
    g.fillStyle = grd; g.fillRect(x, y, w * f, h);
    const sheen = g.createLinearGradient(0, y, 0, y + h);
    sheen.addColorStop(0, 'rgba(255,255,255,.28)'); sheen.addColorStop(0.35, 'rgba(255,255,255,.06)'); sheen.addColorStop(1, 'rgba(0,0,0,.22)');
    g.fillStyle = sheen; g.fillRect(x, y, w * f, h);
    if (hidden) {   // a light running along the full bar
      const sx = x + ((t * 1.2) % 1.4 - 0.2) * w, sh = g.createLinearGradient(sx - w * 0.1, 0, sx + w * 0.1, 0);
      sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, 'rgba(255,255,255,.5)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = sh; g.fillRect(x, y, w, h);
    }
  }
  g.restore();
  // at 0: the whole gauge dark
  if (empty) { rr(x - o, y - o, w + 2 * o, h + 2 * o, r + o); g.fillStyle = 'rgba(0,0,0,.6)'; g.fill(); }
  g.restore();
}

// ---------- the result screen ----------
const JC = { PERFECT: ['#e6f6ff', '#4fb4ff', '#1450d8'], GREAT: ['#eaffc8', '#7be04a', '#22a020'], GOOD: ['#fffbd0', '#ffd23a', '#e09000'],
  BAD: ['#f6dcff', '#c27cff', '#7a2ad0'], MISS: ['#ffd0d0', '#ff4a4a', '#b00010'] };
const ease = u => 1 - (1 - Math.max(0, Math.min(1, u))) ** 3;
function rankColors(rank) {
  if (rank.startsWith('SSS')) return ['#fffbe0', '#ffd23a', '#ff8a1f'];
  if (rank.startsWith('SS')) return ['#ffffff', '#cfe2ff', '#7aa0ff'];
  if (rank.startsWith('S')) return ['#fff4c8', '#ffc83a', '#d08000'];
  if (rank.startsWith('A')) return ['#e0fff0', '#5ef0a0', '#10a060'];
  if (rank === 'B') return ['#e0f0ff', '#5ab4ff', '#2060d0'];
  if (rank === 'C' || rank === 'D') return ['#ffe8d0', '#ff9a4a', '#c05010'];
  return ['#ffd0d0', '#ff4a4a', '#900010'];
}
// age: seconds since it opened (the numbers count up, the rank stamps down at ~2 s)
export function drawResultScreen(g, W, H, age, R, bgImg = null) {
  g.save();
  const k = Math.min(W / 1280, H / 720), ox = (W - 1280 * k) / 2, oy = (H - 720 * k) / 2;
  // background (an image when given, darkened), light beams sweeping
  if (bgImg) { const s = Math.max(W / bgImg.width, H / bgImg.height); g.drawImage(bgImg, (W - bgImg.width * s) / 2, (H - bgImg.height * s) / 2, bgImg.width * s, bgImg.height * s); g.fillStyle = 'rgba(4,6,16,.72)'; g.fillRect(0, 0, W, H); }
  else { const bg = g.createRadialGradient(W * 0.7, H * 0.2, 0, W * 0.5, H * 0.5, Math.max(W, H)); bg.addColorStop(0, '#2a1d5a'); bg.addColorStop(0.5, '#0d1030'); bg.addColorStop(1, '#04050c'); g.fillStyle = bg; g.fillRect(0, 0, W, H); }
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {
    const p = ((age * 0.08 + i * 0.27) % 1.3) - 0.15, bx = p * W;
    const gr = g.createLinearGradient(bx - W * 0.08, 0, bx + W * 0.08, 0);
    gr.addColorStop(0, 'rgba(120,100,255,0)'); gr.addColorStop(0.5, 'rgba(120,100,255,.07)'); gr.addColorStop(1, 'rgba(120,100,255,0)');
    g.fillStyle = gr; g.save(); g.translate(bx, H / 2); g.rotate(-0.35); g.fillRect(-W * 0.08, -H, W * 0.16, H * 2); g.restore();
  }
  g.globalCompositeOperation = 'source-over';
  g.translate(ox, oy); g.scale(k, k);
  const fadeIn = ease(age / 0.35);
  g.globalAlpha = fadeIn;
  // header: the song, the mode and level, when
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, 1280, 96);
  g.fillStyle = 'rgba(160,140,255,.5)'; g.fillRect(0, 96, 1280, 2);
  g.textBaseline = 'middle'; g.textAlign = 'left';
  g.font = 'italic 900 22px "Arial Black", system-ui'; g.fillStyle = '#a99dff'; g.fillText('RESULT', 60, 32);
  g.font = '700 32px "Segoe UI", "Malgun Gothic", system-ui'; g.fillStyle = '#fff';
  let title = R.title || 'CHART'; while (g.measureText(title).width > 900 && title.length > 4) title = title.slice(0, -2);
  if (title !== (R.title || 'CHART')) title += '…';
  g.fillText(title, 60, 68);
  drawBall(g, 1196, 48, 92, R.mode, R.level);
  g.textBaseline = 'middle';
  g.textAlign = 'right'; g.font = '500 15px "Segoe UI", system-ui'; g.fillStyle = '#9aa3c8'; g.fillText(R.when || '', 1136, 68);
  if (R.stepArtist) { g.font = '600 15px "Segoe UI", "Malgun Gothic", system-ui'; g.fillStyle = '#c8c2ff'; g.fillText('STEP BY ' + R.stepArtist, 1136, 40); }
  // the judgement table, counting up row by row
  g.fillStyle = 'rgba(8,10,24,.6)'; g.fillRect(50, 124, 640, 540);
  g.strokeStyle = 'rgba(160,140,255,.35)'; g.lineWidth = 1.5; g.strokeRect(50, 124, 640, 540);
  const rows = ['PERFECT', 'GREAT', 'GOOD', 'BAD', 'MISS'];
  const count = (v, i) => Math.round(v * ease((age - 0.35 - i * 0.12) / 0.6));
  rows.forEach((j, i) => {
    const y = 172 + i * 62, a = ease((age - 0.25 - i * 0.12) / 0.3);
    g.globalAlpha = fadeIn * a;
    const c = JC[j], grd = g.createLinearGradient(0, y - 18, 0, y + 18); grd.addColorStop(0, c[0]); grd.addColorStop(0.5, c[1]); grd.addColorStop(1, c[2]);
    g.textAlign = 'left'; g.font = 'italic 900 34px "Arial Black", Impact, system-ui';
    g.lineWidth = 6; g.strokeStyle = '#0a0612'; g.strokeText(j, 84, y); g.fillStyle = grd; g.fillText(j, 84, y);
    if (R.el[j]) { g.font = '700 14px "Segoe UI", system-ui'; g.fillStyle = '#8fa0d0'; g.fillText(`EARLY ${R.el[j].e} · LATE ${R.el[j].l}`, 330, y + 2); }
    g.textAlign = 'right'; g.font = '900 40px "Arial Black", system-ui'; g.fillStyle = '#fff';
    g.fillText(String(count(R.count[j], i)).padStart(4, '0'), 660, y);
  });
  g.globalAlpha = fadeIn * ease((age - 0.95) / 0.3);
  g.fillStyle = 'rgba(160,140,255,.35)'; g.fillRect(80, 470, 580, 2);
  g.textAlign = 'left'; g.font = 'italic 900 26px "Arial Black", system-ui'; g.fillStyle = '#ffd23a'; g.fillText('MAX COMBO', 84, 510);
  g.textAlign = 'right'; g.font = '900 40px "Arial Black", system-ui'; g.fillStyle = '#fff'; g.fillText(String(count(R.maxCombo, 5)).padStart(4, '0'), 660, 510);
  g.textAlign = 'left'; g.font = 'italic 900 26px "Arial Black", system-ui'; g.fillStyle = '#7fe0ff'; g.fillText('SCORE', 84, 572);
  g.textAlign = 'right'; g.font = '900 46px "Arial Black", system-ui'; g.fillStyle = '#fff';
  g.fillText(Math.round(R.score * ease((age - 1.0) / 0.9)).toLocaleString('en-US'), 660, 572);
  g.textAlign = 'left'; g.font = 'italic 900 20px "Arial Black", system-ui'; g.fillStyle = '#ff9ad0'; g.fillText('KCAL', 84, 628);
  g.textAlign = 'right'; g.font = '800 26px "Arial Black", system-ui'; g.fillStyle = '#fff'; g.fillText((R.kcal * ease((age - 1.1) / 0.8)).toFixed(1), 660, 628);
  // the gauge through the song, small, bottom right
  g.globalAlpha = fadeIn * ease((age - 1.2) / 0.4);
  const gx = 740, gy = 590, gw = 480, gh = 70;
  g.fillStyle = 'rgba(8,10,24,.6)'; g.fillRect(gx, gy, gw, gh);
  if (R.events.length && R.gauge) {
    const t0 = R.events[0].rowT, t1 = R.events[R.events.length - 1].rowT, X = t => gx + 8 + (t - t0) / Math.max(1e-3, t1 - t0) * (gw - 16);
    const Y = v => gy + gh - 8 - Math.min(1, v / GAUGE.full) * (gh - 16);
    g.beginPath(); g.moveTo(X(t0), Y(GAUGE.start)); for (const e of R.events) g.lineTo(X(e.rowT), Y(e.life));
    const lg = g.createLinearGradient(0, gy, 0, gy + gh); lg.addColorStop(0, '#2fd8ff'); lg.addColorStop(0.5, '#ffe14a'); lg.addColorStop(1, '#ff2d3d');
    g.strokeStyle = lg; g.lineWidth = 2.5; g.stroke();
  }
  g.textAlign = 'left'; g.font = '700 12px "Segoe UI", system-ui'; g.fillStyle = '#8fa0d0'; g.fillText('LIFE', gx + 8, gy + 14);
  // the rank: stamped down, the plate under it — or broken, grey, when the gauge ran out
  const ra = age - 2.0;
  if (ra > 0) {
    const s = ra < 0.22 ? 2.6 - 1.6 * ease(ra / 0.22) : 1, cx = 985, cy = 330;
    g.globalAlpha = fadeIn * Math.min(1, ra / 0.12);
    g.save(); g.translate(cx, cy); g.scale(s, s);
    const fs = R.rank.length >= 4 ? 150 : R.rank.length === 3 ? 170 : 210;
    g.font = `italic 900 ${fs}px "Arial Black", Impact, system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const rc = R.breakOff ? ['#d0d0d0', '#8a8a8a', '#4a4a4a'] : rankColors(R.rank);
    const rg = g.createLinearGradient(0, -fs / 2, 0, fs / 2); rg.addColorStop(0, rc[0]); rg.addColorStop(0.5, rc[1]); rg.addColorStop(1, rc[2]);
    if (!R.breakOff) { g.shadowColor = rc[1]; g.shadowBlur = 40; }
    g.lineWidth = 14; g.strokeStyle = '#0a0612'; g.lineJoin = 'round'; g.strokeText(R.rank, 0, 0);
    g.shadowBlur = 0; g.fillStyle = rg; g.fillText(R.rank, 0, 0);
    g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,.75)'; g.strokeText(R.rank, 0, 0);
    if (R.breakOff) {   // the crack
      g.strokeStyle = '#0a0612'; g.lineWidth = 7; g.beginPath(); g.moveTo(-fs * 0.9, -fs * 0.35); g.lineTo(-fs * 0.2, -fs * 0.05); g.lineTo(-fs * 0.35, fs * 0.12); g.lineTo(fs * 0.9, fs * 0.3); g.stroke();
    }
    g.restore();
    // the flash as it lands
    if (ra < 0.45 && ra > 0.18) { g.globalAlpha = (0.45 - ra) / 0.27 * 0.5; g.fillStyle = '#fff'; g.fillRect(-ox / k, -oy / k, W / k, H / k); }
    const pa = age - 2.45;
    if (pa > 0) {
      g.globalAlpha = fadeIn * Math.min(1, pa / 0.25);
      const txt = R.breakOff ? 'BREAK OFF' : R.plate, py = 500 + (1 - ease(pa / 0.3)) * 20;
      g.font = 'italic 900 30px "Arial Black", system-ui'; g.textAlign = 'center';
      const tw = g.measureText(txt).width + 70;
      const pg = g.createLinearGradient(985 - tw / 2, 0, 985 + tw / 2, 0);
      if (R.breakOff) { pg.addColorStop(0, '#3a1018'); pg.addColorStop(1, '#5a1a24'); }
      else { pg.addColorStop(0, '#3b2a8a'); pg.addColorStop(0.5, '#6a4ae0'); pg.addColorStop(1, '#3b2a8a'); }
      g.fillStyle = pg; g.beginPath(); g.moveTo(985 - tw / 2 + 18, py - 26); g.lineTo(985 + tw / 2, py - 26); g.lineTo(985 + tw / 2 - 18, py + 26); g.lineTo(985 - tw / 2, py + 26); g.closePath(); g.fill();
      g.strokeStyle = R.breakOff ? '#ff6a7a' : '#c8bcff'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(txt, 985, py + 1);
    }
  }
  g.restore();
}

// ---------- the song intro (recording) ----------
export function drawIntroScreen(g, W, H, age, dur, I, bgImg = null) {
  g.save();
  if (bgImg) { const s = Math.max(W / bgImg.width, H / bgImg.height) * (1.04 + age * 0.01); g.drawImage(bgImg, (W - bgImg.width * s) / 2, (H - bgImg.height * s) / 2, bgImg.width * s, bgImg.height * s); g.fillStyle = 'rgba(4,6,16,.45)'; g.fillRect(0, 0, W, H); }
  else { const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#1c1050'); bg.addColorStop(0.6, '#0a0c24'); bg.addColorStop(1, '#04050c'); g.fillStyle = bg; g.fillRect(0, 0, W, H); }
  const k = Math.min(W / 1280, H / 720);
  g.translate(W / 2, H / 2); g.scale(k, k);
  const out = Math.min(1, Math.max(0, (dur - age) / 0.35));   // fading out at the end
  // the band across the middle sliding in
  const band = ease(age / 0.45);
  g.globalAlpha = out;
  g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(-640 * band - 40, -110, 1360 * band, 220);
  const lg = g.createLinearGradient(-640, 0, 640, 0); lg.addColorStop(0, 'rgba(123,108,255,0)'); lg.addColorStop(0.5, 'rgba(123,108,255,.9)'); lg.addColorStop(1, 'rgba(123,108,255,0)');
  g.fillStyle = lg; g.fillRect(-640, -112, 1280 * band, 3); g.fillRect(640 - 1280 * band, 109, 1280 * band, 3);
  // the level badge
  const ba = ease((age - 0.3) / 0.35), dbl = I.mode === 'DOUBLE';
  g.globalAlpha = out * ba;
  g.save(); g.translate(-470, 0); g.scale(0.6 + 0.4 * ba, 0.6 + 0.4 * ba);
  drawBall(g, 0, 0, 190, dbl ? 'DOUBLE' : 'SINGLE', I.level);
  g.restore();
  // title and artist
  const ta = ease((age - 0.45) / 0.4);
  g.globalAlpha = out * ta; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.font = '800 54px "Segoe UI", "Malgun Gothic", system-ui'; g.fillStyle = '#fff';
  let title = I.title || ''; while (g.measureText(title).width > 820 && title.length > 4) title = title.slice(0, -2);
  const lines = [I.artist, I.stepArtist ? 'STEP BY ' + I.stepArtist : ''].filter(Boolean);
  const ty = lines.length === 2 ? -30 : lines.length ? -18 : 0;
  g.fillText(title, -360 + (1 - ta) * 40, ty);
  lines.forEach((ln, i) => {
    const isStep = ln === lines[lines.length - 1] && I.stepArtist;
    g.font = isStep ? '600 20px "Segoe UI", "Malgun Gothic", system-ui' : '500 26px "Segoe UI", "Malgun Gothic", system-ui';
    g.fillStyle = isStep ? '#9aa3c8' : '#c8c2ff';
    g.fillText(ln, -360 + (1 - ta) * 60, ty + 56 + i * 34);
  });
  // READY
  const ra = age - Math.max(1.0, dur - 1.0);
  if (ra > 0) {
    g.globalAlpha = out * Math.min(1, ra / 0.2); g.textAlign = 'center';
    g.font = 'italic 900 40px "Arial Black", system-ui'; g.fillStyle = '#ffd23a'; g.lineWidth = 6; g.strokeStyle = '#000';
    g.strokeText('READY', 0, 180); g.fillText('READY', 0, 180);
  }
  g.restore();
}
