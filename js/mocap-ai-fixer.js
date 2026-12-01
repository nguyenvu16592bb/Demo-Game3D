// mocap-ai-fixer.js — "AI" sửa clip mocap đã trích bị lỗi/khớp xấu.
//
// TRUNG THỰC: đây KHÔNG phải model AI cloud và KHÔNG gọi API ngoài. Mọi
// bước chạy hoàn toàn trong trình duyệt, theo luật đo được từ chính clip:
//   frame mất -> nội suy tuyến tính; khớp nhiễu/spike -> làm mượt
//   Savitzky-Golay (cửa sổ 7, bậc 2 — cùng cách pipeline Python đã làm mượt
//   khớp ngón); khớp vượt giới hạn -> kẹp góc về trong giới hạn rồi làm
//   mượt lại; root drift -> làm mượt quỹ đạo root. Sau mỗi bước đo lại
//   (audit lại toàn clip); lặp tối đa 3 vòng tới khi hết cờ hoặc báo thật
//   phần chưa sửa được. Không bao giờ báo "đã sửa" khi cờ còn.
//
// Luật đo lấy từ pipeline Python (chỉ đọc, không sửa):
//   ~/workspace/monster-mocap/solve_clip.py  — LIMITS, audit_angles,
//   spike: bước góc > 600 deg/s mà 2 frame kề < 200 deg/s.
//   ~/workspace/monster-mocap/*/report.json — số liệu mẫu 5 clip.
// Góc khớp đo bằng FK từ BVH, hợp thành đúng thứ tự CHANNELS của từng file
// (đọc từ dòng CHANNELS — vd Zrotation Yrotation Xrotation của pipeline
// Python/CMU — không giả định ZXY).
// VIDEOMOCAP-ALLPAGES 2026-12-01: trước đây module này hợp thành CỨNG theo
// ZXY (R = Rz*Rx*Ry) cho mọi file, nên đo sai trên mọi BVH ZYX (cả 5 clip
// video-mocap + 12 clip CMU): MonkForm 35 cờ thay vì 16 cờ đúng, khuỷu đo
// tới 167,2° thay vì 102,6°, gối tới 90,2° thay vì 45,7° — và bước "sửa"
// kẹp nhầm khớp không lỗi. Giờ thứ tự kênh được đọc từ file và dùng xuyên
// suốt audit/FK/sửa/xuất (xem parseBVHRaw.rotationOrder).
// Pure: không THREE, không DOM — chạy được trong Node + trình duyệt.

import { eulerToQuatOrdered, quatToEulerOrdered } from './clip-tracks.js';

export const FPS_DEFAULT = 24;

// ---- skeleton CMU 31 khớp (solve_clip.py: JOINT_ORDER, PARENT) ----
export const JOINT_ORDER = [
  'Hips',
  'LHipJoint', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RHipJoint', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
  'LowerBack', 'Spine', 'Spine1', 'Neck', 'Neck1', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftFingerBase',
  'LeftHandIndex1', 'LThumb',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'RightFingerBase',
  'RightHandIndex1', 'RThumb',
];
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
// Khớp ngón mà pipeline Python đã làm mượt Savitzky-Golay (window 7 poly 2).
export const FINGER_JOINTS = ['LeftHandIndex1', 'LThumb', 'RightHandIndex1', 'RThumb'];

// Giới hạn góc giải phẫu (độ) — solve_clip.py LIMITS, nguyên văn.
export const LIMITS = {
  elbow_L: [-5, 155], elbow_R: [-5, 155],
  knee_L: [-5, 150], knee_R: [-5, 150],
  wrist_L: [0, 75], wrist_R: [0, 75],
  ankle_L: [55, 145], ankle_R: [55, 145],
  shoulder_L: [0, 180], shoulder_R: [0, 180],
  hip_L: [40, 180], hip_R: [40, 180],
};
export const AUDIT_JOINTS = Object.keys(LIMITS);
// Khớp BVH cần xoay để kẹp 1 cờ audit: khớp xa (distal) của khớp đó.
export const FLAG_TARGET_JOINT = {
  elbow_L: 'LeftForeArm', elbow_R: 'RightForeArm',
  knee_L: 'LeftLeg', knee_R: 'RightLeg',
  wrist_L: 'LeftHand', wrist_R: 'RightHand',
  ankle_L: 'LeftFoot', ankle_R: 'RightFoot',
  shoulder_L: 'LeftArm', shoulder_R: 'RightArm',
  hip_L: 'LeftUpLeg', hip_R: 'RightUpLeg',
};
// Kẹp cổ tay/cổ chân phải thu nhỏ CẢ khớp con (ngón/ngón chân), vì vị trí
// đầu ngón (dùng để đo góc cổ tay/cổ chân) còn phụ thuộc Euler của chúng.
export const FLAG_CLAMP_JOINTS = {
  wrist_L: ['LeftHand', 'LeftFingerBase', 'LeftHandIndex1', 'LThumb'],
  wrist_R: ['RightHand', 'RightFingerBase', 'RightHandIndex1', 'RThumb'],
  ankle_L: ['LeftFoot', 'LeftToeBase'],
  ankle_R: ['RightFoot', 'RightToeBase'],
};
// Ngưỡng spike — solve_clip.py: > 600 deg/s, 2 frame kề < 200 deg/s.
export const SPIKE_DEG_PER_SEC = 600;
export const SPIKE_NEIGHBOUR_DEG_PER_SEC = 200;
export const MAX_ROUNDS = 4;

