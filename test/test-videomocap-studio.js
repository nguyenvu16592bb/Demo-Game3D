// test-videomocap-studio.js — pure-logic tests for Video Mocap Studio.
// Run: node test/test-videomocap-studio.js (writes test-videomocap-studio.json)
// Covers: joint-angle audit (same angles/limits as monster-mocap
// solve_clip.py), spike detection, Savitzky-Golay smoothing, auto-fix of
// isolated flagged frames (persistent flags kept = real motion), height
// estimate, clip report fields, Auto Gen AI plan. No DOM/network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JOINT_LIMITS, JOINT_KEYS, SKELETON_CONNECTIONS, AUTO_GEN_PLAN,
  angleBetween, auditFrameAngles, auditFrames, detectAngleSpikes,
  savgol7, smoothValues3, meanAbsAngularStep, fixFlaggedFrames,
  estimateHeightM, buildClipReport, CMU31_ORDER, CMU31_PARENT,
  landmarkJointPositions, buildCMU31Joints, sevenKeyClipToBVHFrames,
  VIDEOMOCAP_CLIP_KEY, parseStudioTransfer, readStudioTransfer,
} from '../js/videomocap-studio.js';
import { landmarksToClip } from '../js/mediapipe-map.js';
import { buildBVH } from '../js/bvh-export.js';
import { parseBVH } from '../js/mocap-bvh.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-videomocap-studio.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ---- synthetic landmarks: T-pose, character space (+X left, +Y up) ----
// Left arm straight out (+X), left leg straight down (-Y), head up.
function tposeLandmarks() {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const set = (i, x, y, z) => { lm[i] = { x, y, z, visibility: 1 }; };
  set(0, 0, 1.62, 0.05); // nose
  set(7, -0.08, 1.62, 0); set(8, 0.08, 1.62, 0); // ears (L=-X? left ear at -X in char space? person left = +X)
  // NOTE: character space +X = person's left, so left ear/shoulder are +X.
  set(7, 0.08, 1.62, 0); set(8, -0.08, 1.62, 0);
  set(11, 0.20, 1.50, 0); set(12, -0.20, 1.50, 0); // shoulders
  set(13, 0.48, 1.50, 0); set(14, -0.48, 1.50, 0); // elbows
  set(15, 0.72, 1.50, 0); set(16, -0.72, 1.50, 0); // wrists
  set(17, 0.74, 1.50, 0); set(18, -0.74, 1.50, 0); // pinky (cùng hướng cẳng tay)
  set(19, 0.76, 1.50, 0); set(20, -0.76, 1.50, 0); // index (cùng hướng cẳng tay)
  set(21, 0.72, 1.50, 0.10); set(22, -0.72, 1.50, 0.10); // thumb (hơi chếch trước)
  set(23, 0.10, 0.95, 0); set(24, -0.10, 0.95, 0); // hips
  set(25, 0.10, 0.55, 0); set(26, -0.10, 0.55, 0); // knees
  set(27, 0.10, 0.12, 0); set(28, -0.10, 0.12, 0); // ankles
  set(29, 0.10, 0.05, -0.03); set(30, -0.10, 0.05, -0.03); // heels
  set(31, 0.10, 0.05, 0.12); set(32, -0.10, 0.05, 0.12); // toes (+Z facing)
  return lm;
}

check('limits match solve_clip.py verbatim',
  JSON.stringify(JOINT_LIMITS.elbow_L) === '[-5,155]' && JSON.stringify(JOINT_LIMITS.knee_R) === '[-5,150]'
  && JSON.stringify(JOINT_LIMITS.wrist_L) === '[0,75]' && JSON.stringify(JOINT_LIMITS.ankle_L) === '[55,145]'
  && JSON.stringify(JOINT_LIMITS.hip_L) === '[40,180]' && JOINT_KEYS.length === 12);
check('skeleton connections: 35 pairs, all indices 0..32',
  SKELETON_CONNECTIONS.length === 35 && SKELETON_CONNECTIONS.every(([a, b]) => a >= 0 && a < 33 && b >= 0 && b < 33));
check('auto-gen plan: 8 steps, import->export order',
  AUTO_GEN_PLAN.length === 8 && AUTO_GEN_PLAN[0].id === 'import' && AUTO_GEN_PLAN[7].id === 'export'
  && AUTO_GEN_PLAN.map((s) => s.id).join(',') === 'import,extract,smooth,audit,fix,retarget,deform,export');

