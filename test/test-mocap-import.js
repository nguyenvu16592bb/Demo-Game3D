// test-mocap-import.js — real mocap import (js/mocap-import.js +
// js/clip-tracks.js) on synthetic Mixamo-style data AND on the real
// nv2_Retarget_AttackMelee.glb (the real site's export: 5 clips, 22
// channels each — 21 rotation + Hips translation).
// Asserts: import -> clip listed correctly -> mapping applied -> retarget
// validation runs honestly (FAIL on the 21-bone target, Ready on the 23/23
// target) -> tracks bind to the real bones (targetBones are real joint
// names from the file, not display nodes). Also: quaternion/Euler
// round-trip, axis-track combining (the export fix), duplicate-bone-track
// merge, empty/unmappable clips, id dedup, root-motion-xz warning.
// Run: node test/test-mocap-import.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-mocap-import.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor } from './glb-read.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { importMocap, sourceBoneToRole, parseTrackName } from '../js/mocap-import.js';
import {
  combineAxisTracksToQuats, eulerToQuatXYZ, quatToEulerXYZ,
} from '../js/clip-tracks.js';
import { generateRetarget, applySelected } from '../js/retarget.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-mocap-import.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 0.5) => Math.abs(a - b) <= eps;
const qDeg = (x, y, z) => eulerToQuatXYZ([x, y, z]);
function quatTrack(name, keys) {
  // keys: [[time, xDeg, yDeg, zDeg], ...]
  const times = [], values = [];
  for (const [t, x, y, z] of keys) {
    times.push(t);
    values.push(...qDeg(x, y, z));
  }
  return { name, times, values };
}
function trackAt(clip, bone, axis, time) {
  const tr = clip.tracks.find((t) => t.bone === bone && t.axis === axis);
  if (!tr) return null;
  const i = tr.times.findIndex((t) => Math.abs(t - time) < 1e-6);
  return i < 0 ? null : tr.values[i];
}

// ---------- real target skeletons (read from the nv2 files) ----------
const rigged = parseGLB(path.join(NV2, 'nhanvat2_Rigged.glb'));
const riggedBones = rigged.json.skins[0].joints.map((ji) => rigged.json.nodes[ji].name);
check('real target: nhanvat2_Rigged.glb has 21 joints', riggedBones.length === 21, riggedBones.join(','));
const riggedMapping = autoMap(riggedBones);
check('real target: 21-bone mapping is 19/23', riggedMapping.mapped === 19 && riggedMapping.total === 23,
  `mapped ${riggedMapping.mapped}/${riggedMapping.total} coverage ${(riggedMapping.coverage * 100).toFixed(1)}%`);
const highRoles = riggedMapping.warnings.filter((w) => w.level === 'High').map((w) => w.role).sort();
check('real target: High warnings are Spine + Chest', JSON.stringify(highRoles) === JSON.stringify(['chest', 'spine']),
  highRoles.join(', '));
const rig64 = generateRig('standard64', 1.0);
const rig64Mapping = autoMap(rig64.joints.map((j) => j.name));
check('complete target: Standard 64 mapping is 23/23, no High warnings',
  rig64Mapping.mapped === 23 && rig64Mapping.warnings.filter((w) => w.level === 'High').length === 0,
  `mapped ${rig64Mapping.mapped}/23`);

// ---------- 1. track-name parsing + bone->role ----------
check('parseTrackName splits mixamorig:Hips.quaternion',
  JSON.stringify(parseTrackName('mixamorig:Hips.quaternion')) === JSON.stringify({ nodeName: 'mixamorig:Hips', property: 'quaternion' }));
check('sourceBoneToRole: LeftArm -> upperArmL, Spine/Spine1 -> spine, Spine2 -> spine2',
  sourceBoneToRole('mixamorig:LeftArm') === 'upperArmL' && sourceBoneToRole('Spine') === 'spine'
  && sourceBoneToRole('Spine1') === 'spine' && sourceBoneToRole('Spine2') === 'spine2');
check('sourceBoneToRole: finger/armature nodes have no role',
  sourceBoneToRole('LeftHandIndex1') === null && sourceBoneToRole('Armature') === null
  && sourceBoneToRole('mixamorig:LeftHandIndex1') === null);
