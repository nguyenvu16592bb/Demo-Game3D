// videomocap-presets.js — preset pipeline trích mocap theo loại video.
//
// Mỗi preset là 1 bộ tham số ĐẦY ĐỦ (model variant, fps lấy mẫu = 1 /
// frame stride, cách làm mượt, ngưỡng audit từng khớp, clip mẫu). Trang
// chỉ orchestrate: trích bằng js/mediapipe-capture.js extractFromVideoFile
// -> clip bằng js/mediapipe-map.js landmarksToClip -> audit landmark
// (hàm auditLandmarkFrames dưới đây, cùng công thức góc + LIMITS của
// pipeline Python ~/workspace/monster-mocap/solve_clip.py) -> xuất BVH
// bằng js/bvh-export.js. Không viết lại load model/trích pose.
//
// TRUNG THỰC: chạy hoàn toàn trong trình duyệt; model .task cần mạng lần
// đầu (sau đó Cache Storage giữ lại). Không phải AI cloud, không gọi API
// ngoài. Preset tùy chỉnh chỉ lưu session (sessionStorage), không ghi file.
//
// Ngưỡng audit: strict = LIMITS gốc; medium = nới 10%; loose = nới 25%
// (nới 2 đầu, kẹp trong [0,180]).

import { LIMITS } from './mocap-ai-fixer.js';

export const AUDIT_SCALES = { strict: 0, medium: 0.10, loose: 0.25 };
export const AUDIT_LABELS = { strict: 'Chặt (giới hạn gốc)', medium: 'Vừa (nới 10%)', loose: 'Lỏng (nới 25%)' };
export const SMOOTH_MODES = {
  'one-euro': 'Mạnh (One Euro — giữ chuyển động mượt, khử rung)',
  'moving-average': 'Vừa (trung bình trượt 3 frame)',
  none: 'Nhẹ/Không (giữ nguyên từng frame — không mất lực đánh)',
};
export const MODEL_OPTIONS = ['lite', 'full', 'heavy'];
export const MODEL_SIZES_MB = { lite: 5.5, full: 9.0, heavy: 29.2 };

export const PRESETS = [
  {
    id: 'monkform', name: 'Múa quyền', icon: '🥋',
    desc: 'Múa quyền / form dài: model full cho chính xác, làm mượt mạnh, ngưỡng audit chặt, clip dài.',
    model: 'full', fps: 24, smoothMode: 'one-euro', audit: 'strict',
    outlierThreshold: 0.25, sampleClip: 'MonkForm', sampleNote: 'Clip mẫu: MonkForm (240 frame, 10 s)',
  },
  {
    id: 'walk', name: 'Đi bộ', icon: '🚶',
    desc: 'Đi bộ: model lite cho nhanh, làm mượt vừa, ngưỡng audit vừa.',
    model: 'lite', fps: 24, smoothMode: 'moving-average', audit: 'medium',
    outlierThreshold: 0.25, sampleClip: 'MonsterWalk', sampleNote: 'Clip mẫu: MonsterWalk (144 frame, 6 s)',
  },
  {
    id: 'fight', name: 'Đánh nhau', icon: '🥊',
    desc: 'Đánh nhau: model full, frame stride nhỏ (24 fps) để bắt động tác nhanh, làm mượt nhẹ để không mất lực đánh.',
    model: 'full', fps: 24, smoothMode: 'none', audit: 'medium',
    outlierThreshold: 0.25, sampleClip: 'MonsterAttack', sampleNote: 'Clip mẫu: MonsterAttack (144 frame, 6 s)',
  },
  {
    id: 'dance', name: 'Nhảy múa', icon: '💃',
    desc: 'Nhảy múa: model full, làm mượt mạnh, ngưỡng audit lỏng cho động tác xoạc / duỗi cực đoan.',
    model: 'full', fps: 24, smoothMode: 'one-euro', audit: 'loose',
    outlierThreshold: 0.25, sampleClip: 'MonsterIdle', sampleNote: 'Clip mẫu: chưa có clip nhảy mẫu — dùng MonsterIdle làm mẫu tạm',
  },
];

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