check('angleBetween: perpendicular = 90, same = 0, opposite = 180',
  near(angleBetween([1, 0, 0], [0, 1, 0]), 90, 1e-6)
  && near(angleBetween([1, 0, 0], [1, 0, 0]), 0, 1e-6)
  && near(angleBetween([1, 0, 0], [-1, 0, 0]), 180, 1e-6));
check('angleBetween: degenerate vector -> NaN (not a crash)',
  Number.isNaN(angleBetween([0, 0, 0], [1, 0, 0])));

const tpose = auditFrameAngles(tposeLandmarks());
check('T-pose audit: elbow/knee ~0 (straight), wrist ~0, ankle ~100-130 (bàn chân chếch trước)',
  near(tpose.elbow_L, 0, 1) && near(tpose.elbow_R, 0, 1)
  && near(tpose.knee_L, 0, 1) && near(tpose.knee_R, 0, 1)
  && near(tpose.wrist_L, 0, 2) && near(tpose.wrist_R, 0, 2)
  && tpose.ankle_L > 100 && tpose.ankle_L < 130, JSON.stringify(tpose));
check('T-pose audit: shoulder ~90 (arm out), hip ~180 (leg straight down)',
  near(tpose.shoulder_L, 90, 1) && near(tpose.shoulder_R, 90, 1)
  && near(tpose.hip_L, 180, 1) && near(tpose.hip_R, 180, 1), JSON.stringify(tpose));

// Elbow bent 90 deg: forearm points down (-Y) while upper arm is +X.
{
  const lm = tposeLandmarks();
  lm[15] = { x: 0.48, y: 1.26, z: 0, visibility: 1 }; // left wrist below elbow
  lm[19] = { x: 0.48, y: 1.02, z: 0.05, visibility: 1 };
  lm[17] = { x: 0.48, y: 1.02, z: 0.05, visibility: 1 };
  const a = auditFrameAngles(lm);
  check('elbow flexed 90 deg measures ~90', near(a.elbow_L, 90, 1), `got ${a.elbow_L}`);
}
// Knee bent 90 deg: shin points forward (+Z) while thigh points down.
{
  const lm = tposeLandmarks();
  lm[27] = { x: 0.10, y: 0.55, z: 0.40, visibility: 1 }; // ankle forward of knee
  lm[31] = { x: 0.10, y: 0.55, z: 0.55, visibility: 1 };
  const a = auditFrameAngles(lm);
  check('knee flexed 90 deg measures ~90', near(a.knee_L, 90, 2), `got ${a.knee_L}`);
}
// Wrist bent hard (like attack/report.json frames 69/71/72: wrist_L
// 115.9 / 169.8 / 130.6 deg, limit [0,75]) — hand folded back.
{
  const lm = tposeLandmarks();
  // forearm direction elbow->wrist is +X; hand direction wrist->knuckles
  // folded back to -X gives wrist deviation ~180.
  lm[19] = { x: 0.50, y: 1.50, z: 0.05, visibility: 1 };
  lm[17] = { x: 0.50, y: 1.50, z: 0.05, visibility: 1 };
  const a = auditFrameAngles(lm);
  check('wrist folded back measures >75 (would flag)', a.wrist_L > 75, `got ${a.wrist_L}`);
}
check('auditFrameAngles throws on <33 landmarks', (() => {
  try { auditFrameAngles([{ x: 0, y: 0, z: 0 }]); return false; } catch (e) { return /33/.test(e.message); }
})());

