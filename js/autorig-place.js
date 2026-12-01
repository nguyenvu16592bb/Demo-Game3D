// autorig-place.js — joint PLACEMENT for "Auto Rig Pro Gen AI — rig WITHOUT
// guessing bones" (Auto Rig Pro Gen AI placement module).
//
// Rule: a joint position comes from a MEASURED landmark whenever one exists
// (source 'measured'). Height ratios are ONLY a fallback for joints with no
// measured landmark, and every such joint is flagged in report.guessed with
// source 'fallback-ratio' and confidence <= 0.5 — never silently guessed.
//
// Pure module: no DOM, no THREE, no network, no API key, no cloud model.
// Read-only imports: js/rig.js (PROFILES for joint NAMES + parentOf,
// HEIGHT_RATIOS for the fallback only, skinWeights for bindWeights,
// BODY_FORM_DEFINITIONS / getBodyFormDefinition), js/body-forms.js (same
// definitions, direct), js/mapping.js (ROLES / autoMap / autoMapQuadruped,
// only to check which joint names map to anatomical roles).
// It does NOT call generateRigFromDefinition() to place joints — that
// function places by ratio, which is exactly what this module must not do.
//
// Input contract (provided by the measure module, js/autorig-measure.js):
//   landmarks = {
//     form: { id, label, kind, confidence, method, reason },
//     height,                       // metres, top of head
//     up,                           // 'y' (default) or 'z' — see UP handling
//     bbox,                         // { min:[x,y,z], max:[x,y,z] }
//     landmarks: {
//       headTop, headCenter, neck, shoulderL, shoulderR, elbowL, elbowR,
//       wristL, wristR, pelvisCenter, hipL, hipR, kneeL, kneeR, ankleL,
//       ankleR, chestCenter,
//       spine: [{ pos, confidence, method }, ...],
//       // optional extras, only when measured: tailBase, tailTip,
//       // wingRootL/R, wingMidL/R, wingTipL/R
//     },
//     measurements: { ... }, warnings, unmeasured: [landmarkKeys],
//   }
//   Every landmark = { pos:[x,y,z], confidence:0..1,
//                      method:'measured'|'fallback-ratio', detail }.
//
// Coordinate frame (same as the rest of the clone): +y up, +z forward,
// +x = character's left. If landmarks.up says the input is z-up
// ('z' or [0,0,1]), positions are remapped (x, y, z) -> (x, z, y) on read.
//
// API:
//   placeJoints(landmarks, opts={profileId:'standard64'})
//     -> { profile, form, height, joints, segments, report }
//   Calibration (js/autorig-calibration.js): a ratio fallback position is
//   corrected with the measured ground-truth offset for the resolved
//   calibration form (see resolveCalibrationForm) when the role has data;
//   the joint stays source 'fallback-ratio' with detail 'calibrated-ratio'
//   and is counted in report.calibratedCount. opts.calibrate === false
//   disables it (pure ratio behaviour). A form/role with no data keeps the
//   pure ratio and is flagged as such — never silently calibrated.
//   bindWeights(positions, joints)  -> skinWeights via js/rig.js, bone
//     indices resolved to joint names.
//   validateJointChain(joints)      -> { valid, errors[] }
//
// Joint entry: { name, parent, position:[x,y,z], role, source, confidence,
//                detail } where source is 'measured' | 'fallback-ratio' and
// detail is 'direct' | 'interpolated' | 'offset' | 'ratio'.
// report: { measuredCount, fallbackCount,
//           guessed:[{ role, reason, confidence }], warnings:[],
//           autoMap:{ mapped, total }, extraJoints:[names] }

import {
  PROFILES, parentOf, HEIGHT_RATIOS, skinWeights,
  BODY_FORM_DEFINITIONS, getBodyFormDefinition,
} from './rig.js';
import { getBodyFormDefinition as getBodyFormDefinitionDirect } from './body-forms.js';
import { ROLES, autoMap, autoMapQuadruped } from './mapping.js';
import { correctPlacement, resolveCalibrationForm, calibrationErrorMm } from './autorig-calibration.js';

export const SUPPORTED_PROFILES = ['basic35', 'standard64', 'advanced133'];
// Fallback confidence cap: a guessed joint never claims more than this.
export const FALLBACK_CONFIDENCE_MAX = 0.5;
const FALLBACK_CONFIDENCE = 0.4;      // plain ratio fallback
const FALLBACK_CONFIDENCE_LOW = 0.3;  // fallback chained off another guess

// ---------------------------------------------------------------------------
// small vector helpers (plain arrays, no THREE)
// ---------------------------------------------------------------------------
const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const isVec3 = (p) => Array.isArray(p) && p.length === 3 && p.every((v) => Number.isFinite(v));
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.9));
const sideSign = (name) => (name.includes('_R') || name.startsWith('Right') ? -1 : 1);

// ---------------------------------------------------------------------------
// Fallback (ratio) placement table — fractions of height H.
// y-fractions come from HEIGHT_RATIOS where it defines them (shoulder
// 0.78, elbow 0.63, wrist 0.49, groin 0.52, knee 0.28, ankle 0.06); the
// remaining y/x fractions mirror the core chain in js/rig.js
// (CORE_PLACEMENT / placedPos): spine 0.60/0.68, chest 0.72, upperChest
// 0.76, neck 0.80, neck02 0.84, head 0.90, shoulder x 0.11, arm x 0.16,
// forearm x 0.20, hand x 0.22, thigh x 0.06, leg/foot x 0.07, toe z 0.09.
// x is + for _L / Left, - for _R / Right.
// ---------------------------------------------------------------------------
const FALLBACK_CORE = {
  Root: [0, 'groin', 0], Pelvis: [0, 'groin', 0], Hips: [0, 'groin', 0],
  Spine: [0, 0.60, 0], Spine1: [0, 0.68, 0], Spine01: [0, 0.60, 0],
  Spine02: [0, 0.68, 0], Spine03: [0, 0.69, 0], Spine04: [0, 0.70, 0],
  Spine05: [0, 0.71, 0], Chest: [0, 0.72, 0], UpperChest: [0, 0.76, 0],
  Neck: [0, 0.80, 0], Neck01: [0, 0.80, 0], Neck02: [0, 0.84, 0],
  Neck03: [0, 0.87, 0], Head: [0, 0.90, 0],
};
const FALLBACK_LIMB = {
  Clavicle: [0.11, 'shoulder', 0], Shoulder: [0.11, 'shoulder', 0],
  UpperArm: [0.16, 0.76, 0], Arm: [0.16, 0.76, 0],
  ForeArm: [0.20, 'elbow', 0], Hand: [0.22, 'wrist', 0],
  Thigh: [0.06, 0.50, 0], UpLeg: [0.06, 0.50, 0],
  Calf: [0.07, 'knee', 0], Leg: [0.07, 'knee', 0],
  Foot: [0.07, 'ankle', 0], Toe: [0.07, 0.02, 0.09], ToeBase: [0.07, 0.02, 0.09],
};
// Foot-chain / face / IK absolute fractions of H (mirror js/rig.js
// SIDE_EXPLICIT + EXPLICIT, same numbers, documented here as fallback).
const FALLBACK_SIDE = {
  Talus: [0.07, 0.055, 0.01], Calcaneus: [0.07, 0.04, -0.03],
  MidFoot: [0.07, 0.035, 0.03], Ball: [0.07, 0.02, 0.06],
  ToeTip: [0.07, 0.01, 0.13], Heel: [0.07, 0.03, -0.045],
  Ankle: [0.07, 0.065, 0.01], IKFoot: [0.07, 0.03, 0.04],
  Palm: [0.22, 0.485, 0.01], Wrist: [0.215, 0.505, 0],
  Elbow: [0.195, 0.635, 0.01], Knee: [0.07, 0.285, 0.01],
  Weapon: [0.23, 0.465, 0.03], IKHand: [0.22, 0.49, 0.03],
  Eye: [0.03, 0.90, 0.04], Brow: [0.03, 0.925, 0.035],
  Cheek: [0.045, 0.875, 0.03], MouthCorner: [0.02, 0.855, 0.035],
  EyelidUpper: [0.03, 0.908, 0.045], EyelidLower: [0.03, 0.892, 0.045],
  ShoulderTwist: [0.135, 0.77, 0],
};
const FALLBACK_FIXED = {
  CenterOfMass: [0, 0.53, 0.01], IKHandRoot: [0, 0.49, 0],
  IKFootRoot: [0, 0.03, 0.02], Interaction: [0, 0.52, 0.05],
  Jaw: [0, 0.855, 0.02], Tongue: [0, 0.862, 0.04],
};
// Finger geometry (mirror js/rig.js FINGERS): each finger has its own x
// offset across the hand and each segment steps down, so no two finger
// joints share a point.
const FINGERS = {
  Thumb: { dx: 0.025, y0: 0.475, step: 0.012, z: 0.015, drift: 0.005 },
  Index: { dx: 0.010, y0: 0.470, step: 0.015, z: 0.005, drift: 0 },
  Middle: { dx: 0, y0: 0.470, step: 0.016, z: 0.005, drift: 0 },
  Ring: { dx: -0.010, y0: 0.470, step: 0.015, z: 0.005, drift: 0 },
  Pinky: { dx: -0.020, y0: 0.470, step: 0.012, z: 0.005, drift: 0 },
};

