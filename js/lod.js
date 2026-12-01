// lod.js — LOD Generator: pure edge-collapse mesh decimation.
// No dependencies, no 'three' import: runs under plain Node AND in the
// browser. Works on plain position/index arrays plus optional per-vertex
// attributes (normal, uv, skinIndex, skinWeight, ...) which are carried
// along by vertex — the kept vertex keeps its own attribute values, so
// materials, UVs and skin weights stay valid on the decimated mesh.
//
// Algorithm: shortest-edge-first edge collapse with a lazy binary heap.
// Each collapse merges one endpoint into the midpoint of the edge, drops
// the triangles that become degenerate, and re-queues the new edges.
// Stops when the live triangle count reaches the target (or the heap runs
// out of collapsible edges). Costs are plain edge lengths, so the result
// is deterministic; stale heap entries are skipped lazily, which makes the
// ordering approximate but keeps the code small and fast enough for
// ~50k-triangle meshes (a few seconds in Node, a few seconds in-browser).
//
// Honest limits:
// - No quadric error metric: collapse order is by edge length only, so
//   thin features (fingers, robe hems) can lose detail faster than a
//   quadric-based decimator would lose it. Compare the preview.
// - Attributes are carried, never re-interpolated: a kept vertex keeps
//   exactly one source vertex's normal/uv/weights (no blending).
// - Morph targets are NOT carried (a mesh with morphs decimates its base
//   shape only) and multi-primitive meshes are decimated per primitive.
// - Non-manifold input is handled defensively (degenerate triangles are
//   dropped), but the output is only as clean as the input.
// - SKINNED input is ACCEPTED: decimation works on geometry only
//   (positions/indices); skin attributes, when present, are carried
//   along by vertex as intermediate data, and the app (js/lod-app.js)
//   strips skin + skeleton when exporting, so the exported file is a
//   static GLB. Per user decision 2026-11-29 this deliberately goes
//   beyond the real 3DLabTools LOD Generator, which REFUSES skinned
//   meshes — see js/skinned.js. Do NOT re-add a refusal here.

export const DEFAULT_LEVELS = [
  { name: 'LOD1', keep: 0.50 },
  { name: 'LOD2', keep: 0.25 },
  { name: 'LOD3', keep: 0.10 },
];

// ---------- shape deviation per LOD level (A3-1, 2026-11-30) ----------
// Reuses measureDeviation from js/retopology.js (READ-ONLY use — this file
// never edits retopology.js): sampled point-to-triangle distance, symmetric
// (both directions). Percentages are relative to the model height so levels
// of different models are comparable. Validation thresholds were calibrated
// on nhanvat2_1.glb / nhanvat2_Rigged.glb (height 1.0 m): LOD1 mean
// 0.0045% / p95 0.033%, LOD2 0.016% / 0.090%, LOD3 0.038% / 0.169% —
// all far inside the thresholds below, so a FAIL here means the decimator
// genuinely damaged the shape, not a tight threshold.
import { measureDeviation } from './retopology.js';
export const DEVIATION_MEAN_PCT_MAX = 0.1; // mean deviation, % of height
export const DEVIATION_P95_PCT_MAX = 0.5; // p95 deviation, % of height
export function measureLODDeviation(origPositions, origIndices, newPositions, newIndices, height, options = {}) {
  const dev = measureDeviation(origPositions, origIndices, newPositions, newIndices, options);
  const h = height > 0 ? height : 1;
  const meanPct = (100 * dev.symmetricMean) / h;
  const p95Pct = (100 * Math.max(dev.p95, dev.reverseP95)) / h;
  const maxPct = (100 * dev.symmetricMax) / h;
  const pass = dev.symmetricMean / h * 100 <= DEVIATION_MEAN_PCT_MAX && p95Pct <= DEVIATION_P95_PCT_MAX;
  return { ...dev, height: h, meanPct, p95Pct, maxPct,
    validation: pass ? 'pass' : 'fail',
    validationNote: pass
      ? `Lệch trung bình ${meanPct.toFixed(3)}% chiều cao, p95 ${p95Pct.toFixed(3)}% — trong ngưỡng (trung bình ≤ ${DEVIATION_MEAN_PCT_MAX}%, p95 ≤ ${DEVIATION_P95_PCT_MAX}%).`
      : `Lệch vượt ngưỡng: trung bình ${meanPct.toFixed(3)}% (giới hạn ${DEVIATION_MEAN_PCT_MAX}%), p95 ${p95Pct.toFixed(3)}% (giới hạn ${DEVIATION_P95_PCT_MAX}%) — kiểm tra lại preview trước khi xuất.`,
  };
}

