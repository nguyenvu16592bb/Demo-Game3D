// videomocap-presets-page.js — glue DOM cho tools/videomocap-presets.html.
// Preset thuần ở js/videomocap-presets.js; trích pose dùng lại module repo
// (extractFromVideoFile, landmarksToClip) — không viết lại load model /
// trích pose. Orchestration theo preset + audit + xuất nằm ở đây.
import { extractFromVideoFile } from './mediapipe-capture.js';
import { landmarksToClip } from './mediapipe-map.js';
import { buildBVH } from './bvh-export.js';
import { parseBVH } from './mocap-bvh.js';
import { wireAutoGenBar } from './autogen-progress.js';
import * as P from './videomocap-presets.js';
import { exportPresetClipToGLB } from './videomocap-presets-glb.js';

const $ = (id) => document.getElementById(id);
const CUSTOM_KEY = 'videomocap-custom-preset';
const state = { selectedId: 'walk', custom: null, videoFile: null, videoDuration: 0, result: null, running: false };

function setStatus(text, ok) {
  const el = $('char-status');
  el.textContent = text;
  el.className = `status ${ok === true ? 'ok' : ok === false ? 'bad' : ''}`;
}
function download(filename, textOrBlob) {
  const blob = textOrBlob instanceof Blob ? textOrBlob : new Blob([textOrBlob], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function fmt(n, d = 1) { return (n == null || !Number.isFinite(n)) ? '—' : (+n).toFixed(d); }

function allPresets() {
  return state.custom ? [...P.PRESETS, state.custom] : [...P.PRESETS];
}
function selectedPreset() {
  return allPresets().find((p) => p.id === state.selectedId) || P.PRESETS[0];
}
function paramRows(p) {
  return `
    <tr><td>Model MediaPipe</td><td><b>${p.model}</b> (${P.MODEL_SIZES_MB[p.model]} MB${p.model === 'full' ? ' — cần mạng lần đầu, sau đó cache' : ''})</td></tr>
    <tr><td>FPS lấy mẫu (frame stride ${p.fps ? (1000 / p.fps).toFixed(0) : '—'} ms)</td><td><b>${p.fps} fps</b></td></tr>
    <tr><td>Làm mượt</td><td><b>${p.smoothMode}</b> — ${P.SMOOTH_MODES[p.smoothMode]}</td></tr>
    <tr><td>Ngưỡng audit</td><td><b>${p.audit}</b> — ${P.AUDIT_LABELS[p.audit]}</td></tr>
    <tr><td>Loại frame ngoại lai</td><td>${p.outlierThreshold ?? 0.25}</td></tr>
    <tr><td>Clip mẫu</td><td>${p.sampleClip || '—'} — ${p.sampleNote || ''}</td></tr>`;
}
function renderPresets() {
  const box = $('preset-list');
  box.innerHTML = allPresets().map((p) => `
    <article class="preset-card ${p.id === state.selectedId ? 'active' : ''}" data-id="${p.id}">
      <h3>${p.icon || '🎬'} ${p.name}${p.custom ? ' <span class="badge-custom">Tùy chỉnh (phiên này)</span>' : ''}</h3>
      <p>${p.desc}</p>
      <div class="table-wrap"><table class="mapping"><tbody>${paramRows(p)}</tbody></table></div>
      <div class="actions">
        <button class="primary" data-run="${p.id}" ${state.running ? 'disabled' : ''}>Chạy preset</button>
        <button data-select="${p.id}">Chọn</button>
        <button data-edit="${p.id}">Sửa</button>
        ${p.custom ? `<button data-delete-custom="${p.id}">Xóa preset tùy chỉnh</button>` : ''}
      </div>
    </article>`).join('');
  box.querySelectorAll('[data-run]').forEach((b) => b.addEventListener('click', () => runPreset(b.dataset.run)));
  box.querySelectorAll('[data-select]').forEach((b) => b.addEventListener('click', () => { state.selectedId = b.dataset.select; renderPresets(); updateVideoInfo(); }));
  box.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => fillEditor(allPresets().find((p) => p.id === b.dataset.edit))));
  box.querySelectorAll('[data-delete-custom]').forEach((b) => b.addEventListener('click', () => {
    sessionStorage.removeItem(CUSTOM_KEY);
    state.custom = null;
    if (state.selectedId === b.dataset.deleteCustom) state.selectedId = 'walk';
    renderPresets();
    setStatus('Đã xóa preset tùy chỉnh.', true);
  }));
  const p = selectedPreset();
  $('editor-note').textContent = `Đang chọn: ${p.name} — ${p.desc}`;
  updateVideoInfo();
}
function fillEditor(p) {
  if (!p) return;
  $('ed-name').value = p.name;
  $('ed-model').value = p.model;
  $('ed-fps').value = p.fps;
  $('ed-smooth').value = p.smoothMode;
  $('ed-audit').value = p.audit;
  $('ed-outlier').value = p.outlierThreshold ?? 0.25;
  $('ed-sample').value = p.sampleClip || '';
  document.getElementById('editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function readEditor() {
  return {
    id: 'custom',
    name: $('ed-name').value.trim() || 'Preset tùy chỉnh',
    desc: 'Preset do user tự chỉnh (chỉ lưu trong phiên này).',
    model: $('ed-model').value,
    fps: parseInt($('ed-fps').value, 10),
    smoothMode: $('ed-smooth').value,
    audit: $('ed-audit').value,
    outlierThreshold: parseFloat($('ed-outlier').value),
    sampleClip: $('ed-sample').value.trim(),
    sampleNote: '',
    custom: true,
  };
}
function saveCustom() {
  const p = readEditor();
  const errors = P.validatePreset(p);
  if (errors.length) {
    $('editor-error').textContent = `Không lưu được: ${errors.join('; ')}`;
    return;
  }
  $('editor-error').textContent = '';
  sessionStorage.setItem(CUSTOM_KEY, P.serializePreset(p));
  state.custom = { ...p };
  state.selectedId = 'custom';
  renderPresets();
  setStatus('Đã lưu preset tùy chỉnh (chỉ trong phiên này — sessionStorage).', true);
}
function updateVideoInfo() {
  const p = selectedPreset();
  if (!state.videoFile || !state.videoDuration) {
    $('video-info').textContent = 'Chưa chọn video.';
    return;
  }
  const expected = P.expectedFrames(state.videoDuration, p.fps);
  $('video-info').innerHTML = `Video: <b>${state.videoFile.name}</b> — dài ${state.videoDuration.toFixed(2)} s. `
    + `Preset <b>${p.name}</b> (${p.fps} fps) → kỳ vọng <b>${expected} frame</b> (floor(${state.videoDuration.toFixed(2)} × ${p.fps}) + 1).`;
}

// ---------- chạy preset ----------
async function runPreset(presetId) {
  const preset = allPresets().find((p) => p.id === presetId);
  if (!preset) return;
  if (!state.videoFile) {
    setStatus('Chưa chọn video — bấm “Chọn video” trước.', false);
    return;
  }
  const errors = P.validatePreset(preset);
  if (errors.length) { setStatus(`Preset lỗi: ${errors.join('; ')}`, false); return; }
  state.running = true;
  renderPresets();
  const ac = new AbortController();
  const { bar } = wireAutoGenBar($('run-progress'), {
    label: `Chạy preset ${preset.name}`,
    onCancel: () => ac.abort(),
  });
  const ex = P.presetToExtraction(preset);
  const setBar = (frac, label) => { try { bar.setProgress(Math.max(0, Math.min(100, frac * 100)), 100, label); } catch (_) {} };
  setBar(0, 'Chuẩn bị…');
  $('result-box').innerHTML = '<p class="muted">Đang chạy…</p>';
  try {
    const t0 = performance.now();
    const { frames, report } = await extractFromVideoFile(state.videoFile, (frac, detail = {}) => {
      const d = detail || {};
      const label = d.stage === 'model'
        ? `Tải model ${d.model || preset.model}… ${d.modelFrac != null ? Math.round(d.modelFrac * 100) + '%' : ''}`
        : `Trích frame ${d.sampled || 0}/${d.total || '—'} — model ${d.model || '?'} / delegate ${d.delegate || '?'}${d.elapsedMs ? ` — ${Math.round(d.elapsedMs / 1000)}s` : ''}${d.etaSec != null ? ` — còn ~${Math.round(d.etaSec)}s` : ''}`;
      setBar(frac || 0, label);
    }, { fps: ex.fps, model: ex.model, signal: ac.signal });
    setBar(0.97, 'Dựng clip từ landmarks…');
    const clip = landmarksToClip(frames, {
      id: `preset-${preset.id}-${Date.now()}`, name: `${preset.name} — ${state.videoFile.name}`,
      fps: ex.fps, source: 'video', smoothMode: ex.smoothMode, outlierThreshold: ex.outlierThreshold, extraction: report,
    });
    const audit = P.auditLandmarkFrames(clip.landmarkFrames, ex.auditLimits, ex.fps);
    const presetReport = P.buildPresetReport({ preset, clip, audit, extraction: report, clipName: `${preset.name}-${state.videoFile.name}` });
    state.result = { preset, clip, audit, extraction: report, reportJson: presetReport, wallMs: Math.round(performance.now() - t0) };
    try { bar.complete(`Xong trong ${Math.round((performance.now() - t0) / 1000)}s`); } catch (_) {}
    renderResult();
    setStatus(`Preset ${preset.name} xong: ${clip.frames} frame, ${audit.audit_flag_count} cờ audit.`, true);
  } catch (err) {
    const partial = err && err.partialFrames;
    if (err && err.code === 'CANCELLED' && Array.isArray(partial) && partial.length >= 2) {
      try {
        const clip = landmarksToClip(partial, { id: `preset-${preset.id}-partial`, name: `${preset.name} (dở dang)`, fps: ex.fps, source: 'video', smoothMode: ex.smoothMode, outlierThreshold: ex.outlierThreshold, extraction: null });
        const audit = P.auditLandmarkFrames(clip.landmarkFrames, ex.auditLimits, ex.fps);
        state.result = { preset, clip, audit, extraction: null, reportJson: P.buildPresetReport({ preset, clip, audit, extraction: null, clipName: `${preset.name}-partial` }), wallMs: 0, partial: true };
        try { bar.complete('Đã hủy — giữ clip dở dang'); } catch (_) {}
        renderResult();
        setStatus(`Đã hủy — giữ clip dở dang ${clip.frames} frame (có thể xuất BVH/GLB).`, true);
      } catch (err2) {
        try { bar.fail(err.message); } catch (_) {}
        setStatus(`Đã hủy, không giữ được clip dở dang: ${err2.message}`, false);
      }
    } else {
      try { bar.fail(err.message || String(err)); } catch (_) {}
      $('result-box').innerHTML = `<p class="warn-text">Chạy preset lỗi: ${err.message || err}${err.code ? ` (mã: ${err.code})` : ''}</p>
        <p class="muted">Lỗi thường gặp: model .task cần mạng lần đầu (kiểm tra mạng rồi chạy lại — lần sau model đã cache); video không đọc được (đổi định dạng mp4); WebGL không khả dụng trên máy này.</p>`;
      setStatus(`Chạy preset lỗi: ${err.message || err}`, false);
    }
  } finally {
    state.running = false;
    renderPresets();
  }
}
function renderResult() {
  const r = state.result;
  if (!r) return;
  const { preset, clip, audit, extraction } = r;
  $('result-box').innerHTML = `
    <h3>Kết quả — preset ${preset.name}${r.partial ? ' (clip dở dang do hủy)' : ''}</h3>
    <div class="sum-row">
      <span class="sum-chip">Frame trích được<b>${clip.frames}</b></span>
      <span class="sum-chip">Kỳ vọng<b>${state.videoDuration ? P.expectedFrames(state.videoDuration, preset.fps) : '—'}</b></span>
      <span class="sum-chip">Cờ audit<b>${audit.audit_flag_count}</b></span>
      <span class="sum-chip">Độ tin cậy TB<b>${fmt(clip.meanConfidence, 2)}</b></span>
      <span class="sum-chip">Thời gian chạy<b>${r.wallMs ? (r.wallMs / 1000).toFixed(1) + 's' : '—'}</b></span>
    </div>
    <h3>Trích xuất (MediaPipe)</h3>
    <div class="table-wrap"><table class="mapping"><tbody>
      <tr><td>Model / delegate</td><td>${extraction ? `${extraction.model} / ${extraction.delegate}` : '— (clip dở dang)'}</td></tr>
      <tr><td>Model từ cache</td><td>${extraction ? (extraction.fromCache ? 'Có (không tải lại)' : 'Không (tải lần đầu)') : '—'}</td></tr>
      <tr><td>Probe GPU</td><td>${extraction && extraction.probeMs != null ? `${Math.round(extraction.probeMs)} ms` : '—'}</td></tr>
      <tr><td>Đã lấy mẫu / có pose / bỏ qua tĩnh / seek lỗi / không pose</td><td>${extraction ? `${extraction.sampled} / ${extraction.withPose} / ${extraction.skippedStatic} / ${extraction.seekFailed} / ${extraction.noPose}` : '—'}</td></tr>
      <tr><td>Thời lượng video trích</td><td>${extraction ? `${extraction.durationSec.toFixed(2)} s` : '—'}</td></tr>
      <tr><td>Frame tin cậy thấp (&lt; 0.5)</td><td>${clip.lowConfidenceFrames ? clip.lowConfidenceFrames.length : 0} frame</td></tr>
      <tr><td>Frame ngoại lai đã loại</td><td>${clip.outlierDropped ? clip.outlierDropped.length : 0} frame</td></tr>
      <tr><td>Làm mượt</td><td>${clip.smoothMode}</td></tr>
    </tbody></table></div>
    <h3>Audit góc khớp (ngưỡng preset ${preset.audit})</h3>
    <div class="table-wrap scroll"><table class="mapping"><thead><tr><th>Frame</th><th>Khớp</th><th>Giá trị</th><th>Giới hạn</th><th>Vượt</th></tr></thead>
    <tbody>${audit.audit_flags.map((f) => `<tr><td>${f.frame}</td><td>${f.joint}</td><td>${f.value_deg}°</td><td>[${f.limit[0]}, ${f.limit[1]}]</td><td>+${f.over_deg}°</td></tr>`).join('') || '<tr><td colspan="5">Không có cờ vượt giới hạn.</td></tr>'}</tbody></table></div>
    <div class="actions">
      <button id="btn-export-bvh" class="primary">Xuất BVH</button>
      <button id="btn-export-glb">Xuất GLB</button>
      <button id="btn-export-report">Xuất báo cáo report.json</button>
    </div>
    <p id="export-note" class="muted">BVH/GLB là skeleton rút gọn 7 khớp (hips/spine/tay/chân/đầu) — không phải skeleton CMU 31 khớp. Xuất BVH rồi parse lại ngay trên trang để kiểm.</p>`;
  $('btn-export-bvh').addEventListener('click', exportBVH);
  $('btn-export-glb').addEventListener('click', exportGLB);
  $('btn-export-report').addEventListener('click', () => {
    download(`${state.result.preset.id}-report.json`, JSON.stringify(state.result.reportJson, null, 2));
    $('export-note').textContent = 'Báo cáo report.json đã xuất (đúng trường report.json của pipeline).';
  });
}
function exportBVH() {
  const r = state.result;
  if (!r) return;
  try {
    const frames = P.roleClipToBVHFrames(r.clip, P.PRESET_SKELETON, P.PRESET_ROLE_BONE_MAP);
    const out = buildBVH(P.PRESET_SKELETON, frames, { dt: 1 / (r.clip.fps || 24) });
    download(`${r.preset.id}-clip.bvh`, out.text);
    const check = parseBVH(out.text, 'clip.bvh');
    $('export-note').textContent = `BVH đã xuất: ${out.frames} frame, ${out.joints} khớp, ${out.channels} channel. Parse lại OK: ${check.parsed.sourceBones.length} khớp, ${check.parsed.animations[0].tracks[0].times.length} frame (skeleton rút gọn 7 khớp).`;
  } catch (err) {
    $('export-note').textContent = `Xuất BVH lỗi: ${err.message}`;
  }
}
async function exportGLB() {
  const r = state.result;
  if (!r) return;
  $('export-note').textContent = 'Đang xuất GLB…';
  try {
    const res = await exportPresetClipToGLB(r.clip, P.PRESET_SKELETON, { name: `${r.preset.id}-clip` });
    download(`${r.preset.id}-clip.glb`, res.blob);
    $('export-note').textContent = `GLB đã xuất: ${(res.bytes / 1024).toFixed(1)} KB, tự kiểm lại: ${res.nodes} node, ${res.animations} animation (skeleton 7 khớp dạng node, không có mesh).`;
  } catch (err) {
    $('export-note').textContent = `Xuất GLB lỗi: ${err.message}`;
  }
}

// ---------- khởi động ----------
function init() {
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  try {
    const saved = sessionStorage.getItem(CUSTOM_KEY);
    if (saved) state.custom = P.parseCustomPreset(saved);
  } catch (_) { state.custom = null; }
  $('btn-video').addEventListener('click', () => $('video-input').click());
  $('video-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    state.videoFile = f;
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      state.videoDuration = v.duration;
      URL.revokeObjectURL(v.src);
      updateVideoInfo();
      setStatus(`Đã chọn video ${f.name} (${v.duration.toFixed(2)} s).`, true);
    };
    v.onerror = () => setStatus('Không đọc được metadata video.', false);
    v.src = URL.createObjectURL(f);
    e.target.value = '';
  });
  $('btn-save-custom').addEventListener('click', saveCustom);
  $('btn-reset-editor').addEventListener('click', () => fillEditor(selectedPreset()));
  renderPresets();
  fillEditor(selectedPreset());
}
init();
