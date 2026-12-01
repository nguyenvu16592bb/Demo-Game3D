// testrig-measure.js — REAL Test Rig measurement (pure, no THREE, no DOM).
// Runs in Node (harness) and in the browser (js/app.js onTestRig) on the
// SAME plain-data input, so the score the user sees on their phone is the
// score the Node harness measures — no constants, no browser-only estimate.
// Round 4 (H2 + H5), 2026-11-29.
//
// Input (plain data — see measureTestRig):
//   positions    flat world xyz, length 3n (REQUIRED)
//   indices      flat triangle indices into positions, or null (no triangles:
//                edge stretch + joints-inside cannot be measured, reported
//                as unmeasured instead of guessed)
//   skinJoints   flat n*4 joint indices (into jointNames), or null
//   skinWeights  flat n*4 weights, or null
//   jointNames   string[] in skin-joint order (for skinJoints)
//   jointPositions {name: [x,y,z]} world joint positions (REQUIRED for
//                joints-inside / symmetry / stretch / poses)
//   segments     [{a:[x,y,z], b:[x,y,z], joint:name}] — nearest-bone skin
//                (js/rig.js skinWeights) when skinJoints is null, e.g. a
//                generated rig with no real skeleton in the THREE object
//   height, feetMinY — if absent, computed from the positions bbox
//   neckVertsNear / headVertsNear — optional; computed inline (same
//                candidates/radius as js/rig.js checkNeckHeadGeometry) if absent
//   proportions  — optional; kết quả measureBodyProportions (js/rig.js).
//                Khi có: neck/head counts đo trên trục cổ/đầu THẬT
//                (neckCheckAxis) thay vì trục chuẩn — đầu chibi to, gù,
//                cổ dài không bị đo sai trục.
//   bodyForm     — optional; 'digitigrade' | 'floating' | kết quả
//                detectBodyForm. digitigrade: chiều gập gối ĐẢO (knee-bend
//                +90° → −90°, squat calves +60° → −60°) vì khớp gối chim
//                gập ngược chiều người; floating: feetMinY = null (không
//                trừ điểm oan) và các pose chân là not-applicable.
//                Không truyền proportions/bodyForm thì hàm TỰ ĐO từ
//                positions (ensureFormProps) — trang nào chưa nối vẫn
//                chấm theo dạng thật; truyền tường minh để ghim dạng.
//   mapping      {roleId: boneName|null} (js/mapping.js autoMap map) —
//                optional; pose roles resolve through it first, then by name
//   poseSampleCap / stretchSampleCap — sample caps (defaults 4000 / 12000)
//
// Output: the object js/testrig.js scoreTestRig(m) takes (8 tests, score
// unchanged — pose checks are reported separately and NOT added to the
// score, so the existing calibration is untouched), plus:
//   poseChecks {passed, total: 14 (ít hơn với dạng không chân — các pose
//   chân là not-applicable, passed: null, không tính vào total),
//   results: [{id,label,passed,p95,max,reason,signFlipped?}]}
//   stretchEdge {p95,max,n} | null, skinSource, unmeasured: [labels]
//
// Measurement methods (all on real data):
//   (a) skin weights: sum/deviation + unweighted fraction from the skin
//       attributes; nearest-bone weights when skin is null.
//   (b) joints-inside: point-in-mesh by ray casting — 3 rays (+X/+Y/+Z),
//       odd crossing count = inside, majority of 3 votes. Needs indices;
//       when indices is null the field is null + listed in `unmeasured`.
//   (c) symmetry: worst relative segment-length difference over
//       left/right bone pairs, Mixamo names AND generated-rig names.
//   (d) stretch: LBS on an extreme pose (Head yaw 90° + pitch 20°,
//       UpperArm_L raise 120°) — edge-length ratios on sampled triangles
//       AND neighbor-displacement instability (grid nearest neighbours).
//       The score uses the neighbor numbers, as before (test/test-nv2.js).
//   (e) pose checks: 14 poses (POSES), each resolved by ROLE, LBS +
//       neighbor instability, pass when p95 <= POSE_P95_MAX and
//       max <= POSE_MAX_MAX.
//
// Known divergence (unchanged): the clone measures ITS OWN skinning. On
// nv2_NeckFix.glb the clone's nearest-bone skin is smoother than
// 3DLabTools' own auto-skin, so the clone reports a higher score and more
// passed poses than the real tool (85 vs 68, poseChecks vs real 2/14).
// That is an honest measurement of a different skin, not a forced match —
// see docs/PHASES.md Phase 6 and docs/TOOLS-ROUND4-H2H5.md.
import { skinWeights as nearestBoneSkinWeights, neckCheckAxis, measureBodyProportions, detectBodyForm } from './rig.js';

// ---------- pose thresholds (H5) ----------
// A pose passes when its neighbor-instability stays within these bounds:
// p95 <= 2.0 (typical vertices barely stretch) and max <= 20 (no single
// vertex flies off). Calibrated on nv2: the main extreme pose measures
// p95 1.27–1.80 / max 9.80–28.30, so a single pose at these thresholds is
// strict on the worst vertex but lenient on the bulk — a pose fails only
// when some region really tears. Thresholds are self-defined, like the
// 8-test score.
export const POSE_P95_MAX = 2.0;
export const POSE_MAX_MAX = 20;

