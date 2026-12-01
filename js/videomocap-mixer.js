// videomocap-mixer.js — Video Mocap Mixer core (pure, no THREE, no DOM).
// Trộn 2 clip hoạt ảnh (video-mocap BVH đã trích, hoặc procedural từ
// data/packs.json) thành 1 clip mới: trộn theo thời gian (crossfade) hoặc
// trộn theo khớp (thân trên lấy A, thân dưới lấy B).
//
// Clip nội bộ (clip nội bộ, không phải procClip của js/packs.js):
//   { name, source: 'bvh'|'procedural', fps, frameTime, frames, bones,
//     parents, offsets, rootPos: Float64Array(frames*3),
//     quats: { bone: Float32Array(frames*4) }, warnings: [] }
// rootPos: vị trí tuyệt đối của Hips (m, y = độ cao hông). quats: quaternion
// local [x,y,z,w] từng khớp từng frame (cùng quy ước với js/mocap-bvh.js:
// eulerToQuatOrdered, thứ tự kênh ZXY của BVH).
//
// Khung xương chung: 31 khớp CMU của pipeline Python
// ~/workspace/monster-mocap/solve_clip.py (JOINT_ORDER + PARENT). Offset
// đo thật từ MonsterWalk.bvh (walk_real). Mọi clip trộn đều được đưa về
// khung này: khớp BVH thiếu trong file tải lên -> giữ tư thế nghỉ + ghi
// warnings; clip procedural chỉ có 7-8 khớp -> các khớp còn lại giữ nghỉ.
// Vì vậy trộn BVH <-> procedural luôn cùng hệ xương.
//
// Giới hạn góc kiểm khớp: y hệt LIMITS của solve_clip.py:
//   elbow (-5,155), knee (-5,150), wrist (0,75), ankle (55,145),
//   shoulder (0,180), hip (40,180) — độ, đo từ vị trí FK (cùng công thức
//   audit_angles: flexion = 180 - góc giữa 2 đoạn).
// Làm mượt: Savitzky-Golay đúng spec solve_clip.py — window 7, poly 2,
// trên quaternion đã liên tục dấu (q và -q là cùng 1 phép quay), rồi
// chuẩn hoá lại. Pipeline gốc chỉ làm mượt 4 khớp ngón tay; ở đây làm mượt
// tại điểm nối trộn (mặc định) hoặc toàn clip (tuỳ chọn).
//
// Xuất BVH: clipToBVHFrames() trả frame {time, rootPos, rotations} dạng
// Euler XYZ (độ) cho js/bvh-export.js buildBVH() — buildBVH tự đổi XYZ
// sang ZXY khi viết kênh Zrotation Xrotation Yrotation (hợp đồng của
// buildBVH; xem ghi chú VIDEOMOCAP-ALLPAGES ở clipToBVHFrames). FBX: KHÔNG
// có FBX writer trong trình duyệt (xem js/bvh-export.js) — đường đổi là
// BVH -> fbx_writer.py của pipeline (~/workspace/monster-mocap/fbx_writer.py)
// hoặc mở BVH/GLB trong Blender.
// js/bvh-export.js) — đường đổi là BVH -> fbx_writer.py của pipeline
// (~/workspace/monster-mocap/fbx_writer.py) hoặc mở BVH/GLB trong Blender.

import { eulerToQuatOrdered, quatMultiply, quatNormalize, quatToEulerXYZ } from './clip-tracks.js';

// ---------- khung xương chuẩn 31 khớp (đo thật từ MonsterWalk.bvh) ----------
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

// Offset nghỉ (m) đo thật từ MonsterWalk.bvh — offset của khớp = vector từ
// khớp cha tới khớp này khi đứng thẳng (T-pose). Hips = gốc (0,0,0).
export const CANONICAL_OFFSETS = {
  Hips: [0, 0, 0],
  LHipJoint: [0.10839, 0, 0], LeftUpLeg: [0, 0, 0], LeftLeg: [0, -0.38988, 0],
  LeftFoot: [0, -0.36614, 0], LeftToeBase: [0, 0, 0.15788],
  RHipJoint: [-0.10839, 0, 0], RightUpLeg: [0, 0, 0], RightLeg: [0, -0.39041, 0],
  RightFoot: [0, -0.37815, 0], RightToeBase: [0, 0, 0.16745],
  LowerBack: [0, 0, 0], Spine: [0, 0.23884, 0], Spine1: [0, 0.23884, 0],
  Neck: [0, 0.08578, 0], Neck1: [0, 0.05147, 0], Head: [0, 0.03431, 0],
  LeftShoulder: [0.16562, 0, 0], LeftArm: [0, 0, 0], LeftForeArm: [0.25824, 0, 0],
  LeftHand: [0.23535, 0, 0], LeftFingerBase: [0.08439, 0, 0],
  LeftHandIndex1: [0.05, 0, 0], LThumb: [-0.0343, 0, 0.05176],
  RightShoulder: [-0.16562, 0, 0], RightArm: [0, 0, 0], RightForeArm: [-0.25926, 0, 0],
  RightHand: [-0.21988, 0, 0], RightFingerBase: [-0.08099, 0, 0],
  RightHandIndex1: [-0.05, 0, 0], RThumb: [0.03426, 0, 0.05171],
};

// Độ cao hông lúc đứng (m) — dùng cho clip procedural (không có rootPos
// thật). Lấy từ pipeline: hips_h = -ankle_y + 0.08, ankle ~ -0.85 m dưới
// hông -> ~0.93 m.
export const HIPS_REST_Y = 0.93;

