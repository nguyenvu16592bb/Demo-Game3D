// videomocap-batch-core.js — pure core for tools/video-mocap-batch.html.
// No DOM, no THREE, no network: works in Node + browser, unit-tested in
// test/test-videomocap-batch.js. The browser glue (js/video-mocap-batch.js)
// only wires this core to js/mediapipe-capture.js (extraction),
// js/mediapipe-map.js (landmarks -> clip), js/bvh-export.js (BVH) and
// js/autogen-progress.js (bars / ETA / cancel).
//
// Spec source (READ-ONLY): ~/workspace/monster-mocap/solve_clip.py +
// validate_clip.py + walk_real/report.json. Ported 1:1 where the browser
// can measure the same thing:
//   - CMU 31-joint skeleton (JOINT_ORDER / PARENT) — the audit runs on
//     these 31 joints; the browser BVH export is the repo's 7-key clip
//     shape (see BATCH_BVH_JOINTS) because MediaPipe Pose only yields 33
//     body landmarks, no fingers and no limb twist — the Python 31-joint
//     solve (aim+pole bases) is NOT re-implemented in the browser, and
//     the docs say so. FBX is NOT written in the browser either: the
//     route is BVH -> fbx_writer.py (~/workspace/monster-mocap/).
//   - Joint-angle audit (audit_angles) + LIMITS, verbatim from
//     solve_clip.py: elbow/knee flexion, wrist deviation, ankle angle,
//     shoulder/hip raise. Flags are REPORTED, never silently "fixed":
//     persistent violations are real motion (a deep stance really bends
//     the knee); only isolated single-frame spikes are interpolated.
//   - Savitzky-Golay (window 7, poly 2) — Python applies it ONLY to the
//     4 finger joints. The browser 7-key clip HAS no finger joints, so
//     savgolSmooth() is provided + tested here for the record, and the
//     browser applies One Euro (js/mediapipe-map.js) instead. Docs say so.
//   - Report fields match walk_real/report.json exactly:
//     frames_total / frames_detected / frames_missing / mean_presence /
//     frames_low_presence / outlier_frames_dropped / outlier_frames /
//     audit / audit_flags / audit_flag_count / angular_spike_flags /
//     angular_spike_count / mean_abs_angular_step_*.
//   - Angular spikes: Python measures them on solved quats (>600 deg/s
//     isolated). The browser has no solved quats, so the same 600 deg/s
//     rule is applied to the per-frame AUDIT angles (elbow/knee/wrist/
//     ankle/shoulder/hip) — same threshold, different signal, documented
//     in the report as spike_source: 'audit-angles'.
//
// Auto Gen AI Batch (follow-up 2026-11-30 ~20:01): the 7 pipeline steps
// are listed in AI_BATCH_STEPS. The "AI" here is honest by design:
// rule-based, measured, fully in-browser — NO cloud model, NO external
// API call (see HONESTY_NOTE). The deformation engine is imported, not
// rewritten: js/rigbiendang.js (detectDeformation / runGates) +
// js/autogen-ai-fix.js (autoFix) — the browser glue dynamic-imports them
// and falls back to the local mocap fix below when they are unavailable.

export const HONESTY_NOTE = 'Tự sửa theo luật đo được, chạy ngay trong trình duyệt — không phải AI trên cloud, không gọi API ngoài';

// ---------- CMU 31-joint skeleton (solve_clip.py JOINT_ORDER / PARENT) ----------
export const JOINT_ORDER = ['Hips',
  'LHipJoint', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RHipJoint', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
  'LowerBack', 'Spine', 'Spine1', 'Neck', 'Neck1', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftFingerBase',
  'LeftHandIndex1', 'LThumb',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'RightFingerBase',
  'RightHandIndex1', 'RThumb'];
