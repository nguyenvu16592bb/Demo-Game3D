// auto-weights.js — Bone Heat-style automatic skin weights (pure, no THREE/DOM).
// Blender "Automatic Weights" (Bone Heat) vs the old nearest-bone skinning
// (js/rig.js skinWeights): nearest-bone assigns each vertex to its 2 nearest
// bone SEGMENTS with a hard 1/d split; Bone Heat (this module) assigns up to
// 4 bones with a smooth inverse-square falloff and then smooths the weights
// over mesh neighbours (Laplacian), so a bend spreads over more vertices and
// the elbow/knee creases less. This is an APPROXIMATION of Blender's heat
// solver (which solves a heat equation on a voxel grid — too heavy for a
// browser); the docs say so plainly. Nearest-bone stays as the fallback when
// Bone Heat cannot run (computeAutoWeights).
//
// Conventions (same as js/rig.js so the two are drop-in comparable):
//   verts: [[x,y,z],...] (world coords); segments: [{a:[x,y,z], b:[x,y,z],
//   bone: <joint index>}] — bone defaults to the segment index.
//   weights out: [[{bone, w}...]] (<= 4 entries, sum = 1, w > 0).
//   indices: flat triangle index array [i0,i1,i2,...] (for adjacency /
//   smoothing); null = no smoothing.

import { distPointSegment, skinWeights as nearestBoneSkinWeights } from './rig.js';

export const BONE_HEAT_MAX_BONES = 4;
export const BONE_HEAT_EPS = 1e-3; // metres — avoids division by zero on the bone
export const BONE_HEAT_SMOOTH_PASSES = 2;
export const BONE_HEAT_SMOOTH_ALPHA = 0.5; // neighbour blend per pass
export const JOINT_DENSITY_RADIUS = 0.05; // metres (scaled by height in the caller)
export const JOINT_DENSITY_MIN = 12; // verts within the radius, else "sparse"

// ---------- core: distance-to-segment + inverse-square falloff, top 4 ----------
export function boneHeatWeights(verts, segments, opts = {}) {
  const maxBones = opts.maxBones || BONE_HEAT_MAX_BONES;
  const eps = opts.eps != null ? opts.eps : BONE_HEAT_EPS;
  if (!verts || !verts.length) throw new Error('boneHeatWeights: no vertices');
  if (!segments || !segments.length) throw new Error('boneHeatWeights: no bone segments');
  let unweighted = 0, maxDev = 0;
  const weights = verts.map((v) => {
    // Track the top `maxBones` smallest distances in one pass (no full sort).
    const top = []; // [{bone, d}] ascending by d
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const d = distPointSegment(v, s.a, s.b);
      const bone = s.bone != null ? s.bone : i;
      if (top.length < maxBones || d < top[top.length - 1].d) {
        top.push({ bone, d });
        top.sort((x, y) => x.d - y.d);
        if (top.length > maxBones) top.length = maxBones;
      }
    }
    if (!top.length || !isFinite(top[0].d)) { unweighted++; return []; }
    // Inverse-square falloff: w ~ 1/(d+eps)^2, then normalise.
    const raw = top.map((t) => 1 / Math.pow(t.d + eps, 2));
    const sum = raw.reduce((a, b) => a + b, 0);
    const out = top.map((t, k) => ({ bone: t.bone, w: raw[k] / sum }));
    const dev = Math.abs(out.reduce((a, b) => a + b.w, 0) - 1);
    if (dev > maxDev) maxDev = dev;
    return out;
  });
  return { weights, unweighted, maxDev };
}

// ---------- Laplacian smoothing over mesh adjacency ----------
export function buildAdjacency(indices, vertCount) {
  const adj = Array.from({ length: vertCount }, () => new Set());
  if (!indices) return adj;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (a >= vertCount || b >= vertCount || c >= vertCount) continue;
    adj[a].add(b); adj[a].add(c);
    adj[b].add(a); adj[b].add(c);
    adj[c].add(a); adj[c].add(b);
  }
  return adj;
}

// One smoothing pass: w_new[v] = (1-a) w[v] + a * mean(w[neighbours]).
// Bone sets are unioned; entries are re-normalised to sum 1 afterwards.
export function smoothWeightsOnce(weights, adjacency, alpha = BONE_HEAT_SMOOTH_ALPHA) {
  return weights.map((w, vi) => {
    const nb = adjacency[vi];
    if (!nb || nb.size === 0) return w;
    const acc = new Map();
    for (const e of w) acc.set(e.bone, (acc.get(e.bone) || 0) + (1 - alpha) * e.w);
    for (const ni of nb) {
      for (const e of weights[ni]) acc.set(e.bone, (acc.get(e.bone) || 0) + (alpha / nb.size) * e.w);
    }
    const out = [...acc.entries()].map(([bone, wgt]) => ({ bone, w: wgt }))
      .filter((e) => e.w > 1e-6)
      .sort((x, y) => y.w - x.w)
      .slice(0, BONE_HEAT_MAX_BONES);
    const sum = out.reduce((a, b) => a + b.w, 0);
    if (sum <= 0) return w;
    for (const e of out) e.w /= sum;
    return out;
  });
}

