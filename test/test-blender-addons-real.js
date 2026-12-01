// test-blender-addons-real.js — Node tests for js/ba-real.js (the rewrite's
// real-measurement engine) + the H=1.8 neck-autofix regression.
// Run: node test/test-blender-addons-real.js
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  sampleTrackValue, poseAtTime, eulerDegToQuat, quatMultiply,
  proceduralToAnimationData, solveTwoBoneIK2D, fkTwoBone2D, solveTwoBoneIK3D,
  detectStance, measureFootSlide, buildFootLockCorrection, remapClipKeys,
} from '../js/ba-real.js';
import { checkNeckHeadGeometry } from '../js/rig.js';
import { PROFILES } from '../js/rig.js';
import { computeNeckAutofix, MIN_VERTS_PER_POINT } from '../js/neck-autofix.js';
import { generateProceduralClip } from '../js/packs.js';
import { autoMap } from '../js/mapping.js';
import { buildPuppetRig } from '../js/puppet-studio.js';
import { buildArpRig } from '../js/arp-smart.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- 1. track sampling ----------
const tr = { times: [0, 1, 2], values: [0, 10, 0] };
check('sample: mid interpolates', approx(sampleTrackValue(tr, 0.5), 5));
check('sample: clamps before', sampleTrackValue(tr, -1) === 0);
check('sample: clamps after', sampleTrackValue(tr, 5) === 0);
check('sample: exact key', sampleTrackValue(tr, 1) === 10);

// ---------- 2. pose at time (real walk clip) ----------
const walk = generateProceduralClip({ id: 'basic_walk', name: 'Walk', duration: 2, kind: 'walk' });
check('pose: walk has leg tracks', walk.tracks.some((t) => t.bone === 'legL' && t.axis === 'x'));
const p0 = poseAtTime(walk, 0);
check('pose: t=0 legL ~0', Math.abs(p0.rot.legL.x) < 1e-9, `legL=${p0.rot.legL.x}`);
const pQ = poseAtTime(walk, 0.5); // u=0.25: sin(2π·0.25)=1 -> +28
check('pose: quarter legL ~+28', Math.abs(pQ.rot.legL.x - 28) < 0.01, `legL=${pQ.rot.legL.x}`);
check('pose: quarter legR ~-28 (opposite phase)', Math.abs(pQ.rot.legR.x + 28) < 0.01, `legR=${pQ.rot.legR.x}`);
check('pose: hips bob present', typeof pQ.hipsY === 'number');

// ---------- 3. quaternion helpers ----------
const q0 = eulerDegToQuat(0, 0, 0);
check('quat: identity', approx(q0[3], 1) && q0.slice(0, 3).every((v) => approx(v, 0)));
const qx90 = eulerDegToQuat(90, 0, 0);
check('quat: 90° X', approx(qx90[0], Math.SQRT1_2) && approx(qx90[3], Math.SQRT1_2), JSON.stringify(qx90));
const qi = quatMultiply(qx90, [0, 0, 0, 1]);
check('quat: multiply by identity', qi.every((v, i) => approx(v, qx90[i])));
const qLen = Math.hypot(...eulerDegToQuat(30, 40, 50));
check('quat: unit length', approx(qLen, 1, 1e-9), `len=${qLen}`);

