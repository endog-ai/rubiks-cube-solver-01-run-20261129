// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, implemented from scratch
// for rubiks-cube-solver-01. Node 22, stdlib only. One run answers all 10 instances:
// reads MAKEFUN_INPUT_DIR (default /input), writes MAKEFUN_OUTPUT_DIR (default /output)
// as <id>/solution.txt, one move string per cube (half-turn metric).
//
// Deterministic by construction: every search budget is a NODE count, never wall-clock,
// so two runs on the same set write the same bytes (the grader runs the entry twice).
//
// How it works, in brief: a scrambled cube is reduced to the G1 subgroup (all corners
// and edges oriented, middle-slice edges in place) by an IDA* phase-1 search over the
// (twist, flip, slice) coordinates, then solved inside G1 by an IDA* phase-2 search
// over the (corner permutation, UD-edge permutation, E-edge permutation) coordinates.
// Both searches use admissible pruning tables built once at startup by breadth-first
// search over the coordinate spaces. The cube model (facelet order, the six face turns)
// is the kit's published subject definition; the search, tables and driver are my own.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- the cube: cubie model (the kit's published subject definition) ----------

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
// Each face turn as cubie permutations + orientation deltas (U R F D L B), in that order.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// Facelet indices of each corner (U/D facelet first) and each edge, in the net order.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cube state: cp/co (8 corners), ep/eo (12 edges). Move m = face*3 + power
// (0 quarter, 1 half, 2 counter-quarter), applied as that many quarter turns.
function freshCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
const _tcp = new Array(8); const _tco = new Array(8); const _tep = new Array(12); const _teo = new Array(12);
function applyMove(c, m) {
  const b = BASIC[(m / 3) | 0];
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) {
    for (let to = 0; to < 8; to++) { _tcp[to] = c.cp[b.cp[to]]; _tco[to] = (c.co[b.cp[to]] + b.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { _tep[to] = c.ep[b.ep[to]]; _teo[to] = (c.eo[b.ep[to]] + b.eo[to]) % 2; }
    for (let to = 0; to < 8; to++) { c.cp[to] = _tcp[to]; c.co[to] = _tco[to]; }
    for (let to = 0; to < 12; to++) { c.ep[to] = _tep[to]; c.eo[to] = _teo[to]; }
  }
  return c;
}
function applyMoves(c, moves) { for (const m of moves) applyMove(c, m); return c; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// The cube a 54-letter facelet string names (Kociemba order U, R, F, D, L, B), or null.
function parseFacelets(s) {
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
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// The facelet string a cubie state names (the inverse of parseFacelets).
function cubeToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function invPerm(p) {
  const inv = new Array(p.length);
  for (let i = 0; i < p.length; i++) inv[p[i]] = i;
  return inv;
}

// The inverse cube state: applying it after this cube returns to solved.
// cp' is the inverse permutation; co'[to] = -co[cp'[to]] (mod 3); eo'[to] = eo[ep'[to]].
function inverseCube(c) {
  const icp = invPerm(c.cp);
  const iep = invPerm(c.ep);
  const out = { cp: icp, co: new Array(8), ep: iep, eo: new Array(12) };
  for (let to = 0; to < 8; to++) out.co[to] = (3 - c.co[icp[to]]) % 3;
  for (let to = 0; to < 12; to++) out.eo[to] = c.eo[iep[to]];
  return out;
}

// The move sequence that undoes `moves`: reverse order, invert each turn.
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1);
  }
  return out;
}

