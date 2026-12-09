// UCS chart editor for the viewer's left pane — the features of PIUUCSMaker (new / open / download
// UCS, blocks with BPM·Delay·Beat·Split·Rows, taps and holds, selection with cut / copy / paste,
// flips and mirror, undo / redo, zoom, input spacing, beat sound, total combo, light / dark) plus the
// foot of every note (자동 / 수동) and 겹발·즈레 links drawn as lines between notes.
// Nothing here recomputes the 3D footing: "적용" hands the chart over (opts.onApply).
//
// Data: blocks [{bpm, delay(ms), beat, split, rows: [[cell|null] x cols]}]. A cell is
// {k: 'X'|'M'|'H'|'W', foot?: 0|1, fixed?: true, link?: id}. X tap, M hold start, H hold body,
// W hold end (as in the UCS text). Foot / fixed / link live on X and M.

const SNAPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
const ZOOMS = [1, 2, 3, 4, 6, 8, 16, 32, 64];   // (1x: a beat BEAT_H px high)
const COL5 = ['#2f6fff', '#e8413a', '#f0c419', '#e8413a', '#2f6fff'];
const ANG5 = [-135, -45, null, 45, 135];
// PADT: the chart starts this far down; following playback the judgement line (with the receptor
// arrows, as in the old note lane) stays pinned this far from the top and the notes scroll up to it
let GUT = 58, RIGHT = 124;   // (narrower when fitted to a phone: see setFit)
const PADT = 36, ROW_H = 22, BEAT_H = 48;   // BEAT_H: px per beat at 1x
// flips: X = left↔right, Y = up↔down panels, M = both (DL↔UR, UL↔DR)
const FLIP = {
  5: { x: [4, 3, 2, 1, 0], y: [1, 0, 2, 4, 3], m: [3, 4, 2, 0, 1] },
  10: { x: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0], y: [1, 0, 2, 4, 3, 6, 5, 7, 9, 8], m: [8, 9, 7, 5, 6, 3, 4, 2, 0, 1] },
};

import { skin, skinReady } from './notes_skin.js';

