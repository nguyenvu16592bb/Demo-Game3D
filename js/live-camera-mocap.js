// live-camera-mocap.js — browser glue for tools/live-camera-mocap.html.
// Reuses (import — never re-implements):
//   js/mediapipe-capture.js — startCameraCapture (real webcam: getUserMedia
//     + VIDEO-mode landmarker loop) + loadPoseLandmarker (fake-camera mode:
//     model download with % + Cache Storage, GPU->CPU fallback).
//   js/mediapipe-map.js — mediapipeToCharacterSpace, POSE_MODEL_URL.
//   js/videomocap-utils.js — classifyVideoError, nextDetectTimestamp.
//   js/autogen-progress.js — ProgressBar / runSteps (real % + ETA + Hủy).
//   js/video-to-bvh-solve.js — solveClip (CMU 31 joints, One Euro +
//     Savitzky-Golay fingers only, same LIMITS as solve_clip.py),
//     solvedToBVH, exportSolvedGLB, drawPoseSkeleton,
//     describeCameraError, buildStudioTransfer, VIDEOMOCAP_CLIP_KEY.
//   js/live-camera-mocap-core.js — pure record/audit/filename helpers.
// No FBX is written in the browser (no FBX writer exists): the route is
// BVH -> fbx_writer.py (~/workspace/monster-mocap/fbx_writer.py).
// The camera stream / video file never leaves the device; nothing is
// uploaded. Fake-camera mode (a video file stepped as the camera) exists
// ONLY so the page can be verified on a machine with no webcam / on
// SwiftShader where one detect takes seconds — on a real machine use the
// webcam. In fake mode the "recorded seconds" are VIDEO seconds, not wall
// seconds (each sampled frame is seeked + detected + drawn before the
// next one, so wall time is much longer on a slow GPU).

import { startCameraCapture, loadPoseLandmarker } from './mediapipe-capture.js';
import { mediapipeToCharacterSpace, POSE_MODEL_URL } from './mediapipe-map.js';
import { classifyVideoError, nextDetectTimestamp } from './videomocap-utils.js';
import { ProgressBar, runSteps, formatDuration } from './autogen-progress.js';
import {
  solveClip, solvedToBVH, exportSolvedGLB, drawPoseSkeleton,
  describeCameraError, buildStudioTransfer, VIDEOMOCAP_CLIP_KEY,
} from './video-to-bvh-solve.js';
import {
  createRecordSession, recordingProgress, auditFlagRows,
  safeClipName, clipFileNames,
} from './live-camera-mocap-core.js';

const $ = (id) => document.getElementById(id);
const CAPTURE_FPS = 5; // fake-camera sampling rate (video seconds)

const session = createRecordSession();
let source = 'camera'; // 'camera' | 'fake'
let cameraCtl = null; // startCameraCapture controller
let landmarker = null; // fake-mode landmarker
let fakeFile = null;
let fakeObjectUrl = null;
let fakeRecording = false; // fake-mode record loop running
let fakeStopRequested = false;
let recordedFrames = []; // [{time, world, image}] after stop
let solved = null;
let lastBVH = null; // {text, name} — kept for the probe + re-download
let lastGLBBytes = 0;
let overlayDrawn = 0; // frames drawn on the overlay canvas
let reviewTimer = null;
let reviewIndex = 0;
let modelInfo = '';

const bar = new ProgressBar($('lcm-progress'), {
  cancellable: false,
  label: '',
  texts: {
    cancelBtn: 'Hủy', running: (d) => `Đang chạy ${d}`,
    done: (d) => `Xong trong ${d}`, stopped: (d) => `Dừng sau ${d}`,
    cancelledLabel: 'Đã hủy', cancelledAfter: (d) => `Đã hủy sau ${d}`,
    almostDone: 'Sắp xong', remaining: (d) => `còn ~${d} (ước tính)`,
  },
});

function toast(msg) { $('lcm-status').textContent = msg; }
function showError(code, msg) {
  const el = $('lcm-error');
  el.hidden = false;
  el.textContent = `[${code}] ${msg}`;
}
function clearError() { const el = $('lcm-error'); el.hidden = true; el.textContent = ''; }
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
function setButtons() {
  const hasFrames = recordedFrames.length >= 2;
  $('lcm-start-rec').disabled = !((source === 'camera' && cameraCtl) || (source === 'fake' && fakeFile)) || session.recording || fakeRecording;
  $('lcm-stop-rec').disabled = !session.recording && !fakeRecording;
  $('lcm-solve').disabled = !hasFrames || !!solved;
  $('lcm-play').disabled = !hasFrames;
  $('lcm-scrub').disabled = !hasFrames;
  $('lcm-export-bvh').disabled = !solved;
  $('lcm-export-glb').disabled = !solved;
  $('lcm-export-json').disabled = !hasFrames;
  $('lcm-to-studio').disabled = !hasFrames;
  $('lcm-stop-camera').disabled = !cameraCtl && !landmarker;
}