// ---------- coordinates ----------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 12; k++) CNK[n][k] = (k === 0 || k === n) ? 1 : (k > n ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
}
function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    r += c * FACT[p.length - 1 - i];
  }
  return r;
}
function permUnrank(r, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (r / f) | 0;
    r %= f;
    p.push(avail.splice(idx, 1)[0]);
  }
  return p;
}
const twistOf = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; };
// Slice: the 4 middle-slice edges (pieces 8..11) among the 12 edge positions, ranked in the
// combinatorial number system. Solved (pieces at positions 8,9,10,11) ranks 494.
function sliceOf(ep) {
  const d = [];
  for (let p = 11; p >= 0; p--) if (ep[p] >= 8) d.push(p);
  return CNK[d[0]][4] + CNK[d[1]][3] + CNK[d[2]][2] + CNK[d[3]][1];
}
const GOAL_SLICE = 494;
function decodeTwist(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function decodeFlip(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f & 1; s += eo[i]; f >>= 1; }
  eo[11] = s % 2;
  return eo;
}
function decodeSlice(s) {
  const d = [];
  let r = s;
  for (let k = 4; k >= 1; k--) {
    let v = 11;
    while (CNK[v][k] > r) v--;
    d.push(v);
    r -= CNK[v][k];
  }
  const ep = [];
  for (let p = 0; p < 12; p++) ep.push(-1);
  const ePieces = [8, 9, 10, 11];
  const uPieces = [0, 1, 2, 3, 4, 5, 6, 7];
  let ei = 0; let ui = 0;
  for (let p = 0; p < 12; p++) {
    if (d.includes(p)) ep[p] = ePieces[ei++];
    else ep[p] = uPieces[ui++];
  }
  return ep;
}
function coordsOf(c) {
  return {
    tw: twistOf(c.co), fl: flipOf(c.eo), sl: sliceOf(c.ep),
    cp: permRank(c.cp), epUD: permRank(c.ep.slice(0, 8)), epE: permRank(c.ep.slice(8, 12).map((x) => x - 8)),
  };
}

// ---------- move tables (built once, by applying each move and re-reading the coordinate) ----------

let TM; let FM; let SM; let CPM; let EUM; let EEM;
function buildMoveTables() {
  TM = new Uint16Array(2187 * 18);
  FM = new Uint16Array(2048 * 18);
  SM = new Uint16Array(495 * 18);
  CPM = new Uint16Array(40320 * 10);
  EUM = new Uint16Array(40320 * 10);
  EEM = new Uint8Array(24 * 10);
  const c = freshCube();
  for (let t = 0; t < 2187; t++) {
    c.co = decodeTwist(t); c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; c.eo = new Array(12).fill(0);
    for (let m = 0; m < 18; m++) { const d = cloneCube(c); applyMove(d, m); TM[t * 18 + m] = twistOf(d.co); }
  }
  for (let f = 0; f < 2048; f++) {
    c.eo = decodeFlip(f); c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.co = new Array(8).fill(0);
    for (let m = 0; m < 18; m++) { const d = cloneCube(c); applyMove(d, m); FM[f * 18 + m] = flipOf(d.eo); }
  }
  for (let s = 0; s < 495; s++) {
    c.ep = decodeSlice(s); c.eo = new Array(12).fill(0); c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.co = new Array(8).fill(0);
    for (let m = 0; m < 18; m++) { const d = cloneCube(c); applyMove(d, m); SM[s * 18 + m] = sliceOf(d.ep); }
  }
  for (let p = 0; p < 40320; p++) {
    c.cp = permUnrank(p, 8); c.co = new Array(8).fill(0); c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; c.eo = new Array(12).fill(0);
    for (let mi = 0; mi < 10; mi++) { const d = cloneCube(c); applyMove(d, P2_MOVES[mi]); CPM[p * 10 + mi] = permRank(d.cp); }
  }
  for (let p = 0; p < 40320; p++) {
    c.ep = permUnrank(p, 8).concat([8, 9, 10, 11]); c.eo = new Array(12).fill(0); c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.co = new Array(8).fill(0);
    for (let mi = 0; mi < 10; mi++) { const d = cloneCube(c); applyMove(d, P2_MOVES[mi]); EUM[p * 10 + mi] = permRank(d.ep.slice(0, 8)); }
  }
  for (let p = 0; p < 24; p++) {
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(p, 4).map((x) => x + 8)); c.eo = new Array(12).fill(0); c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.co = new Array(8).fill(0);
    for (let mi = 0; mi < 10; mi++) { const d = cloneCube(c); applyMove(d, P2_MOVES[mi]); EEM[p * 10 + mi] = permRank(d.ep.slice(8, 12).map((x) => x - 8)); }
  }
}

// Phase-2 moves only: quarter turns of U and D, half turns of R, L, F, B.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------- pruning tables (breadth-first search over coordinate pairs) ----------