function fallbackPos(name, H) {
  const yOf = (v) => (typeof v === 'string' ? (HEIGHT_RATIOS[v] ?? 0.52) : v);
  if (FALLBACK_CORE[name]) {
    const [x, y, z] = FALLBACK_CORE[name];
    return [x * H, yOf(y) * H, z * H];
  }
  if (FALLBACK_FIXED[name]) {
    const [x, y, z] = FALLBACK_FIXED[name];
    return [x * H, y * H, z * H];
  }
  const s = sideSign(name);
  // Side joints: Thumb01_L, ToeTip_R, LeftEye, LeftHandIndex1, ...
  const mSide = name.match(/^([A-Za-z]+)_(L|R)$/);
  if (mSide && FALLBACK_SIDE[mSide[1]]) {
    const [x, y, z] = FALLBACK_SIDE[mSide[1]];
    return [x * s * H, y * H, z * H];
  }
  if (mSide && FALLBACK_LIMB[mSide[1]]) {
    const [x, y, z] = FALLBACK_LIMB[mSide[1]];
    return [x * s * H, yOf(y) * H, z * H];
  }
  // basic35 names without _L/_R: LeftShoulder, LeftArm, LeftEye, ...
  const mBasic = name.match(/^(Left|Right)(Shoulder|Arm|ForeArm|Hand|UpLeg|Leg|Foot|ToeBase|Eye)$/);
  if (mBasic) {
    const key = { Shoulder: 'Shoulder', Arm: 'Arm', ForeArm: 'ForeArm', Hand: 'Hand',
      UpLeg: 'UpLeg', Leg: 'Leg', Foot: 'Foot', ToeBase: 'ToeBase', Eye: 'Eye' }[mBasic[2]];
    if (key === 'Eye') return [0.03 * s * H, 0.90 * H, 0.04 * H];
    const [x, y, z] = FALLBACK_LIMB[key];
    return [x * s * H, yOf(y) * H, z * H];
  }
  // Fingers: Thumb01_L / Index02_R / ThumbTip_L / LeftHandIndex1.
  let m = name.match(/^(Thumb|Index|Middle|Ring|Pinky)(01|02|03)_(L|R)$/);
  let finger, seg, sgn;
  if (m) { [, finger, seg, sgn] = m; seg = parseInt(seg, 10); }
  else if ((m = name.match(/^(Thumb|Index|Middle|Ring|Pinky)Tip_(L|R)$/))) {
    [, finger, sgn] = m; seg = 4;
  } else if ((m = name.match(/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)1$/))) {
    [, sgn, finger] = m; sgn = sgn === 'Left' ? 'L' : 'R'; seg = 1;
  }
  if (finger) {
    const sign = sgn === 'R' ? -1 : 1;
    const f = FINGERS[finger];
    return [
      (0.22 * sign + (f.dx + f.drift * (seg - 1)) * sign) * H,
      (f.y0 - f.step * (seg - 1)) * H,
      (f.z + 0.002 * (seg - 1)) * H,
    ];
  }
  // Twists sit along their limb: 25% / 75% of the segment.
  m = name.match(/^(UpperArm|ForeArm|Thigh|Calf)Twist(02)?_(L|R)$/);
  if (m) {
    const [, limb, two, lr] = m;
    const sign = lr === 'R' ? -1 : 1;
    const t = two ? 0.75 : 0.25;
    const ends = { UpperArm: ['UpperArm', 'ForeArm'], ForeArm: ['ForeArm', 'Hand'],
      Thigh: ['Thigh', 'Calf'], Calf: ['Calf', 'Foot'] }[limb];
    const a = fallbackPos(ends[0] + '_' + lr, H), b = fallbackPos(ends[1] + '_' + lr, H);
    void sign;
    return lerp(a, b, t);
  }
  if (/^ShoulderTwist_[LR]$/.test(name)) {
    const a = fallbackPos('Clavicle_' + name.slice(-1), H);
    const b = fallbackPos('UpperArm_' + name.slice(-1), H);
    return lerp(a, b, 0.5);
  }
  // Last resort: pelvis height on the midline (still flagged as guessed).
  return [0, (HEIGHT_RATIOS.groin ?? 0.52) * H, 0];
}

// ---------------------------------------------------------------------------
// Quadruped joint set — own constants mirroring the quadruped26 layout
// (js/rig-quadruped.js QUADRUPED_JOINTS / parents): 26 joints, horizontal
// spine, 4 legs of 3 segments + tail. This module does NOT import
// js/rig-quadruped.js (not in the allowed import list); names and parents
// are restated here so the placement stays self-contained and pure.
// ---------------------------------------------------------------------------
export const QUADRUPED_JOINTS = [
  'Root', 'Pelvis', 'Spine01', 'Spine02', 'Chest', 'Neck', 'Head',
  'Tail01', 'Tail02', 'Tail03',
  'Shoulder_L', 'FrontUpper_L', 'FrontLower_L', 'FrontPaw_L',
  'Shoulder_R', 'FrontUpper_R', 'FrontLower_R', 'FrontPaw_R',
  'Hip_L', 'HindUpper_L', 'HindLower_L', 'HindPaw_L',
  'Hip_R', 'HindUpper_R', 'HindLower_R', 'HindPaw_R',
];
const QUAD_PARENTS = {
  Root: null, Pelvis: 'Root', Spine01: 'Pelvis', Spine02: 'Spine01',
  Chest: 'Spine02', Neck: 'Chest', Head: 'Neck',
  Tail01: 'Pelvis', Tail02: 'Tail01', Tail03: 'Tail02',
  Shoulder_L: 'Chest', FrontUpper_L: 'Shoulder_L', FrontLower_L: 'FrontUpper_L', FrontPaw_L: 'FrontLower_L',
  Shoulder_R: 'Chest', FrontUpper_R: 'Shoulder_R', FrontLower_R: 'FrontUpper_R', FrontPaw_R: 'FrontLower_R',
  Hip_L: 'Pelvis', HindUpper_L: 'Hip_L', HindLower_L: 'HindUpper_L', HindPaw_L: 'HindLower_L',
  Hip_R: 'Pelvis', HindUpper_R: 'Hip_R', HindLower_R: 'HindUpper_R', HindPaw_R: 'HindLower_R',
};

// Ratio fallback for quadruped core joints (fractions of back height H,
// body length L, body width W — same fractions as the ratio quadruped rig:
// backY 0.58H, pelvis/chest z +/-0.35L, legs at 0.44W, paws at 0.02H).
function quadFallbackPos(name, H, L, W) {
  const backY = 0.58 * H;
  const base = {
    Root: [0, 0.55 * H, 0], Pelvis: [0, backY, -0.35 * L],
    Spine01: [0, 0.60 * H, -0.12 * L], Spine02: [0, 0.60 * H, 0.12 * L],
    Chest: [0, backY, 0.35 * L], Neck: [0, 0.64 * H, 0.46 * L],
    Head: [0, 0.68 * H, 0.56 * L],
    Tail01: [0, backY, -0.46 * L], Tail02: [0, 0.62 * H, -0.56 * L],
    Tail03: [0, 0.64 * H, -0.63 * L],
  };
  if (base[name]) return [...base[name]];
  const m = name.match(/^(Shoulder|FrontUpper|FrontLower|FrontPaw|Hip|HindUpper|HindLower|HindPaw)_(L|R)$/);
  if (!m) return [0, 0.55 * H, 0];
  const [, part, side] = m;
  const sign = side === 'L' ? 1 : -1;
  const front = part.startsWith('Front') || part === 'Shoulder';
  const zBody = front ? 0.32 * L : -0.32 * L;
  const table = {
    Shoulder: [0.38 * W * sign, 0.55 * H, zBody],
    FrontUpper: [0.44 * W * sign, 0.36 * H, 0.33 * L],
    FrontLower: [0.44 * W * sign, 0.18 * H, 0.33 * L],
    FrontPaw: [0.44 * W * sign, 0.02 * H, 0.37 * L],
    Hip: [0.38 * W * sign, 0.55 * H, zBody],
    HindUpper: [0.44 * W * sign, 0.36 * H, -0.33 * L],
    HindLower: [0.44 * W * sign, 0.18 * H, -0.33 * L],
    HindPaw: [0.44 * W * sign, 0.02 * H, -0.37 * L],
  };
  return [...table[part]];
}