// Metadata thật 5 clip đã trích (đọc từ report.json — không bịa).
// File BVH/FBX KHÔNG copy vào repo; user tải BVH lên để sửa.
export const CLIP_META = [
  { id: 'monkform', name: 'MonkForm — Múa quyền', file: 'MonkForm.bvh', frames: 240, fps: 24, mean_presence: 0.9972, audit_flag_count: 16, mean_step_deg: 2.56, height_m: 1.492, flag_summary: 'wrist_R 1 cờ, ankle_L 7 cờ, ankle_R 8 cờ', report: 'monk-form-mocap/report.json' },
  { id: 'attack', name: 'MonsterAttack — Đánh nhau', file: 'MonsterAttack.bvh', frames: 144, fps: 24, mean_presence: 0.996, audit_flag_count: 3, mean_step_deg: 2.17, height_m: 1.463, flag_summary: 'wrist_L 3 cờ (frame 69/71/72)', report: 'monster-mocap/attack/report.json' },
  { id: 'walk', name: 'MonsterWalk — Đi bộ (người thật)', file: 'MonsterWalk.bvh', frames: 144, fps: 24, mean_presence: 0.997, audit_flag_count: 0, mean_step_deg: 0.84, height_m: 1.505, flag_summary: '0 cờ', report: 'monster-mocap/walk_real/report.json' },
  { id: 'walkai', name: 'MonsterWalkAI — Đi bộ (AI)', file: 'MonsterWalkAI.bvh', frames: 144, fps: 24, mean_presence: 0.9979, audit_flag_count: 0, mean_step_deg: 1.7, height_m: 1.418, flag_summary: '0 cờ', report: 'monster-mocap/walk_ai/report.json' },
  { id: 'idle', name: 'MonsterIdle — Đứng yên', file: 'MonsterIdle.bvh', frames: 144, fps: 24, mean_presence: 0.9972, audit_flag_count: 0, mean_step_deg: 0.71, height_m: 1.496, flag_summary: '0 cờ', report: 'monster-mocap/idle/report.json' },
];

export const HONESTY_NOTE = 'Chạy hoàn toàn trong trình duyệt theo luật đo được — không phải model AI cloud, không gọi API ngoài.';

// ---------- toán vector / quaternion (pure) ----------
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vmid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; }
function angleBetween(a, b) {
  const na = Math.hypot(a[0], a[1], a[2]);
  const nb = Math.hypot(b[0], b[1], b[2]);
  if (na === 0 || nb === 0) return 0;
  const c = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb)));
  return Math.acos(c) * R2D;
}
function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return [[1, 0, 0], [0, c, -s], [0, s, c]]; }
function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return [[c, 0, s], [0, 1, 0], [-s, 0, c]]; }
function rotZ(a) { const c = Math.cos(a), s = Math.sin(a); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; }
function matMul(A, B) {
  const O = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) O[i][j] += A[i][k] * B[k][j];
  return O;
}
function matVec(A, v) {
  return [A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2],
    A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2],
    A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2]];
}
// Euler ZXY (độ) -> quaternion [x,y,z,w], đúng thứ tự CHANNELS của BVH
// (q = qz * qx * qy — cùng eulerToQuatOrdered của js/clip-tracks.js).
export function eulerZXYToQuat(e) {
  const ax = (e[0] || 0) * D2R, ay = (e[1] || 0) * D2R, az = (e[2] || 0) * D2R;
  const qx = [Math.sin(ax / 2), 0, 0, Math.cos(ax / 2)];
  const qy = [0, Math.sin(ay / 2), 0, Math.cos(ay / 2)];
  const qz = [0, 0, Math.sin(az / 2), Math.cos(az / 2)];
  const mul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  return mul(mul(qz, qx), qy);
}
function quatAngleDeg(a, b) {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, dot)) * R2D;
}
// Slerp giữa 2 quaternion [x,y,z,w] (đã chuẩn hoá gần đúng).
export function quatSlerp(a, b, t) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (dot > 0.9995) {
    const out = [a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t];
    const n = Math.hypot(...out) || 1;
    return out.map((v) => v / n);
  }
  const theta = Math.acos(Math.min(1, dot));
  const sin = Math.sin(theta) || 1;
  const wa = Math.sin((1 - t) * theta) / sin;
  const wb = Math.sin(t * theta) / sin;
  return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
}
// Quaternion -> Euler ZXY (độ), ngược của eulerZXYToQuat:
// R = Rz(z)*Rx(x)*Ry(y) -> R[2][1] = sin x; y = atan2(-R[2][0], R[2][2]);
// z = atan2(-R[0][1], R[1][1]). Gimbal (|x| ~ 90°): z = 0.
export function quatToEulerZXY(q) {
  const [x, y, z, w] = q;
  const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
  const sx = Math.max(-1, Math.min(1, r21));
  const ex = Math.asin(sx) * R2D;
  if (Math.abs(Math.cos(Math.asin(sx))) < 1e-6) {
    return [ex, Math.atan2(r02, r00) * R2D, 0];
  }
  return [ex, Math.atan2(-r20, r22) * R2D, Math.atan2(-r01, r11) * R2D];
}
// Ma trận xoay local R, hợp thành theo thứ tự kênh của file (vd ZXY:
// R = Rz*Rx*Ry; ZYX: R = Rz*Ry*Rx). Mặc định ZXY — hợp đồng cũ, chỉ dùng
// khi clip không ghi thứ tự (clip tự tạo trong test).
function eulerToMatrix(e, order = ['z', 'x', 'y']) {
  const rot = { x: rotX, y: rotY, z: rotZ };
  const val = (axis) => (e['xyz'.indexOf(axis)] || 0) * D2R;
  const [a, b, c] = order;
  return matMul(matMul(rot[a](val(a)), rot[b](val(b))), rot[c](val(c)));
}

// Thứ tự kênh xoay của 1 khớp trong file BVH (đọc từ CHANNELS).
function jointOrder(clip, jointName) {
  if (clip && clip.rotationOrderByJoint && clip.rotationOrderByJoint[jointName]) {
    return clip.rotationOrderByJoint[jointName];
  }
  if (clip && Array.isArray(clip.rotationOrder)) return clip.rotationOrder;
  return ['z', 'x', 'y'];
}
// Euler [x,y,z] (độ) của 1 khớp -> quaternion, theo thứ tự kênh của file.
function eulerToQuatFor(clip, jointName, e) {
  return eulerToQuatOrdered({ x: e[0] || 0, y: e[1] || 0, z: e[2] || 0 }, jointOrder(clip, jointName));
}
// Quaternion -> Euler [x,y,z] (độ), theo thứ tự kênh của file.
function quatToEulerFor(clip, jointName, q) {
  const o = quatToEulerOrdered(q, jointOrder(clip, jointName));
  return [o.x, o.y, o.z];
}

