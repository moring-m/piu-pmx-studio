// Basic footing rules (the user's 5 rules, nothing else):
//  1. Split the pad down the middle: notes on the right side go to the right foot first,
//     notes on the left side to the left foot (the foot that starts a passage is the one that
//     keeps the feet on their own sides through it).
//  2. In a continuous passage (no rest) the feet alternate.
//  3. The same note repeated right away (a jack) stays with the same foot.
//  4. 롱잡: normal notes while a long note is held go to the foot that isn't holding it.
//     The first note right after the hold ends goes to the foot that played those notes.
//  5. 겹발: two notes one foot can cover together are played by one foot, unless the move
//     needs a jump (the two panels are too far apart for one foot).
// notes: [{t, tEnd, col, manual?}] sorted by (t, col); cols: [{x, z}] (x > 0 = player's left).
// Returns per note: 0 = left, 1 = right, -1 = hands (5+ notes at once).

const REST_GAP = 0.75;   // s: a gap this long ends the passage (rule 1 picks the foot again)
// ...and so does a pause that is long next to the notes after it (a breath in a stream: at least
// PAUSE_MIN s and PAUSE_RATIO times the next gap) — the feet can set themselves up again there
const PAUSE_MIN = 0.3, PAUSE_RATIO = 3;
const MAX_SPEED = 15;    // grid units per second a foot can travel (a quick dash)
const SAME_T = 0.002;    // s: notes this close are pressed together
// a sweep (notes a hair apart, like a quick roll over a few panels) is played like one chord:
// each gap at most ROLL_GAP s, the whole sweep within ROLL_SPAN s, on at most 4 panels
const ROLL_GAP = 0.03, ROLL_SPAN = 0.1;

// Notes pressed together: the same moment, or a sweep (each gap at most ROLL_GAP s, the whole
// sweep within ROLL_SPAN s, on at most 4 different panels, with a clear gap after it)
export function groupNotes(notes) {
  const groups = [];
  for (let i = 0; i < notes.length;) {
    let j = i;
    while (j < notes.length && notes[j].t - notes[i].t < SAME_T) j++;
    // extend over a sweep (but not into a stream that just goes on at that speed)
    let e = j;
    while (e < notes.length && notes[e].t - notes[e - 1].t <= ROLL_GAP && notes[e].t - notes[i].t <= ROLL_SPAN
           && new Set(notes.slice(i, e + 1).map(x => x.col)).size === e + 1 - i && e + 1 - i <= 4) e++;
    if (e > j && (e >= notes.length || notes[e].t - notes[e - 1].t > 2 * ROLL_GAP)) j = e;
    const g = []; for (let k = i; k < j; k++) g.push(k);
    groups.push(g); i = j;
  }
  return groups;
}
// Mark the sweeps (n.zure = id, as footing.js does) so the animation sets each foot on all its
// panels of the sweep at once instead of hopping between them a hair apart
// (run after footing.js's markZure: only adds sweeps it didn't take as a zure)
export function markSweeps(notes) {
  notes.forEach(n => { if (typeof n.zure === 'number' && n.zure >= 100000) delete n.zure; });   // (earlier sweeps)
  let id = 100000;
  for (const g of groupNotes(notes)) {
    if (notes[g[g.length - 1]].t - notes[g[0]].t <= SAME_T) continue;
    if (g.some(k => typeof notes[k].zure === 'number')) continue;
    id++;
    for (const k of g) notes[k].zure = id;
  }
}

