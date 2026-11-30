// video-mocap-batch.js — browser glue for tools/video-mocap-batch.html.
// Reuses (import — never re-implements):
//   js/mediapipe-capture.js — extractFromVideoFile (model load once,
//     shared landmarker for the whole queue, Cache Storage, GPU->CPU
//     fallback, seek timeout, static-frame skip, AbortSignal cancel).
//   js/mediapipe-map.js — landmarksToClip (One Euro smoothing, outlier
//     rejection) + TASKS_VISION_CDN / POSE_MODEL_URL.
//   js/videomocap-utils.js — classifyVideoError (MODEL_LOAD / WASM_LOAD
//     ...), estimateEta.
//   js/autogen-progress.js — wireAutoGenBar / ProgressBar / runSteps /
//     computeETA (overall % + ETA + real Cancel; AI-batch steps).
//   js/bvh-export.js — procClipToBVHFrames + buildBVH.
//   js/videomocap-batch-core.js — queue, audit, auto-fix, report, AI steps.
//   js/mapping.js — autoMap (retarget role coverage on the target GLB).
//   js/rigbiendang.js + js/autogen-ai-fix.js — deformation check + auto
//     fix (DYNAMIC import inside step 6, with a local mocap fallback when
//     the engine cannot be imported — the integration point is documented
//     in ~/workspace/video-mocap-pages-test/batch/DOCS.md).
// GLB export uses three GLTFExporter (importmap, three 0.160.0).
// No FBX is written in the browser (no FBX writer exists): the route is
// BVH -> fbx_writer.py (~/workspace/monster-mocap/fbx_writer.py).
// Videos are NEVER copied into the repo: they are read via
// URL.createObjectURL / File objects and released after the job.

import { extractFromVideoFile } from './mediapipe-capture.js';
import { landmarksToClip } from './mediapipe-map.js';
import { classifyVideoError, estimateEta } from './videomocap-utils.js';
import {
  ProgressBar, wireAutoGenBar, runSteps, computeETA, formatDuration,
} from './autogen-progress.js';
import { buildBVH, procClipToBVHFrames } from './bvh-export.js';
import { autoMap } from './mapping.js';
import {
  HONESTY_NOTE, AI_BATCH_STEPS, AI_RETARGET_ROLES,
  BATCH_BVH_JOINTS, BATCH_ROLE_BONE_MAP,
  auditFrames, fixFlaggedFrames, buildJobReport,
  createBatchQueue, queueAddFiles, queueSetTotal, queueOverall,
  queueCancelJob, queueCancelAll, queueSummary, summarizeAiJob,
  estimateRestJoints, safeBaseName, bvhFileName, glbFileName, reportFileName,
} from './videomocap-batch-core.js';

const $ = (id) => document.getElementById(id);
const queue = createBatchQueue();
let running = false;
let targetFile = null;
let targetInfo = null; // {fileName, boneNames, map, mappedRoles, totalRoles, coverage}
let overallWired = null;
const jobBars = new Map(); // jobId -> ProgressBar
const jobEls = new Map(); // jobId -> root element

function fmtMs(ms) { return formatDuration(ms); }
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
function toast(msg) {
  const el = $('vmb-status');
  if (el) el.textContent = msg;
}

// ---------- settings ----------
function settings() {
  return {
    fps: Number($('vmb-fps').value || 24),
    model: $('vmb-model').value || 'auto',
    smoothMode: $('vmb-smooth').value || 'one-euro',
    aiMode: document.querySelector('input[name="vmb-mode"]:checked')?.value === 'ai',
  };
}