export const PARENT = {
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
export const FINGER_JOINTS = ['LeftHandIndex1', 'LThumb', 'RightHandIndex1', 'RThumb'];

// ---------- audit limits (solve_clip.py LIMITS, degrees, verbatim) ----------
export const AUDIT_LIMITS = {
  elbow_L: [-5, 155], elbow_R: [-5, 155],
  knee_L: [-5, 150], knee_R: [-5, 150],
  wrist_L: [0, 75], wrist_R: [0, 75],
  ankle_L: [55, 145], ankle_R: [55, 145],
  shoulder_L: [0, 180], shoulder_R: [0, 180],
  hip_L: [40, 180], hip_R: [40, 180],
};
export const AUDIT_KEYS = Object.keys(AUDIT_LIMITS);
// Spike rule (solve_clip.py): >600 deg/s isolated (neighbours <200 deg/s).
export const SPIKE_DEG_PER_SEC = 600;
export const SPIKE_NEIGHBOUR_DEG_PER_SEC = 200;
// A flagged frame is only auto-fixed when it is ISOLATED: the same joint
// is clean on both neighbour frames (otherwise it is persistent motion).
export const LOW_PRESENCE_THRESHOLD = 0.5;

// ---------- vector helpers (landmarks are [x,y,z] arrays or {x,y,z}) ----------
function v(lm) {
  if (!lm) return [0, 0, 0];
  if (Array.isArray(lm)) return [lm[0] || 0, lm[1] || 0, lm[2] || 0];
  return [lm.x || 0, lm.y || 0, lm.z || 0];
}
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function mid(a, b) { return scale(add(a, b), 0.5); }
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function angleBetween(a, b) {
  const na = len(a), nb = len(b);
  if (na < 1e-9 || nb < 1e-9) return NaN;
  const c = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb)));
  return (Math.acos(c) * 180) / Math.PI;
}

// MediaPipe landmark indices (same as solve_clip.py).
const LM = {
  nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lElb: 13, rElb: 14,
  lWri: 15, rWri: 16, lPinky: 17, rPinky: 18, lIdx: 19, rIdx: 20,
  lThumb: 21, rThumb: 22, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26,
  lAnk: 27, rAnk: 28, lToe: 31, rToe: 32,
};

// Joint-angle audit for ONE frame (solve_clip.py audit_angles, verbatim
// math). lm: 33 landmarks in CHARACTER space (x,-y,-z — the repo's own
// convention; js/mediapipe-capture.js already converts). Returns
// {elbow_L, elbow_R, knee_L, knee_R, wrist_L, wrist_R, ankle_L, ankle_R,
//  shoulder_L, shoulder_R, hip_L, hip_R} in degrees (NaN when degenerate).
export function auditAnglesForFrame(lm) {
  if (!lm || lm.length < 33) throw new Error(`auditAnglesForFrame: cần 33 landmark, nhận ${lm ? lm.length : 0}`);
  const L = (i) => v(lm[i]);
  const flex = (a, b, c) => 180 - angleBetween(sub(a, b), sub(c, b));
  const hipsMid = mid(L(LM.lHip), L(LM.rHip));
  const shMid = mid(L(LM.lSh), L(LM.rSh));
  const torsoUp = sub(shMid, hipsMid);
  const fbL = mid(L(LM.lIdx), L(LM.lPinky));
  const fbR = mid(L(LM.rIdx), L(LM.rPinky));
  return {
    elbow_L: flex(L(LM.lSh), L(LM.lElb), L(LM.lWri)),
    elbow_R: flex(L(LM.rSh), L(LM.rElb), L(LM.rWri)),
    knee_L: flex(L(LM.lHip), L(LM.lKnee), L(LM.lAnk)),
    knee_R: flex(L(LM.rHip), L(LM.rKnee), L(LM.rAnk)),
    wrist_L: 180 - angleBetween(sub(L(LM.lElb), L(LM.lWri)), sub(fbL, L(LM.lWri))),
    wrist_R: 180 - angleBetween(sub(L(LM.rElb), L(LM.rWri)), sub(fbR, L(LM.rWri))),
    ankle_L: angleBetween(sub(L(LM.lKnee), L(LM.lAnk)), sub(L(LM.lToe), L(LM.lAnk))),
    ankle_R: angleBetween(sub(L(LM.rKnee), L(LM.rAnk)), sub(L(LM.rToe), L(LM.rAnk))),
    shoulder_L: angleBetween(sub(L(LM.lElb), L(LM.lSh)), torsoUp),
    shoulder_R: angleBetween(sub(L(LM.rElb), L(LM.rSh)), torsoUp),
    hip_L: angleBetween(sub(L(LM.lKnee), L(LM.lHip)), torsoUp),
    hip_R: angleBetween(sub(L(LM.rKnee), L(LM.rHip)), torsoUp),
  };
}

