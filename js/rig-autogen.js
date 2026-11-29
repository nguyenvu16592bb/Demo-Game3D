// rig-autogen.js — "Auto Gen": regenerate a rig so it passes Test Rig
// without deformation. CLONE-ONLY feature: the real 3DLabTools site has no
// such button (it only offers "Accept skeleton anyway" on a failing rig).
// Pure (no THREE, no DOM) — runs in Node (harness) and in the browser
// (js/app.js) on the same plain data as js/testrig-measure.js.
//
// What it does, up to 3 rounds, each round re-measured with the shared
// js/testrig-measure.js + js/testrig.js (never a private scorer):
//   (a) fit joints back inside the mesh (ray-cast, like the Test Rig
//       itself measures) — pull an outside joint toward the centroid of
//       the vertices it influences;
//   (b) mirror left/right joint pairs (average |x|, y, z) so symmetry is
//       exact instead of drifted;
//   (c) separate joints stacked on their parent along the bone chain;
//   (d) re-skin by ANATOMICAL REGION (not nearest-bone): torso verts get
//       the spine chain only, arm verts only their arm chain, leg verts
//       only their leg chain, and the robe/skirt panel between the legs
//       gets Hips only — the same region rule that made the hand-rigged
//       NeckFix v2 files measure 14/14 in another job (nearest-bone gave
//       the robe panel 50/50 to both legs and tore it in squat). When the
//       rig already has a real skin (imported rig), vertices whose
//       original weights are already region-clean are BLENDED with the
//       region assignment (keeps the painted gradients, e.g. across the
//       elbow); vertices with cross-region influences are fully reassigned
//       by region. Generated rigs (no original skin) get the pure region
//       assignment. Then Laplacian smoothing x2 over mesh adjacency +
//       renormalisation.
// A round is kept only if (score, poses) improves; otherwise the best rig
// seen so far is kept and the loop stops. Nothing is faked: if 14/14 is
// not reached after 3 rounds the result says so and lists what still fails.
// Joint count and joint names are preserved; the original rig is returned
// so the UI can offer "Restore previous rig".
//
// Defaults (measured on the real nv2 files, not guessed): smoothPasses 4 +
// blendOrig 0.7 is the combination that reaches 14/14 on BOTH files
// (Rigged 74/100, NeckFix 90/100). Neighbouring combinations keep squat
// just over the p95 <= 2.0 line on the Rigged file (1.99 vs 2.08) — the
// squat result there sits close to the self-defined threshold, said plainly
// in docs/TOOLS-ROUND6-AUTOGEN.md. A round is kept when poses improve
// (deformation first) or poses stay and the score improves; a 1-point
// score dip for +1 passed pose is accepted.
import { measureTestRig, resolveBone, jointsInsideList, buildSamples, poseSamples, neighborRatiosGrid } from './testrig-measure.js';
import { scoreTestRig } from './testrig.js';
import { distPointSegment, skinWeights as nearestBoneSkinWeights } from './rig.js';

export const AUTOGEN_MAX_ROUNDS = 3;
export const AUTOGEN_TARGET_SCORE = 70;
export const AUTOGEN_TARGET_POSES = 14;

// ---------- 12 animation states (user's list, 2026-11-29) ----------
// Peak-amplitude role rotations per state, in the same format as POSES in
// js/testrig-measure.js (character faces +Z, +X is its left, +Y up).
// Hook/Uppercut/Combo is one state measured as the worst of two sub-poses.
export const STATE_POSES = [
  { id: 'idle', label: 'Idle', rots: [
    { role: 'spine', axis: [1, 0, 0], angleDeg: 2.5 },
    { role: 'upperArmL', axis: [0, 0, 1], angleDeg: 3 },
    { role: 'upperArmR', axis: [0, 0, 1], angleDeg: -3 }] },
  { id: 'walk', label: 'Walk', rots: [
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -28 },
    { role: 'thighR', axis: [1, 0, 0], angleDeg: 28 },
    { role: 'upperArmL', axis: [1, 0, 0], angleDeg: 22 },
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -22 }] },
  { id: 'run', label: 'Run', rots: [
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -45 },
    { role: 'thighR', axis: [1, 0, 0], angleDeg: 45 },
    { role: 'upperArmL', axis: [1, 0, 0], angleDeg: 38 },
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -38 },
    { role: 'spine', axis: [1, 0, 0], angleDeg: 8 }] },
  { id: 'attack', label: 'Attack', rots: [
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -70 },
    { role: 'spine', axis: [0, 1, 0], angleDeg: 25 }] },
  { id: 'jump', label: 'Jump', rots: [
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -40 },
    { role: 'thighR', axis: [1, 0, 0], angleDeg: -40 },
    { role: 'calfL', axis: [1, 0, 0], angleDeg: 40 },
    { role: 'calfR', axis: [1, 0, 0], angleDeg: 40 }] },
  { id: 'wave', label: 'Wave', rots: [
    { role: 'upperArmR', axis: [0, 0, 1], angleDeg: 120 }] },
  { id: 'bow', label: 'Bow', rots: [
    { role: 'spine', axis: [1, 0, 0], angleDeg: 30 },
    { role: 'head', axis: [1, 0, 0], angleDeg: 15 }] },
  { id: 'slash', label: 'Slash', rots: [
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'spine', axis: [0, 1, 0], angleDeg: 30 }] },
  { id: 'thrust', label: 'Thrust', rots: [
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'spine', axis: [0, 1, 0], angleDeg: 15 }] },
  { id: 'jab', label: 'Jab', rots: [
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -60 },
    { role: 'spine', axis: [0, 1, 0], angleDeg: 10 }] },
  { id: 'cross', label: 'Cross', rots: [
    { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -70 },
    { role: 'spine', axis: [0, 1, 0], angleDeg: 35 }] },
  { id: 'hook-uppercut-combo', label: 'Hook / Uppercut / Combo', subPoses: [
    { id: 'hook', rots: [
      { role: 'upperArmR', axis: [0, 0, 1], angleDeg: 60 },
      { role: 'spine', axis: [0, 1, 0], angleDeg: 40 }] },
    { id: 'uppercut', rots: [
      { role: 'upperArmR', axis: [1, 0, 0], angleDeg: -50 },
      { role: 'spine', axis: [0, 1, 0], angleDeg: -10 }] },
  ] },
];

