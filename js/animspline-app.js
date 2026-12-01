// animspline-app.js — Animation Spline page (browser app).
// Chain control poses into smooth motion with a Catmull-Rom pose curve
// (js/catmullrom.js — SQUAD rotation blending), bake the curve into a
// dense procClip (js/clip-bake.js), add spring secondary motion
// (js/secondary-motion.js), compare before/after, export GLB/BVH.
//
// Reuses (import only, never re-implemented):
//   - js/import.js loadCharacterFile — GLB/FBX import.
//   - js/viewer.js Viewer.play(procClip, boneMap) — track values are
//     DELTAS added to baseRot; track 'm' is a relative hips bob.
//   - js/packs.js PACKS / getClip / generateProceduralClip /
//     resolveClipBoneMap — clip sampling source + bone-key mapping.
//     Axis convention: rotation 'x' positive = backward, negative = forward.
//   - js/clip-tracks.js sampleTrackAt.
//   - js/export.js exportCharacterGLB / downloadBlob.
//   - js/bvh-export.js procClipToBVHFrames / buildBVH.
//   - js/autogen-progress.js wireAutoGenBar / runSteps — real % + cancel.
//   - js/i18n.js t() — every UI string goes through t(), spline* keys.
//
// Foot-plant lock, stated plainly (measured in js/secondary-motion.js):
// the lock uses height only — a foot is locked in the lowest 60% of its
// vertical range (ramping to 75%) — so foot secondary only acts while the
// foot is high (mid-swing). The UI says so; it never promises a planted
// foot stays fixed at all times.
import * as THREE from 'three';
import { Viewer } from './viewer.js';
import { loadCharacterFile } from './import.js';
import { PACKS, getClip, generateProceduralClip, resolveClipBoneMap } from './packs.js';
import { sampleTrackAt } from './clip-tracks.js';
import { buildPoseCurve, samplePoseCurve, poseCurveMaxDeviation } from './catmullrom.js';
import { bakePoseCurve, bakeDeviation } from './clip-bake.js';
import { applySecondaryMotion, DEFAULT_PART_PARAMS } from './secondary-motion.js';
import { exportCharacterGLB, downloadBlob } from './export.js';
import { procClipToBVHFrames, buildBVH } from './bvh-export.js';
import { wireAutoGenBar, runSteps } from './autogen-progress.js';
import { t, applyI18n, getLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const lang = () => getLang();
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const AXIS_IDX = { x: 0, y: 1, z: 2 };
const PARTS = ['head', 'handL', 'handR', 'footL', 'footR'];
const PART_KEY = { head: 'splinePartHead', handL: 'splinePartHandL', handR: 'splinePartHandR', footL: 'splinePartFootL', footR: 'splinePartFootR' };
const DEFAULT_PACK_ID = 'basic-states-12';

// Demo chain, loaded at page open so the page works the moment a
// character is imported: idle -> wave -> attack -> bow -> idle at
// 0 / 0.6 / 1.2 / 1.8 / 2.4 s. The `at` value is the sample time inside
// the source clip (near the motion peak); `time` is the chain time.
//
// REVERTED 2026-12-01 (after the SQUAD flip fix in js/catmullrom.js):
// wave is sampled at its full peak again (at=1.0, armR z=120 deg).
// The old workaround sampled wave mid-rise (at=0.5, armR z~60 deg) to
// dodge a ~179 deg jump in squadQuat mid-segment (wave -> attack),
// which made bakeDeviation read 136.01 deg. The real cause was a sign
// flip inside the FINAL slerp of SQUAD (not neighbour sign alignment),
// fixed by aligning endpoints before each internal slerp
// (_slerpQuatRaw). Measured after the fix, same chain at the peak:
// bakeDeviation 0.20 deg / 0.01 mm, max frame step 9.99 deg, curve
// through poses 1.42e-14 deg — so the mid-rise dodge is no longer
// needed and the demo shows the true peak again.
const DEMO = [
  { pack: DEFAULT_PACK_ID, clip: 'basic_idle', at: 0.5, time: 0 },
  { pack: DEFAULT_PACK_ID, clip: 'basic_wave', at: 1.0, time: 0.6 },
  { pack: DEFAULT_PACK_ID, clip: 'basic_attack', at: 0.7, time: 1.2 },
  { pack: DEFAULT_PACK_ID, clip: 'basic_bow', at: 1.25, time: 1.8 },
  { pack: DEFAULT_PACK_ID, clip: 'basic_idle', at: 1.5, time: 2.4 },
];

let viewer = null;
let charObj = null;
let boneNames = [];
let keyBone = {}; // bone KEY -> real bone name (or null)
let boneMap = {}; // bone KEY -> THREE.Object3D (or null)
let roleBoneMap = {}; // {hips, spine, upperArmL, upperArmR, thighL, thighR, head}
let poses = [];
let curve = null;
let curveDev = null;
let bakeDev = null;
let secondaryDev = null;
let bakedClip = null;
let secondaryClip = null;
let secondaryReport = null;
let playingKind = null; // 'curve' | 'baked' | 'secondary' | null
let toastTimer = null;

function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

// ---------- poses ----------

// Sample one procedural clip at time tClip into a pose object
// { name, time, joints: {key:[x,y,z] deg}, hips?: [x,y,z] m }.
export function poseFromClip(clip, tClip, time) {
  const proc = generateProceduralClip(clip);
  const joints = {};
  const hips = [0, 0, 0];
  let hasHips = false;
  for (const tr of proc.tracks) {
    const v = sampleTrackAt(tr, tClip);
    if (tr.unit === 'm') { hips[AXIS_IDX[tr.axis]] = v; hasHips = true; }
    else {
      if (!joints[tr.bone]) joints[tr.bone] = [0, 0, 0];
      joints[tr.bone][AXIS_IDX[tr.axis]] = v;
    }
  }
  const pose = { name: clip.name, time, joints };
  if (hasHips) pose.hips = hips;
  return pose;
}

function loadDemoPoses() {
  poses = [];
  for (const d of DEMO) {
    const clip = getClip(d.pack, d.clip);
    if (!clip) continue;
    poses.push(poseFromClip(clip, d.at, d.time));
  }
  poses.sort((a, b) => a.time - b.time);
  bakedClip = null;
  secondaryClip = null;
  secondaryReport = null;
  bakeDev = null;
  secondaryDev = null;
  curveDev = null;
  rebuildCurve();
  renderPoses();
  renderMeasures();
  renderCompare();
}

function sortPoses() {
  poses.sort((a, b) => a.time - b.time);
}

function rebuildCurve() {
  sortPoses();
  if (!poses.length) { curve = null; curveDev = null; updateScrub(); return; }
  try {
    curve = buildPoseCurve(poses);
    curveDev = poseCurveMaxDeviation(curve);
  } catch (e) {
    curve = null;
    curveDev = null;
    toast(t(lang(), 'genericError', { error: e && e.message ? e.message : e }));
  }
  updateScrub();
}

function maxPoseTime() {
  return poses.length ? Math.max(...poses.map((p) => p.time)) : 0;
}

function nextPoseTime() {
  return poses.length ? maxPoseTime() + 0.6 : 0;
}

// Nudge a chain time until it collides with no existing pose time
// (buildPoseCurve throws on duplicate times).
function uniquePoseTime(time) {
  let timeValue = Math.max(0, time);
  while (poses.some((p) => Math.abs(p.time - timeValue) < 1e-9)) timeValue += 0.01;
  return Math.round(timeValue * 100) / 100;
}

function renderPoses() {
  const list = $('pose-list');
  list.innerHTML = '';
  if (!poses.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.style.fontSize = '13px';
    p.textContent = t(lang(), 'splineNoPoses');
    list.appendChild(p);
    return;
  }
  poses.forEach((pose, i) => {
    const row = document.createElement('div');
    row.className = 'pose-row';
    const name = document.createElement('span');
    name.className = 'pose-name';
    name.textContent = t(lang(), 'splinePoseAt', { n: i + 1, t: pose.time.toFixed(2) }) + ' — ' + pose.name;
    row.appendChild(name);
    const timeLabel = document.createElement('span');
    timeLabel.textContent = t(lang(), 'splineTime');
    row.appendChild(timeLabel);
    const timeInput = document.createElement('input');
    timeInput.type = 'number';
    timeInput.step = '0.1';
    timeInput.min = '0';
    timeInput.value = String(pose.time);
    timeInput.setAttribute('aria-label', t(lang(), 'splineTime'));
    timeInput.addEventListener('change', () => {
      const v = parseFloat(timeInput.value);
      if (!Number.isFinite(v) || v < 0) { timeInput.value = String(pose.time); return; }
      pose.time = uniquePoseTime(v);
      rebuildCurve();
      renderPoses();
      renderMeasures();
      renderCompare();
    });
    row.appendChild(timeInput);
    const up = document.createElement('button');
    up.textContent = '↑ ' + t(lang(), 'splineMoveUp');
    up.disabled = i === 0;
    up.addEventListener('click', () => {
      // Move earlier in time: swap chain times with the previous pose.
      const prev = poses[i - 1];
      const tmpTime = pose.time;
      pose.time = prev.time;
      prev.time = tmpTime;
      rebuildCurve();
      renderPoses();
    });
    row.appendChild(up);
    const down = document.createElement('button');
    down.textContent = '↓ ' + t(lang(), 'splineMoveDown');
    down.disabled = i === poses.length - 1;
    down.addEventListener('click', () => {
      const next = poses[i + 1];
      const tmpTime = pose.time;
      pose.time = next.time;
      next.time = tmpTime;
      rebuildCurve();
      renderPoses();
    });
    row.appendChild(down);
    const del = document.createElement('button');
    del.textContent = t(lang(), 'splineDelete');
    del.addEventListener('click', () => {
      poses.splice(i, 1);
      bakedClip = null;
      secondaryClip = null;
      secondaryReport = null;
      bakeDev = null;
      secondaryDev = null;
      rebuildCurve();
      renderPoses();
      renderMeasures();
      renderCompare();
      toast(t(lang(), 'splinePoseDeleted'));
    });
    row.appendChild(del);
    list.appendChild(row);
  });
}

// ---------- clip / pack selects ----------

function currentClipSelection() {
  const pack = PACKS.find((p) => p.id === $('pose-pack').value) || PACKS[0];
  const clip = (pack ? pack.clips : []).find((c) => c.id === $('pose-clip').value)
    || (pack ? pack.clips[0] : null);
  return { pack, clip };
}

function populatePacks() {
  const packSel = $('pose-pack');
  packSel.innerHTML = '';
  for (const p of PACKS) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name;
    packSel.appendChild(o);
  }
  packSel.value = DEFAULT_PACK_ID;
  populateClips();
}