// ---------- 14 poses (H5) ----------
// Angles are degrees. Axes are world axes of the rest pose: the character
// faces +Z, +X is its left, +Y is up, limbs hang down (-Y).
//   raise   = sideways (about Z; mirrored sign on the right side)
//   forward = swing forward (about X, -90° moves a hanging limb to +Z)
//   bend    = elbow/knee flexion (about X; elbow forward -°, knee back +°)
//   squat   = both thighs forward 60° + both calves back 60°
//   twist   = about Y; spine-bend forward = about X +30° (top moves +Z)
export const POSES = [
  { id: 'head-yaw-90', label: 'Head yaw 90°', rots: [{ role: 'head', axis: [0, 1, 0], angleDeg: 90 }] },
  { id: 'head-pitch-30', label: 'Head pitch 30°', rots: [{ role: 'head', axis: [1, 0, 0], angleDeg: 30 }] },
  { id: 'armL-raise-120', label: 'Arm L raise 120°', rots: [{ role: 'upperArmL', axis: [0, 0, 1], angleDeg: 120 }] },
  { id: 'armR-raise-120', label: 'Arm R raise 120°', rots: [{ role: 'upperArmR', axis: [0, 0, 1], angleDeg: -120 }] },
  { id: 'armL-forward-90', label: 'Arm L forward 90°', rots: [{ role: 'upperArmL', axis: [1, 0, 0], angleDeg: -90 }] },
  { id: 'armR-forward-90', label: 'Arm R forward 90°', rots: [{ role: 'upperArmR', axis: [1, 0, 0], angleDeg: -90 }] },
  { id: 'legL-raise-90', label: 'Leg L raise 90°', rots: [{ role: 'thighL', axis: [1, 0, 0], angleDeg: -90 }] },
  { id: 'legR-raise-90', label: 'Leg R raise 90°', rots: [{ role: 'thighR', axis: [1, 0, 0], angleDeg: -90 }] },
  { id: 'squat', label: 'Squat (thighs 60° + calves 60°)', rots: [
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -60 }, { role: 'thighR', axis: [1, 0, 0], angleDeg: -60 },
    { role: 'calfL', axis: [1, 0, 0], angleDeg: 60 }, { role: 'calfR', axis: [1, 0, 0], angleDeg: 60 }] },
  { id: 'spine-twist-45', label: 'Spine twist 45°', rots: [{ role: 'spine', axis: [0, 1, 0], angleDeg: 45 }] },
  { id: 'spine-bend-30', label: 'Spine bend 30°', rots: [{ role: 'chest', axis: [1, 0, 0], angleDeg: 30 }] },
  { id: 'elbowL-bend-120', label: 'Elbow L bend 120°', rots: [{ role: 'foreArmL', axis: [1, 0, 0], angleDeg: -120 }] },
  { id: 'elbowR-bend-120', label: 'Elbow R bend 120°', rots: [{ role: 'foreArmR', axis: [1, 0, 0], angleDeg: -120 }] },
  { id: 'kneeL-bend-90', label: 'Knee L bend 90°', rots: [{ role: 'calfL', axis: [1, 0, 0], angleDeg: 90 }] },
];

// Extreme pose for the 8-test stretch score (unchanged from test/test-nv2.js):
// Head yaw 90° + pitch 20°, UpperArm_L raise 120°. This is the pose that
// exposes bone-boundary instability; the 14 pose checks above are separate.
export const EXTREME_POSE = [
  { role: 'head', rots: [{ axis: [0, 1, 0], angleDeg: 90 }, { axis: [1, 0, 0], angleDeg: 20 }] },
  { role: 'upperArmL', rots: [{ axis: [0, 0, 1], angleDeg: 120 }] },
];

// ---------- role -> bone name ----------
// First the caller's mapping (js/mapping.js autoMap map), then these
// candidate lists in order. Fallback chains matter: e.g. 'chest' falls back
// to Spine02/Spine on a Mixamo rig (which has no Chest), so spine-bend-30
// still runs there instead of failing for a missing bone.
const ROLE_BONES = {
  head: ['Head'],
  spine: ['Spine01', 'Spine', 'Spine02', 'Spine2'],
  chest: ['Chest', 'UpperChest', 'Spine02', 'Spine2', 'Spine01', 'Spine'],
  upperArmL: ['UpperArm_L', 'LeftArm'],
  upperArmR: ['UpperArm_R', 'RightArm'],
  foreArmL: ['ForeArm_L', 'LeftForeArm'],
  foreArmR: ['ForeArm_R', 'RightForeArm'],
  thighL: ['Thigh_L', 'LeftUpLeg'],
  thighR: ['Thigh_R', 'RightUpLeg'],
  calfL: ['Calf_L', 'LeftLeg'],
  calfR: ['Calf_R', 'RightLeg'],
  footL: ['Foot_L', 'LeftFoot'],
  footR: ['Foot_R', 'RightFoot'],
};
const stripPrefix = (name) => String(name).replace(/^mixamorig:/, '');

export function resolveBone(role, jointPositions, mapping) {
  // jointPositions keys may carry a 'mixamorig:' prefix (GLB node names);
  // look up by stripped name.
  const byStripped = new Map();
  for (const name of Object.keys(jointPositions)) byStripped.set(stripPrefix(name), name);
  if (mapping && mapping[role]) {
    const hit = byStripped.get(stripPrefix(mapping[role]));
    if (hit) return hit;
  }
  for (const cand of ROLE_BONES[role] || []) {
    const hit = byStripped.get(cand);
    if (hit) return hit;
  }
  return null;
}

// ---------- rotation helpers (moved verbatim from test/test-nv2.js) ----------
// Rodrigues rotation of vector v around unit axis k by angle (radians).
export function rotVec(v, k, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const dot = k[0]*v[0] + k[1]*v[1] + k[2]*v[2];
  const cr = [k[1]*v[2] - k[2]*v[1], k[2]*v[0] - k[0]*v[2], k[0]*v[1] - k[1]*v[0]];
  return [v[0]*c + cr[0]*s + k[0]*dot*(1-c), v[1]*c + cr[1]*s + k[1]*dot*(1-c), v[2]*c + cr[2]*s + k[2]*dot*(1-c)];
}

