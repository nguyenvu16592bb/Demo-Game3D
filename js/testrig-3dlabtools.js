// testrig-3dlabtools.js — Test Rig KIỂU 3DLabTools, RIÊNG BIỆT (pure module).
// NEW FILE, Round 6 (2026-11-29): a standalone re-implementation of the
// REAL 3DLabTools Test Rig behaviour, observed live on
// https://3dlabtools.com/vi/tools/animation (2026-11-29 ~13:18), as its own
// button/page. It does NOT touch the clone's old Test Rig (js/testrig.js /
// js/testrig-measure.js POSES / js/app.js onTestRig) — it only IMPORTS the
// shared measurement module and reads its results.
//
// What is copied from the real site (observed behaviour):
//   - the exact 14 poses (Rest, Raise Arms, Arms Forward, Bend Elbows,
//     Wrist Flex, Finger Curl, Finger Spread, Hip Flex, Knee Bend,
//     Ankle Flex, Ball / Toe Bend, Legs Apart, Combined Crouch,
//     Combined Reach)
//   - the 5-category scoring formula: Structure /20 + Skin weights /25 +
//     Deformation /30 + Topology /10 + Confidence /15 = /100, PASS >= 70
//     (real example on nv2_NeckFix: 68/100 = 20+19+6+10+13)
//   - the 14 anatomical-confidence regions (Torso ... Fingers, Toes)
//   - the "Vẫn chấp nhận bộ xương" behaviour: accepting changes ONLY the
//     usage status (→ AVAILABLE); the score stays as measured.
// What is SELF-DEFINED (the real algorithm is not public, documented):
//   - the per-category point curves below (calibrated so the total lands in
//     the same band as the clone's old 8-test score on the same rigs)
//   - the pose pass thresholds (p95 <= 2.0 and max <= 20, same as the
//     clone's old pose checks)
//   - the anatomical-confidence formula (reused from js/rig-ai.js
//     detectRegions: vertex evidence + left/right symmetry, floor 0.15)
//   - the Topology proxy (degenerate-triangle fraction) and the diagnostics
//     definitions (see computeDiagnostics).
//
// HONEST DIVERGENCE (do not "fix" by forcing numbers): the clone measures
// ITS OWN skinning. On nv2_NeckFix the clone's nearest-bone skin is much
// smoother than 3DLabTools' own auto-skin (max stretch ~9.80x vs the real
// tool's 110.47x), so this button reports a HIGHER score and more passed
// poses than the real site did (real: 68/100 FAIL, 2/14 poses). This module
// reports the clone's honest measurement under the real formula/poses —
// it never forces the score down to 68 or the poses down to 2/14.
import {
  measureTestRig, resolveBone, buildSamples, poseSamples,
  neighborRatiosGrid, POSE_P95_MAX, POSE_MAX_MAX, EXTREME_POSE,
} from './testrig-measure.js';
import { autoMap } from './mapping.js';
import { detectRegions, REGIONS } from './rig-ai.js';
import { skinWeights as nearestBoneSkinWeights } from './rig.js';

export const TESTRIG_3DLABTOOLS_PASS = 70;
export const TESTRIG_3DLABTOOLS_VERSION = '1.0.0';