// ---------- helpers ----------
const cloneJoints = (joints) => joints.map((j) => ({ name: j.name, parent: j.parent || null, position: [...j.position] }));
const dist3 = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
const stripPrefix = (name) => String(name).replace(/^mixamorig:/, '');

// weightFor(vi) -> [{jointKey, w}] from real skin arrays.
export function weightForFromSkin(skinJoints, skinWeights, jointNames) {
  return (vi) => {
    const out = [];
    for (let k = 0; k < 4; k++) {
      const w = skinWeights[vi * 4 + k] || 0;
      if (w <= 0) continue;
      const name = jointNames[skinJoints[vi * 4 + k]];
      if (name) out.push({ jointKey: name, w });
    }
    return out;
  };
}

// weightFor from nearest-bone segments (generated rigs without real skin).
// segments: [{a, b, joint}] — joint is the bone name of the segment's child.
export function weightForFromSegments(positions, segments) {
  const triples = [];
  for (let i = 0; i + 2 < positions.length; i += 3) triples.push([positions[i], positions[i + 1], positions[i + 2]]);
  const segs = segments.map((s) => ({ a: s.a, b: s.b }));
  const skin = nearestBoneSkinWeights(triples, segs);
  return (vi) => (skin.weights[vi] || []).map(({ bone, w }) => {
    const seg = segments[bone];
    return { jointKey: seg && seg.joint ? seg.joint : null, w };
  }).filter((x) => x.jointKey);
}

// Build {boneName: {pos, rots:[{axis, angle(rad)}]}} from role rotations.
function poseJointsFor(roleRots, jointPositions, mapping) {
  const out = {};
  for (const rr of roleRots) {
    const bone = resolveBone(rr.role, jointPositions, mapping);
    if (!bone) return null;
    out[bone] = { pos: jointPositions[bone], rots: [{ axis: rr.axis, angle: rr.angleDeg * Math.PI / 180 }] };
  }
  return out;
}

// Measure the 12 states on a skin (weightFor) + joint positions.
// Returns {passed, total, results: [{id, label, p95, max, passed, reason}]}.
// Same pass thresholds as the 14 Test Rig poses (p95 <= 2.0, max <= 20).
export function measureStatePoses(positions, weightFor, jointPositions, mapping) {
  const samples = buildSamples(positions, weightFor, 4000);
  const results = STATE_POSES.map((st) => {
    const variants = st.subPoses || [{ rots: st.rots }];
    let worst = null;
    for (const v of variants) {
      const pj = poseJointsFor(v.rots, jointPositions, mapping);
      if (!pj) { worst = { p95: null, max: null, reason: 'missing bone for a role' }; break; }
      const r = neighborRatiosGrid(samples, poseSamples(samples, pj));
      if (!worst || (r.max != null && (worst.max == null || r.max > worst.max))) {
        worst = { p95: r.p95, max: r.max, reason: null };
      }
    }
    const passed = worst.p95 != null && worst.p95 <= 2.0 && worst.max != null && worst.max <= 20;
    return { id: st.id, label: st.label, p95: worst.p95, max: worst.max, passed, reason: worst.reason };
  });
  return { passed: results.filter((r) => r.passed).length, total: results.length, results };
}

