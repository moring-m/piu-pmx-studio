// AI footing in the browser: the piu-annotate predictor that server.py runs (POST /predict), ported
// to JavaScript so the site (GitHub Pages, phones, offline) needs no Python server.
//   UCS -> SSC -> ChartStruct (server.py ucs_to_ssc, formats/ssc_to_chartstruct.py, formats/chart.py)
//   -> features (ml/featurizers.py, ml/datapoints.py) -> LightGBM models (text model files, evaluated here)
//   -> PatternReasoner (reasoning/) + Tactician (ml/tactics.py) + user patterns (ml/user_patterns.py),
//   in the order of ml/predictor.py run_prediction_pipeline.
// The model files come from tools/export_ai.py (assets/ai/<name>/). Inference only: training stays in Python.
//
//   const r = await predictUCS(text, { title, level, window });   // -> { notes: [{time, col, limb}], ssc }
//
// Each step follows the Python code line by line (same float arithmetic, same tie rules), so the result
// is the server's; comments name the Python function a block mirrors.

// ======================================================================
// Fractions (server.py works in fractions.Fraction for UCS beats)
// ======================================================================
const bgcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
class Frac {
  constructor(n, d = 1n) {
    if (d < 0n) { n = -n; d = -d; }
    const g = bgcd(n, d) || 1n;
    this.n = n / g; this.d = d / g;
  }
  add(o) { return new Frac(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { return new Frac(this.n * o.d - o.n * this.d, this.d * o.d); }
  cmp(o) { const a = this.n * o.d, b = o.n * this.d; return a < b ? -1 : a > b ? 1 : 0; }
  toNumber() { return Number(this.n) / Number(this.d); }   // (both stay far below 2^53: correctly rounded, as float(Fraction))
}
// Python round() of a non-negative fraction: half to even
function roundHalfEvenFrac(n, d) {
  const q = n / d, r = n - q * d;
  if (2n * r > d) return q + 1n;
  if (2n * r < d) return q;
  return q % 2n === 0n ? q : q + 1n;
}
const roundHalfEven = x => { const f = Math.floor(x), r = x - f; return r > 0.5 ? f + 1 : r < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };
// f'{x:.6f}': the double's exact value rounded half to even (toFixed rounds an exact tie such as
// 319.5078125 up, Python to even); Python also keeps the sign of -0.0
function fmt6(x) {
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : x < 0 ? '-inf' : 'nan';
  const neg = x < 0 || Object.is(x, -0);
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, Math.abs(x));
  const hi = dv.getUint32(0), lo = dv.getUint32(4);
  const bexp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (bexp === 0) e = -1074; else { mant |= 1n << 52n; e = bexp - 1075; }
  let q;
  const num = mant * 1000000n;
  if (e >= 0) q = num << BigInt(e);
  else q = roundHalfEvenFrac(num, 1n << BigInt(-e));
  const digits = q.toString().padStart(7, '0');
  return (neg ? '-' : '') + digits.slice(0, -6) + '.' + digits.slice(-6);
}
// float(str) as Python: whitespace around is fine, an empty or bad number is an error
function pyFloat(s) {
  const t = String(s).trim();
  const v = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) ? Number(t) : /^[+-]?(inf|infinity)$/i.test(t) ? (t[0] === '-' ? -Infinity : Infinity) : NaN;
  if (Number.isNaN(v) && !/^[+-]?nan$/i.test(t)) throw new Error(`ValueError: could not convert string to float: '${s}'`);
  return v;
}

// ======================================================================
// UCS -> SSC (server.py parse_ucs, ucs_to_ssc, ssc_to_text)
// ======================================================================
const UCS_TO_SSC = { X: '1', M: '2', W: '3' };
const MAX_MEASURE_ROWS = 4 * 1536;
const ucsIsDouble = mode => { const m = mode.trim().toLowerCase(); return m.includes('double') || m.startsWith('d'); };
// str.splitlines() line breaks
const splitLines = t => t.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
const pyStrip = s => s.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g, '');

function parseUcs(text) {
  const blocks = []; let cur = null, nPanels = 5;
  const state = { bpm: 120.0, delay: 0.0, split: 4 };
  for (const raw of splitLines(text)) {
    const line = pyStrip(raw);
    if (!line) continue;
    if (line.startsWith(':')) {
      const body = line.slice(1), eq = body.indexOf('=');
      const key = pyStrip(eq < 0 ? body : body.slice(0, eq)).toLowerCase(), val = eq < 0 ? '' : body.slice(eq + 1);
      if (key === 'bpm' || key === 'delay' || key === 'split' || key === 'beat') {
        if (cur !== null && cur.rows.length) cur = null;   // header after rows => new block
        if (cur === null) { cur = { ...state, delay: 0.0, rows: [] }; blocks.push(cur); }
        if (key === 'bpm') cur.bpm = state.bpm = pyFloat(val);
        else if (key === 'delay') cur.delay = pyFloat(val);
        else if (key === 'split') { const v = Math.trunc(pyFloat(val)); cur.split = state.split = v; }
      } else if (key === 'mode') nPanels = ucsIsDouble(val) ? 10 : 5;
      continue;
    }
    if (cur === null) { cur = { ...state, rows: [] }; blocks.push(cur); }
    cur.rows.push(line);
  }
  return { blocks: blocks.map(b => ({ ...b, rows: b.rows.map(r => r.slice(0, nPanels).toUpperCase().padEnd(nPanels, '.')) })), nPanels };
}

function ucsToSsc(text, title = 'UCS', level = 15) {
  const { blocks, nPanels } = parseUcs(text);
  const empty = '0'.repeat(nPanels);
  const events = [];   // [Frac beat, line], beats increasing
  const bpms = [], delays = [];
  let beat = new Frac(0n), offset = 0.0;
  blocks.forEach((b, i) => {
    if (!bpms.length || bpms[bpms.length - 1][1] !== b.bpm) bpms.push([beat, b.bpm]);
    if (i === 0) offset = -b.delay / 1000;
    else if (b.delay > 0) delays.push([beat, b.delay / 1000]);
    if (!b.split) throw new Error('ZeroDivisionError: Fraction(1, 0)');
    const step = new Frac(1n, BigInt(b.split));
    for (const row of b.rows) {
      let line = '';
      for (const c of row) line += UCS_TO_SSC[c] || '0';
      if (line !== empty) {
        const last = events[events.length - 1];
        if (last && last[0].cmp(beat) === 0) last[1] = line; else events.push([beat, line]);
      }
      beat = beat.add(step);
    }
  });
  if (!events.length) throw new Error('채보에 노트가 없습니다 (빈 UCS)');
  // n_measures = max(1, ceil(beat / 4))
  const q4 = beat.n / (4n * beat.d), ceil4 = (beat.n % (4n * beat.d) === 0n) ? q4 : q4 + 1n;
  const nMeasures = Math.max(1, Number(ceil4));
  const measures = [];
  let ev = 0;
  // (events are sorted by beat: walk them measure by measure)
  events.sort((a, b) => a[0].cmp(b[0]));
  for (let m = 0; m < nMeasures; m++) {
    const lo = new Frac(BigInt(4 * m)), hi = new Frac(BigInt(4 * m + 4));
    const inside = [];
    while (ev < events.length && events[ev][0].cmp(lo) < 0) ev++;
    let k = ev;
    while (k < events.length && events[k][0].cmp(hi) < 0) { inside.push([events[k][0].sub(lo), events[k][1]]); k++; }
    let denom = 1n;
    for (const [p] of inside) denom = denom / bgcd(denom, p.d) * p.d;
    let rows = 4n * denom;
    if (rows > BigInt(MAX_MEASURE_ROWS)) { rows = BigInt(MAX_MEASURE_ROWS); denom = rows / 4n; }
    const nRows = Number(rows);
    const grid = new Array(nRows).fill(empty);
    for (const [p, l] of inside) {
      let idx = Number(roundHalfEvenFrac(p.n * denom, p.d));
      if (idx > nRows - 1) idx = nRows - 1;
      if (grid[idx] === empty) grid[idx] = l;
      else { let s = ''; for (let c = 0; c < l.length; c++) s += l[c] !== '0' ? l[c] : grid[idx][c]; grid[idx] = s; }
    }
    measures.push(grid.join('\n'));
  }
  const fmt = pairs => pairs.map(([b, v]) => `${fmt6(b.toNumber())}=${fmt6(v)}`).join(',');
  return {
    TITLE: title, ARTIST: '', SONGTYPE: 'ARCADE',
    STEPSTYPE: nPanels === 10 ? 'pump-double' : 'pump-single',
    DESCRIPTION: `${nPanels === 10 ? 'D' : 'S'}${level}`, METER: String(level),
    OFFSET: fmt6(offset), BPMS: fmt(bpms), DELAYS: fmt(delays),
    NOTES: '\n' + measures.join('\n,\n') + '\n',
  };
}

