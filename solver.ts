// Nonogram solver — Divide and Concur (difference map) engine.
//
// The state is a REAL-VALUED grid x. Two constraint sets: A = every row is
// a valid placement of its clue, B = every column is. Each has an exact
// projection — the nearest valid placement of a line to a real target, by
// a min-cost DP over the clue automaton (filling cell i costs (1 - x_i)^2,
// empty x_i^2; dropping the constant, the DP minimises sum p_i(1 - 2x_i)).
//
// One sweep (Elser): b = P_B(x); y = (1 + gamma)b - gamma*x (a reflection
// when gamma = 1); a = P_A(y); x += beta(a - b). When a == b, that grid
// is an exact solution. Plain alternating projections on binary grids
// cycle (measured in the lab); the continuous iterate plus the
// reflection is what escapes. Determinism: sweep-count budgets, a
// fixed-seed LCG for kicks, fixed DP tie-breaking. No clock is read.

export const EMPTY = 0;
export const FILLED = 1;

// --- clue automaton (same construction as the v1/lab code) ---------------

function lineAutomaton(blocks) {
  const m = blocks.length;
  const off = new Array(m + 1);
  off[0] = 0;
  for (let k = 0; k < m; k++) off[k + 1] = off[k] + blocks[k] + 1;
  const S = off[m] + 1;
  const onEmpty = new Int32Array(S).fill(-1);
  const onFilled = new Int32Array(S).fill(-1);
  for (let k = 0; k <= m; k++) {
    for (let t = 0; t <= (k < m ? blocks[k] : 0); t++) {
      const s = off[k] + t;
      if (t === 0) onEmpty[s] = s;
      else if (t === blocks[k]) onEmpty[s] = off[k + 1];
      if (k < m && t < blocks[k]) onFilled[s] = s + 1;
    }
  }
  const accept = new Uint8Array(S);
  accept[off[m]] = 1;
  if (m > 0) accept[off[m - 1] + blocks[m - 1]] = 1;
  return { S, onEmpty, onFilled, accept, start: 0 };
}

const _automatonCache = new WeakMap();
function automatonFor(blocks) {
  let a = _automatonCache.get(blocks);
  if (!a) { a = lineAutomaton(blocks); _automatonCache.set(blocks, a); }
  return a;
}

// --- exact line projection ------------------------------------------------
// Scratch tables, grown to the largest line seen. (A generation-stamped
// active-frontier variant measured SLOWER: the frontier is nearly the
// whole state set on these clues, and the dense Infinity-skip is free.)
let _F = new Float64Array(0);
let _P = new Int32Array(0);
let _V = new Uint8Array(0);

// Project the real-valued line x[base + i*stride], i in [0, n), onto the
// clue's valid placements (nearest in L2). Writes the 0/1 result into
// out[base + i*stride]. Always succeeds: a clue drawn from a real grid has
// at least one placement.
export function projectLine(blocks, x, base, stride, n, out) {
  const { S, onEmpty, onFilled, accept, start } = automatonFor(blocks);
  const need = (n + 1) * S;
  if (_F.length < need) { _F = new Float64Array(need); _P = new Int32Array(need); _V = new Uint8Array(need); }
  const F = _F, P = _P, V = _V;
  F.fill(Infinity, 0, need);
  F[start] = 0;
  for (let i = 0; i < n; i++) {
    const fi = i * S, fi1 = (i + 1) * S;
    const cf = 1 - 2 * x[base + i * stride]; // cost of filling cell i (empty costs 0)
    for (let s = 0; s < S; s++) {
      const b = F[fi + s];
      if (b === Infinity) continue;
      const te = onEmpty[s];
      if (te >= 0 && b < F[fi1 + te]) { F[fi1 + te] = b; P[fi1 + te] = s; V[fi1 + te] = 0; }
      const tf = onFilled[s];
      if (tf >= 0) { const c = b + cf; if (c < F[fi1 + tf]) { F[fi1 + tf] = c; P[fi1 + tf] = s; V[fi1 + tf] = 1; } }
    }
  }
  let bestS = -1, bestC = Infinity;
  for (let s = 0; s < S; s++) if (accept[s] && F[n * S + s] < bestC) { bestC = F[n * S + s]; bestS = s; }
  let s = bestS;
  for (let i = n - 1; i >= 0; i--) {
    out[base + i * stride] = V[(i + 1) * S + s];
    s = P[(i + 1) * S + s];
  }
}

// --- padded run penalty of a binary line (0 iff the runs match) ----------
function paddedPenalty(cells, blocks, n) {
  let runs = 0, cur = 0, pen = 0;
  const m = blocks.length;
  for (let i = 0; i <= n; i++) {
    if (i < n && cells[i] === 1) { cur++; continue; }
    if (cur > 0) {
      pen += Math.abs(cur - (runs < m ? blocks[runs] : 0));
      runs++; cur = 0;
    }
  }
  for (let j = runs; j < m; j++) pen += blocks[j];
  return pen + 2 * Math.abs(runs - m);
}