// ---- auditFrames: 3-frame clip, middle frame wrist-flagged (isolated) ----
function frameWithWrist(wristX) {
  const lm = tposeLandmarks();
  lm[19] = { x: wristX, y: 1.50, z: 0, visibility: 1 };
  lm[17] = { x: wristX, y: 1.50, z: 0, visibility: 1 };
  return { time: 0, world: lm };
}
{
  const frames = [frameWithWrist(0.76), frameWithWrist(0.50), frameWithWrist(0.76)];
  frames.forEach((f, i) => { f.time = i / 24; });
  const res = auditFrames(frames);
  check('auditFrames: 1 isolated wrist_L flag at frame 1',
    res.flagCount === 1 && res.flags[0].frame === 1 && res.flags[0].joint === 'wrist_L',
    JSON.stringify(res.flags));
  check('auditFrames: summary min/max/mean present for all 12 joints',
    JOINT_KEYS.every((k) => res.summary[k] && typeof res.summary[k].mean === 'number'));
  const fixed = fixFlaggedFrames(frames, res.flags);
  check('fixFlaggedFrames: isolated flag interpolated away (1 fixed, 0 left)',
    fixed.fixed === 1 && fixed.remainingFlagCount === 0, `fixed=${fixed.fixed} left=${fixed.remainingFlagCount}`);
  check('fixFlaggedFrames: input frames not mutated', frames[1].world[19].x === 0.50);
}
{
  // Persistent flags (3 frames in a row) = real motion, NOT fixed.
  const frames = [frameWithWrist(0.50), frameWithWrist(0.50), frameWithWrist(0.50)];
  frames.forEach((f, i) => { f.time = i / 24; });
  const res = auditFrames(frames);
  const fixed = fixFlaggedFrames(frames, res.flags);
  check('fixFlaggedFrames: persistent flags kept (real motion, 0 fixed)',
    res.flagCount === 3 && fixed.fixed === 0 && fixed.remainingFlagCount === 3,
    `flags=${res.flagCount} fixed=${fixed.fixed}`);
}
{
  // Spike: elbow jumps 0 -> 60 -> 0 in one frame, neighbours quiet.
  const perFrame = [
    { elbow_L: 0, elbow_R: 0, knee_L: 0, knee_R: 0, wrist_L: 0, wrist_R: 0, ankle_L: 100, ankle_R: 100, shoulder_L: 90, shoulder_R: 90, hip_L: 180, hip_R: 180 },
    { elbow_L: 60, elbow_R: 0, knee_L: 0, knee_R: 0, wrist_L: 0, wrist_R: 0, ankle_L: 100, ankle_R: 100, shoulder_L: 90, shoulder_R: 90, hip_L: 180, hip_R: 180 },
    { elbow_L: 0, elbow_R: 0, knee_L: 0, knee_R: 0, wrist_L: 0, wrist_R: 0, ankle_L: 100, ankle_R: 100, shoulder_L: 90, shoulder_R: 90, hip_L: 180, hip_R: 180 },
  ];
  const spikes = detectAngleSpikes(perFrame);
  check('detectAngleSpikes: isolated 60-deg jump flagged, quiet series not',
    spikes.length === 1 && spikes[0].frame === 1 && spikes[0].joint === 'elbow_L'
    && detectAngleSpikes([perFrame[0], perFrame[0], perFrame[0]]).length === 0,
    JSON.stringify(spikes));
}

// ---- smoothing ----
check('savgol7: constant series unchanged', savgol7([5, 5, 5, 5, 5, 5, 5, 5]).every((v) => near(v, 5, 1e-9)));
{
  const noisy = [0, 0, 10, 0, 0, 0, 0, 0, 0, 0];
  const sm = savgol7(noisy);
  check('savgol7: single spike attenuated (10 -> <5 at centre)',
    sm[2] < 5 && sm[2] > 0, `got ${sm[2]}`);
  check('savgol7: linear ramp preserved in the interior (poly 2 exact on lines; edges use reflection padding)',
    [3, 4, 5].every((i) => near(savgol7([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])[i], i, 1e-9)));
}
check('smoothValues3: short series falls back to 3-frame average',
  JSON.stringify(smoothValues3([0, 3, 0])) === JSON.stringify([1, 1, 1]));

