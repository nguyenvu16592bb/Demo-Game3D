// fbx-splitter-app.js — FBX Splitter: tach tung clip animation trong 1 file
// FBX ra 1 file GLB rieng (nhan vat + chi clip do).
//
// Ghi ro: trinh duyet KHONG xuat duoc FBX truc tiep (three.js khong co FBX
// writer) nen moi clip tach ra la file GLB — mo duoc bang Blender / Unity /
// gltf-viewer. Moi GLB duoc kiem lai ngay sau khi xuat (parse lai bang
// GLTFLoader, doi 1 clip duy nhat dung ten).
//
// Pure helpers duoc export va chay duoc tren Node (khong import `three`,
// khong cham DOM) — test o test/test-fbx-splitter.js. Phan browser chi chay
// khi co `document`, nap three r160 / FBXLoader / GLTFExporter / GLTFLoader /
// SkeletonUtils qua dynamic import (importmap o tools/fbx-splitter.html).
// Clone nhan vat dung SkeletonUtils.clone (ghi lai skeleton dung —
// Object3D.clone(true) thuong se lam hong skinning).
//
// formatBytes / formatNumber / describeClip / parseFBXHeader duoc dinh nghia
// TAI DAY thay vi import tu js/fbx-inspector-app.js: file do tu khoi dong
// Viewer cua no ngay khi import trong trinh duyet (can #viewport cua trang
// Inspector) nen import no tu trang khac se crash. Logic giu y het ban goc
// (cung cong thuc fps estimate, cung nhan version) de ket qua nhat quan.

// ---------- format helpers (cung quy uoc voi cac app FBX khac) ----------
export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

export function formatNumber(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error('parseFBXHeader expects an ArrayBuffer, Uint8Array or Buffer');
}

// FBX header only (no full parse): binary files carry the version as a
// little-endian uint32 at offset 23, right after the 23-byte magic
// "Kaydara FBX Binary  \0". ASCII files carry "FBXVersion: NNNN".
export function parseFBXHeader(buf) {
  const u8 = toU8(buf);
  if (u8.length < 27) throw new Error('File FBX quá ngắn (dưới 27 byte)');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = String.fromCharCode(...u8.subarray(0, 7));
  if (magic === 'Kaydara') {
    const version = dv.getUint32(23, true);
    if (!version || version < 1000 || version > 9999) throw new Error('Không đọc được phiên bản FBX binary (offset 23)');
    return { format: 'binary', version, versionLabel: fbxVersionLabel(version) };
  }
  const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 4096)));
  const m = head.match(/FBXVersion\s*:\s*(\d{4})/);
  if (m) {
    const version = parseInt(m[1], 10);
    return { format: 'ascii', version, versionLabel: fbxVersionLabel(version) };
  }
  throw new Error('Không phải file FBX (không thấy magic binary "Kaydara" hay "FBXVersion" ASCII)');
}

export function fbxVersionLabel(version) {
  if (!version) return '—';
  return `${Math.floor(version / 1000)}.${Math.floor((version % 1000) / 100)}`;
}

// "Hips.position" -> { node: 'Hips', property: 'position' }
// "Head.morphTargetInfluences[2]" -> { node: 'Head', property: 'morph', morphIndex: 2 }
export function parseTrackName(name = '') {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { node: name || '(không rõ)', property: '(không rõ)', morphIndex: null };
  const node = name.slice(0, dot);
  const prop = name.slice(dot + 1);
  const morph = prop.match(/^morphTargetInfluences\[(\d+)\]$/);
  if (morph) return { node, property: 'morph', morphIndex: parseInt(morph[1], 10) };
  return { node, property: prop, morphIndex: null };
}

// One clip, summarised: duration, track count, total keys, per-track detail
// and an fps estimate. FBX itself stores no fps, so fps is ESTIMATED as
// 1 / (smallest positive gap between consecutive key times) across all
// tracks and is labelled as such everywhere it is shown.
export function describeClip(clip) {
  const tracks = (clip.tracks || []).map((t) => {
    const parsed = parseTrackName(t.name || '');
    const times = t.times || [];
    return {
      name: t.name || '(không tên)',
      node: parsed.node,
      property: parsed.property,
      morphIndex: parsed.morphIndex,
      keys: times.length,
      firstTime: times.length ? +times[0].toFixed(4) : null,
      lastTime: times.length ? +times[times.length - 1].toFixed(4) : null,
    };
  });
  const totalKeys = tracks.reduce((a, t) => a + t.keys, 0);
  let minGap = Infinity;
  for (const t of clip.tracks || []) {
    const times = t.times || [];
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - times[i - 1];
      if (gap > 0 && gap < minGap) minGap = gap;
    }
  }
  const fpsEstimate = Number.isFinite(minGap) ? Math.round((1 / minGap) * 100) / 100 : null;
  const duration = typeof clip.duration === 'number' ? clip.duration : 0;
  const frames = fpsEstimate ? Math.round(duration * fpsEstimate) + 1 : null;
  return {
    name: clip.name || '(không tên)',
    duration: Math.round(duration * 1000) / 1000,
    frames,
    fpsEstimate,
    tracks: tracks.length,
    totalKeys,
    trackDetails: tracks,
  };
}

