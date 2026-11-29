// test-rig-extra.js — Node tests for the Rig Extra round
// (js/rig-ik.js, js/rig-control.js, js/rig-quadruped.js,
// js/rig-normalize.js, js/rig-blender-export.js, js/rig-mirror.js,
// js/rig-poses.js, js/rig-presets-extra.js, js/rig-health.js,
// js/rig-spring.js, js/rig-rootmotion.js).
// Pure parts + real GLB files (read-only, ~/workspace/nhanvat23/).
// Run: node test/test-rig-extra.js
import { writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { generateRig, PROFILES } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  solveTwoBoneIK, applyIKToJoints, fkToIkPose, detectChainStyle, angleAtJoint,
} from '../js/rig-ik.js';
import { buildControlRig, footRollAngles, applyControlMove } from '../js/rig-control.js';
import { detectQuadruped, generateQuadrupedRig, quadrupedRoleMap } from '../js/rig-quadruped.js';
import { measureArmAngles, normalizeToPose, normalizeHeight } from '../js/rig-normalize.js';
import { buildBlenderScript, buildWeightsJson, blenderUsageSteps } from '../js/rig-blender-export.js';
import { findMidPlane, mirrorJoints, mirrorWeights, measureWeightAsymmetry, swapSide } from '../js/rig-mirror.js';
import { applyPose, snapshotPose, applySnapshot, savePose, loadAllPoses, listPoses, POSE_PRESETS } from '../js/rig-poses.js';
import { renameJointsToStandard, listExtraPresets, presetJointNames } from '../js/rig-presets-extra.js';
import { diagnoseRig, autoFixRig } from '../js/rig-health.js';
import { addSpringChain, simulateSpringChain, estimateSwing } from '../js/rig-spring.js';
import { extractRootMotion, bakeRootMotionOff } from '../js/rig-rootmotion.js';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), 'test-rig-extra.json');
const NV2 = join(homedir(), 'workspace/nhanvat23/nhanvat2_NeckFix.glb');
const SOIDOWN = join(homedir(), 'workspace/nhanvat23/soidown_NeckFix_v3_Rigged.glb');
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, pass: !!ok, detail: String(detail).slice(0, 240) });
  if (!ok) console.log('  FAIL', name, '-', String(detail).slice(0, 240));
  else console.log('  ok  ', name, detail ? '- ' + String(detail).slice(0, 160) : '');
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---------- 1. two-bone IK ----------
{
  const rig = generateRig('standard64', 1.0);
  const byName = new Map(rig.joints.map((j) => [j.name, j]));
  const root = byName.get('UpperArm_L').position;
  const mid = byName.get('ForeArm_L').position;
  const end = byName.get('Hand_L').position;
  // Reachable target: end lands on it to sub-mm.
  const target = [0.30, 0.60, 0.05];
  const s = solveTwoBoneIK(root, mid, end, target, [0.3, 0, -1]);
  check('IK: reachable target, end error < 1mm', s.reachable && dist(s.end, target) < 0.001, `end error ${dist(s.end, target).toFixed(6)} m, reachable=${s.reachable}`);
  check('IK: mid joint keeps segment lengths', Math.abs(dist(root, s.mid) - dist(root, mid)) < 0.001 && Math.abs(dist(s.mid, s.end) - dist(mid, end)) < 0.001, `L1 ${dist(root, s.mid).toFixed(4)} L2 ${dist(s.mid, s.end).toFixed(4)}`);
  // Unreachable target: clamped to max reach, reachable=false.
  const far = [2.0, 1.5, 0.0];
  const s2 = solveTwoBoneIK(root, mid, end, far, [0.3, 0, -1]);
  const maxReach = dist(root, mid) + dist(mid, end);
  check('IK: unreachable target clamped, reachable=false', !s2.reachable && Math.abs(dist(root, s2.end) - maxReach) < 0.001, `end dist ${dist(root, s2.end).toFixed(4)} vs max ${maxReach.toFixed(4)}`);
  // applyIKToJoints on the joint list.
  const chain = { root: 'UpperArm_L', mid: 'ForeArm_L', end: 'Hand_L', pole: [0.3, 0, -1] };
  const applied = applyIKToJoints(rig.joints, chain, target);
  const handAfter = applied.joints.find((j) => j.name === 'Hand_L').position;
  check('IK: applyIKToJoints moves hand to target < 1mm', dist(handAfter, target) < 0.001, `err ${dist(handAfter, target).toFixed(6)} m`);
  check('IK: root joint untouched', JSON.stringify(applied.joints.find((j) => j.name === 'UpperArm_L').position) === JSON.stringify(root), '');
  check('IK: chain style detected = standard64', detectChainStyle(rig.joints) === 'standard64', '');
  check('IK: chain style detected = basic35', detectChainStyle(generateRig('basic35', 1.0).joints) === 'basic35', '');
}

