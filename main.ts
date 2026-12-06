// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206.
//
// Herbert Kociemba's two-phase algorithm, implemented from scratch in this
// session: my own cubie model, coordinate code, move tables, breadth-first
// pruning tables and an IDA* search. The program first finds a solution of
// at most 22 moves, then keeps looking for shorter ones until a fixed,
// deterministic node budget per cube is spent. It never reads the wall
// clock, never uses randomness and never reads anything outside the input
// and output directories the kit's starter documents, so two runs on the
// same set write byte-identical answers.
//
// Phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2> using
// the coordinates corner twist (0..2186), edge flip (0..2047) and the
// positions of the four UD-slice edges (0..494), pruned by the three
// pairwise tables (twist/slice, flip/slice, twist/flip). Phase 2 finishes
// the cube inside the subgroup with the coordinates corner permutation of
// URF..DLF (0..20159), edge permutation of UR..DF (0..20159), the order of
// the slice edges (0..23) and the corner parity, pruned by the two tables
// (corner-perm/slice/parity, edge-perm/slice/parity).
//
// Usage (as the grader runs it): node main.ts, reading /input/<id>/cube.txt
// and writing /output/<id>/solution.txt. Locally:
//   mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter-turn face moves as cubie permutations / orientation deltas.
// Applying move m sends the cubie at m.cp[to] to slot to (and likewise edges).
// These are the standard Kociemba face turns, as the kit's own cube.mjs has them.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function freshCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Scratch space for one quarter turn, reused so table building allocates nothing.
const scp = new Array(8);
const sco = new Array(8);
const sep = new Array(12);
const seo = new Array(12);

// One quarter turn of face f, in place.
function quarterTurn(c, f) {
  const m = BASIC[f];
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    scp[to] = c.cp[from];
    sco[to] = (c.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    sep[to] = c.ep[from];
    seo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) { c.cp[i] = scp[i]; c.co[i] = sco[i]; }
  for (let i = 0; i < 12; i++) { c.ep[i] = sep[i]; c.eo[i] = seo[i]; }
  return c;
}

// Move number m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter).
function doMove(c, m) {
  const f = (m / 3) | 0;
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) quarterTurn(c, f);
  return c;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function cubeToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

// A 54-letter facelet string (Kociemba order) as cubies, or null when invalid.
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = freshCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (cubeToFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- combinatorics

function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return s;
}
function fact(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

// Colex rank of sorted positions p[0..k-1] chosen from 0..n-1.
function chooseRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) r += cnk(p[i], i + 1);
  return r;
}
// Inverse of chooseRank.
function chooseUnrank(rank, n, k) {
  const p = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let v = n - 1;
    while (cnk(v, i + 1) > rank) v--;
    p[i] = v;
    rank -= cnk(v, i + 1);
  }
  return p;
}

// Lehmer-code rank of a permutation `order` of 0..k-1.
function permRank(order) {
  const k = order.length;
  let r = 0;
  for (let i = 0; i < k; i++) {
    let smaller = 0;
    for (let j = i + 1; j < k; j++) if (order[j] < order[i]) smaller++;
    r += smaller * fact(k - 1 - i);
  }
  return r;
}
// Inverse of permRank.
function permUnrank(rank, k) {
  const rest = [];
  for (let i = 0; i < k; i++) rest.push(i);
  const order = new Array(k);
  for (let i = 0; i < k; i++) {
    const f = fact(k - 1 - i);
    const d = (rank / f) | 0;
    order[i] = rest[d];
    rest.splice(d, 1);
    rank %= f;
  }
  return order;
}

// ---------------------------------------------------------------- coordinates

// Corner twist: base-3 number of co[0..6]; co[7] follows from the twist sum.
function twistGet(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function twistSet(c, v) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    sum += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

// Edge flip: base-2 number of eo[0..10]; eo[11] follows from the flip sum.
function flipGet(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function flipSet(c, v) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    sum += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (sum % 2)) % 2;
  return c;
}

