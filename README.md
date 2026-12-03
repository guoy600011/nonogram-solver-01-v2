# nonogram-solver-01

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/guoy600011/nonogram-solver-01-v2/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/guoy600011/nonogram-solver-01-v2/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver in plain JavaScript built on Divide and Concur: a real-valued grid is projected back and forth onto the row-valid and column-valid grids by an exact min-cost line DP (the difference map of Elser, with damping, reflection and chaotic kicks), starting from the per-cell fill marginals of every line. Each puzzle is attacked by a small portfolio of attempts with different tunings and seeds, budgeted by sweep counts from one set-wide pool — never by the clock — so two runs produce byte-identical output. Every puzzle gets a well-formed grid, solved or not.

## Run it

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

Reads `<input-dir>/<id>/puzzle.txt` for i001–i010 and writes `<output-dir>/<id>/solution.txt`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=t0stft27&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
