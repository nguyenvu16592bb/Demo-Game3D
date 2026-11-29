// mesh-geometry.js — pure mesh-cleaning geometry (NO three.js import).
// Runs under plain Node as well as in the browser. All functions accept plain
// position/index arrays (Float32Array / Array / Uint16Array / Uint32Array).
// Positions are LOCAL (per-primitive) coordinates, matching what the browser
// app measures on BufferGeometry attributes. One unit = 1 metre.
//
// Measured on the real nv2 files (2026-11-29, see test/test-cleaner.js):
//   nhanvat2_1.glb: 37,613 verts / 50,000 tris, 12,647 duplicate positions
//   (INFO — UV/normal seams, valid, NEVER welded), 23,072 open edges in the
//   Analyzer's raw-index sense, but 0 boundary edges in the Cleaner's
//   welded-topology sense, 1 component (welded topology).
//   Degenerate / zero-area / non-manifold = 0, safe fixes = 0.
//
// ROUND 3 — two different edge counts, do not conflate them:
//   * openEdges (raw): edge used by exactly 1 face counting by VERTEX INDEX.
//     Seam duplicates count as separate edges, so this is large (23,072 on
//     nv2). This is the Analyzer's definition — kept ONLY so the two tools
//     can be compared; the Cleaner never acts on it.
//   * boundaryEdges (topology): edge used by exactly 1 face after merging
//     vertices that share a quantized position (weld tolerance). This is the
//     Mesh Cleaner's definition: a real hole in the surface. 0 on all nv2
//     files. Components / small components / isolated faces are computed on
//     the same welded topology.
//   Duplicate positions are INFO, not an error: they exist because UV/normal
//     seams need split vertices. cleanGeometry() does NOT weld them anymore.

export const DEFAULT_TOLERANCE = 1e-4; // weld tolerance, metres (matches mergeVertices 1e-4)
export const DEFAULT_AREA_EPS = 1e-12; // |cross| below this => zero-area face
export const DEFAULT_SMALL_COMPONENT_MAX_TRIS = 4; // components with < 4 tris are "small"
export const MAX_OVERLAY_PRIMITIVES = 2000; // overlay cap per category (see footer note)

function toArray(a) { return a; }

function quantKey(x, y, z, tol) {
  return `${Math.round(x / tol)},${Math.round(y / tol)},${Math.round(z / tol)}`;
}

// Numeric edge key. Safe while vertCount < ~2.1M (key < 2^53).
function edgeKey(a, b) {
  const lo = a < b ? a : b, hi = a < b ? b : a;
  return lo * 4294967296 + hi;
}

// Map each vertex index to its welded representative: vertices sharing a
// quantized position (tolerance) map to the same representative. Topology
// (boundary edges, non-manifold edges, components) is computed on these
// representatives, never on raw indices — raw indices split seams apart.
function weldedRemap(positions, tol) {
  const map = new Map();
  const n = Math.floor(positions.length / 3);
  const remap = new Int32Array(n);
  let welded = 0;
  for (let i = 0; i < n; i++) {
    const k = quantKey(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], tol);
    let r = map.get(k);
    if (r === undefined) { r = welded++; map.set(k, r); }
    remap[i] = r;
  }
  return { remap, welded };
}

/**
 * Safe fixes the cleaner can apply automatically, from an analyzeGeometry
 * report: drop degenerate + zero-area faces and isolated vertices. Small
 * components only count when options.removeSmallComponents is true (the
 * browser "Xóa mảnh nhỏ" checkbox). Duplicate positions NEVER count —
 * they are INFO (UV/normal seams, valid) and are not welded. Boundary
 * edges and non-manifold edges NEVER count — they need a human decision.
 */
export function countSafeFixes(a, options = {}) {
  const small = options.removeSmallComponents ? (a.smallComponentTris || 0) : 0;
  return (a.degenerateFaces || 0) + (a.zeroAreaFaces || 0)
    + (a.isolatedVerts || 0) + small;
}

function faceList(positions, indices) {
  const n = Math.floor(positions.length / 3);
  const idx = indices
    ? indices
    : Array.from({ length: n }, (_, i) => i);
  const tris = Math.floor(idx.length / 3);
  return { n, idx, tris };
}

function crossLen2(ax, ay, az, bx, by, bz, cx, cy, cz) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
  return Math.hypot(crx, cry, crz);
}

// Union-find over faces (faces sharing an edge belong to one component).
function makeUnionFind(n) {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) { const t = parent[x]; parent[x] = r; x = t; }
    return r;
  };
  return { parent, find, union: (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; } };
}