export function smoothWeights(weights, indices, passes = BONE_HEAT_SMOOTH_PASSES, alpha = BONE_HEAT_SMOOTH_ALPHA) {
  if (!indices || !passes) return { weights, smoothed: false };
  const adj = buildAdjacency(indices, weights.length);
  let cur = weights;
  for (let p = 0; p < passes; p++) cur = smoothWeightsOnce(cur, adj, alpha);
  return { weights: cur, smoothed: true };
}

// ---------- entry: Bone Heat with nearest-bone fallback ----------
// opts.mode: 'bone-heat' (default) or 'nearest-bone' — the Bind button's
// weight-mode select forces nearest-bone (the old fallback) on demand.
export function computeAutoWeights(verts, indices, segments, opts = {}) {
  if (opts.mode === 'nearest-bone') {
    const nb = nearestBoneSkinWeights(verts, segments);
    return { weights: nb.weights, source: 'nearest-bone', unweighted: nb.unweighted, maxDev: nb.maxDev, smoothed: false };
  }
  try {
    const heat = boneHeatWeights(verts, segments, opts);
    if (heat.unweighted > 0) throw new Error(`Bone Heat left ${heat.unweighted} vertices unweighted`);
    const sm = smoothWeights(heat.weights, indices, opts.smoothPasses ?? BONE_HEAT_SMOOTH_PASSES);
    const maxDev = sm.weights.reduce((m, w) => Math.max(m, Math.abs(w.reduce((a, b) => a + b.w, 0) - 1)), 0);
    return { weights: sm.weights, source: 'bone-heat', unweighted: 0, maxDev, smoothed: sm.smoothed };
  } catch (e) {
    const nb = nearestBoneSkinWeights(verts, segments);
    return { weights: nb.weights, source: 'nearest-bone', unweighted: nb.unweighted, maxDev: nb.maxDev, smoothed: false, fallbackReason: e.message };
  }
}

// ---------- pre-bind checks (Blender Ctrl+A analogues, pure) ----------
// Decompose a column-major 4x4 matrix (THREE.Matrix4.elements order):
// scale per axis + whether the rotation part is identity + translation.
// needsBake: any scale != 1 or any rotation (baking the matrix into the
// geometry gives a clean bind pose, like Blender Ctrl+A -> Apply All).
export function decomposeTransform(elements, eps = 1e-4) {
  if (!elements || elements.length < 16) return { scale: [1, 1, 1], hasRotation: false, hasScale: false, translation: [0, 0, 0], needsBake: false };
  const e = elements;
  const sx = Math.hypot(e[0], e[1], e[2]);
  const sy = Math.hypot(e[4], e[5], e[6]);
  const sz = Math.hypot(e[8], e[9], e[10]);
  const scale = [sx, sy, sz];
  const hasScale = scale.some((s) => Math.abs(s - 1) > eps);
  // Rotation part normalised by scale, compared to identity.
  let hasRotation = false;
  const basis = [[e[0] / (sx || 1), e[1] / (sx || 1), e[2] / (sx || 1)],
    [e[4] / (sy || 1), e[5] / (sy || 1), e[6] / (sy || 1)],
    [e[8] / (sz || 1), e[9] / (sz || 1), e[10] / (sz || 1)]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    if (Math.abs(basis[i][j] - (i === j ? 1 : 0)) > 1e-3) hasRotation = true;
  }
  const translation = [e[12], e[13], e[14]];
  return { scale, hasRotation, hasScale, translation, needsBake: hasScale || hasRotation };
}

// Joint topology density: count vertices within `radius` of each elbow/knee
// joint position. A sparse joint (few verts in the bend zone) creases when
// the limb bends — reported as a warning, not a blocker.
export function checkJointDensity(positions, joints, radius = JOINT_DENSITY_RADIUS, minCount = JOINT_DENSITY_MIN) {
  const targets = joints.filter((j) => /ForeArm|Elbow|Calf|Knee/.test(j.name));
  const r2 = radius * radius;
  return targets.map((j) => {
    let count = 0;
    for (const p of positions) {
      const dx = p[0] - j.position[0], dy = p[1] - j.position[1], dz = p[2] - j.position[2];
      if (dx * dx + dy * dy + dz * dz <= r2) count++;
    }
    return { joint: j.name, count, ok: count >= minCount, min: minCount, radius };
  });
}

// Neighbour weight variance: mean |w[v] - w[neighbour]| over the mesh — a
// smoothness number for comparing Bone Heat vs nearest-bone (lower = smoother).
export function neighbourWeightVariance(weights, indices) {
  const adj = buildAdjacency(indices, weights.length);
  let total = 0, n = 0;
  const wMap = (w) => { const m = new Map(); for (const e of w) m.set(e.bone, e.w); return m; };
  for (let vi = 0; vi < weights.length; vi++) {
    const a = wMap(weights[vi]);
    for (const ni of adj[vi]) {
      if (ni <= vi) continue; // count each edge once
      const b = wMap(weights[ni]);
      const bones = new Set([...a.keys(), ...b.keys()]);
      let d = 0;
      for (const k of bones) d += Math.abs((a.get(k) || 0) - (b.get(k) || 0));
      total += d; n++;
    }
  }
  return n ? total / n : 0;
}
