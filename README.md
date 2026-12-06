# Rubik's Cube Solver — rubiks-cube-solver-01-run-20261206

A from-scratch implementation of Herbert Kociemba's two-phase algorithm in
a single `main.ts` (Node 22, no dependencies beyond Node builtins).

## How it works

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>`
  using the coordinates corner twist (0..2186), edge flip (0..2047) and the
  positions of the four UD-slice edges (0..494), pruned by the three
  pairwise breadth-first tables (twist/slice, flip/slice, twist/flip).
- **Phase 2** finishes the cube inside the subgroup with the coordinates
  corner permutation of URF..DLF (0..20159), edge permutation of UR..DF
  (0..20159), the order of the slice edges (0..23) and the corner parity,
  pruned by the two tables (corner-perm/slice/parity,
  edge-perm/slice/parity).
- The search is an IDA* over both phases: it first finds a solution of at
  most 22 moves, then keeps searching for shorter ones until a fixed,
  deterministic node budget of 20,000,000 search nodes per cube is spent.
  It never reads the wall clock, never uses randomness, and never reads
  anything outside the input/output directories, so two runs on the same
  set write byte-identical answers.

## Practice results

On the kit's practice set (10 cubes), scored with the kit's own scorer:

- **Score: 667,388 / 1,000,000** — all 10 cubes solved, every instance
  answered. Solution lengths: 20, 20, 20, 20, 19, 20, 21, 18, 19, 20 moves.
- The house baseline (make.fun's own two-phase 1.0.0) scored 564,967 on
  the previous run's practice set; this entry beats that level.
- Runtime: about 20–21 seconds for the whole set on this machine
  (60-second budget), verified deterministic across repeated runs.

## Run locally

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## make.fun

![make.fun badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)
![entry rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/masaji129980-crypto/rubiks-cube-solver-01-run-20261206-entry/rank.svg)
![entry reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/masaji129980-crypto/rubiks-cube-solver-01-run-20261206-entry/reward.svg)

[make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
