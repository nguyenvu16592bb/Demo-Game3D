// autogen-budget.js — Auto Gen: pick LOD / texture settings from a budget.
// Pure (no DOM, no THREE). All measurements are proxies, stated honestly:
// the silhouette score compares 6 orthographic occupancy projections of the
// decimated mesh against the original (a shape proxy, NOT a pixel-perfect
// render comparison); the texture quality proxy is the texel-density ratio
// (new texel density / original texel density).
import { decimate, estimateGLBSize } from './lod.js';
import { estimateTextureBytes, texelDensity } from './texture-ops.js';

// Silhouette score 0..1: for 6 orthographic views (+X/-X/+Y/-Y/+Z/-Z),
// rasterize the mesh triangles into an occupancy grid and compare the
// filled-cell sets (IoU per view, min over views). `positions`/`indices`
// are the candidate mesh, `refPositions`/`refIndices` the reference.
// A decimated mesh that keeps the outline scores near 1; a blob scores low.
export function silhouetteScore(positions, indices, refPositions, refIndices, grid = 24) {
  const views = [
    [1, 2], [1, 2], // +/-X project onto YZ
    [0, 2], [0, 2], // +/-Y project onto XZ
    [0, 1], [0, 1], // +/-Z project onto XY
  ];
  const signs = [1, -1, 1, -1, 1, -1];
  let worst = 1;
  for (let v = 0; v < 6; v++) {
    const [a, b] = views[v];
    const s = signs[v];
    const occA = projectOccupancy(positions, indices, a, b, s, grid);
    const occB = projectOccupancy(refPositions, refIndices, a, b, s, grid);
    let inter = 0, union = 0;
    for (let i = 0; i < grid * grid; i++) {
      const x = occA[i], y = occB[i];
      if (x || y) union++;
      if (x && y) inter++;
    }
    const iou = union ? inter / union : 1;
    if (iou < worst) worst = iou;
  }
  return worst;
}

function projectOccupancy(positions, indices, a, b, sign, grid) {
  const occ = new Uint8Array(grid * grid);
  const n = Math.floor(positions.length / 3);
  const pa = (vi) => positions[vi * 3 + a] * sign;
  const pb = (vi) => positions[vi * 3 + b];
  let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
  for (let i = 0; i < n; i++) {
    const va = pa(i), vb = pb(i);
    if (va < minA) minA = va; if (va > maxA) maxA = va;
    if (vb < minB) minB = vb; if (vb > maxB) maxB = vb;
  }
  if (!isFinite(minA) || maxA - minA < 1e-9 || maxB - minB < 1e-9) return occ;
  const cell = (v, mn, mx) => Math.max(0, Math.min(grid - 1, Math.floor(((v - mn) / (mx - mn)) * grid)));
  const tris = indices ? Math.floor(indices.length / 3) : Math.floor(n / 3);
  for (let t = 0; t < tris; t++) {
    const idx = indices ? [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]] : [t * 3, t * 3 + 1, t * 3 + 2];
    const cx = idx.map((vi) => cell(pa(vi), minA, maxA));
    const cy = idx.map((vi) => cell(pb(vi), minB, maxB));
    const x0 = Math.min(...cx), x1 = Math.max(...cx);
    const y0 = Math.min(...cy), y1 = Math.max(...cy);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) occ[y * grid + x] = 1;
  }
  return occ;
}

// One LOD level, evaluated: decimate, measure silhouette, check the
// budget. Shared by the sync and async choosers so they cannot drift.
export function evaluateLODLevel({ keep, decimateTo, refPositions, refIndices, budgetTris, minSilhouette = 0.95 }) {
  const out = decimateTo(keep);
  const sil = silhouetteScore(out.positions, out.indices, refPositions, refIndices);
  const fits = out.triangles <= budgetTris && sil >= minSilhouette;
  return { keep, triangles: out.triangles, silhouette: sil, fits };
}

function pickChosenLOD(tried, budgetTris, minSilhouette) {
  const fitting = tried.filter((t) => t.fits);
  let chosen, reason;
  if (fitting.length) {
    chosen = fitting[fitting.length - 1]; // smallest fitting mesh
    reason = `fits budget ≤ ${budgetTris} tris with silhouette ${chosen.silhouette.toFixed(3)} ≥ ${minSilhouette}`;
  } else {
    chosen = tried[tried.length - 1];
    reason = `budget ≤ ${budgetTris} tris not reachable at silhouette ≥ ${minSilhouette} — smallest tried level returned`;
  }
  return { chosen, reason };
}

// Try LOD keeps (largest first) and pick the SMALLEST mesh that still fits
// the budget AND keeps silhouette >= minSilhouette (default 0.95).
// `decimateTo` is (keep) => {triangles, positions, indices} — the caller
// supplies the real decimator (js/lod.js decimate) so this stays pure.
// Returns {tried: [{keep, triangles, silhouette, fits}], chosen, reason}.
// When nothing fits the budget, the smallest tried level is chosen and the
// reason says the budget was not reachable (never silently overshoots).
export function chooseLODLevel({ triangles, budgetTris, decimateTo, refPositions, refIndices, minSilhouette = 0.95, keeps = [0.9, 0.75, 0.6, 0.5, 0.35, 0.25, 0.15, 0.1] } = {}) {
  const tried = [];
  for (const keep of keeps) {
    tried.push(evaluateLODLevel({ keep, decimateTo, refPositions, refIndices, budgetTris, minSilhouette }));
  }
  const { chosen, reason } = pickChosenLOD(tried, budgetTris, minSilhouette);
  return { tried, chosen, reason, budgetTris, minSilhouette, originalTriangles: triangles };
}

