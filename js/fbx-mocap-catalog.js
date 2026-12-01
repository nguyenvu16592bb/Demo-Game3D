// fbx-mocap-catalog.js — Danh mục clip mocap CHUNG cho các trang FBX.
// Pure, không DOM, không three: chạy được bằng node trực tiếp và import
// được từ mọi trang FBX mocap (clip-library, animation-player, retarget,
// inspector, to-bvh) + từ trang video-mocap của builder 1.
//
// Nguồn gốc clip (provenance — chuỗi mở, không khóa cứng):
//   'cmu'    — 12 clip mocap CMU thật của repo (data/mocap/cmu-12/, 120 fps,
//              31 khớp, đã đo audit thật — xem CMU_AUDIT bên dưới).
//   'pack'   — clip procedural trong js/packs.js (81 clip, sinh tại chỗ).
//   'upload' — clip .bvh/.fbx người dùng tải lên (chỉ sống trong phiên).
//   'video'  — clip trích từ VIDEO (builder 1: video -> mocap), đến dưới
//              dạng GLB/BVH đã retarget từ studio; catalog chỉ ghi nhận
//              provenance + audit + độ tin cậy, KHÔNG làm pipeline video.
//
// Mỗi clip: { id, name, source, sourceLabel, fps, frames, duration,
//   joints, bytes?, file?, packId?, audit, reliability }.
// audit: { status, limbJoints, spike, footSlide, notes[] } — cờ nào chưa
//   tính được thì status ghi rõ 'pending'/'not-computed' kèm lý do, không
//   bịa số.
// reliability: { level: 'high'|'medium'|'low'|'unknown', label, reason }.
//
// Audit đo thật trên 12 file .bvh của repo (quaternion track từ
// js/mocap-bvh.js parseBVH, góc giữa 2 khung liên tiếp, ngưỡng 25°/khung
// ở 120 fps — xem auditTracks): hầu hết spike nằm ở khung 1 (pop lúc bắt
// đầu thu, khung 0 -> 1), chỉ 135_09 Thrust + 02_07 Slash có spike giữa
// clip (ngón tay, 26-179°). Số liệu ghi trong CMU_AUDIT, test
// test-fbx-mocap-catalog.js đo lại từ file thật và khớp từng số.
import { PACKS, TOTAL_CLIPS } from './packs.js';

export const CMU_FPS = 120;
export const CMU_JOINTS = 31;
export const SPIKE_DEG_PER_FRAME = 25;

// Provenance mở: thêm nguồn mới chỉ cần thêm nhãn ở đây, không sửa hàm lọc.
export const SOURCE_LABELS = {
  cmu: 'CMU (mocap thật)',
  pack: 'Pack procedural',
  upload: 'Tải lên (phiên này)',
  video: 'Trích từ video',
};
export function sourceLabel(source) {
  return SOURCE_LABELS[source] || String(source || 'không rõ');
}