// ---------- metadata 5 clip video-mocap đã trích (số liệu thật từ report.json) ----------
// File BVH/FBX KHÔNG có trong repo — trang này không tự trích video và
// không copy file vào repo. User tải file .bvh lên (nút "Tải BVH lên" ở
// mỗi clip) hoặc lấy clip từ trang Studio/Batch. Số liệu dưới đây chỉ để
// chọn clip và đối chiếu sau khi tải lên.
export const VIDEO_MOCAP_CLIPS = [
  { id: 'monster-walk', name: 'MonsterWalk', kind: 'walk', frames: 144, fps: 24,
    durationSec: 5.96, heightM: 1.505, auditFlags: 0, angularSpikes: 0,
    file: 'monster-mocap/walk_real/MonsterWalk.bvh',
    note: 'Đi bộ thật (video a707), 144/144 frame nhận diện, mean presence 0.997' },
  { id: 'monster-idle', name: 'MonsterIdle', kind: 'idle', frames: 144, fps: 24,
    durationSec: 5.96, heightM: 1.496, auditFlags: 0, angularSpikes: 0,
    file: 'monster-mocap/idle/MonsterIdle.bvh',
    note: 'Đứng yên (video quái AI), 144/144 frame nhận diện' },
  { id: 'monster-attack', name: 'MonsterAttack', kind: 'attack', frames: 144, fps: 24,
    durationSec: 5.96, heightM: 1.463, auditFlags: 3, angularSpikes: 0,
    file: 'monster-mocap/attack/MonsterAttack.bvh',
    note: 'Tấn công (video quái AI) — CÓ 3 cờ kiểm gốc (wrist/ankle vượt giới hạn)' },
  { id: 'monster-walk-ai', name: 'MonsterWalkAI', kind: 'walk', frames: 144, fps: 24,
    durationSec: 5.96, heightM: 1.418, auditFlags: 0, angularSpikes: 0,
    file: 'monster-mocap/walk_ai/MonsterWalkAI.bvh',
    note: 'Đi bộ (video quái AI), 144/144 frame nhận diện' },
  { id: 'monk-form', name: 'MonkForm', kind: 'form', frames: 240, fps: 24,
    durationSec: 9.96, heightM: 1.492, auditFlags: 16, angularSpikes: 0,
    file: 'monk-form-mocap/MonkForm.bvh',
    note: 'Múa quyền (video người thật 10 s) — CÓ 16 cờ kiểm gốc, chủ yếu wrist/ankle' },
];

// ---------- giới hạn góc kiểm khớp (LIMITS của solve_clip.py) ----------
export const JOINT_LIMITS = {
  elbow_L: [-5, 155], elbow_R: [-5, 155],
  knee_L: [-5, 150], knee_R: [-5, 150],
  wrist_L: [0, 75], wrist_R: [0, 75],
  ankle_L: [55, 145], ankle_R: [55, 145],
  shoulder_L: [0, 180], shoulder_R: [0, 180],
  hip_L: [40, 180], hip_R: [40, 180],
};

// Trộn theo khớp: thân trên lấy A, thân dưới lấy B (mặc định tỉ lệ 100%).
export const UPPER_BONES = ['LowerBack', 'Spine', 'Spine1', 'Neck', 'Neck1', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftFingerBase',
  'LeftHandIndex1', 'LThumb',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'RightFingerBase',
  'RightHandIndex1', 'RThumb'];
export const LOWER_BONES = ['Hips', 'LHipJoint', 'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'LeftToeBase', 'RHipJoint', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];

// Khớp giữa (middle joint) của mỗi góc kiểm — khớp mà bước "Tự sửa" xoay
// về tư thế nghỉ khi góc đó vượt giới hạn.
export const FLAG_BONE = {
  elbow_L: 'LeftForeArm', elbow_R: 'RightForeArm',
  knee_L: 'LeftLeg', knee_R: 'RightLeg',
  wrist_L: 'LeftHand', wrist_R: 'RightHand',
  ankle_L: 'LeftFoot', ankle_R: 'RightFoot',
  shoulder_L: 'LeftArm', shoulder_R: 'RightArm',
  hip_L: 'LeftUpLeg', hip_R: 'RightUpLeg',
};

// Map khớp procedural (js/packs.js KIND_TRACKS) -> khớp chuẩn 31.
// Khóa không có ở đây (quadruped: arm2L, frontLegL, tail, wingL...) bị bỏ
// qua — mixer chỉ trộn khung người 31 khớp, không trộn clip thú 4 chân.
export const PROC_BONE_MAP = {
  hips: 'Hips', spine: 'Spine', spine1: 'Spine1', chest: 'Spine1',
  neck: 'Neck', head: 'Head',
  armL: 'LeftArm', armR: 'RightArm',
  foreArmL: 'LeftForeArm', foreArmR: 'RightForeArm',
  handL: 'LeftHand', handR: 'RightHand',
  legL: 'LeftUpLeg', legR: 'RightUpLeg',
  calfL: 'LeftLeg', calfR: 'RightLeg',
  footL: 'LeftFoot', footR: 'RightFoot',
};

const IDENTITY_QUAT = [0, 0, 0, 1];
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// ---------- toán quaternion (dùng chung với clip-tracks.js) ----------
export function quatSlerp(a, b, t) {
  let [ax, ay, az, aw] = a;
  let [bx, by, bz, bw] = b;
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; dot = -dot; }
  if (dot > 0.9995) {
    return quatNormalize([ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t, aw + (bw - aw) * t]);
  }
  const theta = Math.acos(Math.min(1, dot));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return [ax * wa + bx * wb, ay * wa + by * wb, az * wa + bz * wb, aw * wa + bw * wb];
}