// ---------- overlay ----------
function fitCanvas() {
  const video = $('lcm-video');
  const canvas = $('lcm-canvas');
  const w = video.videoWidth || video.clientWidth || 640;
  const h = video.videoHeight || video.clientHeight || 360;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}
function drawOverlay(imageLandmarks) {
  fitCanvas();
  const canvas = $('lcm-canvas');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (drawPoseSkeleton(ctx, imageLandmarks, canvas.width, canvas.height)) overlayDrawn++;
}
function onPoseFrame(frame) {
  drawOverlay(frame.image);
  if (session.recording) {
    session.addFrame(frame);
    const rec = session.frameCount;
    $('lcm-rec-info').textContent = `Đang ghi: ${rec} khung · ${frame.time.toFixed(1)} s`;
  }
}

// ---------- real camera ----------
async function startCamera() {
  clearError();
  source = 'camera';
  toast('Đang xin quyền camera…');
  bar.start(1, 'Xin quyền camera');
  try {
    cameraCtl = await startCameraCapture($('lcm-video'), onPoseFrame);
    bar.complete('Camera đã bật');
    toast('Camera đã bật — skeleton hiện trực tiếp trên video. Bấm "Bắt đầu ghi" để ghi clip.');
    $('lcm-source-info').textContent = 'Nguồn: webcam thật (MediaPipe Pose Landmarker VIDEO mode).';
  } catch (err) {
    bar.fail('Không mở được camera');
    const d = describeCameraError(err);
    showError(d.code, d.message);
    toast('Không mở được camera — xem hướng dẫn trong ô đỏ bên dưới, hoặc dùng chế độ video giả làm camera.');
    cameraCtl = null;
  }
  setButtons();
}
function stopCamera() {
  if (cameraCtl) { try { cameraCtl.stop(); } catch (_) { /* already stopped */ } cameraCtl = null; }
  if (landmarker) { try { landmarker.close(); } catch (_) { /* already closed */ } landmarker = null; }
  toast('Đã tắt camera.');
  setButtons();
}

