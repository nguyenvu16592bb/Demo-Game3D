// basicrig-weights.js — Automatic Weights, Blender "Bone Heat" style
// (pure: no THREE, no DOM). Used by the Basic Rig page (tools/basicrig.html)
// for Step 3 (Parenting) and Step 4 (Weight Paint).
//
// WHAT THIS IS: an approximation of Blender's Armature Deform / With
// Automatic Weights (Bone Heat algorithm), written from the documented
// behaviour — weight of a vertex for a bone falls smoothly with its
// distance to that bone's SEGMENT, so a vertex at the elbow is shared
// between the upper-arm and fore-arm bones and bends naturally. It is NOT
// Blender's exact heat-diffusion solver (that needs a voxel grid + linear
// solve); the docs and the UI say so. Compared in the harness against the
// repo's nearest-bone skinWeights() (js/rig.js) — see test/test-basicrig.js.
//
// ALGORITHM:
//   1. For every vertex, distance d to every bone segment (distPointSegment).
//   2. Raw weight w = exp(-(d / sigma)^2) — Gaussian falloff, sigma scales
//      with the character height (default 0.08 * height). Bones far away
//      contribute ~0, nearby bones dominate, and the falloff is smooth.
//   3. Keep the top MAX_BONES (4) per vertex, normalise so the sum is 1.
//   4. Laplacian smoothing (N passes, default 3): each vertex averages its
//      weights with its triangle neighbours, then re-normalises. This is
//      what removes the crease at joints (the "Smooth" brush does the same
//      locally in Weight Paint).
//   5. Vertices with no bone within the falloff get the single nearest bone
//      at weight 1 (never left unweighted — unweighted is always 0).
//
// INPUTS: positions = [[x,y,z], ...] (or a flat Float32Array/number[]),
// segments = [{ a: [x,y,z], b: [x,y,z] }] (one per bone, index = bone id),
// indices = triangle indices (flat array, optional — without it no
// smoothing is possible and the result is the raw falloff).
// OUTPUT: { weights: [[{ bone, w }], ...], unweighted, maxDev, sigma, passes }

import { distPointSegment } from './rig.js';

export const MAX_BONES_PER_VERTEX = 4;

export function toVec3Array(positions) {
  if (Array.isArray(positions) && positions.length && Array.isArray(positions[0])) {
    return positions;
  }
  const flat = positions;
  const out = new Array(Math.floor(flat.length / 3));
  for (let i = 0; i < out.length; i++) {
    out[i] = [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]];
  }
  return out;
}

// Build vertex adjacency from triangle indices (for Laplacian smoothing).
// Returns an array of neighbour-index arrays, one per vertex.
export function buildAdjacency(indices, vertCount) {
  const adj = new Array(vertCount);
  for (let i = 0; i < vertCount; i++) adj[i] = new Set();
  if (!indices) return adj.map(() => []);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    if (a >= vertCount || b >= vertCount || c >= vertCount) continue;
    adj[a].add(b); adj[a].add(c);
    adj[b].add(a); adj[b].add(c);
    adj[c].add(a); adj[c].add(b);
  }
  return adj.map((s) => [...s]);
}

// Normalise one vertex's weight list (top 4 kept, sum exactly 1).
// Mutates nothing: returns a new sorted list.
export function normalizeVertexWeights(list, maxBones = MAX_BONES_PER_VERTEX) {
  const sorted = [...list].filter((e) => e.w > 0).sort((x, y) => y.w - x.w)
    .slice(0, maxBones);
  const sum = sorted.reduce((s, e) => s + e.w, 0);
  if (sum <= 0) return [];
  return sorted.map((e) => ({ bone: e.bone, w: e.w / sum }));
}

export function normalizeWeights(weights, maxBones = MAX_BONES_PER_VERTEX) {
  return weights.map((w) => normalizeVertexWeights(w, maxBones));
}

// One Laplacian smoothing step for a single vertex (shared by the sync and
// the chunked paths — the chunked path computes output ranges independently,
// which is correct because each output only reads the INPUT weights array).
function smoothOneVertex(weights, adjacency, v) {
  const nb = adjacency[v] || [];
  if (!nb.length) return weights[v];
  const acc = new Map();
  const addMap = (list, f) => {
    for (const e of list) acc.set(e.bone, (acc.get(e.bone) || 0) + e.w * f);
  };
  addMap(weights[v], 1);
  for (const u of nb) addMap(weights[u], 1);
  const total = 1 + nb.length;
  return normalizeVertexWeights(
    [...acc.entries()].map(([bone, w]) => ({ bone, w: w / total })));
}

