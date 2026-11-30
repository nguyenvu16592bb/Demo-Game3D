// mocap-clip-library.js — Mocap Clip Library: danh mục + logic thuần (không DOM, không THREE).
// Chạy được cả trong Node (test) lẫn trình duyệt (trang tools/mocap-clip-library.html).
//
// Danh mục 17 clip — số liệu ĐỌC TỪ FILE THẬT, không bịa:
//  * 5 clip video-mocap: ~/workspace/monk-form-mocap/report.json (MonkForm)
//    + ~/workspace/monster-mocap/{walk_real,idle,attack,walk_ai}/report.json
//    (MonsterWalk / MonsterIdle / MonsterAttack / MonsterWalkAI).
//    File FBX/BVH của 5 clip này Ở NGOÀI REPO — trang chỉ lưu metadata dưới
//    đây; muốn Xem/Gắn/Tải thì user nạp file .bvh tương ứng (session-only).
//  * 12 clip CMU: ~/workspace/Demo-Game3D/data/mocap/cmu-12/index.json +
//    README.md — mocap thật của CMU Graphics Lab (mocap.cs.cmu.edu), KHÔNG
//    phải trích từ video của user. File BVH đã có trong repo, trang fetch
//    trực tiếp được.
// Skeleton tất cả 17 clip: CMU 31 khớp.
//
// Giới hạn thật (ghi cả trên trang + DOCS.md):
//  * Trình duyệt KHÔNG xuất FBX trực tiếp: trong repo không có thư mục
//    js/exporter/ và không có FBX writer nào; js/bvh-export.js ghi rõ điều
//    này. Đổi BVH -> FBX bằng script Python fbx_writer.py (hàm write_fbx,
//    dùng trong ~/workspace/monster-mocap/solve_clip.py) hoặc import BVH vào
//    Blender rồi xuất FBX.
//  * js/bvh-export.js (buildBVH) chỉ xuất clip dạng 7-key của repo
//    (hips/spine/armL/armR/legL/legR/head) — BVH xuất ra chỉ animate 7 khớp
//    chính, KHÔNG phải bản sao 31 khớp của BVH gốc. Vì vậy trang có 2 nút
//    BVH riêng: "Tải BVH gốc" (đúng từng byte file nguồn, đủ 31 khớp) và
//    "Tải BVH đã gắn" (buildBVH sau retarget, 7 khớp chính).
//  * Clip CMU không có mean presence / audit cờ kiểu MediaPipe (không phải
//    trích từ video): presence = null, flags = [] kèm ghi chú.

import { parseBVH, bvhBoneToRole } from './mocap-bvh.js';
import { importMocap } from './mocap-import.js';
import { autoMap } from './mapping.js';
import { procClipToBVHFrames, buildBVH } from './bvh-export.js';

// ---------- nhãn khớp tiếng Việt cho cờ kiểm ----------
export const JOINT_LABELS = {
  wrist_L: 'Cổ tay trái', wrist_R: 'Cổ tay phải',
  ankle_L: 'Cổ chân trái', ankle_R: 'Cổ chân phải',
  elbow_L: 'Khuỷu trái', elbow_R: 'Khuỷu phải',
  knee_L: 'Gối trái', knee_R: 'Gối phải',
  shoulder_L: 'Vai trái', shoulder_R: 'Vai phải',
  hip_L: 'Hông trái', hip_R: 'Hông phải',
};
export function jointLabel(joint) { return JOINT_LABELS[joint] || joint; }

