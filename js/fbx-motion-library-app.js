// fbx-motion-library-app.js — Motion Library (thư viện clip mocap).
// Danh mục clip mocap: 12 clip CMU của repo (data/mocap/cmu-12/index.json)
// + clip user tải lên (FBX/BVH, session-only) + clip trích từ VIDEO
// (tools/fbx-video-mocap.html gửi qua sessionStorage, nguồn 'video').
// Mỗi clip có: tìm kiếm/lọc (tên, trạng thái, nguồn, độ tin cậy tối thiểu),
// cờ audit từng clip + độ tin cậy + nguồn gốc. Audit đo thật bằng cách
// parse BVH (lazy, khi chọn clip) rồi auditClip của fbx-mocap-studio;
// clip chưa audit thì confidence = null ("chưa đo", không đoán).
// Clip đã chọn gắn lên nhân vật (tùy chọn) để xem trước, xuất GLB/BVH.
//
// Interface danh mục tối thiểu cho builder 2 (js/fbx-mocap-catalog.js):
// xem MOCAP_CATALOG_MIN_INTERFACE trong fbx-mocap-studio-app.js — trang này
// thử dynamic import module đó trước, chưa có thì dùng fallback
// buildCmuCatalogEntries + filterCatalogEntries trong file này.
import {
  DISPLAY_FPS, CMU_INDEX_PATH, formatBytes, formatTime, clipStats,
  normalizeAxisTracks, mocapRecordToClip, bvhToStudioClip, auditClip, confidenceFromAudit,
  exportBVHText, exportFileName, buildManifest, buildCmuCatalogEntries,
  filterCatalogEntries, catalogStats, MOCAP_CATALOG_MIN_INTERFACE, normalizeCatalogEntry,
  tt, getLang, applyI18n, applyFbxMocapI18n,
} from './fbx-mocap-studio-app.js';
import { FBX_VIDEO_TRANSFER_KEY } from './fbx-video-mocap-app.js';
import { runSteps } from './autogen-progress.js';

export {
  DISPLAY_FPS, CMU_INDEX_PATH, buildCmuCatalogEntries, filterCatalogEntries,
  catalogStats, MOCAP_CATALOG_MIN_INTERFACE, FBX_VIDEO_TRANSFER_KEY,
};

// Entry từ 1 clip chuẩn trong bộ nhớ (user upload / video transfer).
export function entryFromStudioClip(clip, { source = 'user', fileName = null, state = 'Unknown', audit = null } = {}) {
  const a = audit || null;
  const conf = a ? confidenceFromAudit(a) : { score: null, level: null, label: null };
  const stats = clipStats(clip);
  return {
    id: `${source}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    file: fileName || clip.name,
    name: clip.name,
    state,
    cmuLabel: '',
    bytes: null,
    frames: stats?.frames ?? 0,
    fps: clip.fps || DISPLAY_FPS,
    seconds: clip.duration || 0,
    joints: stats?.boneCount ?? null,
    valid: true,
    source,
    confidence: conf.score,
    confidenceLevel: conf.level,
    auditFlags: a ? a.flags.length : null,
    auditScore: a ? a.score : null,
    clip, // chỉ trong bộ nhớ phiên này
  };
}
export function mergeEntries(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const e of list || []) {
      if (!e || seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
    }
  }
  return out;
}
export function sortEntries(entries, key = 'name') {
  const list = [...(entries || [])];
  const by = {
    name: (a, b) => String(a.name).localeCompare(String(b.name)),
    confidence: (a, b) => (b.confidence ?? -1) - (a.confidence ?? -1),
    seconds: (a, b) => (b.seconds ?? 0) - (a.seconds ?? 0),
    frames: (a, b) => (b.frames ?? 0) - (a.frames ?? 0),
    state: (a, b) => String(a.state).localeCompare(String(b.state)),
  };
  return list.sort(by[key] || by.name);
}
// Đọc clip video đã chuyển từ trang FBX Video Mocap (sessionStorage).
// Trả [] khi không có / dữ liệu hỏng (không throw).
export function readVideoTransfers(storage) {
  try {
    if (!storage) return [];
    const raw = storage.getItem(FBX_VIDEO_TRANSFER_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((e) => e && e.clip && Array.isArray(e.clip.tracks));
  } catch { return []; }
}
export function clearVideoTransfers(storage) {
  try { if (storage) storage.removeItem(FBX_VIDEO_TRANSFER_KEY); } catch { /* ignore */ }
}
// Audit 1 entry CMU: tải BVH thật, parse + retarget + audit. Trả entry mới
// (không mutate entry gốc) kèm confidence + flags; lỗi tải/parse -> entry
// giữ nguyên + error.
export async function auditCmuEntry(entry, { fetchFn = fetch, bvhDir = CMU_INDEX_PATH.replace(/index\.json$/, '') } = {}) {
  try {
    const res = await fetchFn(`${bvhDir}${entry.file}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const { clips: bvhClips } = bvhToStudioClip(text, entry.file);
    const clip = bvhClips.find((c) => c.mappable) || bvhClips[0];
    if (!clip) throw new Error('BVH không map được xương nào.');
    const audit = auditClip(clip);
    const conf = confidenceFromAudit(audit);
    return {
      ...entry, clip, confidence: conf.score, confidenceLevel: conf.level,
      auditFlags: audit.flags.length, auditScore: audit.score, audit,
      error: null,
    };
  } catch (err) {
    return { ...entry, error: err.message || String(err) };
  }
}