// ---------- 12 clip CMU (khớp từng trường với data/mocap/cmu-12/index.json) ----------
export const CMU_12 = [
  { file: '140_06.bvh', state: 'Idle', cmuLabel: 'Idle', bytes: 2692800, joints: 31, frames: 3563, fps: 120, seconds: 29.69 },
  { file: '02_01.bvh', state: 'Walk', cmuLabel: 'walk', bytes: 260091, joints: 31, frames: 344, fps: 120, seconds: 2.87 },
  { file: '09_01.bvh', state: 'Run', cmuLabel: 'run', bytes: 116013, joints: 31, frames: 149, fps: 120, seconds: 1.24 },
  { file: '13_11.bvh', state: 'Jump', cmuLabel: 'forward jump', bytes: 313989, joints: 31, frames: 416, fps: 120, seconds: 3.47 },
  { file: '111_37.bvh', state: 'Wave', cmuLabel: 'Wave', bytes: 245301, joints: 31, frames: 325, fps: 120, seconds: 2.71 },
  { file: '111_02.bvh', state: 'Bow', cmuLabel: 'Bow', bytes: 317625, joints: 31, frames: 424, fps: 120, seconds: 3.53 },
  { file: '02_05.bvh', state: 'Attack', cmuLabel: 'punch/strike', bytes: 1400429, joints: 31, frames: 1855, fps: 120, seconds: 15.46 },
  { file: '02_07.bvh', state: 'Slash', cmuLabel: 'swordplay', bytes: 1706582, joints: 31, frames: 2252, fps: 120, seconds: 18.77 },
  { file: '135_09.bvh', state: 'Thrust', cmuLabel: 'Oiduki', bytes: 1629354, joints: 31, frames: 2151, fps: 120, seconds: 17.92 },
  { file: '144_13.bvh', state: 'Jab', cmuLabel: 'Left_Punch_Sequence001', bytes: 1480910, joints: 31, frames: 1947, fps: 120, seconds: 16.22 },
  { file: '144_20.bvh', state: 'Cross', cmuLabel: 'Punch_Sequence', bytes: 1717048, joints: 31, frames: 2271, fps: 120, seconds: 18.92 },
  { file: '143_23.bvh', state: 'Combo', cmuLabel: 'Punching', bytes: 621290, joints: 31, frames: 815, fps: 120, seconds: 6.79 },
];

// Audit đo thật (xem đầu file): spike = số khung có 1 khớp xoay >25° so
// với khung trước; atStart = spike ở khung 1 (pop bắt đầu thu); mid =
// spike ở khung >1 (nhiễu thật giữa clip); maxDeg = bước xoay lớn nhất.
export const CMU_AUDIT = {
  '140_06.bvh': { spikeTotal: 9, spikeAtStart: 9, spikeMid: 0, maxDeg: 86.8 },
  '02_01.bvh': { spikeTotal: 7, spikeAtStart: 7, spikeMid: 0, maxDeg: 89.1 },
  '09_01.bvh': { spikeTotal: 16, spikeAtStart: 13, spikeMid: 3, maxDeg: 108.1 },
  '13_11.bvh': { spikeTotal: 6, spikeAtStart: 6, spikeMid: 0, maxDeg: 81.1 },
  '111_37.bvh': { spikeTotal: 14, spikeAtStart: 14, spikeMid: 0, maxDeg: 122.4 },
  '111_02.bvh': { spikeTotal: 12, spikeAtStart: 12, spikeMid: 0, maxDeg: 98.0 },
  '02_05.bvh': { spikeTotal: 10, spikeAtStart: 9, spikeMid: 1, maxDeg: 86.1 },
  '02_07.bvh': { spikeTotal: 18, spikeAtStart: 10, spikeMid: 8, maxDeg: 178.6 },
  '135_09.bvh': { spikeTotal: 48, spikeAtStart: 15, spikeMid: 33, maxDeg: 179.4 },
  '144_13.bvh': { spikeTotal: 8, spikeAtStart: 8, spikeMid: 0, maxDeg: 81.6 },
  '144_20.bvh': { spikeTotal: 8, spikeAtStart: 8, spikeMid: 0, maxDeg: 105.7 },
  '143_23.bvh': { spikeTotal: 14, spikeAtStart: 10, spikeMid: 4, maxDeg: 138.1 },
};

export const RELIABILITY_LABELS = {
  high: 'cao',
  medium: 'trung bình',
  low: 'thấp',
  unknown: 'chưa rõ',
};
export function reliabilityLabel(level) {
  return RELIABILITY_LABELS[level] || 'chưa rõ';
}

// ---------- audit ----------
// Góc (độ) giữa 2 quaternion [x,y,z,w] — 0 = trùng, 180 = ngược hẳn.
export function quatAngleDeg(a, b) {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
}

