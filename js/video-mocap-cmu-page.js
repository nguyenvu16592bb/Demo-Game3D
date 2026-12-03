// video-mocap-cmu-page.js — browser glue for tools/video-mocap-cmu.html.
// One job: video -> BVH chuẩn CMU (31 khớp, kênh ZYX) + BVH/FBX Mixamo-65.
// Reuses (import — never re-implements):
//   js/mediapipe-capture.js — extractFromVideoFile (skipStatic:false,
//     AbortSignal cancel, % + ETA).
//   js/videomocap-utils.js — computeRealPersonStats / assessRealPerson
//     (realPersonGate, thresholds untouched), classifyVideoError.
//   js/video-to-bvh-solve.js — solveClip (31-joint CMU solve),
//     exportSolvedGLB, drawPoseSkeleton.
//   js/video-to-bvh-core.js — validateVideoFile, summarizeSolved.
//   js/mediapipe-map.js + js/videomocap-studio.js — landmarksToClip,
//     buildCMU31Joints, sevenKeyClipToBVHFrames (7-key FALLBACK only,
//     when solveClip cannot run; UI says so).
//   js/bvh-export.js — buildBVH (Mixamo BVH, ZXY — the real Mixamo order).
//   js/video-mocap-cmu.js — everything CMU/Mixamo-specific (ZYX emitter,
//     map, resample, smooth, spikes, trim, FK audit, foot slide, travel,
//     round-trip, manifest).
//   js/autogen-progress.js — wireAutoGenBar / runSteps (real % + ETA + Hủy).
// FBX Mixamo: NO in-browser FBX writer exists — the page runs the real
// Python writer (Demo-Game3D/py/fbx_writer.py, vendored from
// ~/workspace/monster-mocap/fbx_writer.py) through Pyodide (CDN v0.26.4,
// same pattern as Blender/RigPython.html). If Pyodide cannot run, the
// button says so clearly and offers the .py script for offline use —
// it never pretends the FBX is ready when it is not.
// Retarget preview on a character rig is LOCKED (decision 5): the current
// retarget overwrites bone.quaternion without adding the rest quat, so
// the character folds into a ball (ALLPAGES §4b). BVH downloads are NOT
// affected — the bug is only in three.js playback.

import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { extractFromVideoFile } from './mediapipe-capture.js';
import {
  classifyVideoError, computeRealPersonStats, assessRealPerson,
} from './videomocap-utils.js';
import { wireAutoGenBar, runSteps } from './autogen-progress.js';
import {
  solveClip, exportSolvedGLB, drawPoseSkeleton, JOINT_ORDER,
} from './video-to-bvh-solve.js';
import { validateVideoFile, summarizeSolved, videoFileNames } from './video-to-bvh-core.js';
import { landmarksToClip } from './mediapipe-map.js';
import { buildCMU31Joints, sevenKeyClipToBVHFrames } from './videomocap-studio.js';
import { auditFlagRows } from './live-camera-mocap-core.js';
import { buildBVH } from './bvh-export.js';
import {
  CMU_TO_MIXAMO65, MIXAMO65_REST_JOINTS, MIXAMO_PREFIX,
  buildMixamo65Joints, solvedToMixamo65Frames, solvedToBVHCMU,
  resampleSolved, smoothSolvedQuats, fixIsolatedSpikes, trimSolved,
  fkJointPositions, auditFromFK, meanAbsAngularStep, measureFootSlide,
  measureLimbTravel, roundTripCheck, cmuFileNames, buildManifest,
  cmuToMixamoMapRows,
  // Lỗi 3 (Fix2): OFFSET template + root motion XZ từ landmark ảnh.
  fixTemplateRestOffsets, applyImageRootMotion,
  // Lỗi 5 (Fix2): khóa chân IK + gỡ xuyên tay/thân ở tầng nguồn.
  lockFeetIK, fixHandBodyPenetration,
  // Lỗi 4 (Fix2): retarget v4 lên đích Tripo/Mixamo (rest-aware v2 +
  // căn trục hinge + dịch twist cổ tay + khóa chân/gỡ xuyên ở đích).
  targetRestFromGLBNodes, retargetRestAware, alignHingeAxes,
  centerWristTwist, lockFeetTargetIK,
  measureHandBodyPenetrationTarget, fixHandBodyPenetrationTarget,
  UNIRIG34_JOINT_ORDER, solvedToBVHUnirig34, solvedToUnirig34Frames,
  cmuToUnirig34MapRows,
} from './video-mocap-cmu.js';

const $ = (id) => document.getElementById(id);
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- state ----------
let videoFile = null;
let videoDuration = 0;
let videoSize = null;
let landmarkFrames = [];
let extractionReport = null;
let gate = null;
let solved = null; // current solved clip (after fixes)
let solvedOriginal = null; // solved clip right after solve (for "before" numbers)
let auditBefore = null;
let footSlideBefore = null;
let travel = null;
let meanStepBefore = null;
let meanStepAfter = null;
let footSlideAfter = null;
let auditAfter = null;
let cmuBvh = null;
let mixBvh = null;
let mixJoints = null;
let roundTripCmu = null;
let roundTripMixamo = null;
let unirigBvh = null;
let roundTripUnirig = null;
let unirigSwapSides = false;
let fbxUnirigStatus = { status: 'not-attempted', note: 'Chưa thử chạy Python.' };
let manifest = null;
let fixes = [];
let history = []; // snapshots of `solved` before each fix (undo)
let targetBoneNames = [];
let targetFileName = null;
let targetGlbBuf = null; // ArrayBuffer file đích .glb (để retarget v4)
let targetRest = null; // {joints, hipHeightM} từ targetRestFromGLBNodes
let retargetReport = null; // report retarget v4 (bước 7)
let retargetedClip = null; // {frames (quats), joints} sau retarget v4
let restOffsetsReport = null; // Lỗi 3: fixTemplateRestOffsets
let rootMotionReport = null; // Lỗi 3: applyImageRootMotion
let footLockReport = null; // Lỗi 5: lockFeetIK (nguồn)
let depenetrationReport = null; // Lỗi 5: fixHandBodyPenetration (nguồn)
let fbxStatus = { status: 'not-attempted', note: 'Chưa thử chạy Python.' };
let abortCtl = null;
let running = false;
let pyodide = null;
let pyodideLoading = false;

const { bar, controller, signal } = wireAutoGenBar($('cmu-progress'), {
  onCancel: () => cancelRun(),
});
function toast(msg) { $('cmu-status').textContent = msg; }
function showError(code, msg) {
  const el = $('cmu-error');
  el.hidden = false;
  el.textContent = `[${code}] ${msg}`;
}
function clearError() { const el = $('cmu-error'); el.hidden = true; el.textContent = ''; }
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function downloadText(text, filename, type = 'text/plain') {
  downloadBlob(new Blob([text], { type }), filename);
}
function clipBase() {
  const typed = $('cmu-clip-name').value.trim();
  if (typed) return typed;
  if (videoFile) return videoFile.name.replace(/\.[^.]+$/, '');
  return 'clip';
}
function settings() {
  return {
    fps: Number($('cmu-fps').value || 24),
    model: $('cmu-model').value || 'auto',
    targetFps: $('cmu-target-fps').value || 'orig',
    unit: $('cmu-unit').value || 'm',
  };
}
function blockReason() {
  if (!solved) return 'Chưa có clip — chạy “▶ Trích video → BVH chuẩn CMU” ở bước 1.';
  if (gate && gate.blockExport) {
    return `Cổng người thật: verdict “not-real” (${(gate.reasons || []).join(', ')}) — mọi nút tải đều khóa. Video có thể không phải người thật (vẽ/AI).`;
  }
  if (roundTripCmu && !roundTripCmu.ok) return `Kiểm round-trip BVH CMU lệch ${roundTripCmu.maxDeg}° (> 1°) — không cho tải, báo lỗi xuất.`;
  if (roundTripMixamo && !roundTripMixamo.ok) return `Kiểm round-trip BVH Mixamo lệch ${roundTripMixamo.maxDeg}° (> 1°) — không cho tải, báo lỗi xuất.`;
  if (roundTripUnirig && !roundTripUnirig.ok) return `Kiểm round-trip BVH UniRig lệch ${roundTripUnirig.maxDeg}° (> 1°) — không cho tải, báo lỗi xuất.`;
  return null;
}
function setButtons() {
  const blocked = !!blockReason();
  const hasSolved = !!solved;
  const reason = blockReason();
  $('cmu-auto').disabled = !videoFile || running;
  $('cmu-extract').disabled = !videoFile || running;
  $('cmu-solve').disabled = !landmarkFrames.length || running;
  $('cmu-recheck').disabled = !hasSolved;
  $('cmu-fix-smooth').disabled = !hasSolved || running;
  $('cmu-fix-spikes').disabled = !hasSolved || running;
  $('cmu-fix-trim').disabled = !hasSolved || running;
  $('cmu-fix-all').disabled = !hasSolved || running;
  $('cmu-fix-footlock').disabled = !hasSolved || running;
  $('cmu-fix-depenetrate').disabled = !hasSolved || running;
  $('cmu-fix-undo').disabled = !history.length || running;
  $('cmu-retarget-tripo').disabled = !hasSolved || !targetGlbBuf || running;
  $('cmu-dl-bvh-cmu').disabled = !hasSolved || blocked;
  $('cmu-dl-bvh-mixamo').disabled = !hasSolved || blocked;
  $('cmu-dl-bvh-unirig').disabled = !hasSolved || blocked;
  $('cmu-dl-glb').disabled = !hasSolved || blocked;
  $('cmu-dl-fbx').disabled = !hasSolved || blocked || pyodideLoading;
  $('cmu-dl-fbx-unirig').disabled = !hasSolved || blocked || pyodideLoading;
  $('cmu-dl-report').disabled = !hasSolved || blocked;
  $('cmu-dl-script').disabled = !hasSolved;
  $('cmu-dl-json').disabled = !landmarkFrames.length;
  $('cmu-play').disabled = !hasSolved;
  $('cmu-prev').disabled = !hasSolved;
  $('cmu-next').disabled = !hasSolved;
  $('cmu-frame-slider').disabled = !hasSolved;
  // Mục 6 (ĐỘI 3): nút tải khóa phải NHÌN LÀ KHÓA (xám, không xanh) +
  // lý do hiện ngay dưới nút, lúc nào cũng có chữ (không để trống).
  const dlBlock = $('cmu-dl-block');
  dlBlock.textContent = blocked || !hasSolved
    ? `⛔ Nút tải đang khóa — ${reason}`
    : '✓ Đủ điều kiện tải.';
  dlBlock.classList.toggle('ok', !blocked && hasSolved);
  for (const id of ['cmu-dl-bvh-cmu', 'cmu-dl-bvh-mixamo', 'cmu-dl-bvh-unirig',
    'cmu-dl-glb', 'cmu-dl-fbx', 'cmu-dl-fbx-unirig', 'cmu-dl-report', 'cmu-dl-script']) {
    const b = $(id);
    if (!b) continue;
    if (b.disabled) b.title = reason || 'Chưa có clip — chạy bước 1.';
    else b.removeAttribute('title');
  }
}
function cancelRun() {
  if (abortCtl) abortCtl.abort();
}