// One Laplacian smoothing pass over the weight maps.
// weights: [[{bone, w}]]; adjacency: neighbour lists from buildAdjacency.
export function smoothWeightsOnce(weights, adjacency) {
  const n = weights.length;
  const out = new Array(n);
  for (let v = 0; v < n; v++) out[v] = smoothOneVertex(weights, adjacency, v);
  return out;
}

// Main entry: Bone Heat automatic weights.
export function boneHeatWeights(positions, segments, indices = null, opts = {}) {
  const verts = toVec3Array(positions);
  const height = opts.height || 1;
  const sigma = opts.sigma != null ? opts.sigma : 0.08 * height;
  const passes = opts.passes != null ? opts.passes : 3;
  const maxBones = opts.maxBones || MAX_BONES_PER_VERTEX;
  const s2 = sigma * sigma;
  let weights = new Array(verts.length);
  let unweighted = 0;
  for (let vi = 0; vi < verts.length; vi++) {
    const v = verts[vi];
    const scored = [];
    let best = -1, bestD = Infinity;
    for (let si = 0; si < segments.length; si++) {
      const s = segments[si];
      const d = distPointSegment(v, s.a, s.b);
      if (d < bestD) { bestD = d; best = si; }
      const w = Math.exp(-(d * d) / s2);
      if (w > 1e-4) scored.push({ bone: si, w });
    }
    let list = normalizeVertexWeights(scored, maxBones);
    if (!list.length) {
      // No bone within the falloff: fall back to the single nearest bone.
      list = [{ bone: best, w: 1 }];
      unweighted++;
    }
    weights[vi] = list;
  }
  let adjacency = null;
  if (indices && passes > 0) {
    adjacency = buildAdjacency(indices, verts.length);
    for (let p = 0; p < passes; p++) weights = smoothWeightsOnce(weights, adjacency);
  }
  let maxDev = 0;
  for (const w of weights) {
    const sum = w.reduce((s, e) => s + e.w, 0);
    maxDev = Math.max(maxDev, Math.abs(sum - 1));
  }
  return { weights, unweighted, maxDev, sigma, passes, vertCount: verts.length };
}

// Chunked (async) version of boneHeatWeights — same math, same result.
// Work is split into batches (default 4000 vertices) with a macrotask yield
// (setTimeout 0) between them, so the page stays responsive and the Cancel
// button's click handler can run between batches. opts:
//   onProgress({ done, total, phase }) — phase is 'start' | 'falloff' |
//     'smooth' | 'done'; done is monotonic, total = verts + verts*passes.
//   isCancelled() — checked between batches; when true the function returns
//     { cancelled: true, done, total } and the caller must discard the
//     partial work (the page applies nothing on cancel).
// Returns the same shape as boneHeatWeights, plus { cancelled, done, total }.
const sleep0 = () => new Promise((r) => setTimeout(r, 0));
export async function boneHeatWeightsChunked(positions, segments, indices = null, opts = {}) {
  const verts = toVec3Array(positions);
  const height = opts.height || 1;
  const sigma = opts.sigma != null ? opts.sigma : 0.08 * height;
  const passes = opts.passes != null ? opts.passes : 3;
  const maxBones = opts.maxBones || MAX_BONES_PER_VERTEX;
  const batch = opts.batch || 4000;
  const onProgress = opts.onProgress || null;
  const isCancelled = opts.isCancelled || (() => false);
  const s2 = sigma * sigma;
  const n = verts.length;
  const smoothTotal = indices && passes > 0 ? n * passes : 0;
  const total = n + smoothTotal;
  let done = 0;
  const report = (phase) => { if (onProgress) onProgress({ done, total, phase }); };
  report('start');
  // Phase 1: raw Gaussian falloff, in vertex batches.
  let weights = new Array(n);
  let unweighted = 0;
  for (let start = 0; start < n; start += batch) {
    if (isCancelled()) return { cancelled: true, done, total };
    const end = Math.min(n, start + batch);
    for (let vi = start; vi < end; vi++) {
      const v = verts[vi];
      const scored = [];
      let best = -1, bestD = Infinity;
      for (let si = 0; si < segments.length; si++) {
        const s = segments[si];
        const d = distPointSegment(v, s.a, s.b);
        if (d < bestD) { bestD = d; best = si; }
        const w = Math.exp(-(d * d) / s2);
        if (w > 1e-4) scored.push({ bone: si, w });
      }
      let list = normalizeVertexWeights(scored, maxBones);
      if (!list.length) {
        list = [{ bone: best, w: 1 }];
        unweighted++;
      }
      weights[vi] = list;
    }
    done = end;
    report('falloff');
    await sleep0();
  }
  // Phase 2: Laplacian smoothing passes, chunked by output vertex range.
  if (indices && passes > 0) {
    const adjacency = buildAdjacency(indices, n);
    for (let p = 0; p < passes; p++) {
      if (isCancelled()) return { cancelled: true, done, total };
      const out = new Array(n);
      for (let start = 0; start < n; start += batch) {
        if (isCancelled()) return { cancelled: true, done, total };
        const end = Math.min(n, start + batch);
        for (let v = start; v < end; v++) out[v] = smoothOneVertex(weights, adjacency, v);
        done += end - start;
        report('smooth');
        await sleep0();
      }
      weights = out;
    }
  }
  let maxDev = 0;
  for (const w of weights) {
    const sum = w.reduce((s, e) => s + e.w, 0);
    maxDev = Math.max(maxDev, Math.abs(sum - 1));
  }
  report('done');
  return { weights, unweighted, maxDev, sigma, passes, vertCount: n, cancelled: false, done, total };
}