// ---------- 2. FK -> IK keeps the pose ----------
{
  const rig = generateRig('standard64', 1.0);
  // Bend the elbow first (forearm -60 deg about x -> forearm swings forward).
  const bent = applyPose(rig.joints, { ForeArm_L: [-60, 0, 0] });
  const chain = { root: 'UpperArm_L', mid: 'ForeArm_L', end: 'Hand_L', pole: [0.3, 0, -1] };
  const sw = fkToIkPose(bent.joints, chain);
  check('FK->IK: end position kept < 1mm', sw.endError < 0.001, `endError ${sw.endError.toFixed(6)} m`);
  check('FK->IK: elbow angle change < 0.5 deg', sw.elbowDelta < 0.5, `elbowDelta ${sw.elbowDelta.toFixed(4)} deg`);
  check('FK->IK: max angle change < 0.5 deg', sw.maxAngleDeltaDeg < 0.5, `max ${sw.maxAngleDeltaDeg.toFixed(4)} deg`);
  // Straight limb: FK->IK also keeps the end (pole fallback path).
  const straight = fkToIkPose(rig.joints, chain);
  check('FK->IK: straight limb end kept < 1mm', straight.endError < 0.001, `endError ${straight.endError.toFixed(6)} m`);
}

// ---------- 3. control rig ----------
{
  const rig = generateRig('standard64', 1.0);
  const cr = buildControlRig(rig.joints);
  check('Control rig: 7 controls (master, cog, 4 IK, head)', cr.controls.length === 7, cr.controls.map((c) => c.id).join(','));
  check('Control rig: style standard64', cr.style === 'standard64', '');
  const roll0 = footRollAngles(0);
  check('Foot roll 0 = flat foot', roll0.heelDeg === 0 && roll0.ballDeg === 0 && roll0.toeDeg === 0, JSON.stringify(roll0));
  const roll1 = footRollAngles(1);
  check('Foot roll 1 = heel 30 / ball 45 / toe 30', roll1.heelDeg === 30 && roll1.ballDeg === 45 && roll1.toeDeg === 30, JSON.stringify(roll1));
  const rollMid = footRollAngles(0.5);
  check('Foot roll 0.5: heel done, ball mid, toe 0', rollMid.heelDeg === 30 && rollMid.ballDeg > 0 && rollMid.ballDeg < 45 && rollMid.toeDeg === 0, JSON.stringify(rollMid));
  // COG move keeps the feet planted.
  const cog = cr.controls.find((c) => c.id === 'cog');
  const footBefore = rig.joints.find((j) => j.name === 'Foot_L').position;
  const moved = applyControlMove(rig.joints, cog, [0.05, 0, 0]);
  const footAfter = moved.joints.find((j) => j.name === 'Foot_L').position;
  const pelvisAfter = moved.joints.find((j) => j.name === 'Pelvis').position;
  check('Control rig: COG move keeps feet planted', JSON.stringify(footAfter) === JSON.stringify(footBefore), `foot ${footBefore} -> ${footAfter}`);
  check('Control rig: COG move shifts pelvis +0.05 x', Math.abs(pelvisAfter[0] - 0.05) < 1e-9, `pelvis x ${pelvisAfter[0]}`);
  // Master move shifts everything.
  const master = cr.controls.find((c) => c.id === 'master');
  const m2 = applyControlMove(rig.joints, master, [0, 0.1, 0]);
  check('Control rig: Master move shifts all joints +0.1 y', m2.moved.length === rig.joints.length && Math.abs(m2.joints[0].position[1] - (rig.joints[0].position[1] + 0.1)) < 1e-9, `moved ${m2.moved.length}`);
}