// ---------------------------------------------------------------------------
// Placement context: measured-landmark access + per-joint record store.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Calibration: measured ground-truth offsets (js/autorig-calibration.js).
// A ratio fallback position is corrected with correctPlacement() when the
// resolved calibration form has data for that role; otherwise the pure
// ratio stands and is flagged as such. A calibrated joint is STILL a
// fallback (source 'fallback-ratio', confidence <= 0.5) — the correction
// is a measured offset, not a measurement — but its detail is
// 'calibrated-ratio' and the report counts it separately, so a reader can
// tell a calibrated guess from a pure-ratio guess.
// Landmark key -> calibration role. Biped roles are the ROLES ids; the
// quadruped table uses the QUAD_ROLES ids (js/mapping.js).
// ---------------------------------------------------------------------------
const CAL_ROLE_BIPED = {
  shoulderL: 'shoulderL', shoulderR: 'shoulderR',
  elbowL: 'foreArmL', elbowR: 'foreArmR',
  wristL: 'handL', wristR: 'handR',
  hipL: 'thighL', hipR: 'thighR',
  kneeL: 'calfL', kneeR: 'calfR',
  ankleL: 'footL', ankleR: 'footR',
  pelvisCenter: 'hips', neck: 'neck', headCenter: 'head', chestCenter: 'chest',
};
const CAL_ROLE_QUAD = {
  shoulderL: 'shoulderFL', shoulderR: 'shoulderFR',
  elbowL: 'elbowFL', elbowR: 'elbowFR',
  wristL: 'wristFL', wristR: 'wristFR',
  hipL: 'hipHL', hipR: 'hipHR',
  kneeL: 'kneeHL', kneeR: 'kneeHR',
  ankleL: 'ankleHL', ankleR: 'ankleHR',
  pelvisCenter: 'pelvis', neck: 'neck', headCenter: 'head', chestCenter: 'chest',
};
const CAL_ROLE_SPINE = {
  biped: { Spine01: 'spine', Spine02: 'spine2' },
  quadruped: { Spine01: 'spine01', Spine02: 'spine02' },
};

function makeCtx(landmarks, warnings, calForm = null, kind = 'biped') {
  const lm = (landmarks && landmarks.landmarks) || {};
  const unmeasured = new Set(Array.isArray(landmarks?.unmeasured) ? landmarks.unmeasured : []);
  const upRaw = landmarks?.up;
  const zUp = upRaw === 'z' || upRaw === 'Z'
    || (Array.isArray(upRaw) && upRaw[2] === 1)
    || (upRaw && typeof upRaw === 'object' && upRaw.z === 1);
  if (zUp) warnings.push('input up axis is z; landmark positions remapped (x,y,z)->(x,z,y) to y-up');
  const remap = (p) => (zUp ? [p[0], p[2], p[1]] : [...p]);
  // A landmark counts as measured only if: present, finite pos, method is
  // 'measured' (a 'fallback-ratio' landmark is a guess, not a measurement),
  // and its key is not listed in unmeasured[].
  const get = (key) => {
    if (unmeasured.has(key)) return null;
    const e = lm[key];
    if (!e || !isVec3(e.pos)) return null;
    if (e.method && e.method !== 'measured') return null;
    return { pos: remap(e.pos), confidence: clamp01(e.confidence), method: e.method || 'measured' };
  };
  // Spine entries carry their own method/confidence each.
  const spineMeasured = [];
  if (Array.isArray(lm.spine)) {
    for (const e of lm.spine) {
      if (!e || !isVec3(e.pos)) continue;
      if (e.method && e.method !== 'measured') continue;
      spineMeasured.push({ pos: remap(e.pos), confidence: clamp01(e.confidence) });
    }
  }
  const spineAt = (t) => {
    if (!spineMeasured.length) return null;
    const idx = Math.min(spineMeasured.length - 1, Math.max(0, Math.round(t * (spineMeasured.length - 1))));
    return spineMeasured[idx];
  };
  // Calibration: correct a ratio position for a calibration role, or
  // return it unchanged when the form/role has no data. Returns
  // { pos, calibrated, errorMm } — errorMm is the ratio error recorded
  // for that role (null when uncalibrated).
  const calibrate = (role, ratioPos, H) => {
    if (!calForm || !role) return { pos: [...ratioPos], calibrated: false, errorMm: null };
    const errorMm = calibrationErrorMm(calForm, role);
    if (errorMm == null) return { pos: [...ratioPos], calibrated: false, errorMm: null };
    return { pos: correctPlacement(calForm, role, ratioPos, H), calibrated: true, errorMm };
  };
  const calibrateLm = (lmKey, ratioPos, H) => {
    const table = kind === 'quadruped' ? CAL_ROLE_QUAD : CAL_ROLE_BIPED;
    return calibrate(table[lmKey] || null, ratioPos, H);
  };
  const calibrateSpine = (jointName, ratioPos, H) => {
    const table = kind === 'quadruped' ? CAL_ROLE_SPINE.quadruped : CAL_ROLE_SPINE.biped;
    return calibrate(table[jointName] || null, ratioPos, H);
  };
  return { lm, get, spineMeasured, spineAt, warnings, calForm, kind, calibrate, calibrateLm, calibrateSpine };
}

// One placed joint record, kept in insertion order.
function makeStore() {
  const map = new Map();
  const order = [];
  const put = (name, position, source, confidence, detail, reason = null, calInfo = null) => {
    const rec = { name, position: [...position], source, confidence, detail, reason,
      calibrated: !!(calInfo && calInfo.calibrated),
      calibrationErrorMm: calInfo && calInfo.calibrated ? calInfo.errorMm : null };
    if (!map.has(name)) order.push(name);
    map.set(name, rec);
    return rec;
  };
  return { map, order, put, has: (n) => map.has(n), get: (n) => map.get(n) };
}

// Place one joint from a measured landmark key, else ratio fallback
// (calibrated with the measured offset when the form/role has data).
// calRole overrides the calibration role used for the fallback (the
// UpperArm ball falls back on the 'upperArmL/R' role, not the landmark's
// 'shoulderL/R' role, which is the clavicle).
function placeDirect(store, ctx, name, lmKey, H, reasonKey = null, calRole = null) {
  const m = ctx.get(lmKey);
  if (m) {
    store.put(name, m.pos, 'measured', m.confidence, 'direct');
    return store.get(name);
  }
  const cal = calRole ? ctx.calibrate(calRole, fallbackPos(name, H), H) : ctx.calibrateLm(lmKey, fallbackPos(name, H), H);
  if (cal.calibrated) {
    store.put(name, cal.pos, 'fallback-ratio', FALLBACK_CONFIDENCE, 'calibrated-ratio',
      `no measured landmark for '${lmKey}'${reasonKey ? ` (${reasonKey})` : ''}; height-ratio position corrected with ${ctx.calForm} calibration (ratio error was ${cal.errorMm} mm)`,
      cal);
  } else {
    store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `no measured landmark for '${lmKey}'${reasonKey ? ` (${reasonKey})` : ''}; placed from height ratio (no calibration data for this form/role)`);
  }
  return store.get(name);
}