// Đo audit từ track đã parse (dạng parseBVH: track quaternion
// 'TênKhớp.quaternion', values phẳng 4 số/khung; hoặc axis track độ
// {bone, axis, times, values}).
// Trả về { status, limbJoints, spike, footSlide, notes[] }.
// - limbJoints: tay/chân có mặt trong track (theo tên khớp).
// - spike: đếm khung có khớp xoay > threshold so với khung trước
//   (ngưỡng mặc định 25°/khung ở 120 fps), tách spike khung 1 và giữa clip.
// - footSlide: KHÔNG tính được từ track xoay — cần vị trí world bàn chân
//   từng khung; luôn ghi 'not-computed' kèm lý do, không bịa số.
export function auditTracks(tracks, { thresholdDeg = SPIKE_DEG_PER_FRAME } = {}) {
  const list = Array.isArray(tracks) ? tracks : [];
  const notes = [];
  const names = new Set();
  let spikeTotal = 0;
  let spikeAtStart = 0;
  let spikeMid = 0;
  let maxDeg = 0;
  const worst = [];
  const hasHandL = (n) => /lefthand/i.test(n);
  const hasHandR = (n) => /righthand/i.test(n);
  const hasFootL = (n) => /leftfoot/i.test(n);
  const hasFootR = (n) => /rightfoot/i.test(n);
  let handL = false;
  let handR = false;
  let footL = false;
  let footR = false;
  for (const tr of list) {
    const name = String(tr.name || tr.bone || '');
    const node = name.split('.')[0];
    if (node) names.add(node);
    if (hasHandL(node)) handL = true;
    if (hasHandR(node)) handR = true;
    if (hasFootL(node)) footL = true;
    if (hasFootR(node)) footR = true;
    const times = tr.times || [];
    const values = tr.values || [];
    if (times.length < 2 || !values.length) continue;
    // Số thành phần / mẫu: 1 = axis track (độ), 4 = quaternion track,
    // 3 = position track (vị trí gốc — KHÔNG đo spike xoay trên nó,
    //   đơn vị mét, ngưỡng độ không áp dụng).
    const n = times.length;
    const comps = values.length === n ? 1 : values.length === n * 4 ? 4 : 0;
    if (!comps) continue;
    for (let i = 1; i < n; i++) {
      let d = 0;
      if (comps === 4) {
        d = quatAngleDeg(values.slice((i - 1) * 4, i * 4), values.slice(i * 4, (i + 1) * 4));
      } else {
        d = Math.abs(values[i] - values[i - 1]);
      }
      if (d > maxDeg) maxDeg = d;
      if (d > thresholdDeg) {
        spikeTotal++;
        if (i === 1) spikeAtStart++;
        else {
          spikeMid++;
          if (worst.length < 5) worst.push({ bone: node, frame: i, deg: Math.round(d * 10) / 10 });
        }
      }
    }
  }
  const limbJoints = { handL, handR, footL, footR, joints: [...names].sort() };
  if (!list.length) notes.push('Không có track để kiểm audit.');
  if (spikeMid > 5) notes.push(`${spikeMid} spike giữa clip (> ${thresholdDeg}°/khung) — kiểm bằng mắt trước khi dùng.`);
  else if (spikeMid > 0) notes.push(`${spikeMid} spike nhỏ giữa clip — xem được, kiểm khung đó bằng mắt.`);
  else if (spikeAtStart > 0) notes.push(`Chỉ pop ở khung 1 (bắt đầu thu) — bỏ khung đầu là hết.`);
  else notes.push('Không có spike vượt ngưỡng.');
  return {
    status: 'measured',
    limbJoints,
    spike: { total: spikeTotal, atStart: spikeAtStart, mid: spikeMid, maxDeg: Math.round(maxDeg * 10) / 10, worst, thresholdDeg },
    footSlide: { status: 'not-computed', reason: 'Cần vị trí world bàn chân từng khung — track xoay/BVH không đủ dữ kiện.' },
    notes,
  };
}