// ---------- 4. quadruped ----------
function meshBbox(file) {
  const gltf = parseGLB(file);
  const worlds = nodeWorlds(gltf);
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  const positions = [];
  for (const mesh of gltf.json.meshes || []) {
    for (const prim of mesh.primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const mat = worlds[mesh.name] || null;
      for (let i = 0; i < pos.count; i++) {
        let p = [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]];
        if (mat) p = applyMat(mat, p);
        positions.push(p);
        for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
      }
    }
  }
  return { min: mn, max: mx, positions };
}
{
  const q = generateQuadrupedRig(0.813, 1.0, 0.52);
  check('Quadruped: 26 joints', q.jointCount === 26 && q.joints.length === 26, `${q.joints.length} joints`);
  const names = new Set(q.joints.map((j) => j.name));
  check('Quadruped: every parent exists', q.joints.every((j) => !j.parent || names.has(j.parent)), '');
  check('Quadruped: spine is horizontal (z spread > y spread)', (() => {
    const spine = q.joints.filter((j) => /Spine|Pelvis|Chest/.test(j.name));
    const zs = spine.map((j) => j.position[2]), ys = spine.map((j) => j.position[1]);
    return Math.max(...zs) - Math.min(...zs) > Math.max(...ys) - Math.min(...ys);
  })(), '');
  check('Quadruped: 4 paws near the ground (y < 0.05)', q.joints.filter((j) => /Paw/.test(j.name)).every((j) => j.position[1] < 0.05), '');
  const roles = quadrupedRoleMap();
  check('Quadruped: role map covers 21/23 roles (toes null)', Object.values(roles).filter(Boolean).length === 21, `${Object.values(roles).filter(Boolean).length}/23`);
  // Real files.
  if (existsSync(SOIDOWN)) {
    const b = meshBbox(SOIDOWN);
    const d = detectQuadruped({ min: b.min, max: b.max }, b.positions);
    check('Quadruped: soidown GLB detected as quadruped', d.isQuadruped, `ratio ${d.ratio.toFixed(2)}, ${d.reason}`);
  } else console.log('  SKIP soidown file not present');
  if (existsSync(NV2)) {
    const b = meshBbox(NV2);
    const d = detectQuadruped({ min: b.min, max: b.max }, b.positions);
    check('Quadruped: nv2 NeckFix NOT a quadruped', !d.isQuadruped, `ratio ${d.ratio.toFixed(2)}`);
  } else console.log('  SKIP nv2 file not present');
  check('Quadruped: synthetic biped box rejected', !detectQuadruped({ min: [-0.375, 0, -0.229], max: [0.375, 1, 0.229] }).isQuadruped, '');
  check('Quadruped: synthetic wolf box accepted', detectQuadruped({ min: [-0.26, 0, -0.5], max: [0.26, 0.813, 0.5] }).isQuadruped, '');
}

// ---------- 5. normalize: T-pose + height ----------
{
  const rig = generateRig('standard64', 1.0);
  const before = measureArmAngles(rig.joints);
  check('Normalize: arms hang down at rest (~17 deg)', before.armL !== null && before.armL > 10 && before.armL < 25, `armL ${before.armL?.toFixed(1)} deg`);
  const t = normalizeToPose(rig.joints, 90);
  check('Normalize: T-pose arm angle 90 deg +-2', Math.abs(t.after.armL - 90) < 2 && Math.abs(t.after.armR - 90) < 2, `L ${t.after.armL?.toFixed(2)} R ${t.after.armR?.toFixed(2)}`);
  const a = normalizeToPose(rig.joints, 45);
  check('Normalize: A-pose arm angle 45 deg +-2', Math.abs(a.after.armL - 45) < 2 && Math.abs(a.after.armR - 45) < 2, `L ${a.after.armL?.toFixed(2)} R ${a.after.armR?.toFixed(2)}`);
  const big = generateRig('standard64', 1.2);
  const h = normalizeHeight(big.joints, 1.0);
  check('Normalize: height scaled to 1.0 m', Math.abs(h.after - 1.0) < 0.001 && Math.abs(h.scale - 1 / h.before) < 1e-9, `scale ${h.scale.toFixed(4)} before ${h.before.toFixed(3)} after ${h.after.toFixed(4)}`);
}