function sscToText(sc) {
  const lines = ['TITLE', 'ARTIST', 'OFFSET', 'BPMS', 'DELAYS'].map(k => `#${k}:${sc[k]};`);
  lines.push('', '#NOTEDATA:;');
  for (const k of ['STEPSTYPE', 'DESCRIPTION', 'DIFFICULTY', 'METER', 'NOTES']) if (k in sc) lines.push(`#${k}:${sc[k]};`);
  return lines.join('\n') + '\n';
}

// ======================================================================
// SSC -> ChartStruct rows (formats/ssc_to_chartstruct.py)
// ======================================================================
function parseBeatValueMap(s) {
  const d = new Map();
  if (s === '' || s === undefined) return d;
  for (const item of s.split(',')) {
    const parts = item.split('=');
    if (parts.length !== 2) throw new Error(`ValueError: bad beat=value '${item}'`);
    d.set(pyFloat(parts[0]), pyFloat(parts[1]));
  }
  return d;
}
const eventTimes = d => { const s = new Set(); for (const [a, l] of d) { s.add(a); s.add(a + l); } return [...s]; };
const inAnyRange = (d, q) => { for (const [a, l] of d) if (a <= q && q < a + l) return true; return false; };

function parseNoteLine(line) {
  // notelines.parse_line (stepf2 {..} notes and the special letters)
  let nl = '';
  for (const w of line.split(/[{}]/)) {
    if (!w.includes('|')) nl += w;
    else { const [t, , fake] = w.split('|'); nl += fake === '1' ? '0' : t; }
  }
  const rep = { F: '0', M: '0', K: '0', V: '0', v: '0', S: '0', s: '0', E: '0', I: '1', 4: '2', 6: '2', L: '1' };
  let out = '';
  for (const c of nl) out += c in rep ? rep[c] : c;
  if (/[^01234]/.test(out)) throw new Error(`ValueError: Bad symbol found in ${out}`);
  return out;
}

function sscToRows(sc) {
  // BeatToLines
  const beatToLines = new Map();
  let beat = new Frac(0n);
  for (const measureRaw of (sc.NOTES || '').split(',')) {
    const measure = pyStrip(measureRaw);
    const lines = measure.split('\n').filter(l => !l.includes('//') && l !== '' && !l.includes('#NOTE'));
    const n = lines.length;
    if (n % 4 !== 0) throw new Error(`ValueError: ${n} lines in measure is not divisible by 4`);
    for (const l of lines) {
      beatToLines.set(beat.toNumber(), parseNoteLine(l));
      beat = beat.add(new Frac(4n, BigInt(n)));
    }
  }
  if (!beatToLines.size) throw new Error('Error making BeatToLines: no lines');
  const first = beatToLines.values().next().value;
  if (first.length === 6) for (const [k, v] of beatToLines) beatToLines.set(k, `00${v}00`);
  const emptyLine = '0'.repeat(beatToLines.values().next().value.length);

  const warps = parseBeatValueMap(sc.WARPS || ''), beatToBpm = parseBeatValueMap(sc.BPMS || '');
  const stops = parseBeatValueMap(sc.STOPS || ''), delays = parseBeatValueMap(sc.DELAYS || '');
  const fakes = parseBeatValueMap(sc.FAKES || '');
  const ticks = parseBeatValueMap(sc.TICKCOUNTS || '');
  const all = new Set(beatToLines.keys());
  for (const d of [warps, beatToBpm, stops, delays, fakes, ticks]) for (const t of eventTimes(d)) all.add(t);
  const beats = [...all].filter(b => b >= 0).sort((a, b) => a - b);
  const maxBeat = Math.max(...beats);
  const inWarp = b => inAnyRange(warps, b), inFakeOrWarp = b => inWarp(b) || inAnyRange(fakes, b);

  let time = 0;
  if (!beatToBpm.has(0)) throw new Error('KeyError: 0');
  let bpm = beatToBpm.get(0);
  const active = new Set();
  const rows = [];
  const addActive = (line, holds) => {
    const a = line.split('');
    for (const p of holds) {
      if (a[p] === '0') a[p] = '4';
      else if (a[p] === '1' || a[p] === '2') throw new Error('Exception: Error: Tried to place active hold 4 onto 1/2');
    }
    return a.join('');
  };
  const edit = (s, i, c) => s.slice(0, i) + c + s.slice(i + 1);
  for (let bi = 0; bi < beats.length; bi++) {
    const b = beats[bi];
    const next = bi < beats.length - 1 ? beats[bi + 1] : maxBeat + 1;
    const line = beatToLines.has(b) ? beatToLines.get(b) : emptyLine;
    if (beatToBpm.has(b)) bpm = beatToBpm.get(b);
    let towrite = line;
    let aug = addActive(towrite, active);
    for (let p = 0; p < line.length; p++) {
      if (line[p] === '3' && !active.has(p)) { towrite = edit(towrite, p, '0'); aug = edit(aug, p, '0'); }
    }
    const fw = inFakeOrWarp(b);
    if (!fw && towrite !== emptyLine) rows.push({ time, beat: b, line: towrite, lwah: aug });
    if (fw) {
      let end = addActive(emptyLine, active);
      for (let p = 0; p < line.length; p++) if (line[p] === '3' && active.has(p)) end = edit(end, p, '3');
      if (end.includes('3')) rows.push({ time, beat: b, line: end.replaceAll('3', '0'), lwah: end });
    }
    for (let p = 0; p < line.length; p++) {
      if (line[p] === '2' && !fw) active.add(p);
      if (line[p] === '3' && active.has(p)) active.delete(p);
    }
    if (!inWarp(b)) {
      time += (next - b) * (60 / bpm);
      time += stops.has(b) ? stops.get(b) : 0;
      time += delays.has(b) ? delays.get(b) : 0;
    }
  }
  return combineLinesVeryCloseInTime(rows);
}

function combineLinesVeryCloseInTime(rows) {
  const times = rows.map(r => r.time), thr = 1e-4;
  // find_merge_ranges (np.searchsorted, side left)
  const ranges = [];
  const searchsorted = v => { let lo = 0, hi = times.length; while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < v) lo = m + 1; else hi = m; } return lo; };
  for (let i = 0; i < times.length; i++) {
    const mi = searchsorted(times[i] + thr);
    if (mi > i + 1 && (!ranges.length || i >= ranges[ranges.length - 1][1])) ranges.push([i, mi]);
  }
  const mergeRows = (s, e) => {
    const ls = rows.slice(s, e).map(r => r.line);
    if (ls.some(l => l.includes('2') || l.includes('3'))) return null;
    let ml = '', mah = '';
    for (let i = 0; i < ls[0].length; i++) {
      const act = ls.map(l => l[i]).filter(c => c !== '0');
      ml += act.length === 1 ? act[0] : '0';
    }
    for (let i = 0; i < ls[0].length; i++) {
      const chars = ls.map(l => l[i]);
      if (chars.includes('1')) mah += '1';
      else if (chars.includes('4')) { if (!chars.every(c => c === '4')) return null; mah += '4'; }
      else mah += '0';
    }
    const sl = rows.slice(s, e);
    return { time: Math.min(...sl.map(r => r.time)), beat: Math.min(...sl.map(r => r.beat)), line: ml, lwah: mah };
  };
  const out = [];
  let i = 0;
  while (i < rows.length) {
    if (ranges.length && i === ranges[0][0]) {
      const [s, e] = ranges.shift();
      const m = mergeRows(s, e);
      if (m) out.push(m); else for (let j = s; j < e; j++) out.push(rows[j]);
      i = e;
    } else { out.push(rows[i]); i++; }
  }
  return out;
}

