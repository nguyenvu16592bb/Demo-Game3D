// ik-hand.js — Hand target + Look-at cho đầu (vòng mở rộng IK).
// PURE module: không THREE, không DOM — chỉ toán mảng, import được bằng Node.
// Tay dùng IK 2 đốt 3D của ba-real.js (solveTwoBoneIK3D) rồi KIỂM CHỨNG
// lại bằng FK (xoay đúng trục đã giải) để đo sai số còn lại (mm) —
// không tin số góc mà không đo đầu mút. Đầu (look-at) là toán góc thuần:
// yaw/pitch cần thiết để nhìn target, kẹp trong giới hạn đo được.
//
// Quy ước: vị trí là [x, y, z] (m), y up, hướng nhìn nghỉ của đầu là
// +Z (mặt hướng +Z như rig boss1: mũi chân / mặt đều về +Z). Góc độ.
// yaw > 0 = quay sang phải (về +X), pitch > 0 = ngẩng lên.

import { solveTwoBoneIK3D } from './ba-real.js';

const DEG = Math.PI / 180;

// ---------- vec3 helpers (nội bộ module, không trùng ba-real) ----------
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm(a) { const l = len(a); return l > 1e-9 ? scale(a, 1 / l) : [0, 0, 0]; }
// Xoay v quanh trục đơn vị axis một góc rad (công thức Rodrigues).
function rotateAbout(v, axis, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  const d = dot(axis, v), cr = cross(axis, v);
  return [
    v[0] * c + cr[0] * s + axis[0] * d * (1 - c),
    v[1] * c + cr[1] * s + axis[1] * d * (1 - c),
    v[2] * c + cr[2] * s + axis[2] * d * (1 - c),
  ];
}
const round1 = (v) => Math.round(v * 10) / 10;

// ---------- hand target ----------
// shoulder/elbow/hand: vị trí nghỉ [x,y,z] (m). target: điểm tay phải
// chạm [x,y,z] (m). Trả về góc vai/khuỷu (độ, quanh đúng trục đã giải)
// + sai số đầu mút đo lại bằng FK (mm) + vị trí khuỷu đã giải.
// Giới hạn thật: chỉ giải tới khuỷu — chuỗi 2 đốt vai->khuỷu->tay;
// clip/rig thiếu track cẳng tay thì tay chỉ tới được khuỷu, không tới cổ tay.
export function solveHandReach(shoulderPos, elbowPos, handPos, target) {
  const sol = solveTwoBoneIK3D(shoulderPos, elbowPos, handPos, target);
  const l1 = sol.l1, l2 = sol.l2;
  // FK kiểm chứng: xoay cánh tay trên quanh axis, rồi cẳng tay quanh elbowAxis.
  const u1 = norm(sub(elbowPos, shoulderPos));
  const u2 = norm(sub(handPos, elbowPos));
  const u1p = rotateAbout(u1, sol.axis, sol.shoulderDeg * DEG);
  const elbowSolved = add(shoulderPos, scale(u1p, l1));
  const u2star = rotateAbout(u2, sol.axis, sol.shoulderDeg * DEG);
  const u2p = rotateAbout(u2star, sol.elbowAxis, sol.elbowDeg * DEG);
  const handSolved = add(elbowSolved, scale(u2p, l2));
  const residualMm = Math.round(len(sub(handSolved, sol.clampedTarget)) * 1000 * 100) / 100;
  const targetDistMm = Math.round(len(sub(target, shoulderPos)) * 1000);
  const reachMm = Math.round((l1 + l2) * 1000);
  return {
    ok: true,
    reachable: sol.reachable,
    shoulderDeg: round1(sol.shoulderDeg),
    elbowDeg: round1(sol.elbowDeg),
    axis: sol.axis.map((v) => Math.round(v * 1000) / 1000),
    elbowAxis: sol.elbowAxis.map((v) => Math.round(v * 1000) / 1000),
    elbowPos: sol.elbowPos.map((v) => Math.round(v * 1000) / 1000),
    clampedTarget: sol.clampedTarget.map((v) => Math.round(v * 1000) / 1000),
    handSolved: handSolved.map((v) => Math.round(v * 1000) / 1000),
    residualMm,
    targetDistMm,
    reachMm,
    shortfallMm: sol.reachable ? 0 : Math.round((len(sub(target, shoulderPos)) - (l1 + l2)) * 1000),
  };
}

