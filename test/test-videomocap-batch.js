// test-videomocap-batch.js — pure-logic tests for Video Mocap Batch.
// Covers js/videomocap-batch-core.js (queue, overall %, cancel, summary,
// joint audit vs solve_clip.py LIMITS, isolated-frame auto-fix,
// Savitzky-Golay finger smoothing, report.json fields, AI-batch steps)
// + integration: landmarksToClip (js/mediapipe-map.js) -> procClipToBVHFrames
// + buildBVH (js/bvh-export.js) -> parseBVH (js/mocap-bvh.js) round-trip,
// and error classification (MODEL_LOAD / WASM_LOAD, js/videomocap-utils.js).
// No DOM, no THREE, no network. Run: node test/test-videomocap-batch.js
// (writes test-videomocap-batch.json). Browser extraction / GLB export /
// cancel-mid-run are verified by the headless Chromium probe — see
// ~/workspace/video-mocap-pages-test/batch/DOCS.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JOINT_ORDER, PARENT, AUDIT_LIMITS, AI_BATCH_STEPS, AI_RETARGET_ROLES,
  BATCH_BVH_JOINTS, BATCH_ROLE_BONE_MAP,
  auditAnglesForFrame, auditFrames, fixFlaggedFrames, savgolSmooth,
  meanPresence, buildJobReport, createBatchQueue, queueAddFiles,
  queueSetTotal, queueOverall, queueCancelJob, queueCancelAll,
  queueSummary, summarizeAiJob, estimateRestJoints,
  safeBaseName, bvhFileName, glbFileName,
} from '../js/videomocap-batch-core.js';
import { landmarksToClip } from '../js/mediapipe-map.js';
import { buildBVH, procClipToBVHFrames } from '../js/bvh-export.js';
import { parseBVH } from '../js/mocap-bvh.js';
import { classifyVideoError, estimateEta } from '../js/videomocap-utils.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-videomocap-batch.json');
const PY_REPORT = path.resolve(process.env.HOME, 'workspace/monster-mocap/walk_real/report.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ---------- synthetic landmarks: standing T-pose, character space ----------
// [x,y,z] per landmark index (0..32); only the joints the audit uses matter.
function tposeLandmarks() {
  const lm = Array.from({ length: 33 }, () => [0, 0, 0]);
  const set = (i, x, y, z) => { lm[i] = [x, y, z]; };
  set(0, 0, 1.62, 0.05); // nose
  set(1, -0.03, 1.65, 0.03); set(2, -0.05, 1.65, 0.03); set(3, -0.08, 1.65, 0.02);
  set(4, 0.03, 1.65, 0.03); set(5, 0.05, 1.65, 0.03); set(6, 0.08, 1.65, 0.02);
  set(7, -0.07, 1.62, 0); set(8, 0.07, 1.62, 0);
  set(9, -0.03, 1.55, 0.04); set(10, 0.03, 1.55, 0.04);
  set(11, 0.22, 1.45, 0); set(12, -0.22, 1.45, 0);
  set(13, 0.48, 1.45, 0); set(14, -0.48, 1.45, 0);
  set(15, 0.72, 1.45, 0); set(16, -0.72, 1.45, 0);
  set(17, 0.76, 1.45, 0.02); set(18, -0.76, 1.45, 0.02);
  set(19, 0.76, 1.45, -0.02); set(20, -0.76, 1.45, -0.02);
  set(21, 0.70, 1.45, 0.06); set(22, -0.70, 1.45, 0.06);
  set(23, 0.10, 0.95, 0); set(24, -0.10, 0.95, 0);
  set(25, 0.10, 0.50, 0); set(26, -0.10, 0.50, 0);
  set(27, 0.10, 0.08, 0); set(28, -0.10, 0.08, 0);
  set(29, 0.10, 0.05, -0.05); set(30, -0.10, 0.05, -0.05);
  set(31, 0.10, 0.03, 0.12); set(32, -0.10, 0.03, 0.12);
  return lm;
}
function withVis(lm) { return lm.map(([x, y, z]) => [x, y, z, 0.99]); }
function framesFrom(base, n, mutate = null) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const lm = base.map((p) => [...p]);
    if (mutate) mutate(lm, i);
    out.push({ time: i / 24, world: withVis(lm) });
  }
  return out;
}
// Object-shaped frames for landmarksToClip (it reads lm.x/lm.y/lm.z).
function objFrames(base, n, mutate = null) {
  return framesFrom(base, n, mutate).map((f) => ({
    time: f.time,
    world: f.world.map(([x, y, z, v]) => ({ x, y, z, visibility: v })),
  }));
}