export function auditSummary(audit) {
  if (!audit) return 'Chưa kiểm audit.';
  // Audit đo lúc trích clip từ video (trang video-mocap): số cờ là cờ
  // audit FBX (spike/jitter/frozen), KHÔNG phải số spike quaternion —
  // không gộp vào 'measured' để tránh đọc nhầm thành "pop khung đầu".
  if (audit.status === 'video-measured') {
    const f = audit.videoFlags ?? null;
    const s = audit.videoScore ?? null;
    return `Audit video: ${f ?? '?'} cờ, điểm ${s ?? '?'}/100 — đã đo lúc trích từ video.`;
  }
  if (audit.status === 'measured') {
    const s = audit.spike || { total: 0, mid: 0 };
    if (s.mid > 5) return `Audit: ${s.mid} spike giữa clip — kiểm bằng mắt.`;
    if (s.mid > 0) return `Audit: ${s.mid} spike nhỏ giữa clip.`;
    if (s.total > 0) return `Audit: chỉ pop khung đầu (${s.total} spike) — sạch.`;
    return 'Audit: sạch, không spike.';
  }
  if (audit.status === 'structural') return 'Audit: cấu trúc hợp lệ (index CMU), spike đo sẵn — xem chi tiết.';
  if (audit.status === 'pending') return 'Audit: chưa kiểm — cần parse BVH rồi đo.';
  return 'Audit: không áp dụng (clip procedural — không có dữ liệu khớp gốc).';
}

// ---------- dựng entry ----------
// Entry CMU từ 1 dòng index.json (hoặc từ CMU_12): audit cấu trúc + số
// spike đo thật trong CMU_AUDIT; footSlide vẫn 'not-computed'.
export function cmuEntry(e) {
  const measured = CMU_AUDIT[e.file] || null;
  const audit = {
    status: 'structural',
    limbJoints: { handL: true, handR: true, footL: true, footR: true, joints: [] },
    spike: measured
      ? { total: measured.spikeTotal, atStart: measured.spikeAtStart, mid: measured.spikeMid, maxDeg: measured.maxDeg, worst: [], thresholdDeg: SPIKE_DEG_PER_FRAME }
      : { total: null, atStart: null, mid: null, maxDeg: null, worst: [], thresholdDeg: SPIKE_DEG_PER_FRAME },
    footSlide: { status: 'not-computed', reason: 'Cần vị trí world bàn chân từng khung — track xoay/BVH không đủ dữ kiện.' },
    notes: measured
      ? (measured.spikeMid > 5
        ? [`${measured.spikeMid} spike giữa clip — kiểm bằng mắt trước khi dùng.`]
        : measured.spikeMid > 0
          ? [`${measured.spikeMid} spike nhỏ giữa clip.`]
          : ['Chỉ pop ở khung đầu (bắt đầu thu) — bỏ khung đầu là hết.'])
      : ['Chưa đo spike cho file này.'],
  };
  return {
    id: `cmu:${e.file}`,
    name: `${e.state} (${e.cmuLabel})`,
    source: 'cmu',
    sourceLabel: sourceLabel('cmu'),
    file: e.file,
    state: e.state,
    cmuLabel: e.cmuLabel,
    fps: e.fps || CMU_FPS,
    frames: e.frames || 0,
    duration: e.seconds || 0,
    joints: e.joints || CMU_JOINTS,
    bytes: e.bytes || null,
    audit,
    reliability: {
      level: 'high',
      label: reliabilityLabel('high'),
      reason: 'Mocap thật CMU, 120 fps, 31 khớp, index hợp lệ, đã đo spike.',
    },
  };
}

// Entry clip procedural từ js/packs.js: không có fps/khớp gốc nên audit
// 'na' và frames/joints để null (không bịa).
export function packEntry(pack, clip) {
  return {
    id: `pack:${pack.id}:${clip.id}`,
    name: clip.name,
    source: 'pack',
    sourceLabel: sourceLabel('pack'),
    packId: pack.id,
    packName: pack.name,
    kind: clip.kind,
    fps: null,
    frames: null,
    duration: clip.duration || 0,
    joints: null,
    bytes: null,
    audit: {
      status: 'na',
      limbJoints: { handL: null, handR: null, footL: null, footR: null, joints: [] },
      spike: { total: null, atStart: null, mid: null, maxDeg: null, worst: [], thresholdDeg: SPIKE_DEG_PER_FRAME },
      footSlide: { status: 'not-computed', reason: 'Clip procedural — không có dữ liệu khớp gốc để đo trượt chân.' },
      notes: ['Clip procedural sinh tại chỗ — không có dữ liệu khớp gốc để kiểm audit.'],
    },
    reliability: {
      level: 'medium',
      label: reliabilityLabel('medium'),
      reason: 'Clip procedural (sine) — luôn phát được, nhưng không phải mocap thật.',
    },
  };
}