// ======================================================================
// notelines.py
// ======================================================================
const count = (s, ch) => { let n = 0; for (const c of s) if (c === ch) n++; return n; };
const numDownpress = l => count(l, '1') + count(l, '2');
const hasOne3 = l => count(l, '3') === 1 && (count(l, '0') === 4 || count(l, '0') === 9);
const hasOne2 = l => count(l, '2') === 1 && (count(l, '0') === 4 || count(l, '0') === 9);
const isHoldRelease = l => { const s = new Set(l.replaceAll('`', '')); return s.size === 2 && s.has('0') && s.has('3'); };
const hasCenterArrow = l => { l = l.replaceAll('`', ''); return (l.length === 10 && (l[7] === '1' || l[7] === '2')) || l[2] === '1' || l[2] === '2'; };
const BRACKETABLE = [[0, 2], [1, 2], [2, 3], [2, 4], [5, 7], [6, 7], [7, 8], [7, 9], [4, 5], [3, 6]];
const isBracketPair = (a, b) => BRACKETABLE.some(p => p[0] === a && p[1] === b);
const QUADS = [];
for (let i = 0; i < BRACKETABLE.length; i++) for (let j = i + 1; j < BRACKETABLE.length; j++) {
  const s = new Set([...BRACKETABLE[i], ...BRACKETABLE[j]]);
  if (s.size === 4) QUADS.push([BRACKETABLE[i], BRACKETABLE[j]]);
}
function oneFootMultihitPossible(pos) {
  if (pos.length > 2) return false;
  if (pos.length <= 1) return true;
  const s = [...pos].sort((a, b) => a - b);
  return isBracketPair(s[0], s[1]);
}
function multihitToValidFeet(pos) {   // pos sorted
  if (pos.length === 2) {
    const ok = [[0, 1], [1, 0]];
    if (isBracketPair(pos[0], pos[1])) ok.push([0, 0], [1, 1]);
    return ok;
  }
  if (pos.length === 3) {
    const out = [];
    for (const b of BRACKETABLE) {
      if (b.every(p => pos.includes(p))) {
        const a = [0, 0, 0];
        for (const p of b) a[pos.indexOf(p)] = 1;
        out.push(a, a.map(x => 1 - x));
      }
    }
    return out;
  }
  if (pos.length === 4) {
    for (const [b1, b2] of QUADS) {
      const s = [...b1, ...b2].sort((a, b) => a - b);
      if (s.every((v, i) => v === pos[i])) {
        const a = [0, 0, 0, 0];
        for (const p of b1) a[pos.indexOf(p)] = 1;
        return [a, a.map(x => 1 - x)];
      }
    }
    return [];
  }
  return [];
}
const _brk = new Map();
function lineIsBracketable(line) {
  line = line.replaceAll('`', '');
  if (_brk.has(line)) return _brk.get(line);
  const idx = [];
  for (let i = 0; i < line.length; i++) if (line[i] !== '0') idx.push(i);
  let r = false;
  if (idx.length === 2) r = isBracketPair(idx[0], idx[1]);
  else if (idx.length > 2) r = multihitToValidFeet(idx).length > 0;
  _brk.set(line, r);
  return r;
}

// ======================================================================
// ChartStruct (formats/chart.py) — the parts the predictor uses
// ======================================================================
class Chart {
  constructor(rows, level) {
    this.rows = rows;               // {time, beat, line, lwah} (no backtick)
    this.level = level;
    this.n = rows.length;
    this.panels = rows[0].line.length;
    if (this.panels !== 5 && this.panels !== 10) throw new Error('AssertionError: line length');
    this.sd = this.panels === 10 ? 'doubles' : 'singles';
    const R = rows;
    const hasDp = R.map(r => numDownpress(r.line) > 0);
    // annotate_time_since_downpress / time_to_next_downpress
    this.tsp = new Array(this.n); this.ttn = new Array(this.n);
    let recent = null;
    for (let i = 0; i < this.n; i++) {
      this.tsp[i] = recent === null ? -1 : R[i].time - R[recent].time;
      if (hasDp[i]) recent = i;
    }
    let nextDp = null;
    for (let i = this.n - 1; i >= 0; i--) {
      this.ttn[i] = nextDp === null ? -1 : R[nextDp].time - R[i].time;
      if (hasDp[i]) nextDp = i;
    }
    // annotate_line_repeats_previous / next (1 and 2 the same)
    const std = R.map(r => r.line.replaceAll('2', '1'));
    this.repPrev = new Array(this.n).fill(false); this.repNext = new Array(this.n).fill(false);
    let pd = null;
    for (let i = 0; i < this.n; i++) { if (pd !== null && std[pd] === std[i]) this.repPrev[i] = true; if (hasDp[i]) pd = i; }
    let nd = null;
    for (let i = this.n - 1; i >= 0; i--) { if (nd !== null && std[nd] === std[i]) this.repNext[i] = true; if (hasDp[i]) nd = i; }
    this.numDp = R.map(r => numDownpress(r.line));
    // annotate_single_hold_ends_immediately
    this.holdEndsNow = R.map((r, i) => {
      if (!hasOne2(r.lwah)) return false;
      if (i + 1 >= this.n) throw new Error(`KeyError: ${i + 1}`);
      return r.lwah.replaceAll('2', '3') === R[i + 1].lwah;
    });
    // get_arrow_coordinates / get_prediction_coordinates
    this.arrowCoords = []; this.pc = [];
    R.forEach((r, i) => {
      let zeros = 0;
      for (let p = 0; p < r.lwah.length; p++) {
        const a = r.lwah[p];
        if (a === '1' || a === '2' || a === '3') {
          const c = { row: i, pos: p, limbIdx: p - zeros, down: a !== '3', lwah: r.lwah };
          this.arrowCoords.push(c);
          if (c.down) this.pc.push(c);
        }
        if (a === '0') zeros++;
      }
    });
    this.N = this.pc.length;
    this.rowToPcs = new Map();   // row -> [pc idx] (insertion order = chart order)
    this.pc.forEach((c, k) => { if (!this.rowToPcs.has(c.row)) this.rowToPcs.set(c.row, []); this.rowToPcs.get(c.row).push(k); });
    // get_previous_used_pred_coord_for_arrow
    const last = new Array(10).fill(null);
    this.prevPcForArrow = this.pc.map((c, k) => { const v = last[c.pos]; last[c.pos] = k; return v; });
    // get_previous_used_pred_coord: row -> last pc idx per arrow before that row (rows with any 1/2/3)
    this.rowToPrevs = new Map();
    const last2 = new Array(10).fill(null);
    const arrowRows = [...new Set(this.arrowCoords.map(c => c.row))].sort((a, b) => a - b);
    for (const r of arrowRows) {
      this.rowToPrevs.set(r, last2.slice());
      for (const k of this.rowToPcs.get(r) || []) last2[this.pc[k].pos] = k;
    }
    // get_time_since_last_same_arrow_use (from 'Line': 1/2/3)
    this.tslKey = new Map();
    const lastT = new Array(10).fill(null);
    R.forEach((r, i) => {
      for (let p = 0; p < r.line.length; p++) {
        const a = r.line[p];
        if (a === '1' || a === '2' || a === '3') {
          this.tslKey.set(i * 16 + p, lastT[p] !== null ? r.time - lastT[p] : -1);
          lastT[p] = r.time;
        }
      }
    });
  }
}