function populateClips() {
  const { pack } = currentClipSelection();
  const clipSel = $('pose-clip');
  clipSel.innerHTML = '';
  for (const c of pack ? pack.clips : []) {
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = c.name;
    clipSel.appendChild(o);
  }
  updateClipTimeSlider();
}

function updateClipTimeSlider() {
  const { clip } = currentClipSelection();
  const slider = $('pose-clip-time');
  if (!clip) { slider.max = '2'; slider.value = '1'; $('pose-clip-time-label').textContent = '1.00s'; return; }
  slider.max = String(clip.duration);
  const v = Math.min(parseFloat(slider.value) || 0, clip.duration);
  slider.value = String(Math.max(0, v));
  $('pose-clip-time-label').textContent = `${(parseFloat(slider.value) || 0).toFixed(2)}s`;
}

// ---------- viewer: apply a sampled pose directly ----------

function eulerOfBone(bone) {
  const rest = viewer.restPose.get(bone);
  const q = rest ? rest.quaternion : bone.quaternion;
  return new THREE.Euler().setFromQuaternion(q, 'XYZ');
}

// Apply a sampled curve pose straight onto the bones (after resetPose,
// so the deltas sit on the true rest pose — same delta rule as
// Viewer.play: track values are deltas, not absolute rotations).
function applySample(sample) {
  if (!viewer || !charObj) return;
  viewer.resetPose();
  for (const [key, euler] of Object.entries(sample.joints || {})) {
    const bone = boneMap[key];
    if (!bone) continue;
    const rest = eulerOfBone(bone);
    bone.rotation.set(
      rest.x + euler[0] * DEG2RAD,
      rest.y + euler[1] * DEG2RAD,
      rest.z + euler[2] * DEG2RAD,
    );
  }
  const hipsBone = boneMap.hips;
  if (hipsBone && sample.hips) {
    const rest = viewer.restPose.get(hipsBone);
    const base = rest ? rest.position : hipsBone.position;
    hipsBone.position.set(
      base.x + (sample.hips[0] || 0),
      base.y + (sample.hips[1] || 0),
      base.z + (sample.hips[2] || 0),
    );
  }
}