// Weight Paint helpers (Step 4). All pure, operating on the same
// [[{bone, w}]] shape boneHeatWeights returns.

// Add `delta` to `bone`'s weight on the given vertex indices (clamped
// 0..1), then re-normalise each touched vertex. Positive delta = Add brush
// (red), negative = Subtract brush (blue). Returns a NEW weights array
// (the input is not mutated).
export function paintWeights(weights, vertIndices, bone, delta) {
  const out = weights.slice();
  for (const vi of vertIndices) {
    if (vi < 0 || vi >= weights.length) continue;
    const cur = weights[vi].map((e) => ({ ...e }));
    const entry = cur.find((e) => e.bone === bone);
    if (entry) entry.w = Math.max(0, Math.min(1, entry.w + delta));
    else if (delta > 0) cur.push({ bone, w: Math.min(1, delta) });
    out[vi] = normalizeVertexWeights(cur);
  }
  return out;
}

// Smooth brush: replace each listed vertex's weights with the average of
// itself + its neighbours (one Laplacian step, local).
export function smoothPaintWeights(weights, vertIndices, adjacency) {
  const out = weights.slice();
  for (const vi of vertIndices) {
    const nb = (adjacency[vi] || []).filter((u) => u >= 0 && u < weights.length);
    if (!nb.length) continue;
    const acc = new Map();
    const addMap = (list, f) => {
      for (const e of list) acc.set(e.bone, (acc.get(e.bone) || 0) + e.w * f);
    };
    addMap(weights[vi], 1);
    for (const u of nb) addMap(weights[u], 1);
    const total = 1 + nb.length;
    out[vi] = normalizeVertexWeights(
      [...acc.entries()].map(([bone, w]) => ({ bone, w: w / total })));
  }
  return out;
}

// Max absolute weight difference between two weight sets (same vertex
// order). Used by the harness to compare Bone Heat vs nearest-bone.
export function weightsMaxDiff(a, b) {
  let max = 0;
  for (let v = 0; v < Math.min(a.length, b.length); v++) {
    const ma = new Map(a[v].map((e) => [e.bone, e.w]));
    const mb = new Map(b[v].map((e) => [e.bone, e.w]));
    for (const bone of new Set([...ma.keys(), ...mb.keys()])) {
      max = Math.max(max, Math.abs((ma.get(bone) || 0) - (mb.get(bone) || 0)));
    }
  }
  return max;
}

// Weight -> colour for the Weight Paint view: 0 = blue (#0000ff, no
// influence), 0.5 = green, 1 = red (#ff0000, full influence).
export function weightColor(w) {
  const t = Math.max(0, Math.min(1, w));
  if (t < 0.5) return [0, t * 2, 1 - t * 2];
  return [(t - 0.5) * 2, 1 - (t - 0.5) * 2, 0];
}
