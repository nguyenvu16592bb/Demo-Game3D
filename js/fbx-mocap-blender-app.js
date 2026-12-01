// fbx-mocap-blender-app.js — FBX Mocap Blender.
// Trộn 2 clip mocap FBX/BVH thành 1 clip mới trên cùng trục xương:
//   - crossfade: A chạy trước, cửa sổ crossfade (mặc định 15 frame) chuyển
//     dần trọng số 0 -> 1 sang B, rồi B chạy tiếp.
//   - layer (chồng lớp): A làm nền, cộng độ lệch của B so với frame đầu của
//     B, nhân trọng số w (0..1), trên toàn bộ độ dài dài hơn trong 2 clip.
// Cả 2 clip được resample về cùng fps + cùng lưới thời gian trước khi trộn
// (nearest — resampleTrackValues của js/clip-tracks.js, chỉ import).
// Xem trước trên skeleton xem trước (dựng từ JOINT_ORDER + BVH_OFFSETS) hoặc
// trên nhân vật nếu có; xuất BVH + GLB (nhân vật) + manifest.
import {
  DISPLAY_FPS, formatBytes, formatTime, clipStats, normalizeAxisTracks,
  mocapRecordToClip, bvhToStudioClip, auditClip, exportBVHText, exportFileName, buildManifest,
  BVH_OFFSETS, PARENT, JOINT_ORDER, axisTracksToThreeClip, ROLE_TO_KEY,
  tt, getLang, applyI18n, applyFbxMocapI18n,
} from './fbx-mocap-studio-app.js';
import { resampleTrackValues, nearestIndex } from './clip-tracks.js';
import { runSteps } from './autogen-progress.js';

export { DISPLAY_FPS };