function updateScrub() {
  const scrub = $('scrub');
  const dur = curve ? curve.duration : 0;
  scrub.max = String(dur);
  if (parseFloat(scrub.value) > dur) scrub.value = String(dur);
  $('scrub-label').textContent = `${(parseFloat(scrub.value) || 0).toFixed(2)}s / ${dur.toFixed(2)}s`;
}

// ---------- capture current pose ----------

function captureCurrentPose() {
  if (!charObj) { toast(t(lang(), 'splineNeedCharForCapture')); return; }
  if (!Object.values(boneMap).some(Boolean)) { toast(t(lang(), 'splineNeedRig')); return; }
  viewer.stop();
  playingKind = null;
  const joints = {};
  for (const [key, bone] of Object.entries(boneMap)) {
    if (!bone || key === 'hips') continue;
    const cur = new THREE.Euler().setFromQuaternion(bone.quaternion, 'XYZ');
    const rest = eulerOfBone(bone);
    joints[key] = [
      (cur.x - rest.x) * RAD2DEG,
      (cur.y - rest.y) * RAD2DEG,
      (cur.z - rest.z) * RAD2DEG,
    ];
  }
  const pose = { name: `capture-${poses.length + 1}`, time: nextPoseTime(), joints };
  const hipsBone = boneMap.hips;
  if (hipsBone) {
    const rest = viewer.restPose.get(hipsBone);
    const base = rest ? rest.position : hipsBone.position;
    pose.hips = [
      hipsBone.position.x - base.x,
      hipsBone.position.y - base.y,
      hipsBone.position.z - base.z,
    ];
  }
  poses.push(pose);
  rebuildCurve();
  renderPoses();
  renderMeasures();
  renderCompare();
  toast(t(lang(), 'splinePoseCaptured', { t: pose.time.toFixed(2) }));
}

