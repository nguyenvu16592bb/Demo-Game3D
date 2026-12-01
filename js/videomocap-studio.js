// videomocap-studio.js — pure logic for the Video Mocap Studio page
// (tools/video-mocap-studio.html). No DOM, no THREE, no network: works in
// Node + the browser, unit-tested in test/test-videomocap-studio.js.
//
// This is the browser port of the Python pipeline in
// ~/workspace/monster-mocap/ (solve_clip.py / validate_clip.py):
//   - the SAME joint-angle audit (elbow/knee/wrist/ankle/shoulder/hip,
//     flexion = 180 - angle) with the SAME anatomical LIMITS — the page's
//     joint-check table must flag exactly what the Python report flags
//     (verified against walk_real/report.json: 0 flags; attack/report.json:
//     3 wrist_L flags at frames 69/71/72).
//   - the SAME Savitzky-Golay smoothing, finger joints only in Python
//     (window 7, poly 2) — here exposed as savgol7() and applied to the
//     noisiest joint-angle / rotation series when the user presses
//     "Làm mượt"; the main joints are One-Euro filtered upstream by
//     js/mediapipe-map.js (landmarksToClip, smoothMode 'one-euro').
//   - the SAME report fields (frames_total/detected/missing,
//     mean_presence, audit_flags, angular_spike_flags,
//     mean_abs_angular_step_deg_per_frame, estimated_height_m).
//
// Differences from the Python solve, stated honestly:
//   - The browser clip is the repo's 7-key shape (landmarksToClip:
//     hips/spine/armL/armR/legL/legR/head) — it has NO separate elbow/knee
//     keys. The 31-joint CMU solve (solve_clip.py) measures elbow/knee
//     flexion from the solved skeleton; the page measures the SAME angles
//     directly from the 3D landmarks (auditFrameAngles), which is
//     independent of the solve and is what the Python audit itself does.
//   - Height is estimated from median segment lengths the same way
//     (thigh + shin + spine + neck + head + 0.10 m), but from landmark
//     segments (hips->shoulders, shoulders->ears) instead of the solved
//     rest offsets, so it is an approximation (+/- ~5 cm).
//   - Angular spikes here are detected on the AUDIT angle series
//     (isolated >25 deg/frame jump with quiet neighbours), while Python
//     detects them on solved quaternions (>600 deg/s isolated). Same
//     idea, different signal — the page labels its spikes as such.

// ---- anatomical limits (deg) — verbatim from solve_clip.py LIMITS ----
export const JOINT_LIMITS = {
  elbow_L: [-5, 155], elbow_R: [-5, 155],
  knee_L: [-5, 150], knee_R: [-5, 150],
  wrist_L: [0, 75], wrist_R: [0, 75],
  ankle_L: [55, 145], ankle_R: [55, 145],
  shoulder_L: [0, 180], shoulder_R: [0, 180],
  // hip: angle thigh vs torso-up; 180 = standing straight. The old
  // (0,170) flagged every standing frame — Python fixed it to (40,180).
  hip_L: [40, 180], hip_R: [40, 180],
};
export const JOINT_KEYS = Object.keys(JOINT_LIMITS);

// MediaPipe landmark indices (same order as js/mediapipe-map.js).
export const LM = {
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

// Skeleton overlay connections (landmark index pairs) — the standard
// MediaPipe Pose topology, drawn on the video preview canvas.
export const SKELETON_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8],
  [9, 10], [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21],
  [17, 19], [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
  [11, 23], [12, 24], [23, 24], [23, 25], [24, 26], [25, 27], [26, 28],
  [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32],
];

// ---- Auto Gen AI plan (shown BEFORE the run, results AFTER) ----
// "Auto Gen AI" here is honest automation, not a cloud model: every step
// is a measured rule running locally in the browser (MediaPipe pose +
// the audit/fix rules in this file + the Rigbiendang engine via import).
// See also HONESTY_NOTE in js/autogen-ai-fix.js.
export const AUTO_GEN_PLAN = [
  { id: 'import', label: 'Nhập video + kiểm giải mã được' },
  { id: 'extract', label: 'Trích pose 3D từng frame (MediaPipe Pose Landmarker)' },
  { id: 'smooth', label: 'Làm mượt (One Euro + Savitzky-Golay khớp nhiễu)' },
  { id: 'audit', label: 'Kiểm khớp tay/chân từng frame (giới hạn validate_clip.py)' },
  { id: 'fix', label: 'Tự sửa frame lỗi (nội suy frame mất / frame cờ đơn lẻ)' },
  { id: 'retarget', label: 'Retarget lên nhân vật (auto-map + clip 7-key)' },
  { id: 'deform', label: 'Kiểm biến dạng + tự sửa (engine Rigbiendang / Auto AI)' },
  { id: 'export', label: 'Xuất BVH + GLB kèm clip (FBX xem ghi chú trang)' },
];