// ---------- 1. skeleton + limits match the Python spec ----------
check('CMU skeleton: 31 joints, Hips root, parents match solve_clip.py',
  JOINT_ORDER.length === 31 && PARENT.Hips === null && PARENT.LeftLeg === 'LeftUpLeg'
  && PARENT.Head === 'Neck1' && PARENT.LThumb === 'LeftFingerBase');
check('audit limits verbatim: elbow (-5,155), knee (-5,150), ankle (55,145), hip (40,180)',
  JSON.stringify(AUDIT_LIMITS.elbow_L) === '[-5,155]' && JSON.stringify(AUDIT_LIMITS.knee_R) === '[-5,150]'
  && JSON.stringify(AUDIT_LIMITS.ankle_L) === '[55,145]' && JSON.stringify(AUDIT_LIMITS.hip_L) === '[40,180]'
  && JSON.stringify(AUDIT_LIMITS.wrist_R) === '[0,75]');

// ---------- 2. audit on a T-pose: 0 flags, sane angles ----------
{
  const a = auditAnglesForFrame(tposeLandmarks());
  check('audit T-pose: elbow/knee ~0 (straight limbs)',
    near(a.elbow_L, 0, 1) && near(a.elbow_R, 0, 1) && near(a.knee_L, 0, 1) && near(a.knee_R, 0, 1),
    `elbow_L=${a.elbow_L} knee_L=${a.knee_L}`);
  check('audit T-pose: ankle ~113 (neutral), shoulder ~90, hip ~180',
    near(a.ankle_L, 113, 3) && near(a.shoulder_L, 90, 2) && near(a.hip_L, 180, 1),
    `ankle_L=${a.ankle_L} shoulder_L=${a.shoulder_L} hip_L=${a.hip_L}`);
  const frames = framesFrom(tposeLandmarks(), 24);
  const aud = auditFrames(frames, 24);
  check('auditFrames T-pose x24: 0 flags, 0 spikes',
    aud.audit_flag_count === 0 && aud.angular_spike_count === 0,
    `flags=${aud.audit_flag_count} spikes=${aud.angular_spike_count}`);
  check('auditFrames: mean step ~0 on a static pose', aud.mean_abs_angular_step_all_deg === 0);
}

// ---------- 3. audit flags a hyperextended elbow; fix interpolates it ----------
{
  const bent = (lm) => { lm[15] = [0.26, 1.42, 0]; }; // left wrist folded back -> elbow flex ~172
  const a = auditAnglesForFrame(framesFrom(tposeLandmarks(), 1, (lm) => bent(lm))[0].world);
  check('audit flags hyperextended elbow (flex >155)', a.elbow_L > 155, `elbow_L=${a.elbow_L}`);
  const frames = framesFrom(tposeLandmarks(), 5, (lm, i) => { if (i === 2) bent(lm); });
  const before = auditFrames(frames, 24);
  check('auditFrames: 2 flags at frame 2 (elbow_L + wrist_L — the folded wrist breaks both)',
    before.audit_flag_count === 2 && before.audit_flags.every((f) => f.frame === 2)
    && before.audit_flags.map((f) => f.joint).sort().join(',') === 'elbow_L,wrist_L',
    JSON.stringify(before.audit_flags));
  const fixed = fixFlaggedFrames(frames, before.audit_flags);
  check('fixFlaggedFrames: 1 isolated frame interpolated',
    fixed.fixedCount === 1 && fixed.fixedFrames[0].frame === 2);
  const after = auditFrames(fixed.frames, 24);
  check('after fix: 0 flags (frame rebuilt from neighbours)', after.audit_flag_count === 0);
  // Regression: fixed frames (object landmarks) must feed back into
  // landmarksToClip without NaN — clip.landmarkFrames stores compact
  // arrays, which landmarksToClip cannot read (it needs lm.x/lm.y/lm.z).
  const clipFixed = landmarksToClip(fixed.frames, { fps: 24, name: 'fixed', source: 'video', smoothMode: 'one-euro' });
  const finite = clipFixed.tracks.every((tr) => tr.values.every(Number.isFinite));
  check('fixed frames rebuild a finite clip via landmarksToClip (no NaN)',
    finite && clipFixed.frames === 5, `frames=${clipFixed.frames} finite=${finite}`);
  // Persistent flags (3 frames in a row) are real motion: NOT fixed.
  const framesP = framesFrom(tposeLandmarks(), 7, (lm, i) => { if (i >= 2 && i <= 4) bent(lm); });
  const beforeP = auditFrames(framesP, 24);
  const fixedP = fixFlaggedFrames(framesP, beforeP.audit_flags);
  check('persistent flags (3 frames x 2 joints): not interpolated, counted as skipped',
    fixedP.fixedCount === 0 && fixedP.skippedPersistent === 6,
    `fixed=${fixedP.fixedCount} skipped=${fixedP.skippedPersistent}`);
}