// ---------- the real site's 14 poses ----------
// Angles in degrees. World axes of the rest pose: the character faces +Z,
// +X is its left, +Y is up, limbs hang down (-Y).
//   raise   = sideways (about Z; mirrored sign on the right side)
//   forward = swing forward (about X, -90° moves a hanging limb to +Z)
//   bend    = elbow/knee flexion (about X; elbow forward -°, knee back +°)
// 'role' resolves through the 23-role mapping first, then by bone name
// (see resolvePoseBones). 'fingerL'/'fingerR' resolve to ALL finger-01
// bones of that hand; if none exist the pose reports no movement (REVIEW),
// exactly as the real site did for Finger Curl/Spread on nv2.
export const POSES_3DLABTOOLS = [
  { id: 'rest', label: 'Rest', rots: [] },
  { id: 'raise-arms', label: 'Raise Arms', rots: [
    { role: 'upperArmL', axis: [0, 0, 1], angleDeg: 120 },
    { role: 'upperArmR', axis: [0, 0, 1], angleDeg: -120 }] },
  { id: 'arms-forward', label: 'Arms Forward', rots: [
    { role: 'upperArmL', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -90 }] },
  { id: 'bend-elbows', label: 'Bend Elbows', rots: [
    { role: 'foreArmL', axis: [1, 0, 0], angleDeg: -120 },
    { role: 'foreArmR', axis: [1, 0, 0], angleDeg: -120 }] },
  { id: 'wrist-flex', label: 'Wrist Flex', rots: [
    { role: 'wristL', axis: [1, 0, 0], angleDeg: -45 },
    { role: 'wristR', axis: [1, 0, 0], angleDeg: -45 }] },
  { id: 'finger-curl', label: 'Finger Curl', rots: [
    { role: 'fingerL', axis: [1, 0, 0], angleDeg: -60 },
    { role: 'fingerR', axis: [1, 0, 0], angleDeg: -60 }] },
  { id: 'finger-spread', label: 'Finger Spread', rots: [
    { role: 'fingerL', axis: [0, 0, 1], angleDeg: 20 },
    { role: 'fingerR', axis: [0, 0, 1], angleDeg: -20 }] },
  { id: 'hip-flex', label: 'Hip Flex', rots: [
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'thighR', axis: [1, 0, 0], angleDeg: -90 }] },
  { id: 'knee-bend', label: 'Knee Bend', rots: [
    { role: 'calfL', axis: [1, 0, 0], angleDeg: 90 },
    { role: 'calfR', axis: [1, 0, 0], angleDeg: 90 }] },
  { id: 'ankle-flex', label: 'Ankle Flex', rots: [
    { role: 'footL', axis: [1, 0, 0], angleDeg: -45 },
    { role: 'footR', axis: [1, 0, 0], angleDeg: -45 }] },
  { id: 'ball-toe-bend', label: 'Ball / Toe Bend', rots: [
    { role: 'toeL', axis: [1, 0, 0], angleDeg: -30 },
    { role: 'toeR', axis: [1, 0, 0], angleDeg: -30 }] },
  { id: 'legs-apart', label: 'Legs Apart', rots: [
    { role: 'thighL', axis: [0, 0, 1], angleDeg: 45 },
    { role: 'thighR', axis: [0, 0, 1], angleDeg: -45 }] },
  { id: 'combined-crouch', label: 'Combined Crouch', rots: [
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -60 },
    { role: 'thighR', axis: [1, 0, 0], angleDeg: -60 },
    { role: 'calfL', axis: [1, 0, 0], angleDeg: 60 },
    { role: 'calfR', axis: [1, 0, 0], angleDeg: 60 }] },
  { id: 'combined-reach', label: 'Combined Reach', rots: [
    { role: 'upperArmL', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'chest', axis: [1, 0, 0], angleDeg: 30 }] },
];

// ---------- pose bone resolution (extends testrig-measure's 12 roles) ----------
const stripPrefix = (name) => String(name).replace(/^mixamorig:/, '');
function byStrippedMap(jointPositions) {
  const m = new Map();
  for (const name of Object.keys(jointPositions)) m.set(stripPrefix(name), name);
  return m;
}
const POSE_ROLE_BONES = {
  wristL: ['Wrist_L', 'LeftHand', 'Hand_L', 'Palm_L'],
  wristR: ['Wrist_R', 'RightHand', 'Hand_R', 'Palm_R'],
  toeL: ['Ball_L', 'LeftToeBase', 'Toe_L', 'ball_l'],
  toeR: ['Ball_R', 'RightToeBase', 'Toe_R', 'ball_r'],
};
const FINGER_BONES = {
  L: ['Thumb01_L', 'Index01_L', 'Middle01_L', 'Ring01_L', 'Pinky01_L',
    'LeftHandThumb1', 'LeftHandIndex1', 'LeftHandMiddle1', 'LeftHandRing1', 'LeftHandPinky1'],
  R: ['Thumb01_R', 'Index01_R', 'Middle01_R', 'Ring01_R', 'Pinky01_R',
    'RightHandThumb1', 'RightHandIndex1', 'RightHandMiddle1', 'RightHandRing1', 'RightHandPinky1'],
};
// The 23-role mapping has handL/handR/toeL/toeR but no wrist role: a wrist
// flex rotates the hand bone (the end of the forearm chain) as its proxy.
const MAP_ROLE_FOR_POSE = { wristL: 'handL', wristR: 'handR', toeL: 'toeL', toeR: 'toeR' };