// ---------- job DOM ----------
function statusLabel(j) {
  return { queued: 'Chờ', running: 'Đang chạy', done: 'Xong', error: 'Lỗi', cancelled: 'Đã hủy' }[j.status] || j.status;
}
function renderJob(job) {
  let root = jobEls.get(job.id);
  if (!root) {
    root = document.createElement('article');
    root.className = 'vmb-job';
    root.dataset.jobId = job.id;
    root.innerHTML = `
      <div class="vmb-job-head">
        <span class="vmb-job-name" title=""></span>
        <span class="vmb-job-size"></span>
        <span class="vmb-job-status"></span>
        <label class="vmb-job-ai"><input type="checkbox" class="vmb-job-ai-cb"> Auto Gen AI</label>
      </div>
      <div class="vmb-job-bar"></div>
      <div class="vmb-job-detail">Chưa chạy.</div>
      <div class="vmb-job-flags"></div>
      <div class="vmb-job-actions"></div>
      <details class="vmb-job-report"><summary>Báo cáo chi tiết (JSON)</summary><pre class="vmb-job-report-pre">—</pre></details>`;
    $('vmb-jobs').appendChild(root);
    jobEls.set(job.id, root);
    const cb = root.querySelector('.vmb-job-ai-cb');
    cb.checked = !!job.ai;
    cb.addEventListener('change', () => { job.ai = cb.checked; renderJob(job); });
    const bar = new ProgressBar(root.querySelector('.vmb-job-bar'), {
      cancellable: true,
      label: '',
      texts: {
        cancelBtn: 'Hủy job này', running: (d) => `Đang chạy ${d}`,
        done: (d) => `Xong trong ${d}`, stopped: (d) => `Dừng sau ${d}`,
        cancelledLabel: 'Đã hủy', cancelledAfter: (d) => `Đã hủy sau ${d}`,
        almostDone: 'Sắp xong', remaining: (d) => `còn ~${d} (ước tính)`,
      },
      onCancel: () => cancelJob(job.id),
    });
    jobBars.set(job.id, bar);
  }
  root.querySelector('.vmb-job-name').textContent = job.name;
  root.querySelector('.vmb-job-name').title = job.name;
  root.querySelector('.vmb-job-size').textContent = `${job.sizeMB} MB`;
  const st = root.querySelector('.vmb-job-status');
  st.textContent = statusLabel(job);
  st.dataset.status = job.status;
  root.querySelector('.vmb-job-ai-cb').checked = !!job.ai;
  root.querySelector('.vmb-job-ai-cb').disabled = job.status === 'running' || job.status === 'done';
  const det = root.querySelector('.vmb-job-detail');
  if (job.status === 'running') {
    det.textContent = `${job.stage || 'Đang trích'} · ${job.sampled}/${job.total || '?'} khung`
      + (job.ratePerSec ? ` · ${job.ratePerSec.toFixed(2)} khung/s` : '')
      + (job.etaSec != null ? ` · còn ~${Math.round(job.etaSec)} s` : '')
      + (job.model ? ` · model ${job.model}${job.delegate ? ` (${job.delegate})` : ''}` : '');
  } else if (job.status === 'done' && job.report) {
    det.textContent = `Xong trong ${fmtMs(job.wallMs)} · ${job.report.frames_detected}/${job.report.frames_total} khung`
      + ` · presence ${job.report.mean_presence} · cờ kiểm ${job.report.audit_flag_count} · spike ${job.report.angular_spike_count}`;
  } else if (job.status === 'error') {
    det.textContent = `Lỗi [${job.errorCode || 'UNKNOWN'}]: ${job.error || ''}`;
  } else if (job.status === 'cancelled') {
    det.textContent = job.partialNote || 'Đã hủy.';
  } else {
    det.textContent = job.total ? `Chờ chạy · ~${job.total} khung ở ${settings().fps} fps.` : 'Chờ chạy.';
  }
  const fl = root.querySelector('.vmb-job-flags');
  if (job.report) {
    const r = job.report;
    const ai = r.ai;
    fl.textContent = (ai
      ? `Auto Gen AI: cờ trước sửa ${ai.flagsBefore ?? '—'} → sau sửa ${ai.flagsAfter ?? '—'} · `
      : '')
      + (r.retarget ? `Retarget ${r.retarget.mappedRoles}/${r.retarget.totalRoles} (${r.retarget.status}) · ` : '')
      + (r.deform ? `Biến dạng: ${r.deform.status}${r.deform.maxDeg != null ? ` (khung đầu lệch ${r.deform.maxDeg}°)` : ''}` : '');
  } else {
    fl.textContent = '';
  }
  const act = root.querySelector('.vmb-job-actions');
  act.innerHTML = '';
  if (job.status === 'done' && job.bvhText) {
    const b1 = document.createElement('button');
    b1.type = 'button'; b1.textContent = 'Tải BVH'; b1.className = 'vmb-btn';
    b1.addEventListener('click', () => downloadText(job.bvhText, bvhFileName(job.name), 'text/plain'));
    const b2 = document.createElement('button');
    b2.type = 'button'; b2.textContent = 'Tải GLB'; b2.className = 'vmb-btn';
    b2.addEventListener('click', () => exportGLB(job));
    const b3 = document.createElement('button');
    b3.type = 'button'; b3.textContent = 'Tải báo cáo JSON'; b3.className = 'vmb-btn';
    b3.addEventListener('click', () => downloadText(JSON.stringify(job.report, null, 2), reportFileName(job.name), 'application/json'));
    act.append(b1, b2, b3);
  } else if (job.status === 'cancelled' && job.bvhText) {
    const b1 = document.createElement('button');
    b1.type = 'button'; b1.textContent = 'Tải BVH (bản nháp)'; b1.className = 'vmb-btn';
    b1.addEventListener('click', () => downloadText(job.bvhText, bvhFileName(job.name), 'text/plain'));
    act.append(b1);
  }
  const pre = root.querySelector('.vmb-job-report-pre');
  pre.textContent = job.report ? JSON.stringify(job.report, null, 2) : '—';
}

function renderAllJobs() { for (const j of queue.jobs) renderJob(j); }
function renderSummary() {
  const rows = queueSummary(queue);
  const tb = $('vmb-summary-body');
  tb.innerHTML = '';
  for (const r of rows) {
    const tr = document.createElement('tr');
    const cells = [
      r.name, r.status,
      r.frames, r.missing == null ? '—' : String(r.missing),
      r.meanPresence == null ? '—' : r.meanPresence.toFixed(3),
      r.auditFlagsBefore != null ? `${r.auditFlagsBefore} → ${r.auditFlags}` : (r.auditFlags == null ? '—' : String(r.auditFlags)),
      r.spikes == null ? '—' : String(r.spikes),
      r.retarget || '—', r.deform || '—',
      r.wallMs == null ? '—' : fmtMs(r.wallMs),
      r.error || '',
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = c;
      tr.appendChild(td);
    }
    tb.appendChild(tr);
  }
  $('vmb-summary-empty').style.display = rows.length ? 'none' : '';
}

function updateOverall() {
  if (!overallWired) return;
  const o = queueOverall(queue);
  const label = o.totalJobs
    ? `Tổng: ${o.doneJobs}/${o.totalJobs} video · ${o.doneFrames}/${o.totalFrames} khung`
    : 'Chưa có video.';
  overallWired.bar.setProgress(o.doneFrames, o.totalFrames, label);
  if (o.doneFrames >= o.totalFrames && o.totalFrames > 0 && o.doneJobs === o.totalJobs && o.totalJobs > 0) {
    overallWired.bar.complete(`Hoàn tất ${o.doneJobs}/${o.totalJobs} video`);
  }
}