// Positions of the four UD-slice edges (values 8..11) among the 12 edge slots.
function slicePosGet(c) {
  const p = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) p.push(i);
  return chooseRank(p);
}
// Order of the four slice edges as they appear scanning the slots, as a Lehmer code.
function slicePermGet(c) {
  const order = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) order.push(c.ep[i] - 8);
  return permRank(order);
}
// Full slice coordinate: position rank * 24 + order code (0..11879).
function frtobrGet(c) {
  return slicePosGet(c) * 24 + slicePermGet(c);
}
function frtobrSet(c, v) {
  const pos = chooseUnrank((v / 24) | 0, 12, 4);
  const order = permUnrank(v % 24, 4);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 4; i++) c.ep[pos[i]] = 8 + order[i];
  return c;
}

// Corners 0..5 (URF..DLF): combination of their slots among 8 * 720 + order code.
function urftodlfGet(c) {
  const p = [];
  const order = [];
  for (let i = 0; i < 8; i++) {
    if (c.cp[i] >= 0 && c.cp[i] <= 5) { p.push(i); order.push(c.cp[i]); }
  }
  return chooseRank(p) * 720 + permRank(order);
}
function urftodlfSet(c, v) {
  const pos = chooseUnrank((v / 720) | 0, 8, 6);
  const order = permUnrank(v % 720, 6);
  for (let i = 0; i < 8; i++) c.cp[i] = -1;
  for (let i = 0; i < 6; i++) c.cp[pos[i]] = order[i];
  return c;
}

// Edges 0..5 (UR..DF) among the eight U/D slots: combination * 720 + order code.
// Only meaningful for phase-2 states, where those edges sit in U/D slots.
function urtodfGet(c) {
  const p = [];
  const order = [];
  for (let i = 0; i < 8; i++) {
    if (c.ep[i] >= 0 && c.ep[i] <= 5) { p.push(i); order.push(c.ep[i]); }
  }
  return chooseRank(p) * 720 + permRank(order);
}
function urtodfSet(c, v) {
  const pos = chooseUnrank((v / 720) | 0, 8, 6);
  const order = permUnrank(v % 720, 6);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 6; i++) c.ep[pos[i]] = order[i];
  return c;
}

// Edges 0..2 (UR, UF, UL) among the 12 slots: combination * 6 + order code.
function urtoulGet(c) {
  const p = [];
  const order = [];
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 0 && c.ep[i] <= 2) { p.push(i); order.push(c.ep[i]); }
  }
  return chooseRank(p) * 6 + permRank(order);
}
function urtoulSet(c, v) {
  const pos = chooseUnrank((v / 6) | 0, 12, 3);
  const order = permUnrank(v % 6, 3);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 3; i++) c.ep[pos[i]] = order[i];
  return c;
}

// Edges 3..5 (UB, DR, DF) among the 12 slots: combination * 6 + order code.
function ubtodfGet(c) {
  const p = [];
  const order = [];
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 3 && c.ep[i] <= 5) { p.push(i); order.push(c.ep[i] - 3); }
  }
  return chooseRank(p) * 6 + permRank(order);
}
function ubtodfSet(c, v) {
  const pos = chooseUnrank((v / 6) | 0, 12, 3);
  const order = permUnrank(v % 6, 3);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 3; i++) c.ep[pos[i]] = 3 + order[i];
  return c;
}

// Parity of the corner permutation (0 even, 1 odd).
function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;

// Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const K2 = new Int8Array(18).fill(-1);
for (let k = 0; k < MOVES2.length; k++) K2[MOVES2[k]] = k;
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (6 = none): never the same face
// twice running, and opposite faces only in the order U D, R L, F B.
function allowedAfter(last, phase2) {
  const pool = phase2 ? MOVES2 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const out = [];
  for (const m of pool) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1 = [];
const NEXT2 = [];
for (let last = 0; last < 7; last++) {
  NEXT1.push(allowedAfter(last, false));
  NEXT2.push(allowedAfter(last, true));
}

// A move table for one coordinate: table[i*18+m] = coordinate after move m.
function buildMoveTable(size, set, get) {
  const table = new Int32Array(size * 18);
  const c = freshCube();
  for (let i = 0; i < size; i++) {
    set(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        quarterTurn(c, f);
        table[i * 18 + f * 3 + p] = get(c);
      }
      quarterTurn(c, f); // fourth quarter turn restores the cube
    }
  }
  return table;
}

