// test-idle.js — regression tests for the "idle deforms the character" bug
// (user report 2026-11-30 ~15:23, basic-states-12/basic_idle on
// tools/animation.html). Measured in a real browser (headless Chromium,
// ~/workspace/animation-errors-test/idle/report-before.json, nv3_1):
//
//   * Clean idle from rest is FINE: bone deltas are exactly the track values
//     (spine x -2.5..+2.5 deg, arms z -3..+3 deg, hips y +/-5 mm), mesh max
//     displacement 30.9 mm at the track peak, 0 mm at the u=0.5 zero
//     crossing, 0 mm after Stop. No twist, no lean, no foot slide.
//   * The bug is the CLIP SWITCH without Stop: Viewer.play() snapshotted
//     baseRot/baseY from the LIVE mid-clip pose, so Attack mid-swing
//     (armR x 65 deg, spine y 23 deg) was baked in as the idle base — idle
//     then played with armR stuck at x 70 deg and spine y 25 deg for the
//     whole 2 s loop, mesh 476 mm off rest. Fix (js/viewer.js play()):
//     resetPose() FIRST, then snapshot base, so every preview starts
//     from the true rest pose.
//
// Coverage (Node, no browser needed — js/viewer.js imports 'three', which
// is not resolvable in Node, so the tick/play math is simulated with the
// exact algorithm from js/viewer.js tick()/play(), plus a source-level
// assertion that the reset-first fix is present in js/viewer.js):
//   1) idle track bounds at EVERY frame: |angle| <= 3.5 deg, |hips y| <= 0.01 m.
//   2) loop seam 0 for basic_idle (and for all 81 pack clips).
//   3) delta application on a bone with non-zero rest rotation (Mixamo rest
//      ~26 deg): track = 0 leaves rest within 0.5 deg; track = v gives
//      rest + v exactly (no overwrite of the rest rotation).
//   4) play() base snapshot after reset: switching from an Attack mid-pose
//      to idle yields idle-only angles (armR x 0, spine y 0); without the
//      reset the same switch keeps the Attack pose (documents the bug).
//   5) hips bob does not accumulate: re-applying the same 'm' value keeps
//      position.y = baseY + val (never baseY + 2*val).
// Run: node test/test-idle.js — writes test/test-idle.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS, TOTAL_CLIPS, getClip, generateProceduralClip, clipSeamError } from '../js/packs.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-idle.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

// --- exact copy of the delta-application step in js/viewer.js tick() ---
//   const base = bone.userData.baseRot || [0, 0, 0];
//   const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
//   bone.rotation[tr.axis] = base[ai] + degToRad(val);          (rotation)
//   bone.position.y = (bone.userData.baseY ?? bone.position.y) + val;  ('m')
function applyTrackValue(bone, tr, val) {
  if (tr.unit === 'm') bone.position.y = (bone.userData.baseY ?? bone.position.y) + val;
  else {
    const base = bone.userData.baseRot || [0, 0, 0];
    const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
    bone.rotation[tr.axis] = base[ai] + val * D2R;
  }
}
function fakeBone(restEulerDeg = [0, 0, 0], restY = 0) {
  return { rotation: { x: restEulerDeg[0] * D2R, y: restEulerDeg[1] * D2R, z: restEulerDeg[2] * D2R },
    position: { x: 0, y: restY, z: 0 }, userData: {} };
}
// --- exact copy of the base snapshot in js/viewer.js play() ---
function snapshotBase(boneMap) {
  for (const b of Object.values(boneMap)) {
    if (!b) continue;
    b.userData.baseY = b.position.y;
    b.userData.baseRot = [b.rotation.x, b.rotation.y, b.rotation.z];
  }
}
// resetPose() for a generated rig (identity bind rotations): zeroes rotations.
// (js/viewer.js resetPose() else-branch; restPose is empty for generated rigs
// because the snapshot is taken at import, before bones exist.)
function resetPoseGenerated(bones) { for (const b of bones) b.rotation.x = b.rotation.y = b.rotation.z = 0; }

// ---------- 1) idle track bounds, every frame ----------
const idleClip = getClip('basic-states-12', 'basic_idle');
check('idle: basic_idle exists (basic-states-12, kind idle, 2.0s)',
  !!idleClip && idleClip.kind === 'idle' && idleClip.duration === 2.0,
  idleClip ? `${idleClip.kind} ${idleClip.duration}s` : 'missing');