export function basicFeet(notes, cols) {
  const out = new Array(notes.length).fill(-1);
  const zr = Math.max(...cols.map(c => Math.abs(c.z)));
  // one foot can cover two panels side by side or diagonally next to each other
  const bracketable = (a, b) => {
    const A = cols[a], B = cols[b], dx = Math.abs(A.x - B.x), dz = Math.abs(A.z - B.z);
    return dx <= 1.01 && dz <= zr * 1.01 && !(dx < 0.01 && dz > zr * 1.5);
  };
  // rule 1: which side of the middle (x > 0 is the left side); the exact middle has no side
  const sideFoot = col => cols[col].x > 0.01 ? 0 : cols[col].x < -0.01 ? 1 : null;
  const sideOf = g => {
    const x = g.reduce((s, k) => s + cols[notes[k].col].x, 0) / g.length;
    return x > 0.01 ? 0 : x < -0.01 ? 1 : null;
  };

  // what the rules remember from one step to the next
  const start = () => ({ last: null, lastCols: '', lastT: -Infinity, holdEnd: [-Infinity, -Infinity],
    tapFoot: null, tapUntil: -Infinity, pos: [null, null], footT: [-Infinity, -Infinity], fast: 0, holdCols: [[], []] });
  const copy = st => ({ ...st, holdEnd: st.holdEnd.slice(), pos: st.pos.slice(), footT: st.footT.slice(), holdCols: st.holdCols.slice() });
  const groups = groupNotes(notes);
  // the gap after each group (to tell a pause from the stream around it)
  const nextGap = groups.map((g, q) => q + 1 < groups.length ? notes[groups[q + 1][0]].t - notes[g[0]].t : Infinity);
  groups.forEach((g, q) => { g.q = q; });

  // One group of notes by the rules. Changes st; returns the feet and whether rule 1 chose the
  // foot (the start of a passage). `first`: which foot starts the passage (null = by side).
  function step(st, g, first) {
    const t = notes[g[0]].t, gap = t - st.lastT;
    const rest = gap > REST_GAP || (gap >= PAUSE_MIN && gap >= PAUSE_RATIO * nextGap[g.q]);
    const busy = [st.holdEnd[0] > t + 0.02, st.holdEnd[1] > t + 0.02];
    st.fast = 0;
    const colsKey = g.map(k => notes[k].col).join(',');
    let anchor = false;
    // the foot a single step (one note, or a bracket) goes to
    const pickFoot = () => {
      // rule 4: while one foot holds, the other one plays — usually. When the other foot can't
      // get there in time and the note is right next to the held panel, the holding foot presses
      // it too (heel/toe, without letting go of the hold)
      if (busy[0] !== busy[1]) {
        const h = busy[0] ? 0 : 1, o = 1 - h;
        const nextToHold = g.every(k => st.holdCols[h].every(c => c === notes[k].col || bracketable(c, notes[k].col)));
        // (whether the holding foot takes it is then up to the flow: chosen like a passage start)
        if (nextToHold && g.length === 1) { anchor = true; if (first === 0 || first === 1) return first; }
        if (nextToHold && st.pos[o] && g.length === 1) {
          const p2 = cols[notes[g[0]].col], d = Math.hypot(p2.x - st.pos[o].x, p2.z - st.pos[o].z);
          if (d / Math.max(0.03, t - st.footT[o]) > MAX_SPEED) return h;
        }
        return o;
      }
      // both feet holding: the foot that can reach the note from its hold presses it
      if (busy[0] && busy[1]) {
        const reach = f => g.every(k => st.holdCols[f].every(c => c === notes[k].col || bracketable(c, notes[k].col)));
        if (reach(0) !== reach(1)) return reach(0) ? 0 : 1;
      }
      // rule 4: right after the hold, the foot that played during it starts
      if (st.tapFoot !== null && t >= st.tapUntil - 0.02) {
        const f = st.tapFoot; st.tapFoot = null;
        if (t - st.tapUntil < REST_GAP) return f;
      }
      // rule 3: a jack stays with the same foot
      if (!rest && st.last !== null && st.last >= 0 && colsKey === st.lastCols) return st.last;
      // rule 2: alternate in a passage
      if (!rest && st.last !== null && st.last >= 0) return 1 - st.last;
      // rule 1: start of a passage (or after a jump)
      anchor = true;
      if (first === 0 || first === 1) return first;
      const s = sideOf(g);
      return s === null ? (st.last === 0 ? 1 : st.last === 1 ? 0 : 1) : s;
    };
    const n = g.length;
    let pf = n <= 4 ? pickFoot() : null;
    // a long note starting with both feet free: which foot holds it decides which foot plays
    // everything during it (rule 4), so it is chosen like the start of a passage
    const startsHold = g.some(k => notes[k].tEnd > t + 0.1) && !busy[0] && !busy[1];
    if (startsHold && n <= 2 && !anchor) { anchor = true; if (first === 0 || first === 1) pf = first; }
    let feet;
    // a jump: every way to share the notes between the feet (each foot one note, or two it can
    // bracket). Pick the one with the least travel from where the feet stand, never passing each
    // other (left foot ending right of the right foot); the side of the pad breaks ties
    // (and a foot holding a long note keeps only notes it can reach from its hold)
    const jumpSplit = () => {
      let best = null, bestC = Infinity;
      for (let mask = 1; mask < (1 << n) - 1; mask++) {
        const L = g.filter((k, q) => mask >> q & 1), R = g.filter((k, q) => !(mask >> q & 1));
        if (L.length > 2 || R.length > 2) continue;
        if (L.length === 2 && !bracketable(notes[L[0]].col, notes[L[1]].col)) continue;
        if (R.length === 2 && !bracketable(notes[R[0]].col, notes[R[1]].col)) continue;
        const at = ks => ({ x: ks.reduce((a2, k) => a2 + cols[notes[k].col].x, 0) / ks.length,
                            z: ks.reduce((a2, k) => a2 + cols[notes[k].col].z, 0) / ks.length });
        const pl = at(L), pr = at(R);
        let c = 0;
        for (const [f, p2] of [[0, pl], [1, pr]]) if (st.pos[f]) c += Math.hypot(p2.x - st.pos[f].x, p2.z - st.pos[f].z);
        if (pr.x - pl.x > 0.01) c += 3;                       // landing crossed
        c += 0.01 * (Math.max(0, -pl.x) + Math.max(0, pr.x));  // tie-break: own side
        if (busy[0] || busy[1]) c += 0;                       // (holds: handled by the rules above)
        if (c < bestC) { bestC = c; best = { L, R, pl, pr }; }
      }
      return best;
    };
    if (n === 1) feet = [pf];
    else if (n === 2 && bracketable(notes[g[0]].col, notes[g[1]].col) && !(busy[0] && busy[1])) {
      // rule 5: a bracket — one foot (the free one while the other holds) — unless the way the
      // feet stand calls for a jump: each foot only has to step less far than the bracketing
      // foot would travel to the pair (e.g. both feet right next to one panel each)
      const J = !busy[0] && !busy[1] && st.pos[0] && st.pos[1] ? jumpSplit() : null;
      if (J && pf >= 0) {
        const mid = { x: (cols[notes[g[0]].col].x + cols[notes[g[1]].col].x) / 2, z: (cols[notes[g[0]].col].z + cols[notes[g[1]].col].z) / 2 };
        const brTravel = Math.hypot(mid.x - st.pos[pf].x, mid.z - st.pos[pf].z);
        const jMax = Math.max(Math.hypot(J.pl.x - st.pos[0].x, J.pl.z - st.pos[0].z), Math.hypot(J.pr.x - st.pos[1].x, J.pr.z - st.pos[1].z));
        if (jMax < brTravel - 0.3) feet = g.map(k => J.L.includes(k) ? 0 : 1);
      }
      if (!feet) feet = [pf, pf];
    } else if (n <= 4) {
      const J = jumpSplit();
      feet = J ? g.map(k => J.L.includes(k) ? 0 : 1) : g.map(() => -1);
      anchor = false;                     // a jump isn't the start of an alternating run
    } else feet = g.map(() => -1);
    // the user's own edits win
    g.forEach((k, q) => { if (notes[k].manual === 0 || notes[k].manual === 1) feet[q] = notes[k].manual; });
    // bookkeeping for rules 2-4
    for (const f of [0, 1]) {
      const mine = g.filter((k, q) => feet[q] === f);
      if (!mine.length) continue;
      const end = Math.max(...mine.map(k => notes[k].tEnd));
      if (end > t + 0.02 && end > st.holdEnd[f]) {
        st.holdEnd[f] = end;
        st.holdCols[f] = mine.filter(k => notes[k].tEnd > t + 0.02).map(k => notes[k].col);
        if (st.tapFoot === f) st.tapFoot = null;
      }
      // a foot playing while the other holds: it starts again right after the hold
      if (busy[1 - f]) { st.tapFoot = f; st.tapUntil = st.holdEnd[1 - f]; }
      // (a foot still holding stands across its hold and the new panel)
      const on = [...new Set([...mine.map(k => notes[k].col), ...(busy[f] ? st.holdCols[f] : [])])];
      // a foot can't hold one panel and press another out of its reach
      if (on.some(a => on.some(b2 => a !== b2 && !bracketable(a, b2)))) st.fast += 20;
      const np = { x: on.reduce((a, c) => a + cols[c].x, 0) / on.length, z: on.reduce((a, c) => a + cols[c].z, 0) / on.length };
      // how far past a person's speed this foot had to go (from its last press, or the end of
      // its hold if it was holding)
      if (st.pos[f]) {
        const d = Math.hypot(np.x - st.pos[f].x, np.z - st.pos[f].z);
        const free = Math.max(st.footT[f], Math.min(t, st.holdEnd[f] > -Infinity && !(end > t + 0.02) ? st.holdEnd[f] : -Infinity) - 0.12);
        st.fast += Math.max(0, d / Math.max(0.03, t - free) - MAX_SPEED);
      }
      st.pos[f] = np; st.footT[f] = t;
    }
    const used = new Set(feet.filter(f => f >= 0));
    st.last = used.size === 2 ? -1 : used.size === 1 ? [...used][0] : st.last;
    st.lastCols = colsKey; st.lastT = t;
    return { feet, anchor };
  }

  // Rule 1 for the whole passage: "right side → right foot, left side → left foot" should hold
  // for the run, not just its first note — otherwise an ambiguous first note (the middle, or a
  // panel just past it) locks the whole run into the opposite phase, both feet on the wrong
  // sides and the legs crossed in the middle. So at the start of a passage, play the run
  // (up to the next start) both ways and keep the one where the feet stay on their own side.
  const offSide = st => {
    let c = 0;
    if (st.pos[0]) c += Math.max(0, -st.pos[0].x);          // left foot right of the middle
    if (st.pos[1]) c += Math.max(0, st.pos[1].x);           // right foot left of the middle
    // legs tangled: the left foot to the right of the right foot, side by side
    if (st.pos[0] && st.pos[1] && st.pos[1].x - st.pos[0].x > 0.5 && Math.abs(st.pos[1].z - st.pos[0].z) < 0.8) c += 2;
    // a foot that would have to move faster than a person can
    c += st.fast;
    return c;
  };
  const tryRun = (st0, gi, first) => {
    const st = copy(st0);
    let cost = 0;
    step(st, groups[gi], first); cost += offSide(st);
    for (let q = gi + 1; q < groups.length; q++) {
      const probe = copy(st);
      if (step(probe, groups[q], null).anchor) break;
      Object.assign(st, probe); cost += offSide(st);
    }
    return cost;
  };

  let st = start();
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const probe = copy(st);
    let { feet, anchor } = step(probe, g, null);
    if (anchor) {
      const side = feet.find(f => f >= 0);
      const other = 1 - side;
      // the other start wins only if it keeps the feet clearly better on their sides
      if (tryRun(st, gi, other) < tryRun(st, gi, side) - 0.5) {
        const st2 = copy(st); ({ feet } = step(st2, g, other)); st = st2;
      } else st = probe;
    } else st = probe;
    g.forEach((k, q) => { out[k] = feet[q]; });
  }
  return out;
}