// ---------- fake camera (video file stepped as the camera) ----------
function onFakeFile(file) {
  if (!file) return;
  if (!/video\/(mp4|webm)/.test(file.type || '') && !/\.mp4$|\.webm$/i.test(file.name)) {
    showError('VIDEO_DECODE', `File "${file.name}" không phải video mp4/webm.`);
    return;
  }
  clearError();
  fakeFile = file;
  if (fakeObjectUrl) URL.revokeObjectURL(fakeObjectUrl);
  fakeObjectUrl = URL.createObjectURL(file);
  const video = $('lcm-video');
  video.srcObject = null;
  video.src = fakeObjectUrl;
  video.muted = true;
  video.playsInline = true;
  source = 'fake';
  toast(`Đã chọn video giả làm camera: ${file.name} — bấm "Xem thử 1 khung" để kiểm skeleton, hoặc "Bắt đầu ghi".`);
  $('lcm-source-info').textContent = 'Nguồn: VIDEO GIẢ LÀM CAMERA (chỉ để kiểm chứng khi không có webcam — trên máy thật dùng webcam).';
  setButtons();
}
async function ensureFakeLandmarker() {
  if (landmarker) return landmarker;
  const model = $('lcm-model').value || 'lite';
  bar.start(100, 'Đang tải model pose…');
  landmarker = await loadPoseLandmarker({
    model,
    onModelProgress: (frac) => { if (frac != null) bar.setProgress(Math.round(frac * 100), 100, 'Đang tải model pose…'); },
  });
  const info = landmarker.__videomocapInfo;
  modelInfo = info ? `${info.model} · ${info.delegate} · ${info.fromCache ? 'từ Cache Storage' : 'vừa tải'} · ${(info.bytes / 1048576).toFixed(1)} MB` : model;
  bar.complete(`Model pose đã sẵn sàng (${modelInfo})`);
  $('lcm-source-info').textContent = `Nguồn: VIDEO GIẢ LÀM CAMERA · model ${modelInfo}.`;
  return landmarker;
}
function seekVideo(video, t) {
  return new Promise((resolve, reject) => {
    const target = Math.min(t, Math.max(0, video.duration - 0.01));
    if (Math.abs(video.currentTime - target) < 0.001) return resolve();
    const to = setTimeout(() => { video.removeEventListener('seeked', onOk); reject(new Error('seek timeout')); }, 10000);
    const onOk = () => { clearTimeout(to); video.removeEventListener('seeked', onOk); resolve(); };
    video.addEventListener('seeked', onOk);
    video.currentTime = target;
  });
}
async function previewOneFrame() {
  clearError();
  const video = $('lcm-video');
  if (!fakeFile || !video.duration) { showError('VIDEO_DECODE', 'Chưa chọn video giả làm camera.'); return; }
  try {
    const lm = await ensureFakeLandmarker();
    await seekVideo(video, Math.min(1, video.duration / 2));
    const res = lm.detectForVideo(video, nextDetectTimestamp());
    if (res.landmarks && res.landmarks.length) {
      drawOverlay(res.landmarks[0]);
      toast(`Đã thấy người ở ${video.currentTime.toFixed(2)} s — skeleton đã vẽ lên video (model ${modelInfo}).`);
    } else {
      showError('NO_POSE', `Không thấy người ở khung ${video.currentTime.toFixed(2)} s (thử tua video tới đoạn có người rồi bấm lại).`);
    }
  } catch (err) {
    const c = classifyVideoError(err);
    showError(c.code, err.message || c.detail);
  }
  setButtons();
}
async function recordFake() {
  clearError();
  const video = $('lcm-video');
  if (!fakeFile || !video.duration) { showError('VIDEO_DECODE', 'Chưa chọn video giả làm camera.'); return; }
  try {
    const lm = await ensureFakeLandmarker();
    session.reset();
    recordedFrames = [];
    solved = null;
    session.start();
    fakeRecording = true;
    fakeStopRequested = false;
    setButtons();
    toast('Đang ghi từ video giả làm camera… (mỗi khung trích xong mới sang khung sau — trên GPU phần mềm sẽ chậm, xem số khung tăng dần bên dưới).');
    const step = 1 / CAPTURE_FPS;
    for (let t = 0; t < video.duration && !fakeStopRequested; t += step) {
      await seekVideo(video, t);
      if (fakeStopRequested) break;
      const res = lm.detectForVideo(video, nextDetectTimestamp());
      if (res.worldLandmarks && res.worldLandmarks.length && res.landmarks && res.landmarks.length) {
        onPoseFrame({ time: t, world: mediapipeToCharacterSpace(res.worldLandmarks[0]), image: res.landmarks[0] });
      }
      $('lcm-rec-info').textContent = `Đang ghi: ${session.frameCount} khung · video ${t.toFixed(1)} / ${video.duration.toFixed(1)} s (${Math.round(recordingProgress(t, video.duration))}%)`;
    }
  } catch (err) {
    const c = classifyVideoError(err);
    showError(c.code, err.message || c.detail);
  } finally {
    fakeRecording = false;
    finishRecording();
  }
}
function startRecording() {
  clearError();
  if (source === 'fake') { recordFake(); return; }
  if (!cameraCtl) { showError('CAMERA_NOT_STARTED', 'Chưa bật camera — bấm "Bật camera" trước.'); return; }
  session.reset();
  recordedFrames = [];
  solved = null;
  session.start();
  toast('Đang ghi… bấm "Dừng ghi" để kết thúc clip.');
  setButtons();
}
function stopRecording() {
  if (source === 'fake') { fakeStopRequested = true; return; }
  if (!session.recording) return;
  finishRecording();
}
function finishRecording() {
  let info = null;
  try { info = session.stop(); } catch (_) { /* not recording */ }
  recordedFrames = info ? info.frames : recordedFrames;
  if (recordedFrames.length >= 2) {
    toast(`Đã ghi ${recordedFrames.length} khung · dài ${session.duration.toFixed(2)} s — bấm "Giải clip + kiểm khớp" rồi xem lại.`);
  } else {
    showError('TOO_FEW_FRAMES', `Chỉ ghi được ${recordedFrames.length} khung — cần ít nhất 2 khung mới giải được clip (người phải ở trong khung hình, thử ghi lâu hơn).`);
  }
  $('lcm-rec-info').textContent = recordedFrames.length ? `Đã ghi: ${recordedFrames.length} khung · ${session.duration.toFixed(2)} s` : '';
  $('lcm-scrub').max = Math.max(0, recordedFrames.length - 1);
  $('lcm-scrub').value = 0;
  setButtons();
}