/**
 * Measure issues in one geometry.
 * options: { tolerance, areaEps, smallComponentMaxTris, uv }
 *   uv: optional flat array of 2 numbers per vertex (for UV-seam detection).
 * Returns counts; uvSeams is null when no uv array is given.
 */
export function analyzeGeometry(positions, indices = null, options = {}) {
  const tol = options.tolerance ?? DEFAULT_TOLERANCE;
  const areaEps = options.areaEps ?? DEFAULT_AREA_EPS;
  const smallMax = options.smallComponentMaxTris ?? DEFAULT_SMALL_COMPONENT_MAX_TRIS;
  const { n, idx, tris } = faceList(positions, indices);

  // Duplicate vertices (quantized by tolerance, first occurrence kept).
  const seen = new Map();
  let duplicateVerts = 0;
  for (let i = 0; i < n; i++) {
    const k = quantKey(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], tol);
    if (seen.has(k)) duplicateVerts++;
    else seen.set(k, i);
  }

  // Welded representatives for topology (see weldedRemap). Raw indices are
  // kept only for the legacy openEdges count (Analyzer's definition).
  const { remap } = weldedRemap(positions, tol);
  const edgeCount = new Map(); // welded-topology edges
  const rawEdgeCount = new Map(); // raw-index edges (Analyzer-style openEdges)
  const used = new Uint8Array(n);
  const kept = new Uint8Array(tris); // 1 = face survives (not degenerate / zero-area)
  let degenerateFaces = 0, zeroAreaFaces = 0;
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (a === b || b === c || a === c) { degenerateFaces++; continue; }
    if (a >= n || b >= n || c >= n) { degenerateFaces++; continue; }
    const cl = crossLen2(
      positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
      positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2],
      positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]);
    if (cl < areaEps) { zeroAreaFaces++; continue; }
    kept[t] = 1;
    used[a] = used[b] = used[c] = 1;
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = edgeKey(x, y);
      rawEdgeCount.set(k, (rawEdgeCount.get(k) || 0) + 1);
    }
    // A face whose welded corners collapse (two corners share a position)
    // has ~zero area and was already dropped above, so welded edges here
    // always have distinct ends.
    for (const [x, y] of [[remap[a], remap[b]], [remap[b], remap[c]], [remap[c], remap[a]]]) {
      const k = edgeKey(x, y);
      edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
    }
  }

  // Boundary edges: welded-topology edges used by exactly 1 kept face.
  // openEdges (legacy): raw-index edges used by exactly 1 kept face — the
  // Analyzer's definition, kept only for comparison, never acted on.
  let boundaryEdges = 0, nonManifoldEdges = 0, openEdges = 0;
  for (const v of edgeCount.values()) {
    if (v === 1) boundaryEdges++;
    else if (v > 2) nonManifoldEdges++;
  }
  for (const v of rawEdgeCount.values()) {
    if (v === 1) openEdges++;
  }

  let isolatedVerts = 0;
  for (let i = 0; i < n; i++) if (!used[i]) isolatedVerts++;

  // Connected components over kept faces (shared WELDED edge => same
  // component). Raw-index components would split the mesh at every seam.
  const uf = makeUnionFind(tris);
  const edgeToFace = new Map();
  for (let t = 0; t < tris; t++) {
    if (!kept[t]) continue;
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    for (const [x, y] of [[remap[a], remap[b]], [remap[b], remap[c]], [remap[c], remap[a]]]) {
      const k = edgeKey(x, y);
      const prev = edgeToFace.get(k);
      if (prev === undefined) edgeToFace.set(k, t);
      else uf.union(t, prev);
    }
  }
  const compSize = new Map();
  for (let t = 0; t < tris; t++) {
    if (!kept[t]) continue;
    const r = uf.find(t);
    compSize.set(r, (compSize.get(r) || 0) + 1);
  }
  const componentSizes = [...compSize.values()].sort((a, b) => b - a);
  let smallComponents = 0, smallComponentTris = 0, isolatedFaces = 0;
  for (const s of componentSizes) {
    if (s < smallMax) { smallComponents++; smallComponentTris += s; }
    if (s === 1) isolatedFaces++;
  }

  // UV seams: one welded position carrying > 1 distinct UV.
  let uvSeams = null, uvSeamVerts = 0;
  if (options.uv) {
    const uv = options.uv;
    const perPos = new Map(); // quant position key -> Set of quant uv keys
    for (let i = 0; i < n; i++) {
      const pk = quantKey(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], tol);
      const uk = `${Math.round(uv[i * 2] / 1e-6)},${Math.round(uv[i * 2 + 1] / 1e-6)}`;
      let set = perPos.get(pk);
      if (!set) { set = new Set(); perPos.set(pk, set); }
      set.add(uk);
    }
    uvSeams = 0;
    for (const set of perPos.values()) {
      if (set.size > 1) { uvSeams++; uvSeamVerts += set.size - 1; }
    }
  }

  const keptTris = tris - degenerateFaces - zeroAreaFaces;
  const report = {
    verts: n, tris, keptTris,
    duplicateVerts, degenerateFaces, zeroAreaFaces,
    nonManifoldEdges, openEdges, boundaryEdges,
    isolatedVerts, isolatedFaces,
    components: componentSizes.length, componentSizes,
    smallComponents, smallComponentTris,
    uvSeams, uvSeamVerts,
    // True when nothing the cleaner can (or should) fix is left.
    // Duplicate positions are INFO (seams), NOT part of "clean".
    clean: degenerateFaces === 0 && zeroAreaFaces === 0
      && nonManifoldEdges === 0 && boundaryEdges === 0 && isolatedVerts === 0
      && smallComponents === 0,
  };
  // Safe fixes the cleaner may apply (duplicates + boundary edges excluded).
  report.safeFixes = countSafeFixes(report, options);
  return report;
}

