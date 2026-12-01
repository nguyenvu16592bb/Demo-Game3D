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

// ---------- cancellation (BOSS1-ACCURIG-FIX, lỗi 11) ----------
// Bone Heat runs synchronously in long stretches (tens of seconds on a
// 38k-vert mesh), so the only way a Cancel button can stop it mid-run is
// a flag the hot loop checks. The flag is a plain boolean that is CONSUMED
// when a run aborts on it (cleared as it throws) — it must survive across
// the pipeline's 5000-vert chunks, because the click handler can only run
// between chunks (js/auto-rig.js computeSkinForCharacter awaits yieldUI()
// there): a cancel pressed after chunk 1 has to still be set when chunk 2
// starts, or Cancel would never stop a run. Consequences, stated plainly:
//   * a cancel pressed while NO run is active stays set until the next run
//     starts and aborts that run's first chunk — callers that own a run
//     start (js/app.js onAutoRig / onBindMesh) call clearBoneHeatCancel()
//     first, so a stale press cannot kill a fresh run; and a flag older
//     than 5 minutes is treated as stale and ignored.
//   * the throw propagates through computeAutoWeights (which re-throws it
//     instead of falling back to nearest-bone) and computeSkinForCharacter
//     up to the pipeline, which fails the bar + toast instead of running on
//     in the background. The error name is part of the contract:
//     'BoneHeatCancelled'.
let boneHeatCancelAt = 0; // ms timestamp of the last cancel request, 0 = none
const BONE_HEAT_CANCEL_STALE_MS = 5 * 60 * 1000;
export function requestBoneHeatCancel() { boneHeatCancelAt = Date.now(); }
export function clearBoneHeatCancel() { boneHeatCancelAt = 0; }
function boneHeatCancelRequested() {
  if (!boneHeatCancelAt) return false;
  if (Date.now() - boneHeatCancelAt > BONE_HEAT_CANCEL_STALE_MS) { boneHeatCancelAt = 0; return false; }
  return true;
}
function boneHeatCancelledError() {
  boneHeatCancelAt = 0; // consume: one press aborts one run, never the next
  const e = new Error('Bone Heat cancelled');
  e.name = 'BoneHeatCancelled';
  return e;
}