export function createEditor(opts) {
  const host = opts.host;
  // ---------- state ----------
  let name = 'CS001', mode = 'Single', blocks = [], nCols = 5;
  let lay = null, noteList = [];
  let undo = [], redo = [];
  let zoomI = 0, snapI = 0, tool = 'note', autoFeet = true, dark = true, muted = false, tickMode = 'note', volume = 0.5, follow = true;
  let dirty = false, holdArm = null, selectArm = false, sel = null, clip = null;
  let hover = { g: -1, c: -1 }, drag = null, menuAt = null;
  let lastNow = 0, lastPlaying = false;

  // ---------- DOM ----------
  host.innerHTML = `
    <div class="ed-bar">
      <div class="ed-grp" title="파일">
        <button data-a="new" title="새 UCS">새로</button>
        <button data-a="save" title="저장 (Ctrl+S): 열었거나 한 번 저장한 파일에 바로 덮어씀 (처음이면 위치를 물음)">저장</button>
        <button data-a="download" title="UCS 파일로 다른 이름으로 저장">UCS로</button>
        <button data-a="ppv" title="PPV 파일로 다른 이름으로 저장: 채보 + 발 배치(고정 여부) + 겹발/즈레 연결 + 레벨·오프셋·계산 설정">PPV로</button>
      </div>
      <div class="ed-grp">
        <button data-a="undo" title="실행 취소 (Ctrl+Z)">↶</button>
        <button data-a="redo" title="다시 실행 (Ctrl+Y)">↷</button>
      </div>
      <div class="ed-grp" title="채보 배율 (Ctrl+휠)">
        <button data-a="zout" title="축소 (Ctrl+휠)">－</button><select data-a="zoomVal" title="채보 배율">${ZOOMS.map((z, i) => `<option value="${i}">${z}x</option>`).join('')}</select><button data-a="zin" title="확대 (Ctrl+휠)">＋</button>
      </div>
    </div>
    <div class="ed-bar">
      <button data-a="tool" class="ed-tog" title="노트 편집 / 발 편집">노트 편집</button>
      <button data-a="auto" class="ed-tog" title="발 편집 방식: 자동 = 발을 정하면 뒤 노트가 번갈아 다시 정해짐(다음 고정 노트까지), 수동 = 정한 노트만 바뀜">발: 자동</button>
      <button data-a="refill" title="고정하지 않은 노트의 발을 지금 자동으로 다시 정함">발 다시 정하기</button>
      <button data-a="feetShow" class="ed-tog" title="노트 위의 발 배치 표시 (L/R · 고정 표시 · 겹발/즈레 연결선) 켜기/끄기">발 표시: 켬</button>
      <span class="ed-sep"></span>
      <button data-a="gimmick" title="BPM 기믹: 선택한 범위(없으면 지금 줄부터)의 스크롤 속도를 바꾸거나 정지를 넣음 — 블록 나누기와 BPM·Split 조정을 자동으로">기믹</button>
      <button data-a="aggregate" title="총 콤보">콤보</button>
    </div>
    <div class="ed-bar ed-bar-sub">
      <button data-a="mute" title="박자음: 노트 = 채보의 노트마다 / 밟기 = 모델이 발판을 실제로 누르는 순간마다 (누른 채 이어지는 롱노트는 처음 한 번) / 끔">박자음: 노트</button>
      <input data-a="vol" type="range" min="0" max="1" step="0.05" value="0.5" title="박자음 크기">
      <label class="ed-inl" title="재생 위치를 따라 화면 이동"><input data-a="follow" type="checkbox" checked>따라가기</label>
      <span style="flex:1"></span>
      <button data-a="theme" title="밝게 / 어둡게">밝게</button>
    </div>
    <div class="ed-info" data-a="info"></div>
    <div class="ed-scroll"><div class="ed-spacer"></div><canvas class="ed-cv"></canvas></div>
    <div class="ed-bar ed-applybar">
      <button data-a="apply" class="ed-apply" title="고친 채보로 발 배치·모션을 다시 계산">적용</button>
      <select data-a="applyMode" title="적용할 때 발: 고정하지 않은 노트를 AI가 예측 / 에디터의 발 그대로">
        <option value="ai">고정 안 된 발은 AI</option><option value="editor">에디터 발 그대로</option></select>
      <span class="ed-dirty" data-a="dirty"></span>
    </div>
    <div class="ed-menu" hidden></div>
    <div class="ed-modal" hidden><div class="ed-dlg"></div></div>`;
  const q = s => host.querySelector(s), qa = a => host.querySelector(`[data-a="${a}"]`);
  const scrollEl = q('.ed-scroll'), spacer = q('.ed-spacer'), cv = q('.ed-cv'), g2 = cv.getContext('2d');
  const menu = q('.ed-menu'), modal = q('.ed-modal'), dlg = q('.ed-dlg');

  // ---------- geometry ----------
  // the lanes' width: fixed on a desktop; fitted to the width given (a phone) — as wide as fits, 20–64 px
  let fitW = 0;
  const cellW = () => fitW ? Math.max(20, Math.min(64, Math.floor((fitW - GUT - RIGHT) / nCols))) : (nCols === 10 ? 32 : 44);
  const padGap = () => 0;   // (doubles: every lane the same width apart, no gap between the pads)
  const lanesW = () => cellW() * nCols + padGap();
  const width = () => GUT + lanesW() + RIGHT;
  // a beat is the same height everywhere (rows = a beat / Split): the chart scrolls by the BPM, as in the
  // game — with a fixed row height a 1/16 block ran 4x faster than a 1/4 one at the same BPM
  const beatPx = () => BEAT_H * ZOOMS[zoomI];
  const colX = c => GUT + c * cellW() + (c >= 5 ? padGap() : 0);
  // y of a (fractional) row: notes sit ON their row's line, so the playhead (by time) meets them exactly
  function rowY(gf) {
    if (!lay || !lay.total) return PADT;
    if (gf >= lay.total) return lay.yEnd + (gf - lay.total) * lay.rh[lay.rh.length - 1];
    const { b } = locate(Math.max(0, Math.floor(gf)));
    return lay.y0[b] + (gf - lay.starts[b]) * lay.rh[b];
  }
  function gAtY(y) {   // the (fractional) row at a y
    if (!lay || !lay.total) return 0;
    let lo = 0, hi = blocks.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (lay.y0[m] <= y) lo = m; else hi = m - 1; }
    return lay.starts[lo] + (y - lay.y0[lo]) / lay.rh[lo];
  }
  const rowHAt = g => (lay && lay.total ? lay.rh[locate(Math.max(0, Math.min(lay.total - 1, g))).b] : ROW_H);
  const colors = c => COL5[c % 5], angle = c => ANG5[c % 5];

  // ---------- layout: global row index ↔ block / row / time ----------
  // the combo so far at each row that has something on it (a note, or a hold running through it) — every
  // such row counts 1, as the game counts (worked out again after each change)
  let comboCache = null;
  function comboRows() {
    if (comboCache && comboCache.total === lay.total) return comboCache.c;
    const c = new Int32Array(lay.total); let n = 0, g = 0;
    for (const blk of blocks) for (const row of blk.rows) { if (row.some(x => x)) c[g] = ++n; g++; }
    comboCache = { total: lay.total, c };
    return c;
  }
  function relayout() {
    comboCache = null;
    lay = { starts: [], times: [], dts: [], y0: [], rh: [], total: 0, end: 0, yEnd: PADT };
    let g = 0, t = 0, y = PADT;
    for (const b of blocks) {
      t += (b.delay || 0) / 1000;
      lay.starts.push(g); lay.times.push(t); lay.y0.push(y);
      const dt = 60 / b.bpm / b.split, rh = Math.max(0.25, beatPx() / b.split);
      lay.dts.push(dt); lay.rh.push(rh);
      g += b.rows.length; t += dt * b.rows.length; y += rh * b.rows.length;
    }
    lay.total = g; lay.end = t; lay.yEnd = y;
    // (room below the last row: following playback, the end still scrolls up to the pinned line)
    spacer.style.height = (y + Math.max(400, scrollEl.clientHeight)) + 'px';
    buildNoteList();
  }
  function locate(g) {
    let lo = 0, hi = blocks.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (lay.starts[m] <= g) lo = m; else hi = m - 1; }
    return { b: lo, r: g - lay.starts[lo] };
  }
  const cell = (g, c) => { if (g < 0 || g >= lay.total) return null; const { b, r } = locate(g); return blocks[b].rows[r][c]; };
  const setCell = (g, c, v) => { const { b, r } = locate(g); blocks[b].rows[r][c] = v; };
  // time at a fractional row (inside its block)
  const timeAtG = gf => { const g = Math.max(0, Math.min(lay.total - 1, Math.floor(gf))), { b, r } = locate(g);
    return Math.max(0, lay.times[b] + (r + Math.max(0, gf - g)) * lay.dts[b]); };
  const timeOf = g => { const { b, r } = locate(Math.max(0, Math.min(lay.total - 1, g))); return lay.times[b] + r * lay.dts[b]; };
  function gOfTime(t) {
    if (!lay.total) return 0;
    let b = 0;
    while (b + 1 < blocks.length && lay.times[b + 1] <= t) b++;
    const r = Math.max(0, Math.min(blocks[b].rows.length, (t - lay.times[b]) / lay.dts[b]));
    return lay.starts[b] + r;
  }
  // notes in time order: {g, c, cell, gEnd}
  function buildNoteList() {
    noteList = [];
    const open = new Array(nCols).fill(null);
    for (let g = 0; g < lay.total; g++) {
      const { b, r } = locate(g), row = blocks[b].rows[r];
      for (let c = 0; c < nCols; c++) {
        const x = row[c]; if (!x) continue;
        if (x.k === 'X') noteList.push({ g, c, cell: x, gEnd: g, b, r });
        else if (x.k === 'M') { const n = { g, c, cell: x, gEnd: g, b, r }; noteList.push(n); open[c] = n; }
        else if (x.k === 'W' && open[c]) { open[c].gEnd = g; open[c] = null; }
      }
    }
  }

  // ---------- holds kept valid (M H* W per column) ----------
  function normalize() {
    for (let c = 0; c < nCols; c++) {
      let start = -1, body = [];
      const breakHold = () => { if (start >= 0) { const s = cell(start, c); s.k = 'X'; for (const h of body) setCell(h, c, null); } start = -1; body = []; };
      for (let g = 0; g < lay.total; g++) {
        const x = cell(g, c); if (!x) continue;
        if (x.k === 'M') { breakHold(); start = g; body = []; }
        else if (x.k === 'H') { if (start < 0) setCell(g, c, null); else body.push(g); }
        else if (x.k === 'W') { if (start < 0) setCell(g, c, null); else { start = -1; body = []; } }
        else if (x.k === 'X') breakHold();
      }
      breakHold();
    }
    // links whose group shrank to one note go away
    buildNoteList();
    const count = new Map();
    for (const n of noteList) if (n.cell.link) count.set(n.cell.link, (count.get(n.cell.link) || 0) + 1);
    for (const n of noteList) if (n.cell.link && count.get(n.cell.link) < 2) delete n.cell.link;
  }

  // ---------- undo ----------
  const snap = () => JSON.stringify({ name, mode, blocks });
  function restore(s) { const o = JSON.parse(s); name = o.name; mode = o.mode; blocks = o.blocks; nCols = modeCols(mode); relayout(); }
  function edit(fn, { feet = true } = {}) {
    undo.push(snap()); if (undo.length > 300) undo.shift(); redo = [];
    fn();
    relayout(); normalize(); relayout();
    if (feet) fillFeet();
    markDirty(); syncBar(); draw();
  }
  // (the UCS editor alone — the page's UCS mode: every edit applied at once, a moment after it — nothing heavy
  // follows an apply there, no AI and no footing)
  let autoT = 0;
  const autoApplies = () => document.body.classList.contains('mode-ucs');
  function markDirty() {
    dirty = true; qa('dirty').textContent = '● 적용 안 됨';
    if (autoApplies()) { clearTimeout(autoT); autoT = setTimeout(() => { if (dirty) apply(); }, 120); }
  }
  const modeCols = m => (/double/i.test(m) ? 10 : 5);

  // ---------- feet ----------
  // a "unit" = notes played as one by one foot: a link group (겹발 / 즈레), or a single note
  function units() {
    const map = new Map(), list = [];
    for (const n of noteList) {
      const key = n.cell.link ? 'L' + n.cell.link : 'N' + n.g + ':' + n.c;
      let u = map.get(key);
      if (!u) { u = { key, notes: [], g: n.g }; map.set(key, u); list.push(u); }
      u.notes.push(n);
    }
    return list;   // (noteList is in time order, so units are in order of their first note)
  }
  const sideOf = c => { const x = nCols === 10 ? (c < 5 ? c : c - 5) : c; const off = nCols === 10 ? (c < 5 ? -1 : 1) : 0;
    const v = [-1, -1, 0, 1, 1][x] + off * 2; return v < 0 ? 0 : v > 0 ? 1 : -1; };   // 0 left, 1 right, -1 middle
  // auto: every unfixed unit alternates from the one before (a fixed one resets the count); units
  // starting on the same row together (a jump) are split by side. all=false: only notes without a foot
  // panel positions for "can one foot take both" (a 겹발): neighbours side by side or diagonal —
  // the center with a corner, 1P UR + 2P UL / 1P DR + 2P DL across the pads; not up + down of one side
  const PXY = [[-1, -1], [-1, 1], [0, 0], [1, 1], [1, -1]];
  const pxy = c => { const [x, z] = PXY[c % 5]; return [x + (c >= 5 ? 3 : 0), z]; };
  const reach = (a, b) => { const [ax, az] = pxy(a), [bx, bz] = pxy(b), dx = Math.abs(ax - bx), dz = Math.abs(az - bz);
    return dx <= 1 && dz <= 1 && dx + dz > 0; };
  // notes on one row that one foot can take together play as a 겹발 (one unit) rather than a jump:
  // 2 notes → one bracket; 3 → a bracket + one; 4 → two brackets. Fixed feet must agree.
  // cost of a two-feet split: travel from where each foot last was, legs crossed (+3), and a foot landing
  // on the panel the other foot is just leaving (+0.6 — the feet swapping places, "엇갈림")
  function splitCost(mA, mB, fa, pos) {
    const fb = 1 - fa, d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const left = fa === 0 ? mA : mB, right = fa === 0 ? mB : mA;
    return d(pos[fa], mA) + d(pos[fb], mB) + (left[0] > right[0] + 0.1 ? 3 : 0)
      + (d(mA, pos[fb]) < 0.3 ? 0.6 : 0) + (d(mB, pos[fa]) < 0.3 ? 0.6 : 0);
  }
  // (several ways to split a row: the one with the least foot travel from where each foot last was,
  // legs not crossed; each part gets the foot that travels least — footHint)
  function bracketRow(grp, fixedFoot, pos) {
    if (grp.length < 2 || grp.length > 4 || grp.some(u => u.notes.length !== 1 || u.notes[0].cell.link)) return null;
    const c = u => u.notes[0].c, fx = u => fixedFoot(u);
    const okPair = (a, b) => reach(c(a), c(b)) && (fx(a) === null || fx(b) === null || fx(a) === fx(b));
    const mx = list => list.reduce((s2, u) => s2 + pxy(c(u))[0], 0) / list.length;
    const okSplit = (A, B) => { const fa = A.map(fx).find(f => f !== null) ?? null, fb = B.map(fx).find(f => f !== null) ?? null; return fa === null || fb === null || fa !== fb; };
    let best = null;
    const mean = list => { let x = 0, z = 0; for (const u of list) { const [a, b] = pxy(c(u)); x += a; z += b; } return [x / list.length, z / list.length]; };
    const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const ffOf = list => list.map(fx).find(f => f !== null) ?? null;
    const tryParts = parts => {
      if (parts.length === 2 && !okSplit(parts[0], parts[1])) return;
      let cost, feet;
      if (parts.length === 1) { cost = 0; feet = [null]; }
      else {
        const [A, B] = parts, mA = mean(A), mB = mean(B);
        cost = Infinity;
        for (const [fa, fb] of [[0, 1], [1, 0]]) {
          const fA = ffOf(A), fB = ffOf(B);
          if ((fA !== null && fA !== fa) || (fB !== null && fB !== fb)) continue;
          const v = splitCost(mA, mB, fa, pos);
          if (v < cost) { cost = v; feet = [fa, fb]; }
        }
        if (!isFinite(cost)) return;
      }
      if (!best || cost < best.cost) best = { parts, cost, feet };
    };
    const [a, b, x, y] = grp;
    if (grp.length === 2) { if (okPair(a, b)) tryParts([[a, b]]); }
    else if (grp.length === 3) { for (const [p, q, r] of [[a, b, x], [a, x, b], [b, x, a]]) if (okPair(p, q)) tryParts([[p, q], [r]]); }
    else for (const [p, q, r, t] of [[a, b, x, y], [a, x, b, y], [a, y, b, x]]) if (okPair(p, q) && okPair(r, t)) tryParts([[p, q], [r, t]]);
    if (!best) return null;
    return best.parts.map((list, k) => ({ key: list.map(u => u.key).join('+'), notes: list.flatMap(u => u.notes), g: list[0].g, auto: list.length > 1, footHint: best.feet[k] }));
  }
  let autoId = 0;
  function fillFeet(all = autoFeet) {
    const us = units();
    for (const n of noteList) delete n.cell.autoB;
    let last = null;
    // the panels each foot stands on now (the last row of its last unit): a unit starting on one of them
    // goes to that foot — a 연타 (jack), a 겹발 pressed again, or a note right after a 겹발 / jump on a
    // panel the foot is still on — not to the other foot by plain alternation
    const onCols = [new Set(), new Set()];
    const stand = (u, foot) => { if (foot !== 0 && foot !== 1) return; const gl = Math.max(...u.notes.map(n => n.g));
      onCols[foot] = new Set(u.notes.filter(n => n.g === gl).map(n => n.c));
      for (const c of onCols[foot]) onCols[1 - foot].delete(c); };   // (the other foot has left it)
    const onFoot = u => { const first = u.notes.filter(n => n.g === u.notes[0].g).map(n => n.c);
      const a = first.some(c => onCols[0].has(c)), b = first.some(c => onCols[1].has(c)); return a === b ? null : a ? 0 : 1; };
    // where each foot last was (panel grid), for choosing between ways to split a row
    const cx = nCols === 10 ? 1.5 : 0, pos = [[cx - 0.7, 0], [cx + 0.7, 0]];
    const place = (u, foot) => { const n = u.notes[u.notes.length - 1]; if (foot === 0 || foot === 1) pos[foot] = pxy(n.c); };
    for (let i = 0; i < us.length;) {
      let j = i; while (j < us.length && us[j].g === us[i].g) j++;
      let grp = us.slice(i, j);
      const fixedFoot = u => { const f = u.notes.find(n => n.cell.fixed); return f ? f.cell.foot : null; };
      const br = bracketRow(grp, fixedFoot, pos);
      if (br) { grp = br; for (const u of grp) if (u.auto) { const id = ++autoId; for (const n of u.notes) n.cell.autoB = id; } }
      if (grp.length === 1) {
        const u = grp[0], ff = fixedFoot(u);
        const on = onFoot(u);
        let foot = ff !== null ? ff : on !== null ? on : last === null ? (sideOf(u.notes[0].c) === 1 ? 1 : 0) : 1 - last;
        if (ff === null && !all && u.notes.every(n => n.cell.foot === 0 || n.cell.foot === 1)) foot = u.notes[0].cell.foot;
        for (const n of u.notes) if (!n.cell.fixed && (all || !(n.cell.foot === 0 || n.cell.foot === 1))) n.cell.foot = foot;
        last = foot; stand(u, foot); place(u, foot);
      } else {
        // a jump: by side, fixed ones first
        const mean = u => u.notes.reduce((s, n) => s + (sideOf(n.c) === 0 ? -1 : sideOf(n.c) === 1 ? 1 : 0), 0);
        const order = [...grp].sort((a, b) => mean(a) - mean(b));
        // two parts and no foot chosen yet: by travel (as bracketRow) — up + down of one side (2P DL + 2P UL)
        // has no side to go by and swapped the feet round, the body twisting one way then the other
        if (order.length === 2 && !order.some(u => u.footHint === 0 || u.footHint === 1)) {
          const m = u => { let x = 0, z = 0; for (const n of u.notes) { const [a, b] = pxy(n.c); x += a; z += b; } return [x / u.notes.length, z / u.notes.length]; };
          const fA = fixedFoot(order[0]), fB = fixedFoot(order[1]);
          let bestF = null, bc = Infinity;
          for (const fa of [0, 1]) {
            if ((fA !== null && fA !== fa) || (fB !== null && fB !== 1 - fa)) continue;
            const v = splitCost(m(order[0]), m(order[1]), fa, pos); if (v < bc - 1e-9) { bc = v; bestF = fa; }
          }
          if (bestF !== null) { order[0].footHint = bestF; order[1].footHint = 1 - bestF; }
        }
        order.forEach((u, k) => {
          const ff = fixedFoot(u), foot = ff !== null ? ff : (u.footHint === 0 || u.footHint === 1) ? u.footHint : k === 0 ? 0 : 1;
          for (const n of u.notes) if (!n.cell.fixed && (all || !(n.cell.foot === 0 || n.cell.foot === 1))) n.cell.foot = foot;
          place(u, foot); stand(u, foot);
        });
        last = null;
      }
      i = j;
    }
  }

  // ---------- parsing / writing ----------
  function emptyRow() { return new Array(nCols).fill(null); }
  function parseUCS(text) {
    let m = 'Single'; const bs = []; let cur = null, inRows = false;
    const hdr = { bpm: 120, delay: 0, beat: 4, split: 2 };
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim(); if (!line) continue;
      if (line[0] === ':') {
        const [k, v = ''] = line.slice(1).split('='); const key = k.trim().toLowerCase(), num = parseFloat(v);
        if (key === 'mode') { m = v.trim(); continue; }
        if (key === 'format') continue;
        if (inRows || !cur) { cur = { bpm: hdr.bpm, delay: 0, beat: hdr.beat, split: hdr.split, rows: [] }; bs.push(cur); inRows = false; }
        if (key === 'bpm' && num > 0) cur.bpm = hdr.bpm = num;
        else if (key === 'delay' && !isNaN(num)) cur.delay = num;
        else if (key === 'beat' && num > 0) cur.beat = hdr.beat = num;
        else if (key === 'split' && num > 0) cur.split = hdr.split = num;
        continue;
      }
      if (!cur) { cur = { bpm: 120, delay: 0, beat: 4, split: 2, rows: [] }; bs.push(cur); }
      inRows = true;
      const row = [];
      for (let c = 0; c < 10; c++) { const ch = (line[c] || '.').toUpperCase(); row.push('XMHW'.includes(ch) ? { k: ch } : null); }
      cur.rows.push(row);
    }
    return { mode: m, blocks: bs.filter(b => b.rows.length) };
  }
  const fmt = v => String(+(+v).toFixed(6));
  function toUCS() {
    let s = `:Format=1\n:Mode=${mode}\n`;
    for (const b of blocks) {
      s += `:BPM=${fmt(b.bpm)}\n:Delay=${fmt(b.delay || 0)}\n:Beat=${b.beat}\n:Split=${b.split}\n`;
      for (const row of b.rows) s += row.slice(0, nCols).map(x => (x ? x.k : '.')).join('') + '\n';
    }
    return s;
  }

  // a training CSV (piu-annotate chartstruct: Time, Beat, Line, Line with active holds, Limb annotation,
  // Foot links) turned into UCS blocks: a block per run of constant BPM (from Beat / Time), the finest
  // Split ≤ 48 that puts its notes on rows, Delay correcting what rounding leaves; the CSV's feet fixed
  function fromCSV(rows) {
    const head = rows[0].map(h => h.trim()), ci = n => head.indexOf(n);
    const iT = ci('Time'), iB = ci('Beat'), iL = ci('Line'), iA = ci('Line with active holds'), iLimb = ci('Limb annotation'), iK = ci('Foot links');
    const strip = l => (l || '').replace(/`/g, '').trim();
    const R = rows.slice(1).map(r => ({ t: parseFloat(r[iT]), beat: parseFloat(r[iB]), line: strip(r[iL]), act: iA >= 0 ? strip(r[iA]) : strip(r[iL]),
      limbs: iLimb >= 0 ? (r[iLimb] || '').trim() : '', links: iK >= 0 ? (r[iK] || '').trim() : '' })).filter(r => isFinite(r.t) && isFinite(r.beat) && r.line);
    if (!R.length) throw new Error('CSV에 노트가 없습니다');
    const cols = R[0].line.length === 10 ? 10 : 5;
    // BPM between rows, runs of the same BPM
    const bpmAt = i => (R[i + 1].beat - R[i].beat) / Math.max(1e-6, R[i + 1].t - R[i].t) * 60;
    const segs = []; let s0 = 0;
    for (let i = 1; i < R.length - 1; i++) if (Math.abs(bpmAt(i) - bpmAt(i - 1)) > 0.05 * Math.max(1, bpmAt(i - 1) / 100)) { segs.push([s0, i]); s0 = i; }
    segs.push([s0, R.length - 1]);
    const out = [];
    const SPL = [1, 2, 3, 4, 6, 8, 12, 16, 24, 48];
    let tEnd = 0;
    segs.forEach(([a, e], k) => {
      const last = k === segs.length - 1;
      const bpm = R.length > 1 ? +bpmAt(Math.min(a, R.length - 2)).toFixed(4) : 120;
      const B0 = k === 0 ? Math.min(0, R[0].beat) : R[a].beat;
      const T0 = k === 0 ? R[0].t - (R[0].beat - B0) * 60 / bpm : R[a].t;
      const B1 = last ? R[e].beat : R[e].beat;      // (the next block starts at row e)
      const beats = [];
      for (let i = a; i <= (last ? e : e - 1); i++) beats.push(R[i].beat - B0);
      beats.push(B1 - B0);
      const split = SPL.find(sp => beats.every(x => Math.abs(x * sp - Math.round(x * sp)) < 0.02)) || 48;
      let nRows = Math.round((B1 - B0) * split);
      if (last) nRows += 1 + split * 4;
      const blk = { bpm, delay: Math.round((T0 - tEnd) * 1e6) / 1e3, beat: 4, split, rows: [], _b0: B0 };
      for (let r = 0; r < Math.max(1, nRows); r++) blk.rows.push(new Array(cols).fill(null));
      out.push(blk);
      tEnd = T0 + blk.rows.length * 60 / bpm / split;
    });
    // place the notes
    const blockOfRow = i => segs.findIndex(([a, e], k) => i >= a && (i < e || k === segs.length - 1));
    const open = new Array(cols).fill(null);
    let linkBase = 0; const linkMap = new Map();
    R.forEach((row, i) => {
      const k = Math.max(0, blockOfRow(i)), blk = out[k];
      let r = Math.round((row.beat - blk._b0) * blk.split);
      r = Math.max(0, Math.min(blk.rows.length - 1, r));
      const feet = {}; let n = 0;
      for (let c = 0; c < row.act.length; c++) if (row.act[c] !== '0') { const ch = row.limbs[n++]; if (ch === 'l' || ch === 'r') feet[c] = ch === 'l' ? 0 : 1; }
      const links = {};
      for (const tok of row.links.split(/[;,\s]+/)) { const m = tok.match(/^(\d+):(\d+)$/); if (m) links[+m[1]] = +m[2]; }
      for (let c = 0; c < cols && c < row.line.length; c++) {
        const ch = row.line[c];
        const meta = x => { if (feet[c] === 0 || feet[c] === 1) { x.foot = feet[c]; x.fixed = true; }
          if (links[c]) { if (!linkMap.has(links[c])) linkMap.set(links[c], ++linkBase); x.link = linkMap.get(links[c]); } return x; };
        if (ch === '1') blk.rows[r][c] = meta({ k: 'X' });
        else if (ch === '2') { blk.rows[r][c] = meta({ k: 'M' }); open[c] = { k, r }; }
        else if (ch === '3' && open[c]) {
          // holds may cross blocks: fill H through the rows between
          const startG = out.slice(0, open[c].k).reduce((s, b) => s + b.rows.length, 0) + open[c].r;
          const endG = out.slice(0, k).reduce((s, b) => s + b.rows.length, 0) + r;
          open[c] = { startG, endG, done: true };
          let gg = 0;
          for (const b of out) for (let rr = 0; rr < b.rows.length; rr++, gg++) {
            if (gg > startG && gg < endG) b.rows[rr][c] = { k: 'H' };
            if (gg === endG && endG > startG) b.rows[rr][c] = { k: 'W' };
          }
          open[c] = null;
        }
      }
    });
    out.forEach(b => delete b._b0);
    return { mode: cols === 10 ? 'Double' : 'Single', blocks: out };
  }

  // ---------- drawing ----------
  function arrow(cx, cy, s, ang) {
    g2.save(); g2.translate(cx, cy); g2.beginPath();
    if (ang === null) g2.rect(-s * 0.4, -s * 0.4, s * 0.8, s * 0.8);
    else {
      g2.rotate(ang * Math.PI / 180);
      g2.moveTo(0, -s * 0.5); g2.lineTo(s * 0.45, 0); g2.lineTo(s * 0.17, 0); g2.lineTo(s * 0.17, s * 0.5);
      g2.lineTo(-s * 0.17, s * 0.5); g2.lineTo(-s * 0.17, 0); g2.lineTo(-s * 0.45, 0); g2.closePath();
    }
    g2.restore();
  }
  function noteCenter(n, end = false) { return { x: colX(n.c) + cellW() / 2, y: rowY(end ? n.gEnd : n.g) }; }
  function linkPairs() {
    const groups = new Map();
    for (const n of noteList) if (n.cell.link) { if (!groups.has(n.cell.link)) groups.set(n.cell.link, []); groups.get(n.cell.link).push(n); }
    const pairs = [];
    for (const [id, list] of groups) for (let i = 1; i < list.length; i++) pairs.push({ id, a: list[i - 1], b: list[i] });
    return pairs;
  }
  // the top of the view in chart pixels: following, worked out from the playback time alone (the old note
  // lane's way — the judgement line fixed PADT from the top, every note placed by its time; no scroll
  // position of its own to drift from the clock), else the scrollbar's
  const viewTop = () => (follow && lay && lay.total ? rowY(gOfTime(lastNow)) - PADT : scrollEl.scrollTop);
  // the feet on the notes (L / R, the fixed ring, the 겹발 / 즈레 lines): the 발 표시 switch (the same in the
  // editor and the UCS editor alone)
  let showFeet = true;
  try { showFeet = localStorage.getItem('piuEdFeet') !== '0'; } catch {}
  const feetShown = () => showFeet;
  function draw() {
    if (!lay) return;
    if (!feetShown() && tool === 'foot') { tool = 'note'; sel = null; holdArm = null; syncBar(); }
    const W = scrollEl.clientWidth, H = scrollEl.clientHeight, dpr = devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    }
    const top = viewTop();
    cv.style.top = scrollEl.scrollTop + 'px';   // (the canvas stays over the visible part of the scroll area)
    g2.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
    const th = dark ? { bg: '#101216', lane: '#171a20', lane2: '#1a1d24', line: '#252932', beat: '#353a46', meas: '#6f62e8', block: '#a79cff', text: '#8a91a0' }
                    : { bg: '#e9ecef', lane: '#fff7b0', lane2: '#fff3a0', line: '#e2d78a', beat: '#9aa9c9', meas: '#3456b8', block: '#c07a00', text: '#3b4249' };
    g2.fillStyle = th.bg; g2.fillRect(0, top, W, H);
    const g0 = Math.max(0, Math.floor(gAtY(top)) - 1), g1 = Math.min(lay.total, Math.ceil(gAtY(top + H)) + 1);
    // lanes
    for (let c = 0; c < nCols; c++) { g2.fillStyle = c % 2 ? th.lane2 : th.lane; g2.fillRect(colX(c), Math.max(top, PADT), cellW(), Math.min(rowY(lay.total), top + H) - Math.max(top, PADT)); }
    // rows, beats, measures, blocks
    g2.font = '11px system-ui,sans-serif';
    let lastLabel = -1e9, lastCombo = -1e9;
    for (let g = g0; g < g1; g++) {
      const { b, r } = locate(g), blk = blocks[b], y = rowY(g);
      const isBlock = r === 0, isBeat = r % blk.split === 0, isMeas = r % (blk.split * blk.beat) === 0;
      const div = SNAPS[snapI];
      if (isBlock || isBeat || (r % div === 0 && lay.rh[b] * div >= 7)) {
        g2.strokeStyle = isBlock ? th.block : isMeas ? th.meas : isBeat ? th.beat : th.line;
        g2.lineWidth = isBlock ? 2 : isMeas ? 1.5 : 1;
        g2.beginPath(); g2.moveTo(GUT - (isBeat ? 8 : 0), y + 0.5); g2.lineTo(GUT + lanesW(), y + 0.5); g2.stroke();
      }
      if (isBeat && (beatPx() >= 14 || isMeas)) {
        g2.fillStyle = th.text; g2.textAlign = 'right';
        g2.fillText(`${b + 1}: ${r / blk.split + 1}`, GUT - 10, y + 10);
      }
      // the combo so far, at the right, on rows that have something on them (no closer than a line apart)
      const cb = comboRows()[g];
      if (cb && y - lastCombo >= 12) {
        g2.fillStyle = dark ? '#a79cff' : '#5a48d8'; g2.textAlign = 'right'; g2.font = '10px system-ui,sans-serif';
        g2.fillText(cb, GUT + lanesW() + RIGHT - 6, y + 4); g2.font = '11px system-ui,sans-serif'; lastCombo = y;
      }
      if (isBlock) {
        // (as many lines as the block has room for before the next one — short blocks are short now)
        const room = (b + 1 < blocks.length ? lay.y0[b + 1] : lay.yEnd + 60) - y;
        if (y - lastLabel >= 13) {
          g2.fillStyle = th.block; g2.textAlign = 'left';
          g2.fillText(`${fmt(blk.bpm)} BPM, 1/${blk.split}`, GUT + lanesW() + 8, y + 12); lastLabel = y;
          g2.fillStyle = th.text;
          if (room >= 28) { g2.fillText(`Delay: ${fmt(blk.delay || 0)} (ms)`, GUT + lanesW() + 8, y + 26); lastLabel = y + 14; }
          if (room >= 42) { g2.fillText(`Beat ${blk.beat} · ${blk.rows.length}줄`, GUT + lanesW() + 8, y + 40); lastLabel = y + 28; }
        }
      }
    }
    // selection
    if (sel) {
      const a = Math.min(sel.g0, sel.g1), b2 = Math.max(sel.g0, sel.g1), c0 = Math.min(sel.c0, sel.c1), c1 = Math.max(sel.c0, sel.c1);
      g2.fillStyle = 'rgba(80,160,255,0.22)'; g2.strokeStyle = '#59a8ff'; g2.lineWidth = 1.5;
      const ya = rowY(a - 0.5), yb2 = rowY(b2 + 0.5);
      g2.fillRect(colX(c0), ya, colX(c1) + cellW() - colX(c0), yb2 - ya);
      g2.strokeRect(colX(c0), ya, colX(c1) + cellW() - colX(c0), yb2 - ya);
    }
    // hover cell (where a note would go)
    if (tool === 'note' && hover.c >= 0 && hover.g >= 0 && !drag) {
      g2.fillStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
      const { b: hb, r: hr } = locate(hover.g), span = Math.min(SNAPS[snapI], blocks[hb].rows.length - hr);
      g2.fillRect(colX(hover.c), rowY(hover.g - 0.5), cellW(), rowY(hover.g + Math.max(1, span) - 0.5) - rowY(hover.g - 0.5));
    }
    // notes
    const s = Math.min(cellW() * 0.86, Math.max(12, beatPx() * 0.5));
    for (const n of noteList) {
      if (n.gEnd < g0 - 2 || n.g > g1 + 2) continue;
      const p = noteCenter(n), col = colors(n.c);
      if (n.gEnd > n.g) {
        const pe = noteCenter(n, true);
        if (!skin.hold(g2, n.c % 5, p.x, p.y, pe.y, s * 1.08, 0)) {
          g2.fillStyle = col + 'aa'; g2.fillRect(p.x - cellW() * 0.3, p.y, cellW() * 0.6, pe.y - p.y);
          arrow(pe.x, pe.y, s * 0.8, angle(n.c)); g2.fillStyle = col; g2.fill();
        }
      }
      if (!skin.tap(g2, n.c % 5, p.x, p.y, s * 1.08, 0)) {
        arrow(p.x, p.y, s, angle(n.c)); g2.fillStyle = col; g2.fill();
        g2.strokeStyle = dark ? '#fff' : '#222'; g2.lineWidth = 1.2; g2.stroke();
      }
      const f = n.cell.foot;
      if (feetShown() && (f === 0 || f === 1)) {
        if (n.cell.fixed) { g2.beginPath(); g2.arc(p.x, p.y, s * 0.5, 0, Math.PI * 2); g2.strokeStyle = '#ffd000'; g2.lineWidth = 2.2; g2.stroke(); }
        g2.fillStyle = '#fff'; g2.font = `bold ${Math.max(9, Math.min(13, s * 0.42))}px system-ui,sans-serif`; g2.textAlign = 'center';
        g2.lineWidth = 3; g2.strokeStyle = '#000a'; g2.strokeText(f ? 'R' : 'L', p.x, p.y + 4); g2.fillText(f ? 'R' : 'L', p.x, p.y + 4);
      }
    }
    // 겹발 (same row, orange) / 즈레 (different rows, cyan) links
    if (feetShown()) for (const pr of linkPairs()) {
      if (Math.max(pr.a.g, pr.b.g) < g0 - 2 || Math.min(pr.a.g, pr.b.g) > g1 + 2) continue;
      const a = noteCenter(pr.a), b = noteCenter(pr.b);
      g2.strokeStyle = pr.a.g === pr.b.g ? '#ff9a1f' : '#2fe0ff'; g2.lineWidth = 4; g2.lineCap = 'round';
      g2.beginPath(); g2.moveTo(a.x, a.y); g2.lineTo(b.x, b.y); g2.stroke();
    }
    // 겹발 the automatic footing made (no link of yours): dashed
    if (feetShown()) {
      const byId = new Map();
      for (const n of noteList) if (n.cell.autoB && !n.cell.link && n.g >= g0 - 2 && n.g <= g1 + 2) { if (!byId.has(n.cell.autoB)) byId.set(n.cell.autoB, []); byId.get(n.cell.autoB).push(n); }
      g2.setLineDash([5, 4]); g2.lineWidth = 3; g2.strokeStyle = '#ff9a1fcc';
      for (const list of byId.values()) for (let k = 1; k < list.length; k++) {
        const a = noteCenter(list[k - 1]), b = noteCenter(list[k]); g2.beginPath(); g2.moveTo(a.x, a.y); g2.lineTo(b.x, b.y); g2.stroke();
      }
      g2.setLineDash([]);
    }
    // drags in progress
    if (drag && drag.kind === 'link' && drag.cur) {
      const a = noteCenter(drag.from); g2.strokeStyle = '#ffffffaa'; g2.lineWidth = 3; g2.setLineDash([6, 4]);
      g2.beginPath(); g2.moveTo(a.x, a.y); g2.lineTo(drag.cur.x, drag.cur.y + top); g2.stroke(); g2.setLineDash([]);
    }
    if (drag && drag.kind === 'hold' && drag.g1 !== drag.g0) {
      const a = Math.min(drag.g0, drag.g1), b2 = Math.max(drag.g0, drag.g1);
      g2.fillStyle = colors(drag.c) + '66'; g2.fillRect(colX(drag.c) + cellW() * 0.2, rowY(a), cellW() * 0.6, rowY(b2) - rowY(a));
    }
    if (holdArm && holdArm.g !== undefined) { g2.strokeStyle = '#fff'; g2.lineWidth = 2; g2.strokeRect(colX(holdArm.c) + 1, rowY(holdArm.g - 0.5) + 1, cellW() - 2, Math.max(4, rowHAt(holdArm.g) - 2)); }
    // playhead (at the notes' centers: a note is on it at its own time)
    const ph = rowY(gOfTime(lastNow));
    if (follow) {
      // the judgement line pinned at the top: what has passed fades under it, the receptors sit on it
      const ry = top + PADT, rs = Math.min(cellW() * 0.86, 30);
      g2.fillStyle = dark ? 'rgba(16,18,22,0.82)' : 'rgba(233,236,239,0.82)';
      g2.fillRect(0, top, GUT + lanesW() + RIGHT, PADT);
      for (let c = 0; c < nCols; c++) {
        arrow(colX(c) + cellW() / 2, ry, rs, angle(c));
        g2.fillStyle = dark ? 'rgba(16,18,22,0.6)' : 'rgba(255,255,255,0.6)'; g2.fill();
        g2.strokeStyle = dark ? '#c8ced6' : '#555'; g2.lineWidth = 2; g2.stroke();
      }
    }
    g2.strokeStyle = '#ff4060'; g2.lineWidth = follow ? 1.5 : 2; g2.beginPath(); g2.moveTo(4, ph); g2.lineTo(GUT + lanesW() + RIGHT - 6, ph); g2.stroke();
    g2.fillStyle = '#ff4060'; g2.textAlign = 'left'; g2.font = '10px system-ui,sans-serif'; g2.fillText(lastNow.toFixed(2) + 's', 4, ph - 3);
  }

  // ---------- pointer ----------
  function hitAt(ev) {
    const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top + viewTop();
    const g = Math.round(gAtY(y));   // (the nearest row line)
    let c = -1;
    for (let k = 0; k < nCols; k++) if (x >= colX(k) && x < colX(k) + cellW()) c = k;
    const area = x < GUT ? 'gutter' : x > GUT + lanesW() ? 'right' : 'lane';
    return { x, y, g: Math.max(0, Math.min(lay.total - 1, g)), c, area, yv: ev.clientY - r.top };
  }
  function snapG(g) {
    const { b, r } = locate(g), d = SNAPS[snapI], blk = blocks[b];
    const rr = Math.min(blk.rows.length - 1, Math.round(r / d) * d);
    return lay.starts[b] + rr;
  }
  // the note under the pointer (head within a row's reach, or a hold's body)
  function noteAt(h) {
    if (h.c < 0) return null;
    let best = null, bd = Math.max(10, Math.min(18, beatPx() * 0.3));
    for (const n of noteList) {
      if (n.c !== h.c) continue;
      const yh = rowY(n.g), ye = rowY(n.gEnd);
      const d = n.gEnd > n.g && h.y >= yh && h.y <= ye ? 0 : Math.abs(h.y - yh);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  function linkAt(h) {
    let best = null, bd = 7;
    for (const pr of linkPairs()) {
      const a = noteCenter(pr.a), b = noteCenter(pr.b), dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((h.x - a.x) * dx + (h.y - a.y) * dy) / L2));
      const d = Math.hypot(a.x + dx * u - h.x, a.y + dy * u - h.y);
      if (d < bd) { bd = d; best = pr; }
    }
    return best;
  }
  function removeNote(n) {
    setCell(n.g, n.c, null);
    for (let g = n.g + 1; g <= n.gEnd; g++) setCell(g, n.c, null);
  }
  // the foot a new note gets in 수동: the other foot of the unit just before it
  function defaultFoot(g, c) {
    let prev = null;
    for (const n of noteList) { if (n.g >= g) break; if (n.cell.foot === 0 || n.cell.foot === 1) prev = n; }
    return prev ? 1 - prev.cell.foot : (sideOf(c) === 1 ? 1 : 0);
  }
  function placeTap(g, c) {
    const f = autoFeet ? undefined : defaultFoot(g, c);
    setCell(g, c, f === undefined ? { k: 'X' } : { k: 'X', foot: f });
  }
  function placeHold(ga, gb, c) {
    const a = Math.min(ga, gb), b = Math.max(ga, gb);
    if (a === b) return placeTap(a, c);
    // whatever was there in the column goes (a hold over it)
    for (const n of noteList) if (n.c === c && n.gEnd >= a && n.g <= b) removeNote(n);
    const f = autoFeet ? undefined : defaultFoot(a, c);
    setCell(a, c, f === undefined ? { k: 'M' } : { k: 'M', foot: f });
    for (let g = a + 1; g < b; g++) setCell(g, c, { k: 'H' });
    setCell(b, c, { k: 'W' });
  }
  cv.addEventListener('pointerdown', ev => {
    if (!lay || !lay.total) return;
    hideMenu();
    const h = hitAt(ev);
    if (ev.button === 2) return;      // (context menu)
    if (h.area === 'gutter') { opts.seek(timeOf(h.g)); return; }
    if (h.area === 'right') {
      const { b, r } = locate(h.g);
      // block label: near the block's first rows
      const bi = blocks.findIndex((_, k) => h.y >= rowY(lay.starts[k]) - 4 && h.y <= rowY(lay.starts[k]) + 46);
      if (bi >= 0) blockMenu(bi, ev); else if (r === 0) blockMenu(b, ev);
      return;
    }
    if (h.c < 0) return;
    try { cv.setPointerCapture(ev.pointerId); } catch {}
    if (tool === 'note') {
      if (ev.shiftKey || selectArm) { drag = { kind: 'sel' }; sel = { g0: h.g, g1: h.g, c0: h.c, c1: h.c }; selectArm = false; draw(); return; }
      sel = null;
      if (holdArm) {
        if (holdArm.g === undefined) { holdArm = { g: snapG(h.g), c: h.c }; draw(); return; }
        const a = holdArm; holdArm = null;
        edit(() => placeHold(a.g, snapG(h.g), a.c));
        return;
      }
      const n = noteAt(h);
      drag = { kind: 'hold', g0: snapG(h.g), g1: snapG(h.g), c: h.c, onNote: n };
    } else {
      const n = noteAt(h);
      if (n) drag = { kind: 'link', from: n, moved: false };
    }
  });
  cv.addEventListener('pointermove', ev => {
    if (!lay || !lay.total) return;
    const h = hitAt(ev);
    hover = { g: h.c >= 0 ? snapG(h.g) : -1, c: h.c };
    if (drag && drag.kind === 'sel') { sel.g1 = h.g; if (h.c >= 0) sel.c1 = h.c; }
    else if (drag && drag.kind === 'hold') { if (h.c === drag.c || h.c < 0) drag.g1 = snapG(h.g); }
    else if (drag && drag.kind === 'link') { drag.cur = { x: h.x, y: h.yv }; drag.moved = true; }
    draw();
  });
  cv.addEventListener('pointerup', ev => {
    if (!drag) return;
    const h = hitAt(ev), d = drag; drag = null;
    if (d.kind === 'sel') { draw(); return; }
    if (d.kind === 'hold') {
      if (d.g1 !== d.g0) edit(() => placeHold(d.g0, d.g1, d.c));
      else if (d.onNote) edit(() => removeNote(d.onNote));
      else edit(() => placeTap(d.g0, d.c));
      return;
    }
    if (d.kind === 'link') {
      const to = noteAt(h);
      if (to && to !== d.from && d.moved) { linkNotes(d.from, to); return; }
      if (!d.moved || to === d.from) {     // a click: the other foot, fixed
        // (only this note changes: the others of its 겹발 keep their feet — an automatic one's partners
        // are fixed as they are, and the note leaves a link of yours, a link being one foot)
        const n = d.from, x = n.cell, wasLinked = !!x.link;
        edit(() => {
          if (x.autoB) for (const o of noteList) if (o !== n && o.cell.autoB === x.autoB && !o.cell.fixed) o.cell.fixed = true;
          if (x.link) delete x.link;
          x.foot = x.foot === 0 ? 1 : 0; x.fixed = true;
        });
        if (wasLinked) opts.status('발을 바꾼 노트는 겹발/즈레 연결에서 빠졌어요 (연결은 한 발).');
        return;
      }
      draw();
    }
  });
  // every note of a link group plays with one foot
  function syncGroupFoot(x) {
    if (!x.link) return;
    for (const n of noteList) if (n.cell.link === x.link && n.cell !== x) { n.cell.foot = x.foot; if (x.fixed) n.cell.fixed = true; }
  }
  function linkNotes(a, b) {
    edit(() => {
      const ida = a.cell.link, idb = b.cell.link;
      let id = ida || idb;
      if (!id) id = 1 + Math.max(0, ...noteList.map(n => n.cell.link || 0));
      // merge two groups into one
      if (ida && idb && ida !== idb) for (const n of noteList) if (n.cell.link === idb) n.cell.link = ida;
      a.cell.link = id; b.cell.link = id;
      const src = [a, b].find(n => n.cell.fixed) || a;
      if (src.cell.foot === 0 || src.cell.foot === 1) syncGroupFoot(src.cell);
    });
    opts.status(a.g === b.g ? '겹발로 연결했어요.' : '즈레로 연결했어요.');
  }
  cv.addEventListener('contextmenu', ev => {
    ev.preventDefault();
    if (!lay || !lay.total) return;
    const h = hitAt(ev);
    if (tool === 'foot') {
      const pr = linkAt(h);
      if (pr) {     // cut the link between these two (the group splits there)
        edit(() => {
          const list = noteList.filter(n => n.cell.link === pr.id), k = list.indexOf(pr.b);
          const nid = 1 + Math.max(0, ...noteList.map(n => n.cell.link || 0));
          list.forEach((n, i) => { if (i >= k) n.cell.link = nid; });
        });
        opts.status('연결을 끊었어요.');
        return;
      }
      const n = noteAt(h);
      if (n) { edit(() => { delete n.cell.fixed; }); opts.status('고정을 풀었어요 (자동으로 정해짐).'); }
      return;
    }
    menuAt = h;
    showMenu(ev, [
      [holdArm ? '롱노트 설정 취소' : '롱노트 설정 시작', () => { holdArm = holdArm ? null : {}; draw(); }],
      ['범위 선택 시작', () => { selectArm = true; opts.status('끌어서 범위를 선택하세요 (Shift+끌기도 됩니다).'); }],
      ['블록 나누기', () => splitBlockAt(h.g), locate(h.g).r === 0],
      null,
      ['잘라내기', () => doCut(), !sel, 'Ctrl+X'],
      ['복사', () => doCopy(), !sel, 'Ctrl+C'],
      ['붙여넣기', () => doPaste(h.g), !clip, 'Ctrl+V'],
      null,
      ['좌우 반전', () => doFlip('x'), !sel, 'X'],
      ['상하 반전', () => doFlip('y'), !sel, 'Y'],
      ['미러', () => doFlip('m'), !sel, 'M'],
      ['삭제', () => doDelete(), !sel, 'Delete'],
    ]);
  });
  scrollEl.addEventListener('scroll', draw);
  // following, the wheel moves the playback position (the chart is the clock's, as in the old note lane)
  scrollEl.addEventListener('wheel', ev => {
    if (ev.ctrlKey) { ev.preventDefault(); zoom(ev.deltaY < 0 ? 1 : -1, ev); return; }
    if (!follow || !lay || !lay.total) return;
    ev.preventDefault();
    const px = ev.deltaMode === 1 ? ev.deltaY * 40 : ev.deltaMode === 2 ? ev.deltaY * scrollEl.clientHeight : ev.deltaY;
    const now = opts.time ? opts.time() : lastNow;
    const t = timeAtG(gAtY(rowY(gOfTime(now)) + px));
    lastNow = t; opts.seek(t); draw();
  }, { passive: false });
  function setFollow(on) {
    // (switching off leaves the view where it was; on, the scrollbar goes — the clock places the chart)
    if (!on && follow) scrollEl.scrollTop = Math.max(0, viewTop());
    follow = on; scrollEl.style.overflowY = on ? 'hidden' : 'auto';
    draw();
  }
  cv.addEventListener('pointercancel', () => { drag = null; draw(); });   // (touch: the finger scrolled the chart instead)
  cv.addEventListener('pointerleave', () => { hover = { g: -1, c: -1 }; draw(); });

  // ---------- selection ops ----------
  const selRange = () => sel && { a: Math.min(sel.g0, sel.g1), b: Math.max(sel.g0, sel.g1), c0: Math.min(sel.c0, sel.c1), c1: Math.max(sel.c0, sel.c1) };
  function doCopy() {
    const s = selRange(); if (!s) return;
    clip = [];
    for (let g = s.a; g <= s.b; g++) { const row = []; for (let c = s.c0; c <= s.c1; c++) { const x = cell(g, c); row.push(x ? (({ link, ...rest }) => rest)(x) : null); } clip.push(row); }
    clip.c0 = s.c0;
    opts.status(`${clip.length}줄 복사했어요.`);
  }
  function doDelete() {
    const s = selRange(); if (!s) return;
    edit(() => { for (let g = s.a; g <= s.b; g++) for (let c = s.c0; c <= s.c1; c++) setCell(g, c, null); });
  }
  function doCut() { doCopy(); doDelete(); }
  function doPaste(g) {
    if (!clip) return;
    const at = g !== undefined ? snapG(g) : sel ? selRange().a : hover.g >= 0 ? hover.g : 0;
    edit(() => {
      clip.forEach((row, i) => { const gg = at + i; if (gg >= lay.total) return; row.forEach((x, k) => { const c = clip.c0 + k; if (c < nCols) setCell(gg, c, x ? JSON.parse(JSON.stringify(x)) : null); }); });
    });
    sel = { g0: at, g1: Math.min(lay.total - 1, at + clip.length - 1), c0: clip.c0, c1: clip.c0 + clip[0].length - 1 };
    draw();
  }
  function doFlip(kind) {
    const s = selRange(); if (!s) return;
    const map = FLIP[nCols][kind];
    edit(() => {
      for (let g = s.a; g <= s.b; g++) {
        const { b, r } = locate(g), row = blocks[b].rows[r], copy = row.slice();
        for (let c = 0; c < nCols; c++) row[c] = null;
        for (let c = 0; c < nCols; c++) if (copy[c]) { const x = copy[c]; if (kind !== 'y' && (x.foot === 0 || x.foot === 1)) x.foot = 1 - x.foot; row[map[c]] = x; }
      }
    });
  }

  // ---------- blocks ----------
  function splitBlockAt(g) {
    const { b, r } = locate(g); if (r === 0) return;
    edit(() => { const blk = blocks[b]; const nb = { ...blk, delay: 0, rows: blk.rows.slice(r) }; blk.rows = blk.rows.slice(0, r); blocks.splice(b + 1, 0, nb); });
  }
  // ---------- BPM gimmicks ----------
  // Speed changes that keep every note's time: a block's row lasts 60 / (BPM × Split) s, so BPM × k with
  // Split / k keeps it — the rows (and the notes on them) stay where they are in time and only scroll k
  // times as fast. Split has to stay whole: the block's rows are first made m times finer (empty rows in
  // between, hold bodies carried through) so that Split × m / k is whole. Blocks are split at the range's
  // ends as needed. A freeze (프리징) is done as charts do it (or the other way round: the long part at
  // 1 BPM, the fast part worked out — see freezeRange1): one part of the range at a very high BPM
  // (999: its rows fly past in an instant) and the other at a very low one (it nearly stands still), the low
  // one's BPM set so the two together last exactly as long as the range did — every note after the range
  // keeps its time. A stop that pushes the rest back is a block's Delay. "원래 속도" puts the range's notes
  // back on a grid at the chart's base BPM by their times (so a freeze can be undone too).
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  function fracOf(k, maxDen = 8) {   // k ≈ p / q with q ≤ maxDen
    let best = [Math.round(k), 1], err = Math.abs(k - best[0]);
    for (let q = 2; q <= maxDen; q++) { const p = Math.round(k * q), e = Math.abs(k - p / q); if (p > 0 && e < err - 1e-9) { best = [p, q]; err = e; } }
    if (best[0] < 1) best = [1, maxDen];
    const g = gcd(best[0], best[1]); return [best[0] / g, best[1] / g];
  }
  function splitRaw(g) {   // (inside an edit) the row g starts a block
    if (g <= 0 || g >= lay.total) return;
    const { b, r } = locate(g); if (r === 0) return;
    const blk = blocks[b]; blocks.splice(b + 1, 0, { ...blk, delay: 0, rows: blk.rows.slice(r) }); blk.rows = blk.rows.slice(0, r);
    relayout();
  }
  function refineRows(blk, m) {   // each row m times finer: m − 1 empty rows after each, holds running through
    if (m <= 1) return;
    const out = [], open = new Array(nCols).fill(false);
    for (const row of blk.rows) {
      out.push(row);
      for (let c = 0; c < nCols; c++) { const x = row[c]; if (x && (x.k === 'M' || x.k === 'H')) open[c] = true; else if (x && x.k === 'W') open[c] = false; else if (!x) open[c] = false; }
      for (let i = 1; i < m; i++) out.push(row.map((_, c) => (open[c] ? { k: 'H' } : null)));
    }
    // (a hold that was open at the block's end carries on into the next block as before)
    blk.rows = out; blk.split *= m;
  }
  function speedBlock(blk, k) {   // ×k scroll, same times
    const [p, q] = fracOf(k);
    const m = p / gcd(blk.split * q, p);
    refineRows(blk, m);
    blk.split = Math.round(blk.split * q / p); blk.bpm = blk.bpm * p / q;
  }
  function blocksIn(a, bEnd) {   // (inside an edit) split at a and bEnd; the blocks covering rows a .. bEnd − 1
    splitRaw(a); splitRaw(bEnd);
    const out = []; let g = 0;
    blocks.forEach((blk, i) => { const n = blk.rows.length; if (g >= a && g + n <= bEnd) out.push(i); g += n; });
    return out;
  }
  const rowDur = blk => 60 / (blk.bpm * blk.split);
  const rangeDur = idx => idx.reduce((t, i, k) => t + (k ? (blocks[i].delay || 0) / 1000 : 0) + blocks[i].rows.length * rowDur(blocks[i]), 0);
  // (inside an edit) the freeze over rows a .. bEnd − 1: the long part (nLong rows, at the front or the
  // back) slow, the rest at fastBpm; the range's length kept. Returns {T, tFast, low} or an error string.
  function freezeRange(a, bEnd, nLong, longFirst, fastBpm) {
    const n = bEnd - a;
    if (n < 2) return '프리징은 범위가 2줄 이상이어야 해요 (빠른 부분과 멈출 부분).';
    nLong = Math.max(1, Math.min(n - 1, nLong));
    const cut = longFirst ? a + nLong : bEnd - nLong;
    splitRaw(a); splitRaw(cut); splitRaw(bEnd);
    const all = blocksIn(a, bEnd), T = rangeDur(all);
    const L = longFirst ? blocksIn(a, cut) : blocksIn(cut, bEnd), F = longFirst ? blocksIn(cut, bEnd) : blocksIn(a, cut);
    const tFast = F.reduce((t, i) => t + blocks[i].rows.length * 60 / (Math.max(blocks[i].bpm, fastBpm) * blocks[i].split), 0);
    const tLong = L.reduce((t, i) => t + blocks[i].rows.length * rowDur(blocks[i]), 0), want = T - tFast;
    if (!(want > 1e-4)) return '범위가 너무 짧아요: 빠른 부분만으로 길이를 다 써요. 범위를 늘리거나 빠른 BPM을 올리세요.';
    all.forEach((i, k) => { if (k) blocks[i].delay = 0; });   // (stops inside the range: part of its length, now taken by the freeze)
    F.forEach(i => { blocks[i].bpm = Math.max(blocks[i].bpm, fastBpm); });
    const f = tLong / want;
    L.forEach(i => { blocks[i].bpm *= f; });
    relayout();
    return { T, tFast, low: Math.min(...L.map(i => blocks[i].bpm)) };
  }
  // (inside an edit) the freeze the other way round: the long part at 1 BPM — one block, its Split set so its
  // rows last freezeSec (as near as a whole Split allows; null: as long as the 999 way would make it) — and
  // the rest made to fill what is left of the range's length exactly (its BPM worked out, every block of it
  // by the same factor). The 1 BPM part spans almost no beats, so the arrows stand still.
  function freezeRange1(a, bEnd, nLong, longFirst, freezeSec) {
    const n = bEnd - a;
    if (n < 2) return '프리징은 범위가 2줄 이상이어야 해요 (빠른 부분과 멈출 부분).';
    nLong = Math.max(1, Math.min(n - 1, nLong));
    const cut = longFirst ? a + nLong : bEnd - nLong;
    splitRaw(a); splitRaw(cut); splitRaw(bEnd);
    const all = blocksIn(a, bEnd), T = rangeDur(all);
    const F = longFirst ? blocksIn(cut, bEnd) : blocksIn(a, cut);
    const tF0 = F.reduce((t, i) => t + blocks[i].rows.length * rowDur(blocks[i]), 0);
    // (automatic: as long as the 999 way, the Split rounded up — the freeze a hair shorter, so the fast part stays ≤ 999)
    const auto = !(freezeSec > 0);
    if (auto) freezeSec = T - F.reduce((t, i) => t + blocks[i].rows.length * 60 / (Math.max(blocks[i].bpm, 999) * blocks[i].split), 0);
    const sp = nLong * 60 / freezeSec, split = Math.max(1, auto ? Math.ceil(sp - 1e-9) : Math.round(sp)), tL = nLong * 60 / split, tF = T - tL;
    if (!(tF > 1e-4)) return `멈춤(${(tL * 1000).toFixed(1)}ms)이 범위(${(T * 1000).toFixed(1)}ms)보다 길어요. 멈춤 길이를 줄이거나 범위를 늘리세요.`;
    all.forEach((i, k) => { if (k) blocks[i].delay = 0; });   // (stops inside the range: part of its length, now taken by the freeze)
    const f = tF0 / tF;
    F.forEach(i => { blocks[i].bpm *= f; });
    // the long part: its blocks made one, at 1 BPM
    const L = longFirst ? blocksIn(a, cut) : blocksIn(cut, bEnd), first = blocks[L[0]];
    const rows = L.flatMap(i => blocks[i].rows);
    blocks.splice(L[0], L.length, { ...first, delay: longFirst ? first.delay || 0 : 0, bpm: 1, split, rows });
    relayout();
    const fastIdx = longFirst ? blocksIn(cut, bEnd) : blocksIn(a, cut);
    const fast = fastIdx.map(i => blocks[i].bpm);
    return { T, tL, tF, split, fastMin: Math.min(...fast), fastMax: Math.max(...fast) };
  }
  // (inside an edit) rows a .. bEnd − 1 back at the base BPM: one block, its notes on the rows nearest their
  // times (the finest Split needed, ≤ 48), holds carried through; its length kept exactly (the BPM nudged by
  // what whole rows can't hold)
  function regridRange(a, bEnd, base) {
    splitRaw(a); splitRaw(bEnd);
    const idx = blocksIn(a, bEnd); if (!idx.length) return null;
    const T = rangeDur(idx);
    const ev = [];   // [time in the range, row cells]
    let t = 0;
    idx.forEach((i, k) => {
      const blk = blocks[i]; if (k) t += (blk.delay || 0) / 1000;
      for (const row of blk.rows) { ev.push([t, row]); t += rowDur(blk); }
    });
    const startOpen = ev.length ? ev[0][1].map(x => !!x && x.k === 'H') : [];
    const marks = ev.filter(([, row]) => row.some(x => x && x.k !== 'H')).map(([tt]) => tt);
    let split = 0, bpm = base.bpm;
    for (const sp of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48]) {
      if (sp < base.split && base.split % sp) continue;
      const rows = T * bpm * sp / 60;
      if (Math.abs(rows - Math.round(rows)) > 0.02 || Math.round(rows) < 1) continue;
      if (marks.every(tt => Math.abs(tt * bpm * sp / 60 - Math.round(tt * bpm * sp / 60)) * 60 / (bpm * sp) < 0.002)) { split = sp; break; }
    }
    if (!split) split = 48;
    const nRows = Math.max(1, Math.round(T * base.bpm * split / 60));
    bpm = nRows * 60 / (split * T);   // (exact length: the base BPM, or within a hair of it)
    if (Math.abs(bpm - base.bpm) < base.bpm * 1e-7) bpm = base.bpm;
    const rows = Array.from({ length: nRows }, () => new Array(nCols).fill(null));
    for (const [tt, row] of ev) {
      const r = Math.min(nRows - 1, Math.round(tt * bpm * split / 60));
      row.forEach((x, c) => { if (x && x.k !== 'H' && c < nCols) rows[r][c] = x; });
    }
    for (let c = 0; c < nCols; c++) {   // the hold bodies again
      let open = !!startOpen[c];
      for (const row of rows) { const x = row[c]; if (x && x.k === 'M') open = true; else if (x && x.k === 'W') open = false; else if (!x && open) row[c] = { k: 'H' }; else if (x && x.k === 'X') open = false; }
    }
    const first = blocks[idx[0]];
    blocks.splice(idx[0], idx.length, { ...first, bpm, split, rows });
    relayout();
    return { T, bpm, split };
  }
  const baseBpm = () => { const t = new Map(); blocks.forEach(b => t.set(b.bpm * b.split, (t.get(b.bpm * b.split) || 0) + b.rows.length)); let best = blocks[0]; for (const b of blocks) if ((t.get(b.bpm * b.split) || 0) > (t.get(best.bpm * best.split) || 0)) best = b; return best; };
  function gimmickDlg() {
    if (!blocks.length) return;
    const s = selRange();
    const now = gOfTime(opts.time ? opts.time() : lastNow);
    const a0 = s ? s.a : Math.max(0, Math.round(now)), b0 = s ? s.b + 1 : null;
    const d = openDlg('BPM 기믹 넣기', `
      <p class="ed-note">${s ? `선택한 범위 ${s.b - s.a + 1}줄` : `지금 줄부터 (범위를 선택하면 그 범위)`}에 넣습니다. 블록 나누기와 BPM·Split 조정은 자동이고, 노트의 시간은 그대로입니다(정지 "뒤로 밀기"만 예외). 실행 취소(Ctrl+Z)로 되돌릴 수 있어요.</p>
      <label>종류<select data-f="kind">
        <option value="speed">속도 배율 (빠르게/느리게)</option>
        <option value="ramp">점점 빠르게/느리게</option>
        <option value="stutter">스터터 (두 속도 번갈아)</option>
        <option value="freeze">프리징 (999 BPM + 낮은 BPM, 범위 길이 유지)</option>
        <option value="stopPush">정지 (Delay — 뒤 노트가 그만큼 밀림)</option>
        <option value="reset">원래 속도로 되돌리기</option>
      </select></label>
      ${s ? '' : '<label>길이 (박자)<input data-f="beats" type="number" min="0.25" step="0.25" value="4"></label>'}
      <label data-k="speed ramp stutter">배율 <span class="ed-note">(×2 = 두 배 빠르게, ×0.5 = 절반 속도, 점점: 시작)</span><input data-f="k1" type="number" step="any" min="0.05" value="2"></label>
      <label data-k="ramp stutter">배율 2 <span class="ed-note">(점점: 끝 / 스터터: 번갈아 쓸 속도)</span><input data-f="k2" type="number" step="any" min="0.05" value="0.5"></label>
      <label data-k="ramp">단계 수<input data-f="steps" type="number" min="2" max="32" value="8"></label>
      <label data-k="stutter">몇 줄마다 바꿀지<input data-f="every" type="number" min="1" value="2"></label>
      <label data-k="freeze">멈출 쪽 <span class="ed-note">(앞: 범위 첫 줄에서 멈췄다가 나머지가 한순간에 지나감 / 뒤: 한순간에 다가와 끝에서 멈춤)</span><select data-f="side"><option value="front">앞에서 멈춤</option><option value="back">뒤에서 멈춤</option></select></label>
      <label data-k="freeze">멈출 줄 수<input data-f="nLong" type="number" min="1" value="1"></label>
      <label data-k="freeze">방식<select data-f="fmode"><option value="fast999">빠른 쪽 BPM 고정 (기본 999) — 멈춤 BPM 계산</option><option value="low1">멈춤 1 BPM 고정 — 빠른 쪽 BPM 계산 (완전 정지)</option></select></label>
      <label data-k="freeze" data-fm="fast999">빠른 쪽 BPM<input data-f="fast" type="number" min="100" step="any" value="999"></label>
      <label data-k="freeze" data-fm="low1">멈춤 길이 (ms) <span class="ed-note">(비우면 999 방식과 같은 길이 · 1 BPM에선 Split이 정수라 60000/Split ms 단위로 맞춰짐)</span><input data-f="freezeMs" type="number" min="1" step="any" placeholder="자동"></label>
      <label data-k="stopPush">정지 길이 (ms)<input data-f="ms" type="number" min="1" step="any" value="500"></label>`, v => {
      const kind = v.kind;
      let bEnd = b0;
      // (the range's end `beats` on: each row counted as 1 / its own block's Split of a beat)
      const span = beats => { let g = a0, left = beats; while (left > 1e-9 && g < lay.total) { left -= 1 / blocks[locate(g).b].split; g++; } return g; };
      if (bEnd === null) bEnd = span(Math.max(0.25, +v.beats || 4));
      bEnd = Math.min(lay.total, bEnd);
      if (bEnd <= a0 && kind !== 'stopPush') { opts.status('범위가 비어 있어요.'); return false; }
      const k1 = +v.k1, k2 = +v.k2;
      if ((kind === 'speed' || kind === 'ramp' || kind === 'stutter') && !(k1 > 0)) { opts.status('배율을 확인하세요.'); return false; }
      const endBefore = lay.end;
      let msg = null, err = false;
      edit(() => {
        if (kind === 'speed') blocksIn(a0, bEnd).forEach(i => speedBlock(blocks[i], k1));
        else if (kind === 'ramp' || kind === 'stutter') {
          const n = bEnd - a0, cuts = [];
          if (kind === 'ramp') { const st = Math.max(2, Math.min(32, Math.round(+v.steps || 8), n)); for (let i = 0; i < st; i++) cuts.push([a0 + Math.round(n * i / st), a0 + Math.round(n * (i + 1) / st), k1 + (k2 - k1) * (st === 1 ? 0 : i / (st - 1))]); }
          else { const ev = Math.max(1, Math.round(+v.every || 2)); for (let g = a0, i = 0; g < bEnd; g += ev, i++) cuts.push([g, Math.min(bEnd, g + ev), i % 2 ? k2 : k1]); }
          // (split everything first, then speed each part — a part's own splitting would shift the rest)
          for (const [x, y] of cuts) { splitRaw(x); splitRaw(y); }
          const parts = cuts.map(([x, y, k]) => [blocksIn(x, y), k]);
          for (const [idx, k] of parts) for (const i of idx) speedBlock(blocks[i], k);
        } else if (kind === 'reset') {
          const r = regridRange(a0, bEnd, baseBpm());
          if (r) msg = `원래 속도: BPM ${fmt(r.bpm)} · Split ${r.split}`;
        } else if (kind === 'freeze') {
          if (v.fmode === 'low1') {
            const r = freezeRange1(a0, bEnd, Math.round(+v.nLong || 1), v.side !== 'back', (+v.freezeMs || 0) / 1000);
            if (typeof r === 'string') { msg = r; err = true; return; }
            const fb = r.fastMin === r.fastMax ? fmt(r.fastMin) : `${fmt(r.fastMin)}~${fmt(r.fastMax)}`;
            msg = `프리징(1 BPM): 범위 ${(r.T * 1000).toFixed(1)}ms = 멈춤 ${(r.tL * 1000).toFixed(1)}ms (BPM 1 · Split ${r.split}) + 빠른 쪽 ${(r.tF * 1000).toFixed(1)}ms (BPM ${fb})`
              + (r.fastMax > 999 ? ' · 주의: 빠른 쪽이 999를 넘어요' : r.fastMin < 300 ? ' · 참고: 빠른 쪽 BPM이 낮아 순간 이동 느낌이 약해요' : '');
            return;
          }
          const r = freezeRange(a0, bEnd, Math.round(+v.nLong || 1), v.side !== 'back', Math.max(100, +v.fast || 999));
          if (typeof r === 'string') { msg = r; err = true; return; }
          msg = `프리징: 범위 ${(r.T * 1000).toFixed(1)}ms = 빠른 쪽 ${(r.tFast * 1000).toFixed(1)}ms + 멈춤 ${((r.T - r.tFast) * 1000).toFixed(1)}ms (BPM ${fmt(r.low)})`;
        } else if (kind === 'stopPush') {
          // (the chart stops right after the row it starts on: that row's notes come on time, then it holds)
          const ms = Math.max(1, +v.ms || 0), at = Math.min(lay.total - 1, a0 + 1);
          splitRaw(at);
          const { b } = locate(at);
          blocks[b].delay = (blocks[b].delay || 0) + ms;
        }
      });
      const drift = (lay.end - endBefore) * 1000;
      if (err) { opts.status('기믹을 넣지 못했어요: ' + msg); return false; }
      opts.status(`기믹을 넣었어요: ${msg || ({ speed: `속도 ×${k1}`, ramp: `점점 ×${k1} → ×${k2}`, stutter: `스터터 ×${k1} / ×${k2}`, stopPush: `정지 ${v.ms}ms`, reset: '원래 속도' })[kind]} · ${bEnd - a0}줄`
        + (kind !== 'stopPush' ? ` · 채보 끝 시간 변화 ${drift.toFixed(3)}ms` : ''));
    }, '넣기');
    const sync = () => {
      const k = d.querySelector('[data-f=kind]').value, fm = d.querySelector('[data-f=fmode]').value;
      d.querySelectorAll('[data-k]').forEach(l => { l.style.display = l.dataset.k.split(' ').includes(k) && (!l.dataset.fm || l.dataset.fm === fm) ? '' : 'none'; });
    };
    d.querySelector('[data-f=kind]').onchange = sync; d.querySelector('[data-f=fmode]').onchange = sync; sync();
  }
  function blockMenu(b, ev) {
    const blk = blocks[b];
    const same = (x, y) => x && y && x.bpm === y.bpm && x.split === y.split && x.beat === y.beat;
    showMenu(ev, [
      ['편집', () => editBlockDlg(b)],
      ['Split/줄 수/BPM 조정', () => adjustDlg(b)],
      null,
      ['맨 아래에 블록 추가', () => edit(() => blocks.push(newBlock(blocks[blocks.length - 1])))],
      ['다음에 블록 끼워 넣기', () => edit(() => blocks.splice(b + 1, 0, newBlock(blk)))],
      ['위 블록과 합치기', () => edit(() => { const up = blocks[b - 1]; up.rows = up.rows.concat(blk.rows); blocks.splice(b, 1); }), !(b > 0 && same(blocks[b - 1], blk) && !blk.delay)],
      ['아래 블록과 합치기', () => edit(() => { const dn = blocks[b + 1]; blk.rows = blk.rows.concat(dn.rows); blocks.splice(b + 1, 1); }), !(b + 1 < blocks.length && same(blocks[b + 1], blk) && !blocks[b + 1].delay)],
      ['블록 삭제', () => edit(() => blocks.splice(b, 1)), blocks.length <= 1],
    ]);
  }
  function newBlock(like) {
    const rows = like.beat * like.split * 4, b = { bpm: like.bpm, delay: 0, beat: like.beat, split: like.split, rows: [] };
    for (let i = 0; i < rows; i++) b.rows.push(emptyRow());
    return b;
  }
  function fields(list) {
    return list.map(([k, label, v, extra = '']) => `<label>${label}<input data-f="${k}" value="${v}" ${extra}></label>`).join('');
  }
  function openDlg(title, body, onOk, okLabel = '확인') {
    dlg.innerHTML = `<div class="ed-dlg-h">${title}<button data-x>✕</button></div><div class="ed-dlg-b">${body}</div><div class="ed-dlg-f"><button data-ok>${okLabel}</button></div>`;
    modal.hidden = false;
    const close = () => { modal.hidden = true; };
    dlg.querySelector('[data-x]').onclick = close;
    dlg.querySelector('[data-ok]').onclick = () => { const v = {}; dlg.querySelectorAll('[data-f]').forEach(i => { v[i.dataset.f] = i.value; }); if (onOk(v) !== false) close(); };
    return dlg;
  }
  function editBlockDlg(b) {
    const blk = blocks[b];
    openDlg(`블록 ${b + 1} 편집`, fields([['bpm', 'BPM', blk.bpm, 'type=number step=any'], ['delay', 'Delay(ms)', blk.delay || 0, 'type=number step=any'],
      ['split', 'Split', blk.split, 'type=number min=1'], ['beat', 'Beat', blk.beat, 'type=number min=1'], ['rows', '줄 수', blk.rows.length, 'type=number min=1']]) +
      '<p class="ed-note">값만 바꿉니다 (노트는 같은 줄에 그대로). 시간을 유지하며 바꾸려면 "Split/줄 수/BPM 조정"을 쓰세요.</p>', v => {
      const bpm = +v.bpm, split = Math.round(+v.split), beat = Math.round(+v.beat), rows = Math.round(+v.rows), delay = +v.delay;
      if (!(bpm > 0 && split >= 1 && beat >= 1 && rows >= 1 && isFinite(delay))) { opts.status('값을 확인하세요.'); return false; }
      edit(() => { Object.assign(blk, { bpm, split, beat, delay }); while (blk.rows.length < rows) blk.rows.push(emptyRow()); blk.rows.length = rows; });
    });
  }
  // keep the block's time: rows and note positions scale with BPM×Split
  function adjustDlg(b) {
    const blk = blocks[b];
    const d = openDlg(`블록 ${b + 1}: Split/줄 수/BPM 조정 (시간 유지)`, `
      <table class="ed-adj"><tr><th></th><th>전</th><th>후</th><th></th></tr>
      <tr><td>Split</td><td>${blk.split}</td><td><input data-f="split" type="number" min="1" value="${blk.split}"></td>
        <td><button data-s="/2">/2</button><button data-s="-1">-1</button><button data-s="+1">+1</button><button data-s="x2">x2</button></td></tr>
      <tr><td>BPM</td><td>${fmt(blk.bpm)}</td><td><input data-f="bpm" type="number" step="any" value="${blk.bpm}"></td>
        <td><button data-b="/2">/2</button><button data-b="x2">x2</button></td></tr>
      <tr><td>줄 수</td><td>${blk.rows.length}</td><td data-rows>${blk.rows.length}</td><td></td></tr></table>
      <p class="ed-note">노트는 같은 시간의 줄로 옮겨집니다. 줄이 줄어 한 줄에 겹치는 노트는 합쳐집니다.</p>`, v => {
      const split = Math.round(+v.split), bpm = +v.bpm;
      if (!(split >= 1 && bpm > 0)) return false;
      const f = (bpm * split) / (blk.bpm * blk.split);
      edit(() => {
        const n = Math.max(1, Math.round(blk.rows.length * f)), rows = []; for (let i = 0; i < n; i++) rows.push(emptyRow());
        blk.rows.forEach((row, r) => row.forEach((x, c) => { if (!x || x.k === 'H') return; const rr = Math.min(n - 1, Math.round(r * f)); if (!rows[rr][c] || x.k !== 'X') rows[rr][c] = x; }));
        // hold bodies again between their ends
        for (let c = 0; c < nCols; c++) { let open = false; for (const row of rows) { const x = row[c]; if (x && x.k === 'M') open = true; else if (x && x.k === 'W') open = false; else if (open && !x) row[c] = { k: 'H' }; } }
        Object.assign(blk, { split, bpm, rows });
      });
    }, '조정');
    const upd = () => { const s = +d.querySelector('[data-f=split]').value, bp = +d.querySelector('[data-f=bpm]').value;
      d.querySelector('[data-rows]').textContent = s > 0 && bp > 0 ? Math.max(1, Math.round(blk.rows.length * (bp * s) / (blk.bpm * blk.split))) : '-'; };
    d.querySelectorAll('[data-s]').forEach(bt => bt.onclick = () => { const i = d.querySelector('[data-f=split]'); let s = +i.value;
      s = bt.dataset.s === '/2' ? Math.max(1, Math.round(s / 2)) : bt.dataset.s === 'x2' ? s * 2 : bt.dataset.s === '-1' ? Math.max(1, s - 1) : s + 1; i.value = s; upd(); });
    d.querySelectorAll('[data-b]').forEach(bt => bt.onclick = () => { const i = d.querySelector('[data-f=bpm]'); i.value = bt.dataset.b === '/2' ? +i.value / 2 : +i.value * 2; upd(); });
    d.querySelectorAll('input').forEach(i => i.oninput = upd);
  }
  function newDlg() {
    openDlg('새 UCS', fields([['name', 'UCS 파일 이름', 'CS001']]) +
      `<label>모드<select data-f="mode"><option>Single</option><option value="SinglePerformance">Single Performance</option><option>Double</option><option value="DoublePerformance">Double Performance</option></select></label>` +
      fields([['bpm', 'BPM', 120, 'type=number step=any'], ['delay', 'Delay(ms)', 0, 'type=number step=any'], ['split', 'Split', 2, 'type=number min=1'], ['beat', 'Beat', 4, 'type=number min=1'], ['rows', '줄 수', 50, 'type=number min=1']]), v => {
      const bpm = +v.bpm, split = Math.round(+v.split), beat = Math.round(+v.beat), rows = Math.round(+v.rows);
      if (!(bpm > 0 && split >= 1 && beat >= 1 && rows >= 1)) { opts.status('값을 확인하세요.'); return false; }
      undo.push(snap()); redo = [];
      name = (v.name || 'CS001').replace(/\.ucs$/i, ''); mode = v.mode; nCols = modeCols(mode);
      const blk = { bpm, delay: +v.delay || 0, beat, split, rows: [] }; for (let i = 0; i < rows; i++) blk.rows.push(emptyRow());
      blocks = [blk]; afterLoad(); markDirty(); opts.onNew?.();
    }, '만들기');
  }
  function aggregateDlg() {
    let combo = 0;
    for (const b of blocks) for (const row of b.rows) if (row.slice(0, nCols).some(x => x)) combo++;
    openDlg('합계', `<p>총 콤보: <b>${combo}</b></p><p class="ed-note">블록마다 한 줄에 노트(롱노트가 지나가는 줄 포함)가 있으면 1콤보.</p><p>노트 ${noteList.length}개 · 블록 ${blocks.length}개 · 길이 ${lay.end.toFixed(2)}초</p>`, () => {});
  }

  // ---------- menu ----------
  function showMenu(ev, items) {
    menu.innerHTML = '';
    for (const it of items) {
      if (!it) { menu.appendChild(Object.assign(document.createElement('hr'))); continue; }
      const [label, fn, disabled, key] = it, b = document.createElement('button');
      b.innerHTML = `<span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}`; b.disabled = !!disabled;
      b.onclick = () => { hideMenu(); fn(); };
      menu.appendChild(b);
    }
    const r = host.getBoundingClientRect();
    menu.hidden = false;
    menu.style.left = Math.min(ev.clientX - r.left, r.width - 190) + 'px';
    menu.style.top = Math.min(ev.clientY - r.top, r.height - menu.offsetHeight - 6) + 'px';
  }
  function hideMenu() { menu.hidden = true; }
  addEventListener('pointerdown', ev => { if (!menu.hidden && !menu.contains(ev.target)) hideMenu(); }, true);

  // ---------- toolbar ----------
  function zoom(d) { setZoom(zoomI + d); }
  function setZoom(i) {
    const g = gAtY(scrollEl.scrollTop + scrollEl.clientHeight / 2);
    zoomI = Math.max(0, Math.min(ZOOMS.length - 1, i));
    relayout();
    // (following playback the view comes from the clock: zoomed around the fixed judgement line)
    if (!follow) scrollEl.scrollTop = rowY(g) - scrollEl.clientHeight / 2;
    syncBar(); draw(); opts.status(`확대 ${ZOOMS[zoomI]}배 (한 박자 ${beatPx().toFixed(0)}px)`);
  }
  host.addEventListener('click', ev => {
    if (!ev.target.closest('.ed-bar')) return;
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a === 'new') newDlg();
    else if (a === 'save') opts.save ? opts.save(null, false) : download();
    else if (a === 'download') opts.save ? opts.save('ucs', true) : download();
    else if (a === 'ppv') opts.save ? opts.save('ppv', true) : downloadPPV();
    else if (a === 'undo') doUndo();
    else if (a === 'redo') doRedo();
    else if (a === 'zin') zoom(1);
    else if (a === 'zout') zoom(-1);
    else if (a === 'tool') { tool = tool === 'note' ? 'foot' : 'note'; sel = null; holdArm = null;
      if (tool === 'foot' && !showFeet) { showFeet = true; try { localStorage.setItem('piuEdFeet', '1'); } catch {} }   // (editing feet: they're shown)
      syncBar(); draw();
      opts.status(tool === 'foot' ? '발 편집: 클릭 = 발 바꾸기(고정) · 우클릭 = 고정 풀기 · 노트에서 노트로 끌기 = 겹발/즈레 연결 · 선 우클릭 = 연결 끊기' : '노트 편집: 클릭 = 탭 찍기/지우기 · 아래로 끌기 = 롱노트 · Shift+끌기 = 범위 선택 · 우클릭 = 메뉴'); }
    else if (a === 'auto') { autoFeet = !autoFeet; syncBar(); }
    else if (a === 'feetShow') {   // (hidden: back to note editing — feet aren't edited unseen)
      showFeet = !showFeet; try { localStorage.setItem('piuEdFeet', showFeet ? '1' : '0'); } catch {}
      if (!showFeet && tool === 'foot') { tool = 'note'; sel = null; holdArm = null; }
      syncBar(); draw();
    }
    else if (a === 'refill') { edit(() => {}, { feet: false }); fillFeet(true); draw(); opts.status('고정하지 않은 노트의 발을 자동으로 다시 정했어요. "적용"을 눌러야 3D에 반영돼요.'); }
    else if (a === 'gimmick') gimmickDlg();
    else if (a === 'mute') {   // 노트 → 밟기 → 끔
      tickMode = tickMode === 'note' ? 'press' : tickMode === 'press' ? 'off' : 'note'; muted = tickMode === 'off';
      try { localStorage.setItem('piuTickMode', tickMode); } catch {}
      syncBar();
    }
    else if (a === 'aggregate') aggregateDlg();
    else if (a === 'theme') { dark = !dark; syncBar(); draw(); }
    else if (a === 'apply') apply();
  });
  qa('vol').addEventListener('input', e => { volume = +e.target.value; });
  qa('zoomVal').addEventListener('change', e => { setZoom(+e.target.value); e.target.blur(); });
  qa('follow').addEventListener('change', e => setFollow(e.target.checked));
  function syncBar() {
    qa('tool').textContent = tool === 'note' ? '노트 편집' : '발 편집';
    qa('tool').classList.toggle('on', tool === 'foot');
    qa('auto').textContent = autoFeet ? '발: 자동' : '발: 수동';
    qa('auto').classList.toggle('on', !autoFeet);
    qa('feetShow').textContent = showFeet ? '발 표시: 켬' : '발 표시: 끔';
    qa('feetShow').classList.toggle('on', !showFeet);
    qa('mute').textContent = tickMode === 'off' ? '박자음: 끔' : tickMode === 'press' ? '박자음: 밟기' : '박자음: 노트';
    qa('theme').textContent = dark ? '밝게' : '어둡게';
    qa('zoomVal').value = String(zoomI);
    qa('info').textContent = blocks.length ? `${name}.ucs · ${mode} · 노트 ${noteList.length}개` : 'UCS를 불러오거나 새로 만드세요.';
  }
  function doUndo() { if (!undo.length) return; redo.push(snap()); restore(undo.pop()); markDirty(); syncBar(); draw(); opts.onLayout?.(); }
  function doRedo() { if (!redo.length) return; undo.push(snap()); restore(redo.pop()); markDirty(); syncBar(); draw(); opts.onLayout?.(); }
  function download() {
    if (!blocks.length) return;
    const blob = new Blob([toUCS().replace(/\n/g, '\r\n')], { type: 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name + '.ucs'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  // ---------- PPV: the editor's whole state in one file (JSON) ----------
  // {format:'ppv', version:2, name, mode, level, offsetMs, settings, info:{title,artist,stepArtist,bpm} (v2), blocks:[{bpm,delay,beat,split,rows:['X..M.',…]}],
  //  notes:[{block,row,col,time,end,foot:'L'|'R',fixed,link}], links:[{id,type:'bracket'|'zure',notes:[index…]}]}
  // blocks hold the chart (as UCS rows); notes the per-note details; links each 겹발/즈레 group.
  function toPPV(extra = {}) {
    const notes = noteList.map(n => ({ block: n.b, row: n.r, col: n.c, time: +timeOf(n.g).toFixed(6), end: +timeOf(n.gEnd).toFixed(6),
      foot: n.cell.foot === 0 ? 'L' : n.cell.foot === 1 ? 'R' : null, fixed: !!n.cell.fixed, link: n.cell.link || 0 }));
    const groups = new Map();
    notes.forEach((n, i) => { if (n.link) { if (!groups.has(n.link)) groups.set(n.link, []); groups.get(n.link).push(i); } });
    const links = [...groups].map(([id, idx]) => ({ id, type: new Set(idx.map(i => `${notes[i].block}:${notes[i].row}`)).size === 1 ? 'bracket' : 'zure', notes: idx }));
    return { format: 'ppv', version: 1, app: 'PIU PMX Viewer', name, mode, ...extra,
      blocks: blocks.map(b => ({ bpm: b.bpm, delay: b.delay || 0, beat: b.beat, split: b.split, rows: b.rows.map(row => row.slice(0, nCols).map(x => (x ? x.k : '.')).join('')) })),
      notes, links };
  }
  function fromPPV(o) {
    if (!o || o.format !== 'ppv' || !Array.isArray(o.blocks)) throw new Error('PPV 파일이 아닙니다');
    const m = o.mode || 'Single', cols = modeCols(m);
    const bs = o.blocks.map(b => ({ bpm: +b.bpm, delay: +b.delay || 0, beat: +b.beat || 4, split: +b.split || 1,
      rows: b.rows.map(str => { const row = []; for (let c = 0; c < cols; c++) { const ch = (str[c] || '.').toUpperCase(); row.push('XMHW'.includes(ch) ? { k: ch } : null); } return row; }) }));
    for (const n of o.notes || []) {
      const x = bs[n.block]?.rows[n.row]?.[n.col]; if (!x || (x.k !== 'X' && x.k !== 'M')) continue;
      if (n.foot === 'L' || n.foot === 'R') x.foot = n.foot === 'L' ? 0 : 1;
      if (n.fixed) x.fixed = true;
      if (n.link) x.link = n.link;
    }
    return { mode: m, blocks: bs };
  }
  function downloadPPV() {
    if (!blocks.length) return;
    const blob = new Blob([JSON.stringify(toPPV(opts.ppvExtra?.() || {}), null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name + '.ppv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // keys work while the pointer is over the editor (and no text box has focus)
  let over = false;
  host.addEventListener('pointerenter', () => { over = true; });
  host.addEventListener('pointerleave', () => { over = false; });
  addEventListener('keydown', ev => {
    if (!over || !blocks.length || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || !modal.hidden) return;
    const k = ev.key.toLowerCase(), ctrl = ev.ctrlKey || ev.metaKey;
    let done = true;
    if (ctrl && k === 'z') doUndo();
    else if (ctrl && (k === 'y' || (ev.shiftKey && k === 'z'))) doRedo();
    else if (ctrl && k === 'c') doCopy();
    else if (ctrl && k === 'x') doCut();
    else if (ctrl && k === 'v') doPaste();
    else if (!ctrl && k === 'x') doFlip('x');
    else if (!ctrl && k === 'y') doFlip('y');
    else if (!ctrl && k === 'm') doFlip('m');
    else if (k === 'delete' || k === 'backspace') doDelete();
    else if (k === 'escape') { sel = null; holdArm = null; selectArm = false; draw(); }
    else done = false;
    if (done) { ev.preventDefault(); ev.stopPropagation(); }
  }, true);

  // ---------- beat sound ----------
  // (browsers start an AudioContext suspended unless it is made / resumed in a click or key press: made
  // from the playback loop it stayed silent — so it's woken on the first gesture anywhere on the page)
  let actx = null, ticks = 0, tickBuf = null, tickLoading = false;
  try { const m = localStorage.getItem('piuTickMode'); if (m === 'note' || m === 'press' || m === 'off') { tickMode = m; muted = m === 'off'; } } catch {}
  const wake = () => {
    try {
      actx = actx || new AudioContext(); if (actx.state === 'suspended') actx.resume();
      // the beat sound: assets/tick.wav (user's choice, from tinyUCS)
      if (!tickBuf && !tickLoading) {
        tickLoading = true;
        fetch('assets/tick.wav').then(r => r.arrayBuffer()).then(b => actx.decodeAudioData(b)).then(buf => { tickBuf = buf; }).catch(() => { tickLoading = false; });
      }
    } catch {}
  };
  addEventListener('pointerdown', wake, true); addEventListener('keydown', wake, true);
  function click(accent) {
    if (muted || volume <= 0) return;
    try {
      wake();
      if (actx.state !== 'running') return;
      const t = actx.currentTime;
      if (tickBuf) {
        const src = actx.createBufferSource(), gn = actx.createGain();
        src.buffer = tickBuf; gn.gain.value = volume * 1.5;
        src.connect(gn).connect(actx.destination); src.start(t); ticks++;
        return;
      }
      const o = actx.createOscillator(), gn = actx.createGain();
      o.frequency.value = accent ? 1760 : 1320; o.type = 'square';
      gn.gain.setValueAtTime(0.25 * volume, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(gn).connect(actx.destination); o.start(t); o.stop(t + 0.06); ticks++;
    } catch {}
  }

  // ---------- apply ----------
  async function apply() {
    if (!blocks.length) return;
    qa('apply').disabled = true;
    try { await opts.onApply({ ucs: toUCS(), name, mode: qa('applyMode').value }); dirty = false; qa('dirty').textContent = ''; }
    finally { qa('apply').disabled = false; }
  }
  function afterLoad() {
    relayout(); normalize(); relayout(); fillFeet(true);
    sel = null; holdArm = null;
    host.style.width = width() + 'px';
    scrollEl.scrollTop = 0; syncBar(); draw(); opts.onLayout?.();
  }

  // ---------- public ----------
  const api = {
    get width() { return width(); },
    // fit the editor into px wide (a phone; 0: the desktop's fixed size) — the margins narrower, the lanes as wide as fit
    setFit(px) {
      px = Math.round(px || 0); if (px === fitW) return;
      fitW = px; GUT = px ? 44 : 58; RIGHT = px ? 88 : 124;
      host.style.width = width() + 'px'; draw();
    },
    get name() { return name; },
    get dirty() { return dirty; },
    get applyMode() { return qa('applyMode').value; },
    set applyMode(v) { if ([...qa('applyMode').options].some(o => o.value === v)) qa('applyMode').value = v; },
    hasChart: () => blocks.length > 0,
    loadUCS(text, fileName) {
      const o = parseUCS(text); if (!o.blocks.length) throw new Error('UCS에 블록이 없습니다');
      name = fileName.replace(/\.[^.]+$/, ''); mode = o.mode; nCols = modeCols(mode);
      blocks = o.blocks.map(b => ({ ...b, rows: b.rows.map(r => r.slice(0, nCols)) }));
      undo = []; redo = []; afterLoad(); dirty = false; qa('dirty').textContent = '';
    },
    loadCSV(rows, fileName) {
      const o = fromCSV(rows);
      name = fileName.replace(/\.[^.]+$/, ''); mode = o.mode; nCols = modeCols(mode); blocks = o.blocks;
      undo = []; redo = []; afterLoad(); dirty = false; qa('dirty').textContent = '';
    },
    toPPV,
    // the file texts: UCS (CRLF, as UCS files are) and PPV (JSON with the settings opts.ppvExtra gives)
    ucsText: () => toUCS().replace(/\n/g, '\r\n'),
    ppvText: () => JSON.stringify(toPPV(opts.ppvExtra?.() || {}), null, 1),
    download, downloadPPV,
    get beatTicks() { return ticks; },   // (for tests: beat sounds played)
    get audioState() { return actx ? actx.state : 'none'; },
    loadPPV(o, fileName) {
      const r = fromPPV(o);
      name = (o.name || fileName.replace(/\.[^.]+$/, '')); mode = r.mode; nCols = modeCols(mode); blocks = r.blocks;
      undo = []; redo = [];
      relayout(); normalize(); relayout(); fillFeet(false);   // (the file's feet as they are; only gaps filled)
      sel = null; holdArm = null; host.style.width = width() + 'px'; scrollEl.scrollTop = 0; syncBar(); draw(); opts.onLayout?.();
      if (o.settings?.applyMode) qa('applyMode').value = o.settings.applyMode;
      dirty = false; qa('dirty').textContent = '';
    },
    clear() { blocks = []; noteList = []; lay = { starts: [], times: [], dts: [], total: 0, end: 0 }; undo = []; redo = []; dirty = false; qa('dirty').textContent = ''; syncBar(); draw(); opts.onLayout?.(); },
    toUCS,
    // per note of the chart in UCS order: key "block:row:col" → {foot, fixed, link}
    meta() {
      const m = new Map();
      for (const n of noteList) m.set(`${n.b}:${n.r}:${n.c}`, { foot: n.cell.foot, fixed: !!n.cell.fixed, link: n.cell.link || 0, g: n.g });
      return m;
    },
    // feet worked out on 적용 (AI) shown on the notes that aren't fixed
    setFeet(list) {
      const byKey = new Map(noteList.map(n => [`${n.b}:${n.r}:${n.c}`, n]));
      for (const { key, foot } of list) { const n = byKey.get(key); if (n && !n.cell.fixed && (foot === 0 || foot === 1)) n.cell.foot = foot; }
      // (an automatic 겹발 the result split into two feet isn't one any more)
      const groups = new Map();
      for (const n of noteList) if (n.cell.autoB) { if (!groups.has(n.cell.autoB)) groups.set(n.cell.autoB, []); groups.get(n.cell.autoB).push(n); }
      for (const g of groups.values()) if (new Set(g.map(n => n.cell.foot)).size > 1) g.forEach(n => delete n.cell.autoB);
      draw();
    },
    frame(now, playing) {
      if (!lay) return;
      if (playing && lastPlaying && now > lastNow && now - lastNow < 0.5) {
        // a tick for each row with a note passed since the last frame
        if (tickMode === 'note') for (const n of noteList) { const t = timeOf(n.g); if (t > lastNow && t <= now) { click(n.c === 2 || n.c === 7); break; } }
      }
      const moved = Math.abs(now - lastNow) > 1e-4;
      lastNow = now; lastPlaying = playing;
      if (moved || playing) draw();   // (following, draw() places the chart by the clock)
    },
    redraw: draw,
    // (into the UCS editor alone: what wasn't applied yet, applied now — from then on every edit is)
    applyPending() { if (dirty && blocks.length) apply(); },
    // the viewer: a panel has just been pressed (박자음: 밟기)
    pressTick() { if (tickMode === 'press') click(false); },
    get tickMode() { return tickMode; },
    yAt: t => rowY(gOfTime(t)),   // (for tests: chart y at a time)
    // (for tests: where a note is on screen, scrolled into view)
    notePoint(b, r, c) {
      const n = noteList.find(x => x.b === b && x.r === r && x.c === c); if (!n) return null;
      if (!follow) scrollEl.scrollTop = Math.max(0, rowY(n.g) - scrollEl.clientHeight / 2);
      draw();
      const rc = cv.getBoundingClientRect(), p = noteCenter(n);
      return { x: rc.left + p.x, y: rc.top + p.y - viewTop() };
    },
  };
  lay = { starts: [], times: [], dts: [], total: 0, end: 0 }; syncBar();   // (no onLayout yet: the caller is still being set up)
  scrollEl.style.overflowY = follow ? 'hidden' : 'auto';
  skinReady.then(() => { if (lay) draw(); });   // (the note images come in a moment after start)
  return api;
}
