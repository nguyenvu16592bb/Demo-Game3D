// test-blender-addons-arms.js — Node tests for the stiff-arms fix
// (js/ba-real.js: quatMultiply typo fix, detectArmAxes, adaptClipToRig).
// Fixtures are REAL values measured on the user's FBX
// (nhanvat2_1_mixamo_202228-28230600.fbx) with three's FBXLoader in Node,
// cross-checked against live three.js bone rotations (all 12 axis probes
// match to 0.001 m). Run: node test/test-blender-addons-arms.js
import {
  eulerDegToQuat, quatMultiply, quatApply, detectArmAxes, adaptClipToRig,
  poseAtTime,
} from '../js/ba-real.js';
import { generateProceduralClip } from '../js/packs.js';

let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const approxArr = (a, b, eps = 1e-3) => a.length === b.length && a.every((v, i) => approx(v, b[i], eps));

// ---------- 1. quatMultiply regression (typo az*bz -> az*bw) ----------
// Parent world quat * local quat of the Mixamo left arm (three.js gives
// [0.7113, 0.0843, -0.6939, 0.0738] for the bone world quat; the product
// must equal its negation). The buggy version returned z = 0.0424.
const P = [-0.6651, -0.237, 0.6669, -0.2382];
const L = [0.2286, 0.0154, -0.0036, 0.9734];
const PL = quatMultiply(P, L);
check('quat: Mixamo parent*local matches three.js', approxArr(PL, [-0.7113, -0.0843, 0.694, -0.0738], 0.001), JSON.stringify(PL.map((v) => +v.toFixed(4))));
const qx90 = eulerDegToQuat(90, 0, 0);
const qz90 = eulerDegToQuat(0, 0, 90);
check('quat: qx90 x qz90', approxArr(quatMultiply(qx90, qz90), [0.5, -0.5, 0.5, 0.5], 1e-6), JSON.stringify(quatMultiply(qx90, qz90)));
check('quat: apply qx90 to +Y gives +Z', approxArr(quatApply(qx90, [0, 1, 0]), [0, 0, 1], 1e-6));
check('quat: apply identity keeps vector', approxArr(quatApply([0, 0, 0, 1], [0.3, -0.5, 0.07]), [0.3, -0.5, 0.07], 1e-9));

// ---------- 2. detectArmAxes on the real Mixamo rest pose ----------
const MIXAMO = {
  armL: { restEuler: [26.4468, 1.622, -0.8067], worldQuat: [0.7113, 0.0843, -0.6939, 0.0738], wristOff: [0.2534, -0.5103, 0.0714], side: 1 },
  armR: { restEuler: [26.4799, -2.6326, 1.3107], worldQuat: [0.7161, -0.0881, 0.6889, 0.0698], wristOff: [-0.2534, -0.5103, 0.0532], side: -1 },
  foreArmL: { restEuler: [0, -61.1972, 35.2929], worldQuat: [-0.2575, 0.0452, 0.882, -0.3922], wristOff: [0.1791, -0.1843, 0.0754], side: 1 },
  foreArmR: { restEuler: [0, 66.382, -34.2607], worldQuat: [0.2227, 0.0315, 0.8942, 0.3871], wristOff: [-0.1791, -0.1843, 0.0604], side: -1 },
};
const detL = detectArmAxes(MIXAMO.armL.restEuler, MIXAMO.armL.worldQuat, MIXAMO.armL.wristOff, 1, 'swing');
const detR = detectArmAxes(MIXAMO.armR.restEuler, MIXAMO.armR.worldQuat, MIXAMO.armR.wristOff, -1, 'swing');
const detFL = detectArmAxes(MIXAMO.foreArmL.restEuler, MIXAMO.foreArmL.worldQuat, MIXAMO.foreArmL.wristOff, 1, 'bend');
const detFR = detectArmAxes(MIXAMO.foreArmR.restEuler, MIXAMO.foreArmR.worldQuat, MIXAMO.foreArmR.wristOff, -1, 'bend');
check('detect: Mixamo left arm fwd = z +1 (rot.z+ moves wrist forward)', detL.fwd.axis === 'z' && detL.fwd.sign === 1, JSON.stringify(detL));
check('detect: Mixamo right arm fwd = z -1 (rot.z+ moves wrist BACKWARD)', detR.fwd.axis === 'z' && detR.fwd.sign === -1, JSON.stringify(detR));
check('detect: Mixamo left arm out = x -1 (rot.x- moves wrist outward)', detL.out.axis === 'x' && detL.out.sign === -1, JSON.stringify(detL));
check('detect: Mixamo right arm out = x -1', detR.out.axis === 'x' && detR.out.sign === -1, JSON.stringify(detR));
check('detect: Mixamo left forearm bend = z +1', detFL.fwd.axis === 'z' && detFL.fwd.sign === 1, JSON.stringify(detFL));
check('detect: Mixamo right forearm bend = z -1', detFR.fwd.axis === 'z' && detFR.fwd.sign === -1, JSON.stringify(detFR));
// Identity-rest rig (generated ARP/Puppet): sagittal axis stays 'x'.
const detIdL = detectArmAxes([0, 0, 0], [0, 0, 0, 1], [0.25, -0.5, 0.07], 1, 'swing');
const detIdR = detectArmAxes([0, 0, 0], [0, 0, 0, 1], [-0.25, -0.5, 0.07], -1, 'swing');
check('detect: identity left fwd = x -1 (rot.x+ swings backward)', detIdL.fwd.axis === 'x' && detIdL.fwd.sign === -1, JSON.stringify(detIdL));
check('detect: identity right fwd = x -1', detIdR.fwd.axis === 'x' && detIdR.fwd.sign === -1, JSON.stringify(detIdR));
check('detect: identity left out = z +1', detIdL.out.axis === 'z' && detIdL.out.sign === 1, JSON.stringify(detIdL));
check('detect: identity right out = z -1 (fixes wave adduction)', detIdR.out.axis === 'z' && detIdR.out.sign === -1, JSON.stringify(detIdR));

