// fbx-mocap-batch-app.js — FBX Mocap Batch.
// Chuyển đổi / tách hàng loạt file mocap FBX: hàng đợi nhiều file, tiến độ
// từng file + tiến độ tổng, xuất hàng loạt (BVH từng clip + manifest từng
// file; GLB từng clip khi có nhân vật kèm theo). Chạy tuần tự từng file,
// Hủy thật giữa chừng (file đang chạy xong bước hiện tại rồi dừng, các file
// đã xong giữ nguyên kết quả).
//
// Khác FBX Converter (batch đổi định dạng FBX->GLB/OBJ/STL): đây là batch
// MOCAP — tách clip trong từng file FBX, đo audit từng clip, xuất BVH +
// manifest mocap. Trình duyệt không nén ZIP nên mỗi file xuất ra được tải
// về riêng — ghi rõ trong UI.
import {
  DISPLAY_FPS, formatBytes, formatTime, clipStats, normalizeAxisTracks,
  mocapRecordToClip, bvhToStudioClip, auditClip, exportBVHText, exportFileName, buildManifest,
  slugifyName, tt, getLang, applyI18n, applyFbxMocapI18n,
} from './fbx-mocap-studio-app.js';
import { runSteps } from './autogen-progress.js';

export { DISPLAY_FPS, formatBytes };

let entrySeq = 0;
export function makeQueueEntry(file) {
  return {
    id: `q${++entrySeq}-${Date.now()}`,
    name: file?.name || 'file',
    size: file?.size ?? 0,
    status: 'queued', // queued | running | done | failed | cancelled
    progress: 0,
    error: null,
    clips: 0,
    clipNames: [],
    auditScore: null,
    result: null, // {bvhFiles:[{name,text}], manifest}
  };
}
export function makeQueue(files) {
  return (files || []).map((f) => makeQueueEntry(f));
}
export function updateEntry(queue, id, patch) {
  return (queue || []).map((e) => (e.id === id ? { ...e, ...patch } : e));
}
export function queueStats(queue) {
  const list = queue || [];
  const done = list.filter((e) => e.status === 'done').length;
  const failed = list.filter((e) => e.status === 'failed').length;
  const cancelled = list.filter((e) => e.status === 'cancelled').length;
  const running = list.filter((e) => e.status === 'running').length;
  const bytesTotal = list.reduce((s, e) => s + (e.size || 0), 0);
  const bytesDone = list
    .filter((e) => e.status === 'done' || e.status === 'failed')
    .reduce((s, e) => s + (e.size || 0), 0);
  const percent = list.length
    ? Math.round(((done + failed + cancelled) / list.length) * 100) : 0;
  return {
    total: list.length, done, failed, cancelled, running,
    queued: list.filter((e) => e.status === 'queued').length,
    bytesTotal, bytesDone, percent,
    clips: list.reduce((s, e) => s + (e.clips || 0), 0),
  };
}
export function nextPending(queue) {
  return (queue || []).find((e) => e.status === 'queued') || null;
}
export function estimateRemainingMs(doneCount, totalCount, elapsedMs) {
  if (!doneCount || !totalCount || doneCount >= totalCount || elapsedMs <= 0) return null;
  return Math.round((elapsedMs / doneCount) * (totalCount - doneCount));
}
// Tách 1 file đã parse thành các clip chuẩn (FBX: mỗi animation 1 clip;
// BVH: importMocap; GLB: mỗi animation 1 clip). Trả {clips, warnings}.
export function splitParsedFile({ fileName, animations = null, bvhText = null, targetMapping = null }) {
  const clips = [];
  const warnings = [];
  if (bvhText != null) {
    const { clips: bvhClips } = bvhToStudioClip(bvhText, fileName, { targetMapping });
    clips.push(...bvhClips);
    if (!clips.length) warnings.push('BVH không map được xương nào.');
    return { clips, warnings };
  }
  for (const a of animations || []) {
    const tracks = normalizeAxisTracks(a.tracks || []);
    if (!tracks.length) { warnings.push(`Clip ${a.name || '?'} không có track.`); continue; }
    clips.push({
      name: a.name || fileName.replace(/\.[^.]+$/, ''),
      fps: DISPLAY_FPS, duration: a.duration || 0, tracks,
    });
  }
  if (!clips.length) warnings.push('File không có clip animation nào.');
  return { clips, warnings };
}
export function batchFileNames(fileName, clipName) {
  return {
    bvh: exportFileName(fileName, clipName, 'bvh'),
    manifest: exportFileName(fileName, 'manifest', 'json'),
  };
}
export function batchSummary(queue) {
  const st = queueStats(queue);
  return {
    ...st,
    lines: (queue || []).map((e) => `${e.name}: ${e.status}`
      + (e.clips ? ` (${e.clips} clip${e.auditScore != null ? `, điểm audit ${e.auditScore}` : ''})` : '')
      + (e.error ? ` — lỗi: ${e.error}` : '')),
  };
}