// ---------- trình duyệt ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => console.error('[fbx-motion-library]', err));
}
async function initApp() {
  const { Viewer } = await import('./viewer.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const THREE = await import('three');
  const { ProgressBar } = await import('./progress-bar.js');
  const { axisTracksToThreeClip, ROLE_TO_KEY } = await import('./fbx-mocap-studio-app.js');
  const { autoMap } = await import('./mapping.js');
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
  const viewer = new Viewer($('viewport'));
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

  let cmuEntries = [];
  let userEntries = [];
  let videoEntries = [];
  let selectedId = null;
  let charObj = null, charMeta = null, keyBone = {}, mixer = null;
  let playing = false, abortCtl = null;

  // Nối catalog THẬT của builder 2 (js/fbx-mocap-catalog.js): CMU_12 +
  // cmuEntry, chuẩn hóa về shape nội bộ (source 'CMU', seconds, confidence
  // suy từ reliability). Chưa có module thì fallback đọc index.json.
  async function loadCmuCatalog() {
    try {
      const mod = await import('./fbx-mocap-catalog.js');
      if (mod && Array.isArray(mod.CMU_12) && typeof mod.cmuEntry === 'function') {
        cmuEntries = mod.CMU_12
          .map((e) => normalizeCatalogEntry(mod.cmuEntry(e)))
          .filter(Boolean);
        $('lib-count').textContent += ' (danh mục từ js/fbx-mocap-catalog.js)';
        return;
      }
      if (mod && typeof mod.getCmuEntries === 'function') {
        cmuEntries = await mod.getCmuEntries();
        return;
      }
    } catch (err) {
      console.warn('fbx-mocap-catalog.js chưa có, dùng fallback index.json:', err.message);
    }
    const res = await fetch(CMU_INDEX_PATH);
    if (!res.ok) throw new Error(`Không tải được danh mục CMU — HTTP ${res.status}`);
    cmuEntries = buildCmuCatalogEntries(await res.json());
  }
  function allEntries() {
    return mergeEntries(cmuEntries, userEntries, videoEntries);
  }
  function filteredEntries() {
    return sortEntries(filterCatalogEntries(allEntries(), {
      query: $('lib-search').value,
      state: $('lib-state').value,
      source: $('lib-source').value,
      minConfidence: $('lib-minconf').value ? parseInt($('lib-minconf').value, 10) : null,
    }), $('lib-sort').value);
  }
  function sourceLabel(e) {
    return e.source === 'CMU' ? tt(lang, 'fbxMocapCmu')
      : e.source === 'video' ? `${tt(lang, 'fbxMocapUserClip')} (video)`
      : tt(lang, 'fbxMocapUserClip');
  }
  function renderLibrary() {
    const entries = filteredEntries();
    const box = $('clip-list');
    box.innerHTML = '';
    const st = catalogStats(allEntries());
    $('lib-count').textContent = `Hiện ${entries.length} / ${st.total} clip — CMU ${st.cmu} · user ${st.user} · video ${allEntries().filter((e) => e.source === 'video').length} · đã audit ${st.audited}`;
    if (!entries.length) {
      box.innerHTML = '<p class="muted">Không có clip nào khớp bộ lọc — thử xóa từ tìm kiếm hoặc đổi bộ lọc.</p>';
      return;
    }
    for (const e of entries) {
      const b = document.createElement('button');
      b.className = 'clip-btn' + (e.id === selectedId ? ' active' : '');
      b.type = 'button';
      const conf = typeof e.confidence === 'number' ? `${e.confidence}/100 (${e.confidenceLevel || ''})` : 'chưa đo';
      b.innerHTML = `<b>${escapeHtml(e.name)}</b><span>${escapeHtml(e.state)} · ${sourceLabel(e)} · ${formatTime(e.seconds)} · ${e.frames} frame · độ tin cậy ${conf}${e.auditFlags != null ? ` · ${e.auditFlags} cờ` : ''}</span>`;
      b.addEventListener('click', () => { selectedId = e.id; renderLibrary(); renderSelected(); });
      box.appendChild(b);
    }
  }
  function renderSelected() {
    const e = allEntries().find((x) => x.id === selectedId);
    $('btn-audit').disabled = !e;
    $('btn-play').disabled = !e || !charObj;
    $('btn-export-bvh').disabled = !e || !e.clip;
    $('btn-export-glb').disabled = !e || !e.clip || !charObj;
    $('btn-attach').disabled = !e || !e.clip || !charObj;
    if (!e) {
      $('sel-name').textContent = 'Chưa chọn clip nào.';
      $('sel-meta').textContent = 'Chọn một clip để xem audit + độ tin cậy.';
      $('sel-audit').textContent = '';
      return;
    }
    $('sel-name').textContent = e.name;
    $('sel-meta').textContent = `${e.state} · ${sourceLabel(e)} · ${e.file || ''} · ${formatTime(e.seconds)} · ${e.frames} frame · ${e.fps} fps`
      + (e.videoName ? ` · video gốc: ${e.videoName}` : '')
      + (e.stateSuggested && e.state !== e.stateSuggested ? ` · (gợi ý: ${e.stateSuggested} — ${e.stateReason || ''})` : '');
    renderAuditBox(e);
  }
  function renderAuditBox(e) {
    const box = $('sel-audit');
    if (e.error) { box.innerHTML = `<p class="warn">Audit lỗi: ${escapeHtml(e.error)}</p>`; return; }
    if (typeof e.confidence !== 'number') {
      box.innerHTML = '<p class="muted">Chưa audit — bấm "Audit clip" để đo cờ lỗi + độ tin cậy từ clip thật.</p>';
      return;
    }
    const audit = e.audit;
    box.innerHTML = `<p><b>Độ tin cậy: ${e.confidence}/100 (${e.confidenceLevel || ''})</b> · ${e.auditFlags} cờ lỗi · điểm audit ${e.auditScore}/100</p>`
      + (audit ? `<p>Tay vung L ${audit.handSwing.L.rangeM} m / R ${audit.handSwing.R.rangeM} m · trượt chân ${audit.footSlide.totalSlideM} m</p>`
        + (audit.flags.length
          ? `<ul>${audit.flags.slice(0, 10).map((f) => `<li>[${f.severity}] ${escapeHtml(f.message)}</li>`).join('')}</ul>${audit.flags.length > 10 ? `<p class="muted">…và ${audit.flags.length - 10} cờ nữa.</p>` : ''}`
          : `<p class="muted">${tt(lang, 'fbxMocapNoFlags')}</p>`) : '');
  }

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('lib-search').addEventListener('input', renderLibrary);
  $('lib-state').addEventListener('change', renderLibrary);
  $('lib-source').addEventListener('change', renderLibrary);
  $('lib-minconf').addEventListener('change', renderLibrary);
  $('lib-sort').addEventListener('change', renderLibrary);
  $('btn-import-user').addEventListener('click', () => $('file-user').click());
  $('btn-load-char').addEventListener('click', () => $('file-char').click());
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-reset-view').addEventListener('click', () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); });
  $('btn-skeleton2').addEventListener('click', () => {
    const on = !$('btn-skeleton2').classList.contains('on');
    $('btn-skeleton2').classList.toggle('on', on);
    viewer.setSkeletonVisible(on);
  });
  $('opt-grid').addEventListener('change', (e) => viewer.setGrid(e.target.checked));
  $('btn-clear-video').addEventListener('click', () => {
    clearVideoTransfers(sessionStorage);
    videoEntries = [];
    renderLibrary();
    toast('Đã xóa các clip video đã chuyển (session-only).');
  });

  $('file-user').addEventListener('change', async (e) => {
    for (const f of e.target.files) {
      try {
        const ext = f.name.split('.').pop().toLowerCase();
        const buf = await f.arrayBuffer();
        let clip = null;
        if (ext === 'bvh') {
          const { clips: bvhClips } = bvhToStudioClip(new TextDecoder().decode(buf), f.name);
          clip = bvhClips.find((c) => c.mappable) || bvhClips[0];
          if (!clip) { toast(`${f.name}: BVH không map được xương nào.`); continue; }
        } else {
          const obj = new FBXLoader().parse(buf, '');
          const a = (obj.animations || [])[0];
          if (!a) { toast(`${f.name}: không có clip animation nào.`); continue; }
          clip = { name: a.name || f.name, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) };
        }
        clip.name = `${f.name}:${clip.name}`;
        const audit = auditClip(clip);
        userEntries.push(entryFromStudioClip(clip, { source: 'user', fileName: f.name, state: 'Unknown', audit }));
      } catch (err) { toast(`Lỗi nhập ${f.name}: ${err.message}`); }
    }
    e.target.value = '';
    renderLibrary();
    toast(`Đã thêm clip user (session-only — tải lại trang là mất).`);
  });
  $('file-char').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const buf = await f.arrayBuffer();
      const ext = f.name.split('.').pop().toLowerCase();
      const obj = (ext === 'glb' || ext === 'gltf')
        ? (await new GLTFLoader().parseAsync(buf, '')).scene
        : new FBXLoader().parse(buf, '');
      if (charObj) viewer.scene.remove(charObj);
      charObj = obj; charMeta = { name: f.name, size: f.size };
      viewer.setObject(obj);
      viewer.snapshotRestPose();
      viewer.fitModel();
      const names = [];
      obj.traverse((o) => { if (o.isBone) names.push(o.name); });
      const mapping = autoMap(names);
      keyBone = {};
      for (const [role, bn] of Object.entries(mapping.map || {})) {
        const k = ROLE_TO_KEY[role];
        if (k && !keyBone[k]) keyBone[k] = bn;
      }
      $('char-info').textContent = `${f.name} — ${names.length} xương, mapping ${Object.keys(mapping.map || {}).length}/23.`;
      renderSelected();
    } catch (err) { toast(`Lỗi nhập nhân vật: ${err.message}`); }
    e.target.value = '';
  });

  $('btn-audit').addEventListener('click', async () => {
    const e = allEntries().find((x) => x.id === selectedId);
    if (!e) return;
    abortCtl = new AbortController();
    $('progress-box').style.display = '';
    try {
      const res = await runSteps([
        { label: `Audit clip ${e.name}…`, run: async () => {
          if (e.source === 'CMU' && !e.clip) {
            const audited = await auditCmuEntry(e);
            cmuEntries = cmuEntries.map((x) => (x.id === e.id ? audited : x));
          } else if (e.clip) {
            const audit = auditClip(e.clip);
            const conf = confidenceFromAudit(audit);
            const patch = { confidence: conf.score, confidenceLevel: conf.level, auditFlags: audit.flags.length, auditScore: audit.score, audit };
            if (e.source === 'user') userEntries = userEntries.map((x) => (x.id === e.id ? { ...x, ...patch } : x));
            if (e.source === 'video') videoEntries = videoEntries.map((x) => (x.id === e.id ? { ...x, ...patch } : x));
          }
        } },
      ], { bar, signal: abortCtl.signal });
      if (res.cancelled) { toast(tt(lang, 'fbxMocapCancelled')); return; }
      if (res.error) throw res.error;
      renderLibrary();
      renderSelected();
      toast('Audit xong — độ tin cậy đã đo từ clip thật.');
    } catch (err) { toast(`Lỗi audit: ${err.message}`); }
    finally { $('progress-box').style.display = 'none'; abortCtl = null; }
  });

  function stopPlayback() {
    if (mixer) mixer.stopAllAction();
    viewer.resetPose();
    playing = false;
    $('btn-play').textContent = tt(lang, 'fbxMocapPlay');
  }
  $('btn-play').addEventListener('click', () => {
    const e = allEntries().find((x) => x.id === selectedId);
    if (!e || !e.clip || !charObj) { toast('Cần clip + nhân vật để phát. Clip CMU cần audit trước (để tải BVH thật).'); return; }
    if (playing) { stopPlayback(); return; }
    try {
      stopPlayback();
      if (!mixer) mixer = new THREE.AnimationMixer(charObj);
      const threeClip = axisTracksToThreeClip(THREE, e.clip.tracks, keyBone, e.clip.duration, e.clip.name);
      const action = mixer.clipAction(threeClip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      playing = true;
      $('btn-play').textContent = tt(lang, 'fbxMocapStop');
    } catch (err) { toast(`Không phát được: ${err.message}`); }
  });
  $('btn-stop').addEventListener('click', stopPlayback);
  viewer.onTick = (dt) => { if (playing && mixer) mixer.update(dt); };
  $('btn-attach').addEventListener('click', () => {
    const e = allEntries().find((x) => x.id === selectedId);
    if (!e || !e.clip || !charObj) return;
    $('attach-info').textContent = `Đã gắn "${e.name}" lên nhân vật ${charMeta.name} (nguồn: ${e.source}, độ tin cậy ${e.confidence ?? 'chưa đo'}/100). Bấm "Xuất GLB" để tải file kèm clip.`;
    $('btn-export-glb').disabled = false;
  });
  $('btn-export-bvh').addEventListener('click', () => {
    const e = allEntries().find((x) => x.id === selectedId);
    if (!e || !e.clip) return;
    const text = exportBVHText(e.clip, { fps: e.clip.fps });
    download(exportFileName(e.file || e.name, e.name, 'bvh'), new Blob([text], { type: 'text/plain' }));
    toast(`Đã xuất BVH (${formatBytes(text.length)}). Mở trong FBX Animation Player được (player nhận GLB/BVH đã xuất).`);
  });
  $('btn-export-glb').addEventListener('click', async () => {
    const e = allEntries().find((x) => x.id === selectedId);
    if (!e || !e.clip || !charObj) return;
    try {
      stopPlayback();
      const threeClip = axisTracksToThreeClip(THREE, e.clip.tracks, keyBone, e.clip.duration, e.clip.name);
      const exporter = new GLTFExporter();
      const buf = await exporter.parseAsync(charObj, { binary: true, animations: [threeClip] });
      const name = exportFileName(charMeta?.name || 'character', e.name, 'glb');
      download(name, new Blob([buf], { type: 'model/gltf-binary' }));
      toast(`Đã xuất ${name} (${formatBytes(buf.byteLength)}).`);
    } catch (err) { toast(`Lỗi xuất GLB: ${err.message}`); }
  });

  // Khởi động: CMU index + clip video đã chuyển từ trang video-mocap.
  try {
    videoEntries = readVideoTransfers(sessionStorage);
    if (videoEntries.length) toast(`Đã nhận ${videoEntries.length} clip video từ trang FBX Video Mocap (session-only).`);
  } catch { videoEntries = []; }
  try {
    await loadCmuCatalog();
  } catch (err) {
    $('lib-count').textContent = `Không tải được danh mục CMU: ${err.message} — vẫn dùng được clip user/video.`;
  }
  renderLibrary();
  renderSelected();
  applyLang();
}
