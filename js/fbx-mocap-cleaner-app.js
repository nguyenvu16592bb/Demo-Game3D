// fbx-mocap-cleaner-app.js — FBX Mocap Cleaner.
// Làm sạch clip mocap FBX/BVH: gỡ spike (lệch nội suy > 8°), làm mượt jitter
// (Savitzky-Golay 7 điểm của js/video-to-bvh-solve.js, chỉ import), sửa
// trượt chân (khóa vị trí hông XZ trong các đoạn bàn chân chạm đất), audit
// khớp từng frame trước/sau + bảng cờ lỗi.
//
// Chỉ sửa axis track — không sửa mesh, không sửa rig. Mọi bước đều đo được:
// số spike đã gỡ, số track đã mượt, quãng trượt trước/sau, điểm audit
// trước/sau. Xuất BVH đã sạch (+ GLB khi có nhân vật kèm theo).
import {
  DISPLAY_FPS, formatBytes, formatTime, clipStats, normalizeAxisTracks,
  mocapRecordToClip, bvhToStudioClip, auditClip, exportBVHText, exportFileName, buildManifest,
  detectTrackSpikes, trackSpikeDeviations, trackJitterMean, fkFrame, GROUND_EPS_M, SPIKE_DEG,
  tt, getLang, applyI18n, applyFbxMocapI18n,
} from './fbx-mocap-studio-app.js';
import { savgolSmooth } from './video-to-bvh-solve.js';
import { runSteps } from './autogen-progress.js';

export { DISPLAY_FPS, SPIKE_DEG, savgolSmooth };

// Thay giá trị tại các frame spike bằng nội suy tuyến tính giữa 2 frame
// kề không-spike gần nhất. Trả {values, removed}.
export function despikeValues(values, spikeFrames) {
  const out = [...values];
  const spikeSet = new Set(spikeFrames || []);
  let removed = 0;
  for (const i of spikeSet) {
    let lo = i - 1;
    while (lo >= 0 && spikeSet.has(lo)) lo--;
    let hi = i + 1;
    while (hi < values.length && spikeSet.has(hi)) hi++;
    if (lo < 0 && hi >= values.length) continue;
    if (lo < 0) out[i] = values[hi];
    else if (hi >= values.length) out[i] = values[lo];
    else out[i] = values[lo] + ((values[hi] - values[lo]) * (i - lo)) / (hi - lo);
    removed++;
  }
  return { values: out, removed };
}
export function despikeClip(clip, { thresholdDeg = SPIKE_DEG } = {}) {
  const tracks = (clip.tracks || []).map((tr) => {
    if (tr.unit !== 'deg') return { ...tr, values: [...tr.values] };
    const devs = trackSpikeDeviations(tr, thresholdDeg);
    if (!devs.length) return { ...tr, values: [...tr.values] };
    // Một spike thật làm cả 2 frame kề lệch nội suy theo — gom các frame
    // liên tiếp thành 1 cụm, chỉ gỡ frame lệch nhất của cụm (frame kề là
    // nhiễu do nội suy dùng giá trị spike, không phải spike thật).
    const clusters = [];
    for (const d of devs) {
      const last = clusters[clusters.length - 1];
      if (last && d.frame === last[last.length - 1].frame + 1) last.push(d);
      else clusters.push([d]);
    }
    const spikes = clusters.map((c) => c.reduce((a, b) => (b.dev > a.dev ? b : a)).frame);
    const { values, removed } = despikeValues(tr.values, spikes);
    return { ...tr, values, _despiked: removed };
  });
  const removed = tracks.reduce((s, t) => s + (t._despiked || 0), 0);
  const clean = tracks.map(({ _despiked, ...t }) => t);
  return { clip: { ...clip, tracks: clean }, removed };
}
export function smoothClip(clip, { window = 7 } = {}) {
  let smoothed = 0;
  const tracks = (clip.tracks || []).map((tr) => {
    if (tr.values.length < window) return { ...tr, values: [...tr.values] };
    const before = trackJitterMean(tr);
    const values = savgolSmooth(tr.values, window);
    if (trackJitterMean({ values }) < before) smoothed++;
    return { ...tr, values };
  });
  return { clip: { ...clip, tracks }, smoothed };
}
// Khóa gốc chống trượt: trong mỗi đoạn bàn chân chạm đất (y <= minY + 5 cm),
// giữ hips x/z bằng giá trị đầu đoạn (nội suy 3 frame ở biên để không giật).
// Không có track vị trí hông -> {changed:false, reason:'no-root-track'}.
export function lockRootXZ(clip) {
  const stats = clipStats(clip);
  const n = stats?.frames || 0;
  const rx = (clip.tracks || []).find((t) => t.axis === 'x' && t.unit === 'm' && /hips/i.test(t.bone));
  const rz = (clip.tracks || []).find((t) => t.axis === 'z' && t.unit === 'm' && /hips/i.test(t.bone));
  if (!rx || !rz) return { clip, changed: false, reason: 'no-root-track', stanceRuns: 0 };
  const footY = [];
  for (let i = 0; i < n; i++) {
    const fk = fkFrame(clip, i);
    footY.push(Math.min(fk.pos.footL[1], fk.pos.footR[1]));
  }
  const minY = Math.min(...footY);
  const contact = footY.map((y) => y <= minY + GROUND_EPS_M);
  const runs = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && contact[i] && start < 0) start = i;
    if ((i >= n || !contact[i]) && start >= 0) { runs.push([start, i - 1]); start = -1; }
  }
  const newTracks = (clip.tracks || []).map((t) => ({ ...t, values: [...t.values] }));
  const fixTrack = (tr) => {
    if (!tr) return;
    for (const [a, b] of runs) {
      if (b - a < 2) continue;
      const hold = tr.values[a];
      for (let i = a; i <= b; i++) {
        const edge = Math.min(i - a, b - i, 3) / 3; // 0 ở biên -> 1 ở giữa
        tr.values[i] = tr.values[i] * (1 - edge) + hold * edge;
      }
    }
  };
  const trx = newTracks.find((t) => t === rx || (t.bone === rx.bone && t.axis === 'x' && t.unit === 'm'));
  const trz = newTracks.find((t) => t === rz || (t.bone === rz.bone && t.axis === 'z' && t.unit === 'm'));
  fixTrack(trx); fixTrack(trz);
  return { clip: { ...clip, tracks: newTracks }, changed: true, reason: null, stanceRuns: runs.length };
}
export function cleanClip(clip, opts = {}) {
  const auditBefore = auditClip(clip);
  let working = clip;
  let spikesRemoved = 0;
  let tracksSmoothed = 0;
  if (opts.despike !== false) {
    const r = despikeClip(working, { thresholdDeg: opts.spikeDeg });
    working = r.clip; spikesRemoved = r.removed;
  }
  if (opts.smooth !== false) {
    const r = smoothClip(working, { window: opts.smoothWindow || 7 });
    working = r.clip; tracksSmoothed = r.smoothed;
  }
  let footSlide = { changed: false, reason: 'skipped' };
  if (opts.fixFootSlide) footSlide = lockRootXZ(working), working = footSlide.clip;
  const auditAfter = auditClip(working);
  return {
    clip: working,
    report: {
      spikesRemoved, tracksSmoothed,
      footSlideFixed: !!footSlide.changed, footSlideReason: footSlide.reason || null,
      stanceRuns: footSlide.stanceRuns || 0,
      auditBefore, auditAfter,
      scoreBefore: auditBefore.score, scoreAfter: auditAfter.score,
      slideBeforeM: auditBefore.footSlide.totalSlideM,
      slideAfterM: auditAfter.footSlide.totalSlideM,
    },
  };
}
export function flagRows(audit) {
  return (audit?.flags || []).map((f) => ({
    kind: f.kind, bone: f.bone, axis: f.axis || '',
    severity: f.severity, frames: f.frames.length, message: f.message,
  }));
}