// ---------- file input ----------
function probeVideo(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      const d = v.duration;
      videoSize = { w: v.videoWidth, h: v.videoHeight };
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) ? d : 0);
    };
    v.onerror = () => { URL.revokeObjectURL(url); resolve(0); };
    v.src = url;
  });
}
async function onFiles(files) {
  const file = files && files[0];
  if (!file) return;
  clearError();
  const v = validateVideoFile(file);
  if (!v.ok) { showError('BAD_FILE', v.error); return; }
  videoFile = file;
  landmarkFrames = [];
  extractionReport = null;
  gate = null;
  solved = null;
  solvedOriginal = null;
  manifest = null;
  fixes = [];
  history = [];
  videoDuration = await probeVideo(file);
  if (!$('cmu-clip-name').value.trim()) {
    $('cmu-clip-name').value = file.name.replace(/\.[^.]+$/, '');
  }
  // Mục 7 (ĐỘI 3): ngưỡng cảnh báo video dài = 10,5 s (không phải 10 s).
  // Vì sao 10,5: video dài nhất của user đã kiểm thật là 10,03 s
  // (10,026667 s, 241 frame @24 fps) — 10,5 = 10,03 + ~0,5 s dung sai
  // làm tròn thời lượng; video 10,03 s không còn bị cảnh báo oan, còn
  // video thực sự dài hơn (≥ 10,5 s) vẫn bị cảnh báo vì chưa có số liệu.
  const LONG_VIDEO_WARN_SEC = 10.5;
  const warnLong = videoDuration > LONG_VIDEO_WARN_SEC
    ? ` — ⚠️ video dài hơn ${LONG_VIDEO_WARN_SEC} s, chưa kiểm thật (xem Giới hạn thật bên dưới); nên cắt đoạn trước khi trích.`
    : '';
  $('cmu-file-info').textContent = `${file.name} · ${(file.size / 1048576).toFixed(1)} MB`
    + `${videoDuration ? ` · dài ${videoDuration.toFixed(2)} s` : ''}`
    + `${videoSize ? ` · ${videoSize.w}×${videoSize.h}` : ''}`
    + ` · ước tính ${Math.floor(videoDuration * settings().fps) + 1} khung mẫu ở ${settings().fps} fps${warnLong}`;
  const vid = $('cmu-video');
  vid.src = URL.createObjectURL(file);
  toast('Đã chọn video — bấm "▶ Trích video → BVH chuẩn CMU" để chạy trọn luồng.');
  setButtons();
}
const drop = $('cmu-drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); onFiles(e.dataTransfer.files); });
$('cmu-pick').addEventListener('click', () => $('cmu-files').click());
$('cmu-files').addEventListener('change', (e) => onFiles(e.target.files));

// ---------- extraction + gate ----------
async function doExtract(progress) {
  abortCtl = new AbortController();
  const st = settings();
  const t0 = performance.now();
  const live = { sampled: 0, total: 0, withPose: 0 };
  const { frames, report: fullReport } = await extractFromVideoFile(videoFile, (frac, detail) => {
    if (detail) {
      live.sampled = detail.sampled ?? live.sampled;
      live.total = detail.total ?? live.total;
      live.withPose = detail.withPose ?? live.withPose;
      const eta = detail.etaSec != null ? ` — ETA ~${Math.round(detail.etaSec)} s` : '';
      $('cmu-extract-info').textContent =
        `Trích frame ${detail.sampled ?? 0}/${detail.total ?? '?'} — model ${detail.model ?? st.model}`
        + `${detail.delegate ? ` (${detail.delegate})` : ''}${eta} — đã chạy ${((performance.now() - t0) / 1000).toFixed(0)} s`;
    }
    if (progress) progress(frac);
  }, {
    fps: st.fps, model: st.model, skipStatic: false, // bắt buộc: skipStatic làm mất frame tĩnh
    signal: abortCtl.signal,
  });
  extractionReport = fullReport;
  landmarkFrames = frames;
  return frames;
}
function renderGate() {
  const el = $('cmu-gate');
  if (!gate) { el.innerHTML = '<p class="note">Chưa chạy.</p>'; return; }
  const s = gate.stats || {};
  const badge = gate.verdict === 'real' ? 'real' : gate.verdict === 'suspect' ? 'suspect' : 'not-real';
  const rows = [
    ['presence trung bình', s.presence != null ? s.presence.toFixed(3) : '—', 'fail < 0,70 / warn < 0,95'],
    ['đường hông (m)', s.hipLineLenM != null ? s.hipLineLenM.toFixed(3) : '—', 'fail < 0,120 / warn < 0,135'],
    ['hipRatio', s.hipRatio != null ? s.hipRatio.toFixed(3) : '—', 'fail < 0,100 / warn < 0,110'],
    ['nghiêng hông (°)', s.hipTiltDeg != null ? s.hipTiltDeg.toFixed(1) : '—', 'fail > 12 / warn > 8'],
    ['nghiêng vai (°)', s.shoulderTiltDeg != null ? s.shoulderTiltDeg.toFixed(1) : '—', 'fail > 15 / warn > 10'],
    ['tỉ lệ frame cờ khớp', gate.jointFlagRate != null ? gate.jointFlagRate.toFixed(3) : '— (tính sau bước giải)', 'fail > 0,35 / warn > 0,15'],
  ];
  el.innerHTML = `<p>Verdict: <span class="badge ${badge}">${escapeHtml(gate.verdict)}</span>`
    + ` — fails ${gate.fails}, warns ${gate.warns}`
    + (gate.reasons && gate.reasons.length ? ` — lý do: ${escapeHtml(gate.reasons.join(', '))}` : '') + '</p>'
    + '<div class="table-wrap"><table><tr><th>Tín hiệu</th><th>Đo được</th><th>Ngưỡng (ALLPAGES §3)</th></tr>'
    + rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('') + '</table></div>'
    + (gate.verdict === 'not-real'
      ? '<p class="err">Video có thể không phải người thật (vẽ/AI) — không trích xuất được clip tin cậy. Mọi nút tải đều khóa; vẫn cho xem trước skeleton để tự thấy biến dạng.</p>'
      : gate.verdict === 'suspect'
        ? '<p class="warn">Video đáng ngờ (1 fail hoặc ≥ 2 warn) — nút tải vẫn mở, cờ này được ghi vào manifest.</p>'
        : '<p class="ok">Video đạt cổng người thật.</p>')
    + '<p class="note">Giới hạn đã biết: video chibi 0d62 có thể lọt thành <code>real</code> trên audit trình duyệt (audit trình duyệt đếm ít cờ hơn Python).</p>';
}
function runGate(jointFlagRate = null) {
  const stats = computeRealPersonStats(landmarkFrames);
  gate = assessRealPerson(stats, { jointFlagRate });
  renderGate();
  return gate;
}

// ---------- solve (31 joints, 7-key fallback) ----------
function solveFromLandmarks() {
  const st = settings();
  const base = videoFileNames(clipBase()).base;
  try {
    const s = solveClip(landmarkFrames, { name: base, fps: st.fps });
    return { solved: s, path: 'solve-31' };
  } catch (e) {
    // Đường dự phòng 7-key — chỉ khi solveClip không chạy được.
    const raw = landmarksToClip(landmarkFrames, {
      name: base, fps: st.fps, source: 'video', smooth: false,
    });
    const { joints, hipHeight } = buildCMU31Joints(landmarkFrames);
    const bvhFrames = sevenKeyClipToBVHFrames(raw, hipHeight);
    const s = {
      name: base, fps: st.fps,
      duration: bvhFrames.frames[bvhFrames.frames.length - 1].time,
      frames: bvhFrames.frames, joints,
      audit: null,
      stats: {
        frames_total: bvhFrames.frames.length, estimated_height_m: hipHeight,
        mean_presence: extractionReport ? null : null,
        path: '7-key-fallback',
        note: 'solveClip thất bại, dùng đường 7-key dự phòng: không có khuỷu/gối riêng, không có root XZ (nhân vật đi tại chỗ).',
      },
    };
    s.audit = auditFromFK(s);
    return { solved: s, path: '7-key-fallback', fallbackError: e };
  }
}

function applyPostOptions(solvedIn) {
  let s = solvedIn;
  const st = settings();
  if (st.targetFps === '120') {
    s = resampleSolved(s, 120);
  }
  const ts = parseFloat($('cmu-trim-start').value);
  const te = parseFloat($('cmu-trim-end').value);
  if (Number.isFinite(ts) || Number.isFinite(te)) {
    const start = Number.isFinite(ts) ? ts : 0;
    const end = Number.isFinite(te) ? te : (s.duration ?? Infinity);
    s = trimSolved(s, start, end);
  }
  return s;
}

// Recompute everything derived from `solved` (BVHs, checks, manifest).
function refreshDerived() {
  if (!solved) return;
  const st = settings();
  const targetFps = solved.fps || st.fps;
  auditAfter = solved.audit || auditFromFK(solved);
  meanStepAfter = meanAbsAngularStep(solved);
  footSlideAfter = measureFootSlide(solved);
  travel = measureLimbTravel(solved);
  cmuBvh = solvedToBVHCMU(solved, { unit: st.unit });
  const mix = solvedToMixamo65Frames(solved);
  mixJoints = mix.joints;
  // (ĐỘI 3, mục 11: truyền unit cho buildBVH — trước đây Mixamo BVH luôn
  // ghi mét dù user chọn cm, làm round-trip kiểm với unitScale 100 lệch
  // ~0,94 m → khóa hết nút tải.)
  mixBvh = buildBVH(mixJoints, mix.frames, { unit: st.unit });
  roundTripCmu = roundTripCheck(cmuBvh.text, solved.frames, JOINT_ORDER, st.unit === 'cm' ? 100 : 1);
  roundTripMixamo = roundTripCheck(mixBvh.text, mix.frames,
    mixJoints.map((j) => j.name), st.unit === 'cm' ? 100 : 1);
  // Đích C — UniRig 34 (ĐỘI 3): BVH ZYX như CMU nguồn, khớp nghỉ giữ 0°.
  const uniFrames = solvedToUnirig34Frames(solved, { swapSides: unirigSwapSides });
  unirigBvh = solvedToBVHUnirig34(solved, { unit: st.unit, swapSides: unirigSwapSides });
  roundTripUnirig = roundTripCheck(unirigBvh.text, uniFrames.frames,
    UNIRIG34_JOINT_ORDER, st.unit === 'cm' ? 100 : 1);
  const names = cmuFileNames(clipBase(), targetFps, st.unit);
  manifest = buildManifest({
    clipName: clipBase(), sourceFile: videoFile ? videoFile.name : null,
    sourceDurationSec: videoDuration || null, sourceFps: null,
    extractFps: st.fps, extractModel: st.model, extraction: extractionReport,
    gate, path: solved.stats && solved.stats.path ? solved.stats.path : 'solve-31',
    targetFps, unit: st.unit, solvedStats: solved.stats,
    auditBefore, auditAfter, footSlideBefore, footSlideAfter, travel,
    roundTripCmu, roundTripMixamo, mapRows: cmuToMixamoMapRows(), fixes,
    trimmed: solved.stats && solved.stats.trimmed
      ? { startSec: solved.stats.trimStartSec, endSec: solved.stats.trimEndSec } : null,
    fbxStatus,
    targetInfo: targetBoneNames.length
      ? { file: targetFileName, bones: targetBoneNames.length } : null,
    // Lỗi 3/4/5 (Fix2): report các bước sửa (null nếu chưa chạy).
    restOffsets: restOffsetsReport,
    rootMotion: rootMotionReport,
    footLock: footLockReport,
    depenetration: depenetrationReport,
    retarget: retargetReport,
    roundTripUnirig, mapRowsUnirig: cmuToUnirig34MapRows({ swapSides: unirigSwapSides }),
    unirigSwapSides, fbxUnirigStatus,
  });
  $('cmu-dl-names').textContent = `Tên file sẽ tải: ${names.cmuBvh} · ${names.mixamoBvh} · ${names.unirigBvh} · ${names.mixamoFbx} · ${names.unirigFbx} · ${names.glb} · ${names.report}`;
  renderBvhInfo();
  renderCheck();
  renderMap();
  setButtons();
}

function renderBvhInfo() {
  const st = settings();
  const s = summarizeSolved(solved);
  $('cmu-bvh-info').innerHTML = `
    <p><b>${escapeHtml(solved.name)}</b> — ${solved.frames.length} frame · ${solved.fps} fps · dài ${solved.duration.toFixed(2)} s
    · cao ước lượng ${s.heightM ?? '?'} m · presence TB ${s.meanPresence ?? '?'}</p>
    <p>Đường dữ liệu: <b>${solved.stats && solved.stats.path === '7-key-fallback' ? '7-key (DỰ PHÒNG)' : 'solve 31 khớp (chính)'}</b>
    ${solved.stats && solved.stats.path === '7-key-fallback'
      ? ' — không có khuỷu/gối riêng, không có root XZ (nhân vật đi tại chỗ).' : ''}</p>
    <p>BVH CMU: 31 khớp ✓ · kênh <b>ZYX</b> (Zrotation Yrotation Xrotation — giống file CMU thật) · Frame Time ${(1 / solved.fps).toFixed(6)}
    · đơn vị ${st.unit === 'cm' ? 'cm (×100)' : 'mét'} · 96 kênh/frame · round-trip lệch tối đa ${roundTripCmu ? roundTripCmu.maxDeg : '?'}°</p>
    <p>BVH Mixamo: 65 khớp <code>mixamorig:*</code> · kênh <b>ZXY</b> (giống file BVH Mixamo thật) · 198 kênh/frame · đơn vị ${st.unit === 'cm' ? 'cm (×100)' : 'mét'} · round-trip lệch tối đa ${roundTripMixamo ? roundTripMixamo.maxDeg : '?'}°</p>
    <p>BVH UniRig: 34 xương <code>bone_0…bone_33</code> · kênh <b>ZYX</b> (như BVH CMU nguồn — UniRig không có quy ước BVH riêng) · ${unirigBvh ? unirigBvh.channels : '?'} kênh/frame · round-trip lệch tối đa ${roundTripUnirig ? roundTripUnirig.maxDeg : '?'}°${unirigSwapSides ? ' · <b>đã đổi bên trái/phải (A ↔ B)</b>' : ''}</p>
    <p class="note">Rest pose (OFFSET) = trung vị độ dài đoạn xương đo từ video, hướng T-pose chuẩn — không phải rest pose của subject CMU nào. Ngón tay gần như tĩnh / suy từ vector lòng bàn tay (MediaPipe Pose không có khớp ngón).</p>`;
}

function renderCheck() {
  const audit = auditAfter || solved.audit;
  const flagRows = auditFlagRows(audit);
  const flags = (audit && audit.flags) || [];
  const shown = flags.slice(0, 20);
  $('cmu-check').innerHTML = `
    <div class="table-wrap"><table>
      <tr><th>Kiểm</th><th>Kết quả</th><th>Ghi chú</th></tr>
      <tr><td>Frame trích được</td><td>${extractionReport ? `${extractionReport.withPose ?? '?'} / ${extractionReport.sampled ?? '?'}` : '?'} (mất ${extractionReport ? extractionReport.noPose ?? 0 : '?'})</td><td>Mất &gt; 5% thì cảnh báo</td></tr>
      <tr><td>Góc khớp + cờ</td><td>${audit ? `${audit.flagCount} cờ, ${audit.spikeCount ?? 0} spike` : '?'}</td><td>Cờ đơn lẻ (spike) khác cờ kéo dài (chuyển động thật — vd nhón gót lúc xoay)</td></tr>
      <tr><td>Trượt chân (FK)</td><td>L ${footSlideAfter.LeftFoot.maxSlideMm} mm · R ${footSlideAfter.RightFoot.maxSlideMm} mm</td><td>Đo thật: đi bộ a707 176/154 mm, múa quyền ba13 533/804 mm (xoay nhanh). Nút “Khóa chân IK” ở bước 6 neo mắt cá khi chạm đất (nguồn múa quyền 10 s: L 58→39 mm, R 354→237 mm).</td></tr>
      <tr><td>Tay chân cử động thật (travel)</td><td>Cổ tay L ${travel.LeftHand} m / R ${travel.RightHand} m · bàn chân L ${travel.LeftFoot} m / R ${travel.RightFoot} m</td><td>ba13: cổ tay ~1,5 m; đứng yên 6d61: cổ tay ~0,4 m. Clip "đứng yên" mà travel tay &gt; 1 m = nghi ngờ.</td></tr>
      <tr><td>Độ mượt (bước góc TB)</td><td>${meanStepBefore != null ? `${meanStepBefore}°/frame (trước sửa)` : ''} ${meanStepAfter != null ? `→ ${meanStepAfter.mean}°/frame (hiện tại)` : ''}</td><td>ba13 sau SG7: 3,89 → 3,54°/frame</td></tr>
      <tr><td>Lệch round-trip xuất BVH</td><td>CMU ${roundTripCmu.maxDeg}° · Mixamo ${roundTripMixamo.maxDeg}° · UniRig ${roundTripUnirig ? roundTripUnirig.maxDeg : '?'}° (mục tiêu 0,00°)</td><td>Lệch &gt; 1° thì khóa tải</td></tr>
      <tr><td>Cổng người thật</td><td>${gate ? gate.verdict : '?'}</td><td>Xem bước 2</td></tr>
    </table></div>
    <p class="note">Độ giãn chi: FK từ BVH giữ độ dài đoạn xương nên stretch p95/max ≈ 1,00 — chỉ số này KHÔNG phát hiện biến dạng góc, nên không dùng làm cổng chặn; dựa vào cờ khớp + lệch round-trip.</p>
    ${flagRows.length ? `<h3>Cờ khớp (${audit.flagCount}) — hiện tối đa 20</h3><div class="table-wrap"><table><tr><th>Khớp</th><th>Min</th><th>Max</th><th>Mean</th><th>Cờ</th><th>Tệ nhất</th></tr>`
      + flagRows.map((r) => `<tr><td>${escapeHtml(r.joint)}</td><td>${r.min ?? '—'}</td><td>${r.max ?? '—'}</td><td>${r.mean ?? '—'}</td><td>${r.flagCount ?? 0}</td><td>${r.worst ? `f${r.worst.frame} ${r.worst.value_deg}° (giới hạn ${r.worst.limit[0]}..${r.worst.limit[1]})` : '—'}</td></tr>`).join('') + '</table></div>' : '<p class="ok">0 cờ khớp.</p>'}
    ${shown.length ? `<p class="note">Cờ đầu tiên: ${shown.map((f) => `f${f.frame} ${f.joint} ${f.value_deg}°`).join(' · ')}</p>` : ''}`;
}

function renderMap() {
  const rows = cmuToMixamoMapRows();
  const mapped = rows.filter((r) => r.status === 'mapped').length;
  const noPair = rows.filter((r) => r.status === 'no-pair').length;
  const rest = rows.filter((r) => r.status === 'rest').length;
  const urows = cmuToUnirig34MapRows({ swapSides: unirigSwapSides });
  const umapped = urows.filter((r) => r.status === 'mapped').length;
  const unoPair = urows.filter((r) => r.status === 'no-pair').length;
  const urest = urows.filter((r) => r.status === 'rest').length;
  $('cmu-map').innerHTML = `
    <p>Map CMU 31 → Mixamo 65: <b>${mapped} map ✓ / ${noPair} không map / ${rest} khớp giữ xoay nghỉ</b>
    (nền <code>MOCAP_PRESETS cmu31-mixamo41</code> — khớp tên thật trong file đích khi upload ở dưới).</p>
    ${targetBoneNames.length ? `<p>File đích <b>${escapeHtml(targetFileName)}</b>: ${targetBoneNames.length} tên xương đọc được.</p>` : ''}
    <details><summary>Xem bảng map CMU → Mixamo đầy đủ (${rows.length} dòng)</summary>
    <div class="table-wrap"><table><tr><th>CMU</th><th>Mixamo</th><th>Trạng thái</th><th>Ghi chú</th></tr>
    ${rows.map((r) => `<tr><td>${r.cmu ?? '—'}</td><td>${r.mixamo ?? '—'}</td><td>${r.status}</td><td>${escapeHtml(r.note || '')}</td></tr>`).join('')}
    </table></div></details>
    <p>Map CMU 31 → UniRig 34: <b>${umapped} map ✓ / ${unoPair} không map / ${urest} xương giữ xoay nghỉ</b>
    (nền <code>MOCAP_PRESETS cmu31-unirig34</code>, parent chain đo thật từ GLB v9 — xem bước 9 để tải BVH/FBX UniRig).</p>
    <p class="note">⚠️ Trái/phải UniRig chưa khẳng định: bên A (<code>bone_6…15</code>, x+) / bên B (<code>bone_16…25</code>, x−) — GLB không ghi hướng mặt nhân vật. Preset mặc định A = Left${unirigSwapSides ? ' — <b>hiện đang ĐỔI BÊN (A ↔ B)</b>' : ''}. Kiểm bằng mắt trên BVH xuất ra, thấy ngược thì tick ô dưới rồi tải lại.</p>
    <details><summary>Xem bảng map CMU → UniRig đầy đủ (${urows.length} dòng)</summary>
    <div class="table-wrap"><table><tr><th>CMU</th><th>UniRig</th><th>Bên</th><th>Trạng thái</th><th>Ghi chú</th></tr>
    ${urows.map((r) => `<tr><td>${r.cmu ?? '—'}</td><td>${r.unirig ?? '—'}</td><td>${r.side ?? '—'}</td><td>${r.status}</td><td>${escapeHtml(r.note || '')}</td></tr>`).join('')}
    </table></div></details>`;
}

function renderFixInfo() {
  $('cmu-fix-info').innerHTML = fixes.length
    ? `<ul>${fixes.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>`
    : '<p class="note">Chưa sửa gì.</p>';
}

// ---------- preview (THREE skeleton CMU-31) ----------
let preview = null;
function initPreview() {
  const canvas = $('cmu-preview');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0e11);
  const camera = new THREE.PerspectiveCamera(45, 1280 / 720, 0.1, 100);
  camera.position.set(0, 1.3, 3.2);
  camera.lookAt(0, 0.9, 0);
  scene.add(new THREE.GridHelper(4, 20, 0x334455, 0x223038));
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const dir = new THREE.DirectionalLight(0xffffff, 1.2);
  dir.position.set(2, 4, 3);
  scene.add(dir);
  preview = {
    renderer, scene, camera, lines: null, spheres: new Map(),
    frame: 0, playing: false, raf: 0, lastT: 0,
  };
  const resize = () => {
    const w = canvas.clientWidth || 1280, h = canvas.clientHeight || 720;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();
}
function buildPreviewSkeleton() {
  if (!preview || !solved) return;
  if (preview.lines) { preview.scene.remove(preview.lines); preview.lines = null; }
  for (const s of preview.spheres.values()) preview.scene.remove(s);
  preview.spheres.clear();
  const links = solved.joints.filter((j) => j.parent).map((j) => [j.parent, j.name]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(links.length * 6), 3));
  preview.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x3ecf6e }));
  preview.scene.add(preview.lines);
  preview.links = links;
  for (const j of solved.joints) {
    const s = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0x4da3ff }));
    preview.scene.add(s);
    preview.spheres.set(j.name, s);
  }
  preview.frame = 0;
  $('cmu-frame-slider').max = String(solved.frames.length - 1);
  $('cmu-frame-slider').value = '0';
  drawPreviewFrame();
}
function flaggedTargetJointsAt(frame) {
  const audit = auditAfter || solved.audit;
  if (!audit) return new Set();
  const out = new Set();
  for (const f of audit.flags || []) {
    if (f.frame === frame && f.targetJoint) out.add(f.targetJoint);
  }
  return out;
}
function drawPreviewFrame() {
  if (!preview || !solved || !preview.lines) return;
  const pos = fkJointPositions(solved, preview.frame);
  const attr = preview.lines.geometry.attributes.position;
  preview.links.forEach(([a, b], i) => {
    attr.setXYZ(i * 2, pos[a][0], pos[a][1], pos[a][2]);
    attr.setXYZ(i * 2 + 1, pos[b][0], pos[b][1], pos[b][2]);
  });
  attr.needsUpdate = true;
  const flagged = flaggedTargetJointsAt(preview.frame);
  for (const [name, s] of preview.spheres) {
    const p = pos[name];
    s.position.set(p[0], p[1], p[2]);
    s.material.color.setHex(flagged.has(name) ? 0xff4444 : 0x4da3ff);
  }
  preview.renderer.render(preview.scene, preview.camera);
  $('cmu-frame-slider').value = String(preview.frame);
  $('cmu-frame-label').textContent = `Frame ${preview.frame + 1}/${solved.frames.length} · ${(solved.frames[preview.frame].time).toFixed(2)} s`;
}
function previewTick(t) {
  if (!preview.playing || !solved) return;
  const dt = Math.min(0.1, (t - preview.lastT) / 1000 || 0);
  preview.lastT = t;
  const speed = Number($('cmu-speed').value || 1);
  preview.acc = (preview.acc || 0) + dt * speed * solved.fps;
  while (preview.acc >= 1) {
    preview.acc -= 1;
    preview.frame++;
    if (preview.frame >= solved.frames.length) {
      if ($('cmu-loop').checked) preview.frame = 0;
      else { preview.frame = solved.frames.length - 1; preview.playing = false; $('cmu-play').textContent = '▶ Phát'; break; }
    }
  }
  drawPreviewFrame();
  if (preview.playing) preview.raf = requestAnimationFrame(previewTick);
}
$('cmu-play').addEventListener('click', () => {
  if (!preview || !solved) return;
  preview.playing = !preview.playing;
  $('cmu-play').textContent = preview.playing ? '⏸ Tạm dừng' : '▶ Phát';
  if (preview.playing) { preview.lastT = performance.now(); preview.acc = 0; preview.raf = requestAnimationFrame(previewTick); }
  else cancelAnimationFrame(preview.raf);
});
$('cmu-prev').addEventListener('click', () => {
  if (!preview || !solved) return;
  preview.frame = (preview.frame - 1 + solved.frames.length) % solved.frames.length;
  drawPreviewFrame();
});
$('cmu-next').addEventListener('click', () => {
  if (!preview || !solved) return;
  preview.frame = (preview.frame + 1) % solved.frames.length;
  drawPreviewFrame();
});
$('cmu-frame-slider').addEventListener('input', (e) => {
  if (!preview || !solved) return;
  preview.frame = Number(e.target.value || 0);
  drawPreviewFrame();
});

