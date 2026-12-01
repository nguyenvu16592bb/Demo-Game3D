// fbx-retarget-app.js — FBX Retarget: gắn clip hoạt ảnh có sẵn lên rig FBX đích.
// Trang CHỈ gắn clip — không rig lại, không viết lại logic rig/mapping.
// Luồng retarget/mapping hiện có được gọi qua import (không sửa file gốc):
//   - js/mapping.js (pure): autoMapWithFallbacks() + ROLES — bảng vai trò 23
//     và tỉ lệ map theo vai trò. Đây là luồng mapping hiện có của repo.
//   - js/auto-rig.js (browser-only, import THREE): measureBoneRotation() —
//     kiểm sau Apply: xoay 1 xương đích 30° và đo độ dịch chuyển mesh thật,
//     chứng minh rig đích vẫn biến dạng được với xương đã gắn clip.
//     Chỉ import ĐỘNG trong trình duyệt (import tĩnh sẽ kéo THREE vào test
//     Node — file này phải chạy được dưới Node để test).
//   - js/progress-bar.js: ProgressBar (thanh loading % + tên bước + Hủy thật).
//   - js/viewer.js: Viewer (viewport, điều khiển xoay, resetPose chống dồn tư thế).
//   - js/fbx-animation-player-app.js: KHÔNG import — chỉ mượn mẫu scanFBXStacks
//     trong test (test tự import file đó), app không cần quét FBX nhị phân vì
//     FBXLoader đã cho xương + clip.
//
// BƯỚC APPLY TỰ VIẾT (tối thiểu, trong module này — đã kiểm, không có hàm
// import được nào làm việc này):
//   Không một module hiện có nào export hàm đổi tên track của THREE.AnimationClip
//   theo map xương: js/retarget.js chỉ là pure status/validation cho procClip
//   (Generate/Apply Selected); js/advanim-retarget2.js + js/realmotion-retarget.js
//   retarget procClip/BVH, không nhận THREE.AnimationClip; js/auto-rig.js chỉ
//   có đo/binding/rig pipeline, không có remap clip. Nên apply = map tên xương
//   (buildBoneMap, chuẩn hóa tên Mixamo) + copy track (retargetClipData):
//   clone clip nguồn, đổi tên node của mỗi track sang xương đích, bỏ track
//   của xương không map được. Giá trị keyframe được copy nguyên — đúng khi
//   2 rig cùng tư thế nghỉ; khác tư thế nghỉ thì góc khớp lệch, bảng
//   "Góc khớp trước/sau" sẽ chỉ ra (không giấu).
//
// Pure helpers ở đầu file được export và Node-safe (không import three,
// không chạm DOM) để test/test-fbx-retarget.js kiểm được.
// Phần trình duyệt chỉ chạy khi `document` tồn tại và nạp three /
// FBXLoader / GLTFExporter / Viewer bằng dynamic import (import map của trang).
import { autoMapWithFallbacks, ROLES } from './mapping.js';
import { t, getLang } from './i18n.js';

// Chuỗi mới dùng t('fbxMocap...') — key chưa có trong js/i18n.js (coordinator
// gộp sau) nên t() trả lại đúng key; mt() rơi về chuỗi VI ghi sẵn. Không sửa
// js/i18n.js trực tiếp. Bảng key đầy đủ (VI + EN) nằm trong báo cáo bàn giao.
export function mt(key, fallback) {
  const v = t(getLang(), key);
  return v === key ? fallback : v;
}

export const DISPLAY_FPS = 30;
export const SPEEDS = [0.25, 0.5, 1, 2];
export const MEASURE_FRACTIONS = [0.25, 0.5, 0.75];
// Ngưỡng kết luận Δ góc khớp trước/sau (độ): ≤5 khớp tốt, ≤15 lệch nhẹ
// (kiểm bằng mắt), >15 chênh lớn (kiểm bằng mắt — có thể do tư thế nghỉ
// gốc của 2 rig khác nhau, vì apply copy nguyên giá trị track).
export const JOINT_DELTA_OK_DEG = 5;
export const JOINT_DELTA_WARN_DEG = 15;
// Ngưỡng Apply (giống validation của js/retarget.js: coverage < 80% = FAIL).
export const APPLY_MIN_COVERAGE = 0.8;

export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