let P1TF; let P1TS; let P1FS; let P2CE; let P2UE; let P2C; let P2U;
function bfsPair(sizeA, sizeB, nextA, nextB, moves, startA, startB) {
  const table = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0; let tail = 0;
  // Breadth-first search FROM the goal state: by symmetry of the move set (every
  // move has its inverse among the 18), the distance from the goal to a state is the
  // distance from that state to the goal — exactly the admissible heuristic we need.
  // Note the goal is not (0, 0) for the slice tables: the solved slice ranks 494.
  const start = startA * sizeB + startB;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const d = table[s] + 1;
    for (let mi = 0; mi < moves.length; mi++) {
      const ns = nextA[a * moves.length + mi] * sizeB + nextB[b * moves.length + mi];
      if (table[ns] === 255) { table[ns] = d; queue[tail++] = ns; }
    }
  }
  return table;
}
function bfsSingle(size, next, moves) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0; let tail = 0;
  table[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s] + 1;
    for (let mi = 0; mi < moves.length; mi++) {
      const ns = next[s * moves.length + mi];
      if (table[ns] === 255) { table[ns] = d; queue[tail++] = ns; }
    }
  }
  return table;
}
function buildPruningTables() {
  const ALL18 = [];
  for (let m = 0; m < 18; m++) ALL18.push(m);
  const P2I = [];
  for (let mi = 0; mi < 10; mi++) P2I.push(mi);
  P1TF = bfsPair(2187, 2048, TM, FM, ALL18, 0, 0);
  P1TS = bfsPair(2187, 495, TM, SM, ALL18, 0, GOAL_SLICE);
  P1FS = bfsPair(2048, 495, FM, SM, ALL18, 0, GOAL_SLICE);
  P2CE = bfsPair(40320, 24, CPM, EEM, P2I, 0, 0);
  P2UE = bfsPair(40320, 24, EUM, EEM, P2I, 0, 0);
  P2C = bfsSingle(40320, CPM, P2I);
  P2U = bfsSingle(40320, EUM, P2I);
}

// ---------- IDA* search ----------

const opposite = (a, b) => (a + 3) % 6 === b;
// Phase-1 heuristic: max of the three pairwise pruning tables (each a lower bound).
const h1 = (tw, fl, sl) => Math.max(P1TF[tw * 2048 + fl], P1TS[tw * 495 + sl], P1FS[fl * 495 + sl]);
// Phase-2 heuristic: max of the pairwise and single pruning tables.
const h2 = (cp, eu, ee) => Math.max(P2CE[cp * 24 + ee], P2UE[eu * 24 + ee], P2C[cp], P2U[eu]);

// Collects up to maxSols phase-1 solutions of length <= bound (depth-first, fixed move
// order, so the run is deterministic). ctr = { nodes, limit }; stops when nodes run out.
function dfs1(tw, fl, sl, depth, bound, lastFace, path, sols, maxSols, ctr) {
  if (ctr.nodes >= ctr.limit) return true;
  ctr.nodes++;
  if (h1(tw, fl, sl) > bound - depth) return false;
  if (depth === bound) {
    if (tw === 0 && fl === 0 && sl === GOAL_SLICE) { sols.push(path.slice()); return sols.length >= maxSols; }
    return false;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && opposite(face, lastFace) && face < lastFace) continue;
    path.push(m);
    const stop = dfs1(TM[tw * 18 + m], FM[fl * 18 + m], SM[sl * 18 + m], depth + 1, bound, face, path, sols, maxSols, ctr);
    path.pop();
    if (stop) return true;
  }
  return false;
}

// First phase-2 solution at the minimal depth <= maxDepth (IDA*), or null.
function dfs2(cp, eu, ee, depth, bound, lastFace, path, ctr) {
  if (ctr.nodes >= ctr.limit) return 'abort';
  ctr.nodes++;
  if (h2(cp, eu, ee) > bound - depth) return null;
  if (depth === bound) {
    if (cp === 0 && eu === 0 && ee === 0) return path.slice();
    return null;
  }
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && opposite(face, lastFace) && face < lastFace) continue;
    path.push(m);
    const r = dfs2(CPM[cp * 10 + mi], EUM[eu * 10 + mi], EEM[ee * 10 + mi], depth + 1, bound, face, path, ctr);
    path.pop();
    if (r === 'abort') return 'abort';
    if (r !== null) return r;
  }
  return null;
}
function solvePhase2(cp, eu, ee, maxDepth, ctr) {
  const h0 = h2(cp, eu, ee);
  for (let bound = h0; bound <= maxDepth; bound++) {
    const r = dfs2(cp, eu, ee, 0, bound, -1, [], ctr);
    if (r === 'abort') return null;
    if (r !== null) return r;
  }
  return null;
}

