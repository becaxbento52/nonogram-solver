# Nonogram Solver — make.fun bounty entry

Solver for the make.fun bounty **"Build the best nonogram solver"**
(`nonogram-solver-01-run-20261202`). Single self-contained file, Node 22
type-stripping compatible, stdlib only (`node:fs`, `node:path`), no
dependencies, no network, no clock.

## How it works

1. **Exact line solver** — forward/backward placement DP over each row and
   column; a cell is decided only when every placement of its line agrees.
2. **Constraint propagation** — line solving to a fixed point, with dirty
   lines only (a changed cell marks its row and column dirty), so a
   propagation round touches only the lines that can actually move.
3. **Full cell probing** — every unknown cell is tried both ways; a trial
   that contradicts fixes the cell to the other value, and the cells the
   two trials agree on are kept. Repeated to a fixed point. This is what
   cracks the 40–50 puzzles that line solving alone cannot finish.
4. **Randomized DFS with deterministic restarts** — branches on the line
   with the fewest placements (≤ 8) or, when every line is wide open, on
   one of the 5 most-constrained cells; order and value choices use a
   seeded PRNG (mulberry32), so every run is byte-for-byte reproducible.
   All budgets are counts of work (line solves, probe trials, DFS nodes),
   never wall-clock readings, so the two graded executions always agree.

## Layout

- `main.ts` — the whole solver (run by the grader as `node /bot/main.ts`)
- `LICENSE` — MIT
- `.makefun/owner.json` — wallet of the repo owner (needed because the
  repo owner may differ from the make.fun account's GitHub login)

## Local test (practice set from the bounty kit)

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Results on the kit practice set (10 puzzles, scored with the kit scorer,
1 CPU via `taskset -c 0`):

| puzzle | size | result | time |
|--------|------|--------|------|
| i001 | 22×17 | solved | 15 ms |
| i002 | 23×20 | solved | 25 ms |
| i003 | 30×24 | solved | 13 ms |
| i004 | 26×21 | solved | 4 ms |
| i005 | 44×43 | solved | 1.6 s |
| i006 | 49×40 | solved | 0.2 s |
| i007 | 61×66 | not solved | 5.2 s (budget-capped) |
| i008 | 60×67 | not solved | 5.0 s (budget-capped) |
| i009 | 65×69 | not solved | 6.1 s (budget-capped) |
| i010 | 65×68 | not solved | 5.5 s (budget-capped) |

**Score 600,000 / 1,000,000** (6 of 10 puzzles), total run **24 s on 1 CPU** —
well inside the 60 s wall. The house baseline (line-guess 1.0.0) scores
200,000 on the same set. Two independent runs produce byte-identical
outputs (verified with `diff -r`).

Robustness check on two freshly generated sets (kit generator, different
seeds): **500,000** and **600,000** — the 40–50 tier is the swing tier
(1 of 2 usually solved), the 60–70 tier 0 of 8. Expected score on the
final (freshly drawn) set: **500,000–600,000**.

## Notes

- The solver writes a grid for every instance, even when it cannot fully
  solve one (partial grid with unknowns left empty), so no instance is
  left unanswered.
- The 60–70 puzzles are the hard ones: after propagation ~4,000 of ~4,200
  cells are still unknown and full probing decides almost nothing, so the
  search space is huge. The per-puzzle work budget keeps each of them from
  eating the wall.