// ---------- 4. procedural -> AnimationClip data ----------
const baseByKey = {
  hips: { eulerDeg: [0, 0, 0], pos: [0, 0.94, 0] },
  legL: { eulerDeg: [0, 0, 0], pos: [0.07, 0.5, 0] },
  legR: { eulerDeg: [0, 0, 0], pos: [-0.07, 0.5, 0] },
  armL: { eulerDeg: [0, 0, -8], pos: [0.2, 0.76, 0] },
  armR: { eulerDeg: [0, 0, 8], pos: [-0.2, 0.76, 0] },
};
const nameByKey = { hips: 'mixamorigHips', legL: 'mixamorigLeftUpLeg', legR: 'mixamorigRightUpLeg', armL: 'mixamorigLeftArm', armR: 'mixamorigRightArm' };
const anim = proceduralToAnimationData(walk, baseByKey, nameByKey, 'walk');
check('anim: quaternion tracks for legs+arms', anim.tracks.filter((t) => t.type === 'quaternion').length === 4, `${anim.tracks.length} tracks`);
check('anim: hips position track', anim.tracks.some((t) => t.type === 'position' && t.node === 'mixamorigHips'));
const hipPos = anim.tracks.find((t) => t.type === 'position');
check('anim: hips pos uses rest X/Z', hipPos.values[0] === 0 && hipPos.values[2] === 0 && Math.abs(hipPos.values[1] - 0.94) < 0.031, `first=${hipPos.values.slice(0, 3)}`);
check('anim: quaternion values are unit', anim.tracks.filter((t) => t.type === 'quaternion').every((t) => {
  for (let i = 0; i < t.values.length; i += 4) if (Math.abs(Math.hypot(t.values[i], t.values[i + 1], t.values[i + 2], t.values[i + 3]) - 1) > 1e-6) return false;
  return true;
}));
const legTrack = anim.tracks.find((t) => t.node === 'mixamorigLeftUpLeg');
check('anim: loop seam (first quat == last quat)', legTrack.values.slice(0, 4).every((v, i) => approx(v, legTrack.values[legTrack.values.length - 4 + i], 1e-9)));
const animDrop = proceduralToAnimationData(walk, baseByKey, { hips: 'mixamorigHips' }, 'walk');
check('anim: unmapped keys dropped + reported', animDrop.dropped.includes('legL') && animDrop.tracks.length === 1, `dropped=${animDrop.dropped}`);

// ---------- 5. two-bone IK + FK round-trip ----------
const L1 = 0.45, L2 = 0.45;
const sExt = solveTwoBoneIK2D(L1, L2, 0, -(L1 + L2));
// (clamp epsilon 1e-6 m leaves a sub-degree residual angle — not an error)
check('ik: full extension -> ~0,0', Math.abs(sExt.thighDeg) < 1 && Math.abs(sExt.calfDeg) < 1 && sExt.reachable,
  `thigh=${sExt.thighDeg.toFixed(2)}° calf=${sExt.calfDeg.toFixed(2)}°`);
const targets = [[0.1, -0.85], [0.2, -0.8], [-0.15, -0.82], [0.05, -0.88], [0.3, -0.7], [0, -0.6]];
let ikOk = true, ikWorst = 0;
for (const [f, u] of targets) {
  const s = solveTwoBoneIK2D(L1, L2, f, u);
  const fk = fkTwoBone2D(L1, L2, s.thighDeg, s.calfDeg);
  const err = Math.hypot(fk.fwd - f, fk.up - u);
  ikWorst = Math.max(ikWorst, err);
  if (!s.reachable || err > 0.001) ikOk = false;
}
check('ik: FK(IK(target)) reaches target <1mm on 6 targets', ikOk, `worst err=${(ikWorst * 1000).toFixed(3)} mm`);
const sUn = solveTwoBoneIK2D(L1, L2, 0, -1.5);
check('ik: unreachable target flagged + clamped', !sUn.reachable && sUn.targetDist <= L1 + L2, `d=${sUn.targetDist}`);
const sFwd = solveTwoBoneIK2D(L1, L2, 0.2, -0.85);
check('ik: forward target -> thigh swings forward (negative rot.x)', sFwd.thighDeg < 0, `thigh=${sFwd.thighDeg.toFixed(1)}°`);
check('ik: forward target -> knee flexes (calf != 0)', Math.abs(sFwd.calfDeg) > 1, `calf=${sFwd.calfDeg.toFixed(1)}°`);