check('sourceBoneToRole: Mixamo names WITHOUT colon (mixamorigHips, thieulam-style) map too',
  sourceBoneToRole('mixamorigHips') === 'hips' && sourceBoneToRole('mixamorigLeftArm') === 'upperArmL'
  && sourceBoneToRole('mixamorigChest') === 'chest' && sourceBoneToRole('mixamorigRoot') === null
  && sourceBoneToRole('mixamorigHeadTop_End') === null);
const noColonMap = autoMap(['mixamorigHips', 'mixamorigSpine', 'mixamorigChest', 'mixamorigNeck', 'mixamorigHead',
  'mixamorigLeftArm', 'mixamorigRightArm', 'mixamorigLeftUpLeg', 'mixamorigRightUpLeg']);
check('autoMap: Mixamo names WITHOUT colon map (thieulam-style)',
  noColonMap.map.hips === 'mixamorigHips' && noColonMap.map.spine === 'mixamorigSpine'
  && noColonMap.map.chest === 'mixamorigChest' && noColonMap.mapped === 9,
  `mapped ${noColonMap.mapped}`);

// ---------- 2. quaternion / Euler round-trip + axis combining ----------
let rtOk = true;
for (const e of [[30, 45, 60], [-20, 10, 70], [0, 0, 120], [45, -30, 0], [5, 5, 5]]) {
  const back = quatToEulerXYZ(eulerToQuatXYZ(e));
  if (!near(back[0], e[0], 0.01) || !near(back[1], e[1], 0.01) || !near(back[2], e[2], 0.01)) rtOk = false;
}
check('quatToEulerXYZ(eulerToQuatXYZ(e)) round-trips', rtOk);
const combined = combineAxisTracksToQuats([
  { bone: 'armR', axis: 'z', unit: 'deg', times: [0, 1, 2], values: [0, 120, 0] },
  { bone: 'armR', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 15, 0] },
  { bone: 'spine', axis: 'y', unit: 'deg', times: [0, 1], values: [0, 25] },
]);
check('combineAxisTracksToQuats: one track per bone, no duplicates',
  combined.length === 2 && new Set(combined.map((c) => c.bone)).size === 2,
  combined.map((c) => `${c.bone}:${c.times.length}kf`).join(' '));
const armR = combined.find((c) => c.bone === 'armR');
const expected = eulerToQuatXYZ([15, 0, 120]);
check('combineAxisTracksToQuats: wave-style armR (x 15 + z 120) combines to one quat',
  armR && near(armR.quats[4], expected[0], 1e-6) && near(armR.quats[5], expected[1], 1e-6)
  && near(armR.quats[6], expected[2], 1e-6) && near(armR.quats[7], expected[3], 1e-6),
  armR ? `q@[1]=[${armR.quats.slice(4, 8).map((v) => v.toFixed(4)).join(',')}]` : 'missing');
check('combineAxisTracksToQuats: all output quats are unit length',
  combined.every((c) => {
    for (let i = 0; i < c.quats.length; i += 4) {
      const l = Math.hypot(c.quats[i], c.quats[i + 1], c.quats[i + 2], c.quats[i + 3]);
      if (Math.abs(l - 1) > 1e-9) return false;
    }
    return true;
  }));
check('combineAxisTracksToQuats: unit-m (hips bob) tracks are skipped',
  combineAxisTracksToQuats([{ bone: 'hips', axis: 'y', unit: 'm', times: [0, 1], values: [0, 0.05] }]).length === 0);