export function resolvePoseBones(role, jointPositions, mapping) {
  const byStripped = byStrippedMap(jointPositions);
  if (role === 'fingerL') return FINGER_BONES.L.filter((n) => byStripped.has(n)).map((n) => byStripped.get(n));
  if (role === 'fingerR') return FINGER_BONES.R.filter((n) => byStripped.has(n)).map((n) => byStripped.get(n));
  const mapRole = MAP_ROLE_FOR_POSE[role];
  if (mapRole && mapping && mapping[mapRole]) {
    const hit = byStripped.get(stripPrefix(mapping[mapRole]));
    if (hit) return [hit];
  }
  const known = resolveBone(role, jointPositions, mapping);
  if (known) return [known];
  for (const cand of POSE_ROLE_BONES[role] || []) {
    const hit = byStripped.get(cand);
    if (hit) return [hit];
  }
  return [];
}

// ---------- skin weight function (same sources as measureTestRig) ----------
function buildWeightFor(input) {
  const n = Math.floor((input.positions || []).length / 3);
  if (input.skinJoints && input.skinWeights) {
    const sj = input.skinJoints, sw = input.skinWeights, names = input.jointNames || [];
    return {
      source: 'real',
      weightFor: (vi) => {
        const out = [];
        for (let k = 0; k < 4; k++) {
          const w = sw[vi * 4 + k] || 0;
          if (w <= 0) continue;
          const name = names[sj[vi * 4 + k]];
          if (name) out.push({ jointKey: name, w });
        }
        return out;
      },
    };
  }
  if (input.segments && input.segments.length) {
    const triples = [];
    const positions = input.positions || [];
    for (let vi = 0; vi < n; vi++) triples.push([positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]]);
    const segs = input.segments.map((s) => ({ a: s.a, b: s.b }));
    const skin = nearestBoneSkinWeights(triples, segs);
    return {
      source: 'nearest-bone',
      weightFor: (vi) => (skin.weights[vi] || []).map(({ bone, w }) => {
        const seg = input.segments[bone];
        return { jointKey: seg && seg.joint ? seg.joint : (input.jointNames || [])[bone], w };
      }).filter((x) => x.jointKey),
    };
  }
  return { source: null, weightFor: null };
}

// ---------- the 14 pose checks ----------
// Status: 'pass' (p95 <= 2.0 and max <= 20), 'fail' (measured, over a
// threshold), 'review' (no movement possible — no bone resolves for the
// pose, or no skin weights; the real site reported Finger Curl/Spread
// exactly this way: "An optional pose produced no movement").
function runPoses(samples, weightFor, jointPositions, mapping) {
  const results = POSES_3DLABTOOLS.map((pose) => {
    if (!weightFor) {
      return { id: pose.id, label: pose.label, status: 'review', p95: null, max: null, reason: 'no skin weights' };
    }
    const poseJoints = {};
    let resolved = 0;
    for (const r of pose.rots) {
      for (const bone of resolvePoseBones(r.role, jointPositions, mapping)) {
        resolved++;
        if (!poseJoints[bone]) poseJoints[bone] = { pos: jointPositions[bone], rots: [] };
        poseJoints[bone].rots.push({ axis: r.axis, angle: r.angleDeg * Math.PI / 180 });
      }
    }
    // Rest has no rotations: the identity pose, measured as p95 = max = 1.
    if (pose.rots.length === 0) resolved = 1;
    if (resolved === 0) {
      return { id: pose.id, label: pose.label, status: 'review', p95: null, max: null, reason: 'no movement — no bone found for this pose' };
    }
    const r = neighborRatiosGrid(samples, poseSamples(samples, poseJoints));
    const passed = r.p95 != null && r.p95 <= POSE_P95_MAX && r.max != null && r.max <= POSE_MAX_MAX;
    return { id: pose.id, label: pose.label, status: passed ? 'pass' : 'fail', p95: r.p95, max: r.max, reason: null };
  });
  return {
    passed: results.filter((r) => r.status === 'pass').length,
    review: results.filter((r) => r.status === 'review').length,
    fail: results.filter((r) => r.status === 'fail').length,
    total: results.length,
    results,
  };
}

