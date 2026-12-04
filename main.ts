// Nonogram solver for make.fun "Build the best nonogram solver" (nonogram-solver-01-run-20261202).
//
// Usage: Node 22 runs `node /bot/main.ts` (type-stripping, erasable syntax only).
// Reads /input/<id>/puzzle.txt for i001..i010, writes /output/<id>/solution.txt.
// Local: MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
//
// Method (all deterministic, budgeted by work, never by the clock):
//   1. Exact DP line solving to a fixed point (forward/backward placement DP).
//   2. Light probing at the root: try the most constrained unknown cells both
//      ways; a value that contradicts is ruled out; cells both trials agree
//      on are kept.
//   3. Line-based depth-first search: branch on the line (row or column) with
//      the fewest valid placements and try each placement in turn, propagating
//      after each. A whole line per branch prunes far harder than one cell.
//      Falls back to branching on the most constrained cell when every line
//      still has many placements. Unsolved puzzles are answered with their
//      partial grid (unknowns written '.'), so every instance is always
//      answered in the stated format.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Status = 'solved' | 'stuck' | 'contradiction';

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width: width!,
    height: height!,
    rows: lines.slice(1, 1 + height!).map(clue),
    cols: lines.slice(1 + height!, 1 + height! + width!).map(clue),
  };
}

/**
 * Exact line solve: `line` (cells) against `clue`. Writes the cells every
 * arrangement agrees on into `out`; returns false when no arrangement fits.
 * Scratch buffers are reused across calls (allocated once, sized to the
 * longest line / most blocks of the puzzle).
 */
class LineSolver {
  private emptyBefore: Int32Array;
  private filledBefore: Int32Array;
  private fwd: Uint8Array;
  private bwd: Uint8Array;
  private canEmpty: Uint8Array;
  private fillMark: Int32Array;

  constructor(maxLen: number, maxBlocks: number) {
    this.emptyBefore = new Int32Array(maxLen + 1);
    this.filledBefore = new Int32Array(maxLen + 1);
    this.fwd = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.bwd = new Uint8Array((maxBlocks + 1) * (maxLen + 2));
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
  }

  solve(line: Int8Array, clue: number[], out: Int8Array): boolean {
    const L = line.length;
    const k = clue.length;
    const { emptyBefore, filledBefore, fwd, bwd, canEmpty, fillMark } = this;
    // The DP tables have boundary cells the recurrence never writes
    // (fwd[j][0] and bwd[j][L] / bwd[j][L+1]): a fresh allocation reads
    // them as 0, so reused scratch must be zeroed or stale values from an
    // earlier, longer line leak in as false "fits" answers.
    fwd.fill(0);
    bwd.fill(0);
    for (let i = 0; i < L; i++) {
      emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
      filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a: number, b: number): boolean => emptyBefore[b]! - emptyBefore[a]! === 0;
    const noFilled = (a: number, b: number): boolean => filledBefore[b]! - filledBefore[a]! === 0;
    const W1 = L + 1;
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1]!;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
        const s = i - len;
        if (!ok && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1;
        }
        fwd[j * W1 + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    const W2 = L + 2;
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j]!;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[j * W2 + i + 1] === 1;
        const e = i + len;
        if (!ok && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        }
        bwd[j * W2 + i] = ok ? 1 : 0;
      }
    }
    for (let c = 0; c < L; c++) {
      canEmpty[c] = 0;
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    for (let c = 0; c <= L; c++) fillMark[c] = 0;
    for (let j = 0; j < k; j++) {
      const len = clue[j]!;
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]!++;
        fillMark[e]!--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c]!;
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }
}

/**
 * Count the placements of `line` against `clue`, capped at `cap` (returns
 * cap + 1 when there are more). Counting DP, same recurrence as the line
 * solver's forward table, but counting ways instead of feasibility.
 * `fwd` and the two prefix arrays are reusable scratch, sized by the caller.
 */