// ======================================================================
// Features (ml/featurizers.py ChartStructFeaturizer, ml/datapoints.py ArrowDataPoint)
// ======================================================================
const CONTEXT = 20, PREV_CONTEXT = 8;
class Featurizer {
  constructor(cs) {
    this.cs = cs;
    const N = cs.N, D = 10 + cs.panels;
    this.D = D;
    this.FA = (2 * CONTEXT + 1) * D + 1;                     // arrow features + chart level
    this.F = this.FA + 2 * CONTEXT + (2 * PREV_CONTEXT + 1);  // + limbs of nearby arrows + prev limbs
    // ArrowDataPoints (prediction coordinates only: context_with_hold_release is off)
    this.adp = cs.pc.map(c => {
      const row = cs.rows[c.row], line = row.lwah;
      let prior = false, next = false;
      if (c.row > 0) { const pl = cs.rows[c.row - 1].line; if (pl[c.pos] === '3' && [4, 9].includes(count(pl, '0'))) prior = true; }
      if (c.row + 1 < cs.n) { const nl = cs.rows[c.row + 1].line; if (nl[c.pos] === '3' && [4, 9].includes(count(nl, '0'))) next = true; }
      const holds = [];
      for (let p = 0; p < line.length; p++) if (line[p] === '3' || line[p] === '4') holds.push(p);
      const tsl = cs.tslKey.has(c.row * 16 + c.pos) ? cs.tslKey.get(c.row * 16 + c.pos) : -1;
      const fts = [c.pos, +line[c.pos], holds.length > 0 ? 1 : 0, prior ? 1 : 0, tsl, cs.tsp[c.row],
        count(line, '1') + count(line, '2'), lineIsBracketable(line) ? 1 : 0, cs.repPrev[c.row] ? 1 : 0, cs.repNext[c.row] ? 1 : 0];
      for (const ch of line) fts.push(+ch);
      return { fts, holds, prevPcIdxs: cs.rowToPrevs.get(c.row) };
    });
    // full feature matrix: arrow part filled once, limb part rewritten per limb guess
    this.X = new Float64Array(N * this.F);
    for (let i = 0; i < N; i++) {
      const o = i * this.F;
      for (let c = 0; c < 2 * CONTEXT + 1; c++) {
        const j = i - CONTEXT + c;
        for (let d = 0; d < D; d++) this.X[o + c * D + d] = (j >= 0 && j < N) ? this.adp[j].fts[d] : NaN;
      }
      this.X[o + this.FA - 1] = cs.level;
    }
    // next pc on the same arrow (whose "prev limb" a limb change moves)
    this.nextSameArrow = new Int32Array(N).fill(-1);
    cs.prevPcForArrow.forEach((p, k) => { if (p !== null) this.nextSameArrow[p] = k; });
  }
  // featurize_arrowlimbs_with_context, for rows `rows` (all when null)
  setLimbs(limbs, rows) {
    const N = this.cs.N, X = this.X, F = this.F, base = this.FA, prev = this.cs.prevPcForArrow;
    const fill = i => {
      const o = i * F + base;
      for (let k = 0; k < CONTEXT; k++) { const j = i - CONTEXT + k; X[o + k] = j >= 0 ? limbs[j] : -1; }
      for (let k = 0; k < CONTEXT; k++) { const j = i + 1 + k; X[o + CONTEXT + k] = j < N ? limbs[j] : -1; }
      const o2 = o + 2 * CONTEXT;
      for (let k = 0; k <= 2 * PREV_CONTEXT; k++) {
        const j = i - PREV_CONTEXT + k;
        X[o2 + k] = (j >= 0 && j < N && prev[j] !== null) ? limbs[prev[j]] : -1;
      }
    };
    if (rows === null) for (let i = 0; i < N; i++) fill(i); else for (const i of rows) fill(i);
  }
}

// ======================================================================
// LightGBM text model evaluator (binary objective, numerical + categorical splits)
// ======================================================================
class LGBModel {
  constructor(text) {
    const lines = text.split('\n');
    const get = (obj, key) => obj[key];
    let i = 0;
    const header = {};
    for (; i < lines.length && !lines[i].startsWith('Tree='); i++) {
      const e = lines[i].indexOf('=');
      if (e > 0) header[lines[i].slice(0, e)] = lines[i].slice(e + 1).trim();
    }
    if (!/^binary/.test(header.objective || '')) throw new Error(`unsupported objective ${header.objective}`);
    const sig = /sigmoid:([\d.eE+-]+)/.exec(header.objective);
    this.sigmoid = sig ? Number(sig[1]) : 1;
    this.nFeatures = Number(header.max_feature_idx) + 1;
    const trees = [];
    let cur = null;
    for (; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l.startsWith('Tree=')) { cur = {}; trees.push(cur); continue; }
      if (l === 'end of trees') break;
      if (!cur) continue;
      const e = l.indexOf('=');
      if (e > 0) cur[l.slice(0, e)] = l.slice(e + 1);
    }
    const nums = s => (s === undefined || s === '') ? [] : s.trim().split(/\s+/).map(Number);
    let nNodes = 0, nLeaves = 0, nCatB = 0, nCatT = 0;
    const parsed = trees.map(t => {
      const p = {
        nl: Number(get(t, 'num_leaves')), feat: nums(t.split_feature), thr: nums(t.threshold), dt: nums(t.decision_type),
        left: nums(t.left_child), right: nums(t.right_child), leaf: nums(t.leaf_value),
        catB: nums(t.cat_boundaries), catT: nums(t.cat_threshold),
      };
      if (t.is_linear && t.is_linear.trim() === '1') throw new Error('linear trees are not supported');
      nNodes += p.feat.length; nLeaves += p.leaf.length; nCatB += p.catB.length; nCatT += p.catT.length;
      return p;
    });
    // flat arrays
    this.nTrees = parsed.length;
    this.nodeOff = new Int32Array(this.nTrees); this.leafOff = new Int32Array(this.nTrees);
    this.catBOff = new Int32Array(this.nTrees); this.numLeaves = new Int32Array(this.nTrees);
    this.feat = new Int32Array(nNodes); this.thr = new Float64Array(nNodes); this.dt = new Uint8Array(nNodes);
    this.left = new Int32Array(nNodes); this.right = new Int32Array(nNodes);
    this.leaf = new Float64Array(nLeaves); this.catB = new Int32Array(nCatB); this.catT = new Uint32Array(nCatT);
    let no = 0, lo = 0, cbo = 0, cto = 0;
    parsed.forEach((p, t) => {
      this.nodeOff[t] = no; this.leafOff[t] = lo; this.catBOff[t] = cbo; this.numLeaves[t] = p.nl;
      for (let k = 0; k < p.feat.length; k++) {
        this.feat[no + k] = p.feat[k]; this.thr[no + k] = p.thr[k]; this.dt[no + k] = p.dt[k];
        this.left[no + k] = p.left[k]; this.right[no + k] = p.right[k];
      }
      this.leaf.set(p.leaf, lo);
      // cat boundaries index into this tree's cat_threshold words: shift to the flat array
      for (let k = 0; k < p.catB.length; k++) this.catB[cbo + k] = p.catB[k] + cto;
      for (let k = 0; k < p.catT.length; k++) this.catT[cto + k] = p.catT[k] >>> 0;
      no += p.feat.length; lo += p.leaf.length; cbo += p.catB.length; cto += p.catT.length;
    });
  }
  // raw score of the row starting at X[o] (LightGBM Tree::Predict / GBDT::PredictRaw)
  raw(X, o) {
    let sum = 0;
    const { feat, thr, dt, left, right, leaf, catB, catT } = this;
    for (let t = 0; t < this.nTrees; t++) {
      const lo = this.leafOff[t];
      if (this.numLeaves[t] <= 1) { sum += leaf[lo]; continue; }
      const no = this.nodeOff[t], cb = this.catBOff[t];
      let node = 0;
      while (node >= 0) {
        const k = no + node, d = dt[k];
        let v = X[o + feat[k]];
        if (v === v && v >= -1e-35 && v <= 1e-35) v = 0;   // (dense rows keep only |x| > kZeroThreshold or NaN)
        if (d & 1) {
          // CategoricalDecision
          let go = right[k];
          if (v === v) {
            const iv = Math.trunc(v);
            if (iv >= 0) {
              const ci = cb + thr[k];   // (threshold is the category set index)
              const w0 = catB[ci], nw = catB[ci + 1] - w0, w = Math.floor(iv / 32);
              if (w < nw && ((catT[w0 + w] >>> (iv % 32)) & 1)) go = left[k];
            }
          }
          node = go;
        } else {
          // NumericalDecision
          const missing = (d >> 2) & 3;   // 0 none, 1 zero, 2 NaN
          if (v !== v && missing !== 2) v = 0;
          if ((missing === 1 && v >= -1e-35 && v <= 1e-35) || (missing === 2 && v !== v)) node = (d & 2) ? left[k] : right[k];
          else node = v <= thr[k] ? left[k] : right[k];
        }
      }
      sum += leaf[lo + ~node];
    }
    return sum;
  }
  prob(X, o) { return 1 / (1 + Math.exp(-this.sigmoid * this.raw(X, o))); }
}