// ---------- playback ----------

function needCharForPlay() {
  if (!charObj) { toast(t(lang(), 'splineNeedChar')); return false; }
  if (!Object.values(boneMap).some(Boolean)) { toast(t(lang(), 'splineNeedRig')); return false; }
  return true;
}

function playCurve() {
  if (!poses.length) { toast(t(lang(), 'splineNeedPoses')); return; }
  if (!needCharForPlay()) return;
  if (!curve) rebuildCurve();
  if (!curve) { toast(t(lang(), 'splineNoCurve')); return; }
  // Temporary 30 fps bake of the curve, played through the normal path.
  const tmp = bakePoseCurve(curve, { fps: 30, name: 'spline_curve_preview', id: 'spline_curve_preview' });
  viewer.play(tmp, boneMap);
  playingKind = 'curve';
  toast(t(lang(), 'splinePlaying', { name: tmp.name }));
}

function playClip(kind) {
  const clip = kind === 'baked' ? bakedClip : secondaryClip;
  if (!clip) { toast(t(lang(), kind === 'secondary' ? 'splineSecondaryNeedBake' : 'splineNeedBake')); return; }
  if (!needCharForPlay()) return;
  viewer.play(clip, boneMap);
  playingKind = kind;
  toast(t(lang(), 'splinePlaying', { name: clip.name }));
}

function stopPlayback() {
  if (!viewer) return;
  viewer.stop();
  playingKind = null;
  toast(t(lang(), 'splineStopped'));
}

// ---------- secondary-motion params ----------

function renderSecParts() {
  const host = $('sec-parts');
  host.innerHTML = '';
  for (const part of PARTS) {
    const def = DEFAULT_PART_PARAMS[part];
    const box = document.createElement('div');
    box.className = 'sec-part';
    box.dataset.part = part;
    const head = document.createElement('label');
    head.className = 'row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'sec-enabled';
    cb.checked = true;
    head.appendChild(cb);
    const title = document.createElement('b');
    title.textContent = t(lang(), PART_KEY[part]);
    head.appendChild(title);
    box.appendChild(head);
    const rows = [
      { key: 'stiffness', label: t(lang(), 'splineStiffness'), min: 10, max: 400, step: 5, value: def.stiffness, cls: 'sec-stiff' },
      { key: 'damping', label: t(lang(), 'splineDamping'), min: 1, max: 40, step: 1, value: def.damping, cls: 'sec-damp' },
      { key: 'lagSec', label: t(lang(), 'splineLag'), min: 0, max: 0.2, step: 0.01, value: def.lagSec, cls: 'sec-lag' },
    ];
    for (const r of rows) {
      const row = document.createElement('label');
      row.className = 'row';
      const span = document.createElement('span');
      span.textContent = r.label;
      row.appendChild(span);
      const input = document.createElement('input');
      input.type = 'range';
      input.className = r.cls;
      input.min = String(r.min);
      input.max = String(r.max);
      input.step = String(r.step);
      input.value = String(r.value);
      row.appendChild(input);
      const out = document.createElement('output');
      out.textContent = String(r.value);
      input.addEventListener('input', () => { out.textContent = input.value; });
      row.appendChild(out);
      box.appendChild(row);
    }
    host.appendChild(box);
  }
}

function readPartParams() {
  const parts = {};
  for (const part of PARTS) {
    const box = document.querySelector(`.sec-part[data-part="${part}"]`);
    if (!box) { parts[part] = { ...DEFAULT_PART_PARAMS[part], enabled: true }; continue; }
    parts[part] = {
      enabled: box.querySelector('.sec-enabled').checked,
      stiffness: parseFloat(box.querySelector('.sec-stiff').value),
      damping: parseFloat(box.querySelector('.sec-damp').value),
      lagSec: parseFloat(box.querySelector('.sec-lag').value),
    };
  }
  return parts;
}

