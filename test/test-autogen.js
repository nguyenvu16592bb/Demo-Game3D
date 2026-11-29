// test-autogen.js — Auto Gen (js/rig-autogen.js) on the real nv2 files.
// (a) file3 NeckFix + generated Standard 64 (nearest-bone baseline 83/100,
//     13/14 poses, squat fails, 9 joints outside the mesh).
// (b) file2 Rigged + imported 21-bone Mixamo rig (real skin baseline 75/100,
//     13/14 poses, squat fails, stretch max 28.3x).
// Asserts the rig improves (score/poses/joints-inside/symmetry), the 12
// animation states deform less, joint count + names are preserved, and the
// module's reported numbers match an independent re-measurement. The target
// is score >= 70 AND poses >= 13/14 (`reached`); 14/14 (`fullPass`) is the
// real goal and is REPORTED, not lowered to pass — if it is not reached
// the test still passes but the JSON + console say so plainly.
// Also: synthetic region-skin + region-classification unit checks, and
// procedural-clip peak-frame stretch for the 7 states that have a distinct
// procedural kind (idle/walk/run/attack/jump/wave/bow). Peak frames are
// measured with world-axis role rotations (same convention as the Test Rig
// poses); the viewer applies them as bone-local Euler angles, so the clip
// numbers are a deformation estimate, not the viewer's exact pose.
// Run: node test/test-autogen.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-autogen.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig, checkNeckHeadGeometry } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { getClip, generateProceduralClip } from '../js/packs.js';
import { measureTestRig, buildSamples, poseSamples, neighborRatiosGrid, resolveBone } from '../js/testrig-measure.js';
import { scoreTestRig } from '../js/testrig.js';
import {
  autoGenRig, measureRig, measureStatePoses, measureClipPeak, STATE_POSES,
  classifyRegions, regionSkin, weightForFromSkin, weightForFromSegments,
} from '../js/rig-autogen.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-autogen.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- GLB -> autogen input (same assembly as test-nv2.js) ----------
function loadFile(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const positions = [];
  const indices = [];
  const skinJoints = [];
  const skinWeights = [];
  let hasSkin = false;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    for (const prim of gltf.json.meshes[node.mesh].primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const off = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        const p = applyMat(worlds[ni], [pos.data[i*3], pos.data[i*3+1], pos.data[i*3+2]]);
        positions.push(p[0], p[1], p[2]);
      }
      if (prim.indices !== undefined) {
        const idx = readAccessor(gltf, prim.indices);
        for (let i = 0; i < idx.count; i++) indices.push(off + idx.data[i]);
      }
      const j = prim.attributes.JOINTS_0 !== undefined ? readAccessor(gltf, prim.attributes.JOINTS_0) : null;
      const w = prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(gltf, prim.attributes.WEIGHTS_0) : null;
      if (j && w) {
        hasSkin = true;
        for (let vi = 0; vi < w.count; vi++) for (let k = 0; k < 4; k++) {
          skinJoints.push(j.data[vi*4+k]); skinWeights.push(w.data[vi*4+k]);
        }
      } else {
        for (let vi = 0; vi < pos.count; vi++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); }
      }
    }
  }
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) { minY = Math.min(minY, positions[i]); maxY = Math.max(maxY, positions[i]); }
  return { gltf, worlds, positions, indices, skinJoints, skinWeights, hasSkin, height: maxY - minY, feetMinY: minY };
}

// ---------- procedural clip peak-frame stretch ----------
// Peak frame = the frame with the largest total |rotation| across tracks.
// Rotations are applied as world-axis role rotations (Test Rig pose
// convention); hips translations (unit 'm') are skipped — the pose check is
// rotation-only. Returns {p95, max, passed} or null (no rotatable tracks).
// (measureClipPeak lives in js/rig-autogen.js, promoted from this harness
// for the M4 deformation check; the harness imports it, it is not copied.)

// States with a distinct procedural kind in js/packs.js (the other 5 states
// — slash/thrust/jab/cross/hook-uppercut — have no separate kind in the
// clone's packs; they are measured by STATE_POSES role rotations only).
const CLIP_STATES = [
  { state: 'idle', clip: { id: 'idle', kind: 'idle', duration: 2 } },
  { state: 'walk', clip: { id: 'walk', kind: 'walk', duration: 1.5 } },
  { state: 'run', clip: { id: 'run', kind: 'run', duration: 1 } },
  { state: 'attack', clip: getClip('attack-melee', 'Primary_Melee_A_Slow') },
  { state: 'jump', clip: { id: 'jump', kind: 'jump', duration: 1 } },
  { state: 'wave', clip: getClip('motifect-daily', 'wave_hello') },
  { state: 'bow', clip: getClip('motifect-daily', 'bow_greeting') },
];