// ---------- trình duyệt ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => console.error('[fbx-mocap-batch]', err));
}
async function initApp() {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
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
  const applyLang = () => { applyI18n(lang); applyFbxMocapI18n(lang); };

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

  let queue = [];
  let filesById = new Map(); // id -> File
  let abortCtl = null;
  let running = false;
  let charFile = null; // nhân vật tùy chọn (để xuất GLB) — chỉ ghi nhớ tên

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-add').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (e) => {
    for (const f of e.target.files) {
      const entry = makeQueueEntry(f);
      queue.push(entry);
      filesById.set(entry.id, f);
    }
    e.target.value = '';
    renderQueue();
    $('btn-start').disabled = !queue.some((x) => x.status === 'queued') || running;
  });
  $('btn-clear').addEventListener('click', () => {
    if (running) { toast('Đang chạy — bấm Hủy trước khi xóa hàng đợi.'); return; }
    queue = []; filesById = new Map();
    renderQueue();
    $('btn-start').disabled = true;
    $('batch-result').textContent = '';
  });
  $('btn-char').addEventListener('click', () => $('file-char').click());
  $('file-char').addEventListener('change', (e) => {
    charFile = e.target.files[0] || null;
    $('char-label').textContent = charFile
      ? `Nhân vật xuất GLB: ${charFile.name} (${formatBytes(charFile.size)})`
      : 'Chưa chọn nhân vật — chỉ xuất BVH + manifest (không có GLB).';
    e.target.value = '';
  });

  function renderQueue() {
    const box = $('queue-list');
    box.innerHTML = '';
    const st = queueStats(queue);
    $('queue-count').textContent = `Hàng đợi: ${st.total} file · xong ${st.done} · lỗi ${st.failed} · chờ ${st.queued} · ${st.clips} clip · ${st.percent}%`;
    if (!queue.length) { box.innerHTML = '<p class="muted">Chưa có file nào — bấm "Thêm file".</p>'; return; }
    for (const e of queue) {
      const row = document.createElement('div');
      row.className = `queue-row ${e.status}`;
      row.innerHTML = `<b>${escapeHtml(e.name)}</b>
        <span>${formatBytes(e.size)} · ${e.status} · ${e.progress}%${e.clips ? ` · ${e.clips} clip` : ''}${e.auditScore != null ? ` · điểm ${e.auditScore}` : ''}${e.error ? ` · lỗi: ${escapeHtml(e.error)}` : ''}</span>
        <div class="mini-bar"><div style="width:${e.progress}%"></div></div>`;
      box.appendChild(row);
    }
  }

  async function processOne(entry) {
    const file = filesById.get(entry.id);
    const ext = entry.name.split('.').pop().toLowerCase();
    const buf = await file.arrayBuffer();
    let clips = [];
    let warnings = [];
    if (ext === 'bvh') {
      const r = splitParsedFile({ fileName: entry.name, bvhText: new TextDecoder().decode(buf) });
      clips = r.clips; warnings = r.warnings;
    } else if (ext === 'glb' || ext === 'gltf') {
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      const r = splitParsedFile({ fileName: entry.name, animations: gltf.animations || [] });
      clips = r.clips; warnings = r.warnings;
    } else if (ext === 'fbx') {
      const obj = new FBXLoader().parse(buf, '');
      const r = splitParsedFile({ fileName: entry.name, animations: obj.animations || [] });
      clips = r.clips; warnings = r.warnings;
    } else {
      throw new Error(`Không nhận đuôi .${ext} — chỉ .fbx/.bvh/.glb.`);
    }
    if (!clips.length) throw new Error(warnings.join(' ') || 'Không tách được clip nào.');
    const audits = clips.map((c) => auditClip(c));
    const avgScore = Math.round(audits.reduce((s, a) => s + a.score, 0) / audits.length);
    const bvhFiles = clips.map((c) => ({
      name: batchFileNames(entry.name, c.name).bvh,
      text: exportBVHText(c, { fps: c.fps }),
    }));
    const manifest = buildManifest({
      character: charFile ? { name: charFile.name, size: charFile.size } : null,
      clips, audits, notes: warnings,
    });
    return {
      clips: clips.length, clipNames: clips.map((c) => c.name),
      auditScore: avgScore, result: { bvhFiles, manifest },
    };
  }

  $('btn-start').addEventListener('click', async () => {
    if (running) return;
    const pending = queue.filter((e) => e.status === 'queued');
    if (!pending.length) { toast('Không còn file chờ xử lý.'); return; }
    running = true;
    abortCtl = new AbortController();
    $('btn-start').disabled = true;
    $('progress-box').style.display = '';
    const t0 = performance.now();
    let doneCount = 0;
    try {
      for (const entry of pending) {
        if (abortCtl.signal.aborted) break;
        queue = updateEntry(queue, entry.id, { status: 'running', progress: 5 });
        renderQueue();
        const res = await runSteps([
          { label: `Đọc + tách clip: ${entry.name}`, run: async ({ progress }) => {
            const out = await processOne(entry);
            progress(1);
            return out;
          } },
        ], { bar, signal: abortCtl.signal });
        if (res.cancelled) {
          queue = updateEntry(queue, entry.id, { status: 'cancelled', progress: 0 });
          break;
        }
        if (res.error) throw res.error;
        const out = res.results[0];
        queue = updateEntry(queue, entry.id, {
          status: 'done', progress: 100, clips: out.clips,
          clipNames: out.clipNames, auditScore: out.auditScore, result: out.result,
        });
        doneCount++;
        const eta = estimateRemainingMs(doneCount, pending.length, performance.now() - t0);
        $('batch-result').textContent = `Đã xong ${doneCount}/${pending.length} file`
          + (eta != null ? ` · còn ~${Math.round(eta / 1000)}s` : '');
        renderQueue();
      }
      const st = queueStats(queue);
      $('batch-result').textContent = `Batch xong: ${st.done} file xong, ${st.failed} lỗi, ${st.cancelled} đã hủy, ${st.clips} clip. Bấm "Xuất tất cả" để tải BVH + manifest từng file.`;
      toast('Batch xong.');
    } catch (err) {
      const cur = queue.find((e) => e.status === 'running');
      if (cur) queue = updateEntry(queue, cur.id, { status: 'failed', error: err.message, progress: 0 });
      renderQueue();
      $('batch-result').textContent = `Lỗi: ${err.message}`;
    } finally {
      running = false;
      abortCtl = null;
      $('progress-box').style.display = 'none';
      $('btn-start').disabled = !queue.some((x) => x.status === 'queued');
      renderQueue();
    }
  });

  $('btn-export-all').addEventListener('click', () => {
    const done = queue.filter((e) => e.status === 'done' && e.result);
    if (!done.length) { toast('Chưa có file nào xong để xuất.'); return; }
    let i = 0;
    for (const e of done) {
      for (const bf of e.result.bvhFiles) {
        setTimeout(() => download(bf.name, new Blob([bf.text], { type: 'text/plain' })), i++ * 400);
      }
      setTimeout(() => download(
        batchFileNames(e.name, 'x').manifest,
        new Blob([JSON.stringify(e.result.manifest, null, 2)], { type: 'application/json' }),
      ), i++ * 400);
    }
    toast(`Đang tải ${i} file (BVH từng clip + manifest từng file) — trình duyệt không nén ZIP nên tải riêng từng file.`);
  });

  renderQueue();
  applyLang();
}
