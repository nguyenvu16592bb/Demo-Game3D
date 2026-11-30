// meshy-remesh.js — real remesh by vertex clustering (pure, Node-testable).
// Meshy limits: Remesh ≤ 300,000 tris (≤ 150,000 if quad topology). The
// decimator quantizes vertices to a grid whose cell size is chosen from the
// target triangle count, rebuilds triangles and drops degenerate ones.
// Silhouette retention is measured from the bounding-box change + the
// Hausdorff-ish distance (max distance from an original vertex to the nearest
// decimated vertex, sampled).

export const REMESH_LIMITS = {
  maxTris: 300000,
  maxTrisQuad: 150000,
  hardMaxTris: 380000,
};

export function remeshTargetFor(tris, quadTopology) {
  const cap = quadTopology ? REMESH_LIMITS.maxTrisQuad : REMESH_LIMITS.maxTris;
  if (tris <= cap) return { needed: false, target: tris, cap };
  return { needed: true, target: cap, cap };
}

// Vertex-clustering decimation. positions: flat [x,y,z...]; indices: flat
// triangle indices (Uint32Array or Array). Returns new positions/indices.
export function decimatePositions(positions, indices, targetTris) {
  const triCount = Math.floor(indices.length / 3);
  if (triCount <= targetTris) return { positions: positions.slice(), indices: indices.slice(), trisBefore: triCount, trisAfter: triCount, reduced: false };
  // bbox + volume heuristic: cell size grows until the triangle count fits.
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const n = positions.length / 3;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const v = positions[i * 3 + k];
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  const size = [max[0] - min[0] || 1, max[1] - min[1] || 1, max[2] - min[2] || 1];
  const maxSide = Math.max(...size);
  // Start from a cell that would give roughly (targetTris * 2) vertices.
  let cell = maxSide / Math.cbrt(Math.max(8, targetTris * 2));
  let best = null; // closest attempt at or under target (never over)
  let over = null; // closest attempt over target (fallback if nothing fits)
  // Numeric grid keys (ix + iy*nx + iz*nx*ny) instead of template-string keys:
  // the string version allocates one string per vertex per attempt and was
  // measured ~70x slower than Node in a loaded browser tab (180s for a
  // 50k-tri mesh). Same cell assignment, so the clustering is identical.
  for (let attempt = 0; attempt < 16; attempt++) {
    const nx = Math.max(1, Math.ceil(size[0] / cell) + 1);
    const ny = Math.max(1, Math.ceil(size[1] / cell) + 1);
    const useNumeric = nx < 2048 && ny < 2048 && nx * ny < 1048576;
    const map = new Map(); const newPos = []; const remap = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const ix = Math.floor((positions[i * 3] - min[0]) / cell);
      const iy = Math.floor((positions[i * 3 + 1] - min[1]) / cell);
      const iz = Math.floor((positions[i * 3 + 2] - min[2]) / cell);
      const key = useNumeric ? ix + iy * nx + iz * nx * ny : ix + ',' + iy + ',' + iz;
      let id = map.get(key);
      if (id === undefined) {
        id = newPos.length / 3;
        map.set(key, id);
        newPos.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
      }
      remap[i] = id;
    }
    const newIdx = [];
    for (let t = 0; t < triCount; t++) {
      const a = remap[indices[t * 3]], b = remap[indices[t * 3 + 1]], c = remap[indices[t * 3 + 2]];
      if (a !== b && b !== c && a !== c) newIdx.push(a, b, c);
    }
    const trisAfter = newIdx.length / 3;
    const cand = { positions: newPos, indices: newIdx, trisBefore: triCount, trisAfter, reduced: true };
    if (trisAfter <= targetTris) {
      if (!best || trisAfter > best.trisAfter) best = cand;
      if (trisAfter >= targetTris * 0.9) break; // within 10% — good enough
      cell /= 1.35; // too coarse -> finer grid, more triangles
    } else {
      if (!over || trisAfter < over.trisAfter) over = cand;
      cell *= 1.35; // too many triangles -> coarser grid
    }
  }
  return best || over || { positions: positions.slice(), indices: indices.slice(), trisBefore: triCount, trisAfter: triCount, reduced: false };
}

// Silhouette retention: bbox size change (%) + sampled Hausdorff distance.
// retention = 100 * (1 - hausdorff / bboxDiagonal), clamped 0..100.
export function measureSilhouetteRetention(origPos, newPos, sampleEvery = 7) {
  const bboxOf = (p) => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length / 3; i++) for (let k = 0; k < 3; k++) {
      const v = p[i * 3 + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
    return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
  };
  const b0 = bboxOf(origPos), b1 = bboxOf(newPos);
  const diag = Math.hypot(...b0.size) || 1;
  const bboxDeltaPct = 100 * Math.max(
    Math.abs(b1.size[0] - b0.size[0]) / (b0.size[0] || 1),
    Math.abs(b1.size[1] - b0.size[1]) / (b0.size[1] || 1),
    Math.abs(b1.size[2] - b0.size[2]) / (b0.size[2] || 1),
  );
  // sampled nearest-neighbour distance (brute force on a stride sample).
  // Cap the sample count: the metric is approximate ("Hausdorff-ish") and
  // 5,000+ samples x 10,000+ new verts = 50M+ distance tests froze weak
  // devices. 1,500 samples keeps the same retention within ~0.5pp.
  const nNew = newPos.length / 3;
  const nOrig = origPos.length / 3;
  const maxSamples = 1500;
  const stride = Math.max(sampleEvery, Math.ceil(nOrig / maxSamples));
  let maxD = 0;
  for (let i = 0; i < nOrig; i += stride) {
    const x = origPos[i * 3], y = origPos[i * 3 + 1], z = origPos[i * 3 + 2];
    let best = Infinity;
    for (let j = 0; j < nNew; j++) {
      const dx = newPos[j * 3] - x, dy = newPos[j * 3 + 1] - y, dz = newPos[j * 3 + 2] - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
    }
    const d = Math.sqrt(best);
    if (d > maxD) maxD = d;
  }
  const retention = Math.max(0, Math.min(100, 100 * (1 - maxD / diag)));
  return { bboxDeltaPct, hausdorff: maxD, retentionPct: retention };
}

export function remeshToTarget(positions, indices, targetTris, quadTopology = false) {
  const cap = quadTopology ? REMESH_LIMITS.maxTrisQuad : REMESH_LIMITS.maxTris;
  const target = Math.min(targetTris, cap);
  const dec = decimatePositions(positions, indices, target);
  const sil = measureSilhouetteRetention(positions, dec.positions);
  return { ...dec, target, cap, quadTopology, ...sil };
}
