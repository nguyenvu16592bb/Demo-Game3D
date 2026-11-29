// test-accurig.js — Part 3 (AccuRIG 5-step wizard, js/accurig-wizard.js)
// on the real nhanvat2_NeckFix.glb (read-only).
// Asserts: Step 1 checks (center line aligns the pelvis, T/A-pose
// heuristic on synthetic T vs hanging poses, facing estimate, symmetry);
// Step 2 drag + shoulder adjust; Step 3 two separate hand steps (right/left)
// with different finger counts; Step 4 Calibrate poses + offsets;
// Step 5 Save/Load Bone Definition round-trip, Mask Unused Bones excludes
// bones from the BVH export, and per-step validation.
// Run: node test/test-accurig.js (reads ~/workspace/nhanvat23/*.glb,
// read-only; writes test/test-accurig.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { getClip, generateProceduralClip } from '../js/packs.js';
import { computeBindPlan, moveJoint } from '../js/auto-rig-bind.js';
import { applyCalibrateOffset } from '../js/auto-rig-bind.js';
import {
  checkTPose, estimateFacing, pelvisCenterX, checkSymmetry,
  adjustShoulders, handChainForSide, canonicalHandJoints, replaceHandJoints,
  saveBoneDefinition, loadBoneDefinition, maskUnusedBones, clipUsedBones,
  validateWizardStep, WIZARD_STEPS,
} from '../js/accurig-core.js';
import { POSES } from '../js/testrig-measure.js';
import { procClipToBVHFrames, buildBVH } from '../js/bvh-export.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-accurig.json');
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
    bbox: { center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2], min: [minX, minY, minZ], max: [maxX, maxY, maxZ] } };
}
const neckFix = loadFile(path.join(NV2, 'nhanvat2_NeckFix.glb'));
const H = neckFix.height;
const offset = [neckFix.bbox.center[0], neckFix.bbox.min[1], neckFix.bbox.center[2]];
const rig = generateRig('standard64', H);
const worldJoints = rig.joints.map((j) => ({ ...j, position: [j.position[0] + offset[0], j.position[1] + offset[1], j.position[2] + offset[2]] }));
const mapping = autoMap(worldJoints.map((j) => j.name));

// ---------- Step 1: Load + Check Model ----------
{
  check('wizard has 5 steps (Load, Body, Hand, Calibrate, Motions)', WIZARD_STEPS.length === 5 && WIZARD_STEPS.map((s) => s.id).join(',') === 'load,body,hand,calibrate,motions');
  const flat = [];
  for (const p of neckFix.positions) flat.push(p[0], p[1], p[2]);
  const pelvisX = pelvisCenterX(flat, H);
  check('Step 1: center line aligns the pelvis (|pelvisX - bboxCenterX| < 0.01)', pelvisX !== null && Math.abs(pelvisX - neckFix.bbox.center[0]) < 0.01,
    `pelvisX ${pelvisX?.toFixed(4)}, bboxCenterX ${neckFix.bbox.center[0].toFixed(4)}`);
  const sym = checkSymmetry(flat, neckFix.bbox.center[0]);
  check('Step 1: NeckFix is symmetric (asymmetry < 0.1)', sym.ok && sym.asymmetry < 0.1, `asymmetry ${sym.asymmetry}, left ${sym.left} / right ${sym.right}`);
  const facing = estimateFacing(flat, H, neckFix.bbox.center[2]);
  check('Step 1: facing estimate returns +Z/-Z with confidence', (facing.facing === '+Z' || facing.facing === '-Z') && facing.confidence > 0.5,
    `${facing.facing} (confidence ${facing.confidence}, forward ${facing.forward} / backward ${facing.backward})`);
  const tpose = checkTPose(flat, H, neckFix.bbox.center[0]);
  check('Step 1: T/A-pose check runs on the real file (label + warning fields)', ['T', 'A', 'hanging', 'other'].includes(tpose.pose) && typeof tpose.warning === 'string',
    `pose ${tpose.pose}, angle ${tpose.armAngleDeg}, armVerts ${tpose.armVerts}`);
  // Synthetic T-pose vs hanging arms (the heuristic itself, not the mesh).
  const synth = (armY) => {
    const pts = [];
    for (let y = 0; y <= 1; y += 0.05) for (let x = -0.1; x <= 0.1; x += 0.05) pts.push([x, y, 0]);
    // Dense arms (x step 0.01, a thin y band) so the 20-vert threshold is met.
    for (let x = 0.15; x <= 0.4; x += 0.01) for (let dy = -0.02; dy <= 0.02; dy += 0.01) { pts.push([x, armY + dy, 0]); pts.push([-x, armY + dy, 0]); }
    return pts.flat();
  };
  const tRes = checkTPose(synth(0.78), 1.0, 0);
  check('Step 1: synthetic T-pose (arms horizontal at 0.78H) reads T', tRes.pose === 'T', `pose ${tRes.pose}, angle ${tRes.armAngleDeg}`);
  const hRes = checkTPose(synth(0.45), 1.0, 0);
  check('Step 1: synthetic hanging arms (0.45H, inside the band edge) do NOT read T', tRes.pose === 'T' && hRes.pose !== 'T', `hanging pose ${hRes.pose}`);
  const faceSynth = (() => {
    const pts = [];
    for (let i = 0; i < 200; i++) pts.push([(Math.random() - 0.5) * 0.2, Math.random() * 0.08, 0.05 + Math.random() * 0.15]); // toes forward +z
    for (let i = 0; i < 50; i++) pts.push([(Math.random() - 0.5) * 0.2, Math.random() * 0.08, -0.05 - Math.random() * 0.05]); // heel -z
    return pts.flat();
  })();
  const fSynth = estimateFacing(faceSynth, 1.0, 0);
  check('Step 1: synthetic forward toes read +Z', fSynth.facing === '+Z' && fSynth.confidence > 0.6, `${fSynth.facing} conf ${fSynth.confidence}`);
  results.step1 = { pelvisX, symmetry: sym, facing, tpose: { pose: tpose.pose, angle: tpose.armAngleDeg, armVerts: tpose.armVerts } };
}

