// retopology.js — Auto Retopology (Alpha): browser-side quad-ish remesh APPROXIMATION.
// Pure ES module: NO 'three' import, runs under plain Node and in the browser.
// Method: greedy edge-collapse decimation toward a target quad count
// (target triangles = target quads * 2), midpoint vertex placement, and a
// dihedral-angle feature cost. This is NOT QuadriFlow and NOT a true quad
// remesher: the output is a decimated TRIANGLE mesh whose triangle count
// approximates 2x the target quad count. It is labelled honestly as an
// approximation (Alpha) in the UI, in the tests, and here.
// "Hữu cơ" (organic) collapses by edge length alone; "Bề mặt cứng"
// (hard surface) multiplies the cost of edges with a large dihedral angle,
// so sharp feature edges survive longer.
// Input: plain flat positions/indices arrays (world-space, static geometry
// only — skin weights / bones are NOT carried over, by design).
// Output: { positions: Float32Array, indices: Uint32Array, ... }.

export const SURFACE_ORGANIC = 'organic';
export const SURFACE_HARD = 'hard';

// Dihedral angle (radians) above which an edge counts as a "feature" edge.
const FEATURE_ANGLE = (25 * Math.PI) / 180;
// Extra cost multiplier for a fully-folded (180 deg) feature edge, hard mode.
const HARD_FEATURE_WEIGHT = 8;
// Boundary edges (1 adjacent face) cost a bit more so interior collapses win.
const BOUNDARY_MULTIPLIER = 1.5;
// A collapse is rejected if a neighbouring face would flip past this dot.
const FLIP_DOT_MIN = 0.05;

export function targetTrisFromQuads(targetQuads) {
  const q = Math.max(1, Math.floor(targetQuads));
  return q * 2;
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// ---------- binary min-heap (lazy deletion via per-edge version) ----------
function heapPush(h, e) {
  h.push(e);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!heapLess(h[i], h[p])) break;
    [h[i], h[p]] = [h[p], h[i]];
    i = p;
  }
}
function heapLess(x, y) {
  return x.cost < y.cost ||
    (x.cost === y.cost && (x.a < y.a || (x.a === y.a && x.b < y.b)));
}
function heapPop(h) {
  const top = h[0];
  const last = h.pop();
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1, r = l + 1;
      let m = i;
      if (l < h.length && heapLess(h[l], h[m])) m = l;
      if (r < h.length && heapLess(h[r], h[m])) m = r;
      if (m === i) break;
      [h[i], h[m]] = [h[m], h[i]];
      i = m;
    }
  }
  return top;
}