function anySecondaryEnabled(parts) {
  return Object.values(parts || {}).some((p) => p.enabled !== false);
}

// ---------- progress bar ----------

function freshBar() {
  const slot = $('spline-bar-slot');
  slot.innerHTML = '';
  return wireAutoGenBar(slot, {});
}

// ---------- bake ----------

async function onBake() {
  if (!poses.length) { toast(t(lang(), 'splineNeedPoses')); return; }
  const fps = parseInt($('bake-fps').value, 10) || 30;
  const parts = readPartParams();
  const { bar, signal } = freshBar();
  const res = await runSteps([
    { label: t(lang(), 'splineStepsBuild'), run: async () => { rebuildCurve(); if (!curve) throw new Error(t(lang(), 'splineNoCurve')); } },
    { label: t(lang(), 'splineStepsBake'), run: async () => {
      bakedClip = bakePoseCurve(curve, { fps, name: 'spline_baked', id: 'spline_baked' });
      secondaryClip = null;
      secondaryReport = null;
      secondaryDev = null;
    } },
    { label: t(lang(), 'splineStepsSecondary'), run: async () => {
      if (anySecondaryEnabled(parts)) {
        const r = applySecondaryMotion(bakedClip, { parts });
        secondaryClip = r.clip;
        secondaryReport = r.report;
      }
    } },
    { label: t(lang(), 'splineStepsMeasure'), run: async () => {
      bakeDev = bakeDeviation(bakedClip, curve);
      if (secondaryClip) secondaryDev = bakeDeviation(secondaryClip, curve);
    } },
  ], { bar, signal });
  if (res.cancelled) {
    toast(t(lang(), 'splineBakeCancelled'));
    renderMeasures();
    renderCompare();
    return;
  }
  if (res.error) {
    toast(t(lang(), 'genericError', { error: res.error && res.error.message ? res.error.message : res.error }));
    return;
  }
  bar.complete(t(lang(), 'splineBakeDone', { frames: bakedClip.frames, fps, duration: bakedClip.duration.toFixed(2) }));
  $('bake-result').textContent = t(lang(), 'splineBakeDone', { frames: bakedClip.frames, fps, duration: bakedClip.duration.toFixed(2) })
    + '\n' + t(lang(), 'splineBakeDeviation', { rot: bakeDev.maxRotDeg.toFixed(3), pos: bakeDev.maxPosMm.toFixed(2) })
    + '\n' + t(lang(), 'splineCurveDeviation', { rot: curveDev.maxRotDeg.toFixed(3), pos: curveDev.maxPosMm.toFixed(2) });
  toast(t(lang(), 'splineBakeDone', { frames: bakedClip.frames, fps, duration: bakedClip.duration.toFixed(2) }));
  renderMeasures();
  renderCompare();
}

// ---------- apply secondary on demand ----------

async function onApplySecondary() {
  if (!bakedClip) { toast(t(lang(), 'splineSecondaryNeedBake')); return; }
  const parts = readPartParams();
  if (!anySecondaryEnabled(parts)) {
    secondaryClip = null;
    secondaryReport = null;
    secondaryDev = null;
    toast(t(lang(), 'splineNoSecondary'));
    renderMeasures();
    renderCompare();
    return;
  }
  const { bar, signal } = freshBar();
  const res = await runSteps([
    { label: t(lang(), 'splineStepsSecondary'), run: async () => {
      const r = applySecondaryMotion(bakedClip, { parts });
      secondaryClip = r.clip;
      secondaryReport = r.report;
    } },
    { label: t(lang(), 'splineStepsMeasure'), run: async () => {
      secondaryDev = bakeDeviation(secondaryClip, curve);
    } },
  ], { bar, signal });
  if (res.cancelled) {
    toast(t(lang(), 'splineBakeCancelled'));
    renderMeasures();
    renderCompare();
    return;
  }
  if (res.error) {
    toast(t(lang(), 'genericError', { error: res.error && res.error.message ? res.error.message : res.error }));
    return;
  }
  bar.complete(t(lang(), 'splineSecondaryDone'));
  toast(t(lang(), 'splineSecondaryDone'));
  renderMeasures();
  renderCompare();
}

// ---------- measurements + comparison ----------

function fmtDev(d) {
  if (!d) return '—';
  return `${d.maxRotDeg.toFixed(2)}° / ${d.maxPosMm.toFixed(1)} mm`;
}

function fmtSlide(s) {
  if (!s) return '—';
  return `L ${s.leftMm.toFixed(1)} / R ${s.rightMm.toFixed(1)}`;
}

function maxPartValue(report, field) {
  if (!report || !report[field]) return null;
  const vals = Object.values(report[field]).filter((v) => Number.isFinite(v));
  return vals.length ? Math.max(...vals) : null;
}