const MIX_AXES = { armL: detL, armR: detR, foreArmL: detFL, foreArmR: detFR };
const ID_AXES = { armL: detIdL, armR: detIdR, foreArmL: { fwd: { axis: 'x', sign: -1 }, out: { axis: 'z', sign: 1 } }, foreArmR: { fwd: { axis: 'x', sign: -1 }, out: { axis: 'z', sign: -1 } } };

// ---------- 3. adaptClipToRig: walk on the Mixamo rig ----------
const walk = generateProceduralClip({ id: 'basic_walk', name: 'Walk', duration: 1.2, kind: 'walk' });
const walkArmLBefore = walk.tracks.find((t) => t.bone === 'armL').values.slice();
const walkMix = adaptClipToRig(walk, MIX_AXES);
check('adapt: input clip not mutated', walk.tracks.find((t) => t.bone === 'armL').axis === 'x' && walk.tracks.find((t) => t.bone === 'armL').values.every((v, i) => v === walkArmLBefore[i]));
const wArmL = walkMix.tracks.find((t) => t.bone === 'armL');
const wArmR = walkMix.tracks.find((t) => t.bone === 'armR');
check('adapt: Mixamo walk armL x -> z', wArmL.axis === 'z', `axis=${wArmL.axis}`);
check('adapt: Mixamo walk armR x -> z', wArmR.axis === 'z', `axis=${wArmR.axis}`);
check('adapt: leg tracks untouched (x, same values)', walkMix.tracks.find((t) => t.bone === 'legL').axis === 'x' && walkMix.tracks.find((t) => t.bone === 'legL').values.every((v, i) => approx(v, walk.tracks.find((t) => t.bone === 'legL').values[i])));
check('adapt: hips bob untouched', walkMix.tracks.find((t) => t.bone === 'hips').unit === 'm');
// At u=0.25 (t=0.3 of 1.2 s): left leg back (+28), left arm must be FORWARD
// (adapted armL z = +22), right arm BACKWARD (adapted armR z = +22).
const pW = poseAtTime(walkMix, 0.3);
check('adapt: walk u=0.25 armL forward (+22 on z)', Math.abs(pW.rot.armL.z - 22) < 0.2, `armL.z=${pW.rot.armL.z}`);
check('adapt: walk u=0.25 armR backward (+22 on z)', Math.abs(pW.rot.armR.z - 22) < 0.2, `armR.z=${pW.rot.armR.z}`);
check('adapt: walk u=0.25 legL backward (+28 on x) — counter-phase to armL', Math.abs(pW.rot.legL.x - 28) < 0.2, `legL.x=${pW.rot.legL.x}`);
// Elbow injection: bend peaks when the arm is most forward.
const eFL = walkMix.tracks.find((t) => t.bone === 'foreArmL');
const eFR = walkMix.tracks.find((t) => t.bone === 'foreArmR');
check('adapt: elbow track injected for both forearms', !!eFL && !!eFR, `foreArmL=${!!eFL} foreArmR=${!!eFR}`);
check('adapt: elbow L bends at u=0.25 (arm forward)', eFL && Math.abs(poseAtTime(walkMix, 0.3).rot.foreArmL.z - 15.4) < 0.3, `foreArmL.z=${poseAtTime(walkMix, 0.3).rot.foreArmL?.z}`);
check('adapt: elbow R straight at u=0.25 (arm back)', eFR && Math.abs(poseAtTime(walkMix, 0.3).rot.foreArmR.z) < 0.01, `foreArmR.z=${poseAtTime(walkMix, 0.3).rot.foreArmR?.z}`);
check('adapt: elbow R bends at u=0.75 (arm forward)', eFR && Math.abs(poseAtTime(walkMix, 0.9).rot.foreArmR.z + 15.4) < 0.3, `foreArmR.z=${poseAtTime(walkMix, 0.9).rot.foreArmR?.z}`);

