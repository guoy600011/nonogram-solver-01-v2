// Nonogram solver entry — file I/O shell around solver.ts.
//
// The engine is Divide and Concur (see solver.ts): a real-valued iterate
// projected back and forth onto the row-valid and column-valid grids by an
// exact min-cost line DP, with damping, reflection and chaotic kicks.
// Single configurations are a lottery on the hard bands, so every puzzle
// is attacked by a small portfolio of attempts — a deterministic no-kick
// run first, then kicked runs with different seeds and tunings — and the
// first attempt that solves it ends its work.
//
// Budgets are sweep counts drawn from one set-wide pool of cell-sweeps,
// never wall time, so two runs are byte-identical. Puzzles go smallest
// first: small and medium bands are cheap and reliable, the big ones
// take what the pool leaves. Unsolved puzzles are answered with their
// best projection, which keeps the format valid.
//
// Local run on the kit practice set:
//   MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { solvePuzzle, FILLED } from './solver.ts';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Set-wide work pool, in cell-sweeps (one sweep costs the puzzle's cell
// count). ~13M cell-sweeps ≈ 13 s on this machine; sized against the
// grader's 60 s wall on a several-times-slower machine. Solved puzzles
// stop spending immediately.
const budget = { cells: 13000000 };

const NO_KICK = 100000000; // patience value that never fires a kick

// Attempt portfolios for the small and medium bands. Tunings are the
// measured ones (see BUILDLOG): beta 0.2-0.35 with gamma 0.3-0.5 solves;
// beta >= 0.5 does not, on the big band.
function attemptsFor(w, h) {
  const cells = w * h;
  if (cells <= 900) return [
    { sweeps: 500, beta: 0.2, gamma: 0.5, patience: NO_KICK, seed: 7 },
    { sweeps: 600, beta: 0.2, gamma: 0.5, patience: 40, seed: 101, initNoise: 0.35 },
  ];
  return [
    { sweeps: 800, beta: 0.2, gamma: 0.5, patience: NO_KICK, seed: 7 },
    { sweeps: 900, beta: 0.25, gamma: 0.5, patience: 50, seed: 202, initNoise: 0.35 },
  ];
}

// Big-band attempts: two long attempts in the two tunings that solved
// different big puzzles in testing. The shared pool truncates the tail
// of the rotation — a big puzzle's second attempt, and the last bigs'
// attempts, shrink or vanish when earlier puzzles spent heavily. That is
// the intended allocation: sweeps go where the set's points are cheapest
// first, and a solved puzzle stops spending at once. (A round-robin
// schedule that sprinkled shorter slices over all four bigs was
// measured worse: big solves live past ~1,500 sweeps of one descent, so
// concentration beats fairness here.)
const BIG_ATTEMPTS = [
  { sweeps: 1700, beta: 0.25, gamma: 0.5, patience: 50, seed: 303 },
  { sweeps: 1700, beta: 0.35, gamma: 0.3, patience: 50, seed: 404, initNoise: 0.35 },
];

function parseClue(line) {
  const t = line.trim();
  if (t === '' || t === '0') return [];
  return t.split(/\s+/).map(Number);
}

function parsePuzzle(text) {
  const lines = text.split('\n');
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const rowClues = [];
  for (let r = 0; r < h; r++) rowClues.push(parseClue(lines[1 + r] ?? '0'));
  const colClues = [];
  for (let c = 0; c < w; c++) colClues.push(parseClue(lines[1 + h + c] ?? '0'));
  return { w, h, rowClues, colClues };
}

const jobs = [];
for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8');
  jobs.push({ id, ...parsePuzzle(text) });
}
// Smaller puzzles first; id order breaks ties so the sequence is fixed.
jobs.sort((a, b) => a.w * a.h - b.w * b.h || (a.id < b.id ? -1 : 1));

const answers = new Map();
for (const job of jobs) {
  const plan = job.w * job.h > 2600 ? BIG_ATTEMPTS : attemptsFor(job.w, job.h);
  const res = solvePuzzle(job.w, job.h, job.rowClues, job.colClues, plan, budget);
  answers.set(job.id, res.grid);
}

for (const job of jobs) {
  const grid = answers.get(job.id);
  const rows = [];
  for (let r = 0; r < job.h; r++) {
    let row = '';
    for (let c = 0; c < job.w; c++) row += grid[r * job.w + c] === FILLED ? '#' : '.';
    rows.push(row);
  }
  mkdirSync(join(OUTPUT_DIR, job.id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, job.id, 'solution.txt'), rows.join('\n') + '\n');
}