function renderMeasures() {
  const box = $('measure-box');
  const lines = [];
  if (curveDev) lines.push(t(lang(), 'splineCurveDeviation', { rot: curveDev.maxRotDeg.toFixed(3), pos: curveDev.maxPosMm.toFixed(2) }));
  if (bakeDev) lines.push(t(lang(), 'splineBakeDeviation', { rot: bakeDev.maxRotDeg.toFixed(3), pos: bakeDev.maxPosMm.toFixed(2) }));
  if (secondaryReport) {
    lines.push(`${t(lang(), 'splineFootSlideBefore')}: ${fmtSlide(secondaryReport.footSlideBeforeMm)}`);
    lines.push(`${t(lang(), 'splineFootSlideAfter')}: ${fmtSlide(secondaryReport.footSlideAfterMm)}`);
    const lag = maxPartValue(secondaryReport, 'lagMs');
    const over = maxPartValue(secondaryReport, 'overshootPct');
    const maxSec = maxPartValue(secondaryReport, 'maxSecondaryDeg');
    if (lag !== null) lines.push(`${t(lang(), 'splineLagMs')}: ${lag.toFixed(0)}`);
    if (over !== null) lines.push(`${t(lang(), 'splineOvershoot')}: ${over.toFixed(1)}%`);
    lines.push(`${t(lang(), 'splineSettle')}: ${secondaryReport.settleTimeS === null ? '—' : secondaryReport.settleTimeS.toFixed(2)}`);
    if (maxSec !== null) lines.push(`${t(lang(), 'splineMaxSecondary')}: ${maxSec.toFixed(2)}°`);
    for (const part of PARTS) {
      const l = secondaryReport.lagMs ? secondaryReport.lagMs[part] : null;
      const o = secondaryReport.overshootPct ? secondaryReport.overshootPct[part] : null;
      const m = secondaryReport.maxSecondaryDeg ? secondaryReport.maxSecondaryDeg[part] : null;
      if (l === undefined && o === undefined && m === undefined) continue;
      lines.push(`${t(lang(), PART_KEY[part])}: ${t(lang(), 'splineLagMs')} ${(l ?? 0).toFixed(0)} · ${t(lang(), 'splineOvershoot')} ${(o ?? 0).toFixed(1)}% · ${t(lang(), 'splineMaxSecondary')} ${(m ?? 0).toFixed(2)}°`);
    }
  }
  if (!lines.length) {
    box.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = t(lang(), 'splineMeasureEmpty');
    box.appendChild(p);
    return;
  }
  box.textContent = lines.join('\n');
  if (secondaryReport) {
    $('secondary-result').textContent = lines.slice(2).join('\n') || t(lang(), 'splineSecondaryDone');
  }
}

function renderCompare() {
  const tbody = document.querySelector('#compare-table tbody');
  tbody.innerHTML = '';
  const rows = [];
  rows.push([t(lang(), 'splineDeviationVsCurve'), fmtDev(curveDev), fmtDev(bakeDev), fmtDev(secondaryDev)]);
  const lag = secondaryReport ? maxPartValue(secondaryReport, 'lagMs') : null;
  const over = secondaryReport ? maxPartValue(secondaryReport, 'overshootPct') : null;
  const maxSec = secondaryReport ? maxPartValue(secondaryReport, 'maxSecondaryDeg') : null;
  rows.push([t(lang(), 'splineLagMs'), '—', '—', lag === null ? '—' : `${lag.toFixed(0)} ms`]);
  rows.push([t(lang(), 'splineOvershoot'), '—', '—', over === null ? '—' : `${over.toFixed(1)}%`]);
  rows.push([t(lang(), 'splineFootSlideBefore'), '—', secondaryReport ? fmtSlide(secondaryReport.footSlideBeforeMm) : '—', secondaryReport ? fmtSlide(secondaryReport.footSlideBeforeMm) : '—']);
  rows.push([t(lang(), 'splineFootSlideAfter'), '—', '—', secondaryReport ? fmtSlide(secondaryReport.footSlideAfterMm) : '—']);
  rows.push([t(lang(), 'splineSettle'), '—', '—', !secondaryReport ? '—' : (secondaryReport.settleTimeS === null ? '—' : `${secondaryReport.settleTimeS.toFixed(2)}s`)]);
  rows.push([t(lang(), 'splineMaxSecondary'), '—', '—', maxSec === null ? '—' : `${maxSec.toFixed(2)}°`]);
  for (const cells of rows) {
    const tr = document.createElement('tr');
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = c;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

// ---------- export ----------

function finalClip() {
  return secondaryClip || bakedClip;
}

function buildBvhJoints() {
  if (!charObj) return [];
  charObj.updateMatrixWorld(true);
  let skel = null;
  charObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) skel = o.skeleton; });
  const bones = [];
  if (skel) bones.push(...skel.bones);
  else charObj.traverse((o) => { if (o.isBone) bones.push(o); });
  return bones.map((b) => {
    const e = b.matrixWorld.elements;
    return {
      name: b.name,
      parent: (b.parent && b.parent.isBone) ? b.parent.name : null,
      position: [e[12], e[13], e[14]],
    };
  });
}