/**
 * Component id per input triangle (-1 for a dropped degenerate/zero-area face).
 * options: { areaEps, tolerance }.
 * Components are computed on WELDED topology (shared quantized position =>
 * same component), matching analyzeGeometry — raw indices would split the
 * mesh at every UV/normal seam.
 */
export function componentOfFace(positions, indices = null, options = {}) {
  const areaEps = options.areaEps ?? DEFAULT_AREA_EPS;
  const tol = options.tolerance ?? DEFAULT_TOLERANCE;
  const { remap } = weldedRemap(positions, tol);
  const { idx, tris } = faceList(positions, indices);
  const kept = new Uint8Array(tris);
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const cl = crossLen2(
      positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
      positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2],
      positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]);
    if (cl < areaEps) continue;
    kept[t] = 1;
  }
  const uf = makeUnionFind(tris);
  const edgeToFace = new Map();
  for (let t = 0; t < tris; t++) {
    if (!kept[t]) continue;
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    for (const [x, y] of [[remap[a], remap[b]], [remap[b], remap[c]], [remap[c], remap[a]]]) {
      const k = edgeKey(x, y);
      const prev = edgeToFace.get(k);
      if (prev === undefined) edgeToFace.set(k, t);
      else uf.union(t, prev);
    }
  }
  const rootToId = new Map();
  const faceComponent = new Int32Array(tris).fill(-1);
  const sizes = [];
  for (let t = 0; t < tris; t++) {
    if (!kept[t]) continue;
    const r = uf.find(t);
    let id = rootToId.get(r);
    if (id === undefined) { id = sizes.length; rootToId.set(r, id); sizes.push(0); }
    faceComponent[t] = id;
    sizes[id]++;
  }
  return { faceComponent, sizes, count: sizes.length };
}

/**
 * Problem edges/faces for viewport overlays (vertex indices into `positions`).
 * boundaryEdges: welded-topology edges used by exactly 1 face (orange) —
 * the Cleaner's definition; a seam split by duplicate vertices is NOT a
 * boundary. openEdges: the same count on raw indices (Analyzer's
 * definition), kept only for comparison. nonManifoldEdges: > 2 (red).
 * problemFaces: triangle indices that are degenerate or zero-area (red).
 * Boundary pairs use the first raw vertex of each welded representative,
 * so the drawn segment sits on the real surface.
 */