// Place one joint from height ratio ONLY (calibrated when the form/role
// has data) — the landmark is NEVER consumed. Used for the clavicle:
// POSROT (2026-12-01) the shoulder landmark is the ARM BALL (the arm
// attachment point), not the clavicle. The clavicle sits medial to the
// ball, at the calibrated ratio position; putting the ball landmark
// into the clavicle made the upper arm read ~105 mm off on the chibi
// (GT ball [0.17, 0.7] vs the old interpolation [0.067, 0.682]).
function placeRatioCal(store, ctx, name, lmKey, H) {
  const cal = ctx.calibrateLm(lmKey, fallbackPos(name, H), H);
  if (cal.calibrated) {
    store.put(name, cal.pos, 'fallback-ratio', FALLBACK_CONFIDENCE, 'calibrated-ratio',
      `shoulder landmark is the arm ball, not the clavicle; '${lmKey}' ratio position corrected with ${ctx.calForm} calibration (ratio error was ${cal.errorMm} mm)`,
      cal);
  } else {
    store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `shoulder landmark is the arm ball, not the clavicle; placed from height ratio (no calibration data for this form/role)`);
  }
  return store.get(name);
}

// Place one joint by interpolating two already-placed joints. Measured
// only when BOTH endpoints are measured; otherwise a flagged fallback
// (interpolating between guessed endpoints is still a guess).
function placeInterp(store, name, aName, bName, t, H, label = null) {
  const a = store.get(aName), b = store.get(bName);
  if (!a || !b) {
    store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `cannot interpolate '${name}': endpoint ${!a ? aName : bName} missing; placed from height ratio`);
    return store.get(name);
  }
  const pos = lerp(a.position, b.position, t);
  if (a.source === 'measured' && b.source === 'measured') {
    store.put(name, pos, 'measured', Math.min(a.confidence, b.confidence), 'interpolated',
      label || `interpolated ${t} between measured ${aName} and ${bName}`);
  } else {
    store.put(name, pos, 'fallback-ratio', FALLBACK_CONFIDENCE_LOW, 'interpolated',
      `interpolated ${t} between ${aName} (${a.source}) and ${bName} (${b.source}); at least one endpoint is guessed`);
  }
  return store.get(name);
}

// Place one joint as an offset from an already-placed joint.
function placeOffset(store, name, baseName, offset, H, fallbackName = null) {
  const base = store.get(baseName);
  if (!base) {
    store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `cannot offset '${name}': base joint ${baseName} missing; placed from height ratio`);
    return store.get(name);
  }
  const pos = add(base.position, offset);
  if (base.source === 'measured') {
    store.put(name, pos, 'measured', base.confidence, 'offset', `offset from measured ${baseName}`);
  } else {
    const fb = fallbackName ? fallbackPos(fallbackName, H) : fallbackPos(name, H);
    store.put(name, fb, 'fallback-ratio', FALLBACK_CONFIDENCE_LOW, 'ratio',
      `offset base ${baseName} is guessed; placed from height ratio`);
  }
  return store.get(name);
}

// Spine segment from the measured spine[] array when present, else by
// interpolation between pelvis and chest, else ratio fallback.
function placeSpine(store, ctx, name, t, H) {
  const s = ctx.spineAt(t);
  if (s) {
    store.put(name, s.pos, 'measured', s.confidence, 'direct', 'measured spine point');
    return store.get(name);
  }
  const pelvis = store.get('Pelvis') || store.get('Hips');
  const chest = store.get('Chest') || store.get('Spine2');
  if (pelvis && chest && pelvis.source === 'measured' && chest.source === 'measured') {
    store.put(name, lerp(pelvis.position, chest.position, t), 'measured',
      Math.min(pelvis.confidence, chest.confidence), 'interpolated',
      `interpolated ${t} between measured pelvis and chest (no spine[] point)`);
    return store.get(name);
  }
  // NOTE: calibration is applied here for biped only. On the quadruped
  // path the fallback below is a biped fraction (wrong frame for a
  // horizontal spine); placeQuadruped re-places it with the quadruped
  // ratio and applies the quadruped calibration there instead.
  const cal = ctx.kind === 'quadruped'
    ? { calibrated: false, errorMm: null }
    : ctx.calibrateSpine(name, fallbackPos(name, H), H);
  if (cal.calibrated) {
    store.put(name, cal.pos, 'fallback-ratio', FALLBACK_CONFIDENCE, 'calibrated-ratio',
      `no measured spine point and no measured pelvis/chest to interpolate; height-ratio position corrected with ${ctx.calForm} calibration (ratio error was ${cal.errorMm} mm)`,
      cal);
  } else {
    store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `no measured spine point and no measured pelvis/chest to interpolate; placed from height ratio`);
  }
  return store.get(name);
}

// ---------------------------------------------------------------------------
// Biped placement (standard64 / advanced133 share the core plan).
// S = side suffix: '_L' / '_R' for standard/advanced.
// ---------------------------------------------------------------------------
function placeBipedCore(store, ctx, H, S) {
  const L = S[0], R = S[1];
  // Core chain, direct from measured landmarks.
  placeDirect(store, ctx, 'Pelvis', 'pelvisCenter', H);
  placeDirect(store, ctx, 'Root', 'pelvisCenter', H);
  placeDirect(store, ctx, 'Chest', 'chestCenter', H);
  placeDirect(store, ctx, 'Neck01', 'neck', H);
  placeDirect(store, ctx, 'Head', 'headCenter', H);
  placeSpine(store, ctx, 'Spine01', 1 / 3, H);
  placeSpine(store, ctx, 'Spine02', 2 / 3, H);
  placeInterp(store, 'UpperChest', 'Chest', 'Neck01', 0.5, H);
  placeInterp(store, 'Neck02', 'Neck01', 'Head', 0.5, H);
  for (const [suf, lmS] of [[L, 'L'], [R, 'R']]) {
    const sh = `shoulder${lmS}`, el = `elbow${lmS}`, wr = `wrist${lmS}`;
    const hip = `hip${lmS}`, kn = `knee${lmS}`, an = `ankle${lmS}`;
    // POSROT: the shoulder landmark IS the arm ball. UpperArm takes it
    // directly (source 'measured'); the clavicle never consumes it and
    // sits at its calibrated ratio position instead. The old
    // interpolation (t=0.12 clavicle->elbow) read 104.8 mm off the true
    // ball on the chibi — the ball is not on the clavicle->elbow
    // segment at all. When the landmark is unmeasured, UpperArm falls
    // back on the calibrated 'upperArmL/R' role (the ball), not the
    // landmark's 'shoulderL/R' role (the clavicle).
    placeRatioCal(store, ctx, 'Clavicle_' + suf, sh, H);
    placeDirect(store, ctx, 'UpperArm_' + suf, sh, H, null, suf === 'L' ? 'upperArmL' : 'upperArmR');
    placeDirect(store, ctx, 'ForeArm_' + suf, el, H);
    placeDirect(store, ctx, 'Hand_' + suf, wr, H);
    placeDirect(store, ctx, 'Thigh_' + suf, hip, H);
    placeDirect(store, ctx, 'Calf_' + suf, kn, H);
    placeDirect(store, ctx, 'Foot_' + suf, an, H);
    placeInterp(store, 'UpperArmTwist_' + suf, 'UpperArm_' + suf, 'ForeArm_' + suf, 0.25, H);
    placeInterp(store, 'ForeArmTwist_' + suf, 'ForeArm_' + suf, 'Hand_' + suf, 0.25, H);
    placeInterp(store, 'ThighTwist_' + suf, 'Thigh_' + suf, 'Calf_' + suf, 0.25, H);
    placeInterp(store, 'CalfTwist_' + suf, 'Calf_' + suf, 'Foot_' + suf, 0.25, H);
    placeInterp(store, 'ShoulderTwist_' + suf, 'Clavicle_' + suf, 'UpperArm_' + suf, 0.5, H);
    placeOffset(store, 'Palm_' + suf, 'Hand_' + suf, [0, -0.005 * H, 0.01 * H], H);
    placeInterp(store, 'Wrist_' + suf, 'ForeArm_' + suf, 'Hand_' + suf, 0.9, H);
    placeOffset(store, 'Elbow_' + suf, 'ForeArm_' + suf, [0, 0.005 * H, 0.01 * H], H);
    placeOffset(store, 'Knee_' + suf, 'Calf_' + suf, [0, 0.005 * H, 0.01 * H], H);
    placeOffset(store, 'Weapon_' + suf, 'Hand_' + suf,
      [0.01 * sideSign('X_' + suf) * H, -0.025 * H, 0.03 * H], H);
    placeOffset(store, 'IKHand_' + suf, 'Hand_' + suf, [0, 0, 0.03 * H], H);
  }
  placeOffset(store, 'CenterOfMass', 'Pelvis', [0, 0.01 * H, 0.01 * H], H);
  // Feet: no toe landmark exists in the contract, so the whole foot chain
  // is a flagged ratio fallback anchored on the (measured) ankle.
  for (const suf of [L, R]) {
    for (const n of ['Talus', 'Calcaneus', 'MidFoot', 'Ball', 'Toe', 'ToeTip', 'Heel', 'Ankle', 'IKFoot']) {
      const name = n + '_' + suf;
      if (n === 'Toe') {
        // The toe tip has a calibration entry (toeL/toeR) — the only
        // foot-chain joint with ground truth.
        const cal = ctx.calibrate(suf === 'L' ? 'toeL' : 'toeR', fallbackPos(name, H), H);
        if (cal.calibrated) {
          store.put(name, cal.pos, 'fallback-ratio', FALLBACK_CONFIDENCE, 'calibrated-ratio',
            `no landmark key for '${name}'; foot-chain ratio position corrected with ${ctx.calForm} calibration (ratio error was ${cal.errorMm} mm)`,
            cal);
          continue;
        }
      }
      store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
        `no landmark key for '${name}'; placed from foot-chain ratio offsets off the ankle`);
    }
  }
  // Fingers: no finger landmarks in the contract — all flagged fallback.
  for (const suf of [L, R]) {
    for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
      for (const seg of ['01', '02', '03']) {
        const name = `${f}${seg}_${suf}`;
        store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
          `no landmark key for finger joint '${name}'; placed from finger ratio offsets off the hand`);
      }
      const tip = `${f}Tip_${suf}`;
      store.put(tip, fallbackPos(tip, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
        `no landmark key for finger joint '${tip}'; placed from finger ratio offsets off the hand`);
    }
  }
  // Face (advanced133 only, but harmless to place when the profile asks):
  // ratio offsets; the head radius is measured, the face points are not.
  placeFace(store, ctx, H);
  // IK roots: fixed ratio points, always flagged.
  for (const n of ['IKHandRoot', 'IKFootRoot', 'Interaction']) {
    store.put(n, fallbackPos(n, H), 'fallback-ratio', FALLBACK_CONFIDENCE_LOW, 'ratio',
      `no landmark key for '${n}'; placed from fixed height-ratio point`);
  }
  // Advanced133 extra spine/neck + second twists (interpolated, measured
  // when their endpoints are measured).
  placeInterp(store, 'Spine03', 'Spine02', 'Chest', 0.25, H);
  placeInterp(store, 'Spine04', 'Spine02', 'Chest', 0.5, H);
  placeInterp(store, 'Spine05', 'Spine02', 'Chest', 0.75, H);
  placeInterp(store, 'Neck03', 'Neck02', 'Head', 0.5, H);
  for (const suf of [L, R]) {
    placeInterp(store, 'UpperArmTwist02_' + suf, 'UpperArm_' + suf, 'ForeArm_' + suf, 0.75, H);
    placeInterp(store, 'ForeArmTwist02_' + suf, 'ForeArm_' + suf, 'Hand_' + suf, 0.75, H);
    placeInterp(store, 'ThighTwist02_' + suf, 'Thigh_' + suf, 'Calf_' + suf, 0.75, H);
    placeInterp(store, 'CalfTwist02_' + suf, 'Calf_' + suf, 'Foot_' + suf, 0.75, H);
  }
}

