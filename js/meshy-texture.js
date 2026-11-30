// meshy-texture.js — procedural texture + UV island / overlap analysis (pure).
// generateProceduralTexture returns raw RGBA pixels (no canvas needed, so it
// is Node-testable); the page draws the pixels into a canvas and uses it as a
// THREE.CanvasTexture. UV analysis is union-find over triangles in UV space.

function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '#808080');
  const v = m ? parseInt(m[1], 16) : 0x808080;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// opts: { width, height, baseColor, roughnessVar (0..1), detail ('none'|'fabric'|'scales'|'metal'), seed }
export function generateProceduralTexture(opts = {}) {
  const width = opts.width || 256, height = opts.height || 256;
  const base = hexToRgb(opts.baseColor || '#c47b4a');
  const rough = Math.max(0, Math.min(1, opts.roughnessVar ?? 0.35));
  const detail = opts.detail || 'fabric';
  const seed = opts.seed || 1;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const n = hash2(x + seed * 131, y + seed * 57);
      const n2 = hash2(Math.floor(x / 4), Math.floor(y / 4));
      let shade = 0.82 + 0.36 * n; // brightness variation (roughness look)
      if (detail === 'fabric') shade *= 0.94 + 0.12 * ((x + y) % 2 === 0 ? 1 : 0.5);
      if (detail === 'scales') shade *= 0.85 + 0.3 * (Math.sin(x * 0.35) * Math.sin(y * 0.35) > 0 ? 1 : 0.4);
      if (detail === 'metal') shade = 0.7 + 0.6 * n2;
      const roughPx = Math.round(255 * Math.min(1, rough * (0.5 + n)));
      const i = (y * width + x) * 4;
      pixels[i] = Math.min(255, Math.round(base[0] * shade));
      pixels[i + 1] = Math.min(255, Math.round(base[1] * shade));
      pixels[i + 2] = Math.min(255, Math.round(base[2] * shade));
      pixels[i + 3] = roughPx; // alpha channel carries a roughness map
    }
  }
  return { width, height, pixels, baseColor: opts.baseColor || '#c47b4a', roughnessVar: rough, detail };
}

// UV islands: union-find over triangles sharing a UV vertex (exact float key).
// Shared helper returns the island id of every triangle.
export function computeTriIslands(uvs, indices) {
  const triCount = Math.floor(indices.length / 3);
  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  const vertToTri = new Map();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = indices[t * 3 + k];
      const key = `${uvs[vi * 2].toFixed(5)},${uvs[vi * 2 + 1].toFixed(5)}`;
      const prev = vertToTri.get(key);
      if (prev !== undefined) union(prev, t);
      else vertToTri.set(key, t);
    }
  }
  const triIsland = new Int32Array(triCount);
  const roots = new Map();
  let islandCount = 0;
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    if (!roots.has(r)) roots.set(r, islandCount++);
    triIsland[t] = roots.get(r);
  }
  return { triIsland, islandCount };
}

// Returns { islandCount, islands: [{ triCount, area }], totalArea, coverage }.
export function analyzeUVIslands(uvs, indices) {
  const triCount = Math.floor(indices.length / 3);
  const { triIsland, islandCount } = computeTriIslands(uvs, indices);
  const groups = new Map();
  for (let t = 0; t < triCount; t++) {
    const r = triIsland[t];
    const g = groups.get(r) || { triCount: 0, area: 0 };
    g.triCount++;
    const [a, b, c] = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
    const ax = uvs[a * 2], ay = uvs[a * 2 + 1], bx = uvs[b * 2], by = uvs[b * 2 + 1], cx = uvs[c * 2], cy = uvs[c * 2 + 1];
    g.area += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
    groups.set(r, g);
  }
  const islands = [...groups.values()].sort((x, y) => y.triCount - x.triCount);
  const totalArea = islands.reduce((s, g) => s + g.area, 0);
  return { islandCount, islands, totalArea, coverage: Math.min(1, totalArea) };
}