// ---------- 6. mirror ----------
{
  const rig = generateRig('standard64', 1.0);
  const plane = findMidPlane(rig.joints);
  check('Mirror: mid plane found at x~0', plane.ok && Math.abs(plane.x0) < 0.01, `x0 ${plane.x0?.toFixed(4)} conf ${plane.confidence?.toFixed(2)}`);
  check('Mirror: swapSide round-trips', swapSide(swapSide('UpperArm_L')) === 'UpperArm_L' && swapSide('LeftHand') === 'RightHand', '');
  // Inject asymmetry: right arm +0.02 x.
  const asym = rig.joints.map((j) => (j.name === 'UpperArm_R' || j.name === 'ForeArm_R'
    ? { ...j, position: [j.position[0] + 0.02, j.position[1], j.position[2]] } : { ...j, position: [...j.position] }));
  const m = mirrorJoints(asym, 0);
  check('Mirror: joint asymmetry 0.02 -> ~0 after mirror', m.maxDeltaBefore > 0.015 && m.maxDeltaAfter < 1e-9, `before ${m.maxDeltaBefore.toFixed(4)} after ${m.maxDeltaAfter.toFixed(6)}`);
  // Weights: 4 verts, left/right pairs, asymmetric L/R weights.
  const positions = [[0.1, 0.5, 0], [-0.1, 0.5, 0], [0.1, 0.7, 0], [-0.1, 0.7, 0]];
  const boneNames = ['UpperArm_L', 'UpperArm_R', 'Pelvis'];
  const weights = [
    [{ bone: 0, w: 0.9 }, { bone: 2, w: 0.1 }],
    [{ bone: 1, w: 0.7 }, { bone: 2, w: 0.3 }],
    [{ bone: 0, w: 0.8 }, { bone: 2, w: 0.2 }],
    [{ bone: 1, w: 0.8 }, { bone: 2, w: 0.2 }],
  ];
  const asymBefore = measureWeightAsymmetry(weights, positions, boneNames, 0);
  const mw = mirrorWeights(weights, positions, boneNames, 0);
  check('Mirror: weight asymmetry drops after mirror', asymBefore.asymmetry !== null && asymBefore.asymmetry > 0.05 && (mw.asymmetryAfter === 0 || mw.asymmetryAfter < asymBefore.asymmetry), `before ${asymBefore.asymmetry?.toFixed(3)} after ${mw.asymmetryAfter?.toFixed(3)}`);
  check('Mirror: weights mirrored on 2 right verts', mw.mirrored === 2, `mirrored ${mw.mirrored}`);
}

// ---------- 7. poses ----------
{
  const rig = generateRig('standard64', 1.0);
  const t = applyPose(rig.joints, POSE_PRESETS['t-pose'].angles);
  const handY = t.joints.find((j) => j.name === 'Hand_L').position[1];
  check('Poses: T-pose raises the hand (y 0.49 -> >0.75)', handY > 0.75, `hand y ${handY.toFixed(3)}`);
  check('Poses: 16 built-in presets (T/A + 14 Test Rig incl. Rest)', Object.keys(POSE_PRESETS).length === 16, `${Object.keys(POSE_PRESETS).length} presets`);
  check('Poses: unknown joint reported as skipped', applyPose(rig.joints, { NoSuchBone: [10, 0, 0] }).skipped.length === 1, '');
  // Snapshot round-trip.
  const snap = snapshotPose(t.joints);
  const back = applySnapshot(rig.joints, snap);
  const handBack = back.joints.find((j) => j.name === 'Hand_L').position[1];
  check('Poses: snapshot restores the posed hand', Math.abs(handBack - handY) < 1e-9 && back.applied === rig.joints.length, `applied ${back.applied}/${back.total}`);
  // Mock storage save/load.
  const store = {};
  const storage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  savePose(storage, 'My Wave', { UpperArm_R: [0, 0, -120] });
  check('Poses: saved pose listed', listPoses(storage).some((p) => p.id === 'saved:My Wave'), '');
  check('Poses: loadAllPoses round-trips', loadAllPoses(storage)['My Wave'].angles.UpperArm_R[2] === -120, '');
}