export function scaleLimits(limits, strictness) {
  const scale = AUDIT_SCALES[strictness] ?? 0;
  const out = {};
  for (const [joint, [lo, hi]] of Object.entries(limits)) {
    const pad = (hi - lo) * scale;
    out[joint] = [Math.max(0, +(lo - pad).toFixed(1)), Math.min(180, +(hi + pad).toFixed(1))];
  }
  return out;
}

export function validatePreset(p) {
  const errors = [];
  if (!p || typeof p !== 'object') return ['preset rỗng'];
  if (!p.id || typeof p.id !== 'string') errors.push('thiếu id');
  if (!p.name || typeof p.name !== 'string') errors.push('thiếu tên');
  if (!MODEL_OPTIONS.includes(p.model)) errors.push(`model phải là ${MODEL_OPTIONS.join('/')}, nhận được "${p.model}"`);
  if (!Number.isFinite(p.fps) || p.fps < 5 || p.fps > 24) errors.push(`fps phải 5..24, nhận được ${p.fps}`);
  if (!(p.smoothMode in SMOOTH_MODES)) errors.push(`smoothMode phải là ${Object.keys(SMOOTH_MODES).join('/')}, nhận được "${p.smoothMode}"`);
  if (!(p.audit in AUDIT_SCALES)) errors.push(`audit phải là ${Object.keys(AUDIT_SCALES).join('/')}, nhận được "${p.audit}"`);
  if (p.outlierThreshold != null && (!Number.isFinite(p.outlierThreshold) || p.outlierThreshold < 0 || p.outlierThreshold > 1)) errors.push(`outlierThreshold phải 0..1, nhận được ${p.outlierThreshold}`);
  return errors;
}

// Số frame kỳ vọng khi trích video dài durationSec ở fps: frame 0 + mỗi
// khoảng 1/fps — đúng công thức extractFromVideoFile (floor(d*fps)+1).
export function expectedFrames(durationSec, fps) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.floor(durationSec * fps) + 1;
}

export function presetToExtraction(preset) {
  return {
    fps: preset.fps,
    model: preset.model,
    smoothMode: preset.smoothMode,
    outlierThreshold: preset.outlierThreshold ?? 0.25,
    auditLimits: scaleLimits(LIMITS, preset.audit),
  };
}

export function serializePreset(p) {
  return JSON.stringify({ id: p.id, name: p.name, desc: p.desc || '', model: p.model, fps: p.fps, smoothMode: p.smoothMode, audit: p.audit, outlierThreshold: p.outlierThreshold ?? 0.25, sampleClip: p.sampleClip || '', sampleNote: p.sampleNote || '', custom: true });
}
export function parseCustomPreset(text) {
  const p = JSON.parse(text);
  const errors = validatePreset(p);
  if (errors.length) throw new Error(`preset tùy chỉnh không hợp lệ: ${errors.join('; ')}`);
  return { ...p, custom: true };
}