// ---------- 6. stance + slide on a synthetic trajectory ----------
// Foot plants at z=0.10, slides forward 30 mm during stance, then lifts.
const traj = [];
for (let i = 0; i < 48; i++) {
  const u = i / 47;
  const stance = u < 0.6;
  traj.push({ t: u * 2, x: 0.07, y: stance ? 0.005 : 0.005 + (u - 0.6) * 0.5, z: stance ? 0.10 + u * 0.05 : 0.13 });
}
const slide = measureFootSlide(traj);
check('slide: stance detected', slide.ok && slide.lockedFrames > 10, `locked=${slide.lockedFrames}`);
check('slide: measures 30 mm drift', slide.slideMm >= 28 && slide.slideMm <= 32, `slide=${slide.slideMm} mm`);
const st = detectStance([{ t: 0, x: 0, y: 0, z: 0 }]);
check('stance: too short -> no frames', st.frames.length === 0);

// ---------- 7. foot-lock correction on a synthetic walk ----------
// Build hip/foot trajectories from the 2D FK model (thigh swings ±28°).
const N = 49, DUR = 2, HIP_Y = 0.9, HIP_Z = 0;
const hipTraj = [], footTraj = [];
for (let i = 0; i < N; i++) {
  const t = (i / (N - 1)) * DUR;
  const thigh = 28 * Math.sin((2 * Math.PI * t) / DUR);
  const bob = 0.03 * Math.sin((4 * Math.PI * t) / DUR);
  const hip = { t, x: 0, y: HIP_Y + bob, z: HIP_Z };
  const fk = fkTwoBone2D(L1, L2, thigh, 0);
  hipTraj.push(hip);
  footTraj.push({ t, x: 0.07, y: hip.y + fk.up, z: hip.z + fk.fwd });
}
const slideBefore = measureFootSlide(footTraj);
check('footlock: synthetic walk slides before lock', slideBefore.ok && slideBefore.slideMm > 10, `before=${slideBefore.slideMm} mm`);
const walkClip = generateProceduralClip({ id: 'basic_walk', name: 'Walk', duration: DUR, kind: 'walk' });
const lock = buildFootLockCorrection(walkClip, 'legL', 'calfL', hipTraj, footTraj, L1, L2);
check('footlock: correction ok', lock.ok, lock.reason || '');
if (lock.ok) {
  check('footlock: adds a calf track', lock.clip.tracks.some((t) => t.bone === 'calfL'));
  check('footlock: thigh track replaced (not duplicated)', lock.clip.tracks.filter((t) => t.bone === 'legL' && t.unit !== 'm').length === 1);
  check('footlock: predicted slide after ~0 (full correction in stance)', lock.slideAfterPredictedMm <= 2 && lock.slideAfterPredictedMm < lock.slideBeforeMm * 0.05,
    `after=${lock.slideAfterPredictedMm} mm vs before=${lock.slideBeforeMm} mm`);
  check('footlock: locked frames > 0', lock.lockedFrames > 0, `locked=${lock.lockedFrames}`);
  check('footlock: clip id marked', lock.clip.id.endsWith('_footlock'));
}

// ---------- 8. clip key remap ----------
const rem = remapClipKeys(walk, { legL: 'thigh_l', legR: 'thigh_r', hips: 'pelvis' });
check('remap: keys renamed', rem.tracks.every((t) => ['thigh_l', 'thigh_r', 'pelvis'].includes(t.bone)) && rem.tracks.length === 3);
check('remap: unmapped arm keys dropped + reported', rem.dropped.includes('armL') && rem.dropped.includes('armR'));

