# Rubik's Cube Solver

[![Competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/endog-ai/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/endog-ai/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A fast, deterministic Rubik's Cube solver in pure Node.js (standard library
only, no dependencies). It reads the ten cube instances from the input
directory and writes a move sequence for each one to the output directory.

## How it works

The solver is a Kociemba two-phase solver, written from scratch:

- **Cubie model** — corners and edges with permutation and orientation,
  using the same facelet order (Kociemba, U R F D L B) as the task's
  published cube model.
- **Coordinates and pruning tables** — twist (3^7), flip (2^11) and slice
  (495) for phase 1; corner permutation, UD-edge permutation and E-edge
  permutation for phase 2. All tables are built at runtime by breadth-first
  search from the goal state, so they are exact lower bounds.
- **Phase 1** — an iterative-deepening search that brings the cube into the
  G1 subgroup (all corners and edges oriented, E edges in the middle slice).
- **Phase 2** — an iterative-deepening search inside G1 (only U, D quarter
  turns and half turns on the other faces) that finishes the cube.
- **Multi-view search** — the solver tries all 24 whole-cube rotations of
  the cube and all 24 rotations of its inverse cube (a solution of the
  inverse, inverted, solves the cube). For every view it enumerates many
  phase-1 solutions (at the minimal depth and one and two moves deeper),
  deduplicates them by their G1 mid-state, and runs phase 2 on the most
  promising candidates first (lowest lower bound). The best solution found
  across all views wins.
- **Deterministic** — every search budget is a node count, never wall-clock
  time, so two runs on the same input produce byte-identical outputs.

## Usage

```sh
node main.ts
```

With the default directories (`/input` and `/output`), or with the
environment variables `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` set.
Input: `/input/<id>/cube.txt` — a 54-letter facelet string. Output:
`/output/<id>/solution.txt` — the moves, space-separated, half-turn metric.

## Practice results

On the kit's practice set the solver averages about 20 moves per cube
(16 on i001, 18 on i005) for a score of roughly 652,000 out of 1,000,000,
in about 3 seconds total.

## License

MIT — see [LICENSE](LICENSE).