// Async twin: same levels, same choice, but it yields between levels so a
// progress bar can paint real per-level progress, and honours an
// AbortSignal (checked between levels — cancel stops cleanly). The decimated
// geometry of the CHOSEN level is returned as well (chosenGeometry) so the
// caller can apply it without decimating again.
export async function chooseLODLevelAsync({ triangles, budgetTris, decimateTo, refPositions, refIndices, minSilhouette = 0.95, keeps = [0.9, 0.75, 0.6, 0.5, 0.35, 0.25, 0.15, 0.1], onProgress = null, signal = null, yieldFn = null } = {}) {
  const yieldStep = yieldFn || (() => new Promise((r) => setTimeout(r, 0)));
  const tried = [];
  let chosenGeometry = null;
  for (let i = 0; i < keeps.length; i++) {
    if (signal && signal.aborted) throw new Error('cancelled');
    if (onProgress) onProgress(i, keeps.length, `Trying level ${i + 1}/${keeps.length} (keep ${Math.round(keeps[i] * 100)}%)…`, { keep: keeps[i] });
    await yieldStep();
    const out = decimateTo(keeps[i]);
    const sil = silhouetteScore(out.positions, out.indices, refPositions, refIndices);
    const fits = out.triangles <= budgetTris && sil >= minSilhouette;
    tried.push({ keep: keeps[i], triangles: out.triangles, silhouette: sil, fits });
    if (onProgress) onProgress(i + 1, keeps.length, `Level ${i + 1}/${keeps.length}: ${out.triangles.toLocaleString()} tris, silhouette ${(sil * 100).toFixed(1)}%`, { keep: keeps[i], triangles: out.triangles, silhouette: sil });
  }
  const { chosen, reason } = pickChosenLOD(tried, budgetTris, minSilhouette);
  if (chosen) {
    const out = decimateTo(chosen.keep);
    chosenGeometry = { positions: out.positions, indices: out.indices, triangles: out.triangles };
  }
  return { tried, chosen, reason, budgetTris, minSilhouette, originalTriangles: triangles, chosenGeometry };
}

// Convenience wrapper around js/lod.js decimate for a single mesh.
export function decimateToKeep(positions, indices, keep) {
  const origTris = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
  const out = decimate(positions, indices, Math.max(4, Math.round(origTris * keep)));
  return { triangles: out.triangles, positions: out.positions, indices: out.indices };
}

// Pick the smallest texture setting that fits the byte budget while the
// texel-density quality proxy stays >= minQuality (default 0.95).
// `textures`: [{width, height, format, quality}] (current settings, one
// entry per embedded texture). Tries maxDim (no larger than the biggest
// texture, so no duplicate no-op resizes) x format webp/jpg/png x quality
// 0.85/0.6. Returns {tried, chosen, reason} where chosen = {maxDim,
// format, quality, estBytes, qualityProxy}.
// NOTE: estimateTextureBytes returns an OBJECT ({estimatedBytes, ...}),
// not a number; and its factor map keys the JPEG format as 'jpg'.
// The quality proxy is the texel-density ratio (linear in maxDim), so a
// downscale to half resolution measures as quality 0.5 — at minQuality
// 0.95 the chooser therefore keeps (near-)full resolution and saves bytes
// through format/quality instead. That is the honest reading of the proxy.
export function chooseTextureSetting({ textures, budgetBytes, minQuality = 0.95 } = {}) {
  const maxTex = Math.max(1, ...(textures || []).map((t) => Math.max(t.width, t.height)));
  const maxDims = [2048, 1024, 512, 256].filter((d) => d <= maxTex);
  if (!maxDims.includes(maxTex)) maxDims.unshift(maxTex);
  const combos = [];
  for (const maxDim of maxDims) {
    for (const [format, quality] of [['webp', 0.85], ['webp', 0.6], ['jpg', 0.85], ['jpg', 0.6], ['png', 0.85]]) {
      combos.push({ maxDim, format, quality });
    }
  }
  const tried = [];
  for (const c of combos) {
    let estBytes = 0;
    let qualityProxy = 0;
    for (const t of textures || []) {
      const scale = Math.min(1, c.maxDim / Math.max(t.width, t.height));
      const w = Math.max(1, Math.round(t.width * scale));
      const h = Math.max(1, Math.round(t.height * scale));
      const est = estimateTextureBytes(w, h, c.format, c.quality);
      estBytes += est ? est.estimatedBytes : 0;
      qualityProxy += texelDensity(1, 1, Math.max(w, h)) / Math.max(texelDensity(1, 1, Math.max(t.width, t.height)), 1e-9);
    }
    qualityProxy = (textures && textures.length) ? qualityProxy / textures.length : 1;
    const fits = estBytes <= budgetBytes && qualityProxy >= minQuality;
    tried.push({ ...c, estBytes, qualityProxy, fits });
  }
  const fitting = tried.filter((t) => t.fits);
  let chosen, reason;
  if (fitting.length) {
    chosen = fitting[fitting.length - 1];
    reason = `fits budget ≤ ${budgetBytes} B with quality proxy ${chosen.qualityProxy.toFixed(3)} ≥ ${minQuality}`;
  } else {
    chosen = tried[tried.length - 1];
    reason = `budget ≤ ${budgetBytes} B not reachable at quality ≥ ${minQuality} — smallest tried setting returned`;
  }
  return { tried, chosen, reason, budgetBytes, minQuality };
}

// GLB byte estimate for a decimated mesh (same estimator the LOD tool uses).
export function estimateDecimatedGLB({ triangles, vertices, hasSkin = false }) {
  return estimateGLBSize({ triangles, vertices, hasNormals: true, hasUVs: true, hasSkin, jsonBytes: 4096 });
}