// ---- small vector math (landmarks as [x,y,z] or {x,y,z}) ----
function p3(lm) {
  if (Array.isArray(lm)) return [lm[0], lm[1], lm[2]];
  return [lm.x, lm.y, lm.z];
}
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function mid(a, b) { return scale(add(a, b), 0.5); }
export function angleBetween(a, b) {
  const na = len(a), nb = len(b);
  if (na < 1e-9 || nb < 1e-9) return NaN;
  const c = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb)));
  return (Math.acos(c) * 180) / Math.PI;
}
function median(vals) {
  const s = [...vals].filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---- joint-angle audit (port of solve_clip.py audit_angles) ----
// lm: 33 landmarks in CHARACTER space (+X left, +Y up, +Z facing — the
// caller converts MediaPipe world landmarks with mediapipeToCharacterSpace
// first; extractFromVideoFile already does that).
// Returns the same 12 angles as the Python audit (deg).
export function auditFrameAngles(lm) {
  if (!lm || lm.length < 33) throw new Error(`auditFrameAngles: cần 33 landmark, got ${lm ? lm.length : 0}`);
  const L = (i) => p3(lm[i]);
  const flex = (a, b, c) => 180 - angleBetween(sub(a, b), sub(c, b));
  const hipsMid = mid(L(LM.left_hip), L(LM.right_hip));
  const shMid = mid(L(LM.left_shoulder), L(LM.right_shoulder));
  const torsoUp = sub(shMid, hipsMid);
  const fbL = mid(L(LM.left_index), L(LM.left_pinky));
  const fbR = mid(L(LM.right_index), L(LM.right_pinky));
  return {
    elbow_L: flex(L(LM.left_shoulder), L(LM.left_elbow), L(LM.left_wrist)),
    elbow_R: flex(L(LM.right_shoulder), L(LM.right_elbow), L(LM.right_wrist)),
    knee_L: flex(L(LM.left_hip), L(LM.left_knee), L(LM.left_ankle)),
    knee_R: flex(L(LM.right_hip), L(LM.right_knee), L(LM.right_ankle)),
    wrist_L: 180 - angleBetween(sub(L(LM.left_elbow), L(LM.left_wrist)), sub(fbL, L(LM.left_wrist))),
    wrist_R: 180 - angleBetween(sub(L(LM.right_elbow), L(LM.right_wrist)), sub(fbR, L(LM.right_wrist))),
    ankle_L: angleBetween(sub(L(LM.left_knee), L(LM.left_ankle)), sub(L(LM.left_foot_index), L(LM.left_ankle))),
    ankle_R: angleBetween(sub(L(LM.right_knee), L(LM.right_ankle)), sub(L(LM.right_foot_index), L(LM.right_ankle))),
    shoulder_L: angleBetween(sub(L(LM.left_elbow), L(LM.left_shoulder)), torsoUp),
    shoulder_R: angleBetween(sub(L(LM.right_elbow), L(LM.right_shoulder)), torsoUp),
    hip_L: angleBetween(sub(L(LM.left_knee), L(LM.left_hip)), torsoUp),
    hip_R: angleBetween(sub(L(LM.right_knee), L(LM.right_hip)), torsoUp),
  };
}

// Audit a whole frame sequence.
// frames: [{ time, world: 33 landmarks, image?: ... }] — the shape
// extractFromVideoFile returns (world already in character space).
// Returns { perFrame, summary, flags, flagCount, spikeFlags, spikeCount }.
// flags: [{ frame, time_s, joint, value_deg, limit }] — same shape as
// solve_clip.py report.json audit_flags.
export function auditFrames(frames) {
  const perFrame = (frames || []).map((f, i) => {
    try { return auditFrameAngles(f.world || f.landmarks || f); }
    catch (_) { return null; }
  });
  const summary = {};
  const flags = [];
  for (const key of JOINT_KEYS) {
    const vals = perFrame.map((a) => (a ? a[key] : NaN)).filter(Number.isFinite);
    const [lo, hi] = JOINT_LIMITS[key];
    summary[key] = vals.length
      ? { min: round1(Math.min(...vals)), max: round1(Math.max(...vals)), mean: round1(vals.reduce((s, v) => s + v, 0) / vals.length) }
      : { min: null, max: null, mean: null };
    perFrame.forEach((a, i) => {
      if (!a || !Number.isFinite(a[key])) return;
      if (a[key] < lo || a[key] > hi) {
        flags.push({ frame: i, time_s: round3(frames[i] && typeof frames[i].time === 'number' ? frames[i].time : i / 24), joint: key, value_deg: round1(a[key]), limit: [lo, hi] });
      }
    });
  }
  flags.sort((a, b) => a.frame - b.frame || a.joint.localeCompare(b.joint));
  const spikeFlags = detectAngleSpikes(perFrame);
  return { perFrame, summary, flags, flagCount: flags.length, spikeFlags, spikeCount: spikeFlags.length };
}

function round1(v) { return Math.round(v * 10) / 10; }
function round3(v) { return Math.round(v * 1000) / 1000; }

// Isolated angular spikes on the audit series: one frame jumps >25 deg
// from BOTH neighbours while the neighbours agree (<8 deg apart).
// Python detects spikes on solved quats (>600 deg/s isolated); this is
// the same idea on the audit signal and is labelled as such on the page.
export function detectAngleSpikes(perFrame, { jump = 25, agree = 8 } = {}) {
  const spikes = [];
  for (let i = 1; i < perFrame.length - 1; i++) {
    const a = perFrame[i], p = perFrame[i - 1], n = perFrame[i + 1];
    if (!a || !p || !n) continue;
    for (const key of JOINT_KEYS) {
      const v = a[key], pv = p[key], nv = n[key];
      if (![v, pv, nv].every(Number.isFinite)) continue;
      const dev = Math.abs(v - (pv + nv) / 2);
      if (dev > jump && Math.abs(nv - pv) < agree) {
        spikes.push({ frame: i, joint: key, value_deg: round1(v), deviation_deg: round1(dev) });
      }
    }
  }
  return spikes;
}

// ---- Savitzky-Golay smoothing (window 7, poly 2) ----
// Same filter solve_clip.py applies to the 4 finger joints: coefficients
// [-2,3,6,7,6,3,-2]/21. Edges use reflection padding (the motion at the
// clip ends is not invented, it is mirrored).
const SG7 = [-2, 3, 6, 7, 6, 3, -2];
export function savgol7(values) {
  const n = values.length;
  if (n === 0) return [];
  if (n < 7) return smoothValues3(values);
  const out = new Array(n);
  const at = (i) => values[Math.min(n - 1, Math.max(0, i < 0 ? -i : (i >= n ? 2 * (n - 1) - i : i)))];
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -3; k <= 3; k++) s += SG7[k + 3] * at(i + k);
    out[i] = s / 21;
  }
  return out;
}
// Short-sequence fallback: centered 3-frame moving average (same as
// js/mediapipe-map.js smoothValues).
export function smoothValues3(values) {
  const n = values.length;
  if (n < 3) return [...values];
  return values.map((v, i) => (values[Math.max(0, i - 1)] + v + values[Math.min(n - 1, i + 1)]) / 3);
}