// ---------- 5 clip video-mocap (metadata từ report.json thật) ----------
export const VIDEO_CLIPS = [
  {
    id: 'video-monkform', name: 'MonkForm — Múa quyền Thiếu Lâm',
    source: 'video', sourceLabel: 'Video của user',
    sourceVideo: 'Video user gửi — múa quyền Thiếu Lâm (người thật, 10 s)',
    sourceFile: 'ba13cb1932e32c2d77f6095263c99aecf055081c1964f9523d6454c759665beb.mp4',
    bvhFile: 'MonkForm.bvh', localDir: '~/workspace/monk-form-mocap/',
    frames: 240, fps: 24, seconds: 10.0, skeleton: 'CMU 31',
    presence: 0.9971986845436722, heightM: 1.492, inRepo: false, bvhPath: null,
    flags: [
      { frame: 146, timeS: 6.083, joint: 'wrist_R', valueDeg: 75.5, limit: [0, 75] },
      { frame: 155, timeS: 6.458, joint: 'ankle_L', valueDeg: 151.4, limit: [55, 145] },
      { frame: 156, timeS: 6.5, joint: 'ankle_L', valueDeg: 152.9, limit: [55, 145] },
      { frame: 174, timeS: 7.25, joint: 'ankle_L', valueDeg: 148.2, limit: [55, 145] },
      { frame: 175, timeS: 7.292, joint: 'ankle_L', valueDeg: 159.0, limit: [55, 145] },
      { frame: 176, timeS: 7.333, joint: 'ankle_L', valueDeg: 166.4, limit: [55, 145] },
      { frame: 177, timeS: 7.375, joint: 'ankle_L', valueDeg: 162.3, limit: [55, 145] },
      { frame: 178, timeS: 7.417, joint: 'ankle_L', valueDeg: 151.6, limit: [55, 145] },
      { frame: 158, timeS: 6.583, joint: 'ankle_R', valueDeg: 147.2, limit: [55, 145] },
      { frame: 159, timeS: 6.625, joint: 'ankle_R', valueDeg: 154.0, limit: [55, 145] },
      { frame: 160, timeS: 6.667, joint: 'ankle_R', valueDeg: 156.5, limit: [55, 145] },
      { frame: 161, timeS: 6.708, joint: 'ankle_R', valueDeg: 153.7, limit: [55, 145] },
      { frame: 162, timeS: 6.75, joint: 'ankle_R', valueDeg: 147.8, limit: [55, 145] },
      { frame: 172, timeS: 7.167, joint: 'ankle_R', valueDeg: 146.7, limit: [55, 145] },
      { frame: 173, timeS: 7.208, joint: 'ankle_R', valueDeg: 147.5, limit: [55, 145] },
      { frame: 174, timeS: 7.25, joint: 'ankle_R', valueDeg: 146.0, limit: [55, 145] },
    ],
    flagNote: '15 cờ cổ chân lúc xoay người là động tác thật (xoay + gập cổ chân), không phải lỗi tracking; 1 cờ cổ tay phải frame 146 vượt giới hạn 0,5°.',
    audit: {
      elbow_L: { min: 24.1, max: 83.8, mean: 51.7 }, elbow_R: { min: 23.1, max: 102.6, mean: 59.4 },
      knee_L: { min: 1.2, max: 74.9, mean: 25.3 }, knee_R: { min: 15.3, max: 40.0, mean: 21.6 },
      wrist_L: { min: 0.8, max: 54.1, mean: 12.4 }, wrist_R: { min: 1.0, max: 75.5, mean: 18.3 },
      ankle_L: { min: 102.2, max: 166.4, mean: 114.0 }, ankle_R: { min: 97.3, max: 156.5, mean: 112.3 },
      shoulder_L: { min: 86.1, max: 171.8, mean: 124.5 }, shoulder_R: { min: 99.3, max: 165.1, mean: 129.0 },
      hip_L: { min: 98.0, max: 178.4, mean: 156.8 }, hip_R: { min: 131.8, max: 177.0, mean: 160.4 },
    },
  },
  {
    id: 'video-monster-walk', name: 'MonsterWalk — Đi bộ (mocap thật a707)',
    source: 'video', sourceLabel: 'Video của user',
    sourceVideo: 'Video đi bộ mocap thật a707 (người thật đi bộ, 6 s)',
    sourceFile: 'a707_walk_real (video đi bộ mocap thật)',
    bvhFile: 'MonsterWalk.bvh', localDir: '~/workspace/monster-mocap/walk_real/',
    frames: 144, fps: 24, seconds: 6.0, skeleton: 'CMU 31',
    presence: 0.9969833019732024, heightM: 1.505, inRepo: false, bvhPath: null,
    flags: [], flagNote: 'Không có cờ kiểm khớp nào.',
    audit: {
      elbow_L: { min: 24.3, max: 40.4, mean: 31.4 }, elbow_R: { min: 12.9, max: 30.3, mean: 19.8 },
      knee_L: { min: 1.5, max: 36.0, mean: 10.6 }, knee_R: { min: 1.4, max: 45.7, mean: 19.3 },
      wrist_L: { min: 2.1, max: 9.9, mean: 6.2 }, wrist_R: { min: 15.0, max: 29.9, mean: 22.0 },
      ankle_L: { min: 99.3, max: 119.7, mean: 110.0 }, ankle_R: { min: 96.1, max: 116.7, mean: 108.7 },
      shoulder_L: { min: 166.6, max: 179.1, mean: 171.1 }, shoulder_R: { min: 154.5, max: 166.1, mean: 159.3 },
      hip_L: { min: 162.5, max: 176.7, mean: 170.2 }, hip_R: { min: 147.7, max: 177.1, mean: 165.5 },
    },
  },
  {
    id: 'video-monster-idle', name: 'MonsterIdle — Đứng yên (quái AI)',
    source: 'video', sourceLabel: 'Video của user',
    sourceVideo: 'Video quái AI đứng yên (idle_ai, 6 s)',
    sourceFile: 'idle_ai (video quái AI)',
    bvhFile: 'MonsterIdle.bvh', localDir: '~/workspace/monster-mocap/idle/',
    frames: 144, fps: 24, seconds: 6.0, skeleton: 'CMU 31',
    presence: 0.9971775690137538, heightM: 1.496, inRepo: false, bvhPath: null,
    flags: [], flagNote: 'Không có cờ kiểm khớp nào.',
    audit: {
      elbow_L: { min: 26.8, max: 38.5, mean: 31.9 }, elbow_R: { min: 22.8, max: 56.4, mean: 34.1 },
      knee_L: { min: 6.5, max: 14.0, mean: 10.2 }, knee_R: { min: 18.9, max: 24.9, mean: 21.7 },
      wrist_L: { min: 5.6, max: 10.2, mean: 7.6 }, wrist_R: { min: 6.5, max: 23.0, mean: 14.7 },
      ankle_L: { min: 104.8, max: 119.1, mean: 110.8 }, ankle_R: { min: 107.1, max: 118.6, mean: 116.1 },
      shoulder_L: { min: 156.4, max: 178.9, mean: 169.2 }, shoulder_R: { min: 139.0, max: 157.6, mean: 149.4 },
      hip_L: { min: 156.1, max: 175.7, mean: 163.1 }, hip_R: { min: 141.3, max: 172.7, mean: 153.4 },
    },
  },
  {
    id: 'video-monster-attack', name: 'MonsterAttack — Tấn công (quái AI)',
    source: 'video', sourceLabel: 'Video của user',
    sourceVideo: 'Video quái AI tấn công (attack_ai, 6 s)',
    sourceFile: 'attack_ai (video quái AI)',
    bvhFile: 'MonsterAttack.bvh', localDir: '~/workspace/monster-mocap/attack/',
    frames: 144, fps: 24, seconds: 6.0, skeleton: 'CMU 31',
    presence: 0.9960360392702349, heightM: 1.463, inRepo: false, bvhPath: null,
    flags: [
      { frame: 69, timeS: 2.875, joint: 'wrist_L', valueDeg: 115.9, limit: [0, 75] },
      { frame: 71, timeS: 2.958, joint: 'wrist_L', valueDeg: 169.8, limit: [0, 75] },
      { frame: 72, timeS: 3.0, joint: 'wrist_L', valueDeg: 130.6, limit: [0, 75] },
    ],
    flagNote: '3 cờ cổ tay trái frame 69/71/72 lúc vung tay — motion blur làm MediaPipe đo sai góc cổ tay, không phải gãy tay thật.',
    audit: {
      elbow_L: { min: 23.9, max: 121.4, mean: 38.9 }, elbow_R: { min: 7.8, max: 62.8, mean: 30.8 },
      knee_L: { min: 6.8, max: 50.5, mean: 19.4 }, knee_R: { min: 7.3, max: 56.1, mean: 31.1 },
      wrist_L: { min: 1.3, max: 169.8, mean: 13.5 }, wrist_R: { min: 6.5, max: 50.1, mean: 31.9 },
      ankle_L: { min: 111.3, max: 127.2, mean: 119.4 }, ankle_R: { min: 103.3, max: 125.8, mean: 114.0 },
      shoulder_L: { min: 24.4, max: 171.3, mean: 116.5 }, shoulder_R: { min: 34.1, max: 163.2, mean: 108.7 },
      hip_L: { min: 82.2, max: 179.8, mean: 129.8 }, hip_R: { min: 76.6, max: 175.7, mean: 126.2 },
    },
  },
  {
    id: 'video-monster-walk-ai', name: 'MonsterWalkAI — Đi bộ (quái AI)',
    source: 'video', sourceLabel: 'Video của user',
    sourceVideo: 'Video quái AI đi bộ (walk_ai, 6 s)',
    sourceFile: 'walk_ai (video quái AI)',
    bvhFile: 'MonsterWalkAI.bvh', localDir: '~/workspace/monster-mocap/walk_ai/',
    frames: 144, fps: 24, seconds: 6.0, skeleton: 'CMU 31',
    presence: 0.9979462870192849, heightM: 1.418, inRepo: false, bvhPath: null,
    flags: [], flagNote: 'Không có cờ kiểm khớp nào.',
    audit: {
      elbow_L: { min: 24.4, max: 98.0, mean: 34.8 }, elbow_R: { min: 5.5, max: 60.4, mean: 32.0 },
      knee_L: { min: 3.3, max: 30.0, mean: 13.7 }, knee_R: { min: 6.1, max: 45.9, mean: 26.1 },
      wrist_L: { min: 3.2, max: 33.9, mean: 7.2 }, wrist_R: { min: 4.5, max: 47.5, mean: 19.3 },
      ankle_L: { min: 99.1, max: 131.8, mean: 109.0 }, ankle_R: { min: 101.6, max: 125.5, mean: 111.4 },
      shoulder_L: { min: 87.7, max: 178.8, mean: 168.7 }, shoulder_R: { min: 125.3, max: 165.3, mean: 152.7 },
      hip_L: { min: 152.8, max: 178.7, mean: 169.0 }, hip_R: { min: 134.5, max: 164.0, mean: 150.9 },
    },
  },
];