function countPlacements(
  line: Int8Array,
  clue: number[],
  cap: number,
  fwd: Float64Array,
  noFilledPrefix: Int32Array,
  noEmptyPrefix: Int32Array,
): number {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  for (let i = 0; i < L; i++) {
    noFilledPrefix[i + 1] = noFilledPrefix[i]! + (line[i] === FILLED ? 1 : 0);
    noEmptyPrefix[i + 1] = noEmptyPrefix[i]! + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a: number, b: number): boolean => noFilledPrefix[b]! - noFilledPrefix[a]! === 0;
  const noEmpty = (a: number, b: number): boolean => noEmptyPrefix[b]! - noEmptyPrefix[a]! === 0;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    for (let i = 0; i <= L; i++) fwd[j * W1 + i] = 0;
    for (let i = 1; i <= L; i++) {
      let v = fwd[j * W1 + i - 1]!; // cell i-1 empty (only valid when line[i-1] is not FILLED)
      if (line[i - 1] === FILLED) v = 0;
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) v += fwd[s]!;
        else if (s >= 1 && line[s - 1] !== FILLED) v += fwd[(j - 1) * W1 + s - 1]!;
      }
      fwd[j * W1 + i] = v > cap ? cap + 1 : v;
    }
  }
  const total = fwd[k * W1 + L]!;
  return total > cap ? cap + 1 : total;
}

/**
 * Enumerate every placement of `line` against `clue` (each a Uint8Array of
 * 0/1, 1 = filled). Returns null when there are more than `cap` placements.
 */
function enumeratePlacements(line: Int8Array, clue: number[], cap: number): Uint8Array[] | null {
  const L = line.length;
  const k = clue.length;
  const out: Uint8Array[] = [];
  const cur = new Uint8Array(L);
  // suffixMin[j]: minimum cells needed for blocks j..k-1 (lengths + separators)
  const suffixMin = new Int32Array(k + 1);
  for (let j = k - 1; j >= 0; j--) suffixMin[j] = suffixMin[j + 1]! + clue[j]! + (j + 1 < k ? 1 : 0);
  const rec = (j: number, start: number): boolean => {
    if (out.length > cap) return false;
    if (j === k) {
      for (let i = start; i < L; i++) if (line[i] === FILLED) return true;
      out.push(cur.slice());
      return true;
    }
    const len = clue[j]!;
    for (let s = start; s + len <= L; s++) {
      if (s + len + suffixMin[j + 1]! > L && j + 1 < k) break;
      if (s > start && line[s - 1] === FILLED) break; // a FILLED cell in the gap: no later start works
      let ok = true;
      for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      if (j + 1 < k && s + len < L && line[s + len] === FILLED) continue; // separator must be empty
      for (let i = s; i < s + len; i++) cur[i] = 1;
      if (!rec(j + 1, s + len + 1)) return false;
      for (let i = s; i < s + len; i++) cur[i] = 0;
    }
    return true;
  };
  if (!rec(0, 0)) return null;
  return out.length > cap ? null : out;
}

/** Deterministic PRNG (mulberry32): all "random" choices in the search come
 * from fixed seeds, so two executions still write the same bytes. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return (): number => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Work budgets are counts of line solves / trials / DFS nodes: deterministic. */
interface Budgets {
  /** Total line solves allowed for this puzzle (propagation + trials + DFS). */
  lineSolves: number;
  /** Probe trials (one cell tried one way) allowed at the root. */
  probeTrials: number;
  /** DFS nodes allowed. */
  dfsNodes: number;
}

const DEBUG = process.env.NONO_DEBUG === '1';
function debug(...args: unknown[]): void {
  if (DEBUG) console.error('[debug]', ...args);
}

class Solver {
  private puzzle: Puzzle;
  private ls: LineSolver;
  private rowBuf: Int8Array;
  private rowOut: Int8Array;
  private colBuf: Int8Array;
  private colOut: Int8Array;
  private countScratch: Float64Array;
  private countNoFilled: Int32Array;
  private countNoEmpty: Int32Array;
  private work = 0;
  private budgets: Budgets;
  private nodes = 0;
  /** Node cap for the current DFS attempt (restarts raise it). */
  private nodeLimit: number;
  private trials = 0;
  private rng: () => number;

