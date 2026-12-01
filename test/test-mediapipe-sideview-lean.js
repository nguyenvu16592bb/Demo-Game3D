// test-mediapipe-sideview-lean.js — side-view lean fix (c) in js/mediapipe-map.js.
// VIDEOMOCAP-ALLPAGES 2026-12-01: landmarksToRoleRotations suy hông/đầu từ
// đường hông/đường tai + faceDir. Khi quay ngang, tai/chân phía xa bị che,
// depth MediaPipe đoán sai nên 2 trục không còn vuông góc (a707 thật:
// hipLine^torsoDir 81,9°) — basis không trực giao hoá rò độ lệch vào xoay:
// hông x +21°/z −21° hằng số, đầu nghiêng 25°. Sửa aim+pole (kiểu Python
// solve_clip.py): trục chính giữ tuyệt đối, trục phụ chỉ đặt twist.
// Run: node test/test-mediapipe-sideview-lean.js
// (writes test-mediapipe-sideview-lean.json). No DOM/network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { landmarksToRoleRotations, LANDMARK_NAMES } from '../js/mediapipe-map.js';
import { eulerToQuatXYZ } from '../js/clip-tracks.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-mediapipe-sideview-lean.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;
// Apply a quaternion [x,y,z,w] to a vector (same math as THREE).
function applyQuat(q, v) {
  const [x, y, z, w] = q;
  const cx = y * v[2] - z * v[1], cy = z * v[0] - x * v[2], cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + y * cz - z * cy),
    v[1] + 2 * (w * cy + z * cx - x * cz),
    v[2] + 2 * (w * cz + x * cy - y * cx),
  ];
}
const tiltFromUp = (v) => Math.acos(Math.min(1, Math.abs(v[1]) / Math.hypot(v[0], v[1], v[2]))) * 180 / Math.PI;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

// Landmarks in CHARACTER space (+X left, +Y up, +Z facing) — the space
// landmarksToRoleRotations reads (capture converts with
// mediapipeToCharacterSpace first).
function makeLandmarks(overrides = {}) {
  const base = {
    nose: [0, 1.62, 0.1], left_eye_inner: [0.03, 1.64, 0.09], left_eye: [0.05, 1.64, 0.09],
    left_eye_outer: [0.07, 1.64, 0.08], right_eye_inner: [-0.03, 1.64, 0.09],
    right_eye: [-0.05, 1.64, 0.09], right_eye_outer: [-0.07, 1.64, 0.08],
    left_ear: [0.08, 1.62, 0], right_ear: [-0.08, 1.62, 0],
    mouth_left: [0.03, 1.57, 0.09], mouth_right: [-0.03, 1.57, 0.09],
    left_shoulder: [0.2, 1.5, 0], right_shoulder: [-0.2, 1.5, 0],
    left_elbow: [0.5, 1.5, 0], right_elbow: [-0.5, 1.5, 0],
    left_wrist: [0.8, 1.5, 0], right_wrist: [-0.8, 1.5, 0],
    left_pinky: [0.83, 1.45, 0], right_pinky: [-0.83, 1.45, 0],
    left_index: [0.2, 0.9, 0.02], right_index: [-0.2, 0.9, 0.02],
    left_thumb: [0.18, 0.92, 0.02], right_thumb: [-0.18, 0.92, 0.02],
    left_hip: [0.1, 0.95, 0], right_hip: [-0.1, 0.95, 0],
    left_knee: [0.1, 0.5, 0], right_knee: [-0.1, 0.5, 0],
    left_ankle: [0.1, 0.1, 0], right_ankle: [-0.1, 0.1, 0],
    left_heel: [0.1, 0.08, -0.04], right_heel: [-0.1, 0.08, -0.04],
    left_foot_index: [0.1, 0.05, 0.08], right_foot_index: [-0.1, 0.05, 0.08],
  };
  Object.assign(base, overrides);
  return LANDMARK_NAMES.map((n) => {
    const p = base[n];
    return { x: p[0], y: p[1], z: p[2], visibility: 1 };
  });
}