// ---------- 12 clip CMU (metadata từ data/mocap/cmu-12/index.json + README.md) ----------
// Mocap thật của CMU Graphics Lab — KHÔNG phải trích từ video của user.
// Credit: "The data used in this project was obtained from mocap.cs.cmu.edu.
// The database was created with funding from NSF EIA-0196217."
const CMU_ROWS = [
  { file: '140_06.bvh', state: 'Idle', cmuLabel: 'Idle', bytes: 2692800, frames: 3563, seconds: 29.69 },
  { file: '02_01.bvh', state: 'Walk', cmuLabel: 'walk', bytes: 260091, frames: 344, seconds: 2.87 },
  { file: '09_01.bvh', state: 'Run', cmuLabel: 'run', bytes: 116013, frames: 149, seconds: 1.24 },
  { file: '13_11.bvh', state: 'Jump', cmuLabel: 'forward jump', bytes: 313989, frames: 416, seconds: 3.47 },
  { file: '111_37.bvh', state: 'Wave', cmuLabel: 'Wave', bytes: 245301, frames: 325, seconds: 2.71 },
  { file: '111_02.bvh', state: 'Bow', cmuLabel: 'Bow', bytes: 317625, frames: 424, seconds: 3.53 },
  { file: '02_05.bvh', state: 'Attack', cmuLabel: 'punch/strike', bytes: 1400429, frames: 1855, seconds: 15.46 },
  { file: '02_07.bvh', state: 'Slash', cmuLabel: 'swordplay', bytes: 1706582, frames: 2252, seconds: 18.77 },
  { file: '135_09.bvh', state: 'Thrust', cmuLabel: 'Oiduki', bytes: 1629354, frames: 2151, seconds: 17.92 },
  { file: '144_13.bvh', state: 'Jab', cmuLabel: 'Left_Punch_Sequence001', bytes: 1480910, frames: 1947, seconds: 16.22 },
  { file: '144_20.bvh', state: 'Cross', cmuLabel: 'Punch_Sequence', bytes: 1717048, frames: 2271, seconds: 18.92 },
  { file: '143_23.bvh', state: 'Combo', cmuLabel: 'Punching', bytes: 621290, frames: 815, seconds: 6.79 },
];
export const CMU_CLIPS = CMU_ROWS.map((r) => ({
  id: `cmu-${r.file.replace('.bvh', '').replace('_', '-')}`,
  name: `${r.state} (CMU ${r.file.replace('.bvh', '')})`,
  source: 'cmu', sourceLabel: 'Mocap CMU thật',
  sourceVideo: `CMU Motion Capture Database — take ${r.file.replace('.bvh', '')} (“${r.cmuLabel}”), mocap thật bằng hệ thống marker, không phải video`,
  sourceFile: r.file, bvhFile: r.file, localDir: 'data/mocap/cmu-12/ (trong repo)',
  frames: r.frames, fps: 120, seconds: r.seconds, skeleton: 'CMU 31',
  presence: null, heightM: null, bytes: r.bytes, inRepo: true,
  bvhPath: `../data/mocap/cmu-12/${r.file}`,
  flags: [],
  flagNote: 'Không qua audit góc kiểu MediaPipe — đây là mocap thật từ CMU nên trang không gán cờ kiểm; cờ = 0 theo bộ kiểm của trang.',
  audit: null,
}));