function placeFace(store, ctx, H) {
  const head = store.get('Head');
  const headOk = head && head.source === 'measured';
  for (const suf of ['L', 'R']) {
    for (const n of ['Eye', 'Brow', 'Cheek', 'MouthCorner', 'EyelidUpper', 'EyelidLower']) {
      const name = n + '_' + suf;
      store.put(name, fallbackPos(name, H), 'fallback-ratio',
        headOk ? FALLBACK_CONFIDENCE : FALLBACK_CONFIDENCE_LOW, 'ratio',
        `no landmark key for face joint '${name}'; placed from face ratio offsets off the head`);
    }
  }
  for (const n of ['Jaw', 'Tongue']) {
    store.put(n, fallbackPos(n, H), 'fallback-ratio',
      headOk ? FALLBACK_CONFIDENCE : FALLBACK_CONFIDENCE_LOW, 'ratio',
      `no landmark key for face joint '${n}'; placed from face ratio offsets off the head`);
  }
}

// basic35: same measured landmarks, different joint names.
function placeBasic35(store, ctx, H) {
  placeDirect(store, ctx, 'Hips', 'pelvisCenter', H);
  placeDirect(store, ctx, 'Neck', 'neck', H);
  placeDirect(store, ctx, 'Head', 'headCenter', H);
  placeDirect(store, ctx, 'Spine2', 'chestCenter', H);
  // basic35 spine chain: Spine / Spine1 from spine[] or pelvis->chest.
  const pelvis = store.get('Hips'), chest = store.get('Spine2');
  for (const [name, t] of [['Spine', 1 / 3], ['Spine1', 2 / 3]]) {
    const s = ctx.spineAt(t);
    if (s) store.put(name, s.pos, 'measured', s.confidence, 'direct', 'measured spine point');
    else if (pelvis && chest && pelvis.source === 'measured' && chest.source === 'measured') {
      store.put(name, lerp(pelvis.position, chest.position, t), 'measured',
        Math.min(pelvis.confidence, chest.confidence), 'interpolated',
        `interpolated ${t} between measured pelvis and chest (no spine[] point)`);
    } else {
      store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
        `no measured spine point and no measured pelvis/chest to interpolate; placed from height ratio`);
    }
  }
  for (const [side, lmS] of [['Left', 'L'], ['Right', 'R']]) {
    const sgn = side === 'Left' ? 1 : -1;
    void sgn;
    // POSROT: same shoulder definition as standard64 — the landmark is
    // the arm ball (LeftArm), the shoulder joint (clavicle) is ratio.
    placeRatioCal(store, ctx, side + 'Shoulder', 'shoulder' + lmS, H);
    placeDirect(store, ctx, side + 'Arm', 'shoulder' + lmS, H, null, lmS === 'L' ? 'upperArmL' : 'upperArmR');
    placeDirect(store, ctx, side + 'ForeArm', 'elbow' + lmS, H);
    placeDirect(store, ctx, side + 'Hand', 'wrist' + lmS, H);
    placeDirect(store, ctx, side + 'UpLeg', 'hip' + lmS, H);
    placeDirect(store, ctx, side + 'Leg', 'knee' + lmS, H);
    placeDirect(store, ctx, side + 'Foot', 'ankle' + lmS, H);
    // Toe + fingers + eye: no landmarks in the contract — flagged fallback.
    store.put(side + 'ToeBase', fallbackPos(side + 'ToeBase', H), 'fallback-ratio',
      FALLBACK_CONFIDENCE, 'ratio',
      `no landmark key for '${side}ToeBase'; placed from foot-chain ratio offsets off the ankle`);
    for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
      const name = side + 'Hand' + f + '1';
      store.put(name, fallbackPos(name, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
        `no landmark key for finger joint '${name}'; placed from finger ratio offsets off the hand`);
    }
    const eye = side + 'Eye';
    store.put(eye, fallbackPos(eye, H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `no landmark key for '${eye}'; placed from face ratio offsets off the head`);
  }
  store.put('Jaw', fallbackPos('Jaw', H), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
    `no landmark key for 'Jaw'; placed from face ratio offsets off the head`);
}