// ---------- review playback ----------
function drawReviewFrame(i) {
  const f = recordedFrames[i];
  if (!f) return;
  reviewIndex = i;
  drawOverlay(f.image);
  $('lcm-review-info').textContent = `Khung ${i + 1}/${recordedFrames.length} · t=${f.time.toFixed(2)} s`;
  $('lcm-scrub').value = i;
}
function playReview() {
  if (!recordedFrames.length) return;
  stopReviewTimer();
  const dt = recordedFrames.length > 1
    ? Math.max(50, ((recordedFrames[recordedFrames.length - 1].time - recordedFrames[0].time) / (recordedFrames.length - 1)) * 1000)
    : 200;
  let i = 0;
  drawReviewFrame(0);
  reviewTimer = setInterval(() => {
    i++;
    if (i >= recordedFrames.length) { stopReviewTimer(); toast('Đã phát hết clip đã ghi.'); return; }
    drawReviewFrame(i);
  }, dt);
  $('lcm-play').textContent = '⏸ Dừng xem lại';
  $('lcm-play').onclick = () => { stopReviewTimer(); $('lcm-play').textContent = '▶ Xem lại clip đã ghi'; $('lcm-play').onclick = playReview; };
}
function stopReviewTimer() { if (reviewTimer) { clearInterval(reviewTimer); reviewTimer = null; } }

// ---------- solve + audit ----------
function renderAudit() {
  const wrap = $('lcm-audit');
  if (!solved) { wrap.innerHTML = '<p class="note">Chưa có clip đã giải.</p>'; return; }
  const rows = auditFlagRows(solved.audit);
  const flagged = rows.filter((r) => r.flagCount > 0);
  wrap.innerHTML = `
    <p>Clip <b>${solved.name}</b> · ${solved.frames.length} khung · ${solved.duration.toFixed(2)} s · cao ước tính ${solved.stats.estimated_height_m} m · presence TB ${solved.stats.mean_presence} · cờ kiểm: <b>${solved.audit.flagCount}</b> (khớp ngoài giới hạn) · frame ngoại lệ đã nội suy: ${solved.stats.outlier_frames_dropped}.</p>
    <p class="note">Cờ chỉ BÁO, không tự sửa — khớp gập sâu thật (ví dụ ngồi xổm) vẫn bị cờ nhưng là chuyển động thật.</p>
    <div class="table-wrap"><table><thead><tr><th>Khớp</th><th>Min°</th><th>Max°</th><th>TB°</th><th>Giới hạn°</th><th>Cờ</th><th>Khung tệ nhất</th></tr></thead>
    <tbody>${rows.map((r) => `<tr${r.flagCount ? ' class="flagged"' : ''}><td>${r.joint}</td><td>${r.min ?? '—'}</td><td>${r.max ?? '—'}</td><td>${r.mean ?? '—'}</td><td>${r.limit ? `${r.limit[0]}–${r.limit[1]}` : '—'}</td><td>${r.flagCount || '0'}</td><td>${r.worstFrame != null ? `#${r.worstFrame} (${r.worstValue}°)` : '—'}</td></tr>`).join('')}</tbody></table></div>
    ${flagged.length ? `<p class="note">Khớp bị cờ: ${flagged.map((r) => `${r.joint} ×${r.flagCount}`).join(', ')}.</p>` : '<p class="note">Không khớp nào ngoài giới hạn.</p>'}`;
}
async function solveRecorded() {
  clearError();
  if (recordedFrames.length < 2) { showError('TOO_FEW_FRAMES', 'Chưa đủ khung để giải clip.'); return; }
  const name = safeClipName($('lcm-clip-name').value || 'live-clip');
  const fps = Math.max(1, Math.min(60, Math.round((recordedFrames.length - 1) / Math.max(0.001, recordedFrames[recordedFrames.length - 1].time - recordedFrames[0].time)) || CAPTURE_FPS));
  const res = await runSteps([
    { label: 'Giải clip 31 khớp (One Euro + Savitzky-Golay ngón)', run: async () => { solved = solveClip(recordedFrames, { name, fps }); } },
    { label: 'Vẽ bảng kiểm khớp', run: async () => { renderAudit(); } },
  ], { bar, signal: bar.signal });
  if (res.error) { showError('SOLVE_FAILED', res.error.message || String(res.error)); return; }
  bar.complete('Đã giải xong clip');
  toast(`Đã giải xong: ${solved.frames.length} khung · ${solved.audit.flagCount} cờ kiểm — giờ xuất được BVH/GLB.`);
  setButtons();
}