export const CLIP_CATALOG = [...VIDEO_CLIPS, ...CMU_CLIPS];
export const CMU_CREDIT = 'The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.';

// ---------- skeleton CMU 31: offset nghỉ chuẩn (lấy từ MonkForm.bvh) ----------
// Chỉ dùng để vẽ ảnh skeleton xem trước tĩnh trên thẻ (không cần tải BVH).
// Xem trước động trong viewport dùng offset thật parse từ chính file BVH đó.
export const CMU_PARENTS = {
  Hips: null, LHipJoint: 'Hips', LeftUpLeg: 'LHipJoint', LeftLeg: 'LeftUpLeg',
  LeftFoot: 'LeftLeg', LeftToeBase: 'LeftFoot', RHipJoint: 'Hips',
  RightUpLeg: 'RHipJoint', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg',
  RightToeBase: 'RightFoot', LowerBack: 'Hips', Spine: 'LowerBack',
  Spine1: 'Spine', Neck: 'Spine1', Neck1: 'Neck', Head: 'Neck1',
  LeftShoulder: 'Spine1', LeftArm: 'LeftShoulder', LeftForeArm: 'LeftArm',
  LeftHand: 'LeftForeArm', LeftFingerBase: 'LeftHand',
  LeftHandIndex1: 'LeftFingerBase', LThumb: 'LeftFingerBase',
  RightShoulder: 'Spine1', RightArm: 'RightShoulder', RightForeArm: 'RightArm',
  RightHand: 'RightForeArm', RightFingerBase: 'RightHand',
  RightHandIndex1: 'RightFingerBase', RThumb: 'RightFingerBase',
};
export const CMU_REST_OFFSETS = {
  Hips: [0, 0, 0], LHipJoint: [0.109, 0, 0], LeftUpLeg: [0, 0, 0],
  LeftLeg: [0, -0.39005, 0], LeftFoot: [0, -0.34567, 0], LeftToeBase: [0, 0, 0.14683],
  RHipJoint: [-0.109, 0, 0], RightUpLeg: [0, 0, 0], RightLeg: [0, -0.38045, 0],
  RightFoot: [0, -0.37178, 0], RightToeBase: [0, 0, 0.14937],
  LowerBack: [0, 0, 0], Spine: [0, 0.24113, 0], Spine1: [0, 0.24113, 0],
  Neck: [0, 0.08681, 0], Neck1: [0, 0.05209, 0], Head: [0, 0.03472, 0],
  LeftShoulder: [0.16808, 0, 0], LeftArm: [0, 0, 0], LeftForeArm: [0.21201, 0, 0],
  LeftHand: [0.2245, 0, 0], LeftFingerBase: [0.05152, 0, 0],
  LeftHandIndex1: [0.05, 0, 0], LThumb: [-0.0227, 0, 0.03425],
  RightShoulder: [-0.16808, 0, 0], RightArm: [0, 0, 0], RightForeArm: [-0.21822, 0, 0],
  RightHand: [-0.21947, 0, 0], RightFingerBase: [-0.06266, 0, 0],
  RightHandIndex1: [-0.05, 0, 0], RThumb: [0.02598, 0, 0.0392],
};
// Vị trí nghỉ tuyệt đối (Hips đặt ở y = 0,95 m để vẽ preview 2D).
export function restPositions() {
  const pos = {};
  const order = Object.keys(CMU_PARENTS);
  for (const name of order) {
    const off = CMU_REST_OFFSETS[name] || [0, 0, 0];
    const p = CMU_PARENTS[name];
    pos[name] = p && pos[p]
      ? [pos[p][0] + off[0], pos[p][1] + off[1], pos[p][2] + off[2]]
      : [off[0], 0.95 + off[1], off[2]];
  }
  return pos;
}
// Cặp xương để vẽ đoạn thẳng skeleton (cha-con, bỏ các khớp 0-độ-dài trùng nhau).
export const SKELETON_SEGMENTS = Object.entries(CMU_PARENTS)
  .filter(([name, parent]) => parent && name !== 'LeftUpLeg' && name !== 'RightUpLeg'
    && name !== 'LeftArm' && name !== 'RightArm' && name !== 'LowerBack')
  .map(([name, parent]) => [parent, name]);