function round1(x) { return Number.isFinite(x) ? Math.round(x * 10) / 10 : null; }

// Audit a whole landmark sequence.
// frames: [{time, world:[33 x [x,y,z,vis] | {x,y,z,visibility}]}] (the
// clip.landmarkFrames shape from js/mediapipe-map.js landmarksToClip).
// fps: extraction fps (for the deg/s spike rule).
// Returns the report.json audit block: {audit, audit_flags,
// audit_flag_count, angular_spike_flags, angular_spike_count,
// mean_abs_angular_step_deg_per_frame, mean_abs_angular_step_all_deg,
// spike_source}.
export function auditFrames(frames, fps = 24) {
  const empty = {
    audit: {}, audit_flags: [], audit_flag_count: 0,
    angular_spike_flags: [], angular_spike_count: 0,
    mean_abs_angular_step_deg_per_frame: {}, mean_abs_angular_step_all_deg: 0,
    spike_source: 'audit-angles',
  };
  if (!Array.isArray(frames) || !frames.length) return empty;
  const perFrame = frames.map((f) => {
    try { return auditAnglesForFrame(f.world); } catch (_) { return null; }
  });
  const audit = {};
  const flags = [];
  for (const key of AUDIT_KEYS) {
    const [lo, hi] = AUDIT_LIMITS[key];
    const vals = perFrame.map((a) => (a ? a[key] : NaN)).filter((x) => Number.isFinite(x));
    if (!vals.length) { audit[key] = { min: null, max: null, mean: null }; continue; }
    audit[key] = {
      min: round1(Math.min(...vals)),
      max: round1(Math.max(...vals)),
      mean: round1(vals.reduce((a, b) => a + b, 0) / vals.length),
    };
    perFrame.forEach((a, i) => {
      if (!a || !Number.isFinite(a[key])) return;
      if (a[key] < lo || a[key] > hi) {
        flags.push({
          frame: i,
          time_s: frames[i] && Number.isFinite(frames[i].time) ? Math.round(frames[i].time * 1000) / 1000 : null,
          joint: key, value_deg: round1(a[key]), limit: [lo, hi],
        });
      }
    });
  }
  // Angular steps + isolated spikes on the audit angles (same 600 deg/s
  // rule as solve_clip.py, applied to this signal — see header).
  const stepMean = {};
  const spikes = [];
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 24;
  for (const key of AUDIT_KEYS) {
    const vals = perFrame.map((a) => (a ? a[key] : NaN));
    const steps = [];
    for (let i = 1; i < vals.length; i++) {
      steps.push(Number.isFinite(vals[i]) && Number.isFinite(vals[i - 1]) ? Math.abs(vals[i] - vals[i - 1]) : 0);
    }
    stepMean[key] = steps.length ? Math.round((steps.reduce((a, b) => a + b, 0) / steps.length) * 100) / 100 : 0;
    for (let i = 1; i < steps.length - 1; i++) {
      const degPerSec = steps[i] * rate;
      if (degPerSec > SPIKE_DEG_PER_SEC
        && steps[i - 1] * rate < SPIKE_NEIGHBOUR_DEG_PER_SEC
        && steps[i + 1] * rate < SPIKE_NEIGHBOUR_DEG_PER_SEC) {
        spikes.push({ frame: i + 1, joint: key, deg_per_sec: Math.round(degPerSec) });
      }
    }
  }
  const allSteps = Object.values(stepMean);
  return {
    audit,
    audit_flags: flags,
    audit_flag_count: flags.length,
    angular_spike_flags: spikes,
    angular_spike_count: spikes.length,
    mean_abs_angular_step_deg_per_frame: stepMean,
    mean_abs_angular_step_all_deg: allSteps.length
      ? Math.round((allSteps.reduce((a, b) => a + b, 0) / allSteps.length) * 100) / 100 : 0,
    spike_source: 'audit-angles',
  };
}

