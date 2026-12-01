// fbx-mocap-trimmer-app.js — FBX Mocap Trimmer.
// Cắt / lặp / tách clip mocap FBX/BVH theo frame:
//   - trim: giữ [startFrame, endFrame], thời gian dời về 0.
//   - loop: lặp toàn bộ clip N lần, có/không blend mối nối (5 frame).
//   - split: tách thành nhiều clip theo các khoảng frame do user chọn.
//   - findLoopPoint: tìm cặp (start,end) có lỗi mối nối nhỏ nhất.
// Chỉ cắt axis track — không re-encode, bản gốc giữ trong bộ nhớ để hoàn tác.
// Xuất BVH từng clip kết quả (+ GLB khi có nhân vật kèm theo).
import {
  DISPLAY_FPS, formatBytes, formatTime, clipStats, normalizeAxisTracks,
  mocapRecordToClip, bvhToStudioClip, auditClip, exportBVHText, exportFileName, buildManifest,
  tt, getLang, applyI18n, applyFbxMocapI18n,
} from './fbx-mocap-studio-app.js';
import { runSteps } from './autogen-progress.js';

export { DISPLAY_FPS };

export function validateRange(startFrame, endFrame, frames) {
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame)) {
    return { ok: false, error: 'Frame bắt đầu/kết thúc phải là số nguyên.' };
  }
  if (startFrame < 0 || endFrame < 0) return { ok: false, error: 'Frame không được âm.' };
  if (startFrame >= endFrame) return { ok: false, error: 'Frame bắt đầu phải nhỏ hơn frame kết thúc.' };
  if (endFrame >= frames) return { ok: false, error: `Frame kết thúc vượt quá ${frames - 1} (tổng ${frames} frame).` };
  if (endFrame - startFrame < 2) return { ok: false, error: 'Khoảng cắt cần ít nhất 2 frame.' };
  return { ok: true };
}
function sliceTrack(tr, start, end) {
  const times = tr.times.slice(start, end + 1);
  const values = tr.values.slice(start, end + 1);
  const t0 = times[0] || 0;
  return { ...tr, times: times.map((t) => Math.round((t - t0) * 10000) / 10000), values: [...values] };
}
export function trimClip(clip, startFrame, endFrame) {
  const stats = clipStats(clip);
  const v = validateRange(startFrame, endFrame, stats?.frames || 0);
  if (!v.ok) throw new Error(`trimClip: ${v.error}`);
  const tracks = (clip.tracks || []).map((tr) => sliceTrack(tr, startFrame, endFrame));
  const duration = tracks[0]?.times.length
    ? tracks[0].times[tracks[0].times.length - 1] : 0;
  return {
    ...clip, name: `${clip.name} [${startFrame}-${endFrame}]`,
    duration, tracks,
  };
}
export function loopClip(clip, times, { blendSeamFrames = 5 } = {}) {
  if (!Number.isInteger(times) || times < 2) throw new Error('loopClip: số lần lặp phải là số nguyên >= 2.');
  const stats = clipStats(clip);
  const n = stats?.frames || 0;
  if (n < 2) throw new Error('loopClip: clip quá ngắn để lặp.');
  const blend = Math.max(0, Math.min(blendSeamFrames || 0, Math.floor(n / 2)));
  const dt = clip.duration && n > 1 ? clip.duration / (n - 1) : 1 / (clip.fps || DISPLAY_FPS);
  const totalFrames = n * times;
  const outTimes = [];
  for (let i = 0; i < totalFrames; i++) outTimes.push(Math.round((i * dt) * 10000) / 10000);
  const tracks = (clip.tracks || []).map((tr) => {
    const values = [];
    for (let r = 0; r < times; r++) {
      for (let i = 0; i < n; i++) {
        let val = tr.values[i];
        if (blend > 0 && r > 0 && i < blend) {
          // Blend mối nối: nội suy giữa frame CUỐI vòng trước (n-1, đúng
          // điểm nối) và đầu vòng này — u tăng dần 0->1 nên frame đầu
          // vòng mới gần bằng frame cuối vòng trước, không nhảy.
          // (Bản cũ dùng values[n-blend+i] làm mốc nên mối nối lệch tới
          // ~13° trên clip không tuần hoàn hoàn hảo.)
          const prev = tr.values[n - 1];
          const u = (i + 1) / (blend + 1);
          val = prev * (1 - u) + tr.values[i] * u;
        }
        values.push(val);
      }
    }
    return { ...tr, times: [...outTimes], values };
  });
  return {
    ...clip, name: `${clip.name} x${times}${blend ? ` (blend ${blend}f)` : ''}`,
    duration: outTimes[outTimes.length - 1], tracks,
  };
}
export function splitClip(clip, ranges) {
  if (!Array.isArray(ranges) || !ranges.length) throw new Error('splitClip: cần ít nhất 1 khoảng frame.');
  const stats = clipStats(clip);
  const out = [];
  for (const r of ranges) {
    const v = validateRange(r.start, r.end, stats?.frames || 0);
    if (!v.ok) throw new Error(`splitClip "${r.name || ''}": ${v.error}`);
    const c = trimClip(clip, r.start, r.end);
    c.name = r.name || `${clip.name} [${r.start}-${r.end}]`;
    out.push(c);
  }
  return out;
}
// Tìm cặp (start,end) có lỗi mối nối nhỏ nhất: end ở 20% cuối, start ở 20%
// đầu, khoảng dài ít nhất 50% clip. Lấy mẫu mỗi 5 frame để không quá chậm
// với clip 120 fps dài. Lỗi = tổng |lệch góc| trên các track deg.
export function findLoopPoint(clip, { step = 5 } = {}) {
  const stats = clipStats(clip);
  const n = stats?.frames || 0;
  if (n < 10) return null;
  const degTracks = (clip.tracks || []).filter((t) => t.unit === 'deg' && t.values.length === n);
  if (!degTracks.length) return null;
  const minLen = Math.floor(n / 2);
  let best = null;
  for (let end = n - 1; end >= Math.floor(n * 0.8); end -= step) {
    for (let start = 0; start <= Math.floor(n * 0.2); start += step) {
      if (end - start < minLen) continue;
      let err = 0;
      for (const tr of degTracks) err += Math.abs(tr.values[end] - tr.values[start]);
      err /= degTracks.length;
      if (!best || err < best.seamError) best = { startFrame: start, endFrame: end, seamError: Math.round(err * 100) / 100 };
    }
  }
  return best;
}
export function trimExportNames(base, clipName) {
  return {
    bvh: exportFileName(base, clipName, 'bvh'),
    manifest: exportFileName(base, `${clipName}-manifest`, 'json'),
  };
}