// ======================================================================
// PatternReasoner (reasoning/reasoners.py, reasoning/pattern_store.py)
// ======================================================================
const SAME = 2, ALT = 1;
class LimbReusePattern {
  constructor(dp, pattern) { this.dp = dp; this.pattern = pattern; if (dp.length !== pattern.length + 1) throw new Error('AssertionError'); }
  fill(start) {   // 0 left, 1 right
    const out = [start];
    for (const u of this.pattern) out.push(u === SAME ? out[out.length - 1] : 1 - out[out.length - 1]);
    return out;
  }
}
const SINGLES_PATTERNS = [
  [[['00010', 'l'], ['01000', 'r'], ['00100', 'l']], -10], [[['01000', 'r'], ['00010', 'l'], ['00100', 'r']], -10],
  [[['00001', 'l'], ['10000', 'r'], ['00100', 'l']], -10], [[['10000', 'r'], ['00001', 'l'], ['00100', 'r']], -10],
  [[['00001', 'r'], ['00010', 'l'], ['00100', 'r'], ['00001', 'l']], -20], [[['10000', 'l'], ['01000', 'r'], ['00100', 'l'], ['10000', 'r']], -20],
  [[['00001', 'l'], ['00100', 'r'], ['00010', 'l'], ['00001', 'r']], -20], [[['10000', 'r'], ['00100', 'l'], ['01000', 'r'], ['10000', 'l']], -20],
  [[['00010', 'l'], ['00100', 'r'], ['00001', 'l'], ['00010', 'r']], -20], [[['01000', 'r'], ['00100', 'l'], ['10000', 'r'], ['01000', 'l']], -20],
  [[['00001', 'l'], ['01000', 'r'], ['00100', 'l'], ['10000', 'r']], -20], [[['00010', 'l'], ['01000', 'r'], ['00100', 'l'], ['10000', 'r']], -20],
  [[['10000', 'r'], ['00010', 'l'], ['00100', 'r'], ['00001', 'l']], -20], [[['01000', 'r'], ['00010', 'l'], ['00100', 'r'], ['00001', 'l']], -20],
  [[['00001', 'l'], ['00100', 'r'], ['00010', 'l'], ['01000', 'r']], -20], [[['10000', 'r'], ['00100', 'l'], ['01000', 'r'], ['00010', 'l']], -20],
  [[['01000', 'l'], ['10000', 'r'], ['00001', 'l'], ['00010', 'r']], -20], [[['00010', 'r'], ['00001', 'l'], ['10000', 'r'], ['01000', 'l']], -20],
];
const DOUBLES_PATTERNS = [
  [[['0000010000', 'r'], ['0000001000', 'l'], ['0001000000', 'r'], ['0000100000', 'l']], -20],
  [[['0000100000', 'l'], ['0001000000', 'r'], ['0000001000', 'l'], ['0000010000', 'r']], -20],
  [[['0000001000', 'l'], ['0001000000', 'r'], ['0000010000', 'l'], ['0000100000', 'r']], -20],
  [[['0001000000', 'r'], ['0000001000', 'l'], ['0000100000', 'r'], ['0000010000', 'l']], -20],
  [[['0000010000', 'l'], ['0001000000', 'r'], ['0000001000', 'l'], ['0000100000', 'r']], -20],
  [[['0000100000', 'r'], ['0000001000', 'l'], ['0001000000', 'r'], ['0000010000', 'l']], -20],
  [[['0000010000', 'l'], ['0000100000', 'r'], ['0001000000', 'l'], ['0000100000', 'r']], -20],
  [[['0000100000', 'r'], ['0000010000', 'l'], ['0000001000', 'r'], ['0000010000', 'l']], -20],
  [[['0000000100', 'l'], ['0000001000', 'r'], ['0000010000', 'l'], ['0000100000', 'r']], -20],
  [[['0010000000', 'r'], ['0001000000', 'l'], ['0000100000', 'r'], ['0000010000', 'l']], -20],
  [[['0000100000', 'r'], ['0000010000', 'l'], ['0000001000', 'r'], ['0000000100', 'l']], -20],
  [[['0000010000', 'l'], ['0000100000', 'r'], ['0001000000', 'l'], ['0010000000', 'r']], -20],
  [[['0000000100', 'r'], ['0000010000', 'l'], ['0000100000', 'r'], ['0010000000', 'l']], -20],
];
// line_patterns_to_score = singles | doubles (+ singles patterns on each half of doubles); a dict: one score per pattern
const LINE_PATTERNS = (() => {
  const m = new Map();
  const put = (pat, s) => m.set(pat.map(([l, f]) => l + f).join('|'), [pat.map(([l, f]) => [l, f === 'l' ? 0 : 1]), s]);
  for (const [p, s] of SINGLES_PATTERNS) put(p, s);
  const dbl = new Map();
  const putD = (pat, s) => dbl.set(pat.map(([l, f]) => l + f).join('|'), [pat, s]);
  for (const [p, s] of DOUBLES_PATTERNS) putD(p, s);
  for (const [p, s] of SINGLES_PATTERNS) {
    putD(p.map(([l, f]) => [l + '00000', f]), s);
    putD(p.map(([l, f]) => ['00000' + l, f]), s);
  }
  for (const [, [p, s]] of dbl) put(p, s);
  return [...m.values()];
})();
function scoreRun(acs, limbs) {
  let total = 0;
  for (const [pat, s] of LINE_PATTERNS) {
    const L = pat.length;
    let n = 0;
    for (let i = 0; i + L <= acs.length; i++) {
      let ok = true;
      for (let k = 0; k < L; k++) if (acs[i + k].lwah !== pat[k][0] || limbs[i + k] !== pat[k][1]) { ok = false; break; }
      if (ok) n++;
    }
    total += s * n;
  }
  return total;
}

class PatternReasoner {
  constructor(cs) {
    this.cs = cs;
    this.MIN_T = 1 / 13; this.MAX_T = 1 / 2.5; this.MIN_RUN = 5;
  }
  isInRun(s, q) {
    const cs = this.cs, sl = cs.rows[s].lwah, ql = cs.rows[q].lwah;
    const jackCenter = cs.repPrev[q] && hasCenterArrow(ql);
    const sOk = sl.includes('1') || cs.holdEndsNow[s], qOk = ql.includes('1') || cs.holdEndsNow[q];
    return cs.tsp[s] >= this.MIN_T && cs.tsp[q] >= this.MIN_T && cs.tsp[q] < this.MAX_T && cs.ttn[q] >= this.MIN_T &&
      numDownpress(sl) === 1 && numDownpress(ql) === 1 && !sl.includes('4') && !sl.includes('3') &&
      !ql.includes('4') && !ql.includes('3') && !jackCenter && sOk && qOk;
  }
  isRunStart(s, q) {
    const cs = this.cs, sl = cs.rows[s].lwah, ql = cs.rows[q].lwah;
    const jackCenter = cs.repPrev[q] && hasCenterArrow(ql);
    const sOk = sl.includes('1') || cs.holdEndsNow[s];
    const sTime = cs.tsp[s] >= this.MIN_T || cs.tsp[s] === -1;
    return sTime && cs.tsp[q] >= this.MIN_T && cs.tsp[q] < this.MAX_T && numDownpress(sl) === 1 && sOk &&
      !sl.includes('4') && !sl.includes('3') && !jackCenter;
  }
  findRuns() {
    const cs = this.cs;
    let runs = [], cur = null;
    for (let r = 0; r < cs.n; r++) {
      if (!(cs.numDp[r] > 0)) continue;
      if (cur === null) cur = [r];
      else if (this.isInRun(cur[0], r)) cur.push(r);
      else {
        if (cur.length >= this.MIN_RUN) {
          if (cur[0] > 0 && this.isRunStart(cur[0] - 1, cur[0])) cur.unshift(cur[0] - 1);
          runs.push(cur);
        }
        cur = [r];
      }
    }
    // merge (as written it compares run[1] with the next run's first row: a no-op in practice, kept as is)
    for (;;) {
      const out = []; let changed = false, idx = 0;
      while (idx < runs.length) {
        const run = runs[idx];
        if (idx + 1 === runs.length) { out.push(run); break; }
        const nx = runs[idx + 1];
        if (run[1] === nx[0] + 1) { out.push([run[0], nx[1]]); changed = true; idx++; } else out.push(run);
        idx++;
      }
      runs = out;
      if (!changed) break;
    }
    const pats = [];
    for (const run of runs) {
      const lp = run.slice(0, -1).map(r => cs.repNext[r] ? SAME : ALT);
      const dp = run.map(r => {
        const k = cs.pc.findIndex(c => c.row === r && c.limbIdx === 0);
        if (k < 0) throw new Error(`AssertionError: bad row_idx=${r}`);
        return k;
      });
      pats.push(new LimbReusePattern(dp, lp));
    }
    return pats;
  }
  propose() {
    const pats = this.findRuns();
    const pred = new Array(this.cs.N).fill(-1), abst = [];
    for (const p of pats) {
      const acs = p.dp.map(i => this.cs.pc[i]);
      const L = p.fill(0), R = p.fill(1);
      const ls = scoreRun(acs, L), rs = scoreRun(acs, R);
      const limbs = ls > rs ? L : ls < rs ? R : null;
      if (limbs === null) { abst.push(p); continue; }
      p.dp.forEach((d, k) => { pred[d] = limbs[k]; });
    }
    return [pred, abst];
  }
}