// Resample 1 clip về fps đích: lưới thời gian chung 0..duration bước 1/fps.
export function resampleClipToFps(clip, fps) {
  const stats = clipStats(clip);
  if (!stats) return null;
  const n = Math.max(1, Math.round((clip.duration || 0) * fps) + 1);
  const times = [];
  for (let i = 0; i < n; i++) times.push(Math.round((i / fps) * 10000) / 10000);
  const tracks = (clip.tracks || []).map((tr) => {
    if (tr.times.length === 1) {
      return { ...tr, times: [...times], values: new Array(n).fill(tr.values[0]) };
    }
    const values = resampleTrackValues(tr.times, tr.values, times, 1);
    return { ...tr, times: [...times], values: [...values] };
  });
  return { ...clip, fps, duration: times[times.length - 1], tracks };
}
// Trọng số của B tại frame i (crossfade): 0 trước cửa sổ, ramp 0->1 trong
// cửa sổ, 1 sau cửa sổ. Cửa sổ bắt đầu ở frameA - fadeFrames.
export function blendWeightAt(frame, { framesA, fadeFrames, weight = 1 } = {}) {
  if (!fadeFrames || fadeFrames <= 0) return frame < framesA ? 0 : weight;
  const start = framesA - fadeFrames;
  if (frame < start) return 0;
  if (frame >= framesA) return weight;
  return weight * ((frame - start) / fadeFrames);
}
// Lỗi mối nối của clip: độ lệch lớn nhất giữa frame cuối và frame đầu.
export function seamError(clip) {
  let max = 0;
  let worst = null;
  for (const tr of clip?.tracks || []) {
    if (tr.unit !== 'deg' || tr.values.length < 2) continue;
    const d = Math.abs(tr.values[tr.values.length - 1] - tr.values[0]);
    if (d > max) { max = d; worst = `${tr.bone}.${tr.axis}`; }
  }
  return { maxDeg: Math.round(max * 100) / 100, worst };
}
export function blendClips(clipA, clipB, { weight = 0.5, crossfadeFrames = 15, mode = 'crossfade', fps = null } = {}) {
  if (!clipA || !clipB) throw new Error('blendClips: cần đủ 2 clip.');
  if (mode !== 'crossfade' && mode !== 'layer') throw new Error(`blendClips: mode không hỗ trợ: ${mode} (chỉ crossfade/layer).`);
  const useFps = fps || clipA.fps || clipB.fps || DISPLAY_FPS;
  const a = resampleClipToFps(clipA, useFps);
  const b = resampleClipToFps(clipB, useFps);
  const nA = clipStats(a).frames;
  const nB = clipStats(b).frames;
  const w = Math.max(0, Math.min(1, weight));
  const fade = Math.max(0, Math.min(crossfadeFrames || 0, nA - 1, nB - 1));
  const getVal = (clip, bone, axis, unit, i) => {
    const tr = (clip.tracks || []).find((t) => t.bone === bone && t.axis === axis && t.unit === unit);
    if (!tr) return null;
    return tr.values[Math.max(0, Math.min(i, tr.values.length - 1))];
  };
  const keys = new Map(); // "bone|axis|unit" -> {bone,axis,unit}
  for (const clip of [a, b]) {
    for (const tr of clip.tracks || []) keys.set(`${tr.bone}|${tr.axis}|${tr.unit}`, { bone: tr.bone, axis: tr.axis, unit: tr.unit });
  }
  let outFrames;
  let outTimes;
  if (mode === 'layer') {
    outFrames = Math.max(nA, nB);
    const baseTimes = (nA >= nB ? a.tracks[0]?.times : b.tracks[0]?.times) || [];
    outTimes = [];
    for (let i = 0; i < outFrames; i++) outTimes.push(baseTimes[i] ?? Math.round((i / useFps) * 10000) / 10000);
  } else {
    outFrames = nA + nB - fade;
    const tA = a.tracks[0]?.times || [];
    const tB = b.tracks[0]?.times || [];
    outTimes = [];
    for (let i = 0; i < outFrames; i++) {
      if (i < nA) outTimes.push(tA[i] ?? i / useFps);
      else outTimes.push((tA[nA - 1] || 0) + (tB[i - nA + fade] ?? (i - nA + fade) / useFps));
    }
  }
  const tracks = [];
  for (const { bone, axis, unit } of keys.values()) {
    const values = [];
    for (let i = 0; i < outFrames; i++) {
      if (mode === 'layer') {
        const va = getVal(a, bone, axis, unit, i);
        const vb = getVal(b, bone, axis, unit, i);
        const vb0 = getVal(b, bone, axis, unit, 0);
        const base = va ?? vb ?? 0;
        const delta = (vb == null || vb0 == null) ? 0 : vb - vb0;
        values.push(base + w * delta);
      } else {
        let ia, ib, ww;
        if (i < nA - fade) { ia = i; ib = 0; ww = 0; }
        // Trong cửa sổ fade: ww ramp 0 -> weight (không phải 0 -> 1, nếu
        // không slider trọng số sẽ chết ở chế độ crossfade). Sau cửa sổ:
        // giữ ww = weight (pha B vào theo trọng số, nền A đóng băng ở
        // frame cuối của A) thay vì nhảy thẳng sang B 100%.
        else if (i < nA) { ia = i; ib = i - (nA - fade); ww = ((i - (nA - fade)) / Math.max(1, fade)) * w; }
        else { ia = nA - 1; ib = i - nA + fade; ww = w; }
        const va = getVal(a, bone, axis, unit, ia);
        const vb = getVal(b, bone, axis, unit, ib);
        if (va == null && vb == null) values.push(0);
        else if (va == null) values.push(vb);
        else if (vb == null) values.push(va);
        else values.push(va * (1 - ww) + vb * ww);
      }
    }
    tracks.push({ bone, axis, unit, times: [...outTimes], values });
  }
  const name = `${a.name} + ${b.name} (${mode} w=${w}${mode === 'crossfade' ? ` fade=${fade}f` : ''})`;
  const clip = { name, fps: useFps, duration: outTimes[outTimes.length - 1] || 0, tracks };
  return { clip, outFrames, fade, seam: seamError(clip) };
}