const T = {};
function initTables() {
  if (T.ready) return T;
  T.twist = buildMoveTable(N_TWIST, twistSet, twistGet);
  T.flip = buildMoveTable(N_FLIP, flipSet, flipGet);
  T.frtobr = buildMoveTable(N_FRTOBR, frtobrSet, frtobrGet);
  T.urftodlf = buildMoveTable(N_URFTODLF, urftodlfSet, urftodlfGet);
  T.urtoul = buildMoveTable(N_URTOUL, urtoulSet, urtoulGet);
  T.ubtodf = buildMoveTable(N_UBTODF, ubtodfSet, ubtodfGet);
  // URtoDF move table, phase-2 moves only (stored per MOVES2 index).
  T.urtodf = new Int32Array(N_URTODF * 10);
  {
    const c = freshCube();
    for (let i = 0; i < N_URTODF; i++) {
      urtodfSet(c, i);
      for (let k = 0; k < MOVES2.length; k++) {
        doMove(c, MOVES2[k]);
        T.urtodf[i * 10 + k] = urtodfGet(c);
        // Undo the move: apply it (4 - power) more quarter turns.
        const back = 3 - (MOVES2[k] % 3);
        for (let q = 0; q < back; q++) quarterTurn(c, (MOVES2[k] / 3) | 0);
      }
    }
  }
  // Slice-permutation move table for phase 2: slicePerm after a phase-2 move.
  // The slice edges sit in the slice slots exactly when frtobr = 494*24 + perm.
  T.slicePerm = new Int32Array(24 * 10);
  for (let p = 0; p < 24; p++) {
    const base = 494 * 24 + p;
    for (let k = 0; k < MOVES2.length; k++) {
      T.slicePerm[p * 10 + k] = T.frtobr[base * 18 + MOVES2[k]] % 24;
    }
  }
  // Merge the two three-edge coordinates into the six-edge one (phase-2 states
  // only: there each of the two coordinates stays below 336, as the edges sit
  // in the eight U/D slots).
  T.merge = new Int32Array(336 * 336);
  {
    const a = freshCube();
    const b = freshCube();
    for (let x = 0; x < 336; x++) {
      for (let y = 0; y < 336; y++) {
        urtoulSet(a, x);
        ubtodfSet(b, y);
        let bad = false;
        for (let i = 0; i < 8; i++) {
          if (a.ep[i] !== -1) {
            if (b.ep[i] !== -1) { bad = true; break; }
            b.ep[i] = a.ep[i];
          }
        }
        T.merge[x * 336 + y] = bad ? -1 : urtodfGet(b);
      }
    }
  }

  // Phase-1 pruning: (twist, slice), (flip, slice), and (twist, flip).
  // In this slice convention the subgroup has slice = 494 (slice edges in the
  // slice slots), so the slice tables are rooted at slice 494, not 0.
  // Each BFS below is a dedicated tight loop over its own state space.
  const SLICE_SOLVED = 494;
  const tw = T.twist;
  const fl = T.flip;
  const fr = T.frtobr;
  // (twist, slice): index twist*495 + slice.
  {
    const size = N_TWIST * N_SLICE;
    const table = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    table[SLICE_SOLVED] = 0;
    q[0] = SLICE_SOLVED;
    let head = 0;
    let tail = 1;
    while (head < tail) {
      const cur = q[head++];
      const d = table[cur] + 1;
      const twist = (cur / N_SLICE) | 0;
      const slice = cur % N_SLICE;
      const tb = twist * 18;
      const fb = slice * 24 * 18;
      for (let m = 0; m < 18; m++) {
        const nxt = tw[tb + m] * N_SLICE + ((fr[fb + m] / 24) | 0);
        if (table[nxt] === 255) { table[nxt] = d; q[tail++] = nxt; }
      }
    }
    T.sliceTwist = table;
  }
  // (flip, slice): index flip*495 + slice.
  {
    const size = N_FLIP * N_SLICE;
    const table = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    table[SLICE_SOLVED] = 0;
    q[0] = SLICE_SOLVED;
    let head = 0;
    let tail = 1;
    while (head < tail) {
      const cur = q[head++];
      const d = table[cur] + 1;
      const flip = (cur / N_SLICE) | 0;
      const slice = cur % N_SLICE;
      const fb = flip * 18;
      const sb = slice * 24 * 18;
      for (let m = 0; m < 18; m++) {
        const nxt = fl[fb + m] * N_SLICE + ((fr[sb + m] / 24) | 0);
        if (table[nxt] === 255) { table[nxt] = d; q[tail++] = nxt; }
      }
    }
    T.sliceFlip = table;
  }
  // (twist, flip): index twist*2048 + flip.
  {
    const size = N_TWIST * N_FLIP;
    const table = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    table[0] = 0;
    q[0] = 0;
    let head = 0;
    let tail = 1;
    while (head < tail) {
      const cur = q[head++];
      const d = table[cur] + 1;
      const twist = (cur / N_FLIP) | 0;
      const flip = cur % N_FLIP;
      const tb = twist * 18;
      const fb = flip * 18;
      for (let m = 0; m < 18; m++) {
        const nxt = tw[tb + m] * N_FLIP + fl[fb + m];
        if (table[nxt] === 255) { table[nxt] = d; q[tail++] = nxt; }
      }
    }
    T.twistFlip = table;
  }
  // Phase-2 pruning: (corner perm, slice perm, parity) and (edge perm, slice perm, parity).
  // Index (coord*24 + slicePerm)*2 + parity. A quarter turn flips the parity,
  // a half turn leaves it.
  const flipParity = (parity, m) => parity ^ ((m % 3) === 1 ? 0 : 1);
  const sp = T.slicePerm;
  const ur = T.urftodlf;
  {
    const size = 24 * N_URFTODLF * 2;
    const table = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    table[0] = 0;
    q[0] = 0;
    let head = 0;
    let tail = 1;
    while (head < tail) {
      const cur = q[head++];
      const d = table[cur] + 1;
      const parity = cur % 2;
      const slice = ((cur / 2) | 0) % 24;
      const c = (cur / 48) | 0;
      const cb = c * 18;
      const sb = slice * 10;
      for (let k = 0; k < MOVES2.length; k++) {
        const m = MOVES2[k];
        const nxt = (ur[cb + m] * 24 + sp[sb + k]) * 2 + flipParity(parity, m);
        if (table[nxt] === 255) { table[nxt] = d; q[tail++] = nxt; }
      }
    }
    T.sliceUrfParity = table;
  }
  {
    const size = 24 * N_URTODF * 2;
    const table = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    table[0] = 0;
    q[0] = 0;
    let head = 0;
    let tail = 1;
    const ud = T.urtodf;
    while (head < tail) {
      const cur = q[head++];
      const d = table[cur] + 1;
      const parity = cur % 2;
      const slice = ((cur / 2) | 0) % 24;
      const c = (cur / 48) | 0;
      const cb = c * 10;
      const sb = slice * 10;
      for (let k = 0; k < MOVES2.length; k++) {
        const m = MOVES2[k];
        const nxt = (ud[cb + k] * 24 + sp[sb + k]) * 2 + flipParity(parity, m);
        if (table[nxt] === 255) { table[nxt] = d; q[tail++] = nxt; }
      }
    }
    T.sliceUrtodfParity = table;
  }
  T.ready = true;
  return T;
}