// ---------- 8. extra presets + rename ----------
{
  check('Presets: 5 extra presets listed', listExtraPresets().length === 5, listExtraPresets().map((p) => p.id).join(','));
  check('Presets: quadruped has 26 joint names', presetJointNames('quadruped26').length === 26, '');
  const MIXAMO22 = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
    'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm',
    'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg',
    'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
  const joints = MIXAMO22.map((name) => ({ name, parent: null, position: [0, 0.5, 0] }));
  const roleMap = autoMap(MIXAMO22).map;
  const renamed = renameJointsToStandard(joints, roleMap, 'mixamo22');
  check('Presets: Mixamo 22/22 joints map to Mixamo 22', renamed.mappedCount === 22 && renamed.unmapped.length === 0, `mapped ${renamed.mappedCount}/22, unmapped: ${renamed.unmapped.join(',')}`);
  const renamedRigify = renameJointsToStandard(joints, roleMap, 'rigify');
  check('Presets: Mixamo -> Rigify renames Hips to spine', renamedRigify.table.find((t) => t.old === 'Hips')?.new === 'spine', '');
  check('Presets: Mixamo -> Rigify renames LeftArm to upper_arm.L', renamedRigify.table.find((t) => t.old === 'LeftArm')?.new === 'upper_arm.L', '');
  const renamedChibi = renameJointsToStandard(joints, roleMap, 'chibi21');
  check('Presets: Mixamo -> Chibi 21 reports the Spine1/Spine2 collision', renamedChibi.collisions.length === 1 && renamedChibi.collisions[0].old === 'Spine2', `collisions: ${JSON.stringify(renamedChibi.collisions)}`);
  check('Presets: unknown preset returns an error', !!renameJointsToStandard(joints, roleMap, 'nope').error, '');
}

// ---------- 9. rig health ----------
{
  const rig = generateRig('standard64', 1.0);
  const base = diagnoseRig(rig.joints, 1.0);
  // Known property of the stock Standard 64: Root->Pelvis is 0-length.
  check('Health: stock Standard 64 flags Root->Pelvis zero-length (known)', base.issues.some((i) => i.id === 'zero-length' && i.bone === 'Pelvis'), `issues: ${base.issues.map((i) => i.id + ':' + i.bone).join(', ')}`);
  // Synthetic rig with 2 injected faults.
  const bad = rig.joints.map((j) => ({ ...j, position: [...j.position] }));
  const calfL = bad.find((j) => j.name === 'Calf_L');
  calfL.position = [calfL.position[0] + 0.05, calfL.position[1], calfL.position[2]]; // knee off-center
  const handR = bad.find((j) => j.name === 'Hand_R');
  handR.parent = 'NoSuchBone'; // disconnected
  const diag = diagnoseRig(bad, 1.0);
  check('Health: detects knee off-center', diag.issues.some((i) => i.id === 'knee-off-center' && i.bone === 'Calf_L'), diag.issues.filter((i) => i.id === 'knee-off-center').map((i) => i.detail).join('; '));
  check('Health: detects disconnected parent', diag.issues.some((i) => i.id === 'disconnected' && i.bone === 'Hand_R'), '');
  check('Health: score < 100 when issues exist', diag.score < 100, `score ${diag.score}`);
  const fixed = autoFixRig(bad, diag.issues);
  const re = diagnoseRig(fixed.joints, 1.0);
  check('Health: auto-fix removes knee off-center', !re.issues.some((i) => i.id === 'knee-off-center'), `fixed: ${fixed.fixed.map((f) => f.id + ':' + f.bone).join(', ')}`);
  check('Health: auto-fix removes disconnected parent', !re.issues.some((i) => i.id === 'disconnected'), '');
  check('Health: auto-fix reports every fix', fixed.fixed.length >= 2, `${fixed.fixed.length} fixes`);
}