// Mean |angular step| per frame (deg/frame) from a clip's Euler tracks —
// the browser equivalent of report.json mean_abs_angular_step_deg_per_frame.
// tracks: [{bone, axis, values}] (deg). Returns { perKey, all }.
export function meanAbsAngularStep(tracks) {
  const perKey = {};
  let sum = 0, count = 0;
  for (const tr of tracks || []) {
    if (!tr || tr.unit === 'm' || !Array.isArray(tr.values) || tr.values.length < 2) continue;
    let s = 0;
    for (let i = 1; i < tr.values.length; i++) s += Math.abs(tr.values[i] - tr.values[i - 1]);
    const mean = s / (tr.values.length - 1);
    const key = `${tr.bone}.${tr.axis}`;
    perKey[key] = round1(mean * 100) / 100;
    sum += mean; count++;
  }
  return { perKey, all: count ? Math.round((sum / count) * 100) / 100 : 0 };
}

// ---- auto-fix: interpolate isolated flagged frames ----
// Only SINGLE-frame flags whose neighbours are clean are repaired
// (landmark positions linearly interpolated from the neighbours — the
// same "interpolate, don't silently fix real motion" rule as
// solve_clip.py: persistent violations are real motion, e.g. a deep
// horse stance bending the knee ~110 deg, and are LEFT alone).
// frames: [{time, world:[{x,y,z,visibility} x33], image?}] (mutated copy
// returned). Returns { frames, fixed, remainingFlags, fixedFrames }.
export function fixFlaggedFrames(frames, flags) {
  const out = (frames || []).map((f) => ({
    ...f,
    world: (f.world || []).map((lm) => ({ ...lm })),
    image: f.image ? f.image.map((lm) => ({ ...lm })) : f.image,
  }));
  const flaggedByFrame = new Map();
  for (const fl of flags || []) {
    if (!flaggedByFrame.has(fl.frame)) flaggedByFrame.set(fl.frame, []);
    flaggedByFrame.get(fl.frame).push(fl);
  }
  const fixedFrames = [];
  let fixed = 0;
  for (const [fi, fls] of [...flaggedByFrame.entries()].sort((a, b) => a[0] - b[0])) {
    if (fi <= 0 || fi >= out.length - 1) continue; // edges cannot interpolate
    if (flaggedByFrame.has(fi - 1) || flaggedByFrame.has(fi + 1)) continue; // persistent — real motion, keep
    const prev = out[fi - 1].world, next = out[fi + 1].world, cur = out[fi].world;
    if (!prev || !next || !cur) continue;
    for (let k = 0; k < 33; k++) {
      if (!cur[k] || !prev[k] || !next[k]) continue;
      cur[k].x = (prev[k].x + next[k].x) / 2;
      cur[k].y = (prev[k].y + next[k].y) / 2;
      cur[k].z = (prev[k].z + next[k].z) / 2;
    }
    fixed++;
    fixedFrames.push({ frame: fi, joints: fls.map((f) => f.joint) });
  }
  const remaining = auditFrames(out);
  return { frames: out, fixed, remainingFlags: remaining.flags, fixedFrames, remainingFlagCount: remaining.flagCount };
}

