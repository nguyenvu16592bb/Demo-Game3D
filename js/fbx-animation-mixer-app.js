// fbx-animation-mixer-app.js — FBX Animation Mixer (browser app).
// Trang độc lập CHỈ trộn clip CÓ SẴN TRONG FILE FBX — không trộn clip
// procedural, không rig lại, không sửa rig/mapping.
//
// KHÁC các trang trộn đã có (đọc trước khi làm trang này, 2026-11-30):
// - tools/meshy-pipeline.html §"Blend 2 preset": trộn 2 PRESET của thư
//   viện animation Meshy (không phải clip trong file FBX của user), không
//   xuất clip trộn thành clip mới đặt tên theo 2 clip gốc.
// - tools/advanced-animation.html §2.3 + js/advanim-inertial.js: trộn /
//   chuyển clip PROCEDURAL (pose vector 22 chiều, sampleProcClipAt) —
//   hàm trong advanim-inertial.js KHÔNG dùng được cho track FBX
//   (QuaternionKeyframeTrack / VectorKeyframeTrack của THREE), nên trang
//   này KHÔNG import nó; thuật toán trộn track được viết riêng ở dưới
//   (blendClipsPure) và test được bằng Node.
// - tools/basicrig.html: chỉ tạo clip procedural (locomotion) trên rig
//   mới, không trộn 2 clip FBX có sẵn.
//
// Ngữ nghĩa trộn (ghi rõ trên UI, không trộn lặng lẽ):
// - Tỉ lệ trộn w% A ↔ (100-w)% B là hằng số suốt clip trộn, NGOẠI TRỪ
//   T giây đầu: trọng số chạy dần từ 100% A về tỉ lệ đã chọn (thời gian
//   chuyển tiếp). T = 0 nghĩa là trộn đúng tỉ lệ ngay từ khung đầu.
// - Độ dài clip trộn = max(durA, durB); clip ngắn hơn giữ nguyên tư thế
//   khung cuối trong phần còn lại (clamp, không lặp lại).
// - Track quaternion trộn bằng SLERP, track vector/số trộn tuyến tính.
//   Xương chỉ có track ở 1 clip thì giữ nguyên chuyển động của clip đó
//   (ghi rõ trong bảng xương); xương chỉ có ở file B sẽ KHÔNG có trong
//   file GLB xuất (scene xuất là scene của file A — xem cảnh báo).
// - Trình duyệt KHÔNG xuất được FBX trực tiếp — chỉ xuất GLB (kèm clip
//   trộn mới). Muốn FBX thì mở GLB trong Blender rồi xuất FBX.
//
// Pure helpers ở đầu file được export và Node-safe (không import three,
// không chạm DOM) để test/test-fbx-animation-mixer.js kiểm được. Chỉ
// tái dùng scanFBXStacks + displayClipName từ js/fbx-animation-player-app.js
// (file đó cũng Node-safe, phần trình duyệt có guard typeof document).
// Phần trình duyệt chỉ chạy khi `document` tồn tại và nạp three /
// FBXLoader / OrbitControls / GLTFExporter bằng dynamic import (import map
// của trang, y hệt tools/gltf-viewer.html dòng 8-11).
import { scanFBXStacks, displayClipName } from './fbx-animation-player-app.js';

export { scanFBXStacks, displayClipName };

export const MIX_FPS = 30;
export const SPEEDS = [0.25, 0.5, 1, 2];
export const NO_FBX_EXPORT_NOTE =
  'Trình duyệt không xuất được FBX trực tiếp — file tải về là GLB kèm clip trộn mới. Muốn FBX thì mở file GLB này trong Blender rồi xuất FBX.';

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

// Tên xương từ tên track THREE: "Hips.quaternion" -> "Hips",
// "Armature|Hips.position" -> "Hips". Track không có '.' -> cả tên.
export function trackBoneName(trackName) {
  if (!trackName || typeof trackName !== 'string') return '—';
  const node = trackName.split('.')[0];
  return node.split('|').pop().trim() || '—';
}

// "Attack!" -> "Attack" (tên file an toàn). Giữ chữ/số/_/- , còn lại -> _.
export function sanitizeNamePart(name) {
  const s = String(name || 'Clip').replace(/[^\w\-]+/g, '_').replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s.slice(0, 40) || 'Clip';
}

// Tên clip trộn: Attack_50-Idle_50 (tỉ lệ A-B). weightAPct: 0..100.
export function blendName(nameA, nameB, weightAPct) {
  const wA = Math.round(Math.max(0, Math.min(100, weightAPct)));
  return `${sanitizeNamePart(displayClipName(nameA))}_${wA}-${sanitizeNamePart(displayClipName(nameB))}_${100 - wA}`;
}

// Độ dài clip trộn = clip dài hơn.
export function mixedDuration(durA, durB) {
  return Math.max(Math.max(0, durA || 0), Math.max(0, durB || 0));
}

// Trọng số của A tại thời điểm t (giây): T giây đầu chạy dần từ 1.0
// (100% A) về weightA; sau đó giữ nguyên weightA. T <= 0: hằng số.
export function weightAtTime(t, weightA, transitionSec) {
  const w = Math.max(0, Math.min(1, weightA));
  const T = Math.max(0, transitionSec || 0);
  if (T <= 0) return w; // không có chuyển tiếp: hằng số = w, kể cả t=0
  if (t <= 0) return 1;
  if (t >= T) return w;
  return 1 + (w - 1) * (t / T);
}

