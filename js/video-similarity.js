// video-similarity.js — M6: does a video-mocap clip look like the video?
// Pure module (no THREE, no DOM): works in Node + browser.
// Method: for every landmark frame of the clip, pose the rig with the
// clip's own rotations (forward kinematics, world-axis rotations about each
// ancestor joint — the same convention the Test Rig pose measurement uses),
// project the posed joints to 2D, and compare them with the video's image
// landmarks. The clip's rotations are T-pose-relative, so the FK subtracts
// each rig's rest offset first (restOffsets): the generated Standard 64
// rig hangs its arms at ~-73 deg, the Mixamo rig is a T-pose (~0).
// Both sides are normalised by the person's height and centred
// on the hips, in the frontal (image) plane:
//   rig:  X = (x - hipsX) / heightRig, Y = (hipsY - y) / heightRig
//   video: X = (x - hipsMidX) / heightImg, Y = (hipsMidY - y) / heightImg
//   (image y grows downward, so Y flips it back to up = +)
//   heightRig = rest head-to-ankle distance (meters),
//   heightImg = ears-midpoint-to-ankle-midpoint distance (image fractions,
//   y-down) — the ears sit at the Head joint's height, so this matches
//   heightRig; the nose would sit ~5-10% higher and compress the scale.
//   Both sides are centred on the hips: the rig's centre is the midpoint
//   of the posed thigh bones, the video's is the midpoint of the hip
//   landmarks (the Pelvis bone sits ~2 cm above that midpoint and would
//   shift every joint by 2.4% of height).
// Errors are fractions of height (x100 = % of height).
// Depth is NOT compared: a 2D video only estimates depth, so the check is
// a frontal-plane check by design (a person filmed from the side scores
// badly — the check says so instead of pretending otherwise).
// Compared joints (13 — a landmark AND a rig bone must exist for the role):
//   head (ears midpoint), shoulder (upperArm bone — the mapping's
//   shoulderL role is the clavicle, ~5 cm in from the shoulder landmark),
//   elbowL/R (foreArm bone), wristL/R (hand bone), hipL/R (thigh bone),
//   kneeL/R (calf bone), ankleL/R (foot bone).
// Thresholds are SELF-DEFINED (not a 3DLabTools standard):
//   PASS:   mean error <= 4% of height AND p95 <= 8%
//   REVIEW: mean error <= 7% AND p95 <= 14%
//   else FAIL. Score (0-100) = round(100 * (1 - meanErr / 0.12)) clamped.

import { quatToEulerXYZ, eulerToQuatXYZ, quatApply, quatMultiply } from './clip-tracks.js';
import { sampleTrackAt } from './clip-edit.js';
import { autoGenRig, measureRig } from './rig-autogen.js';

export const SIMILARITY_PASS_MEAN = 0.04;
export const SIMILARITY_PASS_P95 = 0.08;
export const SIMILARITY_REVIEW_MEAN = 0.07;
export const SIMILARITY_REVIEW_P95 = 0.14;

// role -> image landmark name (the rig bone for the role comes from the mapping).
// NOTE: the shoulders compare the upperArm bone, not the mapping's
// shoulderL role — that role is the CLAVICLE, which sits ~5 cm in from
// the MediaPipe shoulder landmark and would add a constant ~6% error.
export const COMPARE_JOINTS = [
  { role: 'head', landmark: 'earsMid' },
  { role: 'upperArmL', landmark: 'left_shoulder' },
  { role: 'upperArmR', landmark: 'right_shoulder' },
  { role: 'foreArmL', landmark: 'left_elbow' },
  { role: 'foreArmR', landmark: 'right_elbow' },
  { role: 'handL', landmark: 'left_wrist' },
  { role: 'handR', landmark: 'right_wrist' },
  { role: 'thighL', landmark: 'left_hip' },
  { role: 'thighR', landmark: 'right_hip' },
  { role: 'calfL', landmark: 'left_knee' },
  { role: 'calfR', landmark: 'right_knee' },
  { role: 'footL', landmark: 'left_ankle' },
  { role: 'footR', landmark: 'right_ankle' },
];

// The 7 clip keys and which role each key's rotation belongs to.
const KEY_ROLE = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };

// Canonical (T-pose) rest direction of each limb, in the frontal plane.
// The clip's rotations are measured against these directions, but a rig's
// own rest pose is usually NOT a T-pose: the generated Standard 64 rig
// hangs its arms at about -73 deg from +X (UpperArm [0.16, 0.76] ->
// ForeArm [0.20, 0.63]), while the Mixamo rig IS a T-pose (offset ~0).
// Without compensation the FK would rotate a hanging arm by the clip's
// T-pose-relative angle and land ~73 deg off (this is what the M6 test
// caught: a perfect synthetic match scored 11% mean error).
// restOffsets() returns the signed Z angle (deg) from the canonical
// direction to the rig's actual rest direction, per clip key; the FK
// subtracts it from the clip's z angle. Only the in-plane (XY) offset is
// compensated — a rig whose limbs point out of the frontal plane at rest
// is not compensated (neither test rig does).
function dirAngleZ(canon, dir) {
  const len = Math.hypot(dir[0], dir[1]);
  if (len < 1e-9) return 0;
  const d = [dir[0] / len, dir[1] / len];
  return Math.atan2(canon[0] * d[1] - canon[1] * d[0], canon[0] * d[0] + canon[1] * d[1]) * 180 / Math.PI;
}
export function restOffsets(restJoints, mapping) {
  const pos = new Map(restJoints.map((j) => [j.name, j.position]));
  const bone = (role) => (mapping || {})[role] && pos.get((mapping || {})[role]);
  const seg = (a, b) => {
    const pa = bone(a), pb = bone(b);
    if (!pa || !pb) return null;
    return [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
  };
  const out = { hips: 0, spine: 0, armL: 0, armR: 0, legL: 0, legR: 0, head: 0 };
  const armL = seg('upperArmL', 'foreArmL');
  if (armL) out.armL = dirAngleZ([1, 0, 0], armL);
  const armR = seg('upperArmR', 'foreArmR');
  if (armR) out.armR = dirAngleZ([-1, 0, 0], armR);
  const legL = seg('thighL', 'calfL');
  if (legL) out.legL = dirAngleZ([0, -1, 0], legL);
  const legR = seg('thighR', 'calfR');
  if (legR) out.legR = dirAngleZ([0, -1, 0], legR);
  const hipL = bone('thighL'), hipR = bone('thighR');
  if (hipL && hipR) out.hips = dirAngleZ([-1, 0, 0], [hipR[0] - hipL[0], hipR[1] - hipL[1], hipR[2] - hipL[2]]);
  const shL = bone('upperArmL'), shR = bone('upperArmR');
  if (shL && shR && hipL && hipR) {
    const torso = [(shL[0] + shR[0]) / 2 - (hipL[0] + hipR[0]) / 2, (shL[1] + shR[1]) / 2 - (hipL[1] + hipR[1]) / 2, 0];
    out.spine = dirAngleZ([0, 1, 0], torso);
  }
  return out;
}

// Sample the clip's rotation for one key at time t -> Euler XYZ degrees.
// restZ (deg) is subtracted from the z angle: the clip is T-pose-relative,
// the rig's rest is not (see restOffsets above).
function clipEulerAt(clip, key, t, restZ = 0) {
  const out = [0, 0, 0];
  for (const tr of clip.tracks) {
    if (tr.bone !== key || tr.unit !== 'deg') continue;
    const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
    out[ai] = sampleTrackAt(tr, t);
  }
  out[2] -= restZ;
  return out;
}

// Hips vertical bob (meters) at time t (0 if the clip has no bob track).
function clipBobAt(clip, t) {
  const tr = clip.tracks.find((x) => x.bone === 'hips' && x.unit === 'm');
  return tr ? sampleTrackAt(tr, t) : 0;
}

// Forward kinematics: pose the rest joints with the clip at time t.
// restJoints: [{name, parent, position}] in hierarchy order (parents
// before children — re-sorted by depth if needed). mapping: role -> bone
// name. Returns {name: [x, y, z]}.
// Convention: each ancestor's clip rotation is applied as a WORLD-axis
// rotation about that ancestor's rest position (same as the Test Rig pose
// measurement), root-to-leaf; the hips bob translates the whole skeleton.
export function poseJointsAtTime(restJoints, clip, mapping, t) {
  // Depth-sort so parents are posed before children.
  const depth = new Map();
  const byName = new Map(restJoints.map((j) => [j.name, j]));
  const getDepth = (name, seen = new Set()) => {
    if (depth.has(name)) return depth.get(name);
    if (seen.has(name)) return 0;
    seen.add(name);
    const j = byName.get(name);
    const d = !j || !j.parent || !byName.has(j.parent) ? 0 : getDepth(j.parent, seen) + 1;
    depth.set(name, d);
    return d;
  };
  const joints = [...restJoints].sort((a, b) => getDepth(a.name) - getDepth(b.name));
  // Clip rotation (quaternion) for each bone, from its role, with the
  // rest-offset removed (clip angles are T-pose-relative; see restOffsets).
  const offsets = restOffsets(restJoints, mapping);
  const boneQuat = new Map();
  const boneForRole = new Map();
  for (const [role, bone] of Object.entries(mapping || {})) boneForRole.set(bone, role);
  for (const [key, role] of Object.entries(KEY_ROLE)) {
    const bone = (mapping || {})[role];
    if (!bone) continue;
    boneQuat.set(bone, eulerToQuatXYZ(clipEulerAt(clip, key, t, offsets[key] || 0)));
  }
  const restPos = new Map(joints.map((j) => [j.name, j.position]));
  const bob = [0, clipBobAt(clip, t), 0];
  const posed = new Map();
  for (const j of joints) {
    // Ancestor chain (root first), each with its clip rotation (if any).
    const chain = [];
    let cur = j;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parent ? byName.get(cur.parent) : null;
    }
    let p = [...restPos.get(j.name)];
    for (const anc of chain) {
      const q = boneQuat.get(anc.name);
      if (!q) continue;
      const pivot = restPos.get(anc.name);
      const rel = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
      const rr = quatApply(q, rel);
      p = [rr[0] + pivot[0], rr[1] + pivot[1], rr[2] + pivot[2]];
    }
    posed.set(j.name, [p[0] + bob[0], p[1] + bob[1], p[2] + bob[2]]);
  }
  return Object.fromEntries(posed);
}