// ---- height estimate (median segment lengths, cf. solve_clip.py) ----
// height ≈ median(thigh) + median(shin) + median(hips->shoulders) +
// median(shoulders->ears) + 0.10 m (head top). Approximation: the Python
// figure splits spine/neck into 4 segments; landmarks only give 2.
export function estimateHeightM(frames) {
  if (!frames || !frames.length) return NaN;
  const seg = (a, b) => frames.map((f) => {
    const w = f.world || f.landmarks || f;
    if (!w || w.length < 33) return NaN;
    const pa = p3(w[a]), pb = p3(w[b]);
    return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
  });
  const thigh = median([...seg(LM.left_hip, LM.left_knee), ...seg(LM.right_hip, LM.right_knee)]);
  const shin = median([...seg(LM.left_knee, LM.left_ankle), ...seg(LM.right_knee, LM.right_ankle)]);
  const spine = frames.map((f) => {
    const w = f.world || f.landmarks || f;
    if (!w || w.length < 33) return NaN;
    const hm = mid(p3(w[LM.left_hip]), p3(w[LM.right_hip]));
    const sm = mid(p3(w[LM.left_shoulder]), p3(w[LM.right_shoulder]));
    return Math.hypot(hm[0] - sm[0], hm[1] - sm[1], hm[2] - sm[2]);
  });
  const neck = frames.map((f) => {
    const w = f.world || f.landmarks || f;
    if (!w || w.length < 33) return NaN;
    const sm = mid(p3(w[LM.left_shoulder]), p3(w[LM.right_shoulder]));
    const em = mid(p3(w[LM.left_ear]), p3(w[LM.right_ear]));
    return Math.hypot(sm[0] - em[0], sm[1] - em[1], sm[2] - em[2]);
  });
  const h = median(spine) + median(neck);
  const total = thigh + shin + h + 0.10;
  return Number.isFinite(total) ? Math.round(total * 1000) / 1000 : NaN;
}