// ---------- 10. spring bones ----------
{
  const rig = generateRig('standard64', 1.0);
  const added = addSpringChain(rig.joints, 'Head', { count: 3, linkLength: 0.08 });
  check('Spring: 3 chain joints added to Head', added.joints.length === rig.joints.length + 3 && added.spring.joints.length === 3, added.spring.joints.join(','));
  check('Spring: chain joints hang below the head', added.joints.find((j) => j.name === 'Head_Spring03').position[1] < 0.9, '');
  check('Spring: unknown anchor returns an error', !!addSpringChain(rig.joints, 'NoSuchBone').error, '');
  // Moving anchor -> the tip swings; static anchor -> ~no swing.
  const est = estimateSwing(added.spring, 0.1, 2, 2, 24);
  check('Spring: moving anchor swings the tip > 1 cm', est.maxSwing > 0.01, `maxSwing ${est.maxSwing.toFixed(4)} m, ${est.maxSwingDeg.toFixed(1)} deg`);
  const staticPath = Array.from({ length: 48 }, () => [0, 0.9, 0]);
  const still = simulateSpringChain(staticPath, added.spring, 1 / 24);
  check('Spring: static anchor barely swings (< 1 cm)', still.maxSwing < 0.01, `maxSwing ${still.maxSwing.toFixed(5)} m`);
  const stiff = estimateSwing({ ...added.spring, stiffness: 0.95, damping: 0.5 }, 0.1, 2, 2, 24);
  const loose = estimateSwing({ ...added.spring, stiffness: 0.2, damping: 0.05 }, 0.1, 2, 2, 24);
  check('Spring: stiffer chain swings less than loose chain', stiff.maxSwing < loose.maxSwing, `stiff ${stiff.maxSwing.toFixed(4)} vs loose ${loose.maxSwing.toFixed(4)}`);
}

// ---------- 11. root motion ----------
{
  const clip = {
    name: 'walk-forward', duration: 2,
    tracks: [
      { key: 'hips', axis: 'x', unit: 'm', times: [0, 1, 2], values: [0, 0.25, 0.5] },
      { key: 'hips', axis: 'z', unit: 'm', times: [0, 1, 2], values: [0, 0, 0] },
      { key: 'hips', axis: 'y', unit: 'deg', times: [0, 1, 2], values: [0, 0, 0] },
    ],
  };
  const rm = extractRootMotion(clip);
  check('Root motion: total distance = 0.5 m', rm.measured && Math.abs(rm.totalDistance - 0.5) < 1e-9, `total ${rm.totalDistance}`);
  check('Root motion: net displacement = 0.5 m, heading +x (90 deg)', Math.abs(rm.netDisplacement - 0.5) < 1e-9 && Math.abs(rm.directionDeg - 90) < 1e-9, `net ${rm.netDisplacement} dir ${rm.directionDeg}`);
  check('Root motion: avg speed 0.25 m/s', Math.abs(rm.avgSpeed - 0.25) < 1e-9, `avg ${rm.avgSpeed}`);
  const baked = bakeRootMotionOff(clip);
  check('Root motion: bake-off removes 0.5 m and zeroes the tracks', Math.abs(baked.distanceRemoved - 0.5) < 1e-9 && baked.clip.tracks[0].values.every((v) => v === 0), '');
  check('Root motion: original clip untouched by bake-off', clip.tracks[0].values[2] === 0.5, '');
  const idle = { name: 'idle', duration: 2, tracks: [{ key: 'spine', axis: 'x', unit: 'deg', times: [0, 1], values: [0, 2] }] };
  check('Root motion: clip without root tracks reports unmeasured', !extractRootMotion(idle).measured, extractRootMotion(idle).reason || '');
}