// ---------- 5-category scoring (self-defined curves, see header) ----------
// Each category is measured from the shared measureTestRig() output plus
// the anatomical confidence. An unmeasurable category scores 0 points and
// is flagged `unmeasured` (the UI shows "Chưa đo được") — never a guessed
// number. Category weights are calibrated so the total lands in the same
// band as the clone's old 8-test score on the same rigs.
const round1 = (x) => Math.round(x * 10) / 10;

function topologyScore(input) {
  const { positions, indices } = input;
  if (!indices || indices.length < 3 || !positions || positions.length < 9) {
    return { id: 'topology', label: 'Topology', max: 10, points: 0,
      detail: {}, unmeasured: true, unmeasuredReason: 'no triangle indices' };
  }
  // PROXY (documented): the real site's topology metric is not public.
  // The clone measures the degenerate-triangle fraction on sampled tris.
  const nTris = Math.floor(indices.length / 3);
  const stride = Math.max(1, Math.floor(nTris / 20000));
  let total = 0, deg = 0;
  for (let t = 0; t < nTris; t += stride) {
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3;
    const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (nx * nx + ny * ny + nz * nz < 1e-18) deg++;
    total++;
  }
  const frac = total ? deg / total : 0;
  return { id: 'topology', label: 'Topology', max: 10, points: round1(10 * (1 - frac)),
    detail: { degenerateFrac: frac, degenerate: deg, sampledTris: total }, unmeasured: false };
}

export function scoreCategories3DLabTools(m, confidence, input) {
  // Structure /20: joints-inside (10) + symmetry (5) + neck/head geometry (5)
  const inside = m.jointsInsideFrac;
  const sym = m.symmetryDiff;
  const neckHead = (m.neckVertsNear > 0 && m.headVertsNear > 0) ? 5 : 0;
  const structure = { id: 'structure', label: 'Structure', max: 20,
    points: round1(10 * (inside ?? 0) + 5 * (sym == null ? 0 : (1 - Math.min(1, sym))) + neckHead),
    detail: { jointsInside: inside, symmetry: sym, neckVertsNear: m.neckVertsNear, headVertsNear: m.headVertsNear },
    unmeasured: inside == null || sym == null };
  // Skin weights /25: weight-sum deviation (15) + unweighted fraction (10)
  const dev = m.weightMaxDev, uw = m.unweightedFrac;
  const skin = { id: 'skin', label: 'Skin weights', max: 25,
    points: round1((dev == null ? 0 : 15 * (1 - Math.min(1, dev / 0.01))) + (uw == null ? 0 : 10 * (1 - Math.min(1, uw)))),
    detail: { weightMaxDev: dev, unweightedFrac: uw }, unmeasured: dev == null };
  // Deformation /30: stretch p95 (15) + stretch max (15), neighbor
  // instability from the shared measurement module.
  const p95 = m.stretchP95, mx = m.stretchMax;
  const p95Pts = p95 == null ? 0 : p95 <= 1.5 ? 15 : p95 <= 3 ? 15 * (3 - p95) / 1.5 : 0;
  const mxPts = mx == null ? 0 : mx <= 2 ? 15 : mx <= 10 ? 15 * (10 - mx) / 8 : mx <= 50 ? 5 * (50 - mx) / 40 : 0;
  const deformation = { id: 'deformation', label: 'Deformation', max: 30,
    points: round1(p95Pts + mxPts),
    detail: { stretchP95: p95, stretchMax: mx, stretchSamples: m.stretchSamples }, unmeasured: p95 == null };
  // Topology /10 (proxy — see topologyScore)
  const topology = topologyScore(input);
  // Confidence /15: mean of the 14 region confidences.
  const confVals = confidence ? Object.values(confidence).map((r) => r.confidence) : [];
  const meanConf = confVals.length ? confVals.reduce((a, b) => a + b, 0) / confVals.length : null;
  const confidenceCat = { id: 'confidence', label: 'Confidence', max: 15,
    points: meanConf == null ? 0 : round1(15 * meanConf),
    detail: { meanConfidence: meanConf == null ? null : Math.round(meanConf * 1000) / 1000 },
    unmeasured: meanConf == null };
  return [structure, skin, deformation, topology, confidenceCat];
}