// Bảng xương: xương nào có track ở cả 2 clip / chỉ A / chỉ B.
// tracksA/tracksB: mảng tên track (string) hoặc object {name}.
export function boneTrackTable(tracksA, tracksB) {
  const setOf = (tracks) => {
    const s = new Set();
    for (const tr of tracks || []) {
      const name = typeof tr === 'string' ? tr : tr && tr.name;
      if (name) s.add(trackBoneName(name));
    }
    s.delete('—');
    return s;
  };
  const a = setOf(tracksA), b = setOf(tracksB);
  const both = [...a].filter((x) => b.has(x)).sort();
  const onlyA = [...a].filter((x) => !b.has(x)).sort();
  const onlyB = [...b].filter((x) => !a.has(x)).sort();
  return { both, onlyA, onlyB, countA: a.size, countB: b.size, commonCount: both.length };
}

// So sánh 2 skeleton (tập tên xương từ track của mỗi clip).
// same = true chỉ khi 2 tập xương giống hệt nhau.
export function compareSkeletons(bonesA, bonesB) {
  const a = new Set((bonesA || []).filter(Boolean));
  const b = new Set((bonesB || []).filter(Boolean));
  const missingInB = [...a].filter((x) => !b.has(x)).sort();
  const missingInA = [...b].filter((x) => !a.has(x)).sort();
  const common = [...a].filter((x) => b.has(x)).sort();
  const same = missingInA.length === 0 && missingInB.length === 0 && a.size > 0;
  const warning = same ? null
    : a.size === 0 || b.size === 0
      ? 'Một trong 2 clip không có track xương nào — không trộn được.'
      : `2 clip khác skeleton: ${missingInB.length} xương chỉ có ở clip A, ${missingInA.length} xương chỉ có ở clip B. Trộn có thể lệch: xương chỉ có ở 1 clip giữ nguyên chuyển động của clip đó, xương chỉ có ở clip B không có trong file GLB xuất (scene xuất là scene của file A).`;
  return { same, common, missingInB, missingInA, commonCount: common.length, countA: a.size, countB: b.size, warning };
}

// Kiểm đầu vào trước khi trộn; trả chuỗi lỗi (tiếng Việt) hoặc null.
export function validateMix({ clipA, clipB, weightAPct, transitionSec }) {
  if (!clipA || !clipB) return 'Chưa chọn đủ 2 clip — chọn clip A và clip B.';
  if (clipA === clipB) return 'Clip A và clip B là cùng 1 clip — chọn 2 clip khác nhau.';
  if (!(weightAPct >= 0 && weightAPct <= 100)) return 'Tỉ lệ trộn phải trong khoảng 0–100%.';
  if (!(transitionSec >= 0) || !isFinite(transitionSec)) return 'Thời gian chuyển tiếp phải là số giây >= 0.';
  const dur = mixedDuration(clipA.duration, clipB.duration);
  if (dur <= 0) return 'Cả 2 clip đều không có độ dài — không trộn được.';
  if (transitionSec > dur) return `Thời gian chuyển tiếp (${transitionSec}s) dài hơn cả clip trộn (${formatTime(dur)}) — giảm xuống <= ${dur.toFixed(2)}s.`;
  return null;
}

// ---------- toán trộn thuần (không cần THREE) ----------
// Clip mô tả thuần: { name, duration, tracks: [{ name, type, times, values }] }
// type: 'quaternion' (4 số/key) | 'vector3' (3) | 'number' (1).
// times tăng dần (giây), values phẳng theo thứ tự key.

export function trackItemSize(type) {
  if (type === 'quaternion') return 4;
  if (type === 'vector3') return 3;
  return 1;
}