// ---------- 9. REGRESSION: neck autofix at H=1.8 (user's FBX) ----------
// Hollow biped shell at H=1.8: cylinder radius 0.15 (no verts near the
// axis) + head sphere shell radius 0.15. Before the radius fix the autofix
// refused (minCount 38 < 50) because the fix geometry (0.045H/0.035H radii)
// sat outside the fixed 0.05 m check radius.
function hollowShell(height, shellR = 0.15, headR = 0.15, headCenterFrac = 0.9) {
  const pts = [];
  const R = shellR;
  for (let y = 0; y <= height; y += 0.05) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      pts.push([R * Math.cos(a), y, R * Math.sin(a)]);
    }
  }
  const hc = headCenterFrac * height;
  for (let i = 0; i < 12; i++) {
    for (let k = 0; k < 16; k++) {
      const phi = (i / 12) * Math.PI, th = (k / 16) * Math.PI * 2;
      pts.push([headR * Math.sin(phi) * Math.cos(th), hc + headR * Math.cos(phi), headR * Math.sin(phi) * Math.sin(th)]);
    }
  }
  return pts;
}
// H=1.8 needs a wider shell + a higher, smaller head sphere: with the
// height-scaled check radius (0.09 m) the old 0.15 m head sphere dipped into
// the neck check zone (32 verts near the 0.82H point).
const pos18 = hollowShell(1.8, 0.2, 0.1, 0.93);
const chk18 = checkNeckHeadGeometry(pos18, 1.8);
check('neck H=1.8: hollow shell fails the check (0 near axis)', !chk18.usable && chk18.neck.max === 0, `neck max=${chk18.neck.max}`);
const fix18 = computeNeckAutofix(pos18, 1.8);
check('neck H=1.8: autofix now succeeds', fix18.ok, fix18.reason || '');
if (fix18.ok) {
  check('neck H=1.8: every check point >= 50 after fix', fix18.minCount >= MIN_VERTS_PER_POINT, `min=${fix18.minCount}`);
  check('neck H=1.8: fix is hidden inside the shell', fix18.hidden === true);
  check('neck H=1.8: re-check on merged mesh usable', checkNeckHeadGeometry(pos18.concat(fix18.vertices), 1.8).usable);
}
const pos10 = hollowShell(1.0);
const fix10 = computeNeckAutofix(pos10, 1.0);
check('neck H=1.0: autofix still succeeds (no behaviour change)', fix10.ok, fix10.reason || '');