// ---------- technical diagnostics ----------
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function lbsPoint(v, ws, poseJoints) {
  if (!ws || !ws.length) return [...v];
  const out = [0, 0, 0];
  for (const { jointKey, w } of ws) {
    const pj = poseJoints[jointKey];
    let q = v;
    if (pj) {
      q = [...v];
      for (const r of pj.rots || []) {
        const rel = [q[0] - pj.pos[0], q[1] - pj.pos[1], q[2] - pj.pos[2]];
        const c = Math.cos(r.angle), s = Math.sin(r.angle), k = r.axis;
        const dot = k[0] * rel[0] + k[1] * rel[1] + k[2] * rel[2];
        const cr = [k[1] * rel[2] - k[2] * rel[1], k[2] * rel[0] - k[0] * rel[2], k[0] * rel[1] - k[1] * rel[0]];
        const rr = [rel[0] * c + cr[0] * s + k[0] * dot * (1 - c), rel[1] * c + cr[1] * s + k[1] * dot * (1 - c), rel[2] * c + cr[2] * s + k[2] * dot * (1 - c)];
        q = [rr[0] + pj.pos[0], rr[1] + pj.pos[1], rr[2] + pj.pos[2]];
      }
    }
    out[0] += w * q[0]; out[1] += w * q[1]; out[2] += w * q[2];
  }
  return out;
}

// Bone name -> anatomical region, by name pattern (approximate, documented).
// Used only to count low-confidence vertices (verts bound to a bone whose
// region confidence is < 0.5).
function boneRegion(name) {
  const n = stripPrefix(name);
  if (/Thumb|Index|Middle|Ring|Pinky/.test(n)) return 'Fingers';
  if (/Toe|Ball/.test(n)) return 'Toes';
  if (/Foot|Talus|Calcaneus|MidFoot|Heel|Ankle/.test(n)) return 'Feet';
  if (/Calf|Knee/.test(n)) return 'Knees';
  if (/Thigh/.test(n)) return 'Legs';
  if (/Hand|Palm|Wrist/.test(n)) return 'Hands';
  if (/ForeArm/.test(n)) return 'Elbows';
  if (/UpperArm|Shoulder|Clavicle/.test(n)) return 'Arms';
  if (/Head/.test(n)) return 'Spine';
  if (/Neck/.test(n)) return 'Spine';
  if (/Spine|Chest/.test(n)) return 'Spine';
  if (/Hips|Pelvis|Root|Sacrum/.test(n)) return 'Pelvis';
  return null;
}