// Giây -> "m:ss.t" (0:02.4, 1:05.3). Số không hợp lệ -> "—".
export function formatTime(sec) {
  if (sec === null || sec === undefined || !isFinite(sec) || sec < 0) return '—';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export function timeToFrame(timeSec, fps = DISPLAY_FPS) {
  if (!isFinite(timeSec) || timeSec < 0) return 0;
  return Math.round(timeSec * fps);
}

export function frameToTime(frame, fps = DISPLAY_FPS) {
  if (!isFinite(frame) || frame < 0) return 0;
  return frame / fps;
}

export function frameCount(durationSec, fps = DISPLAY_FPS) {
  if (!isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.round(durationSec * fps);
}

// Tên clip hiển thị: FBX đặt tên stack dạng "Armature|Attack\0\x01AnimStack"
// hoặc "mixamo.com\0\x01AnimStack" — lấy phần sau dấu '|' cuối, bỏ hậu tố.
export function displayClipName(name) {
  if (!name || typeof name !== 'string') return 'Clip không tên';
  const base = name.split('\0')[0];
  const short = base.split('|').pop().trim();
  return short || 'Clip không tên';
}

// Chuẩn hóa tên xương để so khớp: lột tiền tố Mixamo ('mixamorig:' /
// 'mixamorig' không hai chấm, 'Modelmixamorig...' mà FBXLoader thêm) và
// phần trước dấu '|' cuối ('Armature|Hips'). KHÔNG bịa tên: tên nào không
// khớp sau chuẩn hóa thì ghi thiếu, không đoán.
export function normalizeBoneName(name) {
  if (!name || typeof name !== 'string') return '';
  let n = name.split('\0')[0];
  n = n.split('|').pop();
  n = n.replace(/^Model(?=mixamorig:?)/, '').replace(/^mixamorig:?/, '');
  return n.trim();
}

// Tách tên track "NodeName.quaternion" -> { node, prop }. Track không có
// dấu '.' thì prop = '' (không đoán property).
export function splitTrackName(trackName) {
  const s = String(trackName || '');
  const i = s.lastIndexOf('.');
  if (i <= 0) return { node: s, prop: '' };
  return { node: s.slice(0, i), prop: s.slice(i + 1) };
}

// Bảng map xương nguồn -> xương đích theo tên (đã chuẩn hóa).
// manualOverrides: { [tên xương nguồn]: tên xương đích | null } — null =
// cố tình không map. Override chỉ tên đích KHÔNG có trong danh sách đích
// thì bị ghi vào invalidOverrides, không tự đoán xương khác.
// Trả về { rows, map, mapped, total, coverage, coveragePct, missing,
//   manualCount, invalidOverrides }.
// rows[i] = { source, normalized, target, status, manual } với status:
//   'matched' | 'matched-manual' | 'missing' | 'manual-off' | 'manual-invalid'.
export function buildBoneMap(sourceBoneNames, targetBoneNames, manualOverrides = {}) {
  const src = [...new Set((sourceBoneNames || []).filter(Boolean))];
  const tgt = [...new Set((targetBoneNames || []).filter(Boolean))];
  const tgtSet = new Set(tgt);
  const byNorm = new Map();
  for (const t of tgt) {
    const n = normalizeBoneName(t);
    if (n && !byNorm.has(n)) byNorm.set(n, t);
  }
  const rows = [];
  const map = {};
  const missing = [];
  const invalidOverrides = [];
  let manualCount = 0;
  for (const s of src) {
    let target = null;
    let status = 'missing';
    let manual = false;
    if (Object.prototype.hasOwnProperty.call(manualOverrides, s)) {
      manual = true;
      manualCount++;
      const ov = manualOverrides[s];
      if (ov === null || ov === undefined || ov === '') {
        target = null;
        status = 'manual-off';
      } else if (tgtSet.has(ov)) {
        target = ov;
        status = 'matched-manual';
      } else {
        target = null;
        status = 'manual-invalid';
        invalidOverrides.push({ source: s, override: ov });
      }
    } else {
      target = byNorm.get(normalizeBoneName(s)) || null;
      status = target ? 'matched' : 'missing';
    }
    map[s] = target;
    if (!target) missing.push(s);
    rows.push({ source: s, normalized: normalizeBoneName(s), target, status, manual });
  }
  const mapped = rows.filter((r) => r.target).length;
  const total = rows.length;
  return {
    rows, map, mapped, total,
    coverage: total ? mapped / total : 0,
    coveragePct: total ? Math.round((mapped / total) * 100) : 0,
    missing, manualCount, invalidOverrides,
  };
}

// Vai trò 23 (js/mapping.js) trên 1 bộ xương: trả nguyên kết quả
// autoMapWithFallbacks (map theo vai trò + shared + warnings + summary).
// Dùng để báo "đích map được 23/23 vai trò (3 shared)" bên cạnh bảng map
// theo tên từng xương.
export function summarizeRoles(boneNames) {
  return autoMapWithFallbacks(boneNames || []);
}

// Đếm số track của mỗi xương trong 1 clip (plain clip: tracks[].name).
// Trả { [tên node thô trong track]: số track }.
export function countTracksByBone(clip) {
  const out = {};
  for (const tr of (clip && clip.tracks) || []) {
    const { node } = splitTrackName(tr.name);
    if (!node) continue;
    out[node] = (out[node] || 0) + 1;
  }
  return out;
}

// Góc (độ) giữa hai quaternion {x,y,z,w} — độ lệch của một xương so với
// tư thế nghỉ / so với xương nguồn. 0 = trùng, 180 = ngược hẳn.
export function quatAngleDeg(a, b) {
  const dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
  const c = Math.min(1, Math.max(-1, dot));
  return (2 * Math.acos(c) * 180) / Math.PI;
}

// Quaternion -> góc Euler XYZ (độ), CÙNG thuật toán với
// THREE.Euler.setFromQuaternion 'XYZ' (ma trận xoay + nhánh gimbal-lock).
export function quatToEulerDeg(q) {
  const { x, y, z, w } = q;
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  const d = 180 / Math.PI;
  const sy = Math.min(1, Math.max(-1, m13));
  const ry = Math.asin(sy);
  let rx, rz;
  if (Math.abs(m13) < 0.9999999) {
    rx = Math.atan2(-m23, m33);
    rz = Math.atan2(-m12, m11);
  } else {
    rx = Math.atan2(m32, m22);
    rz = 0;
  }
  return { x: rx * d, y: ry * d, z: rz * d };
}

// Kết luận Δ góc khớp trước/sau: 'ok' | 'warn' | 'bad'.
export function classifyJointDelta(deltaDeg) {
  if (!(deltaDeg >= 0) || !isFinite(deltaDeg)) return 'bad';
  if (deltaDeg <= JOINT_DELTA_OK_DEG) return 'ok';
  if (deltaDeg <= JOINT_DELTA_WARN_DEG) return 'warn';
  return 'bad';
}

export function jointDeltaLabel(deltaDeg) {
  const c = classifyJointDelta(deltaDeg);
  if (c === 'ok') return 'Khớp tốt';
  if (c === 'warn') return 'Lệch nhẹ — kiểm bằng mắt';
  return 'Chênh lớn — kiểm bằng mắt';
}

// Bước Apply tối thiểu (tự viết — xem ghi chú đầu file): đổi tên node của
// mỗi track trong clip nguồn sang xương đích theo boneMap, bỏ track của
// xương không map được. Giá trị keyframe (times/values) được giữ nguyên
// tham chiếu (không copy, không sửa) — hàm này không biến đổi dữ liệu gốc.
// clip: { name, duration, tracks: [{ name, times, values }] } (plain data,
// không cần THREE — test Node kiểm được; trình duyệt chuyển THREE clip
// sang plain rồi dựng lại KeyframeTrack từ kết quả).
// boneMap: { [tên xương nguồn]: tên xương đích | null } — tra cứu theo tên
// đúng trước, rồi theo tên chuẩn hóa (normalizeBoneName) sau.
// Trả { name, duration, tracks, mappedTracks, droppedTracks, dropped }.
// dropped[i] = { node, prop, reason: 'unmapped' | 'no-prop' }.
export function retargetClipData(clip, boneMap) {
  const map = boneMap || {};
  const normIndex = new Map();
  for (const [src, dst] of Object.entries(map)) {
    if (!dst) continue;
    const n = normalizeBoneName(src);
    if (n && !normIndex.has(n)) normIndex.set(n, dst);
  }
  const out = [];
  const dropped = [];
  for (const tr of (clip && clip.tracks) || []) {
    const { node, prop } = splitTrackName(tr.name);
    let dst = null;
    if (Object.prototype.hasOwnProperty.call(map, node)) dst = map[node];
    else dst = normIndex.get(normalizeBoneName(node)) || null;
    if (!dst) {
      dropped.push({ node, prop, reason: 'unmapped' });
      continue;
    }
    if (!prop) {
      dropped.push({ node, prop, reason: 'no-prop' });
      continue;
    }
    out.push({ name: `${dst}.${prop}`, times: tr.times, values: tr.values });
  }
  return {
    name: clip ? clip.name : '',
    duration: clip ? clip.duration : 0,
    tracks: out,
    mappedTracks: out.length,
    droppedTracks: dropped.length,
    dropped,
  };
}

// Tên file GLB xuất: "<tên đích>-retarget-<tên clip>.glb", ký tự lạ -> '-'.
export function retargetFileName(targetFileName, clipDisplayName) {
  const base = String(targetFileName || 'model').replace(/\.fbx$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'model';
  const clip = String(clipDisplayName || 'clip').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'clip';
  return `${base}-retarget-${clip}.glb`;
}

// ---------- preset mapping mocap: Mixamo 41 khớp <-> CMU 31 khớp <-> UniRig 34 xương ----------
// Tên xương kiểm bằng dữ liệu thật, không đoán:
//   - Mixamo 41: strings() trên nhanvat2_1_mixamo_202228-28230600.fbx
//     (41 tên mixamorig:*, trừ Hips_skin không phải xương).
//   - CMU 31: HIERARCHY trong data/mocap/cmu-12/02_01.bvh (ROOT Hips +
//     30 JOINT; End Site không tính).
//   - UniRig 34: skin joints bone_0..bone_33 trong GLB v8/v9
//     (nhanvat2/nhanvat3 CMU_Animated_v8.glb + tripo_convert_xamtro_rigged.glb
//     — cả 3 file có cùng chữ ký phân cấp: root có 3 con [spine, thighA,
//     thighB], bone_3 có 3 con [neck, armA, armB], bone_9 có 2 con
//     [index, thumb]). Vai trò suy từ phân cấp + độ dời local (xem ghi chú
//     từng cặp). TRỪ trái/phải: GLB không ghi hướng mặt nhân vật nên bên A
//     (x+) và bên B (x-) KHÔNG khẳng định được bên nào là trái — preset ghi
//     rõ side 'A'/'B' + nút "Đổi bên trái/phải" (swapPresetSides) để đảo
//     khi kiểm bằng mắt thấy ngược. Không đoán trái/phải rồi ghi là chắc chắn.
//
// Mỗi preset: { id, label, sourceRig, targetRig, sideNote, pairs:
//   [{ role, source, target, note }] } — target null = không có xương
//   tương đương (ghi rõ lý do, không bịa chuyển động cho nó).
// applyMocapPreset() khớp tên thật trong file (chuẩn hóa bằng
// normalizeBoneName) và trả overrides { [tên xương nguồn thật]: tên xương
// đích thật } để đưa thẳng vào buildBoneMap() làm manualOverrides.
export const MOCAP_PRESETS = [
  {
    id: 'cmu31-mixamo41',
    label: 'CMU 31 khớp → Mixamo 41 khớp',
    sourceRig: 'cmu',
    targetRig: 'mixamo',
    sideNote: '',
    pairs: [
      { role: 'hips', source: 'Hips', target: 'Hips', note: '' },
      { role: 'thighL', source: 'LHipJoint', target: null, note: 'Khớp nối trung gian của CMU, không có xương tương đương trên Mixamo — bỏ qua.' },
      { role: 'thighL', source: 'LeftUpLeg', target: 'LeftUpLeg', note: '' },
      { role: 'calfL', source: 'LeftLeg', target: 'LeftLeg', note: '' },
      { role: 'footL', source: 'LeftFoot', target: 'LeftFoot', note: '' },
      { role: 'toeL', source: 'LeftToeBase', target: 'LeftToeBase', note: '' },
      { role: 'thighR', source: 'RHipJoint', target: null, note: 'Khớp nối trung gian của CMU, không có xương tương đương trên Mixamo — bỏ qua.' },
      { role: 'thighR', source: 'RightUpLeg', target: 'RightUpLeg', note: '' },
      { role: 'calfR', source: 'RightLeg', target: 'RightLeg', note: '' },
      { role: 'footR', source: 'RightFoot', target: 'RightFoot', note: '' },
      { role: 'toeR', source: 'RightToeBase', target: 'RightToeBase', note: '' },
      { role: 'spine', source: 'LowerBack', target: 'Spine', note: '' },
      { role: 'spine2', source: 'Spine', target: 'Spine1', note: '' },
      { role: 'chest', source: 'Spine1', target: 'Spine2', note: '' },
      { role: 'neck', source: 'Neck', target: 'Neck', note: '' },
      { role: 'neck', source: 'Neck1', target: null, note: 'CMU có 2 đốt cổ (Neck, Neck1), Mixamo chỉ có 1 (Neck) — bỏ qua Neck1.' },
      { role: 'head', source: 'Head', target: 'Head', note: '' },
      { role: 'shoulderL', source: 'LeftShoulder', target: 'LeftShoulder', note: '' },
      { role: 'upperArmL', source: 'LeftArm', target: 'LeftArm', note: '' },
      { role: 'foreArmL', source: 'LeftForeArm', target: 'LeftForeArm', note: '' },
      { role: 'handL', source: 'LeftHand', target: 'LeftHand', note: '' },
      { role: 'handL', source: 'LeftFingerBase', target: 'LeftHandIndex1', note: 'Gốc ngón CMU → đốt 1 ngón trỏ Mixamo (gần nhất).' },
      { role: 'handL', source: 'LeftHandIndex1', target: 'LeftHandIndex2', note: '' },
      { role: 'handL', source: 'LThumb', target: 'LeftHandThumb1', note: '' },
      { role: 'shoulderR', source: 'RightShoulder', target: 'RightShoulder', note: '' },
      { role: 'upperArmR', source: 'RightArm', target: 'RightArm', note: '' },
      { role: 'foreArmR', source: 'RightForeArm', target: 'RightForeArm', note: '' },
      { role: 'handR', source: 'RightHand', target: 'RightHand', note: '' },
      { role: 'handR', source: 'RightFingerBase', target: 'RightHandIndex1', note: 'Gốc ngón CMU → đốt 1 ngón trỏ Mixamo (gần nhất).' },
      { role: 'handR', source: 'RightHandIndex1', target: 'RightHandIndex2', note: '' },
      { role: 'handR', source: 'RThumb', target: 'RightHandThumb1', note: '' },
    ],
  },
  {
    id: 'mixamo41-cmu31',
    label: 'Mixamo 41 khớp → CMU 31 khớp',
    sourceRig: 'mixamo',
    targetRig: 'cmu',
    sideNote: '',
    pairs: [
      { role: 'hips', source: 'Hips', target: 'Hips', note: '' },
      { role: 'spine', source: 'Spine', target: 'LowerBack', note: '' },
      { role: 'spine2', source: 'Spine1', target: 'Spine', note: '' },
      { role: 'chest', source: 'Spine2', target: 'Spine1', note: '' },
      { role: 'neck', source: 'Neck', target: 'Neck', note: '' },
      { role: 'head', source: 'Head', target: 'Head', note: '' },
      { role: 'head', source: 'HeadTop_End', target: null, note: 'Đầu mút Mixamo, CMU không có — bỏ qua.' },
      { role: 'shoulderL', source: 'LeftShoulder', target: 'LeftShoulder', note: '' },
      { role: 'upperArmL', source: 'LeftArm', target: 'LeftArm', note: '' },
      { role: 'foreArmL', source: 'LeftForeArm', target: 'LeftForeArm', note: '' },
      { role: 'handL', source: 'LeftHand', target: 'LeftHand', note: '' },
      { role: 'handL', source: 'LeftHandIndex1', target: 'LeftFingerBase', note: '' },
      { role: 'handL', source: 'LeftHandIndex2', target: 'LeftHandIndex1', note: '' },
      { role: 'handL', source: 'LeftHandThumb1', target: 'LThumb', note: '' },
      { role: 'handL', source: 'LeftHandIndex3', target: null, note: 'CMU chỉ có 1 đốt ngón trỏ + 1 ngón cái — bỏ qua đốt ngón thừa.' },
      { role: 'handL', source: 'LeftHandIndex4', target: null, note: 'CMU chỉ có 1 đốt ngón trỏ + 1 ngón cái — bỏ qua đốt ngón thừa.' },
      { role: 'handL', source: 'LeftHandThumb2', target: null, note: 'CMU chỉ có 1 đốt ngón cái — bỏ qua.' },
      { role: 'handL', source: 'LeftHandThumb3', target: null, note: 'CMU chỉ có 1 đốt ngón cái — bỏ qua.' },
      { role: 'handL', source: 'LeftHandThumb4', target: null, note: 'CMU chỉ có 1 đốt ngón cái — bỏ qua.' },
      { role: 'shoulderR', source: 'RightShoulder', target: 'RightShoulder', note: '' },
      { role: 'upperArmR', source: 'RightArm', target: 'RightArm', note: '' },
      { role: 'foreArmR', source: 'RightForeArm', target: 'RightForeArm', note: '' },
      { role: 'handR', source: 'RightHand', target: 'RightHand', note: '' },
      { role: 'handR', source: 'RightHandIndex1', target: 'RightFingerBase', note: '' },
      { role: 'handR', source: 'RightHandIndex2', target: 'RightHandIndex1', note: '' },
      { role: 'handR', source: 'RightHandThumb1', target: 'RThumb', note: '' },
      { role: 'handR', source: 'RightHandIndex3', target: null, note: 'CMU chỉ có 1 đốt ngón trỏ + 1 ngón cái — bỏ qua đốt ngón thừa.' },
      { role: 'handR', source: 'RightHandIndex4', target: null, note: 'CMU chỉ có 1 đốt ngón trỏ + 1 ngón cái — bỏ qua đốt ngón thừa.' },
      { role: 'handR', source: 'RightHandThumb2', target: null, note: 'CMU chỉ có 1 đốt ngón cái — bỏ qua.' },
      { role: 'handR', source: 'RightHandThumb3', target: null, note: 'CMU chỉ có 1 đốt ngón cái — bỏ qua.' },
      { role: 'handR', source: 'RightHandThumb4', target: null, note: 'CMU chỉ có 1 đốt ngón cái — bỏ qua.' },
      { role: 'thighL', source: 'LeftUpLeg', target: 'LeftUpLeg', note: '' },
      { role: 'calfL', source: 'LeftLeg', target: 'LeftLeg', note: '' },
      { role: 'footL', source: 'LeftFoot', target: 'LeftFoot', note: '' },
      { role: 'toeL', source: 'LeftToeBase', target: 'LeftToeBase', note: '' },
      { role: 'toeL', source: 'LeftToe_End', target: null, note: 'Đầu mút Mixamo, CMU không có — bỏ qua.' },
      { role: 'thighR', source: 'RightUpLeg', target: 'RightUpLeg', note: '' },
      { role: 'calfR', source: 'RightLeg', target: 'RightLeg', note: '' },
      { role: 'footR', source: 'RightFoot', target: 'RightFoot', note: '' },
      { role: 'toeR', source: 'RightToeBase', target: 'RightToeBase', note: '' },
      { role: 'toeR', source: 'RightToe_End', target: null, note: 'Đầu mút Mixamo, CMU không có — bỏ qua.' },
    ],
  },
  {
    id: 'cmu31-unirig34',
    label: 'CMU 31 khớp → UniRig 34 xương (bone_0…bone_33)',
    sourceRig: 'cmu',
    targetRig: 'unirig',
    sideNote: 'UniRig dùng tên bone_0…bone_33, bên A (x+) / bên B (x-) chưa khẳng định được trái/phải — kiểm bằng mắt, bấm "Đổi bên trái/phải" nếu ngược.',
    pairs: [
      { role: 'hips', source: 'Hips', target: 'bone_0', note: '', side: null },
      { role: 'spine', source: 'LowerBack', target: 'bone_1', note: '', side: null },
      { role: 'spine2', source: 'Spine', target: 'bone_2', note: '', side: null },
      { role: 'chest', source: 'Spine1', target: 'bone_3', note: '', side: null },
      { role: 'neck', source: 'Neck', target: 'bone_4', note: '', side: null },
      { role: 'neck', source: 'Neck1', target: null, note: 'UniRig chỉ có 1 đốt cổ (bone_4) — bỏ qua Neck1.', side: null },
      { role: 'head', source: 'Head', target: 'bone_5', note: '', side: null },
      { role: 'shoulderL', source: 'LeftShoulder', target: 'bone_6', note: '', side: 'A' },
      { role: 'upperArmL', source: 'LeftArm', target: 'bone_7', note: '', side: 'A' },
      { role: 'foreArmL', source: 'LeftForeArm', target: 'bone_8', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHand', target: 'bone_9', note: '', side: 'A' },
      { role: 'handL', source: 'LeftFingerBase', target: 'bone_10', note: 'Gốc ngón CMU → đốt ngón 1 UniRig.', side: 'A' },
      { role: 'handL', source: 'LeftHandIndex1', target: 'bone_11', note: '', side: 'A' },
      { role: 'handL', source: 'LThumb', target: 'bone_13', note: '', side: 'A' },
      { role: 'shoulderR', source: 'RightShoulder', target: 'bone_16', note: '', side: 'B' },
      { role: 'upperArmR', source: 'RightArm', target: 'bone_17', note: '', side: 'B' },
      { role: 'foreArmR', source: 'RightForeArm', target: 'bone_18', note: '', side: 'B' },
      { role: 'handR', source: 'RightHand', target: 'bone_19', note: '', side: 'B' },
      { role: 'handR', source: 'RightFingerBase', target: 'bone_20', note: 'Gốc ngón CMU → đốt ngón 1 UniRig.', side: 'B' },
      { role: 'handR', source: 'RightHandIndex1', target: 'bone_21', note: '', side: 'B' },
      { role: 'handR', source: 'RThumb', target: 'bone_23', note: '', side: 'B' },
      { role: 'thighL', source: 'LHipJoint', target: null, note: 'Khớp nối trung gian của CMU — UniRig không có.', side: null },
      { role: 'thighL', source: 'LeftUpLeg', target: 'bone_26', note: '', side: 'A' },
      { role: 'calfL', source: 'LeftLeg', target: 'bone_27', note: '', side: 'A' },
      { role: 'footL', source: 'LeftFoot', target: 'bone_28', note: '', side: 'A' },
      { role: 'toeL', source: 'LeftToeBase', target: 'bone_29', note: '', side: 'A' },
      { role: 'thighR', source: 'RHipJoint', target: null, note: 'Khớp nối trung gian của CMU — UniRig không có.', side: null },
      { role: 'thighR', source: 'RightUpLeg', target: 'bone_30', note: '', side: 'B' },
      { role: 'calfR', source: 'RightLeg', target: 'bone_31', note: '', side: 'B' },
      { role: 'footR', source: 'RightFoot', target: 'bone_32', note: '', side: 'B' },
      { role: 'toeR', source: 'RightToeBase', target: 'bone_33', note: '', side: 'B' },
    ],
  },
  {
    id: 'mixamo41-unirig34',
    label: 'Mixamo 41 khớp → UniRig 34 xương (bone_0…bone_33)',
    sourceRig: 'mixamo',
    targetRig: 'unirig',
    sideNote: 'UniRig dùng tên bone_0…bone_33, bên A (x+) / bên B (x-) chưa khẳng định được trái/phải — kiểm bằng mắt, bấm "Đổi bên trái/phải" nếu ngược.',
    pairs: [
      { role: 'hips', source: 'Hips', target: 'bone_0', note: '', side: null },
      { role: 'spine', source: 'Spine', target: 'bone_1', note: '', side: null },
      { role: 'spine2', source: 'Spine1', target: 'bone_2', note: '', side: null },
      { role: 'chest', source: 'Spine2', target: 'bone_3', note: '', side: null },
      { role: 'neck', source: 'Neck', target: 'bone_4', note: '', side: null },
      { role: 'head', source: 'Head', target: 'bone_5', note: '', side: null },
      { role: 'head', source: 'HeadTop_End', target: null, note: 'Đầu mút Mixamo, UniRig không có — bỏ qua.', side: null },
      { role: 'shoulderL', source: 'LeftShoulder', target: 'bone_6', note: '', side: 'A' },
      { role: 'upperArmL', source: 'LeftArm', target: 'bone_7', note: '', side: 'A' },
      { role: 'foreArmL', source: 'LeftForeArm', target: 'bone_8', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHand', target: 'bone_9', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHandIndex1', target: 'bone_10', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHandIndex2', target: 'bone_11', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHandIndex3', target: 'bone_12', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHandIndex4', target: null, note: 'UniRig chỉ có 3 đốt ngón (bone_10…12) — bỏ qua đốt 4.', side: 'A' },
      { role: 'handL', source: 'LeftHandThumb1', target: 'bone_13', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHandThumb2', target: 'bone_14', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHandThumb3', target: 'bone_15', note: '', side: 'A' },
      { role: 'handL', source: 'LeftHandThumb4', target: null, note: 'UniRig chỉ có 3 đốt ngón cái — bỏ qua đốt 4.', side: 'A' },
      { role: 'shoulderR', source: 'RightShoulder', target: 'bone_16', note: '', side: 'B' },
      { role: 'upperArmR', source: 'RightArm', target: 'bone_17', note: '', side: 'B' },
      { role: 'foreArmR', source: 'RightForeArm', target: 'bone_18', note: '', side: 'B' },
      { role: 'handR', source: 'RightHand', target: 'bone_19', note: '', side: 'B' },
      { role: 'handR', source: 'RightHandIndex1', target: 'bone_20', note: '', side: 'B' },
      { role: 'handR', source: 'RightHandIndex2', target: 'bone_21', note: '', side: 'B' },
      { role: 'handR', source: 'RightHandIndex3', target: 'bone_22', note: '', side: 'B' },
      { role: 'handR', source: 'RightHandIndex4', target: null, note: 'UniRig chỉ có 3 đốt ngón (bone_20…22) — bỏ qua đốt 4.', side: 'B' },
      { role: 'handR', source: 'RightHandThumb1', target: 'bone_23', note: '', side: 'B' },
      { role: 'handR', source: 'RightHandThumb2', target: 'bone_24', note: '', side: 'B' },
      { role: 'handR', source: 'RightHandThumb3', target: 'bone_25', note: '', side: 'B' },
      { role: 'handR', source: 'RightHandThumb4', target: null, note: 'UniRig chỉ có 3 đốt ngón cái — bỏ qua đốt 4.', side: 'B' },
      { role: 'thighL', source: 'LeftUpLeg', target: 'bone_26', note: '', side: 'A' },
      { role: 'calfL', source: 'LeftLeg', target: 'bone_27', note: '', side: 'A' },
      { role: 'footL', source: 'LeftFoot', target: 'bone_28', note: '', side: 'A' },
      { role: 'toeL', source: 'LeftToeBase', target: 'bone_29', note: '', side: 'A' },
      { role: 'toeL', source: 'LeftToe_End', target: null, note: 'Đầu mút Mixamo, UniRig không có — bỏ qua.', side: 'A' },
      { role: 'thighR', source: 'RightUpLeg', target: 'bone_30', note: '', side: 'B' },
      { role: 'calfR', source: 'RightLeg', target: 'bone_31', note: '', side: 'B' },
      { role: 'footR', source: 'RightFoot', target: 'bone_32', note: '', side: 'B' },
      { role: 'toeR', source: 'RightToeBase', target: 'bone_33', note: '', side: 'B' },
      { role: 'toeR', source: 'RightToe_End', target: null, note: 'Đầu mút Mixamo, UniRig không có — bỏ qua.', side: 'B' },
    ],
  },
];

export function getMocapPreset(id) {
  return MOCAP_PRESETS.find((p) => p.id === id) || null;
}

// Áp preset lên 2 bộ xương thật trong file: khớp tên nguồn/đích theo
// normalizeBoneName (lột mixamorig:), chỉ cặp nào cả 2 đầu đều có mặt
// trong file mới đưa vào overrides; cặp thiếu đầu nào thì ghi vào
// missing (không bịa tên). Trả về { preset, rows, overrides, mapped,
// total, coveragePct, missing }.
// rows[i] = { role, source, target, status, note, side } với status:
//   'mapped' | 'no-source' | 'no-target' | 'no-pair' (preset ghi null).
export function applyMocapPreset(presetId, sourceBoneNames, targetBoneNames) {
  const preset = getMocapPreset(presetId);
  if (!preset) throw new Error(`applyMocapPreset: không có preset "${presetId}"`);
  const src = [...new Set((sourceBoneNames || []).filter(Boolean))];
  const tgt = [...new Set((targetBoneNames || []).filter(Boolean))];
  const srcByNorm = new Map(src.map((s) => [normalizeBoneName(s), s]));
  const tgtByNorm = new Map(tgt.map((t) => [normalizeBoneName(t), t]));
  const rows = [];
  const overrides = {};
  const missing = [];
  let mapped = 0;
  for (const p of preset.pairs) {
    const realSrc = srcByNorm.get(normalizeBoneName(p.source)) || null;
    const realTgt = p.target ? (tgtByNorm.get(normalizeBoneName(p.target)) || null) : null;
    let status = 'mapped';
    if (!realSrc) status = 'no-source';
    else if (!p.target) status = 'no-pair';
    else if (!realTgt) status = 'no-target';
    if (status === 'mapped') {
      mapped++;
      overrides[realSrc] = realTgt;
    } else {
      missing.push({ source: p.source, target: p.target, status, note: p.note || '' });
    }
    rows.push({ role: p.role, source: p.source, target: p.target, realSource: realSrc, realTarget: realTgt, status, note: p.note || '', side: p.side || null });
  }
  const total = preset.pairs.length;
  return {
    preset,
    rows,
    overrides,
    mapped,
    total,
    coveragePct: total ? Math.round((mapped / total) * 100) : 0,
    missing,
  };
}

// Đảo bên A <-> B trong kết quả applyMocapPreset (dùng khi kiểm bằng mắt
// thấy tay/chân UniRig bị ngược trái/phải): ghép cặp A/B theo vai trò
// (role bỏ hậu tố L/R + thứ tự xuất hiện trong nhóm vai trò đó — vì có
// cặp target null nên không được ghép theo chỉ số mảng). Cặp không có side
// giữ nguyên. Trả về bản sao mới.
export function swapPresetSides(applied) {
  if (!applied || !applied.preset) throw new Error('swapPresetSides: cần kết quả applyMocapPreset');
  const keyOf = (r, n) => `${String(r.role || '').replace(/[LR]$/, '')}#${n}`;
  const seen = { A: {}, B: {} };
  const byKey = {};
  for (const r of applied.rows) {
    if (r.side !== 'A' && r.side !== 'B') continue;
    const n = seen[r.side][r.role] = (seen[r.side][r.role] || 0) + 1;
    byKey[`${r.side}:${keyOf(r, n)}`] = r;
  }
  const swapMap = new Map();
  for (const k of Object.keys(byKey)) {
    if (!k.startsWith('A:')) continue;
    const a = byKey[k];
    const b = byKey[`B:${k.slice(2)}`];
    if (a && b && a.realTarget && b.realTarget) {
      swapMap.set(a.realTarget, b.realTarget);
      swapMap.set(b.realTarget, a.realTarget);
    }
  }
  const rows = applied.rows.map((r) => {
    if (!r.side || !r.realTarget || !swapMap.has(r.realTarget)) return { ...r };
    return { ...r, realTarget: swapMap.get(r.realTarget), target: swapMap.get(r.realTarget), swapped: true };
  });
  const overrides = {};
  for (const r of rows) {
    if (r.status === 'mapped' && r.realSource && r.realTarget) overrides[r.realSource] = r.realTarget;
  }
  return { ...applied, rows, overrides, swapped: true };
}

// Vai trò 23 (để bảng đo góc đi theo đúng thứ tự vai trò của mapping.js).
export const ROLE_ORDER = ROLES;

// ---------- browser app (guarded: never runs under Node) ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => {
    const t = document.getElementById('toast');
    if (t) { t.textContent = 'Lỗi: ' + err.message; t.classList.add('show'); }
    console.error(err);
  });
}

async function initApp() {
  const { Viewer } = await import('./viewer.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const THREE = await import('three');
  const { ProgressBar } = await import('./progress-bar.js');
  // js/auto-rig.js là browser-only (import THREE tĩnh) nên chỉ import động
  // ở đây; dùng measureBoneRotation() làm kiểm smoke sau Apply (xem đầu file).
  let measureBoneRotation = null;
  try {
    ({ measureBoneRotation } = await import('./auto-rig.js'));
  } catch (e) {
    console.warn('fbx-retarget: không nạp được js/auto-rig.js, bỏ qua kiểm smoke:', e.message);
  }
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 5000); };
  const viewer = new Viewer($('viewport'));
  const loader = new FBXLoader();
  const exporter = new GLTFExporter();

  // --- state ---
  let target = null; // { file, fbx, bones:[{object,name}], clips, mixer }
  let source = null; // { file, fbx, bones:[{object,name}], clips, mixer, srcAction }
  let useTargetClips = false;
  let selectedClipIndex = -1;
  let manualOverrides = {};
  let boneMapResult = null;
  let retargetedClip = null; // THREE.AnimationClip đã gắn lên rig đích
  let currentAction = null;
  let playing = false;
  let loopOn = true;
  let speed = 1;
  let isScrubbing = false;
  let boneTimer = 0;
  let loadSeq = 0;
  let measureResult = null;
  let smokeResult = null;

  const bar = new ProgressBar($('progress-box'), {
    label: '',
    cancellable: true,
    texts: {
      cancelBtn: 'Hủy',
      running: (d) => `Đang chạy ${d}`,
      done: (d) => `Xong trong ${d}`,
      stopped: (d) => `Dừng sau ${d}`,
      cancelledLabel: 'Đã hủy',
      cancelledAfter: (d) => `Đã hủy sau ${d}`,
      almostDone: 'Sắp xong',
      remaining: (d) => `Còn khoảng ${d} (ước tính)`,
    },
  });
  $('progress-box').style.display = 'none';

  // Trạng thái đọc được từ ngoài (probe kiểm chứng): chỉ số liệu, không DOM.
  const pub = window.FBXRetarget = {
    target: null, source: null, map: null, applied: false,
    clipName: null, measure: null, smoke: null, exported: null,
  };

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập file FBX đích (nhân vật đã rig).',
      'Tiếp theo: nhập file FBX nguồn clip, hoặc tick "Dùng clip trong chính file đích".',
      'Tiếp theo: xem bảng mapping, sửa tay cặp nào lệch tên rồi bấm Apply.',
      'Tiếp theo: bấm "Gắn clip lên rig đích (Apply)".',
      'Tiếp theo: phát thử clip đã gắn, bấm "Đo góc khớp trước/sau".',
      'Xong — phát thử, đo góc, xuất GLB.',
    ][n] || '';
  }
  setStep(0);

  function escapeHtml(s) {
    return String(s).replace(/[&<>\"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import-target').addEventListener('click', () => $('file-target-input').click());
  $('btn-import-target2').addEventListener('click', () => $('file-target-input').click());
  $('btn-import-target3').addEventListener('click', () => $('file-target-input').click());
  $('btn-import-source').addEventListener('click', () => $('file-source-input').click());

  // --- hiển thị ---
  let wire = false;
  let skeleton = false;
  const setWire = (v) => {
    wire = v;
    $('btn-wire2').classList.toggle('on', v);
    if (viewer.model) viewer.setDisplayMode(v ? 'wireframe' : 'material');
  };
  $('btn-wire2').addEventListener('click', () => setWire(!wire));
  const setSkeleton = (v) => {
    skeleton = v;
    $('btn-skeleton2').classList.toggle('on', v);
    viewer.setSkeletonVisible(v);
  };
  $('btn-skeleton2').addEventListener('click', () => setSkeleton(!skeleton));
  $('opt-grid').addEventListener('change', (e) => viewer.setGrid(e.target.checked));
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-reset-view').addEventListener('click', () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); });

  // --- tùy chọn phát lại ---
  $('opt-loop').addEventListener('change', (e) => {
    loopOn = e.target.checked;
    if (currentAction) {
      currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      currentAction.clampWhenFinished = !loopOn;
    }
  });
  $('speed-select').addEventListener('change', (e) => {
    speed = parseFloat(e.target.value) || 1;
    if (currentAction) currentAction.timeScale = speed;
  });

  function readFileAbortable(file, signal) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const onAbort = () => { try { reader.abort(); } catch { /* noop */ } };
      if (signal) {
        if (signal.aborted) { reject(new DOMException('Đã hủy', 'AbortError')); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      reader.onload = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve(reader.result);
      };
      reader.onerror = () => reject(reader.error || new Error('Không đọc được file'));
      reader.onabort = () => reject(new DOMException('Đã hủy', 'AbortError'));
      reader.readAsArrayBuffer(file);
    });
  }

  function collectBones(fbx) {
    const bones = [];
    // FBXLoader.parse() trả về THREE.Group trực tiếp, KHÔNG phải {scene}
    // như GLTFLoader — traverse thẳng trên Group.
    fbx.traverse((o) => {
      if (o.isBone) bones.push({ object: o, name: o.name || '(không tên)' });
    });
    return bones;
  }

  function renderStats() {
    let tris = 0, verts = 0, meshes = 0;
    if (target) {
      target.fbx.traverse((o) => {
        if (o.isMesh || o.isSkinnedMesh) {
          meshes++;
          const g = o.geometry;
          if (g && g.attributes && g.attributes.position) {
            verts += g.attributes.position.count;
            tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
          }
        }
      });
    }
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>${target ? target.bones.length : '—'}</b><span>Xương đích</span></div>
      <div><b>${source ? source.bones.length : '—'}</b><span>Xương nguồn</span></div>
      <div><b>${selectedClipIndex >= 0 && source ? displayClipName(source.clips[selectedClipIndex].name) : '—'}</b><span>Clip đã chọn</span></div>
      <div><b>${retargetedClip ? retargetedClip.tracks.length : '—'}</b><span>Track sau Apply</span></div>
      <div><b>${tris ? tris.toLocaleString('en-US') : '—'}</b><span>Tam giác đích</span></div>
      <div><b>${verts ? verts.toLocaleString('en-US') : '—'}</b><span>Đỉnh đích</span></div>
    </div>
    <p class="muted" style="margin-top:8px">Đích: ${target ? escapeHtml(target.file.name) : '—'} · Nguồn: ${source ? escapeHtml(source.file.name) : '—'}</p>
    <p class="muted">Xuất GLB: trình duyệt không xuất FBX trực tiếp (FBX là định dạng độc quyền, three.js không có FBX writer) — chỉ xuất GLB, mở lại được bằng glTF Viewer / Blender.</p>`;
  }

  // --- nạp file đích ---
  async function loadTarget(file) {
    if (!file) return;
    if (!/\.fbx$/i.test(file.name)) { toast('File đích phải là .fbx.'); return; }
    const seq = ++loadSeq;
    $('progress-box').style.display = '';
    bar.start(3, 'Đọc file đích…');
    try {
      const buf = await readFileAbortable(file, bar.signal);
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(1, 3, 'Phân tích FBX đích…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      // FBXLoader r160 KHÔNG có parseAsync (chỉ GLTFLoader/GLTFExporter
      // mới có) — parse() là đồng bộ. Hủy chỉ có tác dụng giữa các bước:
      // nếu bấm Hủy đúng lúc đang phân tích, kết quả sẽ bị bỏ (kiểm tra
      // seq/abort ngay sau parse). parse() trả về THREE.Group trực tiếp,
      // KHÔNG phải {scene} như GLTFLoader.
      const fbx = loader.parse(buf, '');
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(2, 3, 'Dựng xương đích + clip…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      setupTarget(fbx, file);
      bar.complete(`Đã tải đích: ${file.name} — ${target.bones.length} xương, ${target.clips.length} clip`);
    } catch (err) {
      if (err && (err.name === 'AbortError' || (bar.signal && bar.signal.aborted))) return;
      console.error(err);
      bar.fail('Không tải được file đích: ' + (err && err.message ? err.message : err));
      toast('Không tải được file đích: ' + (err && err.message ? err.message : err));
    }
  }

  function setupTarget(fbx, file) {
    if (target && target.mixer) target.mixer.stopAllAction();
    if (currentAction) currentAction.stop();
    currentAction = null;
    retargetedClip = null;
    playing = false;
    measureResult = null;
    smokeResult = null;
    pub.applied = false;
    pub.clipName = null;
    pub.measure = null;
    pub.smoke = null;
    pub.exported = null;
    setPlaybackEnabled(false);
    $('btn-apply').disabled = true;
    $('btn-measure').disabled = true;
    $('btn-export-glb').disabled = true;
    target = { file, fbx, bones: collectBones(fbx), clips: fbx.animations || [], mixer: new THREE.AnimationMixer(fbx) };
    viewer.setObject(fbx);
    // Bảng xương đích chạy theo đúng bộ xương mới (không giữ hàng cũ).
    const br = $('bone-rows');
    br.innerHTML = '<tr><td colspan="3" class="muted">Chưa phát clip.</td></tr>';
    delete br.dataset.built;
    if (skeleton) viewer.setSkeletonVisible(true);
    if (wire) viewer.setDisplayMode('wireframe');
    $('empty-state').style.display = 'none';
    $('target-info').textContent = `${file.name} — ${target.bones.length} xương, ${target.clips.length} clip, ${formatBytes(file.size)}`;
    pub.target = { file: file.name, bones: target.bones.length, clips: target.clips.length, boneNames: target.bones.map((b) => b.name) };
    const st = $('char-status');
    st.textContent = `Đích: ${file.name} — ${target.bones.length} xương`;
    st.classList.remove('bad');
    st.classList.add('ok');
    if (!target.bones.length) {
      toast('File đích không có xương nào — cần file nhân vật đã rig.');
      return;
    }
    if (useTargetClips) useTargetAsSource();
    else setStep(1);
    renderStats();
    rebuildMapping();
  }

  // --- nạp file nguồn clip ---
  async function loadSource(file) {
    if (!file) return;
    if (!/\.fbx$/i.test(file.name)) { toast('File nguồn phải là .fbx.'); return; }
    const seq = ++loadSeq;
    $('progress-box').style.display = '';
    bar.start(3, 'Đọc file nguồn…');
    try {
      const buf = await readFileAbortable(file, bar.signal);
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(1, 3, 'Phân tích FBX nguồn…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      // FBXLoader r160 KHÔNG có parseAsync — parse() đồng bộ, trả về
      // THREE.Group trực tiếp (xem chú thích ở loadTarget).
      const fbx = loader.parse(buf, '');
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(2, 3, 'Dựng xương nguồn + clip…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      setupSource(fbx, file);
      bar.complete(`Đã tải nguồn: ${file.name} — ${source.bones.length} xương, ${source.clips.length} clip`);
    } catch (err) {
      if (err && (err.name === 'AbortError' || (bar.signal && bar.signal.aborted))) return;
      console.error(err);
      bar.fail('Không tải được file nguồn: ' + (err && err.message ? err.message : err));
      toast('Không tải được file nguồn: ' + (err && err.message ? err.message : err));
    }
  }

  function setupSource(fbx, file) {
    selectedClipIndex = -1;
    manualOverrides = {};
    boneMapResult = null;
    retargetedClip = null;
    playing = false;
    setPlaybackEnabled(false);
    $('btn-apply').disabled = true;
    $('btn-measure').disabled = true;
    $('btn-export-glb').disabled = true;
    source = { file, fbx, bones: collectBones(fbx), clips: fbx.animations || [], mixer: new THREE.AnimationMixer(fbx), srcAction: null };
    $('source-info').textContent = `${file.name} — ${source.bones.length} xương, ${source.clips.length} clip, ${formatBytes(file.size)}`;
    pub.source = { file: file.name, bones: source.bones.length, clips: source.clips.length, clipNames: source.clips.map((c) => displayClipName(c.name)), boneNames: source.bones.map((b) => b.name) };
    renderClipList();
    if (!source.clips.length) {
      $('clip-list').innerHTML = '<p class="muted">File nguồn không có clip hoạt ảnh nào. Chọn file khác, hoặc tick "Dùng clip trong chính file đích".</p>';
      toast('File nguồn không có clip hoạt ảnh.');
    } else {
      selectClip(0);
    }
    setStep(2);
    renderStats();
  }

  // Dùng clip trong chính file đích làm nguồn (không cần file nguồn riêng).
  function useTargetAsSource() {
    if (!target) return;
    selectedClipIndex = -1;
    manualOverrides = {};
    boneMapResult = null;
    retargetedClip = null;
    source = { file: target.file, fbx: target.fbx, bones: target.bones, clips: target.clips, mixer: target.mixer, srcAction: null };
    $('source-info').textContent = `Dùng clip trong chính file đích — ${source.clips.length} clip`;
    pub.source = { file: target.file.name + ' (chính file đích)', bones: source.bones.length, clips: source.clips.length, clipNames: source.clips.map((c) => displayClipName(c.name)), boneNames: source.bones.map((b) => b.name) };
    renderClipList();
    if (!source.clips.length) {
      $('clip-list').innerHTML = '<p class="muted">File đích không có clip nào — cần nạp thêm file nguồn clip.</p>';
      toast('File đích không có clip nào.');
    } else {
      selectClip(0);
    }
    setStep(2);
    renderStats();
  }

  $('opt-use-target-clips').addEventListener('change', (e) => {
    useTargetClips = e.target.checked;
    $('btn-import-source').disabled = useTargetClips;
    $('file-source-input').disabled = useTargetClips;
    if (useTargetClips) {
      if (target) useTargetAsSource();
      else toast('Nhập file đích trước — clip sẽ lấy trong chính file đó.');
    } else if (target) {
      source = null;
      selectedClipIndex = -1;
      boneMapResult = null;
      $('source-info').textContent = 'Chưa chọn file nguồn.';
      $('clip-list').innerHTML = '';
      $('clip-count').textContent = 'Chưa có clip — nhập file .fbx nguồn.';
      pub.source = null;
      pub.map = null;
      setStep(1);
      rebuildMapping();
      renderStats();
    }
  });

  $('file-target-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadTarget(f);
    e.target.value = '';
  });
  $('file-source-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadSource(f);
    e.target.value = '';
  });

  function renderClipList() {
    const box = $('clip-list');
    box.innerHTML = '';
    if (!source) return;
    source.clips.forEach((clip, i) => {
      const b = document.createElement('button');
      b.className = 'clip-btn';
      b.type = 'button';
      b.innerHTML = `<b>${escapeHtml(displayClipName(clip.name))}</b><span>${formatTime(clip.duration)} · ${frameCount(clip.duration)} khung @${DISPLAY_FPS}fps · ${clip.tracks.length} track</span>`;
      b.title = clip.name || '';
      b.addEventListener('click', () => selectClip(i));
      box.appendChild(b);
    });
    $('clip-count').textContent = source.clips.length
      ? `${source.clips.length} clip trong file nguồn`
      : 'Chưa có clip — nhập file .fbx có hoạt ảnh.';
  }

  function selectClip(i) {
    if (!source || !source.clips.length) return;
    selectedClipIndex = ((i % source.clips.length) + source.clips.length) % source.clips.length;
    manualOverrides = {};
    if (typeof presetApplied !== 'undefined') { presetApplied = null; renderPresetResult(); }
    document.querySelectorAll('#clip-list .clip-btn').forEach((el, j) => {
      el.classList.toggle('active', j === selectedClipIndex);
    });
    rebuildMapping();
    renderStats();
    setStep(3);
  }

  // --- bảng mapping ---
  function roleLabelsByBone(boneNames) {
    const r = summarizeRoles(boneNames);
    const out = {};
    for (const role of ROLES) {
      const b = r.map[role.id];
      if (!b) continue;
      const shared = r.shared && r.shared[role.id];
      const label = `${role.label}${shared ? ' (dùng chung)' : ''}`;
      out[b] = out[b] ? `${out[b]}; ${label}` : label;
    }
    return out;
  }

  function rebuildMapping() {
    const tbody = $('map-rows');
    const summary = $('map-summary');
    const missingBox = $('map-missing');
    if (!target || !source || selectedClipIndex < 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted">Nạp file đích + file nguồn rồi chọn 1 clip để xem bảng mapping.</td></tr>';
      summary.textContent = 'Chưa đủ dữ kiện để map.';
      missingBox.textContent = '';
      $('btn-apply').disabled = true;
      pub.map = null;
      return;
    }
    const clip = source.clips[selectedClipIndex];
    const trackCounts = countTracksByBone(clip);
    const srcNames = source.bones.map((b) => b.name);
    const tgtNames = target.bones.map((b) => b.name);
    boneMapResult = buildBoneMap(srcNames, tgtNames, manualOverrides);
    const animated = Object.keys(trackCounts);
    const animMapped = animated.filter((n) => boneMapResult.map[n]).length;
    const animCoverage = animated.length ? Math.round((animMapped / animated.length) * 100) : 0;
    const tgtRoles = summarizeRoles(tgtNames);
    const srcRoles = summarizeRoles(srcNames);
    summary.innerHTML = `Map theo tên: <b>${boneMapResult.mapped}/${boneMapResult.total} xương (${boneMapResult.coveragePct}%)</b> · ` +
      `Xương có track trong clip: <b>${animMapped}/${animated.length} (${animCoverage}%)</b> · ` +
      `Vai trò 23: đích ${tgtRoles.mapped}/23${Object.keys(tgtRoles.shared || {}).length ? ` (${Object.keys(tgtRoles.shared).length} dùng chung)` : ''}, nguồn ${srcRoles.mapped}/23.`;
    const missingAnim = animated.filter((n) => !boneMapResult.map[n]);
    missingBox.innerHTML = missingAnim.length
      ? `<b>Xương thiếu (có track trong clip nhưng không map được — tên ghi đúng như trong file, không bịa):</b> ${missingAnim.map(escapeHtml).join(', ')}`
      : 'Không thiếu xương nào có track trong clip.';
    const labels = roleLabelsByBone(srcNames);
    tbody.innerHTML = '';
    const ordered = [...boneMapResult.rows].sort((a, b) => {
      const ta = trackCounts[a.source] || 0, tb = trackCounts[b.source] || 0;
      if (tb !== ta) return tb - ta;
      return a.source.localeCompare(b.source);
    });
    for (const row of ordered) {
      const tr = document.createElement('tr');
      tr.className = row.target ? '' : 'missing';
      const tdSrc = document.createElement('td');
      tdSrc.textContent = row.source;
      const tdRole = document.createElement('td');
      tdRole.textContent = labels[row.source] || '—';
      tdRole.className = 'muted';
      const tdTgt = document.createElement('td');
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', `Xương đích cho ${row.source}`);
      sel.dataset.source = row.source;
      const opt0 = document.createElement('option');
      opt0.value = '';
      opt0.textContent = '(không map)';
      sel.appendChild(opt0);
      for (const t of tgtNames) {
        const o = document.createElement('option');
        o.value = t;
        o.textContent = t;
        sel.appendChild(o);
      }
      sel.value = row.target || '';
      sel.addEventListener('change', () => {
        manualOverrides[row.source] = sel.value || null;
        rebuildMapping();
      });
      tdTgt.appendChild(sel);
      const tdStatus = document.createElement('td');
      const badge = row.status === 'matched' ? '✓ Khớp tên'
        : row.status === 'matched-manual' ? '✓ Sửa tay'
        : row.status === 'manual-off' ? '— Tắt tay'
        : row.status === 'manual-invalid' ? '✗ Tên đích không có trong file'
        : '✗ Thiếu';
      tdStatus.textContent = `${badge}${trackCounts[row.source] ? ` · ${trackCounts[row.source]} track` : ' · không có track'}`;
      tr.appendChild(tdSrc);
      tr.appendChild(tdRole);
      tr.appendChild(tdTgt);
      tr.appendChild(tdStatus);
      tbody.appendChild(tr);
    }
    $('btn-apply').disabled = false;
    pub.map = {
      clip: displayClipName(clip.name),
      mapped: boneMapResult.mapped, total: boneMapResult.total, coveragePct: boneMapResult.coveragePct,
      animatedMapped: animMapped, animatedTotal: animated.length, animatedCoveragePct: animCoverage,
      missingAnimated: missingAnim, manualCount: boneMapResult.manualCount,
      targetRoles: tgtRoles.summary, sourceRoles: srcRoles.summary,
    };
  }

  $('btn-reset-map').addEventListener('click', () => {
    manualOverrides = {};
    presetApplied = null;
    renderPresetResult();
    rebuildMapping();
    toast('Đã đặt lại map tay về map tự động theo tên.');
  });

  // --- preset mapping mocap (Mixamo 41 <-> CMU 31 <-> UniRig 34) ---
  let presetApplied = null;
  function renderPresetResult() {
    const box = $('preset-result');
    const tbody = $('preset-rows');
    if (!box || !tbody) return;
    if (!presetApplied) {
      box.textContent = 'Chưa áp preset — chọn preset rồi bấm "Áp preset".';
      tbody.innerHTML = '<tr><td colspan="4" class="muted">Chưa áp preset.</td></tr>';
      const sw = $('btn-swap-sides');
      if (sw) sw.disabled = true;
      return;
    }
    const a = presetApplied;
    box.innerHTML = `Preset <b>${escapeHtml(a.preset.label)}</b>: map được <b>${a.mapped}/${a.total} cặp (${a.coveragePct}%)</b>` +
      (a.preset.sideNote ? `<br><span class="muted">${escapeHtml(a.preset.sideNote)}</span>` : '') +
      (a.swapped ? '<br><span class="muted">Đã đổi bên trái/phải (A ↔ B).</span>' : '');
    tbody.innerHTML = '';
    for (const r of a.rows) {
      const tr = document.createElement('tr');
      if (r.status !== 'mapped') tr.className = 'missing';
      const badge = r.status === 'mapped' ? '✓ Map được'
        : r.status === 'no-source' ? '✗ Nguồn không có xương này'
        : r.status === 'no-target' ? '✗ Đích không có xương này'
        : '— Không có cặp tương đương';
      const tds = [r.source, r.realTarget || r.target || '—', badge + (r.note ? ` — ${r.note}` : ''), r.side ? `Bên ${r.side}` : '—'];
      tds.forEach((txt, i) => {
        const td = document.createElement('td');
        td.textContent = txt;
        if (i === 2) td.className = r.status === 'mapped' ? '' : 'warn-text';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    const sw = $('btn-swap-sides');
    if (sw) sw.disabled = !a.rows.some((r) => r.side);
    if (pub) pub.preset = { id: a.preset.id, mapped: a.mapped, total: a.total, coveragePct: a.coveragePct, swapped: !!a.swapped };
  }
  const presetSel = $('mocap-preset');
  if (presetSel) {
    for (const p of MOCAP_PRESETS) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.label;
      presetSel.appendChild(o);
    }
  }
  $('btn-apply-preset').addEventListener('click', () => {
    if (!target || !source) { toast('Nạp file đích + file nguồn trước rồi mới áp preset.'); return; }
    const srcNames = source.bones.map((b) => b.name);
    const tgtNames = target.bones.map((b) => b.name);
    presetApplied = applyMocapPreset(presetSel.value, srcNames, tgtNames);
    manualOverrides = { ...presetApplied.overrides };
    renderPresetResult();
    rebuildMapping();
    toast(t(getLang(), 'fbxMocapPresetApplied', { mapped: presetApplied.mapped, total: presetApplied.total, pct: presetApplied.coveragePct }));
  });
  $('btn-swap-sides').addEventListener('click', () => {
    if (!presetApplied) return;
    presetApplied = swapPresetSides(presetApplied);
    manualOverrides = { ...presetApplied.overrides };
    renderPresetResult();
    rebuildMapping();
    toast(mt('fbxMocapSwapSidesDone', 'Đã đổi bên trái/phải của preset — kiểm bằng mắt rồi Apply lại nếu cần.'));
  });

  // --- Apply ---
  function plainClip(threeClip) {
    return {
      name: threeClip.name,
      duration: threeClip.duration,
      tracks: threeClip.tracks.map((t) => ({ name: t.name, times: t.times, values: t.values })),
    };
  }

  function buildThreeClip(plain, threeClipName) {
    const tracks = [];
    for (const tr of plain.tracks) {
      const { prop } = splitTrackName(tr.name);
      const times = tr.times;
      const values = tr.values;
      if (prop === 'quaternion') tracks.push(new THREE.QuaternionKeyframeTrack(tr.name, times, values));
      else if (prop === 'position' || prop === 'scale') tracks.push(new THREE.VectorKeyframeTrack(tr.name, times, values));
      else tracks.push(new THREE.NumberKeyframeTrack(tr.name, times, values));
    }
    const clip = new THREE.AnimationClip(threeClipName, plain.duration, tracks);
    return clip;
  }

  async function applyRetarget() {
    if (!target || !source || selectedClipIndex < 0 || !boneMapResult) {
      toast('Chưa đủ dữ kiện: cần file đích + file nguồn + 1 clip.');
      return;
    }
    const clip = source.clips[selectedClipIndex];
    const trackCounts = countTracksByBone(clip);
    const animated = Object.keys(trackCounts);
    if (!animated.length) {
      toast('Clip này không có track xương nào — không có gì để gắn.');
      return;
    }
    const animMapped = animated.filter((n) => boneMapResult.map[n]).length;
    const animCoverage = animMapped / animated.length;
    if (animCoverage < APPLY_MIN_COVERAGE) {
      const missing = animated.filter((n) => !boneMapResult.map[n]);
      toast(`Chưa Apply: chỉ map được ${animMapped}/${animated.length} xương có track (${Math.round(animCoverage * 100)}% < 80%). Sửa tay các cặp lệch tên hoặc chọn file khác. Thiếu: ${missing.join(', ')}`);
      return;
    }
    $('progress-box').style.display = '';
    bar.start(4, 'Sao chép clip nguồn…');
    try {
      // Bước 1-2: đổi tên track theo map (pure) + dựng lại THREE clip.
      const plain = plainClip(clip);
      if (bar.signal.aborted) return;
      bar.setProgress(1, 4, 'Đổi tên track theo map xương…');
      if (bar.signal.aborted) return;
      const remapped = retargetClipData(plain, boneMapResult.map);
      if (bar.signal.aborted) return;
      bar.setProgress(2, 4, 'Gắn clip lên rig đích…');
      if (bar.signal.aborted) return;
      // Chống dồn tư thế (lỗi đã biết trên animation.html): dừng hẳn action
      // cũ + reset về tư thế nghỉ THẬT trước khi tạo action mới.
      if (currentAction) currentAction.stop();
      target.mixer.stopAllAction();
      currentAction = null;
      viewer.resetPose();
      retargetedClip = buildThreeClip(remapped, `${displayClipName(clip.name)} (retarget)`);
      currentAction = target.mixer.clipAction(retargetedClip);
      currentAction.reset();
      currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      currentAction.clampWhenFinished = !loopOn;
      currentAction.timeScale = speed;
      currentAction.paused = true;
      currentAction.play();
      playing = false;
      target.mixer.update(0);
      if (bar.signal.aborted) return;
      bar.setProgress(3, 4, 'Kiểm rig đích còn biến dạng được…');
      // Kiểm smoke bằng luồng hiện có (js/auto-rig.js): xoay xương tay/chân
      // đích 30° và đo mesh dịch chuyển thật. Bỏ qua êm nếu không đo được.
      smokeResult = null;
      if (measureBoneRotation) {
        try {
          const tgtRoles = summarizeRoles(target.bones.map((b) => b.name));
          const bone = tgtRoles.map.upperArmL || tgtRoles.map.thighL || tgtRoles.map.hips;
          if (bone) smokeResult = measureBoneRotation(target.fbx, bone, 'x', 30);
        } catch (e) {
          console.warn('fbx-retarget: kiểm smoke thất bại (không chặn Apply):', e.message);
          smokeResult = { error: e.message };
        }
      }
      pub.smoke = smokeResult;
      pub.applied = true;
      pub.clipName = displayClipName(clip.name);
      setPlaybackEnabled(true);
      $('btn-measure').disabled = false;
      $('btn-export-glb').disabled = false;
      $('seek').max = String(Math.max(frameCount(retargetedClip.duration), 1));
      $('seek').value = '0';
      updateTimeUI();
      updatePlayButton();
      setStep(4);
      renderStats();
      const smokeTxt = smokeResult && !smokeResult.error
        ? ` Kiểm smoke: xoay ${smokeResult.bone} 30° → mesh dịch tối đa ${(smokeResult.maxDisp * 1000).toFixed(1)} mm (${smokeResult.affected}/${smokeResult.sampled} đỉnh).`
        : '';
      bar.complete(`Đã gắn "${displayClipName(clip.name)}" lên rig đích — ${remapped.mappedTracks} track giữ, ${remapped.droppedTracks} track bỏ.${smokeTxt}`);
      toast(`Đã gắn clip "${displayClipName(clip.name)}" — ${remapped.mappedTracks} track, bỏ ${remapped.droppedTracks} track.`);
    } catch (err) {
      if (err && (err.name === 'AbortError' || (bar.signal && bar.signal.aborted))) return;
      console.error(err);
      bar.fail('Apply thất bại: ' + (err && err.message ? err.message : err));
      toast('Apply thất bại: ' + (err && err.message ? err.message : err));
    }
  }

  $('btn-apply').addEventListener('click', applyRetarget);

  // --- phát lại clip đã gắn ---
  function setPlaybackEnabled(enabled) {
    for (const id of ['btn-play', 'btn-stop', 'seek', 'speed-select']) {
      $(id).disabled = !enabled;
    }
  }
  setPlaybackEnabled(false);

  function updatePlayButton() {
    $('btn-play').textContent = playing ? 'Tạm dừng' : 'Phát';
    $('btn-play').classList.toggle('on', playing);
  }

  function setPlaying(v) {
    if (!currentAction) return;
    if (v && !loopOn && currentAction.time >= currentAction.getClip().duration - 1e-3) {
      currentAction.time = 0;
    }
    playing = v;
    currentAction.paused = !v;
    updatePlayButton();
  }

  $('btn-play').addEventListener('click', () => setPlaying(!playing));
  $('btn-stop').addEventListener('click', () => {
    if (!currentAction) return;
    currentAction.stop();
    target.mixer.stopAllAction();
    viewer.resetPose();
    currentAction = target.mixer.clipAction(retargetedClip);
    currentAction.reset();
    currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    currentAction.clampWhenFinished = !loopOn;
    currentAction.timeScale = speed;
    currentAction.paused = true;
    currentAction.play();
    playing = false;
    target.mixer.update(0);
    $('seek').value = '0';
    updateTimeUI();
    updatePlayButton();
    updateBoneTable();
  });

  $('seek').addEventListener('input', () => {
    if (!currentAction) return;
    isScrubbing = true;
    const clip = retargetedClip;
    const t = Math.min(frameToTime(parseInt($('seek').value, 10) || 0), Math.max(clip.duration - 0.001, 0));
    playing = false;
    currentAction.paused = true;
    currentAction.time = t;
    target.mixer.update(0);
    updateTimeUI();
    updateBoneTable();
    updatePlayButton();
  });
  $('seek').addEventListener('change', () => { isScrubbing = false; });

  function updateTimeUI() {
    if (!currentAction || !retargetedClip) {
      $('time-label').textContent = '— / —';
      $('frame-label').textContent = 'Khung — / —';
      return;
    }
    const t = currentAction.time;
    if (!isScrubbing) $('seek').value = String(timeToFrame(t));
    $('time-label').textContent = `${formatTime(t)} / ${formatTime(retargetedClip.duration)}`;
    $('frame-label').textContent = `Khung ${timeToFrame(t)} / ${frameCount(retargetedClip.duration)}`;
  }

  // --- bảng xương đích đang chạy ---
  function updateBoneTable() {
    const tbody = $('bone-rows');
    if (!target || !target.bones.length) return;
    if (!tbody.dataset.built) {
      tbody.innerHTML = '';
      for (const b of target.bones) {
        const tr = document.createElement('tr');
        const nameTd = document.createElement('td');
        nameTd.textContent = b.name;
        const eulerTd = document.createElement('td');
        eulerTd.className = 'num';
        const deltaTd = document.createElement('td');
        deltaTd.className = 'num';
        tr.appendChild(nameTd);
        tr.appendChild(eulerTd);
        tr.appendChild(deltaTd);
        tbody.appendChild(tr);
        b.row = tr; b.eulerCell = eulerTd; b.deltaCell = deltaTd;
      }
      tbody.dataset.built = '1';
    }
    let moving = 0, hot = 0;
    for (const b of target.bones) {
      if (!b.row) continue;
      const q = b.object.quaternion;
      const e = quatToEulerDeg(q);
      const rest = viewer.restPose.get(b.object);
      const delta = rest ? quatAngleDeg(q, rest.quaternion) : 0;
      b.eulerCell.textContent = `${e.x.toFixed(0)}, ${e.y.toFixed(0)}, ${e.z.toFixed(0)}`;
      b.deltaCell.textContent = delta.toFixed(1) + '°';
      const cls = delta >= 10 ? 'hot' : delta >= 3 ? 'moving' : '';
      b.row.classList.toggle('hot', cls === 'hot');
      b.row.classList.toggle('moving', cls === 'moving');
      if (cls) moving++;
      if (cls === 'hot') hot++;
    }
    $('bone-moving-count').textContent = moving
      ? `${moving} xương đang chuyển động (${hot} mạnh ≥10°)`
      : 'Không có xương nào lệch khỏi tư thế nghỉ.';
  }

  // --- đo góc khớp trước/sau ---
  function samplePose(mixer, action, boneObj, t) {
    action.time = t;
    mixer.update(0);
    return boneObj.quaternion.clone();
  }

  async function measureJoints() {
    if (!target || !source || selectedClipIndex < 0 || !retargetedClip || !currentAction) {
      toast('Cần Apply xong mới đo được góc khớp.');
      return;
    }
    const srcClip = source.clips[selectedClipIndex];
    const wasPlaying = playing;
    setPlaying(false);
    $('btn-measure').disabled = true;
    $('progress-box').style.display = '';
    bar.start(3, 'Chuẩn bị đo góc khớp…');
    try {
      // Đo lần lượt, mỗi lúc chỉ có ĐÚNG 1 action active trên mỗi mixer
      // (2 action cùng chạy trên 1 mixer sẽ blend vào nhau): dừng action
      // đích khi đo nguồn, và ngược lại; cuối cùng dựng lại action đích.
      if (currentAction) currentAction.stop();
      target.mixer.stopAllAction();
      source.mixer.stopAllAction();
      const srcAction = source.mixer.clipAction(srcClip);
      srcAction.reset();
      srcAction.setLoop(THREE.LoopOnce, 1);
      srcAction.clampWhenFinished = true;
      srcAction.play();
      srcAction.paused = true;
      const srcRoles = summarizeRoles(source.bones.map((b) => b.name));
      const tgtRoles = summarizeRoles(target.bones.map((b) => b.name));
      const srcByName = new Map(source.bones.map((b) => [b.name, b.object]));
      const tgtByName = new Map(target.bones.map((b) => [b.name, b.object]));
      const rows = [];
      const duration = retargetedClip.duration;
      const times = MEASURE_FRACTIONS.map((f) => f * duration);
      bar.setProgress(1, 3, 'Đo góc nguồn ở 3 mẫu thời gian…');
      await new Promise((r) => setTimeout(r, 0)); // nhường UI vẽ thanh
      if (bar.signal.aborted) return;
      // Góc nguồn: sample rồi lưu lại (không giữ action nguồn chạy tiếp).
      const srcSamples = new Map(); // roleId -> [{quat}] theo 3 mẫu
      for (const role of ROLES) {
        const sName = srcRoles.map[role.id];
        if (!sName || !srcByName.has(sName)) continue;
        srcSamples.set(role.id, times.map((t) => samplePose(source.mixer, srcAction, srcByName.get(sName), t)));
      }
      srcAction.stop();
      source.mixer.stopAllAction();
      if (bar.signal.aborted) return;
      bar.setProgress(2, 3, 'Đo góc đích ở 3 mẫu thời gian…');
      await new Promise((r) => setTimeout(r, 0));
      if (bar.signal.aborted) return;
      const dstAction = target.mixer.clipAction(retargetedClip);
      dstAction.reset();
      dstAction.setLoop(THREE.LoopOnce, 1);
      dstAction.clampWhenFinished = true;
      dstAction.play();
      dstAction.paused = true;
      for (const role of ROLES) {
        const sName = srcRoles.map[role.id];
        const tName = tgtRoles.map[role.id];
        const sQuats = srcSamples.get(role.id);
        if (!sName || !tName || !sQuats || !tgtByName.has(tName)) continue;
        const tObj = tgtByName.get(tName);
        let maxDelta = 0;
        let midSrc = null, midDst = null;
        for (let k = 0; k < times.length; k++) {
          const tq = samplePose(target.mixer, dstAction, tObj, times[k]);
          const d = quatAngleDeg(sQuats[k], tq);
          if (d > maxDelta) maxDelta = d;
          if (k === 1) { midSrc = quatToEulerDeg(sQuats[k]); midDst = quatToEulerDeg(tq); }
        }
        rows.push({ role: role.label, srcName: sName, dstName: tName, midSrc, midDst, maxDelta, verdict: classifyJointDelta(maxDelta) });
      }
      dstAction.stop();
      if (bar.signal.aborted) return;
      bar.setProgress(2, 3, 'Vẽ bảng kết quả…');
      // Khôi phục: dừng action đo, về khung 0 của clip đã gắn.
      target.mixer.stopAllAction();
      viewer.resetPose();
      currentAction = target.mixer.clipAction(retargetedClip);
      currentAction.reset();
      currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      currentAction.clampWhenFinished = !loopOn;
      currentAction.timeScale = speed;
      currentAction.paused = true;
      currentAction.play();
      target.mixer.update(0);
      updateTimeUI();
      updateBoneTable();
      const bad = rows.filter((r) => r.verdict === 'bad').length;
      const warn = rows.filter((r) => r.verdict === 'warn').length;
      const ok = rows.filter((r) => r.verdict === 'ok').length;
      const maxD = rows.length ? Math.max(...rows.map((r) => r.maxDelta)) : 0;
      measureResult = { rows: rows.length, ok, warn, bad, maxDeltaDeg: +maxD.toFixed(1) };
      pub.measure = measureResult;
      const tbody = $('angle-rows');
      tbody.innerHTML = '';
      for (const r of rows) {
        const tr = document.createElement('tr');
        tr.className = r.verdict === 'bad' ? 'bad-row' : r.verdict === 'warn' ? 'warn-row' : '';
        const fmt = (e) => e ? `${e.x.toFixed(0)}, ${e.y.toFixed(0)}, ${e.z.toFixed(0)}` : '—';
        tr.innerHTML = `<td>${escapeHtml(r.role)}<br><span class="muted">${escapeHtml(r.srcName)} → ${escapeHtml(r.dstName)}</span></td>` +
          `<td class="num">${fmt(r.midSrc)}</td><td class="num">${fmt(r.midDst)}</td>` +
          `<td class="num">${r.maxDelta.toFixed(1)}°</td><td>${jointDeltaLabel(r.maxDelta)}</td>`;
        tbody.appendChild(tr);
      }
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted">Không có vai trò nào map được cả 2 phía để đo.</td></tr>';
      }
      $('angle-summary').innerHTML = `<b>${rows.length} vai trò đo được:</b> ${ok} khớp tốt (≤5°), ${warn} lệch nhẹ, ${bad} chênh lớn. ` +
        `Δ lớn nhất ${maxD.toFixed(1)}°. Góc lấy ở 50% thời lượng clip; Δ là lớn nhất trong 3 mẫu (25/50/75%). ` +
        `Δ lớn không tự động nghĩa là hỏng — apply copy nguyên giá trị track, nên Δ lớn thường do tư thế nghỉ gốc của 2 rig khác nhau; kiểm bằng mắt trên khung xem.`;
      bar.complete(`Đã đo ${rows.length} vai trò — ${ok} khớp tốt, ${warn} lệch nhẹ, ${bad} chênh lớn (Δ lớn nhất ${maxD.toFixed(1)}°)`);
      setStep(5);
      if (wasPlaying) setPlaying(true);
    } catch (err) {
      if (err && (err.name === 'AbortError' || (bar.signal && bar.signal.aborted))) return;
      console.error(err);
      bar.fail('Đo góc thất bại: ' + (err && err.message ? err.message : err));
      toast('Đo góc thất bại: ' + (err && err.message ? err.message : err));
    } finally {
      $('btn-measure').disabled = false;
    }
  }

  $('btn-measure').addEventListener('click', measureJoints);

  // --- xuất GLB ---
  async function exportGLB() {
    if (!target || !retargetedClip) {
      toast('Cần Apply xong mới xuất được GLB.');
      return;
    }
    const outName = retargetFileName(target.file.name, displayClipName(source.clips[selectedClipIndex].name));
    $('progress-box').style.display = '';
    bar.start(3, 'Chuẩn bị scene xuất…');
    try {
      if (bar.signal.aborted) return;
      bar.setProgress(1, 3, 'Xuất GLB (GLTFExporter)…');
      if (bar.signal.aborted) return;
      const buf = await new Promise((resolve, reject) => {
        exporter.parse(target.fbx, resolve, reject, { binary: true, animations: [retargetedClip] });
      });
      if (bar.signal.aborted) return;
      bar.setProgress(2, 3, 'Tải file về…');
      const blob = new Blob([buf], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      pub.exported = { file: outName, bytes: buf.byteLength || buf.length || 0 };
      bar.complete(`Đã xuất ${outName} (${formatBytes(pub.exported.bytes)}) — trình duyệt không xuất FBX trực tiếp, chỉ xuất GLB.`);
      toast(`Đã xuất ${outName}.`);
    } catch (err) {
      if (err && (err.name === 'AbortError' || (bar.signal && bar.signal.aborted))) return;
      console.error(err);
      bar.fail('Xuất GLB thất bại: ' + (err && err.message ? err.message : err));
      toast('Xuất GLB thất bại: ' + (err && err.message ? err.message : err));
    }
  }

  $('btn-export-glb').addEventListener('click', exportGLB);

  // Vòng lặp vẽ của Viewer gọi hook này mỗi khung hình.
  viewer.onTick = (dt) => {
    if (playing && target && target.mixer && currentAction && !currentAction.paused) target.mixer.update(dt);
    if (currentAction) updateTimeUI();
    boneTimer += dt;
    if (boneTimer >= 0.25) { boneTimer = 0; updateBoneTable(); }
  };

  renderStats();
}