// The piu-annotate prediction (n.pred), fixed only where one person couldn't play it, for notes
// pressed together (chords and 즈레 sweeps, which are played like a chord):
//  - one foot given two panels it can't cover (겹발 only works on panels next to each other)
//  - the feet landing crossed in a jump
// Such a group is re-split: each foot one note or a pair it can bracket, least travel, not crossed.
// Single notes keep the prediction (panel side where there is none); the user's edits win.
export function repoFeet(notes, cols) {
  const zr = Math.max(...cols.map(c => Math.abs(c.z)));
  const bracketable = (a, b) => {
    const A = cols[a], B = cols[b], dx = Math.abs(A.x - B.x), dz = Math.abs(A.z - B.z);
    return dx <= 1.01 && dz <= zr * 1.01 && !(dx < 0.01 && dz > zr * 1.5);
  };
  const out = notes.map(n => n.pred === 0 || n.pred === 1 ? n.pred : cols[n.col].x > 0 ? 0 : 1);
  const pos = [null, null];
  const at = ks => ({ x: ks.reduce((a, k) => a + cols[notes[k].col].x, 0) / ks.length,
                      z: ks.reduce((a, k) => a + cols[notes[k].col].z, 0) / ks.length });
  const dist = (p, q) => p && q ? Math.hypot(p.x - q.x, p.z - q.z) : 0;
  for (const g of groupNotes(notes)) {
    const n = g.length;
    const fixed = g.filter(k => notes[k].manual === 0 || notes[k].manual === 1);
    // the prediction's own split is kept whenever one person can play it (each foot one note or
    // a pair it can bracket, not landing crossed): its jumps vs brackets are mostly right
    // (e.g. both feet stepping down onto the two middle panels), so only impossible splits change
    const pL = g.filter(k => out[k] === 0), pR = g.filter(k => out[k] === 1);
    const okFoot = ks => ks.length <= 1 || (ks.length === 2 && bracketable(notes[ks[0]].col, notes[ks[1]].col));
    const predOk = okFoot(pL) && okFoot(pR) && !(pL.length && pR.length && at(pR).x - at(pL).x > 0.01);
    if (n >= 2 && n <= 4 && fixed.length < n && !predOk) {
      // every way to share the notes (each foot: one note, or two it can bracket)
      let best = null, bestC = Infinity;
      for (let mask = 0; mask < 1 << n; mask++) {
        const L = g.filter((k, q) => mask >> q & 1), R = g.filter((k, q) => !(mask >> q & 1));
        if (L.length > 2 || R.length > 2) continue;
        if (L.length === 2 && !bracketable(notes[L[0]].col, notes[L[1]].col)) continue;
        if (R.length === 2 && !bracketable(notes[R[0]].col, notes[R[1]].col)) continue;
        if (fixed.some(k => (L.includes(k) ? 0 : 1) !== notes[k].manual)) continue;
        const pl = L.length ? at(L) : null, pr = R.length ? at(R) : null;
        let c = 0;
        if (pl && pr) {
          c += dist(pl, pos[0]) + dist(pr, pos[1]);
          if (pr.x - pl.x > 0.01) c += 3;                       // landing crossed
        } else {
          // a bracket: the bracketing foot travels; the jump alternative must beat it clearly
          c += dist(pl || pr, pos[pl ? 0 : 1]) + 0.3;
        }
        // tie-break: agree with the prediction
        c += 0.05 * g.filter(k => notes[k].pred === 0 || notes[k].pred === 1).filter(k => (L.includes(k) ? 0 : 1) !== notes[k].pred).length;
        if (c < bestC) { bestC = c; best = L; }
      }
      if (best) g.forEach(k => { out[k] = best.includes(k) ? 0 : 1; });
    }
    g.forEach(k => { if (notes[k].manual === 0 || notes[k].manual === 1) out[k] = notes[k].manual; });
    for (const f of [0, 1]) { const mine = g.filter(k => out[k] === f); if (mine.length) pos[f] = at(mine); }
  }
  return out;
}