// Mean landmark visibility ("presence") over frames.
export function meanPresence(frames) {
  if (!Array.isArray(frames) || !frames.length) return 0;
  let sum = 0, n = 0;
  for (const f of frames) {
    if (!f || !Array.isArray(f.world)) continue;
    for (const lm of f.world) {
      const vis = Array.isArray(lm) ? lm[3] : lm.visibility;
      sum += (vis == null ? 1 : vis);
      n++;
    }
  }
  return n ? sum / n : 0;
}
export function countLowPresenceFrames(frames, threshold = LOW_PRESENCE_THRESHOLD) {
  if (!Array.isArray(frames)) return 0;
  let c = 0;
  for (const f of frames) {
    if (!f || !Array.isArray(f.world) || !f.world.length) continue;
    let s = 0;
    for (const lm of f.world) s += (Array.isArray(lm) ? (lm[3] == null ? 1 : lm[3]) : (lm.visibility == null ? 1 : lm.visibility));
    if (s / f.world.length < threshold) c++;
  }
  return c;
}

// ---------- auto-fix: interpolate isolated flagged frames ----------
// Only ISOLATED flags are fixed (flagged frame, both neighbours clean for
// that joint — same idea as solve_clip.py interp_dropped). Persistent
// flags are real motion and are left alone + reported.
// frames: landmark frames [{time, world:[33 x [x,y,z,vis]]}]; flags:
// audit_flags + spike flags ({frame, joint}). Returns {frames (new
// array), fixedFrames:[{frame, joints}], fixedCount, skippedPersistent}.
// The interpolation is linear between the nearest unflagged neighbour
// frames (time base unchanged — no frame is dropped).
export function fixFlaggedFrames(frames, flags) {
  // Output frames use OBJECT landmarks {x,y,z,visibility} — that is the
  // shape landmarksToClip / rejectOutlierFrames read (lm.x/lm.y/lm.z);
  // clip.landmarkFrames stores COMPACT arrays, so callers must not feed
  // those arrays back into landmarksToClip unconverted.
  const toObj = (lm) => (Array.isArray(lm)
    ? { x: lm[0] || 0, y: lm[1] || 0, z: lm[2] || 0, visibility: lm[3] == null ? 1 : lm[3] }
    : { ...lm });
  const out = frames.map((f) => ({
    time: f.time,
    world: f.world.map(toObj),
    image: f.image ? f.image.map(toObj) : f.image,
  }));
  if (!Array.isArray(frames) || frames.length < 3 || !Array.isArray(flags) || !flags.length) {
    return { frames: out, fixedFrames: [], fixedCount: 0, skippedPersistent: 0 };
  }
  const byFrame = new Map(); // frame -> Set(joint)
  for (const fl of flags) {
    if (!Number.isInteger(fl.frame) || fl.frame <= 0 || fl.frame >= frames.length - 1) continue;
    if (!byFrame.has(fl.frame)) byFrame.set(fl.frame, new Set());
    byFrame.get(fl.frame).add(fl.joint);
  }
  // A frame is isolated for a joint when neither neighbour carries a flag
  // for that same joint.
  const flaggedJointsAt = (i) => {
    const s = new Set();
    for (const fl of flags) if (fl.frame === i && fl.joint) s.add(fl.joint);
    return s;
  };
  const fixedFrames = [];
  let skippedPersistent = 0;
  for (const [fi, joints] of [...byFrame.entries()].sort((a, b) => a[0] - b[0])) {
    const isolated = [...joints].filter((j) => !flaggedJointsAt(fi - 1).has(j) && !flaggedJointsAt(fi + 1).has(j));
    if (!isolated.length) { skippedPersistent += joints.size; continue; }
    const prev = out[fi - 1].world, next = out[fi + 1].world;
    for (let k = 0; k < 33; k++) {
      const a = v(prev[k]), b = v(next[k]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      if (Array.isArray(out[fi].world[k])) {
        out[fi].world[k] = [m[0], m[1], m[2], out[fi].world[k][3]];
      } else {
        out[fi].world[k] = { ...out[fi].world[k], x: m[0], y: m[1], z: m[2] };
      }
    }
    fixedFrames.push({ frame: fi, joints: isolated });
  }
  return { frames: out, fixedFrames, fixedCount: fixedFrames.length, skippedPersistent };
}

// ---------- Savitzky-Golay (window 7, poly 2) — finger joints only ----------
// Coefficients for window 7, poly 2 (same as scipy savgol_filter(7, 2)):
// [-2, 3, 6, 7, 6, 3, -2] / 21 for the CENTRE of a window. At the edges
// scipy uses mode='interp': fit the quadratic to the first/last 7 points
// and evaluate it at the edge position (so constants AND straight lines
// are preserved exactly, like scipy). Implemented as a small least-squares
// quadratic fit per window — no magic edge coefficients.
const SAVGOL_7_2 = [-2, 3, 6, 7, 6, 3, -2];
function quadFitEval(ys, x) {
  // Fit y = a + b*t + c*t^2 to 7 points at t = 0..6, evaluate at t = x.
  // Normal equations solved by Gaussian elimination (3x3).
  let s0 = 7, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0;
  for (let t = 0; t < 7; t++) {
    const y = ys[t];
    s1 += t; s2 += t * t; s3 += t * t * t; s4 += t * t * t * t;
    t0 += y; t1 += t * y; t2 += t * t * y;
  }
  const A = [[s0, s1, s2, t0], [s1, s2, s3, t1], [s2, s3, s4, t2]];
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c] || 1e-12;
    for (let r = c + 1; r < 3; r++) {
      const f = A[r][c] / d;
      for (let k = c; k < 4; k++) A[r][k] -= f * A[c][k];
    }
  }
  const coef = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let s = A[r][3];
    for (let k = r + 1; k < 3; k++) s -= A[r][k] * coef[k];
    coef[r] = s / (A[r][r] || 1e-12);
  }
  return coef[0] + coef[1] * x + coef[2] * x * x;
}
export function savgolSmooth(values, window = 7, poly = 2) {
  if (!Array.isArray(values)) throw new Error('savgolSmooth: cần mảng số');
  if (window !== 7 || poly !== 2) throw new Error('savgolSmooth: chỉ hỗ trợ window 7 poly 2 (theo pipeline Python)');
  const n = values.length;
  if (n < 7) return [...values];
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    if (i >= 3 && i <= n - 4) {
      let s = 0;
      for (let k = -3; k <= 3; k++) s += SAVGOL_7_2[k + 3] * values[i + k];
      out[i] = s / 21;
    } else {
      // Edge: fit the quadratic to the nearest full 7-point window.
      const start = i < 3 ? 0 : n - 7;
      out[i] = quadFitEval(values.slice(start, start + 7), i - start);
    }
  }
  return out;
}