// ---------- parse BVH thô (Euler [x,y,z] độ + rootPos, giữ NaN) ----------
// Khác js/mocap-bvh.js parseBVH (trả quaternion tracks + throw khi gặp
// NaN): parser này giữ Euler gốc để engine sửa được, và ghi nhận frame
// mất (NaN) thay vì throw — trang vẫn chạy parseBVH để kiểm cấu trúc.
export function parseBVHRaw(text, fileName = 'clip.bvh') {
  if (typeof text !== 'string' || !text.trim()) throw new Error('BVH: file rỗng');
  const tokens = text.replace(/[{}]/g, (m) => ` ${m} `).split(/\s+/).filter(Boolean);
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  const expect = (t) => { const got = next(); if (got !== t) throw new Error(`BVH: cần "${t}" nhưng gặp "${got || 'hết file'}"`); };
  let channelIndex = 0;
  const joints = [];
  const parseNode = (kind, name, parent) => {
    const node = { name, parent: parent ? parent.name : null, offset: [0, 0, 0], channels: [], isEndSite: kind === 'End Site' };
    expect('{');
    while (peek() !== '}') {
      const t = next();
      if (t === undefined) throw new Error(`BVH: hết file trong ${kind} ${name}`);
      if (t === 'OFFSET') {
        node.offset = [parseFloat(next()), parseFloat(next()), parseFloat(next())];
      } else if (t === 'CHANNELS') {
        const n = parseInt(next(), 10);
        for (let k = 0; k < n; k++) {
          const ch = next();
          const m = /^(X|Y|Z)(position|rotation)$/.exec(ch || '');
          if (!m) throw new Error(`BVH: channel lạ "${ch}" trong ${name}`);
          node.channels.push({ kind: m[2].toLowerCase(), axis: m[1].toLowerCase(), index: channelIndex++ });
        }
      } else if (t === 'JOINT') {
        joints.push(parseNode('JOINT', next(), node));
      } else if (t === 'End' && peek() === 'Site') {
        next();
        joints.push(parseNode('End Site', `${name}_EndSite`, node));
      } else {
        throw new Error(`BVH: token lạ "${t}" trong ${kind} ${name}`);
      }
    }
    expect('}');
    return node;
  };
  if (next() !== 'HIERARCHY') throw new Error('BVH: thiếu HIERARCHY');
  const roots = [];
  while (peek() === 'ROOT') { next(); roots.push(parseNode('ROOT', next(), null)); }
  if (!roots.length) throw new Error('BVH: không có ROOT');
  joints.unshift(roots[0]);
  const mi = tokens.indexOf('MOTION');
  if (mi < 0) throw new Error('BVH: thiếu MOTION');
  const motion = tokens.slice(mi + 1);
  let frames = null, frameTime = null, valuesStart = -1;
  for (let k = 0; k < motion.length; k++) {
    if (motion[k] === 'Frames:') frames = parseInt(motion[k + 1], 10);
    else if (motion[k] === 'Frame' && motion[k + 1] === 'Time:') { frameTime = parseFloat(motion[k + 2]); valuesStart = k + 3; break; }
  }
  if (!Number.isFinite(frames) || frames < 1) throw new Error('BVH: thiếu/sai "Frames:"');
  if (!Number.isFinite(frameTime) || frameTime <= 0) throw new Error('BVH: thiếu/sai "Frame Time:"');
  const values = motion.slice(valuesStart).map((v) => parseFloat(v));
  const expected = frames * channelIndex;
  if (values.length < expected) throw new Error(`BVH: thiếu dữ liệu motion — ${values.length}/${expected} giá trị`);
  const realJoints = joints.filter((j) => !j.isEndSite);
  const frameList = [];
  const missingFrames = [];
  for (let f = 0; f < frames; f++) {
    const rootPos = [0, 0, 0];
    const euler = {};
    let missing = false;
    for (const j of realJoints) {
      const e = [0, 0, 0];
      for (const c of j.channels) {
        const v = values[f * channelIndex + c.index];
        if (c.kind === 'position') rootPos['xyz'.indexOf(c.axis)] = v;
        else e['xyz'.indexOf(c.axis)] = v;
        if (!Number.isFinite(v)) missing = true;
      }
      euler[j.name] = e;
    }
    if (missing) missingFrames.push(f);
    frameList.push({ rootPos, euler });
  }
  // Thứ tự kênh xoay từng khớp (đọc từ CHANNELS, không giả định ZXY —
  // file Python/CMU dùng Zrotation Yrotation Xrotation). rotationOrder
  // chung khi mọi khớp giống nhau, còn không thì tra theo từng khớp.
  const rotationOrderByJoint = {};
  for (const j of realJoints) {
    const order = j.channels.filter((c) => c.kind === 'rotation').map((c) => c.axis);
    if (order.length) { j.rotationOrder = order; rotationOrderByJoint[j.name] = order; }
  }
  const allOrders = Object.values(rotationOrderByJoint);
  const rotationOrder = allOrders.length && allOrders.every((o) => o.join(',') === allOrders[0].join(','))
    ? [...allOrders[0]] : null;
  return { name: String(fileName || 'clip.bvh'), joints: realJoints, frames: frameList, frameTime, fps: 1 / frameTime, missingFrames, totalChannels: channelIndex, rotationOrder, rotationOrderByJoint };
}

// ---------- FK + góc khớp (cùng công thức solve_clip.py audit_angles) ----------
export function fkPositions(clip, frame) {
  const f = clip.frames[frame];
  if (!f) throw new Error(`FK: không có frame ${frame}`);
  const byName = new Map(clip.joints.map((j) => [j.name, j]));
  const pos = {};
  const rot = {};
  const order = [];
  const walk = (j) => { order.push(j); for (const c of clip.joints.filter((x) => x.parent === j.name)) walk(c); };
  const roots = clip.joints.filter((j) => !j.parent);
  for (const r of roots) walk(r);
  for (const j of order) {
    const R = eulerToMatrix(f.euler[j.name] || [0, 0, 0], jointOrder(clip, j.name));
    if (!j.parent) {
      pos[j.name] = [...f.rootPos];
      rot[j.name] = R;
    } else {
      pos[j.name] = vadd(pos[j.parent], matVec(rot[j.parent], j.offset));
      rot[j.name] = matMul(rot[j.parent], R);
    }
  }
  return pos;
}