// ---------- video overlay ----------
function drawOverlay() {
  const vid = $('cmu-video');
  const cv = $('cmu-overlay');
  if (!landmarkFrames.length || !vid.videoWidth) return;
  const w = vid.clientWidth, h = vid.clientHeight;
  if (!w || !h) return;
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const t = vid.currentTime || 0;
  let best = landmarkFrames[0];
  for (const f of landmarkFrames) {
    if (Math.abs(f.time - t) < Math.abs(best.time - t)) best = f;
  }
  if (best && best.image) drawPoseSkeleton(ctx, best.image, w, h);
  $('cmu-frame-info').textContent = `Video ${videoDuration.toFixed(2)} s · ${landmarkFrames.length} frame landmark · đang xem ~${t.toFixed(2)} s (frame gần nhất ${best.time.toFixed(2)} s)`;
}
$('cmu-video').addEventListener('timeupdate', drawOverlay);
$('cmu-video').addEventListener('loadedmetadata', drawOverlay);

// ---------- run pipeline ----------
// runSteps gọi step.run({ progress }) — step nhận OBJECT, không phải hàm.
// (Đội 3 kiểm chứng phát hiện 2026-12-03: stepExtract/stepSolve/stepCheck cũ
// gọi progress(...) trực tiếp nên ném "progress is not a function" ngay lần
// báo % tải model đầu tiên, fetchModelBytes retry 3 lần rồi báo MODEL_LOAD.)
// Chuẩn hóa ở đầu mỗi step để cả 2 cách gọi đều chạy.
function asProgressFn(arg) {
  if (typeof arg === 'function') return arg;
  if (arg && typeof arg.progress === 'function') return arg.progress;
  return null;
}
async function stepExtract(progressArg) {
  const progress = asProgressFn(progressArg);
  await doExtract(progress);
  if (landmarkFrames.length < 2) {
    throw new Error(`Chỉ trích được ${landmarkFrames.length} frame có pose — người phải ở trong khung hình, đủ sáng, quay mặt về camera.`);
  }
  runGate(null); // cổng lần 1 (chưa có jointFlagRate)
  const r = extractionReport || {};
  toast(`Trích xong: ${landmarkFrames.length} frame (có pose ${r.withPose ?? '?'}, mất ${r.noPose ?? '?'}) · model ${r.model ?? '?'}${r.delegate ? ` (${r.delegate})` : ''} — bấm tiếp để giải khớp.`);
}
async function stepSolve(progressArg) {
  const progress = asProgressFn(progressArg);
  if (progress) progress(0);
  const { solved: s, path, fallbackError } = solveFromLandmarks();
  // Lỗi 3 (Fix2) — chỉ đường solve-31 (7-key dự phòng không có khuỷu/gối
  // riêng nên không áp): điền OFFSET thật từ template CMU (đùi 0,251 /
  // cánh tay 0,418) rồi root motion XZ từ landmark ẢNH. Cả hai đều
  // idempotent và giữ FK (drift 0,000 mm đo bằng Node).
  let sFixed = s;
  if (path === 'solve-31') {
    const fx = fixTemplateRestOffsets(sFixed);
    sFixed = fx.solved;
    restOffsetsReport = { moved: fx.moved, zeroAfter: fx.zeroAfter };
    try {
      const rm = applyImageRootMotion(sFixed, landmarkFrames, {
        videoWidth: videoSize ? videoSize.w : 0,
        videoHeight: videoSize ? videoSize.h : 0,
        heightM: sFixed.stats && sFixed.stats.estimated_height_m,
      });
      sFixed = rm.solved;
      rootMotionReport = rm.report;
    } catch (e) {
      rootMotionReport = { applied: false, note: `Không áp được root motion XZ: ${e.message || e}` };
    }
    fixes.push(`Rest OFFSET (tự động sau solve): ${restOffsetsReport.moved.length} khớp trung gian điền lại từ template CMU (đùi 0,251 / cánh tay 0,418); còn ${restOffsetsReport.zeroAfter.zeroWrong} OFFSET zero sai template, ${restOffsetsReport.zeroAfter.zeroGenuine} zero đúng template (vd Hips>LowerBack).`);
    fixes.push(rootMotionReport.xRangeM
      ? `Root motion XZ từ landmark ảnh: X ${rootMotionReport.xRangeM[0]}…${rootMotionReport.xRangeM[1]} m · Z ${rootMotionReport.zRangeM[0]}…${rootMotionReport.zRangeM[1]} m (D0 ≈ ${rootMotionReport.cameraDistanceM} m; ${rootMotionReport.zNote})`
      : `Root motion XZ: ${rootMotionReport.note}`);
  }
  solvedOriginal = sFixed;
  solved = applyPostOptions(sFixed);
  auditBefore = solved.audit || auditFromFK(solved);
  footSlideBefore = measureFootSlide(solved);
  meanStepBefore = (meanAbsAngularStep(solved) || {}).mean ?? null;
  // Cổng lần 2 với tỉ lệ frame cờ khớp thật.
  const flaggedFrames = new Set((auditBefore.flags || []).map((f) => f.frame));
  runGate(solved.frames.length ? flaggedFrames.size / solved.frames.length : null);
  if (path === '7-key-fallback') {
    toast(`solveClip thất bại (${fallbackError ? fallbackError.message : '?'}) — dùng đường 7-key dự phòng.`);
  }
  if (progress) progress(1);
}
async function stepCheck(progressArg) {
  const progress = asProgressFn(progressArg);
  refreshDerived();
  if (progress) progress(1);
  const s = summarizeSolved(solved);
  toast(`Xong: ${s.frames} frame · ${auditBefore.flagCount} cờ kiểm · trượt chân L ${footSlideBefore.LeftFoot.maxSlideMm} / R ${footSlideBefore.RightFoot.maxSlideMm} mm · round-trip CMU ${roundTripCmu.maxDeg}°.`);
}
async function runAuto() {
  if (!videoFile || running) return;
  running = true;
  clearError();
  setButtons();
  try {
    const res = await runSteps([
      { label: 'Trích pose từng frame', run: stepExtract },
      { label: 'Cổng người thật + giải 31 khớp', run: async ({ progress }) => { await stepSolve(progress); } },
      { label: 'Kiểm + dựng BVH CMU/Mixamo', run: stepCheck },
    ], { bar, signal });
    if (res.cancelled) {
      toast('Đã hủy — các bước đã xong vẫn giữ nguyên.');
    } else if (res.error) {
      const e = res.error;
      const cls = classifyVideoError(e);
      showError(cls.code || 'ERROR', `${cls.message || e.message || e} — kiểm tra mạng lần đầu tải file .task, hoặc thử video khác.`);
    } else {
      bar.complete('Xong — xem bảng kiểm + nút tải ở dưới.');
      buildPreviewSkeleton();
      drawOverlay();
    }
  } finally {
    running = false;
    abortCtl = null;
    setButtons();
  }
}
$('cmu-auto').addEventListener('click', runAuto);
$('cmu-extract').addEventListener('click', async () => {
  if (!videoFile || running) return;
  running = true; clearError(); setButtons();
  try {
    await runSteps([{ label: 'Trích pose từng frame', run: stepExtract }], { bar, signal });
    drawOverlay();
  } catch (e) { showError('EXTRACT', e.message || String(e)); }
  finally { running = false; abortCtl = null; setButtons(); }
});
$('cmu-solve').addEventListener('click', async () => {
  if (!landmarkFrames.length || running) return;
  running = true; clearError(); setButtons();
  try {
    await runSteps([
      { label: 'Giải 31 khớp', run: stepSolve },
      { label: 'Kiểm + dựng BVH', run: stepCheck },
    ], { bar, signal });
    buildPreviewSkeleton();
  } catch (e) { showError('SOLVE', e.message || String(e)); }
  finally { running = false; setButtons(); }
});
$('cmu-recheck').addEventListener('click', () => {
  if (!solved) return;
  refreshDerived();
  toast('Đã kiểm lại.');
});