export function buildPackEntries() {
  const out = [];
  for (const pack of PACKS) {
    for (const clip of pack.clips) out.push(packEntry(pack, clip));
  }
  return out;
}

// Entry clip người dùng tải lên (session-only): audit 'pending' cho tới
// khi trang parse BVH rồi gọi auditTracks để đo thật.
export function buildUploadEntry({ name, fileName, fps = null, frames = null, duration = null, joints = null, bytes = null } = {}) {
  const base = String(fileName || name || 'upload').replace(/\.bvh$/i, '');
  return {
    id: `upload:${Date.now()}-${Math.floor(Math.random() * 1e6)}:${base}`,
    name: String(name || base),
    source: 'upload',
    sourceLabel: sourceLabel('upload'),
    file: fileName || null,
    fps,
    frames,
    duration: duration || 0,
    joints,
    bytes,
    audit: {
      status: 'pending',
      limbJoints: { handL: null, handR: null, footL: null, footR: null, joints: [] },
      spike: { total: null, atStart: null, mid: null, maxDeg: null, worst: [], thresholdDeg: SPIKE_DEG_PER_FRAME },
      footSlide: { status: 'not-computed', reason: 'Chưa parse BVH — chưa có dữ kiện đo trượt chân.' },
      notes: ['Clip tải lên — chưa kiểm audit, parse BVH rồi đo spike.'],
    },
    reliability: {
      level: 'unknown',
      label: reliabilityLabel('unknown'),
      reason: 'Clip tải lên — chưa parse/kiểm nên chưa rõ độ tin cậy.',
    },
  };
}

// Entry clip trích từ VIDEO (builder 1: video -> mocap, đến dưới dạng
// GLB/BVH đã retarget từ studio). Catalog chỉ ghi nhận provenance +
// audit + độ tin cậy; pipeline video không nằm ở đây.
export function buildVideoEntry({ name, fileName = null, fps = null, frames = null, duration = null, joints = null, bytes = null, videoSource = null } = {}) {
  const base = String(fileName || name || 'video-clip').replace(/\.(glb|bvh|fbx)$/i, '');
  return {
    id: `video:${Date.now()}-${Math.floor(Math.random() * 1e6)}:${base}`,
    name: String(name || base),
    source: 'video',
    sourceLabel: sourceLabel('video'),
    file: fileName || null,
    videoSource: videoSource || null,
    fps,
    frames,
    duration: duration || 0,
    joints,
    bytes,
    audit: {
      status: 'pending',
      limbJoints: { handL: null, handR: null, footL: null, footR: null, joints: [] },
      spike: { total: null, atStart: null, mid: null, maxDeg: null, worst: [], thresholdDeg: SPIKE_DEG_PER_FRAME },
      footSlide: { status: 'not-computed', reason: 'Chưa đo — cần vị trí world bàn chân từng khung sau khi retarget.' },
      notes: ['Clip trích từ video — độ chính xác phụ thuộc góc quay, ánh sáng và chất lượng video gốc; kiểm bằng mắt trước khi dùng.'],
    },
    reliability: {
      level: 'medium',
      label: reliabilityLabel('medium'),
      reason: 'Trích từ video (pose estimation) — kém chắc chắn hơn mocap CMU thật; cần kiểm bằng mắt.',
    },
  };
}

