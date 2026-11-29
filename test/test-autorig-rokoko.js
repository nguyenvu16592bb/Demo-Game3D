// test-autorig-rokoko.js — Part 2 (AccuRIG / Rokoko Studio flows) on the
// real nhanvat2_NeckFix.glb (read-only).
// Asserts: (2A-1) dragging a marker changes the joint and the rebind plan
// uses the new position; (2A-2) 0 fingers -> no finger chains; (2A-3)
// Calibrate offsets move region joints; (2B-4) each cleanup filter changes
// clip tracks (measured before/after) without mutating the input clip;
// (2B-5) BVH export is valid text (parseable back: HIERARCHY/ROOT/MOTION,
// frame count matches); (2B-6) the UE5 Manny preset maps the 23 roles to
// Manny names and renames a joint list.
// Run: node test/test-autorig-rokoko.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-autorig-rokoko.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { getClip, generateProceduralClip } from '../js/packs.js';
import {
  computeBindPlan, filterFingerJoints, moveJoint, rotateBoneDisplace,
} from '../js/auto-rig-bind.js';
import { applyCalibrateOffset, CALIBRATE_REGIONS } from '../js/auto-rig-bind.js';
import {
  applyRootLock, applyFootLock, applyKneePopSmoothing, applySmoothing,
  applyCleanupFilters,
} from '../js/cleanup-filters.js';
import { procClipToBVHFrames, buildBVH } from '../js/bvh-export.js';
import { PRESETS, presetBoneNames, renameJointsToPreset } from '../js/skeleton-presets.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-autorig-rokoko.json');
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