function wrap01(x) {
  // UV = 1 is the edge of UV space, NOT the next tile: a quad spanning
  // [0,1] must keep its 1.0 corner, or it collapses to a degenerate line
  // (wrap01(1) = 0 made every full-range quad vanish from the raster).
  // Only fractional tiling wraps (1.5 -> 0.5, -0.5 -> 0.5).
  let r = x - Math.floor(x);
  if (r === 0 && x !== 0) r = 1;
  return r;
}

function pointInTri(px, py, ax, ay, bx, by, cx, cy) {
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-12) return false;
  const a = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
  const b = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
  const c = 1 - a - b;
  // Inclusive (-1e-9): a centre exactly on an edge still counts. A STRICT
  // test (> 1e-7) was tried and REVERTED: it shrinks every triangle a
  // hair, and at fine grids the union area under-counts enough to report
  // 2,28% false overlap on a clean file. The inclusive test keeps the
  // area number exact (0,00% on NeckFix). Known side effect, heatmap
  // only: two triangles of one quad both claim centres exactly on their
  // shared diagonal, so a synthetic quad shows a few % flagged cells;
  // on real meshes this is ~0,01% (edges almost never pass exactly
  // through a cell centre).
  return a >= -1e-9 && b >= -1e-9 && c >= -1e-9;
}

