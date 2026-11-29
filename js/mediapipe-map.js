// mediapipe-map.js — MediaPipe Pose (33 landmarks) -> the clone's 7-key clip
// shape (phase M3). Pure module (no THREE, no DOM): works in Node + browser.
// The browser capture code (js/mediapipe-capture.js) feeds it the Pose
// Landmarker WORLD landmarks (meters, hips-centred); the pure functions here
// only need the 33 landmark positions + a visibility per landmark.
//
// How a clip is built: each of the 7 clip keys gets ONE rotation per frame,
// derived from a landmark direction (or, for hips/head, from two axes):
//   hips   — pelvis basis: hip line (left_hip -> right_hip) + torso dir
//   spine  — torso dir (hips midpoint -> shoulders midpoint)
//   armL/R — shoulder -> elbow dir
//   legL/R — hip -> knee dir
//   head   — head basis: ear line (left_ear -> right_ear) + face dir
//            (nose - ears midpoint)
// The rotation is measured against the T-pose rest direction of that limb,
// then converted to Euler XYZ degrees — the same 7-key shape the retarget
// pipeline already plays. Limits (honest, also in UI + docs):
//   - a single direction cannot capture TWIST about the limb's own axis
//     (e.g. rotating the forearm without moving the elbow); arms/legs are
//     direction-only, hips/head use a two-axis basis so they capture more.
//   - the person must face the camera: landmark space IS the clip space, so
//     a person filmed from the side produces a clip that reads as if the
//     character turned.
//   - no fingers (MediaPipe Pose has no finger joints) and no elbows/knees
//     as separate keys (same 7-key model as imported mocap).
// Smoothing: a 3-frame moving average is applied to the rotation sequences
// before the tracks are built (landmark output jitters frame to frame).
// Low-confidence frames (mean visibility < 0.5) are kept but counted and
// listed on the clip record — they are NOT silently dropped, so the time
// base stays intact.

import { quatFromUnitVectors, quatToEulerXYZ, quatNormalize } from './clip-tracks.js';