export function quatAngleDeg(a, b) {
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(dot) * RAD2DEG;
}

export function quatRotateVec(q, v) {
  // v' = q * v * q^-1 (q đơn vị, [x,y,z,w]).
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

// Quaternion -> Euler ZXY (độ), ngược của eulerToQuatOrdered(..., ['z','x','y'])
// mà BVH dùng (kênh Zrotation Xrotation Yrotation). R = Rz * Rx * Ry.
export function quatToEulerZXY(q) {
  const [x, y, z, w] = quatNormalize(q);
  const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z);
  const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
  const sx = Math.max(-1, Math.min(1, r21));
  const ex = Math.asin(sx);
  const cx = Math.cos(ex);
  let ey, ez;
  if (Math.abs(cx) > 1e-6) {
    ey = Math.atan2(-r20, r22);
    ez = Math.atan2(-r01, r11);
  } else {
    // Gimbal lock (x = ±90°): đặt z = 0, y từ R02/R00.
    ey = Math.atan2(r02, r00);
    ez = 0;
  }
  return [ex * RAD2DEG, ey * RAD2DEG, ez * RAD2DEG];
}

// ---------- tạo clip nội bộ ----------
function emptyClip(name, source, frames, fps) {
  const quats = {};
  for (const b of JOINT_ORDER) quats[b] = new Float32Array(frames * 4);
  for (const b of JOINT_ORDER) {
    for (let f = 0; f < frames; f++) quats[b][f * 4 + 3] = 1;
  }
  return {
    name, source, fps, frameTime: 1 / fps, frames,
    bones: [...JOINT_ORDER], parents: { ...PARENT }, offsets: { ...CANONICAL_OFFSETS },
    rootPos: new Float64Array(frames * 3), quats, warnings: [],
  };
}

function setQuat(clip, bone, frame, q) {
  const arr = clip.quats[bone];
  const nq = quatNormalize(q);
  arr[frame * 4] = nq[0]; arr[frame * 4 + 1] = nq[1];
  arr[frame * 4 + 2] = nq[2]; arr[frame * 4 + 3] = nq[3];
}

function getQuat(clip, bone, frame) {
  const arr = clip.quats[bone];
  const f = Math.max(0, Math.min(clip.frames - 1, frame));
  return [arr[f * 4], arr[f * 4 + 1], arr[f * 4 + 2], arr[f * 4 + 3]];
}

// parseBVH() (js/mocap-bvh.js) -> clip nội bộ. Khớp nào không có trong
// file tải lên giữ tư thế nghỉ và ghi vào warnings (không crash).
export function bvhToClip(parsed, name) {
  const anim = parsed?.animations?.[0];
  if (!anim || !Array.isArray(anim.tracks)) throw new Error('bvhToClip: parsed BVH không có animation/track');
  const frames = anim.tracks.length ? anim.tracks[0].times.length : 0;
  if (frames < 2) throw new Error('bvhToClip: BVH có ít hơn 2 frame');
  const dt = anim.tracks[0].times[1] - anim.tracks[0].times[0];
  const fps = dt > 0 ? Math.round(1 / dt) : 24;
  const clip = emptyClip(name || parsed.fileName || 'BVH', 'bvh', frames, fps);
  const trackByName = new Map(anim.tracks.map((t) => [t.name, t]));
  const missing = [];
  for (const bone of JOINT_ORDER) {
    const tr = trackByName.get(`${bone}.quaternion`);
    if (!tr) { missing.push(bone); continue; }
    for (let f = 0; f < frames; f++) {
      setQuat(clip, bone, f, [tr.values[f * 4], tr.values[f * 4 + 1], tr.values[f * 4 + 2], tr.values[f * 4 + 3]]);
    }
  }
  // Root position: track position của ROOT (thường là Hips). Nếu không có,
  // giữ hông ở HIPS_REST_Y.
  const rootName = (parsed.sourceBones && parsed.sourceBones[0]) || 'Hips';
  const posTr = trackByName.get(`${rootName}.position`);
  for (let f = 0; f < frames; f++) {
    if (posTr) {
      clip.rootPos[f * 3] = posTr.values[f * 3];
      clip.rootPos[f * 3 + 1] = posTr.values[f * 3 + 1];
      clip.rootPos[f * 3 + 2] = posTr.values[f * 3 + 2];
    } else {
      clip.rootPos[f * 3] = 0; clip.rootPos[f * 3 + 1] = HIPS_REST_Y; clip.rootPos[f * 3 + 2] = 0;
    }
  }
  if (missing.length) clip.warnings.push(`BVH thiếu ${missing.length} khớp chuẩn (giữ tư thế nghỉ): ${missing.join(', ')}`);
  return clip;
}