// ---------- 3. synthetic Mixamo-style import ----------
const restPose = {};
for (const b of riggedBones) restPose[b] = { quaternion: [0, 0, 0, 1], position: [0, 0, 0] };
restPose.Hips.position = [0, 0.48, 0];
const synthParsed = {
  fileName: 'XBot-Mixamo.fbx',
  restPose,
  sourceBones: riggedBones,
  animations: [
    {
      name: 'Idle',
      duration: 2,
      tracks: [
        quatTrack('mixamorig:Hips.quaternion', [[0, 0, 0, 0], [1, 0, 45, 0], [2, 0, 0, 0]]),
        { name: 'mixamorig:Hips.position', times: [0, 1, 2], values: [0, 0.48, 0, 0, 0.58, 0, 0, 0.48, 0] },
        quatTrack('mixamorig:Spine.quaternion', [[0, 0, 0, 0], [1, 20, 0, 0], [2, 0, 0, 0]]),
        quatTrack('mixamorig:Spine1.quaternion', [[0, 0, 0, 0], [1, 10, 0, 0], [2, 0, 0, 0]]),
        quatTrack('mixamorig:LeftArm.quaternion', [[0, 0, 0, 0], [1, 0, 0, 45], [2, 0, 0, 0]]),
        quatTrack('mixamorig:RightArm.quaternion', [[0, 0, 0, 0], [1, 30, 0, 0], [2, 0, 0, 0]]),
        quatTrack('mixamorig:LeftUpLeg.quaternion', [[0, 0, 0, 0], [1, 30, 0, 0], [2, 0, 0, 0]]),
        quatTrack('mixamorig:RightUpLeg.quaternion', [[0, 0, 0, 0], [1, 30, 0, 0], [2, 0, 0, 0]]),
        quatTrack('mixamorig:Head.quaternion', [[0, 0, 0, 0], [1, 0, 15, 0], [2, 0, 0, 0]]),
        quatTrack('mixamorig:LeftHandIndex1.quaternion', [[0, 0, 0, 0], [1, 10, 0, 0], [2, 0, 0, 0]]),
        { name: 'mixamorig:Hips.scale', times: [0, 1, 2], values: [1, 1, 1, 1, 1, 1, 1, 1, 1] },
        { name: 'Armature.position', times: [0, 1, 2], values: [0, 0, 0, 0, 0, 0, 0, 0, 0] },
      ],
    },
    {
      // Two quaternion tracks for the SAME bone (old exporter wrote one
      // channel per Euler axis) must merge into one rotation, not double it.
      name: 'MergeTest',
      duration: 1,
      tracks: [
        quatTrack('mixamorig:RightArm.quaternion', [[0, 0, 0, 0], [1, 30, 0, 0]]),
        quatTrack('mixamorig:RightArm.quaternion', [[0, 0, 0, 0], [1, 0, 20, 0]]),
        quatTrack('mixamorig:Hips.quaternion', [[0, 0, 0, 0], [1, 0, 0, 0]]),
      ],
    },
  ],
};
const synth = importMocap(synthParsed, { targetMapping: riggedMapping.map });
check('synthetic import: 2 animations in, 2 clips out, 0 failed',
  synth.totalAnimations === 2 && synth.imported === 2 && synth.failed.length === 0,
  `total ${synth.totalAnimations} imported ${synth.imported}`);
const idle = synth.clips[0];
check('synthetic Idle: id/name/duration/fps/frames',
  idle.id === 'mocap-xbot-mixamo-idle' && idle.name === 'Idle' && idle.duration === 2
  && idle.fps === 1 && idle.frames === 3,
  `id=${idle.id} fps=${idle.fps} frames=${idle.frames}`);
check('synthetic Idle: kind mocap, not procedural, source file + 21 source joints',
  idle.kind === 'mocap' && idle.procedural === false && idle.mocap === true
  && idle.sourceFile === 'XBot-Mixamo.fbx' && idle.sourceJointCount === 21);
check('synthetic Idle: 22 tracks (7 keys x 3 axes + hips bob)',
  idle.tracks.length === 22, idle.tracks.map((t) => `${t.bone}.${t.axis}`).join(' '));
check('synthetic Idle: spine chain composes (Spine 20 + Spine1 10 = 30 deg X at t=1)',
  near(trackAt(idle, 'spine', 'x', 1), 30), `spine.x@1=${trackAt(idle, 'spine', 'x', 1)}`);
check('synthetic Idle: armL Z 45, hips rot Y 45, head Y 15, legL X 30 at t=1',
  near(trackAt(idle, 'armL', 'z', 1), 45) && near(trackAt(idle, 'hips', 'y', 1), 45)
  && near(trackAt(idle, 'head', 'y', 1), 15) && near(trackAt(idle, 'legL', 'x', 1), 30),
  `armL.z=${trackAt(idle, 'armL', 'z', 1)} hips.y=${trackAt(idle, 'hips', 'y', 1)} head.y=${trackAt(idle, 'head', 'y', 1)} legL.x=${trackAt(idle, 'legL', 'x', 1)}`);