// ---------- 1) T-pose: fix không làm hỏng tư thế nghỉ ----------
{
  const r = landmarksToRoleRotations(makeLandmarks());
  check('T-pose: all 7 rotations ~0 after the fix',
    Object.values(r.rotations).every((e) => e.every((v) => Math.abs(v) < 1)),
    JSON.stringify(r.rotations));
}

// ---------- 2) Side view, facing +X, torso leaning 10 deg forward ----------
// Geometry copied from the real a707 walk (measured 2026-12-01):
// hipLine^torsoDir = 82 deg (not 90 — occluded far hip + depth error),
// earLine tilted 9.5 deg, faceDir tilted down 23 deg (nose below ears +
// side-view depth error), neck axis tilted 20 deg forward (head carried
// forward of the shoulders — real posture, also in the Python BVH).
{
  const hipsMid = [0, 0.95, 0];
  const lean = 10 * Math.PI / 180;
  const torsoDir = [Math.sin(lean), Math.cos(lean), 0];
  const shouldersMid = [hipsMid[0] + 0.55 * torsoDir[0], hipsMid[1] + 0.55 * torsoDir[1], 0];
  // Hip line: 82 deg from torsoDir (dot = cos 82 deg = 0.139).
  const skew = Math.cos(82 * Math.PI / 180);
  const hipLine = [skew * torsoDir[0], skew * torsoDir[1], -Math.sqrt(1 - skew * skew)];
  const leftHip = [hipsMid[0] - 0.1 * hipLine[0], hipsMid[1] - 0.1 * hipLine[1], hipsMid[2] - 0.1 * hipLine[2]];
  const rightHip = [hipsMid[0] + 0.1 * hipLine[0], hipsMid[1] + 0.1 * hipLine[1], hipsMid[2] + 0.1 * hipLine[2]];
  const neckTilt = 20 * Math.PI / 180;
  const neckDir = [Math.sin(neckTilt), Math.cos(neckTilt), 0];
  const earsMid = [shouldersMid[0] + 0.13 * neckDir[0], shouldersMid[1] + 0.13 * neckDir[1], 0];
  // Ear line tilted 9.5 deg from horizontal (side-view depth error).
  const earTilt = 9.5 * Math.PI / 180;
  const earLine = [0, -Math.sin(earTilt), -Math.cos(earTilt)];
  const leftEar = [earsMid[0] - 0.045 * earLine[0], earsMid[1] - 0.045 * earLine[1], earsMid[2] - 0.045 * earLine[2]];
  const rightEar = [earsMid[0] + 0.045 * earLine[0], earsMid[1] + 0.045 * earLine[1], earsMid[2] + 0.045 * earLine[2]];
  // FaceDir tilted down 23 deg (a707 measured 23.5 deg).
  const faceDown = 23 * Math.PI / 180;
  const faceDir = [Math.cos(faceDown), -Math.sin(faceDown), 0];
  const nose = [earsMid[0] + 0.1 * faceDir[0], earsMid[1] + 0.1 * faceDir[1], 0];
  const lm = makeLandmarks({
    left_hip: leftHip, right_hip: rightHip,
    left_knee: [leftHip[0], leftHip[1] - 0.45, leftHip[2]], right_knee: [rightHip[0], rightHip[1] - 0.45, rightHip[2]],
    left_ankle: [leftHip[0], leftHip[1] - 0.85, leftHip[2]], right_ankle: [rightHip[0], rightHip[1] - 0.85, rightHip[2]],
    left_shoulder: [shouldersMid[0], shouldersMid[1], 0.2], right_shoulder: [shouldersMid[0], shouldersMid[1], -0.2],
    left_elbow: [shouldersMid[0], shouldersMid[1] - 0.3, 0.2], right_elbow: [shouldersMid[0], shouldersMid[1] - 0.3, -0.2],
    left_wrist: [shouldersMid[0], shouldersMid[1] - 0.55, 0.2], right_wrist: [shouldersMid[0], shouldersMid[1] - 0.55, -0.2],
    left_ear: leftEar, right_ear: rightEar, nose,
  });
  const r = landmarksToRoleRotations(lm);
  const hips = r.rotations.hips, head = r.rotations.head;
  // NOTE: Euler x/z are meaningless this close to yaw 90 deg (gimbal lock
  // — the real a707 clip reads [21.1, 70.4, -14.5] -> [9.9, 70.4, -0.8]
  // because its yaw is ~70 deg; see lean-after.json). Assert the
  // QUATERNION geometry instead: the pelvis right axis must be exactly
  // perpendicular to torsoDir (aim+pole), and the pelvis up must BE
  // torsoDir. The old skewed basis gave |dot(right, torsoDir)| = 0.139
  // (hipLine^torsoDir 82 deg); the fix gives ~0.
  const hipsQ = eulerToQuatXYZ(hips);
  const pelvisRight = applyQuat(hipsQ, [-1, 0, 0]);
  const pelvisUp = applyQuat(hipsQ, [0, 1, 0]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  check('side-view: pelvis right axis is perpendicular to torsoDir (skew removed)',
    Math.abs(dot(pelvisRight, torsoDir)) < 0.02, `dot=${dot(pelvisRight, torsoDir).toFixed(3)} (old: 0.139)`);
  check('side-view: pelvis up IS torsoDir (aim kept exact)',
    dot(pelvisUp, torsoDir) > 0.999, `dot=${dot(pelvisUp, torsoDir).toFixed(4)}`);
  check('side-view: pelvis up tilt ~= torso lean 10 deg (not the old ~21 deg)',
    near(tiltFromUp(pelvisUp), 10, 2), `pelvis-up tilt=${tiltFromUp(pelvisUp).toFixed(1)}`);
  check('side-view: hips yaw preserved (facing +X, |y| large)',
    Math.abs(hips[1]) > 60, `hips.y=${hips[1].toFixed(1)}`);
  // Head-up tilt must follow the NECK axis (20 deg, real posture), not the
  // tilted ear/face lines (old code: 25 deg on a707, Python ref: 21.1 deg).
  const headUpTilt = tiltFromUp(applyQuat(eulerToQuatXYZ(head), [0, 1, 0]));
  const neckTiltDeg = tiltFromUp(neckDir);
  check('side-view: head-up tilt follows the neck axis (20 deg), not the tilted face/ear lines',
    near(headUpTilt, neckTiltDeg, 3), `head-up=${headUpTilt.toFixed(1)} neck=${neckTiltDeg.toFixed(1)}`);
  check('side-view: thigh direction-only rotations unaffected (legs straight down)',
    near(r.rotations.legL[0], 0, 3) && near(r.rotations.legR[0], 0, 3),
    `legL.x=${r.rotations.legL[0].toFixed(1)} legR.x=${r.rotations.legR[0].toFixed(1)}`);
}

// ---------- 3) Frontal: anatomical nose-below-ears bias must not pitch the head ----------
// Nose 11 deg below the ear line is ANATOMY (ba13 measured 10.7 deg), not a
// nod — the old code read it as head pitch ~11 deg. The fix levels the
// facing against the neck axis, so a level frontal head reads ~0.
{
  const r = landmarksToRoleRotations(makeLandmarks({
    nose: [0, 1.60, 0.10], // ears at y 1.62 -> faceDir tilted down atan(0.02/0.10) = 11.3 deg
  }));
  check('frontal: head ~0 when the face is level (anatomical nose bias removed)',
    r.rotations.head.every((v) => Math.abs(v) < 3),
    `head=${r.rotations.head.map((v) => v.toFixed(1)).join(', ')}`);
  check('frontal: hips ~0 (fix does not move the frontal pelvis)',
    r.rotations.hips.every((v) => Math.abs(v) < 1),
    `hips=${r.rotations.hips.map((v) => v.toFixed(1)).join(', ')}`);
}

// ---------- 4) Real head roll is still read (ear line, frontal) ----------
// Same fixture as test-mocap-expanded M3: right ear 0.08 m higher than the
// left over a 0.16 m span -> the head really rolls ~27 deg; the fix keeps
// that (the ear line still sets roll around the facing axis).
{
  const r = landmarksToRoleRotations(makeLandmarks({
    left_ear: [0.08, 1.58, 0], right_ear: [-0.08, 1.66, 0],
  }));
  check('frontal head roll: head z is non-zero when the ear line really tilts',
    Math.abs(r.rotations.head[2]) > 10, `head.z=${r.rotations.head[2].toFixed(1)}`);
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, total: pass + fail }, null, 2));
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
