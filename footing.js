// Foot assignment: find the most natural way a person would step the whole chart.
//
// Instead of deciding one note at a time, every note group (single, chord, zure) is a
// step in a path search over the whole chart (dynamic programming with a beam). A state
// is where each foot stands (1 panel, or 2 when bracketing / holding), what it holds,
// and which foot stepped last. Every transition gets an "awkwardness" cost:
//   - double step (same foot on a new panel while the other foot is free)
//   - foot switch (the other foot comes onto the panel a foot stands on)
//   - travel, more when there is little time for it
//   - crossed / twisted stance, and turning the body quickly
//   - jumping in a fast passage, brackets
//   - disagreeing with the piu-annotate prediction (small), or with a learned rule
// Hard limits: a foot holding a long note stays on it; a foot covers at most 2 panels and
// they must be bracketable; n.manual (set in the viewer) is fixed.
// The cheapest path through the whole chart wins, so each step is chosen knowing what
// comes after it (set-ups for crossovers, which foot starts a run, ...).
//
// notes: [{t, tEnd, col, pred?, manual?}] sorted by (t, col); cols: [{x, z}] panel grid.
// Returns foot per note: 0 = left, 1 = right, -1 = hand / unassigned (5+ notes at once).
// Sets n.zure = run id on zure notes and n.learned on notes a learned rule decided.

const SAME_TIME = 0.002;
const FAST_GAP = 0.2;      // seconds; anything faster can't be jumped comfortably
const REST_GAP = 0.6;      // after a pause the player may reset the feet freely
const ZURE_GAP = 0.06;     // max gap inside a zure run
const HARD_FACE = 2.2;     // rad (~126°): legs really crossed. Front/back stances in the doubles
                           // middle (left foot on DL2, right foot on UR1: ~119°) are normal
const EARLY_RELEASE = 0.12; // s a hold may be let go before its end (same as the animation)
const BODY_TURN = 0.55, BODY_MAX = 1.05;   // body direction from the stance (as in the viewer)
const RECOVER = 0.12;      // s a foot needs after letting go of a hold before it steps again
const MAX_SPEED = 15;      // panels per second a foot can travel on average in a quick step (~4 m/s)
const NEAR_GAP = 0.12;     // s: from here a foot can shuffle to the next panel instead of alternating
const ROLL_GAP = 0.07;     // a foot can roll onto the next panel this quickly
const BEAM = 400;          // states kept per note group

export const W = {
  tooFast: 1.5,     // per panel/s above MAX_SPEED
  move: 0.3,        // per grid unit travelled
  speed: 0.05,      // per (grid unit / second available)
  double: 14,       // double step in a fast passage
  doubleNear: 6,    // ...onto the neighbouring panel with >= NEAR_GAP s
  doubleSlow: 2.5,  // double step with a bit of time (< REST_GAP)
  roll: 0.6,        // the same foot rolls onto a neighbouring panel a hair later
  bracketJack: 0.6, // pressing where the foot stands again plus the panel next to it
  rockFree: 3,      // rocking to the other panel of the span in a normal run (no hold, not a roll)
  rock: 0.4,        // pressing the other panel of the span (foot rocks heel ↔ toe)
  doubleJack: 0,    // same foot hitting the same panel(s) again
  tradeCenter: 0.2, // ...the center panel (handed over to keep the facing)
  crossJump: 6,     // both feet landing crossed (they passed each other in the air)
  jackSwitch: 8,    // a jack whose next hit comes from the other foot
  tradeJump: 3,     // ...from a jump to a jump (the feet would swap places in the air)
  trade: 2,       // 겹발 → 겹발: a panel the other foot was on goes to this foot
  narrow: 0.3,      // the other foot steps off one of the two panels it stood across
  bracketJump: 6,   // jumping two notes that one foot could bracket
  switch: 2,        // foot switch onto the panel the other foot stands on
  face: 0.5,        // twisted stance: per (rad over the comfort range)^2
  faceFree: 1.0,    // rad: stance angles up to this are comfortable (left foot forward)
  faceFreeFront: 2.0, // rad: same with the right foot forward
  cross: 1.6,       // per (grid units the left foot is right of the right foot)^2
  hardFrontBracket: 0,   // ...share of it when the front (right) foot brackets just ahead of the left
  hardHold: 4,      // ...multiplied while a foot is holding a long note
  hard: 5,          // crossed-legs stance (beyond HARD_FACE), per stance held ~0.15 s
  flip: 3,          // per rad of body turn beyond 90° within half a second
  turn: 0.35,       // per rad of body turn between steps
  bracket: 0.2,     // one foot on two panels (not needed by a hold)
  jumpSlow: 0.8,    // both feet land at once with up to ~0.4 s around it
  jump: 2.0,        // both feet land at once in a fast passage
  spread: 1.0,      // feet too far apart
  stack: 4,         // feet on top of each other
  ai: 0.25,         // per note that disagrees with the AI prediction
  learned: 6,       // per note that disagrees with a learned rule
  center: 0.2,      // a chord's center note prefers the right foot (tie-break)
  restSide: 1.0,    // after a pause, starting with the foot on the other side of the pad
  front: 0.25,      // per grid unit the left foot stands in front of the right (while bracketing)
  sameColumn: 8,    // one foot on up + down of a column (4-note chords only)
};