// ---------- measure one clip's peak-frame deformation (M4) ----------
// Peak frame = the frame with the largest total |rotation| across tracks.
// Rotations are applied as world-axis role rotations (Test Rig pose
// convention); hips translations (unit 'm') are skipped — the pose check is
// rotation-only. Returns {p95, max, passed, frame, amp} or null (no
// rotatable tracks). Same pass thresholds as the 14 Test Rig poses
// (p95 <= 2.0, max <= 20). The viewer applies clips as bone-local Euler
// angles, so this is a deformation ESTIMATE, not a playback measurement.
const CLIP_AXIS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const CLIP_ROLE = { spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', hips: 'hips', head: 'head' };
export function measureClipPeak(positions, weightFor, jointPositions, mapping, procClip) {
  if (!procClip || !procClip.tracks || !procClip.tracks.length) return null;
  const frames = Math.max(...procClip.tracks.map((tr) => tr.times.length));
  let bestF = 0, bestAmp = -1;
  for (let f = 0; f < frames; f++) {
    let amp = 0;
    for (const tr of procClip.tracks) if (tr.unit !== 'm') amp += Math.abs(tr.values[f] ?? 0);
    if (amp > bestAmp) { bestAmp = amp; bestF = f; }
  }
  const pj = {};
  for (const tr of procClip.tracks) {
    if (tr.unit === 'm') continue;
    const role = CLIP_ROLE[tr.bone];
    if (!role) continue;
    const bone = resolveBone(role, jointPositions, mapping);
    if (!bone) continue;
    if (!pj[bone]) pj[bone] = { pos: jointPositions[bone], rots: [] };
    pj[bone].rots.push({ axis: CLIP_AXIS[tr.axis], angle: (tr.values[bestF] ?? 0) * Math.PI / 180 });
  }
  if (!Object.keys(pj).length) return null;
  const samples = buildSamples(positions, weightFor, 4000);
  const r = neighborRatiosGrid(samples, poseSamples(samples, pj));
  return { p95: r.p95, max: r.max, passed: r.p95 != null && r.p95 <= 2.0 && r.max != null && r.max <= 20, frame: bestF, amp: +bestAmp.toFixed(1) };
}
export function measureRig(input) {
  const posByName = {};
  input.joints.forEach((j) => { posByName[j.name] = j.position; });
  const m = measureTestRig({
    positions: input.positions, indices: input.indices || null,
    skinJoints: input.skinJoints || null, skinWeights: input.skinWeights || null,
    jointNames: input.jointNames || input.joints.map((j) => j.name),
    jointPositions: posByName, segments: input.segments || null,
    height: input.height, feetMinY: input.feetMinY,
    neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear,
    mapping: input.mapping || null,
  });
  const tr = scoreTestRig(m);
  return { m, tr, score: tr.score, passed: tr.passed,
    poses: m.poseChecks.passed, posesTotal: m.poseChecks.total };
}
function summarizeMeasure(r) {
  return { score: r.score, passed: r.passed, poses: r.poses, posesTotal: r.posesTotal,
    stretchP95: r.m.stretchP95, stretchMax: r.m.stretchMax,
    jointsInside: r.m.jointsInsideDetail ? `${r.m.jointsInsideDetail.inside}/${r.m.jointsInsideDetail.total}` : null,
    symmetry: r.m.symmetryDiff, skinSource: r.m.skinSource };
}

// ---------- anatomical region classification ----------
// Regions: 'head' | 'torso' | 'armL' | 'armR' | 'legL' | 'legR'.
// Priority: the 23-role mapping first (roles are anatomical by definition),
// then bone-name patterns (covers Mixamo, generated Standard 64/133 AND the
// real site's 64-joint tree names: Sacrum/Lumbar/Scapula/Shoulder/Elbow/
// Forearm/Wrist/Palm/Metacarpal/Hip/Thigh/Knee/Calf/Ankle), then inherit
// the parent's region (twists, fingers, IK and other helper bones).
const ROLE_REGION = {
  head: 'head', neck: 'head',
  spine: 'torso', spine2: 'torso', chest: 'torso', upperChest: 'torso', hips: 'torso',
  shoulderL: 'armL', shoulderR: 'armR',
  upperArmL: 'armL', upperArmR: 'armR',
  foreArmL: 'armL', foreArmR: 'armR',
  handL: 'armL', handR: 'armR',
  thighL: 'legL', thighR: 'legR',
  calfL: 'legL', calfR: 'legR',
  footL: 'legL', footR: 'legR',
  toeL: 'legL', toeR: 'legR',
};
function sideOf(name) {
  const n = stripPrefix(name);
  if (/(^|_)L$/.test(n) || n.startsWith('Left')) return 'L';
  if (/(^|_)R$/.test(n) || n.startsWith('Right')) return 'R';
  return null;
}
function regionByName(name) {
  const n = stripPrefix(name);
  const base = n.replace(/^(Left|Right)/, '').replace(/_(L|R)$/, '');
  const side = sideOf(n);
  const arm = side === 'R' ? 'armR' : 'armL';
  const leg = side === 'R' ? 'legR' : 'legL';
  if (/^(Head|Neck|Jaw|Eye|Brow|Cheek|Mouth|Tongue|Eyelid)/.test(base)) return 'head';
  if (/^(Spine|Chest|UpperChest|Pelvis|Hips|Root|Sacrum|Lumbar|CenterOfMass)/.test(base)) return 'torso';
  if (/^(Clavicle|Scapula|Shoulder|UpperArm|Arm|ForeArm|Elbow|Forearm|Wrist|Hand|Palm|Metacarpal|Thumb|Index|Middle|Ring|Pinky|Finger)/.test(base)) return arm;
  if (/^(Thigh|Knee|Calf|Ankle|Foot|Talus|Calcaneus|MidFoot|Ball|Toe|UpLeg|Leg)/.test(base)) return leg;
  if (base === 'Hip') return leg; // leg root in the real 64 tree ("Hip"), vs "Hips" (root, torso)
  return null; // Twist / IK / helpers: inherit from the parent below
}
export function classifyRegions(joints, mapping) {
  const byName = {};
  joints.forEach((j) => { byName[j.name] = j; });
  const roleOfBone = {};
  if (mapping) for (const [role, bone] of Object.entries(mapping)) {
    if (bone && ROLE_REGION[role]) roleOfBone[bone] = ROLE_REGION[role];
  }
  const regions = {};
  const resolve = (name, depth = 0) => {
    if (regions[name]) return regions[name];
    if (roleOfBone[name]) return (regions[name] = roleOfBone[name]);
    const byNameHit = regionByName(name);
    if (byNameHit) return (regions[name] = byNameHit);
    // Inherit from the parent (twists, fingers, IK helpers).
    const parent = byName[name] && byName[name].parent;
    if (parent && depth < 8) {
      const pr = resolve(parent, depth + 1);
      if (pr) return (regions[name] = pr);
    }
    return (regions[name] = 'torso');
  };
  for (const j of joints) resolve(j.name);
  return regions;
}

// ---------- joint fitting ----------
// Pull joints that the ray-cast finds outside the mesh toward the centroid
// of the vertices they influence (dominant bone), capped at 60% of the way
// and 5% of the height per round. Then mirror L/R pairs and separate
// joints stacked on their parent along the chain.
function nearestVertsCentroid(positions, p, k = 64) {
  const n = Math.floor(positions.length / 3);
  const ds = [];
  for (let vi = 0; vi < n; vi++) {
    const dx = positions[vi*3]-p[0], dy = positions[vi*3+1]-p[1], dz = positions[vi*3+2]-p[2];
    ds.push([dx*dx + dy*dy + dz*dz, vi]);
  }
  ds.sort((a, b) => a[0] - b[0]);
  const take = ds.slice(0, Math.min(k, ds.length));
  let sx = 0, sy = 0, sz = 0;
  for (const [, vi] of take) { sx += positions[vi*3]; sy += positions[vi*3+1]; sz += positions[vi*3+2]; }
  return [sx / take.length, sy / take.length, sz / take.length];
}
function mirrorPairs(joints) {
  // base name -> {L, R} in both naming conventions (X_L/X_R, LeftX/RightX).
  const pairs = new Map();
  const add = (base, side, name) => {
    if (!pairs.has(base)) pairs.set(base, {});
    pairs.get(base)[side] = name;
  };
  for (const j of joints) {
    const n = stripPrefix(j.name);
    let m = n.match(/^(.*)_(L|R)$/);
    if (m) { add(m[1], m[2], j.name); continue; }
    m = n.match(/^(Left|Right)(.+)$/);
    if (m) add(m[2], m[1] === 'Left' ? 'L' : 'R', j.name);
  }
  const out = [];
  for (const [base, sides] of pairs) {
    if (sides.L && sides.R) out.push({ base, L: sides.L, R: sides.R });
  }
  return out;
}
function fitJoints(joints, positions, indices, weightFor, height, prioritySet = null) {
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = [...j.position]; });
  const fixes = [];
  const n = Math.floor(positions.length / 3);
  // Dominant-bone vertex centroids (for the pull-toward-mesh step).
  const domSum = {}, domCount = {};
  for (let vi = 0; vi < n; vi++) {
    const ws = weightFor(vi);
    if (!ws.length) continue;
    let best = ws[0];
    for (const w of ws) if (w.w > best.w) best = w;
    const nm = best.jointKey;
    if (!domSum[nm]) { domSum[nm] = [0, 0, 0]; domCount[nm] = 0; }
    domSum[nm][0] += positions[vi*3]; domSum[nm][1] += positions[vi*3+1]; domSum[nm][2] += positions[vi*3+2];
    domCount[nm]++;
  }
  // (a) pull outside joints toward their influenced-vert centroid.
  const outside = indices
    ? jointsInsideList(positions, indices, posByName).filter((r) => r.inside === false)
    : [];
  const fitted = [];
  for (const o of outside) {
    const p = posByName[o.name];
    let target;
    if (domCount[o.name]) {
      const c = domSum[o.name];
      target = [c[0]/domCount[o.name], c[1]/domCount[o.name], c[2]/domCount[o.name]];
    } else {
      target = nearestVertsCentroid(positions, p, 64);
    }
    const d = dist3(p, target);
    if (d < 0.001) continue;
    // M6: a joint the mocap clip moves a lot is pulled harder toward its
    // influenced-vert centroid (85% / 8% of height per round instead of
    // 60% / 5%) so the fix prioritises the joints the clip actually uses.
    const isPriority = prioritySet && prioritySet.has(o.name);
    const step = isPriority
      ? Math.min(0.85, (0.08 * height) / d)
      : Math.min(0.6, (0.05 * height) / d);
    posByName[o.name] = [p[0] + (target[0]-p[0]) * step, p[1] + (target[1]-p[1]) * step, p[2] + (target[2]-p[2]) * step];
    fitted.push(o.name);
  }
  if (fitted.length) fixes.push({ type: 'joint-fit', count: fitted.length, joints: fitted });
  // (b) mirror L/R pairs onto their averaged mirror position.
  let mirrored = 0;
  for (const { L, R } of mirrorPairs(joints)) {
    const a = posByName[L], b = posByName[R];
    const ax = (Math.abs(a[0]) + Math.abs(b[0])) / 2;
    const ay = (a[1] + b[1]) / 2, az = (a[2] + b[2]) / 2;
    const na = [ax, ay, az], nb = [-ax, ay, az];
    if (dist3(a, na) > 0.0005 || dist3(b, nb) > 0.0005) mirrored++;
    posByName[L] = na; posByName[R] = nb;
  }
  if (mirrored) fixes.push({ type: 'mirror', count: mirrored });
  // (c) separate joints stacked on their parent (chain direction, or -Y).
  const byName = {};
  joints.forEach((j) => { byName[j.name] = j; });
  const stacked = [];
  for (const j of joints) {
    if (!j.parent || !posByName[j.parent]) continue;
    const p = posByName[j.name], par = posByName[j.parent];
    if (dist3(p, par) >= 0.004 * height) continue;
    let dir = [0, -1, 0];
    const grand = byName[j.parent] && byName[j.parent].parent;
    if (grand && posByName[grand]) {
      const g = posByName[grand];
      const d = [par[0]-g[0], par[1]-g[1], par[2]-g[2]];
      const len = Math.hypot(d[0], d[1], d[2]);
      if (len > 1e-9) dir = [d[0]/len, d[1]/len, d[2]/len];
    }
    const step = 0.004 * height;
    posByName[j.name] = [par[0] + dir[0]*step, par[1] + dir[1]*step, par[2] + dir[2]*step];
    stacked.push(j.name);
  }
  if (stacked.length) fixes.push({ type: 'destack', count: stacked.length, joints: stacked });
  return { joints: joints.map((j) => ({ name: j.name, parent: j.parent || null, position: posByName[j.name] })), fixes };
}