// ---------- fixes ----------
function pushHistory(label) {
  history.push({ label, solved: JSON.parse(JSON.stringify(solved)) });
  if (history.length > 5) history.shift();
}
function afterFix(label) {
  fixes.push(label);
  renderFixInfo();
  refreshDerived();
  drawPreviewFrame();
  setButtons();
}
$('cmu-fix-smooth').addEventListener('click', () => {
  if (!solved) return;
  pushHistory('làm mượt');
  const before = (meanAbsAngularStep(solved) || {}).mean;
  solved = smoothSolvedQuats(solved);
  const after = (meanAbsAngularStep(solved) || {}).mean;
  afterFix(`Làm mượt quaternion SG7: bước góc TB ${before} → ${after}°/frame (cờ ${auditBefore.flagCount} → ${(solved.audit || auditFromFK(solved)).flagCount}).`);
});
$('cmu-fix-spikes').addEventListener('click', () => {
  if (!solved) return;
  const spikes = ((solved.audit || {}).spikes || []).length;
  if (!spikes) { toast('Không có spike đơn lẻ nào để sửa (spike = frame nhanh >600°/s, 2 frame kề <200°/s).'); return; }
  pushHistory('sửa spike');
  const { solved: s2, fixed } = fixIsolatedSpikes(solved);
  solved = s2;
  afterFix(`Sửa spike đơn lẻ: ${fixed}/${spikes} frame (thay quat bằng slerp 2 frame kề).`);
});
$('cmu-fix-trim').addEventListener('click', () => {
  if (!solved) return;
  const ts = parseFloat($('cmu-trim-start').value);
  const te = parseFloat($('cmu-trim-end').value);
  if (!Number.isFinite(ts) && !Number.isFinite(te)) { toast('Nhập “từ” / “đến” (giây) ở bước 1 rồi bấm Cắt đoạn.'); return; }
  pushHistory('cắt đoạn');
  const n0 = solved.frames.length;
  solved = trimSolved(solved, Number.isFinite(ts) ? ts : 0, Number.isFinite(te) ? te : solved.duration);
  afterFix(`Cắt đoạn: ${n0} → ${solved.frames.length} frame (${(solved.stats.trimStartSec ?? 0).toFixed(2)}–${(solved.stats.trimEndSec ?? 0).toFixed(2)} s).`);
});
$('cmu-fix-all').addEventListener('click', () => {
  if (!solved) return;
  pushHistory('sửa hết');
  const before = (meanAbsAngularStep(solved) || {}).mean;
  solved = smoothSolvedQuats(solved);
  const spikes = ((solved.audit || {}).spikes || []).length;
  let fixed = 0;
  if (spikes) { const r = fixIsolatedSpikes(solved); solved = r.solved; fixed = r.fixed; }
  const after = (meanAbsAngularStep(solved) || {}).mean;
  afterFix(`Sửa hết: làm mượt quaternion (bước góc TB ${before} → ${after}°/frame) + sửa ${fixed} spike đơn lẻ.`);
});
$('cmu-fix-footlock').addEventListener('click', () => {
  if (!solved) return;
  pushHistory('khóa chân IK');
  const r = lockFeetIK(solved);
  solved = r.solved;
  footLockReport = r.report;
  afterFix(`Khóa chân IK (clip solve 31 khớp): trượt chân L ${r.report.before.LeftFoot.maxSlideMm} → ${r.report.after.LeftFoot.maxSlideMm} mm · R ${r.report.before.RightFoot.maxSlideMm} → ${r.report.after.RightFoot.maxSlideMm} mm (${r.report.runs} đoạn chạm đất, ${r.report.framesAdjusted} frame sửa; mặt đất riêng từng chân).`);
});
$('cmu-fix-depenetrate').addEventListener('click', () => {
  if (!solved) return;
  pushHistory('đẩy tay khỏi thân');
  const r = fixHandBodyPenetration(solved);
  solved = r.solved;
  depenetrationReport = r.report;
  afterFix(`Đẩy tay khỏi thân (capsule trục Hips→Spine1, ngưỡng 0,15 m): ${r.report.before.pctFrames}% → ${r.report.after.pctFrames}% frame xuyên (${r.report.framesAdjusted} frame sửa; sâu tối đa trước ${r.report.before.maxDepthMm} mm). Clip nguồn thường xuyên 0% — xuyên tay/thân chủ yếu xuất hiện sau retarget lên nhân vật chibi (xem nút retarget ở bước 7).`);
});
$('cmu-fix-undo').addEventListener('click', () => {
  const last = history.pop();
  if (!last) return;
  solved = last.solved;
  fixes.push(`Hoàn lại: ${last.label}.`);
  renderFixInfo();
  refreshDerived();
  drawPreviewFrame();
  setButtons();
  toast(`Đã hoàn lại bước “${last.label}”.`);
});