// ---------------------------------------------------------------- the search

// Search nodes spent on improving one cube after its first solution.
const IMPROVE_NODES = 20000000;
// Nodes one phase-1 prefix may spend in phase 2 (insurance against a
// pathological prefix eating the whole budget; never hit in practice).
const PREFIX_CAP = 100000;

/**
 * Solve one cube. First finds a solution of at most 22 moves, then keeps
 * searching for shorter ones until IMPROVE_NODES search nodes are spent.
 * Deterministic: node counts only, never the clock. Returns move numbers.
 */
function solveCube(cube) {
  initTables();
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frtobr0 = frtobrGet(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = urftodlfGet(cube);
  const urtoul0 = urtoulGet(cube);
  const ubtodf0 = ubtodfGet(cube);

  const path = new Int8Array(40);
  let best = null;
  let bestLen = 23;
  let spent = 0;
  let stop = false;
  let prefixStart = 0;
  let capped = false;

  const dist1 = (flip, twist, slice) => {
    const a = T.sliceFlip[N_SLICE * flip + slice];
    const b = T.sliceTwist[N_SLICE * twist + slice];
    const c = T.twistFlip[twist * N_FLIP + flip];
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
  };
  const dist2 = (urtodf, urftodlf, slicePerm, parity) => {
    const a = T.sliceUrtodfParity[(urtodf * 24 + slicePerm) * 2 + parity];
    const b = T.sliceUrfParity[(urftodlf * 24 + slicePerm) * 2 + parity];
    return a > b ? a : b;
  };

  function phase2(depth, togo, urtodf, urftodlf, slicePerm, parity, last, budget) {
    if (++spent > budget) { stop = true; return false; }
    if (spent - prefixStart > PREFIX_CAP) { capped = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, slicePerm, parity) === 0;
    if (dist2(urtodf, urftodlf, slicePerm, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const ki = K2[m];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        T.urtodf[urtodf * 10 + ki], T.urftodlf[urftodlf * 18 + m],
        T.slicePerm[slicePerm * 10 + ki], parity ^ ((m % 3) === 1 ? 0 : 1),
        (m / 3) | 0, budget)) return true;
      if (stop || capped) return false;
    }
    return false;
  }

  function startPhase2(d1, budget) {
    prefixStart = spent;
    capped = false;
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity = parity ^ ((m % 3) === 1 ? 0 : 1);
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const slicePerm = frtobr % 24;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, slicePerm, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, slicePerm, parity, last, budget)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return true;
      }
      if (stop || capped) return false;
    }
    return false;
  }

  function phase1(depth, togo, flip, twist, slice, last, budget, firstOnly) {
    if (++spent > budget) { stop = true; return; }
    if (togo === 0) {
      // A prefix ending in a phase-2 move is skipped: dropping that move
      // leaves another valid phase-1 prefix of one less depth, which the
      // search reaches on its own, so nothing is lost.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
        if (startPhase2(depth, budget) && firstOnly) stop = true;
      }
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.frtobr[(slice * 24) * 18 + m] / 24) | 0, (m / 3) | 0, budget, firstOnly);
      if (stop) return;
    }
  }

  function run(firstOnly, budget) {
    stop = false;
    for (let d1 = 0; d1 < bestLen && !stop; d1++) {
      phase1(0, d1, flip0, twist0, slice0, 6, budget, firstOnly);
    }
  }

  // Pass 1: first solution of at most 22 moves (unlimited nodes; fast).
  run(true, Infinity);
  // Pass 2: keep improving within the node budget.
  if (best !== null) run(false, spent + IMPROVE_NODES);
  // Fallback: if no solution of at most 22 moves turned up (essentially
  // never for these scrambles), allow longer ones so the cube is solved.
  if (best === null) {
    bestLen = 31;
    run(false, spent + IMPROVE_NODES);
  }
  return best;
}

// ---------------------------------------------------------------- driver

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  const moves = cube === null ? [] : (solveCube(cube) ?? []);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