// ---------- 10. REGRESSION: foot-lock with mismatched sample/track counts ----------
// Browser case (user FBX, basic_walk 1.2 s): trajectories sampled at 48
// points, the clip's thigh track has 29 keys (24 fps). The old code indexed
// hipTraj by TRACK index — the hip came from the wrong time — so the
// corrected clip measured WORSE on the rig (236 -> 276 mm) while its own
// (misaligned) prediction claimed ~0 mm.
const DUR2 = 1.2, NS = 48;
const hipTraj2 = [], footTraj2 = [];
for (let i = 0; i < NS; i++) {
  const t = (i / (NS - 1)) * DUR2;
  const thigh = 28 * Math.sin((2 * Math.PI * t) / DUR2);
  const bob = 0.03 * Math.sin((4 * Math.PI * t) / DUR2);
  const hip = { t, x: 0, y: HIP_Y + bob, z: 0 };
  const fk = fkTwoBone2D(L1, L2, thigh, 0);
  hipTraj2.push(hip);
  footTraj2.push({ t, x: 0.07, y: hip.y + fk.up, z: hip.z + fk.fwd });
}
const walkClip2 = generateProceduralClip({ id: 'basic_walk', name: 'Walk', duration: DUR2, kind: 'walk' });
const lock2 = buildFootLockCorrection(walkClip2, 'legL', 'calfL', hipTraj2, footTraj2, L1, L2);
check('footlock-mismatch: correction ok', lock2.ok, lock2.reason || '');
if (lock2.ok) {
  // Re-measure the CORRECTED clip the way the page does: poseAtTime at each
  // stance time, FK the corrected angles with the hip at that time.
  const m2 = measureFootSlide(footTraj2);
  const plant = footTraj2[m2.heelStrike];
  let worst = 0;
  for (const f of m2.stance.frames) {
    const ft = footTraj2[f];
    const pose = poseAtTime(lock2.clip, ft.t);
    const th = pose.rot.legL ? pose.rot.legL.x : 0;
    const ca = pose.rot.calfL ? pose.rot.calfL.x : 0;
    const fk = fkTwoBone2D(L1, L2, th, ca);
    const ax = hipTraj2[f].x + 0.07, az = hipTraj2[f].z + fk.fwd;
    worst = Math.max(worst, Math.hypot(ax - plant.x, az - plant.z));
  }
  check('footlock-mismatch: re-measured slide after lock <= 5 mm', worst <= 0.005, `worst=${(worst * 1000).toFixed(1)} mm`);
  check('footlock-mismatch: predicted slide after ~0', lock2.slideAfterPredictedMm <= 2, `after=${lock2.slideAfterPredictedMm} mm`);
  // Hồi quy: đo lại clip đã khóa phải dùng stance của quỹ đạo GỐC.
  // Detector chiều cao chạy trên quỹ đạo đã sửa nhặt thêm frame swing
  // (18, 42) thành stance và đo "trượt" ở frame chân đang bay.
  const corrTraj = [];
  for (let i = 0; i < NS; i++) {
    const pose = poseAtTime(lock2.clip, footTraj2[i].t);
    const th = pose.rot.legL ? pose.rot.legL.x : 0;
    const ca = pose.rot.calfL ? pose.rot.calfL.x : 0;
    const fk = fkTwoBone2D(L1, L2, th, ca);
    corrTraj.push({ t: footTraj2[i].t, x: 0.07, y: hipTraj2[i].y + fk.up, z: hipTraj2[i].z + fk.fwd });
  }
  const freshAfter = measureFootSlide(corrTraj);
  const sameStanceAfter = measureFootSlide(corrTraj, m2.stance.frames);
  check('footlock-mismatch: fresh detection on locked clip inflates slide (trap)', freshAfter.ok && freshAfter.slideMm > 50, `fresh=${freshAfter.slideMm} mm`);
  check('footlock-mismatch: same-stance re-measure <= 5 mm', sameStanceAfter.ok && sameStanceAfter.slideMm <= 5, `same-stance=${sameStanceAfter.slideMm} mm`);
}

// ---------- 11. 3D two-bone IK (splayed arm) ----------
// The 2D sagittal solver is exact only for a chain hanging straight down.
// The ARP arm is splayed outward, so the 2D angles leave ~100 mm real
// error on the rig. The 3D solver rotates in the bending plane (S, E, T).
function fk3D(S, E, H, shoulderDeg, elbowDeg, axis, elbowAxis) {
  // Rotate (E-S) by shoulderDeg about axis, then (H-E) by shoulderDeg about
  // axis AND by elbowDeg about elbowAxis (the elbow's own axis).
  const rot = (v, ax, deg) => {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const [x, y, z] = ax;
    const d = x * v[0] + y * v[1] + z * v[2];
    return [v[0] * c + (y * v[2] - z * v[1]) * s + x * d * (1 - c),
      v[1] * c + (z * v[0] - x * v[2]) * s + y * d * (1 - c),
      v[2] * c + (x * v[1] - y * v[0]) * s + z * d * (1 - c)];
  };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const E2 = add(S, rot(sub(E, S), axis, shoulderDeg));
  const H2 = add(E2, rot(rot(sub(H, E), axis, shoulderDeg), elbowAxis, elbowDeg));
  return { E2, H2 };
}
{
  const S = [0, 0.95, 0], E = [-0.14, 0.55, 0], H = [-0.22, 0.18, 0]; // splayed arm
  const T = [0, 0.75, 0.1]; // sagittal target (shoulder X, 0.2 below, 0.1 fwd)
  const sol = solveTwoBoneIK3D(S, E, H, T);
  check('ik3d: reachable target', sol.reachable, `dist=${sol.targetDist.toFixed(3)}`);
  const { H2 } = fk3D(S, E, H, sol.shoulderDeg, sol.elbowDeg, sol.axis, sol.elbowAxis);
  const err = Math.hypot(H2[0] - T[0], H2[1] - T[1], H2[2] - T[2]);
  check('ik3d: end effector reaches target < 1 mm', err < 0.001, `err=${(err * 1000).toFixed(2)} mm`);
  check('ik3d: axis is unit', Math.abs(Math.hypot(...sol.axis) - 1) < 1e-9);
  const Tfar = [0, 0.95, 1.5]; // unreachable
  const solFar = solveTwoBoneIK3D(S, E, H, Tfar);
  check('ik3d: unreachable flagged + clamped', !solFar.reachable && solFar.clampedDist < solFar.targetDist);
  const { H2: Hfar } = fk3D(S, E, H, solFar.shoulderDeg, solFar.elbowDeg, solFar.axis, solFar.elbowAxis);
  const errFar = Math.hypot(Hfar[0] - solFar.clampedTarget[0], Hfar[1] - solFar.clampedTarget[1], Hfar[2] - solFar.clampedTarget[2]);
  check('ik3d: unreachable reaches clamped target < 1 mm', errFar < 0.001, `err=${(errFar * 1000).toFixed(2)} mm`);
}