// Single notes i.. that form a zure: 3-4 notes on different panels, each a hair after
// the previous, clearly faster than the rhythm around them. Returns the end index or -1.
function zureEnd(notes, i) {
  const at = k => notes[k] && (!notes[k + 1] || notes[k + 1].t - notes[k].t >= SAME_TIME)
    && (k === 0 || notes[k].t - notes[k - 1].t >= SAME_TIME);   // k is a single (not a chord)
  if (!at(i)) return -1;
  let j = i + 1, maxGap = 0;
  const seen = new Set([notes[i].col]);
  while (j < notes.length && j - i < 4 && at(j) && notes[j].t - notes[j - 1].t <= ZURE_GAP
         && !seen.has(notes[j].col)) {
    maxGap = Math.max(maxGap, notes[j].t - notes[j - 1].t);
    seen.add(notes[j].col); j++;
  }
  if (j - i < 3) return -1;
  const before = i > 0 ? notes[i].t - notes[i - 1].t : Infinity;
  const after = j < notes.length ? notes[j].t - notes[j - 1].t : Infinity;
  return before >= 1.8 * maxGap && after >= 1.8 * maxGap ? j : -1;
}

// z rows may be a bit further apart than x columns (arrow panels are longer front to back)
const bracketable = (a, b) => Math.abs(a.x - b.x) <= 1.01 && Math.abs(a.z - b.z) <= 1.21;
// One foot never takes the up and down panel of the same column (UL+DL, UR+DR).
const sameColumn = (a, b) => Math.abs(a.x - b.x) < 0.01;
const mean = ps => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, z: ps.reduce((s, p) => s + p.z, 0) / ps.length });
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));

// ---------- Learned patterns (from the user's edits) ----------
// A single note's context: where the previous 2 note groups were relative to it (and
// which foot took them), the gaps, and where the next group is. Mirrored contexts
// (left/right swapped) share the rule with the foot swapped.
const gapB = g => g < 0.09 ? 'a' : g < 0.16 ? 'b' : g < 0.3 ? 'c' : g < 0.6 ? 'd' : 'e';
function groupsOf(notes) {
  const gs = [];
  for (let i = 0; i < notes.length;) {
    let j = i;
    while (j < notes.length && notes[j].t - notes[i].t < SAME_TIME) j++;
    gs.push({ i, j, t: notes[i].t });
    i = j;
  }
  return gs;
}
// level 2 (precise): the 2 groups before (with their feet and gaps) and the next group.
// level 1 (general): just the group before (with its foot) and where the next one is — so a
// correction carries over to the same move elsewhere even when what came before differs.
export function patternKey(notes, cols, gs, gi, feetOf, mirror, level = 2) {
  const me = cols[notes[gs[gi].i].col], m = mirror ? -1 : 1;
  const part = (g, withFoot) => {
    const items = [];
    for (let k = g.i; k < g.j; k++) {
      const c = cols[notes[k].col];
      const f = feetOf(k);
      items.push(`${Math.round((c.x - me.x) * 2) * m},${Math.round((c.z - me.z) * 2)}` +
        (withFoot ? ':' + (f < 0 ? 'x' : mirror ? 1 - f : f) : ''));
    }
    return items.sort().join(' ');
  };
  const prev = [];
  for (let d = 1; d <= level && gi - d >= 0; d++)
    prev.push(gapB(gs[gi - d + 1].t - gs[gi - d].t) + '[' + part(gs[gi - d], true) + ']');
  const next = gi + 1 < gs.length ? (level === 2 ? gapB(gs[gi + 1].t - gs[gi].t) : '') + '[' + part(gs[gi + 1], false) + ']' : '-';
  return (level === 2 ? '' : 'G:') + prev.join('') + '>' + next;
}
// Turn the user's edits (n.manual on single notes) into learned rules: key -> foot.
export function learnFromEdits(notes, cols) {
  const gs = groupsOf(notes), rules = {};
  gs.forEach((g, gi) => {
    if (g.j - g.i !== 1) return;
    const n = notes[g.i];
    if (n.manual !== 0 && n.manual !== 1) return;
    const feetOf = k => notes[k].foot;
    for (const level of [2, 1]) {
      rules[patternKey(notes, cols, gs, gi, feetOf, false, level)] = n.manual;
      rules[patternKey(notes, cols, gs, gi, feetOf, true, level)] = 1 - n.manual;
    }
  });
  return rules;
}

