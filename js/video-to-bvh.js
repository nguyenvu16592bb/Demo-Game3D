// video-to-bvh.js — browser glue for tools/video-to-bvh.html.
// One job, done well: video -> BVH (31-joint CMU skeleton). No retarget,
// no character attach — that is the Video Mocap Studio's job.
// Reuses (import — never re-implements):
//   js/mediapipe-capture.js — extractFromVideoFile (model load once,
//     Cache Storage, GPU->CPU fallback, seek timeout, static-frame skip,
//     AbortSignal cancel, % + ETA detail).
//   js/videomocap-utils.js — classifyVideoError (MODEL_LOAD / WASM_LOAD
//     ...), estimateEta.
//   js/autogen-progress.js — ProgressBar (real % + step + ETA + Hủy thật).
//   js/video-to-bvh-solve.js — solveClip (CMU 31 joints, One Euro +
//     Savitzky-Golay fingers only, same LIMITS as solve_clip.py),
//     solvedToBVH, exportSolvedGLB, buildStudioTransfer,
//     VIDEOMOCAP_CLIP_KEY.
//   js/video-to-bvh-core.js — pure file validation / % / receipt.
//   js/live-camera-mocap-core.js — auditFlagRows (shared audit table).
// No FBX is written in the browser (no FBX writer exists): the route is
// BVH -> fbx_writer.py (~/workspace/monster-mocap/fbx_writer.py).
// The video file never leaves the device; nothing is uploaded.

import { extractFromVideoFile } from './mediapipe-capture.js';
import { classifyVideoError, estimateEta } from './videomocap-utils.js';
import { ProgressBar, formatDuration } from './autogen-progress.js';
import {
  solveClip, solvedToBVH, exportSolvedGLB,
  buildStudioTransfer, VIDEOMOCAP_CLIP_KEY,
} from './video-to-bvh-solve.js';
import { validateVideoFile, extractionProgress, summarizeSolved, videoFileNames } from './video-to-bvh-core.js';
import { auditFlagRows } from './live-camera-mocap-core.js';

const $ = (id) => document.getElementById(id);

let videoFile = null;
let videoDuration = 0;
let landmarkFrames = []; // [{time, world, image}] from extraction
let extractionReport = null;
let solved = null;
let lastBVH = null; // {text, name} — kept for the probe + re-download
let lastGLBBytes = 0;
let abortCtl = null;
let running = false;
// Live progress during a run (updated by the extract onProgress callback
// — extractionReport is only set when the run ENDS, so the probe + the
// cancel test must read this, not extractionReport, mid-run).
let liveProgress = { sampled: 0, total: 0, withPose: 0 };

const bar = new ProgressBar($('v2b-progress'), {
  cancellable: true,
  label: '',
  texts: {
    cancelBtn: 'Hủy', running: (d) => `Đang chạy ${d}`,
    done: (d) => `Xong trong ${d}`, stopped: (d) => `Dừng sau ${d}`,
    cancelledLabel: 'Đã hủy', cancelledAfter: (d) => `Đã hủy sau ${d}`,
    almostDone: 'Sắp xong', remaining: (d) => `còn ~${d} (ước tính)`,
  },
  onCancel: () => cancelRun(),
});

function toast(msg) { $('v2b-status').textContent = msg; }
function showError(code, msg) {
  const el = $('v2b-error');
  el.hidden = false;
  el.textContent = `[${code}] ${msg}`;
}
function clearError() { const el = $('v2b-error'); el.hidden = true; el.textContent = ''; }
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
  $('v2b-start').disabled = !videoFile || running;
  $('v2b-download-bvh').disabled = !solved;
  $('v2b-download-glb').disabled = !solved;
  $('v2b-download-json').disabled = !landmarkFrames.length;
  $('v2b-to-studio').disabled = !landmarkFrames.length;
}
function settings() {
  return {
    fps: Number($('v2b-fps').value || 24),
    model: $('v2b-model').value || 'auto',
  };
}