// generateProceduralClip() (js/packs.js) -> clip nội bộ. Track euler từng
// trục (độ) gộp thành 1 quaternion/khớp/frame theo thứ tự ZXY (giống BVH).
// Track 'hips' unit 'm' trục y là độ nảy hông -> cộng vào rootPos.y.
export function proceduralToClip(procClip) {
  if (!procClip || !Array.isArray(procClip.tracks)) throw new Error('proceduralToClip: clip procedural thiếu tracks');
  const frames = Math.max(2, procClip.frames || 24);
  const fps = procClip.fps || 24;
  const clip = emptyClip(procClip.name || procClip.id || 'Procedural', 'procedural', frames, fps);
  const sample = (tr, t) => {
    if (!tr.times.length) return 0;
    if (t <= tr.times[0]) return tr.values[0];
    if (t >= tr.times[tr.times.length - 1]) return tr.values[tr.times.length - 1];
    let i = 0;
    while (i < tr.times.length - 2 && tr.times[i + 1] < t) i++;
    const u = (t - tr.times[i]) / (tr.times[i + 1] - tr.times[i] || 1);
    return tr.values[i] + (tr.values[i + 1] - tr.values[i]) * u;
  };
  const eulerByBone = {}; // bone chuẩn -> {x,y,z}
  const ignored = new Set();
  for (const tr of procClip.tracks) {
    const bone = PROC_BONE_MAP[tr.bone];
    if (!bone) { ignored.add(tr.bone); continue; }
    if (tr.bone === 'hips' && tr.unit === 'm') continue; // xử lý riêng ở dưới
    if (!eulerByBone[bone]) eulerByBone[bone] = { x: 0, y: 0, z: 0 };
    eulerByBone[bone][tr.axis] = 0; // placeholder, gán theo thời gian ở dưới
  }
  // Track euler lưu theo (bone, axis): gom lại rồi sample từng frame.
  const tracksByBoneAxis = {};
  for (const tr of procClip.tracks) {
    const bone = PROC_BONE_MAP[tr.bone];
    if (!bone || (tr.bone === 'hips' && tr.unit === 'm')) continue;
    tracksByBoneAxis[`${bone}.${tr.axis}`] = tr;
  }
  const bobTr = procClip.tracks.find((t) => t.bone === 'hips' && t.unit === 'm');
  for (let f = 0; f < frames; f++) {
    const t = f / fps;
    for (const bone of Object.keys(eulerByBone)) {
      const e = {
        x: sample(tracksByBoneAxis[`${bone}.x`] || { times: [0], values: [0] }, t),
        y: sample(tracksByBoneAxis[`${bone}.y`] || { times: [0], values: [0] }, t),
        z: sample(tracksByBoneAxis[`${bone}.z`] || { times: [0], values: [0] }, t),
      };
      setQuat(clip, bone, f, eulerToQuatOrdered(e, ['z', 'x', 'y']));
    }
    clip.rootPos[f * 3] = 0;
    clip.rootPos[f * 3 + 1] = HIPS_REST_Y + (bobTr ? sample(bobTr, t) : 0);
    clip.rootPos[f * 3 + 2] = 0;
  }
  if (ignored.size) clip.warnings.push(`Bỏ qua ${ignored.size} khớp procedural không thuộc khung người 31: ${[...ignored].join(', ')}`);
  return clip;
}

// ---------- lấy mẫu / resample ----------
// Lấy mẫu clip tại thời gian t (giây): slerp quaternion, lerp rootPos.
// Ngoài khoảng clip: giữ frame đầu/cuối (không lặp).
export function sampleClipAt(clip, t) {
  const f = Math.max(0, Math.min(clip.frames - 1, t * clip.fps));
  const f0 = Math.floor(f);
  const f1 = Math.min(clip.frames - 1, f0 + 1);
  const u = f - f0;
  const quats = {};
  for (const bone of JOINT_ORDER) {
    quats[bone] = u === 0 ? getQuat(clip, bone, f0) : quatSlerp(getQuat(clip, bone, f0), getQuat(clip, bone, f1), u);
  }
  const rp0 = [clip.rootPos[f0 * 3], clip.rootPos[f0 * 3 + 1], clip.rootPos[f0 * 3 + 2]];
  const rp1 = [clip.rootPos[f1 * 3], clip.rootPos[f1 * 3 + 1], clip.rootPos[f1 * 3 + 2]];
  const rootPos = [rp0[0] + (rp1[0] - rp0[0]) * u, rp0[1] + (rp1[1] - rp0[1]) * u, rp0[2] + (rp1[2] - rp0[2]) * u];
  return { quats, rootPos };
}

export function resampleClip(clip, fps = 24) {
  const duration = (clip.frames - 1) / clip.fps;
  const frames = Math.max(2, Math.round(duration * fps) + 1);
  const out = emptyClip(clip.name, clip.source, frames, fps);
  out.warnings = [...(clip.warnings || [])];
  for (let f = 0; f < frames; f++) {
    const s = sampleClipAt(clip, f / fps);
    for (const bone of JOINT_ORDER) setQuat(out, bone, f, s.quats[bone]);
    out.rootPos[f * 3] = s.rootPos[0]; out.rootPos[f * 3 + 1] = s.rootPos[1]; out.rootPos[f * 3 + 2] = s.rootPos[2];
  }
  return out;
}

// ---------- Savitzky-Golay (window 7, poly 2) trên quaternion ----------
// Hệ số làm mượt Savitzky-Golay cửa sổ 7, đa thức 2 (cùng spec
// solve_clip.py: savgol_filter(q, 7, 2, axis=0)):
//   [-2, 3, 6, 7, 6, 3, -2] / 21
// Áp dụng trên quaternion đã liên tục dấu, rồi chuẩn hoá lại (giống
// pipeline: đổi dấu q[f] khi dot(q[f], q[f-1]) < 0 rồi mới lọc).
export const SAVGOL7 = [-2, 3, 6, 7, 6, 3, -2];
export const SAVGOL7_NORM = 21;