// UV overlap, measured for real (M4 fix).
//
// The OLD estimator counted vertex hits per 16x16 cell and called a cell
// "overlapped" when >3 vertices landed in it. On any dense real mesh
// (39.753 verts over 256 cells = ~155 verts/cell) EVERY used cell passed
// the threshold, so it always reported ~100% — it measured mesh DENSITY,
// not overlap. That is why the texture check on a real file said 100%.
//
// The NEW estimator rasterizes every UV triangle onto a grid (default
// 256x256) and calls a cell overlapped only when triangles from TWO
// DIFFERENT 3D surface regions cover the same cell centre:
//   - with `positions`: two regions = 3D centroids farther apart than
//     sepEps = max(0.02 m, 2% of bbox diagonal). Dense triangles of the
//     same surface patch have centroids millimetres apart -> NOT flagged.
//   - without `positions` (fallback): two regions = two different UV
//     islands. Weaker: it cannot see mirrored parts whose UVs coincide
//     exactly (they union into one island).
// Degenerate UV triangles (zero UV area) are skipped — they map to a
// point and carry no texture. UVs are wrapped into [0,1) so tiled UVs
// still vote in the right cell.
// A first version of this rewrite (64x64 grid + a centroid fallback so
// sub-cell triangles still voted) ALSO over-reported: 71,5% on NeckFix.
// The fallback let triangles that merely sit NEAR the same cell count as
// overlapping. The cross-check that proved it wrong: union area
// rasterized at 256x256 = 0,509 = summed island area 0,509 -> true area
// overlap 0,000. So the headline number is now AREA-based and the
// centroid fallback is GONE:
//   overlapPct = 100 * max(0, 1 - unionArea / summedArea)
// where summedArea is the exact total UV triangle area and unionArea is
// the UV area covered by >=1 triangle (cell-centre sampling). Triangles
// smaller than a cell that cover no centre simply do not vote; the
// returned `votedTris/triCount` says how much of the mesh the grid
// actually resolved, so low coverage warns the reader instead of
// silently inflating the number.
// Returns { grid (0=unused, 1=single region, 2=overlapped), gridSize,
// overlappedCells, usedCells, cellOverlapPct, overlapPct (area-based),
// unionArea, summedArea, votedTris, triCount,
// method ('3d-separation' | 'island'), sepEps }.
// Honest caveat: mirrored symmetric parts (left/right arm sharing one UV
// region BY DESIGN) ARE genuine UV overlap by this measure — the page
// says so next to the number instead of treating it as a hard error.
export function uvOverlapHeatmap(uvs, indices, gridSize = 256, positions = null) {
  const triCount = Math.floor(indices.length / 3);
  const gs = Math.max(4, Math.min(512, gridSize | 0));
  const summedArea = analyzeUVIslands(uvs, indices).totalArea;
  const use3d = !!positions && positions.length >= 9;
  let sepEps = 0.02;
  if (use3d) {
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (x < mnx) mnx = x; if (x > mxx) mxx = x;
      if (y < mny) mny = y; if (y > mxy) mxy = y;
      if (z < mnz) mnz = z; if (z > mxz) mxz = z;
    }
    const diag = Math.hypot(mxx - mnx, mxy - mny, mxz - mnz);
    if (Number.isFinite(diag) && diag > 0) sepEps = Math.max(0.02, 0.02 * diag);
  }
  const triIsland = use3d ? null : computeTriIslands(uvs, indices).triIsland;
  const n = gs * gs;
  const used = new Uint8Array(n);
  const overlapped = new Uint8Array(n);
  // Per-cell first sample: 3D centroid (use3d) or island id (fallback).
  const first = new Float64Array(n * 3);
  for (let i = 0; i < n * 3; i++) first[i] = NaN;
  const vote = (cell, sx, sy, sz) => {
    used[cell] = 1;
    if (overlapped[cell]) return;
    const o = cell * 3;
    if (Number.isNaN(first[o])) { first[o] = sx; first[o + 1] = sy; first[o + 2] = sz; return; }
    if (use3d) {
      const dx = sx - first[o], dy = sy - first[o + 1], dz = sz - first[o + 2];
      if (dx * dx + dy * dy + dz * dz > sepEps * sepEps) overlapped[cell] = 1;
    } else if (sx !== first[o]) {
      overlapped[cell] = 1;
    }
  };
  let votedTris = 0;
  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3], ib = indices[t * 3 + 1], ic = indices[t * 3 + 2];
    const ax = wrap01(uvs[ia * 2]), ay = wrap01(uvs[ia * 2 + 1]);
    const bx = wrap01(uvs[ib * 2]), by = wrap01(uvs[ib * 2 + 1]);
    const cx = wrap01(uvs[ic * 2]), cy = wrap01(uvs[ic * 2 + 1]);
    // Skip degenerate UV triangles (zero area): they carry no texture.
    if (Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) < 1e-12) continue;
    const minU = Math.min(ax, bx, cx), maxU = Math.max(ax, bx, cx);
    const minV = Math.min(ay, by, cy), maxV = Math.max(ay, by, cy);
    const gx0 = Math.max(0, Math.floor(minU * gs)), gx1 = Math.min(gs - 1, Math.floor(maxU * gs));
    const gy0 = Math.max(0, Math.floor(minV * gs)), gy1 = Math.min(gs - 1, Math.floor(maxV * gs));
    let sx, sy, sz;
    if (use3d) {
      sx = (positions[ia * 3] + positions[ib * 3] + positions[ic * 3]) / 3;
      sy = (positions[ia * 3 + 1] + positions[ib * 3 + 1] + positions[ic * 3 + 1]) / 3;
      sz = (positions[ia * 3 + 2] + positions[ib * 3 + 2] + positions[ic * 3 + 2]) / 3;
    } else {
      sx = triIsland[t]; sy = 0; sz = 0;
    }
    let voted = false;
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        if (pointInTri((gx + 0.5) / gs, (gy + 0.5) / gs, ax, ay, bx, by, cx, cy)) {
          vote(gy * gs + gx, sx, sy, sz);
          voted = true;
        }
      }
    }
    // NO centroid fallback (see header comment): a sub-cell triangle that
    // covers no centre does not vote. Voting by centroid made triangles
    // that merely sit near the same cell count as overlapping.
    if (voted) votedTris++;
  }
  let overlappedCells = 0, usedCells = 0;
  const grid = new Array(n);
  for (let i = 0; i < n; i++) {
    if (used[i]) { usedCells++; grid[i] = overlapped[i] ? 2 : 1; if (overlapped[i]) overlappedCells++; }
    else grid[i] = 0;
  }
  const unionArea = usedCells / n;
  const overlapPct = summedArea > 0 ? 100 * Math.max(0, 1 - unionArea / summedArea) : 0;
  return {
    grid, gridSize: gs, overlappedCells, usedCells,
    cellOverlapPct: usedCells ? 100 * overlappedCells / usedCells : 0,
    overlapPct, unionArea, summedArea, votedTris, triCount,
    method: use3d ? '3d-separation' : 'island', sepEps: use3d ? sepEps : null,
  };
}