// ---------- trình duyệt ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => console.error('[fbx-mocap-trimmer]', err));
}
async function initApp() {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { ProgressBar } = await import('./progress-bar.js');
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => {
    const t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 4000);
  };
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const download = (name, blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  let lang = getLang();
  const bar = new ProgressBar($('progress-box'), {
    label: '', cancellable: true,
    onCancel: () => { if (abortCtl) abortCtl.abort(); },
    texts: {
      cancelBtn: tt(lang, 'fbxMocapCancel'), running: (d) => `Đang chạy ${d}`,
      done: (d) => `Xong trong ${d}`, stopped: (d) => `Dừng sau ${d}`,
      cancelledLabel: tt(lang, 'fbxMocapCancelled'),
      cancelledAfter: (d) => `Đã hủy sau ${d}`,
      almostDone: 'Sắp xong', remaining: (d) => `Còn khoảng ${d} (ước tính)`,
    },
  });
  $('progress-box').style.display = 'none';

  let origClip = null, fileName = '', results = [], abortCtl = null;
  const splitRanges = [{ start: 0, end: 30, name: '' }];

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const ext = f.name.split('.').pop().toLowerCase();
      const buf = await f.arrayBuffer();
      if (ext === 'bvh') {
        const { clips: bvhClips } = bvhToStudioClip(new TextDecoder().decode(buf), f.name);
        origClip = bvhClips.find((c) => c.mappable) || bvhClips[0];
        if (!origClip) throw new Error('BVH không map được xương nào.');
      } else {
        const obj = new FBXLoader().parse(buf, '');
        const a = (obj.animations || [])[0];
        if (!a) throw new Error('File FBX này không có clip animation nào.');
        origClip = { name: a.name || f.name, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) };
        if (obj.animations.length > 1) toast(`File có ${obj.animations.length} clip — trimmer chỉ lấy clip đầu tiên; dùng Batch để tách hết.`);
      }
      fileName = f.name;
      results = [];
      const st = clipStats(origClip);
      $('file-status').textContent = `${f.name} — ${origClip.name} · ${formatTime(origClip.duration)} · ${st.frames} frame · ${st.fps} fps`;
      $('file-status').classList.remove('bad'); $('file-status').classList.add('ok');
      $('start-frame').max = st.frames - 1;
      $('end-frame').max = st.frames - 1;
      $('end-frame').value = st.frames - 1;
      $('start-frame').value = 0;
      $('start-val').textContent = '0';
      $('end-val').textContent = String(st.frames - 1);
      $('loop-point').textContent = '';
      $('btn-trim').disabled = false;
      $('btn-loop').disabled = false;
      $('btn-split').disabled = false;
      $('btn-find-loop').disabled = false;
      renderResults();
    } catch (err) { toast(`Lỗi nhập file: ${err.message}`); }
    e.target.value = '';
  });

  $('start-frame').addEventListener('input', (e) => { $('start-val').textContent = e.target.value; });
  $('end-frame').addEventListener('input', (e) => { $('end-val').textContent = e.target.value; });

  $('btn-find-loop').addEventListener('click', () => {
    if (!origClip) return;
    const best = findLoopPoint(origClip);
    if (!best) { $('loop-point').textContent = 'Clip quá ngắn để tìm điểm lặp.'; return; }
    $('start-frame').value = best.startFrame;
    $('end-frame').value = best.endFrame;
    $('start-val').textContent = String(best.startFrame);
    $('end-val').textContent = String(best.endFrame);
    $('loop-point').textContent = `Điểm lặp tốt nhất: frame ${best.startFrame} → ${best.endFrame} (lệch mối nối trung bình ${best.seamError}°/track).`;
  });

  async function runOp(label, fn) {
    abortCtl = new AbortController();
    $('progress-box').style.display = '';
    try {
      const res = await runSteps([{ label, run: async () => { results = fn(); } }], { bar, signal: abortCtl.signal });
      if (res.cancelled) { toast(tt(lang, 'fbxMocapCancelled')); return; }
      if (res.error) throw res.error;
      renderResults();
      toast(`${label} xong — ${results.length} clip kết quả.`);
    } catch (err) { toast(`Lỗi: ${err.message}`); }
    finally { $('progress-box').style.display = 'none'; abortCtl = null; }
  }
  $('btn-trim').addEventListener('click', () => {
    if (!origClip) return;
    const s = parseInt($('start-frame').value, 10);
    const en = parseInt($('end-frame').value, 10);
    runOp('Cắt clip…', () => [trimClip(origClip, s, en)]);
  });
  $('btn-loop').addEventListener('click', () => {
    if (!origClip) return;
    const n = parseInt($('loop-count').value, 10) || 2;
    const blend = $('opt-blend-seam').checked ? 5 : 0;
    runOp(`Lặp clip x${n}…`, () => [loopClip(origClip, n, { blendSeamFrames: blend })]);
  });
  $('btn-split').addEventListener('click', () => {
    if (!origClip) return;
    const ranges = splitRanges
      .map((r, i) => ({
        start: parseInt($(`split-start-${i}`)?.value ?? r.start, 10),
        end: parseInt($(`split-end-${i}`)?.value ?? r.end, 10),
        name: ($(`split-name-${i}`)?.value || '').trim() || undefined,
      }));
    runOp('Tách clip…', () => splitClip(origClip, ranges));
  });
  $('btn-add-range').addEventListener('click', () => {
    splitRanges.push({ start: 0, end: 30, name: '' });
    renderSplitRanges();
  });
  function renderSplitRanges() {
    const box = $('split-ranges');
    box.innerHTML = '';
    splitRanges.forEach((r, i) => {
      const div = document.createElement('div');
      div.className = 'range-row';
      div.innerHTML = `<label>Khoảng ${i + 1} — tên <input type="text" id="split-name-${i}" value="${escapeHtml(r.name)}" placeholder="vd: walk-a"></label>
        <label>Bắt đầu <input type="number" id="split-start-${i}" value="${r.start}" min="0"></label>
        <label>Kết thúc <input type="number" id="split-end-${i}" value="${r.end}" min="0"></label>`;
      box.appendChild(div);
    });
  }
  function renderResults() {
    const box = $('result-list');
    box.innerHTML = '';
    $('result-count').textContent = results.length ? `${results.length} clip kết quả.` : 'Chưa có kết quả.';
    $('btn-export-all').disabled = !results.length;
    results.forEach((c, i) => {
      const st = clipStats(c);
      const audit = auditClip(c);
      const div = document.createElement('div');
      div.className = 'result-item';
      div.innerHTML = `<b>${escapeHtml(c.name)}</b><span>${formatTime(c.duration)} · ${st.frames} frame · ${st.boneCount} xương · điểm audit ${audit.score}/100</span>`;
      const b1 = document.createElement('button');
      b1.textContent = 'Tải BVH';
      b1.addEventListener('click', () => {
        const names = trimExportNames(fileName, c.name);
        download(names.bvh, new Blob([exportBVHText(c, { fps: c.fps })], { type: 'text/plain' }));
      });
      div.appendChild(b1);
      box.appendChild(div);
      void i;
    });
  }
  $('btn-export-all').addEventListener('click', () => {
    if (!results.length) return;
    results.forEach((c, i) => {
      const names = trimExportNames(fileName, c.name);
      setTimeout(() => download(names.bvh, new Blob([exportBVHText(c, { fps: c.fps })], { type: 'text/plain' })), i * 400);
    });
    const manifest = buildManifest({
      clips: results, audits: results.map((c) => auditClip(c)),
      notes: [`trim/split/loop từ ${fileName}`, `gốc: ${origClip?.name || '?'}`],
    });
    setTimeout(() => download(
      trimExportNames(fileName, 'results').manifest,
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
    ), results.length * 400);
    toast(`Đang tải ${results.length} BVH + 1 manifest.`);
  });
  renderSplitRanges();
  applyI18n(lang); applyFbxMocapI18n(lang);
}