// Apply a pose rotation (single axis/angle, or a list of rotations) to a point.
// pj = {pos: [x,y,z] (pivot), axis, angle} or {pos, rots: [{axis, angle}]}.
export function applyPosePoint(v, pj) {
  let q = v;
  const rots = pj.rots || [{ axis: pj.axis, angle: pj.angle }];
  for (const r of rots) {
    const rel = [q[0]-pj.pos[0], q[1]-pj.pos[1], q[2]-pj.pos[2]];
    const rr = rotVec(rel, r.axis, r.angle);
    q = [rr[0]+pj.pos[0], rr[1]+pj.pos[1], rr[2]+pj.pos[2]];
  }
  return q;
}

export function poseJointsFromRoles(roleRots, jointPositions, mapping) {
  // roleRots: [{role, axis, angleDeg}] or [{role, rots: [{axis, angleDeg}]}]
  // Returns {boneName: {pos, rots: [{axis, angle(rad)}]}} or null + missing role.
  const out = {};
  for (const rr of roleRots) {
    const bone = resolveBone(rr.role, jointPositions, mapping);
    if (!bone) return { poseJoints: null, missingRole: rr.role };
    const rots = (rr.rots || [{ axis: rr.axis, angleDeg: rr.angleDeg }])
      .map((r) => ({ axis: r.axis, angle: r.angleDeg * Math.PI / 180 }));
    out[bone] = { pos: jointPositions[bone], rots };
  }
  return { poseJoints: out, missingRole: null };
}

// ---------- LBS stretch (moved verbatim from test/test-nv2.js) ----------
// positions: flat xyz. indices: flat triangle indices (or null -> null).
// weightFor(vi) -> [{jointKey, w}]. poseJoints: {jointKey: {pos, axis, angle} | {pos, rots}}.
// Returns {p95, max, n} of edge-length ratios on sampled triangles.
export function edgeStretch(positions, indices, weightFor, poseJoints, maxTris = 3000) {
  if (!indices) return { p95: null, max: null, n: 0 };
  const ratios = [];
  const total = Math.floor(indices.length / 3);
  const stride = Math.max(1, Math.floor(total / maxTris));
  const at = (vi) => [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
  for (let t = 0; t < total; t += stride) {
    const tri = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
    const rest = tri.map(at);
    const posed = tri.map((vi, k) => {
      const v = rest[k];
      const ws = weightFor(vi);
      if (!ws || !ws.length) return v;
      const out = [0, 0, 0];
      for (const { jointKey, w } of ws) {
        const pj = poseJoints[jointKey];
        const q = pj ? applyPosePoint(v, pj) : v;
        out[0] += w * q[0]; out[1] += w * q[1]; out[2] += w * q[2];
      }
      return out;
    });
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const rl = Math.hypot(rest[a][0]-rest[b][0], rest[a][1]-rest[b][1], rest[a][2]-rest[b][2]);
      if (rl < 1e-6) continue;
      const pl = Math.hypot(posed[a][0]-posed[b][0], posed[a][1]-posed[b][1], posed[a][2]-posed[b][2]);
      ratios.push(pl / rl);
    }
  }
  if (!ratios.length) return { p95: null, max: null, n: 0 };
  ratios.sort((a, b) => a - b);
  return { p95: ratios[Math.floor(ratios.length * 0.95)], max: ratios[ratios.length - 1], n: ratios.length };
}

// Sampled vertices with their skin weights (cap keeps the neighbor test fast).
export function buildSamples(positions, weightFor, cap = 4000) {
  const n = Math.floor(positions.length / 3);
  const stride = Math.max(1, Math.floor(n / cap));
  const samples = [];
  for (let vi = 0; vi < n; vi += stride) {
    samples.push({ pos: [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]],
      weights: weightFor(vi) || [] });
  }
  return samples;
}

export function poseSamples(samples, poseJoints) {
  return samples.map((s) => {
    if (!s.weights.length) return [...s.pos];
    const out = [0, 0, 0];
    for (const { jointKey, w } of s.weights) {
      const pj = poseJoints[jointKey];
      const q = pj ? applyPosePoint(s.pos, pj) : s.pos;
      out[0] += w * q[0]; out[1] += w * q[1]; out[2] += w * q[2];
    }
    return out;
  });
}

// Neighbor-displacement instability: for each sampled vertex, compare its
// LBS displacement with the mean displacement of its 8 nearest rest-space
// neighbors. Coherent skinning -> ratio ~1. A vertex that moves very
// differently from its spatial neighbors (e.g. an added neck-cylinder vert
// weighted to Neck, sitting ~0.02 m from shell verts weighted to Head)
// stretches hard. Edge-length stretch alone misses this: the cylinder is a
// separate triangle island, so its edges only connect to other cylinder
// verts that move together. Grid-based nearest neighbors (cell 0.02 m):
// true nearest neighbors even on dense meshes, so boundary verts
// ~0.001-0.002 m apart are actually compared.
// (Moved verbatim from test/test-nv2.js.)
export function neighborRatiosGrid(samples, posed, k = 8, cell = 0.02) {
  const grid = new Map();
  const key = (p, dx, dy, dz) => `${Math.floor(p[0]/cell)+dx},${Math.floor(p[1]/cell)+dy},${Math.floor(p[2]/cell)+dz}`;
  samples.forEach((s, i) => {
    const kk = key(s.pos, 0, 0, 0);
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(i);
  });
  const ratios = [];
  for (let i = 0; i < samples.length; i++) {
    let cand = [];
    for (let rad = 1; rad <= 2 && cand.length < k; rad++) {
      cand = [];
      for (let dx = -rad; dx <= rad; dx++) for (let dy = -rad; dy <= rad; dy++) for (let dz = -rad; dz <= rad; dz++) {
        const cellIdx = grid.get(key(samples[i].pos, dx, dy, dz));
        if (cellIdx) for (const j of cellIdx) if (j !== i) cand.push(j);
      }
    }
    const scored = cand.map((j) => {
      const dx = samples[i].pos[0]-samples[j].pos[0], dy = samples[i].pos[1]-samples[j].pos[1], dz = samples[i].pos[2]-samples[j].pos[2];
      return { j, d: Math.sqrt(dx*dx + dy*dy + dz*dz) };
    }).sort((a, b) => a.d - b.d).slice(0, k);
    if (!scored.length) continue;
    const md = [0, 0, 0];
    let mdist = 0;
    for (const b of scored) {
      md[0] += posed[b.j][0]-samples[b.j].pos[0];
      md[1] += posed[b.j][1]-samples[b.j].pos[1];
      md[2] += posed[b.j][2]-samples[b.j].pos[2];
      mdist += b.d;
    }
    md[0] /= scored.length; md[1] /= scored.length; md[2] /= scored.length;
    mdist /= scored.length;
    const di = [posed[i][0]-samples[i].pos[0], posed[i][1]-samples[i].pos[1], posed[i][2]-samples[i].pos[2]];
    ratios.push(1 + Math.hypot(di[0]-md[0], di[1]-md[1], di[2]-md[2]) / Math.max(mdist, 1e-4));
  }
  if (!ratios.length) return { p95: null, max: null, n: 0 };
  ratios.sort((a, b) => a - b);
  return { p95: ratios[Math.floor(ratios.length * 0.95)], max: ratios[ratios.length - 1], n: ratios.length };
}