// ---------- target upload (Mixamo .fbx / GLB) ----------
// Lỗi 4 (Fix2): retarget v4 cần rest pose của đích (translation +
// rotation từng xương + chiều cao hông). Với file .glb, đọc từ JSON chunk
// của GLB (targetRestFromGLBNodes); file .fbx chỉ dùng để kiểm map tên
// xương (retarget cần .glb — Tripo là GLB).
function glbJsonFromBuffer(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('không phải file GLB (magic glTF sai)');
  const jsonLen = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
}
// Mirrors normalizeBoneName (js/fbx-retarget-app.js:95-103): strip
// "mixamorig:" / "Modelmixamorig..." prefixes and the "|..." suffix.
function normalizeBoneName(name) {
  if (!name || typeof name !== 'string') return '';
  let n = name.split('\0')[0];
  n = n.split('|').pop();
  n = n.replace(/^Model(?=mixamorig:?)/, '').replace(/^mixamorig:?/, '');
  return n.trim();
}
$('cmu-target-pick').addEventListener('click', () => $('cmu-target-files').click());
$('cmu-target-files').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  clearError();
  targetFileName = file.name;
  $('cmu-target-info').textContent = `Đang đọc ${file.name}…`;
  try {
    const buf = await file.arrayBuffer();
    let names = [];
    if (/\.fbx$/i.test(file.name)) {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      const obj = new FBXLoader().parse(buf, '');
      obj.traverse((o) => { if (o.name) names.push(o.name); });
      targetGlbBuf = null; targetRest = null;
    } else {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      gltf.scene.traverse((o) => { if (o.name) names.push(o.name); });
      // Giữ ArrayBuffer + rest pose để nút retarget v4 ở dưới dùng.
      targetGlbBuf = buf;
      try {
        targetRest = targetRestFromGLBNodes(glbJsonFromBuffer(buf).nodes);
      } catch (e) {
        targetGlbBuf = null; targetRest = null;
        $('cmu-target-info').textContent = `Đọc rest pose từ ${file.name} lỗi: ${e.message || e} — retarget lên Tripo cần file .glb có đủ 65 xương mixamorig:*.`;
        setButtons();
        return;
      }
    }
    targetBoneNames = [...new Set(names)];
    const norm = new Set(targetBoneNames.map(normalizeBoneName));
    let mapped = 0;
    const missing = [];
    for (const [cmu, mix] of Object.entries(CMU_TO_MIXAMO65)) {
      if (norm.has(mix)) mapped++;
      else missing.push(`${cmu} → ${mix}`);
    }
    const coverage = Math.round((mapped / Object.keys(CMU_TO_MIXAMO65).length) * 100);
    $('cmu-target-info').textContent =
      `File đích ${file.name}: ${targetBoneNames.length} tên xương · map CMU→Mixamo ${mapped}/28 (${coverage}%)`
      + (missing.length ? ` · thiếu: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` (+${missing.length - 5})` : ''}` : ' · đủ 28/28 khớp map.')
      + (targetRest ? ` · retarget v4 sẵn sàng (hông nghỉ ${targetRest.hipHeightM.toFixed(3)} m) — bấm nút “Retarget lên Tripo (v4)” ở dưới.`
        : ' · retarget lên Tripo cần file đích .glb (file .fbx chỉ dùng để kiểm map tên xương).');
    renderMap();
    refreshDerived();
  } catch (err) {
    showError('TARGET_READ', `Không đọc được file đích ${file.name}: ${err.message || err}`);
    $('cmu-target-info').textContent = 'Đọc file đích lỗi — xem thông báo trên.';
  }
  setButtons();
});