// ---------------------------------------------------------------------------
// Quadruped placement: horizontal spine, 4 legs, tail.
// Landmark reuse (same keys, measured on the animal): shoulderL/R = front
// shoulders, elbowL/R = front elbows, wristL/R = front wrists/pasterns,
// hipL/R = hind hips, kneeL/R = hind knees, ankleL/R = hind ankles.
// ---------------------------------------------------------------------------
function placeQuadruped(store, ctx, H, L, W) {
  const qfb = (name) => quadFallbackPos(name, H, L, W);
  // direct(): the landmark key (which measurement feeds this bone) and
  // the calibration role (which ground-truth joint this bone IS) are
  // DIFFERENT arguments. They must not be confused: the quadruped
  // measurement finds only top/mid/paw per leg, so the wrist/ankle
  // landmark keys do not exist — the paw landmark rides on the wristL /
  // ankleL keys, and the wrist/ankle bone itself is interpolated below.
  // (The old code derived the role from the landmark key, which put the
  // elbow correction on the wrist bone and the wrist correction on the
  // paw bone — a one-segment shift, ~120-280 mm on the soidown file.)
  const direct = (name, lmKey, calRole) => {
    const m = ctx.get(lmKey);
    if (m) { store.put(name, m.pos, 'measured', m.confidence, 'direct'); return store.get(name); }
    const cal = ctx.calibrate(calRole != null ? calRole : CAL_ROLE_QUAD[lmKey] || null, qfb(name), H);
    if (cal.calibrated) {
      store.put(name, cal.pos, 'fallback-ratio', FALLBACK_CONFIDENCE, 'calibrated-ratio',
        `no measured landmark for '${lmKey}'; quadruped body-ratio position corrected with ${ctx.calForm} calibration (ratio error was ${cal.errorMm} mm)`,
        cal);
    } else {
      store.put(name, qfb(name), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
        `no measured landmark for '${lmKey}'; placed from quadruped body ratio (no calibration data for this role)`);
    }
    return store.get(name);
  };
  direct('Pelvis', 'pelvisCenter', 'pelvis');
  direct('Root', 'pelvisCenter', 'pelvis');
  direct('Chest', 'chestCenter', 'chest');
  direct('Neck', 'neck', 'neck');
  direct('Head', 'headCenter', 'head');
  placeSpine(store, ctx, 'Spine01', 1 / 3, H);
  placeSpine(store, ctx, 'Spine02', 2 / 3, H);
  // placeSpine falls back to biped fractions when it cannot interpolate;
  // a quadruped fallback must be horizontal, so re-place with quad ratios
  // (calibrated when the role has data — spine01 is in the table).
  for (const n of ['Spine01', 'Spine02']) {
    const r = store.get(n);
    if (r && r.source === 'fallback-ratio' && !r.calibrated) {
      const cal = ctx.calibrateSpine(n, qfb(n), H);
      if (cal.calibrated) {
        store.put(n, cal.pos, 'fallback-ratio', FALLBACK_CONFIDENCE, 'calibrated-ratio',
          `no measured spine point and no measured pelvis/chest to interpolate; quadruped body-ratio position corrected with ${ctx.calForm} calibration (ratio error was ${cal.errorMm} mm)`,
          cal);
      } else {
        store.put(n, qfb(n), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
          `no measured spine point and no measured pelvis/chest to interpolate; placed from quadruped body ratio`);
      }
    }
  }
  for (const [suf, lmS] of [['L', 'L'], ['R', 'R']]) {
    // Front leg: shoulder / elbow / paw come from landmarks; the wrist
    // has no landmark of its own (see lower() below). Hind leg likewise.
    direct('Shoulder_' + suf, 'shoulder' + lmS, 'shoulderF' + lmS);
    direct('FrontUpper_' + suf, 'elbow' + lmS, 'elbowF' + lmS);
    direct('FrontPaw_' + suf, 'wrist' + lmS, 'pawF' + lmS);
    direct('Hip_' + suf, 'hip' + lmS, 'hipH' + lmS);
    direct('HindUpper_' + suf, 'knee' + lmS, 'kneeH' + lmS);
    direct('HindPaw_' + suf, 'ankle' + lmS, 'pawH' + lmS);
    // Wrist / ankle: no landmark measures it (the measurement finds
    // top/mid/paw per leg). Between two measured endpoints it is the
    // midpoint of the segment; otherwise it is the quadruped ratio
    // position, calibrated when the role has data. The old code put the
    // wrist bone ON the elbow landmark and the elbow bone halfway down
    // the upper leg — a full segment off on a measured animal.
    const lower = (name, a, b, calRole) => {
      const ra = store.get(a), rb = store.get(b);
      if (ra && rb && ra.source === 'measured' && rb.source === 'measured') {
        store.put(name, lerp(ra.position, rb.position, 0.5), 'measured',
          Math.min(ra.confidence, rb.confidence), 'interpolated',
          `interpolated 0.5 between measured ${a} and ${b} (no wrist/ankle landmark exists)`);
        return;
      }
      const cal = ctx.calibrate(calRole, qfb(name), H);
      if (cal.calibrated) {
        store.put(name, cal.pos, 'fallback-ratio', FALLBACK_CONFIDENCE, 'calibrated-ratio',
          `no wrist/ankle landmark exists; quadruped body-ratio position corrected with ${ctx.calForm} calibration (ratio error was ${cal.errorMm} mm)`,
          cal);
      } else {
        store.put(name, qfb(name), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
          `no wrist/ankle landmark exists; placed from quadruped body ratio (no calibration data for this role)`);
      }
    };
    lower('FrontLower_' + suf, 'FrontUpper_' + suf, 'FrontPaw_' + suf, 'wristF' + lmS);
    lower('HindLower_' + suf, 'HindUpper_' + suf, 'HindPaw_' + suf, 'ankleH' + lmS);
  }
  // Tail: Tail01 from the measured tailBase landmark when present; the
  // rest of the chain extends backwards from it. Without a measured
  // tailBase the whole chain is a flagged ratio fallback.
  const tailBase = ctx.get('tailBase');
  const pelvis = store.get('Pelvis'), chest = store.get('Chest');
  let backDir = [0, 0, -1];
  if (pelvis && chest) {
    const d = sub(pelvis.position, chest.position);
    d[1] = 0;
    if (len(d) > 1e-6) backDir = scale(d, 1 / len(d));
  }
  const tailLen = 0.12 * L;
  if (tailBase) {
    store.put('Tail01', tailBase.pos, 'measured', tailBase.confidence, 'direct');
    const t2 = add(add(tailBase.pos, scale(backDir, tailLen)), [0, 0.02 * H, 0]);
    const t3 = add(add(t2, scale(backDir, tailLen * 0.9)), [0, 0.02 * H, 0]);
    store.put('Tail02', t2, 'measured', tailBase.confidence, 'interpolated', 'tail extension from measured tailBase');
    store.put('Tail03', t3, 'measured', tailBase.confidence, 'interpolated', 'tail extension from measured tailBase');
  } else {
    for (const n of ['Tail01', 'Tail02', 'Tail03']) {
      store.put(n, qfb(n), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
        `no measured landmark for 'tailBase'; tail joint '${n}' placed from quadruped body ratio`);
    }
  }
}

// ---------------------------------------------------------------------------
// Extra chains: winged (own wing chain, never mapped onto the arms) and
// four-armed (second arm pair below the first). Written here from the
// measured landmarks; the reference logic is buildExtraChains in
// js/rig.js (ratio-based) — this version prefers measured inputs.
// ---------------------------------------------------------------------------
function placeWingedExtras(store, ctx, def, H) {
  const spanFrac = (def && def.wings && def.wings.spanFrac) || 1.6;
  const span = spanFrac * H;
  const names = [];
  // Extra joints are NOT in PROFILES, so parentOf() cannot know them;
  // their parents are declared here, next to the placement.
  const parents = {};
  for (const [suf, lmS, sign] of [['L', 'L', 1], ['R', 'R', -1]]) {
    // POSROT: the wing root hangs off the ARM BALL (UpperArm), not the
    // clavicle — the ball is the measured shoulder point. The parent
    // stays 'Clavicle_' + suf (the rig hierarchy is unchanged).
    const sh = store.get('UpperArm_' + suf);
    const shPos = sh ? sh.position : [sign * 0.11 * H, 0.78 * H, 0];
    const shOk = sh && sh.source === 'measured';
    const rootLm = ctx.get('wingRoot' + lmS);
    const midLm = ctx.get('wingMid' + lmS);
    const tipLm = ctx.get('wingTip' + lmS);
    const root = 'WingRoot_' + suf, mid = 'WingMid_' + suf, tip = 'WingTip_' + suf;
    if (rootLm) store.put(root, rootLm.pos, 'measured', rootLm.confidence, 'direct');
    else if (shOk) store.put(root, [shPos[0], shPos[1], -0.06 * H], 'measured', sh.confidence, 'offset', 'wing root behind measured shoulder');
    else store.put(root, [shPos[0], shPos[1], -0.06 * H], 'fallback-ratio', FALLBACK_CONFIDENCE_LOW, 'ratio', 'shoulder is guessed; wing root placed from height ratio');
    if (midLm) store.put(mid, midLm.pos, 'measured', midLm.confidence, 'direct');
    else {
      const r = store.get(root);
      const pos = [shPos[0] + sign * 0.40 * H, shPos[1] + 0.05 * H, -0.12 * H];
      if (r.source === 'measured') store.put(mid, pos, 'measured', r.confidence, 'offset', 'wing mid from measured wing root + span fraction');
      else store.put(mid, pos, 'fallback-ratio', FALLBACK_CONFIDENCE_LOW, 'ratio', 'wing root is guessed; wing mid placed from height ratio');
    }
    if (tipLm) store.put(tip, tipLm.pos, 'measured', tipLm.confidence, 'direct');
    else {
      const r = store.get(mid);
      const pos = [sign * span / 2, shPos[1] + 0.10 * H, -0.10 * H];
      if (r.source === 'measured') store.put(tip, pos, 'measured', r.confidence, 'offset', 'wing tip from measured wing mid + span fraction');
      else store.put(tip, pos, 'fallback-ratio', FALLBACK_CONFIDENCE_LOW, 'ratio', 'wing mid is guessed; wing tip placed from height ratio');
    }
    parents[root] = 'Clavicle_' + suf;
    parents[mid] = root;
    parents[tip] = mid;
    names.push(root, mid, tip);
  }
  return { names, parents };
}