// ---------- Step 2: Rig Body (drag + shoulders) ----------
{
  const clavBefore = worldJoints.find((j) => j.name === 'Clavicle_L').position;
  const moved = moveJoint(worldJoints, 'Clavicle_L', [clavBefore[0] + 0.03, clavBefore[1], clavBefore[2]], { mirror: true, centerX: offset[0] });
  const plan = computeBindPlan(moved.joints, [0, 0, 0]);
  const local = plan.bones.find((b) => b.name === 'Clavicle_L').local;
  const localBefore = computeBindPlan(worldJoints, [0, 0, 0]).bones.find((b) => b.name === 'Clavicle_L').local;
  check('Step 2: dragging Clavicle_L moves the joint AND its bind local', Math.abs(local[0] - localBefore[0] - 0.03) < 1e-9 && moved.mirrored === 'Clavicle_R');
  const wide = adjustShoulders(worldJoints, { width: 1.1, height: 0, slope: 0 }, offset[0]);
  const armLBefore = worldJoints.find((j) => j.name === 'UpperArm_L').position[0];
  const armLAfter = wide.joints.find((j) => j.name === 'UpperArm_L').position[0];
  check('Step 2: shoulders width 1.1x moves the arm outward', Math.abs((armLAfter - offset[0]) - (armLBefore - offset[0]) * 1.1) < 1e-9, `${armLBefore.toFixed(3)} -> ${armLAfter.toFixed(3)}`);
  const high = adjustShoulders(worldJoints, { width: 1, height: 0.02, slope: 0 }, offset[0]);
  check('Step 2: shoulders height +0.02 m lifts the arm chain', Math.abs(high.joints.find((j) => j.name === 'UpperArm_L').position[1] - (worldJoints.find((j) => j.name === 'UpperArm_L').position[1] + 0.02)) < 1e-9);
  const slope = adjustShoulders(worldJoints, { width: 1, height: 0, slope: 0.02 }, offset[0]);
  const lY = slope.joints.find((j) => j.name === 'UpperArm_L').position[1] - worldJoints.find((j) => j.name === 'UpperArm_L').position[1];
  const rY = slope.joints.find((j) => j.name === 'UpperArm_R').position[1] - worldJoints.find((j) => j.name === 'UpperArm_R').position[1];
  check('Step 2: shoulders slope tilts the line (left up, right down)', Math.abs(lY - 0.02) < 1e-9 && Math.abs(rY + 0.02) < 1e-9, `left ${lY.toFixed(3)}, right ${rY.toFixed(3)}`);
  const spineBefore = worldJoints.find((j) => j.name === 'Spine01').position;
  check('Step 2: shoulder adjust does NOT move the spine', wide.joints.find((j) => j.name === 'Spine01').position.every((v, i) => Math.abs(v - spineBefore[i]) < 1e-9));
  results.step2 = { movedLocal: local, widthDelta: armLAfter - armLBefore };
}

// ---------- Step 3: Rig Hand (right then left, different finger counts) ----------
{
  const handR5 = canonicalHandJoints('standard64', H, 'right', 5);
  const handL0 = canonicalHandJoints('standard64', H, 'left', 0);
  const handL3 = canonicalHandJoints('standard64', H, 'left', 3);
  check('Step 3: right hand, 5 fingers = Hand + 10 finger joints', handR5.length === 11 && handR5.filter((j) => /^(Thumb|Index|Middle|Ring|Pinky)/.test(j.name)).length === 10, `${handR5.length} joints`);
  check('Step 3: left hand, 0 fingers = Hand only', handL0.length === 1 && handL0[0].name === 'Hand_L', `${handL0.length} joints`);
  check('Step 3: left hand, 3 fingers = Hand + 6 finger joints', handL3.length === 7 && handL3.filter((j) => /^(Thumb|Index|Middle)/.test(j.name)).length === 6, `${handL3.length} joints`);
  const replaced = replaceHandJoints(worldJoints, 'left', handL0);
  check('Step 3: replaceHandJoints swaps the left chain (11 removed, 1 added)', replaced.removed.length === 11 && replaced.added.length === 1 && replaced.joints.length === worldJoints.length - 10, `removed ${replaced.removed.length}, added ${replaced.added.length}`);
  check('Step 3: replaced rig has no dangling parents', (() => { const names = new Set(replaced.joints.map((j) => j.name)); return replaced.joints.every((j) => !j.parent || names.has(j.parent)); })());
  check('Step 3: hand chains are side-separated (right chain has no _L)', handChainForSide(worldJoints, 'right').every((j) => !j.name.endsWith('_L')));
  results.step3 = { handR5: handR5.length, handL0: handL0.length, handL3: handL3.length };
}