// ---------- BVH skeleton (browser, 7-key) ----------
// The browser clip has 7 keys (hips/spine/armL/armR/legL/legR/head —
// js/mediapipe-map.js). The BVH hierarchy below is that exact shape, so
// buildBVH + parseBVH round-trip without inventing joints the clip does
// not have. roleBoneMap for procClipToBVHFrames is in BATCH_ROLE_BONE_MAP.
export const BATCH_BVH_JOINTS = [
  { name: 'Hips', parent: null, position: [0, 0.95, 0] },
  { name: 'Spine', parent: 'Hips', position: [0, 1.25, 0] },
  { name: 'Head', parent: 'Spine', position: [0, 1.55, 0] },
  { name: 'LeftArm', parent: 'Spine', position: [0.22, 1.45, 0] },
  { name: 'RightArm', parent: 'Spine', position: [-0.22, 1.45, 0] },
  { name: 'LeftLeg', parent: 'Hips', position: [0.1, 0.9, 0] },
  { name: 'RightLeg', parent: 'Hips', position: [-0.1, 0.9, 0] },
];
export const BATCH_ROLE_BONE_MAP = {
  hips: 'Hips', spine: 'Spine', upperArmL: 'LeftArm', upperArmR: 'RightArm',
  thighL: 'LeftLeg', thighR: 'RightLeg', head: 'Head',
};
// Scale the 7-joint rest pose to the performer measured from the
// landmarks (median hip height / torso / limb lengths). Falls back to
// BATCH_BVH_JOINTS when there are too few frames.
export function estimateRestJoints(frames) {
  const fallback = () => BATCH_BVH_JOINTS.map((j) => ({ ...j, position: [...j.position] }));
  if (!Array.isArray(frames) || frames.length < 3) return fallback();
  const med = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const seg = (a, b) => frames.map((f) => {
    if (!f.world || f.world.length < 33) return NaN;
    const pa = v(f.world[a]), pb = v(f.world[b]);
    return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
  }).filter(Number.isFinite);
  const hipH = med(frames.map((f) => {
    if (!f.world || f.world.length < 33) return NaN;
    return (v(f.world[23])[1] + v(f.world[24])[1]) / 2;
  }).filter(Number.isFinite));
  const torso = med(seg(23, 11)) + med(seg(11, 7)); // hip->shoulder + shoulder->ear approx via segments below
  const hipToSh = med(frames.map((f) => {
    if (!f.world || f.world.length < 33) return NaN;
    const hm = mid(v(f.world[23]), v(f.world[24]));
    const sm = mid(v(f.world[11]), v(f.world[12]));
    return Math.hypot(hm[0] - sm[0], hm[1] - sm[1], hm[2] - sm[2]);
  }).filter(Number.isFinite));
  const hipW = med(seg(23, 24));
  const armLen = med(seg(11, 13)) + med(seg(13, 15));
  const legLen = med(seg(23, 25)) + med(seg(25, 27));
  if (![hipH, hipToSh, hipW, armLen, legLen].every(Number.isFinite)) return fallback();
  void torso;
  const hipsY = Math.max(0.5, Math.min(1.2, hipH));
  const spineY = hipsY + hipToSh * 0.6;
  const headY = hipsY + hipToSh + 0.28;
  const shY = hipsY + hipToSh;
  const halfW = Math.max(0.06, hipW / 2);
  return [
    { name: 'Hips', parent: null, position: [0, hipsY, 0] },
    { name: 'Spine', parent: 'Hips', position: [0, spineY, 0] },
    { name: 'Head', parent: 'Spine', position: [0, headY, 0] },
    { name: 'LeftArm', parent: 'Spine', position: [halfW + armLen * 0.35, shY, 0] },
    { name: 'RightArm', parent: 'Spine', position: [-(halfW + armLen * 0.35), shY, 0] },
    { name: 'LeftLeg', parent: 'Hips', position: [halfW * 0.8, hipsY - 0.05, 0] },
    { name: 'RightLeg', parent: 'Hips', position: [-(halfW * 0.8), hipsY - 0.05, 0] },
  ];
}