// Góc 10 khớp audit tại 1 frame (độ). Thiếu khớp -> null (không đo được).
export function jointAnglesAt(clip, frame) {
  const P = fkPositions(clip, frame);
  const g = (n) => P[n] || null;
  const need = ['LeftShoulder', 'RightShoulder', 'LeftForeArm', 'RightForeArm',
    'LeftHand', 'RightHand', 'LHipJoint', 'RHipJoint', 'LeftLeg', 'RightLeg',
    'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase',
    'LeftHandIndex1', 'LThumb', 'RightHandIndex1', 'RThumb'];
  if (need.some((n) => !g(n))) return null;
  const flex = (a, b, c) => 180 - angleBetween(vsub(a, b), vsub(c, b));
  const torsoUp = vsub(vmid(g('LeftShoulder'), g('RightShoulder')), vmid(g('LHipJoint'), g('RHipJoint')));
  // Hướng bàn tay = trục tay (cổ tay -> giữa đường khớp ngón): khớp
  // LeftFingerBase/RightFingerBase của pipeline Python (tâm đường khớp ngón)
  // hoặc LeftHandIndex1 (đoạn 5 cm dọc trục tay) khi thiếu FingerBase.
  // VIDEOMOCAP-ALLPAGES 2026-12-01: trước đây dùng trung điểm (Index1,
  // Thumb) — ngón cái nằm lệch bên bàn tay nên hướng đo lệch khỏi trục tay,
  // góc cổ tay đo thừa tới ~15° so với report.json của pipeline (MonkForm
  // ra 19 cờ thay vì 16 — 3 cờ giả wrist_R frame 144/145/147; Attack frame
  // 71 lệch 13,1°). Python đo (index+pinky)/2 - cổ tay, cùng trục này.
  // Chỉ dùng điểm cách cổ tay > 0 (file CMU có FingerBase OFFSET 0 0 0 —
  // lấy nó sẽ cho vector 0, angleBetween trả 0, cổ tay ra 180° giả trên
  // mọi frame); hết điểm thật thì cổ tay = null (không đo được).
  const handPoint = (side) => {
    const hand = g(side === 'L' ? 'LeftHand' : 'RightHand');
    if (!hand) return null;
    const ix = g(side === 'L' ? 'LeftHandIndex1' : 'RightHandIndex1');
    const th = g(side === 'L' ? 'LThumb' : 'RThumb');
    const cands = [
      g(side === 'L' ? 'LeftFingerBase' : 'RightFingerBase'),
      ix,
      ix && th ? vmid(ix, th) : null,
    ];
    for (const c of cands) {
      if (!c) continue;
      if (Math.hypot(c[0] - hand[0], c[1] - hand[1], c[2] - hand[2]) > 1e-6) return c;
    }
    return null;
  };
  const wristAngle = (side) => {
    const p = handPoint(side);
    if (!p) return null;
    return 180 - angleBetween(
      vsub(g(side === 'L' ? 'LeftForeArm' : 'RightForeArm'), g(side === 'L' ? 'LeftHand' : 'RightHand')),
      vsub(p, g(side === 'L' ? 'LeftHand' : 'RightHand')));
  };
  return {
    elbow_L: flex(g('LeftShoulder'), g('LeftForeArm'), g('LeftHand')),
    elbow_R: flex(g('RightShoulder'), g('RightForeArm'), g('RightHand')),
    knee_L: flex(g('LHipJoint'), g('LeftLeg'), g('LeftFoot')),
    knee_R: flex(g('RHipJoint'), g('RightLeg'), g('RightFoot')),
    wrist_L: wristAngle('L'),
    wrist_R: wristAngle('R'),
    ankle_L: angleBetween(vsub(g('LeftLeg'), g('LeftFoot')), vsub(g('LeftToeBase'), g('LeftFoot'))),
    ankle_R: angleBetween(vsub(g('RightLeg'), g('RightFoot')), vsub(g('RightToeBase'), g('RightFoot'))),
    shoulder_L: angleBetween(vsub(g('LeftForeArm'), g('LeftShoulder')), torsoUp),
    shoulder_R: angleBetween(vsub(g('RightForeArm'), g('RightShoulder')), torsoUp),
    hip_L: angleBetween(vsub(g('LeftLeg'), g('LHipJoint')), torsoUp),
    hip_R: angleBetween(vsub(g('RightLeg'), g('RHipJoint')), torsoUp),
  };
}

// ---------- audit toàn clip (cờ giới hạn + spike + bước góc) ----------
export function auditClip(clip, limits = LIMITS) {
  const n = clip.frames.length;
  const fps = clip.fps || FPS_DEFAULT;
  const series = {};
  for (const j of AUDIT_JOINTS) series[j] = new Array(n).fill(null);
  const flags = [];
  let measuredFrames = 0;
  for (let f = 0; f < n; f++) {
    if (clip.missingFrames && clip.missingFrames.includes(f)) continue;
    const a = jointAnglesAt(clip, f);
    if (!a) continue;
    measuredFrames++;
    for (const j of AUDIT_JOINTS) {
      const v = a[j];
      series[j][f] = v;
      const [lo, hi] = limits[j];
      if (v < lo || v > hi) {
        flags.push({ frame: f, time_s: +(f / fps).toFixed(3), joint: j, value_deg: +v.toFixed(1), limit: [lo, hi], over_deg: +(v > hi ? v - hi : lo - v).toFixed(1) });
      }
    }
  }
  // Tóm tắt min/max/mean từng khớp (như report.json "audit").
  const audit = {};
  for (const j of AUDIT_JOINTS) {
    const vals = series[j].filter((v) => v != null);
    audit[j] = vals.length
      ? { min: +Math.min(...vals).toFixed(1), max: +Math.max(...vals).toFixed(1), mean: +(vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(1) }
      : { min: null, max: null, mean: null };
  }
  // Spike: bước góc quaternion > 600 deg/s, 2 frame kề < 200 deg/s.
  const spikes = [];
  const stepPerJoint = {};
  for (const j of clip.joints.map((x) => x.name)) {
    const steps = [];
    for (let f = 1; f < n; f++) {
      if (clip.missingFrames && (clip.missingFrames.includes(f) || clip.missingFrames.includes(f - 1))) { steps.push(0); continue; }
      const q0 = eulerToQuatFor(clip, j, clip.frames[f - 1].euler[j] || [0, 0, 0]);
      const q1 = eulerToQuatFor(clip, j, clip.frames[f].euler[j] || [0, 0, 0]);
      steps.push(quatAngleDeg(q0, q1));
    }
    stepPerJoint[j] = steps.length ? +(steps.reduce((s, v) => s + v, 0) / steps.length).toFixed(2) : 0;
    for (let i = 1; i < steps.length - 1; i++) {
      const cur = steps[i] * fps, prev = steps[i - 1] * fps, next = steps[i + 1] * fps;
      if (cur > SPIKE_DEG_PER_SEC && prev < SPIKE_NEIGHBOUR_DEG_PER_SEC && next < SPIKE_NEIGHBOUR_DEG_PER_SEC) {
        spikes.push({ frame: i + 1, joint: j, deg_per_sec: Math.round(cur) });
      }
    }
  }
  const stepVals = Object.values(stepPerJoint);
  const meanStepAll = stepVals.length ? +(stepVals.reduce((s, v) => s + v, 0) / stepVals.length).toFixed(2) : 0;
  // Frame lỗi nặng nhất (theo tổng độ vượt) — để chụp trước/sau.
  const overByFrame = {};
  for (const fl of flags) overByFrame[fl.frame] = (overByFrame[fl.frame] || 0) + fl.over_deg;
  const worstFrames = Object.entries(overByFrame).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([f, over]) => ({ frame: +f, over_deg: +over.toFixed(1) }));
  return {
    frames_total: n, frames_measured: measuredFrames,
    frames_missing: (clip.missingFrames || []).length, missing_frames: [...(clip.missingFrames || [])],
    audit, audit_flags: flags, audit_flag_count: flags.length,
    angular_spike_flags: spikes, angular_spike_count: spikes.length,
    mean_abs_angular_step_deg_per_frame: stepPerJoint,
    mean_abs_angular_step_all_deg: meanStepAll,
    worst_frames: worstFrames, series,
  };
}