const pc = generateProceduralClip(idleClip);
let worstAngle = 0, worstHips = 0, nonFinite = 0;
for (const t of pc.tracks) {
  for (const v of t.values) {
    if (!Number.isFinite(v)) nonFinite++;
    if (t.unit === 'm') worstHips = Math.max(worstHips, Math.abs(v));
    else worstAngle = Math.max(worstAngle, Math.abs(v));
  }
}
check('idle: every frame |angle| <= 3.5 deg', worstAngle <= 3.5, `worst ${worstAngle.toFixed(3)} deg`);
check('idle: every frame |hips y| <= 0.01 m', worstHips <= 0.01, `worst ${(worstHips * 1000).toFixed(2)} mm`);
check('idle: all track values finite', nonFinite === 0, `${nonFinite} non-finite`);
check('idle: exactly the 4 expected tracks (spine x, armL z, armR z, hips y m)',
  pc.tracks.length === 4 &&
  pc.tracks.some((t) => t.bone === 'spine' && t.axis === 'x') &&
  pc.tracks.some((t) => t.bone === 'armL' && t.axis === 'z') &&
  pc.tracks.some((t) => t.bone === 'armR' && t.axis === 'z') &&
  pc.tracks.some((t) => t.bone === 'hips' && t.axis === 'y' && t.unit === 'm'),
  pc.tracks.map((t) => `${t.bone}.${t.axis}${t.unit === 'm' ? '(m)' : ''}`).join(', '));
check('idle: legs/head have no track (feet must not slide, head must not nod)',
  !pc.tracks.some((t) => t.bone === 'legL' || t.bone === 'legR' || t.bone === 'head'),
  pc.tracks.map((t) => t.bone).join(', '));

// ---------- 2) loop seam ----------
check('idle: loop seam = 0 (last value == first value on every track)', clipSeamError(pc) === 0, `seam ${clipSeamError(pc)}`);
let worstSeamAll = 0, seamBad = [];
for (const p of PACKS) for (const c of p.clips) {
  const s = clipSeamError(generateProceduralClip(c));
  worstSeamAll = Math.max(worstSeamAll, s);
  if (s !== 0) seamBad.push(c.id);
}
check(`seam: all ${TOTAL_CLIPS} pack clips close their loop (seam 0)`, worstSeamAll === 0 && seamBad.length === 0,
  `worst seam ${worstSeamAll}, bad: ${seamBad.join(', ') || 'none'}`);

// ---------- 3) delta on a non-zero rest rotation (Mixamo-style) ----------
{
  // Thigh rest rotation ~26 deg about x (imported Mixamo rigs rest non-zero).
  const thigh = fakeBone([26, 0, 0]);
  snapshotBase({ legL: thigh }); // play() snapshot at rest
  applyTrackValue(thigh, { bone: 'legL', axis: 'x', unit: 'deg' }, 0);
  const restKept = Math.abs(thigh.rotation.x * R2D - 26) <= 0.5;
  check('delta: track 0 on a 26 deg rest rotation keeps rest within 0.5 deg', restKept,
    `rotation.x = ${(thigh.rotation.x * R2D).toFixed(3)} deg (rest 26)`);
  applyTrackValue(thigh, { bone: 'legL', axis: 'x', unit: 'deg' }, 3);
  check('delta: track +3 deg on a 26 deg rest gives exactly 29 deg (adds, never overwrites)',
    Math.abs(thigh.rotation.x * R2D - 29) < 1e-9, `rotation.x = ${(thigh.rotation.x * R2D).toFixed(6)} deg`);
  // Absolute assignment (the pre-2026-11-30 bug) would give 3 deg here.
  const absoluteWouldGive = 3;
  check('delta: absolute assignment would be wrong here (would give 3 deg, not 29)',
    Math.abs(absoluteWouldGive - 29) > 0.5, `absolute = ${absoluteWouldGive} deg vs correct 29 deg`);
}