// ---------- symmetry (extended from test/test-nv2.js) ----------
// Worst relative segment-length difference over left/right bone pairs, in
// BOTH naming conventions (Mixamo LeftArm/... and generated-rig UpperArm_L/...).
// Pairs with a missing bone are skipped; with no usable pair the result is
// null (unmeasured), not 0.
const SYMMETRY_PAIRS = [
  ['LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm'],
  ['LeftUpLeg', 'LeftLeg', 'RightUpLeg', 'RightLeg'],
  ['LeftLeg', 'LeftFoot', 'RightLeg', 'RightFoot'],
  ['UpperArm_L', 'ForeArm_L', 'UpperArm_R', 'ForeArm_R'],
  ['Thigh_L', 'Calf_L', 'Thigh_R', 'Calf_R'],
  ['Calf_L', 'Foot_L', 'Calf_R', 'Foot_R'],
  // BOSS1-TESTRIG65-FIX 2026-12-01: Blender conventions. boss1's rig is
  // mirror-symmetric (thigh 0.2202/0.2202 m, calf 0.1458/0.1458 m, upper
  // arm 0.2730/0.2730 m) but symmetryDiff returned null — no pair matched
  // its names — and scoreTestRig scored that null as 0/10. The GLB stores
  // dotted names (UpperArm.L); the browser's THREE skeleton carries the
  // dotless form (UpperArmL); cover both so the pair is found either way.
  ['UpperArm.L', 'LowerArm.L', 'UpperArm.R', 'LowerArm.R'],
  ['UpperLeg.L', 'LowerLeg.L', 'UpperLeg.R', 'LowerLeg.R'],
  ['LowerLeg.L', 'Foot.L', 'LowerLeg.R', 'Foot.R'],
  ['UpperArmL', 'LowerArmL', 'UpperArmR', 'LowerArmR'],
  ['UpperLegL', 'LowerLegL', 'UpperLegR', 'LowerLegR'],
  ['LowerLegL', 'FootL', 'LowerLegR', 'FootR'],
];
export function symmetryDiff(jointPosByName) {
  const byStripped = new Map();
  for (const name of Object.keys(jointPosByName)) byStripped.set(stripPrefix(name), jointPosByName[name]);
  const seg = (a, b) => {
    const A = byStripped.get(a), B = byStripped.get(b);
    if (!A || !B) return null;
    return Math.hypot(A[0]-B[0], A[1]-B[1], A[2]-B[2]);
  };
  let worst = 0, used = 0;
  for (const [a1, a2, b1, b2] of SYMMETRY_PAIRS) {
    const la = seg(a1, a2), lb = seg(b1, b2);
    if (la && lb && la > 0) { worst = Math.max(worst, Math.abs(la - lb) / la); used++; }
  }
  return used ? worst : null;
}