// ---------- main entry ----------
export function retopologize(positions, indices, options = {}) {
  const targetQuads = options.targetQuads ?? 1000;
  const surface = options.surface === SURFACE_HARD ? SURFACE_HARD : SURFACE_ORGANIC;
  if (!positions || positions.length % 3 !== 0 || positions.length < 9) {
    throw new Error('retopologize: positions must be a flat xyz array with at least 1 triangle.');
  }
  const n = positions.length / 3;
  const idx = indices && indices.length
    ? indices
    : Array.from({ length: positions.length / 3 }, (_, i) => i);
  if (idx.length % 3 !== 0 || idx.length < 3) {
    throw new Error('retopologize: indices must be a multiple of 3 with at least 1 triangle.');
  }
  // Non-indexed input means one vertex per triangle corner: the vertex
  // count must itself be a multiple of 3, otherwise the sequential indices
  // above would stitch unrelated vertices into triangles.
  if (!indices || !indices.length) {
    if (n % 3 !== 0) {
      throw new Error('retopologize: non-indexed positions must hold 3 vertices per triangle.');
    }
  }
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i];
    if (!Number.isInteger(v) || v < 0 || v >= n) {
      throw new Error(`retopologize: index ${v} out of range [0, ${n}).`);
    }
  }

  const pos = new Float64Array(positions); // mutable working copy
  const tri = new Int32Array(idx);
  const triCount0 = tri.length / 3;
  const triAlive = new Uint8Array(triCount0).fill(1);
  const vAlive = new Uint8Array(n).fill(1);
  const vFaces = Array.from({ length: n }, () => new Set());

  // Pre-pass: drop degenerate triangles (repeated vertex or ~zero area).
  let degenerateRemoved = 0;
  let triCount = triCount0;
  for (let f = 0; f < triCount0; f++) {
    const a = tri[f * 3], b = tri[f * 3 + 1], c = tri[f * 3 + 2];
    if (a === b || b === c || a === c || triArea2(pos, a, b, c) < 1e-14) {
      triAlive[f] = 0;
      degenerateRemoved++;
      triCount--;
      continue;
    }
    vFaces[a].add(f); vFaces[b].add(f); vFaces[c].add(f);
  }

  const targetTris = targetTrisFromQuads(targetQuads);
  const inputTris = triCount;

  // Edge registry: key = a * n + b (a < b) -> { version, blocked }.
  const edgeMap = new Map();
  const heap = [];
  const edgeKey = (a, b) => (a < b ? a * n + b : b * n + a);

  function faceNormal(f) {
    const a = tri[f * 3], b = tri[f * 3 + 1], c = tri[f * 3 + 2];
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const ux = pos[b * 3] - ax, uy = pos[b * 3 + 1] - ay, uz = pos[b * 3 + 2] - az;
    const vx = pos[c * 3] - ax, vy = pos[c * 3 + 1] - ay, vz = pos[c * 3 + 2] - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-18) return [0, 0, 0];
    return [nx / len, ny / len, nz / len];
  }
  function sharedFaces(a, b) {
    const out = [];
    const sa = vFaces[a], sb = vFaces[b];
    const small = sa.size <= sb.size ? sa : sb;
    for (const f of small) {
      if (!triAlive[f]) continue;
      const t0 = tri[f * 3], t1 = tri[f * 3 + 1], t2 = tri[f * 3 + 2];
      const hasA = t0 === a || t1 === a || t2 === a;
      const hasB = t0 === b || t1 === b || t2 === b;
      if (hasA && hasB) out.push(f);
    }
    return out;
  }
  function edgeCost(a, b) {
    const dx = pos[a * 3] - pos[b * 3];
    const dy = pos[a * 3 + 1] - pos[b * 3 + 1];
    const dz = pos[a * 3 + 2] - pos[b * 3 + 2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-12) return 0;
    const faces = sharedFaces(a, b);
    if (faces.length === 0) return Infinity;
    if (faces.length === 1) return len * BOUNDARY_MULTIPLIER;
    const n1 = faceNormal(faces[0]), n2 = faceNormal(faces[1]);
    const cos = clamp(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2], -1, 1);
    if (surface === SURFACE_HARD) {
      const theta = Math.acos(cos);
      const f = Math.max(0, (theta - FEATURE_ANGLE) / (Math.PI - FEATURE_ANGLE));
      return len * (1 + HARD_FEATURE_WEIGHT * f);
    }
    return len;
  }
  function pushEdge(a, b) {
    if (a === b || !vAlive[a] || !vAlive[b]) return;
    const key = edgeKey(a, b);
    const prev = edgeMap.get(key);
    if (prev && prev.blocked) return;
    const version = (prev ? prev.version : 0) + 1;
    edgeMap.set(key, { version, blocked: false });
    const lo = Math.min(a, b), hi = Math.max(a, b);
    heapPush(heap, { cost: edgeCost(lo, hi), a: lo, b: hi, version });
  }

  // Seed the heap with every edge of the input mesh.
  for (let f = 0; f < triCount0; f++) {
    if (!triAlive[f]) continue;
    const a = tri[f * 3], b = tri[f * 3 + 1], c = tri[f * 3 + 2];
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const key = edgeKey(x, y);
      if (!edgeMap.has(key)) pushEdge(x, y);
    }
  }

  function triHas(f, v) {
    return tri[f * 3] === v || tri[f * 3 + 1] === v || tri[f * 3 + 2] === v;
  }
  // A vertex is a "feature" vertex if any of its incident edges has a large
  // dihedral angle (e.g. it sits on a ridge or a corner).
  function isFeatureVertex(v) {
    const seen = new Set();
    for (const f of vFaces[v]) {
      if (!triAlive[f]) continue;
      for (let k = 0; k < 3; k++) {
        const u = tri[f * 3 + k];
        if (u === v || !vAlive[u]) continue;
        const key = edgeKey(v, u);
        if (seen.has(key)) continue;
        seen.add(key);
        const faces = sharedFaces(v, u);
        if (faces.length !== 2) continue;
        const n1 = faceNormal(faces[0]), n2 = faceNormal(faces[1]);
        const cos = clamp(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2], -1, 1);
        if (Math.acos(cos) > (30 * Math.PI) / 180) return true;
      }
    }
    return false;
  }
  function flipOk(f, keep, mx, my, mz) {
    // Face f = (keep?, x, y) with vertex `keep` replaced by midpoint (mx,my,mz)
    // in the collapse below; here `keep` is the vertex being removed (b) and
    // the new vertex position is the midpoint. Check the new face normal
    // still points the same way and the face keeps area.
    const t = [tri[f * 3], tri[f * 3 + 1], tri[f * 3 + 2]];
    const oldP = t.map((v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
    const newP = t.map((v) => (v === keep ? [mx, my, mz] : [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]));
    const nOld = crossNorm(oldP[0], oldP[1], oldP[2]);
    const nNew = crossNorm(newP[0], newP[1], newP[2]);
    if (nOld.len < 1e-18 || nNew.len < 1e-18) return false;
    const dot = (nOld.nx * nNew.nx + nOld.ny * nNew.ny + nOld.nz * nNew.nz) / (nOld.len * nNew.len);
    return dot > FLIP_DOT_MIN;
  }

  let collapses = 0;
  let blockedEdges = 0;
  while (triCount > targetTris && heap.length) {
    const e = heapPop(heap);
    const key = edgeKey(e.a, e.b);
    const rec = edgeMap.get(key);
    if (!rec || rec.version !== e.version || rec.blocked) continue;
    if (!vAlive[e.a] || !vAlive[e.b]) continue;
    if (sharedFaces(e.a, e.b).length === 0) continue;
    const a = e.a, b = e.b;
    // Vertex placement: midpoint by default. Hard surface snaps to a feature
    // vertex when exactly one endpoint sits on a sharp edge, so ridges and
    // corners are not dragged off their edge by a neighbouring flat collapse.
    let mx, my, mz;
    if (surface === SURFACE_HARD) {
      const fa = isFeatureVertex(a), fb = isFeatureVertex(b);
      if (fa && !fb) { mx = pos[a * 3]; my = pos[a * 3 + 1]; mz = pos[a * 3 + 2]; }
      else if (fb && !fa) { mx = pos[b * 3]; my = pos[b * 3 + 1]; mz = pos[b * 3 + 2]; }
      else { mx = (pos[a * 3] + pos[b * 3]) / 2; my = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2; mz = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2; }
    } else {
      mx = (pos[a * 3] + pos[b * 3]) / 2; my = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2; mz = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2;
    }
    // Flip check: every face incident to b (not containing a) must survive.
    let ok = true;
    const bFaces = [...vFaces[b]];
    for (const f of bFaces) {
      if (!triAlive[f] || triHas(f, a)) continue;
      if (!flipOk(f, b, mx, my, mz)) { ok = false; break; }
    }
    if (!ok) {
      rec.blocked = true;
      blockedEdges++;
      continue;
    }
    // Commit: move a to the midpoint, rewire b's faces onto a.
    pos[a * 3] = mx; pos[a * 3 + 1] = my; pos[a * 3 + 2] = mz;
    let removed = 0;
    for (const f of bFaces) {
      if (!triAlive[f]) continue;
      if (triHas(f, a)) {
        triAlive[f] = 0;
        removed++;
        for (let k = 0; k < 3; k++) vFaces[tri[f * 3 + k]].delete(f);
      } else {
        for (let k = 0; k < 3; k++) if (tri[f * 3 + k] === b) tri[f * 3 + k] = a;
        vFaces[b].delete(f);
        vFaces[a].add(f);
      }
    }
    vAlive[b] = 0;
    triCount -= removed;
    collapses++;
    // Refresh costs for every edge of every face touching a (deduped).
    const refreshed = new Set();
    for (const f of [...vFaces[a]]) {
      if (!triAlive[f]) continue;
      const vs = [tri[f * 3], tri[f * 3 + 1], tri[f * 3 + 2]];
      for (const [x, y] of [[vs[0], vs[1]], [vs[1], vs[2]], [vs[2], vs[0]]]) {
        const k = edgeKey(x, y);
        if (refreshed.has(k)) continue;
        refreshed.add(k);
        pushEdge(x, y);
      }
    }
  }

  // Compact: keep alive verts, remap indices.
  const remap = new Int32Array(n).fill(-1);
  const outPos = [];
  let outVerts = 0;
  for (let v = 0; v < n; v++) {
    if (!vAlive[v]) continue;
    remap[v] = outVerts++;
    outPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
  }
  const outIdx = [];
  for (let f = 0; f < triCount0; f++) {
    if (!triAlive[f]) continue;
    outIdx.push(remap[tri[f * 3]], remap[tri[f * 3 + 1]], remap[tri[f * 3 + 2]]);
  }
  return {
    positions: new Float32Array(outPos),
    indices: new Uint32Array(outIdx),
    verts: outVerts,
    tris: outIdx.length / 3,
    quadsApprox: Math.round(outIdx.length / 6),
    targetQuads,
    targetTris,
    surface,
    inputVerts: n,
    inputTris,
    collapses,
    blockedEdges,
    degenerateRemoved,
    reachedTarget: outIdx.length / 3 <= targetTris,
  };
}

function triArea2(pos, a, b, c) {
  const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
  const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  return Math.hypot(cx, cy, cz) / 2;
}
function crossNorm(p0, p1, p2) {
  const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return { nx, ny, nz, len: Math.hypot(nx, ny, nz) };
}

// ---------- shape deviation ----------
// Symmetric Hausdorff-ish measure via POINT-TO-TRIANGLE distance on a
// spatial hash grid (both directions: new->original and original->new).
// Distances are in the same units as the input positions (metres for the
// nv2 files). Nearest-vertex distance would be wrong here: a decimated
// mesh's vertices sit ON the original surface but far from any original
// vertex, so vertex distance measures vertex density, not shape error.
// This is a sampled approximation, not an exact surface-to-surface distance.
//
// Grid: each triangle is inserted into every cell its bounding box overlaps
// (small triangles: a few cells), so the expanding-shell search is exact
// with stop rule best <= r*cell. Triangles with a huge bbox go on a short
// "big" list that is checked exhaustively on every query. Cells are nested
// numeric Maps (no string keys) and only the 6 faces of each shell are
// enumerated, so queries stay fast even on 50k-triangle meshes.
export function measureDeviation(origPos, origIdx, newPos, newIdx, options = {}) {
  const maxSamples = options.maxSamples ?? 20000;
  if (!origPos || origPos.length < 3 || !newPos || newPos.length < 3) {
    throw new Error('measureDeviation: both meshes need positions.');
  }
  // Bounding-box diagonal of the original drives the grid cell size.
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < origPos.length; i += 3) {
    minX = Math.min(minX, origPos[i]); maxX = Math.max(maxX, origPos[i]);
    minY = Math.min(minY, origPos[i + 1]); maxY = Math.max(maxY, origPos[i + 1]);
    minZ = Math.min(minZ, origPos[i + 2]); maxZ = Math.max(maxZ, origPos[i + 2]);
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const cell = Math.max(diag / 128, 1e-9);
  const MAX_SPAN = 8; // bbox cells per axis before a triangle counts as "big"

  function buildTriGrid(pos, idx) {
    const grid = new Map(); // cx -> Map<cy, Map<cz, number[]>>
    const big = [];
    const put = (cx, cy, cz, f) => {
      let my = grid.get(cx);
      if (!my) { my = new Map(); grid.set(cx, my); }
      let mz = my.get(cy);
      if (!mz) { mz = new Map(); my.set(cy, mz); }
      let arr = mz.get(cz);
      if (!arr) { arr = []; mz.set(cz, arr); }
      arr.push(f);
    };
    const get = (cx, cy, cz) => grid.get(cx)?.get(cy)?.get(cz);
    const m = idx.length / 3;
    for (let f = 0; f < m; f++) {
      const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
      const xs = [pos[a * 3], pos[b * 3], pos[c * 3]];
      const ys = [pos[a * 3 + 1], pos[b * 3 + 1], pos[c * 3 + 1]];
      const zs = [pos[a * 3 + 2], pos[b * 3 + 2], pos[c * 3 + 2]];
      const x0 = Math.floor(Math.min(...xs) / cell), x1 = Math.floor(Math.max(...xs) / cell);
      const y0 = Math.floor(Math.min(...ys) / cell), y1 = Math.floor(Math.max(...ys) / cell);
      const z0 = Math.floor(Math.min(...zs) / cell), z1 = Math.floor(Math.max(...zs) / cell);
      if (x1 - x0 > MAX_SPAN || y1 - y0 > MAX_SPAN || z1 - z0 > MAX_SPAN) { big.push(f); continue; }
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) for (let cz = z0; cz <= z1; cz++) put(cx, cy, cz, f);
    }
    return { grid, big, get };
  }
  function triDist(pos, idx, f, qx, qy, qz) {
    const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
    return pointTriangleDist(qx, qy, qz,
      pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2],
      pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2],
      pos[c * 3], pos[c * 3 + 1], pos[c * 3 + 2]);
  }
  function nearestTriDist(struct, pos, idx, qx, qy, qz) {
    let best = Infinity;
    for (const f of struct.big) {
      const d = triDist(pos, idx, f, qx, qy, qz);
      if (d < best) best = d;
    }
    const cx = Math.floor(qx / cell), cy = Math.floor(qy / cell), cz = Math.floor(qz / cell);
    const scan = (x, y, z) => {
      const faces = struct.get(x, y, z);
      if (!faces) return;
      for (const f of faces) {
        const d = triDist(pos, idx, f, qx, qy, qz);
        if (d < best) best = d;
      }
    };
    for (let r = 0; r <= 512; r++) {
      if (r === 0) { scan(cx, cy, cz); }
      else {
        // 6 faces of the cube shell at Chebyshev distance r.
        for (let d1 = -r; d1 <= r; d1++) for (let d2 = -r; d2 <= r; d2++) {
          scan(cx + r, cy + d1, cz + d2); scan(cx - r, cy + d1, cz + d2);
          scan(cx + d1, cy + r, cz + d2); scan(cx + d1, cy - r, cz + d2);
          scan(cx + d1, cy + d2, cz + r); scan(cx + d1, cy + d2, cz - r);
        }
      }
      // Any triangle not yet found has its whole bbox at distance >= r*cell.
      if (best <= r * cell) break;
    }
    if (!Number.isFinite(best)) {
      // Fallback (should not happen): brute force over all triangles.
      const m = idx.length / 3;
      for (let f = 0; f < m; f++) {
        const d = triDist(pos, idx, f, qx, qy, qz);
        if (d < best) best = d;
      }
    }
    return best;
  }
  function statsFor(samplePos, gridPos, gridIdx) {
    const struct = buildTriGrid(gridPos, gridIdx);
    const n = samplePos.length / 3;
    const stride = Math.max(1, Math.ceil(n / maxSamples));
    const ds = [];
    for (let v = 0; v < n; v += stride) {
      ds.push(nearestTriDist(struct, gridPos, gridIdx,
        samplePos[v * 3], samplePos[v * 3 + 1], samplePos[v * 3 + 2]));
    }
    ds.sort((a, b) => a - b);
    const mean = ds.reduce((s, d) => s + d, 0) / ds.length;
    return { mean, max: ds[ds.length - 1], p95: ds[Math.floor(ds.length * 0.95)], samples: ds.length };
  }
  const fwd = statsFor(newPos, origPos, origIdx);
  const rev = statsFor(origPos, newPos, newIdx);
  return {
    mean: fwd.mean,
    max: fwd.max,
    p95: fwd.p95,
    samples: fwd.samples,
    reverseMean: rev.mean,
    reverseMax: rev.max,
    reverseP95: rev.p95,
    reverseSamples: rev.samples,
    symmetricMax: Math.max(fwd.max, rev.max),
    symmetricMean: (fwd.mean + rev.mean) / 2,
    note: 'Sampled point-to-triangle distance (Hausdorff-ish approximation), same units as input positions.',
  };
}