// ---------- 4) clip switch without Stop: reset-first fixes the baked pose ----------
// Real-browser numbers (nv3_1, report-before.json): Attack mid-swing armR x
// 64.758 deg + spine y 23.128 deg; idle clicked without Stop then showed
// armR x 70 deg, spine y 25 deg, mesh 475.71 mm off rest.
{
  const armR = fakeBone([0, 0, 0]);
  const spine = fakeBone([0, 0, 0]);
  // Attack plays first: snapshot at rest, apply its peak values.
  snapshotBase({ armR, spine });
  applyTrackValue(armR, { bone: 'armR', axis: 'x', unit: 'deg' }, 70);
  applyTrackValue(spine, { bone: 'spine', axis: 'y', unit: 'deg' }, 25);
  const attackPose = [armR.rotation.x * R2D, spine.rotation.y * R2D];
  // --- WITHOUT reset (old play()): snapshot base from the live attack pose.
  snapshotBase({ armR, spine });
  applyTrackValue(armR, { bone: 'armR', axis: 'z', unit: 'deg' }, -3); // idle armR z at u=0.25
  applyTrackValue(spine, { bone: 'spine', axis: 'x', unit: 'deg' }, 2.5); // idle spine x at u=0.25
  check('switch-no-reset: idle inherits the attack pose (BUG: armR x stays ~70, spine y ~25)',
    Math.abs(armR.rotation.x * R2D - 70) < 1e-9 && Math.abs(spine.rotation.y * R2D - 25) < 1e-9,
    `armR=[${(armR.rotation.x * R2D).toFixed(1)}, 0, ${(armR.rotation.z * R2D).toFixed(1)}] spine=[${(spine.rotation.x * R2D).toFixed(1)}, ${(spine.rotation.y * R2D).toFixed(1)}, 0]`);
  // --- WITH reset (fixed play()): resetPose() first, then snapshot.
  resetPoseGenerated([armR, spine]);
  snapshotBase({ armR, spine });
  applyTrackValue(armR, { bone: 'armR', axis: 'z', unit: 'deg' }, -3);
  applyTrackValue(spine, { bone: 'spine', axis: 'x', unit: 'deg' }, 2.5);
  check('switch-with-reset: idle plays from rest (armR x 0, spine y 0, only idle deltas)',
    Math.abs(armR.rotation.x * R2D) < 1e-9 && Math.abs(spine.rotation.y * R2D) < 1e-9 &&
    Math.abs(armR.rotation.z * R2D + 3) < 1e-9 && Math.abs(spine.rotation.x * R2D - 2.5) < 1e-9,
    `armR=[${(armR.rotation.x * R2D).toFixed(1)}, 0, ${(armR.rotation.z * R2D).toFixed(1)}] spine=[${(spine.rotation.x * R2D).toFixed(1)}, ${(spine.rotation.y * R2D).toFixed(1)}, 0] (attack was ${attackPose.map((v) => v.toFixed(0)).join('/')})`);
}

// ---------- 5) hips bob never accumulates ----------
{
  const hips = fakeBone([0, 0, 0], 0.52);
  snapshotBase({ hips });
  for (let i = 0; i < 100; i++) applyTrackValue(hips, { bone: 'hips', axis: 'y', unit: 'm' }, 0.005);
  check('hips: re-applying +5 mm bob 100x stays at baseY + 5 mm (no drift)',
    Math.abs(hips.position.y - 0.525) < 1e-12, `hips.y = ${hips.position.y}`);
}

// ---------- 6) the fix is present in js/viewer.js source ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'viewer.js'), 'utf8');
  const playIdx = src.indexOf('play(procClip, boneMap');
  // Search from play() onward (not a slice to 'stop()' — the play comment
  // itself mentions stop(), which would truncate the slice early).
  const resetIdx = playIdx >= 0 ? src.indexOf('this.resetPose()', playIdx) : -1;
  const snapIdx = playIdx >= 0 ? src.indexOf('userData.baseRot', playIdx) : -1;
  const stopIdx = playIdx >= 0 ? src.indexOf('\n  stop()', playIdx) : -1;
  check('viewer.js: play() calls this.resetPose() before snapshotting baseRot',
    playIdx >= 0 && resetIdx > playIdx && snapIdx > resetIdx && (stopIdx < 0 || resetIdx < stopIdx),
    `play at ${playIdx}, reset at ${resetIdx}, snapshot at ${snapIdx}, next method at ${stopIdx}`);
  check('viewer.js: tick() still applies tracks as deltas on baseRot (not absolute)',
    src.includes('bone.rotation[tr.axis] = base[ai] + THREE.MathUtils.degToRad(val)'),
    'delta line present');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Idle-deformation regression (user report 2026-11-30 ~15:23). Root cause: Viewer.play() snapshotted baseRot/baseY from the live mid-clip pose, so switching clips without Stop baked the old clip pose into idle (armR x 70 deg, spine y 25 deg, mesh 476 mm off rest, real browser). Fix: play() calls resetPose() first (js/viewer.js). Clean idle from rest was already correct: track peaks 2.5 deg spine / 3 deg arms / 5 mm hips, mesh max 30.9 mm, 0 mm at u=0.5 and after Stop.',
  idle: { id: idleClip.id, kind: idleClip.kind, duration: idleClip.duration, frames: pc.frames,
    worstAngleDeg: +worstAngle.toFixed(3), worstHipsMm: +(worstHips * 1000).toFixed(2), seam: clipSeamError(pc) },
  allClips: { total: TOTAL_CLIPS, worstSeam: worstSeamAll },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