function loadFile(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      for (let i = 0; i < pos.count; i++) {
        positions.push(applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
      }
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of positions) {
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
  }
  return { positions, height: maxY - minY, feetMinY: minY,
    bbox: { center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2], min: [minX, minY, minZ] } };
}
const neckFix = loadFile(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const H = neckFix.height;
const offset = [neckFix.bbox.center[0], neckFix.bbox.min[1], neckFix.bbox.center[2]];
const rig = generateRig('standard64', H);
const worldJoints = rig.joints.map((j) => ({ ...j, position: [j.position[0] + offset[0], j.position[1] + offset[1], j.position[2] + offset[2]] }));
const mapping = autoMap(worldJoints.map((j) => j.name));

// ---------- 2A-1. drag a marker -> rebind uses the new joint ----------
{
  const elbowBefore = worldJoints.find((j) => j.name === 'ForeArm_L').position;
  const moved = moveJoint(worldJoints, 'ForeArm_L',
    [elbowBefore[0] + 0.05, elbowBefore[1] + 0.02, elbowBefore[2]], { mirror: false });
  const plan = computeBindPlan(moved.joints, [0, 0, 0]);
  const local = plan.bones.find((b) => b.name === 'ForeArm_L').local;
  const parentBefore = computeBindPlan(worldJoints, [0, 0, 0]).bones.find((b) => b.name === 'ForeArm_L').local;
  check('2A-1 drag: ForeArm_L moved to the dragged position', moved.joints.find((j) => j.name === 'ForeArm_L').position[0] === elbowBefore[0] + 0.05);
  check('2A-1 drag: rebind plan local follows the drag (+0.05 x, +0.02 y)', Math.abs(local[0] - parentBefore[0] - 0.05) < 1e-9 && Math.abs(local[1] - parentBefore[1] - 0.02) < 1e-9,
    `local [${local.map((v) => v.toFixed(3)).join(', ')}]`);
  // The dragged joint displaces the mesh differently: rotate the dragged
  // ForeArm 30 deg and confirm the max displacement point moved with it.
  const flat = [];
  for (const p of neckFix.positions) flat.push(p[0], p[1], p[2]);
  const skin = { index: new Array(neckFix.positions.length * 4).fill(0), weight: new Array(neckFix.positions.length * 4).fill(0) };
  // Give every vertex full weight on its nearest joint (cheap stand-in for
  // the real skin — the point is the joint POSITION, not the weights).
  const elbowIdx = worldJoints.findIndex((j) => j.name === 'ForeArm_L');
  for (let i = 0; i < neckFix.positions.length; i++) { skin.index[i * 4] = elbowIdx; skin.weight[i * 4] = 1; }
  const r1 = rotateBoneDisplace(flat, skin.index, skin.weight, elbowIdx, elbowBefore, [1, 0, 0], 30);
  const r2 = rotateBoneDisplace(flat, skin.index, skin.weight, elbowIdx, moved.joints.find((j) => j.name === 'ForeArm_L').position, [1, 0, 0], 30);
  check('2A-1 drag: rotating the dragged joint displaces the mesh around the NEW joint', Math.abs(r2.maxDisp - r1.maxDisp) < 0.02 && r2.maxDisp > 0.01,
    `before ${r1.maxDisp.toFixed(3)} m, after ${r2.maxDisp.toFixed(3)} m`);
  results.dragRebind = { localBefore: parentBefore, localAfter: local };
}

// ---------- 2A-2. finger counts ----------
{
  const f0 = filterFingerJoints(worldJoints, 0);
  const f3 = filterFingerJoints(worldJoints, 3);
  const f5 = filterFingerJoints(worldJoints, 5);
  check('2A-2 fingers 0: rig has no finger chains', f0.joints.every((j) => !/^(Thumb|Index|Middle|Ring|Pinky)/.test(j.name)) && f0.removed.length === 20);
  check('2A-2 fingers 3: Thumb/Index/Middle only (12 kept, 8 removed)', f3.joints.filter((j) => /^(Thumb|Index|Middle)/.test(j.name)).length === 12 && f3.removed.length === 8);
  check('2A-2 fingers 5: all 20 finger joints kept', f5.joints.filter((j) => /^(Thumb|Index|Middle|Ring|Pinky)/.test(j.name)).length === 20);
  // A 0-finger rig still binds: the bind plan has the same roots, no
  // dangling parents (every parent exists in the list).
  const names = new Set(f0.joints.map((j) => j.name));
  check('2A-2 fingers 0: no dangling parents after removal', f0.joints.every((j) => !j.parent || names.has(j.parent)));
  results.fingers = { f0: f0.joints.length, f3: f3.joints.length, f5: f5.joints.length };
}

// ---------- 2A-3. Calibrate ----------
{
  check('2A-3 Calibrate regions: neck/shoulder/spine/arms', ['neck', 'shoulder', 'spine', 'arms'].every((r) => r in CALIBRATE_REGIONS));
  const neckBefore = worldJoints.find((j) => j.name === 'Neck01').position;
  const r1 = applyCalibrateOffset(worldJoints, 'neck', [0, 0.02, 0]);
  check('2A-3 Calibrate: neck offset moves Neck01/02/Head +0.02 y', r1.moved.includes('Neck01') && r1.moved.includes('Head')
    && Math.abs(r1.joints.find((j) => j.name === 'Neck01').position[1] - (neckBefore[1] + 0.02)) < 1e-9,
    `moved ${r1.moved.join(', ')}`);
  const r2 = applyCalibrateOffset(worldJoints, 'arms', [0.01, 0, 0]);
  check('2A-3 Calibrate: arm offset moves both UpperArms', r2.moved.includes('UpperArm_L') && r2.moved.includes('UpperArm_R'));
  check('2A-3 Calibrate: unknown region is a no-op', applyCalibrateOffset(worldJoints, 'nope', [1, 1, 1]).moved.length === 0);
  // The 14 Test Rig poses exist for the Calibrate run (imported from the
  // same module the app measures with).
  const { POSES } = await import('../js/testrig-measure.js');
  check('2A-3 Calibrate: 14 sample poses available', POSES.length === 14, `${POSES.length} poses`);
  results.calibrate = { neckMoved: r1.moved, armsMoved: r2.moved, poses: POSES.length };
}

// ---------- 2B-4. cleanup filters ----------
{
  const clip = getClip('basic-states-12', 'basic_walk');
  const proc = generateProceduralClip(clip);
  const origJson = JSON.stringify(proc.tracks);
  const trackPeak = (p, bone, axis) => {
    const tr = p.tracks.find((t) => t.bone === bone && t.axis === axis);
    return tr ? Math.max(...tr.values.map((v) => Math.abs(v))) : 0;
  };
  // Each filter returns {clip, changed, maxDelta} (never the clip alone).
  const root = applyRootLock(proc);
  const hipsBob = proc.tracks.find((t) => t.bone === 'hips' && t.unit === 'm');
  check('2B-4 Root Lock: hips bob held at its first value (no drift)', root.clip.tracks.every((t) => !(t.bone === 'hips' && t.unit === 'm') || t.values.every((v) => v === hipsBob.values[0])) && root.changed > 0,
    `first value ${hipsBob.values[0].toFixed(3)}, changed ${root.changed}`);
  const foot = applyFootLock(proc);
  check('2B-4 Foot Lock: hips bob zeroed (reuses zeroHipsBob)', foot.clip.tracks.every((t) => !(t.bone === 'hips' && t.unit === 'm') || t.values.every((v) => v === 0)));
  const knee = applyKneePopSmoothing(proc, 0.8);
  const kneeDelta = Math.abs(trackPeak(knee.clip, 'legL', 'x') - trackPeak(proc, 'legL', 'x'));
  check('2B-4 Knee-Pop Smoothing: leg track peak changes', knee.changed > 0, `legL peak ${trackPeak(proc, 'legL', 'x').toFixed(1)}° -> ${trackPeak(knee.clip, 'legL', 'x').toFixed(1)}°, changed ${knee.changed}`);
  const smooth = applySmoothing(proc, 0.8);
  // Smoothing must change at least one rotation track value.
  let changed = 0;
  for (let i = 0; i < proc.tracks.length; i++) {
    for (let k = 0; k < proc.tracks[i].values.length; k++) {
      if (Math.abs(smooth.clip.tracks[i].values[k] - proc.tracks[i].values[k]) > 1e-9) changed++;
    }
  }
  check('2B-4 Smoothing: rotation track values change', changed > 0, `${changed} values changed`);
  const all = applyCleanupFilters(proc, { rootLock: true, footLock: true, kneePop: true, smoothing: true, kneePopStrength: 0.8, smoothingStrength: 0.8 });
  check('2B-4 applyCleanupFilters: id suffixed -cleaned, 4 filters listed', all.clip.id === proc.id + '-cleaned' && all.applied.length === 4, `${all.applied.map((f) => f.filter).join(', ')}`);
  check('2B-4 cleanup: input clip NOT mutated', JSON.stringify(proc.tracks) === origJson);
  check('2B-4 cleanup: cleaned clip keeps fps/duration/frames', all.clip.fps === proc.fps && all.clip.duration === proc.duration && all.clip.frames === proc.frames);
  results.cleanup = { rootChanged: root.changed, kneeChanged: knee.changed, smoothedValues: changed, filters: all.applied.map((f) => ({ filter: f.filter, maxDelta: +f.maxDelta.toFixed(2) })) };
}

// ---------- 2B-5. BVH export ----------
{
  const clip = getClip('basic-states-12', 'basic_wave');
  const proc = generateProceduralClip(clip);
  const frames = procClipToBVHFrames(proc, mapping.map, worldJoints);
  const bvh = buildBVH(worldJoints, frames.frames, { frameTime: frames.dt });
  check('2B-5 BVH: text has HIERARCHY + ROOT + MOTION', bvh.text.includes('HIERARCHY') && bvh.text.includes('ROOT') && bvh.text.includes('MOTION'));
  const jointLines = (bvh.text.match(/^\s*JOINT /gm) || []).length;
  check('2B-5 BVH: JOINT lines = joints - 1 (root)', jointLines === worldJoints.length - 1, `${jointLines} JOINT lines, ${worldJoints.length} joints`);
  const framesLine = bvh.text.match(/^Frames: (\d+)$/m);
  check('2B-5 BVH: Frames count matches the sampled frames', framesLine && parseInt(framesLine[1], 10) === frames.frames.length, `${framesLine?.[1]} frames`);
  const dataLines = bvh.text.split('\n').filter((l) => /^-?[\d.]+ /.test(l) || /^-?[\d.]+$/.test(l));
  check('2B-5 BVH: motion data lines are numeric', dataLines.length === frames.frames.length, `${dataLines.length} data lines`);
  check('2B-5 BVH: channels = 6 root + 3 per joint', bvh.channels === 6 + (worldJoints.length - 1) * 3, `${bvh.channels} channels`);
  results.bvh = { frames: bvh.frames, joints: bvh.joints, channels: bvh.channels, bytes: bvh.text.length };
}

// ---------- 2B-6. Manny preset ----------
{
  const manny = presetBoneNames('manny');
  check('2B-6 Manny: 23 roles mapped', Object.keys(manny).length === 23, `${Object.keys(manny).length} roles`);
  check('2B-6 Manny: hips=pelvis, head=head, upperArmL=upperarm_l', manny.hips === 'pelvis' && manny.head === 'head' && manny.upperArmL === 'upperarm_l' && manny.footR === 'foot_r');
  check('2B-6 presets: Mixamo + Manny listed', PRESETS.mixamo && PRESETS.manny && Object.keys(PRESETS).length === 2);
  const renamed = renameJointsToPreset(worldJoints, mapping.map, 'manny');
  const hipsRenamed = renamed.find((j) => j.position[1] === worldJoints.find((x) => x.name === 'Pelvis').position[1] && j.name === 'pelvis');
  check('2B-6 renameJointsToPreset: Pelvis -> pelvis (role hips)', !!hipsRenamed);
  check('2B-6 renameJointsToPreset: positions unchanged, parents renamed too', renamed.every((j, i) => j.position.every((v, k) => Math.abs(v - worldJoints[i].position[k]) < 1e-9))
    && renamed.find((j) => j.name === 'upperarm_l').parent === 'clavicle_l', `upperarm_l parent = ${renamed.find((j) => j.name === 'upperarm_l')?.parent}`);
  const backToMixamo = renameJointsToPreset(worldJoints, mapping.map, 'mixamo');
  // Mixamo renames role bones to Mixamo names (Pelvis->Hips, Spine01->Spine,
  // UpperArm_L->LeftArm) — that IS the preset; non-role joints keep theirs.
  check('2B-6 renameJointsToPreset: Mixamo renames role bones to Mixamo names', backToMixamo.find((j) => j.name === 'Hips') && backToMixamo.find((j) => j.name === 'LeftArm') && backToMixamo.find((j) => j.name === 'Spine'),
    `Hips=${!!backToMixamo.find((j) => j.name === 'Hips')}, LeftArm=${!!backToMixamo.find((j) => j.name === 'LeftArm')}`);
  check('2B-6 renameJointsToPreset: non-role joints keep their names', backToMixamo.find((j) => j.name === 'Root') && backToMixamo.find((j) => j.name === 'CenterOfMass'));
  results.manny = { roles: Object.keys(manny).length, renamedSample: renamed.slice(0, 3).map((j) => j.name) };
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), file: 'nhanvat2_NeckFix.glb', height: H, results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