// ---------- job report (report.json fields, verbatim names) ----------
export function buildJobReport({ name, extraction = {}, clip = null, auditBefore = null, auditAfter = null, fix = null, retarget = null, deform = null, ai = null } = {}) {
  const frames = clip && Array.isArray(clip.landmarkFrames) ? clip.landmarkFrames : [];
  const sampled = extraction.sampled || 0;
  const withPose = extraction.withPose || 0;
  const detected = frames.length;
  return {
    name: name || 'clip',
    frames_total: sampled,
    frames_detected: detected,
    frames_missing: Math.max(0, sampled - withPose),
    mean_presence: frames.length ? Math.round(meanPresence(frames) * 1000000) / 1000000 : 0,
    frames_low_presence: countLowPresenceFrames(frames),
    outlier_frames_dropped: (clip && Array.isArray(clip.outlierDropped) ? clip.outlierDropped.length : 0),
    outlier_frames: (clip && Array.isArray(clip.outlierDropped) ? clip.outlierDropped.map((d) => d.index) : []),
    finger_joints_smoothed: [], // browser 7-key clip has no finger joints (see header)
    finger_smoothing: 'n/a — Savitzky-Golay window 7 poly 2 chỉ áp cho khớp ngón (pipeline Python 31 khớp); clip trình duyệt 7-key không có khớp ngón',
    audit: (auditAfter || auditBefore || { audit: {} }).audit || {},
    audit_flags: (auditAfter || auditBefore || { audit_flags: [] }).audit_flags || [],
    audit_flag_count: (auditAfter || auditBefore || { audit_flag_count: 0 }).audit_flag_count || 0,
    audit_flags_before_fix: auditBefore ? auditBefore.audit_flag_count : null,
    audit_flags_after_fix: auditAfter ? auditAfter.audit_flag_count : null,
    angular_spike_flags: (auditAfter || auditBefore || { angular_spike_flags: [] }).angular_spike_flags || [],
    angular_spike_count: (auditAfter || auditBefore || { angular_spike_count: 0 }).angular_spike_count || 0,
    spike_source: 'audit-angles',
    mean_abs_angular_step_deg_per_frame: (auditAfter || auditBefore || {}).mean_abs_angular_step_deg_per_frame || {},
    mean_abs_angular_step_all_deg: (auditAfter || auditBefore || {}).mean_abs_angular_step_all_deg || 0,
    model: extraction.model || null,
    delegate: extraction.delegate || null,
    fromCache: extraction.fromCache ?? null,
    fps: extraction.fps || null,
    durationSec: extraction.durationSec || null,
    wallMs: extraction.wallMs || null,
    skippedStatic: extraction.skippedStatic || 0,
    seekFailed: extraction.seekFailed || 0,
    noPose: extraction.noPose || 0,
    meanConfidence: clip && Number.isFinite(clip.meanConfidence) ? Math.round(clip.meanConfidence * 1000) / 1000 : null,
    fix: fix ? { fixedFrames: fix.fixedFrames || [], fixedCount: fix.fixedCount || 0, skippedPersistent: fix.skippedPersistent || 0 } : null,
    retarget: retarget || null,
    deform: deform || null,
    ai: ai || null,
  };
}