// ---------- 4. spike: sudden sustained jump >600 deg/s, neighbours slow ----------
{
  const frames = framesFrom(tposeLandmarks(), 6, (lm, i) => {
    if (i >= 3) lm[15] = [0.26, 1.42, 0]; // elbow jumps 0 -> ~172 at frame 3 and stays
  });
  const aud = auditFrames(frames, 24);
  check('spike: isolated angular spikes flagged (elbow_L + wrist_L, >600 deg/s)',
    aud.angular_spike_count === 2 && aud.angular_spike_flags.some((f) => f.joint === 'elbow_L'),
    JSON.stringify(aud.angular_spike_flags));
}

// ---------- 5. Savitzky-Golay (window 7 poly 2, finger joints only) ----------
{
  check('savgol: constant sequence unchanged', savgolSmooth([5, 5, 5, 5, 5, 5, 5, 5]).every((v) => v === 5));
  check('savgol: linear ramp preserved', savgolSmooth([0, 1, 2, 3, 4, 5, 6, 7]).every((v, i) => near(v, i, 1e-9)));
  const noisy = [0, 0, 0, 10, 0, 0, 0, 0, 0];
  const sm = savgolSmooth(noisy);
  check('savgol: single-frame spike attenuated (10 -> ~3.33 at centre)', near(sm[3], 10 * 7 / 21, 0.01), `sm[3]=${sm[3]}`);
  let threw = false;
  try { savgolSmooth([1, 2, 3], 5, 2); } catch (_) { threw = true; }
  check('savgol: non-7/2 window rejected (spec is window 7 poly 2)', threw);
  check('savgol: <7 frames returned as-is', JSON.stringify(savgolSmooth([1, 2, 3])) === '[1,2,3]');
}

// ---------- 6. queue: add / overall % / cancel / summary ----------
{
  const q = createBatchQueue();
  const fake = (name, size) => ({ name, size, type: 'video/mp4' });
  const added = queueAddFiles(q, [fake('walk.mp4', 2_200_000), fake('idle.mp4', 2_100_000), fake('walkai.mp4', 2_400_000)], { ai: false });
  check('queue: 3 jobs added, all queued', q.jobs.length === 3 && added.length === 3 && q.jobs.every((j) => j.status === 'queued'));
  queueSetTotal(q.jobs[0], 145); queueSetTotal(q.jobs[1], 145); queueSetTotal(q.jobs[2], 145);
  q.jobs[0].sampled = 145; q.jobs[0].status = 'done';
  q.jobs[1].sampled = 72; q.jobs[1].status = 'running';
  let o = queueOverall(q);
  check('overall %: (145+72+0)/435 = 49.9%', near(o.pct, (217 / 435) * 100, 0.1) && o.doneFrames === 217 && o.totalFrames === 435,
    `pct=${o.pct} done=${o.doneFrames}/${o.totalFrames}`);
  check('overall ETA math: estimateEta(217, 435, 217000ms) ~215 s',
    (() => { const e = estimateEta(217, 435, 217000); return e.etaSec != null && near(e.etaSec, 215, 5); })());
  check('overall ETA null at 0 done (no invented ETA)', estimateEta(0, 435, 1000).etaSec === null);
  const cancelled = queueCancelJob(q, q.jobs[1].id);
  check('cancel running job: returns true, cancelRequested set', cancelled === true && q.jobs[1].cancelRequested === true);
  check('cancel done job: returns false (finished jobs keep results)', queueCancelJob(q, q.jobs[0].id) === false);
  const n = queueCancelAll(q);
  check('cancelAll: running + queued jobs both get cancelRequested (done job untouched)',
    n === 2 && q.jobs[2].status === 'cancelled' && q.jobs[1].cancelRequested === true && q.jobs[0].status === 'done');
  const rows = queueSummary(q);
  check('summary: 3 rows, done row keeps frames, cancelled row reports CANCELLED',
    rows.length === 3 && rows[2].status === 'cancelled' && rows[2].error === 'CANCELLED');
}