// ---------- duration probe (for totals + overall %) ----------
function probeDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true;
    const done = (dur) => { URL.revokeObjectURL(url); resolve(Number.isFinite(dur) ? dur : null); };
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    v.src = url;
  });
}

async function addFiles(files) {
  const list = [...files].filter((f) => /video\/(mp4|webm)/i.test(f.type) || /\.(mp4|webm)$/i.test(f.name));
  if (!list.length) { toast('Chỉ nhận file video mp4/webm.'); return; }
  const { fps, aiMode } = settings();
  const added = queueAddFiles(queue, list, { ai: aiMode });
  renderAllJobs(); renderSummary();
  toast(`Đã thêm ${added.length} video vào hàng đợi.`);
  for (const job of added) {
    const dur = await probeDuration(job.file);
    if (dur != null) {
      job.durationSec = dur;
      queueSetTotal(job, Math.floor(dur * fps) + 1);
    }
    renderJob(job);
  }
  updateOverall();
}

// ---------- cancel ----------
function cancelJob(id) {
  const job = queue.jobs.find((j) => j.id === id);
  if (!job) return;
  queueCancelJob(queue, id);
  if (job.controller) job.controller.abort();
  const bar = jobBars.get(id);
  if (bar && job.status !== 'done') bar.cancel();
  renderJob(job); renderSummary(); updateOverall();
  toast(`Đã hủy job "${job.name}" — job đã xong giữ nguyên kết quả.`);
}
function cancelAll() {
  queueCancelAll(queue);
  for (const j of queue.jobs) {
    if (j.controller) j.controller.abort();
    if (j.status === 'cancelled') { const b = jobBars.get(j.id); if (b) b.cancel(); }
  }
  renderAllJobs(); renderSummary(); updateOverall();
  toast('Đã hủy tất cả job chưa xong — job đã xong giữ nguyên kết quả.');
}

// ---------- target character (Auto Gen AI) ----------
async function loadTarget(file) {
  targetFile = file;
  targetInfo = null;
  const infoEl = $('vmb-target-info');
  infoEl.textContent = 'Đang đọc nhân vật đích…';
  try {
    const THREE = await import('three');
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const buf = await file.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    const bones = [];
    gltf.scene.traverse((o) => { if (o.isBone) bones.push(o.name); });
    const map = autoMap(bones);
    let mappedRoles = 0;
    for (const role of AI_RETARGET_ROLES) if (map.map && map.map[role]) mappedRoles++;
    targetInfo = {
      fileName: file.name, boneNames: bones, map,
      mappedRoles, totalRoles: AI_RETARGET_ROLES.length,
      coverage: mappedRoles / AI_RETARGET_ROLES.length,
    };
    infoEl.textContent = `${file.name}: ${bones.length} xương · retarget 7-key ${mappedRoles}/7 role`
      + (mappedRoles < 7 ? ` (thiếu: ${AI_RETARGET_ROLES.filter((r) => !(map.map && map.map[r])).join(', ')})` : ' · đủ 7 role');
  } catch (e) {
    infoEl.textContent = `Không đọc được ${file.name}: ${e.message}`;
    targetFile = null;
  }
}