// ---------- unwrap Euler (chống wrap ±180°) ----------
// Euler BVH có thể nhảy 170° -> -170° giữa 2 frame (cùng 1 xoay, chỉ
// khác cách viết ±360°). Làm mượt/nội suy/kẹp trên số thô sẽ tạo ra bước
// góc giả (đo được: làm mượt ngón trên attack tăng bước góc 2.49 -> 2.66).
// Unwrap: cộng/trừ 360° để hiệu liên tiếp <= 180°, rồi mới xử lý.
// Unwrap không đổi phép xoay nào (chỉ đổi cách viết), nên audit/FK giữ
// nguyên; giá trị sau unwrap có thể vượt ±180° — vẫn là BVH hợp lệ.
export function unwrapEulerSeries(values) {
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    let v = values[i];
    while (v - out[i - 1] > 180) v -= 360;
    while (v - out[i - 1] < -180) v += 360;
    out.push(v);
  }
  return out;
}
export function unwrapClip(clip, jointNames = null) {
  const names = jointNames || clip.joints.map((j) => j.name);
  for (const j of names) {
    for (let axis = 0; axis < 3; axis++) {
      const series = eulerSeries(clip, j, axis);
      if (series.some((v) => !Number.isFinite(v))) continue;
      setEulerSeries(clip, j, axis, unwrapEulerSeries(series));
    }
  }
  return clip;
}

// ---------- Savitzky-Golay (hệ số tính bằng bình phương tối thiểu) ----------
const _sgCache = new Map();
export function savgolCoefficients(window, poly = 2) {
  const key = `${window}/${poly}`;
  if (_sgCache.has(key)) return _sgCache.get(key);
  const half = Math.floor(window / 2);
  const m = poly + 1;
  // A^T A (m x m), A^T e0
  const ata = Array.from({ length: m }, () => new Array(m).fill(0));
  const ate = new Array(m).fill(0);
  ate[0] = 1; // hàng 0 của (A^T A)^-1 A^T: giá trị fit tại k=0
  for (let k = -half; k <= half; k++) {
    const powers = [];
    for (let p = 0; p < m; p++) powers.push(Math.pow(k, p));
    for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) ata[r][c] += powers[r] * powers[c];
  }
  // Giải ata * x = ate (Gauss-Jordan).
  const n = m;
  const aug = ata.map((row, r) => [...row, ate[r]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(aug[r][col]) > Math.abs(aug[piv][col])) piv = r;
    [aug[col], aug[piv]] = [aug[piv], aug[col]];
    const d = aug[col][col] || 1;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r][col] / d;
      for (let c = col; c <= n; c++) aug[r][c] -= f * aug[col][c];
    }
  }
  const x = aug.map((row, r) => row[n] / (row[r] || 1));
  // Hệ số làm mượt tại vị trí k: sum_p x[p] * k^p.
  const coeffs = [];
  for (let k = -half; k <= half; k++) {
    let s = 0;
    for (let p = 0; p < m; p++) s += x[p] * Math.pow(k, p);
    coeffs.push(s);
  }
  _sgCache.set(key, coeffs);
  return coeffs;
}
export function savgolSmooth1D(values, window = 7, poly = 2) {
  const n = values.length;
  const out = [...values];
  for (let i = 0; i < n; i++) {
    const half = Math.min(Math.floor(window / 2), i, n - 1 - i);
    const w = half * 2 + 1;
    if (w < 3) continue;
    const coeffs = savgolCoefficients(w, poly);
    let s = 0;
    for (let k = -half; k <= half; k++) s += coeffs[k + half] * values[i + k];
    out[i] = s;
  }
  return out;
}