// ======================================================================
// Tactician (ml/tactics.py)
// ======================================================================
const matchesNext = a => a.map((v, i) => (i + 1 < a.length && v === a[i + 1]) ? 1 : 0);
const matchesPrev = a => a.map((v, i) => (i > 0 && v === a[i - 1]) ? 1 : 0);
const argmaxFirst = a => { let b = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[b]) b = i; return b; };

class Tactician {
  constructor(cs, fcs, models) {
    this.cs = cs; this.fcs = fcs; this.m = models;
    this.N = cs.N;
    const X = fcs.X, F = fcs.F, N = this.N;
    // arrow-only models: fixed per chart (lru_cache in Python)
    const probs = model => { const p = new Float64Array(N); for (let i = 0; i < N; i++) p[i] = model.prob(X, i * F); return p; };
    this.pArrow = probs(models.arrows_to_limb);
    this.pNext = probs(models.arrows_to_matchnext);
    this.pPrev = probs(models.arrows_to_matchprev);
    this.lpNext = Array.from(this.pNext, p => [Math.log(1 - p), Math.log(p)]);
    this.lpPrev = Array.from(this.pPrev, p => [Math.log(1 - p), Math.log(p)]);
    this._limbs = null; this._pLimb = new Float64Array(N);
    this.nScore = 0;
  }
  // np.round of a probability (half to even: 0.5 -> 0)
  static rnd(p) { return p > 0.5 ? 1 : 0; }
  predictArrow() { return Array.from(this.pArrow, Tactician.rnd); }
  predictMatchnext() { return Array.from(this.pNext, Tactician.rnd); }
  // arrowlimbs_to_limb probabilities for a limb guess. A row's features depend on the limbs within 20
  // notes and on the previous limb on the same arrow nearby, so after a small change only those rows
  // are evaluated again (the numbers are the same as a full pass).
  arrowlimbProbs(limbs) {
    const N = this.N, fcs = this.fcs, model = this.m.arrowlimbs_to_limb, F = fcs.F, X = fcs.X;
    let rows = null;
    if (this._limbs) {
      const changed = [];
      for (let i = 0; i < N; i++) if (limbs[i] !== this._limbs[i]) changed.push(i);
      if (changed.length * 60 < N) {
        const set = new Set();
        for (const k of changed) {
          for (let i = Math.max(0, k - CONTEXT); i <= Math.min(N - 1, k + CONTEXT); i++) set.add(i);
          const j = fcs.nextSameArrow[k];
          if (j >= 0) for (let i = Math.max(0, j - PREV_CONTEXT); i <= Math.min(N - 1, j + PREV_CONTEXT); i++) set.add(i);
        }
        rows = [...set];
      }
    }
    fcs.setLimbs(limbs, rows);
    if (rows === null) for (let i = 0; i < N; i++) this._pLimb[i] = model.prob(X, i * F);
    else for (const i of rows) this._pLimb[i] = model.prob(X, i * F);
    this._limbs = limbs.slice();
    return this._pLimb;
  }
  predictArrowlimbs(limbs) { return Array.from(this.arrowlimbProbs(limbs), Tactician.rnd); }
  predictArrowlimbsLogp(limbs) { return Array.from(this.arrowlimbProbs(limbs), p => [Math.log(1 - p), Math.log(p)]); }

  score(pl) {
    this.nScore++;
    const p = this.arrowlimbProbs(pl);
    let a = 0;
    for (let i = 0; i < this.N; i++) a += Math.log(pl[i] ? p[i] : 1 - p[i]);
    const mn = matchesNext(pl), mp = matchesPrev(pl);
    let b = 0, c = 0;
    for (let i = 0; i < this.N; i++) b += this.lpNext[i][mn[i]];
    for (let i = 0; i < this.N; i++) c += this.lpPrev[i][mp[i]];
    return a + (b + c) / 2;
  }
  labelFlipImprovement(pl) {
    const p = this.arrowlimbProbs(pl);
    const mn = matchesNext(pl), mp = matchesPrev(pl);
    return pl.map((l, i) => {
      const lw = [Math.log(1 - p[i]), Math.log(p[i])];
      const cur = lw[l] + (this.lpNext[i][mn[i]] + this.lpPrev[i][mp[i]]) / 2;
      const flip = lw[1 - l] + (this.lpNext[i][1 - mn[i]] + this.lpPrev[i][1 - mp[i]]) / 2;
      return flip - cur;
    });
  }