// ---- clip report (same fields as monster-mocap report.json) ----
export function buildClipReport(frames, { sampled = null, fps = 24 } = {}) {
  const total = frames ? frames.length : 0;
  const withPose = (frames || []).filter((f) => f && f.world && f.world.length >= 33).length;
  let visSum = 0, visN = 0, lowFrames = 0;
  for (const f of frames || []) {
    if (!f || !f.world) continue;
    const vs = f.world.map((lm) => (lm.visibility == null ? 1 : lm.visibility));
    const m = vs.reduce((a, b) => a + b, 0) / vs.length;
    visSum += m; visN++;
    if (m < 0.5) lowFrames++;
  }
  const audit = auditFrames(frames || []);
  // Mean |angular step| per joint (deg/frame), from the audit angle
  // series — the browser equivalent of report.json
  // mean_abs_angular_step_deg_per_frame (Python measures it on the
  // solved quats; here it is measured on the audit angles, same unit).
  const stepPerJoint = {};
  let stepAll = 0, stepCount = 0;
  for (const key of JOINT_KEYS) {
    let s = 0, c = 0, prev = null;
    for (const a of audit.perFrame) {
      const v = a ? a[key] : NaN;
      if (Number.isFinite(v)) {
        if (prev != null) { s += Math.abs(v - prev); c++; }
        prev = v;
      }
    }
    stepPerJoint[key] = c ? Math.round((s / c) * 100) / 100 : 0;
    stepAll += s; stepCount += c;
  }
  return {
    frames_total: total,
    frames_detected: withPose,
    frames_missing: total - withPose,
    mean_presence: visN ? Math.round((visSum / visN) * 1e6) / 1e6 : 0,
    frames_low_presence: lowFrames,
    sampled: sampled == null ? total : sampled,
    fps,
    estimated_height_m: estimateHeightM(frames || []),
    audit: audit.summary,
    audit_flags: audit.flags,
    audit_flag_count: audit.flagCount,
    angular_spike_flags: audit.spikeFlags,
    angular_spike_count: audit.spikeCount,
    mean_abs_angular_step_deg_per_frame: stepPerJoint,
    mean_abs_angular_step_all_deg: stepCount ? Math.round((stepAll / stepCount) * 100) / 100 : 0,
  };
}

// ---- CMU 31-joint BVH export (browser side) ----
// Parent map + T-pose offset directions: verbatim from solve_clip.py
// (PARENT / REST_OFFSET_DIR). Rest SEGMENT LENGTHS come from the median
// landmark distances (same idea as Python median_lengths), so the BVH
// hierarchy matches the person in the video, not a fixed template.
//
// Rotation mapping from the repo's 7-key clip (the honest limit —
// js/mediapipe-map.js documents it: no elbow/knee keys, no twist):
//   Hips <- hips, LowerBack/Spine/Spine1 <- spine split in thirds,
//   LeftArm/LeftShoulder <- armL, RightArm/RightShoulder <- armR,
//   LeftUpLeg/LHipJoint <- legL, RightUpLeg/RHipJoint <- legR,
//   Head <- head. Every other joint (forearm, shin, hand, foot, neck
//   chain) gets 0 — the 7-key clip simply has no data for it. The
//   Python 31-joint solve (solve_clip.py) DOES solve those joints from
//   the landmarks; the browser page flags their angles from the
//   landmarks (auditFrameAngles) but does not invent rotations for them.
export const CMU31_ORDER = ['Hips',
  'LHipJoint', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RHipJoint', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
  'LowerBack', 'Spine', 'Spine1', 'Neck', 'Neck1', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftFingerBase',
  'LeftHandIndex1', 'LThumb',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'RightFingerBase',
  'RightHandIndex1', 'RThumb'];
export const CMU31_PARENT = {
  Hips: null,
  LHipJoint: 'Hips', LeftUpLeg: 'LHipJoint', LeftLeg: 'LeftUpLeg',
  LeftFoot: 'LeftLeg', LeftToeBase: 'LeftFoot',
  RHipJoint: 'Hips', RightUpLeg: 'RHipJoint', RightLeg: 'RightUpLeg',
  RightFoot: 'RightLeg', RightToeBase: 'RightFoot',
  LowerBack: 'Hips', Spine: 'LowerBack', Spine1: 'Spine',
  Neck: 'Spine1', Neck1: 'Neck', Head: 'Neck1',
  LeftShoulder: 'Spine1', LeftArm: 'LeftShoulder',
  LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  LeftFingerBase: 'LeftHand', LeftHandIndex1: 'LeftFingerBase',
  LThumb: 'LeftFingerBase',
  RightShoulder: 'Spine1', RightArm: 'RightShoulder',
  RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  RightFingerBase: 'RightHand', RightHandIndex1: 'RightFingerBase',
  RThumb: 'RightFingerBase',
};
const CMU31_OFFSET_DIR = {
  'Hips>LowerBack': [0, 1, 0], 'Hips>LHipJoint': [1, 0, 0], 'Hips>RHipJoint': [-1, 0, 0],
  'LowerBack>Spine': [0, 1, 0], 'Spine>Spine1': [0, 1, 0], 'Spine1>Neck': [0, 1, 0],
  'Neck>Neck1': [0, 1, 0], 'Neck1>Head': [0, 1, 0],
  'Spine1>LeftShoulder': [1, 0, 0], 'Spine1>RightShoulder': [-1, 0, 0],
  'LHipJoint>LeftUpLeg': [0, -1, 0], 'RHipJoint>RightUpLeg': [0, -1, 0],
  'LeftUpLeg>LeftLeg': [0, -1, 0], 'RightUpLeg>RightLeg': [0, -1, 0],
  'LeftLeg>LeftFoot': [0, -1, 0], 'RightLeg>RightFoot': [0, -1, 0],
  'LeftFoot>LeftToeBase': [0, 0, 1], 'RightFoot>RightToeBase': [0, 0, 1],
  'LeftShoulder>LeftArm': [1, 0, 0], 'RightShoulder>RightArm': [-1, 0, 0],
  'LeftArm>LeftForeArm': [1, 0, 0], 'RightArm>RightForeArm': [-1, 0, 0],
  'LeftForeArm>LeftHand': [1, 0, 0], 'RightForeArm>RightHand': [-1, 0, 0],
  'LeftHand>LeftFingerBase': [1, 0, 0], 'RightHand>RightFingerBase': [-1, 0, 0],
  'LeftFingerBase>LeftHandIndex1': [1, 0, 0], 'RightFingerBase>RightHandIndex1': [-1, 0, 0],
  'LeftFingerBase>LThumb': [-0.55, 0, 0.83], 'RightFingerBase>RThumb': [0.55, 0, 0.83],
};