async function onExportGlb() {
  const clip = finalClip();
  if (!charObj) { $('export-result').textContent = t(lang(), 'splineNeedChar'); toast(t(lang(), 'splineNeedChar')); return; }
  if (!clip) { $('export-result').textContent = t(lang(), 'splineNeedBake'); toast(t(lang(), 'splineNeedBake')); return; }
  if (!Object.values(roleBoneMap).some(Boolean)) { $('export-result').textContent = t(lang(), 'splineNeedRig'); toast(t(lang(), 'splineNeedRig')); return; }
  stopPlayback();
  const { bar, signal } = freshBar();
  let blob = null;
  const res = await runSteps([
    { label: t(lang(), 'splineStepsExport'), run: async () => {
      blob = await exportCharacterGLB(viewer.scene, [clip], roleBoneMap);
    } },
    { label: t(lang(), 'splineStepsDone'), run: async () => {
      downloadBlob(blob, `animation-spline-${clip.id || 'clip'}.glb`);
    } },
  ], { bar, signal });
  if (res.cancelled) { toast(t(lang(), 'splineExportCancelled')); return; }
  if (res.error) {
    $('export-result').textContent = t(lang(), 'genericError', { error: res.error && res.error.message ? res.error.message : res.error });
    toast(t(lang(), 'genericError', { error: res.error && res.error.message ? res.error.message : res.error }));
    return;
  }
  bar.complete(t(lang(), 'splineExportedGlb', { name: clip.name, frames: clip.frames }));
  $('export-result').textContent = t(lang(), 'splineExportedGlb', { name: clip.name, frames: clip.frames });
  toast(t(lang(), 'splineExportedGlb', { name: clip.name, frames: clip.frames }));
}

async function onExportBvh() {
  const clip = finalClip();
  if (!charObj) { $('export-result').textContent = t(lang(), 'splineNeedChar'); toast(t(lang(), 'splineNeedChar')); return; }
  if (!clip) { $('export-result').textContent = t(lang(), 'splineNeedBake'); toast(t(lang(), 'splineNeedBake')); return; }
  const joints = buildBvhJoints();
  if (!joints.length) { $('export-result').textContent = t(lang(), 'splineNeedRig'); toast(t(lang(), 'splineNeedRig')); return; }
  stopPlayback();
  const { bar, signal } = freshBar();
  let bvhText = '';
  let bvhMeta = null;
  const res = await runSteps([
    { label: t(lang(), 'splineStepsExport'), run: async () => {
      const sampled = procClipToBVHFrames(clip, roleBoneMap, joints);
      const bvh = buildBVH(joints, sampled.frames, { dt: sampled.dt });
      bvhText = bvh.text;
      bvhMeta = bvh;
    } },
    { label: t(lang(), 'splineStepsDone'), run: async () => {
      downloadBlob(new Blob([bvhText], { type: 'text/plain' }), `animation-spline-${clip.id || 'clip'}.bvh`);
    } },
  ], { bar, signal });
  if (res.cancelled) { toast(t(lang(), 'splineExportCancelled')); return; }
  if (res.error) {
    $('export-result').textContent = t(lang(), 'genericError', { error: res.error && res.error.message ? res.error.message : res.error });
    toast(t(lang(), 'genericError', { error: res.error && res.error.message ? res.error.message : res.error }));
    return;
  }
  bar.complete(t(lang(), 'splineExportedBvh', { frames: bvhMeta.frames, joints: bvhMeta.joints }));
  $('export-result').textContent = t(lang(), 'splineExportedBvh', { frames: bvhMeta.frames, joints: bvhMeta.joints });
  toast(t(lang(), 'splineExportedBvh', { frames: bvhMeta.frames, joints: bvhMeta.joints }));
}

// ---------- import ----------

function setCharStatus(ok, text) {
  const el = $('char-status');
  el.textContent = text;
  el.className = 'status ' + (ok ? 'ok' : 'bad');
}