export const TEXTURE_SLOTS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
  'emissiveMap', 'bumpMap', 'displacementMap', 'alphaMap',
];

// ---------- ten file ----------
export function sanitizeClipName(name) {
  const s = String(name ?? '').trim().replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return s || 'clip';
}

export function stripExtension(fileName) {
  const base = String(fileName ?? '').split(/[\\/]/).pop();
  return base.replace(/\.[^.]+$/, '') || 'model';
}

export function clipOutputName(baseFileName, clipName) {
  return `${sanitizeClipName(stripExtension(baseFileName))}_${sanitizeClipName(clipName)}.glb`;
}

// ---------- cat khung ----------
export function clampFrameRange(from, to, maxFrames) {
  const max = Math.max(1, Math.floor(Number(maxFrames) || 1));
  let f = Math.floor(Number(from));
  let t = Math.floor(Number(to));
  if (!Number.isFinite(f)) f = 1;
  if (!Number.isFinite(t)) t = max;
  f = Math.max(1, Math.min(max, f));
  t = Math.max(1, Math.min(max, t));
  if (f > t) { const tmp = f; f = t; t = tmp; }
  return { from: f, to: t, maxFrames: max };
}

function sampleValues(times, values, itemSize, t) {
  // Noi suy tuyen tinh gia tri tai thoi diem t (clamp 2 dau).
  const n = times.length;
  if (n === 0) return new Array(itemSize).fill(0);
  if (t <= times[0]) return Array.from(values.slice(0, itemSize));
  if (t >= times[n - 1]) return Array.from(values.slice((n - 1) * itemSize, n * itemSize));
  let i = 0;
  while (i < n - 2 && times[i + 1] < t) i++;
  const t0 = times[i], t1 = times[i + 1];
  const a = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
  const out = new Array(itemSize);
  for (let k = 0; k < itemSize; k++) {
    out[k] = values[i * itemSize + k] * (1 - a) + values[(i + 1) * itemSize + k] * a;
  }
  return out;
}

function normalizeQuat(values, offset) {
  const x = values[offset], y = values[offset + 1], z = values[offset + 2], w = values[offset + 3];
  const len = Math.hypot(x, y, z, w);
  if (len > 0) {
    values[offset] = x / len; values[offset + 1] = y / len;
    values[offset + 2] = z / len; values[offset + 3] = w / len;
  }
}

// Cat 1 track ve khoang [t0, t1] (giay) roi dich ve bat dau 0.
// Luon chen key noi suy o 2 bien (neu can) nen track cat ra co it nhat 1 key.
export function trimTrackKeys(times, values, itemSize, t0, t1, opts = {}) {
  const ts = Array.from(times || []);
  const vs = Array.from(values || []);
  const size = Math.max(1, Math.floor(itemSize) || 1);
  const isQuat = !!opts.quaternion && size === 4;
  if (ts.length === 0) return { times: [], values: [] };
  if (t1 < t0) { const tmp = t0; t0 = t1; t1 = tmp; }
  const dur = t1 - t0;
  const outTimes = [0];
  const outValues = sampleValues(ts, vs, size, t0);
  const EPS = 1e-6;
  for (let i = 0; i < ts.length; i++) {
    if (ts[i] > t0 + EPS && ts[i] < t1 - EPS) {
      outTimes.push(+(ts[i] - t0).toFixed(6));
      for (let k = 0; k < size; k++) outValues.push(vs[i * size + k]);
    }
  }
  if (dur > EPS) {
    outTimes.push(+dur.toFixed(6));
    outValues.push(...sampleValues(ts, vs, size, t1));
  }
  if (isQuat) {
    for (let o = 0; o < outValues.length; o += 4) normalizeQuat(outValues, o);
  }
  return { times: outTimes, values: outValues };
}

