// fbx-clip-library-app.js — FBX Clip Library (browser app).
// Thư viện clip duyệt + gắn lên file FBX đã rig (độc lập):
//   FBX vào -> chọn clip trong thư viện -> xem trước trên nhân vật
//   -> "Gắn clip" (lặp lại cho nhiều clip) -> xuất GLB kèm các clip đã gắn.
// Khác trang Hoạt ảnh (workflow 7 bước trên nhân vật đã rig): đây là trang
// chuyên gắn clip cho file FBX, không rig lại, không sửa rig / mapping.
//
// Thư viện = 81 clip procedural có sẵn trong repo (js/packs.js: PACKS,
// TOTAL_CLIPS, generateProceduralClip) + 12 clip mocap CMU thật
// (data/mocap/cmu-12/: 12 file .bvh + index.json, nạp lười khi chọn).
// Clip procedural là clip SINH TẠI CHỖ bằng keyframe sine (không phải file
// FBX gốc) — ghi rõ trong UI. Clip CMU là mocap thật, retarget qua luồng
// hiện có: parseBVH (js/mocap-bvh.js) + importMocap (js/mocap-import.js)
// với mapping tên xương của rig hiện tại (js/mapping.js autoMap, chỉ
// import — không sửa file nào khác).
//
// Gắn clip = chuyển axis-track (deg, theo bone KEY) thành quaternion track
// theo tên xương thật của rig (axisTracksToBoneQuats, pure) rồi giữ
// THREE.AnimationClip đó trong danh sách clip đã gắn; lúc xuất GLB thì đưa
// toàn bộ clip đã gắn vào GLTFExporter. Trình duyệt KHÔNG xuất được FBX
// trực tiếp — chỉ xuất GLB (mở trong Blender để xuất lại FBX nếu cần).
//
// FIX DỒN TƯ THẾ (lỗi đã biết trên animation.html, 2026-11-30): đổi clip
// mà không bấm Stop thì tư thế clip cũ bị snapshot vào clip mới. preview
// ở đây LUÔN: stopAllAction() rồi viewer.resetPose() (về tư thế nghỉ THẬT
// đã snapshot lúc nạp) TRƯỚC KHI tạo action mới — cùng cách làm của
// tools/fbx-animation-player.html.
//
// Pure helpers ở đầu file được export và Node-safe (không import three,
// không chạm DOM — three / Viewer / FBXLoader / GLTFExporter / ProgressBar
// chỉ nạp bằng dynamic import trong initApp, qua import map của trang).
import { PACKS, TOTAL_CLIPS, getClip, generateProceduralClip, resolveClipBoneMap } from './packs.js';
import { autoMap } from './mapping.js';
import { importMocap, KEY_TO_ROLE } from './mocap-import.js';
import { parseBVH, bvhBoneToRole } from './mocap-bvh.js';
import { eulerToQuatXYZ } from './clip-tracks.js';
import {
  buildCatalog, catalogSummary, buildUploadEntry, buildVideoEntry, createClipRegistry,
  cmuEntry, auditTracks, attachAudit, auditSummary, describeEntry, sourceLabel,
} from './fbx-mocap-catalog.js';
import { t, getLang } from './i18n.js';
// Key chuyển clip video (trang video-mocap ghi) — PHẢI khớp hằng số trong
// js/fbx-video-mocap-app.js (import trực tiếp để lệch key là lộ ngay ở test).
// LỖI TÍCH HỢP đã sửa (builder 3, 2026-12-01): trước đây clip-library chỉ
// đọc key cũ 'fbx-mocap-video-clips' dạng {name, bvhText,...} — key mà
// KHÔNG trang nào ghi nữa — nên clip video không bao giờ hiện. Giờ đọc
// key mới FBX_VIDEO_TRANSFER_KEY dạng [{...entry, clip:{tracks}}] và đăng
// ký entry trực tiếp (không cần BVH); key cũ giữ lại làm fallback.
import { FBX_VIDEO_TRANSFER_KEY } from './fbx-video-mocap-app.js';

export { FBX_VIDEO_TRANSFER_KEY };
export const FBX_VIDEO_LEGACY_KEY = 'fbx-mocap-video-clips';

// ---------- clip trích từ video (key mới, builder 1) ----------
// Audit + độ tin cậy đo lúc trích (video page) -> audit dạng catalog để
// describeEntry/auditSummary hiển thị đúng. KHÔNG bịa spike quaternion:
// số cờ là cờ audit FBX (spike/jitter/frozen) nên status riêng
// 'video-measured'; spike để null kèm lý do ở footSlide/notes.
export function videoEntryAudit(e) {
  const flags = typeof e?.auditFlags === 'number' ? e.auditFlags : null;
  const score = typeof e?.auditScore === 'number' ? e.auditScore : null;
  const conf = typeof e?.confidence === 'number' ? e.confidence : null;
  const level = e?.confidenceLevel === 'high' || e?.confidenceLevel === 'medium' || e?.confidenceLevel === 'low'
    ? e.confidenceLevel : (conf === null ? 'unknown' : conf >= 85 ? 'high' : conf >= 60 ? 'medium' : 'low');
  const label = { high: 'cao', medium: 'trung bình', low: 'thấp', unknown: 'chưa rõ' }[level];
  const notes = [
    `Clip trích từ video${e?.videoName ? ` (${e.videoName})` : ''} — độ chính xác phụ thuộc góc quay, ánh sáng và chất lượng video gốc; kiểm bằng mắt trước khi dùng.`,
    `Audit FBX đo lúc trích: ${score ?? '?'} /100 · ${flags ?? '?'} cờ.`,
    ...((e?.auditFlagMessages || []).slice(0, 3)),
  ];
  return {
    audit: {
      status: 'video-measured',
      videoFlags: flags,
      videoScore: score,
      limbJoints: { handL: null, handR: null, footL: null, footR: null, joints: [] },
      spike: { total: null, atStart: null, mid: null, maxDeg: null, worst: [], thresholdDeg: 25 },
      footSlide: { status: 'not-computed', reason: 'Clip video: trượt chân chỉ đo được sau khi retarget lên rig (trang studio đo theo track vị trí hông).' },
      notes,
    },
    reliability: {
      level,
      label,
      reason: `Trích từ video${e?.videoName ? ` (${e.videoName})` : ''} · audit FBX ${score ?? '?'}/100 · ${flags ?? '?'} cờ · độ tin cậy ${conf ?? '?'}/100.`,
    },
  };
}