// ---------- synthetic unit checks (no GLB needed) ----------
check('STATE_POSES has exactly 12 states', STATE_POSES.length === 12, STATE_POSES.map((s) => s.id).join(','));
check('STATE_POSES ids match the user list',
  ['idle', 'run', 'attack', 'walk', 'jump', 'wave', 'bow', 'slash', 'thrust', 'jab', 'cross', 'hook-uppercut-combo']
    .every((id) => STATE_POSES.some((s) => s.id === id)));
const mixamoJoints = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase']
  .map((name) => ({ name, parent: null, position: [0, 0.5, 0] }));
const mixamoRegions = classifyRegions(mixamoJoints, autoMap(mixamoJoints.map((j) => j.name)).map);
check('classifyRegions: Mixamo arm/leg/spine/head',
  mixamoRegions.LeftArm === 'armL' && mixamoRegions.RightForeArm === 'armR'
  && mixamoRegions.LeftUpLeg === 'legL' && mixamoRegions.RightFoot === 'legR'
  && mixamoRegions.Spine === 'torso' && mixamoRegions.Head === 'head' && mixamoRegions.Hips === 'torso',
  JSON.stringify(mixamoRegions));
const rig64 = generateRig('standard64', 1.0);
const rig64Regions = classifyRegions(rig64.joints, autoMap(rig64.joints.map((j) => j.name)).map);
check('classifyRegions: Standard 64 twists/fingers inherit the limb',
  rig64Regions.UpperArmTwist_L === 'armL' && rig64Regions.ThighTwist_R === 'legR'
  && rig64Regions.Index01_L === 'armL' && rig64Regions.Toe_L === 'legL'
  && rig64Regions.Neck01 === 'head' && rig64Regions.Chest === 'torso');
// Robe rule on a tiny synthetic mesh (no indices -> no smoothing, deterministic):
// a vertex between the legs, below the hips, must get Hips weight 1.0.
const synthJoints = [
  { name: 'Hips', parent: null, position: [0, 0.52, 0] },
  { name: 'Spine', parent: 'Hips', position: [0, 0.62, 0] },
  { name: 'Neck', parent: 'Spine', position: [0, 0.80, 0] },
  { name: 'Head', parent: 'Neck', position: [0, 0.90, 0] },
  { name: 'LeftArm', parent: 'Spine', position: [0.16, 0.76, 0] },
  { name: 'LeftForeArm', parent: 'LeftArm', position: [0.20, 0.63, 0] },
  { name: 'RightArm', parent: 'Spine', position: [-0.16, 0.76, 0] },
  { name: 'LeftUpLeg', parent: 'Hips', position: [0.06, 0.50, 0] },
  { name: 'LeftLeg', parent: 'LeftUpLeg', position: [0.07, 0.28, 0] },
  { name: 'RightUpLeg', parent: 'Hips', position: [-0.06, 0.50, 0] },
  { name: 'RightLeg', parent: 'RightUpLeg', position: [-0.07, 0.28, 0] },
];
const synthMap = autoMap(synthJoints.map((j) => j.name)).map;
// verts: robe panel (0, 0.35, 0), left thigh (0.065, 0.40, 0), left forearm (0.20, 0.66, 0), head (0, 0.92, 0)
const synthPos = [0, 0.35, 0, 0.065, 0.40, 0, 0.20, 0.66, 0, 0, 0.92, 0];
const synthSkin = regionSkin(synthPos, null, synthJoints, synthMap, 1.0);
const synthNames = synthSkin.jointNames;
const domBone = (vi) => {
  let best = -1, bw = 0;
  for (let k = 0; k < 4; k++) if (synthSkin.skinWeights[vi*4+k] > bw) { bw = synthSkin.skinWeights[vi*4+k]; best = synthSkin.skinJoints[vi*4+k]; }
  return { bone: synthNames[best], w: bw };
};
check('regionSkin: robe-panel vertex gets Hips only',
  domBone(0).bone === 'Hips' && domBone(0).w === 1, JSON.stringify(domBone(0)));
