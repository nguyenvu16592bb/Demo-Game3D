// rigalgo-pinocchio.js — Pinocchio-style heat-diffusion skinning (pure).
// The classic auto-rigging system (Baran & Popović, 2007): a template
// skeleton is embedded in the mesh (distance field + medial axis — here
// the Standard 64 rig from js/rig.js stands in for the template), and
// skin weights are computed by SOLVING THE HEAT EQUATION on the mesh
// graph: each bone is a heat source, and the temperature that diffuses
// to a vertex IS its weight for that bone. This is a real diffusion
// solve (Jacobi iteration with pinned Dirichlet sources), NOT the
// Gaussian 1/(d+eps)^2 falloff of Bone Heat (js/auto-weights.js) — so
// the weights are smoother across the mesh and follow the surface
// topology instead of straight-line distance.
// Conventions: verts as [[x,y,z],...] triples, indices flat triangles,
// segments [{a:[x,y,z], b:[x,y,z], bone:<index>}] like js/rig.js.
import { distPointSegment } from './rig.js';
import { buildAdjacency } from './auto-weights.js';

export const HEAT_ITERATIONS = 80;
export const HEAT_ALPHA = 0.5;
export const HEAT_SEED_RADIUS = 0.03; // metres — verts this close to a bone are pinned to it
export const HEAT_MAX_BONES = 4;

// Seed: for each vertex, the nearest bone within HEAT_SEED_RADIUS pins
// that vertex to weight 1 for that bone. Returns {pinned: Map(vi -> bone),
// initial: weights array}.
function seedWeights(verts, segments, seedRadius) {
  const pinned = new Map();
  const initial = verts.map((v, vi) => {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < segments.length; i++) {
      const d = distPointSegment(v, segments[i].a, segments[i].b);
      if (d < bestD) { bestD = d; best = i; }
    }
    const bone = segments[best] && segments[best].bone != null ? segments[best].bone : best;
    if (bestD <= seedRadius) {
      pinned.set(vi, bone);
      return [{ bone, w: 1 }];
    }
    // Unpinned vertices start from the nearest bone (diffusion spreads it).
    return [{ bone, w: 1 }];
  });
  return { pinned, initial };
}

// One Jacobi diffusion pass over the graph: every unpinned vertex moves
// toward the mean of its neighbours' weights (per bone), with the pinned
// sources held fixed (Dirichlet boundary). Returns new weights.
function diffuseOnce(weights, adjacency, pinned) {
  return weights.map((w, vi) => {
    if (pinned.has(vi)) return w;
    const nb = adjacency[vi];
    if (!nb || nb.size === 0) return w;
    const acc = new Map();
    for (const e of w) acc.set(e.bone, (acc.get(e.bone) || 0) + (1 - HEAT_ALPHA) * e.w);
    for (const ni of nb) {
      for (const e of weights[ni]) acc.set(e.bone, (acc.get(e.bone) || 0) + (HEAT_ALPHA / nb.size) * e.w);
    }
    return [...acc.entries()].map(([bone, wgt]) => ({ bone, w: wgt }));
  });
}

// Normalise each vertex to sum 1 and keep the top HEAT_MAX_BONES entries.
function normaliseTop(weights) {
  return weights.map((w) => {
    const sum = w.reduce((a, b) => a + b.w, 0);
    if (sum <= 0 || !isFinite(sum)) return [];
    const out = w.map((e) => ({ bone: e.bone, w: e.w / sum }))
      .filter((e) => e.w > 1e-4)
      .sort((a, b) => b.w - a.w)
      .slice(0, HEAT_MAX_BONES);
    const s2 = out.reduce((a, b) => a + b.w, 0);
    if (s2 <= 0) return [];
    for (const e of out) e.w /= s2;
    return out;
  });
}

export function heatDiffusionWeights(verts, indices, segments, opts = {}) {
  const iterations = opts.iterations ?? HEAT_ITERATIONS;
  const seedRadius = opts.seedRadius ?? HEAT_SEED_RADIUS;
  if (!verts || !verts.length) throw new Error('heatDiffusionWeights: no vertices');
  if (!segments || !segments.length) throw new Error('heatDiffusionWeights: no bone segments');
  const adjacency = buildAdjacency(indices, verts.length);
  const { pinned, initial } = seedWeights(verts, segments, seedRadius);
  let cur = initial;
  for (let it = 0; it < iterations; it++) cur = diffuseOnce(cur, adjacency, pinned);
  const weights = normaliseTop(cur);
  let unweighted = 0, maxDev = 0;
  for (const w of weights) {
    if (!w.length) { unweighted++; continue; }
    maxDev = Math.max(maxDev, Math.abs(w.reduce((a, b) => a + b.w, 0) - 1));
  }
  return { weights, unweighted, maxDev, pinnedCount: pinned.size, iterations };
}

// Neighbour weight variance (same definition as js/auto-weights.js
// neighbourWeightVariance): mean |w[v] - w[neighbour]| over mesh edges.
// Lower = smoother. Used to compare heat diffusion vs Bone Heat.
export function heatNeighbourVariance(weights, indices) {
  const adjacency = buildAdjacency(indices, weights.length);
  const wMap = (w) => { const m = new Map(); for (const e of w) m.set(e.bone, e.w); return m; };
  let total = 0, n = 0;
  for (let vi = 0; vi < weights.length; vi++) {
    const a = wMap(weights[vi]);
    for (const ni of adjacency[vi]) {
      if (ni <= vi) continue;
      const b = wMap(weights[ni]);
      const bones = new Set([...a.keys(), ...b.keys()]);
      let d = 0;
      for (const k of bones) d += Math.abs((a.get(k) || 0) - (b.get(k) || 0));
      total += d; n++;
    }
  }
  return n ? total / n : 0;
}