// Total |rotation| amplitude per clip key over the whole clip (degrees,
// summed over frames and axes) — used by the M6 Auto Gen to prioritise
// the joints that move most.
export function motionAmplitudes(clip) {
  const amp = {};
  for (const tr of clip.tracks) {
    if (tr.unit !== 'deg') continue;
    amp[tr.bone] = (amp[tr.bone] || 0) + tr.values.reduce((s, v) => s + Math.abs(v), 0);
  }
  return amp;
}

function p95Of(sorted) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length));
  return sorted[i];
}

// ---------- M6 Auto Gen with mocap ----------
// One Auto Gen run whose joint-fit prioritises the joints the clip moves
// most: the top-3 clip keys by total |rotation| amplitude are mapped to
// their bones (via the input mapping) and passed as priorityJoints, so the
// fit pulls those joints harder toward the mesh (see rig-autogen.js).
// Returns the autoGenRig result plus { priorityBones, amplitudes }.
// The keepScore passed to Auto Gen is the NEGATIVE video-similarity mean
// error (higher = better, unclamped so small improvements still count —
// the 0-100 score stays 0 while the mean error is above 12% and would
// hide them). This is what lets the fix loop keep the rounds that pull
// misplaced joints back toward the mesh even though the Test Rig score
// does not move (it does not measure joint placement).
export function autoGenRigWithMocap(input, clip, opts = {}) {
  const amp = motionAmplitudes(clip);
  const topKeys = Object.entries(amp).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
  const priorityBones = [];
  for (const key of topKeys) {
    const bone = (input.mapping || {})[KEY_ROLE[key]];
    if (bone && !priorityBones.includes(bone)) priorityBones.push(bone);
  }
  const keepScore = (state) => {
    const s = scoreVideoSimilarity(clip, state.joints, input.mapping || null);
    return s && s.meanErr !== null && Number.isFinite(s.meanErr) ? -s.meanErr : -1;
  };
  const gen = autoGenRig(input, { ...opts, priorityJoints: priorityBones, keepScore });
  return { ...gen, priorityBones, amplitudes: amp };
}

// Fix loop: run Auto Gen with the mocap priorities up to maxIterations
// times, stopping when BOTH the Test Rig (>= 70) and the video similarity
// (PASS) pass. Each iteration feeds the previous result back as the new
// input rig. Stops early if a round changes nothing (Auto Gen kept nothing).
// scoreSimilarity(joints) is bound by the caller: (joints) =>
// scoreVideoSimilarity(clip, joints, mapping).
// Returns { iterations: [{ round, autoGen, testRig: {score, poses},
// similarity }], final: { joints, skinJoints, skinWeights, segments },
// bothPass }.
export function fixRigWithMocap(input, clip, { maxIterations = 3, scoreSimilarity } = {}) {
  const iterations = [];
  let current = {
    joints: input.joints.map((j) => ({ ...j })),
    skinJoints: input.skinJoints || null,
    skinWeights: input.skinWeights || null,
    segments: input.segments || null,
  };
  let bothPass = false;
  for (let i = 0; i < maxIterations; i++) {
    const gen = autoGenRigWithMocap(
      { ...input, joints: current.joints, skinJoints: current.skinJoints, skinWeights: current.skinWeights, segments: current.segments },
      clip,
    );
    const testRig = measureRig({
      positions: input.positions, indices: input.indices || null,
      height: input.height, feetMinY: input.feetMinY,
      neckVertsNear: input.neckVertsNear, headVertsNear: input.headVertsNear,
      mapping: input.mapping || null,
      joints: gen.joints, skinJoints: gen.skinJoints, skinWeights: gen.skinWeights,
      jointNames: input.jointNames || gen.joints.map((j) => j.name),
      segments: gen.segments || null,
    });
    const similarity = scoreSimilarity ? scoreSimilarity(gen.joints) : null;
    iterations.push({
      round: i + 1,
      autoGen: gen,
      testRig: { score: testRig.score, poses: testRig.poses },
      similarity,
    });
    current = { joints: gen.joints, skinJoints: gen.skinJoints, skinWeights: gen.skinWeights, segments: gen.segments || null };
    if (testRig.score >= 70 && similarity && similarity.status === 'PASS') { bothPass = true; break; }
    if (!gen.rounds || !gen.rounds.some((r) => r.kept)) break;
  }
  return { iterations, final: current, bothPass };
}