// ---------- joints-inside: point-in-mesh by ray casting ----------
// Casts 3 rays (+X/+Y/+Z) from each joint; a ray with an odd crossing count
// means "inside" along that axis; majority of 3 votes decides. Triangles
// are prefiltered by AABB so the test stays fast on 50k-tri meshes.
// Each ray origin is jittered by ~0.1-0.3 mm in the two perpendicular
// axes: without it a ray that passes exactly through a shared triangle edge
// or vertex is counted twice (once per adjacent triangle) and flips the
// parity — e.g. the exact centre of a cube, whose three axis rays all hit
// face diagonals. The jitter is far below any anatomical scale, so it only
// breaks exact degeneracies, never a real inside/outside verdict.
// Returns {frac, inside, total, unmeasured, reason}. indices === null ->
// unmeasured (null frac), never guessed.
function buildTriangles(positions, indices) {
  const tris = [];
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    // Skip degenerate triangles (zero area).
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (nx * nx + ny * ny + nz * nz < 1e-18) continue;
    tris.push({ ax, ay, az, bx, by, bz, cx, cy, cz,
      minX: Math.min(ax, bx, cx), maxX: Math.max(ax, bx, cx),
      minY: Math.min(ay, by, cy), maxY: Math.max(ay, by, cy),
      minZ: Math.min(az, bz, cz), maxZ: Math.max(az, bz, cz) });
  }
  return tris;
}
function rayHitCount(ox, oy, oz, dx, dy, dz, tris) {
  let hits = 0;
  for (const t of tris) {
    // AABB prefilter: the triangle must straddle the ray line on the two
    // axes perpendicular to the ray, and extend past the origin along it.
    if (dx !== 0) {
      if (oy < t.minY || oy > t.maxY || oz < t.minZ || oz > t.maxZ || t.maxX <= ox) continue;
    } else if (dy !== 0) {
      if (ox < t.minX || ox > t.maxX || oz < t.minZ || oz > t.maxZ || t.maxY <= oy) continue;
    } else {
      if (ox < t.minX || ox > t.maxX || oy < t.minY || oy > t.maxY || t.maxZ <= oz) continue;
    }
    // Möller–Trumbore.
    const e1x = t.bx - t.ax, e1y = t.by - t.ay, e1z = t.bz - t.az;
    const e2x = t.cx - t.ax, e2y = t.cy - t.ay, e2z = t.cz - t.az;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det > -1e-12 && det < 1e-12) continue;
    const inv = 1 / det;
    const tx = ox - t.ax, ty = oy - t.ay, tz = oz - t.az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (tt > 1e-9) hits++;
  }
  return hits;
}
export function jointsInsideList(positions, indices, jointPositions) {
  const names = Object.keys(jointPositions || {});
  if (!names.length) return [];
  if (!indices) return names.map((name) => ({ name, inside: null, unmeasured: true }));
  const tris = buildTriangles(positions, indices);
  if (!tris.length) return names.map((name) => ({ name, inside: null, unmeasured: true }));
  return names.map((name) => {
    const p = jointPositions[name];
    const votes = [
      rayHitCount(p[0], p[1] + 0.00013, p[2] + 0.00029, 1, 0, 0, tris) % 2 === 1,
      rayHitCount(p[0] + 0.00029, p[1], p[2] + 0.00017, 0, 1, 0, tris) % 2 === 1,
      rayHitCount(p[0] + 0.00017, p[1] + 0.00013, p[2], 0, 0, 1, tris) % 2 === 1,
    ];
    return { name, inside: votes.filter(Boolean).length >= 2, unmeasured: false };
  });
}
export function jointsInsideFrac(positions, indices, jointPositions) {
  const names = Object.keys(jointPositions || {});
  if (!names.length) return { frac: null, inside: 0, total: 0, unmeasured: true, reason: 'no joints' };
  if (!indices) return { frac: null, inside: 0, total: names.length, unmeasured: true, reason: 'no triangle indices — point-in-mesh needs triangles' };
  const list = jointsInsideList(positions, indices, jointPositions);
  if (list.length && list[0].unmeasured) return { frac: null, inside: 0, total: names.length, unmeasured: true, reason: 'no usable triangles' };
  const inside = list.filter((r) => r.inside).length;
  return { frac: inside / names.length, inside, total: names.length, unmeasured: false, reason: null };
}

// ---------- per-form helpers (multiform fairness) ----------
// ---------- tự đo dạng khi caller không truyền ----------
// Mọi caller hiện có (js/app.js collectTestRigInput, testrig-3dlabtools-
// page.js) đều KHÔNG truyền proportions/bodyForm nên Test Rig chấm bằng
// điểm chuẩn (trang Test Rig tự thừa nhận). Thay vì sửa từng caller,
// measureTestRig TỰ ĐO dạng từ positions khi chưa có (1 chỗ sửa, mọi
// trang hưởng): trục cổ/đầu thật, đảo chiều gập gối digitigrade,
// floating không chân. Caller đã truyền proportions/bodyForm thì giữ
// nguyên (không đo lại). Không đo được (< 60 verts) thì giữ hành vi cũ.
// Sync/async dùng chung helper này nên 2 bản vẫn cho số giống hệt nhau.
function ensureFormProps(input) {
  if (!input) return input;
  if ((input.proportions && input.proportions.measured) || input.bodyForm) return input;
  const positions = input.positions || [];
  if (positions.length < 180) return input;
  try {
    const triples = [];
    for (let i = 0; i + 2 < positions.length; i += 3) triples.push([positions[i], positions[i + 1], positions[i + 2]]);
    const props = measureBodyProportions(triples);
    if (!props || !props.measured) return input;
    const det = detectBodyForm(triples);
    return { ...input, proportions: props, bodyForm: det || undefined };
  } catch (e) { return input; }
}

// Xem ghi chú input ở đầu file: proportions/bodyForm chỉ thay đổi 3 thứ
// (trục cổ/đầu thật, đảo chiều gập gối digitigrade, floating không chân);
// ngưỡng POSE_P95_MAX / POSE_MAX_MAX và 8-test score KHÔNG đổi.
const LEG_ROLES = ['thighL', 'thighR', 'calfL', 'calfR', 'footL', 'footR'];
function formProps(input) {
  if (!input) return null;
  if (input.proportions && input.proportions.measured) return input.proportions;
  if (input.bodyForm && typeof input.bodyForm === 'object' && input.bodyForm.proportions) return input.bodyForm.proportions;
  return null;
}
function formOf(input) {
  if (!input) return null;
  const bf = input.bodyForm;
  if (typeof bf === 'string') return bf;
  if (bf && typeof bf === 'object') return bf.variantId || bf.form || null;
  return null;
}
function isDigitigrade(input) {
  const p = formProps(input);
  if (p && (p.digitigradeScore ?? 0) >= 0.5) return true;
  if (p && p.flags && p.flags.digitigrade) return true;
  return formOf(input) === 'digitigrade';
}
function isFloating(input) {
  return formOf(input) === 'floating';
}
function poseRotsForForm(pose, input) {
  if (!isDigitigrade(input)) return pose.rots;
  return pose.rots.map((r) => ((r.role === 'calfL' || r.role === 'calfR')
    ? { ...r, angleDeg: -r.angleDeg } : r));
}
function calfFlipped(pose, input) {
  return isDigitigrade(input) && pose.rots.some((r) => r.role === 'calfL' || r.role === 'calfR');
}