// ---------- exports ----------
function exportBVH() {
  if (!solved) return;
  const out = solvedToBVH(solved);
  lastBVH = { text: out.text, name: solved.name };
  downloadText(out.text, clipFileNames(solved.name).bvh, 'text/plain');
  toast(`Đã tải ${clipFileNames(solved.name).bvh} — ${out.joints} khớp · ${out.frames} khung · ${out.channels} kênh.`);
}
async function exportGLB() {
  if (!solved) return;
  try {
    toast('Đang xuất GLB (skeleton + animation, không kèm mesh)…');
    const THREE = await import('three');
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
    const blob = await exportSolvedGLB(solved, solved.name, THREE, GLTFExporter);
    lastGLBBytes = blob.size;
    downloadBlob(blob, clipFileNames(solved.name).glb);
    toast(`Đã tải ${clipFileNames(solved.name).glb} — ${(blob.size / 1024).toFixed(1)} KB.`);
  } catch (err) {
    showError('GLB_FAILED', `Không xuất được GLB: ${err.message}`);
  }
}
function exportJSON() {
  if (!recordedFrames.length) return;
  const name = safeClipName($('lcm-clip-name').value || 'live-clip');
  const data = {
    version: 1, kind: 'live-camera-landmarks', name,
    frames: recordedFrames.map((f) => ({
      time: f.time,
      world: f.world.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]),
      image: f.image ? f.image.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]) : null,
    })),
  };
  downloadText(JSON.stringify(data), clipFileNames(name).json, 'application/json');
  toast(`Đã tải ${clipFileNames(name).json} — ${recordedFrames.length} khung landmarks thô.`);
}
function sendToStudio() {
  if (!recordedFrames.length) return;
  const name = safeClipName($('lcm-clip-name').value || 'live-clip');
  const fps = solved ? solved.fps : CAPTURE_FPS;
  const payload = buildStudioTransfer({ name, fps, landmarkFrames: recordedFrames, solved });
  try {
    sessionStorage.setItem(VIDEOMOCAP_CLIP_KEY, JSON.stringify(payload));
  } catch (err) {
    showError('STUDIO_TRANSFER_FAILED', `Không ghi được clip vào sessionStorage: ${err.message}`);
    return;
  }
  toast(`Đã chuyển clip "${name}" (${recordedFrames.length} khung) sang Video Mocap Studio qua sessionStorage — đang mở Studio…`);
  window.open('video-mocap-studio.html', '_blank');
}

// ---------- wiring ----------
$('lcm-start-camera').addEventListener('click', startCamera);
$('lcm-stop-camera').addEventListener('click', stopCamera);
$('lcm-fake-file').addEventListener('change', (e) => onFakeFile(e.target.files[0]));
$('lcm-preview-frame').addEventListener('click', previewOneFrame);
$('lcm-start-rec').addEventListener('click', startRecording);
$('lcm-stop-rec').addEventListener('click', stopRecording);
$('lcm-play').addEventListener('click', playReview);
$('lcm-scrub').addEventListener('input', (e) => { stopReviewTimer(); drawReviewFrame(Number(e.target.value)); });
$('lcm-solve').addEventListener('click', solveRecorded);
$('lcm-export-bvh').addEventListener('click', exportBVH);
$('lcm-export-glb').addEventListener('click', exportGLB);
$('lcm-export-json').addEventListener('click', exportJSON);
$('lcm-to-studio').addEventListener('click', sendToStudio);
$('lcm-model').addEventListener('change', () => { if (landmarker) { try { landmarker.close(); } catch (_) { /* already closed */ } } landmarker = null; });
$('lcm-clip-name').value = 'live-clip';
$('lcm-model-info').textContent = `Model pose: ${POSE_MODEL_URL} (tải lần đầu cần mạng, rồi lưu Cache Storage).`;
setButtons();
renderAudit();

// Probe hook (headless Chromium verification only): state + last exports.
window.__liveCameraMocap = {
  getState: () => ({
    source,
    cameraOn: !!cameraCtl,
    recording: session.recording || fakeRecording,
    recordingFrames: session.frameCount,
    recordedFrames: recordedFrames.length,
    recordedSec: recordedFrames.length ? session.duration : 0,
    overlayDrawn,
    solved: solved ? { name: solved.name, frames: solved.frames.length, flagCount: solved.audit.flagCount, spikeCount: solved.audit.spikeCount } : null,
    modelInfo,
    lastBVHBytes: lastBVH ? lastBVH.text.length : 0,
    lastGLBBytes,
    status: $('lcm-status').textContent,
    error: $('lcm-error').hidden ? '' : $('lcm-error').textContent,
  }),
  getBVHText: () => (lastBVH ? lastBVH.text : null),
  getRecordedFrames: () => recordedFrames,
};