// ---------- 7. report fields match walk_real/report.json ----------
{
  const frames = objFrames(tposeLandmarks(), 144);
  const clip = landmarksToClip(frames, { fps: 24, name: 'tpose', source: 'video', smoothMode: 'one-euro', outlierThreshold: 0.25 });
  const audit = auditFrames(clip.landmarkFrames, 24);
  const report = buildJobReport({
    name: 'walk.mp4',
    extraction: { sampled: 144, withPose: 144, model: 'lite', delegate: 'CPU', fps: 24, durationSec: 6, wallMs: 1234, skippedStatic: 0, seekFailed: 0, noPose: 0 },
    clip, auditBefore: audit, auditAfter: audit,
  });
  const pyFields = ['frames_total', 'frames_detected', 'frames_missing', 'mean_presence',
    'frames_low_presence', 'outlier_frames_dropped', 'outlier_frames', 'audit',
    'audit_flags', 'audit_flag_count', 'angular_spike_flags', 'angular_spike_count',
    'mean_abs_angular_step_deg_per_frame', 'mean_abs_angular_step_all_deg'];
  check('report: all report.json fields present',
    pyFields.every((f) => f in report), pyFields.filter((f) => !(f in report)).join(','));
  check('report: frames 144/144, missing 0, presence ~0.99',
    report.frames_total === 144 && report.frames_detected === 144 && report.frames_missing === 0 && near(report.mean_presence, 0.99, 0.01),
    `total=${report.frames_total} detected=${report.frames_detected} presence=${report.mean_presence}`);
  check('report: clip itself has 144 landmark frames', clip.landmarkFrames.length === 144);
  if (fs.existsSync(PY_REPORT)) {
    const py = JSON.parse(fs.readFileSync(PY_REPORT, 'utf8'));
    check('report shape matches Python walk_real/report.json keys (subset)',
      ['frames_total', 'frames_detected', 'mean_presence', 'audit_flag_count', 'angular_spike_count']
        .every((f) => f in py && f in report)
      && py.frames_total === 144 && py.audit_flag_count === 0 && py.angular_spike_count === 0,
      `py frames_total=${py.frames_total} flags=${py.audit_flag_count}`);
    check('report: mean_presence is a 0..1 number like Python (0.997)',
      typeof report.mean_presence === 'number' && report.mean_presence > 0 && report.mean_presence <= 1);
  } else {
    console.log('SKIP  Python report.json not found — shape check vs live file skipped');
  }
  check('meanPresence: 0.99 vis landmarks -> 0.99', near(meanPresence(frames), 0.99, 0.001));
}