// Suggest reduction levels from the size of the model, per the observed
// 3DLabTools dialog: "LOD1, LOD2, LOD3, đề xuất theo kích thước mô hình."
// Big meshes can afford the aggressive 50/25/10 default; small meshes get
// gentler keeps so LOD3 does not collapse to a blob.
export function suggestLevels({ triangles, sizeBytes = 0 } = {}) {
  const tris = triangles || 0;
  if (tris >= 20000 || sizeBytes >= 2_000_000) {
    return [
      { name: 'LOD1', keep: 0.50 },
      { name: 'LOD2', keep: 0.25 },
      { name: 'LOD3', keep: 0.10 },
    ];
  }
  if (tris >= 5000) {
    return [
      { name: 'LOD1', keep: 0.60 },
      { name: 'LOD2', keep: 0.35 },
      { name: 'LOD3', keep: 0.15 },
    ];
  }
  return [
    { name: 'LOD1', keep: 0.70 },
    { name: 'LOD2', keep: 0.50 },
    { name: 'LOD3', keep: 0.30 },
  ];
}

// Rough GLB byte estimate for one decimated mesh: JSON chunk + BIN chunk
// (positions f32x3, normals f32x3, uvs f32x2, skin JOINTS u16x4 +
// WEIGHTS f32x4, indices u16/u32 by vertex count). Used for the results
// table only — the real exported file is measured by the browser app.
export function estimateGLBSize({ triangles, vertices, hasNormals = true, hasUVs = true, hasSkin = false, jsonBytes = 4096 } = {}) {
  const idxBytes = vertices > 65535 ? 4 : 2;
  let bytes = jsonBytes + vertices * 12; // POSITION f32 x3
  if (hasNormals) bytes += vertices * 12;
  if (hasUVs) bytes += vertices * 8;
  if (hasSkin) bytes += vertices * (8 + 16);
  bytes += triangles * 3 * idxBytes;
  return bytes;
}

export function formatBytes(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} MB`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)} KB`;
  return `${n} B`;
}

// ---------- tiny binary heap of [cost, a, b], smallest cost first ----------
class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function toFloat32Array(arr) {
  if (arr instanceof Float32Array) return arr;
  return new Float32Array(arr);
}
function toUint32Array(arr) {
  if (arr instanceof Uint32Array) return arr;
  return new Uint32Array(arr);
}