const hipsBob = idle.tracks.find((t) => t.bone === 'hips' && t.unit === 'm');
check('synthetic Idle: hips bob is relative to rest Y [0, 0.1, 0]',
  hipsBob && hipsBob.axis === 'y' && near(hipsBob.values[1], 0.1, 0.001) && near(hipsBob.values[0], 0, 0.001),
  hipsBob ? JSON.stringify(hipsBob.values) : 'missing');
check('synthetic Idle: root motion detected (dy 0.1 m)',
  idle.rootMotion === true && near(idle.rootMotionDisp.y, 0.1, 0.001), JSON.stringify(idle.rootMotionDisp));
check('synthetic Idle: mappedRoles are the 7 keys\' roles',
  JSON.stringify([...idle.mappedRoles].sort()) === JSON.stringify(['head', 'hips', 'spine', 'thighL', 'thighR', 'upperArmL', 'upperArmR']),
  idle.mappedRoles.join(','));
check('synthetic Idle: unmappedRoles are spine2/chest/upperChest (no such bones in the source)',
  JSON.stringify([...idle.unmappedRoles].sort()) === JSON.stringify(['chest', 'spine2', 'upperChest']),
  idle.unmappedRoles.join(','));
check('synthetic Idle: unmapped source bones list finger + armature nodes',
  idle.unmappedSourceBones.includes('LeftHandIndex1') && idle.unmappedSourceBones.includes('Armature'),
  idle.unmappedSourceBones.join(','));
check('synthetic Idle: source mapping is the real 19/23',
  idle.sourceMapping.mapped === 19 && near(idle.sourceMapping.coverage, 19 / 23, 0.001),
  `${idle.sourceMapping.mapped}/23`);
check('synthetic Idle: stats 12 source tracks, 9 used, 3 ignored, no rest-missing warnings',
  idle.stats.sourceTracks === 12 && idle.stats.usedTracks === 9 && idle.stats.ignoredTracks === 3
  && !idle.warnings.some((w) => w.code === 'rest-missing'),
  JSON.stringify(idle.stats));
check('synthetic Idle: targetBones bind to REAL joint names from the file',
  idle.targetBones.hips === 'Hips' && idle.targetBones.spine === null
  && idle.targetBones.armL === 'LeftArm' && idle.targetBones.armR === 'RightArm'
  && idle.targetBones.legL === 'LeftUpLeg' && idle.targetBones.legR === 'RightUpLeg'
  && idle.targetBones.head === 'Head',
  JSON.stringify(idle.targetBones));
check('synthetic Idle: every non-null targetBone is a real joint in the file',
  Object.values(idle.targetBones).filter(Boolean).every((b) => riggedBones.includes(b)));
const mergeClip = synth.clips[1];
check('MergeTest: duplicate RightArm tracks merge to x 30 + y 20 (not doubled)',
  near(trackAt(mergeClip, 'armR', 'x', 1), 30) && near(trackAt(mergeClip, 'armR', 'y', 1), 20),
  `armR.x=${trackAt(mergeClip, 'armR', 'x', 1)} armR.y=${trackAt(mergeClip, 'armR', 'y', 1)}`);
check('MergeTest: duplicate-bone-track warning recorded, no rest-missing (rest pose found under plain names)',
  mergeClip.warnings.some((w) => w.code === 'duplicate-bone-track')
  && !mergeClip.warnings.some((w) => w.code === 'rest-missing'),
  mergeClip.warnings.map((w) => w.code).join(','));