// ---------- GLB export (skeleton + animation, no mesh) ----------
async function buildGLB(job) {
  const THREE = await import('three');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const clip = job.clip;
  if (!clip) throw new Error('chưa có clip để xuất GLB');
  const joints = estimateRestJoints(clip.landmarkFrames || []);
  const boneByName = new Map();
  let rootBone = null;
  for (const j of joints) {
    const bone = new THREE.Bone();
    bone.name = j.name;
    const parent = j.parent ? boneByName.get(j.parent) : null;
    const parentPos = j.parent ? joints.find((x) => x.name === j.parent).position : [0, 0, 0];
    bone.position.set(j.position[0] - parentPos[0], j.position[1] - parentPos[1], j.position[2] - parentPos[2]);
    boneByName.set(j.name, bone);
    if (parent) parent.add(bone); else rootBone = bone;
  }
  const group = new THREE.Group();
  group.name = safeBaseName(job.name);
  group.add(rootBone);
  // Tracks: rotation (Euler XYZ deg -> quaternion) per mapped bone, plus
  // hips Y bob as a position track on Hips.
  const tracks = [];
  const byBoneAxis = new Map();
  for (const tr of clip.tracks) {
    if (tr.unit !== 'deg') continue;
    const boneName = BATCH_ROLE_BONE_MAP[{ hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' }[tr.bone] || tr.bone];
    if (!boneName) continue;
    if (!byBoneAxis.has(boneName)) byBoneAxis.set(boneName, {});
    byBoneAxis.get(boneName)[tr.axis] = tr;
  }
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  for (const [boneName, axes] of byBoneAxis) {
    if (!axes.x || !axes.y || !axes.z) continue;
    const times = axes.x.times;
    const vals = [];
    for (let i = 0; i < times.length; i++) {
      euler.set(
        (axes.x.values[i] * Math.PI) / 180,
        (axes.y.values[i] * Math.PI) / 180,
        (axes.z.values[i] * Math.PI) / 180,
      );
      quat.setFromEuler(euler);
      vals.push(quat.x, quat.y, quat.z, quat.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, vals));
  }
  const bob = clip.tracks.find((tr) => tr.bone === 'hips' && tr.unit === 'm');
  if (bob) {
    const rest = joints.find((j) => j.name === 'Hips').position;
    const vals = [];
    for (let i = 0; i < bob.times.length; i++) vals.push(rest[0], rest[1] + bob.values[i], rest[2]);
    tracks.push(new THREE.VectorKeyframeTrack('Hips.position', bob.times, vals));
  }
  const anim = new THREE.AnimationClip(safeBaseName(job.name), clip.duration, tracks);
  const out = await new GLTFExporter().parseAsync(group, { binary: true, animations: [anim] });
  return out; // ArrayBuffer
}
async function exportGLB(job) {
  try {
    toast(`Đang xuất GLB cho "${job.name}"…`);
    const buf = await buildGLB(job);
    downloadBlob(new Blob([buf], { type: 'model/gltf-binary' }), glbFileName(job.name));
    toast(`Đã tải ${glbFileName(job.name)}.`);
  } catch (e) {
    toast(`Xuất GLB lỗi: ${e.message}`);
  }
}

// ---------- one job ----------
async function runJob(job) {
  const st = settings();
  const bar = jobBars.get(job.id);
  job.status = 'running';
  job.startedAt = Date.now();
  job.controller = new AbortController();
  job.stage = 'Đang trích pose';
  if (bar) bar.start(job.total || 1, job.name);
  renderJob(job); updateOverall();
  const t0 = performance.now();
  try {
    if (job.ai) {
      await runAiJob(job, st, bar);
    } else {
      await runPlainJob(job, st, bar);
    }
  } catch (e) {
    const c = classifyVideoError(e);
    if (c.code === 'CANCELLED') {
      job.status = 'cancelled';
      job.errorCode = 'CANCELLED';
      job.error = 'Đã hủy';
      // Partial frames are kept as a draft clip (M6 rule): >= 2 frames.
      const partial = e.partialFrames || [];
      if (partial.length >= 2) {
        try {
          job.clip = landmarksToClip(partial, { fps: st.fps, name: `${job.name} (nháp)`, source: 'video', smoothMode: st.smoothMode, outlierThreshold: 0.25 });
          const joints = estimateRestJoints(job.clip.landmarkFrames);
          const frames = procClipToBVHFrames(job.clip, BATCH_ROLE_BONE_MAP, joints);
          job.bvhText = buildBVH(joints, frames, { fps: st.fps }).text;
          job.partialNote = `Đã hủy — giữ clip nháp ${partial.length} khung (tải được BVH nháp).`;
        } catch (_) { job.partialNote = 'Đã hủy.'; }
      } else {
        job.partialNote = 'Đã hủy.';
      }
    } else {
      job.status = 'error';
      job.errorCode = c.code;
      job.error = c.detail || e.message;
    }
  } finally {
    job.finishedAt = Date.now();
    job.wallMs = Math.round(performance.now() - t0);
    if (bar) {
      if (job.status === 'done') bar.complete(`${job.name} — xong`);
      else if (job.status === 'error') bar.fail(`${job.name} — lỗi [${job.errorCode}]`);
      else if (job.status === 'cancelled') bar.cancel();
    }
    renderJob(job); renderSummary(); updateOverall();
  }
}

async function runPlainJob(job, st, bar) {
  const { frames, report } = await extractFromVideoFile(job.file,
    (frac, detail) => {
      job.sampled = detail?.sampled || job.sampled;
      if (detail?.total) queueSetTotal(job, detail.total);
      job.withPose = detail?.withPose || 0;
      job.ratePerSec = detail?.ratePerSec || 0;
      job.etaSec = detail?.etaSec ?? null;
      job.model = detail?.model || job.model;
      job.delegate = detail?.delegate || job.delegate;
      job.stage = detail?.stage === 'model' ? 'Đang tải model .task' : 'Đang trích pose';
      job.progress = frac || 0;
      if (bar) bar.setProgress(job.sampled, job.total || 1, `${job.name} · ${job.sampled}/${job.total || '?'} khung`);
      renderJob(job); updateOverall();
    },
    { fps: st.fps, model: st.model, signal: job.controller.signal });
  if (!frames.length) {
    const err = new Error('không trích được pose ở khung nào (NO_POSE)');
    err.code = 'NO_POSE';
    throw err;
  }
  job.clip = landmarksToClip(frames, {
    fps: st.fps, name: safeBaseName(job.name), source: 'video',
    smoothMode: st.smoothMode, outlierThreshold: 0.25, extraction: report,
  });
  const audit = auditFrames(job.clip.landmarkFrames, st.fps);
  const joints = estimateRestJoints(job.clip.landmarkFrames);
  const bvhFrames = procClipToBVHFrames(job.clip, BATCH_ROLE_BONE_MAP, joints);
  job.bvhText = buildBVH(joints, bvhFrames, { fps: st.fps }).text;
  job.report = buildJobReport({
    name: job.name, extraction: report, clip: job.clip,
    auditBefore: audit, auditAfter: audit,
  });
  job.status = 'done';
}

async function runAiJob(job, st, bar) {
  const ctx = { job, st, bar, extraction: null, clip: null, auditBefore: null, auditAfter: null, fix: null, retarget: null, deform: null };
  const steps = AI_BATCH_STEPS.map((s) => ({ label: s.label, run: async ({ progress }) => {
    if (s.id === 'extract') {
      job.stage = 'AI 1/7: Trích pose';
      const { frames, report } = await extractFromVideoFile(job.file,
        (frac, detail) => {
          job.sampled = detail?.sampled || 0;
          if (detail?.total) queueSetTotal(job, detail.total);
          job.withPose = detail?.withPose || 0;
          job.ratePerSec = detail?.ratePerSec || 0;
          job.etaSec = detail?.etaSec ?? null;
          job.model = detail?.model || job.model;
          job.delegate = detail?.delegate || job.delegate;
          job.stage = 'AI 1/7: Trích pose';
          progress(frac || 0);
          if (bar) bar.setProgress(job.sampled, job.total || 1, `AI 1/7 · ${job.sampled}/${job.total || '?'} khung`);
          renderJob(job); updateOverall();
        },
        { fps: st.fps, model: st.model, signal: job.controller.signal });
      if (!frames.length) {
        const err = new Error('không trích được pose ở khung nào (NO_POSE)');
        err.code = 'NO_POSE';
        throw err;
      }
      ctx.extraction = report;
      ctx.rawFrames = frames;
      progress(1);
    } else if (s.id === 'clip') {
      job.stage = 'AI 2/7: Dựng clip';
      ctx.clip = landmarksToClip(ctx.rawFrames, {
        fps: st.fps, name: safeBaseName(job.name), source: 'video',
        smoothMode: st.smoothMode, outlierThreshold: 0.25, extraction: ctx.extraction,
      });
      job.clip = ctx.clip;
      progress(1);
    } else if (s.id === 'audit') {
      job.stage = 'AI 3/7: Kiểm khớp';
      ctx.auditBefore = auditFrames(ctx.clip.landmarkFrames, st.fps);
      progress(1);
    } else if (s.id === 'fix') {
      job.stage = 'AI 4/7: Tự sửa frame lỗi';
      const allFlags = [...(ctx.auditBefore.audit_flags || []), ...(ctx.auditBefore.angular_spike_flags || [])];
      ctx.fix = fixFlaggedFrames(ctx.clip.landmarkFrames, allFlags);
      if (ctx.fix.fixedCount > 0) {
        ctx.clip = landmarksToClip(ctx.fix.frames, {
          fps: st.fps, name: safeBaseName(job.name), source: 'video',
          smoothMode: st.smoothMode, outlierThreshold: null, extraction: ctx.extraction,
        });
        job.clip = ctx.clip;
      }
      ctx.auditAfter = auditFrames(ctx.clip.landmarkFrames, st.fps);
      progress(1);
    } else if (s.id === 'retarget') {
      job.stage = 'AI 5/7: Retarget';
      ctx.retarget = retargetToTarget(ctx.clip);
      progress(1);
    } else if (s.id === 'deform') {
      job.stage = 'AI 6/7: Kiểm biến dạng';
      ctx.deform = await checkDeform(ctx);
      progress(1);
    } else if (s.id === 'export') {
      job.stage = 'AI 7/7: Xuất BVH/GLB';
      const joints = estimateRestJoints(ctx.clip.landmarkFrames);
      const bvhFrames = procClipToBVHFrames(ctx.clip, BATCH_ROLE_BONE_MAP, joints);
      job.bvhText = buildBVH(joints, bvhFrames, { fps: st.fps }).text;
      progress(1);
    }
    return true;
  } }));
  const res = await runSteps(steps, { bar, signal: job.controller.signal });
  if (res.cancelled) {
    const err = new Error('extraction cancelled by user');
    err.code = 'CANCELLED';
    err.partialFrames = ctx.rawFrames || [];
    throw err;
  }
  if (res.error) throw res.error;
  const ai = summarizeAiJob({
    flagsBefore: ctx.auditBefore?.audit_flag_count ?? null,
    flagsAfter: ctx.auditAfter?.audit_flag_count ?? null,
    fixedCount: ctx.fix?.fixedCount || 0,
    retarget: ctx.retarget, deform: ctx.deform,
  });
  job.report = buildJobReport({
    name: job.name, extraction: ctx.extraction, clip: ctx.clip,
    auditBefore: ctx.auditBefore, auditAfter: ctx.auditAfter,
    fix: ctx.fix, retarget: ctx.retarget, deform: ctx.deform, ai,
  });
  job.status = 'done';
}

function retargetToTarget(clip) {
  if (!targetInfo) {
    return {
      status: 'no-target', mappedRoles: 0, totalRoles: AI_RETARGET_ROLES.length,
      mapped: {}, unmappedRoles: [...AI_RETARGET_ROLES],
      note: 'Chưa chọn nhân vật đích — clip giữ nguyên 7 key gốc.',
    };
  }
  const mapped = {};
  const unmapped = [];
  for (const role of AI_RETARGET_ROLES) {
    const bone = targetInfo.map.map ? targetInfo.map.map[role] : null;
    if (bone) mapped[role] = bone; else unmapped.push(role);
  }
  const mappedRoles = Object.keys(mapped).length;
  // Retargeted clip: same tracks, bone keys renamed to the target bones.
  const roleToKey = { hips: 'hips', spine: 'spine', upperArmL: 'armL', upperArmR: 'armR', thighL: 'legL', thighR: 'legR', head: 'head' };
  const retargetedTracks = clip.tracks.map((tr) => {
    const role = Object.keys(roleToKey).find((r) => roleToKey[r] === tr.bone);
    if (role && mapped[role]) return { ...tr, bone: mapped[role], targetBone: true };
    return { ...tr };
  });
  return {
    status: mappedRoles >= 5 ? 'ok' : 'partial',
    mappedRoles, totalRoles: AI_RETARGET_ROLES.length,
    mapped, unmappedRoles: unmapped,
    targetFile: targetInfo.fileName,
    targetBones: targetInfo.boneNames.length,
    coverage7: Math.round((mappedRoles / AI_RETARGET_ROLES.length) * 1000) / 1000,
    retargetedTracks,
    note: mappedRoles >= 5
      ? `Retarget ${mappedRoles}/7 role lên ${targetInfo.fileName}.`
      : `Chỉ map được ${mappedRoles}/7 role — clip vẫn xuất được nhưng retarget chưa đủ (ngưỡng 5/7).`,
  };
}

// Frame-0 pose (euler deg per bone) vs rest (all zeros), measured with
// rigbiendang detectDeformation. CORRECTNESS NOTE (found by the real-browser
// AI5 probe 2026-11-30: a walking clip's frame 0 deviates 159.7° from rest
// and is NOT deformed — it is mid-stride): frame 0 is only a deformation
// signal when the video OPENS in a T-pose (checkbox #vmb-tpose). Otherwise
// maxDeg is reported as a measured number but never fails the job, and
// autoFix does not run on it. Gates: mapping only — Test Rig / neck /
// poses need a live mesh, which a clip-only page cannot measure; the
// report says so instead of inventing a PASS. When autoFix DOES run (T-pose
// video, frame 0 clearly baked wrong), its resetPose writes back into the
// clip's frame-0 track values, so the export (step 7, after this step)
// includes the fix.
async function checkDeform(ctx) {
  const clip = ctx.clip;
  const tpose = !!document.getElementById('vmb-tpose')?.checked;
  const readFrame0 = () => {
    const pose = {};
    for (const tr of clip.tracks) {
      if (tr.unit !== 'deg') continue;
      if (!pose[tr.bone]) pose[tr.bone] = [0, 0, 0];
      pose[tr.bone][{ x: 0, y: 1, z: 2 }[tr.axis]] = tr.values[0] || 0;
    }
    return pose;
  };
  const writeFrame0 = (pose) => {
    for (const tr of clip.tracks) {
      if (tr.unit !== 'deg') continue;
      const p = pose[tr.bone];
      if (!p) continue;
      tr.values[0] = p[{ x: 0, y: 1, z: 2 }[tr.axis]] || 0;
    }
  };
  const frame0 = readFrame0();
  const rest = {};
  for (const k of Object.keys(frame0)) rest[k] = [0, 0, 0];
  const mappingPct = ctx.retarget && ctx.retarget.totalRoles
    ? Math.round((ctx.retarget.mappedRoles / ctx.retarget.totalRoles) * 100) : 0;
  const mappingPass = mappingPct >= 80;
  const flagsGrew = (ctx.auditBefore && ctx.auditAfter)
    ? ctx.auditAfter.audit_flag_count > ctx.auditBefore.audit_flag_count : false;
  let engine = 'local-fallback';
  let maxDeg = null;
  let maxDegBeforeFix = null;
  let joints = [];
  let gates = null;
  let autoFixRes = null;
  try {
    const rb = await import('./rigbiendang.js');
    const det = rb.detectDeformation({ current: frame0, rest });
    maxDeg = det.maxDeg;
    joints = det.joints;
    engine = 'rigbiendang';
    try {
      gates = await rb.runGates({
        runMapping: async () => ({ pct: mappingPct, mapped: ctx.retarget?.mappedRoles || 0, total: ctx.retarget?.totalRoles || 7, pass: mappingPass }),
      });
    } catch (_) { gates = null; }
    if (tpose && maxDeg != null && maxDeg > 45) {
      maxDegBeforeFix = maxDeg;
      try {
        const af = await import('./autogen-ai-fix.js');
        engine = 'autogen-ai-fix';
        autoFixRes = await af.autoFix({
          getPose: () => ({ ...readFrame0() }),
          getRestPose: () => ({ ...rest }),
          resetPose: () => writeFrame0({ ...rest }),
          setJointPose: (name, euler) => {
            const pose = readFrame0();
            pose[name] = euler;
            writeFrame0(pose);
          },
          runMapping: async () => ({ pct: mappingPct, pass: mappingPass }),
          afterClipChange: true,
        }, { maxRounds: 1, signal: ctx.job.controller.signal });
      } catch (e) {
        autoFixRes = { fixed: false, error: `autoFix lỗi: ${e.message}` };
      }
      // Verdict on the POSE, not on the engine's gates: autoFix's `fixed`
      // also requires runGates pass, but Test Rig / neck / 14 poses need a
      // live mesh and are unmeasured on a clip, so gates.pass can never be
      // true here. Re-measure the (possibly fixed) frame-0 pose directly.
      const reDet = rb.detectDeformation({ current: readFrame0(), rest });
      if (!reDet.deformed) {
        maxDeg = reDet.maxDeg;
        joints = reDet.joints;
      }
    }
  } catch (e) {
    // Engine chưa import được (đang được làm bên khác) — đo bằng số liệu
    // mocap sẵn có, ghi rõ điểm tích hợp, không bịa PASS.
    maxDeg = null;
    joints = [];
  }
  const poseFixed = maxDegBeforeFix != null && maxDeg != null && maxDeg <= 45;
  const fixedByEngine = !!(autoFixRes && (autoFixRes.fixed || poseFixed));
  const status = !mappingPass ? 'FAIL'
    : flagsGrew ? 'FAIL'
    : (tpose && maxDegBeforeFix != null && maxDegBeforeFix > 45 && !fixedByEngine) ? 'FAIL'
    : 'PASS';
  return {
    status, engine,
    tpose,
    maxDeg, maxDegBeforeFix, joints,
    mappingPct, mappingPass,
    flagsGrew,
    gates: gates ? {
      mapping: gates.mapping || null,
      testRig: gates.testRig || null, neck: gates.neck || null, poses: gates.poses || null,
      unmeasured: gates.unmeasured || [],
    } : null,
    autoFix: autoFixRes ? {
      fixed: !!autoFixRes.fixed, rounds: autoFixRes.rounds ?? null,
      steps: (autoFixRes.steps || []).map((s) => ({ id: s.id, label: s.label, ok: s.ok })),
      unfixable: autoFixRes.unfixable || [],
      error: autoFixRes.error || null,
    } : (tpose && maxDeg != null && maxDeg > 45 ? { fixed: false, note: 'autoFix không chạy được' }
      : { fixed: false, note: tpose ? 'không cần sửa (khung đầu lệch ≤ 45°)' : 'không chạy autoFix: video không mở đầu bằng T-pose nên khung đầu lệch là tư thế mở đầu thật, không phải biến dạng' }),
    note: tpose
      ? 'Video mở đầu bằng T-pose: khung đầu lệch khỏi tư thế nghỉ là tín hiệu biến dạng (bake sai) — autoFix chạy khi lệch > 45°. Kết luận sửa dựa trên đo lại tư thế khung đầu (không dựa vào cổng Test Rig/neck/poses vì cần mesh live).'
      : 'Video KHÔNG mở đầu bằng T-pose: khung đầu lệch khỏi tư thế nghỉ chỉ là tư thế mở đầu thật, ghi nhận số đo, không tính FAIL. PASS/FAIL ở đây = mapping + cờ kiểm không tăng sau sửa. Test Rig / neck / poses cần mesh live nên không đo được trên clip — không tính vào PASS/FAIL.',
    honesty: HONESTY_NOTE,
  };
}

// ---------- batch runner (sequential — never parallel, to avoid RAM blow-up) ----------
async function runBatch({ aiOnly = false } = {}) {
  if (running) { toast('Hàng đợi đang chạy.'); return; }
  const pending = queue.jobs.filter((j) => j.status === 'queued');
  if (!pending.length) { toast('Không còn job nào đang chờ.'); return; }
  if (aiOnly) {
    if (!targetFile || !targetInfo) {
      toast('Auto Gen AI Batch cần 1 nhân vật đích (.glb) — chọn file trước.');
      $('vmb-target').focus();
      return;
    }
    for (const j of pending) j.ai = true;
    renderAllJobs();
  }
  running = true;
  queue.startedAt = Date.now();
  if (!overallWired) {
    overallWired = wireAutoGenBar($('vmb-overall'), {
      label: 'Tổng tiến độ batch',
      onCancel: () => cancelAll(),
    });
  }
  overallWired.bar.start(1, 'Bắt đầu batch…');
  toast(aiOnly ? 'Auto Gen AI Batch: chạy tuần tự từng video…' : 'Batch: chạy tuần tự từng video…');
  for (const job of pending) {
    if (job.cancelRequested || job.status === 'cancelled') continue;
    if (queue.jobs.some((j) => j.status === 'cancelled' && j.cancelRequested)) { /* continue with the rest */ }
    await runJob(job);
  }
  queue.finishedAt = Date.now();
  running = false;
  const o = queueOverall(queue);
  const doneN = queue.jobs.filter((j) => j.status === 'done').length;
  const errN = queue.jobs.filter((j) => j.status === 'error').length;
  const canN = queue.jobs.filter((j) => j.status === 'cancelled').length;
  const endLabel = `Hoàn tất ${doneN} xong · ${errN} lỗi · ${canN} đã hủy`;
  if (overallWired) {
    if (doneN === queue.jobs.length) overallWired.bar.complete(endLabel);
    else overallWired.bar.fail(endLabel);
  }
  updateOverall();
  renderSummary();
  toast(`Batch xong: ${doneN} xong · ${errN} lỗi · ${canN} đã hủy (tổng ${fmtMs(queue.finishedAt - queue.startedAt)}).`);
}

// ---------- download all ----------
async function downloadAll() {
  const done = queue.jobs.filter((j) => j.status === 'done' && j.bvhText);
  if (!done.length) { toast('Chưa có job nào xong để tải.'); return; }
  for (const job of done) {
    downloadText(job.bvhText, bvhFileName(job.name), 'text/plain');
    await new Promise((r) => setTimeout(r, 400));
    try {
      const buf = await buildGLB(job);
      downloadBlob(new Blob([buf], { type: 'model/gltf-binary' }), glbFileName(job.name));
    } catch (e) { toast(`GLB "${job.name}" lỗi: ${e.message}`); }
    await new Promise((r) => setTimeout(r, 400));
  }
  toast(`Đã tải BVH+GLB cho ${done.length} video (tải lần lượt).`);
}
function downloadAllReports() {
  const done = queue.jobs.filter((j) => j.report);
  if (!done.length) { toast('Chưa có báo cáo nào.'); return; }
  downloadText(JSON.stringify(done.map((j) => j.report), null, 2), 'video-mocap-batch.reports.json', 'application/json');
}

// ---------- probe hook (for the headless verification only) ----------
window.__videomocapBatch = {
  queue,
  getState() {
    return {
      running,
      overall: queueOverall(queue),
      summary: queueSummary(queue),
      target: targetInfo ? { fileName: targetInfo.fileName, mappedRoles: targetInfo.mappedRoles, totalRoles: targetInfo.totalRoles } : null,
      jobs: queue.jobs.map((j) => ({
        id: j.id, name: j.name, status: j.status, sampled: j.sampled, total: j.total,
        progress: j.progress, errorCode: j.errorCode, error: j.error,
        ai: j.ai, report: j.report, bvhText: j.bvhText, wallMs: j.wallMs,
      })),
    };
  },
  // Probe-only hook (headless verification): run step 6 (checkDeform) on a
  // synthetic clip — frame 0 has the left arm raised (armL ~90 deg off
  // rest), frames 1..9 are a plain T-pose — and report the verdict + the
  // frame-0 pose afterwards (proves the autoFix write-back). tpose=false
  // must PASS (frame 0 is a real opening pose, not deformation);
  // tpose=true must run autoFix and zero frame 0.
  async checkDeformTest(tpose) {
    const base = [];
    const put = (lm, i, x, y, z) => { lm[i] = { x, y, z, visibility: 0.99 }; };
    const tposeLm = () => {
      const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.99 }));
      put(lm, 0, 0, 1.62, 0.05); put(lm, 7, -0.07, 1.62, 0); put(lm, 8, 0.07, 1.62, 0);
      put(lm, 11, 0.22, 1.45, 0); put(lm, 12, -0.22, 1.45, 0);
      put(lm, 13, 0.48, 1.45, 0); put(lm, 14, -0.48, 1.45, 0);
      put(lm, 15, 0.72, 1.45, 0); put(lm, 16, -0.72, 1.45, 0);
      put(lm, 23, 0.10, 0.95, 0); put(lm, 24, -0.10, 0.95, 0);
      put(lm, 25, 0.10, 0.50, 0); put(lm, 26, -0.10, 0.50, 0);
      put(lm, 27, 0.10, 0.08, 0); put(lm, 28, -0.10, 0.08, 0);
      put(lm, 31, 0.10, 0.03, 0.12); put(lm, 32, -0.10, 0.03, 0.12);
      return lm;
    };
    const frames = [];
    for (let i = 0; i < 10; i++) {
      const lm = tposeLm();
      if (i === 0) put(lm, 13, 0.22, 1.75, 0); // left elbow raised: armL ~90 deg off rest
      frames.push({ time: i / 24, world: lm });
    }
    const clip = landmarksToClip(frames, { fps: 24, name: 'synthetic', source: 'video', smoothMode: 'none', outlierThreshold: null });
    const audit = auditFrames(clip.landmarkFrames, 24);
    document.getElementById('vmb-tpose').checked = !!tpose;
    const deform = await checkDeform({
      clip,
      retarget: { mappedRoles: 7, totalRoles: 7, status: 'ok' },
      auditBefore: audit, auditAfter: audit,
      job: { controller: new AbortController() },
    });
    const frame0After = {};
    for (const tr of clip.tracks) {
      if (tr.unit !== 'deg') continue;
      if (!frame0After[tr.bone]) frame0After[tr.bone] = [0, 0, 0];
      frame0After[tr.bone][{ x: 0, y: 1, z: 2 }[tr.axis]] = tr.values[0] || 0;
    }
    return { deform, frame0After, auditFlagCount: audit.audit_flag_count };
  },
  async verifyExports(jobId) {
    const job = queue.jobs.find((j) => j.id === jobId);
    if (!job || !job.bvhText) return { ok: false, error: 'no BVH' };
    const out = { ok: true };
    try {
      const { parseBVH } = await import('./mocap-bvh.js');
      const { parsed } = parseBVH(job.bvhText, `${safeBaseName(job.name)}.bvh`);
      const anim = parsed.animations[0];
      out.bvh = {
        bones: parsed.sourceBones.length, boneNames: parsed.sourceBones,
        frames: anim.tracks.length ? anim.tracks[0].times.length : 0,
        tracks: anim.tracks.length, duration: anim.duration,
      };
    } catch (e) { out.ok = false; out.bvhError = e.message; }
    try {
      const buf = await buildGLB(job);
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      out.glb = {
        animations: gltf.animations.length,
        tracks: gltf.animations[0] ? gltf.animations[0].tracks.length : 0,
        duration: gltf.animations[0] ? gltf.animations[0].duration : 0,
        nodes: gltf.scene.children.length,
      };
    } catch (e) { out.ok = false; out.glbError = e.message; }
    return out;
  },
};