// ---------- 4. adaptClipToRig: wave / jump / identity rig ----------
const wave = generateProceduralClip({ id: 'basic_wave', name: 'Wave', duration: 2, kind: 'wave' });
const waveMix = adaptClipToRig(wave, MIX_AXES);
const wvR = waveMix.tracks.find((t) => t.bone === 'armR' && t.values.some((v) => Math.abs(v) > 100));
check('adapt: Mixamo wave armR z 120 -> x -120 (abduct, not adduct)', wvR && wvR.axis === 'x' && Math.abs(Math.min(...wvR.values) + 120) < 0.01, wvR ? `axis=${wvR.axis} min=${Math.min(...wvR.values).toFixed(1)}` : 'no track');
const jump = generateProceduralClip({ id: 'basic_jump', name: 'Jump', duration: 1.2, kind: 'jump' });
check('adapt: jump has NO arm tracks before', !jump.tracks.some((t) => t.bone === 'armL' || t.bone === 'armR'));
const jumpMix = adaptClipToRig(jump, MIX_AXES);
const jL = jumpMix.tracks.find((t) => t.bone === 'armL');
const jR = jumpMix.tracks.find((t) => t.bone === 'armR');
check('adapt: jump gets arm-raise tracks', !!jL && !!jR, `armL=${!!jL} armR=${!!jR}`);
check('adapt: jump arm raise peaks ~55 at apex (u=0.5)', jL && Math.abs(Math.max(...jL.values) - 55) < 0.5 && Math.abs(Math.min(...jR.values) + 55) < 0.5, jL ? `maxL=${Math.max(...jL.values).toFixed(1)} minR=${Math.min(...jR.values).toFixed(1)} (right arm forward = negative z)` : '');
const walkId = adaptClipToRig(walk, ID_AXES);
const wiL = walkId.tracks.find((t) => t.bone === 'armL');
check('adapt: identity rig walk arm stays x with same values', wiL.axis === 'x' && wiL.values.every((v, i) => approx(v, walk.tracks.find((t) => t.bone === 'armL').values[i])));
const waveId = adaptClipToRig(wave, ID_AXES);
const wviR = waveId.tracks.find((t) => t.bone === 'armR' && t.values.some((v) => Math.abs(v) > 100));
check('adapt: identity rig wave armR z flips sign (abduct fix)', wviR && wviR.axis === 'z' && Math.abs(Math.min(...wviR.values) + 120) < 0.01, wviR ? `axis=${wviR.axis} min=${Math.min(...wviR.values).toFixed(1)}` : 'no track');
check('adapt: null armAxes returns clip unchanged', adaptClipToRig(walk, null) === walk);
check('adapt: double-adapt is a no-op (export re-uses S.clip)', adaptClipToRig(walkMix, MIX_AXES) === walkMix);
check('adapt: bow (no arm tracks) gains none', adaptClipToRig(generateProceduralClip({ id: 'basic_bow', name: 'Bow', duration: 2.5, kind: 'bow' }), MIX_AXES).tracks.every((t) => t.bone !== 'armL' && t.bone !== 'armR'));

console.log(`\ntest-blender-addons-arms: ${pass} passed, ${fail} failed${fail ? ' — FAILED: ' + failed.join(', ') : ''}`);
process.exit(fail ? 1 : 0);