check('regionSkin: thigh vertex gets a leg bone, forearm vertex an arm bone',
  (domBone(1).bone === 'LeftUpLeg' || domBone(1).bone === 'LeftLeg')
  && (domBone(2).bone === 'LeftArm' || domBone(2).bone === 'LeftForeArm'),
  `thigh->${domBone(1).bone} forearm->${domBone(2).bone}`);
check('regionSkin: head vertex gets Head',
  domBone(3).bone === 'Head', JSON.stringify(domBone(3)));
check('regionSkin: all weights sum to 1',
  [0, 1, 2, 3].every((vi) => {
    let s = 0;
    for (let k = 0; k < 4; k++) s += synthSkin.skinWeights[vi*4+k];
    return Math.abs(s - 1) < 1e-9;
  }));

// ---------- real files ----------
const results = {};
for (const [key, file, gen] of [
  ['file2', 'nhanvat2_Rigged.glb', false],
  ['file3', 'nhanvat2_NeckFix.glb', true],
]) {
  console.log(`\n=== ${key}: ${file} ===`);
  const an = loadFile(path.join(NV2, file));
  const posTriples = [];
  for (let i = 0; i < an.positions.length; i += 3) posTriples.push([an.positions[i], an.positions[i+1], an.positions[i+2]]);
  const neck = checkNeckHeadGeometry(posTriples, an.height);
  let joints, jointPositions, segments = null, skinJoints = null, skinWeights = null, jointNames;
  if (gen) {
    const rig = generateRig('standard64', an.height);
    joints = rig.joints;
    jointPositions = {};
    rig.joints.forEach((j) => { jointPositions[j.name] = j.position; });
    segments = rig.joints.filter((j) => j.parent && jointPositions[j.parent])
      .map((j) => ({ a: jointPositions[j.parent], b: j.position, joint: j.name }));
    jointNames = rig.joints.map((j) => j.name);
  } else {
    const skin = an.gltf.json.skins[0];
    jointNames = skin.joints.map((ji) => an.gltf.json.nodes[ji].name);
    jointPositions = {};
    for (const ji of skin.joints) { const w = an.worlds[ji]; jointPositions[an.gltf.json.nodes[ji].name] = [w[12], w[13], w[14]]; }
    joints = jointNames.map((name) => {
      const node = an.gltf.json.nodes.find((nd) => nd.name === name);
      const parentNode = an.gltf.json.nodes.find((nd) => (nd.children || []).includes(an.gltf.json.nodes.indexOf(node)));
      return { name, parent: parentNode ? parentNode.name : null, position: jointPositions[name] };
    });
    skinJoints = an.skinJoints; skinWeights = an.skinWeights;
  }
  const mapping = autoMap(jointNames);
  const input = {
    positions: an.positions, indices: an.indices,
    joints, skinJoints, skinWeights, jointNames, segments,
    height: an.height, feetMinY: an.feetMinY,
    neckVertsNear: neck.neck.max, headVertsNear: neck.head.max,
    mapping: mapping.map,
  };
  // Baseline (independent re-measurement, not the module's own number).
  const base = measureRig(input);
  const baseWeightFor = skinJoints
    ? weightForFromSkin(skinJoints, skinWeights, jointNames)
    : weightForFromSegments(an.positions, segments);
  const baseStates = measureStatePoses(an.positions, baseWeightFor, jointPositions, mapping.map);
  const baseClips = {};
  for (const cs of CLIP_STATES) {
    const pc = generateProceduralClip(cs.clip);
    baseClips[cs.state] = measureClipPeak(an.positions, baseWeightFor, jointPositions, mapping.map, pc);
  }
  console.log(`  baseline: ${base.score}/100 poses ${base.poses}/14 states ${baseStates.passed}/12 inside ${base.m.jointsInsideDetail.inside}/${base.m.jointsInsideDetail.total} sym ${base.m.symmetryDiff} squat p95 ${base.m.poseChecks.results.find((r) => r.id === 'squat')?.p95?.toFixed(2)}`);

  const t0 = Date.now();
  const res = autoGenRig(input);
  const ms = Date.now() - t0;
  // Independent re-measurement of the module's output (do not trust its own numbers).
  const afterInput = { ...input, joints: res.joints, skinJoints: res.skinJoints, skinWeights: res.skinWeights, segments: null };
  const after = measureRig(afterInput);
  const afterPos = {};
  res.joints.forEach((j) => { afterPos[j.name] = j.position; });
  const afterWeightFor = weightForFromSkin(res.skinJoints, res.skinWeights, res.jointNames);
  const afterStates = measureStatePoses(an.positions, afterWeightFor, afterPos, mapping.map);
  const afterClips = {};
  for (const cs of CLIP_STATES) {
    const pc = generateProceduralClip(cs.clip);
    afterClips[cs.state] = measureClipPeak(an.positions, afterWeightFor, afterPos, mapping.map, pc);
  }
  const squatBefore = base.m.poseChecks.results.find((r) => r.id === 'squat');
  const squatAfter = after.m.poseChecks.results.find((r) => r.id === 'squat');
  console.log(`  autogen (${ms} ms, ${res.rounds.length} rounds): ${res.before.score} -> ${res.after.score}/100 poses ${res.before.poses} -> ${res.after.poses}/14 states ${baseStates.passed} -> ${afterStates.passed}/12 inside ${after.m.jointsInsideDetail.inside}/${after.m.jointsInsideDetail.total} squat p95 ${squatBefore?.p95?.toFixed(2)} -> ${squatAfter?.p95?.toFixed(2)} fullPass=${res.fullPass}`);
  console.log(`  fixes: ${res.fixes.map((f) => `${f.type}${f.count ? ` x${f.count}` : ''}${f.joints ? ` (${f.joints.slice(0, 4).join(',')}${f.joints.length > 4 ? '…' : ''})` : ''}`).join('; ')}`);
  console.log(`  remaining: poses [${res.remaining.poses.join(', ')}] tests [${res.remaining.tests.join(', ')}]`);

  check(`${key}: joint count + names preserved exactly`,
    res.joints.length === joints.length && res.joints.every((j, i) => j.name === joints[i].name),
    `${res.joints.length} joints`);
  check(`${key}: module-reported after-score matches independent re-measurement`,
    res.after.score === after.score && res.after.poses === after.poses,
    `module ${res.after.score}/${res.after.poses} vs re-measured ${after.score}/${after.poses}`);
  check(`${key}: score stays >= 70 and drops at most 5 (poses come first — a small score dip for +1 passed pose is accepted)`,
    after.score >= 70 && after.score >= base.score - 5, `${base.score} -> ${after.score}`);
  check(`${key}: poses do not get worse`, after.poses >= base.poses, `${base.poses} -> ${after.poses}`);
  check(`${key}: squat p95 improves (the deforming pose)`,
    squatAfter.p95 != null && squatBefore.p95 != null && squatAfter.p95 < squatBefore.p95,
    `${squatBefore?.p95?.toFixed(2)} -> ${squatAfter?.p95?.toFixed(2)}`);
  check(`${key}: joints-inside does not get worse`,
    after.m.jointsInsideDetail.inside >= base.m.jointsInsideDetail.inside,
    `${base.m.jointsInsideDetail.inside} -> ${after.m.jointsInsideDetail.inside}/${after.m.jointsInsideDetail.total}`);
  check(`${key}: symmetry does not get worse`,
    (after.m.symmetryDiff || 0) <= (base.m.symmetryDiff || 0) + 1e-9,
    `${base.m.symmetryDiff} -> ${after.m.symmetryDiff}`);
  check(`${key}: 12-state pass count does not get worse`,
    afterStates.passed >= baseStates.passed, `${baseStates.passed} -> ${afterStates.passed}/12`);
  check(`${key}: reached target (score>=70 and poses>=13)`, res.reached === true,
    `score ${after.score}, poses ${after.poses}/14`);
  check(`${key}: at least one autogen round ran`, res.rounds.length >= 1, `${res.rounds.length} rounds`);
  check(`${key}: original rig kept for restore (same joint names)`,
    res.originalJoints.length === joints.length && res.originalJoints.every((j, i) => j.name === joints[i].name));
  // Full 14/14 is the real goal — REPORTED, not asserted (no threshold lowering).
  console.log(`  ${key}: fullPass (14/14, no deformation) = ${res.fullPass}${res.fullPass ? '' : ' — NOT reached, remaining: ' + res.remaining.poses.join(', ')}`);
  results[key] = {
    file, baseline: { score: base.score, poses: base.poses, states: baseStates, clips: baseClips,
      jointsInside: base.m.jointsInsideDetail, symmetry: base.m.symmetryDiff,
      stretch: { p95: base.m.stretchP95, max: base.m.stretchMax } },
    autogen: { ms, rounds: res.rounds, fixes: res.fixes, reached: res.reached, fullPass: res.fullPass,
      remaining: res.remaining },
    after: { score: after.score, poses: after.poses, states: afterStates, clips: afterClips,
      jointsInside: after.m.jointsInsideDetail, symmetry: after.m.symmetryDiff,
      stretch: { p95: after.m.stretchP95, max: after.m.stretchMax } },
  };
}