  initialPredict(init, abst) {
    let pl = this.predictArrow();
    for (let i = 0; i < this.N; i++) if (init[i] !== -1) pl[i] = init[i];
    pl = this.enforceArrowAfterHoldRelease(pl);
    pl = this.predictArrowlimbs(pl);
    pl = this.enforceArrowAfterHoldRelease(pl);
    for (const p of abst) pl = this.decideLimbReusePattern(p, pl);
    return pl;
  }
  decideLimbReusePattern(pat, pl) {
    const cs = this.cs, dp = pat.dp;
    const put = start => { const f = pat.fill(start); dp.forEach((d, k) => { pl[d] = f[k]; }); return pl; };
    if (dp[0] === 0) {
      let start = null;
      const a = cs.pc[0].pos;
      if (cs.sd === 'singles') { if (a < 2) start = 0; else if (a > 2) start = 1; }
      else start = a < 5 ? 0 : 1;
      if (start !== null) return put(start);
    }
    if (dp[0] > 0) {
      const init = cs.pc[dp[0]].row;
      const prev = cs.rows[init - 1].lwah, ia = cs.pc[dp[0]].pos;
      const prevs = cs.rowToPrevs.get(init - 1);
      if (hasOne3(prev)) {
        const hra = prev.indexOf('3'), hl = pl[prevs[hra]];
        return put(hra === ia ? hl : 1 - hl);
      } else if (isHoldRelease(prev)) {
        const hras = []; for (let p = 0; p < prev.length; p++) if (prev[p] === '3') hras.push(p);
        if (hras.includes(ia)) return put(pl[prevs[ia]]);
      }
    }
    return this.mlScoreLimbReusePattern(pat, pl);
  }
  mlScoreLimbReusePattern(pat, pl) {
    const L = pl.slice(), R = pl.slice();
    pat.fill(0).forEach((v, k) => { L[pat.dp[k]] = v; });
    pat.fill(1).forEach((v, k) => { R[pat.dp[k]] = v; });
    const ls = this.score(L), rs = this.score(R);
    return ls > rs ? L : ls < rs ? R : pl;
  }
  flipLabelsByScore(pl) {
    const imp = this.labelFlipImprovement(pl);
    const cand = []; imp.forEach((v, i) => { if (v > 0) cand.push(i); });
    const out = pl.slice();
    let s = 0;
    while (s < cand.length) {
      let e = s; while (e + 1 < cand.length && cand[e + 1] === cand[e] + 1) e++;
      const st = cand[s], en = cand[e] + 1;
      const best = st + argmaxFirst(imp.slice(st, en));
      out[best] = 1 - out[best];
      s = e + 1;
    }
    return out;
  }
  flipJackSections(pl) {
    const pmn = this.predictMatchnext();
    const orig = pl.slice(), out = pl.slice();
    let i = 0;
    while (i < pmn.length) {
      if (pmn[i] !== 1) { i++; continue; }
      let e = i; while (e < pmn.length && pmn[e] === 1) e++;
      const start = i, end = Math.min(e + 1, this.N);
      i = e;
      const sub = pl.slice(start, end);
      if (new Set(sub).size === 1) continue;
      const L = orig.slice(); L.fill(0, start, end);
      const R = orig.slice(); R.fill(1, start, end);
      const ls = this.score(L), rs = this.score(R);
      out.fill(ls > rs ? 0 : 1, start, end);
    }
    return out;
  }
  fixDoubleDoublestep(pl) {
    const thr = Math.log(1 - 0.9), lenLimit = 12, minImp = 2;
    const mn = matchesNext(pl);
    const applied = mn.map((m, i) => this.lpNext[i][m]);
    const cands = []; applied.forEach((v, i) => { if (v < thr) cands.push(i); });
    for (const cand of cands) {
      const start = cand + 1;
      const ends = [];
      for (let k = start; k < Math.min(start + lenLimit, applied.length); k++) if (applied[k] < -0.2) ends.push(k);
      let bestImp = 0, best = pl;
      const base = this.score(pl);
      for (const ei of ends) {
        const end = ei + 1;
        const p2 = pl.slice();
        for (let k = start; k < end; k++) p2[k] = 1 - p2[k];
        const imp = (this.score(p2) - base) / (end - start);
        if (imp > bestImp) { bestImp = imp; best = p2; }
      }
      if (bestImp >= minImp) pl = best;
    }
    return pl;
  }
  enforceArrowAfterHoldRelease(pl) {
    const cs = this.cs, R = cs.rows;
    for (let r = 0; r + 1 < cs.n; r++) {
      const l1 = R[r].lwah, l2 = R[r + 1].lwah;
      if (!(hasOne3(l1) && numDownpress(l2) === 1 && !l1.includes('4') && !l2.includes('4'))) continue;
      const hra = l1.indexOf('3');
      let na = -1; for (let p = 0; p < l2.length; p++) if (l2[p] !== '0') { na = p; break; }
      const hpc = cs.rowToPrevs.get(r)[hra], dpc = cs.rowToPcs.get(r + 1)[0];
      if (hpc === null) throw new Error('hold release without a hold');
      const hl = pl[hpc], dl = pl[dpc];
      if (hra === na) { if (hl !== dl) pl[dpc] = hl; }
      else if (hl === dl) pl[dpc] = 1 - hl;
    }
    return pl;
  }
  removeUnforcedBrackets(pl) {
    pl = pl.slice();
    for (const [r, pcs] of this.cs.rowToPcs) {
      if (pcs.length === 2 && pl[pcs[0]] === pl[pcs[1]] && lineIsBracketable(this.cs.rows[r].lwah)) { pl[pcs[0]] = 0; pl[pcs[1]] = 1; }
    }
    return pl;
  }
  beamSearch(pl, width, nIter) {
    const topFlip = p => {
      const imp = this.labelFlipImprovement(p);
      const sorted = imp.slice().sort((a, b) => a - b);
      const t = sorted[Math.max(0, sorted.length - width)];
      // (np.where returns a tuple: every index above the threshold is flipped at once, one child per input)
      const q = p.slice();
      imp.forEach((v, i) => { if (v > t) q[i] = 1 - q[i]; });
      return q;
    };
    let inp = [pl];
    const all = [pl];
    for (let i = 0; i < nIter; i++) { inp = inp.map(topFlip); all.push(...inp); }
    const scores = all.map(p => this.score(p));
    let b = 0; for (let i = 1; i < scores.length; i++) if (scores[i] > scores[b]) b = i;
    return all[b];
  }
  // dict score -> limbs; a later equal score replaces the earlier one; the best is the max key
  static bestOf(entries) {
    const m = new Map();
    for (const [s, v] of entries) m.set(s, v);
    let best = -Infinity, found = false, val;
    for (const [s, v] of m) if (!found || s > best) { best = s; val = v; found = true; }
    return val;
  }
  detectImpossibleMultihit(pl) {
    pl = pl.slice();
    for (const [, pcs] of this.cs.rowToPcs) {
      if (pcs.length <= 1) continue;
      const lefts = [], rights = [];
      pcs.forEach(k => (pl[k] === 0 ? lefts : rights).push(this.cs.pc[k].pos));
      if (oneFootMultihitPossible(lefts) && oneFootMultihitPossible(rights)) continue;
      const combos = multihitToValidFeet(pcs.map(k => this.cs.pc[k].pos));
      if (!combos.length) continue;
      const entries = combos.map(cb => { const p = pl.slice(); cb.forEach((l, j) => { p[pcs[j]] = l; }); return [this.score(p), cb]; });
      const best = Tactician.bestOf(entries);
      best.forEach((l, j) => { pl[pcs[j]] = l; });
    }
    return pl;
  }
  detectImpossibleLinesWithHolds(pl) {
    pl = pl.slice();
    const cs = this.cs, adps = this.fcs.adp;
    const rows = [...new Set(cs.pc.filter((c, i) => adps[i].holds.length).map(c => c.row))].sort((a, b) => a - b);
    for (const r of rows) {
      const rpcs = cs.rowToPcs.get(r);
      const holdPos = adps[rpcs[0]].holds, prevs = adps[rpcs[0]].prevPcIdxs;
      const holdPcs = holdPos.map(p => prevs[p]);
      const hl = [], hr = [], cl = [], cr = [];
      holdPcs.forEach(k => (pl[k] === 0 ? hl : hr).push(cs.pc[k].pos));
      rpcs.forEach(k => (pl[k] === 0 ? cl : cr).push(cs.pc[k].pos));
      const allL = [...hl, ...cl], allR = [...hr, ...cr];
      if (oneFootMultihitPossible(allL) && oneFootMultihitPossible(allR)) continue;
      const arrows = [...allL, ...allR].sort((a, b) => a - b);
      const combos = multihitToValidFeet(arrows);
      const posToPc = new Map();
      for (const k of [...holdPcs, ...rpcs]) posToPc.set(cs.pc[k].pos, k);
      const allPcs = arrows.map(p => posToPc.get(p));
      const valid = combos.filter(cb => arrows.every((p, j) => !((hl.includes(p) && cb[j] !== 0) || (hr.includes(p) && cb[j] !== 1))));
      if (!valid.length) continue;
      const entries = valid.map(cb => { const p = pl.slice(); cb.forEach((l, j) => { p[allPcs[j]] = l; }); return [this.score(p), cb]; });
      const best = Tactician.bestOf(entries);
      best.forEach((l, j) => { pl[allPcs[j]] = l; });
    }
    return pl;
  }
}