// Đọc key mới 'fbx-video-mocap.clip.v1': JSON mảng entry của video page
// [{id, name, state, videoName, confidence, auditFlags, auditScore,
//   clip:{name,fps,duration,tracks}}]. Trả [{entry, clip}] hợp lệ — entry
// đã là shape clip-library (source 'video', audit + reliability đã đo).
// Dữ liệu hỏng / mục thiếu clip.tracks -> bỏ qua, KHÔNG throw (như
// readVideoTransfers của motion-library).
export function videoTransferEntries(raw) {
  let arr;
  try {
    arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const v of arr) {
    if (!v || !v.clip || !Array.isArray(v.clip.tracks) || !v.clip.tracks.length) continue;
    const { audit, reliability } = videoEntryAudit(v);
    out.push({
      entry: {
        id: v.id || `video:${Date.now()}-${Math.floor(Math.random() * 1e6)}:${String(v.name || 'video-clip')}`,
        source: 'video',
        sourceLabel: sourceLabel('video'),
        packId: 'video',
        packName: 'Clip trích từ video (phiên này)',
        name: v.name || v.clip.name || 'video-clip',
        kind: v.name || v.clip.name || 'video',
        state: v.state || 'Unknown',
        stateSuggested: v.stateSuggested || null,
        stateReason: v.stateReason || null,
        videoName: v.videoName || null,
        file: v.videoName || v.file || null,
        fps: v.fps || v.clip.fps || null,
        frames: v.frames || 0,
        duration: v.duration ?? v.clip.duration ?? 0,
        seconds: v.duration ?? v.clip.duration ?? 0,
        joints: v.joints || 31,
        bytes: v.bytes ?? null,
        confidence: v.confidence ?? null,
        confidenceLevel: v.confidenceLevel || null,
        auditFlags: v.auditFlags ?? null,
        auditScore: v.auditScore ?? null,
        audit,
        reliability,
      },
      clip: v.clip,
    });
  }
  return out;
}

// Đọc key cũ 'fbx-mocap-video-clips' (fallback tương thích): JSON mảng
// [{name, bvhText, fps, frames, duration, joints, videoSource}]. Trả các
// mục hợp lệ (có bvhText) — trang sẽ parseBVH + audit như trước.
export function legacyVideoClipItems(raw) {
  let arr;
  try {
    arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch { return []; }
  if (!Array.isArray(arr)) return [];
  return arr.filter((v) => v && typeof v.bvhText === 'string' && v.bvhText.length > 0);
}

// Clip video dùng tên xương CMU ('LeftArm','LeftUpLeg','Hips',...) còn
// axisTracksToBoneQuats tra keyBone theo KEY của trang này (packs.js
// CLIP_BONE_KEY_CANDIDATES: 'legL'/'calfL' cho chân — KHÁC KEY studio
// 'thighL'/'shinL'). Đổi tên track về KEY của trang này trước khi chuyển;
// tên không có KEY tương ứng (bàn chân, ngón chân, ngón tay, vai, hông
// phụ, LowerBack, Neck1) giữ nguyên -> rơi vào missingKeys và báo rõ,
// không đoán xương. Cùng giới hạn với luồng CMU của trang (importMocap
// cũng chỉ ra 7 KEY phát được, bàn chân/ngón tay bị bỏ) — clip video map
// được nhiều hơn (14 nhóm: hông, cột sống, cổ, đầu, 2 tay, 2 chân).
export const CMU_TO_CLIPLIB_KEY = {
  Hips: 'hips', Spine: 'spine', Spine1: 'spine1', Neck: 'neck', Head: 'head',
  LeftArm: 'armL', RightArm: 'armR',
  LeftForeArm: 'foreArmL', RightForeArm: 'foreArmR',
  LeftHand: 'handL', RightHand: 'handR',
  LeftUpLeg: 'legL', RightUpLeg: 'legR',
  LeftLeg: 'calfL', RightLeg: 'calfR',
};
export function videoClipTracksToKeys(tracks) {
  return (tracks || []).map((tr) => {
    if (!tr || typeof tr.bone !== 'string') return tr;
    const key = CMU_TO_CLIPLIB_KEY[tr.bone];
    return key && key !== tr.bone ? { ...tr, bone: key } : tr;
  });
}

// Chuỗi mới dùng t('fbxMocap...') — key chưa có trong js/i18n.js (coordinator
// gộp sau) nên t() trả lại đúng key; mt() rơi về chuỗi VI ghi sẵn. Không sửa
// js/i18n.js trực tiếp. Bảng key đầy đủ (VI + EN) nằm trong báo cáo bàn giao.
export function mt(key, fallback) {
  const v = t(getLang(), key);
  return v === key ? fallback : v;
}

export const DISPLAY_FPS = 30;
export const CMU_INDEX_PATH = '../data/mocap/cmu-12/index.json';
export const CMU_DIR = '../data/mocap/cmu-12/';

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  return `${sec.toFixed(2)}s`;
}
export function timeToFrame(timeSec, fps = DISPLAY_FPS) {
  return Math.max(0, Math.round(timeSec * fps));
}
export function frameToTime(frame, fps = DISPLAY_FPS) {
  return Math.max(0, frame / fps);
}
export function frameCount(durationSec, fps = DISPLAY_FPS) {
  return Math.max(1, Math.round(durationSec * fps));
}

// ---------- phân loại clip (lọc Đi / Đánh / Nhảy...) ----------
// Mọi kind trong js/packs.js KIND_TRACKS (57 kind) đều có mục rõ ràng;
// kind lạ trong tương lai rơi vào 'other' (vẫn hiện khi lọc "Tất cả").
export const CATEGORIES = [
  { id: 'all', label: 'Tất cả' },
  { id: 'walk', label: 'Đi / chạy' },
  { id: 'attack', label: 'Tấn công' },
  { id: 'idle', label: 'Đứng / nghỉ / chào' },
  { id: 'jump', label: 'Nhảy / ngã' },
  { id: 'dance', label: 'Múa / bay' },
];
export const KIND_CATEGORY = {
  walk: 'walk', run: 'walk', locomotion: 'walk', 'quad-walk': 'walk',
  'quad-run': 'walk', 'centaur-walk': 'walk', 'centaur-run': 'walk',
  'spider-walk': 'walk', getup: 'walk', carry: 'walk',
  attack: 'attack', slash: 'attack', thrust: 'attack', jab: 'attack',
  cross: 'attack', combo: 'attack', block: 'attack', parry: 'attack',
  dodge: 'attack', kick: 'attack', uppercut: 'attack', hook: 'attack',
  spin: 'attack', slam: 'attack', lunge: 'attack', counter: 'attack',
  finisher: 'attack', 'staff-spin': 'attack', 'staff-sweep': 'attack',
  'sword-draw': 'attack', 'flying-kick': 'attack', palm: 'attack',
  tiger: 'attack', whip: 'attack', 'quad-attack': 'attack',
  'fourarm-lift': 'attack',
  idle: 'idle', sit: 'idle', wave: 'idle', bow: 'idle', gesture: 'idle',
  daily: 'idle', greeting: 'idle', meditate: 'idle', qigong: 'idle',
  salute: 'idle', 'quad-idle': 'idle', 'winged-perch': 'idle',
  'ghost-hover': 'idle',
  jump: 'jump', fall: 'jump', crane: 'jump',
  dance: 'dance', 'winged-fly': 'dance', 'winged-glide': 'dance',
  'snake-slither': 'dance', drunken: 'dance',
};
export function categorizeKind(kind) {
  return KIND_CATEGORY[kind] || 'other';
}