// Cat 1 clip (dang plain: {name, duration, tracks:[{name,times,values,itemSize}]})
// ve khoang khung [fromFrame, toFrame] (1-based, bao ca 2 dau).
// Tra {trimmed, clip, fromFrame, toFrame, frames, fps}.
export function trimClipData(clip, fromFrame, toFrame, fps) {
  const duration = typeof clip.duration === 'number' ? clip.duration : 0;
  const fpsNum = Number(fps);
  const frames = Number.isFinite(fpsNum) && fpsNum > 0
    ? Math.round(duration * fpsNum) + 1 : null;
  if (!frames) return { trimmed: false, clip, fromFrame: 1, toFrame: 1, frames: null, fps: null };
  const range = clampFrameRange(fromFrame, toFrame, frames);
  if (range.from === 1 && range.to === frames) {
    return { trimmed: false, clip, fromFrame: 1, toFrame: frames, frames, fps: fpsNum };
  }
  const t0 = (range.from - 1) / fpsNum;
  const t1 = (range.to - 1) / fpsNum;
  const tracks = [];
  for (const tr of clip.tracks || []) {
    const itemSize = tr.itemSize || (tr.values && tr.times ? Math.round(tr.values.length / Math.max(1, tr.times.length)) : 0) || 1;
    const cut = trimTrackKeys(tr.times, tr.values, itemSize, t0, t1, { quaternion: /\.quaternion$/.test(tr.name || '') });
    if (cut.times.length) tracks.push({ name: tr.name, times: cut.times, values: cut.values, itemSize });
  }
  return {
    trimmed: true,
    clip: { name: clip.name, duration: +(t1 - t0).toFixed(6), tracks },
    fromFrame: range.from, toFrame: range.to, frames, fps: fpsNum,
  };
}

// Ke hoach tach: clips la mang describeClip, selected la cac index duoc chon,
// ranges la Map/object idx -> {from, to}.
export function buildSplitPlan(clips, selected, ranges, baseFileName) {
  const sel = new Set(Array.isArray(selected) ? selected : [...(selected || [])]);
  const plan = [];
  (clips || []).forEach((c, idx) => {
    if (!sel.has(idx)) return;
    const maxFrames = c.frames || 1;
    const r = (ranges && (ranges instanceof Map ? ranges.get(idx) : ranges[idx])) || {};
    const range = clampFrameRange(r.from ?? 1, r.to ?? maxFrames, maxFrames);
    plan.push({
      index: idx,
      clipName: c.name || '(không tên)',
      outName: clipOutputName(baseFileName, c.name || 'clip'),
      fromFrame: range.from,
      toFrame: range.to,
      frames: maxFrames,
      fps: c.fpsEstimate ?? null,
      trimmed: range.from > 1 || range.to < maxFrames,
    });
  });
  return plan;
}

// ---------- browser app (chi chay khi co document) ----------
if (typeof document !== 'undefined') {
  startFbxSplitterApp();
}