// Gắn kết quả audit đã đo (auditTracks) vào 1 entry (trả về entry mới,
// không sửa entry gốc) + cập nhật độ tin cậy theo spike giữa clip.
export function attachAudit(entry, audit) {
  const next = { ...entry, audit };
  const mid = audit?.spike?.mid;
  if (audit?.status === 'measured') {
    next.reliability = mid === 0
      ? { level: 'high', label: 'cao', reason: 'Đã đo audit: không spike giữa clip.' }
      : mid <= 5
        ? { level: 'medium', label: 'trung bình', reason: `Đã đo audit: ${mid} spike nhỏ giữa clip.` }
        : { level: 'low', label: 'thấp', reason: `Đã đo audit: ${mid} spike giữa clip — kiểm bằng mắt.` };
  }
  return next;
}

// ---------- danh mục gộp + tìm/lọc ----------
// buildCatalog({ cmuIndex, uploads, videos }): CMU (mặc định CMU_12) +
// pack (81 clip từ js/packs.js) + upload + video. videos/uploads là các
// entry đã dựng sẵn (buildUploadEntry/buildVideoEntry) hoặc meta thô.
export function buildCatalog({ cmuIndex = CMU_12, uploads = [], videos = [] } = {}) {
  const cmu = (Array.isArray(cmuIndex) ? cmuIndex : []).filter((e) => e && e.file && e.valid !== false).map(cmuEntry);
  const packs = buildPackEntries();
  const ups = (uploads || []).map((u) => (u && u.source === 'upload' ? u : buildUploadEntry(u || {})));
  const vids = (videos || []).map((v) => (v && v.source === 'video' ? v : buildVideoEntry(v || {})));
  return [...cmu, ...packs, ...ups, ...vids];
}

export function searchCatalog(entries, { query = '', source = 'all', minDuration = null, maxDuration = null } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (entries || []).filter((e) => {
    if (source !== 'all' && e.source !== source) return false;
    if (minDuration !== null && Number.isFinite(minDuration) && (e.duration || 0) < minDuration) return false;
    if (maxDuration !== null && Number.isFinite(maxDuration) && (e.duration || 0) > maxDuration) return false;
    if (q) {
      const hay = `${e.name || ''} ${e.state || ''} ${e.cmuLabel || ''} ${e.kind || ''} ${e.packName || ''} ${e.file || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function filterBySource(entries, source) {
  return searchCatalog(entries, { source });
}

export function filterByDuration(entries, minDuration, maxDuration) {
  return searchCatalog(entries, { minDuration, maxDuration });
}

export function catalogSummary(entries) {
  const list = entries || [];
  const bySource = {};
  for (const e of list) bySource[e.source] = (bySource[e.source] || 0) + 1;
  return {
    total: list.length,
    bySource,
    cmu: bySource.cmu || 0,
    pack: bySource.pack || 0,
    upload: bySource.upload || 0,
    video: bySource.video || 0,
    packsTotal: TOTAL_CLIPS,
  };
}

// Registry clip upload/video trong phiên (in-memory, không lưu disk,
// không tải lên máy chủ). Trang giữ 1 registry và truyền entries của nó
// vào buildCatalog khi render.
export function createClipRegistry() {
  const entries = [];
  return {
    get entries() { return [...entries]; },
    add(entry) {
      if (!entry || !entry.id) throw new Error('createClipRegistry.add: entry cần có id');
      entries.push(entry);
      return entry;
    },
    remove(id) {
      const i = entries.findIndex((e) => e.id === id);
      if (i < 0) return false;
      entries.splice(i, 1);
      return true;
    },
    clear() { entries.length = 0; },
    count() { return entries.length; },
  };
}

// Dòng mô tả 1 clip cho UI: tên + nguồn + fps/khung/khớp + audit + tin cậy.
export function describeEntry(entry) {
  if (!entry) return '—';
  const meta = [
    entry.fps ? `${entry.fps} fps` : null,
    entry.frames ? `${entry.frames} khung` : null,
    entry.joints ? `${entry.joints} khớp` : null,
    entry.duration ? `${entry.duration.toFixed(2)}s` : null,
  ].filter(Boolean).join(' · ');
  return `${entry.name} — ${entry.sourceLabel}${meta ? ` · ${meta}` : ''} · ${auditSummary(entry.audit)} · Độ tin cậy ${entry.reliability?.label || 'chưa rõ'}.`;
}