// ---------- map tên khớp retarget -> tên node THẬT trong scene đã load ----------
// BUG (team4, 2026-12-03): GLTFLoader đổi tên node khi load —
// PropertyBinding.sanitizeNodeName() xóa các ký tự dành riêng cho track
// binding (`[].:/`), nên `mixamorig:Hips` trong file GLB thành
// `mixamorigHips` trong gltf.scene. Track đặt tên `mixamorig:Hips.*` thì
// GLTFExporter.findNode không tìm thấy node nào → processAnimation trả
// null (MỘT track hỏng là hỏng cả clip) → file xuất ra `"animations": []`.
// Vì vậy track phải dùng đúng tên node trong scene đã load; khớp nào
// không tìm được thì bỏ track đó và báo rõ (không lặng lẽ, và không để
// một track hỏng kéo đổ cả clip).
function sceneBoneNameMap(scene) {
  const map = new Map();
  scene.traverse((o) => {
    if (!o.name) return;
    const bare = normalizeBoneName(o.name);
    if (bare && !map.has(bare)) map.set(bare, o.name);
  });
  return map;
}

// ---------- retarget v4 lên Tripo (Lỗi 4, Fix2) ----------
// Cùng luồng Node đã kiểm (79/64 full test frozen trên clip múa quyền
// 10 s): retargetRestAware (v2: W^T = W^S @ Q, giữ xoay-từ-nghỉ) →
// centerWristTwist → lockFeetTargetIK → alignHingeAxes (căn trục
// khuỷu/gối) → fixHandBodyPenetrationTarget. Xuất GLB bằng GLTFExporter.
// ⚠️ CHƯA kiểm trên trình duyệt thật: bước xuất GLB + AnimationClip
// trong trình duyệt chưa chạy thử — nếu lỗi, nút báo rõ và manifest ghi lại.
$('cmu-retarget-tripo').addEventListener('click', async () => {
  if (!solved || !targetGlbBuf || !targetRest || running) return;
  running = true; clearError(); setButtons();
  const setInfo = (msg) => { $('cmu-retarget-info').textContent = msg; };
  try {
    const preFix = $('cmu-retarget-prefix').checked;
    // Khóa chân + gỡ xuyên ở tầng NGUỒN trước khi retarget (chỉ áp cho
    // bản copy dùng để retarget — clip gốc + BVH tải về không đổi).
    let src = solved;
    if (preFix) {
      setInfo('Retarget v4: khóa chân + gỡ xuyên ở tầng nguồn trước…');
      const lk = lockFeetIK(src);
      const dp = fixHandBodyPenetration(lk.solved);
      src = dp.solved;
    }
    setInfo('Retarget v4: map CMU → Mixamo-65 + retarget rest-aware…');
    const mix = solvedToMixamo65Frames(src);
    const ret0 = retargetRestAware(mix, mix.joints, targetRest);
    const tw = centerWristTwist(ret0, targetRest);
    let ret = tw.retargeted;
    setInfo('Retarget v4: khóa chân IK ở không gian đích…');
    const lockT = lockFeetTargetIK(ret, targetRest);
    ret = lockT.retargeted;
    setInfo('Retarget v4: căn trục khuỷu/gối + gỡ xuyên tay/thân…');
    const hinge = alignHingeAxes(ret, targetRest);
    ret = hinge.retargeted;
    const penT = measureHandBodyPenetrationTarget(ret, { torsoRadiusM: 0.11, wristRadiusM: 0.03 });
    let depReport = null;
    if (penT.framesPenetrated > 0) {
      const depT = fixHandBodyPenetrationTarget(ret, targetRest, { torsoRadiusM: 0.11, wristRadiusM: 0.03, marginM: 0.02 });
      depReport = depT.report;
      ret = depT.retargeted;
    }
    retargetedClip = ret;
    retargetReport = {
      method: 'rest-aware-v2 + centerWristTwist + lockFeetTargetIK + alignHingeAxes + fixHandBodyPenetrationTarget',
      targetFile: targetFileName,
      rootScale: ret0.report.rootScale,
      frames: ret.frames.length,
      preFixSource: preFix,
      wristTwist: tw.report,
      footLockTarget: lockT.report,
      hinges: hinge.report,
      penetrationTargetBefore: penT,
      penetrationTargetFix: depReport,
      browserTested: false,
      note: 'Cùng code Node đã kiểm (79/64 full test frozen, clip múa quyền 10 s) nhưng bước xuất GLB bằng GLTFExporter trong trình duyệt CHƯA chạy thử — nếu file xuất ra lỗi, báo lại để sửa.',
    };
    // Xuất GLB: gắn clip retarget vào model đích rồi dùng GLTFExporter.
    setInfo('Retarget v4: đang xuất GLB (model đích + clip retarget)…');
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(targetGlbBuf, '');
    // Tên node THẬT trong scene đã load (GLTFLoader đã strip ':' khỏi
    // `mixamorig:*` — xem sceneBoneNameMap). Track PHẢI dùng tên này,
    // không dùng tên khớp retarget (`mixamorig:Hips`) — tên đó không
    // khớp node nào trong scene nên GLTFExporter bỏ cả clip.
    const sceneNames = sceneBoneNameMap(gltf.scene);
    const missingSceneJoints = [];
    const sceneNameFor = (jointName) => {
      const n = sceneNames.get(normalizeBoneName(jointName));
      if (!n) missingSceneJoints.push(jointName);
      return n;
    };
    const hipsSceneName = sceneNameFor('mixamorig:Hips');
    if (!hipsSceneName) {
      throw new Error('Retarget xuất GLB: không tìm thấy node Hips trong model đích đã load'
        + ` (tên scene: ${[...sceneNames.values()].slice(0, 5).join(', ')}…) — không xuất được root motion.`);
    }
    const times = ret.frames.map((f) => f.time);
    const tracks = [];
    const posArr = new Float32Array(ret.frames.length * 3);
    ret.frames.forEach((f, i) => {
      posArr[i * 3] = f.rootPos[0]; posArr[i * 3 + 1] = f.rootPos[1]; posArr[i * 3 + 2] = f.rootPos[2];
    });
    tracks.push(new THREE.VectorKeyframeTrack(`${hipsSceneName}.position`, times, posArr));
    for (const j of ret.joints) {
      const sceneName = sceneNameFor(j.name);
      if (!sceneName) continue; // bỏ track khớp không có node thật (1 track hỏng sẽ kéo đổ cả clip)
      const arr = new Float32Array(ret.frames.length * 4);
      ret.frames.forEach((f, i) => {
        const q = (f.quats && f.quats[j.name]) || [0, 0, 0, 1];
        arr[i * 4] = q[0]; arr[i * 4 + 1] = q[1]; arr[i * 4 + 2] = q[2]; arr[i * 4 + 3] = q[3];
      });
      tracks.push(new THREE.QuaternionKeyframeTrack(`${sceneName}.quaternion`, times, arr));
    }
    const clip = new THREE.AnimationClip(clipBase(), -1, tracks);
    const blob = await new Promise((resolve, reject) => {
      new GLTFExporter().parse(gltf.scene,
        (r) => resolve(new Blob([r], { type: 'model/gltf-binary' })),
        (e) => reject(new Error(`GLTFExporter lỗi: ${e && e.message ? e.message : e}`)),
        { binary: true, animations: [clip] });
    });
    // Kiểm sau xuất (chống lỗi câm): file phải có đúng 1 animation với
    // đủ số channel = số track; nếu không, báo lỗi thay vì tải file hỏng.
    const outJson = glbJsonFromBuffer(await blob.arrayBuffer());
    const outAnim = (outJson.animations || [])[0];
    const outCh = outAnim ? outAnim.channels.length : 0;
    if (!outAnim || outCh !== tracks.length) {
      throw new Error(`Retarget xuất GLB: GLTFExporter chỉ ghi ${outCh}/${tracks.length} track vào animation`
        + (missingSceneJoints.length ? ` — khớp không có node thật trong scene: ${missingSceneJoints.join(', ')}` : ' — xem console (THREE.GLTFExporter warning)')
        + ' — chưa tải file.');
    }
    retargetReport.exportTracks = tracks.length;
    retargetReport.exportMissingSceneJoints = missingSceneJoints;
    const outName = `${clipBase()}-tripo-retarget.glb`;
    downloadBlob(blob, outName);
    const hAfter = hinge.report.after;
    const missingNote = missingSceneJoints.length
      ? ` Cảnh báo: ${missingSceneJoints.length} khớp không có node thật trong scene nên không có track: ${missingSceneJoints.slice(0, 5).join(', ')}${missingSceneJoints.length > 5 ? ` (+${missingSceneJoints.length - 5})` : ''}.`
      : '';
    setInfo(`Retarget v4 xong — đã tải ${outName} (${(blob.size / 1048576).toFixed(2)} MB, ${ret.frames.length} frame, ${tracks.length} track). Hinge hyper sau căn: khuỷu L ${hAfter['khuỷu L'].hyper}° · khuỷu R ${hAfter['khuỷu R'].hyper}° · gối L ${hAfter['gối L'].hyper}° · gối R ${hAfter['gối R'].hyper}° (0° = hết gập ngược). Xuyên tay/thân (capsule) sau gỡ: ${depReport ? depReport.after.pctFrames : penT.pctFrames}%.${missingNote}`);
    toast(`Đã tải ${outName} — mở trong Studio để xem clip retarget trên nhân vật đích.`);
    refreshDerived();
  } catch (e) {
    showError('RETARGET', `Retarget lên Tripo lỗi: ${e.message || e}`);
    setInfo(`Retarget lỗi: ${e.message || e} — thử lại hoặc báo lại (bước xuất GLB trong trình duyệt chưa kiểm thật).`);
  } finally {
    running = false;
    setButtons();
  }
});