export function savgolSmoothQuats(quats, frames) {
  // quats: Float32Array(frames*4). Trả mảng mới đã làm mượt (padding phản
  // chiếu ở 2 đầu để không co clip).
  const out = new Float32Array(frames * 4);
  const at = (f) => {
    const ff = f < 0 ? -f : (f >= frames ? 2 * (frames - 1) - f : f);
    return [quats[ff * 4], quats[ff * 4 + 1], quats[ff * 4 + 2], quats[ff * 4 + 3]];
  };
  // Liên tục dấu trước khi lọc.
  const cont = new Float32Array(frames * 4);
  for (let f = 0; f < frames; f++) {
    let q = at(f);
    if (f > 0) {
      const prev = [cont[(f - 1) * 4], cont[(f - 1) * 4 + 1], cont[(f - 1) * 4 + 2], cont[(f - 1) * 4 + 3]];
      const dot = q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3];
      if (dot < 0) q = [-q[0], -q[1], -q[2], -q[3]];
    }
    cont[f * 4] = q[0]; cont[f * 4 + 1] = q[1]; cont[f * 4 + 2] = q[2]; cont[f * 4 + 3] = q[3];
  }
  const cat = (f) => {
    const ff = f < 0 ? -f : (f >= frames ? 2 * (frames - 1) - f : f);
    return [cont[ff * 4], cont[ff * 4 + 1], cont[ff * 4 + 2], cont[ff * 4 + 3]];
  };
  for (let f = 0; f < frames; f++) {
    const acc = [0, 0, 0, 0];
    for (let k = -3; k <= 3; k++) {
      const q = cat(f + k);
      const c = SAVGOL7[k + 3] / SAVGOL7_NORM;
      acc[0] += q[0] * c; acc[1] += q[1] * c; acc[2] += q[2] * c; acc[3] += q[3] * c;
    }
    const nq = quatNormalize(acc);
    out[f * 4] = nq[0]; out[f * 4 + 1] = nq[1]; out[f * 4 + 2] = nq[2]; out[f * 4 + 3] = nq[3];
  }
  return out;
}

function savgolSmoothRootPos(rootPos, frames) {
  const out = new Float64Array(frames * 3);
  const at = (f, axis) => {
    const ff = f < 0 ? -f : (f >= frames ? 2 * (frames - 1) - f : f);
    return rootPos[ff * 3 + axis];
  };
  for (let f = 0; f < frames; f++) {
    for (let a = 0; a < 3; a++) {
      let acc = 0;
      for (let k = -3; k <= 3; k++) acc += at(f + k, a) * SAVGOL7[k + 3] / SAVGOL7_NORM;
      out[f * 3 + a] = acc;
    }
  }
  return out;
}

// Làm mượt toàn clip (tất cả khớp + rootPos) bằng Savitzky-Golay 7/2.
export function smoothClip(clip) {
  const out = cloneClip(clip);
  for (const bone of JOINT_ORDER) out.quats[bone] = savgolSmoothQuats(clip.quats[bone], clip.frames);
  out.rootPos = savgolSmoothRootPos(clip.rootPos, clip.frames);
  return out;
}

export function cloneClip(clip) {
  const out = emptyClip(clip.name, clip.source, clip.frames, clip.fps);
  out.warnings = [...(clip.warnings || [])];
  for (const bone of JOINT_ORDER) out.quats[bone] = new Float32Array(clip.quats[bone]);
  out.rootPos = new Float64Array(clip.rootPos);
  return out;
}

// ---------- trộn ----------
function smoothstep(u) {
  const c = Math.max(0, Math.min(1, u));
  return c * c * (3 - 2 * c);
}

// Trộn theo thời gian: A chạy trước, chuyển dần sang B trong blendFrames
// frame, rồi B chạy tiếp. Tỉ lệ ratio (0-100): trọng số cuối của B —
// ratio=100 là chuyển hẳn sang B; ratio=50 là sau điểm nối giữ 50% tư
// thế cuối của A trộn với B. Độ dài = lenA + lenB - blendFrames.
export function mixTime(clipA, clipB, { blendFrames = 30, ratio = 100 } = {}) {
  const A = resampleClip(clipA, 24);
  const B = resampleClip(clipB, 24);
  const blend = Math.max(1, Math.min(blendFrames | 0, A.frames - 1, B.frames - 1));
  const r = Math.max(0, Math.min(100, ratio)) / 100;
  const outLen = A.frames + B.frames - blend;
  const out = emptyClip(`${A.name}+${B.name}`, 'mixed', outLen, 24);
  const seamCenter = A.frames - 1; // frame cuối của A trong clip trộn (trước khi B chiếm hẳn)
  const lastA = sampleClipAt(A, (A.frames - 1) / A.fps);
  for (let f = 0; f < outLen; f++) {
    let s;
    if (f < A.frames - blend) {
      s = sampleClipAt(A, f / 24);
    } else if (f < A.frames) {
      const w = smoothstep((f - (A.frames - blend)) / blend) * r;
      const sa = sampleClipAt(A, f / 24);
      const sb = sampleClipAt(B, (f - (A.frames - blend)) / 24);
      s = { rootPos: [0, 0, 0], quats: {} };
      for (let a = 0; a < 3; a++) s.rootPos[a] = sa.rootPos[a] + (sb.rootPos[a] - sa.rootPos[a]) * w;
      for (const bone of JOINT_ORDER) s.quats[bone] = quatSlerp(sa.quats[bone], sb.quats[bone], w);
    } else {
      const sb = sampleClipAt(B, (f - (A.frames - blend)) / 24);
      s = { rootPos: [0, 0, 0], quats: {} };
      for (let a = 0; a < 3; a++) s.rootPos[a] = lastA.rootPos[a] + (sb.rootPos[a] - lastA.rootPos[a]) * r;
      for (const bone of JOINT_ORDER) s.quats[bone] = quatSlerp(lastA.quats[bone], sb.quats[bone], r);
    }
    for (const bone of JOINT_ORDER) setQuat(out, bone, f, s.quats[bone]);
    out.rootPos[f * 3] = s.rootPos[0]; out.rootPos[f * 3 + 1] = s.rootPos[1]; out.rootPos[f * 3 + 2] = s.rootPos[2];
  }
  // Làm mượt Savitzky-Golay 7/2 tại điểm nối: chỉ trộn bản đã lọc vào
  // trong cửa sổ quanh điểm nối (trọng số tam giác, đỉnh tại điểm nối),
  // phần còn lại của clip giữ nguyên.
  const smooth = smoothClip(out);
  const half = blend / 2 + 7;
  const c0 = Math.max(0, Math.floor(seamCenter - half));
  const c1 = Math.min(outLen - 1, Math.ceil(seamCenter + half));
  for (let f = c0; f <= c1; f++) {
    const w = Math.max(0, 1 - Math.abs(f - seamCenter) / (half + 1));
    for (const bone of JOINT_ORDER) {
      setQuat(out, bone, f, quatSlerp(getQuat(out, bone, f), getQuat(smooth, bone, f), w));
    }
    for (let a = 0; a < 3; a++) {
      out.rootPos[f * 3 + a] = out.rootPos[f * 3 + a] + (smooth.rootPos[f * 3 + a] - out.rootPos[f * 3 + a]) * w;
    }
  }
  out.seam = { center: seamCenter, blendFrames: blend, ratio: r };
  return out;
}