  constructor(puzzle: Puzzle, budgets: Budgets, seed = 1) {
    this.puzzle = puzzle;
    this.rng = mulberry32(seed);
    const maxLen = Math.max(puzzle.width, puzzle.height);
    let maxBlocks = 0;
    for (const c of [...puzzle.rows, ...puzzle.cols]) if (c.length > maxBlocks) maxBlocks = c.length;
    this.ls = new LineSolver(maxLen, maxBlocks);
    this.rowBuf = new Int8Array(puzzle.width);
    this.rowOut = new Int8Array(puzzle.width);
    this.colBuf = new Int8Array(puzzle.height);
    this.colOut = new Int8Array(puzzle.height);
    this.countScratch = new Float64Array((maxBlocks + 1) * (maxLen + 1));
    this.countNoFilled = new Int32Array(maxLen + 1);
    this.countNoEmpty = new Int32Array(maxLen + 1);
    this.budgets = budgets;
    this.nodeLimit = budgets.dfsNodes;
  }

  /** Re-seed the (deterministic) PRNG for a new DFS attempt. */
  private reseed(seed: number): void {
    this.rng = mulberry32(seed);
  }

  private get W(): number {
    return this.puzzle.width;
  }
  private get H(): number {
    return this.puzzle.height;
  }

  private get outOfWork(): boolean {
    return this.work >= this.budgets.lineSolves;
  }