// Merge/cancel consecutive moves on the same face (U U -> U2, U U' -> nothing, ...).
function cleanup(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const pow = m % 3;
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const prev = out.pop();
      const sum = ((prev % 3) + pow + 2) % 4;
      // powers: 0 = +1 quarter, 1 = +2 half, 2 = +3 quarter (= -1). Sum mod 4, 0 = cancel.
      if (sum === 1) out.push(face * 3 + 0);
      else if (sum === 2) out.push(face * 3 + 1);
      else if (sum === 3) out.push(face * 3 + 2);
    } else out.push(m);
  }
  return out;
}

// ---------- whole-cube rotations (24 orientation-preserving face permutations) ----------

// Each facelet's 3D position and outward normal, from the net in the kit's cube model.
function faceletGeom(i) {
  const face = (i / 9) | 0;
  const k = i % 9;
  const r = (k / 3) | 0;
  const c = k % 3;
  switch (face) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] };
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] };
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] };
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] };
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] };
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] };
  }
}
const GEOM_KEY = new Map();
for (let i = 0; i < 54; i++) {
  const g = faceletGeom(i);
  GEOM_KEY.set(g.p.join(',') + '|' + g.n.join(','), i);
}
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function matVec(M, v) {
  return [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
}
// The 24 rotation matrices (signed permutation matrices with determinant +1), identity first.
const ROTATIONS = (() => {
  const rots = [];
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const permSign = [1, -1, -1, 1, 1, -1];
  for (let pi = 0; pi < 6; pi++) {
    for (let s = 0; s < 8; s++) {
      const sx = (s & 1) ? -1 : 1; const sy = (s & 2) ? -1 : 1; const sz = (s & 4) ? -1 : 1;
      if (permSign[pi] * sx * sy * sz !== 1) continue;
      const M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      const sg = [sx, sy, sz];
      for (let row = 0; row < 3; row++) M[row * 3 + perms[pi][row]] = sg[row];
      rots.push(M);
    }
  }
  // Identity first (its matrix is the one with 1s on the diagonal).
  rots.sort((a, b) => {
    const ia = (a[0] === 1 && a[4] === 1 && a[8] === 1) ? 0 : 1;
    const ib = (b[0] === 1 && b[4] === 1 && b[8] === 1) ? 0 : 1;
    return ia - ib;
  });
  return rots;
})();
// Rotates a facelet string by matrix M; also returns the face permutation sigma
// (face f of the original cube sits at face sigma[f] of the rotated cube).
// A rotation moves the stickers AND relabels them: a sticker of colour L now sits
// on face sigma[L], so its letter becomes sigma[L] (without the relabelling the
// centres would name the wrong faces and the string would parse to nothing).
function rotateFacelets(s, M) {
  const sigma = [];
  for (let f = 0; f < 6; f++) {
    const n2 = matVec(M, FACE_NORMAL[f]);
    sigma.push(FACE_NORMAL.findIndex((n) => n[0] === n2[0] && n[1] === n2[1] && n[2] === n2[2]));
  }
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const g = faceletGeom(i);
    const p2 = matVec(M, g.p);
    const n2 = matVec(M, g.n);
    out[GEOM_KEY.get(p2.join(',') + '|' + n2.join(','))] = FACES[sigma[FACES.indexOf(s[i])]];
  }
  return { str: out.join(''), sigma };
}
// A move of the rotated cube, mapped back to a move of the original cube:
// face g of the rotated cube is face sigma^-1(g) of the original, same power.
function mapMoveBack(m, sigma) {
  const inv = [];
  for (let f = 0; f < 6; f++) inv[sigma[f]] = f;
  return inv[(m / 3) | 0] * 3 + (m % 3);
}

// ---------- driver (v2: multi-view two-phase search, best of 48 views) ----------

const NODE_BUDGET_PER_CUBE = 20000000;

// Phase-1 solutions at the minimal depth (up to maxCount of them).
function phase1Min(tw, fl, sl, maxCount, ctr) {
  const h = h1(tw, fl, sl);
  for (let bound = h; bound <= 12; bound++) {
    const sols = [];
    dfs1(tw, fl, sl, 0, bound, -1, [], sols, maxCount, ctr);
    if (sols.length) return sols.map((s) => s.slice());
    if (ctr.nodes >= ctr.limit) return [];
  }
  return [];
}