// ---------- queue (pure state machine) ----------
export const JOB_STATUSES = ['queued', 'running', 'done', 'error', 'cancelled'];
let jobSeq = 0;
export function createBatchQueue() {
  return { jobs: [], startedAt: null, finishedAt: null };
}
export function queueAddFiles(queue, files, { ai = false } = {}) {
  const added = [];
  for (const f of files || []) {
    const job = {
      id: `job-${++jobSeq}-${Date.now().toString(36)}`,
      name: f.name || 'video',
      size: f.size || 0,
      sizeMB: f.size ? Math.round((f.size / 1048576) * 10) / 10 : 0,
      status: 'queued',
      progress: 0, // 0..1 within this job
      sampled: 0, total: 0, withPose: 0,
      etaSec: null, ratePerSec: 0, stage: '',
      model: null, delegate: null,
      error: null, errorCode: null,
      ai: !!ai,
      report: null, clip: null, bvhText: null,
      startedAt: null, finishedAt: null, wallMs: null,
      file: f,
    };
    queue.jobs.push(job);
    added.push(job);
  }
  return added;
}
export function queueSetTotal(job, total) {
  if (Number.isFinite(total) && total > 0) job.total = total;
  return job;
}
// Overall progress: done frames / total frames across jobs whose total is
// known; jobs with unknown total count 0 until measured (never invented).
// Returns {doneFrames, totalFrames, pct (0..100), doneJobs, totalJobs}.
export function queueOverall(queue) {
  let done = 0, total = 0, doneJobs = 0;
  for (const j of queue.jobs) {
    if (j.status === 'done' || j.status === 'error' || j.status === 'cancelled') doneJobs++;
    if (j.total > 0) {
      total += j.total;
      done += Math.min(j.sampled, j.total) * (j.status === 'done' ? 1 : 1);
      // sampled already counts finished frames; for a done job sampled==total.
      if (j.status === 'done') done += 0;
    } else if (j.status === 'done') {
      // Total was never measured (should not happen) — count the job as 1 unit.
      total += 1; done += 1;
    }
  }
  // NOTE: done above double-counts nothing: sampled is capped by total.
  const pct = total > 0 ? Math.max(0, Math.min(100, (done / total) * 100)) : 0;
  return { doneFrames: done, totalFrames: total, pct, doneJobs, totalJobs: queue.jobs.length };
}
export function queueCancelJob(queue, id) {
  const job = queue.jobs.find((j) => j.id === id);
  if (!job || job.status === 'done' || job.status === 'error' || job.status === 'cancelled') return false;
  job.cancelRequested = true;
  if (job.status === 'queued') {
    job.status = 'cancelled';
    job.error = 'Đã hủy trước khi chạy';
    job.errorCode = 'CANCELLED';
  }
  return true;
}
export function queueCancelAll(queue) {
  let n = 0;
  for (const j of queue.jobs) if (queueCancelJob(queue, j.id)) n++;
  return n;
}
// Summary table rows (one per job) — the same numbers the page renders.
export function queueSummary(queue) {
  return queue.jobs.map((j) => {
    const r = j.report;
    return {
      name: j.name,
      status: j.status,
      frames: r ? `${r.frames_detected}/${r.frames_total}` : (j.total ? `${j.sampled}/${j.total}` : '—'),
      missing: r ? r.frames_missing : null,
      meanPresence: r ? r.mean_presence : null,
      auditFlags: r ? r.audit_flag_count : null,
      auditFlagsBefore: r ? r.audit_flags_before_fix : null,
      spikes: r ? r.angular_spike_count : null,
      retarget: r && r.retarget ? `${r.retarget.mappedRoles}/${r.retarget.totalRoles} (${r.retarget.status})` : null,
      deform: r && r.deform ? r.deform.status : null,
      wallMs: j.wallMs,
      error: j.errorCode || j.error || null,
    };
  });
}