// ---------- downloads ----------
$('cmu-dl-bvh-cmu').addEventListener('click', () => {
  if (!solved || !cmuBvh) return;
  const names = cmuFileNames(clipBase(), solved.fps, settings().unit);
  downloadText(cmuBvh.text, names.cmuBvh, 'text/plain');
});
$('cmu-dl-bvh-mixamo').addEventListener('click', () => {
  if (!solved || !mixBvh) return;
  const names = cmuFileNames(clipBase(), solved.fps, settings().unit);
  downloadText(mixBvh.text, names.mixamoBvh, 'text/plain');
});
$('cmu-dl-glb').addEventListener('click', async () => {
  if (!solved) return;
  const btn = $('cmu-dl-glb');
  btn.disabled = true;
  toast('Đang xuất GLB (skeleton + clip)…');
  try {
    const names = cmuFileNames(clipBase(), solved.fps, settings().unit);
    const blob = await exportSolvedGLB(solved, clipBase(), THREE, GLTFExporter);
    downloadBlob(blob, names.glb);
    toast(`Đã tải ${names.glb} (${(blob.size / 1048576).toFixed(2)} MB).`);
  } catch (e) {
    showError('GLB_EXPORT', `Xuất GLB lỗi: ${e.message || e} — thử lại khi máy bớt tải (từng timeout 300 s khi máy quá tải).`);
  } finally { setButtons(); }
});
$('cmu-dl-report').addEventListener('click', () => {
  if (!manifest) return;
  const names = cmuFileNames(clipBase(), solved.fps, settings().unit);
  downloadText(JSON.stringify(manifest, null, 2), names.report, 'application/json');
});
$('cmu-dl-json').addEventListener('click', () => {
  if (!landmarkFrames.length) return;
  const names = cmuFileNames(clipBase(), solved ? solved.fps : settings().fps, settings().unit);
  downloadText(JSON.stringify({
    name: clipBase(), fps: settings().fps,
    frames: landmarkFrames.map((f) => ({
      time: f.time,
      world: f.world.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]),
      image: f.image ? f.image.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]) : null,
    })),
  }, null, 2), names.landmarks, 'application/json');
});
$('cmu-dl-script').addEventListener('click', async () => {
  try {
    const res = await fetch('../py/fbx_writer.py');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    downloadText(text, 'fbx_writer.py', 'text/x-python');
  } catch (e) {
    showError('SCRIPT_FETCH', `Không tải được py/fbx_writer.py: ${e.message || e}`);
  }
});

