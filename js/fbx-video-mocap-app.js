// fbx-video-mocap-app.js — FBX Video Mocap.
// Nhập VIDEO (mp4/webm) -> trích pose 3D từng frame bằng MediaPipe Tasks
// Vision Pose Landmarker CHẠY TRONG TRÌNH DUYỆT -> giải 31 khớp CMU
// (js/video-to-bvh-solve.js solveClip, chỉ import) -> làm mượt -> audit khớp
// tay/chân từng frame (auditClip của fbx-mocap-studio + audit của solveClip)
// -> retarget lên rig nhân vật FBX/GLB -> xuất GLB + BVH + manifest.
//
// TÁI DÙNG, KHÔNG VIẾT LẠI pipeline trích pose:
//   extractFromVideoFile (js/mediapipe-capture.js), solveClip / solvedToBVH /
//   exportSolvedGLB / drawPoseSkeleton (js/video-to-bvh-solve.js),
//   validateVideoFile / extractionProgress / summarizeSolved
//   (js/video-to-bvh-core.js), landmarksToClip (js/mediapipe-map.js, đường
//   dự phòng 7-key khi solveClip không đủ frame).
//
// GIỚI HẠN THẬT (ghi trong UI + manifest, đã đo ở nhóm video-mocap trước):
//   - File .task (~9 MB, pose_landmarker_full) cần MẠNG lần đầu để tải;
//     đã tải rồi thì lần sau dùng cache của trình duyệt.
//   - Quay NGHIÊNG làm hông nghiêng theo — đó là góc nhìn của camera,
//     không phải lỗi rig.
//   - Cờ CỔ TAY khi đấm nhanh không tin cậy được ở cả hai pipeline
//     (MediaPipe mất landmark tay khi chuyển động nhanh / che khuất).
//   - Trình duyệt KHÔNG xuất trực tiếp ra FBX. Muốn FBX: mở BVH trong
//     Blender (File -> Import -> Motion Capture (.bvh)) rồi Export FBX,
//     hoặc dùng GLB xuất ra rồi xuất lại FBX trong Blender.
//   - MediaPipe chỉ thấy skeleton, không thấy mesh: GLB "skeleton-only"
//     không có mesh; muốn GLB có mesh thì retarget lên nhân vật đã nhập.
import {
  DISPLAY_FPS, formatBytes, formatTime, clipStats,
  auditClip, confidenceFromAudit, exportFileName, buildManifest,
  tt, getLang, applyI18n, applyFbxMocapI18n,
} from './fbx-mocap-studio-app.js';
import { validateVideoFile, extractionProgress, summarizeSolved, videoFileNames } from './video-to-bvh-core.js';
import {
  solveClip, solvedToBVH, exportSolvedGLB, auditAngles, syntheticTPoseLandmarks,
  drawPoseSkeleton,
} from './video-to-bvh-solve.js';
import { extractFromVideoFile, getLandmarkerInfo } from './mediapipe-capture.js';
import { landmarksToClip, POSE_MODEL_URL, TASKS_VISION_CDN } from './mediapipe-map.js';

export {
  DISPLAY_FPS, validateVideoFile, extractionProgress, summarizeSolved,
  solveClip, solvedToBVH, auditAngles, syntheticTPoseLandmarks,
  POSE_MODEL_URL, TASKS_VISION_CDN,
};