// ======================================================================
// User patterns (ml/user_patterns.py) — data from tools/export_ai.py
// ======================================================================
const mirror = (p, n) => n === 5 ? 4 - p : 9 - p;
function gapClass(gap, sameT) {
  if (gap < sameT) return 0;
  return Math.trunc(Math.min(8, Math.max(1, roundHalfEven(Math.log2(gap / 0.05)) + 2)));
}
class UserPatterns {
  constructor(data) { this.d = data; this.sigCache = new Map(); this.stats = new Map(); for (const [n, a, b, be, af, br, jp] of data.bracket_stats) this.stats.set(`${n}|${a},${b}|${be}|${af}`, [br, jp]); }
  static fp(n, cols, gaps) { return `${n}|${cols.join(',')}|${gaps.join(',')}`; }
  sigs(window) {
    if (this.sigCache.has(window)) return this.sigCache.get(window);
    const sigs = new Map();
    for (const ch of this.d.charts) {
      const L = ch.pos.length;
      for (const mir of [false, true]) {
        const pos = mir ? ch.pos.map(p => mirror(p, ch.panels)) : ch.pos;
        for (let i = 0; i < L; i++) {
          const lo = i - window, hi = i + window;
          if (lo < 0 || hi >= L || !ch.checked[i]) continue;
          const key = UserPatterns.fp(ch.panels, pos.slice(lo, hi + 1), ch.gap.slice(lo, hi));
          if (!sigs.has(key)) sigs.set(key, [0, 0]);
          const limb = ch.limb[i];
          if (limb === 0 || limb === 1) sigs.get(key)[mir ? 1 - limb : limb]++;
        }
      }
    }
    this.sigCache.set(window, sigs);
    return sigs;
  }
  fingerprints(cs, window) {
    const n = cs.panels, pos = cs.pc.map(c => c.pos), t = cs.pc.map(c => cs.rows[c.row].time);
    const gaps = []; for (let j = 0; j + 1 < t.length; j++) gaps.push(gapClass(t[j + 1] - t[j], this.d.same_t));
    return pos.map((_, i) => {
      const lo = i - window, hi = i + window;
      if (lo < 0 || hi >= pos.length) return null;
      return UserPatterns.fp(n, pos.slice(lo, hi + 1), gaps.slice(lo, hi));
    });
  }
  spots(cs, window) { const s = this.sigs(window); return this.fingerprints(cs, window).map(fp => fp !== null && s.has(fp)); }
  feet(cs, window) {
    const s = this.sigs(window);
    return this.fingerprints(cs, window).map(fp => {
      const v = fp !== null ? s.get(fp) : undefined;
      if (v && v[0] + v[1] && Math.max(v[0], v[1]) / (v[0] + v[1]) >= this.d.agree) return v[0] > v[1] ? 0 : 1;
      return -1;
    });
  }
  bracketRows(cs) {
    const n = cs.panels, order = [...cs.rowToPcs.keys()].sort((a, b) => a - b), out = [];
    order.forEach((r, q) => {
      const ks = cs.rowToPcs.get(r);
      if (ks.length !== 2 || !lineIsBracketable(cs.rows[r].lwah)) return;
      const [a, b] = ks.map(k => cs.pc[k].pos).sort((x, y) => x - y);
      const m = [mirror(a, n), mirror(b, n)].sort((x, y) => x - y);
      const pair = (a < m[0] || (a === m[0] && b <= m[1])) ? [a, b] : m;
      const before = q > 0 ? gapClass(cs.rows[r].time - cs.rows[order[q - 1]].time, this.d.same_t) : 9;
      const after = q + 1 < order.length ? gapClass(cs.rows[order[q + 1]].time - cs.rows[r].time, this.d.same_t) : 9;
      const s = this.stats.get(`${n}|${pair[0]},${pair[1]}|${before}|${after}`);
      if (s && s[0] + s[1] >= this.d.bracket_min && s[0] / (s[0] + s[1]) >= this.d.bracket_share) out.push([ks[0], ks[1]]);
    });
    return out;
  }
}

// ======================================================================
// Pipeline (ml/predictor.py run_prediction_pipeline)
// ======================================================================
function runPipeline(cs, fcs, models, up, window) {
  const tac = new Tactician(cs, fcs, models);
  let [pred, abst] = new PatternReasoner(cs).propose();
  const spots = up ? up.spots(cs, window) : null;
  const anySpot = spots && spots.some(Boolean);
  if (anySpot) {
    pred = pred.slice();
    spots.forEach((s, i) => { if (s) pred[i] = -1; });
    abst = abst.filter(p => !p.dp.some(i => spots[i]));
  }
  const seen = [];
  const keep = p => seen.push([tac.score(p), p.slice()]);
  pred = tac.initialPredict(pred, abst); keep(pred);
  pred = tac.enforceArrowAfterHoldRelease(pred); keep(pred);
  pred = tac.flipLabelsByScore(pred); keep(pred);
  pred = tac.flipJackSections(pred); keep(pred);
  pred = tac.beamSearch(Tactician.bestOf(seen), 5, 3); keep(pred);
  pred = tac.fixDoubleDoublestep(pred); keep(pred);
  pred = Tactician.bestOf(seen).slice();
  pred = tac.enforceArrowAfterHoldRelease(pred);
  pred = tac.detectImpossibleMultihit(pred);
  pred = tac.detectImpossibleLinesWithHolds(pred);
  if (cs.level <= 15) {
    const before = pred.slice();
    pred = tac.removeUnforcedBrackets(pred);
    if (anySpot) spots.forEach((s, i) => { if (s) pred[i] = before[i]; });
  }
  if (up) {
    const feet = up.feet(cs, window);
    if (feet.some(f => f >= 0)) {
      pred = pred.slice();
      feet.forEach((f, i) => { if (f >= 0) pred[i] = f; });
      pred = tac.detectImpossibleMultihit(pred);
      pred = tac.detectImpossibleLinesWithHolds(pred);
    }
    const rows = up.bracketRows(cs).filter(([i, j]) => pred[i] !== pred[j]);
    if (rows.length) {
      const lp = tac.predictArrowlimbsLogp(pred);
      pred = pred.slice();
      for (const [i, j] of rows) { const limb = lp[i][0] + lp[j][0] >= lp[i][1] + lp[j][1] ? 0 : 1; pred[i] = pred[j] = limb; }
      pred = tac.detectImpossibleMultihit(pred);
      pred = tac.detectImpossibleLinesWithHolds(pred);
    }
  }
  return { pred, nScore: tac.nScore };
}

// ======================================================================
// Loading and the public API
// ======================================================================
let _loaded = null;
const defaultLoader = async rel => {
  const r = await fetch(new URL('./assets/ai/' + rel, import.meta.url));
  if (!r.ok) throw new Error(`AI 모델 파일을 못 읽음: ${rel} (${r.status})`);
  return r.text();
};
// loader(relPath) -> text; the default fetches assets/ai/ next to this file
export function loadModels(loader = defaultLoader) {
  if (_loaded) return _loaded;
  _loaded = (async () => {
    const { name } = JSON.parse(await loader('current.json'));
    const man = JSON.parse(await loader(`${name}/manifest.json`));
    const suites = {};
    for (const sd of ['singles', 'doubles']) {
      const s = {};
      await Promise.all(['arrows_to_limb', 'arrowlimbs_to_limb', 'arrows_to_matchnext', 'arrows_to_matchprev'].map(async k => {
        s[k] = new LGBModel(await loader(`${name}/${man.files[`${k}-${sd}`]}`));
      }));
      suites[sd] = s;
    }
    const up = man.user_patterns ? new UserPatterns(JSON.parse(await loader(`${name}/user_patterns.json`))) : null;
    return { name, suites, up };
  })();
  _loaded.catch(() => { _loaded = null; });
  return _loaded;
}
export async function modelName(loader) { return (await loadModels(loader)).name; }

// UCS text -> { notes: [{time, col, limb: 'l'|'r'}] in chart order, ssc } (what server.py /predict returns)
// (userPatterns: false skips the user-patterns step, as a model whose config has no model.user_patterns)
export async function predictUCS(text, { title = 'UCS', level = 15, window = 3, loader, userPatterns = true } = {}) {
  const { suites, up } = await loadModels(loader);
  level = Number.parseInt(level, 10);
  if (!Number.isFinite(level)) level = 15;
  window = Math.max(1, Math.min(8, Number.parseInt(window, 10) || 3));
  text = text.replace(/^﻿/, '');
  const sc = ucsToSsc(text, title, level);
  const rows = sscToRows(sc);
  const cs = new Chart(rows, level);
  if (!cs.N) throw new Error('no downpress notes');
  const fcs = new Featurizer(cs);
  const { pred } = runPipeline(cs, fcs, suites[cs.sd], userPatterns ? up : null, window);
  const notes = cs.pc.map((c, i) => ({ time: rows[c.row].time, col: c.pos, limb: 'lr'[pred[i]] }));
  return { notes, ssc: sscToText(sc) };
}

// for the tests (tools / node)
export const _internal = { ucsToSsc, sscToRows, Chart, Featurizer, LGBModel, PatternReasoner, Tactician, runPipeline, UserPatterns };