// ---------- Auto Gen AI Batch: the 7 pipeline steps ----------
export const AI_BATCH_STEPS = [
  { id: 'extract', label: '1. Trích pose (MediaPipe)' },
  { id: 'clip', label: '2. Dựng clip + làm mượt One Euro' },
  { id: 'audit', label: '3. Kiểm khớp (khuỷu/gối/cổ tay/cổ chân)' },
  { id: 'fix', label: '4. Tự sửa frame lỗi (nội suy frame cô lập)' },
  { id: 'retarget', label: '5. Retarget lên nhân vật đích' },
  { id: 'deform', label: '6. Kiểm biến dạng + tự sửa (engine Rigbiendang/Auto AI)' },
  { id: 'export', label: '7. Xuất BVH/GLB' },
];
// The 7 clip roles the retarget maps (js/mediapipe-map.js ROLE_KEYS).
export const AI_RETARGET_ROLES = ['hips', 'spine', 'upperArmL', 'upperArmR', 'thighL', 'thighR', 'head'];
// Aggregate one AI job's step outcomes into the per-job AI verdict.
// deformStatus: 'PASS' | 'FAIL' | 'SKIPPED' | 'NOT_MEASURED'.
export function summarizeAiJob({ flagsBefore = null, flagsAfter = null, fixedCount = 0, retarget = null, deform = null } = {}) {
  const retargetOk = !!retarget && retarget.status === 'ok';
  const deformStatus = deform ? (deform.status || 'NOT_MEASURED') : 'NOT_MEASURED';
  const flagsReduced = (flagsBefore != null && flagsAfter != null) ? flagsAfter <= flagsBefore : null;
  return {
    flagsBefore, flagsAfter, fixedCount, flagsReduced,
    retarget: retarget ? { mappedRoles: retarget.mappedRoles, totalRoles: retarget.totalRoles, status: retarget.status } : null,
    deformStatus,
    pass: retargetOk && deformStatus !== 'FAIL' && (flagsReduced !== false),
    honesty: HONESTY_NOTE,
  };
}

// ---------- filenames ----------
export function safeBaseName(name) {
  const base = String(name || 'clip').replace(/\.[^.]+$/, '').replace(/[^\w\-À-ỹ]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return base || 'clip';
}
export function bvhFileName(name) { return `${safeBaseName(name)}.bvh`; }
export function glbFileName(name) { return `${safeBaseName(name)}.glb`; }
export function reportFileName(name) { return `${safeBaseName(name)}.report.json`; }