// ---------- 4. real GLB import (nv2_Retarget_AttackMelee.glb) ----------
function glbToParsed(filePath) {
  const g = parseGLB(filePath);
  const sourceBones = g.json.skins[0].joints.map((ji) => g.json.nodes[ji].name);
  const restPose = {};
  for (const nd of g.json.nodes) {
    if (!nd.name) continue;
    restPose[nd.name] = {
      quaternion: nd.rotation || [0, 0, 0, 1],
      position: nd.translation || [0, 0, 0],
    };
  }
  const pathToProp = { rotation: 'quaternion', translation: 'position', scale: 'scale' };
  const animations = (g.json.animations || []).map((a) => {
    let duration = 0;
    const tracks = a.channels.map((c) => {
      const s = a.samplers[c.sampler];
      const times = readAccessor(g, s.input);
      const values = readAccessor(g, s.output);
      duration = Math.max(duration, times.data[times.count - 1]);
      return {
        name: `${g.json.nodes[c.target.node].name}.${pathToProp[c.target.path] || c.target.path}`,
        times: Array.from(times.data),
        values: Array.from(values.data),
      };
    });
    return { name: a.name, duration, tracks };
  });
  return { fileName: path.basename(filePath), restPose, sourceBones, animations };
}
const realParsed = glbToParsed(path.join(NV2, 'nv2_Retarget_AttackMelee.glb'));
check('real GLB: 5 animations parsed (Attack Melee pack)',
  realParsed.animations.length === 5, realParsed.animations.map((a) => a.name).join(', '));
check('real GLB: anim0 has 22 channels, max time 1.3667 s',
  realParsed.animations[0].tracks.length === 22 && near(realParsed.animations[0].duration, 1.3667, 0.001),
  `tracks ${realParsed.animations[0].tracks.length} duration ${realParsed.animations[0].duration}`);
const real = importMocap(realParsed, { targetMapping: riggedMapping.map });
check('real GLB import: 5 clips, 0 failed, all mappable',
  real.totalAnimations === 5 && real.imported === 5 && real.failed.length === 0);
const realClip = real.clips[0];
check('real GLB clip0: name/duration match the GLB animation',
  realClip.name === 'Primary_Melee_A_Slow' && near(realClip.duration, 1.3667, 0.001),
  `${realClip.name} ${realClip.duration}s`);
check('real GLB clip0: has rotation tracks on the 7 keys + hips bob',
  realClip.tracks.length >= 10 && realClip.tracks.some((t) => t.bone === 'hips' && t.unit === 'm')
  && ['spine', 'armL', 'armR', 'legL', 'legR'].every((k) => realClip.tracks.some((t) => t.bone === k)),
  `${realClip.tracks.length} tracks, roles: ${[...new Set(realClip.tracks.map((t) => t.bone))].join(',')}`);
const maxAbs = Math.max(0, ...realClip.tracks.filter((t) => t.unit !== 'm').flatMap((t) => t.values.map(Math.abs)));
check('real GLB clip0: all rotation values sane (< 180 deg), spine chain composed',
  maxAbs > 0 && maxAbs < 180, `max |angle| = ${maxAbs.toFixed(1)} deg`);
check('real GLB clip0: source mapping is 21/23 (this skeleton has Chest, no Spine1/Spine2), mapped roles include hips/spine/chest/arms/legs',
  realClip.sourceMapping.mapped === 21 && near(realClip.sourceMapping.coverage, 21 / 23, 0.001)
  && ['hips', 'spine', 'chest', 'upperArmL', 'upperArmR', 'thighL', 'thighR'].every((r) => realClip.mappedRoles.includes(r))
  && JSON.stringify([...realClip.unmappedRoles].sort()) === JSON.stringify(['spine2', 'upperChest']),
  `mapped ${realClip.sourceMapping.mapped}/23 roles ${realClip.mappedRoles.join(',')} unmapped ${realClip.unmappedRoles.join(',')}`);
const realCombined = combineAxisTracksToQuats(realClip.tracks);
check('real GLB clip0: combined export tracks have one quat track per bone, all unit length',
  new Set(realCombined.map((c) => c.bone)).size === realCombined.length
  && realCombined.every((c) => {
    for (let i = 0; i < c.quats.length; i += 4) {
      if (Math.abs(Math.hypot(c.quats[i], c.quats[i + 1], c.quats[i + 2], c.quats[i + 3]) - 1) > 1e-9) return false;
    }
    return true;
  }), realCombined.map((c) => c.bone).join(','));