// Trộn theo khớp: thân trên lấy A, thân dưới lấy B. Tỉ lệ ratio (0-100):
// khớp thân trên = slerp(B, A, r), thân dưới = slerp(A, B, r), rootPos =
// lerp(A, B, r) — ratio=100 là chia đúng như mô tả; ratio=50 là nửa-nửa
// khắp cơ thể. Độ dài = clip dài hơn (clip ngắn giữ frame cuối).
export function mixJoints(clipA, clipB, { ratio = 100 } = {}) {
  const A = resampleClip(clipA, 24);
  const B = resampleClip(clipB, 24);
  const r = Math.max(0, Math.min(100, ratio)) / 100;
  const outLen = Math.max(A.frames, B.frames);
  const out = emptyClip(`${A.name}+${B.name}`, 'mixed', outLen, 24);
  const upperSet = new Set(UPPER_BONES);
  for (let f = 0; f < outLen; f++) {
    const sa = sampleClipAt(A, f / 24);
    const sb = sampleClipAt(B, f / 24);
    for (const bone of JOINT_ORDER) {
      const q = upperSet.has(bone)
        ? quatSlerp(sb.quats[bone], sa.quats[bone], r)
        : quatSlerp(sa.quats[bone], sb.quats[bone], r);
      setQuat(out, bone, f, q);
    }
    for (let a = 0; a < 3; a++) out.rootPos[f * 3 + a] = sa.rootPos[a] + (sb.rootPos[a] - sa.rootPos[a]) * r;
  }
  out.seam = null;
  return out;
}

// ---------- FK + kiểm khớp ----------
// Vị trí thế giới từng khớp tại 1 frame: pos(child) = pos(parent) +
// Q(parent) * offset — cùng quy ước build_rest_offsets của solve_clip.py.
export function fkPositions(clip, frame) {
  const worldQ = {};
  const pos = {};
  for (const bone of JOINT_ORDER) {
    const parent = PARENT[bone];
    const localQ = getQuat(clip, bone, frame);
    if (!parent) {
      worldQ[bone] = localQ;
      pos[bone] = [clip.rootPos[frame * 3], clip.rootPos[frame * 3 + 1], clip.rootPos[frame * 3 + 2]];
    } else {
      worldQ[bone] = quatMultiply(worldQ[parent], localQ);
      const off = quatRotateVec(worldQ[parent], clip.offsets[bone]);
      pos[bone] = [pos[parent][0] + off[0], pos[parent][1] + off[1], pos[parent][2] + off[2]];
    }
  }
  return pos;
}

function vecSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vecLen(v) { return Math.hypot(v[0], v[1], v[2]) || 1; }
function angleBetween(a, b) {
  const dot = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (vecLen(a) * vecLen(b));
  return Math.acos(Math.max(-1, Math.min(1, dot))) * RAD2DEG;
}
function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; }