// ---------- trình duyệt ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => console.error('[fbx-mocap-blender]', err));
}
async function initApp() {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const THREE = await import('three');
  const { Viewer } = await import('./viewer.js');
  const { ProgressBar } = await import('./progress-bar.js');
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

  let clipA = null, clipB = null, blended = null, blendedAudit = null;
  let charObj = null, charMeta = null, keyBone = {}, mixer = null, currentAction = null;
  let playing = false, abortCtl = null;
  let previewSkeleton = null;

  function buildPreviewSkeleton() {
    // Skeleton xem trước khi chưa có nhân vật: xương CMU + offset xấp xỉ.
    const byName = new Map();
    const root = new THREE.Group();
    root.name = 'MocapPreviewSkeleton';
    for (const j of JOINT_ORDER) {
      const node = new THREE.Bone();
      node.name = j;
      const parent = PARENT[j] ? byName.get(PARENT[j]) : null;
      const off = BVH_OFFSETS[j] || [0, 0, 0];
      if (parent) { node.position.set(off[0], off[1], off[2]); parent.add(node); }
      else { node.position.set(0, 0.95, 0); root.add(node); }
      byName.set(j, node);
    }
    return root;
  }
  function ensurePreviewObject() {
    if (charObj) return charObj;
    if (!previewSkeleton) {
      previewSkeleton = buildPreviewSkeleton();
      viewer.setObject(previewSkeleton);
      viewer.fitModel();
    }
    return previewSkeleton;
  }
  function collectBoneNames(obj) {
    const names = [];
    obj.traverse((o) => { if (o.isBone) names.push(o.name); });
    return names;
  }

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-load-a').addEventListener('click', () => $('file-a').click());
  $('btn-load-b').addEventListener('click', () => $('file-b').click());
  $('btn-load-char').addEventListener('click', () => $('file-char').click());
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-reset-view').addEventListener('click', () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); });
  $('btn-skeleton2').addEventListener('click', () => {
    const on = !$('btn-skeleton2').classList.contains('on');
    $('btn-skeleton2').classList.toggle('on', on);
    viewer.setSkeletonVisible(on);
  });
  $('opt-grid').addEventListener('change', (e) => viewer.setGrid(e.target.checked));

  async function loadClipFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    const buf = await file.arrayBuffer();
    if (ext === 'bvh') {
      const { clips: bvhClips } = bvhToStudioClip(new TextDecoder().decode(buf), file.name);
      const c = bvhClips.find((x) => x.mappable) || bvhClips[0];
      if (!c) throw new Error('BVH không map được xương nào.');
      c.name = `${file.name}:${c.name}`;
      return c;
    }
    if (ext === 'glb' || ext === 'gltf') {
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      const a = (gltf.animations || [])[0];
      if (!a) throw new Error('File GLB này không có clip animation nào.');
      return { name: `${file.name}:${a.name || 'clip'}`, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) };
    }
    const obj = new FBXLoader().parse(buf, '');
    const a = (obj.animations || [])[0];
    if (!a) throw new Error('File FBX này không có clip animation nào.');
    return { name: `${file.name}:${a.name || 'clip'}`, fps: DISPLAY_FPS, duration: a.duration, tracks: normalizeAxisTracks(a.tracks) };
  }
  const setClip = (which, c) => {
    if (which === 'A') clipA = c; else clipB = c;
    $(which === 'A' ? 'clip-a-info' : 'clip-b-info').textContent =
      `${c.name} · ${formatTime(c.duration)} · ${clipStats(c).frames} frame · ${clipStats(c).boneCount} xương`;
    $('btn-blend').disabled = !clipA || !clipB;
    $('btn-play').disabled = true;
  };
  $('file-a').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { setClip('A', await loadClipFile(f)); } catch (err) { toast(`Lỗi clip A: ${err.message}`); }
    e.target.value = '';
  });
  $('file-b').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { setClip('B', await loadClipFile(f)); } catch (err) { toast(`Lỗi clip B: ${err.message}`); }
    e.target.value = '';
  });
  $('file-char').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const buf = await f.arrayBuffer();
      const ext = f.name.split('.').pop().toLowerCase();
      let obj;
      if (ext === 'glb' || ext === 'gltf') obj = (await new GLTFLoader().parseAsync(buf, '')).scene;
      else obj = new FBXLoader().parse(buf, '');
      if (charObj) viewer.scene.remove(charObj);
      if (previewSkeleton) { viewer.scene.remove(previewSkeleton); previewSkeleton = null; }
      charObj = obj; charMeta = { name: f.name, size: f.size };
      viewer.setObject(obj);
      viewer.snapshotRestPose();
      viewer.fitModel();
      const names = collectBoneNames(obj);
      const mapping = autoMap(names);
      keyBone = {};
      for (const [role, bn] of Object.entries(mapping.map || {})) {
        const k = ROLE_TO_KEY[role];
        if (k && !keyBone[k]) keyBone[k] = bn;
      }
      $('char-info').textContent = `${f.name} — ${names.length} xương, mapping ${Object.keys(mapping.map || {}).length}/23.`;
      toast('Đã nhập nhân vật — clip trộn sẽ phát trên nhân vật này.');
    } catch (err) { toast(`Lỗi nhập nhân vật: ${err.message}`); }
    e.target.value = '';
  });

  $('weight').addEventListener('input', (e) => { $('weight-val').textContent = `${parseFloat(e.target.value).toFixed(2)}`; });
  $('fade').addEventListener('input', (e) => { $('fade-val').textContent = `${e.target.value} frame`; });

  $('btn-blend').addEventListener('click', async () => {
    if (!clipA || !clipB) return;
    abortCtl = new AbortController();
    $('progress-box').style.display = '';
    $('btn-blend').disabled = true;
    try {
      const mode = $('mode').value;
      const weight = parseFloat($('weight').value) || 0.5;
      const fade = parseInt($('fade').value, 10) || 0;
      const res = await runSteps([
        { label: 'Resample 2 clip về cùng fps…', run: async () => { window.__blendIn = { a: clipA, b: clipB }; } },
        { label: `Trộn clip (${mode === 'crossfade' ? `crossfade ${fade} frame` : `chồng lớp w=${weight}`})…`, run: async () => {
          window.__blendOut = blendClips(clipA, clipB, { weight, crossfadeFrames: fade, mode });
        } },
        { label: 'Audit clip đã trộn…', run: async () => {
          blended = window.__blendOut.clip;
          blendedAudit = auditClip(blended);
        } },
      ], { bar, signal: abortCtl.signal });
      if (res.cancelled) { toast(tt(lang, 'fbxMocapCancelled')); return; }
      if (res.error) throw res.error;
      const st = clipStats(blended);
      $('blend-result').innerHTML = `<b>${escapeHtml(blended.name)}</b><br>${formatTime(blended.duration)} · ${st.frames} frame · ${st.boneCount} xương · lỗi mối nối ${window.__blendOut.seam.maxDeg}° (${escapeHtml(window.__blendOut.seam.worst || '—')}) · điểm audit ${blendedAudit.score}/100 · ${blendedAudit.counts.high} cờ nặng`;
      $('btn-play').disabled = false;
      $('btn-export-bvh').disabled = false;
      $('btn-export-glb').disabled = !charObj;
      $('btn-export-manifest').disabled = false;
      toast('Trộn xong — bấm Phát để xem trước.');
    } catch (err) { toast(`Lỗi trộn: ${err.message}`); }
    finally { $('progress-box').style.display = 'none'; $('btn-blend').disabled = !clipA || !clipB; abortCtl = null; }
  });

  function stopPlayback() {
    if (mixer) mixer.stopAllAction();
    viewer.resetPose();
    playing = false;
    $('btn-play').textContent = tt(lang, 'fbxMocapPlay');
  }
  $('btn-play').addEventListener('click', () => {
    if (!blended) return;
    if (playing) { stopPlayback(); return; }
    try {
      const target = ensurePreviewObject();
      stopPlayback();
      if (!mixer || mixer.getRoot() !== target) mixer = new THREE.AnimationMixer(target);
      // keyBone cho skeleton xem trước: KEY -> tên CMU (boneNameToKey đã map).
      const kb = charObj ? keyBone : {};
      const threeClip = axisTracksToThreeClip(THREE, blended.tracks, kb, blended.duration, blended.name);
      const action = mixer.clipAction(threeClip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      playing = true;
      $('btn-play').textContent = tt(lang, 'fbxMocapStop');
    } catch (err) { toast(`Không phát được: ${err.message}`); }
  });
  $('btn-stop').addEventListener('click', stopPlayback);
  viewer.onTick = (dt) => { if (playing && mixer) mixer.update(dt); };

  $('btn-export-bvh').addEventListener('click', () => {
    if (!blended) return;
    const text = exportBVHText(blended, { fps: blended.fps });
    download(exportFileName(blended.name, 'blended', 'bvh'), new Blob([text], { type: 'text/plain' }));
    toast(`Đã xuất BVH clip trộn (${formatBytes(text.length)}).`);
  });
  $('btn-export-manifest').addEventListener('click', () => {
    if (!blended || !blendedAudit) return;
    const manifest = buildManifest({
      character: charMeta, clips: [blended], audits: [blendedAudit],
      notes: [`blend: ${clipA.name} + ${clipB.name}`, `mode=${$('mode').value}`, `seam=${window.__blendOut?.seam?.maxDeg ?? '?'}°`],
    });
    download(exportFileName(blended.name, 'blended-manifest', 'json'),
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
    toast('Đã xuất manifest JSON.');
  });
  $('btn-export-glb').addEventListener('click', async () => {
    if (!blended || !charObj) return;
    $('progress-box').style.display = '';
    bar.start(2, 'Chuẩn bị clip trộn…');
    try {
      stopPlayback();
      const threeClip = axisTracksToThreeClip(THREE, blended.tracks, keyBone, blended.duration, blended.name);
      bar.setProgress(1, 2, 'Xuất GLB — đang ghi file (không hủy được ở bước này)…');
      if (bar.cancelBtn) bar.cancelBtn.style.display = 'none';
      const exporter = new GLTFExporter();
      const buf = await exporter.parseAsync(charObj, { binary: true, animations: [threeClip] });
      const name = exportFileName(charMeta?.name || 'character', `${blended.name}-blended`, 'glb');
      download(name, new Blob([buf], { type: 'model/gltf-binary' }));
      bar.complete(`Đã xuất ${name} — ${formatBytes(buf.byteLength)}`);
      toast(`Đã xuất ${name}.`);
    } catch (err) { bar.fail(`Xuất GLB lỗi: ${err.message}`); }
    finally { if (bar.cancelBtn) bar.cancelBtn.style.display = ''; $('progress-box').style.display = 'none'; }
  });
  applyI18n(lang); applyFbxMocapI18n(lang);
}