// ---------- neck/head surrounding geometry ----------
// Same candidates + radius (0.05 m) as js/rig.js checkNeckHeadGeometry,
// counted directly on the flat positions array.
// proportions (khi có): điểm kiểm tra dịch theo trục cổ/đầu THẬT
// (neckCheckAxis) — đầu chibi to / gù / cổ dài không bị đo sai trục.
// Không có proportions = các điểm chuẩn cũ, bit-identical.
function countVertsNearFlat(positions, point, radius = 0.05) {
  const r2 = radius * radius;
  let n = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const dx = positions[i]-point[0], dy = positions[i+1]-point[1], dz = positions[i+2]-point[2];
    if (dx*dx + dy*dy + dz*dz <= r2) n++;
  }
  return n;
}
export function neckHeadCounts(positions, height, proportions = null) {
  const axis = neckCheckAxis(proportions);
  // Điểm cổ ở z = neckZ (nửa đường đầu→thân), điểm đầu ở z = headZ;
  // bán kính cổ 0.05×H (trụ cổ mỏng), bán kính đầu = headR (vỏ cầu
  // rỗng — điểm ở tâm đầu cách mặt vỏ một bán kính, 0.05H không chạm).
  const neckPts = axis.neck.map((f) => [axis.x * height, f * height, (axis.neckZ ?? axis.z) * height]);
  const headPts = axis.head.map((f) => [axis.x * height, f * height, axis.z * height]);
  return {
    neckVertsNear: Math.max(...neckPts.map((pt) => countVertsNearFlat(positions, pt, 0.05 * height))),
    headVertsNear: Math.max(...headPts.map((pt) => countVertsNearFlat(positions, pt, (axis.headR ?? 0.08) * height))),
  };
}

// ---------- main entry ----------
// See the module header for the input shape. Returns the object
// scoreTestRig(m) takes, plus poseChecks / stretchEdge / skinSource /
// unmeasured. Never throws on missing data: unmeasurable fields come back
// null and are listed in `unmeasured` (the UI shows them as "ước tính" /
// "không đo được" instead of a fake number).
export function measureTestRig(input) {
  input = ensureFormProps(input);
  const positions = input.positions || [];
  const n = Math.floor(positions.length / 3);
  const indices = input.indices || null;
  const jointPositions = input.jointPositions || {};
  const jointNames = input.jointNames || Object.keys(jointPositions);
  const mapping = input.mapping || null;
  const unmeasured = [];

  // Bbox / height / feet.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (positions[i] < minX) minX = positions[i];
    if (positions[i] > maxX) maxX = positions[i];
    if (positions[i + 1] < minY) minY = positions[i + 1];
    if (positions[i + 1] > maxY) maxY = positions[i + 1];
  }
  const height = input.height != null ? input.height : (isFinite(maxY) ? maxY - minY : 1);
  // Dạng bay không chân: feetMinY = null (không trừ điểm oan ở test
  // chân chạm đất — scoreTestRig cho 10/10 khi không đo được).
  const floating = isFloating(input);
  const feetMinY = floating ? null
    : input.feetMinY != null ? input.feetMinY : (isFinite(minY) ? minY : null);
  if (floating) unmeasured.push('feet-ground (floating form — no legs)');

  // ---- skin weights: real attributes, else nearest-bone, else none ----
  let weightFor = null;
  let weightMaxDev = null;
  let unweightedFrac = null;
  let skinSource = null;
  if (input.skinJoints && input.skinWeights) {
    skinSource = 'real';
    const sj = input.skinJoints, sw = input.skinWeights;
    weightMaxDev = 0;
    let unweighted = 0, counted = 0;
    for (let vi = 0; vi < n; vi++) {
      let sum = 0, mx = 0;
      for (let k = 0; k < 4; k++) { const w = sw[vi * 4 + k] || 0; sum += w; if (w > mx) mx = w; }
      weightMaxDev = Math.max(weightMaxDev, Math.abs(sum - 1));
      if (mx === 0) unweighted++;
      counted++;
    }
    unweightedFrac = counted ? unweighted / counted : null;
    weightFor = (vi) => {
      const out = [];
      for (let k = 0; k < 4; k++) {
        const w = sw[vi * 4 + k] || 0;
        if (w <= 0) continue;
        const ji = sj[vi * 4 + k];
        const name = jointNames[ji];
        if (name) out.push({ jointKey: name, w });
      }
      return out;
    };
  } else if (input.segments && input.segments.length) {
    skinSource = 'nearest-bone';
    const triples = [];
    for (let vi = 0; vi < n; vi++) triples.push([positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]]);
    const segs = input.segments.map((s) => ({ a: s.a, b: s.b }));
    const skin = nearestBoneSkinWeights(triples, segs);
    weightMaxDev = skin.maxDev;
    unweightedFrac = n ? skin.unweighted / n : null;
    weightFor = (vi) => (skin.weights[vi] || []).map(({ bone, w }) => {
      const seg = input.segments[bone];
      return { jointKey: seg && seg.joint ? seg.joint : jointNames[bone], w };
    });
  } else {
    skinSource = null;
    weightMaxDev = null;
    unweightedFrac = null;
    unmeasured.push('skin weights (no skin attributes and no rig segments)');
    weightFor = () => [];
  }

  // ---- joints-inside (ray casting) ----
  const inside = jointsInsideFrac(positions, indices, jointPositions);
  const jointsInside = inside.frac;
  if (inside.unmeasured) unmeasured.push(`joints-inside (${inside.reason})`);

  // ---- symmetry (both naming conventions) ----
  const sym = symmetryDiff(jointPositions);
  if (sym == null) unmeasured.push('symmetry (no left/right bone pair found)');

  // ---- neck/head geometry ----
  const nh = (input.neckVertsNear != null && input.headVertsNear != null)
    ? { neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear }
    : neckHeadCounts(positions, height, formProps(input));

  // ---- main stretch (extreme pose; neighbor numbers feed the score) ----
  // Needs real weights: with no skin at all LBS is the identity, which
  // would fake a perfect p95 ~ 1 — so no skin means unmeasured, not 1.0.
  let stretchP95 = null, stretchMax = null, stretchEdge = null, stretchN = 0;
  const extreme = poseJointsFromRoles(EXTREME_POSE, jointPositions, mapping);
  if (skinSource && extreme.poseJoints && weightFor) {
    const samples = buildSamples(positions, weightFor, input.stretchSampleCap || 12000);
    stretchEdge = edgeStretch(positions, indices, weightFor, extreme.poseJoints);
    const instab = neighborRatiosGrid(samples, poseSamples(samples, extreme.poseJoints));
    stretchP95 = instab.p95; stretchMax = instab.max; stretchN = instab.n;
  } else if (!skinSource) {
    unmeasured.push('stretch (no skin weights)');
  } else {
    unmeasured.push(`stretch (extreme pose needs bones${extreme.missingRole ? `: missing ${extreme.missingRole}` : ''})`);
  }

  // ---- H5: 14 pose checks (reported separately, NOT added to the score) ----
  const poseSamplesCache = weightFor ? buildSamples(positions, weightFor, input.poseSampleCap || 4000) : [];
  const poseResults = POSES.map((pose) => {
    if (floating && pose.rots.some((r) => LEG_ROLES.includes(r.role))) {
      return { id: pose.id, label: pose.label, passed: null, p95: null, max: null, reason: 'not-applicable (floating form — no legs)' };
    }
    if (!skinSource) {
      return { id: pose.id, label: pose.label, passed: false, p95: null, max: null, reason: 'no skin weights' };
    }
    const { poseJoints, missingRole } = poseJointsFromRoles(poseRotsForForm(pose, input), jointPositions, mapping);
    if (!poseJoints) {
      return { id: pose.id, label: pose.label, passed: false, p95: null, max: null, reason: `missing bone for role ${missingRole}` };
    }
    const r = neighborRatiosGrid(poseSamplesCache, poseSamples(poseSamplesCache, poseJoints));
    const passed = r.p95 != null && r.p95 <= POSE_P95_MAX && r.max != null && r.max <= POSE_MAX_MAX;
    return { id: pose.id, label: pose.label, passed, p95: r.p95, max: r.max, reason: null,
      ...(calfFlipped(pose, input) ? { signFlipped: true } : {}) };
  });
  const poseChecks = {
    passed: poseResults.filter((r) => r.passed === true).length,
    total: poseResults.filter((r) => r.passed !== null).length,
    results: poseResults,
  };

  return {
    weightMaxDev, unweightedFrac,
    jointsInsideFrac: jointsInside,
    jointsInsideDetail: inside,
    feetMinY, symmetryDiff: sym,
    neckVertsNear: nh.neckVertsNear, headVertsNear: nh.headVertsNear,
    stretchP95, stretchMax, stretchEdge, stretchSamples: stretchN,
    poseChecks, skinSource, unmeasured,
  };
}