function computeDiagnostics(input, m, samples, weightFor, jointPositions, mapping, confidence, height) {
  const positions = input.positions || [];
  const indices = input.indices || null;
  // Extreme pose (same 2-joint pose the shared module uses for stretch).
  const extremeJoints = {};
  for (const e of EXTREME_POSE) {
    const bone = resolveBone(e.role, jointPositions, mapping);
    if (!bone) continue;
    extremeJoints[bone] = { pos: jointPositions[bone],
      rots: e.rots.map((r) => ({ axis: r.axis, angle: r.angleDeg * Math.PI / 180 })) };
  }
  // Max displacement under the extreme pose, in units of height (the real
  // site reports e.g. "max displacement 0.742 h").
  let maxDispM = null;
  if (weightFor && Object.keys(extremeJoints).length) {
    const posed = poseSamples(samples, extremeJoints);
    let mx = 0;
    for (let i = 0; i < samples.length; i++) mx = Math.max(mx, dist3(posed[i], samples[i].pos));
    maxDispM = mx;
  }
  // Extreme triangles: sampled triangles whose worst edge stretches past
  // 5x under the extreme pose (the real site's "390 extreme triangles",
  // worst pose Raise Arms — here measured on the extreme pose).
  let extremeTris = { count: 0, threshold: 5, worst: [], sampledTris: 0, unmeasured: true, reason: 'no triangle indices or no skin' };
  if (indices && weightFor && Object.keys(extremeJoints).length) {
    const total = Math.floor(indices.length / 3);
    const stride = Math.max(1, Math.floor(total / 3000));
    const at = (vi) => [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
    const worst = [];
    let count = 0, sampled = 0;
    for (let t = 0; t < total; t += stride) {
      sampled++;
      const tri = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
      const rest = tri.map(at);
      const posed = tri.map((vi, k) => lbsPoint(rest[k], weightFor(vi), extremeJoints));
      let mx = 1;
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const rl = dist3(rest[a], rest[b]);
        if (rl < 1e-6) continue;
        mx = Math.max(mx, dist3(posed[a], posed[b]) / rl);
      }
      if (mx > 5) { count++; worst.push({ tri: t, ratio: Math.round(mx * 100) / 100 }); }
    }
    worst.sort((a, b) => b.ratio - a.ratio);
    extremeTris = { count, threshold: 5, worst: worst.slice(0, 10), sampledTris: sampled, unmeasured: false };
  }
  // Rest bind error: |LBS(identity) - rest| over sampled verts. With
  // weights summing to 1 this is ~0 (floating point); a large value means
  // the skin does not reproduce the rest pose.
  let restBind = { avg: null, p95: null, max: null, unmeasured: true };
  if (weightFor && samples.length) {
    const errs = samples.map((s) => {
      const q = lbsPoint(s.pos, s.weights, {});
      return dist3(q, s.pos);
    }).sort((a, b) => a - b);
    const avg = errs.reduce((a, b) => a + b, 0) / errs.length;
    restBind = { avg, p95: errs[Math.floor(errs.length * 0.95)], max: errs[errs.length - 1], unmeasured: false };
  }
  // Unresolved: sampled verts with no weights, or a top weight < 0.5
  // (ambiguous binding).
  let unresolved = { count: 0, total: samples.length, frac: null, unmeasured: true };
  if (weightFor && samples.length) {
    let count = 0;
    for (const s of samples) {
      const top = s.weights.reduce((a, b) => Math.max(a, b.w), 0);
      if (!s.weights.length || top < 0.5) count++;
    }
    unresolved = { count, total: samples.length, frac: count / samples.length, unmeasured: false };
  }
  // Low-confidence verts: verts bound (top weight) to a bone whose region
  // confidence is < 0.5.
  let lowConf = { count: 0, total: samples.length, frac: null, unmeasured: true };
  if (weightFor && samples.length && confidence) {
    let count = 0;
    for (const s of samples) {
      if (!s.weights.length) continue;
      const top = s.weights.reduce((a, b) => (b.w > a.w ? b : a), s.weights[0]);
      const region = boneRegion(top.jointKey);
      if (region && confidence[region] && confidence[region].confidence < 0.5) count++;
    }
    lowConf = { count, total: samples.length, frac: count / samples.length, unmeasured: false };
  }
  return {
    maxDisplacement: maxDispM == null ? null : { meters: maxDispM, heightUnits: height ? maxDispM / height : null },
    extremeTriangles: extremeTris,
    // Transfer counts exist only in the real site's proxy-transfer skinning
    // pipeline; the clone skins by nearest-bone (or keeps the real skin),
    // so there is no transfer step to count. Reported as unmeasured, not 0.
    transferCounts: null,
    transferCountsReason: 'Only 3DLabTools proxy-transfer skinning produces region/neighbor/global/repaired transfer counts; the clone uses nearest-bone skin (or the imported real skin), which has no transfer step.',
    restBindError: restBind,
    unresolved,
    lowConfidenceVerts: lowConf,
  };
}