// Joint positions for one frame (port of solve_clip.py joint_positions).
// lm: 33 landmarks, character space.
export function landmarkJointPositions(lm) {
  const L = (i) => p3(lm[i]);
  const hips = mid(L(LM.left_hip), L(LM.right_hip));
  const sh = mid(L(LM.left_shoulder), L(LM.right_shoulder));
  const ears = mid(L(LM.left_ear), L(LM.right_ear));
  const fbL = mid(L(LM.left_index), L(LM.left_pinky));
  const fbR = mid(L(LM.right_index), L(LM.right_pinky));
  const handAxis = (fb, wrist, sgn) => {
    const d = sub(fb, wrist); const n = len(d);
    return n > 1e-9 ? scale(d, 1 / n) : [sgn, 0, 0];
  };
  const axL = handAxis(fbL, L(LM.left_wrist), 1);
  const axR = handAxis(fbR, L(LM.right_wrist), -1);
  return {
    Hips: hips,
    LHipJoint: L(LM.left_hip), RHipJoint: L(LM.right_hip),
    LeftUpLeg: L(LM.left_hip), RightUpLeg: L(LM.right_hip),
    LeftLeg: L(LM.left_knee), RightLeg: L(LM.right_knee),
    LeftFoot: L(LM.left_ankle), RightFoot: L(LM.right_ankle),
    LeftToeBase: L(LM.left_foot_index), RightToeBase: L(LM.right_foot_index),
    LowerBack: hips,
    Spine: mid(hips, sh),
    Spine1: sh,
    Neck: add(sh, scale(sub(ears, sh), 0.5)),
    Neck1: add(sh, scale(sub(ears, sh), 0.8)),
    Head: ears,
    LeftShoulder: L(LM.left_shoulder), RightShoulder: L(LM.right_shoulder),
    LeftArm: L(LM.left_shoulder), RightArm: L(LM.right_shoulder),
    LeftForeArm: L(LM.left_elbow), RightForeArm: L(LM.right_elbow),
    LeftHand: L(LM.left_wrist), RightHand: L(LM.right_wrist),
    LeftFingerBase: fbL, RightFingerBase: fbR,
    LeftHandIndex1: add(fbL, scale(axL, 0.05)), RightHandIndex1: add(fbR, scale(axR, 0.05)),
    LThumb: L(LM.left_thumb), RThumb: L(LM.right_thumb),
  };
}

