// fbx-to-bvh-app.js — FBX → BVH: trích 1 clip animation từ file .fbx ra .bvh.
// Pure logic ở đầu file (không import three, không chạm DOM) nên chạy được
// dưới Node để test — harness test/test-fbx-to-bvh.js import trực tiếp file
// này. Phần chạy trình duyệt ở cuối file, chỉ chạy khi có `document`, và
// nạp three.js / FBXLoader bằng dynamic import qua importmap
// (tools/fbx-to-bvh.html) — giống mẫu js/converter-app.js.
//
// Luồng: nạp .fbx bằng FBXLoader -> liệt kê clip -> chọn 1 clip + khoảng
// khung + fps đích -> lấy mẫu clip bằng THREE.AnimationMixer (mỗi khung:
// vị trí world của xương gốc CHIA cho world scale của cha xương gốc — file
// Blender nằm dưới Group scale 100, không chia thì gốc BVH ra 48 m thay
// vì 0,48 m — + góc Euler XYZ tương đối so với tư thế nghỉ của từng
// xương, theo hợp đồng của buildBVH (nhận Euler XYZ, tự đổi sang ZXY khi
// viết kênh) -> dựng BVH bằng js/bvh-export.js buildBVH (CHỈ IMPORT,
// không sửa) -> kiểm lại BVH xuất ra bằng parser BVH của repo
// (js/mocap-bvh.js parseBVH) -> tải .bvh về.
//
// Quy ước BVH (theo js/bvh-export.js): kênh xoay Zrotation Xrotation
// Yrotation, góc độ; vị trí gốc tính bằng mét. Tên khớp in ra là 1 token
// (khoảng trắng -> gạch dưới); tra rotations vẫn dùng tên gốc.

import { buildBVH } from './bvh-export.js';
import { parseBVH } from './mocap-bvh.js';
import { quatMultiply, quatNormalize, eulerToQuatOrdered, quatToEulerXYZ } from './clip-tracks.js';
import { wireAutoGenBar, runSteps } from './autogen-progress.js';
import { t, getLang } from './i18n.js';

// Chuỗi mới dùng t('fbxMocap...') — key chưa có trong js/i18n.js (coordinator
// gộp sau) nên t() trả lại đúng key; mt() rơi về chuỗi VI ghi sẵn. Không sửa
// js/i18n.js trực tiếp. Bảng key đầy đủ (VI + EN) nằm trong báo cáo bàn giao.
export function mt(key, fallback) {
  const v = t(getLang(), key);
  return v === key ? fallback : v;
}

export const FBX_TO_BVH_ACCEPT = '.fbx';
export const FBX_TO_BVH_FPS_OPTIONS = [12, 24, 30, 60];
export const FBX_TO_BVH_DEFAULT_FPS = 30;
export const FBX_TO_BVH_MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB

const RAD2DEG = 180 / Math.PI;

// ---------- tên khớp BVH ----------
// Cùng quy tắc với buildBVH: 1 token, khoảng trắng -> '_' (tên in ra cũng
// phải duy nhất — việc đảm bảo duy nhất do buildBVH làm khi dựng).
export function cleanBvhName(name) {
  return String(name || '').replace(/\s+/g, '_') || 'Joint';
}

// ---------- mapping xương FBX -> BVH ----------
// skeletonBones: [{name, parent}] (xương lấy từ FBXLoader, theo thứ tự duyệt).
// clipTrackNames: tên track của clip đã chọn, dạng 'TênXương.quaternion' /
// 'TênXương.position' (THREE.AnimationClip track names).
// Trả về {rows, mapped, noTrack, trackOnly}:
//   rows: [{fbxName, bvhName, status, detail}] — 1 dòng / xương skeleton,
//     cộng 1 dòng / track mà tên xương không có trong skeleton.
//   status 'mapped': xương có track xoay (hoặc track vị trí với xương gốc)
//     trong clip -> xuất BVH có chuyển động thật.
//   status 'no-track': xương có trong skeleton nhưng clip không có track
//     nào cho nó -> xuất với góc xoay 0 (tư thế nghỉ), GHI RÕ, không bịa.
//   status 'track-only': track của clip trỏ tới node không phải xương
//     skeleton -> không đưa vào BVH (không bịa tên khớp BVH cho nó).
export function buildBoneMapping(skeletonBones, clipTrackNames) {
  const bones = Array.isArray(skeletonBones) ? skeletonBones : [];
  const tracks = Array.isArray(clipTrackNames) ? clipTrackNames : [];
  const tracked = new Map(); // boneName -> Set(property)
  for (const t of tracks) {
    const m = /^(.+)\.(quaternion|position|scale)$/.exec(String(t || ''));
    if (!m) continue;
    if (!tracked.has(m[1])) tracked.set(m[1], new Set());
    tracked.get(m[1]).add(m[2]);
  }
  const boneNames = new Set(bones.map((b) => b.name));
  const rootName = bones.find((b) => !b.parent)?.name || null;
  const rows = [];
  let mapped = 0, noTrack = 0;
  for (const b of bones) {
    const props = tracked.get(b.name);
    const hasMotion = !!props && (props.has('quaternion') || (b.name === rootName && props.has('position')));
    if (hasMotion) mapped++;
    else noTrack++;
    rows.push({
      fbxName: b.name,
      bvhName: cleanBvhName(b.name),
      status: hasMotion ? 'mapped' : 'no-track',
      detail: hasMotion
        ? `track ${[...(props || [])].join(' + ')}`
        : 'clip không có track cho xương này — xuất góc 0 (tư thế nghỉ)',
    });
  }
  const trackOnly = [];
  for (const [name, props] of tracked) {
    if (!boneNames.has(name)) {
      trackOnly.push(name);
      rows.push({
        fbxName: name,
        bvhName: '—',
        status: 'track-only',
        detail: `track ${[...props].join(' + ')} nhưng không phải xương skeleton — không đưa vào BVH`,
      });
    }
  }
  return { rows, mapped, noTrack, trackOnly };
}