export function findProblemEdges(positions, indices = null, options = {}) {
  const areaEps = options.areaEps ?? DEFAULT_AREA_EPS;
  const tol = options.tolerance ?? DEFAULT_TOLERANCE;
  const { n, idx, tris } = faceList(positions, indices);
  const { remap, welded } = weldedRemap(positions, tol);
  const rep = new Int32Array(welded).fill(-1);
  for (let i = 0; i < n; i++) if (rep[remap[i]] < 0) rep[remap[i]] = i;
  const edgeCount = new Map();
  const edgeVerts = new Map();
  const rawEdgeCount = new Map();
  const rawEdgeVerts = new Map();
  const problemFaces = [];
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (a === b || b === c || a === c) { problemFaces.push(t); continue; }
    const cl = crossLen2(
      positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
      positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2],
      positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]);
    if (cl < areaEps) { problemFaces.push(t); continue; }
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = edgeKey(x, y);
      rawEdgeCount.set(k, (rawEdgeCount.get(k) || 0) + 1);
      if (!rawEdgeVerts.has(k)) rawEdgeVerts.set(k, [x, y]);
    }
    for (const [x, y] of [[remap[a], remap[b]], [remap[b], remap[c]], [remap[c], remap[a]]]) {
      const k = edgeKey(x, y);
      edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
      if (!edgeVerts.has(k)) edgeVerts.set(k, [rep[x], rep[y]]);
    }
  }
  const boundaryEdges = [], openEdges = [], nonManifoldEdges = [];
  for (const [k, v] of edgeCount) {
    if (v === 1) boundaryEdges.push(edgeVerts.get(k));
    else if (v > 2) nonManifoldEdges.push(edgeVerts.get(k));
  }
  for (const [k, v] of rawEdgeCount) {
    if (v === 1) openEdges.push(rawEdgeVerts.get(k));
  }
  return { boundaryEdges, openEdges, nonManifoldEdges, problemFaces };
}

/** Area-weighted vertex normals (same convention as BufferGeometry.computeVertexNormals). */
export function recomputeNormals(positions, indices = null) {
  const { n, idx, tris } = faceList(positions, indices);
  const out = new Float32Array(n * 3);
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
    out[a * 3] += crx; out[a * 3 + 1] += cry; out[a * 3 + 2] += crz;
    out[b * 3] += crx; out[b * 3 + 1] += cry; out[b * 3 + 2] += crz;
    out[c * 3] += crx; out[c * 3 + 1] += cry; out[c * 3 + 2] += crz;
  }
  for (let i = 0; i < n; i++) {
    const l = Math.hypot(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]);
    if (l > 0) { out[i * 3] /= l; out[i * 3 + 1] /= l; out[i * 3 + 2] /= l; }
  }
  return out;
}

/**
 * Clean one geometry. NO WELD (Round 3): duplicate positions are INFO
 * (UV/normal seams, valid) and are preserved exactly — welding them would
 * merge split UVs and break textures. Steps, in order:
 *  1. drop degenerate + zero-area faces,
 *  2. optionally drop small components (< smallComponentMaxTris tris),
 *  3. drop isolated vertices (compaction).
 * Returns { positions: Float32Array, indices: Uint32Array, removed, before, after }.
 * `before`/`after` are full analyzeGeometry reports, so the browser can show
 * measured before/after numbers. Output is always indexed.
 * removed.duplicateVerts is always 0 (nothing is welded).
 */
export function cleanGeometry(positions, indices = null, options = {}) {
  const areaEps = options.areaEps ?? DEFAULT_AREA_EPS;
  const smallMax = options.smallComponentMaxTris ?? DEFAULT_SMALL_COMPONENT_MAX_TRIS;
  const dropSmall = options.removeSmallComponents ?? false;
  const before = analyzeGeometry(positions, indices, options);
  const { n, idx, tris } = faceList(positions, indices);

  // 1. Drop degenerate / zero-area faces (raw indices; a face whose corners
  // share a position has ~zero area and is caught by the area test).
  const keptFaces = [];
  let degenerateFaces = 0, zeroAreaFaces = 0;
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (a === b || b === c || a === c) { degenerateFaces++; continue; }
    const cl = crossLen2(
      positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
      positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2],
      positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]);
    if (cl < areaEps) { zeroAreaFaces++; continue; }
    keptFaces.push([a, b, c]);
  }

  // 2. Optionally drop small components (welded topology, see componentOfFace).
  let smallComponentFaces = 0, smallComponents = 0;
  if (dropSmall && keptFaces.length) {
    const flatIdx = new Uint32Array(keptFaces.length * 3);
    keptFaces.forEach((f, i) => { flatIdx[i * 3] = f[0]; flatIdx[i * 3 + 1] = f[1]; flatIdx[i * 3 + 2] = f[2]; });
    const { faceComponent, sizes } = componentOfFace(positions, flatIdx, options);
    const smallIds = new Set();
    sizes.forEach((s, id) => { if (s < smallMax) smallIds.add(id); });
    smallComponents = smallIds.size;
    if (smallIds.size) {
      const kept2 = [];
      keptFaces.forEach((f, i) => {
        if (smallIds.has(faceComponent[i])) smallComponentFaces++;
        else kept2.push(f);
      });
      keptFaces.length = 0;
      keptFaces.push(...kept2);
    }
  }

  // 3. Compact: drop isolated vertices.
  const used = new Uint8Array(n);
  for (const [a, b, c] of keptFaces) { used[a] = used[b] = used[c] = 1; }
  const compact = new Int32Array(n).fill(-1);
  const outPos = [];
  let isolatedVerts = 0;
  for (let i = 0; i < n; i++) {
    if (!used[i]) { isolatedVerts++; continue; }
    compact[i] = outPos.length / 3;
    outPos.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  }
  const outIdx = new Uint32Array(keptFaces.length * 3);
  keptFaces.forEach((f, i) => {
    outIdx[i * 3] = compact[f[0]]; outIdx[i * 3 + 1] = compact[f[1]]; outIdx[i * 3 + 2] = compact[f[2]];
  });

  const positionsOut = new Float32Array(outPos);
  const removed = {
    duplicateVerts: 0, // never welded (Round 3): duplicates are INFO, preserved
    degenerateFaces, zeroAreaFaces,
    isolatedVerts, smallComponentFaces, smallComponents,
  };
  const after = analyzeGeometry(positionsOut, outIdx, options);
  return { positions: positionsOut, indices: outIdx, removed, before, after };
}