// ---- height + report ----
{
  const frames = [];
  for (let i = 0; i < 24; i++) frames.push({ time: i / 24, world: tposeLandmarks() });
  const h = estimateHeightM(frames);
  // thigh .40 + shin .43 + spine .55 + neck .12 + .10 ≈ 1.60
  check('estimateHeightM: T-pose ~1.60 m', near(h, 1.60, 0.05), `got ${h}`);
  const rep = buildClipReport(frames, { fps: 24 });
  check('buildClipReport: fields match report.json shape',
    rep.frames_total === 24 && rep.frames_detected === 24 && rep.frames_missing === 0
    && near(rep.mean_presence, 1, 1e-9) && rep.audit_flag_count === 0
    && rep.angular_spike_count === 0 && typeof rep.estimated_height_m === 'number'
    && Array.isArray(rep.audit_flags) && Array.isArray(rep.angular_spike_flags),
    JSON.stringify({ total: rep.frames_total, h: rep.estimated_height_m }));
}
{
  // meanAbsAngularStep: a track stepping 2 deg/frame -> mean 2.
  const tracks = [{ bone: 'armL', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 2, 4] }];
  const m = meanAbsAngularStep(tracks);
  check('meanAbsAngularStep: 2 deg/frame measured', near(m.all, 2, 1e-9), `got ${m.all}`);
  check('meanAbsAngularStep: ignores m (root bob) tracks',
    meanAbsAngularStep([{ bone: 'hips', axis: 'y', unit: 'm', times: [0, 1], values: [0, 5] }]).all === 0);
}
// landmarksToClip still builds a 7-key clip from the same frames (import chain intact).
{
  const frames = [];
  for (let i = 0; i < 5; i++) frames.push({ time: i / 24, world: tposeLandmarks(), image: tposeLandmarks() });
  const clip = landmarksToClip(frames, { name: 'test-tpose', fps: 24, source: 'video', smooth: false });
  check('landmarksToClip: 7-key clip from T-pose frames (22 tracks)',
    clip.tracks.length === 22 && clip.frames === 5, `tracks=${clip.tracks.length}`);
}

// ---- CMU-31 BVH export (buildBVH + parseBVH round trip) ----
{
  const frames = [];
  for (let i = 0; i < 24; i++) frames.push({ time: i / 24, world: tposeLandmarks(), image: tposeLandmarks() });
  check('CMU31: 31 joints, Hips root, parents form one tree',
    CMU31_ORDER.length === 31 && CMU31_PARENT.Hips === null
    && CMU31_ORDER.filter((j) => CMU31_PARENT[j]).length === 30);
  const { joints, hipHeight } = buildCMU31Joints(frames);
  check('buildCMU31Joints: 31 joints, hipHeight ~0.91 m (thigh .40 + shin .43 + .08)',
    joints.length === 31 && near(hipHeight, 0.91, 0.02), `hipHeight=${hipHeight}`);
  check('buildCMU31Joints: LeftFoot below LeftLeg (shin points down)',
    joints.find((j) => j.name === 'LeftFoot').position[1]
    < joints.find((j) => j.name === 'LeftLeg').position[1]);
  const clip = landmarksToClip(frames, { name: 'tpose24', fps: 24, source: 'video', smooth: false });
  const bvhFrames = sevenKeyClipToBVHFrames(clip, hipHeight);
  check('sevenKeyClipToBVHFrames: 24 frames, dt = duration/24, root Hips',
    bvhFrames.frames.length === 24 && near(bvhFrames.dt, clip.duration / 24, 1e-9) && bvhFrames.rootJoint === 'Hips',
    `dt=${bvhFrames.dt}`);
  const bvh = buildBVH(joints, bvhFrames);
  check('buildBVH: 31 joints, 96 channels (6 + 30*3), 24 frames',
    bvh.joints === 31 && bvh.channels === 96 && bvh.frames === 24,
    `joints=${bvh.joints} channels=${bvh.channels}`);
  const { parsed } = parseBVH(bvh.text, 'tpose24.bvh');
  const anim = parsed.animations[0];
  check('parseBVH round trip: 31 source bones, 24 frames, Hips root',
    parsed.sourceBones.length === 31 && anim.tracks[0].times.length === 24
    && parsed.sourceBones[0] === 'Hips',
    `bones=${parsed.sourceBones.length} frames=${anim.tracks[0].times.length}`);
}

// ---- Studio transfer: Live Camera Mocap / Video to BVH -> Studio ----
// Contract: js/video-to-bvh-solve.js buildStudioTransfer writes
// { version:1, kind:'videomocap-clip', name, fps, frames:[{time,
// world:[[x,y,z,visibility] x33], image:[...]|null}], solved } into
// sessionStorage key 'videomocap.clip.v1'; the Studio reads it once on
// load. The page has no DOM here, so the test drives the same pure
// functions the page calls (parse/read) against a mock storage.
function mockStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    has: (k) => m.has(k),
  };
}
function sampleTransferPayload() {
  const toArr = (lm) => lm.map((p) => [p.x, p.y, p.z, p.visibility]);
  const frames = [];
  for (let i = 0; i < 5; i++) {
    frames.push({ time: i / 24, world: toArr(tposeLandmarks()), image: i === 2 ? null : toArr(tposeLandmarks()) });
  }
  return {
    version: 1, kind: 'videomocap-clip', name: 'walk-test', fps: 24,
    createdAt: '2026-11-30T15:00:00.000Z', frames,
    solved: { name: 'walk-test', fps: 24, duration: 0.167, stats: { frames: 5 } },
  };
}
check('transfer key matches the sender (video-to-bvh-solve.js:729)',
  VIDEOMOCAP_CLIP_KEY === 'videomocap.clip.v1');