// ---------- 12. Blender export ----------
{
  const rig = generateRig('standard64', 1.0);
  const script = buildBlenderScript(rig.joints, { armatureName: 'Rig', weightsFile: 'rig_weights.json' });
  const boneLines = script.split('\n').filter((l) => /^\s+\("[A-Za-z0-9_]+", \(/.test(l));
  check('Blender: script has 64 bone entries', boneLines.length === 64, `${boneLines.length} bone lines`);
  check('Blender: script creates the armature', script.includes('ARMATURE_NAME = "Rig"') && script.includes('bpy.data.armatures.new(ARMATURE_NAME)'), '');
  check('Blender: script converts Y-up to Z-up', script.includes('(x, y, z) -> (x, -z, y)'), '');
  check('Blender: script loads rig_weights.json', script.includes('rig_weights.json'), '');
  const tmpPy = join(tmpdir(), 'rig-extra-test-script.py');
  writeFileSync(tmpPy, script);
  try {
    execSync(`python3 -m py_compile ${tmpPy}`, { stdio: 'pipe' });
    check('Blender: generated script passes py_compile', true, 'python3 -m py_compile OK');
  } catch (e) {
    check('Blender: generated script passes py_compile', false, String(e.message).slice(0, 200));
  }
  const w = buildWeightsJson(
    [[{ bone: 0, w: 0.9 }, { bone: 1, w: 0.1 }], [{ bone: 1, w: 1 }]],
    ['UpperArm_L', 'ForeArm_L']);
  check('Blender: weights JSON groups verts per bone', w.UpperArm_L.length === 1 && w.ForeArm_L.length === 2 && w.UpperArm_L[0][1] === 0.9, JSON.stringify(w));
  check('Blender: usage steps listed (7 steps)', blenderUsageSteps().length === 7, '');
  const q = generateQuadrupedRig(0.813, 1.0, 0.52);
  const qScript = buildBlenderScript(q.joints, { armatureName: 'WolfRig' });
  check('Blender: quadruped script has 26 bone entries', qScript.split('\n').filter((l) => /^\s+\("[A-Za-z0-9_]+", \(/.test(l)).length === 26, '');
}

// ---------- 13. regression: IK descendants + normalize out-of-plane + health fix resolves ----------
{
  // (a) IK drag carries descendants: fingers ride with the hand, twist
  // bones ride with their limb segment (pre-fix they stayed behind and
  // the health check reported 0.4 m phantom finger bones).
  const rig = generateRig('standard64', 1.0);
  const chain = { root: 'UpperArm_R', mid: 'ForeArm_R', end: 'Hand_R', pole: [-0.3, 0, -1] };
  const before = new Map(rig.joints.map((j) => [j.name, j.position]));
  const segBefore = (a, b) => dist(before.get(a), before.get(b));
  const applied = applyIKToJoints(rig.joints, chain, [0.05, 0.70, -0.20]);
  const after = new Map(applied.joints.map((j) => [j.name, j.position]));
  const segAfter = (a, b) => dist(after.get(a), after.get(b));
  check('IK descendants: hand->finger segment preserved', Math.abs(segAfter('Hand_R', 'Thumb01_R') - segBefore('Hand_R', 'Thumb01_R')) < 1e-9, `${segBefore('Hand_R', 'Thumb01_R').toFixed(4)} -> ${segAfter('Hand_R', 'Thumb01_R').toFixed(4)} m`);
  check('IK descendants: forearm->twist segment preserved', Math.abs(segAfter('ForeArm_R', 'ForeArmTwist_R') - segBefore('ForeArm_R', 'ForeArmTwist_R')) < 1e-9, `${segBefore('ForeArm_R', 'ForeArmTwist_R').toFixed(4)} -> ${segAfter('ForeArm_R', 'ForeArmTwist_R').toFixed(4)} m`);
  check('IK descendants: finger moved with hand delta', Math.abs(dist(after.get('Thumb01_R'), before.get('Thumb01_R')) - dist(after.get('Hand_R'), before.get('Hand_R'))) < 1e-9, `finger moved ${dist(after.get('Thumb01_R'), before.get('Thumb01_R')).toFixed(4)} m, hand moved ${dist(after.get('Hand_R'), before.get('Hand_R')).toFixed(4)} m`);

  // (b) Normalize an arm that is out of the frontal plane AND across the
  // midline (the state an IK drag leaves it in): the old 3D-angle +
  // fixed-sign rotation moved it the WRONG way (78 deg -> 70 deg).
  const bent = [
    { name: 'Root', parent: null, position: [0, 0, 0] },
    { name: 'UpperArm_L', parent: 'Root', position: [0.17, 0.76, 0] },
    { name: 'ForeArm_L', parent: 'UpperArm_L', position: [0.25, 0.55, 0.05] },
    { name: 'Hand_L', parent: 'ForeArm_L', position: [0.30, 0.40, 0.05] },
    { name: 'UpperArm_R', parent: 'Root', position: [-0.17, 0.76, 0] },
    { name: 'ForeArm_R', parent: 'UpperArm_R', position: [0.02, 0.70, -0.15] },
    { name: 'Hand_R', parent: 'ForeArm_R', position: [0.05, 0.55, -0.25] },
    { name: 'Thumb01_R', parent: 'Hand_R', position: [0.08, 0.52, -0.28] },
  ];
  const nb = normalizeToPose(bent, 90);
  check('Normalize out-of-plane: right arm lands on 90 deg +-2', nb.after.armR !== null && Math.abs(nb.after.armR - 90) <= 2, `before ${nb.before.armR?.toFixed(1)} -> after ${nb.after.armR?.toFixed(1)}`);
  check('Normalize out-of-plane: left arm lands on 90 deg +-2', nb.after.armL !== null && Math.abs(nb.after.armL - 90) <= 2, `before ${nb.before.armL?.toFixed(1)} -> after ${nb.after.armL?.toFixed(1)}`);
  const handSegBefore = dist(bent.find((j) => j.name === 'Hand_R').position, bent.find((j) => j.name === 'Thumb01_R').position);
  const handSegAfter = dist(nb.joints.find((j) => j.name === 'Hand_R').position, nb.joints.find((j) => j.name === 'Thumb01_R').position);
  check('Normalize: finger segment preserved', Math.abs(handSegAfter - handSegBefore) < 1e-9, `${handSegBefore.toFixed(4)} -> ${handSegAfter.toFixed(4)} m`);

  // (c) Health auto-fix actually resolves: injected asymmetry (right
  // thumb segment 2x the left) + a duplicate position. Pre-fix the
  // asymmetry fix moved only the shorter side to the mean, so the issue
  // survived AND created a new one on the child joint; the score went
  // DOWN after "fixing" (36 -> 23 in the browser run).
  const rig2 = generateRig('standard64', 1.0);
  const j2 = rig2.joints.map((j) => ({ ...j, position: [...j.position] }));
  const by2 = new Map(j2.map((x) => [x.name, x]));
  const handR = by2.get('Hand_R'), thumbR = by2.get('Thumb01_R');
  const dirR = [thumbR.position[0] - handR.position[0], thumbR.position[1] - handR.position[1], thumbR.position[2] - handR.position[2]];
  const lenR = Math.hypot(...dirR);
  // Rigid subtree move: Thumb01_R AND its child Thumb02_R translate by
  // the same delta, doubling the Hand_R->Thumb01_R segment while keeping
  // the Thumb01_R->Thumb02_R segment intact (so only the Thumb01 pair
  // is asymmetric — moving Thumb01_R alone would also break the child
  // pair and the child would legitimately get its own fix).
  const deltaR = [dirR[0] / lenR * lenR, dirR[1] / lenR * lenR, dirR[2] / lenR * lenR];
  for (const n of ['Thumb01_R', 'Thumb02_R']) {
    const j = by2.get(n);
    j.position = [j.position[0] + deltaR[0], j.position[1] + deltaR[1], j.position[2] + deltaR[2]];
  }
  const diagBefore = diagnoseRig(j2, 1.0);
  check('Health fix: injected asymmetry is diagnosed', diagBefore.issues.some((i) => i.id === 'asymmetry' && i.bone.includes('Thumb01')), `${diagBefore.issues.length} issues, score ${diagBefore.score}`);
  const thumbSegBefore = dist(by2.get('Thumb01_L').position, by2.get('Thumb02_L').position);
  const fixed = autoFixRig(j2, diagBefore.issues);
  const diagAfter = diagnoseRig(fixed.joints, 1.0);
  check('Health fix: asymmetry issue is gone after fix', !diagAfter.issues.some((i) => i.id === 'asymmetry' && i.bone.includes('Thumb01')), `${diagAfter.issues.filter((i) => i.id === 'asymmetry').length} asymmetry issues left, score ${diagAfter.score}`);
  check('Health fix: score improves after fix', diagAfter.score > diagBefore.score, `${diagBefore.score} -> ${diagAfter.score}`);
  const byF = new Map(fixed.joints.map((x) => [x.name, x]));
  check('Health fix: child segment preserved (descendants carried)', Math.abs(dist(byF.get('Thumb01_L').position, byF.get('Thumb02_L').position) - thumbSegBefore) < 1e-9, `${thumbSegBefore.toFixed(4)} -> ${dist(byF.get('Thumb01_L').position, byF.get('Thumb02_L').position).toFixed(4)} m`);
  const lLen = dist(byF.get('Thumb01_L').position, byF.get('Hand_L').position);
  const rLen = dist(byF.get('Thumb01_R').position, byF.get('Hand_R').position);
  check('Health fix: both sides equal after fix', Math.abs(lLen - rLen) < 1e-9, `L ${lLen.toFixed(4)} m vs R ${rLen.toFixed(4)} m`);
}

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
writeFileSync(OUT, JSON.stringify({ passed, failed, results }, null, 2));
console.log(`\ntest-rig-extra: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