// ---------- file input ----------
function probeDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'metadata';
    v.onloadedmetadata = () => { const d = v.duration; URL.revokeObjectURL(url); resolve(Number.isFinite(d) ? d : 0); };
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
  solved = null;
  lastBVH = null;
  videoDuration = await probeDuration(file);
  $('v2b-file-info').textContent = `${file.name} · ${(file.size / 1048576).toFixed(1)} MB${videoDuration ? ` · dài ${videoDuration.toFixed(2)} s · ước tính ${Math.floor(videoDuration * settings().fps) + 1} khung mẫu ở ${settings().fps} fps` : ''}`;
  toast('Đã chọn video — bấm "Trích pose → BVH" để chạy.');
  setButtons();
}
const drop = $('v2b-drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); onFiles(e.dataTransfer.files); });
$('v2b-pick').addEventListener('click', () => $('v2b-files').click());
$('v2b-files').addEventListener('change', (e) => onFiles(e.target.files));
$('v2b-fps').addEventListener('change', () => { if (videoFile && videoDuration) $('v2b-file-info').textContent = `${videoFile.name} · ${(videoFile.size / 1048576).toFixed(1)} MB · dài ${videoDuration.toFixed(2)} s · ước tính ${Math.floor(videoDuration * settings().fps) + 1} khung mẫu ở ${settings().fps} fps`; });

// ---------- run ----------
function cancelRun() {
  if (abortCtl) abortCtl.abort();
  toast('Đã yêu cầu hủy — dừng sau khung đang trích…');
}
async function run() {
  clearError();
  if (!videoFile || running) return;
  const { fps, model } = settings();
  running = true;
  abortCtl = new AbortController();
  landmarkFrames = [];
  extractionReport = null;
  liveProgress = { sampled: 0, total: 0, withPose: 0 };
  solved = null;
  setButtons();
  const t0 = performance.now();
  bar.start(100, 'Đang trích pose…');
  try {
    const { frames, report } = await extractFromVideoFile(videoFile, (frac, detail) => {
      if (detail) {
        liveProgress = {
          sampled: detail.sampled || 0,
          total: detail.total || 0,
          withPose: detail.withPose || 0,
        };
      }
      const pct = Math.round((frac || 0) * 100);
      const eta = detail && detail.etaSec != null ? ` · còn ~${formatDuration(detail.etaSec * 1000)}` : '';
      const rate = detail && detail.ratePerSec ? ` · ${detail.ratePerSec.toFixed(1)} khung/s` : '';
      bar.setProgress(pct, 100, `Đang trích pose: ${detail ? detail.sampled : 0}/${detail ? detail.total : '?'} khung${eta}${rate}`);
      $('v2b-extract-info').textContent = detail
        ? `Model ${detail.model || '?'} · delegate ${detail.delegate || '?'}${detail.probeMs != null ? ` · probe ${Math.round(detail.probeMs)} ms` : ''} · đã trích ${detail.sampled}/${detail.total} · có pose ${detail.withPose} · tĩnh bỏ qua ${detail.skippedStatic} · seek lỗi ${detail.seekFailed} · không thấy người ${detail.noPose}`
        : '';
    }, { fps, model, signal: abortCtl.signal });
    landmarkFrames = frames;
    extractionReport = report;
    bar.setProgress(100, 100, 'Đã trích xong — đang giải 31 khớp…');
    if (frames.length < 2) {
      showError('NO_POSE', `Trích xong nhưng chỉ có ${frames.length} khung có pose — không đủ để giải clip (người phải ở trong khung hình, đủ sáng, quay mặt về camera).`);
      bar.fail('Không đủ khung có pose');
      return;
    }
    const base = videoFile.name.replace(/\.[^.]+$/, '');
    const names = videoFileNames(base);
    solved = solveClip(frames, { name: names.base, fps });
    bar.complete(`Xong trong ${formatDuration(performance.now() - t0)}`);
    renderResult();
    toast(`Xong: ${solved.frames.length} khung · ${solved.audit.flagCount} cờ kiểm — bấm "Tải BVH" để tải file.`);
  } catch (err) {
    const c = classifyVideoError(err);
    if (c.code === 'CANCELLED') {
      bar.cancel();
      const partial = (err && err.partialFrames) || [];
      if (partial.length >= 2) {
        landmarkFrames = partial;
        toast(`Đã hủy — giữ lại ${partial.length} khung đã trích được (clip nháp: bấm "Trích pose → BVH" lại để chạy tiếp, hoặc tải JSON landmarks).`);
      } else {
        toast(`Đã hủy sau ${formatDuration(performance.now() - t0)} — chưa đủ khung để làm clip nháp.`);
      }
    } else {
      bar.fail(`Lỗi: ${c.code}`);
      showError(c.code, err.message || c.detail || 'Lỗi không rõ.');
    }
  } finally {
    running = false;
    abortCtl = null;
    setButtons();
  }
}

// ---------- result ----------
function renderResult() {
  const s = summarizeSolved(solved);
  const r = extractionReport || {};
  const rows = auditFlagRows(solved.audit);
  const flagged = rows.filter((x) => x.flagCount > 0);
  $('v2b-result').innerHTML = `
    <p>Clip <b>${s.name}</b> · ${s.frames} khung · ${s.durationSec} s · ${s.fps} fps · cao ước tính ${s.heightM} m · presence TB ${s.meanPresence} · frame presence thấp ${s.lowPresenceFrames} · frame ngoại lệ đã nội suy ${s.outlierDropped}.</p>
    <p class="note">Trích: mẫu ${r.sampled ?? '?'} khung · có pose ${r.withPose ?? '?'} · tĩnh bỏ qua ${r.skippedStatic ?? 0} · seek lỗi ${r.seekFailed ?? 0} · không thấy người ${r.noPose ?? 0} · model ${r.model ?? '?'} · delegate ${r.delegate ?? '?'} · ${r.wallMs != null ? `hết ${formatDuration(r.wallMs)}` : ''}.</p>
    <p>Kiểm khớp (giới hạn pipeline Python — cờ chỉ BÁO, không tự sửa): <b>${s.flagCount}</b> cờ.</p>
    <div class="table-wrap"><table><thead><tr><th>Khớp</th><th>Min°</th><th>Max°</th><th>TB°</th><th>Giới hạn°</th><th>Cờ</th><th>Khung tệ nhất</th></tr></thead>
    <tbody>${rows.map((x) => `<tr${x.flagCount ? ' class="flagged"' : ''}><td>${x.joint}</td><td>${x.min ?? '—'}</td><td>${x.max ?? '—'}</td><td>${x.mean ?? '—'}</td><td>${x.limit ? `${x.limit[0]}–${x.limit[1]}` : '—'}</td><td>${x.flagCount || '0'}</td><td>${x.worstFrame != null ? `#${x.worstFrame} (${x.worstValue}°)` : '—'}</td></tr>`).join('')}</tbody></table></div>
    ${flagged.length ? `<p class="note">Khớp bị cờ: ${flagged.map((x) => `${x.joint} ×${x.flagCount}`).join(', ')}.</p>` : '<p class="note">Không khớp nào ngoài giới hạn.</p>'}`;
}

// ---------- exports ----------
function exportBVH() {
  if (!solved) return;
  const out = solvedToBVH(solved);
  lastBVH = { text: out.text, name: solved.name };
  downloadText(out.text, videoFileNames(solved.name).bvh, 'text/plain');
  toast(`Đã tải ${videoFileNames(solved.name).bvh} — ${out.joints} khớp · ${out.frames} khung · ${out.channels} kênh.`);
}
async function exportGLB() {
  if (!solved) return;
  try {
    toast('Đang xuất GLB (skeleton + animation, không kèm mesh)…');
    const THREE = await import('three');
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
    const blob = await exportSolvedGLB(solved, solved.name, THREE, GLTFExporter);
    lastGLBBytes = blob.size;
    downloadBlob(blob, videoFileNames(solved.name).glb);
    toast(`Đã tải ${videoFileNames(solved.name).glb} — ${(blob.size / 1024).toFixed(1)} KB.`);
  } catch (err) {
    showError('GLB_FAILED', `Không xuất được GLB: ${err.message}`);
  }
}
function exportJSON() {
  if (!landmarkFrames.length) return;
  const base = videoFile ? videoFile.name.replace(/\.[^.]+$/, '') : 'clip';
  const names = videoFileNames(base);
  const data = {
    version: 1, kind: 'video-landmarks', name: names.base,
    frames: landmarkFrames.map((f) => ({
      time: f.time,
      world: f.world.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]),
      image: f.image ? f.image.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]) : null,
    })),
  };
  downloadText(JSON.stringify(data), names.json, 'application/json');
  toast(`Đã tải ${names.json} — ${landmarkFrames.length} khung landmarks thô (dùng lại được cho Studio / solve lại).`);
}
function sendToStudio() {
  if (!landmarkFrames.length) return;
  const base = videoFile ? videoFile.name.replace(/\.[^.]+$/, '') : 'clip';
  const names = videoFileNames(base);
  const payload = buildStudioTransfer({ name: names.base, fps: solved ? solved.fps : settings().fps, landmarkFrames, solved });
  try {
    sessionStorage.setItem(VIDEOMOCAP_CLIP_KEY, JSON.stringify(payload));
  } catch (err) {
    showError('STUDIO_TRANSFER_FAILED', `Không ghi được clip vào sessionStorage: ${err.message}`);
    return;
  }
  toast(`Đã chuyển clip "${names.base}" (${landmarkFrames.length} khung) sang Video Mocap Studio qua sessionStorage — đang mở Studio…`);
  window.open('video-mocap-studio.html', '_blank');
}

$('v2b-start').addEventListener('click', run);
$('v2b-download-bvh').addEventListener('click', exportBVH);
$('v2b-download-glb').addEventListener('click', exportGLB);
$('v2b-download-json').addEventListener('click', exportJSON);
$('v2b-to-studio').addEventListener('click', sendToStudio);
setButtons();

// Probe hook (headless Chromium verification only): state + last exports.
window.__videoToBvh = {
  getState: () => ({
    file: videoFile ? videoFile.name : null,
    duration: videoDuration,
    running,
    sampled: extractionReport ? extractionReport.sampled : liveProgress.sampled,
    total: extractionReport ? Math.floor(videoDuration * settings().fps) + 1 : liveProgress.total,
    withPose: extractionReport ? extractionReport.withPose : liveProgress.withPose,
    landmarkFrames: landmarkFrames.length,
    solved: summarizeSolved(solved),
    lastBVHBytes: lastBVH ? lastBVH.text.length : 0,
    lastGLBBytes,
    status: $('v2b-status').textContent,
    error: $('v2b-error').hidden ? '' : $('v2b-error').textContent,
  }),
  getBVHText: () => (lastBVH ? lastBVH.text : null),
  getLandmarkFrames: () => landmarkFrames,
};