// Total penalty of a binary grid over both orientations (0 iff solution).
export function totalPenalty(g, w, h, rowClues, colClues, line) {
  let total = 0;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) line[c] = g[r * w + c];
    total += paddedPenalty(line, rowClues[r], w);
  }
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) line[r] = g[r * w + c];
    total += paddedPenalty(line, colClues[c], h);
  }
  return total;
}

// Fixed-seed LCG: the only source of variation, fully deterministic.
function makeRng(seed) {
  let s = seed | 0;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) | 0;
    return (s >>> 0) / 4294967296;
  };
}

// Per-cell fill marginals of one line (uniform over its placements), by
// forward-backward counting with per-position normalisation — a chain,
// so the normalised messages still give exact marginals.
let _CF = new Float64Array(0);
let _CB = new Float64Array(0);
function lineMarginals(blocks, n, out, base, stride) {
  const { S, onEmpty, onFilled, accept, start } = automatonFor(blocks);
  const need = (n + 1) * S;
  if (_CF.length < need) { _CF = new Float64Array(need); _CB = new Float64Array(need); }
  const F = _CF, B = _CB;
  F.fill(0, 0, need); B.fill(0, 0, need);
  F[start] = 1;
  for (let i = 0; i < n; i++) {
    const fi = i * S, fi1 = (i + 1) * S;
    let sum = 0;
    for (let s = 0; s < S; s++) {
      const c = F[fi + s];
      if (c === 0) continue;
      const te = onEmpty[s]; if (te >= 0) F[fi1 + te] += c;
      const tf = onFilled[s]; if (tf >= 0) F[fi1 + tf] += c;
    }
    for (let s = 0; s < S; s++) sum += F[fi1 + s];
    if (sum > 0) for (let s = 0; s < S; s++) F[fi1 + s] /= sum;
  }
  for (let s = 0; s < S; s++) if (accept[s]) B[n * S + s] = F[n * S + s] > 0 ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) {
    const bi = i * S, bi1 = (i + 1) * S;
    let sum = 0;
    for (let s = 0; s < S; s++) {
      let v = 0;
      const te = onEmpty[s]; if (te >= 0) v += B[bi1 + te];
      const tf = onFilled[s]; if (tf >= 0) v += B[bi1 + tf];
      B[bi + s] = v; sum += F[bi + s] * v;
    }
    // marginal of cell i being filled: sum over s of F[i][s] * B[i+1][onFilled[s]] / Z
    let fill = 0;
    for (let s = 0; s < S; s++) {
      const tf = onFilled[s];
      if (tf >= 0) fill += F[bi + s] * B[bi1 + tf];
    }
    out[base + i * stride] = sum > 0 ? fill / sum : 0.5;
    if (sum > 0) for (let s = 0; s < S; s++) B[bi + s] /= sum;
  }
}

// Average of the row and column marginals of every cell: the iterate's
// starting point (cells the clues nearly force start near 0 or 1).
export function marginalInit(w, h, rowClues, colClues) {
  const x = new Float64Array(w * h);
  const tmp = new Float64Array(w * h);
  for (let r = 0; r < h; r++) lineMarginals(rowClues[r], w, x, r * w, 1);
  for (let c = 0; c < w; c++) lineMarginals(colClues[c], h, tmp, c, w);
  for (let i = 0; i < w * h; i++) x[i] = (x[i] + tmp[i]) / 2;
  return x;
}