  /**
   * Propagate `grid` to a fixed point. Only lines flagged dirty are solved;
   * pass nulls to solve every line. `changed` collects the cells this call
   * decided.
   */
  propagate(
    grid: Int8Array,
    dirtyRows: Uint8Array | null,
    dirtyCols: Uint8Array | null,
    changed: number[] | null,
  ): Status {
    const { width: W, height: H, rows, cols } = this.puzzle;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = grid[y * W + x]!;
          if (this.rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budgets.lineSolves) return 'stuck';
        if (!this.ls.solve(this.rowBuf, rows[y]!, this.rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x]!;
            colDirty[x] = 1;
            if (changed) changed.push(y * W + x);
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unknown = 0;
        for (let y = 0; y < H; y++) {
          this.colBuf[y] = grid[y * W + x]!;
          if (this.colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budgets.lineSolves) return 'stuck';
        if (!this.ls.solve(this.colBuf, cols[x]!, this.colOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y]!;
            rowDirty[y] = 1;
            if (changed) changed.push(y * W + x);
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  verify(grid: Int8Array): boolean {
    const { width: W, height: H, rows, cols } = this.puzzle;
    const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
    const clueOf = (cells: Int8Array | number[]): number[] => {
      const out: number[] = [];
      let run = 0;
      for (const c of cells) {
        if (c === FILLED) run++;
        else if (run > 0) {
          out.push(run);
          run = 0;
        }
      }
      if (run > 0) out.push(run);
      return out;
    };
    for (let y = 0; y < H; y++) if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), rows[y]!)) return false;
    for (let x = 0; x < W; x++) {
      const col: number[] = [];
      for (let y = 0; y < H; y++) col.push(grid[y * W + x]!);
      if (!same(clueOf(col), cols[x]!)) return false;
    }
    return true;
  }

  private unknownCounts(grid: Int8Array): { rowU: Int32Array; colU: Int32Array; total: number } {
    const { width: W, height: H } = this.puzzle;
    const rowU = new Int32Array(H);
    const colU = new Int32Array(W);
    let total = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) {
          rowU[y]!++;
          colU[x]!++;
          total++;
        }
      }
    }
    return { rowU, colU, total };
  }

  /** One trial: set `cell` to `value` on a copy, propagate from its row/col. */
  private trial(grid: Int8Array, cell: number, value: number): { grid: Int8Array; status: Status; changed: number[] } {
    const g = grid.slice();
    g[cell] = value;
    const dr = new Uint8Array(this.H);
    const dc = new Uint8Array(this.W);
    dr[((cell / this.W) | 0)] = 1;
    dc[cell % this.W] = 1;
    const changed: number[] = [cell];
    const status = this.propagate(g, dr, dc, changed);
    return { grid: g, status, changed };
  }

  /**
   * Full probing on `grid` (changed in place): line solving, then every
   * unknown cell tried filled and empty, in index order; a value that
   * contradicts is ruled out (the other trial's grid is kept), cells both
   * trials agree on are kept; passes repeat until one moves nothing.
   * Bounded by the probe trial budget and the line-solve budget.
   * (Trying only the "most constrained" few cells misses the deductions
   * a full pass finds: on the 40-50 puzzles a full pass nearly solves
   * them, while 48 hand-picked cells barely move.)
   */
  probe(grid: Int8Array): Status {
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.trials + 2 > this.budgets.probeTrials || this.outOfWork) return 'stuck';
        this.trials++;
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') {
          grid.set(a.grid);
          return 'solved';
        }
        this.trials++;
        const b = this.trial(grid, cell, EMPTY);
        if (b.status === 'solved') {
          grid.set(b.grid);
          return 'solved';
        }
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        if (a.status === 'contradiction' || b.status === 'contradiction') {
          grid.set(a.status === 'contradiction' ? b.grid : a.grid);
          moved = true;
          continue;
        }
        // Both stuck: keep the cells both trials decided the same way.
        const setA = new Set(a.changed);
        let changed = false;
        for (const i of b.changed) {
          if (grid[i] === UNKNOWN && setA.has(i) && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i]!;
            changed = true;
          }
        }
        if (changed) {
          const r = this.propagate(grid, null, null, null);
          if (r !== 'stuck') return r;
          moved = true;
        }
      }
    }
    return 'stuck';
  }

  /** Read one line (row or column) of `grid` into `buf`. */
  private readLine(grid: Int8Array, isRow: boolean, idx: number, buf: Int8Array): void {
    if (isRow) {
      for (let x = 0; x < this.W; x++) buf[x] = grid[idx * this.W + x]!;
    } else {
      for (let y = 0; y < this.H; y++) buf[y] = grid[y * this.W + idx]!;
    }
  }

  /** Write one placement into a line of `grid`. */
  private writeLine(grid: Int8Array, isRow: boolean, idx: number, placement: Uint8Array): void {
    if (isRow) {
      for (let x = 0; x < this.W; x++) grid[idx * this.W + x] = placement[x]! === 1 ? FILLED : EMPTY;
    } else {
      for (let y = 0; y < this.H; y++) grid[y * this.W + idx] = placement[y]! === 1 ? FILLED : EMPTY;
    }
  }

  /**
   * Line-based depth-first search. At each node: propagate (unless the grid
   * is already at a fixed point); if stuck, pick the line with the fewest
   * placements (capped count) and try each placement. When every line still
   * has many placements, fall back to the most constrained cell. `grid` is
   * changed in place on success.
   */
  private dfs(grid: Int8Array, settled: boolean): boolean {
    if (this.nodes >= this.nodeLimit || this.outOfWork) return false;
    this.nodes++;
    const status = settled ? 'stuck' : this.propagate(grid, null, null, null);
    if (status === 'solved') return true;
    if (status === 'contradiction') return false;

    const { rowU, colU, total } = this.unknownCounts(grid);
    if (total === 0) return false;
    // Find the line with the fewest placements (cap 64). Counting a line
    // costs a DP pass, so it is only worth it when some line is already
    // nearly decided (few unknowns); otherwise every line has astronomically
    // many placements and the cell branch below is the right move.
    const CAP = 64;
    const lineBuf = new Int8Array(Math.max(this.W, this.H));
    let bestIsRow = true;
    let bestIdx = -1;
    let bestCount = CAP + 1;
    let bestUnknown = Infinity;
    let minU = Infinity;
    for (let y = 0; y < this.H; y++) if (rowU[y]! > 0 && rowU[y]! < minU) minU = rowU[y]!;
    for (let x = 0; x < this.W; x++) if (colU[x]! > 0 && colU[x]! < minU) minU = colU[x]!;
    if (minU <= 12) {
      const rowOrder: number[] = [];
      for (let y = 0; y < this.H; y++) if (rowU[y]! > 0) rowOrder.push(y);
      rowOrder.sort((a, b) => rowU[a]! - rowU[b]! || a - b);
      const colOrder: number[] = [];
      for (let x = 0; x < this.W; x++) if (colU[x]! > 0) colOrder.push(x);
      colOrder.sort((a, b) => colU[a]! - colU[b]! || a - b);
    const countLine = (isRow: boolean, idx: number, unknowns: number): number => {
      this.readLine(grid, isRow, idx, lineBuf);
      const clue = isRow ? this.puzzle.rows[idx]! : this.puzzle.cols[idx]!;
      const len = isRow ? this.W : this.H;
      return countPlacements(
        lineBuf.subarray(0, len),
        clue,
        CAP,
        this.countScratch,
        this.countNoFilled,
        this.countNoEmpty,
      );
    };
    let counted = 0;
    for (const y of rowOrder) {
      if (counted >= 12) break;
      counted++;
      const n = countLine(true, y, rowU[y]!);
      if (n < bestCount || (n === bestCount && rowU[y]! < bestUnknown)) {
        bestCount = n;
        bestIsRow = true;
        bestIdx = y;
        bestUnknown = rowU[y]!;
        if (n <= 2) break;
      }
    }
    if (bestCount > 2) {
      counted = 0;
      for (const x of colOrder) {
        if (counted >= 12) break;
        counted++;
        const n = countLine(false, x, colU[x]!);
        if (n < bestCount || (n === bestCount && colU[x]! < bestUnknown)) {
          bestCount = n;
          bestIsRow = false;
          bestIdx = x;
          bestUnknown = colU[x]!;
          if (n <= 2) break;
        }
      }
    }
    } // end if (minU <= 12): when every line is still wide open, counting
    // is skipped and bestIdx stays -1, so the cell branch below runs.

    // Branch on a whole line only when it has very few placements: a wide
    // line (dozens of placements) thrashes the tree, and a single cell
    // branch with propagation is far more focused there.
    if (bestCount <= 8) {
      this.readLine(grid, bestIsRow, bestIdx, lineBuf);
      const clue = bestIsRow ? this.puzzle.rows[bestIdx]! : this.puzzle.cols[bestIdx]!;
      const len = bestIsRow ? this.W : this.H;
      const placements = enumeratePlacements(lineBuf.subarray(0, len), clue, CAP);
      if (placements && placements.length > 1) {
        // Try the placements in seeded-random order: with many solutions
        // around, the order matters more than any fixed rule.
        for (let i = placements.length - 1; i > 0; i--) {
          const j = Math.floor(this.rng() * (i + 1));
          const tmp = placements[i]!;
          placements[i] = placements[j]!;
          placements[j] = tmp;
        }
        for (const p of placements) {
          const g = grid.slice();
          // Apply the placement, marking exactly the crossing lines that
          // changed as dirty (the placed line itself plus each column/row
          // whose cell changed value).
          const dr = new Uint8Array(this.H);
          const dc = new Uint8Array(this.W);
          if (bestIsRow) {
            dr[bestIdx] = 1;
            for (let x = 0; x < this.W; x++) {
              const v = p[x]! === 1 ? FILLED : EMPTY;
              if (g[bestIdx * this.W + x] !== v) {
                g[bestIdx * this.W + x] = v;
                dc[x] = 1;
              }
            }
          } else {
            dc[bestIdx] = 1;
            for (let y = 0; y < this.H; y++) {
              const v = p[y]! === 1 ? FILLED : EMPTY;
              if (g[y * this.W + bestIdx] !== v) {
                g[y * this.W + bestIdx] = v;
                dr[y] = 1;
              }
            }
          }
          const s = this.propagate(g, dr, dc, null);
          if (s === 'solved') {
            grid.set(g);
            return true;
          }
          if (s === 'contradiction') continue;
          if (this.dfs(g, true)) {
            grid.set(g);
            return true;
          }
          if (this.nodes >= this.nodeLimit || this.outOfWork) return false;
        }
        return false;
      }
    }

    // Fallback: branch on a cell. Pick (seeded-)randomly among the 5 most
    // constrained cells, and try its values in seeded-random order: a
    // fixed order walks the same bad region of the tree every time.
    const scored: number[] = [];
    for (let y = 0; y < this.H; y++) {
      if (rowU[y] === 0) continue;
      for (let x = 0; x < this.W; x++) {
        if (grid[y * this.W + x] !== UNKNOWN) continue;
        scored.push(y * this.W + x);
      }
    }
    scored.sort((a, b) => {
      const sa = rowU[((a / this.W) | 0)]! + colU[a % this.W]!;
      const sb = rowU[((b / this.W) | 0)]! + colU[b % this.W]!;
      return sa - sb || a - b;
    });
    const top = scored.slice(0, 5);
    const cell = top[Math.floor(this.rng() * top.length)]!;
    const values = this.rng() < 0.5 ? [FILLED, EMPTY] : [EMPTY, FILLED];
    for (const v of values) {
      const g = grid.slice();
      g[cell] = v;
      if (this.dfs(g, false)) {
        grid.set(g);
        return true;
      }
      if (this.nodes >= this.nodeLimit || this.outOfWork) return false;
    }
    return false;
  }

  /** Solve one puzzle; returns the grid (partial when unsolved) and whether it is solved. */
  solve(): { grid: Int8Array; solved: boolean; work: number; nodes: number; trials: number } {
    const grid = new Int8Array(this.W * this.H);
    const s0 = this.propagate(grid, null, null, null);
    debug('propagate:', s0, 'work=', this.work, 'unknown=', grid.filter((c) => c === UNKNOWN).length);
    if (s0 === 'solved') return { grid, solved: true, work: this.work, nodes: this.nodes, trials: this.trials };
    if (s0 === 'contradiction') return { grid, solved: false, work: this.work, nodes: this.nodes, trials: this.trials };
    const p = this.probe(grid);
    debug('probe:', p, 'work=', this.work, 'trials=', this.trials);
    if (p === 'solved') return { grid, solved: true, work: this.work, nodes: this.nodes, trials: this.trials };
    if (p === 'contradiction') return { grid, solved: false, work: this.work, nodes: this.nodes, trials: this.trials };
    // DFS with deterministic restarts: each attempt gets a fresh seeded
    // order and a share of the node budget, starting from the same
    // post-probe grid. A fixed order can walk one bad region forever;
    // a new seed walks another.
    const base = grid.slice();
    const attempts = 4;
    const perAttempt = Math.max(500, Math.floor(this.budgets.dfsNodes / attempts));
    for (let a = 0; a < attempts; a++) {
      this.reseed(1000 + a * 7919);
      this.nodeLimit = this.nodes + perAttempt;
      const g = base.slice();
      if (this.dfs(g, true)) {
        grid.set(g);
        debug(`dfs attempt ${a}: solved work=`, this.work, 'nodes=', this.nodes);
        return { grid, solved: true, work: this.work, nodes: this.nodes, trials: this.trials };
      }
      debug(`dfs attempt ${a}: failed work=`, this.work, 'nodes=', this.nodes);
      if (this.outOfWork) break;
    }
    grid.set(base);
    return { grid, solved: false, work: this.work, nodes: this.nodes, trials: this.trials };
  }
}