// Single source of truth for the MediaPipe version + model the browser
// capture code loads (verified 2026-11-29: npm latest = 1.2.3, model URL 200).
export const TASKS_VISION_VERSION = '1.2.3';
export const TASKS_VISION_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}`;
export const POSE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
export const LOW_CONFIDENCE_THRESHOLD = 0.5;

export const LANDMARK_NAMES = [
  'nose', 'left_eye_inner', 'left_eye', 'left_eye_outer',
  'right_eye_inner', 'right_eye', 'right_eye_outer',
  'left_ear', 'right_ear', 'mouth_left', 'mouth_right',
  'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_pinky', 'right_pinky',
  'left_index', 'right_index', 'left_thumb', 'right_thumb',
  'left_hip', 'right_hip', 'left_knee', 'right_knee',
  'left_ankle', 'right_ankle', 'left_heel', 'right_heel',
  'left_foot_index', 'right_foot_index',
];
export const LANDMARK_INDEX = Object.fromEntries(LANDMARK_NAMES.map((n, i) => [n, i]));

// The 23-role ids the 7 clip keys map to (same as js/mocap-import.js).
export const ROLE_KEYS = ['hips', 'spine', 'upperArmL', 'upperArmR', 'thighL', 'thighR', 'head'];
export const KEY_TO_ROLE = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };

// ---------- small vector math ----------
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm(a) {
  const l = len(a);
  return l < 1e-9 ? [0, 0, 0] : scale(a, 1 / l);
}
function mid(a, b) { return scale(add(a, b), 0.5); }
function pos(lm) { return [lm.x, lm.y, lm.z]; }

// Rotation from a rest direction to an observed direction, as Euler XYZ deg.
function directionToEuler(restDir, obsDir) {
  return quatToEulerXYZ(quatFromUnitVectors(norm(restDir), norm(obsDir)));
}

// Quaternion from two orthonormal bases: rest (right, up) and observed
// (right, up). forward = right x up for both. R = Obs * Rest^T.
function basisToQuat(restRight, restUp, obsRight, obsUp) {
  const rR = norm(restRight), uR = norm(restUp), fR = norm(cross(rR, uR));
  const rO = norm(obsRight), uO = norm(obsUp), fO = norm(cross(rO, uO));
  // Columns of Obs, rows of Rest^T: R[i][j] = Obs[i][0]*Rest[j][0] + ...
  const R = [
    [rO[0] * rR[0] + uO[0] * uR[0] + fO[0] * fR[0], rO[0] * rR[1] + uO[0] * uR[1] + fO[0] * fR[1], rO[0] * rR[2] + uO[0] * uR[2] + fO[0] * fR[2]],
    [rO[1] * rR[0] + uO[1] * uR[0] + fO[1] * fR[0], rO[1] * rR[1] + uO[1] * uR[1] + fO[1] * fR[1], rO[1] * rR[2] + uO[1] * uR[2] + fO[1] * fR[2]],
    [rO[2] * rR[0] + uO[2] * uR[0] + fO[2] * fR[0], rO[2] * rR[1] + uO[2] * uR[1] + fO[2] * fR[1], rO[2] * rR[2] + uO[2] * uR[2] + fO[2] * fR[2]],
  ];
  // Rotation matrix -> quaternion (standard trace algorithm).
  const tr = R[0][0] + R[1][1] + R[2][2];
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(R[2][1] - R[1][2]) / s, (R[0][2] - R[2][0]) / s, (R[1][0] - R[0][1]) / s, 0.25 * s];
  } else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) {
    const s = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2;
    q = [0.25 * s, (R[0][1] + R[1][0]) / s, (R[0][2] + R[2][0]) / s, (R[1][2] - R[2][1]) / s];
  } else if (R[1][1] > R[2][2]) {
    const s = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2;
    q = [(R[0][1] + R[1][0]) / s, 0.25 * s, (R[1][2] + R[2][1]) / s, (R[2][0] - R[0][2]) / s];
  } else {
    const s = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2;
    q = [(R[0][2] + R[2][0]) / s, (R[1][2] + R[2][1]) / s, 0.25 * s, (R[0][1] - R[1][0]) / s];
  }
  return quatNormalize(q);
}

// MediaPipe space -> character space (for WORLD landmarks).
// MediaPipe world landmarks are meters, hips-centred, but keep the IMAGE
// orientation: +X to the right of the image (= the person's left when they
// face the camera), +Y DOWN, and +Z INTO the screen (the nose, which sticks
// out toward the camera, has z < 0 — verified on the real staff video
// landmarks, 2026-11-29: nose y -0.59, ankle y +0.70, nose z -0.33).
// The clone's character space is +X = left, +Y UP, +Z = facing (toward the
// camera). So the conversion is (x, y, z) -> (x, -y, -z). Image (normalized)
// landmarks are NOT flipped — they are compared in image space by the M6
// similarity check, which handles the y-down convention there.
export function mediapipeToCharacterSpace(landmarks) {
  return landmarks.map((lm) => ({ ...lm, y: -lm.y, z: -lm.z }));
}
export function frameConfidence(landmarks) {
  if (!landmarks.length) return 0;
  let sum = 0;
  for (const lm of landmarks) sum += (lm.visibility == null ? 1 : lm.visibility);
  return sum / landmarks.length;
}

// 33 landmarks -> the 7 clip-key rotations (Euler XYZ degrees, relative to
// the T-pose rest) + the hips midpoint position + mean confidence.
// Throws on fewer than 33 landmarks (MediaPipe always returns 33 when a
// pose is detected; a short array means bad input, not a bad pose).
export function landmarksToRoleRotations(landmarks) {
  if (!landmarks || landmarks.length < 33) {
    throw new Error(`expected 33 landmarks, got ${landmarks ? landmarks.length : 0}`);
  }
  const L = (name) => pos(landmarks[LANDMARK_INDEX[name]]);
  const hipsMid = mid(L('left_hip'), L('right_hip'));
  const shouldersMid = mid(L('left_shoulder'), L('right_shoulder'));
  const earsMid = mid(L('left_ear'), L('right_ear'));
  const torsoDir = sub(shouldersMid, hipsMid);
  const hipLine = sub(L('right_hip'), L('left_hip'));
  const earLine = sub(L('right_ear'), L('left_ear'));
  const faceDir = sub(L('nose'), earsMid);

  const hipsQ = basisToQuat([-1, 0, 0], [0, 1, 0], hipLine, torsoDir);
  const headQ = basisToQuat([-1, 0, 0], [0, 0, 1], earLine, faceDir);
  return {
    rotations: {
      hips: quatToEulerXYZ(hipsQ),
      spine: directionToEuler([0, 1, 0], torsoDir),
      armL: directionToEuler([1, 0, 0], sub(L('left_elbow'), L('left_shoulder'))),
      armR: directionToEuler([-1, 0, 0], sub(L('right_elbow'), L('right_shoulder'))),
      legL: directionToEuler([0, -1, 0], sub(L('left_knee'), L('left_hip'))),
      legR: directionToEuler([0, -1, 0], sub(L('right_knee'), L('right_hip'))),
      head: quatToEulerXYZ(headQ),
    },
    hipsMid,
    confidence: frameConfidence(landmarks),
  };
}

// Centered 3-frame moving average (edges clamp to the nearest value).
// Used on the rotation sequences before tracks are built.
export function smoothValues(values) {
  const n = values.length;
  if (n < 3) return [...values];
  return values.map((v, i) => {
    const a = values[Math.max(0, i - 1)];
    const b = v;
    const c = values[Math.min(n - 1, i + 1)];
    return (a + b + c) / 3;
  });
}

// Build a clip record (7-key shape, like importMocap's output) from a
// sequence of landmark frames.
// frames: [{ time, world: [{x,y,z,visibility} x33], image: [{x,y,z,visibility} x33] }]
//   (image is optional — kept for the M6 video-similarity check; world is
//   required and is what the clip is built from).
// Options: { id, name, fps, source } — source 'camera' | 'video'.
// Returns the clip record; the raw frames are kept on record.landmarkFrames
// (compact arrays [x,y,z,visibility]) for the M6 check.
// smooth (default true): the 3-frame moving average on the rotation
// sequences + the hips bob (the "Smooth Motion" switch, learned from
// Viggle's Mix Settings — Viggle has it ON by default too). With smooth
// off the clip keeps the raw per-frame rotations (more responsive, more
// jitter). The M6 check measures the clip as played, so a smoothed clip
// scores slightly worse at the endpoints (the average lags) — that is
// honest, the smoothing is part of the pipeline.
export function landmarksToClip(frames, { id, name, fps = 15, source = 'camera', smooth = true } = {}) {
  if (!frames || frames.length < 2) {
    throw new Error(`need at least 2 landmark frames, got ${frames ? frames.length : 0}`);
  }
  const t0 = frames[0].time;
  const times = frames.map((f) => f.time - t0);
  const duration = times[times.length - 1];
  const perFrame = frames.map((f) => landmarksToRoleRotations(f.world));
  const confidences = perFrame.map((p) => p.confidence);
  const meanConfidence = confidences.reduce((a, b) => a + b, 0) / confidences.length;
  const lowFrames = times.filter((_, i) => confidences[i] < LOW_CONFIDENCE_THRESHOLD);

  // Rotation sequences per key/axis, smoothed (unless smooth is off),
  // then one track each.
  const keys = ['hips', 'spine', 'armL', 'armR', 'legL', 'legR', 'head'];
  const axes = ['x', 'y', 'z'];
  const tracks = [];
  for (const key of keys) {
    for (let ai = 0; ai < 3; ai++) {
      const seq = perFrame.map((p) => p.rotations[key][ai]);
      tracks.push({ bone: key, axis: axes[ai], unit: 'deg', times: [...times], values: smooth ? smoothValues(seq) : [...seq] });
    }
  }
  // Hips vertical bob (world Y, relative to the first frame) — the same
  // 'm' track imported mocap uses. X/Z displacement is recorded only.
  const hipsY0 = perFrame[0].hipsMid[1];
  const bob = perFrame.map((p) => p.hipsMid[1] - hipsY0);
  tracks.push({ bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: smooth ? smoothValues(bob) : [...bob] });
  const disp = { x: 0, y: 0, z: 0 };
  for (const p of perFrame) {
    disp.x = Math.max(disp.x, Math.abs(p.hipsMid[0] - perFrame[0].hipsMid[0]));
    disp.y = Math.max(disp.y, Math.abs(p.hipsMid[1] - hipsY0));
    disp.z = Math.max(disp.z, Math.abs(p.hipsMid[2] - perFrame[0].hipsMid[2]));
  }
  const rootMotion = disp.x > 0.01 || disp.y > 0.01 || disp.z > 0.01;

  const warnings = [];
  if (lowFrames.length) {
    warnings.push({ code: 'low-confidence-frames', detail: `${lowFrames.length}/${frames.length} frame` });
  }
  const clip = {
    id: id || `mocap-${source}-${Date.now()}`,
    name: name || `${source === 'video' ? 'Video' : 'Camera'} ${new Date().toLocaleTimeString()}`,
    sourceFile: source,
    duration,
    fps,
    frames: frames.length,
    tracks,
    mappedRoles: [...ROLE_KEYS],
    unmappedRoles: [],
    sourceJointCount: 33,
    rootMotion,
    rootMotionDisp: disp,
    mappable: true,
    targetBones: {},
    warnings,
    meanConfidence,
    lowConfidenceFrames: lowFrames,
    smooth, // M6/Viggle "Smooth Motion" switch — false keeps the raw rotations
    // Raw landmark data for the M6 video-similarity check (kept, not played).
    landmarkFrames: frames.map((f) => ({
      time: f.time - t0,
      world: f.world.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]),
      image: f.image ? f.image.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]) : null,
    })),
  };
  return clip;
}