// ---------- core: distance-to-segment + inverse-square falloff, top 4 ----------
// BOSS1-ACCURIG-FIX (lỗi 11): fast path for the default maxBones=4.
// Measured on nhanvat2_NeckFix.glb (39.753 verts, 63 segments, Node):
// the old loop took ~8.400 ms/vert-set — distPointSegment allocates 3
// arrays + Math.hypot per (vertex, segment) pair (~2,5M calls) and the
// top-4 insertion sorted a small array on EVERY segment. The fast path
// precomputes the segments into flat Float64Arrays, inlines the distance
// (same op order + Math.hypot as js/rig.js distPointSegment, so tied
// distances resolve exactly like the old code)
// and keeps the top 4 in 8 locals with manual insertion (strict `<`, so
// ties keep segment order exactly like the old stable sort). The math is
// unchanged: same top-4 bones, same 1/(d+eps)^2 falloff, same normalise.
// Non-default maxBones keeps the old general implementation verbatim.
export function boneHeatWeights(verts, segments, opts = {}) {
  const maxBones = opts.maxBones || BONE_HEAT_MAX_BONES;
  const eps = opts.eps != null ? opts.eps : BONE_HEAT_EPS;
  if (!verts || !verts.length) throw new Error('boneHeatWeights: no vertices');
  if (!segments || !segments.length) throw new Error('boneHeatWeights: no bone segments');
  if (maxBones !== BONE_HEAT_MAX_BONES) return boneHeatWeightsGeneral(verts, segments, opts);
  const nSeg = segments.length;
  const ax = new Float64Array(nSeg), ay = new Float64Array(nSeg), az = new Float64Array(nSeg);
  const abx = new Float64Array(nSeg), aby = new Float64Array(nSeg), abz = new Float64Array(nSeg);
  const len2 = new Float64Array(nSeg), boneOf = new Int32Array(nSeg);
  for (let i = 0; i < nSeg; i++) {
    const s = segments[i];
    const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], dz = s.b[2] - s.a[2];
    ax[i] = s.a[0]; ay[i] = s.a[1]; az[i] = s.a[2];
    abx[i] = dx; aby[i] = dy; abz[i] = dz;
    len2[i] = dx * dx + dy * dy + dz * dz;
    boneOf[i] = s.bone != null ? s.bone : i;
  }
  let unweighted = 0, maxDev = 0;
  const weights = new Array(verts.length);
  for (let vi = 0; vi < verts.length; vi++) {
    if ((vi & 511) === 0 && boneHeatCancelRequested()) throw boneHeatCancelledError();
    const v = verts[vi];
    const vx = v[0], vy = v[1], vz = v[2];
    let d0 = Infinity, d1 = Infinity, d2 = Infinity, d3 = Infinity;
    let b0 = -1, b1 = -1, b2 = -1, b3 = -1;
    for (let i = 0; i < nSeg; i++) {
      const l2 = len2[i];
      const apx = vx - ax[i], apy = vy - ay[i], apz = vz - az[i];
      let t = l2 === 0 ? 0 : (apx * abx[i] + apy * aby[i] + apz * abz[i]) / l2;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      const cx = ax[i] + abx[i] * t, cy = ay[i] + aby[i] * t, cz = az[i] + abz[i] * t;
      // Bit-identical to js/rig.js distPointSegment (same op order, same
      // Math.hypot): on exactly-tied distances (symmetric segments) the
      // top-4 choice must match the old code, not flip on a 1-ulp sqrt
      // difference — see test/test-accurig-speed.js section A.
      const d = Math.hypot(vx - cx, vy - cy, vz - cz);
      if (d < d3) {
        if (d < d2) {
          if (d < d1) {
            if (d < d0) { d3 = d2; b3 = b2; d2 = d1; b2 = b1; d1 = d0; b1 = b0; d0 = d; b0 = boneOf[i]; }
            else { d3 = d2; b3 = b2; d2 = d1; b2 = b1; d1 = d; b1 = boneOf[i]; }
          } else { d3 = d2; b3 = b2; d2 = d; b2 = boneOf[i]; }
        } else { d3 = d; b3 = boneOf[i]; }
      }
    }
    if (b0 < 0 || !isFinite(d0)) { unweighted++; weights[vi] = []; continue; }
    const r0 = 1 / ((d0 + eps) * (d0 + eps));
    const r1 = b1 < 0 ? 0 : 1 / ((d1 + eps) * (d1 + eps));
    const r2 = b2 < 0 ? 0 : 1 / ((d2 + eps) * (d2 + eps));
    const r3 = b3 < 0 ? 0 : 1 / ((d3 + eps) * (d3 + eps));
    const sum = r0 + r1 + r2 + r3;
    const out = [{ bone: b0, w: r0 / sum }];
    if (b1 >= 0) out.push({ bone: b1, w: r1 / sum });
    if (b2 >= 0) out.push({ bone: b2, w: r2 / sum });
    if (b3 >= 0) out.push({ bone: b3, w: r3 / sum });
    const dev = Math.abs(out.reduce((a, b) => a + b.w, 0) - 1);
    if (dev > maxDev) maxDev = dev;
    weights[vi] = out;
  }
  return { weights, unweighted, maxDev };
}