function placeFourArmedExtras(store, ctx, H) {
  const names = [];
  const parents = {};
  for (const [suf, lmS, sign] of [['L', 'L', 1], ['R', 'R', -1]]) {
    const chest = store.get('Chest');
    // POSROT: the second shoulder hangs off the ARM BALL (UpperArm),
    // not the clavicle. The parent stays 'Chest' (unchanged).
    const sh = store.get('UpperArm_' + suf);
    const el = store.get('ForeArm_' + suf);
    const ha = store.get('Hand_' + suf);
    const sh2 = 'Shoulder2_' + suf, ua2 = 'UpperArm2_' + suf, fa2 = 'ForeArm2_' + suf, ha2 = 'Hand2_' + suf;
    const measured = sh && el && ha && sh.source === 'measured' && el.source === 'measured' && ha.source === 'measured';
    if (measured) {
      const sh2x = sh.position[0] + sign * 0.05 * H;
      const sh2y = sh.position[1] - 0.12 * H;
      const dir = sub(el.position, sh.position);
      const armLen = len(dir);
      const d = armLen > 1e-6 ? scale(dir, 1 / armLen) : [sign * 0.2, -1, 0];
      const ua = 0.9 * len(sub(el.position, sh.position));
      const fa = 0.9 * len(sub(ha.position, el.position));
      store.put(sh2, [sh2x, sh2y, 0], 'measured', sh.confidence, 'offset', 'second shoulder below measured shoulder');
      store.put(ua2, add([sh2x, sh2y, 0], scale(d, ua)), 'measured', sh.confidence, 'offset', 'second upper arm along measured arm direction');
      store.put(fa2, add([sh2x, sh2y, 0], scale(d, ua + fa)), 'measured', sh.confidence, 'offset', 'second forearm along measured arm direction');
      store.put(ha2, add(add([sh2x, sh2y, 0], scale(d, ua + fa)), [0, -0.02 * H, 0]), 'measured', sh.confidence, 'offset', 'second hand at end of measured second arm');
    } else {
      // Ratio fallback, same fractions as the reference builder: second
      // shoulder 0.12H below the first, arm 0.9x the ratio arm lengths.
      const shx = sign * (0.11 + 0.05) * H, shy = (0.78 - 0.12) * H;
      const d = [sign * 0.2, -0.97, 0];
      const ua = 0.9 * 0.14 * H, fa = 0.9 * 0.14 * H;
      store.put(sh2, [shx, shy, 0], 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio', 'first arm is guessed; second shoulder placed from height ratio');
      store.put(ua2, add([shx, shy, 0], scale(d, ua)), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio', 'first arm is guessed; second upper arm placed from height ratio');
      store.put(fa2, add([shx, shy, 0], scale(d, ua + fa)), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio', 'first arm is guessed; second forearm placed from height ratio');
      store.put(ha2, add(add([shx, shy, 0], scale(d, ua + fa)), [0, -0.02 * H, 0]), 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio', 'first arm is guessed; second hand placed from height ratio');
    }
    void chest;
    parents[sh2] = 'Chest';
    parents[ua2] = sh2;
    parents[fa2] = ua2;
    parents[ha2] = fa2;
    names.push(sh2, ua2, fa2, ha2);
  }
  return { names, parents };
}

// Tail chain for a tailed biped (form flag tail / kind 'tailed'): same
// rule as quadruped — Tail01 from measured tailBase, else flagged ratio.
function placeBipedTail(store, ctx, H, profileId) {
  const pelvis = store.get('Pelvis') || store.get('Hips');
  const base = pelvis ? pelvis.position : [0, 0.52 * H, 0];
  const tailBase = ctx.get('tailBase');
  const names = ['Tail01', 'Tail02', 'Tail03'];
  if (tailBase) {
    store.put('Tail01', tailBase.pos, 'measured', tailBase.confidence, 'direct');
    const d = [0, 0.01 * H, -0.12 * H];
    store.put('Tail02', add(tailBase.pos, d), 'measured', tailBase.confidence, 'interpolated', 'tail extension from measured tailBase');
    store.put('Tail03', add(tailBase.pos, scale(d, 2)), 'measured', tailBase.confidence, 'interpolated', 'tail extension from measured tailBase');
  } else {
    const r = { hipY: base[1] / H, tailLen: 0.35 };
    void r;
    store.put('Tail01', [0, base[1] - 0.01 * H, -(0.08 + 0.35 * 0.15) * H], 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `no measured landmark for 'tailBase'; tail joint 'Tail01' placed from height ratio`);
    store.put('Tail02', [0, base[1] - 0.02 * H, -(0.08 + 0.35 * 0.30) * H], 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `no measured landmark for 'tailBase'; tail joint 'Tail02' placed from height ratio`);
    store.put('Tail03', [0, base[1] - 0.03 * H, -(0.08 + 0.35 * 0.45) * H], 'fallback-ratio', FALLBACK_CONFIDENCE, 'ratio',
      `no measured landmark for 'tailBase'; tail joint 'Tail03' placed from height ratio`);
  }
  // parentOf() already knows Tail01/02/03, but declare them explicitly
  // here too so the extra-chain parents never depend on that.
  // basic35 has no Pelvis joint — the tail hangs off Hips there.
  const pelvisName = profileId === 'basic35' ? 'Hips' : 'Pelvis';
  return { names, parents: { Tail01: pelvisName, Tail02: 'Tail01', Tail03: 'Tail02' } };
}

// ---------------------------------------------------------------------------
// placeJoints
// ---------------------------------------------------------------------------
export function placeJoints(landmarks, opts = {}) {
  if (!landmarks || typeof landmarks !== 'object') {
    throw new Error('placeJoints: landmarks object required (see input contract in js/autorig-place.js header)');
  }
  const profileId = opts.profileId || 'standard64';
  if (!PROFILES[profileId]) throw new Error('Unknown rig profile: ' + profileId);
  if (!SUPPORTED_PROFILES.includes(profileId)) {
    throw new Error('placeJoints: profile ' + profileId + ' has no measured-placement plan (supported: ' + SUPPORTED_PROFILES.join(', ') + ')');
  }
  const warnings = Array.isArray(landmarks.warnings) ? [...landmarks.warnings] : [];

  // Form: opts.form overrides landmarks.form.id; definition is read-only.
  const formRaw = opts.form || landmarks.form;
  const formId = typeof formRaw === 'string' ? formRaw : (formRaw && formRaw.id) || 'standard';
  const formDef = getBodyFormDefinition(formId) || getBodyFormDefinitionDirect(formId)
    || BODY_FORM_DEFINITIONS[formId] || null;
  const kind = (formDef && formDef.kind) || (formId === 'quadruped' ? 'quadruped' : 'biped');
  if (!formDef) warnings.push(`unknown body form '${formId}'; assumed biped standard placement`);
  if (!['biped', 'quadruped', 'winged', 'four-armed'].includes(kind)) {
    throw new Error(`placeJoints: body form kind '${kind}' (${formId}) is not supported by placement ` +
      `(supported: biped, quadruped, winged, four-armed; snake/spider/floating/centaur need their own placement module)`);
  }

  // Height: measured height first, else bbox height, else 1.0 (warned).
  let H = Number(landmarks.height);
  if (!Number.isFinite(H) || H <= 0) {
    const bb = landmarks.bbox;
    if (bb && Array.isArray(bb.min) && Array.isArray(bb.max) && Number.isFinite(bb.max[1] - bb.min[1]) && bb.max[1] > bb.min[1]) {
      H = bb.max[1] - bb.min[1];
      warnings.push('landmarks.height missing; height taken from bbox (' + H.toFixed(3) + ' m)');
    } else {
      H = 1.0;
      warnings.push('landmarks.height and bbox height missing; height assumed 1.0 m (fallback ratios scale to this)');
    }
  }
  const bb = landmarks.bbox;
  let L = H * 1.6, W = H * 0.5; // quadruped body length/width defaults
  if (bb && Array.isArray(bb.min) && Array.isArray(bb.max)) {
    const sx = bb.max[0] - bb.min[0], sz = bb.max[2] - bb.min[2];
    if (Number.isFinite(sx) && sx > 0) W = sx;
    if (Number.isFinite(sz) && sz > 0) L = sz;
  }

  // Calibration form for this placement (null = pure height ratio, flagged).
  // opts.calibrate === false disables it (the caller then gets the old
  // ratio behaviour exactly). resolveCalibrationForm maps the body-form id
  // (chibi/standard/tall/..., monster variants, quadruped) to the measured
  // table, or to null when no file exists for that form.
  const calForm = opts.calibrate === false ? null : resolveCalibrationForm(formId, H);
  const ctx = makeCtx(landmarks, warnings, calForm, kind);
  const store = makeStore();
  let profileOut = profileId;
  let extraJoints = [];
  const extraParents = {};
  let jointNames;
  let parentFn;

  if (kind === 'quadruped') {
    profileOut = 'quadruped26';
    placeQuadruped(store, ctx, H, L, W);
    jointNames = [...QUADRUPED_JOINTS];
    parentFn = (n) => QUAD_PARENTS[n] ?? null;
  } else {
    if (profileId === 'basic35') {
      placeBasic35(store, ctx, H);
    } else {
      placeBipedCore(store, ctx, H, ['L', 'R']);
    }
    jointNames = [...PROFILES[profileId].bones];
    parentFn = (n) => (n in extraParents ? extraParents[n] : parentOf(n, profileId));
    const addExtras = (res) => {
      extraJoints.push(...res.names);
      Object.assign(extraParents, res.parents);
    };
    if (kind === 'winged') addExtras(placeWingedExtras(store, ctx, formDef, H));
    if (kind === 'four-armed') addExtras(placeFourArmedExtras(store, ctx, H));
    const hasTail = formDef && (formDef.tail === true || (formDef.tail && typeof formDef.tail === 'object')
      || (formDef.flags && formDef.flags.tail));
    if (hasTail && kind === 'biped') addExtras(placeBipedTail(store, ctx, H, profileId));
    jointNames.push(...extraJoints);
  }

  // Assemble joints in profile order (+ extras appended), with roles from
  // the mapping tables (inverted autoMap / autoMapQuadruped).
  const mapRes = kind === 'quadruped'
    ? autoMapQuadruped(jointNames)
    : autoMap(jointNames);
  const roleByBone = {};
  for (const [role, bone] of Object.entries(mapRes.map)) {
    if (bone) roleByBone[bone] = role;
  }
  const extraRoles = {};
  for (const n of extraJoints) {
    if (/^WingRoot_/.test(n)) extraRoles[n] = 'wingRoot' + n.slice(-1);
    else if (/^WingMid_/.test(n)) extraRoles[n] = 'wingMid' + n.slice(-1);
    else if (/^WingTip_/.test(n)) extraRoles[n] = 'wingTip' + n.slice(-1);
    else if (/^Shoulder2_/.test(n)) extraRoles[n] = 'shoulder2' + n.slice(-1);
    else if (/^UpperArm2_/.test(n)) extraRoles[n] = 'upperArm2' + n.slice(-1);
    else if (/^ForeArm2_/.test(n)) extraRoles[n] = 'foreArm2' + n.slice(-1);
    else if (/^Hand2_/.test(n)) extraRoles[n] = 'hand2' + n.slice(-1);
    else if (/^Tail0/.test(n)) extraRoles[n] = 'tail' + n.slice(-2).toLowerCase();
  }
  const joints = jointNames.map((name) => {
    const rec = store.get(name);
    if (!rec) throw new Error(`placeJoints: internal error — joint '${name}' was not placed`);
    return {
      name,
      parent: parentFn(name),
      position: [...rec.position],
      role: roleByBone[name] || extraRoles[name] || null,
      source: rec.source,
      confidence: rec.confidence,
      detail: rec.detail,
      calibrated: !!rec.calibrated,
      calibrationErrorMm: rec.calibrationErrorMm ?? null,
    };
  });

  // Segments: a/b are POSITIONS (skinWeights-compatible), from/to are names.
  const byName = new Map(joints.map((j) => [j.name, j]));
  const segments = [];
  for (const j of joints) {
    if (j.parent && byName.has(j.parent)) {
      segments.push({ a: [...byName.get(j.parent).position], b: [...j.position],
        from: j.parent, to: j.name });
    }
  }

  const guessed = [];
  let measuredCount = 0, fallbackCount = 0, calibratedCount = 0;
  for (const j of joints) {
    if (j.source === 'measured') measuredCount++;
    else {
      fallbackCount++;
      if (j.calibrated) calibratedCount++;
      const rec = store.get(j.name);
      guessed.push({ role: j.name, reason: rec.reason || 'placed from height ratio (no measured landmark)', confidence: j.confidence });
    }
  }
  // Sanity: a guessed joint must never claim confidence above the cap.
  for (const g of guessed) {
    if (!(g.confidence <= FALLBACK_CONFIDENCE_MAX)) warnings.push(`guessed joint '${g.role}' has confidence ${g.confidence} above cap ${FALLBACK_CONFIDENCE_MAX}`);
  }

  return {
    profile: profileOut,
    form: { id: formId, label: (formDef && formDef.label) || formId, kind },
    height: H,
    joints,
    segments,
    report: {
      measuredCount,
      fallbackCount,
      calibratedCount,
      calibrationForm: calForm,
      guessed,
      warnings,
      autoMap: { mapped: mapRes.mapped, total: mapRes.total },
      extraJoints,
    },
  };
}

// ---------------------------------------------------------------------------
// validateJointChain — parent chain must be acyclic and every parent must
// exist in the joint list; every position must be a finite vec3.
// ---------------------------------------------------------------------------
export function validateJointChain(joints) {
  const errors = [];
  if (!Array.isArray(joints) || !joints.length) return { valid: false, errors: ['no joints'] };
  const byName = new Map(joints.map((j) => [j.name, j]));
  for (const j of joints) {
    if (!isVec3(j.position)) errors.push(`joint '${j.name}' has no finite [x,y,z] position`);
    if (j.parent !== null && j.parent !== undefined && !byName.has(j.parent)) {
      errors.push(`joint '${j.name}' has missing parent '${j.parent}'`);
    }
    // Cycle check: walk up from this joint.
    const seen = new Set([j.name]);
    let cur = j.parent;
    while (cur !== null && cur !== undefined) {
      if (seen.has(cur)) { errors.push(`parent cycle at '${j.name}' via '${cur}'`); break; }
      seen.add(cur);
      const p = byName.get(cur);
      if (!p) break;
      cur = p.parent;
    }
  }
  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// bindWeights — skinning weights for mesh vertices from the PLACED joints.
// segments are built from the parent chain (parent position -> joint
// position) and passed to skinWeights() from js/rig.js; bone indices are
// resolved back to joint names. Returns weights whose per-vertex entries
// sum to ~1 (skinWeights guarantees maxDev ~ 0).
// ---------------------------------------------------------------------------
export function bindWeights(positions, joints) {
  if (!Array.isArray(positions) || !positions.length) {
    throw new Error('bindWeights: positions (array of [x,y,z]) required');
  }
  if (!Array.isArray(joints) || !joints.length) {
    throw new Error('bindWeights: placed joints array required');
  }
  const byName = new Map(joints.map((j) => [j.name, j]));
  const segments = [];
  const segJoints = [];
  for (const j of joints) {
    if (j.parent && byName.has(j.parent)) {
      segments.push({ a: [...byName.get(j.parent).position], b: [...j.position] });
      segJoints.push(j.name);
    }
  }
  if (!segments.length) throw new Error('bindWeights: no parent->child segments in joints (need at least one joint with a parent)');
  const res = skinWeights(positions, segments);
  const weights = res.weights.map((ws) => ws.map(({ bone, w }) => ({ joint: segJoints[bone], w })));
  return { weights, unweighted: res.unweighted, maxDev: res.maxDev, segmentCount: segments.length };
}

export { ROLES };