// Khóa chuyển clip video sang Motion Library (sessionStorage — chỉ trong
// phiên này, tải lại trang là mất).
export const FBX_VIDEO_TRANSFER_KEY = 'fbx-video-mocap.clip.v1';
export const VIDEO_LIMITS_TEXT = [
  'File .task (~9 MB, pose_landmarker_full) cần mạng lần đầu để tải; lần sau dùng cache trình duyệt.',
  'Quay nghiêng làm hông nghiêng theo — đó là góc nhìn của camera, không phải lỗi rig.',
  'Cờ cổ tay khi đấm nhanh không tin cậy được ở cả hai pipeline (MediaPipe mất landmark tay khi chuyển động nhanh / che khuất).',
  'Trình duyệt không xuất trực tiếp ra FBX — mở BVH trong Blender (Import Motion Capture .bvh) rồi Export FBX.',
  'MediaPipe chỉ thấy skeleton, không thấy mesh — GLB skeleton-only không có mesh.',
];
export const BLENDER_BVH_TO_FBX_STEPS = [
  'Blender: File -> Import -> Motion Capture (.bvh) — chọn file BVH đã xuất.',
  'Chọn armature vừa import, kiểm tra tỉ lệ (thường cần scale 0.01 nếu BVH tính bằng mét).',
  'File -> Export -> FBX (.fbx) — giữ nguyên armature + animation.',
  'Hoặc: mở file GLB đã xuất (File -> Import -> glTF 2.0) rồi Export FBX.',
];
// solved (31 khớp, solveClip) -> clip chuẩn của nhóm FBX mocap.
// rotations là Euler XYZ (độ) theo tên khớp CMU; rootPos là [x,y,z] mét.
export function solvedToStudioClip(solved) {
  if (!solved || !Array.isArray(solved.frames) || solved.frames.length < 2) {
    throw new Error('solvedToStudioClip: cần solved clip có ít nhất 2 frame.');
  }
  const frames = solved.frames;
  const times = frames.map((f) => f.time);
  const tracks = [];
  const joints = Object.keys(frames[0].rotations || {});
  for (const joint of joints) {
    const xs = [], ys = [], zs = [];
    for (const f of frames) {
      const e = f.rotations[joint] || [0, 0, 0];
      xs.push(e[0]); ys.push(e[1]); zs.push(e[2]);
    }
    tracks.push({ bone: joint, axis: 'x', unit: 'deg', times: [...times], values: xs });
    tracks.push({ bone: joint, axis: 'y', unit: 'deg', times: [...times], values: ys });
    tracks.push({ bone: joint, axis: 'z', unit: 'deg', times: [...times], values: zs });
  }
  // Track vị trí hông (m) — có thì foot-slide đo theo gốc thật.
  const px = [], py = [], pz = [];
  for (const f of frames) {
    const p = f.rootPos || [0, 0.95, 0];
    px.push(p[0]); py.push(p[1]); pz.push(p[2]);
  }
  tracks.push({ bone: 'Hips', axis: 'x', unit: 'm', times: [...times], values: px });
  tracks.push({ bone: 'Hips', axis: 'y', unit: 'm', times: [...times], values: py });
  tracks.push({ bone: 'Hips', axis: 'z', unit: 'm', times: [...times], values: pz });
  return {
    name: solved.name || 'video-mocap',
    fps: solved.fps || 10,
    duration: solved.duration || 0,
    tracks,
    source: 'video',
  };
}
// Gợi ý trạng thái clip video từ số đo (chỉ gợi ý — user chốt bằng tay):
// tay vung lớn + trượt chân lớn -> Walk/Run; tay vung lớn + đứng yên -> Attack;
// ít chuyển động -> Idle; không đủ dữ liệu -> Unknown.
export function suggestVideoState(clip) {
  if (!clip) return { state: 'Unknown', reason: 'không có clip' };
  const audit = auditClip(clip);
  const swing = Math.max(audit.handSwing.L.rangeM, audit.handSwing.R.rangeM);
  const slide = audit.footSlide.totalSlideM ?? 0;
  const moving = Object.values(audit.flex).some((f) => (f.max - f.min) > 20);
  if (!moving && swing < 0.1 && slide < 0.05) {
    return { state: 'Idle', reason: `ít chuyển động (tay vung ${swing} m, trượt ${slide} m)` };
  }
  if (slide >= 0.5) return { state: 'Walk', reason: `trượt chân / di chuyển ${slide} m` };
  if (swing >= 0.4) return { state: 'Attack', reason: `tay vung ${swing} m, chân gần như đứng yên` };
  if (swing >= 0.15 || slide >= 0.1) return { state: 'Dance', reason: `chuyển động vừa (tay ${swing} m, chân ${slide} m)` };
  return { state: 'Unknown', reason: `không phân loại chắc được (tay ${swing} m, chân ${slide} m)` };
}
// Entry cho Motion Library từ clip video (+ audit đã đo).
export function videoClipToLibraryEntry(clip, { videoName = null, state = null, audit = null } = {}) {
  const a = audit || auditClip(clip);
  const conf = confidenceFromAudit(a);
  const stats = clipStats(clip);
  const suggested = suggestVideoState(clip);
  return {
    id: `video-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    file: videoName || clip.name,
    videoName: videoName || null,
    name: clip.name,
    state: state || suggested.state,
    stateSuggested: suggested.state,
    stateReason: suggested.reason,
    cmuLabel: '',
    bytes: null,
    frames: stats?.frames ?? 0,
    fps: clip.fps || DISPLAY_FPS,
    seconds: clip.duration || 0,
    joints: 31,
    valid: true,
    source: 'video',
    confidence: conf.score,
    confidenceLevel: conf.level,
    auditFlags: a.flags.length,
    auditScore: a.score,
    // Nội dung cờ audit (tối đa 10) để trang nhận clip hiển thị được cờ
    // thật thay vì chỉ số lượng — clip-library dùng cho audit entry.
    auditFlagMessages: (a.flags || []).slice(0, 10).map((f) => f.message || String(f)),
    clip, // chỉ trong bộ nhớ phiên này
  };
}
export function serializeClipForTransfer(clip) {
  return JSON.stringify({ version: 1, savedAt: new Date().toISOString(), clip });
}
export function parseClipTransfer(json) {
  const obj = typeof json === 'string' ? JSON.parse(json) : json;
  if (!obj || !obj.clip || !Array.isArray(obj.clip.tracks)) {
    throw new Error('Dữ liệu clip chuyển sang Motion Library không hợp lệ.');
  }
  return obj.clip;
}
export function fbxVideoExportNames(base, clipName) {
  return {
    bvh: exportFileName(base, clipName, 'bvh'),
    glbSkeleton: exportFileName(base, `${clipName}-skeleton`, 'glb'),
    glbCharacter: exportFileName(base, `${clipName}-on-character`, 'glb'),
    manifest: exportFileName(base, `${clipName}-manifest`, 'json'),
  };
}

// ---------- trình duyệt ----------
// CHỈ chạy initApp trên đúng trang video (#file-video chỉ có ở
// tools/fbx-video-mocap.html). Module này còn được import làm thư viện
// (FBX_VIDEO_TRANSFER_KEY, videoClipToLibraryEntry...) bởi clip-library
// và motion-library — chạy initApp ở đó chỉ gây lỗi console (các nút
// #btn-extract... không có trên trang đó). (builder 3, 2026-12-01.)
if (typeof document !== 'undefined' && document.getElementById('file-video')) {
  initApp().catch((err) => console.error('[fbx-video-mocap]', err));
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

  let videoFile = null, landmarkFrames = [], solved = null, studioClip = null;
  let studioAudit = null, extractionReport = null;
  let charObj = null, charMeta = null, keyBone = {}, mixer = null;
  let playing = false, abortCtl = null;

  window.__fbxVideoMocap = {
    get state() {
      return {
        video: videoFile?.name || null,
        frames: landmarkFrames.length,
        solved: !!solved, clip: studioClip?.name || null,
        character: charMeta?.name || null, playing,
      };
    },
  };

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import-video').addEventListener('click', () => $('file-video').click());
  $('btn-load-char').addEventListener('click', () => $('file-char').click());
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('btn-reset-view').addEventListener('click', () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); });
  $('btn-skeleton2').addEventListener('click', () => {
    const on = !$('btn-skeleton2').classList.contains('on');
    $('btn-skeleton2').classList.toggle('on', on);
    viewer.setSkeletonVisible(on);
  });
  $('opt-grid').addEventListener('change', (e) => viewer.setGrid(e.target.checked));
  $('btn-model-info').addEventListener('click', async () => {
    try {
      const info = getLandmarkerInfo('full');
      $('model-info').textContent = `Model: pose_landmarker_full (~9 MB) · ${POSE_MODEL_URL} · Tasks Vision qua ${TASKS_VISION_CDN} · delegate: ${info?.delegate || '?'}. Cần mạng lần đầu để tải file .task.`;
    } catch (err) { $('model-info').textContent = `Không đọc được thông tin model: ${err.message}`; }
  });

  $('file-video').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const v = validateVideoFile(f);
    if (!v.ok) { toast(v.error); e.target.value = ''; return; }
    videoFile = f;
    $('video-status').textContent = `${f.name} — ${formatBytes(f.size)} · sẵn sàng trích pose.`;
    $('video-status').classList.remove('bad'); $('video-status').classList.add('ok');
    $('btn-extract').disabled = false;
    const url = URL.createObjectURL(f);
    $('video-preview').src = url;
    $('video-preview').style.display = '';
    e.target.value = '';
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
      $('btn-play').disabled = !studioClip;
      $('btn-export-glb-char').disabled = !studioClip;
    } catch (err) { toast(`Lỗi nhập nhân vật: ${err.message}`); }
    e.target.value = '';
  });

  // Trích pose -> giải 31 khớp -> audit. % + ETA thật từ extractFromVideoFile.
  $('btn-extract').addEventListener('click', async () => {
    if (!videoFile) return;
    abortCtl = new AbortController();
    $('progress-box').style.display = '';
    $('btn-extract').disabled = true;
    const t0 = performance.now();
    const fps = parseInt($('extract-fps').value, 10) || 10;
    const model = $('extract-model').value || 'auto';
    const smooth = $('opt-smooth').checked;
    bar.start(100, 'Đang trích pose…');
    try {
      const { frames, report } = await extractFromVideoFile(videoFile, (frac, detail) => {
        const pct = Math.round((frac || 0) * 100);
        const eta = detail?.etaSec != null ? ` · còn ~${Math.round(detail.etaSec)}s` : '';
        const rate = detail?.ratePerSec ? ` · ${detail.ratePerSec.toFixed(1)} khung/s` : '';
        bar.setProgress(pct, 100, `Đang trích pose: ${detail?.sampled ?? 0}/${detail?.total ?? '?'} khung${eta}${rate}`);
        $('extract-info').textContent = detail
          ? `Model ${detail.model || '?'} · delegate ${detail.delegate || '?'}${detail.probeMs != null ? ` · probe ${Math.round(detail.probeMs)} ms` : ''} · có pose ${detail.withPose} · tĩnh bỏ qua ${detail.skippedStatic} · seek lỗi ${detail.seekFailed} · không thấy người ${detail.noPose}`
          : '';
      }, { fps, model, signal: abortCtl.signal });
      landmarkFrames = frames;
      extractionReport = report;
      if (frames.length < 2) {
        bar.fail('Không đủ khung có pose');
        $('extract-result').textContent = `Trích xong nhưng chỉ có ${frames.length} khung có pose — người phải ở trong khung hình, đủ sáng, quay mặt về camera.`;
        return;
      }
      bar.setProgress(100, 100, 'Đã trích xong — đang giải 31 khớp…');
      const base = videoFile.name.replace(/\.[^.]+$/, '');
      const names = videoFileNames(base);
      solved = solveClip(frames, { name: names.base, fps });
      studioClip = solvedToStudioClip(solved);
      if (!smooth) {
        // Không làm mượt: dùng lại clip 7-key thô từ landmarks (đường dự phòng).
        const raw = landmarksToClip(frames, { name: names.base, fps, source: 'video', smooth: false });
        studioClip = { name: raw.name || names.base, fps, duration: raw.duration || 0, tracks: raw.tracks, source: 'video' };
      }
      studioAudit = auditClip(studioClip);
      const s = summarizeSolved(solved);
      bar.complete(`Xong trong ${Math.round(performance.now() - t0)} ms`);
      renderExtractResult(s);
      drawOverlay();
      $('btn-play').disabled = !charObj;
      $('btn-export-bvh').disabled = false;
      $('btn-export-glb-skeleton').disabled = false;
      $('btn-export-glb-char').disabled = !charObj;
      $('btn-export-manifest').disabled = false;
      $('btn-send-library').disabled = false;
      toast(`Xong: ${solved.frames.length} khung · presence ${s?.meanPresence} · ${solved.audit.flagCount} cờ kiểm.`);
    } catch (err) {
      if (err && (err.code === 'CANCELLED' || abortCtl.signal.aborted)) {
        bar.cancel();
        const partial = err.partialFrames || [];
        if (partial.length >= 2) {
          landmarkFrames = partial;
          toast(`Đã hủy — giữ lại ${partial.length} khung đã trích (bấm "Trích pose" lại để chạy tiếp).`);
        } else toast('Đã hủy — chưa đủ khung để làm clip nháp.');
      } else {
        bar.fail(`Lỗi: ${err.message || err}`);
        $('extract-result').textContent = `Lỗi trích pose: ${err.message || err} (mã: ${err.code || '?'}) — kiểm tra mạng lần đầu tải file .task, hoặc thử video khác.`;
      }
    } finally {
      $('progress-box').style.display = 'none';
      $('btn-extract').disabled = false;
      abortCtl = null;
    }
  });

  function renderExtractResult(s) {
    const suggested = suggestVideoState(studioClip);
    $('extract-result').innerHTML = `
      <p><b>${escapeHtml(studioClip.name)}</b> — ${solved.frames.length} khung · ${studioClip.fps} fps · ${formatTime(studioClip.duration)}</p>
      <p>Presence trung bình: ${s?.meanPresence ?? '?'} · frame presence thấp: ${s?.lowPresenceFrames ?? '?'} · chiều cao ước lượng: ${s?.heightM ?? '?'} m · frame ngoại lai đã bỏ: ${s?.outlierDropped ?? 0}</p>
      <p>Cờ kiểm solveClip: ${solved.audit.flagCount} (spike ${solved.audit.spikeCount}) · điểm audit FBX: ${studioAudit.score}/100 · tay vung L ${studioAudit.handSwing.L.rangeM} m / R ${studioAudit.handSwing.R.rangeM} m · trượt chân ${studioAudit.footSlide.measurable ? `${studioAudit.footSlide.totalSlideM} m` : 'không đo được (clip video có đủ track vị trí hông X/Z thì mới đo được)'}</p>
      <p>Trạng thái gợi ý: <b>${suggested.state}</b> (${escapeHtml(suggested.reason)}) — chốt bằng tay ở ô bên dưới trước khi gửi sang Motion Library.</p>
      <p class="muted">Lưu ý: quay nghiêng làm hông nghiêng theo (góc nhìn camera, không phải lỗi rig); cờ cổ tay khi đấm nhanh không tin cậy được.</p>`;
    $('state-select').value = suggested.state;
    const box = $('flags-list');
    box.innerHTML = '';
    const flags = [...(solved.audit.flags || []).slice(0, 20)];
    for (const f of flags) {
      const p = document.createElement('p');
      p.className = 'flag medium';
      p.textContent = typeof f === 'string' ? f : JSON.stringify(f);
      box.appendChild(p);
    }
    for (const f of (studioAudit.flags || []).slice(0, 20)) {
      const p = document.createElement('p');
      p.className = `flag ${f.severity}`;
      p.textContent = `[FBX audit] ${f.message}`;
      box.appendChild(p);
    }
    if (!flags.length && !studioAudit.flags.length) box.innerHTML = `<p class="muted">${tt(lang, 'fbxMocapNoFlags')}</p>`;
  }
  function drawOverlay() {
    try {
      const canvas = $('overlay-canvas');
      const video = $('video-preview');
      const ctx = canvas.getContext('2d');
      const mid = landmarkFrames[Math.floor(landmarkFrames.length / 2)];
      if (!mid || !video.videoWidth) return;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      drawPoseSkeleton(ctx, mid.image || mid.world, canvas.width, canvas.height);
      $('overlay-note').textContent = `Overlay skeleton ở frame giữa (${Math.floor(landmarkFrames.length / 2)}/${landmarkFrames.length}) — tự xem: khớp tay/chân có thẳng tự nhiên không, hông có nghiêng do quay nghiêng không.`;
    } catch (err) { $('overlay-note').textContent = `Không vẽ được overlay: ${err.message}`; }
  }

  function stopPlayback() {
    if (mixer) mixer.stopAllAction();
    viewer.resetPose();
    playing = false;
    $('btn-play').textContent = tt(lang, 'fbxMocapPlay');
  }
  $('btn-play').addEventListener('click', () => {
    if (!studioClip || !charObj) { toast('Cần clip video đã trích + nhân vật để phát.'); return; }
    if (playing) { stopPlayback(); return; }
    try {
      stopPlayback();
      if (!mixer) mixer = new THREE.AnimationMixer(charObj);
      const threeClip = axisTracksToThreeClip(THREE, studioClip.tracks, keyBone, studioClip.duration, studioClip.name);
      const action = mixer.clipAction(threeClip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      playing = true;
      $('btn-play').textContent = tt(lang, 'fbxMocapStop');
    } catch (err) { toast(`Không phát được: ${err.message}`); }
  });
  $('btn-stop').addEventListener('click', stopPlayback);
  viewer.onTick = (dt) => { if (playing && mixer) mixer.update(dt); };

  const names = () => fbxVideoExportNames(videoFile?.name || 'video', studioClip?.name || 'clip');
  $('btn-export-bvh').addEventListener('click', () => {
    if (!solved) return;
    const out = solvedToBVH(solved, { name: studioClip.name });
    const text = out.text || out.bvh || '';
    download(names().bvh, new Blob([text], { type: 'text/plain' }));
    toast(`Đã xuất BVH (${formatBytes(text.length)}). Muốn FBX: mở BVH trong Blender rồi Export FBX.`);
  });
  $('btn-export-glb-skeleton').addEventListener('click', async () => {
    if (!solved) return;
    try {
      const blob = await exportSolvedGLB(solved, studioClip.name, THREE, GLTFExporter);
      download(names().glbSkeleton, blob);
      toast(`Đã xuất GLB skeleton-only (${formatBytes(blob.size)}) — không có mesh (MediaPipe chỉ thấy skeleton).`);
    } catch (err) { toast(`Lỗi xuất GLB skeleton: ${err.message}`); }
  });
  $('btn-export-glb-char').addEventListener('click', async () => {
    if (!studioClip || !charObj) return;
    try {
      stopPlayback();
      const threeClip = axisTracksToThreeClip(THREE, studioClip.tracks, keyBone, studioClip.duration, studioClip.name);
      const exporter = new GLTFExporter();
      const buf = await exporter.parseAsync(charObj, { binary: true, animations: [threeClip] });
      download(names().glbCharacter, new Blob([buf], { type: 'model/gltf-binary' }));
      toast(`Đã xuất GLB trên nhân vật (${formatBytes(buf.byteLength)}).`);
    } catch (err) { toast(`Lỗi xuất GLB: ${err.message}`); }
  });
  $('btn-export-manifest').addEventListener('click', () => {
    if (!studioClip || !studioAudit) return;
    const manifest = buildManifest({
      character: charMeta, clips: [studioClip], audits: [studioAudit],
      notes: [
        `video: ${videoFile?.name || '?'}`,
        `extraction: model ${extractionReport?.model || '?'}, delegate ${extractionReport?.delegate || '?'}, sampled ${extractionReport?.sampled ?? '?'}/${extractionReport?.total ?? '?'} frame, withPose ${extractionReport?.withPose ?? '?'}`,
        `presence: ${summarizeSolved(solved)?.meanPresence ?? '?'}`,
        ...VIDEO_LIMITS_TEXT,
        ...BLENDER_BVH_TO_FBX_STEPS,
      ],
    });
    download(names().manifest, new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
    toast('Đã xuất manifest JSON (kèm giới hạn thật + các bước BVH -> FBX trong Blender).');
  });
  $('btn-send-library').addEventListener('click', () => {
    if (!studioClip) return;
    const state = $('state-select').value || 'Unknown';
    const entry = videoClipToLibraryEntry(studioClip, { videoName: videoFile?.name || null, state, audit: studioAudit });
    try {
      const existing = JSON.parse(sessionStorage.getItem(FBX_VIDEO_TRANSFER_KEY) || '[]');
      existing.push(entry);
      sessionStorage.setItem(FBX_VIDEO_TRANSFER_KEY, JSON.stringify(existing.map((e) => ({ ...e, clip: e.clip }))));
      toast(`Đã gửi "${entry.name}" sang Motion Library + Clip Library (nguồn: video, trạng thái: ${state}, độ tin cậy ${entry.confidence}/100) — mở tools/fbx-motion-library.html hoặc tools/fbx-clip-library.html để xem.`);
    } catch (err) { toast(`Không gửi được sang Motion Library: ${err.message}`); }
  });
  applyI18n(lang); applyFbxMocapI18n(lang);
}