// Median rest offsets + absolute rest positions for the CMU-31 joints.
// Returns { joints: [{name, parent, position}], hipHeight }.
// Hips rest position: (0, thigh+shin+0.08, 0) — feet on the ground.
export function buildCMU31Joints(frames) {
  const positions = (frames || []).map((f) => {
    try { return landmarkJointPositions(f.world || f.landmarks || f); } catch (_) { return null; }
  }).filter(Boolean);
  const medLen = (parent, child) => {
    const ds = positions.map((pos) => {
      const a = pos[parent], b = pos[child];
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    });
    const m = median(ds);
    return Number.isFinite(m) ? m : 0;
  };
  const thigh = medLen('LeftUpLeg', 'LeftLeg');
  const shin = medLen('LeftLeg', 'LeftFoot');
  const hipHeight = Math.max(0.45, thigh + shin + 0.08);
  const restPos = { Hips: [0, hipHeight, 0] };
  const joints = [];
  for (const name of CMU31_ORDER) {
    const parent = CMU31_PARENT[name];
    if (parent) {
      const dir = CMU31_OFFSET_DIR[`${parent}>${name}`] || [0, 0, 0];
      const dlen = len(dir) || 1;
      const unit = [dir[0] / dlen, dir[1] / dlen, dir[2] / dlen];
      const segLen = medLen(parent, name);
      const pp = restPos[parent];
      restPos[name] = [pp[0] + unit[0] * segLen, pp[1] + unit[1] * segLen, pp[2] + unit[2] * segLen];
    }
    joints.push({ name, parent, position: restPos[name] });
  }
  return { joints, hipHeight };
}