function gridText(puzzle: Puzzle, grid: Int8Array): string {
  const lines: string[] = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

/**
 * Work budgets by puzzle size (cells). Every budget is a count of
 * deterministic work, never a clock reading, so two executions write the
 * same bytes. Calibrated so the whole set stays far under the 60 s wall
 * on one CPU: the small puzzles solve in milliseconds, the 40-50 ones in
 * ~2 s, and each 60-70 one is capped at ~5 s of work (they are the ones
 * that would otherwise eat the whole wall and earn nothing).
 */
function budgetsFor(cells: number): Budgets {
  if (cells <= 700) return { lineSolves: 100_000, probeTrials: 2_000, dfsNodes: 3_000 };
  if (cells <= 1_200) return { lineSolves: 200_000, probeTrials: 4_000, dfsNodes: 6_000 };
  if (cells <= 2_500) return { lineSolves: 200_000, probeTrials: 15_000, dfsNodes: 15_000 };
  return { lineSolves: 120_000, probeTrials: 8_000, dfsNodes: 8_000 };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const solver = new Solver(puzzle, budgetsFor(puzzle.width * puzzle.height));
  const t0 = DEBUG ? process.hrtime.bigint() : 0n;
  const { grid, solved } = solver.solve();
  if (DEBUG) {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    debug(id, `${puzzle.width}x${puzzle.height}`, 'solved=', solved, `time=${ms.toFixed(0)}ms`);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