/**
 * Human-readable clean plan from an analysis: one row per issue, with
 * whether the cleaner can fix it automatically. Round 3: duplicate
 * positions are INFO (UV/normal seams, valid — never welded, never counted
 * as a fix), boundary edges are measured on welded topology and are NOT
 * auto-fixed (a real hole needs a human patch), non-manifold edges and UV
 * seams are measured but NOT auto-fixed. Only degenerate / zero-area faces
 * and isolated vertices are safe automatic fixes (small components only
 * when "Xóa mảnh nhỏ" is on — see countSafeFixes).
 */
export function buildCleanPlan(a) {
  const rows = [
    { id: 'duplicates', label: 'Đỉnh trùng vị trí (INFO)', count: a.duplicateVerts, fixable: false, action: 'Chỉ đo — trùng vị trí do UV/normal seams, hợp lệ. KHÔNG hàn, không tính vào sửa an toàn.' },
    { id: 'degenerate', label: 'Tam giác suy biến (đỉnh trùng nhau)', count: a.degenerateFaces, fixable: true, action: 'Xóa mặt' },
    { id: 'zeroArea', label: 'Mặt diện tích 0', count: a.zeroAreaFaces, fixable: true, action: 'Xóa mặt' },
    { id: 'boundaryEdges', label: 'Boundary edges', count: a.boundaryEdges, fixable: false, action: 'Cạnh thuộc đúng 1 tam giác theo topology (đã gộp đỉnh trùng vị trí). Không tự vá — cần vá tay. Lưu ý: Analyzer đếm "open edges" theo chỉ số đỉnh (chưa gộp đỉnh trùng) nên số đó khác số này là bình thường.' },
    { id: 'nonManifold', label: 'Cạnh non-manifold', count: a.nonManifoldEdges, fixable: false, action: 'Không tự sửa — xem tay (đánh dấu đỏ trong viewport)' },
    { id: 'isolatedVerts', label: 'Đỉnh cô lập', count: a.isolatedVerts, fixable: true, action: 'Xóa đỉnh không thuộc mặt nào' },
    { id: 'isolatedFaces', label: 'Mặt cô lập (1 tam giác)', count: a.isolatedFaces, fixable: false, action: 'Chỉ xóa khi bật “Xóa mảnh nhỏ”' },
    { id: 'smallComponents', label: `Mảnh nhỏ (< ${DEFAULT_SMALL_COMPONENT_MAX_TRIS} tam giác)`, count: a.smallComponents, fixable: false, action: 'Chỉ xóa khi bật “Xóa mảnh nhỏ” — mặc định giữ nguyên' },
    { id: 'uvSeams', label: 'Đường nối UV (seam)', count: a.uvSeams ?? 0, fixable: false, action: 'Chỉ đo — hàn đỉnh không gộp UV, seam được giữ để texture không vỡ' },
    { id: 'normals', label: 'Pháp tuyến', count: null, fixable: true, action: 'Tính lại pháp tuyến sau khi làm sạch' },
  ];
  return rows;
}

export { toArray };