// Decimate one indexed triangle mesh to at most targetTriangles.
// positions: Float32Array (or plain array) of length 3*N.
// indices: Uint32Array (or plain array) of length 3*T, or null/undefined
//   for non-indexed input (sequential triangles).
// options.attributes: { name: { array, itemSize } } — per-vertex data
//   carried along by vertex (e.g. normal/uv/skinIndex/skinWeight).
// Returns { positions, indices, triangles, vertices, collapsed,
//   originalTriangles, originalVertices, keptFraction, attributes }.
// positions/indices are fresh typed arrays; attributes are fresh arrays
// of the same constructor as the input attribute arrays.
export function decimate(positions, indices, targetTriangles, options = {}) {
  const pos = toFloat32Array(positions).slice();
  const vertCount = Math.floor(pos.length / 3);
  if (vertCount === 0) {
    return { positions: new Float32Array(0), indices: new Uint32Array(0), triangles: 0, vertices: 0,
      collapsed: 0, originalTriangles: 0, originalVertices: 0, keptFraction: 1, attributes: {} };
  }
  const idx = indices ? toUint32Array(indices).slice()
    : new Uint32Array(vertCount).map((_, i) => i);
  const triCount = Math.floor(idx.length / 3);
  const target = Math.max(0, Math.floor(targetTriangles || 0));
  const attrs = options.attributes || {};

  // Target already met: return a copy (compaction still drops unused /
  // degenerate triangles so the result is always clean).
  if (target >= triCount) {
    return compact(pos, idx, triCount, attrs, 0, triCount, vertCount);
  }

  const tri = new Int32Array(idx); // flat, mutable
  const alive = new Uint8Array(triCount).fill(1);
  const vertAlive = new Uint8Array(vertCount).fill(1);
  const vertTris = new Array(vertCount);
  const neighbors = new Array(vertCount);
  for (let v = 0; v < vertCount; v++) { vertTris[v] = new Set(); neighbors[v] = new Set(); }
  let liveTris = triCount;
  for (let t = 0; t < triCount; t++) {
    const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
    if (a === b || b === c || c === a || a >= vertCount || b >= vertCount || c >= vertCount) {
      alive[t] = 0; liveTris--; continue; // pre-existing degenerate / out of range
    }
    vertTris[a].add(t); vertTris[b].add(t); vertTris[c].add(t);
    neighbors[a].add(b); neighbors[a].add(c);
    neighbors[b].add(a); neighbors[b].add(c);
    neighbors[c].add(a); neighbors[c].add(b);
  }

  const edgeLen = (a, b) => {
    const dx = pos[a * 3] - pos[b * 3], dy = pos[a * 3 + 1] - pos[b * 3 + 1], dz = pos[a * 3 + 2] - pos[b * 3 + 2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };
  const heap = new MinHeap();
  for (let v = 0; v < vertCount; v++) {
    for (const n of neighbors[v]) if (v < n) heap.push([edgeLen(v, n), v, n]);
  }

  let collapsed = 0;
  while (liveTris > target && heap.size) {
    const [, a, b] = heap.pop();
    if (!vertAlive[a] || !vertAlive[b]) continue; // stale: endpoint merged away
    if (!neighbors[a].has(b)) continue; // stale: edge no longer exists
    // Collapse b into a, at the edge midpoint.
    pos[a * 3] = (pos[a * 3] + pos[b * 3]) / 2;
    pos[a * 3 + 1] = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2;
    pos[a * 3 + 2] = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2;
    vertAlive[b] = 0;
    collapsed++;
    for (const t of [...vertTris[b]]) {
      if (!alive[t]) continue;
      const i0 = t * 3;
      const hasA = tri[i0] === a || tri[i0 + 1] === a || tri[i0 + 2] === a;
      if (hasA) {
        alive[t] = 0; liveTris--;
        for (let k = 0; k < 3; k++) { const v = tri[i0 + k]; if (v !== b) vertTris[v].delete(t); }
      } else {
        for (let k = 0; k < 3; k++) if (tri[i0 + k] === b) tri[i0 + k] = a;
        vertTris[a].add(t);
      }
    }
    vertTris[b].clear();
    for (const n of [...neighbors[b]]) {
      if (n === a) continue;
      neighbors[n].delete(b);
      neighbors[n].add(a);
      neighbors[a].add(n);
      heap.push([edgeLen(a, n), Math.min(a, n), Math.max(a, n)]);
    }
    neighbors[b].clear();
    neighbors[a].delete(b);
  }

  return compact(pos, tri, triCount, attrs, collapsed, liveTris, vertCount, alive);
}

// Compact live triangles: drop unused vertices, remap indices, drop exact
// duplicate triangles, carry attributes. `tri` may be Int32Array with an
// `alive` mask (decimation path) or a plain index array with alive=null
// (copy path, where every non-degenerate triangle is live).
function compact(pos, tri, triCount, attrs, collapsed, liveTris, vertCount, alive = null) {
  const used = new Uint8Array(vertCount);
  let kept = 0;
  for (let t = 0; t < triCount; t++) {
    if (alive && !alive[t]) continue;
    const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
    if (a === b || b === c || c === a) continue;
    used[a] = 1; used[b] = 1; used[c] = 1;
    kept++;
  }
  const remap = new Int32Array(vertCount).fill(-1);
  let newVerts = 0;
  for (let v = 0; v < vertCount; v++) if (used[v]) remap[v] = newVerts++;
  const newPos = new Float32Array(newVerts * 3);
  for (let v = 0; v < vertCount; v++) {
    const nv = remap[v];
    if (nv < 0) continue;
    newPos[nv * 3] = pos[v * 3]; newPos[nv * 3 + 1] = pos[v * 3 + 1]; newPos[nv * 3 + 2] = pos[v * 3 + 2];
  }
  const newAttrs = {};
  for (const [name, attr] of Object.entries(attrs)) {
    const src = attr.array, itemSize = attr.itemSize || 1;
    const out = new src.constructor(newVerts * itemSize);
    for (let v = 0; v < vertCount; v++) {
      const nv = remap[v];
      if (nv < 0) continue;
      for (let k = 0; k < itemSize; k++) out[nv * itemSize + k] = src[v * itemSize + k];
    }
    newAttrs[name] = { array: out, itemSize };
  }
  const seen = new Set();
  const newIdx = new Uint32Array(kept * 3);
  let newTris = 0;
  for (let t = 0; t < triCount; t++) {
    if (alive && !alive[t]) continue;
    const a = remap[tri[t * 3]], b = remap[tri[t * 3 + 1]], c = remap[tri[t * 3 + 2]];
    if (a < 0 || b < 0 || c < 0 || a === b || b === c || c === a) continue;
    // Canonical key for exact-duplicate detection (same 3 vertices);
    // the stored triangle keeps its ORIGINAL winding order.
    const s = [a, b, c].sort((x, y) => x - y);
    const key = `${s[0]},${s[1]},${s[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    newIdx[newTris * 3] = a; newIdx[newTris * 3 + 1] = b; newIdx[newTris * 3 + 2] = c;
    newTris++;
  }
  return {
    positions: newPos,
    indices: newIdx.slice(0, newTris * 3),
    triangles: newTris,
    vertices: newVerts,
    collapsed,
    originalTriangles: triCount,
    originalVertices: vertCount,
    keptFraction: triCount ? newTris / triCount : 1,
    attributes: newAttrs,
  };
}

// Generate all LOD levels from the ORIGINAL mesh (each level is decimated
// from the original, not chained — "% được giữ so với lưới gốc").
// levels: [{ name, keep }] with keep = fraction of triangles to keep.
// options: same as decimate (attributes, ...) plus hasNormals/hasUVs/
// hasSkin for the size estimate (inferred from attributes when omitted).
// Skinned input is accepted like static input (see the header note).
export function generateLODs(positions, indices, levels = DEFAULT_LEVELS, options = {}) {
  const origTris = Math.floor((indices ? indices.length : positions.length) / 3);
  const attrs = options.attributes || {};
  const hasNormals = options.hasNormals !== undefined ? options.hasNormals : !!attrs.normal;
  const hasUVs = options.hasUVs !== undefined ? options.hasUVs : !!attrs.uv;
  const hasSkin = options.hasSkin !== undefined ? options.hasSkin : !!(attrs.skinIndex || attrs.skinWeight);
  return levels.map((lv) => {
    const target = Math.max(4, Math.round(origTris * lv.keep));
    const d = decimate(positions, indices, target, options);
    return {
      name: lv.name,
      keep: lv.keep,
      targetTriangles: target,
      ...d,
      reductionPct: origTris ? 100 * (1 - d.triangles / origTris) : 0,
      keptPct: origTris ? 100 * (d.triangles / origTris) : 100,
      estimatedBytes: estimateGLBSize({ triangles: d.triangles, vertices: d.vertices, hasNormals, hasUVs, hasSkin }),
    };
  });
}