// Async twin of measureTestRig: the SAME phases in the SAME order with the
// SAME arithmetic, but it yields to the event loop between phases (and
// between poses) so a progress bar can paint real per-pose progress, and
// it honours an AbortSignal (checked between phases/poses — a cancel
// stops cleanly between steps, never mid-measurement). The sync function
// above is untouched and stays the reference: the test suite asserts this
// async version returns identical numbers on the real nv2 files.
// Progress units (total 23): skin 4, joints-inside 2, symmetry+neck 1,
// extreme stretch 2, poses 1 each x 14. onProgress(done, total, label).
export async function measureTestRigAsync(input, { onProgress = null, signal = null, yieldFn = null } = {}) {
  input = ensureFormProps(input);
  const yieldStep = yieldFn || (() => new Promise((r) => setTimeout(r, 0)));
  const total = 23;
  let done = 0;
  const report = (label) => { if (onProgress) onProgress(done, total, label); };
  const checkCancel = () => { if (signal && signal.aborted) throw new Error('cancelled'); };
  const positions = input.positions || [];
  const n = Math.floor(positions.length / 3);
  const indices = input.indices || null;
  const jointPositions = input.jointPositions || {};
  const jointNames = input.jointNames || Object.keys(jointPositions);
  const mapping = input.mapping || null;
  const unmeasured = [];

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (positions[i] < minX) minX = positions[i];
    if (positions[i] > maxX) maxX = positions[i];
    if (positions[i + 1] < minY) minY = positions[i + 1];
    if (positions[i + 1] > maxY) maxY = positions[i + 1];
  }
  const height = input.height != null ? input.height : (isFinite(maxY) ? maxY - minY : 1);
  const floating = isFloating(input);
  const feetMinY = floating ? null
    : input.feetMinY != null ? input.feetMinY : (isFinite(minY) ? minY : null);
  if (floating) unmeasured.push('feet-ground (floating form — no legs)');

  // ---- skin weights (same 3 branches as the sync version) ----
  checkCancel();
  report('Đang tính trọng số da…');
  await yieldStep();
  let weightFor = null;
  let weightMaxDev = null;
  let unweightedFrac = null;
  let skinSource = null;
  if (input.skinJoints && input.skinWeights) {
    skinSource = 'real';
    const sj = input.skinJoints, sw = input.skinWeights;
    weightMaxDev = 0;
    let unweighted = 0, counted = 0;
    for (let vi = 0; vi < n; vi++) {
      let sum = 0, mx = 0;
      for (let k = 0; k < 4; k++) { const w = sw[vi * 4 + k] || 0; sum += w; if (w > mx) mx = w; }
      weightMaxDev = Math.max(weightMaxDev, Math.abs(sum - 1));
      if (mx === 0) unweighted++;
      counted++;
    }
    unweightedFrac = counted ? unweighted / counted : null;
    weightFor = (vi) => {
      const out = [];
      for (let k = 0; k < 4; k++) {
        const w = sw[vi * 4 + k] || 0;
        if (w <= 0) continue;
        const ji = sj[vi * 4 + k];
        const name = jointNames[ji];
        if (name) out.push({ jointKey: name, w });
      }
      return out;
    };
  } else if (input.segments && input.segments.length) {
    skinSource = 'nearest-bone';
    const triples = [];
    for (let vi = 0; vi < n; vi++) triples.push([positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]]);
    const segs = input.segments.map((s) => ({ a: s.a, b: s.b }));
    const skin = nearestBoneSkinWeights(triples, segs);
    weightMaxDev = skin.maxDev;
    unweightedFrac = n ? skin.unweighted / n : null;
    weightFor = (vi) => (skin.weights[vi] || []).map(({ bone, w }) => {
      const seg = input.segments[bone];
      return { jointKey: seg && seg.joint ? seg.joint : jointNames[bone], w };
    });
  } else {
    skinSource = null;
    weightMaxDev = null;
    unweightedFrac = null;
    unmeasured.push('skin weights (no skin attributes and no rig segments)');
    weightFor = () => [];
  }
  done += 4;
  report('Đã tính trọng số da');

  // ---- joints-inside (ray casting) ----
  checkCancel();
  report('Đang đo khớp trong mesh…');
  await yieldStep();
  const inside = jointsInsideFrac(positions, indices, jointPositions);
  const jointsInside = inside.frac;
  if (inside.unmeasured) unmeasured.push(`joints-inside (${inside.reason})`);
  done += 2;
  report(`Khớp trong mesh: ${inside.inside ?? '?'}/${inside.total ?? '?'}`);

  // ---- symmetry + neck/head ----
  checkCancel();
  const sym = symmetryDiff(jointPositions);
  if (sym == null) unmeasured.push('symmetry (no left/right bone pair found)');
  const nh = (input.neckVertsNear != null && input.headVertsNear != null)
    ? { neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear }
    : neckHeadCounts(positions, height, formProps(input));
  done += 1;
  report('Đã đo đối xứng + cổ/đầu');
  await yieldStep();

  // ---- main stretch (extreme pose) ----
  checkCancel();
  report('Đang đo biến dạng (tư thế cực đoan)…');
  await yieldStep();
  let stretchP95 = null, stretchMax = null, stretchEdge = null, stretchN = 0;
  const extreme = poseJointsFromRoles(EXTREME_POSE, jointPositions, mapping);
  if (skinSource && extreme.poseJoints && weightFor) {
    const samples = buildSamples(positions, weightFor, input.stretchSampleCap || 12000);
    stretchEdge = edgeStretch(positions, indices, weightFor, extreme.poseJoints);
    const instab = neighborRatiosGrid(samples, poseSamples(samples, extreme.poseJoints));
    stretchP95 = instab.p95; stretchMax = instab.max; stretchN = instab.n;
  } else if (!skinSource) {
    unmeasured.push('stretch (no skin weights)');
  } else {
    unmeasured.push(`stretch (extreme pose needs bones${extreme.missingRole ? `: missing ${extreme.missingRole}` : ''})`);
  }
  done += 2;
  report('Đã đo biến dạng');

  // ---- 14 pose checks, one yield + one progress report per pose ----
  const poseSamplesCache = weightFor ? buildSamples(positions, weightFor, input.poseSampleCap || 4000) : [];
  const poseResults = [];
  for (let pi = 0; pi < POSES.length; pi++) {
    checkCancel();
    const pose = POSES[pi];
    report(`Đang đo tư thế ${pi + 1}/14: ${pose.label}`);
    await yieldStep();
    if (floating && pose.rots.some((r) => LEG_ROLES.includes(r.role))) {
      poseResults.push({ id: pose.id, label: pose.label, passed: null, p95: null, max: null, reason: 'not-applicable (floating form — no legs)' });
    } else if (!skinSource) {
      poseResults.push({ id: pose.id, label: pose.label, passed: false, p95: null, max: null, reason: 'no skin weights' });
    } else {
      const { poseJoints, missingRole } = poseJointsFromRoles(poseRotsForForm(pose, input), jointPositions, mapping);
      if (!poseJoints) {
        poseResults.push({ id: pose.id, label: pose.label, passed: false, p95: null, max: null, reason: `missing bone for role ${missingRole}` });
      } else {
        const r = neighborRatiosGrid(poseSamplesCache, poseSamples(poseSamplesCache, poseJoints));
        const passed = r.p95 != null && r.p95 <= POSE_P95_MAX && r.max != null && r.max <= POSE_MAX_MAX;
        poseResults.push({ id: pose.id, label: pose.label, passed, p95: r.p95, max: r.max, reason: null,
          ...(calfFlipped(pose, input) ? { signFlipped: true } : {}) });
      }
    }
    done += 1;
    report(`Đã đo tư thế ${pi + 1}/14: ${pose.label}`);
  }
  const poseChecks = {
    passed: poseResults.filter((r) => r.passed === true).length,
    total: poseResults.filter((r) => r.passed !== null).length,
    results: poseResults,
  };

  return {
    weightMaxDev, unweightedFrac,
    jointsInsideFrac: jointsInside,
    jointsInsideDetail: inside,
    feetMinY, symmetryDiff: sym,
    neckVertsNear: nh.neckVertsNear, headVertsNear: nh.headVertsNear,
    stretchP95, stretchMax, stretchEdge, stretchSamples: stretchN,
    poseChecks, skinSource, unmeasured,
  };
}