function quatNormalize(q) {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

// SLERP thuần giữa 2 quaternion (mảng 4 số). t=0 -> qa, t=1 -> qb.
export function slerpQuat(qa, qb, t) {
  let [x1, y1, z1, w1] = qa;
  let [x2, y2, z2, w2] = qb;
  let dot = x1 * x2 + y1 * y2 + z1 * z2 + w1 * w2;
  if (dot < 0) { x2 = -x2; y2 = -y2; z2 = -z2; w2 = -w2; dot = -dot; }
  if (dot > 0.9995) {
    // Gần nhau: nội suy tuyến tính + chuẩn hóa (tránh chia cho sin ~ 0).
    return quatNormalize([
      x1 + (x2 - x1) * t, y1 + (y2 - y1) * t,
      z1 + (z2 - z1) * t, w1 + (w2 - w1) * t,
    ]);
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sin = Math.sin(theta);
  const a = Math.sin((1 - t) * theta) / sin;
  const b = Math.sin(t * theta) / sin;
  return quatNormalize([
    x1 * a + x2 * b, y1 * a + y2 * b, z1 * a + z2 * b, w1 * a + w2 * b,
  ]);
}

export function lerpArray(a, b, t) {
  const out = new Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

// Lấy mẫu 1 track tại thời điểm t (giây): nội suy tuyến tính giữa 2 key
// gần nhất; ngoài khoảng thì clamp về key đầu/cuối (giữ tư thế cuối).
export function sampleTrackValues(track, t) {
  const { times, values } = track;
  const n = trackItemSize(track.type);
  const count = times.length;
  if (count === 0) return new Array(n).fill(0);
  const at = (i) => Array.from(values.slice(i * n, i * n + n));
  if (t <= times[0]) return at(0);
  if (t >= times[count - 1]) return at(count - 1);
  let lo = 0, hi = count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  const u = (t - times[lo]) / (times[hi] - times[lo] || 1);
  const a = at(lo), b = at(hi);
  if (track.type === 'quaternion') return slerpQuat(a, b, u);
  return lerpArray(a, b, u);
}

// Lấy mẫu khung thời gian đều 0..duration cho clip trộn.
function mixedTimes(duration, fps) {
  const frames = Math.max(1, Math.round(duration * fps));
  const times = [];
  for (let i = 0; i <= frames; i++) times.push((i / frames) * duration);
  return { times, frames };
}

// Trộn 1 track theo tên: lấy mẫu cả 2 clip tại từng thời điểm rồi trộn.
// kind: 'both' (trộn SLERP/lerp) | 'onlyA' | 'onlyB' (giữ nguyên).
function mixedTrackValues(name, ta, tb, times, weightA, transitionSec) {
  const type = (ta || tb).type;
  const n = trackItemSize(type);
  const values = new Float32Array(times.length * n);
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    let v;
    if (ta && tb) {
      const va = sampleTrackValues(ta, t);
      const vb = sampleTrackValues(tb, t);
      const w = weightAtTime(t, weightA, transitionSec);
      // w = trọng số A: slerp/lerp từ B (t=0 -> B) sang A (t=1 -> A)
      // nên gọi với t' = 1 - w theo hướng (qa=vb, qb=va).
      v = type === 'quaternion' ? slerpQuat(vb, va, w) : lerpArray(vb, va, w);
    } else if (ta) {
      v = sampleTrackValues(ta, t);
    } else {
      v = sampleTrackValues(tb, t);
    }
    for (let k = 0; k < n; k++) values[i * n + k] = v[k];
  }
  return { name, type, times: times.slice(), values, kind: ta && tb ? 'both' : ta ? 'onlyA' : 'onlyB' };
}

function blendSetup(clipA, clipB, weightAPct, fps) {
  const weightA = Math.max(0, Math.min(100, weightAPct)) / 100;
  const duration = mixedDuration(clipA.duration, clipB.duration);
  const { times, frames } = mixedTimes(duration, fps);
  const byName = (clip) => {
    const m = new Map();
    for (const tr of clip.tracks || []) if (!m.has(tr.name)) m.set(tr.name, tr);
    return m;
  };
  const mapA = byName(clipA), mapB = byName(clipB);
  const names = [...new Set([...mapA.keys(), ...mapB.keys()])].sort();
  return { weightA, duration, times, frames, mapA, mapB, names };
}

function blendResult(clipA, clipB, weightAPct, transitionSec, fps, duration, frames, tracks, meta) {
  return {
    name: blendName(clipA.name, clipB.name, weightAPct),
    duration,
    tracks: tracks.map(({ name, type, times, values }) => ({ name, type, times, values })),
    meta: { weightAPct: Math.round(weightAPct), transitionSec, fps, frameCount: frames + 1, ...meta },
  };
}

// Trộn 2 clip mô tả thuần thành clip mới, lấy mẫu tại fps khung/giây.
// Trả { name, duration, tracks, meta } — tracks có times đều 0..duration.
export function blendClipsPure(clipA, clipB, { weightAPct = 50, transitionSec = 0, fps = MIX_FPS } = {}) {
  const { weightA, duration, times, frames, mapA, mapB, names } = blendSetup(clipA, clipB, weightAPct, fps);
  const tracks = [];
  let bothCount = 0, onlyACount = 0, onlyBCount = 0;
  for (const name of names) {
    const tr = mixedTrackValues(name, mapA.get(name), mapB.get(name), times, weightA, transitionSec);
    if (tr.kind === 'both') bothCount++;
    else if (tr.kind === 'onlyA') onlyACount++;
    else onlyBCount++;
    tracks.push(tr);
  }
  return blendResult(clipA, clipB, weightAPct, transitionSec, fps, duration, frames, tracks,
    { bothTracks: bothCount, onlyATracks: onlyACount, onlyBTracks: onlyBCount });
}

// Bản async của blendClipsPure: trộn từng đợt track, yield giữa các đợt để
// thanh % chạy THẬT theo track đã trộn xong và nút Hủy có tác dụng giữa
// lúc trộn (bản đồng bộ trộn 1 lần xong mới báo % là % giả).
// hooks: { onProgress(done, total), shouldCancel() -> boolean,
//          yieldFn() -> Promise (mặc định setTimeout 0) }.
// Hủy -> throw Error('Đã hủy.'). Kết quả trộn giống hệt blendClipsPure.
export async function blendClipsPureChunked(clipA, clipB, { weightAPct = 50, transitionSec = 0, fps = MIX_FPS } = {}, hooks = {}) {
  const { onProgress = null, shouldCancel = null, yieldFn = null } = hooks;
  const yieldStep = yieldFn || (() => new Promise((r) => setTimeout(r, 0)));
  const { weightA, duration, times, frames, mapA, mapB, names } = blendSetup(clipA, clipB, weightAPct, fps);
  const tracks = [];
  let bothCount = 0, onlyACount = 0, onlyBCount = 0;
  for (let i = 0; i < names.length; i++) {
    if (shouldCancel && shouldCancel()) throw new Error('Đã hủy.');
    const tr = mixedTrackValues(names[i], mapA.get(names[i]), mapB.get(names[i]), times, weightA, transitionSec);
    if (tr.kind === 'both') bothCount++;
    else if (tr.kind === 'onlyA') onlyACount++;
    else onlyBCount++;
    tracks.push(tr);
    if (onProgress) onProgress(i + 1, names.length);
    if ((i + 1) % 12 === 0 || i + 1 === names.length) await yieldStep();
  }
  return blendResult(clipA, clipB, weightAPct, transitionSec, fps, duration, frames, tracks,
    { bothTracks: bothCount, onlyATracks: onlyACount, onlyBTracks: onlyBCount });
}

// ---------- phần trình duyệt ----------
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const ELS = {
    btnWhat: 'btn-what', whatBox: 'what-box', charStatus: 'char-status',
    btnImport1: 'btn-import', btnImportSide1: 'btn-import-side1',
    btnImportEmpty: 'btn-import-empty', fileInput1: 'file-input',
    btnImport2: 'btn-import2', fileInput2: 'file-input2',
    fileList1: 'file-list-1', fileList2: 'file-list-2',
    clipA: 'clip-a', clipB: 'clip-b', weight: 'mix-weight',
    weightVal: 'mix-weight-val', transition: 'mix-transition',
    transitionVal: 'mix-transition-val', ackBox: 'ack-box', ackMix: 'ack-mix',
    skeletonWarn: 'skeleton-warn', boneTable: 'bone-rows', boneSummary: 'bone-summary',
    btnMix: 'btn-mix', btnPlay: 'btn-play', btnStop: 'btn-stop',
    seek: 'seek', timeLabel: 'time-label', frameLabel: 'frame-label',
    btnExport: 'btn-export', btnFit: 'btn-fit', btnResetView: 'btn-reset-view',
    btnWire: 'btn-wire2', btnSkeleton: 'btn-skeleton2',
    viewport: 'viewport', emptyState: 'empty-state',
    progressBox: 'progress-box', progressStep: 'progress-step',
    progressBar: 'progress-bar', progressPct: 'progress-pct', progressCancel: 'progress-cancel',
    optLoop: 'opt-loop', optGrid: 'opt-grid', optWire: 'opt-wire',
    results: 'results', mixResult: 'mix-result', nextLabel: 'next-label',
    toast: 'toast',
  };
  const els = {};
  for (const [key, id] of Object.entries(ELS)) els[key] = $(id);

  let THREE = null, OrbitControls = null, FBXLoader = null, GLTFExporter = null;
  let renderer = null, scene = null, camera = null, controls = null;
  let gridHelper = null, skeletonHelper = null, clock = null;
  let mixer = null, activeAction = null, blendedClip = null;
  let charRoot = null;          // scene của file A (nhân vật đang hiện)
  let restPose = null;          // snapshot tư thế nghỉ lúc nạp file A
  let files = [];               // [{slot:1|2, name, size, group, clips, bones}]
  let selA = null, selB = null; // {file, clip}
  let cancelRequested = false, busy = false, currentReader = null;
  let wireMode = false, skeletonMode = false;
  let playing = false, seekDragging = false;

  function toast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => els.toast.classList.remove('show'), 4000);
  }
  function setStatus(text, ok) {
    if (!els.charStatus) return;
    els.charStatus.textContent = text;
    els.charStatus.classList.toggle('ok', !!ok);
    els.charStatus.classList.toggle('bad', !ok);
  }
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));
  function showProgress(step, pct, canCancel = true) {
    if (!els.progressBox) return;
    els.progressBox.hidden = false;
    if (els.progressStep) els.progressStep.textContent = step;
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    if (els.progressBar) els.progressBar.style.width = `${p}%`;
    if (els.progressPct) els.progressPct.textContent = `${p}%`;
    if (els.progressCancel) els.progressCancel.hidden = !canCancel;
  }
  function hideProgress() { if (els.progressBox) els.progressBox.hidden = true; }
  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
  }
  function refreshButtons() {
    const hasA = !!selA, hasB = !!selB;
    const mismatch = selA && selB && !compareSkeletons(
      selA.clip.tracks.map((t) => trackBoneName(t.name)),
      selB.clip.tracks.map((t) => trackBoneName(t.name))).same;
    const acked = !mismatch || (els.ackMix && els.ackMix.checked);
    if (els.btnMix) els.btnMix.disabled = busy || !hasA || !hasB || !acked;
    if (els.btnPlay) els.btnPlay.disabled = busy || !blendedClip;
    if (els.btnStop) els.btnStop.disabled = busy || !blendedClip;
    if (els.seek) els.seek.disabled = !blendedClip;
    if (els.btnExport) els.btnExport.disabled = busy || !blendedClip || !acked;
    if (els.ackBox) els.ackBox.hidden = !mismatch;
  }

  async function initThree() {
    THREE = await import('three');
    ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
    ({ FBXLoader } = await import('three/addons/loaders/FBXLoader.js'));
    ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    els.viewport.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x101218);
    camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10000);
    camera.position.set(3, 2, 4);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.2));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(4, 6, 3);
    scene.add(dir);
    gridHelper = new THREE.GridHelper(10, 20, 0x4f8cff, 0x333845);
    scene.add(gridHelper);
    mixer = new THREE.AnimationMixer(scene);
    clock = new THREE.Clock();
    const resize = () => {
      const w = els.viewport.clientWidth, h = els.viewport.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(els.viewport);
    window.addEventListener('resize', resize);
    resize();
    renderer.setAnimationLoop(() => {
      const dt = clock.getDelta();
      if (mixer && playing) {
        mixer.update(dt * parseFloat($('speed-select')?.value || '1'));
        updateSeekUI();
      }
      controls.update();
      renderer.render(scene, camera);
    });
  }

  function snapshotRestPose(root) {
    restPose = [];
    root.traverse((o) => {
      if (o.isBone || o.isObject3D) {
        restPose.push({ obj: o, pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone() });
      }
    });
  }
  // Chống dồn tư thế (lỗi đã biết trên animation.html): về tư thế nghỉ
  // THẬT trước khi phát clip mới — không snapshot tư thế clip cũ.
  function resetPose() {
    if (!restPose) return;
    for (const s of restPose) {
      s.obj.position.copy(s.pos);
      s.obj.quaternion.copy(s.quat);
      s.obj.scale.copy(s.scale);
    }
  }
  function fitModel() {
    if (!charRoot) return;
    const box = new THREE.Box3().setFromObject(charRoot);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const dist = Math.max(size.x, size.y, size.z) * 1.9 + 0.5;
    camera.position.set(center.x + dist * 0.7, center.y + dist * 0.45, center.z + dist * 0.7);
    controls.target.copy(center);
    controls.update();
  }
  function setWire(on) {
    wireMode = on;
    if (!charRoot) return;
    charRoot.traverse((o) => { if (o.isMesh) o.material.wireframe = on; });
  }
  function setSkeleton(on) {
    skeletonMode = on;
    if (skeletonHelper) { skeletonHelper.visible = on; return; }
    if (!charRoot || !on) return;
    skeletonHelper = new THREE.SkeletonHelper(charRoot);
    skeletonHelper.visible = true;
    scene.add(skeletonHelper);
  }

  function fileClips(group) {
    return (group.animations || []).map((clip) => ({
      clip,
      display: displayClipName(clip.name),
      bones: [...new Set(clip.tracks.map((t) => trackBoneName(t.name)))].sort(),
    }));
  }

  async function loadFBXFile(file, slot) {
    if (busy) return;
    if (!file || !/\.fbx$/i.test(file.name)) { toast('Chỉ nhận file .fbx.'); return; }
    busy = true; cancelRequested = false;
    refreshButtons();
    setStatus(`Đang nạp file ${slot}: ${file.name}…`, false);
    showProgress(`Đang đọc file ${slot}: ${file.name}`, 10);
    try {
      const buffer = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        currentReader = reader;
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Không đọc được file.'));
        reader.onabort = () => reject(new Error('Đã hủy nạp file.'));
        reader.readAsArrayBuffer(file);
      });
      if (cancelRequested) throw new Error('Đã hủy nạp file.');
      showProgress(`Đang giải mã FBX (file ${slot})…`, 45);
      await yieldUI();
      const group = new FBXLoader().parse(buffer, '');
      const clips = fileClips(group);
      if (clips.length === 0) {
        throw new Error(`File ${file.name} không có clip hoạt ảnh nào — trộn cần file có >= 1 clip (file này cần >= 2 clip, hoặc nạp thêm file thứ 2 có 1 clip).`);
      }
      showProgress(`Đang gắn nhân vật (file ${slot})…`, 75);
      await yieldUI();
      files = files.filter((f) => f.slot !== slot);
      files.push({ slot, name: file.name, size: file.size, group, clips });
      // Nạp lại 1 slot thì bỏ chọn clip cũ của slot đó: clip cũ thuộc
      // group đã bị gỡ khỏi scene — giữ lại sẽ trộn nhầm clip không còn
      // trong file (select hiển thị trống nhưng biến chọn vẫn còn).
      if (selA && selA.file.slot === slot) selA = null;
      if (selB && selB.file.slot === slot) selB = null;
      if (slot === 1) {
        // Nhân vật hiển thị + scene xuất luôn là file A (file 1).
        if (charRoot) scene.remove(charRoot);
        if (skeletonHelper) { scene.remove(skeletonHelper); skeletonHelper = null; }
        charRoot = group;
        scene.add(charRoot);
        snapshotRestPose(charRoot);
        stopBlend();
        blendedClip = null;
        if (els.optWire) setWire(els.optWire.checked);
        fitModel();
      }
      renderFileLists();
      renderClipSelects();
      updateBoneTable();
      showProgress('Xong.', 100, false);
      setStatus(`File ${slot}: ${file.name} — ${clips.length} clip`, true);
      setStep(1);
      if (els.nextLabel) els.nextLabel.textContent = files.length >= 1 && clips.length >= 2
        ? 'Tiếp theo: chọn clip A + clip B (có thể cùng 1 file) rồi bấm “Trộn thử”.'
        : 'Tiếp theo: nạp thêm file FBX thứ 2 (mỗi file 1 clip) để có đủ 2 clip.';
    } catch (e) {
      if (e.message !== 'Đã hủy nạp file.') toast(`Lỗi nạp file ${slot}: ${e.message}`);
      setStatus(`Lỗi nạp file ${slot}`, false);
    } finally {
      busy = false; currentReader = null;
      hideProgress();
      refreshButtons();
    }
  }

  function renderFileLists() {
    for (const slot of [1, 2]) {
      const ul = slot === 1 ? els.fileList1 : els.fileList2;
      if (!ul) continue;
      const f = files.find((x) => x.slot === slot);
      ul.innerHTML = f
        ? `<li><b>${escapeHtml(f.name)}</b> — ${formatBytes(f.size)} · ${f.clips.length} clip: ${f.clips.map((c) => escapeHtml(c.display)).join(', ')}</li>`
        : '<li>Chưa chọn file nào.</li>';
    }
    const f1 = files.find((x) => x.slot === 1);
    if (els.results && f1) {
      let tris = 0, verts = 0, meshes = 0;
      f1.group.traverse((o) => {
        if (o.isMesh && o.geometry) {
          meshes++;
          const pos = o.geometry.attributes.position;
          if (pos) verts += pos.count;
          if (o.geometry.index) tris += o.geometry.index.count / 3;
          else if (pos) tris += pos.count / 3;
        }
      });
      els.results.innerHTML = `<p><b>${escapeHtml(f1.name)}</b></p>`
        + `<p class="muted">${Math.round(tris).toLocaleString('vi-VN')} tam giác · ${verts.toLocaleString('vi-VN')} đỉnh · ${meshes} mesh · ${f1.clips.length} clip</p>`
        + `<p class="muted">Nhân vật hiển thị + file GLB xuất lấy từ file 1 (file của clip A). File 2 chỉ cho mượn chuyển động.</p>`;
    }
  }

  function renderClipSelects() {
    const all = [];
    for (const f of files) for (const c of f.clips) all.push({ file: f, ...c });
    const fill = (sel, current) => {
      if (!sel) return;
      sel.innerHTML = '<option value="">— Chọn clip —</option>' + all.map((c, i) =>
        `<option value="${i}">File ${c.file.slot} · ${escapeHtml(c.display)} (${formatTime(c.clip.duration)})</option>`).join('');
      if (current) {
        const idx = all.findIndex((c) => c.file === current.file && c.clip === current.clip);
        if (idx >= 0) sel.value = String(idx);
      }
    };
    fill(els.clipA, selA); fill(els.clipB, selB);
    const pick = (sel) => {
      if (!sel || sel.value === '') return null;
      return all[Number(sel.value)] || null;
    };
    els.clipA.onchange = () => { selA = pick(els.clipA); updateBoneTable(); refreshButtons(); };
    els.clipB.onchange = () => { selB = pick(els.clipB); updateBoneTable(); refreshButtons(); };
  }

  function updateBoneTable() {
    const body = els.boneTable;
    if (!body) return;
    if (!selA || !selB) {
      body.innerHTML = '<tr><td colspan="2" class="muted">Chọn đủ clip A và clip B để xem bảng xương.</td></tr>';
      if (els.boneSummary) els.boneSummary.textContent = 'Chưa chọn đủ 2 clip.';
      if (els.skeletonWarn) els.skeletonWarn.hidden = true;
      return;
    }
    const table = boneTrackTable(selA.clip.tracks, selB.clip.tracks);
    const cmp = compareSkeletons(table.both.concat(table.onlyA), table.both.concat(table.onlyB));
    if (els.boneSummary) {
      els.boneSummary.textContent = `Clip A: ${table.countA} xương · Clip B: ${table.countB} xương · Chung: ${table.commonCount} · Chỉ A: ${table.onlyA.length} · Chỉ B: ${table.onlyB.length}`;
    }
    if (els.skeletonWarn) {
      els.skeletonWarn.hidden = cmp.same;
      if (!cmp.same) els.skeletonWarn.innerHTML = `<b>⚠️ ${escapeHtml(cmp.warning)}</b>`;
    }
    const row = (bone, where) => `<tr><td>${escapeHtml(bone)}</td><td>${where}</td></tr>`;
    body.innerHTML =
      table.both.map((b) => row(b, 'Cả 2 clip — trộn SLERP/lerp theo tỉ lệ')).join('')
      + table.onlyA.map((b) => row(b, 'Chỉ clip A — giữ nguyên chuyển động của A')).join('')
      + table.onlyB.map((b) => row(b, 'Chỉ clip B — giữ nguyên chuyển động của B khi phát thử; KHÔNG có trong GLB xuất')).join('')
      || '<tr><td colspan="2" class="muted">2 clip không có track xương nào.</td></tr>';
    refreshButtons();
  }

  function stopBlend() {
    playing = false;
    if (activeAction) { activeAction.stop(); activeAction = null; }
    if (mixer) mixer.stopAllAction();
    resetPose();
    if (els.btnPlay) els.btnPlay.textContent = 'Phát';
    updateSeekUI();
  }

  function updateSeekUI() {
    if (!blendedClip || !els.seek) return;
    const t = activeAction ? activeAction.time : 0;
    if (!seekDragging) els.seek.value = String(Math.round((t / blendedClip.duration) * 100));
    if (els.timeLabel) els.timeLabel.textContent = `${formatTime(t)} / ${formatTime(blendedClip.duration)}`;
    if (els.frameLabel) els.frameLabel.textContent = `Khung ${Math.round(t * MIX_FPS)} / ${Math.round(blendedClip.duration * MIX_FPS)}`;
  }

  // Chuyển THREE.AnimationClip -> mô tả thuần (times/values dạng mảng).
  function clipToPlain(clip) {
    return {
      name: clip.name,
      duration: clip.duration,
      tracks: clip.tracks.map((tr) => ({
        name: tr.name,
        type: tr instanceof THREE.QuaternionKeyframeTrack ? 'quaternion'
          : tr instanceof THREE.VectorKeyframeTrack ? 'vector3' : 'number',
        times: Array.from(tr.times),
        values: Array.from(tr.values),
      })),
    };
  }
  // Mô tả thuần -> THREE.AnimationClip (để phát thử + xuất GLB).
  function plainToClip(plain) {
    const tracks = plain.tracks.map((tr) => {
      if (tr.type === 'quaternion') return new THREE.QuaternionKeyframeTrack(tr.name, tr.times, tr.values);
      if (tr.type === 'vector3') return new THREE.VectorKeyframeTrack(tr.name, tr.times, tr.values);
      return new THREE.NumberKeyframeTrack(tr.name, tr.times, tr.values);
    });
    const clip = new THREE.AnimationClip(plain.name, plain.duration, tracks);
    return clip;
  }

  async function mixPreview() {
    const err = validateMix({
      clipA: selA ? selA.clip : null, clipB: selB ? selB.clip : null,
      weightAPct: Number(els.weight.value), transitionSec: Number(els.transition.value),
    });
    if (err) { toast(err); return; }
    if (busy) return;
    busy = true; cancelRequested = false;
    refreshButtons();
    setStep(2);
    try {
      const wPct = Number(els.weight.value);
      const T = Number(els.transition.value);
      showProgress('Đang lấy mẫu clip A…', 15);
      await yieldUI();
      if (cancelRequested) throw new Error('Đã hủy.');
      const plainA = clipToPlain(selA.clip);
      showProgress('Đang lấy mẫu clip B…', 30);
      await yieldUI();
      if (cancelRequested) throw new Error('Đã hủy.');
      const plainB = clipToPlain(selB.clip);
      // Trộn theo từng đợt track: % chạy thật theo track đã trộn xong,
      // nút Hủy có tác dụng giữa lúc trộn (kiểm tra sau mỗi track).
      showProgress('Đang trộn track (SLERP quaternion)…', 55);
      await yieldUI();
      if (cancelRequested) throw new Error('Đã hủy.');
      const mixed = await blendClipsPureChunked(plainA, plainB,
        { weightAPct: wPct, transitionSec: T, fps: MIX_FPS },
        {
          shouldCancel: () => cancelRequested,
          onProgress: (done, total) => showProgress(
            `Đang trộn track… ${done}/${total} track`, 55 + (35 * done) / total),
        });
      blendedClip = plainToClip(mixed);
      blended.name = mixed.name;
      // Phát thử: reset về tư thế nghỉ thật rồi mới phát clip trộn.
      stopBlend();
      activeAction = mixer.clipAction(blendedClip, charRoot);
      activeAction.setLoop(els.optLoop && els.optLoop.checked ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      activeAction.clampWhenFinished = true;
      activeAction.play();
      playing = true;
      if (els.btnPlay) els.btnPlay.textContent = 'Tạm dừng';
      showProgress('Xong.', 100, false);
      const m = mixed.meta;
      if (els.mixResult) {
        els.mixResult.innerHTML = `<p><b>Clip trộn: ${escapeHtml(mixed.name)}</b> — ${formatTime(mixed.duration)} · ${m.frameCount} khung @${MIX_FPS}fps</p>`
          + `<p class="muted">Tỉ lệ: ${m.weightAPct}% ${escapeHtml(selA.display)} / ${100 - m.weightAPct}% ${escapeHtml(selB.display)} · Chuyển tiếp: ${T}s (T giây đầu chạy dần từ 100% A về tỉ lệ đã chọn) · Track trộn cả 2 clip: ${m.bothTracks} · Chỉ A: ${m.onlyATracks} · Chỉ B: ${m.onlyBTracks} (chỉ B không có trong GLB xuất).</p>`;
      }
      setStatus(`Đang phát thử: ${mixed.name}`, true);
      setStep(3);
      if (els.nextLabel) els.nextLabel.textContent = 'Tiếp theo: xem trước bằng timeline, rồi bấm “Xuất clip trộn (GLB)” nếu ưng.';
      toast(`Đã trộn xong: ${mixed.name}.`);
    } catch (e) {
      if (e.message === 'Đã hủy.') { toast('Đã hủy trộn.'); setStatus('Đã hủy trộn.', false); }
      else { toast(`Lỗi trộn: ${e.message}`); setStatus('Lỗi trộn.', false); }
    } finally {
      busy = false;
      hideProgress();
      refreshButtons();
    }
  }

  async function exportGLB() {
    if (!blendedClip || !charRoot) { toast('Chưa có clip trộn — bấm “Trộn thử” trước.'); return; }
    if (busy) return;
    busy = true;
    refreshButtons();
    setStep(3);
    try {
      // GLTFExporter.parse không hủy giữa chừng được: bước này hiện %
      // nhưng nút Hủy ẩn (ghi rõ), chỉ hủy được ở bước nạp/trộn.
      showProgress('Đang xuất GLB (kèm clip trộn)…', 40, false);
      await yieldUI();
      const exporter = new GLTFExporter();
      const result = await new Promise((resolve, reject) => {
        exporter.parse(charRoot, resolve, reject, {
          binary: true,
          animations: [blendedClip],
          includeCustomExtensions: false,
        });
      });
      showProgress('Đang tạo file tải về…', 85, false);
      await yieldUI();
      const blob = result instanceof ArrayBuffer
        ? new Blob([result], { type: 'model/gltf-binary' })
        : new Blob([result], { type: 'model/gltf+json' });
      const fileName = `${sanitizeNamePart(blendedClip.name)}.glb`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      if (els.mixResult) {
        els.mixResult.innerHTML += `<p><b>Đã xuất ${escapeHtml(fileName)}</b> — ${formatBytes(blob.size)} (GLB, kèm clip “${escapeHtml(blendedClip.name)}”). ${escapeHtml(NO_FBX_EXPORT_NOTE)}</p>`;
      }
      setStatus(`Đã xuất ${fileName}`, true);
      toast(`Đã tải về ${fileName}.`);
    } catch (e) {
      toast(`Lỗi xuất GLB: ${e.message}`);
    } finally {
      busy = false;
      hideProgress();
      refreshButtons();
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function bindUI() {
    if (els.btnWhat) els.btnWhat.addEventListener('click', () => els.whatBox.classList.toggle('open'));
    if (els.btnImport1) els.btnImport1.addEventListener('click', () => els.fileInput1.click());
    if (els.btnImportSide1) els.btnImportSide1.addEventListener('click', () => els.fileInput1.click());
    if (els.btnImportEmpty) els.btnImportEmpty.addEventListener('click', () => els.fileInput1.click());
    if (els.btnImport2) els.btnImport2.addEventListener('click', () => els.fileInput2.click());
    if (els.fileInput1) els.fileInput1.addEventListener('change', (e) => { const f = e.target.files[0]; if (f) loadFBXFile(f, 1); e.target.value = ''; });
    if (els.fileInput2) els.fileInput2.addEventListener('change', (e) => { const f = e.target.files[0]; if (f) loadFBXFile(f, 2); e.target.value = ''; });
    if (els.weight) els.weight.addEventListener('input', () => {
      if (els.weightVal) els.weightVal.textContent = `${els.weight.value}% A / ${100 - Number(els.weight.value)}% B`;
    });
    if (els.transition) els.transition.addEventListener('input', () => {
      if (els.transitionVal) els.transitionVal.textContent = `${Number(els.transition.value).toFixed(1)} giây`;
    });
    if (els.ackMix) els.ackMix.addEventListener('change', refreshButtons);
    if (els.btnMix) els.btnMix.addEventListener('click', mixPreview);
    if (els.btnPlay) els.btnPlay.addEventListener('click', () => {
      if (!blendedClip) return;
      if (playing) {
        playing = false;
        if (activeAction) activeAction.paused = true;
        els.btnPlay.textContent = 'Phát';
      } else {
        if (!activeAction) { mixPreview(); return; }
        activeAction.paused = false;
        playing = true;
        els.btnPlay.textContent = 'Tạm dừng';
      }
    });
    if (els.btnStop) els.btnStop.addEventListener('click', () => { stopBlend(); setStatus('Đã dừng clip trộn.', true); });
    if (els.seek) {
      els.seek.addEventListener('input', () => {
        if (!blendedClip || !activeAction) return;
        seekDragging = true;
        const t = (Number(els.seek.value) / 100) * blendedClip.duration;
        activeAction.time = t;
        mixer.update(0);
        updateSeekUI();
      });
      els.seek.addEventListener('change', () => { seekDragging = false; });
    }
    if (els.btnExport) els.btnExport.addEventListener('click', exportGLB);
    if (els.btnFit) els.btnFit.addEventListener('click', fitModel);
    if (els.btnResetView) els.btnResetView.addEventListener('click', () => { fitModel(); });
    if (els.btnWire) els.btnWire.addEventListener('click', () => setWire(!wireMode));
    if (els.btnSkeleton) els.btnSkeleton.addEventListener('click', () => setSkeleton(!skeletonMode));
    if (els.optGrid) els.optGrid.addEventListener('change', (e) => { if (gridHelper) gridHelper.visible = e.target.checked; });
    if (els.optWire) els.optWire.addEventListener('change', (e) => setWire(e.target.checked));
    if (els.progressCancel) els.progressCancel.addEventListener('click', () => {
      cancelRequested = true;
      if (currentReader) { try { currentReader.abort(); } catch { /* đã xong */ } }
      toast('Đang hủy…');
    });
    // Kéo-thả file .fbx vào khung xem: file đầu -> slot 1, file sau -> slot 2.
    if (els.viewport) {
      els.viewport.addEventListener('dragover', (e) => { e.preventDefault(); els.viewport.classList.add('drop'); });
      els.viewport.addEventListener('dragleave', () => els.viewport.classList.remove('drop'));
      els.viewport.addEventListener('drop', (e) => {
        e.preventDefault();
        els.viewport.classList.remove('drop');
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) loadFBXFile(f, files.some((x) => x.slot === 1) ? 2 : 1);
      });
    }
    refreshButtons();
  }

  initThree().then(bindUI).catch((e) => {
    setStatus('Không tải được three.js (cần mạng để tải CDN).', false);
    toast(`Lỗi tải three.js: ${e.message}`);
  });
}