// ---------- thư viện clip (mục thống nhất cho cả 2 nguồn) ----------
// Procedural: {source:'procedural', id, packId, packName, clipId, name,
// kind, duration, category}. CMU: thêm file/state/frames/fps.
export function buildLibraryEntries() {
  const out = [];
  for (const pack of PACKS) {
    for (const clip of pack.clips) {
      out.push({
        source: 'procedural',
        id: `proc:${pack.id}:${clip.id}`,
        packId: pack.id, packName: pack.name,
        clipId: clip.id, name: clip.name, kind: clip.kind,
        duration: clip.duration, category: categorizeKind(clip.kind),
      });
    }
  }
  return out;
}
export function buildCmuEntries(indexJson) {
  const list = Array.isArray(indexJson) ? indexJson : [];
  return list
    .filter((e) => e && e.file && e.valid !== false)
    .map((e) => ({
      source: 'cmu',
      id: `cmu:${e.file}`,
      packId: 'cmu', packName: 'CMU Mocap — 12 clip thật',
      clipId: String(e.file).replace(/\.bvh$/i, ''),
      name: `${e.state} (${e.cmu_label})`,
      kind: String(e.state || '').toLowerCase(),
      duration: e.seconds || 0,
      category: categorizeKind(String(e.state || '').toLowerCase()),
      file: e.file, state: e.state, cmuLabel: e.cmu_label,
      frames: e.frames || 0, fps: e.fps || 120, joints: e.joints || 31,
    }));
}
export function filterEntries(entries, { query = '', category = 'all', pack = 'all' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (entries || []).filter((e) => {
    if (pack !== 'all' && e.packId !== pack) return false;
    if (category !== 'all' && e.category !== category) return false;
    if (q && !(e.name.toLowerCase().includes(q)
      || e.kind.toLowerCase().includes(q)
      || (e.packName || '').toLowerCase().includes(q))) return false;
    return true;
  });
}

// ---------- mapping bone KEY -> tên xương thật của rig ----------
// Nguồn chính: resolveClipBoneMap (packs.js — candidate theo tên xương,
// gồm cả foreArm/calf/chest/neck/tail/quad); thiếu thì lấy từ autoMap
// 23 vai trò (mapping.js) qua KEY_TO_ROLE. Không bao giờ đoán xương:
// key không có xương thật thì để null và clip sẽ báo thiếu ở bước gắn.
export function resolveKeyBoneMap(boneNames) {
  const names = boneNames || [];
  const clipMap = resolveClipBoneMap(names);
  const mapping = autoMap(names);
  const keyBone = { ...clipMap };
  for (const [key, role] of Object.entries(KEY_TO_ROLE)) {
    if (!keyBone[key]) keyBone[key] = mapping.map[role] || null;
  }
  const extra = { foreArmL: 'foreArmL', foreArmR: 'foreArmR', calfL: 'calfL', calfR: 'calfR', chest: 'chest', neck: 'neck' };
  for (const [key, role] of Object.entries(extra)) {
    if (!keyBone[key]) keyBone[key] = mapping.map[role] || null;
  }
  return { keyBone, mapping };
}

// Độ phủ của một clip trên rig hiện tại: bao nhiêu bone KEY của clip có
// xương thật. Dùng để báo trước khi gắn (gắn vẫn cho khi >= 1 key map
// được; 0 key thì nút Gắn bị khóa).
export function clipCoverage(axisTracks, keyBone) {
  const keys = [...new Set((axisTracks || [])
    .filter((t) => t.unit !== 'm' && !t.quats).map((t) => t.bone))];
  const mapped = keys.filter((k) => keyBone[k]);
  return {
    mapped: mapped.length, total: keys.length,
    pct: keys.length ? mapped.length / keys.length : 0,
    missingKeys: keys.filter((k) => !keyBone[k]),
  };
}

// Sample một axis track tại danh sách thời gian TĂNG DẦN trong một lần
// duyệt (không gọi sampleTrackAt từng điểm — với clip CMU Idle 3563 khung
// thì gọi từng điểm sẽ thành O(n^2)). Pure.
export function sampleAxisForward(track, times) {
  const out = new Array(times.length);
  const tt = track.times || [];
  const vv = track.values || [];
  if (!tt.length) { out.fill(0); return out; }
  let i = 0;
  for (let s = 0; s < times.length; s++) {
    const t = times[s];
    if (t <= tt[0]) { out[s] = vv[0]; continue; }
    if (t >= tt[tt.length - 1]) { out[s] = vv[vv.length - 1]; continue; }
    while (i < tt.length - 2 && tt[i + 1] < t) i++;
    const span = tt[i + 1] - tt[i] || 1;
    out[s] = vv[i] + (vv[i + 1] - vv[i]) * ((t - tt[i]) / span);
  }
  return out;
}

// Axis-track clip (procedural qua generateProceduralClip, hoặc mocap qua
// importMocap — cùng dạng {bone: KEY, axis, unit:'deg'|'m', times,
// values}) -> quaternion track theo TÊN XƯƠNG THẬT của rig.
// - Track 'm' (hips bob) bị bỏ (như BasicRig/BasicAI — viewer chỉ xoay
//   xương, không dịch hips).
// - Các axis x/y/z của cùng một KEY gộp thành một quaternion track, lấy
//   mốc thời gian = track axis dài nhất (3 axis của một key luôn chung mốc
//   thời gian ở cả 2 nguồn nên không mất khung nào).
// - Track đã bake sẵn dạng quats (nếu có) được giữ nguyên, chỉ đổi tên
//   xương theo keyBone.
// Trả về {tracks: [{bone, times, quats}], mappedKeys, missingKeys,
// duration, frames}. Pure — phần browser chỉ bọc thành
// THREE.QuaternionKeyframeTrack + THREE.AnimationClip.
export function axisTracksToBoneQuats(axisTracks, keyBone, duration) {
  const byKey = new Map();
  for (const tr of axisTracks || []) {
    if (tr.unit === 'm') continue;
    if (tr.quats) {
      const bone = keyBone[tr.bone] || tr.bone;
      byKey.set(`__quat__${bone}`, { quats: true, bone, times: tr.times, quats: tr.quats });
      continue;
    }
    if (!byKey.has(tr.bone)) byKey.set(tr.bone, {});
    byKey.get(tr.bone)[tr.axis] = tr;
  }
  const tracks = [];
  const mappedKeys = [];
  const missingKeys = [];
  for (const [key, axes] of byKey.entries()) {
    if (axes.quats) {
      tracks.push({ bone: axes.bone, times: [...axes.times], quats: [...axes.quats] });
      mappedKeys.push(key);
      continue;
    }
    const bone = keyBone[key];
    if (!bone) { missingKeys.push(key); continue; }
    const present = ['x', 'y', 'z'].map((a) => axes[a]).filter(Boolean);
    if (!present.length) continue;
    let base = present[0];
    for (const tr of present) if (tr.times.length > base.times.length) base = tr;
    const times = base.times;
    const xs = axes.x ? sampleAxisForward(axes.x, times) : null;
    const ys = axes.y ? sampleAxisForward(axes.y, times) : null;
    const zs = axes.z ? sampleAxisForward(axes.z, times) : null;
    const quats = new Array(times.length * 4);
    for (let i = 0; i < times.length; i++) {
      const q = eulerToQuatXYZ([xs ? xs[i] : 0, ys ? ys[i] : 0, zs ? zs[i] : 0]);
      quats[i * 4] = q[0]; quats[i * 4 + 1] = q[1]; quats[i * 4 + 2] = q[2]; quats[i * 4 + 3] = q[3];
    }
    tracks.push({ bone, times: [...times], quats });
    mappedKeys.push(key);
  }
  return {
    tracks, mappedKeys, missingKeys,
    duration: duration || 0,
    frames: tracks.reduce((m, t) => Math.max(m, t.times.length), 0),
  };
}

export function exportFileName(baseName, count) {
  const base = String(baseName || 'character').replace(/\.fbx$/i, '').replace(/[^\w\-.]+/g, '_');
  return `${base}+${count}clip${count > 1 ? 's' : ''}.glb`;
}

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
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 4000);
  };
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const viewer = new Viewer($('viewport'));
  const loader = new FBXLoader();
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

  // ---------- state ----------
  let fbxObj = null;          // THREE.Group từ FBXLoader
  let fileMeta = null;        // {name, size}
  let bones = [];             // THREE.Bone[]
  let boneNames = [];
  let keyBone = {};           // bone KEY -> tên xương thật
  let mapping = null;         // autoMap() 23 vai trò
  let mixer = null;
  let currentAction = null;
  let currentBuilt = null;    // {entry, axisTracks, duration, threeClip, coverage, warnings}
  let playing = false;
  let loopOn = true;
  let speed = 1;
  let wire = false;
  let skeleton = false;
  let isScrubbing = false;
  let loadSeq = 0;
  let exportRunning = false;
  const attached = [];        // [{entry, threeClip, coverage, duration}]
  const builtCache = new Map(); // entry.id -> built (clip đã chuyển xong)
  let allEntries = buildLibraryEntries();
  let cmuEntries = [];
  // Clip người dùng tải lên (.bvh) + clip trích từ video (builder 1 đưa
  // vào qua sessionRegistry) — chỉ sống trong phiên, không lưu disk, không
  // tải lên máy chủ. uploadTexts giữ nội dung .bvh đã đọc để buildClipFor
  // dùng lại mà không fetch. videoClips giữ clip studio {tracks} của clip
  // video (key mới FBX_VIDEO_TRANSFER_KEY) — dùng TRỰC TIẾP, không cần BVH.
  let uploadEntries = [];
  const uploadTexts = new Map();
  const videoClips = new Map();
  const sessionRegistry = createClipRegistry();
  let selectedId = null;

  // Gắn audit + độ tin cậy của catalog vào 1 entry thư viện (CMU: số spike
  // đo thật; upload/video: audit đã đo lúc tải lên). Entry gốc không có
  // audit thì giữ nguyên (không bịa).
  function withCatalogAudit(e, raw) {
    if (!e) return e;
    if (e.source === 'cmu' && raw) {
      const cat = cmuEntry(raw);
      return { ...e, audit: cat.audit, reliability: cat.reliability };
    }
    return e;
  }

  // Hook nhỏ cho probe kiểm chứng (đọc trạng thái, không phải API công khai).
  window.__fbcLib = {
    get state() {
      return {
        loaded: !!fbxObj, file: fileMeta?.name || null, bones: bones.length,
        mapping: mapping ? mapping.summary : null,
        selected: selectedId, attached: attached.map((a) => a.entry.id),
        playing, hasClip: !!currentBuilt,
        uploads: uploadEntries.length,
        catalog: catalogSummary(buildCatalog({ uploads: uploadEntries })),
      };
    },
  };

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file .fbx đã rig.',
      'Tiếp theo: chọn một clip trong thư viện rồi xem trước.',
      'Tiếp theo: bấm "Gắn clip" để gắn clip đang xem lên file.',
      'Tiếp theo: bấm "Xuất GLB" để tải file kèm các clip đã gắn.',
    ][n] || '';
  }
  setStep(0);

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());

  // ---------- hiển thị ----------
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

  // ---------- thư viện clip ----------
  function renderPackOptions() {
    const sel = $('lib-pack');
    sel.innerHTML = '<option value="all">Tất cả pack</option>';
    for (const pack of PACKS) {
      const o = document.createElement('option');
      o.value = pack.id;
      o.textContent = `${pack.name} (${pack.clips.length} clip)`;
      sel.appendChild(o);
    }
    if (cmuEntries.length) {
      const o = document.createElement('option');
      o.value = 'cmu';
      o.textContent = `CMU Mocap — 12 clip thật`;
      sel.appendChild(o);
    }
    if (uploadEntries.some((e) => e.source === 'upload')) {
      const o = document.createElement('option');
      o.value = 'upload';
      o.textContent = `Clip tải lên (phiên này)`;
      sel.appendChild(o);
    }
    if (uploadEntries.some((e) => e.source === 'video')) {
      const o = document.createElement('option');
      o.value = 'video';
      o.textContent = `Clip trích từ video (phiên này)`;
      sel.appendChild(o);
    }
  }
  function renderLibrary() {
    const entries = filterEntries([...allEntries, ...cmuEntries, ...uploadEntries], {
      query: $('lib-search').value,
      category: $('lib-category').value,
      pack: $('lib-pack').value,
    });
    const box = $('clip-list');
    box.innerHTML = '';
    const nUpload = uploadEntries.filter((e) => e.source === 'upload').length;
    const nVideo = uploadEntries.filter((e) => e.source === 'video').length;
    $('lib-count').textContent = `Hiện ${entries.length} / ${allEntries.length + cmuEntries.length + uploadEntries.length} clip`
      + ` — ${TOTAL_CLIPS} procedural + ${cmuEntries.length} CMU thật`
      + (nUpload ? ` + ${nUpload} tải lên` : '')
      + (nVideo ? ` + ${nVideo} từ video` : '') + '.';
    if (!entries.length) {
      box.innerHTML = '<p class="muted">Không có clip nào khớp bộ lọc — thử xóa từ tìm kiếm hoặc đổi danh mục.</p>';
      return;
    }
    for (const e of entries) {
      const b = document.createElement('button');
      b.className = 'clip-btn' + (e.id === selectedId ? ' active' : '');
      b.type = 'button';
      // Dòng mô tả: nguồn gốc + fps/khung/khớp + audit + độ tin cậy.
      const meta = e.source === 'cmu'
        ? `${e.fps || 120} fps · ${e.frames || 0} khung · ${e.joints || 31} khớp`
        : e.source === 'upload' || e.source === 'video'
          ? `${e.fps ? `${e.fps} fps · ` : ''}${e.frames ? `${e.frames} khung · ` : ''}${e.joints ? `${e.joints} khớp · ` : ''}${e.duration ? `${formatTime(e.duration)} · ` : ''}${e.sourceLabel || sourceLabel(e.source)}`
          : `${formatTime(e.duration)}`;
      const audit = e.audit ? ` · ${auditSummary(e.audit)}` : '';
      const rel = e.reliability ? ` · Tin cậy ${e.reliability.label}` : '';
      b.innerHTML = `<b>${escapeHtml(e.name)}</b><span>${escapeHtml(e.packName)} · ${meta}${audit}${rel}</span>`;
      b.title = e.id;
      b.addEventListener('click', () => selectEntry(e));
      box.appendChild(b);
    }
  }
  $('lib-search').addEventListener('input', renderLibrary);
  $('lib-category').addEventListener('change', renderLibrary);
  $('lib-pack').addEventListener('change', renderLibrary);

  // --- clip tải lên (.bvh) + clip trích từ video — session-only ---
  // Danh mục lọc theo tên file (walk/run/attack/idle/jump/dance); không
  // đoán được thì 'other' (vẫn hiện khi lọc "Tất cả").
  function guessCategoryFromName(name) {
    const n = String(name || '').toLowerCase();
    if (/(walk|run|locomotion)/.test(n)) return 'walk';
    if (/(attack|punch|slash|thrust|jab|cross|combo|kick|strike)/.test(n)) return 'attack';
    if (/(idle|wave|bow|greet|salute)/.test(n)) return 'idle';
    if (/(jump|fall)/.test(n)) return 'jump';
    if (/(dance)/.test(n)) return 'dance';
    return 'other';
  }
  function registerSessionClip(entry, bvhText, studioClip) {
    entry.packId = entry.source;
    entry.packName = entry.source === 'video' ? 'Clip trích từ video (phiên này)' : 'Clip tải lên (phiên này)';
    entry.category = entry.category || guessCategoryFromName(entry.name);
    entry.kind = entry.kind || entry.name;
    uploadEntries.push(entry);
    sessionRegistry.add(entry);
    if (bvhText) uploadTexts.set(entry.id, bvhText);
    if (studioClip) videoClips.set(entry.id, studioClip);
    renderPackOptions();
    renderLibrary();
    return entry;
  }
  async function addUploadFiles(files) {
    let added = 0;
    for (const file of files || []) {
      if (!/\.bvh$/i.test(file.name)) { toast(`Bỏ qua ${file.name} — chỉ nhận file .bvh.`); continue; }
      try {
        const text = await file.text();
        const { parsed } = parseBVH(text, file.name);
        const anim = parsed.animations[0];
        const track0 = anim.tracks[0];
        const frames = track0 ? track0.times.length : 0;
        const fps = frames > 1 && anim.duration > 0 ? Math.round(((frames - 1) / anim.duration) * 100) / 100 : null;
        const audit = auditTracks(anim.tracks);
        const entry = attachAudit(buildUploadEntry({
          name: file.name.replace(/\.bvh$/i, ''),
          fileName: file.name,
          fps,
          frames,
          duration: anim.duration,
          joints: parsed.sourceBones.length,
          bytes: file.size,
        }), audit);
        registerSessionClip(entry, text);
        added++;
      } catch (e) {
        toast(`Không đọc được ${file.name}: ${e?.message || e}`);
      }
    }
    if (added) toast(t(getLang(), 'fbxMocapUploadAdded', { n: added }));
  }
  $('btn-upload-bvh').addEventListener('click', () => $('upload-input').click());
  $('upload-input').addEventListener('change', (e) => {
    addUploadFiles(e.target.files);
    e.target.value = '';
  });
  // Clip trích từ video — KEY MỚI (builder 1, đã sửa lỗi tích hợp
  // 2026-12-01): trang video-mocap ghi key 'fbx-video-mocap.clip.v1' dạng
  // [{...entry, clip:{tracks}}] — đọc bằng videoTransferEntries và đăng ký
  // entry TRỰC TIẾP kèm clip studio (không cần BVH). Key cũ
  // 'fbx-mocap-video-clips' dạng [{name, bvhText,...}] giữ lại làm
  // fallback tương thích (không trang nào ghi nữa, nhưng tab cũ có thể còn).
  // Cả hai key đều session-only, đóng tab là mất.
  try {
    const rawNew = sessionStorage.getItem(FBX_VIDEO_TRANSFER_KEY);
    const transferred = videoTransferEntries(rawNew);
    for (const { entry, clip } of transferred) {
      registerSessionClip(entry, null, clip);
    }
    if (transferred.length) toast(`Đã nhận ${transferred.length} clip video từ trang FBX Video Mocap (nguồn: video).`);
    sessionStorage.removeItem(FBX_VIDEO_TRANSFER_KEY);
  } catch (e) {
    console.warn('Không đọc được clip video (key mới) trong session:', e);
  }
  try {
    const raw = sessionStorage.getItem(FBX_VIDEO_LEGACY_KEY);
    if (raw) {
      for (const v of legacyVideoClipItems(raw)) {
        registerSessionClip(attachAudit(buildVideoEntry(v), auditTracks(parseBVH(v.bvhText, v.name || 'video.bvh').parsed.animations[0].tracks)), v.bvhText);
      }
      sessionStorage.removeItem(FBX_VIDEO_LEGACY_KEY);
    }
  } catch (e) {
    console.warn('Không đọc được clip video trong session:', e);
  }

  function renderSelected(built) {
    const e = built?.entry;
    if (!e) {
      $('sel-name').textContent = 'Chưa chọn clip nào.';
      $('sel-meta').textContent = 'Chọn một clip trong thư viện để xem trước.';
      $('sel-coverage').textContent = '';
      const auditEl = $('sel-audit');
      if (auditEl) auditEl.textContent = '';
      $('btn-attach').disabled = true;
      return;
    }
    $('sel-name').textContent = e.name;
    $('sel-meta').textContent = `${e.packName} · ${formatTime(e.duration)} · ${e.source === 'cmu' ? 'Mocap CMU thật (retarget trong trình duyệt)' : e.source === 'upload' ? 'Clip BVH tải lên (phiên này — retarget trong trình duyệt)' : e.source === 'video' ? 'Clip trích từ video (đã retarget từ studio)' : 'Clip procedural — sinh tại chỗ, không phải file gốc'}`;
    // Audit + độ tin cậy + nguồn gốc từng clip (danh mục mocap chung).
    const auditEl = $('sel-audit');
    if (auditEl) {
      auditEl.textContent = describeEntry(e)
        + (e.audit?.notes?.length ? ` Ghi chú: ${e.audit.notes.join(' ')}` : '')
        + (e.reliability?.reason ? ` Độ tin cậy ${e.reliability.label}: ${e.reliability.reason}` : '');
    }
    const cov = built.coverage;
    $('sel-coverage').textContent = built
      ? `Map được ${cov.mapped}/${cov.total} nhóm xương của clip (${Math.round(cov.pct * 100)}%)`
        + (cov.missingKeys.length ? ` — thiếu: ${cov.missingKeys.join(', ')}` : ' — đủ xương để phát.')
      : '';
    $('btn-attach').disabled = !built || !built.threeClip || cov.mapped === 0;
  }

  // ---------- nạp file FBX ----------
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

  async function loadFile(file) {
    if (!file) return;
    if (!/\.fbx$/i.test(file.name)) { toast('Hãy chọn file .fbx.'); return; }
    const seq = ++loadSeq;
    $('progress-box').style.display = '';
    bar.start(3, 'Đọc file…');
    try {
      const buf = await readFileAbortable(file, bar.signal);
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(1, 3, 'Phân tích FBX…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      // FBXLoader r160 KHÔNG có parseAsync (chỉ GLTFLoader/GLTFExporter
      // mới có) — parse() là đồng bộ. Hủy chỉ có tác dụng giữa các bước:
      // nếu bấm Hủy đúng lúc đang phân tích, kết quả sẽ bị bỏ (kiểm tra
      // seq/abort ngay sau parse). parse() trả về THREE.Group trực tiếp,
      // KHÔNG phải {scene} như GLTFLoader.
      const fbx = loader.parse(buf, '');
      if (bar.signal.aborted || seq !== loadSeq) return;
      bar.setProgress(2, 3, 'Dựng xương + mapping…');
      if (bar.signal.aborted || seq !== loadSeq) return;
      setupScene(fbx, file);
      bar.complete(`Đã tải ${file.name} — ${bones.length} xương`);
    } catch (err) {
      if (err && (err.name === 'AbortError' || (bar.signal && bar.signal.aborted))) return; // đã báo "Đã hủy" trên thanh
      console.error(err);
      bar.fail('Không tải được: ' + (err && err.message ? err.message : err));
      toast('Không tải được file: ' + (err && err.message ? err.message : err));
    }
  }

  $('file-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadFile(f);
    e.target.value = '';
  });
  const vp = $('viewport');
  vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('drop'); });
  vp.addEventListener('dragleave', () => vp.classList.remove('drop'));
  vp.addEventListener('drop', (e) => {
    e.preventDefault();
    vp.classList.remove('drop');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  function setupScene(fbx, file) {
    if (mixer) mixer.stopAllAction();
    mixer = null;
    currentAction = null;
    currentBuilt = null;
    playing = false;
    attached.length = 0;
    builtCache.clear();
    bones = [];
    fileMeta = { name: file.name, size: file.size };
    fbxObj = fbx; // FBXLoader.parse() trả về Group trực tiếp (không có .scene)
    viewer.setObject(fbxObj); // snapshot tư thế nghỉ + auto-fit camera
    if (skeleton) viewer.setSkeletonVisible(true);
    if (wire) viewer.setDisplayMode('wireframe');
    mixer = new THREE.AnimationMixer(fbxObj);
    fbxObj.traverse((o) => { if (o.isBone) bones.push(o); });
    boneNames = bones.map((b) => b.name);
    const resolved = resolveKeyBoneMap(boneNames);
    keyBone = resolved.keyBone;
    mapping = resolved.mapping;
    $('empty-state').style.display = 'none';
    const st = $('char-status');
    st.textContent = `Đã tải: ${file.name} — ${bones.length} xương, mapping ${mapping.summary}`;
    st.classList.remove('bad');
    st.classList.add('ok');
    $('map-info').innerHTML = `<b>Mapping xương:</b> ${escapeHtml(mapping.summary)}`
      + (mapping.warnings.length
        ? `<br><span class="muted">${escapeHtml(mapping.warnings.slice(0, 4).map((w) => w.text).join(' | '))}</span>` : '')
      + `<br><span class="muted">${bones.length} xương trong file · clip procedural map theo tên xương (không cần rig lại).</span>`;
    renderAttached();
    renderSelected(null);
    setPlaybackEnabled(false);
    setStep(1);
    toast(`Đã tải ${file.name} — ${bones.length} xương.`);
  }

  // ---------- chọn + xem trước clip ----------
  async function buildClipFor(entry) {
    const hit = builtCache.get(entry.id);
    if (hit) return hit;
    let axisTracks, duration, name, warnings = [];
    if (entry.source === 'procedural') {
      const clip = getClip(entry.packId, entry.clipId);
      if (!clip) throw new Error(`Không tìm thấy clip ${entry.clipId}`);
      const proc = generateProceduralClip(clip);
      axisTracks = proc.tracks; duration = proc.duration; name = proc.name;
    } else if (entry.source === 'video' && videoClips.has(entry.id)) {
      // Clip video (key mới FBX_VIDEO_TRANSFER_KEY): dùng TRỰC TIẾP track
      // studio {tracks} đã chuyển sang — không cần BVH, không fetch.
      // Track dùng tên xương CMU nên đổi về KEY trước khi chuyển sang
      // quaternion theo tên xương thật của rig.
      const vc = videoClips.get(entry.id);
      axisTracks = videoClipTracksToKeys(vc.tracks);
      duration = vc.duration || entry.duration || 0;
      name = vc.name || entry.name;
      warnings = [];
    } else {
      // CMU: tải .bvh (Hủy thật qua AbortController) -> parseBVH ->
      // importMocap với mapping của rig hiện tại (luồng retarget có sẵn).
      // Upload/video (key cũ): dùng nội dung BVH đã đọc lúc tải lên
      // (phiên này), không fetch lại; clip video chưa có dữ liệu BVH
      // trong phiên thì báo rõ thay vì bịa.
      const ctrl = new AbortController();
      const cancelBtn = bar.cancelBtn;
      const onBarCancel = () => ctrl.abort();
      if (bar.signal) bar.signal.addEventListener('abort', onBarCancel, { once: true });
      try {
        $('progress-box').style.display = '';
        let text;
        if (entry.source === 'upload') {
          text = uploadTexts.get(entry.id) || null;
          if (!text) throw new Error(`Clip tải lên "${entry.name}" không còn dữ liệu trong phiên này — tải lại file .bvh.`);
          bar.start(3, `Phân tích BVH tải lên…`);
        } else if (entry.source === 'video') {
          text = uploadTexts.get(entry.id) || null;
          if (!text) throw new Error(`Clip video "${entry.name}" chưa có dữ liệu BVH trong phiên này — lấy clip từ trang video-mocap (builder 1).`);
          bar.start(3, `Phân tích BVH từ video…`);
        } else {
          bar.start(3, `Tải mocap ${entry.file}…`);
          const res = await fetch(CMU_DIR + entry.file, { signal: ctrl.signal });
          if (!res.ok) throw new Error(`Không tải được ${entry.file} (HTTP ${res.status})`);
          text = await res.text();
        }
        if (bar.signal.aborted) throw new DOMException('Đã hủy', 'AbortError');
        bar.setProgress(1, 3, 'Phân tích BVH…');
        const { parsed, fuzzy } = parseBVH(text, entry.file || entry.name);
        if (bar.signal.aborted) throw new DOMException('Đã hủy', 'AbortError');
        bar.setProgress(2, 3, 'Retarget lên rig hiện tại…');
        const out = importMocap(parsed, {
          targetMapping: mapping ? mapping.map : null,
          existingIds: [],
          boneToRole: bvhBoneToRole,
        });
        const rec = out.clips.find((c) => c.mappable) || out.clips[0];
        if (!rec || !rec.mappable) {
          throw new Error(`Clip ${entry.sourceLabel || entry.source} "${entry.name}" không map được lên rig này`
            + (rec ? `: ${rec.warnings.map((w) => w.code).join(', ')}` : ''));
        }
        axisTracks = rec.tracks; duration = rec.duration; name = rec.name;
        warnings = rec.warnings || [];
        if (fuzzy.length) {
          warnings = [...warnings, { code: 'fuzzy-bone-match',
            detail: fuzzy.map((f) => `${f.bone} → ${f.role}`).join(', ') }];
        }
        bar.complete(`Đã retarget ${entry.name} — ${rec.mappedRoles.length} vai trò map được`);
      } finally {
        if (bar.signal) bar.signal.removeEventListener('abort', onBarCancel);
        if (cancelBtn) cancelBtn.style.display = '';
      }
    }
    const converted = axisTracksToBoneQuats(axisTracks, keyBone, duration);
    const coverage = clipCoverage(axisTracks, keyBone);
    if (!converted.tracks.length) {
      throw new Error(`Clip “${name}” không có track nào map được lên xương hiện tại.`);
    }
    const threeTracks = converted.tracks.map((t) =>
      new THREE.QuaternionKeyframeTrack(`${t.bone}.quaternion`, t.times, t.quats));
    const threeClip = new THREE.AnimationClip(name, duration, threeTracks);
    const built = { entry, axisTracks, duration, name, warnings, converted, coverage, threeClip };
    builtCache.set(entry.id, built);
    return built;
  }

  async function selectEntry(entry) {
    selectedId = entry.id;
    renderLibrary();
    if (!fbxObj || !mixer) {
      renderSelected(null);
      $('sel-name').textContent = entry.name;
      $('sel-meta').textContent = `${entry.packName} · ${formatTime(entry.duration)} · ${entry.source === 'cmu' ? 'Mocap CMU thật' : entry.source === 'upload' ? 'Clip BVH tải lên (phiên này)' : entry.source === 'video' ? 'Clip trích từ video' : 'Clip procedural'} — nhập file .fbx đã rig trước để xem trước và gắn clip.`;
      const auditEl = $('sel-audit');
      if (auditEl) auditEl.textContent = describeEntry(entry);
      toast('Nhập file .fbx đã rig trước rồi mới xem trước clip.');
      return;
    }
    try {
      const built = await buildClipFor(entry);
      if (selectedId !== entry.id) return; // đã chọn clip khác trong lúc chờ
      previewBuilt(built, { autoplay: true });
      renderSelected(built);
      setStep(2);
    } catch (err) {
      if (err && err.name === 'AbortError') { toast('Đã hủy tải clip.'); return; }
      console.error(err);
      toast('Không xem trước được clip: ' + (err && err.message ? err.message : err));
    }
  }

  function previewBuilt(built, { autoplay = true } = {}) {
    if (!mixer) return;
    currentBuilt = built;
    // 1. Dừng hẳn action cũ. 2. Reset về tư thế nghỉ THẬT trước khi
    // action mới chạy (chống dồn tư thế — xem đầu file).
    if (currentAction) currentAction.stop();
    mixer.stopAllAction();
    currentAction = null;
    viewer.resetPose();
    // 3. Tạo + phát action mới từ clip đã chuyển.
    currentAction = mixer.clipAction(built.threeClip);
    currentAction.reset();
    currentAction.setLoop(loopOn ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    currentAction.clampWhenFinished = !loopOn;
    currentAction.timeScale = speed;
    currentAction.paused = !autoplay;
    currentAction.play();
    playing = autoplay;
    mixer.update(0); // áp tư thế khung 0 ngay, kể cả khi tạm dừng
    $('seek').max = String(Math.max(frameCount(built.duration), 1));
    $('seek').value = '0';
    updateTimeUI();
    updatePlayButton();
    setPlaybackEnabled(true);
  }

  function setPlaying(v) {
    if (!currentAction) return;
    if (v && !loopOn && currentAction.time >= currentAction.getClip().duration - 1e-3) {
      currentAction.time = 0; // đã phát hết clip không lặp -> phát lại từ đầu
    }
    playing = v;
    currentAction.paused = !v;
    updatePlayButton();
  }
  function updatePlayButton() {
    $('btn-play').textContent = playing ? 'Tạm dừng' : 'Phát';
    $('btn-play').classList.toggle('on', playing);
  }
  function setPlaybackEnabled(enabled) {
    for (const id of ['btn-play', 'btn-stop', 'seek', 'speed-select']) $(id).disabled = !enabled;
  }
  setPlaybackEnabled(false);

  $('btn-play').addEventListener('click', () => setPlaying(!playing));
  $('btn-stop').addEventListener('click', () => {
    // Dừng = về tư thế nghỉ + khung 0 (khác Tạm dừng là giữ nguyên khung).
    if (currentBuilt) previewBuilt(currentBuilt, { autoplay: false });
  });
  $('seek').addEventListener('input', () => {
    if (!currentAction || !currentBuilt) return;
    isScrubbing = true;
    const t = Math.min(frameToTime(parseInt($('seek').value, 10) || 0),
      Math.max(currentBuilt.duration - 0.001, 0));
    playing = false;
    currentAction.paused = true;
    currentAction.time = t;
    mixer.update(0);
    updateTimeUI();
    updatePlayButton();
  });
  $('seek').addEventListener('change', () => { isScrubbing = false; });
  function updateTimeUI() {
    if (!currentAction || !currentBuilt) {
      $('time-label').textContent = '— / —';
      $('frame-label').textContent = 'Khung — / —';
      return;
    }
    const t = currentAction.time;
    if (!isScrubbing) $('seek').value = String(timeToFrame(t));
    $('time-label').textContent = `${formatTime(t)} / ${formatTime(currentBuilt.duration)}`;
    $('frame-label').textContent = `Khung ${timeToFrame(t)} / ${frameCount(currentBuilt.duration)}`;
  }

  // ---------- gắn clip ----------
  $('btn-attach').addEventListener('click', () => {
    if (!currentBuilt || !currentBuilt.threeClip) { toast('Chọn một clip và xem trước rồi mới gắn.'); return; }
    if (attached.some((a) => a.entry.id === currentBuilt.entry.id)) {
      toast(`Clip “${currentBuilt.name}” đã gắn rồi — mỗi clip chỉ gắn một lần.`);
      return;
    }
    attached.push({
      entry: currentBuilt.entry,
      threeClip: currentBuilt.threeClip,
      coverage: currentBuilt.coverage,
      duration: currentBuilt.duration,
    });
    renderAttached();
    setStep(3);
    toast(`Đã gắn “${currentBuilt.name}” — ${attached.length} clip đã gắn.`);
  });

  function renderAttached() {
    const box = $('attached-list');
    box.innerHTML = '';
    $('attached-count').textContent = attached.length
      ? `${attached.length} clip đã gắn — sẽ xuất cùng file GLB.`
      : 'Chưa gắn clip nào — chọn clip rồi bấm "Gắn clip".';
    $('btn-export').disabled = !attached.length || !fbxObj;
    for (const a of attached) {
      const row = document.createElement('div');
      row.className = 'attached-item';
      row.innerHTML = `<b>${escapeHtml(a.entry.name)}</b>`
        + `<span>${escapeHtml(a.entry.packName)} · ${formatTime(a.duration)} · map ${a.coverage.mapped}/${a.coverage.total} nhóm xương · ${a.entry.source === 'cmu' ? 'CMU THẬT' : 'PROCEDURAL'}</span>`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = 'Gỡ';
      rm.addEventListener('click', () => {
        const i = attached.indexOf(a);
        if (i >= 0) attached.splice(i, 1);
        renderAttached();
        if (!attached.length) setStep(2);
      });
      row.appendChild(rm);
      box.appendChild(row);
    }
  }

  // ---------- xuất GLB ----------
  $('btn-export').addEventListener('click', async () => {
    if (exportRunning) return;
    if (!fbxObj || !attached.length) { toast('Cần file FBX + ít nhất 1 clip đã gắn.'); return; }
    exportRunning = true;
    $('btn-export').disabled = true;
    $('progress-box').style.display = '';
    // Export là một lần gọi GLTFExporter.parseAsync — không có hook hủy
    // giữa chừng, nên ẩn nút Hủy ở bước này và ghi rõ trong nhãn (trung
    // thực, như BasicRig đã làm).
    if (bar.cancelBtn) bar.cancelBtn.style.display = 'none';
    bar.start(2, 'Chuẩn bị clip đã gắn…');
    try {
      if (mixer) mixer.stopAllAction();
      viewer.resetPose(); // xuất ở tư thế nghỉ, không kẹt tư thế đang phát
      const clips = attached.map((a) => a.threeClip);
      bar.setProgress(1, 2, 'Xuất GLB — đang ghi file (không hủy được ở bước này)…');
      const exporter = new GLTFExporter();
      const buf = await exporter.parseAsync(fbxObj, { binary: true, animations: clips });
      const name = exportFileName(fileMeta.name, attached.length);
      const blob = new Blob([buf], { type: 'model/gltf-binary' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      bar.complete(`Đã xuất ${name} — ${formatBytes(buf.byteLength)}`);
      $('export-result').innerHTML = `Đã xuất <b>${escapeHtml(name)}</b> (${formatBytes(buf.byteLength)})`
        + ` kèm ${attached.length} clip: ${attached.map((x) => escapeHtml(x.entry.name)).join(', ')}.`
        + `<br><span class="muted">Trình duyệt không xuất được FBX trực tiếp — mở file GLB này trong Blender rồi xuất lại FBX nếu cần.</span>`;
    } catch (err) {
      console.error(err);
      bar.fail('Xuất GLB lỗi: ' + (err && err.message ? err.message : err));
      $('export-result').textContent = 'Xuất GLB lỗi: ' + (err && err.message ? err.message : err);
    } finally {
      if (bar.cancelBtn) bar.cancelBtn.style.display = '';
      exportRunning = false;
      $('btn-export').disabled = !attached.length || !fbxObj;
    }
  });

  // ---------- khởi động thư viện ----------
  renderPackOptions();
  renderLibrary();
  renderAttached();
  renderSelected(null);
  try {
    const res = await fetch(CMU_INDEX_PATH);
    if (res.ok) {
      const idx = await res.json();
      cmuEntries = buildCmuEntries(idx).map((e) => withCatalogAudit(e, idx.find((x) => x.file === e.file)));
      renderPackOptions();
      renderLibrary();
    } else {
      $('lib-count').textContent += ` (Không tải được danh mục CMU — HTTP ${res.status}; vẫn dùng được 81 clip procedural.)`;
    }
  } catch (err) {
    console.warn('CMU index unavailable:', err);
    $('lib-count').textContent += ' (Không tải được danh mục CMU; vẫn dùng được 81 clip procedural.)';
  }

  // Vòng lặp vẽ của Viewer gọi hook này mỗi khung hình.
  viewer.onTick = (dt) => {
    if (playing && mixer && currentAction && !currentAction.paused) mixer.update(dt);
    if (currentAction) updateTimeUI();
  };
}