// Góc khớp 1 frame từ vị trí FK — cùng công thức audit_angles của
// solve_clip.py (flexion = 180 - góc giữa 2 đoạn; 0 = thẳng).
export function auditAnglesAt(clip, frame) {
  const p = fkPositions(clip, frame);
  const flex = (a, b, c) => 180 - angleBetween(vecSub(a, b), vecSub(c, b));
  const handC = (idx, thumb) => mid(p[idx], p[thumb]);
  const torsoUp = vecSub(mid(p.LeftShoulder, p.RightShoulder), mid(p.LeftUpLeg, p.RightUpLeg));
  return {
    elbow_L: flex(p.LeftShoulder, p.LeftForeArm, p.LeftHand),
    elbow_R: flex(p.RightShoulder, p.RightForeArm, p.RightHand),
    knee_L: flex(p.LeftUpLeg, p.LeftLeg, p.LeftFoot),
    knee_R: flex(p.RightUpLeg, p.RightLeg, p.RightFoot),
    wrist_L: 180 - angleBetween(vecSub(p.LeftForeArm, p.LeftHand), vecSub(handC('LeftHandIndex1', 'LThumb'), p.LeftHand)),
    wrist_R: 180 - angleBetween(vecSub(p.RightForeArm, p.RightHand), vecSub(handC('RightHandIndex1', 'RThumb'), p.RightHand)),
    ankle_L: angleBetween(vecSub(p.LeftLeg, p.LeftFoot), vecSub(p.LeftToeBase, p.LeftFoot)),
    ankle_R: angleBetween(vecSub(p.RightLeg, p.RightFoot), vecSub(p.RightToeBase, p.RightFoot)),
    shoulder_L: angleBetween(vecSub(p.LeftForeArm, p.LeftShoulder), torsoUp),
    shoulder_R: angleBetween(vecSub(p.RightForeArm, p.RightShoulder), torsoUp),
    hip_L: angleBetween(vecSub(p.LeftLeg, p.LeftUpLeg), torsoUp),
    hip_R: angleBetween(vecSub(p.RightLeg, p.RightUpLeg), torsoUp),
  };
}

// Kiểm toàn clip: trả {summary: {key: {min,max,mean}}, flags: [{frame, joint, value, limit}], flagCount}.
// flags chỉ tính cờ MỚI so với baseline khi truyền baselineFlags (tập
// "frame:joint" của clip gốc) — xem auditClip(..., {baseline}).
export function auditClip(clip, { baseline = null } = {}) {
  const summary = {};
  for (const key of Object.keys(JOINT_LIMITS)) summary[key] = { min: Infinity, max: -Infinity, sum: 0, n: 0 };
  const flags = [];
  for (let f = 0; f < clip.frames; f++) {
    const a = auditAnglesAt(clip, f);
    for (const [key, [lo, hi]] of Object.entries(JOINT_LIMITS)) {
      const v = a[key];
      if (!Number.isFinite(v)) continue;
      const s = summary[key];
      s.min = Math.min(s.min, v); s.max = Math.max(s.max, v); s.sum += v; s.n++;
      if (v < lo || v > hi) {
        flags.push({ frame: f, joint: key, value: +v.toFixed(1), limit: [lo, hi] });
      }
    }
  }
  for (const key of Object.keys(summary)) {
    const s = summary[key];
    summary[key] = { min: +(s.min === Infinity ? 0 : s.min).toFixed(1), max: +(s.max === -Infinity ? 0 : s.max).toFixed(1), mean: +(s.n ? s.sum / s.n : 0).toFixed(1) };
  }
  let newFlags = flags;
  if (baseline) {
    const base = new Set(baseline.map((fl) => `${fl.frame}:${fl.joint}`));
    // Cờ "mới do trộn" = cờ ở frame/khớp mà clip gốc (cùng frame) không có.
    // Vì clip trộn dài hơn clip gốc, so theo khớp + frame tương đối: cờ ở
    // frame f được coi là kế thừa nếu clip gốc có cờ cùng khớp ở frame f
    // (vùng A) hoặc frame f - lenA + blend (vùng B) — trang truyền baseline
    // đã gộp cả 2 phía; ở đây chỉ lọc theo "khớp:frame" đã cho.
    newFlags = flags.filter((fl) => !base.has(`${fl.frame}:${fl.joint}`));
  }
  return { summary, flags, newFlags, flagCount: flags.length, newFlagCount: newFlags.length };
}

// Bước góc trung bình quanh điểm nối (độ/frame) — đo "giật" tại điểm nối.
// Tính trên mọi khớp: góc giữa quaternion frame f và f+1, trung bình.
export function seamStep(clip, center, halfWindow = 12) {
  const c0 = Math.max(0, center - halfWindow);
  const c1 = Math.min(clip.frames - 2, center + halfWindow);
  let sum = 0, n = 0, max = 0;
  for (let f = c0; f <= c1; f++) {
    for (const bone of JOINT_ORDER) {
      const d = quatAngleDeg(getQuat(clip, bone, f), getQuat(clip, bone, f + 1));
      sum += d; n++; if (d > max) max = d;
    }
  }
  return { mean: n ? +(sum / n).toFixed(2) : 0, max: +max.toFixed(2), frames: c1 - c0 + 1 };
}

// ---------- Tự sửa tối thiểu (bước sửa của riêng trang này) ----------
// Với mỗi cờ (frame, khớp): xoay khớp giữa về tư thế nghỉ (slerp về
// identity, thử 0.35 rồi 0.6 / 0.85 / 1.0 cho tới khi cờ hết) rồi làm mượt
// CỤC BỘ quanh frame đó (±2 frame, trọng số nhỏ) — KHÔNG làm mượt Savitzky-
// Golay toàn track: savgol toàn track đã đo là làm cờ ankle tệ thêm
// (MonkForm f156: 151° -> 174° do overshoot tại bước chuyển nhanh của bàn
// chân), nên bước làm mượt chỉ blend lân cận và hoàn tác nếu tạo cờ mới.
// Kiểm lại sau mỗi vòng; lặp tối đa 4 vòng. Engine Rigbiendang
// (js/rigbiendang.js fixDeformation) làm việc trên 1 TƯ THẾ tĩnh (căn về
// rest) — không có API sửa clip theo frame — nên trang KHÔNG áp kết quả
// reset-pose của engine vào clip; nút "Tự sửa" vẫn gọi engine để thăm dò
// (probe) trên frame cờ nặng nhất và ghi kết quả probe vào báo cáo
// (xem tools/videomocap-mixer.html).
function auditFrameFlags(clip, frame) {
  const a = auditAnglesAt(clip, frame);
  const out = [];
  for (const [key, [lo, hi]] of Object.entries(JOINT_LIMITS)) {
    if (a[key] < lo || a[key] > hi) out.push({ frame, joint: key, value: +a[key].toFixed(1), limit: [lo, hi] });
  }
  return out;
}