// ---------- khoảng khung ----------
// fromFrame/toFrame là số khung ở fps đích (khung 0 = đầu clip). Trả về
// {fps, fromFrame, toFrame, frameCount, startTime, endTime, dt} đã kẹp
// vào [0, duration]; lỗi đầu vào báo bằng Error có message.
export function frameRangeForClip({ duration, fps, fromFrame, toFrame }) {
  const dur = Number(duration);
  if (!Number.isFinite(dur) || dur <= 0) throw new Error('frameRangeForClip: clip không có duration hợp lệ');
  const f = Number(fps);
  if (!Number.isFinite(f) || f <= 0 || f > 240) throw new Error('frameRangeForClip: fps đích phải từ 1–240');
  const maxFrame = Math.max(0, Math.round(dur * f));
  let from = Number(fromFrame);
  let to = Number(toFrame);
  if (!Number.isFinite(from)) from = 0;
  if (!Number.isFinite(to)) to = maxFrame;
  from = Math.max(0, Math.min(maxFrame, Math.floor(from)));
  to = Math.max(0, Math.min(maxFrame, Math.floor(to)));
  if (to < from) throw new Error(`frameRangeForClip: khung đến (${to}) nhỏ hơn khung từ (${from})`);
  const frameCount = to - from + 1;
  return {
    fps: f, fromFrame: from, toFrame: to, frameCount,
    startTime: from / f, endTime: to / f, dt: 1 / f, maxFrame, duration: dur,
  };
}

// ---------- quaternion -> Euler ZXY (độ) ----------
// BVH liệt kê kênh Zrotation Xrotation Yrotation, tức thứ tự hợp thành
// Rz * Rx * Ry — đúng thứ tự eulerToQuatOrdered(..., ['z','x','y']) của
// js/clip-tracks.js. Trích từ ma trận xoay: R21 = sin x,
// z = atan2(-R01, R11), y = atan2(-R20, R22); gimbal (|sin x| ~ 1) thì
// đặt z = 0, y = atan2(R02, R00).
export function quatToEulerZXYDeg(q) {
  const [x, y, z, w] = quatNormalize(q);
  const m00 = 1 - 2 * (y * y + z * z);
  const m01 = 2 * (x * y - z * w);
  const m02 = 2 * (x * z + y * w);
  const m10 = 2 * (x * y + z * w);
  const m11 = 1 - 2 * (x * x + z * z);
  const m12 = 2 * (y * z - x * w);
  const m20 = 2 * (x * z - y * w);
  const m21 = 2 * (y * z + x * w);
  const m22 = 1 - 2 * (x * x + y * y);
  const sx = Math.max(-1, Math.min(1, m21));
  const xAng = Math.asin(sx);
  let yAng, zAng;
  if (Math.abs(sx) < 0.9999999) {
    zAng = Math.atan2(-m01, m11);
    yAng = Math.atan2(-m20, m22);
  } else {
    zAng = 0;
    yAng = Math.atan2(m02, m00);
  }
  void m10; void m12;
  return [xAng * RAD2DEG, yAng * RAD2DEG, zAng * RAD2DEG];
}

// Góc Euler ZXY (độ) của tư thế hiện tại so với tư thế nghỉ:
// qRel = conj(qRest) * qCur (quy ước Hamilton của THREE).
export function relativeEulerZXYDeg(restQuat, curQuat) {
  const [rx, ry, rz, rw] = quatNormalize(restQuat);
  const qRel = quatMultiply([-rx, -ry, -rz, rw], quatNormalize(curQuat));
  return quatToEulerZXYDeg(qRel);
}

// Góc Euler XYZ (độ) của tư thế hiện tại so với tư thế nghỉ — cùng qRel
// như relativeEulerZXYDeg, chỉ khác cách viết Euler.
// VIDEOMOCAP-ALLPAGES 2026-12-01: buildBVH nhận rotations Euler XYZ (nó tự
// đổi sang ZXY khi viết kênh Zrotation Xrotation Yrotation); trước đây 2
// chỗ lấy mẫu dưới dùng relativeEulerZXYDeg nên BVH xuất ra lệch khớp tới
// ~82° khi đọc lại (cùng lỗi như js/bvh-export.js trước khi sửa). Giữ
// relativeEulerZXYDeg cho code/test khác cần ZXY (vd kiểm tra round-trip).
export function relativeEulerXYZDeg(restQuat, curQuat) {
  const [rx, ry, rz, rw] = quatNormalize(restQuat);
  const qRel = quatMultiply([-rx, -ry, -rz, rw], quatNormalize(curQuat));
  return quatToEulerXYZ(qRel);
}

// ---------- vị trí gốc world -> mét ----------
// FBXLoader đặt file Blender (đơn vị cm) dưới một Group scale 100:
// vị trí LOCAL của xương đã là mét (Hips local [0, -0.03, 0.48]) nhưng
// getWorldPosition() nhân thêm scale của Group cha -> [0, 48, 3].
// buildBVH viết OFFSET từ vị trí local (mét) nên vị trí gốc world PHẢI
// chia cho world scale của cha xương gốc thì BVH mới nhất quán (mét).
// File Mixamo không có Group scale (scale 1) nên chia cho 1 = không đổi.
// worldScale: scale đồng nhất của cha xương gốc (lấy từ matrixWorld);
// scale 0 / NaN / vô cực -> fallback 1 (không chia).
export function rootWorldPosToMeters(worldPos, worldScale) {
  const s = Number(worldScale);
  const k = Number.isFinite(s) && s !== 0 ? s : 1;
  const p = Array.isArray(worldPos) ? worldPos : [0, 0, 0];
  return [p[0] / k, p[1] / k, p[2] / k];
}