// ---------- 8. BVH round-trip: clip -> buildBVH -> parseBVH ----------
{
  const frames = objFrames(tposeLandmarks(), 10, (lm, i) => {
    // Gentle arm raise over time so tracks are non-constant.
    const a = 0.02 * i;
    lm[15] = [0.72, 1.45 + a, 0]; lm[13] = [0.48, 1.45 + a / 2, 0];
  });
  const clip = landmarksToClip(frames, { fps: 24, name: 'sway', source: 'video', smoothMode: 'one-euro' });
  const joints = estimateRestJoints(clip.landmarkFrames);
  check('estimateRestJoints: 7 joints, finite positions, Hips ~0.95 m',
    joints.length === 7 && joints.every((j) => j.position.every(Number.isFinite)) && near(joints[0].position[1], 0.95, 0.1),
    `hipsY=${joints[0].position[1]}`);
  const bvhFrames = procClipToBVHFrames(clip, BATCH_ROLE_BONE_MAP, joints);
  const bvh = buildBVH(joints, bvhFrames, { fps: 24 });
  check('buildBVH: 7 joints, 10 frames, HIERARCHY+MOTION',
    bvh.joints === 7 && bvh.frames === 10 && bvh.text.startsWith('HIERARCHY') && bvh.text.includes('MOTION'));
  const { parsed } = parseBVH(bvh.text, 'sway.bvh');
  const anim = parsed.animations[0];
  check('parseBVH round-trip: 10 frames, 7 bones, tracks present',
    anim.tracks[0].times.length === 10 && parsed.sourceBones.length === 7 && anim.tracks.length > 0,
    `frames=${anim.tracks[0].times.length} bones=${parsed.sourceBones.length}`);
  check('BVH joints are the 7-key names', BATCH_BVH_JOINTS.map((j) => j.name).join(',') === 'Hips,Spine,Head,LeftArm,RightArm,LeftLeg,RightLeg');
}

// ---------- 9. error classification: model errors stay classified ----------
{
  const m = classifyVideoError(Object.assign(new Error('model download HTTP 503'), { code: 'MODEL_LOAD' }));
  const w = classifyVideoError(new Error('cannot load tasks-vision runtime: vision_bundle.mjs 404'));
  check('classify: MODEL_LOAD + WASM_LOAD kept distinct',
    m.code === 'MODEL_LOAD' && w.code === 'WASM_LOAD', `${m.code}/${w.code}`);
}

// ---------- 10. Auto Gen AI Batch steps + verdict ----------
{
  check('AI_BATCH_STEPS: 7 steps, extract -> export, in order',
    AI_BATCH_STEPS.length === 7 && AI_BATCH_STEPS[0].id === 'extract' && AI_BATCH_STEPS[6].id === 'export'
    && AI_BATCH_STEPS.map((s) => s.id).join(',') === 'extract,clip,audit,fix,retarget,deform,export');
  check('AI retarget roles: the 7 clip roles', AI_RETARGET_ROLES.length === 7 && AI_RETARGET_ROLES.includes('upperArmL'));
  const ok = summarizeAiJob({
    flagsBefore: 3, flagsAfter: 1, fixedCount: 2,
    retarget: { mappedRoles: 7, totalRoles: 7, status: 'ok' },
    deform: { status: 'PASS' },
  });
  check('summarizeAiJob: flags reduced 3->1, retarget 7/7, deform PASS -> pass',
    ok.pass === true && ok.flagsReduced === true && ok.fixedCount === 2);
  const bad = summarizeAiJob({
    flagsBefore: 1, flagsAfter: 2, fixedCount: 0,
    retarget: { mappedRoles: 3, totalRoles: 7, status: 'partial' },
    deform: { status: 'FAIL' },
  });
  check('summarizeAiJob: flags grew + retarget partial + deform FAIL -> not pass', bad.pass === false);
  const noTarget = summarizeAiJob({
    flagsBefore: 0, flagsAfter: 0, fixedCount: 0,
    retarget: { mappedRoles: 0, totalRoles: 7, status: 'no-target' },
    deform: { status: 'PASS' },
  });
  check('summarizeAiJob: no-target retarget -> not pass', noTarget.pass === false);
}

// ---------- 11. filenames ----------
check('filenames: walk video -> walk.bvh / walk.glb / walk.report.json',
  bvhFileName('walk.mp4') === 'walk.bvh' && glbFileName('walk.mp4') === 'walk.glb'
  && safeBaseName('Monster Walk (1).mp4') === 'Monster_Walk_1');

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, total: pass + fail, at: new Date().toISOString() }, null, 2));
console.log(`\n${pass} passed, ${fail} failed — ${OUT}`);
process.exit(fail ? 1 : 0);