// ---------- region-based skinning ----------
// Zone rules (heights from the rig's own joints, resolved by role):
//   y >= neckY            -> head/neck chain only
//   hipsY <= y < neckY    -> |x| < torsoHalf: spine chain; else that side's arm chain
//   y < hipsY             -> |x| < robeHalf: Hips only (robe panel between legs)
//                            |x| >= armInner: that side's arm chain (hanging hands)
//                            else: that side's leg chain
// Within the allowed set: 2-bone inverse-distance blend (as in rig.js),
// then Laplacian smoothing x2 over mesh adjacency, cap 4 bones, renormalise.
function keyHeights(posByName, mapping, height) {
  const yOf = (role, fallback) => {
    const bone = resolveBone(role, posByName, mapping);
    if (bone && posByName[bone]) return posByName[bone][1];
    return fallback;
  };
  const xOf = (role, fallback) => {
    const bone = resolveBone(role, posByName, mapping);
    if (bone && posByName[bone]) return Math.abs(posByName[bone][0]);
    return fallback;
  };
  const hipsY = yOf('hips', 0.52 * height);
  const neckY = yOf('neck', 0.80 * height);
  const handX = xOf('handL', 0.22 * height);
  const thighX = xOf('thighL', 0.06 * height);
  const upperArmX = xOf('upperArmL', 0.16 * height);
  return {
    hipsY, neckY,
    robeHalf: 0.5 * thighX,
    torsoHalf: 0.8 * upperArmX,
    armInner: 0.6 * handX,
  };
}
function buildAdjacency(indices, n) {
  const adj = Array.from({ length: n }, () => new Set());
  if (indices) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      adj[a].add(b); adj[a].add(c);
      adj[b].add(a); adj[b].add(c);
      adj[c].add(a); adj[c].add(b);
    }
  }
  return adj.map((s) => [...s]);
}
function laplacianSmooth(weights, adj, passes = 2) {
  // weights: Array<Map<boneIdx, w>>. One pass: w' = 0.5*w + 0.5*mean(neighbours).
  let cur = weights;
  for (let pass = 0; pass < passes; pass++) {
    const next = new Array(cur.length);
    for (let vi = 0; vi < cur.length; vi++) {
      const merged = new Map(cur[vi]);
      const nb = adj[vi];
      if (nb.length) {
        const acc = new Map();
        for (const j of nb) for (const [bone, w] of cur[j]) acc.set(bone, (acc.get(bone) || 0) + w / nb.length);
        for (const [bone, w] of acc) merged.set(bone, (merged.get(bone) || 0) * 0.5 + w * 0.5);
      }
      let sum = 0;
      for (const w of merged.values()) sum += w;
      if (sum > 0) for (const [bone, w] of merged) merged.set(bone, w / sum);
      next[vi] = merged;
    }
    cur = next;
  }
  return cur;
}
export function regionSkin(positions, indices, joints, mapping, height, origSkin = null, smoothPasses = 2, blendOrig = 0.5) {
  const n = Math.floor(positions.length / 3);
  const jointNames = joints.map((j) => j.name);
  const idxByName = new Map(jointNames.map((nm, i) => [nm, i]));
  const posByName = {};
  joints.forEach((j) => { posByName[j.name] = j.position; });
  const regions = classifyRegions(joints, mapping);
  const segments = joints.filter((j) => j.parent && posByName[j.parent])
    .map((j) => ({ a: posByName[j.parent], b: j.position, bone: idxByName.get(j.name), region: regions[j.name] }));
  const byRegion = {};
  const bonesByRegion = {};
  for (const s of segments) (byRegion[s.region] = byRegion[s.region] || []).push(s);
  for (const j of joints) {
    const r = regions[j.name];
    (bonesByRegion[r] = bonesByRegion[r] || new Set()).add(idxByName.get(j.name));
  }
  const hipsBone = idxByName.get((mapping && (mapping.hips || mapping.pelvis)) || 'Hips');
  const hipsIdx = hipsBone !== undefined ? hipsBone : idxByName.get('Pelvis');
  const K = keyHeights(posByName, mapping, height);
  const zoneOf = (x, y) => {
    if (y >= K.neckY) return { regions: ['head'] };
    if (y >= K.hipsY) {
      return Math.abs(x) < K.torsoHalf ? { regions: ['torso'] } : { regions: [x > 0 ? 'armL' : 'armR'] };
    }
    if (Math.abs(x) < K.robeHalf) return { regions: [], hipsOnly: true };
    if (Math.abs(x) >= K.armInner) return { regions: [x > 0 ? 'armL' : 'armR'] };
    return { regions: [x > 0 ? 'legL' : 'legR'] };
  };
  // Nearest-bone 2-bone inverse-distance blend inside an allowed segment set.
  const nearestInZone = (p, allowed) => {
    const ds = allowed.map((s) => ({ bone: s.bone, d: distPointSegment(p, s.a, s.b) }));
    ds.sort((a, b) => a.d - b.d);
    const d0 = Math.max(ds[0].d, 1e-6), d1 = Math.max(ds[1] ? ds[1].d : d0, 1e-6);
    const w0 = (1 / d0) / (1 / d0 + 1 / d1);
    const map = new Map([[ds[0].bone, w0]]);
    if (ds[1] && ds[1].bone !== ds[0].bone) map.set(ds[1].bone, 1 - w0);
    return map;
  };
  // Per-vertex: filter the original skin by region when one is given
  // (keeps the painted gradients, drops wrong-region influences); else
  // nearest-bone inside the allowed set.
  const weights = new Array(n);
  for (let vi = 0; vi < n; vi++) {
    const x = positions[vi*3], y = positions[vi*3+1], z = positions[vi*3+2];
    const zone = zoneOf(x, y);
    if (zone.hipsOnly && hipsIdx !== undefined) {
      weights[vi] = new Map([[hipsIdx, 1]]);
      continue;
    }
    let allowed = [];
    for (const r of zone.regions) if (byRegion[r]) allowed = allowed.concat(byRegion[r]);
    if (!allowed.length) allowed = segments;
    // Arm-safety: a vertex in the leg zone that touches an arm bone
    // (hanging hand resting on the thigh) belongs to the arm, not the leg.
    if (zone.regions[0] === 'legL' || zone.regions[0] === 'legR') {
      const side = x > 0 ? 'armL' : 'armR';
      const armSegs = byRegion[side] || [];
      let dArm = Infinity, dChosen = Infinity;
      for (const s of armSegs) dArm = Math.min(dArm, distPointSegment([x, y, z], s.a, s.b));
      for (const s of allowed) dChosen = Math.min(dChosen, distPointSegment([x, y, z], s.a, s.b));
      if (dArm < 0.005 * height && dArm < 0.5 * dChosen) {
        allowed = armSegs;
        zone.regions = [side];
      }
    }
    if (origSkin) {
      // Blend-clean: if the original weights are already region-clean
      // (every bone with w > 0.01 belongs to this vertex's allowed set —
      // e.g. the elbow, painted UpperArm+ForeArm), blend the original with
      // the region assignment instead of replacing it, so the painted
      // gradients survive. Vertices with cross-region influences (robe
      // panel, inner thigh) are NOT clean and fall through to the pure
      // region assignment below. (Filtering instead — zeroing the
      // cross-region weights — was measured worse on nv2_Rigged: squat
      // 2.30 -> 2.43, score 75 -> 72, because it cuts the Hips<->Thigh
      // gradient to a hard step.)
      const allowedBones = new Set();
      for (const r of zone.regions) if (bonesByRegion[r]) for (const b of bonesByRegion[r]) allowedBones.add(b);
      let clean = true, origTotal = 0;
      const origMap = new Map();
      for (let k = 0; k < 4; k++) {
        const w = origSkin.skinWeights[vi*4+k] || 0;
        if (w <= 0) continue;
        const name = origSkin.jointNames[origSkin.skinJoints[vi*4+k]];
        const ours = name !== undefined ? idxByName.get(name) : undefined;
        if (ours === undefined) { clean = false; continue; }
        origMap.set(ours, (origMap.get(ours) || 0) + w);
        origTotal += w;
        if (w > 0.01 && !allowedBones.has(ours)) clean = false;
      }
      if (clean && origTotal > 0.5) {
        const reg = nearestInZone([x, y, z], allowed);
        const merged = new Map();
        for (const [bone, w] of origMap) merged.set(bone, (w / origTotal) * blendOrig);
        for (const [bone, w] of reg) merged.set(bone, (merged.get(bone) || 0) + w * (1 - blendOrig));
        let sum = 0;
        for (const w of merged.values()) sum += w;
        for (const [bone, w] of merged) merged.set(bone, w / sum);
        weights[vi] = merged;
        continue;
      }
      // Not clean: fall through to the nearest-bone region assignment below.
    }
    weights[vi] = nearestInZone([x, y, z], allowed);
  }
  const adj = buildAdjacency(indices, n);
  const smoothed = laplacianSmooth(weights, adj, smoothPasses);
  // Flatten to n*4 arrays (cap 4 bones, renormalised).
  const skinJoints = new Array(n * 4).fill(0);
  const skinWeights = new Array(n * 4).fill(0);
  let maxDev = 0;
  for (let vi = 0; vi < n; vi++) {
    const entries = [...smoothed[vi].entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    let sum = 0;
    for (const [, w] of entries) sum += w;
    entries.forEach(([bone, w], k) => {
      skinJoints[vi * 4 + k] = bone;
      skinWeights[vi * 4 + k] = sum > 0 ? w / sum : 0;
    });
    maxDev = Math.max(maxDev, Math.abs(1 - entries.reduce((s, [, w]) => s + (sum > 0 ? w / sum : 0), 0)));
  }
  return { skinJoints, skinWeights, jointNames, unweighted: 0, maxDev };
}

// ---------- main loop ----------
// input: {
//   positions (flat xyz, REQUIRED), indices (flat or null),
//   joints: [{name, parent, position}] (REQUIRED — generated or imported),
//   skinJoints, skinWeights, jointNames (real skin; null for generated rigs),
//   segments: [{a, b, joint}] (nearest-bone skin for generated rigs; null
//             when real skin arrays are given),
//   height, feetMinY, neckVertsNear, headVertsNear, mapping (optional),
//   maxRounds (default 3)
// }
// Returns {
//   joints, skinJoints, skinWeights, jointNames, originalJoints,
//   before, after (summaries: score, poses, stretch, jointsInside, symmetry),
//   rounds: [{round, score, poses, fixes, improved, kept}],
//   fixes: [all fixes applied to the kept rig],
//   reached (score>=70 && poses>=13 — the task minimum),
//   fullPass (score>=70 && poses==14 — no deformation in any test pose),
//   remaining: {poses: [failed pose ids], tests: [failed test ids]}
// }
export function autoGenRig(input, opts = {}) {
  const maxRounds = opts.maxRounds || AUTOGEN_MAX_ROUNDS;
  const height = input.height || 1;
  const originalJoints = cloneJoints(input.joints);
  // Optional extra keep signal (M6): opts.keepScore(state) -> number,
  // higher = better (e.g. the negative video-similarity mean error). A
  // round is also kept when it improves keepScore while the Test Rig does
  // not regress — the Test Rig alone cannot see misplaced joints (it
  // measures skin/deformation, and a rig with its arms outside the mesh
  // still scores ~86), so without this the M6 fix loop would discard the
  // very rounds that pull the joints back toward the mesh. Without a
  // keepScore the behaviour is exactly the old one.
  const keepScore = typeof opts.keepScore === 'function' ? opts.keepScore : null;
  const base = {
    positions: input.positions, indices: input.indices || null,
    height, feetMinY: input.feetMinY,
    neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear,
    mapping: input.mapping || null,
  };
  // Baseline: real skin if given, else nearest-bone from the segments.
  let best = {
    joints: cloneJoints(input.joints),
    skinJoints: input.skinJoints || null,
    skinWeights: input.skinWeights || null,
    segments: input.segments || null,
  };
  const measureState = (st) => measureRig({
    ...base, joints: st.joints,
    skinJoints: st.skinJoints, skinWeights: st.skinWeights,
    jointNames: input.jointNames || st.joints.map((j) => j.name),
    segments: st.segments,
  });
  best.measure = measureState(best);
  const baselineMeasure = best.measure;
  const before = summarizeMeasure(best.measure);
  let bestKeep = keepScore ? keepScore(best) : null;
  const rounds = [];
  const fixes = [];
  for (let round = 1; round <= maxRounds; round++) {
    // Target reached: stop — UNLESS a keepScore (M6) is given. The Test Rig
    // target (14/14) does not mean the joints are in the right place (a
    // rig with its arms 30 cm outside the mesh still scores 89/14), so with
    // a keepScore one more round runs and the keep rule decides: it is kept
    // only if the keepScore improves while the Test Rig does not regress.
    // Without a keepScore the behaviour is exactly the old one.
    if (best.measure.score >= AUTOGEN_TARGET_SCORE && best.measure.poses >= AUTOGEN_TARGET_POSES && !keepScore) break;
    // weightFor from the current best skin (real arrays, else nearest-bone).
    const weightFor = best.skinJoints
      ? weightForFromSkin(best.skinJoints, best.skinWeights, input.jointNames || best.joints.map((j) => j.name))
      : weightForFromSegments(input.positions, best.segments || []);
    // (a–c) fit joints, then (d) re-skin by region on the fitted rig.
    // With a real imported skin, regionSkin BLENDS the original weights
    // with the region assignment where the original is already region-clean
    // (keeps the painted elbow gradient); cross-region vertices are fully
    // reassigned. Generated rigs get the pure region assignment.
    // (Filtering instead — zeroing cross-region weights — was measured
    // worse on nv2_Rigged: squat 2.30 -> 2.43, score 75 -> 72.)
    const fitted = fitJoints(best.joints, input.positions, input.indices, weightFor, height, new Set(opts.priorityJoints || []));
    // opts.origSkin (chunked callers): the original skin to blend against
    // when the input skin is already a refit result, so a round-by-round
    // loop (maxRounds=1 per call) behaves exactly like one call with
    // maxRounds=3.
    const origSkin = opts.origSkin || (input.skinJoints
      ? { skinJoints: input.skinJoints, skinWeights: input.skinWeights, jointNames: input.jointNames || input.joints.map((j) => j.name) }
      : null);
    const skin = regionSkin(input.positions, input.indices, fitted.joints, input.mapping || null, height, origSkin, opts.smoothPasses || 4, opts.blendOrig ?? 0.7);
    const cand = {
      joints: fitted.joints,
      skinJoints: skin.skinJoints, skinWeights: skin.skinWeights, segments: null,
    };
    const cm = measureState(cand);
    const roundFixes = [...fitted.fixes, { type: 'reskin', count: 1 }];
    // Keep a round only if it does not regress anything, with poses first:
    // fixing deformation matters more than the 100-point score (both
    // already pass at >= 70). A round that trades 1 score point for +1
    // passed pose is an improvement; a round that trades poses for score
    // is not. The keepScore (M6) is a second keep signal: a round that
    // improves it while the Test Rig does not regress (poses stay, score
    // within 1 point) is also kept — otherwise the joint-fit rounds that
    // the similarity rewards would be discarded (see the keepScore note
    // above).
    const candKeep = keepScore ? keepScore(cand) : null;
    const testRigNoRegress = cm.poses >= best.measure.poses && cm.score >= best.measure.score - 1;
    const improved = cm.poses > best.measure.poses
      || (cm.poses === best.measure.poses && cm.score > best.measure.score)
      || (keepScore && testRigNoRegress && candKeep > bestKeep + 1e-9);
    rounds.push({ round, score: cm.score, poses: cm.poses, fixes: roundFixes, improved, kept: improved, keepScore: candKeep });
    if (improved) {
      best = { ...cand, measure: cm };
      if (keepScore) bestKeep = candKeep;
      fixes.push(...roundFixes);
    } else {
      fixes.push({ type: 'no-improve', round });
      break;
    }
  }
  const after = summarizeMeasure(best.measure);
  return {
    joints: best.joints,
    skinJoints: best.skinJoints, skinWeights: best.skinWeights,
    jointNames: input.jointNames || best.joints.map((j) => j.name),
    originalJoints,
    before, after,
    // Full measurement objects (for the UI to render the test list +
    // pose checks without re-measuring).
    beforeFull: { m: baselineMeasure.m, tr: baselineMeasure.tr },
    afterFull: { m: best.measure.m, tr: best.measure.tr },
    rounds, fixes,
    reached: after.score >= AUTOGEN_TARGET_SCORE && after.poses >= 13,
    fullPass: after.score >= AUTOGEN_TARGET_SCORE && after.poses === AUTOGEN_TARGET_POSES,
    remaining: {
      poses: best.measure.m.poseChecks.results.filter((r) => !r.passed).map((r) => r.id),
      tests: best.measure.tr.tests.filter((t) => !t.passed).map((t) => t.id),
    },
  };
}