// General implementation (any maxBones) — the pre-fix algorithm verbatim,
// kept as the fallback for non-default opts.maxBones.
function boneHeatWeightsGeneral(verts, segments, opts = {}) {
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
// BOSS1-ACCURIG-FIX (lỗi 11): same math, no per-vertex Map. Bone indices
// are dense joint indices, so accumulation uses one reusable Float64Array
// indexed by bone (+ a touched list, reset per vertex) instead of a fresh
// Map per vertex per pass — measured ~6.3 s for 2 passes on 39.753 verts
// before. Accumulation order per bone is unchanged (own weights first,
// then neighbours in adjacency order), and the output list is built in
// first-touch order and stable-sorted desc exactly like the Map version,
// so results match to floating-point noise (tolerance 1e-6, see
// test/test-accurig-speed.js).
export function smoothWeightsOnce(weights, adjacency, alpha = BONE_HEAT_SMOOTH_ALPHA) {
  let maxBone = -1;
  for (let vi = 0; vi < weights.length; vi++) {
    const w = weights[vi];
    for (let k = 0; k < w.length; k++) if (w[k].bone > maxBone) maxBone = w[k].bone;
  }
  const acc = new Float64Array(maxBone + 1);
  const seen = new Uint8Array(maxBone + 1);
  const touched = [];
  const out = new Array(weights.length);
  for (let vi = 0; vi < weights.length; vi++) {
    const w = weights[vi];
    const nb = adjacency[vi];
    if (!nb || nb.size === 0) { out[vi] = w; continue; }
    touched.length = 0;
    const own = 1 - alpha;
    for (let k = 0; k < w.length; k++) {
      const e = w[k];
      if (!seen[e.bone]) { seen[e.bone] = 1; touched.push(e.bone); acc[e.bone] = own * e.w; }
      else acc[e.bone] += own * e.w;
    }
    const f = alpha / nb.size;
    for (const ni of nb) {
      const wn = weights[ni];
      for (let k = 0; k < wn.length; k++) {
        const e = wn[k];
        if (!seen[e.bone]) { seen[e.bone] = 1; touched.push(e.bone); acc[e.bone] = f * e.w; }
        else acc[e.bone] += f * e.w;
      }
    }
    const list = new Array(touched.length);
    for (let k = 0; k < touched.length; k++) list[k] = { bone: touched[k], w: acc[touched[k]] };
    for (let k = 0; k < touched.length; k++) seen[touched[k]] = 0;
    const filtered = list.filter((e) => e.w > 1e-6).sort((x, y) => y.w - x.w).slice(0, BONE_HEAT_MAX_BONES);
    const sum = filtered.reduce((a, b) => a + b.w, 0);
    if (sum <= 0) { out[vi] = w; continue; }
    for (const e of filtered) e.w /= sum;
    out[vi] = filtered;
  }
  return out;
}

// BOSS1-ACCURIG-FIX (lỗi 11): adjacency cache. The pipeline
// (js/auto-rig.js computeSkinForCharacter) calls computeAutoWeights once
// per 5000-vert chunk with the SAME full-mesh indices array, so the old
// code rebuilt the whole adjacency (scan all ~52k triangles) on every
// chunk — ~8 rebuilds per mesh, all but the first thrown away. The cache
// is keyed by the indices array object (WeakMap, so a dropped mesh drops
// its entry) + vertCount, and validates the stored length. Indices arrays
// are built fresh per mesh and never mutated in place by any in-repo
// producer, so a cache hit is the same adjacency the rebuild would make.
const adjacencyCache = new WeakMap();
function cachedAdjacency(indices, vertCount) {
  let byCount = adjacencyCache.get(indices);
  if (!byCount) { byCount = new Map(); adjacencyCache.set(indices, byCount); }
  let adj = byCount.get(vertCount);
  if (!adj || adj.length !== vertCount) {
    adj = buildAdjacency(indices, vertCount);
    byCount.set(vertCount, adj);
  }
  return adj;
}

export function smoothWeights(weights, indices, passes = BONE_HEAT_SMOOTH_PASSES, alpha = BONE_HEAT_SMOOTH_ALPHA) {
  if (!indices || !passes) return { weights, smoothed: false };
  const adj = cachedAdjacency(indices, weights.length);
  let cur = weights;
  for (let p = 0; p < passes; p++) {
    if (boneHeatCancelRequested()) throw boneHeatCancelledError();
    cur = smoothWeightsOnce(cur, adj, alpha);
  }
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
    // BOSS1-ACCURIG-FIX (lỗi 11): a user Cancel must abort the run, never
    // silently fall back to nearest-bone and keep running in the background.
    if (e && e.name === 'BoneHeatCancelled') throw e;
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