// ---------- Step 4: Calibrate ----------
{
  check('Step 4: 14 sample poses for the Calibrate run', POSES.length === 14, `${POSES.length} poses`);
  const before = worldJoints.find((j) => j.name === 'Spine01').position;
  const r = applyCalibrateOffset(worldJoints, 'spine', [0, 0.01, 0]);
  check('Step 4: spine offset moves Spine01/Chest', r.moved.includes('Spine01') && r.moved.includes('Chest')
    && Math.abs(r.joints.find((j) => j.name === 'Spine01').position[1] - (before[1] + 0.01)) < 1e-9, `moved ${r.moved.join(', ')}`);
  results.step4 = { poses: POSES.length, spineMoved: r.moved };
}

// ---------- Step 5: Add Motions + Export ----------
{
  const def = saveBoneDefinition(worldJoints, { profile: 'standard64', fingerCount: 5 });
  const loaded = loadBoneDefinition(JSON.stringify(def));
  check('Step 5: Save Bone Definition round-trips (names + parents + positions)', loaded.ok && loaded.joints.length === worldJoints.length
    && loaded.joints.every((j, i) => j.name === worldJoints[i].name && j.parent === worldJoints[i].parent && j.position.every((v, k) => Math.abs(v - worldJoints[i].position[k]) < 1e-9)),
    `${loaded.joints.length} joints, profile ${loaded.meta.profile}`);
  check('Step 5: Load Bone Definition rejects bad JSON', !loadBoneDefinition('{nope').ok);
  const dup = JSON.parse(JSON.stringify(def));
  dup.joints.push({ ...dup.joints[0] });
  check('Step 5: Load Bone Definition rejects duplicate names', !loadBoneDefinition(JSON.stringify(dup)).ok);
  const orphan = JSON.parse(JSON.stringify(def));
  orphan.joints[0].parent = 'NoSuchBone';
  check('Step 5: Load Bone Definition rejects missing parents', !loadBoneDefinition(JSON.stringify(orphan)).ok);
  // Mask Unused Bones: the Wave clip only uses hips/spine/arms/head, so
  // finger + leg bones are unused and must drop out of the BVH export.
  const clip = getClip('basic-states-12', 'basic_wave');
  const proc = generateProceduralClip(clip);
  const used = clipUsedBones(proc, mapping.map, worldJoints);
  const masked = maskUnusedBones(worldJoints, used);
  check('Step 5: Mask Unused Bones keeps the used bones, masks the rest', masked.masked.length > 0 && masked.joints.length + masked.masked.length === worldJoints.length
    && masked.joints.every((j) => used.includes(j.name)), `kept ${masked.joints.length}, masked ${masked.masked.length}`);
  const frames = procClipToBVHFrames(proc, mapping.map, masked.joints);
  const bvh = buildBVH(masked.joints, frames.frames, { frameTime: frames.dt });
  const maskedName = masked.masked.find((n) => /^(Thumb|Index)/.test(n));
  check('Step 5: BVH export with the mask has no masked bone name', maskedName && !bvh.text.includes(maskedName), `masked e.g. ${maskedName}`);
  check('Step 5: BVH export still has the used bones', used.slice(0, 5).every((n) => bvh.text.includes(n)));
  results.step5 = { defJoints: def.joints.length, kept: masked.joints.length, masked: masked.masked.length, bvhFrames: bvh.frames };
}

// ---------- per-step validation ----------
{
  check('validate: load fails without a character', !validateWizardStep('load', { character: null }).ok);
  check('validate: load passes with a character', validateWizardStep('load', { character: { name: 'x' } }).ok);
  check('validate: body fails without a rig', !validateWizardStep('body', { rig: null }).ok);
  check('validate: hand needs BOTH hands done', !validateWizardStep('hand', { handDoneR: true, handDoneL: false }).ok && validateWizardStep('hand', { handDoneR: true, handDoneL: true }).ok);
  check('validate: calibrate needs the pose run', !validateWizardStep('calibrate', { calibrated: false }).ok && validateWizardStep('calibrate', { calibrated: true }).ok);
  check('validate: motions needs a clip selected', !validateWizardStep('motions', { clipSelected: false }).ok && validateWizardStep('motions', { clipSelected: true }).ok);
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), file: 'nhanvat2_NeckFix.glb', height: H, results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