async function onFile(file) {
  if (!file) return;
  if (!/(\.glb|\.gltf|\.fbx)$/i.test(file.name)) {
    toast(t(lang(), 'vxOnlyFiles'));
    return;
  }
  try {
    const { object, stats } = await loadCharacterFile(file);
    charObj = object;
    viewer.setObject(object);
    $('empty-state').style.display = 'none';
    boneNames = [];
    object.traverse((o) => { if (o.isBone) boneNames.push(o.name); });
    keyBone = resolveClipBoneMap(boneNames);
    boneMap = {};
    for (const [key, name] of Object.entries(keyBone)) {
      boneMap[key] = name ? viewer.scene.getObjectByName(name) : null;
    }
    roleBoneMap = {
      hips: keyBone.hips || null,
      spine: keyBone.spine || null,
      upperArmL: keyBone.armL || null,
      upperArmR: keyBone.armR || null,
      thighL: keyBone.legL || null,
      thighR: keyBone.legR || null,
      head: keyBone.head || null,
    };
    const mapped = Object.values(boneMap).filter(Boolean).length;
    setCharStatus(true, t(lang(), 'splineCharLoaded', { name: stats.name, joints: stats.jointCount, mapped }));
    toast(t(lang(), 'splineCharLoaded', { name: stats.name, joints: stats.jointCount, mapped }));
  } catch (e) {
    setCharStatus(false, t(lang(), 'notLoaded'));
    toast(t(lang(), 'openFailed', { msg: e && e.message ? e.message : e }));
  }
}

// ---------- init ----------

function init() {
  applyI18n(lang());
  document.documentElement.lang = lang();
  viewer = new Viewer($('viewport'));
  populatePacks();
  renderSecParts();
  loadDemoPoses();
  toast(t(lang(), 'splineDemoLoaded'));

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  $('file-input').addEventListener('change', (e) => { onFile(e.target.files[0]); e.target.value = ''; });

  const dz = $('dropzone');
  const vp = $('viewport');
  for (const el of [dz, vp]) {
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
    el.addEventListener('dragleave', () => el.classList.remove('drag'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) onFile(f);
    });
  }

  $('pose-pack').addEventListener('change', populateClips);
  $('pose-clip').addEventListener('change', updateClipTimeSlider);
  $('pose-clip-time').addEventListener('input', updateClipTimeSlider);
  $('btn-add-pose-clip').addEventListener('click', () => {
    const { clip } = currentClipSelection();
    if (!clip) { toast(t(lang(), 'splineClipNotFound')); return; }
    const at = parseFloat($('pose-clip-time').value) || 0;
    const pose = poseFromClip(clip, at, uniquePoseTime(at));
    poses.push(pose);
    bakedClip = null;
    secondaryClip = null;
    secondaryReport = null;
    bakeDev = null;
    secondaryDev = null;
    rebuildCurve();
    renderPoses();
    renderMeasures();
    renderCompare();
    toast(t(lang(), 'splinePoseAdded', { name: pose.name, t: pose.time.toFixed(2) }));
  });
  $('btn-capture-pose').addEventListener('click', captureCurrentPose);
  $('btn-demo-poses').addEventListener('click', () => { loadDemoPoses(); toast(t(lang(), 'splineDemoLoaded')); });

  $('btn-play-curve').addEventListener('click', playCurve);
  $('btn-play-original').addEventListener('click', playCurve);
  $('btn-play-baked').addEventListener('click', () => playClip('baked'));
  $('btn-play-secondary').addEventListener('click', () => playClip('secondary'));
  $('btn-stop').addEventListener('click', stopPlayback);
  $('scrub').addEventListener('input', () => {
    if (!curve || !charObj) { updateScrub(); return; }
    viewer.stop();
    playingKind = null;
    const time = parseFloat($('scrub').value) || 0;
    applySample(samplePoseCurve(curve, time));
    updateScrub();
  });

  $('btn-bake').addEventListener('click', onBake);
  $('btn-apply-secondary').addEventListener('click', onApplySecondary);
  $('btn-export-glb').addEventListener('click', onExportGlb);
  $('btn-export-bvh').addEventListener('click', onExportBvh);

  // File có thể đã được chọn trước khi module này nạp xong (listener chưa
  // gắn thì sự kiện change mất) — nhưng input vẫn giữ file đó: xử lý
  // ngay thay vì im lặng. (FULLSITE-RETEST: đợt quét báo mesh-only/FBX
  // "im lặng" — tái hiện bằng harness đầy đủ cho thấy loadCharacterFile
  // đọc tốt cả 2 file; lỗi thật là cửa sổ đua module-load này + harness
  // quét thiếu three.module.js. Drain này đóng cửa sổ đua đó.)
  const pendingInput = $('file-input');
  if (pendingInput && pendingInput.files && pendingInput.files.length) {
    const f = pendingInput.files[0];
    pendingInput.value = '';
    onFile(f);
  }
}

init();