// ---------- 12. REGRESSION: autoMap on Puppet + ARP rigs ----------
// probe3 (30-11): Puppet rig mapped only 2/23 — autoMap did not know the
// Puppet names (lowercase 'spine1'/'neck'/'hand_L', 'shoulder_L' as the
// upper arm, 'hip_L'/'knee_L' as thigh/calf). ARP mapped 21/23 — its
// forearm bone is 'forearm_l', not in the aliases. Both must now pass the
// 80% gate; Mixamo 21 (19/23, Spine ambiguous + Chest missing) and
// standard64 (23/23) must NOT change.
// CẬP NHẬT 2026-12-01 (builder 3 — KHÔNG phải code nhóm FBX): chuẩn hóa
// tên 2 tầng trong js/mapping.js (nhóm khác làm song song) giờ map được
// cả shoulder_L/shoulder_R -> shoulderL/shoulderR, nên Puppet lên 22/23
// (96%), chỉ còn thiếu upperChest (rig Puppet thật sự không có xương này).
// Đo lại bằng node: mapped 22, ready true, missing duy nhất upperChest.
const pupMap = autoMap(buildPuppetRig(1.8).joints.map((j) => j.name));
check('map: Puppet rig 22/23, ready', pupMap.mapped === 22 && pupMap.ready, pupMap.summary);
check('map: Puppet missing only upperChest (no such bone)', ['upperChest'].every((r) => !pupMap.map[r]) && Object.values(pupMap.map).filter(Boolean).length === 22);
const arpMap = autoMap(buildArpRig([{ x: 0, y: 0.55, z: 0 }], 1.8).joints.map((j) => j.name));
check('map: ARP rig 23/23 (real site: Standard 64 PASS 23/23)', arpMap.mapped === 23, arpMap.summary);
const m64p = autoMap(PROFILES.standard64.bones);
check('map: standard64 profile still 23/23, no High', m64p.mapped === 23 && m64p.warnings.filter((w) => w.level === 'High').length === 0, m64p.summary);
const MIXAMO21 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
const m21 = autoMap(MIXAMO21);
check('map: Mixamo21 still 19/23, 2 High (Spine ambiguous + Chest)', m21.mapped === 19 && m21.warnings.filter((w) => w.level === 'High').length === 2, m21.summary);

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (failed.length) console.log('FAILED:', failed.join(', '));
writeFileSync(join(__dirname, 'test-blender-addons-real.json'),
  JSON.stringify({ pass, fail, failed, at: new Date().toISOString() }, null, 2));
process.exit(fail ? 1 : 0);