// ---------- main entry ----------
// input: the same plain-data shape js/testrig-measure.js measureTestRig
// takes (positions, indices, skinJoints, skinWeights, jointNames,
// jointPositions, segments, height, feetMinY, mapping?).
// Returns the full 3DLabTools-style result. Never throws on missing data.
export function runTestRig3DLabTools(input) {
  const positions = input.positions || [];
  const jointPositions = input.jointPositions || {};
  const jointNames = input.jointNames || Object.keys(jointPositions);
  const jointCount = Object.keys(jointPositions).length;
  // Bbox / height / feet (same defaults as measureTestRig).
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (positions[i + 1] < minY) minY = positions[i + 1];
    if (positions[i + 1] > maxY) maxY = positions[i + 1];
  }
  const height = input.height != null ? input.height : (isFinite(maxY) ? maxY - minY : 1);
  const feetMinY = input.feetMinY != null ? input.feetMinY : (isFinite(minY) ? minY : 0);

  // Shared measurement (skin, joints-inside, symmetry, neck/head, stretch).
  const mappingInfo = jointCount ? autoMap(jointNames) : null;
  const mapping = input.mapping || (mappingInfo ? mappingInfo.map : null);
  const m = measureTestRig({ ...input, mapping });

  // ---- no skeleton: the real site's failure, honestly ----
  if (jointCount === 0) {
    const neckMissing = (m.neckVertsNear || 0) === 0;
    const headMissing = (m.headVertsNear || 0) === 0;
    const parts = [
      neckMissing ? 'head (Neck has no surrounding geometry)' : null,
      headMissing ? 'head (Head has no surrounding geometry)' : null,
    ].filter(Boolean);
    const skeletonError = parts.length
      ? `Skeleton not usable: ${parts.join('; ')}. Skin weights were not generated.`
      : 'No skeleton found — generate a skeleton before running Test Rig.';
    return {
      skeletonUsable: false, skeletonError, score: null, passed: false,
      status: 'NOT_USABLE', categories: null,
      poses: { passed: 0, review: POSES_3DLABTOOLS.length, fail: 0, total: POSES_3DLABTOOLS.length,
        results: POSES_3DLABTOOLS.map((p) => ({ id: p.id, label: p.label, status: 'review', p95: null, max: null, reason: 'no skeleton' })) },
      confidence: null, diagnostics: null,
      mapping: null, jointCount: 0, skinSource: m.skinSource,
      unmeasured: m.unmeasured, accepted: false,
    };
  }

  // ---- 14 real poses ----
  const { weightFor } = buildWeightFor(input);
  const samples = weightFor ? buildSamples(positions, weightFor, 4000) : [];
  const poses = runPoses(samples, weightFor, jointPositions, mapping);

  // ---- anatomical confidence (shared with RIG-AI) ----
  const confidenceRegions = detectRegions(positions, height, feetMinY);
  const meanConfidence = REGIONS.reduce((s, r) => s + (confidenceRegions[r]?.confidence ?? 0), 0) / REGIONS.length;

  // ---- 5-category score ----
  const categories = scoreCategories3DLabTools(m, confidenceRegions, input);
  const score = Math.round(categories.reduce((s, c) => s + (c.points || 0), 0));
  const passed = score >= TESTRIG_3DLABTOOLS_PASS;

  // ---- diagnostics ----
  const diagnostics = computeDiagnostics(input, m, samples, weightFor, jointPositions, mapping, confidenceRegions, height);

  return {
    skeletonUsable: true, skeletonError: null, score, passed,
    status: passed ? 'PASS' : 'REVIEW', categories, poses,
    confidence: { regions: confidenceRegions, mean: Math.round(meanConfidence * 1000) / 1000 },
    diagnostics,
    mapping: mappingInfo ? { mapped: mappingInfo.mapped, total: mappingInfo.total,
      coverage: mappingInfo.coverage, summary: mappingInfo.summary,
      warnings: mappingInfo.warnings } : null,
    jointCount, skinSource: m.skinSource, unmeasured: m.unmeasured, accepted: false,
  };
}

// ---------- "Vẫn chấp nhận bộ xương" (accept) ----------
// Exactly the real site's behaviour: accepting changes ONLY the usage
// status (→ AVAILABLE). The score, categories, poses and diagnostics stay
// exactly as measured. A no-op on a passing result or an already-accepted
// one; a fresh Test Rig run resets `accepted` (the caller creates a new
// result object, so acceptance never survives a re-measurement).
export function acceptSkeleton3DLabTools(result) {
  if (!result || result.score == null || result.passed || result.accepted) return result;
  return { ...result, accepted: true, status: 'AVAILABLE' };
}