// ---------- FBX Mixamo via Pyodide ----------
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`không tải được ${src}`));
    document.head.appendChild(s);
  });
}
async function ensurePyodide(progress) {
  if (pyodide) return pyodide;
  const PYODIDE_BASE = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
  if (progress) progress('Đang tải Pyodide (CDN)…');
  await loadScript(`${PYODIDE_BASE}pyodide.js`);
  pyodide = await window.loadPyodide({ indexURL: PYODIDE_BASE });
  if (progress) progress('Đang tải numpy (Pyodide)…');
  await pyodide.loadPackage('numpy');
  const res = await fetch('../py/fbx_writer.py');
  if (!res.ok) throw new Error(`không tải được py/fbx_writer.py (HTTP ${res.status})`);
  pyodide.FS.writeFile('/fbx_writer.py', await res.text());
  return pyodide;
}
// ---------- FBX qua Pyodide: Mixamo-65 + UniRig-34 (chung 1 hàm) ----------
async function runFbxExport(skeleton) {
  if (!solved || pyodideLoading) return;
  const isUnirig = skeleton === 'unirig34';
  const label = isUnirig ? 'UniRig' : 'Mixamo';
  const statusEl = isUnirig ? $('cmu-fbx-unirig-status') : $('cmu-fbx-status');
  pyodideLoading = true;
  setButtons();
  const setFbx = (msg) => { statusEl.textContent = msg; };
  try {
    setFbx(`FBX ${label}: đang tải Pyodide + numpy (lần đầu ~10–20 MB, cần mạng)…`);
    const py = await ensurePyodide(setFbx);
    setFbx(`FBX ${label}: đang chạy fbx_writer.py (khung ${isUnirig ? 'UniRig-34' : 'Mixamo-65'})…`);
    // Payload: rest offsets (m) + Euler XYZ (deg) + root positions (m).
    const restOffs = {};
    const posOf = new Map(solved.joints.map((j) => [j.name, j.position]));
    for (const j of solved.joints) {
      if (!j.parent) continue;
      const a = posOf.get(j.parent), b = posOf.get(j.name);
      restOffs[`${j.parent}>${j.name}`] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    }
    const euler = {};
    for (const j of solved.joints.map((x) => x.name)) {
      euler[j] = solved.frames.map((f) => [...(f.rotations[j] || [0, 0, 0])]);
    }
    const rootPos = solved.frames.map((f) => [...f.rootPos]);
    py.FS.writeFile('/payload.json', JSON.stringify({
      restOffs, euler, rootPos,
      nFrames: solved.frames.length, fps: solved.fps, name: clipBase(),
      swapSides: unirigSwapSides,
    }));
    const pyCode = isUnirig ? `
import json, sys
sys.path.insert(0, '/')
import numpy as np
from fbx_writer import cmu_to_unirig34, write_fbx
p = json.load(open('/payload.json'))
rest_offs = {tuple(k.split('>')): np.array(v, dtype=float) for k, v in p['restOffs'].items()}
euler = {k: np.array(v, dtype=float) for k, v in p['euler'].items()}
root_pos = np.array(p['rootPos'], dtype=float)
uni_rest, uni_euler = cmu_to_unirig34(rest_offs, euler, swap_sides=p.get('swapSides', False))
write_fbx('/out_unirig34.fbx', uni_rest, uni_euler, root_pos, p['nFrames'], p['fps'], name=p['name'], skeleton='unirig34')
` : `
import json, sys
sys.path.insert(0, '/')
import numpy as np
from fbx_writer import cmu_to_mixamo65, write_fbx
p = json.load(open('/payload.json'))
rest_offs = {tuple(k.split('>')): np.array(v, dtype=float) for k, v in p['restOffs'].items()}
euler = {k: np.array(v, dtype=float) for k, v in p['euler'].items()}
root_pos = np.array(p['rootPos'], dtype=float)
mix_rest, mix_euler = cmu_to_mixamo65(rest_offs, euler)
write_fbx('/out_mixamo65.fbx', mix_rest, mix_euler, root_pos, p['nFrames'], p['fps'], name=p['name'], skeleton='mixamo65')
`;
    await py.runPythonAsync(pyCode);
    const outFile = isUnirig ? '/out_unirig34.fbx' : '/out_mixamo65.fbx';
    const bytes = py.FS.readFile(outFile);
    const names = cmuFileNames(clipBase(), solved.fps, settings().unit);
    const fileName = isUnirig ? names.unirigFbx : names.mixamoFbx;
    downloadBlob(new Blob([bytes], { type: 'application/octet-stream' }), fileName);
    const done = isUnirig
      ? { status: 'pyodide-ok', note: `Pyodide 0.26.4 + numpy, ${bytes.length} byte, 34 xương bone_0…bone_33, 105 curve${unirigSwapSides ? ', đã đổi bên A ↔ B' : ''}.` }
      : { status: 'pyodide-ok', note: `Pyodide 0.26.4 + numpy, ${bytes.length} byte, FBX 7.4 binary — Blender nhập được, 65 khớp mixamorig:*, 198 curve.` };
    if (isUnirig) {
      fbxUnirigStatus = done;
      if (manifest) { manifest.fbxUnirig = fbxUnirigStatus; }
    } else {
      fbxStatus = done;
      if (manifest) { manifest.fbxMixamo = fbxStatus; }
    }
    setFbx(`FBX ${label}: xong — đã tải ${fileName} (${(bytes.length / 1024).toFixed(0)} KB, ${done.note.split(', ').slice(1).join(', ')}, chạy bằng Pyodide trong trình duyệt).`);
    toast(`Đã tải FBX ${label}.`);
  } catch (e) {
    const failed = { status: 'pyodide-failed', note: String((e && e.message) || e) };
    if (isUnirig) {
      fbxUnirigStatus = failed;
      if (manifest) { manifest.fbxUnirig = fbxUnirigStatus; }
    } else {
      fbxStatus = failed;
      if (manifest) { manifest.fbxMixamo = fbxStatus; }
    }
    setFbx(`FBX ${label}: KHÔNG chạy được qua Pyodide trong trình duyệt này — ${failed.note}. `
      + 'Đây KHÔNG phải nút bấm-là-có: dùng nút “Tải script fbx_writer.py” + chạy offline bằng Python '
      + `(python3 fbx_writer.py với file BVH ${label}), hoặc mở BVH ${label} trong Blender rồi Export FBX.`);
    showError('FBX_PYODIDE', `Pyodide/FBX ${label} lỗi: ${failed.note}`);
  } finally {
    pyodideLoading = false;
    setButtons();
  }
}
$('cmu-dl-fbx').addEventListener('click', () => runFbxExport('mixamo65'));
$('cmu-dl-fbx-unirig').addEventListener('click', () => runFbxExport('unirig34'));
// Nút tải BVH UniRig (bước 9) + checkbox đổi bên UniRig (bước 7).
$('cmu-dl-bvh-unirig').addEventListener('click', () => {
  if (!solved || !unirigBvh) return;
  const names = cmuFileNames(clipBase(), solved.fps, settings().unit);
  downloadText(unirigBvh.text, names.unirigBvh, 'text/plain');
});
$('cmu-unirig-swap').addEventListener('change', (e) => {
  unirigSwapSides = !!e.target.checked;
  renderMap();
  if (solved) refreshDerived();
});

// ---------- init ----------
try {
  initPreview();
} catch (e) {
  // Máy không có WebGL: trang vẫn chạy đủ (trích/solve/tải), chỉ mất xem trước 3D.
  const cv = $('cmu-preview');
  if (cv) cv.outerHTML = '<p class="warn">Xem trước 3D không mở được trên máy này (WebGL không khả dụng) — trích/solve/tải vẫn chạy bình thường.</p>';
}
renderGate();
renderMap();
setButtons();