check('readStudioTransfer: absent key -> null, no throw',
  readStudioTransfer(mockStorage()) === null);
{
  const payload = sampleTransferPayload();
  const parsed = parseStudioTransfer(payload);
  check('parseStudioTransfer: name + fps + frame count read right',
    parsed.name === 'walk-test' && parsed.fps === 24 && parsed.frames.length === 5,
    `got ${parsed.name}/${parsed.fps}/${parsed.frames.length}`);
  check('parseStudioTransfer: [x,y,z,v] arrays become {x,y,z,visibility} objects',
    parsed.frames[0].world[11].x === 0.20 && parsed.frames[0].world[11].visibility === 1
    && parsed.frames[0].world.length === 33);
  check('parseStudioTransfer: image null accepted, image arrays converted',
    parsed.frames[2].image === null && parsed.frames[0].image.length === 33);
  check('parseStudioTransfer: solved carried through (display only)',
    parsed.solved && parsed.solved.name === 'walk-test' && parsed.solved.fps === 24);
  check('parseStudioTransfer: JSON string form accepted too',
    parseStudioTransfer(JSON.stringify(payload)).frames.length === 5);
  // Transferred frames feed the normal pipeline unchanged.
  const clip = landmarksToClip(parsed.frames, { name: 'walk-test-mocap', fps: 24, source: 'video', smooth: false });
  const audit = auditFrames(parsed.frames);
  check('transferred frames build a clip + audit clean (T-pose, 5 frames, 0 flags)',
    clip.frames === 5 && audit.flagCount === 0, `clip=${clip.frames} flags=${audit.flagCount}`);
}
{
  const store = mockStorage();
  store.setItem(VIDEOMOCAP_CLIP_KEY, JSON.stringify(sampleTransferPayload()));
  const data = readStudioTransfer(store);
  check('readStudioTransfer: mock sessionStorage round trip (name + frames + fps)',
    data && data.name === 'walk-test' && data.frames.length === 5 && data.fps === 24);
  check('readStudioTransfer: key removed after accept (F5 does not re-import)',
    !store.has(VIDEOMOCAP_CLIP_KEY) && readStudioTransfer(store) === null);
}
check('readStudioTransfer: corrupt JSON throws, key removed, no crash', (() => {
  const store = mockStorage({ [VIDEOMOCAP_CLIP_KEY]: '{not json' });
  try { readStudioTransfer(store); return false; }
  catch (e) { return /JSON hỏng/.test(e.message) && !store.has(VIDEOMOCAP_CLIP_KEY); }
})());
check('parseStudioTransfer: wrong kind rejected', (() => {
  try { parseStudioTransfer({ ...sampleTransferPayload(), kind: 'other' }); return false; }
  catch (e) { return /kind/.test(e.message); }
})());
check('parseStudioTransfer: version 2 rejected', (() => {
  try { parseStudioTransfer({ ...sampleTransferPayload(), version: 2 }); return false; }
  catch (e) { return /version/.test(e.message); }
})());
check('parseStudioTransfer: <2 frames rejected', (() => {
  try { parseStudioTransfer({ ...sampleTransferPayload(), frames: [] }); return false; }
  catch (e) { return /2 frame/.test(e.message); }
})());
check('parseStudioTransfer: world with 32 points rejected', (() => {
  const p = sampleTransferPayload();
  p.frames[0].world = p.frames[0].world.slice(0, 32);
  try { parseStudioTransfer(p); return false; }
  catch (e) { return /33 điểm/.test(e.message); }
})());
check('parseStudioTransfer: fps 0 rejected', (() => {
  try { parseStudioTransfer({ ...sampleTransferPayload(), fps: 0 }); return false; }
  catch (e) { return /fps/.test(e.message); }
})());

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, total: pass + fail }, null, 2));
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