// ---------- Note groups: chords (same time) and zure runs ----------
function stepGroups(notes) {
  const groups = [];
  let zureId = 0;
  for (let i = 0; i < notes.length;) {
    let j = i;
    while (j < notes.length && notes[j].t - notes[i].t < SAME_TIME) j++;
    const ze = zureEnd(notes, i);
    if (ze > 0) { j = ze; zureId++; for (let k = i; k < j; k++) notes[k].zure = zureId; }
    else for (let k = i; k < j; k++) delete notes[k].zure;
    const idx = [];
    for (let k = i; k < j; k++) idx.push(k);
    groups.push({ i, j, idx, t: notes[i].t, tLast: notes[j - 1].t });
    i = j;
  }
  return groups;
}

// Mark the zure runs (n.zure = run id) without placing the feet: the animation plays a zure by
// putting each foot on all of its panels of the run at its first note. For footings that don't
// come from this planner (the basic rules, the repository's prediction).
export function markZure(notes) { stepGroups(notes); }

// ---------- Path search ----------
function plan(notes, cols, groups, learnedFoot, debug = false) {
  const xs = cols.map(c => c.x);
  const midX = (Math.max(...xs) + Math.min(...xs)) / 2;
  // centre of the pad a panel belongs to (double: two pads side by side)
  const padCenter = x => cols.length === 10 ? (x > midX ? midX + 1.5 : midX - 1.5) : midX;
  // virtual start: standing in the middle of the pad, feet apart
  // p: panels each foot presses now (with hold ends); span: the panels the foot stands over —
  // after pressing a panel right next to the one it was on, the foot rests across both
  // (heel on one, toes on the other) and can press either again without a new step
  let states = [{ p: [[], []], span: [[], []], pos: [{ x: midX + 0.5, z: 0 }, { x: midX - 0.5, z: 0 }],
    last: -1, lastT: [-Infinity, -Infinity], busy: [-Infinity, -Infinity], face: 0, cost: 0, parent: null, feet: null, g: -1 }];
  const keyOf = s => s.p.map(ps => ps.map(h => h.col + '@' + (h.end > -1e9 ? h.end.toFixed(3) : '')).join(',')).join('|')
    + '|' + s.span.map(sp => sp.join(',')).join('|') + '|' + s.last;
  const neighbours = (a, b) => bracketable(cols[a], cols[b]) && !sameColumn(cols[a], cols[b]);
  let prevT = -Infinity;

  for (let gi = 0; gi < groups.length; gi++) {
    const G = groups[gi], n = G.idx.length, t = G.t;
    const gap = t - prevT;
    const nextT = gi + 1 < groups.length ? groups[gi + 1].t : Infinity;
    const fast = gap < FAST_GAP || nextT - G.tLast < FAST_GAP;
    const rest = gap >= REST_GAP;
    // a roll is a note squeezed in right after another, faster than the rhythm around it
    // (a fast trill stays alternating feet)
    const prevGap = gi >= 2 ? groups[gi - 1].t - groups[gi - 2].tLast : Infinity;
    const rollable = gap < ROLL_GAP && gap <= 0.6 * prevGap;
    // an awkward stance costs more the longer it has to be held (until the next note)
    const stay = Number.isFinite(nextT) ? Math.min(3, Math.max(0.6, (nextT - G.tLast) / 0.15)) : 1;
    const gn = G.idx.map(k => notes[k]);
    const next = new Map();

    if (n <= 4) {
      for (const s of states) {
        // held panels: the other foot can't take them (a hold ending on this beat still counts)
        const active = [0, 1].map(f => s.p[f].filter(h => h.end >= t - 1e-4));
        // ...but the holding foot itself may leave a hold that ends right now (slides off it)
        const keepHeld = [0, 1].map(f => s.p[f].filter(h => h.end > t + 0.02));
        for (let mask = 0; mask < (1 << n); mask++) {
          const feet = gn.map((_, k) => (mask >> k) & 1);
          if (gn.some((nt, k) => (nt.manual === 0 || nt.manual === 1) && nt.manual !== feet[k])) continue;
          const mine = [0, 1].map(f => gn.filter((_, k) => feet[k] === f));
          let ok = true, sameCol = 0;
          const np = [null, null];
          for (const f of [0, 1]) {
            if (!mine[f].length) continue;
            // a held panel of the other foot can't be taken
            if (mine[f].some(nt => active[1 - f].some(h => h.col === nt.col))) { ok = false; break; }
            const set = new Map();
            for (const h of keepHeld[f]) set.set(h.col, h.end);
            for (const nt of mine[f]) {
              const prev = set.has(nt.col) ? set.get(nt.col) : -Infinity;
              set.set(nt.col, nt.tEnd > nt.t + 1e-4 ? Math.max(nt.tEnd, prev) : prev);
            }
            if (set.size > 2) { ok = false; break; }
            if (set.size === 2) {
              const [a, b] = [...set.keys()].map(c => cols[c]);
              // up + down of one column: only a 4-note chord with no other split
              if (sameColumn(a, b)) { if (n === 4) sameCol++; else { ok = false; break; } }
              else if (!bracketable(a, b)) { ok = false; break; }
            }
            np[f] = [...set].map(([col, end]) => ({ col, end }));
          }
          if (!ok) continue;
          let cost = s.cost;
          // every term goes through add(), so a debug run can show what each step cost and why
          const parts = debug ? {} : null;
          const add = (k, v) => { cost += v; if (parts && v) parts[k] = (parts[k] || 0) + v; };
          if (sameCol) add('sameColumn', W.sameColumn * sameCol);
          const stepped = [!!np[0], !!np[1]];
          // a foot that doesn't step keeps standing, but lifts off a panel the other foot takes
          for (const f of [0, 1]) {
            if (np[f]) continue;
            const taken = np[1 - f] ? np[1 - f].map(h => h.col) : [];
            const kept = s.p[f].filter(h => !taken.includes(h.col))
              .map(h => h.end >= t - 1e-4 ? h : { col: h.col, end: -Infinity });
            // giving a panel to the other foot: a real foot switch only if this foot is left with
            // nothing under it; if it still stands on another panel it just narrows its stance
            // (still a handover in a hurry: the other foot lands where this one is lifting off)
            if (kept.length < s.p[f].length && !rest)
              add('switch' + 'LR'[f], kept.length ? Math.max(W.narrow, W.switch * Math.min(1, Math.max(0, (0.4 - gap) / (0.4 - FAST_GAP)))) : W.switch);
            // the same when this foot is holding a long note up to now while resting across the panel
            // next to it, and the other foot lands there: that panel is where this foot slides off
            // its hold (롱잡이); it has to pull back onto the hold to make room instead
            // (a foot that already slid off a finished hold and stepped on is free: no cost)
            else if (!rest && s.p[f].some(h => h.end > -1e9 && h.end >= t - 0.02)
                     && taken.some(c => s.span[f].includes(c) && !s.p[f].some(h => h.col === c)))
              add('narrow' + 'LR'[f], Math.max(W.narrow, W.switch * Math.min(1, Math.max(0, (0.4 - gap) / (0.4 - FAST_GAP)))));
            np[f] = kept;
          }
          // a jack (the same panel again right away) stays with the foot that was hitting it
          // (single notes only: in 겹발 → 겹발 the centre is handed over to keep the facing)
          if (s.g >= 0 && gap < 0.3 && n === 1 && groups[s.g].idx.length === 1) {
            const PG = groups[s.g];
            gn.forEach((nt, k) => {
              const pk = PG.idx.findIndex(ix => notes[ix].col === nt.col && notes[ix].tEnd <= notes[ix].t + 1e-4);
              if (pk >= 0 && s.feet[pk] >= 0 && s.feet[pk] !== feet[k]) add('jackSwitch', W.jackSwitch);
            });
          }
          // both feet moving (겹발 → 겹발): a panel the other foot was just on is taken over —
          // the feet trade places instead of each staying where it is
          if (stepped[0] && stepped[1] && !rest)
            for (const f of [0, 1]) for (const h of np[f]) if (s.p[1 - f].some(o => o.col === h.col))
              // the center is handed between the feet to keep the body facing the same way (겹발 rule);
              // corner panels stay with the foot that was on them
              // (only hard when quick: with time, one foot moves off before the other comes in —
              // but not from a jump: both feet left the pad together, so they'd swap in the air;
              // in a run of jumps the foot whose panels come again just keeps bouncing there)
              add('trade', (Math.abs(cols[h.col].x - padCenter(cols[h.col].x)) < 0.01 ? W.tradeCenter
                : s.last === -1 ? W.tradeJump : W.trade * Math.min(1, Math.max(0, (0.42 - gap) / 0.17))));
          // the foot keeps touching a panel it rests across (rock heel ↔ toe, or pivot on it to the
          // panel next to it): it never lifts, so this is no new step
          // A pivot keeps one panel under the foot and swings the other end to a panel next to it —
          // only as far as a foot turns while planted (~60°): swinging round to the other side of the
          // kept panel is a new step, not a pivot.
          // what the foot is touching before this step: the panels it rests across and presses
          const base = [0, 1].map(f => [...new Set([...s.span[f], ...s.p[f].map(h => h.col)])]);
          const pivotOk = (f, h) => base[f].some(k => {
            if (k === h.col || !neighbours(k, h.col)) return false;
            const o = base[f].find(c => c !== k);
            if (o === undefined) return true;                     // standing on one panel: any neighbour
            const a1 = Math.atan2(cols[o].z - cols[k].z, cols[o].x - cols[k].x), a2 = Math.atan2(cols[h.col].z - cols[k].z, cols[h.col].x - cols[k].x);
            return Math.abs(wrapA(a2 - a1)) <= 1.05;
          });
          const rock = [0, 1].map(f => stepped[f] && base[f].length > 0 && np[f].some(h => base[f].includes(h.col))
            && np[f].every(h => base[f].includes(h.col) || pivotOk(f, h)));
          // what each foot stands over after this step. A foot that slides off its hold the moment
          // it ends onto the panel next to it never leaves the pad: it now rests across both
          // (롱잡이), and pressing either of them again is a rock of the foot, not a new step.
          // Any other step puts the foot on just the panels it presses.
          const slid = [0, 1].map(f => stepped[f] && active[f].some(h => h.end <= t + 0.02 &&
            np[f].length === 1 && np[f][0].col !== h.col && neighbours(np[f][0].col, h.col)));
          const span = [0, 1].map(f => {
            if (!stepped[f]) return s.span[f].filter(c => !np[1 - f].some(h => h.col === c));
            const now = np[f].map(h => h.col);
            if (slid[f]) return [...new Set([...now, ...active[f].filter(h => h.end <= t + 0.02).map(h => h.col)])].slice(0, 2).sort((a, b) => a - b);
            // rocking back inside the span keeps it
            if (s.span[f].length === 2 && now.every(c => s.span[f].includes(c))) return s.span[f];
            // a foot pinned on its own long note that rocks onto the panel next to it (or back onto
            // the hold): it still rests across both
            const pinned = [...s.p[f], ...np[f]].some(h => h.end > t + 0.02);
            if (rock[f] && pinned && now.length === 1) {
              const from = base[f].find(c => c !== now[0] && neighbours(c, now[0]));
              if (from !== undefined) return [now[0], from].sort((a, b) => a - b);
            }
            return now.slice().sort((a, b) => a - b);
          });
          // the foot's position: the middle of its span (it stays put while rocking)
          const pos = [0, 1].map(f => !stepped[f] ? s.pos[f] : mean(span[f].map(c => cols[c])));
          const lastT = s.lastT.slice(), busy = s.busy.slice();
          for (const f of [0, 1]) {
            if (!stepped[f]) continue;
            const d = Math.hypot(pos[f].x - s.pos[f].x, pos[f].z - s.pos[f].z);
            // time it has had to get here: since its last press, or — if it just let go of a hold
            // to come here — only since the hold ended
            // (the end of a hold isn't judged strictly: it may be let go up to EARLY_RELEASE before)
            const freeFrom = keepHeld[f].length ? s.lastT[f] : Math.max(s.lastT[f], Math.min(s.busy[f], t) - EARLY_RELEASE);
            const avail = Math.max(0.05, t - freeFrom);
            add('move' + 'LR'[f], rest ? 0.3 * W.move * d : W.move * d);
            // speed: to a panel right next to where it stands, the foot only shifts heel/toe across
            // the edge (about a foot length less than centre to centre)
            // (only for a step coming a hair after the last one, which can only be such a roll)
            // (both feet doing it at once: a split chord a hair after the last one)
            const rollTo = g => s.p[g].length > 0 && np[g] && np[g].every(h => s.p[g].some(o => o.col === h.col || neighbours(o.col, h.col)));
            const nextTo = gap < 0.1 && stepped[0] && stepped[1] && rollTo(0) && rollTo(1);
            const dEff = nextTo ? Math.max(0.2, d - 0.9) : d;
            if (!rest) {
              add('speed' + 'LR'[f], W.speed * dEff / avail);
              // faster than a foot can travel (~2.2 m/s = 8 panels/s): not humanly possible
              const over = dEff / avail - MAX_SPEED;
              if (over > 0) add('tooFast' + 'LR'[f], W.tooFast * over);
            }
            // double step: same foot again on a different panel while the other foot was free
            // a foot leaving its own hold the moment it ends (롱잡이) isn't a double step either
            // sliding off its own hold the moment it ends onto the panel next to it (롱잡이)
            const offHold = active[f].some(h => h.end <= t + 0.02 && np[f].every(o => o.col === h.col || neighbours(o.col, h.col)));
            // rocking the foot (heel/toe) inside its span: no new step, but each press still takes
            // effort, so a fast trill is still better split between the feet
            if (rock[f] && !np[f].every(h => s.p[f].some(o => o.col === h.col))) {
              // re-pressing where it stands and adding the panel next to it (a bracket jack): the foot
              // never lifts. Pressing only the other panel it rests across (rocking heel ↔ toe) is
              // natural around a hold or in a roll too fast to alternate; in a normal run the feet
              // alternate instead.
              const keeps = np[f].some(h => s.p[f].some(o => o.col === h.col));
              const holdAround = active[f].length > 0 || mine[f].some(nt => nt.tEnd > nt.t + 1e-4) || s.p[f].some(h => h.end > -1e9);
              const slideOff = active[f].some(h => h.end <= t + 0.02) && np[f].every(o => active[f].some(h => h.col === o.col || neighbours(o.col, h.col)));
              add('rock' + 'LR'[f], slideOff ? 0 : keeps ? W.bracketJack : holdAround || gap < ROLL_GAP ? W.rock : W.rockFree);
            }
            // (the other foot isn't free either while holding, or right after letting go of a hold:
            // it needs a moment before it can step again)
            const otherBusy = active[1 - f].length > 0 || s.busy[1 - f] > t - RECOVER;
            // holding one panel and pressing the next one with the same foot again while the other
            // foot is free: the feet stop alternating (the free foot would normally take it)
            if (rock[f] && !stepped[1 - f] && s.last === f && !otherBusy && !rest
                && np[f].some(h => active[f].some(o => o.col === h.col)) && !np[f].every(h => s.p[f].some(o => o.col === h.col)))
              add('holdTapAlone' + 'LR'[f], W.doubleNear * 0.5);
            if (!stepped[1 - f] && s.last === f && !otherBusy && !rest && !offHold && !rock[f]) {
              // hitting (part of) where it already stands again is a jack, not a double step
              if (np[f].every(h => s.p[f].some(o => o.col === h.col))) add('doubleJack' + 'LR'[f], W.doubleJack);
              // a hair later on the panel next to it: the foot rolls over (heel → toe), not a new step
              else if (rollable && s.p[f].length === 1 && np[f].length === 1
                       && bracketable(cols[s.p[f][0].col], cols[np[f][0].col]) && !sameColumn(cols[s.p[f][0].col], cols[np[f][0].col])) add('roll' + 'LR'[f], W.roll);
              // with a little time (not a fast run), shuffling onto the panel right next to it
              // beats crossing the legs (common around holds)
              else if (gap >= NEAR_GAP && s.p[f].length && np[f].every(h => s.p[f].some(o =>
                         bracketable(cols[o.col], cols[h.col]) && !sameColumn(cols[o.col], cols[h.col])))) add('doubleNear' + 'LR'[f], Math.min(W.doubleNear, gap < 0.3 ? W.double : W.doubleSlow));
              else add('double' + 'LR'[f], gap < 0.3 ? W.double : W.doubleSlow);
            }
            if (mine[f].length === 2) add('bracket' + 'LR'[f], W.bracket);   // a bracket no hold forces
            lastT[f] = Math.max(...mine[f].map(nt => nt.t));
            // a foot holding a long note is pinned until the hold ends
            busy[f] = Math.max(-Infinity, ...np[f].map(h => h.end));
          }
          // jumping costs more the less time there is around it; a bracket keeps the flow
          // (in a fast passage it grows as the gap shrinks: both feet have to land and the next
          // step follows right away — at 0.2 s it costs W.jump, at 0.1 s twice that)
          // (both feet rolling a hair later onto the panel next to where each stands — a split
          // chord played heel → toe right after the last one — is not a jump either)
          const rollsOn = f => rollable && s.p[f].length > 0 && np[f].every(h => s.p[f].some(o => o.col === h.col || neighbours(o.col, h.col)));
          if (stepped[0] && stepped[1] && !(rollsOn(0) && rollsOn(1))) {
            const g2 = Math.max(0.05, Math.min(gap, nextT - G.tLast));
            add('jump', g2 < FAST_GAP ? W.jump * FAST_GAP / g2 : W.jumpSlow * Math.min(1, 0.4 / g2));
          }
          // jumping into a crossed stance: both feet are in the air and the legs pass each other
          // (both feet leave the pad: a tap lifts the foot even on the same panel; only a foot that
          // stays on the pad — rocking across panels it rests on, or holding — doesn't fly)
          const moved = f => stepped[f] && (!rock[f] || np[f].every(h => s.p[f].some(o => o.col === h.col)));
          if (moved(0) && moved(1) && pos[1].x - pos[0].x > 0.3 && !rest) add('crossJump', W.crossJump);
          // two notes one foot can bracket, taken by both feet leaving the pad: a jump where a
          // bracket keeps the flow — players bracket these unless the bracket would be awkward
          // But when each foot only has to step to the panel next to it (e.g. both feet on the pad
          // centres and the two middle panels come), the jump is the intended, balanced move:
          // no cost if neither foot travels further than one foot would to bracket the pair.
          if (n === 2 && moved(0) && moved(1) && feet[0] !== feet[1] && bracketable(cols[gn[0].col], cols[gn[1].col])
              && !sameColumn(cols[gn[0].col], cols[gn[1].col]) && !rest) {
            const mid = mean(gn.map(nt => cols[nt.col]));
            const bracketTravel = Math.min(...[0, 1].map(f => Math.hypot(mid.x - s.pos[f].x, mid.z - s.pos[f].z)));
            const jumpMax = Math.max(...[0, 1].map(f => Math.hypot(pos[f].x - s.pos[f].x, pos[f].z - s.pos[f].z)));
            if (jumpMax > bracketTravel) add('bracketJump', W.bracketJump);
          }
          // stance: angle of the left→right foot line; 0 = right foot to the right
          const v = { x: pos[1].x - pos[0].x, z: pos[1].z - pos[0].z };
          const len = Math.hypot(v.x, v.z);
          let face = s.face;
          if (len < 0.3) add('stack', W.stack);
          else {
            face = Math.atan2(v.z, -v.x);
            // turned with the right foot forward (face > 0) is comfortable further round
            const over = Math.max(0, face > 0 ? face - W.faceFreeFront : -face - W.faceFree);
            add('face', W.face * over * over * stay);
            // body turned more than ~100°: legs crossed. Only worth it when the alternative is
            // a double step in a fast run (spins); never just to save a jump or a short move
            // (a bracket with the right foot just in front is milder: the left foot bracketing at
            // the back is fine (bracket drills); the front foot bracketing costs part of it)
            const okBracket = (np[0].length > 1 || np[1].length > 1) && face > 0 && face < W.faceFreeFront;
            const bracketScale = !okBracket ? 1 : np[0].length > 1 ? 0 : W.hardFrontBracket;
            // a foot pinned on a hold can't adjust: crossing over it is much worse (롱잡이)
            const pinned = np.some(ps => ps.some(h => h.end > t + 0.02));
            // Legs only tangle when the feet are crossed side by side (knees at the same depth).
            // With one foot well in front, it is a normal crossover: the front leg passes in front
            // of the other (e.g. right foot on 1P centre while the left rests on the middle bottom)
            // (fully side by side within 0.4 grid units of depth; a whole row apart — 0.9 — is in front)
            const sideBySide = Math.min(1, Math.max(0, (0.8 - Math.abs(v.z)) / 0.4));
            if (Math.abs(face) > HARD_FACE && len > 0.5) add('hard', W.hard * stay * (pinned ? W.hardHold : 1) * bracketScale * sideBySide);
            if (!rest && s.g >= 0) {
              // the body turns only ~half the stance angle and at most 60° (as the hips do in the
              // animation): un-crossing a crossover turns the body back, it doesn't flip it round
              const bodyOf = a => Math.max(-BODY_MAX, Math.min(BODY_MAX, a * BODY_TURN));
              const dBody = Math.abs(bodyOf(face) - bodyOf(s.face)), dTurn = dBody / BODY_TURN;
              add('turn', W.turn * dTurn);
              // flipping the body round (> 90°) in a moment isn't humanly possible
              // (the body itself turning more than ~90°: from turned one way to turned the other)
              if (dBody > 1.5) add('flip', W.flip * (dBody - 1.5) / BODY_TURN * Math.min(1, 0.5 / Math.max(gap, 0.05)));
            }
          }
          // with a foot bracketing, players stand with the right foot forward rather than the left
          // with a foot bracketing, players stand with the right foot forward rather than the left
          if ((np[0].length > 1 || np[1].length > 1) && pos[0].z > pos[1].z) add('front', W.front * (pos[0].z - pos[1].z));
          // left foot to the right of the right foot: legs crossed, whatever the facing
          // (half a panel: brackets). Feet far apart front to back pass each other without the legs
          // meeting, so the crossing counts less the larger the front/back gap (none at 2 rows)
          const cross = Math.max(0, pos[1].x - pos[0].x - 0.5) * Math.max(0, 1 - Math.abs(v.z) / 2);
          add('cross', W.cross * cross * cross * stay);
          if (len > 3.2) add('spread', W.spread * (len - 3.2) ** 2);
          gn.forEach((nt, k) => {
            // the AI is a tie-break; on chords it counts once per group, not once per note
            if ((nt.pred === 0 || nt.pred === 1) && nt.pred !== feet[k]) add('ai', W.ai);
            const lf = learnedFoot && learnedFoot[G.idx[k]];
            if ((lf === 0 || lf === 1) && lf !== feet[k]) add('learned', W.learned);
            if (rest) {
              const lx = cols[nt.col].x - padCenter(cols[nt.col].x);
              if (feet[k] === 0 ? lx < -0.01 : lx > 0.01) add('restSide', W.restSide);
            }
            if (n >= 2 && feet[k] === 0 && Math.abs(cols[nt.col].x - padCenter(cols[nt.col].x)) < 0.01 && Math.abs(cols[nt.col].z) < 0.01) add('center', W.center);
          });
          const last = stepped[0] && stepped[1] ? -1 : stepped[0] ? 0 : 1;
          const ns = { p: np, span, pos, last, lastT, busy, face, cost, parent: s, feet, g: gi, parts };
          const key = keyOf(ns);
          const old = next.get(key);
          if (!old || old.cost > cost) next.set(key, ns);
        }
      }
    }
    if (!next.size) {
      // 5+ notes or no legal way: hands. Feet stay where they are.
      for (const s of states) {
        const ns = { ...s, parent: s, feet: gn.map(() => -1), g: gi };
        next.set(keyOf(ns), ns);
      }
    }
    states = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, BEAM);
    prevT = G.tLast;
  }

  const out = new Array(notes.length).fill(-1);
  let s = states[0];
  out.cost = s ? s.cost : 0;
  if (debug) out.steps = [];
  while (s && s.g >= 0) {
    const G = groups[s.g];
    s.feet.forEach((f, k) => { out[G.idx[k]] = f; });
    if (debug) out.steps.unshift({ t: G.t, idx: G.idx, feet: s.feet, parts: s.parts || {}, total: s.cost });
    s = s.parent;
  }
  return out;
}

// Debug: the chosen path with every cost term per note group ({t, idx, feet, parts, total}).
export function explainFeet(notes, cols) {
  return plan(notes, cols, stepGroups(notes), null, true);
}

export function assignFeet(notes, cols, learned = null) {
  const groups = stepGroups(notes);
  let out = plan(notes, cols, groups, null);
  if (learned && Object.keys(learned).length) {
    // learned rules look at the feet of the notes before: take them from the first pass
    const gs = groupsOf(notes);
    const learnedFoot = new Array(notes.length);
    gs.forEach((g, gi) => {
      if (g.j - g.i !== 1) return;
      const fo = k => out[k];
      const r2 = learned[patternKey(notes, cols, gs, gi, fo, false, 2)];
      const r = r2 === 0 || r2 === 1 ? r2 : learned[patternKey(notes, cols, gs, gi, fo, false, 1)];
      if (r === 0 || r === 1) learnedFoot[g.i] = r;
    });
    if (learnedFoot.some(f => f === 0 || f === 1)) {
      out = plan(notes, cols, groups, learnedFoot);
      notes.forEach((nt, k) => { if (learnedFoot[k] === out[k] && nt.manual !== 0 && nt.manual !== 1) nt.learned = true; });
    }
  }
  return out;
}