// Score one video-mocap clip against the video it came from.
// clip: a landmarksToClip record (must have landmarkFrames with image
// landmarks). restJoints + mapping: the rig the clip plays on.
// Returns null when the check cannot run (no landmark frames, no comparable
// joints, or no height reference) — with a reason, never a fake score.
export function scoreVideoSimilarity(clip, restJoints, mapping) {
  const frames = clip.landmarkFrames || [];
  if (!frames.length) return null;
  const byName = new Map(restJoints.map((j) => [j.name, j]));
  const restPos = new Map(restJoints.map((j) => [j.name, j.position]));
  const boneFor = (role) => (mapping || {})[role] || null;
  // Height references (both sides).
  const headBone = boneFor('head');
  const footBone = boneFor('footL') || boneFor('footR');
  if (!headBone || !footBone || !restPos.has(headBone) || !restPos.has(footBone)) {
    return { score: null, status: 'UNMEASURED', reason: 'no head/foot bone in the mapping', meanErr: null, p95: null };
  }
  const heightRig = Math.abs(restPos.get(headBone)[1] - restPos.get(footBone)[1]);
  if (heightRig < 0.05) {
    return { score: null, status: 'UNMEASURED', reason: 'rig height reference too small', meanErr: null, p95: null };
  }
  // Comparable joints that exist on this rig.
  const pairs = [];
  for (const { role, landmark } of COMPARE_JOINTS) {
    const bone = boneFor(role);
    if (bone && restPos.has(bone)) pairs.push({ role, bone, landmark });
  }
  if (!pairs.length) {
    return { score: null, status: 'UNMEASURED', reason: 'no comparable joints in the mapping', meanErr: null, p95: null };
  }
  const LANDMARK_INDEX = {
    nose: 0, left_eye_inner: 1, left_eye: 2, left_eye_outer: 3,
    right_eye_inner: 4, right_eye: 5, right_eye_outer: 6,
    left_ear: 7, right_ear: 8, mouth_left: 9, mouth_right: 10,
    left_shoulder: 11, right_shoulder: 12, left_elbow: 13, right_elbow: 14,
    left_wrist: 15, right_wrist: 16, left_pinky: 17, right_pinky: 18,
    left_index: 19, right_index: 20, left_thumb: 21, right_thumb: 22,
    left_hip: 23, right_hip: 24, left_knee: 25, right_knee: 26,
    left_ankle: 27, right_ankle: 28, left_heel: 29, right_heel: 30,
    left_foot_index: 31, right_foot_index: 32,
  };
  const allErrs = [];
  const perFrame = [];
  const perJoint = new Map(pairs.map((p) => [p.role, []]));
  let confSum = 0, confN = 0, lowFrames = 0;
  for (const fr of frames) {
    if (!fr.image) continue;
    const img = fr.image;
    const get = (name) => img[LANDMARK_INDEX[name]];
    const nose = get('nose'), ankleL = get('left_ankle'), ankleR = get('right_ankle');
    const hipL = get('left_hip'), hipR = get('right_hip');
    const earL = get('left_ear'), earR = get('right_ear');
    if (!ankleL || !ankleR || !hipL || !hipR) continue;
    const ankleMidY = (ankleL[1] + ankleR[1]) / 2;
    // Height reference: ears midpoint -> ankle midpoint. The ears sit at
    // the head's centre height (the Head joint's height), so this matches
    // the rig's head-to-ankle reference; the nose sits ~5-10% of height
    // above the Head joint and would compress the video's scale.
    const earsMidY = earL && earR ? (earL[1] + earR[1]) / 2 : null;
    const heightImg = earsMidY !== null ? ankleMidY - earsMidY : (nose ? ankleMidY - nose[1] : 0);
    if (heightImg < 0.05) continue;
    const hipsMidX = (hipL[0] + hipR[0]) / 2;
    const hipsMidY = (hipL[1] + hipR[1]) / 2;
    // Frame confidence: mean visibility of the compared landmarks.
    let fc = 0, fn = 0;
    for (const p of pairs) {
      if (p.landmark === 'earsMid') {
        const el = get('left_ear'), er = get('right_ear');
        if (el) { fc += el[3] ?? 1; fn++; }
        if (er) { fc += er[3] ?? 1; fn++; }
      } else {
        const lm = get(p.landmark);
        if (lm) { fc += lm[3] ?? 1; fn++; }
      }
    }
    const frameConf = fn ? fc / fn : 1;
    confSum += frameConf; confN++;
    if (frameConf < 0.5) lowFrames++;
    const posed = poseJointsAtTime(restJoints, clip, mapping, fr.time);
    // Hips centre: the midpoint of the posed thigh bones — the same
    // definition as the video's hipsMid. The Pelvis bone sits ~2 cm above
    // that midpoint on the generated rig (0.52 vs 0.50), which shifted
    // EVERY joint by 2.4% of height (the M6 test caught it).
    const thighLBone = boneFor('thighL'), thighRBone = boneFor('thighR');
    let hipsPos = posed[boneFor('hips')] || [0, 0, 0];
    if (thighLBone && thighRBone && posed[thighLBone] && posed[thighRBone]) {
      hipsPos = [(posed[thighLBone][0] + posed[thighRBone][0]) / 2, (posed[thighLBone][1] + posed[thighRBone][1]) / 2, (posed[thighLBone][2] + posed[thighRBone][2]) / 2];
    }
    const frameErrs = [];
    for (const p of pairs) {
      let lx, ly;
      if (p.landmark === 'earsMid') {
        const el = get('left_ear'), er = get('right_ear');
        if (!el || !er) continue;
        lx = (el[0] + er[0]) / 2; ly = (el[1] + er[1]) / 2;
      } else {
        const lm = get(p.landmark);
        if (!lm) continue;
        lx = lm[0]; ly = lm[1];
      }
      const rp = posed[p.bone];
      if (!rp) continue;
      const rx = (rp[0] - hipsPos[0]) / heightRig;
      const ry = (rp[1] - hipsPos[1]) / heightRig;
      const vx = (lx - hipsMidX) / heightImg;
      const vy = (hipsMidY - ly) / heightImg;
      const err = Math.hypot(rx - vx, ry - vy);
      frameErrs.push(err);
      allErrs.push(err);
      perJoint.get(p.role).push(err);
    }
    if (frameErrs.length) {
      perFrame.push({ time: fr.time, mean: frameErrs.reduce((a, b) => a + b, 0) / frameErrs.length, confidence: frameConf });
    }
  }
  if (!allErrs.length || !perFrame.length) {
    return { score: null, status: 'UNMEASURED', reason: 'no comparable frames', meanErr: null, p95: null };
  }
  const meanErr = allErrs.reduce((a, b) => a + b, 0) / allErrs.length;
  const sorted = [...allErrs].sort((a, b) => a - b);
  const p95 = p95Of(sorted);
  const score = Math.max(0, Math.min(100, Math.round(100 * (1 - meanErr / 0.12))));
  const status = meanErr <= SIMILARITY_PASS_MEAN && p95 <= SIMILARITY_PASS_P95 ? 'PASS'
    : meanErr <= SIMILARITY_REVIEW_MEAN && p95 <= SIMILARITY_REVIEW_P95 ? 'REVIEW' : 'FAIL';
  const worstFrame = perFrame.reduce((a, b) => (b.mean > a.mean ? b : a), perFrame[0]);
  let worstJoint = null, worstJointMean = -1;
  for (const [role, errs] of perJoint) {
    if (!errs.length) continue;
    const m = errs.reduce((a, b) => a + b, 0) / errs.length;
    if (m > worstJointMean) { worstJointMean = m; worstJoint = role; }
  }
  return {
    score, status, reason: null,
    meanErr, p95,
    meanConfidence: confN ? confSum / confN : null,
    lowConfidenceFrames: lowFrames,
    framesCompared: perFrame.length,
    jointsCompared: pairs.map((p) => p.role),
    worstFrame: { time: worstFrame.time, meanErr: worstFrame.mean, confidence: worstFrame.confidence },
    worstJoint: { role: worstJoint, meanErr: worstJointMean },
  };
}