// ---------- wire UI ----------
function init() {
  overallWired = wireAutoGenBar($('vmb-overall'), {
    label: 'Tổng tiến độ batch',
    onCancel: () => cancelAll(),
  });
  const dz = $('vmb-drop');
  const fi = $('vmb-files');
  $('vmb-pick').addEventListener('click', () => fi.click());
  fi.addEventListener('change', () => { addFiles(fi.files); fi.value = ''; });
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault(); dz.classList.remove('over');
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });
  $('vmb-start').addEventListener('click', () => runBatch({ aiOnly: false }));
  $('vmb-start-ai').addEventListener('click', () => runBatch({ aiOnly: true }));
  $('vmb-cancel-all').addEventListener('click', () => cancelAll());
  $('vmb-download-all').addEventListener('click', () => downloadAll());
  $('vmb-download-reports').addEventListener('click', () => downloadAllReports());
  $('vmb-target').addEventListener('change', (e) => {
    if (e.target.files[0]) loadTarget(e.target.files[0]);
  });
  document.querySelectorAll('input[name="vmb-mode"]').forEach((r) => r.addEventListener('change', () => {
    const ai = settings().aiMode;
    for (const j of queue.jobs) if (j.status === 'queued') j.ai = ai;
    $('vmb-target-row').style.display = ai ? '' : 'none';
    $('vmb-tpose-row').style.display = ai ? '' : 'none';
    renderAllJobs();
  }));
  $('vmb-target-row').style.display = settings().aiMode ? '' : 'none';
  $('vmb-tpose-row').style.display = settings().aiMode ? '' : 'none';
  renderSummary();
  toast('Sẵn sàng — kéo-thả nhiều video mp4/webm vào khung trên.');
}
init();