// ---------- trình duyệt ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => console.error('[fbx-mocap-cleaner]', err));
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

  let origClip = null, cleanedClip = null, cleanReport = null, fileName = '';
  let abortCtl = null;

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
        if (obj.animations.length > 1) toast(`File có ${obj.animations.length} clip — cleaner chỉ lấy clip đầu tiên (${a.name}); dùng FBX Mocap Batch để tách hết.`);
      }
      fileName = f.name;
      cleanedClip = null; cleanReport = null;
      $('file-status').textContent = `${f.name} — ${origClip.name} · ${formatTime(origClip.duration)} · ${clipStats(origClip).frames} frame`;
      $('file-status').classList.remove('bad'); $('file-status').classList.add('ok');
      renderAudit('before', auditClip(origClip));
      $('btn-clean').disabled = false;
      $('audit-after').innerHTML = '';
      $('clean-result').textContent = '';
    } catch (err) { toast(`Lỗi nhập file: ${err.message}`); }
    e.target.value = '';
  });

  function renderAudit(which, audit) {
    const box = $(which === 'before' ? 'audit-before' : 'audit-after');
    const rows = flagRows(audit);
    box.innerHTML = `<p><b>Điểm audit: ${audit.score}/100</b> · ${audit.counts.high} nặng · ${audit.counts.medium} vừa · ${audit.counts.low} nhẹ · trượt chân ${audit.footSlide.totalSlideM} m</p>`
      + (rows.length
        ? `<table class="measure-table"><thead><tr><th>Cờ</th><th>Xương</th><th>Mức</th><th>Frame</th><th>Chi tiết</th></tr></thead><tbody>${rows.slice(0, 30).map((r) => `<tr><td>${escapeHtml(r.kind)}</td><td>${escapeHtml(r.bone)}${r.axis ? '.' + r.axis : ''}</td><td>${r.severity}</td><td>${r.frames}</td><td>${escapeHtml(r.message)}</td></tr>`).join('')}</tbody></table>${rows.length > 30 ? `<p class="muted">…và ${rows.length - 30} cờ nữa.</p>` : ''}`
        : `<p class="muted">${tt(lang, 'fbxMocapNoFlags')}</p>`);
  }

  $('btn-clean').addEventListener('click', async () => {
    if (!origClip) return;
    abortCtl = new AbortController();
    $('progress-box').style.display = '';
    $('btn-clean').disabled = true;
    try {
      const res = await runSteps([
        { label: 'Audit trước khi sửa…', run: async () => { window.__auditBefore = auditClip(origClip); } },
        { label: 'Gỡ spike…', run: async () => { window.__step1 = $('opt-despike').checked ? despikeClip(origClip) : { clip: origClip, removed: 0 }; } },
        { label: 'Làm mượt jitter (Savitzky-Golay 7)…', run: async () => { window.__step2 = $('opt-smooth').checked ? smoothClip(window.__step1.clip) : { clip: window.__step1.clip, smoothed: 0 }; } },
        { label: 'Sửa trượt chân (khóa gốc XZ)…', run: async () => {
          if ($('opt-footslide').checked) { const r = lockRootXZ(window.__step2.clip); window.__step3 = r; }
          else window.__step3 = { clip: window.__step2.clip, changed: false, reason: 'skipped' };
        } },
        { label: 'Audit sau khi sửa…', run: async () => {
          const auditAfter = auditClip(window.__step3.clip);
          cleanReport = {
            spikesRemoved: window.__step1.removed, tracksSmoothed: window.__step2.smoothed,
            footSlideFixed: !!window.__step3.changed, footSlideReason: window.__step3.reason || null,
            stanceRuns: window.__step3.stanceRuns || 0,
            auditBefore: window.__auditBefore, auditAfter,
            scoreBefore: window.__auditBefore.score, scoreAfter: auditAfter.score,
            slideBeforeM: window.__auditBefore.footSlide.totalSlideM,
            slideAfterM: auditAfter.footSlide.totalSlideM,
          };
          cleanedClip = window.__step3.clip;
        } },
      ], { bar, signal: abortCtl.signal });
      if (res.cancelled) { toast(tt(lang, 'fbxMocapCancelled')); return; }
      if (res.error) throw res.error;
      renderAudit('after', cleanReport.auditAfter);
      $('clean-result').textContent = `Đã làm sạch: gỡ ${cleanReport.spikesRemoved} spike · mượt ${cleanReport.tracksSmoothed} track`
        + (cleanReport.slideBeforeM != null
          ? ` · trượt chân ${cleanReport.slideBeforeM} m → ${cleanReport.slideAfterM} m`
          : ' · trượt chân không đo được (không có track vị trí hông X/Z)')
        + ` · điểm audit ${cleanReport.scoreBefore} → ${cleanReport.scoreAfter}`
        + (cleanReport.footSlideFixed ? ` · khóa gốc ${cleanReport.stanceRuns} đoạn chạm đất` : cleanReport.footSlideReason === 'no-root-track' ? ' · không có track vị trí hông nên không khóa được gốc' : '');
      $('btn-export-bvh').disabled = false;
      $('btn-export-manifest').disabled = false;
      toast('Làm sạch xong — xem bảng sau khi sửa.');
    } catch (err) { toast(`Lỗi: ${err.message}`); }
    finally { $('progress-box').style.display = 'none'; $('btn-clean').disabled = false; abortCtl = null; }
  });

  $('btn-export-bvh').addEventListener('click', () => {
    if (!cleanedClip) return;
    const text = exportBVHText(cleanedClip, { fps: cleanedClip.fps });
    download(exportFileName(fileName, `${cleanedClip.name}-cleaned`, 'bvh'), new Blob([text], { type: 'text/plain' }));
    toast(`Đã xuất BVH đã sạch (${formatBytes(text.length)}).`);
  });
  $('btn-export-manifest').addEventListener('click', () => {
    if (!cleanedClip || !cleanReport) return;
    const manifest = buildManifest({
      clips: [cleanedClip], audits: [cleanReport.auditAfter],
      notes: [`spikesRemoved=${cleanReport.spikesRemoved}`, `tracksSmoothed=${cleanReport.tracksSmoothed}`,
        `slide ${cleanReport.slideBeforeM}m -> ${cleanReport.slideAfterM}m`, `score ${cleanReport.scoreBefore} -> ${cleanReport.scoreAfter}`],
    });
    download(exportFileName(fileName, `${cleanedClip.name}-cleaned-manifest`, 'json'),
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
    toast('Đã xuất manifest JSON.');
  });
  applyI18n(lang); applyFbxMocapI18n(lang);
}