function solveCube(facelets) {
  const cube = parseFacelets(facelets);
  if (cube === null) return [];
  const ctr = { nodes: 0, limit: NODE_BUDGET_PER_CUBE };
  let best = null;
  // 1. Identity view: up to 3 phase-1 solutions, phase-2 capped at 22 total.
  const co = coordsOf(cube);
  const s1id = phase1Min(co.tw, co.fl, co.sl, 3, ctr);
  for (const s1 of s1id) {
    const mid = cloneCube(cube);
    applyMoves(mid, s1);
    const mc = coordsOf(mid);
    const s2 = solvePhase2(mc.cp, mc.epUD, mc.epE, 22 - s1.length, ctr);
    if (s2 !== null) { best = cleanup(s1.concat(s2)); break; }
    if (ctr.nodes >= ctr.limit) break;
  }
  const bestLen = () => (best === null ? 27 : best.length);
  // 2. Enumerate MANY phase-1 solutions (min, min+1, min+2 depths) for all 48
  //    views (24 rotations of the cube + 24 of its inverse), deduplicated by
  //    mid-state, keeping only those whose lower bound can beat the best.
  //    Enumeration is node-capped so phase-2 keeps most of the budget.
  const ENUM_LIMIT = 3000000;
  const savedLimit = ctr.limit;
  ctr.limit = ENUM_LIMIT;
  const views = [];
  const addView = (viewFacelets, unmap) => {
    const vc = parseFacelets(viewFacelets);
    if (vc === null) return;
    views.push({ vc, unmap });
  };
  addView(facelets, (mv) => mv);
  for (let r = 1; r < 24; r++) {
    const { str, sigma } = rotateFacelets(facelets, ROTATIONS[r]);
    addView(str, (mv) => mv.map((m) => mapMoveBack(m, sigma)));
  }
  const invStr = cubeToFacelets(inverseCube(cube));
  for (let r = 0; r < 24; r++) {
    const { str, sigma } = rotateFacelets(invStr, ROTATIONS[r]);
    addView(str, (mv) => invertMoves(mv.map((m) => mapMoveBack(m, sigma))));
  }
  const cands = [];
  const seenMid = new Map();
  for (const v of views) {
    if (ctr.nodes >= ctr.limit) break;
    const vco = coordsOf(v.vc);
    const h = h1(vco.tw, vco.fl, vco.sl);
    if (h >= bestLen()) continue;
    for (let d = h; d <= h + 2; d++) {
      if (ctr.nodes >= ctr.limit) break;
      const sols = [];
      dfs1(vco.tw, vco.fl, vco.sl, 0, d, -1, [], sols, d === h ? 100 : 60, ctr);
      for (const s of sols) {
        const mid = cloneCube(v.vc);
        applyMoves(mid, s);
        const mc = coordsOf(mid);
        const key = mc.cp + ',' + mc.epUD + ',' + mc.epE;
        const prev = seenMid.get(key);
        if (prev !== undefined && prev <= s.length) continue;
        seenMid.set(key, s.length);
        const lb = s.length + h2(mc.cp, mc.epUD, mc.epE);
        if (lb < bestLen()) cands.push({ s, mc, lb, unmap: v.unmap });
      }
    }
  }
  ctr.limit = savedLimit;
  // 3. Phase-2 the most promising candidates first (lowest lower bound).
  cands.sort((a, b) => a.lb - b.lb);
  for (const cd of cands) {
    if (ctr.nodes >= ctr.limit) break;
    const maxP2 = bestLen() - 1 - cd.s.length;
    if (maxP2 < h2(cd.mc.cp, cd.mc.epUD, cd.mc.epE)) continue;
    const s2 = solvePhase2(cd.mc.cp, cd.mc.epUD, cd.mc.epE, maxP2, ctr);
    if (s2 === null) continue;
    const orig = cleanup(cd.unmap(cleanup(cd.s.concat(s2))));
    if (best === null || orig.length < best.length) best = orig;
  }
  return best === null ? [] : best;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildMoveTables();
buildPruningTables();
for (const id of readdirSync(I).sort()) {
  let text = '';
  try { text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim(); } catch { text = ''; }
  let moves = [];
  try { moves = solveCube(text); } catch { moves = []; }
  // Safety net: only hand in a solution that really solves this cube.
  try {
    const check = parseFacelets(text);
    if (check === null || !isSolved(applyMoves(check, moves))) moves = [];
  } catch { moves = []; }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