// ---------- dựng BVH từ các frame đã lấy mẫu ----------
// joints: [{name, parent|null, position:[x,y,z]}] (vị trí nghỉ local).
// sampledFrames: [{rootPos:[x,y,z], rotations:{boneName:[xDeg,yDeg,zDeg]}}]
// (rotations là Euler XYZ — hợp đồng của buildBVH: nó tự đổi XYZ sang ZXY
// khi viết ra kênh Z X Y). Trả về {text, frames, joints, channels, bytes}
// của buildBVH.
export function sampledFramesToBVH(joints, sampledFrames, fps) {
  const out = buildBVH(joints, sampledFrames, { fps });
  return { ...out, bytes: new TextEncoder().encode(out.text).length };
}

// ---------- kiểm lại BVH ----------
// Parse lại bằng parser BVH của repo và đối chiếu số frame / số khớp với
// clip gốc. Trả về {ok, frames, joints, frameTime, duration, errors, notes}.
// ok=false kèm errors[] — không bao giờ báo "đạt" khi parse lỗi.
export function validateBVHText(text, expectedFrames, expectedJoints) {
  const errors = [];
  if (typeof text !== 'string' || !text.includes('HIERARCHY') || !text.includes('MOTION')) {
    return { ok: false, frames: 0, joints: 0, frameTime: null, duration: null, errors: ['BVH thiếu HIERARCHY hoặc MOTION'], notes: [] };
  }
  let parsed;
  try {
    parsed = parseBVH(text, 'export.bvh');
  } catch (e) {
    return { ok: false, frames: 0, joints: 0, frameTime: null, duration: null, errors: [`parseBVH lỗi: ${e?.message || e}`], notes: [] };
  }
  const anim = parsed.parsed.animations[0];
  const joints = parsed.parsed.sourceBones.length;
  // Số frame: track đầu tiên có times dài = số frame (parseBVH sinh times
  // theo frames * frameTime).
  const firstTrack = anim.tracks[0];
  const frames = firstTrack ? firstTrack.times.length : 0;
  const dt = frames > 1 ? anim.duration / (frames - 1) : null;
  const notes = [...(parsed.notes || [])];
  // Cảnh báo đơn vị (chỉ ghi chú, không làm ok=false): vị trí gốc BVH
  // tính bằng mét — nếu |vị trí gốc| vượt 10 m thì gần như chắc chắn là
  // sai đơn vị (vd file Blender: world scale 100 chưa chia -> gốc ở 48 m,
  // nhún Run ±1,5 m thay vì ±1,5 cm). Lỗi này từng lọt qua kiểm frame/khớp.
  const motionIdx = text.indexOf('MOTION');
  if (motionIdx >= 0) {
    let maxRoot = 0;
    for (const line of text.slice(motionIdx).split('\n')) {
      const nums = line.trim().split(/\s+/);
      if (nums.length < 3) continue;
      for (let i = 0; i < 3; i++) {
        const v = Math.abs(Number(nums[i]));
        if (Number.isFinite(v)) maxRoot = Math.max(maxRoot, v);
      }
    }
    if (maxRoot > 10) {
      notes.push(`cảnh báo: vị trí gốc tối đa ${maxRoot.toFixed(2)} m — lớn bất thường, có thể sai đơn vị cm/m (file Blender thường scale 100)`);
    }
  }
  if (Number.isFinite(expectedFrames) && frames !== expectedFrames) {
    errors.push(`số frame BVH (${frames}) khác clip đã trích (${expectedFrames})`);
  }
  if (Number.isFinite(expectedJoints) && joints !== expectedJoints) {
    errors.push(`số khớp BVH (${joints}) khác skeleton (${expectedJoints})`);
  }
  return {
    ok: errors.length === 0, frames, joints,
    frameTime: dt, duration: anim.duration,
    errors, notes,
  };
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

// Tên file .bvh đích: <tên fbx>_<tên clip>.bvh (ký tự lạ -> '_').
export function bvhFileName(fbxName, clipName) {
  const base = String(fbxName || 'model').replace(/\.fbx$/i, '');
  const clip = String(clipName || 'clip').replace(/[^\w.-]+/g, '_');
  return `${base}_${clip}.bvh`.replace(/[^\w.\-]+/g, '_');
}

// ---------- hàng đợi batch (pure, không DOM) ----------
// Queue: { items: [{ id, name, size, status, progress, clipName,
//   bvhName, bvhText, stats, error }] }.
// status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'.
// progress: 0..1 của file đang chạy (0 khi chưa chạy). Hủy thật = trình
// duyệt đặt cờ hủy, vòng batch dừng sau file/chunk hiện tại: file đang
// chạy -> 'cancelled', file chưa chạy giữ 'queued' (không xóa, chạy tiếp
// được khi bấm lại "Chuyển tất cả").
let batchSeq = 0;
export function newBatchQueue() {
  return { items: [] };
}
export function batchAdd(queue, files) {
  const q = queue || newBatchQueue();
  const added = [];
  for (const f of files || []) {
    if (!f || !f.name) continue;
    const item = {
      id: `batch-${Date.now()}-${++batchSeq}`,
      name: String(f.name),
      size: Number(f.size) || 0,
      status: 'queued',
      progress: 0,
      clipName: null,
      bvhName: null,
      bvhText: null,
      stats: null,
      error: null,
    };
    q.items.push(item);
    added.push(item);
  }
  return added;
}
export function batchRemove(queue, id) {
  const q = queue || { items: [] };
  const i = q.items.findIndex((x) => x.id === id);
  if (i < 0) return false;
  if (q.items[i].status === 'running') return false; // đang chạy thì không xóa
  q.items.splice(i, 1);
  return true;
}
export function batchMark(queue, id, patch) {
  const item = (queue?.items || []).find((x) => x.id === id);
  if (!item) return null;
  Object.assign(item, patch || {});
  return item;
}
export function batchNextQueued(queue) {
  return (queue?.items || []).find((x) => x.status === 'queued') || null;
}
export function batchSummary(queue) {
  const items = queue?.items || [];
  const count = (s) => items.filter((x) => x.status === s).length;
  const done = count('done');
  const total = items.length;
  return {
    total,
    queued: count('queued'),
    running: count('running'),
    done,
    failed: count('failed'),
    cancelled: count('cancelled'),
    pct: total ? Math.round((done / total) * 100) : 0,
    allDone: total > 0 && done === total,
  };
}
// Tên BVH cho 1 file batch: clip đầu tiên của file (ghi rõ trong UI —
// batch chuyển 1 clip/file, muốn clip khác thì dùng chế độ 1 file ở trên).
export function batchOutputName(fbxName, clipName) {
  return bvhFileName(fbxName, clipName);
}

// ---------- phần trình duyệt (chỉ chạy khi có document) ----------
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const logEl = () => $('fbx-bvh-log');
  const logLines = [];
  function log(msg) {
    const line = `[${new Date().toLocaleTimeString('vi-VN')}] ${msg}`;
    logLines.push(line);
    const el = logEl();
    if (el) { el.textContent = logLines.join('\n'); el.scrollTop = el.scrollHeight; }
  }
  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 3500);
  }
  function setStatus(ok, msg) {
    const el = $('char-status');
    if (!el) return;
    el.textContent = msg;
    el.className = `status ${ok ? 'ok' : 'bad'}`;
  }

  const state = {
    fileName: '', fileSize: 0, fbxObj: null, clips: [], bones: [],
    joints: [], restQuat: new Map(), selectedClip: null, mapping: null,
    bvhText: '', bvhName: '', bvhStats: null, three: null,
  };

  function renderClips() {
    const sel = $('clip-select');
    sel.innerHTML = '';
    if (!state.clips.length) {
      sel.innerHTML = '<option value="">— chưa có clip —</option>';
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    state.clips.forEach((c, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `${c.name || `Clip ${i + 1}`} — ${c.duration.toFixed(2)} s · ${c.tracks.length} track`;
      sel.appendChild(o);
    });
    sel.value = '0';
    selectClip(0);
  }

  function selectClip(idx) {
    state.selectedClip = state.clips[idx] || null;
    if (!state.selectedClip) return;
    const clip = state.selectedClip;
    const fps = Number($('fps-select').value) || FBX_TO_BVH_DEFAULT_FPS;
    const maxFrame = Math.max(0, Math.round(clip.duration * fps));
    $('frame-from').max = String(maxFrame);
    $('frame-to').max = String(maxFrame);
    $('frame-from').value = '0';
    $('frame-to').value = String(maxFrame);
    $('clip-info').textContent =
      `Clip: ${clip.name || '(không tên)'} · dài ${clip.duration.toFixed(2)} s · ${clip.tracks.length} track · ` +
      `tối đa ${maxFrame} khung ở ${fps} fps · ${state.bones.length} xương`;
    state.mapping = buildBoneMapping(state.bones, clip.tracks.map((t) => t.name));
    renderMapping();
    $('btn-export').disabled = false;
    log(`Chọn clip "${clip.name}": ${clip.duration.toFixed(2)} s, ${clip.tracks.length} track, ` +
      `mapping ${state.mapping.mapped}/${state.bones.length} xương có track, ` +
      `${state.mapping.noTrack} xương không track, ${state.mapping.trackOnly.length} track thừa.`);
  }

  function renderMapping() {
    const tbody = $('mapping-body');
    tbody.innerHTML = '';
    if (!state.mapping) {
      tbody.innerHTML = '<tr><td colspan="3" class="muted">Chưa nạp file FBX.</td></tr>';
      return;
    }
    for (const r of state.mapping.rows) {
      const tr = document.createElement('tr');
      const status = r.status === 'mapped' ? '✓ Map được'
        : r.status === 'no-track' ? '⚠ Thiếu track' : '⚠ Track thừa';
      tr.innerHTML = `<td></td><td></td><td></td>`;
      tr.children[0].textContent = r.fbxName;
      tr.children[1].textContent = r.bvhName;
      tr.children[2].textContent = `${status} — ${r.detail}`;
      tr.children[2].className = r.status === 'mapped' ? 'ok-text' : 'warn-text';
      tbody.appendChild(tr);
    }
    $('mapping-summary').textContent =
      `${state.mapping.mapped} xương map được · ${state.mapping.noTrack} xương thiếu track (xuất góc 0) · ` +
      `${state.mapping.trackOnly.length} track thừa (bỏ qua)`;
  }

  async function loadFBXFile(file) {
    if (!file) return;
    if (!/\.fbx$/i.test(file.name)) { toast('Chỉ nhận file .fbx'); log(`Từ chối file không phải .fbx: ${file.name}`); return; }
    if (file.size > FBX_TO_BVH_MAX_FILE_BYTES) {
      toast(`File quá lớn (${formatBytes(file.size)} > 100 MB)`);
      log(`Từ chối file quá lớn: ${file.name} (${formatBytes(file.size)})`);
      return;
    }
    const { bar, signal } = wireAutoGenBar($('progress-slot'));
    bar.start();
    try {
      const buf = await file.arrayBuffer();
      bar.setProgress(1, 4, 'Đọc file FBX');
      log(`Đã đọc ${file.name} (${formatBytes(file.size)})`);
      if (signal.aborted) { bar.cancel(); log('Đã hủy khi đọc file.'); return; }
      if (!state.three) {
        bar.setProgress(2, 4, 'Nạp three.js + FBXLoader');
        const THREE = await import('three');
        const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
        state.three = { THREE, FBXLoader };
      }
      if (signal.aborted) { bar.cancel(); log('Đã hủy khi nạp loader.'); return; }
      bar.setProgress(2, 4, 'Parse FBX');
      await new Promise((r) => setTimeout(r, 0));
      const obj = new state.three.FBXLoader().parse(buf, '');
      if (signal.aborted) {
        bar.cancel();
        setStatus(false, 'Đã hủy');
        log('Đã hủy khi parse FBX — không nạp clip.');
        return;
      }
      bar.setProgress(3, 4, 'Liệt kê clip + xương');
      const bones = [];
      obj.traverse((n) => { if (n.isBone) bones.push(n); });
      const clips = obj.animations || [];
      state.fbxObj = obj;
      state.fileName = file.name;
      state.fileSize = file.size;
      state.bones = bones.map((b) => ({
        name: b.name,
        parent: (b.parent && b.parent.isBone) ? b.parent.name : null,
      }));
      state.joints = bones.map((b) => ({
        name: b.name,
        parent: (b.parent && b.parent.isBone) ? b.parent.name : null,
        position: [b.position.x, b.position.y, b.position.z],
      }));
      state.restQuat = new Map(bones.map((b) => [b.name, [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]]));
      state.clips = clips;
      state.bvhText = '';
      $('btn-download').disabled = true;
      $('file-info').textContent = `${file.name} · ${formatBytes(file.size)} · ${bones.length} xương · ${clips.length} clip`;
      if (!clips.length) {
        bar.fail('File FBX không có clip animation nào');
        setStatus(false, 'Không có clip');
        log(`LỖI: ${file.name} parse được (${bones.length} xương) nhưng không có clip animation nào — không trích được BVH.`);
        toast('File FBX không có clip animation');
        renderClips();
        renderMapping();
        return;
      }
      bar.setProgress(4, 4, 'Xong');
      bar.complete();
      setStatus(true, `Đã nạp: ${clips.length} clip`);
      log(`Parse xong ${file.name}: ${bones.length} xương, ${clips.length} clip ` +
        `(${clips.map((c) => `${c.name || '?'} ${c.duration.toFixed(2)}s`).join(', ')}).`);
      renderClips();
    } catch (e) {
      bar.fail(`Lỗi nạp FBX: ${e?.message || e}`);
      setStatus(false, 'Lỗi nạp file');
      log(`LỖI nạp FBX: ${e?.message || e}`);
      toast(`Lỗi nạp FBX: ${e?.message || e}`);
    }
  }

  async function exportBVH() {
    if (!state.fbxObj || !state.selectedClip) { toast('Chưa nạp file FBX có clip'); return; }
    const fps = Number($('fps-select').value) || FBX_TO_BVH_DEFAULT_FPS;
    let range;
    try {
      range = frameRangeForClip({
        duration: state.selectedClip.duration,
        fps,
        fromFrame: $('frame-from').value,
        toFrame: $('frame-to').value,
      });
    } catch (e) {
      toast(e.message);
      log(`LỖI khoảng khung: ${e.message}`);
      return;
    }
    const clip = state.selectedClip;
    const { THREE } = state.three;
    const bones = [];
    state.fbxObj.traverse((n) => { if (n.isBone) bones.push(n); });
    const rootBone = bones.find((b) => !b.parent || !b.parent.isBone) || bones[0];
    // Scale đơn vị của cha xương gốc (file Blender: Group Armature scale
    // 100; file Mixamo: scale 1) — chia vị trí world cho scale này thì
    // vị trí gốc BVH mới đúng mét, khớp với OFFSET (vị trí local) của
    // buildBVH. Tính 1 lần trước vòng lặp (scale container không đổi khi
    // phát clip); lấy từ matrixWorld của cha sau updateMatrixWorld.
    state.fbxObj.updateMatrixWorld(true);
    const _ws = new THREE.Vector3();
    if (rootBone.parent) {
      _ws.setFromMatrixScale(rootBone.parent.matrixWorld);
    } else {
      _ws.set(1, 1, 1);
    }
    const rootScale = _ws.x;
    const { bar, signal } = wireAutoGenBar($('progress-slot'));
    bar.start();
    const sampled = [];
    const CHUNK = 30;
    const t0 = performance.now();
    const result = await runSteps([
      {
        label: `Lấy mẫu ${range.frameCount} khung ở ${fps} fps`,
        run: async ({ progress }) => {
          const mixer = new THREE.AnimationMixer(state.fbxObj);
          const action = mixer.clipAction(clip);
          action.play();
          action.paused = true;
          try {
            for (let f = 0; f < range.frameCount; f += CHUNK) {
              if (signal.aborted) return { cancelled: true, frames: sampled.length };
              const end = Math.min(range.frameCount, f + CHUNK);
              for (let k = f; k < end; k++) {
                const t = range.startTime + k * range.dt;
                action.time = t;
                mixer.update(0);
                state.fbxObj.updateMatrixWorld(true);
                const wp = new THREE.Vector3();
                rootBone.getWorldPosition(wp);
                // Chia cho world scale của cha xương gốc (xem
                // rootWorldPosToMeters): file Blender scale 100 -> gốc về
                // đúng mét (0,48 m thay vì 48 m); file Mixamo scale 1 ->
                // không đổi.
                const rootPos = rootWorldPosToMeters([wp.x, wp.y, wp.z], rootScale);
                const rotations = {};
                for (const b of bones) {
                  rotations[b.name] = relativeEulerXYZDeg(
                    state.restQuat.get(b.name) || [0, 0, 0, 1],
                    [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w],
                  );
                }
                sampled.push({ time: range.startTime + k * range.dt, rootPos, rotations });
              }
              progress(end / range.frameCount, `Lấy mẫu khung ${end}/${range.frameCount}`);
              await new Promise((r) => setTimeout(r, 0));
            }
          } finally {
            action.stop();
            mixer.setTime(0);
            state.fbxObj.updateMatrixWorld(true);
          }
          return { frames: sampled.length };
        },
      },
      {
        label: 'Dựng BVH (buildBVH)',
        run: async () => {
          if (signal.aborted) return null;
          const out = sampledFramesToBVH(state.joints, sampled, fps);
          state.bvhText = out.text;
          state.bvhName = bvhFileName(state.fileName, clip.name);
          state.bvhStats = out;
          return out;
        },
      },
      {
        label: 'Kiểm lại BVH (parseBVH)',
        run: async () => {
          if (signal.aborted) return null;
          const check = validateBVHText(state.bvhText, range.frameCount, state.joints.length);
          if (!check.ok) throw new Error(`BVH kiểm lại KHÔNG đạt: ${check.errors.join('; ')}`);
          log(`Kiểm lại BVH: ĐẠT — parse được, ${check.frames} frame, ${check.joints} khớp, ` +
            `frame time ${check.frameTime ? check.frameTime.toFixed(6) : '—'} s` +
            (check.notes.length ? ` (ghi chú: ${check.notes.join('; ')})` : ''));
          return check;
        },
      },
    ], { bar, signal });
    if (result.cancelled) {
      log(`Đã hủy xuất BVH sau ${((performance.now() - t0) / 1000).toFixed(1)} s — đã lấy mẫu ${sampled.length}/${range.frameCount} khung, chưa có file BVH.`);
      $('btn-download').disabled = true;
      return;
    }
    if (result.error) {
      log(`LỖI xuất BVH: ${result.error?.message || result.error}`);
      toast(`Lỗi xuất BVH: ${result.error?.message || result.error}`);
      return;
    }
    bar.complete();
    const out = state.bvhStats;
    $('btn-download').disabled = false;
    $('bvh-info').textContent =
      `${state.bvhName} · ${out.frames} frame · ${out.joints} khớp · ${out.channels} kênh · ${formatBytes(out.bytes)} · ${fps} fps`;
    const res = $('results');
    if (res) {
      res.innerHTML = '';
      const stats = [
        [String(out.frames), 'frame'],
        [String(out.joints), 'khớp BVH'],
        [String(out.channels), 'kênh'],
        [formatBytes(out.bytes), 'kích thước .bvh'],
        [`${fps} fps`, 'fps đích'],
        [`khung ${range.fromFrame}–${range.toFrame}`, 'khoảng khung'],
      ];
      for (const [v, k] of stats) {
        const d = document.createElement('div');
        d.innerHTML = `<b></b><span></span>`;
        d.querySelector('b').textContent = v;
        d.querySelector('span').textContent = k;
        res.appendChild(d);
      }
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = `BVH đã parse lại đạt: ${out.frames} frame, ${out.joints} khớp khớp clip gốc. File: ${state.bvhName}`;
      res.appendChild(p);
    }
    setStatus(true, `BVH xong: ${out.frames} frame`);
    log(`Xong: ${state.bvhName} — ${out.frames} frame, ${out.joints} khớp, ${out.channels} kênh, ` +
      `${formatBytes(out.bytes)}, clip "${clip.name}" khung ${range.fromFrame}–${range.toFrame} ở ${fps} fps, ` +
      `${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    toast('Xuất BVH xong — bấm "Tải .bvh về"');
  }

  function downloadBVH() {
    if (!state.bvhText) { toast('Chưa có BVH để tải'); return; }
    const blob = new Blob([state.bvhText], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = state.bvhName || 'motion.bvh';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    log(`Đã tải về ${state.bvhName} (${formatBytes(state.bvhStats?.bytes || state.bvhText.length)}).`);
  }

  // ---------- chế độ batch: queue nhiều file FBX, chuyển từng file sang BVH ----------
  // Mỗi file chuyển CLIP ĐẦU TIÊN của nó (ghi rõ trong UI). Luồng lấy mẫu
  // giống hệt chế độ 1 file (root world / scale cha, Euler ZXY tương đối,
  // buildBVH + parse lại kiểm chứng) — chỉ khác là chạy trên file riêng
  // của hàng đợi thay vì state.fbxObj. Hủy thật: AbortController chung của
  // batch, kiểm tra giữa các chunk lấy mẫu (30 khung/chunk) và giữa các
  // file; file đang chạy -> 'cancelled', file chưa chạy giữ 'queued'.
  const batchQueue = newBatchQueue();
  const batchFiles = new Map(); // queue item id -> File
  let batchRunning = false;
  let batchAbort = null;

  async function ensureThree() {
    if (!state.three) {
      const THREE = await import('three');
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      state.three = { THREE, FBXLoader };
    }
    return state.three;
  }

  function throwIfAborted(signal) {
    if (signal && signal.aborted) throw new DOMException('Đã hủy', 'AbortError');
  }

  async function convertOneFile(file, { signal, onProgress }) {
    const { THREE, FBXLoader } = await ensureThree();
    throwIfAborted(signal);
    const buf = await file.arrayBuffer();
    throwIfAborted(signal);
    const obj = new FBXLoader().parse(buf, '');
    const bones = [];
    obj.traverse((n) => { if (n.isBone) bones.push(n); });
    const clips = obj.animations || [];
    if (!bones.length) throw new Error(`File ${file.name} không có xương nào.`);
    if (!clips.length) throw new Error(`File ${file.name} không có clip animation nào — không trích được BVH.`);
    const clip = clips[0];
    const fps = Number($('fps-select').value) || FBX_TO_BVH_DEFAULT_FPS;
    const range = frameRangeForClip({
      duration: clip.duration,
      fps,
      fromFrame: 0,
      toFrame: Math.round(clip.duration * fps),
    });
    const joints = bones.map((b) => ({
      name: b.name,
      parent: (b.parent && b.parent.isBone) ? b.parent.name : null,
      position: [b.position.x, b.position.y, b.position.z],
    }));
    const restQuat = new Map(bones.map((b) => [b.name, [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]]));
    const rootBone = bones.find((b) => !b.parent || !b.parent.isBone) || bones[0];
    obj.updateMatrixWorld(true);
    const _ws = new THREE.Vector3();
    if (rootBone.parent) _ws.setFromMatrixScale(rootBone.parent.matrixWorld);
    else _ws.set(1, 1, 1);
    const rootScale = _ws.x;
    const mixer = new THREE.AnimationMixer(obj);
    const action = mixer.clipAction(clip);
    action.play();
    action.paused = true;
    const sampled = [];
    const CHUNK = 30;
    try {
      for (let f = 0; f < range.frameCount; f += CHUNK) {
        throwIfAborted(signal);
        const end = Math.min(range.frameCount, f + CHUNK);
        for (let k = f; k < end; k++) {
          const t = range.startTime + k * range.dt;
          action.time = t;
          mixer.update(0);
          obj.updateMatrixWorld(true);
          const wp = new THREE.Vector3();
          rootBone.getWorldPosition(wp);
          const rootPos = rootWorldPosToMeters([wp.x, wp.y, wp.z], rootScale);
          const rotations = {};
          for (const b of bones) {
            rotations[b.name] = relativeEulerXYZDeg(
              restQuat.get(b.name) || [0, 0, 0, 1],
              [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w],
            );
          }
          sampled.push({ time: range.startTime + k * range.dt, rootPos, rotations });
        }
        if (onProgress) onProgress(end / range.frameCount, `Lấy mẫu khung ${end}/${range.frameCount}`);
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      action.stop();
      mixer.setTime(0);
      obj.updateMatrixWorld(true);
    }
    throwIfAborted(signal);
    const out = sampledFramesToBVH(joints, sampled, fps);
    const check = validateBVHText(out.text, range.frameCount, joints.length);
    if (!check.ok) throw new Error(`BVH kiểm lại KHÔNG đạt: ${check.errors.join('; ')}`);
    return {
      bvhText: out.text,
      bvhName: bvhFileName(file.name, clip.name),
      stats: out,
      clipName: clip.name || '(không tên)',
      fps,
      frames: range.frameCount,
    };
  }

  function renderBatch() {
    const tbody = $('batch-rows');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (!batchQueue.items.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted">Chưa có file nào trong hàng đợi.</td></tr>';
    }
    for (const item of batchQueue.items) {
      const tr = document.createElement('tr');
      const statusText = item.status === 'done' ? `✓ Xong — ${item.clipName || ''}`
        : item.status === 'running' ? 'Đang chuyển…'
        : item.status === 'failed' ? `✗ Lỗi: ${item.error || ''}`
        : item.status === 'cancelled' ? 'Đã hủy'
        : 'Đang chờ';
      const cells = [
        `${item.name} · ${formatBytes(item.size)}`,
        item.clipName || '—',
        statusText,
        item.status === 'done' ? '100%' : item.status === 'running' ? `${Math.round((item.progress || 0) * 100)}%` : '—',
      ];
      cells.forEach((txt, i) => {
        const td = document.createElement('td');
        td.textContent = txt;
        if (i === 2) td.className = item.status === 'done' ? 'ok-text' : (item.status === 'failed' || item.status === 'cancelled') ? 'warn-text' : '';
        tr.appendChild(td);
      });
      const tdAct = document.createElement('td');
      if (item.status === 'done' && item.bvhText) {
        const dl = document.createElement('button');
        dl.textContent = 'Tải .bvh';
        dl.addEventListener('click', () => {
          const blob = new Blob([item.bvhText], { type: 'text/plain' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = item.bvhName || 'motion.bvh';
          document.body.appendChild(a);
          a.click();
          setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
          log(`Đã tải về ${item.bvhName} (batch).`);
        });
        tdAct.appendChild(dl);
      } else if (item.status !== 'running') {
        const rm = document.createElement('button');
        rm.textContent = 'Xóa';
        rm.addEventListener('click', () => {
          batchFiles.delete(item.id);
          batchRemove(batchQueue, item.id);
          renderBatch();
        });
        tdAct.appendChild(rm);
      }
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    }
    const s = batchSummary(batchQueue);
    $('batch-summary').textContent = batchQueue.items.length
      ? `Hàng đợi: ${s.done}/${s.total} xong · ${s.failed} lỗi · ${s.cancelled} đã hủy · ${s.queued} đang chờ (${s.pct}%).`
      : 'Chưa có file nào trong hàng đợi.';
    $('btn-batch-start').disabled = batchRunning || !batchQueue.items.some((i) => i.status === 'queued');
    $('btn-batch-cancel').disabled = !batchRunning;
  }

  async function runBatch() {
    if (batchRunning) return;
    if (!batchQueue.items.some((i) => i.status === 'queued')) { toast('Hàng đợi không còn file nào chờ chuyển.'); return; }
    batchRunning = true;
    batchAbort = new AbortController();
    const { bar, signal } = wireAutoGenBar($('batch-progress'));
    bar.start();
    renderBatch();
    const t0 = performance.now();
    const total = batchQueue.items.length;
    try {
      let item;
      while ((item = batchNextQueued(batchQueue))) {
        if (batchAbort.signal.aborted) break;
        const file = batchFiles.get(item.id);
        if (!file) {
          batchMark(batchQueue, item.id, { status: 'failed', error: 'Không còn file trong phiên (đã tải lại trang?)' });
          renderBatch();
          continue;
        }
        batchMark(batchQueue, item.id, { status: 'running', progress: 0 });
        renderBatch();
        const doneBefore = batchSummary(batchQueue).done;
        bar.setProgress(doneBefore, total, `Chuyển ${item.name}…`);
        try {
          const res = await convertOneFile(file, {
            signal: batchAbort.signal,
            onProgress: (frac) => {
              batchMark(batchQueue, item.id, { progress: frac });
              renderBatch();
            },
          });
          batchMark(batchQueue, item.id, {
            status: 'done', progress: 1, clipName: res.clipName,
            bvhName: res.bvhName, bvhText: res.bvhText, stats: res.stats,
          });
          log(`Batch xong ${item.name}: clip "${res.clipName}" -> ${res.bvhName}, ${res.frames} frame, ${res.stats.joints} khớp, ${formatBytes(res.stats.bytes)}.`);
        } catch (e) {
          if (e && (e.name === 'AbortError' || batchAbort.signal.aborted)) {
            batchMark(batchQueue, item.id, { status: 'cancelled', progress: 0 });
            log(`Batch: đã hủy khi chuyển ${item.name}.`);
            break;
          }
          batchMark(batchQueue, item.id, { status: 'failed', error: e?.message || String(e) });
          log(`Batch lỗi ${item.name}: ${e?.message || e}`);
        }
        renderBatch();
        bar.setProgress(batchSummary(batchQueue).done, total, `Đã xong ${batchSummary(batchQueue).done}/${total} file`);
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      batchRunning = false;
      batchAbort = null;
    }
    const s = batchSummary(batchQueue);
    if (signal.aborted || s.cancelled > 0) {
      bar.cancel();
      log(`Batch đã hủy sau ${((performance.now() - t0) / 1000).toFixed(1)} s — ${s.done}/${s.total} file xong, ${s.queued} file vẫn chờ.`);
      toast(t(getLang(), 'fbxMocapBatchCancelled', { done: s.done, total: s.total, queued: s.queued }));
    } else {
      bar.complete();
      log(`Batch xong: ${s.done}/${s.total} file, ${s.failed} lỗi, ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
      toast(t(getLang(), 'fbxMocapBatchDone', { done: s.done, total: s.total }) + (s.failed ? t(getLang(), 'fbxMocapBatchFailedSuffix', { failed: s.failed }) : ''));
    }
    renderBatch();
  }

  function resetAll() {
    state.fbxObj = null; state.clips = []; state.bones = []; state.joints = [];
    state.restQuat = new Map(); state.selectedClip = null; state.mapping = null;
    state.bvhText = ''; state.bvhName = ''; state.bvhStats = null;
    $('file-input').value = '';
    $('file-info').textContent = 'Chưa chọn file.';
    $('clip-info').textContent = 'Chưa nạp file FBX.';
    $('bvh-info').textContent = 'Chưa xuất BVH.';
    $('btn-export').disabled = true;
    $('btn-download').disabled = true;
    const res = $('results');
    if (res) res.innerHTML = '<p class="muted">Số frame, số xương, số kênh và kích thước file .bvh sẽ xuất hiện ở đây sau khi trích xuất xong (và đã kiểm lại bằng cách parse lại BVH).</p>';
    renderClips();
    renderMapping();
    setStatus(false, 'Chưa tải file');
    log('Đã xóa file hiện tại — nạp file FBX khác để bắt đầu lại.');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const dz = $('drop-zone');
    const fi = $('file-input');
    $('btn-import').addEventListener('click', () => fi.click());
    $('btn-import2').addEventListener('click', () => fi.click());
    fi.addEventListener('change', () => { if (fi.files[0]) loadFBXFile(fi.files[0]); });
    ['dragover', 'dragenter'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
    dz.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) loadFBXFile(f); });
    $('clip-select').addEventListener('change', (e) => selectClip(Number(e.target.value)));
    $('fps-select').addEventListener('change', () => { if (state.selectedClip) selectClip(Number($('clip-select').value)); });
    $('btn-export').addEventListener('click', exportBVH);
    $('btn-download').addEventListener('click', downloadBVH);
    $('btn-reset').addEventListener('click', resetAll);
    $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('show'));
    // --- batch ---
    $('btn-batch-add').addEventListener('click', () => $('batch-input').click());
    $('batch-input').addEventListener('change', (e) => {
      const files = [...(e.target.files || [])];
      let added = 0;
      for (const f of files) {
        if (!/\.fbx$/i.test(f.name)) { toast(`Bỏ qua ${f.name} — chỉ nhận file .fbx.`); continue; }
        if (f.size > FBX_TO_BVH_MAX_FILE_BYTES) { toast(`Bỏ qua ${f.name} — quá 100 MB.`); continue; }
        const [item] = batchAdd(batchQueue, [f]);
        if (item) { batchFiles.set(item.id, f); added++; }
      }
      if (added) log(`Đã thêm ${added} file vào hàng đợi batch (tổng ${batchQueue.items.length} file).`);
      e.target.value = '';
      renderBatch();
    });
    $('btn-batch-start').addEventListener('click', runBatch);
    $('btn-batch-cancel').addEventListener('click', () => {
      if (batchAbort) batchAbort.abort();
    });
    renderBatch();
    renderClips();
    renderMapping();
    log('FBX → BVH sẵn sàng. Nạp 1 file .fbx có clip animation để trích ra .bvh.');
  });
}