// Tay có với tới target không (chỉ kiểm tra tầm với, không giải góc).
export function handTargetReachable(shoulderPos, elbowPos, handPos, target) {
  const l1 = len(sub(elbowPos, shoulderPos));
  const l2 = len(sub(handPos, elbowPos));
  const d = len(sub(target, shoulderPos));
  return {
    reachable: d <= l1 + l2 + 1e-9 && d >= Math.abs(l1 - l2) - 1e-9,
    targetDistMm: Math.round(d * 1000),
    reachMm: Math.round((l1 + l2) * 1000),
  };
}

// ---------- look-at cho đầu ----------
// headPos: vị trí đầu [x,y,z]. target: điểm cần nhìn. forward: hướng
// nhìn lúc nghỉ (mặc định +Z). limits: {yawDeg, pitchDeg} giới hạn quay
// của cổ (độ, mặc định yaw 60, pitch 40 — đo được, không đoán mò khớp).
// Trả về yaw/pitch ĐÃ KẸP + góc tới target TRƯỚC khi kẹp + góc còn lệch
// SAU khi kẹp (residualDeg): target ngoài giới hạn thì đầu quay hết cỡ
// và còn lệch đúng residualDeg — báo rõ, không giả vờ nhìn trúng.
export function lookAt(headPos, target, forward = [0, 0, 1], limits = { yawDeg: 60, pitchDeg: 40 }) {
  const dir = sub(target, headPos);
  const dist = len(dir);
  if (dist < 1e-9) return { ok: false, reason: 'Target trùng vị trí đầu.' };
  const d = norm(dir);
  const f = norm(forward);
  // Góc toàn phần giữa hướng nghỉ và hướng tới target.
  const angleToTargetDeg = Math.acos(Math.max(-1, Math.min(1, dot(f, d)))) / DEG;
  // Yaw: góc quanh Y (trong mặt XZ), pitch: góc nâng so với mặt ngang.
  const yawNeed = Math.atan2(d[0], d[2]) - Math.atan2(f[0], f[2]);
  let yawDeg = yawNeed / DEG;
  while (yawDeg > 180) yawDeg -= 360;
  while (yawDeg < -180) yawDeg += 360;
  const horiz = Math.hypot(d[0], d[2]);
  const pitchDeg = Math.atan2(d[1], horiz) / DEG;
  const yawMax = Math.abs(limits.yawDeg ?? 60);
  const pitchMax = Math.abs(limits.pitchDeg ?? 40);
  const yawClamped = Math.max(-yawMax, Math.min(yawMax, yawDeg));
  const pitchClamped = Math.max(-pitchMax, Math.min(pitchMax, pitchDeg));
  const clamped = yawClamped !== yawDeg || pitchClamped !== pitchDeg;
  // Hướng sau khi kẹp -> góc còn lệch so với target: xoay hướng nghỉ
  // quanh Y theo yaw đã kẹp, rồi quanh trục phải (ngang) theo pitch đã kẹp.
  const yawed = rotateAbout(f, [0, 1, 0], yawClamped * DEG);
  const right = norm(cross([0, 1, 0], yawed));
  const fwdAfter = rotateAbout(yawed, right, -pitchClamped * DEG);
  const residualDeg = Math.acos(Math.max(-1, Math.min(1, dot(norm(fwdAfter), d)))) / DEG;
  return {
    ok: true,
    yawDeg: round1(yawDeg),
    pitchDeg: round1(pitchDeg),
    yawAppliedDeg: round1(yawClamped),
    pitchAppliedDeg: round1(pitchClamped),
    clamped,
    yawClamped: yawClamped !== yawDeg,
    pitchClamped: pitchClamped !== pitchDeg,
    angleToTargetDeg: round1(angleToTargetDeg),
    residualDeg: round1(residualDeg),
    withinLimits: !clamped,
    targetDistM: Math.round(dist * 1000) / 1000,
  };
}

// Một bước quay đầu có giới hạn tốc độ (độ/khung): đầu quay dần về
// góc mục tiêu thay vì nhảy một lần — dùng cho chuyển look-at mượt.
export function lookAtStep(prevYawDeg, prevPitchDeg, targetYawDeg, targetPitchDeg, maxStepDeg = 5) {
  const step = (prev, target) => {
    const d = target - prev;
    if (Math.abs(d) <= maxStepDeg) return target;
    return prev + Math.sign(d) * maxStepDeg;
  };
  return {
    yawDeg: round1(step(prevYawDeg, targetYawDeg)),
    pitchDeg: round1(step(prevPitchDeg, targetPitchDeg)),
    reached: Math.abs(targetYawDeg - step(prevYawDeg, targetYawDeg)) < 1e-9
      && Math.abs(targetPitchDeg - step(prevPitchDeg, targetPitchDeg)) < 1e-9,
  };
}