// --- the Divide and Concur solver -----------------------------------------
// One attempt: start from the marginal init (optionally perturbed), run
// difference-map sweeps, and whenever the best projection has not
// improved for `patience` sweeps, fire a chaotic kick — decaying noise
// on the undecided cells. A difference map's solution estimate is a
// PROJECTION, not the rounded iterate, so both projections are scored
// exactly every sweep; either at penalty 0 is a full solution.
// Returns { grid, solved, sweeps, pen, x }: grid is the best seen.
export function dncAttempt(w, h, rowClues, colClues, sweepBudget, opts = {}) {
  const beta = opts.beta ?? 0.2;
  const gamma = opts.gamma ?? 0.5;
  const patience = opts.patience ?? 50;
  const N = w * h;
  const x = new Float64Array(N);
  const b = new Float64Array(N);   // column projection of x
  const y = new Float64Array(N);   // reflected iterate
  const a = new Float64Array(N);   // row projection of y
  const line = new Int8Array(Math.max(w, h));
  // opts.init resumes a previous attempt's iterate (continuation rounds
  // in main.ts); without it the attempt starts from the marginal init.
  const init = opts.init ?? marginalInit(w, h, rowClues, colClues);
  const rng = makeRng((opts.seed ?? 1) | 0);
  for (let i = 0; i < N; i++) x[i] = init[i];
  if (opts.initNoise) {
    const amp = opts.initNoise;
    for (let i = 0; i < N; i++) {
      const v = x[i];
      if (v > 0.05 && v < 0.95) x[i] = v + (rng() * 2 - 1) * amp;
    }
  }
  const projectRows = (src, dst) => { for (let r = 0; r < h; r++) projectLine(rowClues[r], src, r * w, 1, w, dst); };
  const projectCols = (src, dst) => { for (let c = 0; c < w; c++) projectLine(colClues[c], src, c, w, h, dst); };
  let bestGrid = null, bestPen = Infinity;
  let sinceImprove = 0, kickAmp = opts.kickAmp ?? 0.6;
  let sweeps = 0;
  while (sweeps < sweepBudget) {
    projectCols(x, b);
    for (let i = 0; i < N; i++) y[i] = (1 + gamma) * b[i] - gamma * x[i];
    projectRows(y, a);
    let move = 0;
    for (let i = 0; i < N; i++) { const d = beta * (a[i] - b[i]); x[i] += d; move += d * d; }
    sweeps++;
    if (move === 0) {
      // a == b: a grid valid in both orientations — an exact solution.
      const g = new Int8Array(N);
      for (let i = 0; i < N; i++) g[i] = a[i];
      return { grid: g, solved: true, sweeps, pen: 0, x };
    }
    let pen = totalPenalty(b, w, h, rowClues, colClues, line);
    if (pen === 0) { const g = new Int8Array(N); for (let i = 0; i < N; i++) g[i] = b[i]; return { grid: g, solved: true, sweeps, pen: 0, x }; }
    if (pen < bestPen) { bestPen = pen; bestGrid = Int8Array.from(b); sinceImprove = 0; } else sinceImprove++;
    pen = totalPenalty(a, w, h, rowClues, colClues, line);
    if (pen === 0) { const g = new Int8Array(N); for (let i = 0; i < N; i++) g[i] = a[i]; return { grid: g, solved: true, sweeps, pen: 0, x }; }
    if (pen < bestPen) { bestPen = pen; bestGrid = Int8Array.from(a); sinceImprove = 0; }
    if (sinceImprove >= patience) {
      // Chaotic kick: shake the undecided cells, keep the decided ones.
      for (let i = 0; i < N; i++) {
        const v = x[i];
        if (v > -0.2 && v < 1.2) x[i] = v + (rng() * 2 - 1) * kickAmp;
      }
      kickAmp = Math.max(0.15, kickAmp * 0.85);
      sinceImprove = 0;
    }
  }
  if (bestGrid === null) {
    bestGrid = new Int8Array(N);
    for (let i = 0; i < N; i++) bestGrid[i] = init[i] >= 0.5 ? 1 : 0;
    bestPen = totalPenalty(bestGrid, w, h, rowClues, colClues, line);
  }
  // x is the final iterate, returned so a later attempt can continue
  // this run instead of paying the approach phase again.
  return { grid: bestGrid, solved: bestPen === 0, sweeps, pen: bestPen, x };
}

// Run a portfolio of attempts (each { sweeps, ...opts }) against a shared
// cell-sweep budget until one solves; returns the best result. Diversity
// — a deterministic no-kick run first, then kicked runs with different
// seeds and perturbed inits — is what makes the solver reliable: single
// configurations are a lottery on the hard bands (measured).
export function solvePuzzle(w, h, rowClues, colClues, attempts, budget) {
  const cells = w * h;
  let best = null, totalSweeps = 0;
  for (const att of attempts) {
    const { sweeps, ...opts } = att;
    const cap = budget ? Math.min(sweeps, Math.floor(budget.cells / cells)) : sweeps;
    if (cap <= 0) break;
    const res = dncAttempt(w, h, rowClues, colClues, cap, opts);
    totalSweeps += res.sweeps;
    if (budget) budget.cells -= res.sweeps * cells;
    if (res.solved) return { grid: res.grid, solved: true, sweeps: totalSweeps, pen: 0 };
    if (best === null || res.pen < best.pen) best = res;
  }
  if (best === null) { // no attempt was funded: answer with the marginal snap
    const init = marginalInit(w, h, rowClues, colClues);
    const g = new Int8Array(cells);
    for (let i = 0; i < cells; i++) g[i] = init[i] >= 0.5 ? 1 : 0;
    const line = new Int8Array(Math.max(w, h));
    return { grid: g, solved: false, sweeps: 0, pen: totalPenalty(g, w, h, rowClues, colClues, line) };
  }
  return { grid: best.grid, solved: false, sweeps: totalSweeps, pen: best.pen };
}