// Closest distance from point p to triangle (a, b, c).
// Ericson, Real-Time Collision Detection (closest point on triangle).
function pointTriangleDist(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return Math.hypot(apx, apy, apz);
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return Math.hypot(bpx, bpy, bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return Math.hypot(apx - v * abx, apy - v * aby, apz - v * abz);
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return Math.hypot(cpx, cpy, cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return Math.hypot(apx - w * acx, apy - w * acy, apz - w * acz);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return Math.hypot(bpx - w * (cx - bx), bpy - w * (cy - by), bpz - w * (cz - bz));
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return Math.hypot(apx - abx * v - acx * w, apy - aby * v - acy * w, apz - abz * v - acz * w);
}

// ---------- sharp-edge counting (for the hard-vs-organic test) ----------
// Counts edges whose dihedral angle exceeds `angleDeg` (default 30 deg).
export function countSharpEdges(positions, indices, angleDeg = 30) {
  const n = positions.length / 3;
  const pos = positions;
  const tri = indices;
  const m = tri.length / 3;
  const edgeFaces = new Map(); // key -> [face indices]
  const key = (a, b) => (a < b ? a * n + b : b * n + a);
  for (let f = 0; f < m; f++) {
    const a = tri[f * 3], b = tri[f * 3 + 1], c = tri[f * 3 + 2];
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = key(x, y);
      if (!edgeFaces.has(k)) edgeFaces.set(k, []);
      edgeFaces.get(k).push(f);
    }
  }
  const threshold = (angleDeg * Math.PI) / 180;
  let sharp = 0, total = 0;
  for (const faces of edgeFaces.values()) {
    if (faces.length !== 2) continue;
    total++;
    const f1 = faces[0], f2 = faces[1];
    const n1 = faceNormalOf(pos, tri, f1), n2 = faceNormalOf(pos, tri, f2);
    const cos = clamp(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2], -1, 1);
    if (Math.acos(cos) > threshold) sharp++;
  }
  return { sharp, total, thresholdDeg: angleDeg };
}
function faceNormalOf(pos, tri, f) {
  const a = tri[f * 3], b = tri[f * 3 + 1], c = tri[f * 3 + 2];
  const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
  const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}