// ---------- audit trên landmark (33 điểm MediaPipe, không gian nhân vật) ----------
// Cùng công thức solve_clip.py audit_angles + LIMITS; chỉ số landmark
// MediaPipe chuẩn: vai 11/12, khuỷu 13/14, cổ tay 15/16, ngón trỏ 19/20,
// ngón út 17/18, hông 23/24, gối 25/26, cổ chân 27/28, ngón chân 31/32.
const IDX = { LSH: 11, RSH: 12, LELB: 13, RELB: 14, LWRI: 15, RWRI: 16, LPINKY: 17, RPINKY: 18, LIDX: 19, RIDX: 20, LHIP: 23, RHIP: 24, LKNEE: 25, RKNEE: 26, LANK: 27, RANK: 28, LTOE: 31, RTOE: 32 };
function angleBetween(a, b) {
  const na = Math.hypot(a[0], a[1], a[2]);
  const nb = Math.hypot(b[0], b[1], b[2]);
  if (!na || !nb) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb)))) * 180 / Math.PI;
}
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; }
export function landmarkAngles(L) {
  const g = (i) => [L[i][0], L[i][1], L[i][2]];
  const flex = (a, b, c) => 180 - angleBetween(sub(a, b), sub(c, b));
  const torsoUp = sub(mid(g(IDX.LSH), g(IDX.RSH)), mid(g(IDX.LHIP), g(IDX.RHIP)));
  return {
    elbow_L: flex(g(IDX.LSH), g(IDX.LELB), g(IDX.LWRI)),
    elbow_R: flex(g(IDX.RSH), g(IDX.RELB), g(IDX.RWRI)),
    knee_L: flex(g(IDX.LHIP), g(IDX.LKNEE), g(IDX.LANK)),
    knee_R: flex(g(IDX.RHIP), g(IDX.RKNEE), g(IDX.RANK)),
    wrist_L: 180 - angleBetween(sub(g(IDX.LELB), g(IDX.LWRI)), sub(mid(g(IDX.LIDX), g(IDX.LPINKY)), g(IDX.LWRI))),
    wrist_R: 180 - angleBetween(sub(g(IDX.RELB), g(IDX.RWRI)), sub(mid(g(IDX.RIDX), g(IDX.RPINKY)), g(IDX.RWRI))),
    ankle_L: angleBetween(sub(g(IDX.LKNEE), g(IDX.LANK)), sub(g(IDX.LTOE), g(IDX.LANK))),
    ankle_R: angleBetween(sub(g(IDX.RKNEE), g(IDX.RANK)), sub(g(IDX.RTOE), g(IDX.RANK))),
    shoulder_L: angleBetween(sub(g(IDX.LELB), g(IDX.LSH)), torsoUp),
    shoulder_R: angleBetween(sub(g(IDX.RELB), g(IDX.RSH)), torsoUp),
    hip_L: angleBetween(sub(g(IDX.LKNEE), g(IDX.LHIP)), torsoUp),
    hip_R: angleBetween(sub(g(IDX.RKNEE), g(IDX.RHIP)), torsoUp),
  };
}
// landmarkFrames: [{time, world: [[x,y,z,vis] x33]}] (clip.landmarkFrames).
// Trả về audit đúng trường report.json (audit/audit_flags/...).
export function auditLandmarkFrames(landmarkFrames, limits = LIMITS, fps = 24) {
  const n = landmarkFrames.length;
  const series = {};
  for (const j of Object.keys(LIMITS)) series[j] = new Array(n).fill(null);
  const flags = [];
  let measured = 0;
  for (let f = 0; f < n; f++) {
    const L = landmarkFrames[f] && landmarkFrames[f].world;
    if (!Array.isArray(L) || L.length < 33) continue;
    measured++;
    const a = landmarkAngles(L);
    for (const j of Object.keys(LIMITS)) {
      const v = a[j];
      series[j][f] = v;
      const [lo, hi] = limits[j];
      if (v < lo || v > hi) flags.push({ frame: f, time_s: +(f / fps).toFixed(3), joint: j, value_deg: +v.toFixed(1), limit: [lo, hi], over_deg: +(v > hi ? v - hi : lo - v).toFixed(1) });
    }
  }
  const audit = {};
  for (const j of Object.keys(LIMITS)) {
    const vals = series[j].filter((v) => v != null);
    audit[j] = vals.length
      ? { min: +Math.min(...vals).toFixed(1), max: +Math.max(...vals).toFixed(1), mean: +(vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(1) }
      : { min: null, max: null, mean: null };
  }
  return { frames_total: n, frames_measured: measured, frames_missing: n - measured, audit, audit_flags: flags, audit_flag_count: flags.length, angular_spike_flags: [], angular_spike_count: 0, series };
}

// ---------- báo cáo đúng trường report.json ----------
export function buildPresetReport({ preset, clip, audit, extraction, clipName }) {
  const frames = clip.frames || 0;
  return {
    clip: clipName || clip.name || preset.sampleClip,
    preset: preset.id,
    preset_name: preset.name,
    preset_params: { model: preset.model, fps: preset.fps, smoothMode: preset.smoothMode, audit: preset.audit, outlierThreshold: preset.outlierThreshold ?? 0.25 },
    source: 'videomocap-presets (browser, MediaPipe PoseLandmarker)',
    frames_total: frames,
    frames_detected: audit.frames_measured,
    frames_missing: audit.frames_missing,
    mean_presence: clip.meanConfidence != null ? +clip.meanConfidence.toFixed(4) : null,
    extraction: extraction ? {
      model: extraction.model, delegate: extraction.delegate, probeMs: extraction.probeMs,
      fromCache: extraction.fromCache, fps: extraction.fps, sampled: extraction.sampled,
      withPose: extraction.withPose, skippedStatic: extraction.skippedStatic,
      seekFailed: extraction.seekFailed, noPose: extraction.noPose,
      durationSec: extraction.durationSec, wallMs: extraction.wallMs,
    } : null,
    audit: audit.audit,
    audit_flags: audit.audit_flags,
    audit_flag_count: audit.audit_flag_count,
    angular_spike_flags: audit.angular_spike_flags,
    angular_spike_count: audit.angular_spike_count,
  };
}

// ---------- skeleton 7 khớp (role) cho xuất BVH/GLB của clip preset ----------
// Clip preset chỉ có 7 role (hips/spine/armL/armR/legL/legR/head) — BVH/GLB
// xuất ra là skeleton rút gọn 7 khớp, KHÔNG phải skeleton CMU 31 khớp.
// Vị trí nghỉ là tư thế T-pose ước lượng (m), ghi rõ trong file xuất.
export const PRESET_SKELETON = [
  { name: 'Hips', parent: null, position: [0, 1.0, 0] },
  { name: 'Spine', parent: 'Hips', position: [0, 1.25, 0] },
  { name: 'LeftArm', parent: 'Spine', position: [0.2, 1.45, 0] },
  { name: 'RightArm', parent: 'Spine', position: [-0.2, 1.45, 0] },
  { name: 'LeftLeg', parent: 'Hips', position: [0.1, 0.95, 0] },
  { name: 'RightLeg', parent: 'Hips', position: [-0.1, 0.95, 0] },
  { name: 'Head', parent: 'Spine', position: [0, 1.65, 0] },
];
export const PRESET_ROLE_BONE_MAP = {
  hips: 'Hips', spine: 'Spine', upperArmL: 'LeftArm', upperArmR: 'RightArm',
  thighL: 'LeftLeg', thighR: 'RightLeg', head: 'Head',
};

// ---------- xuất clip role (7 khớp) ra frame BVH (đúng, không dùng helper lỗi) ----------
// LƯU Ý: js/bvh-export.js procClipToBVHFrames có va chạm — track hips bob
// (bone 'hips', axis 'y', unit 'm') ghi đè track xoay hips.y (unit 'deg')
// vì nó key theo axis mà không phân biệt unit, nên BVH xuất ra mất xoay Y
// của hông. File đó KHÔNG được sửa (ngoài phạm vi trang này), nên hàm này
// tự sample đúng theo unit: xoay chỉ lấy track unit 'deg', bob chỉ lấy
// track unit 'm'. Trả về dạng {frames, dt} mà buildBVH chấp nhận.
export function roleClipToBVHFrames(clip, skeleton, roleBoneMap) {
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
  const byBone = new Map();
  for (const tr of clip.tracks) {
    if (tr.unit !== 'deg') continue;
    const role = keyToRole[tr.bone];
    const boneName = role ? roleBoneMap[role] : null;
    if (!boneName) continue;
    if (!byBone.has(boneName)) byBone.set(boneName, {});
    byBone.get(boneName)[tr.axis] = tr;
  }
  const bob = clip.tracks.find((tr) => tr.bone === 'hips' && tr.unit === 'm');
  const sample = (tr, t) => {
    if (!tr || !Array.isArray(tr.times) || !tr.times.length) return 0;
    const { times, values } = tr;
    if (t <= times[0]) return values[0];
    if (t >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && times[i + 1] < t) i++;
    const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
    return values[i] + (values[i + 1] - values[i]) * u;
  };
  const n = Math.max(2, clip.frames || 2);
  const fps = clip.fps || 24;
  const dt = 1 / fps;
  const hipsRest = (skeleton.find((j) => j.name === 'Hips') || { position: [0, 1, 0] }).position;
  const frames = [];
  for (let f = 0; f < n; f++) {
    const t = f * dt;
    const rootPos = [hipsRest[0], hipsRest[1] + sample(bob, t), hipsRest[2]];
    const rotations = {};
    for (const j of skeleton) {
      const trs = byBone.get(j.name) || {};
      rotations[j.name] = [sample(trs.x, t), sample(trs.y, t), sample(trs.z, t)];
    }
    frames.push({ time: t, rootPos, rotations });
  }
  return { frames, dt, rootJoint: 'Hips' };
}