// ---------- các bước sửa (pure, sửa trên bản sao) ----------
export function cloneClip(clip) {
  return {
    name: clip.name, frameTime: clip.frameTime, fps: clip.fps,
    joints: clip.joints.map((j) => ({ ...j, offset: [...j.offset], channels: j.channels.map((c) => ({ ...c })), rotationOrder: j.rotationOrder ? [...j.rotationOrder] : j.rotationOrder })),
    frames: clip.frames.map((f) => ({ rootPos: [...f.rootPos], euler: Object.fromEntries(Object.entries(f.euler).map(([k, v]) => [k, [...v]])) })),
    missingFrames: [...(clip.missingFrames || [])],
    totalChannels: clip.totalChannels,
    rotationOrder: clip.rotationOrder ? [...clip.rotationOrder] : clip.rotationOrder,
    rotationOrderByJoint: clip.rotationOrderByJoint ? Object.fromEntries(Object.entries(clip.rotationOrderByJoint).map(([k, v]) => [k, [...v]])) : clip.rotationOrderByJoint,
  };
}
function eulerSeries(clip, jointName, axis) {
  return clip.frames.map((f) => (f.euler[jointName] || [0, 0, 0])[axis]);
}
function setEulerSeries(clip, jointName, axis, values) {
  clip.frames.forEach((f, i) => { if (!f.euler[jointName]) f.euler[jointName] = [0, 0, 0]; f.euler[jointName][axis] = values[i]; });
}
export function interpolateMissingFrames(clip) {
  const filled = [...(clip.missingFrames || [])];
  if (!filled.length) return { changed: 0, filled: [] };
  const n = clip.frames.length;
  const finiteIdx = [];
  for (let f = 0; f < n; f++) if (!filled.includes(f)) finiteIdx.push(f);
  if (finiteIdx.length < 2) return { changed: 0, filled: [] };
  for (const f of filled) {
    const prev = [...finiteIdx].reverse().find((x) => x < f);
    const next = finiteIdx.find((x) => x > f);
    const a = prev != null ? prev : next;
    const b = next != null ? next : prev;
    const t = (a === b) ? 0 : (f - a) / (b - a);
    const fa = clip.frames[a], fb = clip.frames[b];
    clip.frames[f].rootPos = [0, 1, 2].map((k) => fa.rootPos[k] + (fb.rootPos[k] - fa.rootPos[k]) * t);
    for (const j of clip.joints.map((x) => x.name)) {
      const ea = fa.euler[j] || [0, 0, 0], eb = fb.euler[j] || [0, 0, 0];
      // Nội suy theo đường ngắn nhất qua wrap ±180° (vd 170° -> -170° là
      // bước 20°, không phải 340°).
      clip.frames[f].euler[j] = [0, 1, 2].map((k) => {
        let d = eb[k] - ea[k];
        if (d > 180) d -= 360;
        if (d < -180) d += 360;
        return ea[k] + d * t;
      });
    }
  }
  clip.missingFrames = [];
  return { changed: filled.length, filled };
}
export function smoothJoints(clip, jointNames, window = 7) {
  let changed = 0;
  for (const j of jointNames) {
    for (let axis = 0; axis < 3; axis++) {
      const series = eulerSeries(clip, j, axis);
      if (series.some((v) => !Number.isFinite(v))) continue;
      // Unwrap trước khi làm mượt (không unwrap, SG qua điểm wrap ±180°
      // sẽ tạo bước góc giả — đo được trên MonsterAttack).
      setEulerSeries(clip, j, axis, savgolSmooth1D(unwrapEulerSeries(series), window, 2));
      changed++;
    }
  }
  return { changed, joints: jointNames, window };
}
export function smoothRoot(clip, window = 7) {
  for (let axis = 0; axis < 3; axis++) {
    const series = clip.frames.map((f) => f.rootPos[axis]);
    const sm = savgolSmooth1D(series, window, 2);
    clip.frames.forEach((f, i) => { f.rootPos[axis] = sm[i]; });
  }
  return { changed: 1 };
}
export function detectRootDrift(clip) {
  const steps = [];
  for (let f = 1; f < clip.frames.length; f++) {
    const d = clip.frames[f].rootPos.map((v, k) => v - clip.frames[f - 1].rootPos[k]);
    steps.push(Math.hypot(d[0], d[1], d[2]));
  }
  if (!steps.length) return { drift_frames: [] };
  const sorted = [...steps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  // Chỉ tính là drift khi là bước nhảy ĐƠN LẺ (2 frame kề đều chậm) —
  // bước dài dai dẳng (lao người tấn công, bước đi) là động tác thật,
  // không phải drift, nên không làm mượt.
  const drift = [];
  steps.forEach((s, i) => {
    if (!(median > 0 && s > 4 * median)) return;
    const prev = i > 0 ? steps[i - 1] : 0;
    const next = i + 1 < steps.length ? steps[i + 1] : 0;
    if (prev < 2 * median && next < 2 * median) drift.push(i + 1);
  });
  return { drift_frames: drift, median_step_m: +median.toFixed(4) };
}
// Kẹp cờ giới hạn: thu nhỏ Euler của khớp distal tại frame cờ (lan ra
// ±2 frame với trọng số 0.25/0.5/1) bằng tìm kiếm nhị phân tới khi góc đo
// lại <= mép giới hạn - 1°, hoặc k=0 vẫn không đạt -> không sửa được.
export function clampAuditFlags(clip, audit, limits = LIMITS) {
  const applied = [];
  const unfixable = [];
  // Kẹp bằng SLERP quaternion về identity, KHÔNG scale từng trục Euler:
  // scale Euler phụ thuộc cách viết ±360° (170° và -170° là cùng 1 xoay
  // nhưng scale ra 2 xoay khác nhau) — đã đo được: scale Euler tạo cờ
  // mới ở frame kề (f70/f73/f74) trong khi slerp thì không.
  const weights = { '-3': 0.2, '-2': 0.45, '-1': 0.75, 0: 1, 1: 0.75, 2: 0.45, 3: 0.2 };
  for (const flag of audit.audit_flags) {
    const targets = FLAG_CLAMP_JOINTS[flag.joint] || [FLAG_TARGET_JOINT[flag.joint]];
    const target = targets[0];
    if (!target) { unfixable.push({ ...flag, reason: 'không có khớp đích để kẹp' }); continue; }
    const [lo, hi] = limits[flag.joint];
    const wantHi = flag.value_deg > hi;
    const goal = wantHi ? hi - 1 : lo + 1;
    const originals = {};
    for (const off of [-3, -2, -1, 0, 1, 2, 3]) {
      const f = flag.frame + off;
      if (f >= 0 && f < clip.frames.length) {
        for (const tj of targets) originals[`${f}:${tj}`] = [...(clip.frames[f].euler[tj] || [0, 0, 0])];
      }
    }
    const applyK = (k) => {
      for (const [key, orig] of Object.entries(originals)) {
        const [fStr, tj] = key.split(':');
        const f = +fStr;
        const w = weights[f - flag.frame] || 0;
        const kk = 1 - (1 - k) * w;
        // Slerp xoay gốc về identity theo kk (k=1 giữ nguyên, k=0 nghỉ),
        // đổi Euler theo đúng thứ tự kênh của file (không ép ZXY).
        const q = eulerToQuatFor(clip, tj, orig);
        clip.frames[f].euler[tj] = quatToEulerFor(clip, tj, quatSlerp([0, 0, 0, 1], q, kk));
      }
    };
    const angleAtK = (k) => {
      applyK(k);
      const a = jointAnglesAt(clip, flag.frame);
      return a ? a[flag.joint] : null;
    };
    let loK = 0, hiK = 1, bestK = null;
    const ok = (v) => v != null && (wantHi ? v <= goal : v >= goal);
    // k càng lớn càng giữ nguyên động tác; k=0 là khớp về tư thế nghỉ.
    // Góc giảm (đơn điệu gần đúng) khi k giảm -> tìm k LỚN NHẤT còn đạt.
    if (ok(angleAtK(1))) { bestK = 1; }
    else if (ok(angleAtK(0))) {
      bestK = 0; // dự phòng: k=0 đã đo là đạt (góc có thể không đơn điệu theo k)
      for (let it = 0; it < 12; it++) {
        const mid = (loK + hiK) / 2;
        if (ok(angleAtK(mid))) { bestK = mid; loK = mid; } else hiK = mid;
      }
    }
    if (bestK == null) {
      applyK(1); // hoàn lại như cũ
      unfixable.push({ ...flag, reason: `kẹp về 0 vẫn ${flag.value_deg}° — góc gốc vượt quá khả năng kẹp Euler của khớp ${target}` });
    } else {
      applyK(bestK);
      const after = jointAnglesAt(clip, flag.frame);
      const afterVal = after ? after[flag.joint] : null;
      if (!ok(afterVal)) {
        // Góc không đơn điệu theo k: nhị phân tìm sai -> dùng k=0 đã đo là đạt.
        applyK(0);
        const after0 = jointAnglesAt(clip, flag.frame);
        if (after0 && ok(after0[flag.joint])) {
          applied.push({ frame: flag.frame, joint: flag.joint, target, k: 0, before_deg: flag.value_deg, after_deg: +after0[flag.joint].toFixed(1) });
        } else {
          applyK(1);
          unfixable.push({ ...flag, reason: `kẹp về 0 vẫn ${flag.value_deg}° — góc gốc vượt quá khả năng kẹp Euler của khớp ${target}` });
        }
      } else {
        applied.push({ frame: flag.frame, joint: flag.joint, target, k: +bestK.toFixed(2), before_deg: flag.value_deg, after_deg: afterVal != null ? +afterVal.toFixed(1) : null });
      }
    }
  }
  return { applied, unfixable };
}

// ---------- lập kế hoạch từ nguyên nhân đo được ----------
export function buildPlan(audit, clip) {
  const steps = [];
  if (audit.frames_missing > 0) {
    steps.push({ id: 'interpolate', label: `Nội suy ${audit.frames_missing} frame mất`, cause: `${audit.frames_missing} frame mất (NaN)`, action: 'nội suy tuyến tính Euler + rootPos giữa 2 frame kề có dữ liệu' });
  }
  if (audit.angular_spike_count > 0) {
    const joints = [...new Set(audit.angular_spike_flags.map((s) => s.joint))];
    steps.push({ id: 'smooth-spikes', label: `Làm mượt ${audit.angular_spike_count} spike góc (${joints.join(', ')})`, cause: `spike > ${SPIKE_DEG_PER_SEC}°/s tại ${audit.angular_spike_count} điểm`, action: 'Savitzky-Golay cửa sổ 7 bậc 2 trên Euler khớp spike', joints });
  }
  const noisyFingers = FINGER_JOINTS.filter((j) => (audit.mean_abs_angular_step_deg_per_frame[j] || 0) > 3);
  if (noisyFingers.length) {
    steps.push({ id: 'smooth-fingers', label: `Làm mượt khớp ngón nhiễu (${noisyFingers.join(', ')})`, cause: `bước góc trung bình ngón > 3°/frame`, action: 'Savitzky-Golay cửa sổ 7 bậc 2 (đúng cách pipeline Python đã làm)', joints: noisyFingers });
  }
  if (audit.audit_flag_count > 0) {
    steps.push({ id: 'clamp-limits', label: `Kẹp ${audit.audit_flag_count} cờ vượt giới hạn về trong giới hạn`, cause: audit.audit_flags.slice(0, 3).map((f) => `${f.joint} f${f.frame} ${f.value_deg}°`).join('; ') + (audit.audit_flag_count > 3 ? ` (+${audit.audit_flag_count - 3})` : ''), action: 'slerp xoay khớp distal về tư thế nghỉ (tìm kiếm nhị phân) + làm mượt ±3 frame' });
  }
  const drift = clip ? detectRootDrift(clip) : { drift_frames: [] };
  if (drift.drift_frames.length) {
    steps.push({ id: 'root-drift', label: `Căn lại quỹ đạo root (${drift.drift_frames.length} frame trôi)`, cause: `bước root > 4x trung vị tại frame ${drift.drift_frames.slice(0, 5).join(', ')}`, action: 'Savitzky-Golay cửa sổ 7 trên rootPos', frames: drift.drift_frames });
  }
  return steps;
}

// ---------- vòng lặp sửa: đo -> kế hoạch -> áp dụng từng bước, đo lại ----------
export async function autoFixClip(clip, { maxRounds = MAX_ROUNDS, onStep = null, signal = null, limits = LIMITS } = {}) {
  const work = cloneClip(clip);
  const before = auditClip(work, limits);
  const stepsLog = [];
  const unfixable = [];
  const clampFailures = new Map(); // "frame:joint" -> lý do kẹp thất bại
  let rounds = 0;
  let cancelled = false;
  const isCancelled = () => !!(signal && signal.aborted);
  for (let round = 1; round <= maxRounds; round++) {
    if (isCancelled()) { cancelled = true; break; }
    const current = auditClip(work, limits);
    const plan = buildPlan(current, work);
    if (!plan.length) break;
    rounds = round;
    for (const step of plan) {
      if (isCancelled()) { cancelled = true; break; }
      const flagsBefore = auditClip(work, limits);
      let detail = null;
      if (step.id === 'interpolate') detail = interpolateMissingFrames(work);
      else if (step.id === 'smooth-spikes') detail = smoothJoints(work, step.joints, 7);
      else if (step.id === 'smooth-fingers') detail = smoothJoints(work, step.joints, 7);
      else if (step.id === 'clamp-limits') {
        const r = clampAuditFlags(work, flagsBefore, limits);
        detail = r;
        // Làm mượt lại khớp vừa kẹp (cửa sổ 5, nhẹ) để bước góc trung bình
        // không tăng do kẹp tạo gờ tại biên ±2 frame; nếu làm mượt đẩy
        // góc vượt lại thì vòng sau kẹp tiếp.
        const clampedTargets = [...new Set(r.applied.map((a) => a.target))];
        if (clampedTargets.length) smoothJoints(work, clampedTargets, 5);
        // Lý do kẹp thất bại giữ trong stepsLog.detail; danh sách
        // unfixable CHỈ tính từ audit cuối (cờ ở vòng giữa có thể đã
        // được vòng sau sửa — không báo sai là "không sửa được").
        for (const u of r.unfixable) clampFailures.set(`${u.frame}:${u.joint}`, u.reason);
      } else if (step.id === 'root-drift') detail = smoothRoot(work, 7);
      const flagsAfter = auditClip(work, limits);
      stepsLog.push({ round, id: step.id, label: step.label, flags_before: flagsBefore.audit_flag_count, flags_after: flagsAfter.audit_flag_count, spikes_before: flagsBefore.angular_spike_count, spikes_after: flagsAfter.angular_spike_count, detail });
      if (onStep) await onStep({ round, step, flagsBefore, flagsAfter, detail });
      // Nhường event loop để nút Hủy kịp chạy giữa các bước.
      await new Promise((r) => setTimeout(r, 0));
    }
    if (cancelled) break;
    const afterRound = auditClip(work, limits);
    if (afterRound.audit_flag_count === 0 && afterRound.angular_spike_count === 0 && afterRound.frames_missing === 0) break;
  }
  const after = auditClip(work, limits);
  for (const fl of after.audit_flags) {
    unfixable.push({ ...fl, reason: clampFailures.get(`${fl.frame}:${fl.joint}`) || `còn vượt giới hạn sau ${rounds} vòng — có thể là động tác thật (vd tư thế sâu dai dẳng), không phải lỗi đo` });
  }
  for (const sp of after.angular_spike_flags) {
    unfixable.push({ frame: sp.frame, joint: sp.joint, value_deg: sp.deg_per_sec, limit: [0, SPIKE_DEG_PER_SEC], over_deg: sp.deg_per_sec - SPIKE_DEG_PER_SEC, reason: `spike còn lại sau ${rounds} vòng` });
  }
  return {
    clip: work, before, after, rounds, steps: stepsLog, unfixable,
    cancelled, fixed: after.audit_flag_count === 0 && after.angular_spike_count === 0 && after.frames_missing === 0,
  };
}

// ---------- xuất BVH (qua js/bvh-export.js buildBVH) ----------
// buildBVH cần joints có position TUYỆT ĐỐI (nó tự trừ ra OFFSET).
export function restPositions(clip) {
  const zero = cloneClip(clip);
  for (const f of zero.frames) for (const j of Object.keys(f.euler)) f.euler[j] = [0, 0, 0];
  return fkPositions(zero, 0);
}
export function toBVHFrames(clip) {
  const rest = restPositions(clip);
  const joints = clip.joints.map((j) => ({ name: j.name, parent: j.parent, position: rest[j.name] || [...j.offset] }));
  const frames = clip.frames.map((f, i) => ({
    time: i * clip.frameTime,
    rootPos: [...f.rootPos],
    // buildBVH nhận Euler XYZ; euler trong clip theo thứ tự kênh của file
    // gốc (vd ZYX) nên đổi qua quaternion rồi sang XYZ ở đây — đưa thẳng
    // giá trị file vào sẽ làm BVH xuất ra lệch khớp (lỗi buildBVH cũ).
    rotations: Object.fromEntries(Object.entries(f.euler).map(([k, v]) => {
      const o = quatToEulerOrdered(eulerToQuatFor(clip, k, v), ['x', 'y', 'z']);
      return [k, [o.x, o.y, o.z]];
    })),
  }));
  return { joints, frames };
}

// ---------- báo cáo đúng trường report.json ----------
export function buildReportJson(clip, audit, { clipName = null, source = 'mocap-ai-fixer (browser)' } = {}) {
  return {
    clip: clipName || clip.name,
    source,
    frames_total: audit.frames_total,
    frames_detected: audit.frames_total - audit.frames_missing,
    frames_missing: audit.frames_missing,
    mean_presence: audit.frames_total ? +((audit.frames_total - audit.frames_missing) / audit.frames_total).toFixed(4) : 0,
    audit: audit.audit,
    audit_flags: audit.audit_flags,
    audit_flag_count: audit.audit_flag_count,
    angular_spike_flags: audit.angular_spike_flags,
    angular_spike_count: audit.angular_spike_count,
    mean_abs_angular_step_deg_per_frame: audit.mean_abs_angular_step_deg_per_frame,
    mean_abs_angular_step_all_deg: audit.mean_abs_angular_step_all_deg,
  };
}

// ---------- điểm tích hợp Rigbiendang (js/rigbiendang.js) ----------
// Rigbiendang đo BIẾN DẠNG mesh/rig (detectDeformation so Euler hiện tại
// với tư thế nghỉ, ngưỡng 15°). Mocap Fixer đo CỜ GÓC KHỚP trên clip.
// Điểm tích hợp thật: tại frame lỗi nặng nhất, đưa Euler BVH (current) so
// với tư thế nghỉ (rest = 0) vào detectDeformation để cross-check —
// trang gọi hàm này qua import, không viết lại engine Rigbiendang.
// autoFix của js/autogen-ai-fix.js sửa biến dạng RIG (cần ctx có model),
// không sửa được Euler clip mocap nên KHÔNG gọi ở đây (ghi rõ để tránh
// hiểu lầm là "đã dùng AI Fix" trong khi engine khác).
export const RIGBIENDANG_INTEGRATION = 'Cross-check: detectDeformation (js/rigbiendang.js) trên Euler frame lỗi nặng nhất vs tư thế nghỉ (ngưỡng 15°). Engine sửa clip là module này (luật đo được), không phải autoFix của autogen-ai-fix.js (sửa biến dạng rig, không sửa Euler clip).';
export function rigbiendangPoses(clip, frameIdx) {
  const frame = clip.frames[frameIdx];
  if (!frame) return null;
  const current = {};
  const rest = {};
  for (const j of clip.joints.map((x) => x.name)) {
    // Engine Rigbiendang so Euler XYZ với tư thế nghỉ — euler trong clip
    // theo thứ tự kênh của file gốc nên đổi sang XYZ ở đây.
    const o = quatToEulerOrdered(eulerToQuatFor(clip, j, frame.euler[j] || [0, 0, 0]), ['x', 'y', 'z']);
    current[j] = [o.x, o.y, o.z];
    rest[j] = [0, 0, 0];
  }
  return { current, rest, frame: frameIdx };
}