async function startFbxSplitterApp() {
  const $ = (id) => document.getElementById(id);
  // Gắn listener nhập file NGAY, trước khi nạp three.js (dynamic import mất
  // nhiều giây trên máy chậm): file chọn/thả trước lúc app sẵn sàng sẽ mất
  // im lặng vì sự kiện change/drop không fire lại — trang trông như từ chối
  // file (đo thật bằng trình duyệt 2026-12-01, builder2 retest: nhập file
  // 5 s sau khi mở trang không nạp được gì, vẫn "Chưa tải file FBX").
  // Mẫu này giống js/glb-optimizer-app.js (handlePicked + queuedFile).
  let appReady = false;
  let queuedFile = null;
  const handlePicked = (file) => {
    if (!file) return;
    if (!appReady) {
      queuedFile = file;
      const st = $('char-status');
      if (st) { st.textContent = `Đang nhập ${file.name}…`; st.className = 'status'; }
      return;
    }
    loadFile(file);
  };
  $('file-input').addEventListener('change', (e) => { if (e.target.files[0]) handlePicked(e.target.files[0]); e.target.value = ''; });
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const dzEarly = $('dropzone');
  dzEarly.addEventListener('click', () => $('file-input').click());
  dzEarly.addEventListener('dragover', (e) => { e.preventDefault(); dzEarly.classList.add('drag'); });
  dzEarly.addEventListener('dragleave', () => dzEarly.classList.remove('drag'));
  dzEarly.addEventListener('drop', (e) => {
    e.preventDefault();
    dzEarly.classList.remove('drag');
    if (e.dataTransfer.files[0]) handlePicked(e.dataTransfer.files[0]);
  });

  const THREE = await import('three');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { clone: cloneSkinned } = await import('three/addons/utils/SkeletonUtils.js');

  const toast = (msg) => {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 4500);
  };
  const nowTime = () => new Date().toLocaleTimeString('vi-VN');
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = {
    file: null, fileName: '', object: null, animations: [], clips: [],
    selected: new Set(), ranges: new Map(), results: [],
    splitting: false, downloading: false, cancelRequested: false,
  };
  // Cho probe trinh duyet that doc ket qua.
  window.__fbxSplitter = state;

  const logLines = [];
  function log(step, msg) {
    const line = `[${nowTime()}] ${step}: ${msg}`;
    logLines.push(line);
    state.log = logLines;
    const list = $('log-list');
    if (!list) return;
    const li = document.createElement('li');
    li.textContent = line;
    list.prepend(li);
    while (list.children.length > 200) list.removeChild(list.lastChild);
  }

  function setStatus(text, ok) {
    const el = $('char-status');
    el.textContent = text;
    el.className = 'status ' + (ok ? 'ok' : 'bad');
  }
  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file .fbx.',
      'Tiếp theo: chọn clip cần tách rồi bấm “Tách clip đã chọn”.',
      'Tiếp theo: bấm “Tải tất cả” hoặc tải từng file GLB.',
    ][Math.min(n, 2)];
  }

  // ----- progress: % + ten buoc + thoi gian chay + ETA + Huy that -----
  let progressStart = 0;
  function showProgress(show) { $('split-progress').style.display = show ? 'block' : 'none'; }
  function updateProgress(done, total, stepLabel) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    $('apb-label').textContent = stepLabel;
    $('apb-pct').textContent = `${pct}%`;
    $('apb-fill').style.width = `${pct}%`;
    const elapsed = (performance.now() - progressStart) / 1000;
    const eta = done > 0 && total > done ? Math.max(0, (elapsed / done) * (total - done)) : 0;
    $('apb-time').textContent = `Đã chạy ${elapsed.toFixed(0)}s`;
    $('apb-eta').textContent = done >= total ? 'Xong.' : `Còn ~${eta.toFixed(0)}s (${done}/${total})`;
    $('apb-cancel').style.display = done >= total ? 'none' : '';
  }
  function progressDone(ok, label) {
    const box = $('split-progress');
    box.classList.remove('done', 'failed', 'cancelled');
    box.classList.add(ok === true ? 'done' : ok === false ? 'failed' : 'cancelled');
    $('apb-label').textContent = label;
  }

  // ----- nap file -----
  async function loadFile(file) {
    if (!file || !/\.fbx$/i.test(file.name)) {
      toast('Chọn 1 file .fbx.');
      return;
    }
    setStatus('Đang đọc FBX…', false);
    setStep(0);
    log('Đọc FBX', `Đang parse ${file.name} (${formatBytes(file.size)})…`);
    try {
      await new Promise((r) => setTimeout(r, 30)); // de UI kip ve
      const buf = await file.arrayBuffer();
      const header = parseFBXHeader(new Uint8Array(buf.slice(0, Math.min(buf.byteLength, 4096))));
      const obj = new FBXLoader().parse(buf, '');
      state.file = file;
      state.fileName = file.name;
      state.object = obj;
      state.animations = obj.animations || [];
      state.clips = state.animations.map(describeClip);
      state.selected = new Set(state.clips.map((_, i) => i));
      state.ranges = new Map();
      state.results = [];
      renderFileInfo(header);
      renderClipTable();
      renderResults();
      $('btn-split').disabled = state.clips.length === 0;
      $('btn-select-all').disabled = state.clips.length === 0;
      $('btn-deselect-all').disabled = state.clips.length === 0;
      if (state.clips.length === 0) {
        setStatus('File không có clip nào', false);
        log('Đọc FBX', 'File nạp xong nhưng KHÔNG có clip animation nào — không tách được.');
        toast('File này không có clip animation nào.');
      } else {
        setStatus(`${state.clips.length} clip — sẵn sàng tách`, true);
        log('Đọc FBX', `Xong: ${state.clips.length} clip (${state.clips.map((c) => c.name).join(', ')}), FBX ${header.format} v${header.versionLabel || '?'}.`);
        setStep(1);
      }
    } catch (err) {
      console.error(err);
      setStatus('Lỗi đọc file', false);
      log('Lỗi', `Không đọc được file FBX: ${err.message}`);
      toast(`Không đọc được "${file.name}": ${err.message}`);
    }
  }

  function renderFileInfo(header) {
    let tris = 0, verts = 0, meshes = 0, bones = 0;
    state.object.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        const pos = o.geometry?.attributes?.position;
        if (pos) verts += pos.count;
        const idx = o.geometry?.index;
        tris += Math.round((idx ? idx.count : pos ? pos.count : 0) / 3);
      }
      if (o.isBone) bones++;
    });
    $('file-info').innerHTML =
      `<b>${escapeHtml(state.fileName)}</b> — ${formatBytes(state.file.size)}<br>` +
      `FBX ${escapeHtml(header.format)} v${escapeHtml(header.versionLabel || '?')} · ` +
      `${formatNumber(meshes)} mesh · ${formatNumber(tris)} tris · ${formatNumber(verts)} verts · ${formatNumber(bones)} xương · ${state.clips.length} clip`;
    $('results').innerHTML =
      `<div class="stat-grid"><div><b>${state.clips.length}</b><span>clip trong file</span></div>` +
      `<div><b>${formatNumber(tris)}</b><span>tam giác</span></div>` +
      `<div><b>${formatNumber(bones)}</b><span>xương</span></div>` +
      `<div><b>${formatNumber(meshes)}</b><span>mesh</span></div></div>` +
      `<p class="muted">Trình duyệt không xuất được FBX trực tiếp (three.js không có FBX writer) nên mỗi clip tách ra là file <b>GLB</b> — mở được bằng Blender / Unity / gltf-viewer.</p>`;
  }

  function renderClipTable() {
    const tbody = $('clip-rows');
    tbody.innerHTML = '';
    state.clips.forEach((c, idx) => {
      const tr = document.createElement('tr');
      const maxF = c.frames || 1;
      const r = state.ranges.get(idx) || { from: 1, to: maxF };
      tr.innerHTML =
        `<td><input type="checkbox" data-idx="${idx}" ${state.selected.has(idx) ? 'checked' : ''} aria-label="Chọn clip ${escapeHtml(c.name)}"></td>` +
        `<td><b>${escapeHtml(c.name)}</b></td>` +
        `<td>${c.frames ?? '—'}</td>` +
        `<td>${c.fpsEstimate ?? '—'}</td>` +
        `<td>${c.duration}s</td>` +
        `<td>${c.tracks}</td>` +
        `<td class="range-cell"><input type="number" data-from="${idx}" min="1" max="${maxF}" value="${r.from}" aria-label="Từ khung">–<input type="number" data-to="${idx}" min="1" max="${maxF}" value="${r.to}" aria-label="Đến khung"></td>` +
        `<td class="muted outname">${escapeHtml(clipOutputName(state.fileName, c.name))}</td>`;
      tbody.appendChild(tr);
    });
    tbody.querySelectorAll('input[type=checkbox]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const i = Number(cb.dataset.idx);
        if (cb.checked) state.selected.add(i); else state.selected.delete(i);
        updateSplitButton();
      });
    });
    tbody.querySelectorAll('input[data-from]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const i = Number(inp.dataset.from);
        const cur = state.ranges.get(i) || { from: 1, to: state.clips[i].frames || 1 };
        state.ranges.set(i, { from: Number(inp.value), to: cur.to });
        refreshOutName(i);
      });
    });
    tbody.querySelectorAll('input[data-to]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const i = Number(inp.dataset.to);
        const cur = state.ranges.get(i) || { from: 1, to: state.clips[i].frames || 1 };
        state.ranges.set(i, { from: cur.from, to: Number(inp.value) });
        refreshOutName(i);
      });
    });
    updateSplitButton();
  }

  function refreshOutName(idx) {
    // Ten file xuat khong doi theo khoang cat — chi can cap nhat khi doi ten clip (khong co).
  }
  function updateSplitButton() {
    $('btn-split').disabled = state.selected.size === 0 || state.splitting;
    $('btn-split').textContent = state.selected.size
      ? `Tách ${state.selected.size} clip đã chọn → GLB`
      : 'Tách clip đã chọn → GLB';
  }

  function stripTextures(obj) {
    // Bo TAT CA texture (tuy chon "bo texture"): tra ve so slot da bo.
    let dropped = 0;
    obj.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const slot of TEXTURE_SLOTS) {
          if (slot in m && m[slot]) { m[slot] = null; dropped++; }
        }
        m.needsUpdate = true;
      }
    });
    return { dropped, kept: 0 };
  }

  // Anh cua 1 texture co du lieu that de GLTFExporter xu ly duoc khong?
  // FBX chi tham chieu file texture ngoai (.fbm/) ma khong di kem file thi
  // FBXLoader tao Texture voi image = null — GLTFExporter se throw
  // "No valid image data found" neu khong loc truoc.
  function textureImageIsValid(img) {
    if (!img || typeof img !== 'object') return false;
    if (img.data !== undefined) { // DataTexture: {data, width, height}
      return Number.isFinite(img.width) && Number.isFinite(img.height)
        && img.width > 0 && img.height > 0 && img.data != null;
    }
    if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
      return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
    }
    if (typeof HTMLVideoElement !== 'undefined' && img instanceof HTMLVideoElement) {
      return img.videoWidth > 0 && img.videoHeight > 0;
    }
    // canvas / ImageBitmap / ImageData / OffscreenCanvas
    return Number.isFinite(img.width) && Number.isFinite(img.height) && img.width > 0 && img.height > 0;
  }

  async function waitForTextureImages(obj, timeoutMs = 3000) {
    // Texture nhung trong FBX nap anh bat dong bo (data-URL) — doi toi da
    // timeoutMs de anh kip load xong roi moi ket luan anh nao hong.
    const imgs = new Set();
    obj.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const slot of TEXTURE_SLOTS) {
          const t = m[slot];
          if (t && t.image instanceof HTMLImageElement && !t.image.complete) imgs.add(t.image);
        }
      }
    });
    if (!imgs.size) return;
    await Promise.race([
      Promise.all([...imgs].map((im) => new Promise((res) => {
        im.addEventListener('load', res, { once: true });
        im.addEventListener('error', res, { once: true });
      }))),
      new Promise((r) => setTimeout(r, timeoutMs)),
    ]);
  }

  // Loc texture truoc khi xuat GLB: giu lai chi nhung slot co anh that.
  // Tra {dropped, kept}. Neu keepTextures=false thi bo tat ca.
  async function sanitizeTextures(obj, keepTextures) {
    if (!keepTextures) return stripTextures(obj);
    await waitForTextureImages(obj);
    let dropped = 0, kept = 0;
    obj.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const slot of TEXTURE_SLOTS) {
          const t = m[slot];
          if (!t) continue;
          if (textureImageIsValid(t.image)) kept++;
          else { m[slot] = null; dropped++; }
        }
        m.needsUpdate = true;
      }
    });
    return { dropped, kept };
  }

  function trimThreeClip(clip, fromFrame, toFrame, fps) {
    const plain = {
      name: clip.name,
      duration: clip.duration,
      tracks: clip.tracks.map((t) => ({
        name: t.name,
        times: Array.from(t.times),
        values: Array.from(t.values),
        itemSize: t.getValueSize ? t.getValueSize() : 1,
      })),
    };
    const cut = trimClipData(plain, fromFrame, toFrame, fps);
    if (!cut.trimmed) return clip;
    const tracks = cut.clip.tracks.map((t) => {
      const orig = clip.tracks.find((x) => x.name === t.name);
      const Ctor = orig ? orig.constructor : THREE.NumberKeyframeTrack;
      return new Ctor(t.name, Float32Array.from(t.times), Float32Array.from(t.values));
    });
    return new THREE.AnimationClip(clip.name, cut.clip.duration, tracks);
  }

  function exportGLBAsync(scene, animations) {
    return new Promise((resolve, reject) => {
      new GLTFExporter().parse(scene, (result) => resolve(result), (err) => reject(err), { binary: true, animations });
    });
  }

  async function verifyGLB(arrayBuffer, clipName, expectDuration) {
    const res = await new GLTFLoader().parseAsync(arrayBuffer, '');
    const anims = res.animations || [];
    const ok = anims.length === 1 && anims[0].name === clipName
      && Math.abs(anims[0].duration - expectDuration) < 0.08;
    let meshes = 0, bones = 0;
    res.scene.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) meshes++; if (o.isBone) bones++; });
    return { ok, detail: `${anims.length} clip (${anims.map((a) => a.name).join(', ') || 'không có'}), ${meshes} mesh, ${bones} xương`, anims: anims.length };
  }

  function renderResults() {
    const list = $('result-list');
    list.innerHTML = '';
    if (!state.results.length) {
      list.innerHTML = '<li class="muted">Chưa có file nào được tách.</li>';
      $('btn-download-all').disabled = true;
      return;
    }
    state.results.forEach((r, i) => {
      const li = document.createElement('li');
      if (r.error) {
        li.innerHTML = `<b>${escapeHtml(r.outName)}</b> — ❌ lỗi: ${escapeHtml(r.error)}`;
        list.appendChild(li);
        return;
      }
      li.innerHTML = `<b>${escapeHtml(r.outName)}</b> — ${formatBytes(r.bytes)} · clip “${escapeHtml(r.clipName)}”${r.trimmed ? ` · đã cắt khung ${r.fromFrame}–${r.toFrame}` : ''} · kiểm lại: ${r.verified ? '✅ đúng 1 clip' : '⚠️ ' + escapeHtml(r.verifyDetail)}`;
      const btn = document.createElement('button');
      btn.textContent = 'Tải file này';
      btn.style.minHeight = '36px';
      btn.addEventListener('click', () => downloadBlob(r.blob, r.outName));
      li.appendChild(document.createTextNode(' '));
      li.appendChild(btn);
      list.appendChild(li);
    });
    const downloadable = state.results.filter((r) => r.blob);
    $('btn-download-all').disabled = state.downloading || downloadable.length === 0;
    $('btn-download-all').textContent = `Tải tất cả (${downloadable.length} file)`;
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ----- tach -----
  async function splitSelected() {
    if (state.splitting || !state.object || state.selected.size === 0) return;
    const keepTextures = $('opt-keep-textures').checked;
    const plan = buildSplitPlan(state.clips, [...state.selected], state.ranges, state.fileName);
    state.splitting = true;
    state.cancelRequested = false;
    state.results = [];
    renderResults();
    progressStart = performance.now();
    showProgress(true);
    $('split-progress').classList.remove('done', 'failed', 'cancelled');
    $('btn-split').disabled = true;
    $('btn-download-all').disabled = true;
    $('apb-cancel').style.display = '';
    setStatus('Đang tách…', false);
    log('Tách clip', `Bắt đầu tách ${plan.length} clip (${keepTextures ? 'giữ texture' : 'bỏ texture'})…`);
    let done = 0, okCount = 0;
    for (const item of plan) {
      if (state.cancelRequested) { log('Tách clip', 'Đã hủy theo yêu cầu — dừng trước clip tiếp theo.'); break; }
      updateProgress(done, plan.length, `Đang tách: ${item.clipName} (${done + 1}/${plan.length})`);
      const srcClip = state.animations[item.index];
      try {
        log('Tách clip', `Clone nhân vật cho clip “${item.clipName}”…`);
        const sceneClone = cloneSkinned(state.object);
        // SkeletonUtils.clone CHIA SE material voi goc (Mesh.copy giu tham
        // chieu material) — clone rieng material cho ban xuat, neu khong
        // sanitizeTextures (gan null cac slot) se boc texture khoi chinh
        // model goc va cac lan tach sau se am tham mat texture.
        sceneClone.traverse((o) => {
          if ((o.isMesh || o.isSkinnedMesh) && o.material) {
            o.material = Array.isArray(o.material)
              ? o.material.map((m) => m.clone())
              : o.material.clone();
          }
        });
        const texInfo = await sanitizeTextures(sceneClone, keepTextures);
        if (texInfo.dropped > 0) {
          log('Tách clip', keepTextures
            ? `Đã bỏ ${texInfo.dropped} texture không có dữ liệu ảnh (file FBX chỉ tham chiếu file texture ngoài, không đi kèm) — giữ ${texInfo.kept} texture còn ảnh; material giữ lại màu.`
            : `Đã bỏ ${texInfo.dropped} texture theo tùy chọn “bỏ texture”.`);
        }
        const clip = trimThreeClip(srcClip, item.fromFrame, item.toFrame, item.fps || state.clips[item.index].fpsEstimate);
        if (item.trimmed) log('Tách clip', `Đã cắt clip “${item.clipName}” về khung ${item.fromFrame}–${item.toFrame} (${clip.duration.toFixed(2)}s).`);
        if (state.cancelRequested) break;
        log('Tách clip', `Xuất GLB cho “${item.clipName}” bằng GLTFExporter…`);
        const result = await exportGLBAsync(sceneClone, [clip]);
        const bytes = result instanceof ArrayBuffer ? result.byteLength : result.length;
        const blob = new Blob([result], { type: 'model/gltf-binary' });
        log('Tách clip', `Kiểm lại GLB “${item.outName}” (${formatBytes(bytes)})…`);
        let verified = false, verifyDetail = '';
        try {
          const v = await verifyGLB(await blob.arrayBuffer(), item.clipName, clip.duration);
          verified = v.ok; verifyDetail = v.detail;
        } catch (err) { verifyDetail = `không kiểm lại được: ${err.message}`; }
        state.results.push({
          clipName: item.clipName, outName: item.outName, blob, bytes,
          trimmed: item.trimmed, fromFrame: item.fromFrame, toFrame: item.toFrame,
          verified, verifyDetail, error: null,
        });
        done++;
        if (verified) okCount++;
        log('Tách clip', `Xong “${item.outName}”: ${formatBytes(bytes)} — kiểm lại ${verified ? '✅ đúng 1 clip' : '⚠️ ' + verifyDetail}.`);
      } catch (err) {
        // 1 clip loi khong duoc phep lam hong ca lo tach: ghi loi, tach tiep clip sau.
        console.error(err);
        state.results.push({
          clipName: item.clipName, outName: item.outName, blob: null, bytes: 0,
          trimmed: item.trimmed, fromFrame: item.fromFrame, toFrame: item.toFrame,
          verified: false, verifyDetail: '', error: err.message,
        });
        done++;
        log('Lỗi', `Không tách được clip “${item.clipName}”: ${err.message} — bỏ qua, tách tiếp clip sau.`);
      }
      updateProgress(done, plan.length, `Đã tách ${done}/${plan.length} clip`);
      renderResults();
      await new Promise((r) => setTimeout(r, 30));
    }
    {
      const failed = state.results.filter((r) => r.error).length;
      if (failed) progressDone(false, `Xong: ${done}/${plan.length} clip, ${failed} clip lỗi (xem nhật ký).`);
      else if (done >= plan.length) progressDone(okCount === done, `Xong: ${done}/${plan.length} clip, ${okCount} file kiểm lại đúng.`);
      else progressDone(null, `Đã hủy ở ${done}/${plan.length} clip.`);
      setStatus(done ? `${done} file GLB đã tách xong` : 'Chưa tách được file nào', done > 0 && !failed);
      renderResults();
      updateSplitButton();
      setStep(2);
      if (done) toast(`Đã tách ${done} clip → GLB (${okCount} file kiểm lại đúng 1 clip${failed ? `, ${failed} clip lỗi` : ''}).`);
      state.splitting = false;
    }
  }

  // ----- tai tat ca (lan luot, co tien do + huy) -----
  async function downloadAll() {
    const files = state.results.filter((r) => r.blob);
    if (state.downloading || !files.length) return;
    state.downloading = true;
    state.cancelRequested = false;
    $('btn-download-all').disabled = true;
    progressStart = performance.now();
    showProgress(true);
    $('split-progress').classList.remove('done', 'failed', 'cancelled');
    $('apb-cancel').style.display = '';
    let done = 0;
    for (const r of files) {
      if (state.cancelRequested) { log('Tải tất cả', `Đã hủy — dừng sau ${done}/${files.length} file.`); break; }
      updateProgress(done, files.length, `Đang tải file ${done + 1}/${files.length}: ${r.outName}`);
      downloadBlob(r.blob, r.outName);
      done++;
      log('Tải tất cả', `Đã tải ${done}/${files.length}: ${r.outName} (${formatBytes(r.bytes)}).`);
      await new Promise((r2) => setTimeout(r2, 350)); // de trinh duyet kip nhan tung file
    }
    state.downloading = false;
    updateProgress(done, files.length, done >= files.length ? `Đã tải ${done}/${files.length} file.` : `Đã dừng ở ${done}/${files.length} file.`);
    progressDone(done >= files.length, done >= files.length ? `Đã tải ${done}/${files.length} file.` : `Đã hủy ở ${done}/${files.length} file.`);
    renderResults();
    if (done) toast(`Đã tải ${done}/${files.length} file GLB.`);
  }

  // ----- wire UI -----
  // (Listener nhập file / nút Import / dropzone đã gắn ở đầu hàm, trước khi
  // nạp three.js — không gắn lại ở đây để tránh nạp file 2 lần.)
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-select-all').addEventListener('click', () => {
    state.selected = new Set(state.clips.map((_, i) => i));
    renderClipTable();
    log('Chọn clip', `Đã chọn tất cả ${state.clips.length} clip.`);
  });
  $('btn-deselect-all').addEventListener('click', () => {
    state.selected = new Set();
    renderClipTable();
    log('Chọn clip', 'Đã bỏ chọn tất cả.');
  });
  $('btn-split').addEventListener('click', splitSelected);
  $('btn-download-all').addEventListener('click', downloadAll);
  $('apb-cancel').addEventListener('click', () => {
    state.cancelRequested = true;
    $('apb-label').textContent = 'Đang hủy… (dừng sau bước hiện tại)';
    log('Hủy', 'Đã bấm Hủy — sẽ dừng sau bước hiện tại.');
  });

  setStep(0);
  setStatus('Chưa tải file FBX', false);
  log('FBX Splitter', 'Sẵn sàng — nhập 1 file .fbx để liệt kê clip.');
  // App đã sẵn sàng: xử lý file đã xếp hàng lúc chờ nạp three.js.
  appReady = true;
  if (queuedFile) { const f = queuedFile; queuedFile = null; loadFile(f); }
}