// ---------- lọc / sắp xếp / tìm ----------
export function clipById(clips, id) {
  return (clips || []).find((c) => c.id === id) || null;
}
export function flagCount(clip) { return Array.isArray(clip?.flags) ? clip.flags.length : 0; }
export function flagSummary(clip) {
  const n = flagCount(clip);
  if (!n) return '0 cờ';
  const byJoint = {};
  for (const f of clip.flags) byJoint[f.joint] = (byJoint[f.joint] || 0) + 1;
  return `${n} cờ: ` + Object.entries(byJoint)
    .map(([j, k]) => `${k}× ${jointLabel(j)}`).join(', ');
}
export function filterClips(clips, { source = 'all', flags = 'all', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (clips || []).filter((c) => {
    if (source !== 'all' && c.source !== source) return false;
    if (flags === 'flagged' && flagCount(c) === 0) return false;
    if (flags === 'clean' && flagCount(c) > 0) return false;
    if (q) {
      const hay = `${c.name} ${c.sourceVideo} ${c.bvhFile} ${c.sourceLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
// sort: 'confidence-desc' (mặc định; presence null xếp cuối), 'name',
// 'duration-desc', 'frames-desc', 'flags-desc'.
export function sortClips(clips, sort = 'confidence-desc') {
  const list = [...(clips || [])];
  const conf = (c) => (typeof c.presence === 'number' ? c.presence : -1);
  switch (sort) {
    case 'name': return list.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    case 'duration-desc': return list.sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
    case 'frames-desc': return list.sort((a, b) => (b.frames || 0) - (a.frames || 0));
    case 'flags-desc': return list.sort((a, b) => flagCount(b) - flagCount(a));
    case 'confidence-desc':
    default:
      return list.sort((a, b) => conf(b) - conf(a));
  }
}
export function formatPresence(clip) {
  if (typeof clip?.presence !== 'number') return '— (mocap thật, không đo presence)';
  return `${(clip.presence * 100).toFixed(2)}%`;
}
export function formatSeconds(clip) {
  if (typeof clip?.seconds !== 'number') return '—';
  return `${clip.seconds.toFixed(2)} s`;
}
export function formatBytes(n) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

// ---------- BVH: parse hierarchy + FK (xem trước skeleton) ----------
function tokenizeBvh(text) {
  return String(text).replace(/[{}]/g, (m) => ` ${m} `).split(/\s+/).filter(Boolean);
}
// Trả { joints: [{name, parent, offset, channels, isEndSite}], frames, frameTime,
// totalChannels, values: [số...] }. Chỉ đọc HIERARCHY + MOTION, không đổi dữ liệu.
export function parseBvhHierarchy(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('BVH: empty file');
  const tokens = tokenizeBvh(text);
  let i = 0;
  const joints = [];
  let channelIndex = 0;
  const parseNode = (kind, name, parent) => {
    const node = { name, parent, offset: [0, 0, 0], channels: [], isEndSite: kind === 'End Site' };
    if (tokens[i++] !== '{') throw new Error(`BVH: expected "{" after ${kind} ${name}`);
    while (tokens[i] !== '}') {
      const t = tokens[i++];
      if (t === undefined) throw new Error(`BVH: unexpected end inside ${kind} ${name}`);
      if (t === 'OFFSET') {
        node.offset = [parseFloat(tokens[i++]), parseFloat(tokens[i++]), parseFloat(tokens[i++])];
      } else if (t === 'CHANNELS') {
        const n = parseInt(tokens[i++], 10);
        for (let k = 0; k < n; k++) {
          const ch = tokens[i++];
          const m = /^(X|Y|Z)(position|rotation)$/.exec(ch || '');
          if (!m) throw new Error(`BVH: bad channel "${ch}" in ${name}`);
          node.channels.push({ kind: m[2].toLowerCase(), axis: m[1].toLowerCase(), index: channelIndex++ });
        }
      } else if (t === 'JOINT') {
        joints.push(parseNode('JOINT', tokens[i++], name));
      } else if (t === 'End') { // 'End Site'
        if (tokens[i++] !== 'Site') throw new Error('BVH: bad End Site');
        joints.push(parseNode('End Site', `${name}_End`, name));
      }
    }
    i++; // '}'
    return node;
  };
  let roots = 0;
  while (i < tokens.length && tokens[i] !== 'MOTION') {
    if (tokens[i] === 'HIERARCHY') { i++; continue; }
    if (tokens[i] === 'ROOT') { i++; joints.push(parseNode('ROOT', tokens[i++], null)); roots++; continue; }
    i++;
  }
  if (!roots) throw new Error('BVH: missing ROOT');
  if (tokens[i] !== 'MOTION') throw new Error('BVH: missing MOTION section');
  i++;
  let frames = null, frameTime = null, valuesStart = -1;
  for (let k = i; k < tokens.length; k++) {
    if (tokens[k] === 'Frames:') frames = parseInt(tokens[k + 1], 10);
    else if (tokens[k] === 'Frame' && tokens[k + 1] === 'Time:') {
      frameTime = parseFloat(tokens[k + 2]); valuesStart = k + 3; break;
    }
  }
  if (!Number.isFinite(frames) || frames < 1) throw new Error('BVH: bad or missing "Frames:" count');
  if (!Number.isFinite(frameTime) || frameTime <= 0) throw new Error('BVH: bad or missing "Frame Time:"');
  const values = tokens.slice(valuesStart).map((v) => parseFloat(v));
  const expected = frames * channelIndex;
  if (values.length < expected) {
    throw new Error(`BVH: motion data short — ${values.length} values for ${frames} frames x ${channelIndex} channels (need ${expected})`);
  }
  if (values.some((v) => !Number.isFinite(v))) throw new Error('BVH: non-numeric motion value');
  // joints đang theo thứ tự đệ quy (con trước cha) — xếp lại cha-trước-con
  // để FK duyệt 1 lượt là đủ.
  const ordered = [];
  const placed = new Set();
  let guard = joints.length * 2 + 2;
  while (ordered.length < joints.length && guard-- > 0) {
    for (const j of joints) {
      if (placed.has(j.name)) continue;
      if (!j.parent || placed.has(j.parent) || !joints.some((x) => x.name === j.parent)) {
        ordered.push(j); placed.add(j.name);
      }
    }
  }
  for (const j of joints) if (!placed.has(j.name)) { ordered.push(j); placed.add(j.name); }
  return { joints: ordered, frames, frameTime, totalChannels: channelIndex, values };
}

// ---------- toán quaternion tối thiểu cho FK ----------
export function quatMultiply(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatApply(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ];
}
// Sampler FK: từ hierarchy (offset/cha) + parsed của parseBVH (quaternion +
// position tracks) -> sample(frameIndex) = { positions: {name: [x,y,z]},
// quats: {name: [x,y,z,w]} } (world).
//
// CHUẨN HÓA ĐƠN VỊ (phát hiện khi hoàn thiện trang, 2026-11-30): BVH của
// CMU KHÔNG dùng mét — chiều cao nghỉ (đo bằng FK offset 0°) ~22–24 đơn vị
// (vd 02_01.bvh: 23,59; gốc Hips y≈16,7), trong khi 5 clip video dùng mét
// (~1,41 m). Không chuẩn hóa thì skeleton CMU vẽ ở y≈16,7 — ngoài khung
// camera (nhìn y≈1,0) nên xem trước CMU trắng trơn. Sampler tự đo stature
// nghỉ; ngoài khoảng mét hợp lý (0,5–3 m) thì scale về người cao 1,7 m và
// trả về sampler.scale (CMU ≈ 0,072; clip mét = 1). Góc khớp không đổi vì
// scale đều. Trả { sample, joints, rootName, frames, scale }.
export function restStature(hierarchy) {
  const pos = {};
  let minY = Infinity, maxY = -Infinity;
  for (const j of hierarchy.joints) {
    if (j.isEndSite) continue;
    const p = j.parent && pos[j.parent]
      ? [pos[j.parent][0] + j.offset[0], pos[j.parent][1] + j.offset[1], pos[j.parent][2] + j.offset[2]]
      : [...j.offset];
    pos[j.name] = p;
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return maxY - minY;
}
export function buildPoseSampler(hierarchy, parsed) {
  const joints = hierarchy.joints.filter((j) => !j.isEndSite);
  const anim = (parsed?.animations || [])[0];
  if (!anim) throw new Error('buildPoseSampler: parsed thiếu animation');
  const stature = restStature(hierarchy);
  const scale = (stature > 3 || stature < 0.5) && stature > 0 ? 1.7 / stature : 1;
  const quatTrack = new Map(), posTrack = new Map();
  for (const t of anim.tracks || []) {
    const m = /^(.+)\.(quaternion|position)$/.exec(t.name || '');
    if (!m) continue;
    if (m[2] === 'quaternion') quatTrack.set(m[1], t);
    else posTrack.set(m[1], t);
  }
  const root = joints.find((j) => !j.parent) || joints[0];
  const byName = new Map(joints.map((j) => [j.name, j]));
  const sample = (frame) => {
    const f = Math.max(0, Math.min(hierarchy.frames - 1, Math.floor(frame)));
    const positions = {}, quats = {};
    const IDENTITY = [0, 0, 0, 1];
    const localQuat = (j) => {
      const tr = quatTrack.get(j.name);
      if (!tr) return IDENTITY;
      const k = Math.min(f, tr.times.length - 1);
      return [tr.values[k * 4], tr.values[k * 4 + 1], tr.values[k * 4 + 2], tr.values[k * 4 + 3]];
    };
    const rootPos = (() => {
      const tr = posTrack.get(root.name);
      if (!tr) return [...(parsed.restPose?.[root.name]?.position || [0, 0, 0])];
      const k = Math.min(f, tr.times.length - 1);
      return [tr.values[k * 3], tr.values[k * 3 + 1], tr.values[k * 3 + 2]];
    })();
    // Duyệt theo thứ tự cha-trước-con (joints đã theo thứ tự HIERARCHY).
    for (const j of joints) {
      const lq = localQuat(j);
      if (!j.parent || !byName.has(j.parent)) {
        quats[j.name] = lq;
        positions[j.name] = rootPos;
      } else {
        const pq = quats[j.parent], pp = positions[j.parent];
        quats[j.name] = quatMultiply(pq, lq);
        const off = quatApply(pq, j.offset);
        positions[j.name] = [pp[0] + off[0], pp[1] + off[1], pp[2] + off[2]];
      }
    }
    // End Site: điểm cuối chi (cha + offset xoay theo world quat của cha).
    for (const j of hierarchy.joints) {
      if (!j.isEndSite || !byName.has(j.parent)) continue;
      const pq = quats[j.parent], pp = positions[j.parent];
      const off = quatApply(pq, j.offset);
      positions[j.name] = [pp[0] + off[0], pp[1] + off[1], pp[2] + off[2]];
    }
    if (scale !== 1) {
      for (const k of Object.keys(positions)) {
        const p = positions[k];
        positions[k] = [p[0] * scale, p[1] * scale, p[2] * scale];
      }
    }
    return { positions, quats };
  };
  return { sample, joints, rootName: root?.name || null, frames: hierarchy.frames, scale };
}

// Góc tại B giữa A-B-C (độ). Góc gập khuỷu/gối = 180 - góc này
// (tay/chân thẳng = 0° gập). Trả null khi đoạn thẳng suy biến.
export function jointAngleDeg(a, b, c) {
  if (!a || !b || !c) return null;
  const v1 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const v2 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2);
  if (n1 < 1e-9 || n2 < 1e-9) return null;
  const cos = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (n1 * n2)));
  return (Math.acos(cos) * 180) / Math.PI;
}
export function frameJointAngles(positions) {
  const p = positions || {};
  const flex = (a, b, c) => {
    const ang = jointAngleDeg(p[a], p[b], p[c]);
    return ang == null ? null : +(180 - ang).toFixed(1);
  };
  return {
    elbowL: flex('LeftArm', 'LeftForeArm', 'LeftHand'),
    elbowR: flex('RightArm', 'RightForeArm', 'RightHand'),
    kneeL: flex('LeftUpLeg', 'LeftLeg', 'LeftFoot'),
    kneeR: flex('RightUpLeg', 'RightLeg', 'RightFoot'),
  };
}

// ---------- retarget BVH -> clip dạng repo (qua importMocap, không sửa) ----------
// targetMapping: {roleId: boneName} của nhân vật đích (autoTargetMapping),
// hoặc null để retarget về chính skeleton nguồn. Trả { clip, res, parsed }.
export function retargetBvhText(bvhText, fileName, targetMapping = null, existingIds = []) {
  const { parsed } = parseBVH(bvhText, fileName);
  const res = importMocap(parsed, { targetMapping: targetMapping || null, boneToRole: bvhBoneToRole, existingIds });
  const clip = (res.clips || [])[0] || null;
  return { clip, res, parsed };
}

// Auto-map xương nhân vật đích (js/mapping.js autoMap) + sửa tay trường hợp
// Spine mơ hồ (Spine + Spine1 cùng khớp role 'spine'): Spine -> spine,
// Spine1 -> chest, đúng cách sửa tay ghi trong js/mapping.js.
export function autoTargetMapping(boneNames) {
  const names = [...(boneNames || [])];
  const base = autoMap(names);
  const map = { ...base.map };
  const fixed = [];
  const has = (n) => names.includes(n);
  if (!map.spine && has('Spine') && has('Spine1')) { map.spine = 'Spine'; fixed.push('spine->Spine'); }
  if (!map.chest && has('Spine1')) { map.chest = 'Spine1'; fixed.push('chest->Spine1'); }
  const mapped = Object.values(map).filter(Boolean).length;
  return {
    map, mapped, total: base.total,
    coverage: base.total ? mapped / base.total : 0,
    warnings: base.warnings || [], fixed,
    summary: `${mapped}/${base.total} roles mapped (${Math.round((base.total ? mapped / base.total : 0) * 100)}%)`,
  };
}

// Joints cho buildBVH: vị trí TUYỆT ĐỐI lúc nghỉ (buildBVH tự trừ cha-con
// để ra OFFSET). Lấy từ restPose của parseBVH + cha từ hierarchy.
export function sourceJointsForBvh(hierarchy, parsed) {
  const joints = hierarchy.joints.filter((j) => !j.isEndSite);
  const rest = parsed?.restPose || {};
  const byName = new Map(joints.map((j) => [j.name, j]));
  const abs = new Map();
  const resolve = (name, depth = 0) => {
    if (abs.has(name)) return abs.get(name);
    if (depth > joints.length + 2) return [0, 0, 0];
    const j = byName.get(name);
    if (!j) return [0, 0, 0];
    let p;
    if (!j.parent || !byName.has(j.parent)) {
      const rp = rest[j.name]?.position;
      p = Array.isArray(rp) ? [...rp] : [0, 0, 0];
    } else {
      const pp = resolve(j.parent, depth + 1);
      p = [pp[0] + j.offset[0], pp[1] + j.offset[1], pp[2] + j.offset[2]];
    }
    abs.set(name, p);
    return p;
  };
  return joints.map((j) => ({ name: j.name, parent: j.parent, position: resolve(j.name) }));
}
// Xuất BVH (7 khớp chính của repo) từ 1 clip dạng repo. roleBoneMap:
// {roleId: boneName} — skeleton nguồn (sourceMapping.map) hoặc nhân vật đích.
// buildBVH trả OBJECT {text, frames, joints, channels} — phải lấy .text,
// không trả nguyên object (trước đây trang tải về file "[object Object]").
export function clipToBVHText(clip, roleBoneMap, joints) {
  const framesObj = procClipToBVHFrames(clip, roleBoneMap, joints);
  const out = buildBVH(joints, framesObj, { fps: clip?.fps || 24 });
  if (typeof out === 'string') return out;
  if (out && typeof out.text === 'string') return out.text;
  throw new Error('clipToBVHText: buildBVH không trả text BVH');
}

// Lấy mẫu 1 track trục tại thời điểm t (nội suy tuyến tính) — dùng khi dựng
// THREE.AnimationClip từ clip dạng repo (xem js/mocap-clip-library-app.js).
export function sampleAxisTrack(track, t) {
  if (!track || !Array.isArray(track.times) || !track.times.length) return 0;
  const { times, values } = track;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const s = times[i + 1] - times[i] || 1;
  return values[i] + (values[i + 1] - values[i]) * ((t - times[i]) / s);
}

// ---------- thêm clip của user (tải BVH lên, session-only) ----------
// Không ghi vào CLIP_CATALOG, không chạm repo. Trả { ok, clips, entry } hoặc { ok:false, error }.
export function addUserClip(clips, fileName, bvhText) {
  try {
    const { parsed } = parseBVH(bvhText, fileName);
    const anim = (parsed.animations || [])[0];
    if (!anim || !Array.isArray(anim.tracks) || !anim.tracks.length) {
      return { ok: false, error: 'BVH không có track nào để phát' };
    }
    const frames = anim.tracks?.[0]?.times?.length || 0;
    const fps = anim.duration > 0 && frames > 1 ? (frames - 1) / anim.duration : 24;
    const base = String(fileName || 'clip.bvh').replace(/\.bvh$/i, '');
    const entry = {
      id: `user-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      name: `${base} (BVH của bạn)`,
      source: 'user', sourceLabel: 'BVH bạn tải lên',
      sourceVideo: `File BVH do bạn tải lên trong phiên này (${fileName}) — chưa có video nguồn / presence / audit`,
      sourceFile: fileName, bvhFile: fileName, localDir: '(chỉ trong phiên này)',
      frames, fps: Math.round(fps), seconds: +(anim.duration || 0).toFixed(2),
      skeleton: `BVH ${(parsed.sourceBones || []).length} khớp`,
      presence: null, heightM: null, inRepo: false, bvhPath: null,
      flags: [], flagNote: 'Chưa chạy audit — clip bạn tải lên chưa có báo cáo kiểm khớp.',
      audit: null, bvhText,
    };
    return { ok: true, clips: [...(clips || []), entry], entry };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}
