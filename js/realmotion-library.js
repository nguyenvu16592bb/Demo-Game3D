// realMotion-library.js — Thư viện chuyển động RealMotion Pro (mô phỏng).
// Pure, no DOM/THREE.
// TRUNG THỰC: RealMotion Pro thật có 450+ preset built-in + 1.700+ mocap
// (hàng trả phí, đóng — không có trong trang này). Thư viện ở đây dùng
// 81 clip PROCEDURAL của repo (data/packs.json), chia theo 4 thể loại của
// RealMotion. Clip nào cũng ghi rõ "procedural của clone", KHÔNG phải
// preset/mocap thật của RealMotion.
// Nguồn tính năng: Superhive — RealMotion Pro
//   https://superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-
//   (450+ Built-in Animation Library; +1700 Motion Capture Animations;
//   Favourites Category; xem trước trước khi load; kiểm tra 2026-11-30).
import { PACKS, TOTAL_CLIPS, getClip, generateProceduralClip, clipSeamError } from './packs.js';

export const REALMOTION_LIBRARY_REAL = {
  builtinPresets: 450,
  mocapAnimations: 1700,
  note: 'Số 450+ preset / 1.700+ mocap là của RealMotion Pro thật (trang bán chính thức). Trang này KHÔNG có thư viện đó — thay bằng 81 clip procedural của clone.',
};

// 4 thể loại thư viện (theo phân tích user gửi: đi/chạy/nhảy, tấn công,
// cử chỉ thường ngày, võ thuật). Mỗi clip của repo (kind) map vào 1 thể loại.
export const RM_CATEGORIES = [
  { id: 'walk-run', label: 'Đi, chạy & nhảy', kinds: ['walk', 'run', 'locomotion', 'jump'] },
  { id: 'combat', label: 'Tấn công', kinds: ['attack', 'slash', 'thrust', 'jab', 'cross', 'combo', 'block', 'parry', 'dodge', 'kick', 'uppercut', 'hook', 'spin', 'slam', 'lunge', 'counter', 'finisher'] },
  { id: 'daily', label: 'Cử chỉ thường ngày', kinds: ['daily', 'bow', 'greeting', 'gesture', 'wave', 'sit', 'getup', 'idle', 'carry'] },
  { id: 'wuxia', label: 'Võ thuật (wuxia)', kinds: ['staff-spin', 'staff-sweep', 'sword-draw', 'flying-kick', 'palm', 'qigong', 'drunken', 'crane', 'tiger', 'whip', 'meditate', 'salute'] },
];

function categoryOfKind(kind) {
  const c = RM_CATEGORIES.find((x) => x.kinds.includes(kind));
  return c ? c.id : 'daily';
}

export function rmLibraryStats() {
  const categories = RM_CATEGORIES.map((c) => {
    const clips = [];
    for (const p of PACKS) for (const cl of p.clips) if (c.kinds.includes(cl.kind)) clips.push({ packId: p.id, clipId: cl.id, name: cl.name, duration: cl.duration, kind: cl.kind });
    return { id: c.id, label: c.label, count: clips.length, clips };
  });
  const covered = categories.reduce((n, c) => n + c.count, 0);
  return {
    totalClips: TOTAL_CLIPS, categories, covered,
    uncovered: TOTAL_CLIPS - covered,
    realBuiltin: REALMOTION_LIBRARY_REAL.builtinPresets,
    realMocap: REALMOTION_LIBRARY_REAL.mocapAnimations,
    honestNote: `Thư viện clone: ${TOTAL_CLIPS} clip procedural (không phải ${REALMOTION_LIBRARY_REAL.builtinPresets}+ preset / ${REALMOTION_LIBRARY_REAL.mocapAnimations}+ mocap thật của RealMotion Pro).`,
  };
}

export function rmClipsInCategory(catId) {
  const stats = rmLibraryStats();
  const c = stats.categories.find((x) => x.id === catId);
  return c ? c.clips : [];
}

export function rmSearchClips(query, catId = 'all') {
  const q = String(query || '').trim().toLowerCase();
  const stats = rmLibraryStats();
  const out = [];
  for (const c of stats.categories) {
    if (catId !== 'all' && c.id !== catId) continue;
    for (const cl of c.clips) {
      if (!q || cl.name.toLowerCase().includes(q) || cl.clipId.toLowerCase().includes(q) || cl.kind.toLowerCase().includes(q)) {
        out.push({ ...cl, category: c.id, categoryLabel: c.label });
      }
    }
  }
  return out;
}

export function rmPreviewClip(packId, clipId) {
  const def = getClip(packId, clipId);
  if (!def) return { ok: false, reason: `Không có clip ${packId}/${clipId}` };
  const proc = generateProceduralClip(def);
  return {
    ok: true, packId, clipId, name: def.name, kind: def.kind,
    category: categoryOfKind(def.kind), duration: def.duration,
    frames: proc.frames, fps: proc.fps, tracks: proc.tracks.length,
    procedural: true,
    note: 'XEM TRƯỚC trước khi áp dụng (theo RealMotion Pro v1.56): đây là clip procedural của clone — xem trước tên/thời lượng/số track, chưa load vào nhân vật. Bấm "Áp clip vào nhân vật" để load thật.',
  };
}

// Áp clip vào nhân vật: sinh clip procedural + đo thời gian + lỗi seam.
export function rmApplyClip(packId, clipId, height = 1) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const def = getClip(packId, clipId);
  if (!def) return { ok: false, reason: `Không có clip ${packId}/${clipId}` };
  const clip = generateProceduralClip(def);
  const seam = clipSeamError(clip);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, packId, clipId, name: def.name, kind: def.kind,
    category: categoryOfKind(def.kind), duration: clip.duration, frames: clip.frames,
    tracks: clip.tracks.length, seamError: seam, applyMs: Math.round((t1 - t0) * 100) / 100,
    height, procedural: true, clip,
    note: 'Clip procedural của clone đã load vào nhân vật (phát trên viewport). Không phải preset/mocap thật của RealMotion Pro.',
  };
}

// ---------- Favourites Category (RealMotion v1.55) ----------
// Favourites là mảng key "packId/clipId". Pure — localStorage do driver giữ.
export function rmFavKey(packId, clipId) { return `${packId}/${clipId}`; }

export function rmFavAdd(favs, packId, clipId) {
  const key = rmFavKey(packId, clipId);
  if (!getClip(packId, clipId)) return { ok: false, reason: `Không có clip ${key}`, favs: [...favs] };
  if (favs.includes(key)) return { ok: false, reason: 'Đã có trong Favourites', favs: [...favs] };
  return { ok: true, key, favs: [...favs, key] };
}

export function rmFavRemove(favs, packId, clipId) {
  const key = rmFavKey(packId, clipId);
  return { ok: true, key, favs: favs.filter((f) => f !== key) };
}

export function rmFavList(favs) {
  return favs.map((key) => {
    const [packId, clipId] = key.split('/');
    const def = getClip(packId, clipId);
    return def ? { key, packId, clipId, name: def.name, kind: def.kind, duration: def.duration, category: categoryOfKind(def.kind) } : { key, packId, clipId, missing: true };
  });
}