export function fixClipFlags(clip, maxRounds = 4) {
  const before = auditClip(clip);
  let cur = cloneClip(clip);
  const fixedFrames = new Set();
  let roundsRun = 0;
  for (let round = 0; round < maxRounds; round++) {
    const audit = auditClip(cur);
    if (audit.flagCount === 0) break;
    roundsRun++;
    let improved = false;
    const fixedThisRound = new Map(); // bone -> [frames]
    for (const fl of audit.flags) {
      // Cờ có thể đã hết do sửa cờ khác cùng frame trước đó.
      if (!auditFrameFlags(cur, fl.frame).some((x) => x.joint === fl.joint)) continue;
      const bone = FLAG_BONE[fl.joint];
      if (!bone) continue;
      const origQ = getQuat(cur, bone, fl.frame);
      let cleared = false;
      for (const k of [0.35, 0.6, 0.85, 1.0]) {
        setQuat(cur, bone, fl.frame, quatSlerp(origQ, IDENTITY_QUAT, k));
        if (!auditFrameFlags(cur, fl.frame).some((x) => x.joint === fl.joint)) { cleared = true; break; }
      }
      if (!cleared) {
        setQuat(cur, bone, fl.frame, origQ); // hoàn tác
      } else {
        fixedFrames.add(`${fl.frame}:${fl.joint}`);
        improved = true;
        if (!fixedThisRound.has(bone)) fixedThisRound.set(bone, []);
        fixedThisRound.get(bone).push(fl.frame);
      }
    }
    if (!improved) break;
    // Làm mượt cục bộ quanh frame vừa sửa: blend ±2 frame về giá trị đã
    // sửa (trọng số 0.5 / 0.25) để không giật 1 frame. Nếu blend tạo thêm
    // cờ trong vùng lân cận thì hoàn tác riêng khớp đó.
    const snapshot = cloneClip(cur);
    for (const [bone, frames] of fixedThisRound) {
      const lo = Math.max(0, Math.min(...frames) - 3);
      const hi = Math.min(cur.frames - 1, Math.max(...frames) + 3);
      const countIn = (c) => auditClip(c).flags.filter((x) => x.frame >= lo && x.frame <= hi).length;
      const beforeBlend = countIn(snapshot);
      for (const f of frames) {
        for (const [df, w] of [[-2, 0.25], [-1, 0.5], [1, 0.5], [2, 0.25]]) {
          const g = f + df;
          if (g < 0 || g >= cur.frames) continue;
          setQuat(cur, bone, g, quatSlerp(getQuat(cur, bone, g), getQuat(cur, bone, f), w));
        }
      }
      if (countIn(cur) > beforeBlend) cur.quats[bone] = snapshot.quats[bone];
    }
  }
  const afterAudit = auditClip(cur);
  return {
    clip: cur,
    flagsBefore: before.flagCount,
    flagsAfter: afterAudit.flagCount,
    fixed: before.flagCount - afterAudit.flagCount,
    remaining: afterAudit.flags,
    rounds: roundsRun,
    fixedFrames: fixedFrames.size,
  };
}

// ---------- xuất ----------
// Joints cho buildBVH(): vị trí nghỉ thế giới (FK với quaternion identity,
// gốc tại [0,0,0] — rootPos tuyệt đối nằm trong frame, giống BVH gốc).
export function canonicalJoints() {
  const rest = emptyClip('rest', 'procedural', 1, 24);
  const pos = fkPositions(rest, 0);
  return JOINT_ORDER.map((name) => ({
    name, parent: PARENT[name], position: [pos[name][0], pos[name][1], pos[name][2]],
  }));
}

// Frames cho buildBVH(joints, frames): rotations là Euler XYZ (độ).
// VIDEOMOCAP-ALLPAGES 2026-12-01: trước đây trả Euler ZXY vì tưởng buildBVH
// nhận ZXY — nhưng hợp đồng của buildBVH là nhận Euler XYZ (nó tự đổi sang
// ZXY khi viết file); trả ZXY vào đó làm buildBVH đổi NHẦM lần nữa, lệch
// khớp tới ~82° đo trên clip video-mocap. Giờ trả XYZ, buildBVH đổi 1 lần.
export function clipToBVHFrames(clip) {
  const frames = [];
  for (let f = 0; f < clip.frames; f++) {
    const rotations = {};
    for (const bone of JOINT_ORDER) {
      const [x, y, z] = quatToEulerXYZ(getQuat(clip, bone, f));
      rotations[bone] = [x, y, z];
    }
    frames.push({
      time: f * clip.frameTime,
      rootPos: [clip.rootPos[f * 3], clip.rootPos[f * 3 + 1], clip.rootPos[f * 3 + 2]],
      rotations,
    });
  }
  return { frames, dt: clip.frameTime };
}

export function describeClip(clip) {
  return `${clip.name} — ${clip.frames} frame, ${clip.fps} fps, ${(clip.frames / clip.fps).toFixed(2)} s, nguồn ${clip.source === 'bvh' ? 'BVH video-mocap' : clip.source === 'procedural' ? 'procedural (packs.json)' : 'trộn'}`;
}