function sampleTrackValues(track, t) {
  const { times, values } = track;
  if (!times || !times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
  return values[i] + (values[i + 1] - values[i]) * u;
}

// Sample a 7-key clip (landmarksToClip output) into CMU-31 BVH frames
// ({frames, dt, rootJoint}) for js/bvh-export.js buildBVH.
// clip: {tracks, frames, duration}; hipHeight from buildCMU31Joints.
export function sevenKeyClipToBVHFrames(clip, hipHeight = 0.95) {
  if (!clip || !Array.isArray(clip.tracks)) throw new Error('sevenKeyClipToBVHFrames: clip thiếu tracks');
  const n = Math.max(2, clip.frames || 24);
  const dur = (typeof clip.duration === 'number' && clip.duration > 0) ? clip.duration : n / 24;
  const dt = dur / n;
  const byKeyAxis = new Map();
  for (const tr of clip.tracks) {
    if (tr.unit === 'm') continue;
    byKeyAxis.set(`${tr.bone}.${tr.axis}`, tr);
  }
  const rot = (key, axis, t) => {
    const tr = byKeyAxis.get(`${key}.${axis}`);
    return tr ? sampleTrackValues(tr, t) : 0;
  };
  const bob = clip.tracks.find((tr) => tr.bone === 'hips' && tr.unit === 'm');
  const frames = [];
  for (let f = 0; f < n; f++) {
    const t = f * dt;
    const rotations = {};
    for (const j of CMU31_ORDER) rotations[j] = [0, 0, 0];
    const put = (joint, key, div = 1) => {
      rotations[joint] = ['x', 'y', 'z'].map((a) => rot(key, a, t) / div);
    };
    put('Hips', 'hips');
    put('LowerBack', 'spine', 3); put('Spine', 'spine', 3); put('Spine1', 'spine', 3);
    put('Head', 'head');
    // Tay/chân đặt NGUYÊN lên 1 khớp duy nhất (cánh tay trên / đùi), khớp
    // gốc của chuỗi (vai / hông) giữ 0: xoay 7-key là hướng chi trong không
    // gian nhân vật — đặt nó lên cả 2 khớp của chuỗi thì FK nhân đôi nó
    // (R(e)·R(e)), vai lệch tới ~83°, hông tới ~62° so với BVH 31 khớp (đo
    // trên MonkForm 2026-12-01: shoulder_L min 8,5° thay vì 82,3°, hip_L min
    // 33,2° thay vì 95,4°, BVH xuất ra 6-8 cờ hip_L giả frame 160-167).
    // Đã thử chia đôi (div=2, như cột sống): còn lệch tới 30° (shoulder_R
    // min 61,7° thay vì 92,1°) vì R(e/2)·R(e/2) ≠ R(e) với Euler đa trục;
    // đặt 1 khớp tốt hơn hẳn (lệch còn ≤17°, do chưa bù xoay hông — giới
    // hạn có sẵn của xuất 7-key, không phải lỗi). VIDEOMOCAP-ALLPAGES 2026-12-01.
    put('LeftArm', 'armL');
    put('RightArm', 'armR');
    put('LeftUpLeg', 'legL');
    put('RightUpLeg', 'legR');
    const rootPos = [0, hipHeight + (bob ? sampleTrackValues(bob, t) : 0), 0];
    frames.push({ time: t, rootPos, rotations });
  }
  return { frames, dt, rootJoint: 'Hips' };
}

// ---- transfer from Live Camera Mocap / Video to BVH (sessionStorage) ----
// The two source pages ("Gửi sang Studio") write one clip into
// sessionStorage and open tools/video-mocap-studio.html. Key + shape are
// defined by buildStudioTransfer in js/video-to-bvh-solve.js:729-730:
//   { version:1, kind:'videomocap-clip', name, fps, createdAt,
//     frames:[{ time, world:[[x,y,z,visibility] x33],
//               image:[[x,y,z,visibility] x33] | null }],
//     solved:{ name, fps, duration, stats } | null }
// `world` is ALREADY in character space (+X left, +Y up — both senders
// run mediapipeToCharacterSpace at capture time), so the Studio can feed
// these frames straight into landmarksToClip / auditFrames /
// buildCMU31Joints with no conversion. `solved` (31-joint CMU solve) is
// carried through for display only — the Studio pipeline re-derives its
// own 7-key clip from the landmarks; it does not import the solve.
export const VIDEOMOCAP_CLIP_KEY = 'videomocap.clip.v1';

function transferLandmarkArray(arr, what) {
  if (!Array.isArray(arr) || arr.length !== 33) {
    throw new Error(`clip chuyển sang Studio: ${what} cần 33 điểm, got ${Array.isArray(arr) ? arr.length : typeof arr}`);
  }
  return arr.map((p, i) => {
    if (!Array.isArray(p) || p.length < 3 || !p.slice(0, 3).every(Number.isFinite)) {
      throw new Error(`clip chuyển sang Studio: ${what} điểm ${i} không phải [x,y,z] số`);
    }
    return {
      x: p[0], y: p[1], z: p[2],
      visibility: p.length > 3 && Number.isFinite(p[3]) ? p[3] : 1,
    };
  });
}

// Parse + validate a transfer payload (object or JSON string) into the
// Studio frame shape [{ time, world:[{x,y,z,visibility} x33],
// image:[...] | null }]. Throws a plain-language Error on anything wrong
// (never returns a half-valid clip — the page shows the message, no crash).
export function parseStudioTransfer(payload) {
  let p = payload;
  if (typeof p === 'string') {
    try { p = JSON.parse(p); }
    catch (e) { throw new Error(`clip chuyển sang Studio: JSON hỏng (${e.message})`); }
  }
  if (!p || typeof p !== 'object') throw new Error('clip chuyển sang Studio: payload không phải object');
  if (p.kind !== 'videomocap-clip') throw new Error(`clip chuyển sang Studio: kind "${p.kind}" lạ (cần "videomocap-clip")`);
  if (p.version !== 1) throw new Error(`clip chuyển sang Studio: version ${p.version} không hỗ trợ (chỉ v1)`);
  if (typeof p.name !== 'string' || !p.name) throw new Error('clip chuyển sang Studio: thiếu name');
  if (!Number.isFinite(p.fps) || p.fps <= 0) throw new Error('clip chuyển sang Studio: fps không hợp lệ');
  if (!Array.isArray(p.frames) || p.frames.length < 2) {
    throw new Error(`clip chuyển sang Studio: cần ít nhất 2 frame, got ${Array.isArray(p.frames) ? p.frames.length : typeof p.frames}`);
  }
  const frames = p.frames.map((f, i) => {
    if (!f || typeof f !== 'object' || !Number.isFinite(f.time)) {
      throw new Error(`clip chuyển sang Studio: frame ${i} thiếu time`);
    }
    return {
      time: f.time,
      world: transferLandmarkArray(f.world, `frame ${i} world`),
      image: f.image == null ? null : transferLandmarkArray(f.image, `frame ${i} image`),
    };
  });
  return {
    name: p.name, fps: p.fps, createdAt: p.createdAt || null,
    frames, solved: p.solved || null,
  };
}

// Read + consume the transfer key from a storage-like object
// ({ getItem, removeItem } — sessionStorage in the page, a mock in tests).
// Returns null when the key is absent. On success the key is removed so a
// reload (F5) does not re-import the same clip; on a corrupt payload the
// key is ALSO removed (so the error does not loop forever) and the Error
// carries the reason. Never throws when the key is simply absent.
export function readStudioTransfer(storage) {
  let raw = null;
  try { raw = storage.getItem(VIDEOMOCAP_CLIP_KEY); }
  catch (e) { throw new Error(`clip chuyển sang Studio: không đọc được sessionStorage (${e.message})`); }
  if (raw == null) return null;
  let data;
  try { data = parseStudioTransfer(raw); }
  catch (e) {
    try { storage.removeItem(VIDEOMOCAP_CLIP_KEY); } catch (_) { /* already gone */ }
    throw e;
  }
  try { storage.removeItem(VIDEOMOCAP_CLIP_KEY); } catch (_) { /* already gone */ }
  return data;
}