// ---------- keepScore (M6): a round is also kept when it improves an extra
// signal while the Test Rig does not regress ----------
// The perturbed rig (arms +30 cm out) scores the SAME on the Test Rig as
// the baseline (83 — the Test Rig does not measure joint placement), so
// the pull-back rounds are only rewarded by an extra signal. The keepScore
// here is the negative mean distance of the arm joints from their original
// positions (a stand-in for the M6 video-similarity mean error).
console.log('\n=== keepScore (M6) ===');
const ksFile = loadFile(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const ksTriples = [];
for (let i = 0; i < ksFile.positions.length; i += 3) ksTriples.push([ksFile.positions[i], ksFile.positions[i+1], ksFile.positions[i+2]]);
const ksNeck = checkNeckHeadGeometry(ksTriples, ksFile.height);
const ksRig = generateRig('standard64', ksFile.height);
const ksPos = {};
ksRig.joints.forEach((j) => { ksPos[j.name] = j.position; });
const ksSegments = ksRig.joints.filter((j) => j.parent && ksPos[j.parent]).map((j) => ({ a: ksPos[j.parent], b: j.position, joint: j.name }));
const ksMap = autoMap(ksRig.joints.map((j) => j.name));
const ksPerturbed = ksRig.joints.map((j) => /Arm|Hand|Clavicle/.test(j.name)
  ? { ...j, position: [j.position[0] + (j.position[0] >= 0 ? 0.30 : -0.30), j.position[1], j.position[2]] }
  : j);
const ksInput = {
  positions: ksFile.positions, indices: ksFile.indices,
  joints: ksPerturbed, skinJoints: null, skinWeights: null,
  jointNames: ksRig.joints.map((j) => j.name), segments: ksSegments,
  height: ksFile.height, feetMinY: ksFile.feetMinY,
  neckVertsNear: ksNeck.neck.max, headVertsNear: ksNeck.head.max,
  mapping: ksMap.map,
};
const armDist = (joints) => {
  let s = 0, n = 0;
  for (const j of joints) {
    if (!/Arm|Hand|Clavicle/.test(j.name)) continue;
    const o = ksPos[j.name];
    s += Math.hypot(j.position[0] - o[0], j.position[1] - o[1], j.position[2] - o[2]);
    n++;
  }
  return n ? s / n : 0;
};
const ksBase = measureRig(ksInput);
const ksNoKeep = autoGenRig(ksInput);
const ksKeep = autoGenRig(ksInput, { keepScore: (st) => -armDist(st.joints) });
console.log(`  keepScore: Test Rig ${ksBase.score} -> no-keep ${ksNoKeep.after.score} / keep ${ksKeep.after.score}; armDist ${armDist(ksPerturbed).toFixed(3)} -> no-keep ${armDist(ksNoKeep.joints).toFixed(3)} / keep ${armDist(ksKeep.joints).toFixed(3)}; rounds kept no-keep ${ksNoKeep.rounds.filter((r) => r.kept).length} / keep ${ksKeep.rounds.filter((r) => r.kept).length}`);
check('keepScore: with it, at least one round is kept and the arms move back toward the mesh',
  ksKeep.rounds.some((r) => r.kept) && armDist(ksKeep.joints) < armDist(ksPerturbed) - 0.01,
  `rounds kept ${ksKeep.rounds.filter((r) => r.kept).length}/${ksKeep.rounds.length}, armDist ${armDist(ksPerturbed).toFixed(3)} -> ${armDist(ksKeep.joints).toFixed(3)}`);
check('keepScore: without it the arms move back less (the Test Rig alone does not reward the pull)',
  armDist(ksKeep.joints) < armDist(ksNoKeep.joints) - 0.005,
  `no-keep ${armDist(ksNoKeep.joints).toFixed(3)} vs keep ${armDist(ksKeep.joints).toFixed(3)}`);
check('keepScore: the Test Rig does not regress while the arms are pulled back',
  ksKeep.after.score >= ksBase.score - 1 && ksKeep.after.poses >= ksBase.poses,
  `${ksBase.score}/${ksBase.poses} -> ${ksKeep.after.score}/${ksKeep.after.poses}`);

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