// ---------- 5. retarget validation (existing gate, not loosened) ----------
const failRes = generateRetarget([idle], {
  coverage: riggedMapping.coverage, rigUsable: true, mapping: riggedMapping,
  testRigScore: 75, rigAccepted: false,
});
check('retarget on 21-bone target: mocap clip FAILs honestly (Spine ambiguous + Chest missing)',
  failRes[0].status === 'FAIL', failRes[0].status);
const failApply = applySelected(failRes, { confirmedReview: true });
check('retarget FAIL cannot be applied even with review confirmed',
  failApply.applied.length === 0 && failApply.blocked.length === 1, JSON.stringify(failApply.blocked[0] || {}));
const readyRes = generateRetarget([idle], {
  coverage: rig64Mapping.coverage, rigUsable: true, mapping: rig64Mapping,
  testRigScore: 83, rigAccepted: false,
});
check('retarget on 23/23 target (Standard 64, Test Rig 83): mocap clip is Ready',
  readyRes[0].status === 'Ready', readyRes[0].status);
const readyApply = applySelected(readyRes, { confirmedReview: false });
check('retarget Ready applies without review confirmation',
  readyApply.applied.length === 1 && readyApply.applied[0] === idle.id);

// ---------- 6. edge cases ----------
const edge = importMocap({
  fileName: 'weird.fbx',
  restPose: {},
  sourceBones: riggedBones,
  animations: [
    { name: 'Empty', duration: 0, tracks: [] },
    { name: 'Weird', duration: 1, tracks: [{ name: 'Armature.position', times: [0, 1], values: [0, 0, 0, 0, 0, 0] }] },
    {
      name: 'RootXZ', duration: 1,
      tracks: [
        quatTrack('mixamorig:Hips.quaternion', [[0, 0, 0, 0], [1, 0, 0, 0]]),
        { name: 'mixamorig:Hips.position', times: [0, 1], values: [0, 0.48, 0, 0.5, 0.48, 0] },
      ],
    },
  ],
}, { targetMapping: riggedMapping.map });
check('edge: empty animation is listed, not mappable, warning no-tracks',
  edge.clips[0].mappable === false && edge.clips[0].warnings.some((w) => w.code === 'no-tracks'));
check('edge: unmappable animation is listed, not mappable, warning no-mappable-bones',
  edge.clips[1].mappable === false && edge.clips[1].warnings.some((w) => w.code === 'no-mappable-bones'));
check('edge: failed list counts the 2 non-mappable animations',
  edge.failed.length === 2 && edge.imported === 1, `imported ${edge.imported} failed ${edge.failed.length}`);
check('edge: horizontal root motion warns root-motion-xz and is recorded, not played',
  edge.clips[2].rootMotion === true && near(edge.clips[2].rootMotionDisp.x, 0.5, 0.001)
  && edge.clips[2].warnings.some((w) => w.code === 'root-motion-xz')
  && !edge.clips[2].tracks.some((t) => t.unit === 'm' && t.axis !== 'y'),
  JSON.stringify(edge.clips[2].rootMotionDisp));
const again = importMocap(synthParsed, { targetMapping: riggedMapping.map, existingIds: synth.clips.map((c) => c.id) });
check('edge: importing the same file twice dedupes clip ids (-2 suffix)',
  again.clips[0].id === 'mocap-xbot-mixamo-idle-2' && again.clips[1].id === 'mocap-xbot-mixamo-mergetest-2',
  `${again.clips[0].id}, ${again.clips[1].id}`);

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  riggedBones,
  riggedMapping: { mapped: riggedMapping.mapped, total: riggedMapping.total, coverage: riggedMapping.coverage },
  rig64Mapping: { mapped: rig64Mapping.mapped, total: rig64Mapping.total, coverage: rig64Mapping.coverage },
  synthetic: { imported: synth.imported, clips: synth.clips.map((c) => ({ id: c.id, tracks: c.tracks.length, mappedRoles: c.mappedRoles, rootMotion: c.rootMotion })) },
  realGLB: { imported: real.imported, clips: real.clips.map((c) => ({ id: c.id, name: c.name, duration: c.duration, tracks: c.tracks.length, mappedRoles: c.mappedRoles })) },
  retarget: { on21Bone: failRes[0].status, on64Bone: readyRes[0].status },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
